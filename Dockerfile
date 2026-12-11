# syntax=docker/dockerfile:1

# cuda (NVIDIA, default) or vulkan (NVIDIA, AMD and Intel).
ARG BACKEND=cuda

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
# Stage 2 — GPU runtime with Python (engine), Bun (server), ffmpeg, yt-dlp
# ---------------------------------------------------------------------------
# BACKEND=cuda: NVIDIA only. CUDA 12.8 + cuDNN 9 supports CTranslate2, PyTorch
# and the sherpa-onnx CUDA wheel.
FROM nvidia/cuda:12.8.1-cudnn-runtime-ubuntu24.04 AS runtime-cuda

# BACKEND=vulkan: the GPU driver comes from the host. NVIDIA's container
# toolkit mounts its Vulkan driver (it needs libegl1), and Mesa provides AMD
# (RADV) and Intel.
FROM ubuntu:24.04 AS runtime-vulkan
RUN apt-get update && apt-get install -y --no-install-recommends \
        libvulkan1 \
        mesa-vulkan-drivers \
        libegl1 \
    && rm -rf /var/lib/apt/lists/*

FROM runtime-${BACKEND} AS runtime
ARG BACKEND

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    WHISMUR_BACKEND=${BACKEND} \
    WHISMUR_DATA_DIR=/data \
    WHISMUR_STATIC_DIR=/app/static \
    NVIDIA_DRIVER_CAPABILITIES=compute,graphics,utility \
    XDG_CACHE_HOME=/data/cache

RUN apt-get update && apt-get install -y --no-install-recommends \
        python3 \
        python3-venv \
        ffmpeg \
        ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY --from=oven/bun:1.4.5 /usr/local/bin/bun /usr/local/bin/bun

WORKDIR /app
RUN python3 -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

# Upgrade pip first so Ubuntu 24.04's bundled pip 24.0 accepts Metadata-Version
# 2.4 wheels. Some wheels (CrispASR) ship a shared library several times under
# its versioned names; hard-link identical copies in the same layer.
COPY engine/requirements*.txt ./
RUN python3 -m pip install --no-cache-dir --upgrade pip && \
    if [ "$BACKEND" = cuda ]; then \
      python3 -m pip install --no-cache-dir torch==2.10.0 torchaudio==2.10.0 --index-url https://download.pytorch.org/whl/cu128; \
    fi && \
    python3 -m pip install --no-cache-dir -r requirements-${BACKEND}.txt && \
    python3 - <<'PY'
import hashlib, os, pathlib, sysconfig
groups = {}
for path in pathlib.Path(sysconfig.get_paths()["purelib"]).rglob("*.so*"):
    if path.is_file() and not path.is_symlink():
        groups.setdefault(path.stat().st_size, []).append(path)
for paths in groups.values():
    if len(paths) < 2:
        continue
    seen = {}
    for path in sorted(paths):
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if digest in seen:
            path.unlink()
            os.link(seen[digest], path)
        else:
            seen[digest] = path
PY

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
