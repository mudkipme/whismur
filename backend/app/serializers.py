"""Convert DB rows into API response models."""
from __future__ import annotations

from pathlib import Path
from datetime import timezone

from .models import Task
from .schemas import TaskOut, TaskStatus


def task_to_out(task: Task) -> TaskOut:
    result_available = (
        task.status == TaskStatus.COMPLETED
        and task.result_path is not None
        and Path(task.result_path).exists()
    )
    return TaskOut(
        id=task.id,
        status=task.status,
        source_type=task.source_type,
        source_name=task.source_name,
        model=task.model,
        output_format=task.output_format,
        speaker_labels=task.speaker_labels,
        language=task.language,
        language_probability=task.language_probability,
        progress=task.progress,
        audio_duration=task.audio_duration,
        error=task.error,
        # SQLite drops timezone metadata; these fields are stored in UTC.
        created_at=task.created_at.replace(tzinfo=timezone.utc) if task.created_at.tzinfo is None else task.created_at,
        updated_at=task.updated_at.replace(tzinfo=timezone.utc) if task.updated_at.tzinfo is None else task.updated_at,
        result_available=result_available,
        result_url=f"/api/tasks/{task.id}/download" if result_available else None,
    )
