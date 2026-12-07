"""System / health endpoints."""
from __future__ import annotations

from fastapi import APIRouter

from ..config import settings
from ..schemas import GpuInfo, MessageResponse
from ..transcriber import cuda_device_count
from ..worker import worker

router = APIRouter(prefix="/system", tags=["system"])


@router.get("/health")
async def health() -> dict:
    return {"status": "ok"}


@router.get("/gpu", response_model=GpuInfo)
def gpu() -> GpuInfo:
    count = cuda_device_count()
    return GpuInfo(
        available=count > 0,
        device_count=count,
        compute_type=settings.compute_type,
    )


@router.post("/release-vram", response_model=MessageResponse)
def release_vram() -> MessageResponse:
    """Unload the transcription model so another process can use the GPU."""
    released = worker.release_vram().wait(timeout=120)
    return MessageResponse(message="Released" if released else "Still busy")
