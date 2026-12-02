"""Enums and API request/response models."""
from __future__ import annotations

import enum
from datetime import datetime
from typing import Optional

from pydantic import BaseModel, Field


class TaskStatus(str, enum.Enum):
    QUEUED = "queued"
    DOWNLOADING = "downloading"  # fetching source (upload decode / yt-dlp)
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


class SourceType(str, enum.Enum):
    UPLOAD = "upload"        # uploaded audio/video file
    URL = "url"             # yt-dlp supported URL
    MICROPHONE = "microphone"  # recorded blob (handled like an upload)


class OutputFormat(str, enum.Enum):
    TXT = "txt"
    SRT = "srt"
    VTT = "vtt"


# --- API responses --------------------------------------------------------

class TaskOut(BaseModel):
    id: str
    status: TaskStatus
    source_type: SourceType
    source_name: str
    model: str
    output_format: OutputFormat
    speaker_labels: bool = False
    language: Optional[str] = None  # detected (or forced) language code
    language_probability: Optional[float] = None
    progress: float = 0.0  # 0.0 .. 1.0
    audio_duration: Optional[float] = None
    error: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    result_available: bool = False
    result_url: Optional[str] = None

    model_config = {"from_attributes": True}


class TaskCreateResponse(BaseModel):
    id: str
    status: TaskStatus


class ModelInfo(BaseModel):
    name: str
    downloaded: bool
    downloading: bool = False
    download_progress: Optional[float] = None
    size_bytes: Optional[int] = None
    download_error: Optional[str] = None
    engine: str
    description: str
    languages: list[str]
    supports_language_hint: bool
    output_formats: list[str]
    license: str
    model_url: str
    vram_estimate: str
    recommended: bool
    runtime_available: bool
    is_default: bool
    role: str = "transcription"
    alignment_model: Optional[str] = None
    alignment_downloaded: bool = False
    timestamp_languages: list[str] = Field(default_factory=list)


class MessageResponse(BaseModel):
    message: str


class GpuInfo(BaseModel):
    available: bool
    device_count: int
    compute_type: str
