"""FastAPI application entrypoint.

Serves the REST API under ``/api`` and, when a built frontend is present in
``settings.static_dir``, the React SPA at the web root.
"""
from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from . import __version__
from .config import settings
from .db import init_db
from .events import broker
from .routers import events, models, system, tasks
from .transcriber import gpu_available
from .worker import worker

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("whismur")


@asynccontextmanager
async def lifespan(app: FastAPI):
    broker.bind_loop(asyncio.get_running_loop())
    init_db()
    if not gpu_available():
        logger.warning("No CUDA device detected — transcription tasks will fail. "
                       "Whismur is designed to run on an NVIDIA GPU.")
    worker.start()
    yield
    worker.stop()


app = FastAPI(title="Whismur", version=__version__, lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(system.router)
app.include_router(models.router)
app.include_router(tasks.router)
app.include_router(events.router)


# --- Static SPA (optional; present in the Docker image) -------------------
_index = settings.static_dir / "index.html"
if _index.exists():
    app.mount(
        "/assets",
        StaticFiles(directory=settings.static_dir / "assets"),
        name="assets",
    )

    @app.get("/{full_path:path}", include_in_schema=False)
    async def spa(full_path: str):
        # API routes are matched earlier; everything else serves the SPA shell.
        candidate = settings.static_dir / full_path
        if full_path and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(_index)
else:
    @app.get("/", include_in_schema=False)
    async def root() -> dict:
        return {"name": "Whismur", "version": __version__, "docs": "/docs"}
