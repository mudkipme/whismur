"""System / health endpoints."""
from __future__ import annotations

from fastapi import APIRouter

from ..config import settings
from ..schemas import GpuInfo
from ..transcriber import cuda_device_count

router = APIRouter(prefix="/api/system", tags=["system"])


@router.get("/health")
async def health() -> dict:
    return {"status": "ok"}


@router.get("/gpu", response_model=GpuInfo)
async def gpu() -> GpuInfo:
    count = cuda_device_count()
    return GpuInfo(
        available=count > 0,
        device_count=count,
        compute_type=settings.compute_type,
    )
