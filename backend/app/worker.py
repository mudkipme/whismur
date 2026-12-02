"""Serialized, cancellable GPU worker.

A single background thread drains a FIFO queue of task ids so the GPU is never
contended. Each task can be cancelled cooperatively: queued tasks are dropped,
and a running transcription breaks out at the next segment boundary.
"""
from __future__ import annotations

import logging
import queue
import threading
from pathlib import Path
from typing import Dict, Iterable, Optional, Set

from sqlmodel import select

from .config import settings
from .db import session_scope
from .events import broker
from .models import Task, _utcnow
from .schemas import OutputFormat, SourceType, TaskStatus
from .serializers import task_to_out
from .sources import download_url
from .subtitles import render
from .transcriber import CancelledError, transcriber

logger = logging.getLogger(__name__)


class Worker:
    def __init__(self) -> None:
        self._queue: "queue.Queue[str]" = queue.Queue()
        self._cancels: Dict[str, threading.Event] = {}
        self._pending_unload: Set[str] = set()
        self._lock = threading.Lock()
        self._thread: Optional[threading.Thread] = None
        self._running = False

    # --- lifecycle ------------------------------------------------------
    def start(self) -> None:
        self._recover_interrupted()
        self._running = True
        self._thread = threading.Thread(target=self._loop, daemon=True, name="gpu-worker")
        self._thread.start()
        logger.info("GPU worker started")

    def stop(self) -> None:
        self._running = False
        with self._lock:
            for event in self._cancels.values():
                event.set()
        self._queue.put("__stop__")
        thread = self._thread
        if thread is not None and thread.is_alive():
            thread.join(timeout=10.0)
            if thread.is_alive():
                logger.warning("GPU worker did not stop within 10s")

    def unload_models(self, names: Iterable[str]) -> None:
        with self._lock:
            self._pending_unload.update(names)
        self._queue.put("__unload__")

    def _recover_interrupted(self) -> None:
        """Tasks left RUNNING/DOWNLOADING/QUEUED from a previous run can't
        resume — mark them failed so the UI is consistent."""
        with session_scope() as s:
            interrupted = s.exec(
                select(Task).where(
                    Task.status.in_(
                        [
                            TaskStatus.QUEUED,
                            TaskStatus.DOWNLOADING,
                            TaskStatus.RUNNING,
                        ]
                    )
                )
            ).all()
            for t in interrupted:
                t.status = TaskStatus.FAILED
                t.error = "Interrupted by server restart"
                t.updated_at = _utcnow()

    # --- public API -----------------------------------------------------
    def enqueue(self, task_id: str) -> None:
        with self._lock:
            self._cancels[task_id] = threading.Event()
        self._queue.put(task_id)

    def cancel(self, task_id: str) -> bool:
        """Request cancellation. Returns True if the task was active/queued."""
        with self._lock:
            event = self._cancels.get(task_id)
        if event is not None:
            event.set()
        # If it hasn't started yet, flip status now so it's immediately visible.
        out = None
        active = False
        with session_scope() as s:
            task = s.get(Task, task_id)
            if task is None:
                return False
            if task.status in (TaskStatus.QUEUED, TaskStatus.DOWNLOADING, TaskStatus.RUNNING):
                active = True
                if task.status == TaskStatus.QUEUED:
                    task.status = TaskStatus.CANCELLED
                    task.updated_at = _utcnow()
                    out = task_to_out(task)
        if out is not None:
            self._publish(out)
        return active

    # --- internals ------------------------------------------------------
    def _publish(self, out) -> None:
        broker.publish({"event": "task", "data": out.model_dump(mode="json")})

    def _update(self, task_id: str, **fields) -> None:
        with session_scope() as s:
            task = s.get(Task, task_id)
            if task is None:
                return
            for key, value in fields.items():
                setattr(task, key, value)
            task.updated_at = _utcnow()
            s.add(task)
            s.flush()
            out = task_to_out(task)
        self._publish(out)

    def _is_cancelled(self, task_id: str) -> bool:
        with self._lock:
            event = self._cancels.get(task_id)
        return event is not None and event.is_set()

    def _loop(self) -> None:
        try:
            while self._running:
                # Wake up after the idle period (if configured) so we can release
                # VRAM when no task has been queued for a while.
                timeout = settings.idle_unload_seconds
                try:
                    task_id = self._queue.get(timeout=timeout if timeout > 0 else None)
                except queue.Empty:
                    if transcriber.is_loaded():
                        logger.info(
                            "Idle for %ss with no task — freeing model VRAM", timeout
                        )
                        transcriber.unload()
                    continue
                if task_id == "__stop__":
                    break
                if task_id == "__unload__":
                    with self._lock:
                        names = set(self._pending_unload)
                        self._pending_unload.clear()
                    if transcriber.loaded_model() in names:
                        transcriber.unload()
                    continue
                try:
                    self._process(task_id)
                except Exception:  # pragma: no cover - last-resort guard
                    logger.exception("Unhandled error processing task %s", task_id)
                    self._update(task_id, status=TaskStatus.FAILED, error="Internal error")
                finally:
                    with self._lock:
                        self._cancels.pop(task_id, None)
        finally:
            transcriber.unload()

    def _process(self, task_id: str) -> None:
        with session_scope() as s:
            task = s.get(Task, task_id)
            if task is None:
                return
            if task.status == TaskStatus.CANCELLED:
                return
            # snapshot the fields we need outside the session
            source_type = task.source_type
            source_url = task.source_url
            audio_path = task.audio_path
            model = task.model
            output_format: OutputFormat = task.output_format
            speaker_labels = task.speaker_labels
            forced_language = task.forced_language

        if self._is_cancelled(task_id):
            self._update(task_id, status=TaskStatus.CANCELLED)
            return

        # 1. Resolve the source into a local audio file.
        if source_type == SourceType.URL:
            settings.uploads_dir.mkdir(parents=True, exist_ok=True)
            self._update(task_id, status=TaskStatus.DOWNLOADING, progress=0.0)
            try:
                audio_path, title = download_url(
                    source_url,
                    settings.uploads_dir,
                    task_id,
                    should_cancel=lambda: self._is_cancelled(task_id),
                )
            except CancelledError:
                for partial in settings.uploads_dir.glob(f"{task_id}.*"):
                    partial.unlink(missing_ok=True)
                self._update(task_id, status=TaskStatus.CANCELLED, progress=0.0)
                return
            except Exception as exc:
                logger.exception("Download failed for task %s", task_id)
                self._update(task_id, status=TaskStatus.FAILED, error=f"Download failed: {exc}")
                return
            self._update(task_id, audio_path=audio_path, source_name=title)

        if not audio_path or not Path(audio_path).exists():
            self._update(task_id, status=TaskStatus.FAILED, error="Audio source missing")
            return

        if self._is_cancelled(task_id):
            self._update(task_id, status=TaskStatus.CANCELLED)
            return

        # 2. Transcribe.
        self._update(task_id, status=TaskStatus.RUNNING, progress=0.0)

        last_progress = 0.0

        def on_progress(p: float) -> None:
            nonlocal last_progress
            if p - last_progress >= 0.01 or p >= 1.0:
                last_progress = p
                self._update(task_id, progress=round(p, 4))

        try:
            result = transcriber.transcribe(
                audio_path,
                model,
                language=forced_language,
                output_format=output_format.value,
                speaker_labels=speaker_labels,
                on_progress=on_progress,
                should_cancel=lambda: self._is_cancelled(task_id),
            )
        except CancelledError:
            self._update(task_id, status=TaskStatus.CANCELLED, progress=0.0)
            return
        except Exception as exc:
            logger.exception("Transcription failed for task %s", task_id)
            self._update(task_id, status=TaskStatus.FAILED, error=str(exc))
            transcriber.unload()
            return

        if self._is_cancelled(task_id):
            self._update(task_id, status=TaskStatus.CANCELLED, progress=0.0)
            return

        # 3. Render and persist the result file.
        content = render(result.segments, output_format)
        settings.outputs_dir.mkdir(parents=True, exist_ok=True)
        result_path = settings.outputs_dir / f"{task_id}.{output_format.value}"
        result_path.write_text(content, encoding="utf-8")

        self._update(
            task_id,
            status=TaskStatus.COMPLETED,
            progress=1.0,
            language=result.language,
            language_probability=result.language_probability,
            audio_duration=result.duration,
            result_path=str(result_path),
            error=None,
        )
        logger.info("Task %s completed (%s)", task_id, result.language)


worker = Worker()
