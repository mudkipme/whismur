"""faster-whisper (CTranslate2) and native Transformers models on an NVIDIA GPU."""
import gc

from ..audio_chunks import SAMPLE_RATE
from ..catalog import ALIGNMENT_LANGUAGES, CATALOG
from ..config import settings
from ..qwen_alignment import AlignmentError, aligned_segments
from ..segments import Segment
from .common import ChunkedBackend, timed_segments

# Model output language names are normalized to the API's ISO codes.
LANGUAGE_CODES = dict(zip(
    ['Chinese', 'English', 'Cantonese', 'Arabic', 'German', 'French', 'Spanish',
     'Portuguese', 'Indonesian', 'Italian', 'Korean', 'Russian', 'Thai', 'Vietnamese',
     'Japanese', 'Turkish', 'Hindi', 'Malay', 'Dutch', 'Swedish', 'Danish', 'Finnish',
     'Polish', 'Czech', 'Filipino', 'Persian', 'Greek', 'Hungarian', 'Macedonian', 'Romanian'],
    CATALOG['qwen3-asr-1.7b'].languages,
))


def whisper_segments(segment, speaker_at) -> list[Segment]:
    """Split a Whisper segment where its words change speaker."""
    words = segment.words
    if not words or "".join(word.word for word in words).strip() != segment.text.strip():
        return [Segment(segment.start, segment.end, segment.text, speaker_at(segment.start, segment.end))]
    cues: list[Segment] = []
    for word in words:
        speaker = cues[-1].speaker if cues and word.end <= word.start else speaker_at(word.start, word.end)
        if cues and speaker == cues[-1].speaker:
            cues[-1].end = max(cues[-1].end, word.end)
            cues[-1].text += word.word
        else:
            cues.append(Segment(word.start, word.end, word.word, speaker))
    if len(cues) == 1:
        cues[0].start, cues[0].end = segment.start, segment.end
    return cues


class WhisperBackend:
    def __init__(self, name, path):
        from faster_whisper import WhisperModel

        self.model = WhisperModel(
            model_size_or_path=str(path),
            device="cuda",
            compute_type=settings.compute_type,
            download_root=str(settings.models_dir),
            local_files_only=True,  # downloads are managed explicitly, not here
        )

    def release(self):
        # Dropping the only reference runs the CTranslate2 destructor, which
        # returns the device memory right away.
        self.model = None
        gc.collect()

    def transcribe(self, path, language, on_progress, check_cancel, *, alignment_path=None, speaker_at=None):
        segments_gen, info = self.model.transcribe(
            path,
            language=language,  # None -> auto-detect
            beam_size=5,
            vad_filter=True,
            word_timestamps=speaker_at is not None,
        )
        duration = float(info.duration or 0.0)
        results: list[Segment] = []
        for seg in segments_gen:
            check_cancel()
            if speaker_at is not None:
                results.extend(whisper_segments(seg, speaker_at))
            else:
                results.append(Segment(start=seg.start, end=seg.end, text=seg.text))
            if on_progress is not None and duration > 0:
                on_progress(min(seg.end / duration, 1.0))
        check_cancel()
        if on_progress is not None:
            on_progress(1.0)
        probability = float(info.language_probability) if info.language_probability is not None else None
        return results, info.language, probability, duration


class TransformerBackend(ChunkedBackend):
    def __init__(self, name, path):
        import torch
        from transformers import AutoProcessor, AutoModelForCTC, AutoModelForTDT, AutoModelForMultimodalLM

        if not torch.cuda.is_available():
            raise RuntimeError("PyTorch cannot access CUDA. Install a CUDA-enabled PyTorch wheel and check the NVIDIA driver.")
        self.engine = CATALOG[name].engine
        # Qwen uses BF16 on Ampere (RTX 3060); FP16 is the fallback for older GPUs.
        # Acoustic-only encoders stay FP32 for numerical stability and still fit.
        dtype = (torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16) if self.engine == 'qwen3-asr' else torch.float32
        model_class = {'qwen3-asr': AutoModelForMultimodalLM, 'parakeet': AutoModelForTDT, 'granite': AutoModelForCTC}[self.engine]
        self.processor = AutoProcessor.from_pretrained(str(path), local_files_only=True, trust_remote_code=False)
        self.model = model_class.from_pretrained(
            str(path), local_files_only=True, trust_remote_code=False, dtype=dtype,
        ).to('cuda').eval()

    def release(self):
        import torch

        self.model = self.processor = None
        gc.collect()
        torch.cuda.empty_cache()

    def _aligner(self, path):
        return QwenAligner(path)

    def _infer(self, samples, offset, language, check_cancel, speaker_at=None):
        import torch
        from transformers import StoppingCriteria, StoppingCriteriaList

        class Cancellation(StoppingCriteria):
            def __call__(self, input_ids, scores, **kwargs):
                check_cancel()
                return False

        with torch.inference_mode():
            return self._generate(samples, offset, language, StoppingCriteriaList([Cancellation()]), speaker_at)

    def _generate(self, samples, offset, language, stopping, speaker_at):
        duration = len(samples) / SAMPLE_RATE
        if self.engine == 'qwen3-asr':
            inputs = self.processor.apply_transcription_request(
                audio=samples, language=language,
            ).to(self.model.device, self.model.dtype)
            output = self.model.generate(**inputs, max_new_tokens=1024, do_sample=False, stopping_criteria=stopping)
            generated = output[:, inputs['input_ids'].shape[1]:]
            if generated.shape[1] >= 1024:
                raise RuntimeError("Qwen reached its token limit. Reduce WHISMUR_CHUNK_SECONDS and retry.")
            parsed = self.processor.decode(generated, return_format='parsed')[0]
            text = parsed['transcription'].strip()
            detected = language or LANGUAGE_CODES.get(parsed.get('language'))
        else:
            inputs = self.processor(samples, sampling_rate=SAMPLE_RATE, return_tensors='pt').to(self.model.device, self.model.dtype)
            if self.engine == 'parakeet':
                output = self.model.generate(**inputs, return_dict_in_generate=True)
                _, timestamps = self.processor.decode(output.sequences, durations=output.durations, skip_special_tokens=True)
                tokens = [(t['token'], t['start'], t['end']) for t in timestamps[0]]
                return timed_segments(tokens, offset, duration, speaker_at), None
            output = self.model.generate(**inputs)
            text = self.processor.batch_decode(output, skip_special_tokens=True)[0].strip()
            detected = 'en'
        # Chunk-level timing; Qwen refines it with forced alignment when available.
        return ([Segment(offset, offset + duration, text)] if text else []), detected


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
            raise AlignmentError(f"Qwen cannot align language '{language or 'unknown'}'.")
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
        words = [(t['text'], t['start_time'], t['end_time']) for t in tokens]
        return aligned_segments(transcript, words, offset, len(samples) / SAMPLE_RATE, speaker_at)

    def release(self):
        import torch

        self.model = self.processor = None
        gc.collect()
        torch.cuda.empty_cache()


def load(name, path):
    return (WhisperBackend if CATALOG[name].engine == "faster-whisper" else TransformerBackend)(name, path)
