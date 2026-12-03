# Development

## Layout

```
frontend/   React + Vite + TypeScript + Tailwind + shadcn/ui
server/     Bun + Hono + bun:sqlite: the public API
shared/     API types shared by server/ and frontend/
engine/     Python (FastAPI): the internal GPU service
docs/       This site (VitePress)
```

## Running locally

Both processes share a data directory:

```bash
export WHISMUR_DATA_DIR=$PWD/data
```

**Engine.** Needs Python 3.10+ and an NVIDIA GPU with CUDA/cuDNN to transcribe.

```bash
cd engine
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
# Optional: Qwen3-ASR, Parakeet and Granite
pip install torch==2.10.0 torchaudio==2.10.0 --index-url https://download.pytorch.org/whl/cu128
pip install -r requirements-transformers.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8001
```

**Server and web app.** Needs [Bun](https://bun.sh), plus `ffmpeg` and `yt-dlp` on your `PATH`.

```bash
bun install
bun run dev    # server on :8000, Vite on http://localhost:5173 (proxies /api)
```

The web app and server run without the engine; transcription and the Models page just won't work.

## Checks

```bash
bun run typecheck
bun run test      # server tests; needs ffmpeg
bun run build

cd engine
pip install pytest httpx
python -m pytest tests -q   # install both requirements files for all tests
```

CI runs the typecheck, server tests and frontend build on every pull request, and byte-compiles the engine (CI runners have no GPU).

## Docker image

```bash
docker build -t whismur .
docker run --gpus all -p 8000:8000 -v whismur-data:/data whismur
```

`docker compose up --build` builds from source with the bundled `docker-compose.yaml`. Pushes to `main` publish `ghcr.io/mudkipme/whismur:latest`, and `v*` tags publish a matching image tag.

## Documentation

```bash
cd docs
bun install
bun run dev
```

Screenshots live in `docs/public/screenshots/`, each in a `-light` and a `-dark` variant. Changes to `docs/` on `main` deploy to GitHub Pages.
