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

**Engine.** Needs Python 3.10+ and a GPU to transcribe: NVIDIA with CUDA/cuDNN for the CUDA backend, or any GPU with a Vulkan driver (and the Vulkan loader, `libvulkan1`) for the Vulkan backend. Install one backend:

```bash
cd engine
python3 -m venv .venv && source .venv/bin/activate

# CUDA
pip install torch==2.10.0 torchaudio==2.10.0 --index-url https://download.pytorch.org/whl/cu128
pip install -r requirements-cuda.txt

# or Vulkan
pip install -r requirements-vulkan.txt

uvicorn app.main:app --reload --host 127.0.0.1 --port 8001
```

The engine uses whichever backend is installed; set `WHISMUR_BACKEND=cuda` or `vulkan` to choose when both are.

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
python -m pytest tests -q   # tests for the other backend are skipped
```

CI runs the typecheck, server tests and frontend build on every pull request, and the engine tests with the Vulkan backend, which don't need a GPU.

## Docker image

```bash
docker build -t whismur .                                   # CUDA
docker build --build-arg BACKEND=vulkan -t whismur:vulkan .  # Vulkan
docker run --gpus all -p 8000:8000 -v whismur-data:/data whismur
```

`docker compose up --build` builds from source with the bundled `docker-compose.yaml`. Pushes to `main` publish `ghcr.io/mudkipme/whismur:latest` and `latest-vulkan`, and `v*` tags publish matching image tags, with a `-vulkan` suffix for the Vulkan image.

## Documentation

```bash
cd docs
bun install
bun run dev
```

Web app screenshots live in `docs/public/screenshots/` in `-light` and `-dark` variants, alongside App Store screenshots. Changes to `docs/` on `main` deploy to GitHub Pages.
