# Whismur

A local, GPU-accelerated transcription service with a **REST API** and a **React web UI**.
Supports faster-whisper, Qwen3-ASR, Parakeet TDT v3, and Granite Speech TurboCTC.

For **English and Mandarin on an RTX 3060**, use **Qwen3-ASR 1.7B** for transcription
accuracy, **Qwen3-ASR 0.6B** for more memory headroom, or **Whisper large-v3-turbo**.
Qwen's precise timestamps use the shared **Qwen3 Forced Aligner 0.6B** download.

- 🎬 Transcribe **uploaded audio/video** (anything ffmpeg can decode), any
  **URL supported by yt-dlp**, or a **microphone** recording.
- 📚 Browse finished **transcriptions**: read the transcript, play the audio,
  and click any line to jump to it. Rename or delete them.
- 📝 Download any transcription as **TXT, SRT or VTT**; no format choice up front.
- 🔊 The **audio is stored** with each transcription and can be downloaded. Video
  sources keep only their audio track.
- ✨ **AI summaries** with built-in templates (summary, meeting minutes, lecture
  notes, interview, action items, brief) or your own. Works with every
  provider [pi](https://github.com/earendil-works/pi) supports, through an API
  key or a subscription sign-in, and with local OpenAI-compatible servers.
  Timestamps in a summary jump to that moment in the audio.
- 🧠 **Mind maps** of a transcription that you can pan, zoom and fold, with
  timestamps that jump to the audio. Exportable as a Markdown outline.
- 💬 **Ask AI**: chat about a transcription ("Which books did they mention?",
  "What's scheduled for tomorrow?") and ask follow-up questions.
- 🌍 **Automatic language detection** (or force a language).
- 🗣️ **Speaker labels** for Whisper, Parakeet, and Qwen with its forced aligner.
- 📦 **Manage model downloads** (tiny → large-v3 and more) from the UI or API.
- 📊 **Live progress** over Server-Sent Events.
- ⚡ **NVIDIA GPU only**; one model and one inference batch at a time.

## Architecture

```
frontend/   React + Vite + TypeScript + Tailwind + shadcn/ui
server/     Bun + Hono + bun:sqlite — the public API (port 8000)
              ├─ tasks, transcripts, stored audio, exports, SSE
              ├─ yt-dlp for URLs, ffmpeg to keep only the audio of videos
              ├─ AI summaries, mind maps and chats on pi-durable + pi-ai (agent.db)
              └─ serves the built frontend
shared/     TypeScript API types used by server/ and frontend/
engine/     Python (FastAPI) — internal GPU service (127.0.0.1:8001)
              ├─ model downloads and a single serialized, cancellable GPU worker
              └─ faster-whisper (CTranslate2) / Transformers / sherpa-onnx
```

The server prepares each task's audio, then sends a job to the engine and
streams its progress back. The engine has no database: it receives an audio
path and returns timed segments, which the server stores in SQLite. Model
management requests are proxied to the engine. In the Docker image both
processes run in one container and only port **8000** is exposed.

## Run with Docker (recommended)

Requires an NVIDIA GPU with recent drivers and the
[NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html).

```bash
docker compose up --build
```

Then open <http://localhost:8000>. First, visit **Models** and download a model
(e.g. `large-v3-turbo` or `qwen3-asr-0.6b`), then start a transcription on the
**Tasks** page. Finished work appears under **Transcriptions**.

State (SQLite databases, stored audio, downloaded models) is persisted in the
`whismur-data` Docker volume mounted at `/data`.

To run without compose:

```bash
docker build -t whismur .
docker run --gpus all -p 8000:8000 -v whismur-data:/data whismur
```

## Local development

Both processes share one data directory:

```bash
export WHISMUR_DATA_DIR=$PWD/data
```

**Engine** (needs an NVIDIA GPU + CUDA/cuDNN to actually transcribe):

```bash
cd engine
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
# Optional: Qwen3-ASR, Parakeet and Granite (included by default in Docker)
pip install torch==2.10.0 torchaudio==2.10.0 --index-url https://download.pytorch.org/whl/cu128
pip install -r requirements-transformers.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8001
```

**Server and frontend** (needs [Bun](https://bun.sh), plus `ffmpeg` and
`yt-dlp` on `PATH`):

```bash
bun install
bun run dev    # server on :8000, Vite on http://localhost:5173 (proxies /api)
```

## Configuration

Environment variables (prefix `WHISMUR_`):

| Variable                 | Used by | Default     | Description                                  |
| ------------------------ | ------- | ----------- | -------------------------------------------- |
| `WHISMUR_DATA_DIR`       | both    | `/data`     | Root for the db, stored audio (`media/`) and models |
| `WHISMUR_PORT`           | server  | `8000`      | Public HTTP port                             |
| `WHISMUR_HOST`           | server  | `0.0.0.0`   | Public bind address                          |
| `WHISMUR_ENGINE_URL`     | server  | `http://127.0.0.1:8001` | Where the engine listens         |
| `WHISMUR_STATIC_DIR`     | server  | `frontend/dist` | Built frontend to serve (if present)     |
| `WHISMUR_DEFAULT_MODEL`  | engine  | `large-v3-turbo` | Model used when a request names none    |
| `WHISMUR_COMPUTE_TYPE`   | engine  | `int8_float16` | CTranslate2 compute type (Whisper only)  |
| `WHISMUR_CHUNK_SECONDS`  | engine  | `20` | Transformer audio chunks, 5–30 seconds; smaller uses less VRAM |
| `WHISMUR_IDLE_UNLOAD_SECONDS` | engine | `300`  | Free model VRAM after N idle seconds (0 = never) |

## REST API

Served by the Bun server. Errors are JSON `{"detail": "..."}`.

| Method | Path                              | Description                               |
| ------ | --------------------------------- | ----------------------------------------- |
| GET    | `/api/system/health`              | Health check                              |
| GET    | `/api/system/gpu`                 | GPU availability / device count           |
| GET    | `/api/models`                     | List models + download status             |
| POST   | `/api/models/{name}/download`     | Start downloading a model                 |
| DELETE | `/api/models/{name}`              | Delete a downloaded model                 |
| POST   | `/api/tasks`                      | Create a task from a URL (JSON)           |
| POST   | `/api/tasks/upload`               | Create a task from a file (raw body)      |
| GET    | `/api/tasks`                      | List all tasks                            |
| GET    | `/api/tasks/{id}`                 | Get one task (status + progress)          |
| PATCH  | `/api/tasks/{id}`                 | Rename (`{"title": "..."}`)               |
| POST   | `/api/tasks/{id}/cancel`          | Stop a task in progress                   |
| DELETE | `/api/tasks/{id}`                 | Delete a task, its transcript and audio   |
| GET    | `/api/tasks/{id}/transcript`      | Timed segments `[{start, end, text, speaker}]` |
| GET    | `/api/tasks/{id}/export/{format}` | Download as `txt`, `srt` or `vtt`         |
| GET    | `/api/tasks/{id}/audio`           | Stream the audio (Range supported); `?download` to save it |
| GET    | `/api/tasks/{id}/summaries`       | List a transcription's AI summaries       |
| POST   | `/api/tasks/{id}/summaries`       | Start one (`{"template_id", "provider", "model"}`) |
| POST   | `/api/summaries/{id}/cancel`      | Stop a running summary                    |
| DELETE | `/api/summaries/{id}`             | Delete a summary                          |
| GET    | `/api/tasks/{id}/mindmaps`        | List a transcription's mind maps          |
| POST   | `/api/tasks/{id}/mindmaps`        | Start one (`{"provider", "model"}`)       |
| POST   | `/api/mindmaps/{id}/cancel`       | Stop a running mind map                   |
| DELETE | `/api/mindmaps/{id}`              | Delete a mind map                         |
| GET    | `/api/tasks/{id}/chats`           | List a transcription's Ask AI chats       |
| POST   | `/api/tasks/{id}/chats`           | Start one with a question (`{"text", "provider", "model"}`) |
| GET    | `/api/chats/{id}/messages`        | A chat's questions and answers            |
| POST   | `/api/chats/{id}/messages`        | Ask a follow-up (`{"text", "provider", "model"}`) |
| POST   | `/api/chats/{id}/stop`            | Stop the answer in progress               |
| DELETE | `/api/chats/{id}`                 | Delete a chat                             |
| GET    | `/api/ai/providers`               | AI providers and whether they are connected |
| GET    | `/api/ai/models`                  | Models of connected providers             |
| GET    | `/api/ai/templates`               | Built-in and custom templates (`POST`, `PUT`, `DELETE` to manage) |
| GET    | `/api/events`                     | SSE stream of live task/model/summary/mind map/chat updates |

Task status moves through `preparing` (fetching the source and storing its
audio), `queued`, `running`, then `completed`, `failed` or `cancelled`.

### Creating a task

```bash
# From a file: options go in the query string, the file is the request body
curl --data-binary @talk.mp4 \
     'http://localhost:8000/api/tasks/upload?model=large-v3&filename=talk.mp4'

# From a URL (any yt-dlp supported site)
curl -H 'content-type: application/json' \
     -d '{"url": "https://www.youtube.com/watch?v=...", "model": "large-v3"}' \
     http://localhost:8000/api/tasks
```

Language is auto-detected by default; pass `language=en` (query) or
`"language": "en"` (JSON) to force one. Omit `model` to use the default.

### Speaker labels

Download **pyannote-segmentation-3.0** and **3dspeaker-eres2net** from **Models**,
then check **Add speaker labels** when creating a task. API clients can pass
`speaker_labels=true`. Qwen also needs **qwen3-forced-aligner-0.6b**, with the
same alignment languages listed below.

Speaker detection runs on the GPU before the ASR model loads. Labels such as `Speaker 1` are
assigned in order of first appearance in the transcript and are specific to
each recording. Speech the model cannot match to a voice is labeled
`Unknown speaker`. The speaker detection pass processes the whole recording at
once, so long recordings require more system memory.

### AI summaries, mind maps and Ask AI

Connect a provider under **AI → Providers**, then open a transcription's
**Summary** or **Mind map** tab, or its **Ask AI** tab to chat about it. Providers come from
[pi-ai](https://www.npmjs.com/package/@earendil-works/pi-ai): OpenAI,
Anthropic, Google, OpenRouter, Bedrock, Groq, DeepSeek, xAI and many more.
Sign in with an API key, or with a subscription (Claude Pro/Max, ChatGPT,
GitHub Copilot and others). Keys in the server's environment, such as
`OPENAI_API_KEY`, are picked up without signing in. **Add endpoint** connects
an OpenAI-compatible server (Ollama, vLLM, LM Studio, llama.cpp) and lists its
models.

Some sign-ins finish on a `localhost` callback. When Whismur runs in Docker or on
another machine, that page won't load. Copy its URL from the address bar and
paste it into the sign-in dialog.

The model reads the transcript through two tools rather than in one prompt.
`read_transcript` takes an `offset` and a `limit` (default and maximum 30
segments), and `search_transcript` finds segments by word or phrase. A mind map
is handed back through a `write_mindmap` tool call, whose JSON schema gives it
a title, topics, points and details; the map draws itself as the model writes
it. Summaries, mind maps and chats run on [pi-durable](https://www.npmjs.com/package/@earendil-works/pi-durable).
If the server restarts mid-answer, the run resumes where it stopped.
A chat keeps its earlier questions and answers in context, so follow-ups can
refer back to them; you can switch models between questions.

Credentials are stored unencrypted in `whismur.db`, and the conversations behind
summaries, mind maps and chats in `agent.db`, both in the data directory. Whismur has no login of its
own. Anyone who can reach it can use the connected providers, so don't expose
it beyond a trusted network.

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

- **Qwen3-ASR:** without the aligner, each ~20 second chunk becomes one timed
  segment. Once **qwen3-forced-aligner-0.6b** is downloaded from Models, every
  Qwen task uses it automatically. Both ASR sizes share this checkpoint.
  Transcription runs first; ASR weights are released before the aligner loads,
  keeping one GPU model at a time. The second pass supplies word timestamps,
  grouped into readable cues with the original punctuation and Chinese spacing
  preserved. It adds loading and processing time; aligned jobs unload both
  models when finished. This app enables alignment for English, Chinese,
  Cantonese, French, German, Italian, Portuguese, Russian and Spanish.
  Japanese/Korean alignment would need extra tokenizers and is not enabled.
  Chunks in other or unknown languages, or that the aligner cannot match, keep
  chunk-level timing. Alignment times the recognized text; it cannot recover
  speech omitted by ASR.
- **Parakeet:** native token timings grouped into cues; automatic language
  selection only. It does not expose a detected language label here.
- **Granite:** English only, with chunk-level timing. The Apache-2.0 model is
  used, not the NC variant.
- Language confidence is `null` when the model does not provide a score.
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
curl --data-binary @mandarin.wav \
     'http://localhost:8000/api/tasks/upload?model=qwen3-asr-0.6b&language=zh&filename=mandarin.wav'
```

If CUDA runs out of memory, close other GPU workloads, use Qwen 0.6B, or lower
`WHISMUR_CHUNK_SECONDS` to `10`. Whisper uses `WHISMUR_COMPUTE_TYPE`; Transformers
uses BF16 for Qwen on the RTX 3060 and FP32 for the small acoustic-only models.
Memory estimates in the UI are planning estimates, not measurements or guarantees.

## Validation

```bash
bun install
bun run typecheck
bun run test      # server tests; needs ffmpeg
bun run build
cd engine
pip install pytest httpx
# Install both requirements files for all adapter tests.
python -m pytest tests -q
```
