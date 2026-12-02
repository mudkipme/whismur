# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# Stage 1 — build the React frontend
# ---------------------------------------------------------------------------
FROM node:22-slim AS frontend
WORKDIR /frontend

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./
RUN npm run build   # -> /frontend/dist

# ---------------------------------------------------------------------------
# Stage 2 — CUDA runtime with Python, ffmpeg, faster-whisper
# ---------------------------------------------------------------------------
# CUDA 12.8 + cuDNN 9 supports CTranslate2, PyTorch, and the sherpa-onnx CUDA wheel.
FROM nvidia/cuda:12.8.1-cudnn-runtime-ubuntu24.04 AS runtime

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    WHISMUR_DATA_DIR=/data

RUN apt-get update && apt-get install -y --no-install-recommends \
        python3 \
        python3-pip \
        python3-venv \
        ffmpeg \
        ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
RUN python3 -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

# Python dependencies first for better layer caching.
# Upgrade pip first so Ubuntu 24.04's bundled pip 24.0 accepts Metadata-Version 2.4 wheels (e.g. sherpa-onnx CUDA).
COPY backend/requirements.txt ./requirements.txt
RUN python3 -m pip install --no-cache-dir --upgrade pip && \
    python3 -m pip install --no-cache-dir -r requirements.txt

# Set to 0 for a smaller Whisper-only image. Weights are always downloaded
# explicitly through Models, never baked into the container.
ARG INSTALL_TRANSFORMERS=1
COPY backend/requirements-transformers.txt ./requirements-transformers.txt
RUN if [ "$INSTALL_TRANSFORMERS" = "1" ]; then \
      python3 -m pip install --no-cache-dir torch==2.10.0 torchaudio==2.10.0 --index-url https://download.pytorch.org/whl/cu128 && \
      python3 -m pip install --no-cache-dir -r requirements-transformers.txt; \
    fi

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
