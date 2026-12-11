"""Map forced-aligner words onto Qwen's transcript as punctuation-preserving cues."""
import math
import unicodedata

from .segments import Segment


class AlignmentError(RuntimeError):
    """The aligner output cannot be mapped onto the transcript."""


def _kept(char):
    return unicodedata.category(char)[0] in ('L', 'N')


def aligned_segments(transcript, words, offset, duration, speaker_at=None):
    """Map aligned ``(text, start, end)`` words back to the original text, including CJK spacing.

    Aligners drop punctuation and spacing. Their words must spell out exactly
    the letters and numbers of the transcript, so unexpected output fails
    instead of losing or repeating transcript text in subtitle cues.
    """
    positions = [i for i, char in enumerate(transcript) if _kept(char)]
    cleaned = ''.join(transcript[i] for i in positions)
    words = [(''.join(filter(_kept, text)), start, end) for text, start, end in words]
    if not words or ''.join(text for text, _, _ in words) != cleaned:
        raise AlignmentError("Qwen alignment could not match the transcript.")
    parts = []
    cursor = source_start = 0
    previous_end = 0.0
    for text, start, end in words:
        if not text:
            continue
        cursor += len(text)
        source_end = positions[cursor] if cursor < len(positions) else len(transcript)
        start, end = float(start), float(end)
        if not math.isfinite(start) or not math.isfinite(end):
            raise AlignmentError("Qwen returned invalid alignment timestamps.")
        start = min(duration, max(previous_end, start, 0.0))
        end = min(duration, max(start, end))
        parts.append((transcript[source_start:source_end], start, end))
        source_start, previous_end = source_end, end

    cues = []
    text = ''
    start = end = 0.0
    speaker = None
    limit = 42 if any('\u3400' <= char <= '\u9fff' for char in transcript) else 72

    def flush():
        if text.strip():
            cues.append(Segment(offset + start, offset + end, text, speaker))

    for part, word_start, word_end in parts:
        next_speaker = speaker
        if speaker_at is not None and (word_end > word_start or not text):
            next_speaker = speaker_at(offset + word_start, offset + word_end)
        if text and end > start and (
            next_speaker != speaker or len(text) + len(part) > limit or word_end - start > 6
            or word_start - end > 0.8 or text.rstrip().endswith(('.', '!', '?', '。', '！', '？'))
        ):
            flush()
            text = ''
        if not text:
            start = word_start
            speaker = next_speaker
        text += part
        end = word_end
    flush()
    # A zero-duration tail can be attached to the preceding cue without
    # inventing timing. An entirely unaligned transcript must fail explicitly.
    if cues and cues[-1].end <= cues[-1].start and len(cues) > 1:
        tail = cues.pop()
        cues[-1].text += tail.text
    if any(cue.end <= cue.start for cue in cues):
        raise AlignmentError("Qwen could not determine word timing.")
    for cue in cues:
        cue.text = cue.text.strip()
    return cues
