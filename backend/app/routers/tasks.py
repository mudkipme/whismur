"""Task endpoints: create / list / inspect / download / cancel / delete."""
from __future__ import annotations

import re
import shutil
from pathlib import Path
from typing import List, Optional
from uuid import uuid4

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from sqlmodel import select

from .. import model_manager
from ..catalog import CATALOG, runtime_available, validate_options
from ..config import settings
from ..db import session_scope
from ..events import broker
from ..models import Task
from ..schemas import (
    MessageResponse,
    OutputFormat,
    SourceType,
    TaskCreateResponse,
    TaskOut,
    TaskStatus,
)
from ..serializers import task_to_out
from ..worker import worker

router = APIRouter(prefix="/api/tasks", tags=["tasks"])

_MIME_EXT = {
    "audio/webm": ".webm",
    "audio/ogg": ".ogg",
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/mpeg": ".mp3",
    "audio/mp4": ".m4a",
}


def _normalize_language(language: Optional[str]) -> Optional[str]:
    if language is None:
        return None
    language = language.strip().lower()
    if language in ("", "auto"):
        return None
    return language


def _safe_download_stem(source_name: str, source_type: SourceType, fallback: str) -> str:
    raw = source_name if source_type == SourceType.URL else Path(source_name).stem
    cleaned = re.sub(r'[\\/\r\n\0"]+', "_", raw).strip(" .")
    return cleaned or fallback


@router.post("", response_model=TaskCreateResponse)
def create_task(
    source_type: SourceType = Form(...),
    model: Optional[str] = Form(None),
    output_format: OutputFormat = Form(OutputFormat.SRT),
    language: Optional[str] = Form(None),
    file: Optional[UploadFile] = File(None),
    url: Optional[str] = Form(None),
    speaker_labels: bool = Form(False),
) -> TaskCreateResponse:
    model = model or settings.default_model
    if model not in CATALOG:
        raise HTTPException(status_code=400, detail=f"Unknown model '{model}'")
    language = _normalize_language(language)
    try:
        validate_options(model, output_format.value, language, speaker_labels)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if not runtime_available(CATALOG[model]):
        raise HTTPException(status_code=400, detail="Install backend/requirements-transformers.txt and restart to use this model.")
    if not model_manager.is_downloaded(model):
        raise HTTPException(
            status_code=400,
            detail=f"Model '{model}' is not downloaded. Download it first.",
        )
    aligner = CATALOG[model].alignment_model
    if (output_format != OutputFormat.TXT or speaker_labels) and aligner and not model_manager.is_downloaded(aligner):
        raise HTTPException(status_code=400, detail=f"Download '{aligner}' from Models for Qwen subtitles or speaker labels.")
    if speaker_labels:
        try:
            model_manager.speaker_model_files()
        except RuntimeError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    task_id = uuid4().hex
    audio_path: Optional[str] = None
    source_url: Optional[str] = None
    source_name = ""

    if source_type in (SourceType.UPLOAD, SourceType.MICROPHONE):
        if file is None:
            raise HTTPException(status_code=400, detail="A file upload is required.")
        suffix = Path(file.filename or "").suffix
        if not suffix:
            mime = (file.content_type or "").split(";", 1)[0].strip().lower()
            suffix = _MIME_EXT.get(mime, ".webm")
        settings.uploads_dir.mkdir(parents=True, exist_ok=True)
        dest = settings.uploads_dir / f"{task_id}{suffix}"
        with dest.open("wb") as out:
            shutil.copyfileobj(file.file, out)
        audio_path = str(dest)
        source_name = file.filename or f"recording{suffix}"
    else:  # URL
        url = (url or "").strip()
        if not url:
            raise HTTPException(status_code=400, detail="A URL is required.")
        source_url = url
        source_name = url

    task = Task(
        id=task_id,
        status=TaskStatus.QUEUED,
        source_type=source_type,
        source_name=source_name,
        audio_path=audio_path,
        source_url=source_url,
        model=model,
        output_format=output_format,
        speaker_labels=speaker_labels,
        forced_language=language,
    )
    with session_scope() as s:
        s.add(task)
        s.flush()
        out = task_to_out(task)

    broker.publish({"event": "task", "data": out.model_dump(mode="json")})
    worker.enqueue(task_id)
    return TaskCreateResponse(id=task_id, status=TaskStatus.QUEUED)


@router.get("", response_model=List[TaskOut])
def list_tasks() -> List[TaskOut]:
    with session_scope() as s:
        tasks = s.exec(select(Task).order_by(Task.created_at.desc())).all()
        return [task_to_out(t) for t in tasks]


@router.get("/{task_id}", response_model=TaskOut)
def get_task(task_id: str) -> TaskOut:
    with session_scope() as s:
        task = s.get(Task, task_id)
        if task is None:
            raise HTTPException(status_code=404, detail="Task not found")
        return task_to_out(task)


@router.get("/{task_id}/download")
def download_result(task_id: str):
    with session_scope() as s:
        task = s.get(Task, task_id)
        if task is None:
            raise HTTPException(status_code=404, detail="Task not found")
        if task.status != TaskStatus.COMPLETED or not task.result_path:
            raise HTTPException(status_code=409, detail="Result not available")
        result_path = task.result_path
        output_format = task.output_format
        source_name = task.source_name
        source_type = task.source_type

    if not Path(result_path).exists():
        raise HTTPException(status_code=410, detail="Result file missing")

    stem = _safe_download_stem(source_name, source_type, task_id)
    filename = f"{stem}.{output_format.value}"
    media_types = {
        OutputFormat.TXT: "text/plain",
        OutputFormat.SRT: "application/x-subrip",
        OutputFormat.VTT: "text/vtt",
    }
    return FileResponse(
        result_path,
        media_type=media_types.get(output_format, "application/octet-stream"),
        filename=filename,
    )


@router.post("/{task_id}/cancel", response_model=MessageResponse)
def cancel_task(task_id: str) -> MessageResponse:
    with session_scope() as s:
        if s.get(Task, task_id) is None:
            raise HTTPException(status_code=404, detail="Task not found")
    if not worker.cancel(task_id):
        raise HTTPException(status_code=409, detail="Task is not running")
    return MessageResponse(message="Cancellation requested")


@router.delete("/{task_id}", response_model=MessageResponse)
def delete_task(task_id: str) -> MessageResponse:
    worker.cancel(task_id)  # stop it if active; ignore if already finished
    with session_scope() as s:
        task = s.get(Task, task_id)
        if task is None:
            raise HTTPException(status_code=404, detail="Task not found")
        for path in (task.audio_path, task.result_path):
            if path:
                Path(path).unlink(missing_ok=True)
        s.delete(task)

    broker.publish({"event": "task_deleted", "data": {"id": task_id}})
    return MessageResponse(message="Task deleted")
