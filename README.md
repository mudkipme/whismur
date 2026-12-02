# Whismur

A local, GPU-accelerated transcription service with a **REST API** and a **React web UI**.
Supports faster-whisper, Qwen3-ASR, Parakeet TDT v3, and Granite Speech TurboCTC.

For **English and Mandarin on an RTX 3060**, use **Qwen3-ASR 1.7B** for transcription
accuracy, **Qwen3-ASR 0.6B** for more memory headroom, or **Whisper large-v3-turbo**.
Qwen SRT/VTT exports use the shared **Qwen3 Forced Aligner 0.6B** download.

- 🎬 Transcribe **uploaded audio/video** (anything ffmpeg can decode), any
  **URL supported by yt-dlp**, or a **microphone** recording.
- 🌍 **Automatic language detection** (or force a language).
- 📝 **TXT** for all models; **SRT/VTT** for Whisper, Parakeet, and Qwen (with its forced aligner).
- 🗣️ **Speaker labels** in TXT, SRT, and VTT for Whisper, Parakeet, and Qwen with its forced aligner.
- 📦 **Manage model downloads** (tiny → large-v3 and more) from the UI or API.
- 📊 **Live progress** over Server-Sent Events; list running/completed tasks.
- ⏹️ **Cancel** running tasks and **download** results.
- ⚡ **NVIDIA GPU only**; one model and one inference batch at a time.

## Architecture

```
frontend/   React + Vite + TypeScript + Tailwind + shadcn/ui
backend/    FastAPI + SQLModel (SQLite) + CTranslate2 / Transformers
              ├─ a single serialized, cancellable GPU worker thread
              ├─ yt-dlp for URL ingestion, ffmpeg for decoding
              └─ SSE event stream for live task/model updates
```

The backend serves the REST API under `/api` and (in the Docker image) the built
SPA at the web root from a single container on port **8000**.

## Run with Docker (recommended)

Requires an NVIDIA GPU with recent drivers and the
[NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html).

```bash
docker compose up --build
```

Then open <http://localhost:8000>. First, visit **Models** and download a model
(e.g. `large-v3-turbo` for subtitles or `qwen3-asr-0.6b` for text), then create a transcription on the **Tasks** page.

State (SQLite db, downloaded models, uploads, outputs) is persisted in the
`whismur-data` Docker volume mounted at `/data`.

To run without compose:

```bash
docker build -t whismur .
docker run --gpus all -p 8000:8000 -v whismur-data:/data whismur
```

## Local development

**Backend** (needs an NVIDIA GPU + CUDA/cuDNN to actually transcribe):

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
# Optional: Qwen3-ASR, Parakeet and Granite (included by default in Docker)
pip install torch==2.10.0 torchaudio==2.10.0 --index-url https://download.pytorch.org/whl/cu128
pip install -r requirements-transformers.txt
WHISMUR_DATA_DIR=./data uvicorn app.main:app --reload --port 8000
```

**Frontend** (Vite dev server proxies `/api` → `http://localhost:8000`):

```bash
cd frontend
npm install
npm run dev    # http://localhost:5173
```

## Configuration

Environment variables (prefix `WHISMUR_`):

| Variable                 | Default     | Description                                  |
| ------------------------ | ----------- | -------------------------------------------- |
| `WHISMUR_DATA_DIR`       | `/data`     | Root for db, models, uploads, outputs        |
| `WHISMUR_DEFAULT_MODEL`  | `large-v3-turbo` | Default model for new tasks                  |
| `WHISMUR_COMPUTE_TYPE`   | `int8_float16` | CTranslate2 compute type (Whisper only)                     |
| `WHISMUR_CHUNK_SECONDS` | `20` | Transformer audio chunks, 5–30 seconds; smaller uses less VRAM |
| `WHISMUR_IDLE_UNLOAD_SECONDS` | `300`  | Free model VRAM after N idle seconds (0 = never) |

## REST API

Interactive docs at `/docs`. Summary:

| Method | Path                          | Description                              |
| ------ | ----------------------------- | ---------------------------------------- |
| GET    | `/api/system/health`          | Health check                             |
| GET    | `/api/system/gpu`             | GPU availability / device count          |
| GET    | `/api/models`                 | List models + download status            |
| POST   | `/api/models/{name}/download` | Start downloading a model                |
| DELETE | `/api/models/{name}`          | Delete a downloaded model                |
| POST   | `/api/tasks`                  | Create a task (multipart: file or url)   |
| GET    | `/api/tasks`                  | List all tasks                           |
| GET    | `/api/tasks/{id}`             | Get one task (status + progress)         |
| GET    | `/api/tasks/{id}/download`    | Download the result file                 |
| POST   | `/api/tasks/{id}/cancel`      | Stop/abandon a running task              |
| DELETE | `/api/tasks/{id}`             | Delete a task and its files              |
| GET    | `/api/events`                 | SSE stream of live task/model updates    |

### Creating a task

```bash
# From a file
curl -F source_type=upload -F model=large-v3 -F output_format=srt \
     -F file=@talk.mp3 http://localhost:8000/api/tasks

# From a URL (any yt-dlp supported site)
curl -F source_type=url -F model=large-v3 -F output_format=vtt \
     -F url='https://www.youtube.com/watch?v=...' http://localhost:8000/api/tasks
```

Language is auto-detected by default; pass `-F language=en` to force one.

### Speaker labels

Download **pyannote-segmentation-3.0** and **3dspeaker-eres2net** from **Models**,
then check **Add speaker labels** when creating a task. API clients can send
`-F speaker_labels=true`. Qwen also needs **qwen3-forced-aligner-0.6b** for
labeled TXT, with the same alignment languages as SRT/VTT.

