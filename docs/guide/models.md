# Choosing a model

Models are downloaded from Hugging Face on the **Models** page, once, into the data volume. Nothing is bundled with the image. The badge at the top right shows whether Whismur found your GPU.

![The Models page](/screenshots/models-light.webp){.screenshot .light-only}
![The Models page](/screenshots/models-dark.webp){.screenshot .dark-only}

## Recommendations

| If you want… | Use |
| --- | --- |
| The best accuracy for English and Mandarin | **qwen3-asr-1.7b** + **qwen3-forced-aligner-0.6b** |
| The same with less VRAM | **qwen3-asr-0.6b** + **qwen3-forced-aligner-0.6b** |
| Subtitles in many languages, without extra downloads | **large-v3-turbo** |
| A quality baseline to compare against | **large-v3** |
| Fast English and European-language transcription | **parakeet-tdt-0.6b-v3** |
| A small, English-only model (CUDA image) | **granite-speech-5.0-470m** |

Try two models on a recording that matters to you; accuracy depends a lot on the audio, the accents and the vocabulary.

## Transcription models

| Model | Languages | Timing | VRAM, CUDA image | VRAM, Vulkan image |
| --- | --- | --- | --- | --- |
| qwen3-asr-1.7b | 30 languages and 22 Chinese dialects | Precise, with the aligner | 6–8 GB | ~4 GB |
| qwen3-asr-0.6b | 30 languages and 22 Chinese dialects | Precise, with the aligner | 3–4 GB | ~2 GB |
| large-v3-turbo | ~100 languages | Precise | 4–6 GB | ~2 GB |
| large-v3 | ~100 languages | Precise | 4–6 GB | ~4 GB |
| parakeet-tdt-0.6b-v3 | English and 24 European languages | Precise | 3–5 GB | ~1 GB |
| granite-speech-5.0-470m | English | Chunks of ~20 s | 2–4 GB | Not available |

The other Whisper sizes (tiny, base, small, medium, the `.en` variants and the distilled models) are also available. Smaller ones are faster and lighter but less accurate.

VRAM figures are planning estimates for one task at a time, not measurements. Other programs using the GPU reduce what's available.

## Support models

These aren't used on their own; they add to a transcription model.

**qwen3-forced-aligner-0.6b**
: Gives Qwen word-level timestamps, which turn its output into readable subtitle cues. Once downloaded, every Qwen task uses it automatically for English, Chinese, Cantonese, French, German, Italian, Portuguese, Russian and Spanish, and on the Vulkan image also Japanese and Korean. Other languages keep chunk-level timing. Both Qwen sizes share it.

**pyannote-segmentation-3.0** and **3dspeaker-eres2net**
: Detect who is speaking, for [speaker labels](./transcribing#options). Both are needed. On the Vulkan image they run on the CPU, which takes about 5 minutes per hour of audio.

## Good to know

- Only one model is in GPU memory at a time. Switching models unloads the previous one, and an idle model is unloaded after five minutes (configurable with `WHISMUR_IDLE_UNLOAD_SECONDS`).
- Without the aligner, Qwen turns each ~20 second chunk into a single line.
- Parakeet always detects the language itself and doesn't report which one it found.
- On the Vulkan image, Qwen's language is detected from its transcript, so Cantonese is reported as Chinese.
- With mixed-language recordings, check the output: Qwen can skip short passages in a second language inside a longer one.
- Deleting a model frees its disk space. You can download it again at any time.
