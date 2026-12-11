# How it works

Whismur is two processes in one container. Only the server's port is exposed.

```
browser ──HTTP/SSE──▶ server (Bun, :8000) ──HTTP──▶ engine (Python, 127.0.0.1:8001) ──▶ GPU
                       │                              │
                       ├─ whismur.db, agent.db        └─ models/
                       └─ media/
```

**Server** (`server/`, Bun + Hono + SQLite)
: The public API and the web app. It fetches links with yt-dlp, keeps only the audio of videos with ffmpeg, stores transcripts, renders exports, runs the AI features, and streams live updates over Server-Sent Events.

**Engine** (`engine/`, Python + FastAPI)
: An internal GPU service. It downloads models and runs one job at a time on a single, cancellable worker using faster-whisper (CTranslate2) and Transformers on the CUDA image, or CrispASR (ggml on Vulkan) on the Vulkan image, plus sherpa-onnx for speaker detection. It has no database: it receives an audio path and returns timed segments.

**Web app** (`frontend/`, React + Vite + Tailwind)
: Served by the server as static files. Types shared with the server live in `shared/`.

## A transcription, step by step

1. The server stores the upload or downloads the link, then keeps just the audio track. Audio browsers can play is copied as is; anything else becomes AAC.
2. The task is queued and sent to the engine, which loads the model if needed. Only one model is in GPU memory at a time, and the engine waits for enough free VRAM before loading one.
3. With speaker labels, speaker detection runs on the whole recording first.
4. Whisper transcribes with its own timestamps; on the Vulkan image it works through 30-second windows, resuming each where the last complete sentence ended. Qwen, Parakeet and Granite decode the audio to a temporary file and work through it in chunks of about 20 seconds, preferring quiet moments as split points.
5. For Qwen with the aligner, the ASR model is unloaded, then the aligner adds word timestamps that are grouped into readable cues.
6. The engine streams progress back; the server stores the segments and publishes updates to every open browser.

Cancellation is checked during decoding, between chunks and, on the CUDA image, during Qwen's generation. Model loading and a single chunk on the Vulkan image (or a Parakeet or Granite chunk on the CUDA image) can't be interrupted midway.

## AI features

Summaries, mind maps and chats run on [pi-ai](https://www.npmjs.com/package/@earendil-works/pi-ai), which provides the providers and sign-ins, and [pi-durable](https://www.npmjs.com/package/@earendil-works/pi-durable), which keeps each run in `agent.db` so it resumes after a restart.

The model gets the transcript through tools rather than in its prompt:

- `read_transcript` pages through segments (`offset`, `limit`, at most 30 at a time).
- `search_transcript` finds segments by word or phrase.
- `write_mindmap` returns a mind map as structured JSON, which the app draws as it arrives.

Requests to an endpoint marked as a local LLM take turns with transcriptions: the server holds them until no transcription is running or queued, asks the engine to unload its model, and keeps new transcriptions waiting until each summary, mind map or answer settles.

Summaries and mind maps are nudged to read every segment before finishing. Citations in an answer refer to segment numbers; the server checks that each one points at a segment the model actually read before the answer is shown.
