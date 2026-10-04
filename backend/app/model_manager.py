"""Explicit downloads and offline, complete-snapshot resolution for every engine."""
from __future__ import annotations

import json
import logging
import shutil
import threading
from pathlib import Path

from huggingface_hub import snapshot_download

from .catalog import CATALOG, runtime_available
from .config import settings
from .events import broker
from .schemas import ModelInfo

logger = logging.getLogger(__name__)
MODEL_REPOS = {name: spec.repo for name, spec in CATALOG.items()}
MODEL_NAMES = list(CATALOG)
_downloads: dict[str, dict] = {}
_lock = threading.Lock()


def _model_dir(name: str) -> Path | None:
    repo = MODEL_REPOS.get(name)
    return settings.models_dir / ("models--" + repo.replace("/", "--")) if repo else None


def _manifest(name: str) -> Path:
    return settings.models_dir / ".whismur" / f"{name}.json"


def model_path(name: str) -> Path | None:
    directory = _model_dir(name)
    if directory is None:
        return None
    manifest = _manifest(name)
    if manifest.exists():
        try:
            record = json.loads(manifest.read_text())
            snapshot = directory / "snapshots" / record["revision"]
            if record["files"] and all((snapshot / f).is_file() for f in record["files"]):
                return snapshot
        except (OSError, ValueError, KeyError):
            pass
        return None
    # Preserve models downloaded by older Whismur versions. Resolve only main,
    # not an arbitrary old or half-downloaded snapshot.
    if CATALOG[name].engine == "faster-whisper":
        try:
            revision = (directory / "refs" / "main").read_text().strip()
            snapshot = directory / "snapshots" / revision
            if all((snapshot / f).is_file() for f in ("model.bin", "config.json", "tokenizer.json")) and any(snapshot.glob("vocabulary.*")):
                return snapshot
        except OSError:
            pass
    return None


def is_downloaded(name: str) -> bool:
    return model_path(name) is not None


def _dir_size(path: Path) -> int:
    return sum(p.stat().st_size for p in path.rglob("*") if p.is_file() and not p.is_symlink())


def list_models() -> list[ModelInfo]:
    with _lock:
        downloads = dict(_downloads)
    out = []
    for name, spec in CATALOG.items():
        downloaded = is_downloaded(name)
        dl = next((state for alias, state in downloads.items()
                   if MODEL_REPOS[alias] == spec.repo and state.get("error") is None),
                  downloads.get(name, {}))
        directory = _model_dir(name)
        out.append(ModelInfo(
            name=name, downloaded=downloaded,
            downloading=bool(dl) and dl.get("error") is None,
            download_progress=dl.get("progress"), download_error=dl.get("error"),
            size_bytes=_dir_size(directory) if downloaded else None,
            engine=spec.engine, description=spec.description, languages=list(spec.languages),
            supports_language_hint=spec.language_hint,
            output_formats=(["txt", "srt", "vtt"] if spec.timestamps else ["txt"]) if spec.role == "transcription" else [],
            license=spec.license, model_url=f"https://huggingface.co/{spec.repo}",
            vram_estimate=spec.vram, recommended=spec.recommended,
            runtime_available=runtime_available(spec), is_default=name == settings.default_model,
            role=spec.role, alignment_model=spec.alignment_model,
            alignment_downloaded=bool(spec.alignment_model and is_downloaded(spec.alignment_model)),
            timestamp_languages=list(spec.timestamp_languages),
        ))
    return out


def is_downloading(name: str) -> bool:
    with _lock:
        return any(MODEL_REPOS.get(alias) == MODEL_REPOS.get(name) and not state.get("error")
                   for alias, state in _downloads.items())


def _run_download(name: str) -> None:
    spec = CATALOG[name]
    try:
        # Avoid duplicate .nemo/GGUF/PyTorch weights in repositories which offer
        # multiple runtimes. Never download or execute remote Python code.
        patterns = ["*.json", "*.txt", "*.model", "*.jinja", "*.safetensors", "README.md", "LICENSE*", "NOTICE*"]
        if spec.engine == "faster-whisper":
            patterns += ["model.bin", "vocabulary.*"]
        snapshot = Path(snapshot_download(
            repo_id=spec.repo, cache_dir=str(settings.models_dir), allow_patterns=patterns,
        ))
        files = [str(p.relative_to(snapshot)) for p in snapshot.rglob("*") if p.is_file()]
        if "config.json" not in files or not any(f == "model.bin" or f.endswith(".safetensors") for f in files):
            raise RuntimeError("Downloaded snapshot is missing model weights or configuration")
        manifest = _manifest(name)
        manifest.parent.mkdir(exist_ok=True)
        temporary = manifest.with_suffix(".tmp")
        temporary.write_text(json.dumps({"revision": snapshot.name, "files": files}))
        temporary.replace(manifest)
        with _lock:
            _downloads.pop(name, None)
        logger.info("Downloaded model %s", name)
    except Exception as exc:
        logger.exception("Failed to download model %s", name)
        with _lock:
            _downloads[name] = {"progress": None, "error": str(exc)}
    finally:
        broker.publish({"event": "models"})


def start_download(name: str) -> None:
    if name not in CATALOG:
        raise KeyError(name)
    with _lock:
        # Aliases can point to the same cache directory.
        if any(MODEL_REPOS[n] == MODEL_REPOS[name] and not dl.get("error") for n, dl in _downloads.items()):
            return
        if is_downloaded(name):
            return
        _downloads[name] = {"progress": None, "error": None}
    threading.Thread(target=_run_download, args=(name,), daemon=True).start()


def delete_model(name: str) -> bool:
    directory = _model_dir(name)
    with _lock:
        aliases = [n for n in CATALOG if MODEL_REPOS[n] == MODEL_REPOS[name]]
        if any(n in _downloads and not _downloads[n].get("error") for n in aliases):
            raise ValueError("Model is currently downloading")
        if directory is None or not directory.exists():
            return False
        shutil.rmtree(directory)
        for alias in aliases:
            _manifest(alias).unlink(missing_ok=True)
            _downloads.pop(alias, None)
    return True
