"""Explicit downloads and offline resolution: single weights files or complete snapshots."""
from __future__ import annotations

import json
import logging
import shutil
import threading
import time
from pathlib import Path

from huggingface_hub import hf_hub_download, snapshot_download
from huggingface_hub.utils import tqdm as hf_tqdm

from .catalog import CATALOG, SPEAKER_EMBEDDING, SPEAKER_SEGMENTATION
from .config import settings
from .events import broker
from .schemas import ModelInfo

logger = logging.getLogger(__name__)
MODEL_FILES = {name: (spec.repo, spec.file) for name, spec in CATALOG.items()}
_downloads: dict[str, dict] = {}
_lock = threading.Lock()


def aliases(name: str) -> list[str]:
    """Catalog names that share one download, including ``name``."""
    return [n for n, source in MODEL_FILES.items() if source == MODEL_FILES[name]]


def _repo_dir(name: str) -> Path:
    repo, file = MODEL_FILES[name]
    return settings.models_dir / (repo.replace("/", "--") if file else "models--" + repo.replace("/", "--"))


def _manifest(name: str) -> Path:
    return settings.models_dir / ".whismur" / f"{name}.json"


def _snapshot_path(name: str) -> Path | None:
    directory = _repo_dir(name)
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


def model_path(name: str) -> Path | None:
    """The downloaded weights file, or the complete snapshot directory.
    Hugging Face moves a single-file download into place only once it is
    complete, so an existing file is a usable one."""
    if name not in MODEL_FILES:
        return None
    file = MODEL_FILES[name][1]
    if file is None:
        return _snapshot_path(name)
    path = _repo_dir(name) / file
    return path if path.is_file() else None


def is_downloaded(name: str) -> bool:
    return model_path(name) is not None


def speaker_model_files() -> tuple[Path, Path]:
    paths = []
    for name in (SPEAKER_SEGMENTATION, SPEAKER_EMBEDDING):
        path = model_path(name)
        if path is None:
            raise RuntimeError(f"Download {SPEAKER_SEGMENTATION} and {SPEAKER_EMBEDDING} from Models to enable speaker labels.")
        onnx_file = CATALOG[name].onnx_file
        paths.append(path / onnx_file if onnx_file else path)
    return paths[0], paths[1]


def _size(name: str, path: Path) -> int:
    if path.is_file():
        return path.stat().st_size
    return sum(p.stat().st_size for p in _repo_dir(name).rglob("*") if p.is_file() and not p.is_symlink())


def list_models() -> list[ModelInfo]:
    with _lock:
        downloads = dict(_downloads)
    out = []
    for name, spec in CATALOG.items():
        path = model_path(name)
        dl = next((state for alias, state in downloads.items()
                   if MODEL_FILES[alias] == MODEL_FILES[name] and state.get("error") is None),
                  downloads.get(name, {}))
        out.append(ModelInfo(
            name=name, downloaded=path is not None,
            downloading=bool(dl) and dl.get("error") is None,
            download_progress=dl.get("progress"), download_error=dl.get("error"),
            size_bytes=_size(name, path) if path is not None else None,
            engine=spec.engine, description=spec.description, languages=list(spec.languages),
            supports_language_hint=spec.language_hint,
            timestamps=spec.timestamps and spec.role == "transcription",
            license=spec.license, model_url=f"https://huggingface.co/{spec.repo}",
            vram_estimate=spec.vram, recommended=spec.recommended,
            is_default=name == settings.default_model,
            role=spec.role, alignment_model=spec.alignment_model,
            alignment_downloaded=bool(spec.alignment_model) and is_downloaded(spec.alignment_model),
            timestamp_languages=list(spec.timestamp_languages),
        ))
    return out


def is_downloading(name: str) -> bool:
    with _lock:
        return any(MODEL_FILES.get(alias) == MODEL_FILES.get(name) and not state.get("error")
                   for alias, state in _downloads.items())


