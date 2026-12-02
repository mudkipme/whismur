"""Explicit downloads and offline, complete-snapshot resolution for every engine."""
from __future__ import annotations

import json
import logging
import shutil
import threading
import time
from pathlib import Path

from huggingface_hub import snapshot_download
from huggingface_hub.utils import tqdm as hf_tqdm

from .catalog import CATALOG, SPEAKER_EMBEDDING, SPEAKER_SEGMENTATION, runtime_available
from .config import settings
from .events import broker
from .schemas import ModelInfo

logger = logging.getLogger(__name__)
MODEL_REPOS = {name: spec.repo for name, spec in CATALOG.items()}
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


def speaker_model_files() -> tuple[Path, Path]:
    if not runtime_available(CATALOG[SPEAKER_SEGMENTATION]):
        raise RuntimeError("Install the CUDA sherpa-onnx wheel from backend/requirements.txt to enable speaker labels.")
    segmentation = model_path(SPEAKER_SEGMENTATION)
    embedding = model_path(SPEAKER_EMBEDDING)
    if segmentation is None or embedding is None:
        raise RuntimeError(f"Download {SPEAKER_SEGMENTATION} and {SPEAKER_EMBEDDING} from Models to enable speaker labels.")
    return segmentation / CATALOG[SPEAKER_SEGMENTATION].onnx_file, embedding / CATALOG[SPEAKER_EMBEDDING].onnx_file


def _dir_size(path: Path) -> int:
    return sum(p.stat().st_size for p in path.rglob("*") if p.is_file() and not p.is_symlink())


def list_models() -> list[ModelInfo]:
    with _lock:
        downloads = dict(_downloads)
    repo_sizes: dict[str, int] = {}
    aligner_ready: dict[str, bool] = {}
    out = []
    for name, spec in CATALOG.items():
        downloaded = is_downloaded(name)
        dl = next((state for alias, state in downloads.items()
                   if MODEL_REPOS[alias] == spec.repo and state.get("error") is None),
                  downloads.get(name, {}))
        directory = _model_dir(name)
        size_bytes = None
        if downloaded and directory is not None:
            if spec.repo not in repo_sizes:
                repo_sizes[spec.repo] = _dir_size(directory)
            size_bytes = repo_sizes[spec.repo]
        alignment_downloaded = False
        if spec.alignment_model:
            if spec.alignment_model not in aligner_ready:
                aligner_ready[spec.alignment_model] = is_downloaded(spec.alignment_model)
            alignment_downloaded = aligner_ready[spec.alignment_model]
        out.append(ModelInfo(
            name=name, downloaded=downloaded,
            downloading=bool(dl) and dl.get("error") is None,
            download_progress=dl.get("progress"), download_error=dl.get("error"),
            size_bytes=size_bytes,
            engine=spec.engine, description=spec.description, languages=list(spec.languages),
            supports_language_hint=spec.language_hint,
            output_formats=(["txt", "srt", "vtt"] if spec.timestamps else ["txt"]) if spec.role == "transcription" else [],
            license=spec.license, model_url=f"https://huggingface.co/{spec.repo}",
            vram_estimate=spec.vram, recommended=spec.recommended,
            runtime_available=runtime_available(spec), is_default=name == settings.default_model,
            role=spec.role, alignment_model=spec.alignment_model,
            alignment_downloaded=alignment_downloaded,
            timestamp_languages=list(spec.timestamp_languages),
        ))
    return out


def is_downloading(name: str) -> bool:
    with _lock:
        return any(MODEL_REPOS.get(alias) == MODEL_REPOS.get(name) and not state.get("error")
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


def _run_download(name: str) -> None:
    spec = CATALOG[name]
    try:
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
        aliases = [n for n in CATALOG if MODEL_REPOS[n] == spec.repo]
        payload = json.dumps({"revision": snapshot.name, "files": files})
        for alias in aliases:
            manifest = _manifest(alias)
            manifest.parent.mkdir(parents=True, exist_ok=True)
            temporary = manifest.with_suffix(".tmp")
            temporary.write_text(payload)
            temporary.replace(manifest)
        with _lock:
            for alias in aliases:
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
        # Aliases can point to the same cache directory.
        if any(MODEL_REPOS[n] == MODEL_REPOS[name] and not dl.get("error") for n, dl in _downloads.items()):
            return
        if is_downloaded(name):
            return
        _downloads[name] = {"progress": None, "error": None}
    threading.Thread(target=_run_download, args=(name,), daemon=True).start()


def delete_model(name: str) -> bool:
    directory = _model_dir(name)
    if directory is None:
        return False
    with _lock:
        aliases = [n for n in CATALOG if MODEL_REPOS[n] == MODEL_REPOS[name]]
        if any(n in _downloads and not _downloads[n].get("error") for n in aliases):
            raise ValueError("Model is currently downloading")
        if not directory.exists():
            return False
        shutil.rmtree(directory)
        for alias in aliases:
            _manifest(alias).unlink(missing_ok=True)
            _downloads.pop(alias, None)
    return True
