"""Engine configuration, read from ``WHISMUR_``-prefixed environment variables."""
from __future__ import annotations

from importlib.util import find_spec
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="WHISMUR_", env_file=".env", extra="ignore")

    data_dir: Path = Path("/data")
    """Shared data root; the engine only writes downloaded models under it."""

    backend: Literal["cuda", "vulkan"] = Field(
        default_factory=lambda: "cuda" if find_spec("faster_whisper") else "vulkan",
    )
    """Inference runtime: CUDA (NVIDIA) or Vulkan (any vendor). Set by the image."""

    default_model: str = "large-v3-turbo"
    compute_type: str = "int8_float16"
    """CTranslate2 compute type for Whisper on CUDA; int8_float16 reduces VRAM use."""
    chunk_seconds: int = Field(default=20, ge=5, le=30)
    """Audio chunk length for Qwen, Parakeet and Granite; bounds inference memory."""

    idle_unload_seconds: int = 300
    """Free the model from VRAM after this many idle seconds (0 = never)."""
    vram_wait_seconds: int = 600
    """How long a job waits for enough free VRAM before it fails."""

    @property
    def models_dir(self) -> Path:
        return self.data_dir / "models"

    def ensure_dirs(self) -> None:
        self.models_dir.mkdir(parents=True, exist_ok=True)


settings = Settings()
