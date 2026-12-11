"""Whismur engine: internal GPU inference and model management service.

The Bun server is the public API; it calls this service over loopback HTTP.
"""
from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI

from . import __version__
from .config import settings
from .events import broker
from .routers import events, jobs, models, system
from .gpu import gpu_available, no_gpu_message
from .worker import worker

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("whismur")


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings.ensure_dirs()
    broker.bind_loop(asyncio.get_running_loop())
    if not gpu_available():
        logger.warning("%s Transcription jobs will fail.", no_gpu_message())
    worker.start()
    yield
    worker.stop()


app = FastAPI(title="Whismur engine", version=__version__, lifespan=lifespan)
app.include_router(system.router)
app.include_router(models.router)
app.include_router(jobs.router)
app.include_router(events.router)