def _make_progress_class(name: str):
    bar_lock = threading.Lock()
    byte_bars: list = []
    file_bars: list = []
    last_published = -1.0
    last_published_at = 0.0

    def report() -> None:
        nonlocal last_published, last_published_at
        with bar_lock:
            bars = [b for b in byte_bars if (b.total or 0) > 0]
            if not bars:
                bars = [b for b in file_bars if (b.total or 0) > 0]
            if not bars:
                return
            total = sum(b.total for b in bars)
            done = sum(min(b.n or 0, b.total) for b in bars)
            ratio = min(done / total, 0.99) if total > 0 else 0.0
            now = time.monotonic()
            should_publish = (
                abs(ratio - last_published) >= 0.02
                or now - last_published_at >= 0.5
            )
            if should_publish:
                last_published = ratio
                last_published_at = now

        with _lock:
            state = _downloads.get(name)
            if state is not None and state.get("error") is None:
                state["progress"] = round(ratio, 4)
        if should_publish:
            broker.publish({"event": "models"})

    class _DownloadProgressBar(hf_tqdm):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            is_bytes = kwargs.get("unit") == "B" or bool(kwargs.get("unit_scale"))
            with bar_lock:
                (byte_bars if is_bytes else file_bars).append(self)

        def update(self, n=1):
            result = super().update(n)
            report()
            return result

        def close(self):
            try:
                super().close()
            finally:
                report()

    return _DownloadProgressBar


def _download_snapshot(name: str) -> None:
    spec = CATALOG[name]
    settings.models_dir.mkdir(parents=True, exist_ok=True)
    # Avoid duplicate .nemo/GGUF/PyTorch weights in repositories which offer
    # multiple runtimes. Never download or execute remote Python code.
    patterns = ["*.json", "*.txt", "*.model", "*.jinja", "*.safetensors", "README.md", "LICENSE*", "NOTICE*"]
    if spec.onnx_file:
        patterns = [spec.onnx_file, "README.md", "LICENSE*", "NOTICE*"]
    elif spec.engine == "faster-whisper":
        patterns += ["model.bin", "vocabulary.*"]
    snapshot = Path(snapshot_download(
        repo_id=spec.repo,
        cache_dir=str(settings.models_dir),
        allow_patterns=patterns,
        tqdm_class=_make_progress_class(name),
    ))
    files = [str(p.relative_to(snapshot)) for p in snapshot.rglob("*") if p.is_file()]
    if spec.onnx_file:
        if spec.onnx_file not in files:
            raise RuntimeError(f"Downloaded snapshot is missing {spec.onnx_file}")
    elif "config.json" not in files or not any(f == "model.bin" or f.endswith(".safetensors") for f in files):
        raise RuntimeError("Downloaded snapshot is missing model weights or configuration")
    payload = json.dumps({"revision": snapshot.name, "files": files})
    for alias in aliases(name):
        manifest = _manifest(alias)
        manifest.parent.mkdir(parents=True, exist_ok=True)
        temporary = manifest.with_suffix(".tmp")
        temporary.write_text(payload)
        temporary.replace(manifest)


def _run_download(name: str) -> None:
    repo, file = MODEL_FILES[name]
    try:
        if file is None:
            _download_snapshot(name)
        else:
            hf_hub_download(
                repo_id=repo,
                filename=file,
                local_dir=str(_repo_dir(name)),
                tqdm_class=_make_progress_class(name),
            )
            if not is_downloaded(name):
                raise RuntimeError(f"Download finished without {file}")
        with _lock:
            for alias in aliases(name):
                _downloads.pop(alias, None)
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
        if any(MODEL_FILES[n] == MODEL_FILES[name] and not dl.get("error") for n, dl in _downloads.items()):
            return
        if is_downloaded(name):
            return
        _downloads[name] = {"progress": None, "error": None}
    threading.Thread(target=_run_download, args=(name,), daemon=True).start()


def delete_model(name: str) -> bool:
    if name not in MODEL_FILES:
        return False
    with _lock:
        names = aliases(name)
        if any(n in _downloads and not _downloads[n].get("error") for n in names):
            raise ValueError("Model is currently downloading")
        file = MODEL_FILES[name][1]
        directory = _repo_dir(name)
        if file is None:
            if not directory.exists():
                return False
            shutil.rmtree(directory)
            for alias in names:
                _manifest(alias).unlink(missing_ok=True)
        else:
            path = directory / file
            if not path.is_file():
                return False
            path.unlink()
            metadata = directory / ".cache" / "huggingface" / "download"
            for leftover in metadata.glob(f"{file}.*"):
                leftover.unlink(missing_ok=True)
            if not any(p.is_file() for p in directory.rglob("*") if ".cache" not in p.parts):
                shutil.rmtree(directory, ignore_errors=True)
        for alias in names:
            _downloads.pop(alias, None)
    return True
