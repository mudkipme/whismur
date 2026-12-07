"""Serialized faster-whisper / native Transformers inference — GPU only.

A single process-wide :class:`Transcriber` lazily loads one ASR model at
a time and keeps it resident (optionally) so consecutive tasks using the same
model don't pay reload cost. The GPU worker is the only caller, so model access
is naturally serialized.
"""
from __future__ import annotations

import gc
import logging
import sys
import time
from typing import Callable, List, Optional

import ctranslate2
from faster_whisper import WhisperModel

from .config import settings
from .catalog import CATALOG, validate_options
from .model_manager import model_path, speaker_model_files
from .segments import Segment

logger = logging.getLogger(__name__)


class CancelledError(Exception):
    """Raised inside transcription when a cancel was requested."""


class NoGpuError(RuntimeError):
    """Raised when no CUDA device is available (this app is GPU-only)."""


def cuda_device_count() -> int:
    try:
        return ctranslate2.get_cuda_device_count()
    except Exception:  # pragma: no cover - defensive
        return 0


def gpu_available() -> bool:
    return cuda_device_count() > 0


def gpu_memory() -> Optional[tuple[int, int]]:
    """Free and total bytes on the first GPU, or None when NVML can't tell."""
    try:
        import pynvml

        pynvml.nvmlInit()
        try:
            info = pynvml.nvmlDeviceGetMemoryInfo(pynvml.nvmlDeviceGetHandleByIndex(0))
            return int(info.free), int(info.total)
        finally:
            pynvml.nvmlShutdown()
    except Exception:
        return None


_GB = 1024 ** 3
_VRAM_POLL_SECONDS = 2.0


class TranscriptionResult:
    def __init__(
        self,
        segments: List[Segment],
        language: Optional[str],
        language_probability: Optional[float],
        duration: float,
    ) -> None:
        self.segments = segments
        self.language = language
        self.language_probability = language_probability
        self.duration = duration


