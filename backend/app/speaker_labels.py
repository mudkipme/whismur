"""Local speaker diarization and timestamp matching."""
from bisect import bisect_left, bisect_right
from itertools import accumulate
from pathlib import Path
import json
import subprocess
import sys
import tempfile
import wave

import numpy as np

from .audio_chunks import decoded_wav
from .subtitles import Segment


class SpeakerLabels:
    def __init__(self, turns: list[tuple[float, float, int]]):
        self.turns = sorted(turns)
        self.starts = [start for start, _, _ in self.turns]
        self.max_ends = list(accumulate((end for _, end, _ in self.turns), max))
        self.labels: dict[int, str] = {}

    def speaker_at(self, start: float, end: float) -> str:
        tolerance = 0.25
        first = bisect_left(self.max_ends, start - tolerance)
        last = bisect_right(self.starts, end + tolerance)
        best_speaker = None
        best_score = -float("inf")
        for turn_start, turn_end, speaker in self.turns[first:last]:
            overlap = min(end, turn_end) - max(start, turn_start)
            if overlap > best_score:
                best_speaker, best_score = speaker, overlap
        if best_speaker is None:
            return "Unknown speaker"
        if best_speaker not in self.labels:
            self.labels[best_speaker] = f"Speaker {len(self.labels) + 1}"
        return self.labels[best_speaker]

    def whisper_segments(self, segment) -> list[Segment]:
        words = segment.words
        if not words or "".join(word.word for word in words).strip() != segment.text.strip():
            return [Segment(segment.start, segment.end, segment.text, self.speaker_at(segment.start, segment.end))]
        cues: list[Segment] = []
        for word in words:
            speaker = cues[-1].speaker if cues and word.end <= word.start else self.speaker_at(word.start, word.end)
            if cues and speaker == cues[-1].speaker:
                cues[-1].end = max(cues[-1].end, word.end)
                cues[-1].text += word.word
            else:
                cues.append(Segment(word.start, word.end, word.word, speaker))
        if len(cues) == 1:
            cues[0].start, cues[0].end = segment.start, segment.end
        return cues


def detect_speakers(path, model_files, check_cancel) -> SpeakerLabels:
    with decoded_wav(path, check_cancel) as wav_path, tempfile.TemporaryFile() as output, tempfile.TemporaryFile() as errors:
        # The native binding holds the GIL during inference. A child process
        # keeps the API responsive and lets cancellation stop the whole pass.
        process = subprocess.Popen(
            [sys.executable, "-m", "app.speaker_labels", wav_path, *(str(path.resolve()) for path in model_files)],
            cwd=Path(__file__).resolve().parents[1],
            stdout=output, stderr=errors,
        )
        try:
            while process.poll() is None:
                check_cancel()
                try:
                    process.wait(timeout=0.2)
                except subprocess.TimeoutExpired:
                    pass
            check_cancel()
            if process.returncode:
                errors.seek(0)
                detail = errors.read(4096).decode(errors="replace").strip()
                raise RuntimeError(f"Speaker detection failed ({process.returncode}). {detail}")
            output.seek(0)
            return SpeakerLabels(json.load(output))
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()


def _detect(wav_path, segmentation_path, embedding_path):
    import sherpa_onnx

    with wave.open(wav_path, "rb") as audio:
        samples = np.frombuffer(audio.readframes(audio.getnframes()), dtype="<i2").astype(np.float32)
    if samples.size == 0:
        return []
    samples /= 32768
    config = sherpa_onnx.OfflineSpeakerDiarizationConfig(
        segmentation=sherpa_onnx.OfflineSpeakerSegmentationModelConfig(
            pyannote=sherpa_onnx.OfflineSpeakerSegmentationPyannoteModelConfig(model=segmentation_path),
            provider="cuda",
        ),
        embedding=sherpa_onnx.SpeakerEmbeddingExtractorConfig(
            model=embedding_path,
            provider="cuda",
        ),
        clustering=sherpa_onnx.FastClusteringConfig(num_clusters=-1, threshold=0.5),
    )
    if not config.validate():
        raise RuntimeError("Invalid speaker detection models. Download them again from Models.")
    diarizer = sherpa_onnx.OfflineSpeakerDiarization(config)
    return [(turn.start, turn.end, turn.speaker) for turn in diarizer.process(samples).sort_by_start_time()]


if __name__ == "__main__":
    json.dump(_detect(*sys.argv[1:]), sys.stdout)
