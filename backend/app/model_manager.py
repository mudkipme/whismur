"""Manage faster-whisper model downloads.

Models live in the HuggingFace cache layout under ``settings.models_dir`` so
that ``WhisperModel(local_files_only=True, download_root=models_dir)`` can find
them without ever hitting the network during a transcription task.
"""
from __future__ import annotations

import logging
import shutil
import threading
from pathlib import Path
from typing import Dict, List, Optional

from huggingface_hub import snapshot_download

from .config import settings
from .schemas import ModelInfo

logger = logging.getLogger(__name__)

# faster-whisper's canonical name -> HF repo id mapping.
try:
    from faster_whisper.utils import _MODELS as _FW_MODELS  # type: ignore
    from faster_whisper.utils import available_models as _fw_available
    MODEL_REPOS: Dict[str, str] = dict(_FW_MODELS)
    MODEL_NAMES: List[str] = list(_fw_available())
except Exception:  # pragma: no cover - fallback if internals change
    MODEL_REPOS = {
        "tiny": "Systran/faster-whisper-tiny",
        "base": "Systran/faster-whisper-base",
        "small": "Systran/faster-whisper-small",
        "medium": "Systran/faster-whisper-medium",
        "large-v1": "Systran/faster-whisper-large-v1",
        "large-v2": "Systran/faster-whisper-large-v2",
        "large-v3": "Systran/faster-whisper-large-v3",
    }
    MODEL_NAMES = list(MODEL_REPOS)


# name -> {"progress": Optional[float], "error": Optional[str]}
_downloads: Dict[str, dict] = {}
_lock = threading.Lock()


def _cache_dirname(repo_id: str) -> str:
    return "models--" + repo_id.replace("/", "--")


def _model_dir(name: str) -> Optional[Path]:
    repo = MODEL_REPOS.get(name)
    if not repo:
        return None
    return settings.models_dir / _cache_dirname(repo)


def is_downloaded(name: str) -> bool:
    d = _model_dir(name)
    if d is None:
        return False
    snapshots = d / "snapshots"
    if not snapshots.exists():
        return False
    return any((s / "model.bin").exists() for s in snapshots.iterdir())


def _dir_size(path: Path) -> int:
    total = 0
    for p in path.rglob("*"):
        if p.is_file() and not p.is_symlink():
            total += p.stat().st_size
    return total


def list_models() -> List[ModelInfo]:
    out: List[ModelInfo] = []
    with _lock:
        downloads = dict(_downloads)
    for name in MODEL_NAMES:
        downloaded = is_downloaded(name)
        dl = downloads.get(name)
        size = None
        if downloaded:
            d = _model_dir(name)
            if d is not None:
                size = _dir_size(d)
        out.append(
            ModelInfo(
                name=name,
                downloaded=downloaded,
                downloading=dl is not None,
                download_progress=dl.get("progress") if dl else None,
                size_bytes=size,
            )
        )
    return out


def is_downloading(name: str) -> bool:
    with _lock:
        return name in _downloads


def _run_download(name: str) -> None:
    repo = MODEL_REPOS[name]
    try:
        snapshot_download(repo_id=repo, cache_dir=str(settings.models_dir))
        logger.info("Downloaded model %s", name)
        with _lock:
            _downloads.pop(name, None)
    except Exception as exc:  # pragma: no cover - network/runtime errors
        logger.exception("Failed to download model %s", name)
        with _lock:
            _downloads[name] = {"progress": None, "error": str(exc)}


def start_download(name: str) -> None:
    if name not in MODEL_REPOS:
        raise KeyError(name)
    with _lock:
        if name in _downloads and _downloads[name].get("error") is None:
            return  # already in progress
        _downloads[name] = {"progress": None, "error": None}
    threading.Thread(target=_run_download, args=(name,), daemon=True).start()


def delete_model(name: str) -> bool:
    d = _model_dir(name)
    if d is None or not d.exists():
        return False
    shutil.rmtree(d, ignore_errors=True)
    with _lock:
        _downloads.pop(name, None)
    return True
