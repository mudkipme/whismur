# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# Stage 1 — build the React frontend
# ---------------------------------------------------------------------------
FROM node:22-slim AS frontend
WORKDIR /frontend

COPY frontend/package.json frontend/package-lock.json* ./
RUN npm install

COPY frontend/ ./
RUN npm run build   # -> /frontend/dist

# ---------------------------------------------------------------------------
# Stage 2 — CUDA runtime with Python, ffmpeg, faster-whisper
# ---------------------------------------------------------------------------
# CUDA 12.4 + cuDNN 9 runtime — matches CTranslate2 (faster-whisper) GPU reqs.
FROM nvidia/cuda:12.4.1-cudnn-runtime-ubuntu22.04 AS runtime

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    WHISMUR_DATA_DIR=/data

RUN apt-get update && apt-get install -y --no-install-recommends \
        python3 \
        python3-pip \
        ffmpeg \
        ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Python dependencies first for better layer caching.
COPY backend/requirements.txt ./requirements.txt
RUN python3 -m pip install --no-cache-dir -r requirements.txt

# Pull the newest yt-dlp on every build (busts the cache via the date arg) so
# URL ingestion keeps working as sites change their players.
ARG YTDLP_REFRESH=unset
RUN python3 -m pip install --no-cache-dir -U yt-dlp

# Backend source.
COPY backend/app ./app

# Built frontend served by FastAPI at the web root (settings.static_dir = /app/static).
COPY --from=frontend /frontend/dist ./static

# Persistent state (db, models, uploads, outputs).
VOLUME ["/data"]
EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
