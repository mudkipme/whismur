"""SQLModel database table definitions."""
from __future__ import annotations

from datetime import datetime, timezone

from sqlmodel import Field, SQLModel

from .schemas import OutputFormat, SourceType, TaskStatus


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Task(SQLModel, table=True):
    id: str = Field(primary_key=True)

    status: TaskStatus = Field(default=TaskStatus.QUEUED, index=True)
    source_type: SourceType
    source_name: str = ""
    """Original filename or URL — shown in the UI."""

    # The audio file on disk to transcribe (resolved before RUNNING).
    audio_path: str | None = None
    source_url: str | None = None

    model: str
    output_format: OutputFormat
    speaker_labels: bool = Field(default=False)
    forced_language: str | None = None
    """If set, skip auto-detection and force this language code."""

    # Results / progress
    language: str | None = None
    language_probability: float | None = None
    audio_duration: float | None = None
    progress: float = 0.0
    result_path: str | None = None
    error: str | None = None

    created_at: datetime = Field(default_factory=_utcnow)
    updated_at: datetime = Field(default_factory=_utcnow)
