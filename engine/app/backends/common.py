"""Chunked ASR with an optional forced-alignment pass, shared by both runtimes."""
from collections import Counter

import numpy as np

from ..audio_chunks import SAMPLE_RATE, decoded_audio, iter_chunks
from ..catalog import ALIGNMENT_LANGUAGES
from ..config import settings
from ..segments import Segment


def timed_segments(tokens, offset, duration, speaker_at=None):
    """Group ``(text, start, end)`` tokens into readable subtitle cues."""
    segments = []
    text = ""
    start = end = 0.0
    speaker = None
    for part, token_start, token_end in tokens:
        token_start = max(0.0, min(float(token_start), duration))
        token_end = max(token_start, min(float(token_end), duration))
        next_speaker = speaker
        word_start = not text or part.startswith(' ')
        if speaker_at is not None and word_start:
            next_speaker = speaker_at(offset + token_start, offset + token_end)
        if text and word_start and (next_speaker != speaker or len(text) >= 72 or token_end - start > 6):
            segments.append(Segment(offset + start, offset + min(duration, max(end, start + 0.01)), text.strip(), speaker))
            text = ""
        if not text:
            start = token_start
            speaker = next_speaker
        text += part
        end = max(end, token_end)
    if text.strip():
        segments.append(Segment(offset + start, offset + min(duration, max(end, start + 0.01)), text.strip(), speaker))
    return segments


class ChunkedBackend:
    """Qwen, Parakeet and Granite: ``settings.chunk_seconds`` chunks through
    ``_infer``, then Qwen's aligner from ``_aligner``."""

    def release(self):
        raise NotImplementedError

    def _infer(self, samples, offset, language, check_cancel, speaker_at=None):
        """Return the chunk's segments and the detected language."""
        raise NotImplementedError

    def _aligner(self, path):
        raise NotImplementedError

    def transcribe(self, path, language, on_progress, check_cancel, *, alignment_path=None, speaker_at=None):
        """Chunked ASR, then (with ``alignment_path``) a second pass that
        replaces each alignable chunk with word-timed cues. Chunks the aligner
        cannot handle keep their chunk-level timing."""
        chunks = []
        aligned_chunks = set()
        languages = Counter()
        align = alignment_path is not None and (language is None or language in ALIGNMENT_LANGUAGES)
        with decoded_audio(path, check_cancel) as audio:
            duration = audio.getnframes() / audio.getframerate()
            for offset, samples in iter_chunks(audio, settings.chunk_seconds):
                check_cancel()
                chunk_segments, detected = self._infer(samples, offset, language, check_cancel, None if align else speaker_at)
                check_cancel()
                chunks.append((offset, len(samples), chunk_segments, detected))
                if detected:
                    languages[detected] += len(samples)
                if on_progress:
                    on_progress(min((offset + len(samples) / SAMPLE_RATE) / duration, 1.0) * (0.7 if align else 1.0))
            alignable = [i for i, (_, _, chunk_segments, detected) in enumerate(chunks)
                         if align and chunk_segments and detected in ALIGNMENT_LANGUAGES]
            if align:
                # Keep only text and disk-backed audio between passes. Never
                # hold ASR and alignment weights on the GPU simultaneously.
                self.release()
                check_cancel()
            if alignable:
                from ..qwen_alignment import AlignmentError

                aligner = self._aligner(alignment_path)
                try:
                    for done, index in enumerate(alignable, start=1):
                        check_cancel()
                        offset, count, chunk_segments, detected = chunks[index]
                        audio.setpos(round(offset * SAMPLE_RATE))
                        samples = np.frombuffer(audio.readframes(count), dtype="<i2").astype(np.float32) / 32768
                        text = " ".join(s.text for s in chunk_segments)
                        try:
                            aligned = aligner.align(samples, text, detected, offset, speaker_at=speaker_at)
                        except AlignmentError:
                            aligned = None
                        if aligned:
                            chunks[index] = (offset, count, aligned, detected)
                            aligned_chunks.add(index)
                        check_cancel()
                        if on_progress:
                            on_progress(0.7 + 0.3 * done / len(alignable))
                finally:
                    aligner.release()
        segments = []
        for index, (_, _, chunk_segments, _) in enumerate(chunks):
            if align and speaker_at is not None and index not in aligned_chunks:
                for segment in chunk_segments:
                    segment.speaker = speaker_at(segment.start, segment.end)
            segments.extend(chunk_segments)
        check_cancel()
        if on_progress:
            on_progress(1.0)
        detected = language or (languages.most_common(1)[0][0] if languages else None)
        return segments, detected, None, duration
