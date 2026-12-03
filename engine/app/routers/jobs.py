"""Transcription jobs: validate options, run a job as an NDJSON stream, cancel."""
from __future__ import annotations

import asyncio
import json
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse

from .. import model_manager
from ..catalog import CATALOG, runtime_available, validate_options
from ..schemas import JobOptions, JobRequest, MessageResponse
from ..worker import TERMINAL_EVENTS, Job, worker

router = APIRouter(tags=["jobs"])

# Keeps the stream alive while a job waits behind another or a long segment runs.
_PING_SECONDS = 15.0


def check_options(options: JobOptions) -> None:
    """Raise HTTP 400 when a job with these options cannot run right now."""
    if options.model not in CATALOG:
        raise HTTPException(status_code=400, detail=f"Unknown model '{options.model}'")
    try:
        validate_options(options.model, options.language, options.speaker_labels)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if not runtime_available(CATALOG[options.model]):
        raise HTTPException(status_code=400, detail="Install engine/requirements-transformers.txt and restart to use this model.")
    if not model_manager.is_downloaded(options.model):
        raise HTTPException(status_code=400, detail=f"Model '{options.model}' is not downloaded. Download it first.")
    aligner = CATALOG[options.model].alignment_model
    if options.speaker_labels and aligner and not model_manager.is_downloaded(aligner):
        raise HTTPException(status_code=400, detail=f"Download '{aligner}' from Models for Qwen speaker labels.")
    if options.speaker_labels:
        try:
            model_manager.speaker_model_files()
        except RuntimeError as exc:
            raise HTTPException(status_code=400, detail=str(exc))


@router.post("/validate", response_model=MessageResponse)
def validate(options: JobOptions) -> MessageResponse:
    check_options(options)
    return MessageResponse(message="ok")


@router.post("/jobs")
async def run_job(request: JobRequest) -> StreamingResponse:
    """Queue a job and stream its events as NDJSON until it finishes.

    Closing the response before the terminal event cancels the job.
    """
    check_options(request)
    if not Path(request.audio_path).is_file():
        raise HTTPException(status_code=400, detail="Audio file not found")

    loop = asyncio.get_running_loop()
    events: asyncio.Queue[dict] = asyncio.Queue()
    job = Job(
        id=request.id,
        audio_path=request.audio_path,
        model=request.model,
        language=request.language,
        speaker_labels=request.speaker_labels,
        emit=lambda event: loop.call_soon_threadsafe(events.put_nowait, event),
    )
    try:
        worker.submit(job)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc))

    async def stream():
        try:
            while True:
                try:
                    event = await asyncio.wait_for(events.get(), timeout=_PING_SECONDS)
                except asyncio.TimeoutError:
                    yield '{"type": "ping"}\n'
                    continue
                yield json.dumps(event, ensure_ascii=False) + "\n"
                if event["type"] in TERMINAL_EVENTS:
                    break
        finally:
            if not job.finished:
                worker.cancel(job.id)

    return StreamingResponse(stream(), media_type="application/x-ndjson")


@router.post("/jobs/{job_id}/cancel", response_model=MessageResponse)
def cancel_job(job_id: str) -> MessageResponse:
    if not worker.cancel(job_id):
        raise HTTPException(status_code=404, detail="Job is not active")
    return MessageResponse(message="Cancellation requested")
