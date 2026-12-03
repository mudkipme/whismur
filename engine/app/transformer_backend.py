"""Native Transformers ASR adapters. Imports stay lazy for Whisper-only installs."""
from collections import Counter
import gc

import numpy as np

from .audio_chunks import SAMPLE_RATE, decoded_audio, iter_chunks
from .catalog import ALIGNMENT_LANGUAGES, CATALOG
from .config import settings
from .segments import Segment

# Model output language names are normalized to the API's ISO codes.
LANGUAGE_CODES = dict(zip(
    ['Chinese', 'English', 'Cantonese', 'Arabic', 'German', 'French', 'Spanish',
     'Portuguese', 'Indonesian', 'Italian', 'Korean', 'Russian', 'Thai', 'Vietnamese',
     'Japanese', 'Turkish', 'Hindi', 'Malay', 'Dutch', 'Swedish', 'Danish', 'Finnish',
     'Polish', 'Czech', 'Filipino', 'Persian', 'Greek', 'Hungarian', 'Macedonian', 'Romanian'],
    CATALOG['qwen3-asr-1.7b'].languages,
))


def timed_segments(tokens, offset, duration, speaker_at=None):
    """Group native TDT token times into readable subtitle cues."""
    segments = []
    text = ""
    start = end = 0.0
    speaker = None
    for token in tokens:
        part = token['token']
        token_start = max(0.0, min(float(token['start']), duration))
        token_end = max(token_start, min(float(token['end']), duration))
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


class TransformerBackend:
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

    def transcribe(self, path, language, on_progress, check_cancel, *, alignment_path=None, speaker_at=None):
        """Chunked ASR, then (with ``alignment_path``) a second pass that
        replaces each alignable chunk with word-timed cues. Chunks the aligner
        cannot handle keep their chunk-level timing."""
        import torch
        from transformers import StoppingCriteria, StoppingCriteriaList

        class Cancellation(StoppingCriteria):
            def __call__(self, input_ids, scores, **kwargs):
                check_cancel()
                return False

        chunks = []
        aligned_chunks = set()
        languages = Counter()
        align = alignment_path is not None and (language is None or language in ALIGNMENT_LANGUAGES)
        inference_options = {"speaker_at": speaker_at} if speaker_at is not None and not align else {}
        with decoded_audio(path, check_cancel) as audio:
            duration = audio.getnframes() / audio.getframerate()
            for offset, samples in iter_chunks(audio, settings.chunk_seconds):
                check_cancel()
                with torch.inference_mode():
                    chunk_segments, detected = self._infer(
                        samples, offset, language, StoppingCriteriaList([Cancellation()]), **inference_options,
                    )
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
                from .qwen_alignment import AlignmentError, QwenAligner

                aligner = QwenAligner(alignment_path)
                try:
                    for done, index in enumerate(alignable, start=1):
                        check_cancel()
                        offset, count, chunk_segments, detected = chunks[index]
                        audio.setpos(round(offset * SAMPLE_RATE))
                        samples = np.frombuffer(audio.readframes(count), dtype='<i2').astype(np.float32) / 32768
                        text = ' '.join(s.text for s in chunk_segments)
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

    def _infer(self, samples, offset, language, stopping, *, speaker_at=None):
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
                return timed_segments(timestamps[0], offset, duration, speaker_at), None
            output = self.model.generate(**inputs)
            text = self.processor.batch_decode(output, skip_special_tokens=True)[0].strip()
            detected = 'en'
        # Chunk-level timing; Qwen refines it with forced alignment when available.
        return ([Segment(offset, offset + duration, text)] if text else []), detected