class Transcriber:
    def __init__(self) -> None:
        self._model = None
        self._model_name: Optional[str] = None

    def is_loaded(self) -> bool:
        return self._model is not None

    def loaded_model(self) -> Optional[str]:
        return self._model_name

    def _free(self) -> None:
        """Release the current model's VRAM.

        Dropping the only reference lets CPython refcounting run the
        CTranslate2 destructor immediately; gc.collect() also reclaims any
        reference cycles so the device memory is returned right away.
        """
        if self._model is not None:
            logger.info("Freeing model %s from VRAM", self._model_name)
        self._model = None
        self._model_name = None
        gc.collect()
        torch = sys.modules.get("torch")
        if torch is not None and torch.cuda.is_available():
            torch.cuda.empty_cache()

    def _load(self, model_name: str):
        if self._model is not None and self._model_name == model_name:
            return self._model

        if not gpu_available():
            raise NoGpuError(
                "No CUDA device available. Whismur requires an NVIDIA GPU."
            )

        # Free the previous model's VRAM *before* allocating the next one, so
        # switching models doesn't transiently hold both in memory (avoids OOM
        # when going e.g. large-v3 -> qwen3-asr-1.7b).
        self._free()

        path = model_path(model_name)
        if path is None:
            raise RuntimeError(f"Model '{model_name}' is missing or incomplete. Download it again.")
        if CATALOG[model_name].engine != "faster-whisper":
            from .transformer_backend import TransformerBackend
            self._model = TransformerBackend(model_name, path)
            self._model_name = model_name
            return self._model

        logger.info("Loading model %s on cuda (%s)", model_name, settings.compute_type)
        model = WhisperModel(
            model_size_or_path=str(path),
            device="cuda",
            compute_type=settings.compute_type,
            download_root=str(settings.models_dir),
            local_files_only=True,  # downloads are managed explicitly, not here
        )
        self._model = model
        self._model_name = model_name
        return model

    def unload(self) -> None:
        self._free()

    def _wait_for_vram(
        self,
        model_name: str,
        check_cancel: Callable[[], None],
        on_wait: Optional[Callable[[bool], None]],
    ) -> None:
        """Block until the GPU has room for the model, e.g. while a local LLM releases it."""
        need = CATALOG[model_name].vram_gb * _GB
        deadline = time.monotonic() + settings.vram_wait_seconds
        waiting = False
        try:
            while True:
                memory = gpu_memory()
                if memory is None or memory[0] >= need or memory[1] < need:
                    return
                if time.monotonic() >= deadline:
                    raise RuntimeError(
                        f"Not enough free GPU memory for {model_name}: it needs about {need / _GB:g} GB, "
                        f"{memory[0] / _GB:.1f} GB was still free after {settings.vram_wait_seconds // 60} minutes."
                    )
                if not waiting:
                    logger.info("Waiting for %g GB of free VRAM for %s (%.1f GB free)", need / _GB, model_name, memory[0] / _GB)
                    waiting = True
                    if on_wait is not None:
                        on_wait(True)
                stop = time.monotonic() + _VRAM_POLL_SECONDS
                while time.monotonic() < stop:
                    check_cancel()
                    time.sleep(0.25)
        finally:
            if waiting and on_wait is not None:
                on_wait(False)

    def transcribe(
        self,
        audio_path: str,
        model_name: str,
        *,
        language: Optional[str] = None,
        speaker_labels: bool = False,
        on_progress: Optional[Callable[[float], None]] = None,
        should_cancel: Optional[Callable[[], bool]] = None,
        on_wait: Optional[Callable[[bool], None]] = None,
    ) -> TranscriptionResult:
        """Transcribe an audio file.

        ``language=None`` auto-detects. ``on_progress`` receives a 0..1 ratio.
        ``should_cancel`` is polled per segment; returning True raises
        :class:`CancelledError`. Qwen uses its aligner whenever it is downloaded.
        ``on_wait`` is told when the job starts and stops waiting for free VRAM.
        """
        def check_cancel():
            if should_cancel is not None and should_cancel():
                raise CancelledError()

        check_cancel()
        validate_options(model_name, language, speaker_labels)
        alignment_path = None
        aligner = CATALOG[model_name].alignment_model
        if aligner:
            alignment_path = model_path(aligner)
            if alignment_path is None and speaker_labels:
                raise RuntimeError(f"Download '{aligner}' from Models for Qwen speaker labels.")
        if speaker_labels or self._model_name != model_name:
            self._free()
            self._wait_for_vram(model_name, check_cancel, on_wait)
        speakers = None
        if speaker_labels:
            if not gpu_available():
                raise NoGpuError(
                    "No CUDA device available. Whismur requires an NVIDIA GPU."
                )
            self._free()
            from .speaker_labels import detect_speakers

            speakers = detect_speakers(audio_path, speaker_model_files(), check_cancel)
            if on_progress is not None:
                report_progress = on_progress
                report_progress(0.2)
                on_progress = lambda ratio: report_progress(0.2 + 0.8 * ratio)
        model = self._load(model_name)
        speaker_options = {"speaker_at": speakers.speaker_at} if speakers is not None else {}
        if alignment_path is not None:
            try:
                check_cancel()
                return TranscriptionResult(*model.transcribe(
                    audio_path, language, on_progress, check_cancel, alignment_path=alignment_path, **speaker_options,
                ))
            finally:
                # The two-pass backend releases ASR before loading alignment.
                # It cannot remain cached as a ready ASR model after that.
                model.release()
                self._free()
        check_cancel()
        if CATALOG[model_name].engine != "faster-whisper":
            return TranscriptionResult(*model.transcribe(audio_path, language, on_progress, check_cancel, **speaker_options))

        segments_gen, info = model.transcribe(
            audio_path,
            language=language,  # None -> auto-detect
            beam_size=5,
            vad_filter=True,
            word_timestamps=speaker_labels,
        )

        duration = float(info.duration or 0.0)
        results: List[Segment] = []
        for seg in segments_gen:
            check_cancel()
            if speakers is not None:
                results.extend(speakers.whisper_segments(seg))
            else:
                results.append(Segment(start=seg.start, end=seg.end, text=seg.text))
            if on_progress is not None and duration > 0:
                on_progress(min(seg.end / duration, 1.0))

        check_cancel()
        if on_progress is not None:
            on_progress(1.0)

        return TranscriptionResult(
            segments=results,
            language=info.language,
            language_probability=(
                float(info.language_probability)
                if info.language_probability is not None
                else None
            ),
            duration=duration,
        )


# Process-wide singleton (the GPU worker is the only consumer).
transcriber = Transcriber()
