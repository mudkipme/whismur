"""faster-whisper (CTranslate2) inference — GPU only.

A single process-wide :class:`Transcriber` lazily loads one ``WhisperModel`` at
a time and keeps it resident (optionally) so consecutive tasks using the same
model don't pay reload cost. The GPU worker is the only caller, so model access
is naturally serialized.
"""
from __future__ import annotations

import gc
import logging
from typing import Callable, List, Optional

import ctranslate2
from faster_whisper import WhisperModel

from .config import settings
from .subtitles import Segment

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


class TranscriptionResult:
    def __init__(
        self,
        segments: List[Segment],
        language: str,
        language_probability: float,
        duration: float,
    ) -> None:
        self.segments = segments
        self.language = language
        self.language_probability = language_probability
        self.duration = duration


class Transcriber:
    def __init__(self) -> None:
        self._model: Optional[WhisperModel] = None
        self._model_name: Optional[str] = None

    def is_loaded(self) -> bool:
        return self._model is not None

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

    def _load(self, model_name: str) -> WhisperModel:
        if self._model is not None and self._model_name == model_name:
            return self._model

        if not gpu_available():
            raise NoGpuError(
                "No CUDA device available. Whismur requires an NVIDIA GPU."
            )

        # Free the previous model's VRAM *before* allocating the next one, so
        # switching models doesn't transiently hold both in memory (avoids OOM
        # when going e.g. large-v3 -> large-v3).
        self._free()

        logger.info("Loading model %s on cuda (%s)", model_name, settings.compute_type)
        model = WhisperModel(
            model_size_or_path=model_name,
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

    def transcribe(
        self,
        audio_path: str,
        model_name: str,
        *,
        language: Optional[str] = None,
        on_progress: Optional[Callable[[float], None]] = None,
        should_cancel: Optional[Callable[[], bool]] = None,
    ) -> TranscriptionResult:
        """Transcribe an audio file.

        ``language=None`` auto-detects. ``on_progress`` receives a 0..1 ratio.
        ``should_cancel`` is polled per segment; returning True raises
        :class:`CancelledError`.
        """
        model = self._load(model_name)

        segments_gen, info = model.transcribe(
            audio_path,
            language=language,  # None -> auto-detect
            beam_size=5,
            vad_filter=True,
            word_timestamps=False,
        )

        duration = float(info.duration or 0.0)
        results: List[Segment] = []
        for seg in segments_gen:
            if should_cancel is not None and should_cancel():
                raise CancelledError()
            results.append(Segment(start=seg.start, end=seg.end, text=seg.text))
            if on_progress is not None and duration > 0:
                on_progress(min(seg.end / duration, 1.0))

        if on_progress is not None:
            on_progress(1.0)

        return TranscriptionResult(
            segments=results,
            language=info.language,
            language_probability=float(info.language_probability or 0.0),
            duration=duration,
        )


# Process-wide singleton (the GPU worker is the only consumer).
transcriber = Transcriber()
