# Whismur

A modern, GPU-accelerated transcription service that bridges
[faster-whisper](https://github.com/SYSTRAN/faster-whisper) to both a **REST API**
and a **React web UI**.

- 🎬 Transcribe **uploaded audio/video** (anything ffmpeg can decode), any
  **URL supported by yt-dlp**, or a **microphone** recording.
- 🌍 **Automatic language detection** (or force a language).
- 📝 Output as **txt**, **srt**, or **vtt**.
- 📦 **Manage model downloads** (tiny → large-v3 and more) from the UI or API.
- 📊 **Live progress** over Server-Sent Events; list running/completed tasks.
- ⏹️ **Cancel** running tasks and **download** results.
- ⚡ **NVIDIA GPU only** (CUDA + cuDNN via CTranslate2, `float16`).

## Architecture

```
frontend/   React + Vite + TypeScript + Tailwind + shadcn/ui
backend/    FastAPI + SQLModel (SQLite) + faster-whisper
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
(e.g. `large-v3`), then create a transcription on the **Tasks** page.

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
| `WHISMUR_DEFAULT_MODEL`  | `large-v3`  | Default model for new tasks                  |
| `WHISMUR_COMPUTE_TYPE`   | `float16`   | CTranslate2 compute type                     |
| `WHISMUR_IDLE_UNLOAD_SECONDS` | `300`  | Free model VRAM after N idle seconds (0 = never) |

## REST API

Interactive docs at `/docs`. Summary:

| Method | Path                          | Description                              |
| ------ | ----------------------------- | ---------------------------------------- |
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
