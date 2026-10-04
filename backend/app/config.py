"""Application configuration.

Paths and runtime settings are read from environment variables (prefixed with
``WHISMUR_``) with sensible container-friendly defaults. All directories are
created at import time so the rest of the app can assume they exist.
"""
from __future__ import annotations

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict
from pydantic import Field


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="WHISMUR_", env_file=".env")

    # --- Storage -----------------------------------------------------------
    data_dir: Path = Path("/data")
    """Root for all mutable state (db, models, uploads, outputs)."""

    # --- Transcription defaults -------------------------------------------
    default_model: str = "large-v3-turbo"
    compute_type: str = "int8_float16"
    """CTranslate2 compute type; int8_float16 reduces Whisper's VRAM use."""
    chunk_seconds: int = Field(default=20, ge=5, le=30)
    """Bound Transformer inference memory; one audio chunk per batch."""

    # --- Worker ------------------------------------------------------------
    idle_unload_seconds: int = 300
    """Free the model from VRAM after this many seconds with no running task.
    Set to 0 (or negative) to keep the model resident indefinitely."""

    # --- Static frontend ---------------------------------------------------
    static_dir: Path = Path(__file__).resolve().parent.parent / "static"
    """Directory of built React assets served at the web root (if present)."""

    @property
    def db_path(self) -> Path:
        return self.data_dir / "whismur.db"

    @property
    def models_dir(self) -> Path:
        return self.data_dir / "models"

    @property
    def uploads_dir(self) -> Path:
        return self.data_dir / "uploads"

    @property
    def outputs_dir(self) -> Path:
        return self.data_dir / "outputs"

    def ensure_dirs(self) -> None:
        for d in (self.data_dir, self.models_dir, self.uploads_dir, self.outputs_dir):
            d.mkdir(parents=True, exist_ok=True)


settings = Settings()
settings.ensure_dirs()
