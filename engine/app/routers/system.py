"""System / health endpoints."""
from __future__ import annotations

from fastapi import APIRouter

from ..config import settings
from ..gpu import gpu_devices
from ..schemas import GpuInfo, MessageResponse
from ..worker import worker

router = APIRouter(prefix="/system", tags=["system"])


@router.get("/health")
async def health() -> dict:
    return {"status": "ok"}


@router.get("/gpu", response_model=GpuInfo)
def gpu() -> GpuInfo:
    devices = [device.name for device in gpu_devices()]
    return GpuInfo(available=bool(devices), backend=settings.backend, devices=devices)


@router.post("/release-vram", response_model=MessageResponse)
def release_vram() -> MessageResponse:
    """Unload the transcription model so another process can use the GPU."""
    released = worker.release_vram().wait(timeout=120)
    return MessageResponse(message="Released" if released else "Still busy")
