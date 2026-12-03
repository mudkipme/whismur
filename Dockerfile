# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# Stage 1 — build the React frontend and bundle the Bun server
# ---------------------------------------------------------------------------
FROM oven/bun:1.4.5 AS web
WORKDIR /src

COPY package.json bun.lock ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY frontend/package.json frontend/
RUN bun install --frozen-lockfile

COPY shared/ shared/
COPY server/ server/
COPY frontend/ frontend/
RUN bun run --filter '@whismur/frontend' build && \
    bun run --filter '@whismur/server' build

# ---------------------------------------------------------------------------
# Stage 2 — CUDA runtime with Python (engine), Bun (server), ffmpeg, yt-dlp
# ---------------------------------------------------------------------------
# CUDA 12.8 + cuDNN 9 supports CTranslate2, PyTorch, and the sherpa-onnx CUDA wheel.
FROM nvidia/cuda:12.8.1-cudnn-runtime-ubuntu24.04 AS runtime

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    WHISMUR_DATA_DIR=/data \
    WHISMUR_STATIC_DIR=/app/static

RUN apt-get update && apt-get install -y --no-install-recommends \
        python3 \
        python3-pip \
        python3-venv \
        ffmpeg \
        ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY --from=oven/bun:1.4.5 /usr/local/bin/bun /usr/local/bin/bun

WORKDIR /app
RUN python3 -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

# Python dependencies first for better layer caching.
# Upgrade pip first so Ubuntu 24.04's bundled pip 24.0 accepts Metadata-Version 2.4 wheels (e.g. sherpa-onnx CUDA).
COPY engine/requirements.txt ./requirements.txt
RUN python3 -m pip install --no-cache-dir --upgrade pip && \
    python3 -m pip install --no-cache-dir -r requirements.txt

# Set to 0 for a smaller Whisper-only image. Weights are always downloaded
# explicitly through Models, never baked into the container.
ARG INSTALL_TRANSFORMERS=1
COPY engine/requirements-transformers.txt ./requirements-transformers.txt
RUN if [ "$INSTALL_TRANSFORMERS" = "1" ]; then \
      python3 -m pip install --no-cache-dir torch==2.10.0 torchaudio==2.10.0 --index-url https://download.pytorch.org/whl/cu128 && \
      python3 -m pip install --no-cache-dir -r requirements-transformers.txt; \
    fi

# The server runs the yt-dlp CLI for URL sources. Refresh it on every build
# (busts the cache via the date arg) so it keeps up with site changes.
ARG YTDLP_REFRESH=unset
RUN python3 -m pip install --no-cache-dir -U yt-dlp

COPY engine/app ./engine/app
COPY --from=web /src/server/dist/index.js ./server/index.js
COPY --from=web /src/frontend/dist ./static
COPY docker/start.sh ./start.sh

# Persistent state (db, media, models).
VOLUME ["/data"]
EXPOSE 8000

CMD ["/app/start.sh"]
