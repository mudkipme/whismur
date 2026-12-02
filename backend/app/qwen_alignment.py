"""Qwen's separate forced aligner and punctuation-preserving subtitle cues."""
import gc
import math
import unicodedata

from .audio_chunks import SAMPLE_RATE
from .catalog import ALIGNMENT_LANGUAGES
from .subtitles import Segment


def aligned_segments(transcript, tokens, offset, duration, speaker_at=None):
    """Map cleaned aligner words back to the original text, including CJK spacing.

    The upstream processor removes punctuation before alignment. Match its kept
    characters explicitly so unexpected tokenizer changes fail instead of losing
    or repeating transcript text in subtitle cues.
    """
    def kept(char):
        return char == "'" or unicodedata.category(char)[0] in ('L', 'N')

    positions = [i for i, char in enumerate(transcript) if kept(char)]
    cleaned = ''.join(transcript[i] for i in positions)
    if not tokens or ''.join(t['text'] for t in tokens) != cleaned:
        raise RuntimeError("Qwen alignment could not match the transcript. Try TXT or another transcription model.")
    parts = []
    cursor = source_start = 0
    previous_end = 0.0
    for token in tokens:
        cursor += len(token['text'])
        source_end = positions[cursor] if cursor < len(positions) else len(transcript)
        start, end = float(token['start_time']), float(token['end_time'])
        if not math.isfinite(start) or not math.isfinite(end):
            raise RuntimeError("Qwen returned invalid alignment timestamps.")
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
        raise RuntimeError("Qwen could not determine subtitle timing. Try TXT or another transcription model.")
    for cue in cues:
        cue.text = cue.text.strip()
    return cues


class QwenAligner:
    def __init__(self, path):
        import torch
        from transformers import AutoModelForTokenClassification, AutoProcessor

        dtype = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
        self.processor = AutoProcessor.from_pretrained(str(path), local_files_only=True, trust_remote_code=False)
        self.model = AutoModelForTokenClassification.from_pretrained(
            str(path), local_files_only=True, trust_remote_code=False, dtype=dtype,
        ).to('cuda').eval()

    def align(self, samples, transcript, language, offset, *, speaker_at=None):
        import torch

        if language not in ALIGNMENT_LANGUAGES:
            raise ValueError(f"Qwen cannot align detected language '{language or 'unknown'}'. Choose TXT with speaker labels off or set English / Chinese explicitly.")
        inputs, word_lists = self.processor.prepare_forced_aligner_inputs(
            audio=samples, transcript=transcript, language=language,
        )
        inputs = inputs.to(self.model.device, self.model.dtype)
        with torch.inference_mode():
            output = self.model(**inputs)
        tokens = self.processor.decode_forced_alignment(
            logits=output.logits, input_ids=inputs['input_ids'], word_lists=word_lists,
            timestamp_token_id=self.model.config.timestamp_token_id,
        )[0]
        return aligned_segments(transcript, tokens, offset, len(samples) / SAMPLE_RATE, speaker_at)

    def release(self):
        import torch

        self.model = self.processor = None
        gc.collect()
        torch.cuda.empty_cache()
