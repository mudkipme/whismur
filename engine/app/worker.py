"""Serialized, cancellable GPU worker.

A single background thread drains a FIFO queue of jobs so the GPU is never
contended. Each job reports its lifecycle through ``emit`` (called from the
worker thread) and ends with exactly one terminal event: ``result``,
``error`` or ``cancelled``.
"""
from __future__ import annotations

import logging
import queue
import threading
from dataclasses import dataclass, field
from typing import Callable, Iterable, Optional

from .config import settings
from .transcriber import CancelledError, transcriber

logger = logging.getLogger(__name__)

TERMINAL_EVENTS = ("result", "error", "cancelled")


@dataclass
class Job:
    id: str
    audio_path: str
    model: str
    language: Optional[str]
    speaker_labels: bool
    emit: Callable[[dict], None]
    cancel_event: threading.Event = field(default_factory=threading.Event)
    finished: bool = False


class Worker:
    def __init__(self) -> None:
        self._queue: "queue.Queue[Optional[str]]" = queue.Queue()
        self._jobs: dict[str, Job] = {}
        self._current: Optional[Job] = None
        self._pending_unload: set[str] = set()
        self._release_waiters: list[threading.Event] = []
        self._lock = threading.Lock()
        self._thread: Optional[threading.Thread] = None
        self._running = False

    def start(self) -> None:
        self._running = True
        self._thread = threading.Thread(target=self._loop, daemon=True, name="gpu-worker")
        self._thread.start()
        logger.info("GPU worker started")

    def stop(self) -> None:
        self._running = False
        with self._lock:
            jobs = list(self._jobs.values())
        for job in jobs:
            job.cancel_event.set()
        self._queue.put(None)
        thread = self._thread
        if thread is not None and thread.is_alive():
            thread.join(timeout=10.0)
            if thread.is_alive():
                logger.warning("GPU worker did not stop within 10s")

    def submit(self, job: Job) -> None:
        with self._lock:
            if job.id in self._jobs:
                raise ValueError(f"Job '{job.id}' already exists")
            self._jobs[job.id] = job
        job.emit({"type": "queued"})
        self._queue.put(job.id)

    def cancel(self, job_id: str) -> bool:
        with self._lock:
            job = self._jobs.get(job_id)
            if job is None or job.finished:
                return False
            job.cancel_event.set()
            started = job is self._current
            if not started:
                # Never picked up: finish it now rather than when dequeued.
                job.finished = True
                self._jobs.pop(job_id, None)
        if not started:
            job.emit({"type": "cancelled"})
        return True

    def active_jobs(self) -> list[Job]:
        with self._lock:
            return list(self._jobs.values())

    def unload_models(self, names: Iterable[str]) -> None:
        with self._lock:
            self._pending_unload.update(names)
        self._queue.put("")

    def release_vram(self) -> threading.Event:
        """Unload whatever model is loaded once the jobs ahead of this request finish."""
        done = threading.Event()
        with self._lock:
            self._release_waiters.append(done)
        self._queue.put("")
        return done

    def _finish(self, job: Job, event: dict) -> None:
        with self._lock:
            job.finished = True
            self._jobs.pop(job.id, None)
            self._current = None
        job.emit(event)

    def _loop(self) -> None:
        try:
            while self._running:
                timeout = settings.idle_unload_seconds
                try:
                    job_id = self._queue.get(timeout=timeout if timeout > 0 else None)
                except queue.Empty:
                    if transcriber.is_loaded():
                        logger.info("Idle for %ss with no job — freeing model VRAM", timeout)
                        transcriber.unload()
                    continue
                if job_id is None:
                    break
                if job_id == "":
                    with self._lock:
                        names = set(self._pending_unload)
                        self._pending_unload.clear()
                        waiters, self._release_waiters = self._release_waiters, []
                    if waiters or transcriber.loaded_model() in names:
                        transcriber.unload()
                    for done in waiters:
                        done.set()
                    continue
                with self._lock:
                    job = self._jobs.get(job_id)
                    if job is None or job.finished:
                        continue
                    self._current = job
                try:
                    self._process(job)
                except Exception:  # pragma: no cover - last-resort guard
                    logger.exception("Unhandled error processing job %s", job.id)
                    self._finish(job, {"type": "error", "message": "Internal error"})
        finally:
            transcriber.unload()

    def _process(self, job: Job) -> None:
        if job.cancel_event.is_set():
            self._finish(job, {"type": "cancelled"})
            return
        job.emit({"type": "running"})
        last_progress = 0.0

        def on_progress(ratio: float) -> None:
            nonlocal last_progress
            if ratio - last_progress >= 0.01 or ratio >= 1.0:
                last_progress = ratio
                job.emit({"type": "progress", "progress": round(ratio, 4)})

        try:
            result = transcriber.transcribe(
                job.audio_path,
                job.model,
                language=job.language,
                speaker_labels=job.speaker_labels,
                on_progress=on_progress,
                should_cancel=job.cancel_event.is_set,
                on_wait=lambda waiting: job.emit({"type": "queued" if waiting else "running"}),
            )
        except CancelledError:
            self._finish(job, {"type": "cancelled"})
            return
        except Exception as exc:
            logger.exception("Transcription failed for job %s", job.id)
            transcriber.unload()
            self._finish(job, {"type": "error", "message": str(exc)})
            return

        if job.cancel_event.is_set():
            self._finish(job, {"type": "cancelled"})
            return
        self._finish(job, {
            "type": "result",
            "language": result.language,
            "language_probability": result.language_probability,
            "duration": result.duration,
            "segments": [segment.to_json() for segment in result.segments if segment.text.strip()],
        })
        logger.info("Job %s completed (%s)", job.id, result.language)


worker = Worker()
