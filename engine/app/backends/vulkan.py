"""Whisper, Qwen3-ASR and Parakeet on any Vulkan GPU through CrispASR (ggml)."""
import os

import numpy as np

from ..audio_chunks import SAMPLE_RATE, decoded_audio
from ..catalog import ALIGNMENT_LANGUAGES, CATALOG, QWEN_LANGUAGES
from ..qwen_alignment import AlignmentError, aligned_segments
from ..segments import Segment
from .common import ChunkedBackend, timed_segments

WHISPER_WINDOW_SECONDS = 30
BEAM_SEARCH = 1  # CRISPASR_SAMPLING_BEAM_SEARCH, beam size 5
THREADS = min(8, os.cpu_count() or 4)
# whisper.cpp alignment-head presets for DTW token timestamps; distilled
# models have no preset, so they use all heads of their two decoder layers.
DTW_PRESETS = {
    "tiny.en": 3, "tiny": 4, "base.en": 5, "base": 6, "small.en": 7, "small": 8, "medium.en": 9, "medium": 10,
    "large-v1": 11, "large-v2": 12, "large-v3": 13, "large": 13, "large-v3-turbo": 14, "turbo": 14,
}


def transcript_language(text):
    """CrispASR drops the language Qwen detects, so identify it from the text."""
    from fast_langdetect import detect

    result = detect(text.replace("\n", " "), model="lite", k=1)
    code = result[0]["lang"] if result else None
    code = {"tl": "fil"}.get(code, code)
    return code if code in QWEN_LANGUAGES else None


def _tokens(result):
    return [(t.text, t.start, t.end) for t in result.tokens if t.text and t.has_timestamps]


def _whisper_tokens(result):
    """Whisper tokens timed by DTW. Byte-level BPE can split a character
    across tokens, so raw bytes are joined until they decode."""
    tokens = []
    pending = b""
    previous = result.start
    for token in result.tokens:
        if token.raw_text.startswith(b"[_"):
            continue
        pending += token.raw_text
        time = token.dtw_time if token.dtw_time is not None else token.end
        try:
            text = pending.decode()
        except UnicodeDecodeError:
            continue
        if text and time is not None:
            time = max(previous, time)
            tokens.append((text, previous, time))
            previous = time
        pending = b""
    return tokens


def _silent(samples):
    # Digital silence makes the decoders hallucinate stock phrases.
    return not len(samples) or np.max(np.abs(samples)) < 1e-3


class WhisperBackend:
    def __init__(self, name, path):
        import crispasr

        preset = DTW_PRESETS.get(name)
        self.session = crispasr.CrispASR(
            str(path), dtw=True, dtw_aheads_preset=preset or 1, dtw_n_top=1 if preset else 2,
        )

    def release(self):
        if self.session is not None:
            self.session.close()
            self.session = None

    def transcribe(self, path, language, on_progress, check_cancel, *, alignment_path=None, speaker_at=None):
        """Whisper's own 30-second windows. A window that ends mid-segment
        resumes at that segment, as whisper's seek does, instead of cutting
        speech at a fixed boundary."""
        segments = []
        detected = language
        with decoded_audio(path, check_cancel) as audio:
            total = audio.getnframes()
            duration = total / SAMPLE_RATE
            position = 0
            while position < total:
                check_cancel()
                audio.setpos(position)
                samples = np.frombuffer(audio.readframes(WHISPER_WINDOW_SECONDS * SAMPLE_RATE), dtype="<i2")
                samples = samples.astype(np.float32) / 32768
                offset = position / SAMPLE_RATE
                results = [] if _silent(samples) else [r for r in self.session.transcribe_pcm(
                    samples, language=detected or "auto", strategy=BEAM_SEARCH,
                    decode_options={"token_timestamps": True},
                ) if r.text.strip()]
                check_cancel()
                advance = len(samples)
                if position + advance < total and len(results) > 1:
                    resume = round(results[-1].start * SAMPLE_RATE)
                    if results[-1].end >= advance / SAMPLE_RATE - 1 and 0 < resume < advance:
                        advance = resume
                        results.pop()
                if results and detected is None:
                    # Lock the first detected language so later windows don't drift.
                    detected = self.session.detected_language
                for result in results:
                    start, end = offset + result.start, offset + min(result.end, len(samples) / SAMPLE_RATE)
                    tokens = _whisper_tokens(result) if speaker_at is not None else []
                    if tokens:
                        segments.extend(timed_segments(tokens, offset, len(samples) / SAMPLE_RATE, speaker_at))
                    else:
                        speaker = speaker_at(start, end) if speaker_at is not None else None
                        segments.append(Segment(start, end, result.text.strip(), speaker))
                position += advance
                if on_progress:
                    on_progress(min(position / total, 1.0))
        check_cancel()
        if on_progress:
            on_progress(1.0)
        return segments, None if detected == "unknown" else detected, None, duration


class SessionBackend(ChunkedBackend):
    def __init__(self, name, path):
        import crispasr

        self.engine = CATALOG[name].engine
        self.session = crispasr.Session(str(path), n_threads=THREADS, use_gpu=True)

    def release(self):
        if self.session is not None:
            self.session.close()
            self.session = None

    def _aligner(self, path):
        return QwenAligner(path)

    def _infer(self, samples, offset, language, check_cancel, speaker_at=None):
        duration = len(samples) / SAMPLE_RATE
        if _silent(samples):
            return [], None
        results = self.session.transcribe(samples, language=language)
        if self.engine == "qwen3-asr":
            text = " ".join(r.text for r in results).strip()
            detected = language or (transcript_language(text) if text else None)
            # Chunk-level timing; Qwen refines it with forced alignment when available.
            return ([Segment(offset, offset + duration, text)] if text else []), detected
        tokens = [token for result in results for token in _tokens(result)]
        return timed_segments(tokens, offset, duration, speaker_at), None


class QwenAligner:
    def __init__(self, path):
        self.path = str(path)

    def align(self, samples, transcript, language, offset, *, speaker_at=None):
        import crispasr

        if language not in ALIGNMENT_LANGUAGES:
            raise AlignmentError(f"Qwen cannot align language '{language or 'unknown'}'.")
        words = crispasr.align_words(self.path, transcript, samples)
        return aligned_segments(
            transcript, [(w.text, w.start, w.end) for w in words], offset, len(samples) / SAMPLE_RATE, speaker_at,
        )

    def release(self):
        import crispasr

        crispasr.free_aligner_cache()


def load(name, path):
    return (WhisperBackend if CATALOG[name].engine == "whisper" else SessionBackend)(name, path)