Speaker detection runs on the GPU before the ASR model loads. Labels such as `Speaker 1` are
assigned in order of first appearance in the transcript and are specific to
each recording. Speech the model cannot match to a voice is labeled
`Unknown speaker`. The speaker detection pass processes the whole recording at
once, so long recordings require more system memory.

## New model setup and behavior

Docker installs the Transformers runtime by default. For a smaller Whisper-only
image, build with `docker build --build-arg INSTALL_TRANSFORMERS=0 -t whismur .`.
Local development uses Python 3.10+; Python 3.12 is used in the container.
Use an NVIDIA driver compatible with CUDA 12.8. Confirm `nvidia-smi` works on the
host and GPU passthrough works in Docker before transcribing.

Download weights explicitly from **Models**. Transcription uses complete local
snapshots only, with remote model code disabled. Qwen's official `-hf`
checkpoints use native Transformers 5.16.0; the separate `qwen-asr`, NeMo, vLLM,
and FlashAttention packages are not required.
The optional Qwen alignment checkpoint runs through the same Transformers runtime.

- **Qwen3-ASR:** TXT, plus SRT/VTT when **qwen3-forced-aligner-0.6b** is downloaded
  from Models. Both ASR sizes share this checkpoint. Transcription runs first;
  ASR weights are released before the aligner loads, keeping one GPU model at a
  time. The second pass supplies word timestamps, grouped into readable cues
  with the original punctuation and Chinese spacing preserved. It adds loading
  and processing time; aligned jobs unload both models when finished.
  This app enables alignment for English, Chinese, Cantonese, French, German,
  Italian, Portuguese, Russian and Spanish. Japanese/Korean alignment would need
  extra tokenizers and is not enabled. Other Qwen languages remain available in
  TXT. Unsupported/unknown auto-detected languages fail clearly for subtitles.
  Alignment times the recognized text; it cannot recover speech omitted by ASR.
- **Parakeet:** TXT/SRT/VTT with native token timings grouped into cues; automatic
  language selection only. It does not expose a detected language label here.
- **Granite:** English-only TXT. The Apache-2.0 model is used, not the NC variant.
- Language confidence is `null` when the backend does not provide a score.
- The language selector offers auto-detection, English and Mandarin hints
  where supported; the API accepts other model-supported language codes. Review
  mixed-language output carefully: our Qwen smoke test omitted short Mandarin
  passages embedded in longer English chunks.
- Transformer audio is decoded to temporary disk storage, then processed one
  chunk at a time. Quiet boundaries are preferred, but continuous speech may be
  split mid-word. Test long recordings for boundary errors. Temporary PCM uses
  about 115 MB per hour; ensure the container's temporary disk has room.
- Cancellation is checked during decoding, between chunks, and during Qwen token
  generation. Model loading and Parakeet/Granite inference cannot be interrupted
  mid-call. Switching models and idle timeout release the previous model's VRAM.

Example Mandarin transcription:

```bash
curl -X POST http://localhost:8000/api/models/qwen3-asr-0.6b/download
# Wait until GET /api/models reports downloaded: true.
curl -F source_type=upload -F model=qwen3-asr-0.6b -F output_format=txt \
     -F language=zh -F file=@mandarin.wav http://localhost:8000/api/tasks
```

If CUDA runs out of memory, close other GPU workloads, use Qwen 0.6B, or lower
`WHISMUR_CHUNK_SECONDS` to `10`. Whisper uses `WHISMUR_COMPUTE_TYPE`; Transformers
uses BF16 for Qwen on the RTX 3060 and FP32 for the small acoustic-only models.
Memory estimates in the UI are planning estimates, not measurements or guarantees.

## Validation

```bash
cd backend
pip install pytest httpx
# Install both requirements files for all adapter tests.
python -m pytest tests -q
cd ../frontend
npm run build
```

Tests cover local cache completeness, failed-download retry/events, capability
validation, bounded audio decoding, cancellation, subtitle offsets and punctuation,
sequential ASR/aligner loading, model switching, and Mandarin output handling.
GPU inference needs a separate smoke test with downloaded weights and
representative English/Mandarin audio.

To measure your own recordings (run from `backend`, with a writable
`WHISMUR_DATA_DIR` and the optional runtime installed):

```bash
python scripts/benchmark_asr.py --model qwen3-asr-0.6b --audio speech.wav --download
# Include the forced-alignment pass and display the generated subtitles:
python scripts/benchmark_asr.py --model qwen3-asr-0.6b --audio speech.wav --output-format srt --download
```

This reports load and inference time separately and samples per-process VRAM
with `nvidia-smi`. Sampling can miss brief peaks; it is not a hard memory limit.
For Qwen SRT/VTT, inference time includes loading and running the aligner.

The integration was smoke-tested on an RTX 3060 with all five selected checkpoints,
including separate English/Mandarin recordings. The Docker image was not built in
this review; its pinned CUDA Python runtime was tested locally.

Qwen subtitle alignment was also tested on the RTX 3060 (2026-10-04): both ASR
sizes generated English and Mandarin SRT/VTT with the official
[Qwen3 Forced Aligner](https://huggingface.co/Qwen/Qwen3-ForcedAligner-0.6B-hf).
Sampled process peaks were 1,906 MiB for 0.6B and 4,256 MiB for 1.7B on short
clips. A 38.5-second mixed-language fixture produced 16 ordered subtitle cues
across chunks, peaking at 4,350 MiB. A Mandarin upload → queued task → VTT download
also passed. These are execution checks on small fixtures, not accuracy scores
or guaranteed VRAM ceilings; alignment does not correct transcription mistakes.

Previously downloaded verification weights can be reused for local development:
from `backend`, run with `WHISMUR_DATA_DIR=../data/asr-verification`. They are
outside version control and are not automatically copied into the Docker volume.
