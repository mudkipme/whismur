"""Engine request/response models."""
from __future__ import annotations

from typing import Optional

from pydantic import BaseModel, Field


class JobOptions(BaseModel):
    model: str
    language: Optional[str] = None
    speaker_labels: bool = False


class JobRequest(JobOptions):
    id: str = Field(min_length=1, max_length=128)
    audio_path: str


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
    timestamps: bool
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
