"""Serialized GPU inference on the configured backend (CUDA or Vulkan).

A single process-wide :class:`Transcriber` lazily loads one ASR model at
a time and keeps it resident (optionally) so consecutive tasks using the same
model don't pay reload cost. The GPU worker is the only caller, so model access
is naturally serialized.
"""
from __future__ import annotations

import logging
import time
from typing import Callable, List, Optional

from .config import settings
from .catalog import CATALOG, validate_options
from .gpu import gpu_available, gpu_memory, no_gpu_message
from .model_manager import model_path, speaker_model_files
from .segments import Segment

logger = logging.getLogger(__name__)


class CancelledError(Exception):
    """Raised inside transcription when a cancel was requested."""


class NoGpuError(RuntimeError):
    """Raised when no usable GPU is available (this app is GPU-only)."""

    def __init__(self) -> None:
        super().__init__(no_gpu_message())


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
        if self._model is not None:
            logger.info("Freeing model %s from VRAM", self._model_name)
            self._model.release()
        self._model = None
        self._model_name = None

    def _load(self, model_name: str):
        if self._model is not None and self._model_name == model_name:
            return self._model

        if not gpu_available():
            raise NoGpuError()

        # Free the previous model's VRAM *before* allocating the next one, so
        # switching models doesn't transiently hold both in memory.
        self._free()

        path = model_path(model_name)
        if path is None:
            raise RuntimeError(f"Model '{model_name}' is missing or incomplete. Download it again.")
        from .backends import load

        logger.info("Loading model %s on %s", model_name, settings.backend)
        self._model = load(model_name, path)
        self._model_name = model_name
        return self._model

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
        ``should_cancel`` is polled per chunk; returning True raises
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
        # CUDA speaker detection runs on the GPU too, so it gets the GPU to itself.
        gpu_diarization = speaker_labels and settings.backend == "cuda"
        if gpu_diarization or self._model_name != model_name:
            self._free()
            self._wait_for_vram(model_name, check_cancel, on_wait)
        speakers = None
        if speaker_labels:
            from .speaker_labels import detect_speakers

            if gpu_diarization and not gpu_available():
                raise NoGpuError()
            speakers = detect_speakers(audio_path, speaker_model_files(), check_cancel)
            if on_progress is not None:
                report_progress = on_progress
                report_progress(0.2)
                on_progress = lambda ratio: report_progress(0.2 + 0.8 * ratio)
        model = self._load(model_name)
        options = {"speaker_at": speakers.speaker_at} if speakers is not None else {}
        if alignment_path is not None:
            options["alignment_path"] = alignment_path
        try:
            check_cancel()
            return TranscriptionResult(*model.transcribe(audio_path, language, on_progress, check_cancel, **options))
        finally:
            # The two-pass backend releases ASR before loading alignment.
            # It cannot remain cached as a ready ASR model after that.
            if alignment_path is not None:
                self._free()


# Process-wide singleton (the GPU worker is the only consumer).
transcriber = Transcriber()
