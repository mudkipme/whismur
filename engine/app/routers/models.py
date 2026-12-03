"""Model management endpoints: list / download / delete."""
from __future__ import annotations

from typing import List

from fastapi import APIRouter, HTTPException

from .. import model_manager
from ..catalog import CATALOG, SPEAKER_MODELS, runtime_available
from ..events import broker
from ..schemas import MessageResponse, ModelInfo
from ..worker import worker

router = APIRouter(prefix="/models", tags=["models"])


@router.get("", response_model=List[ModelInfo])
def list_models() -> List[ModelInfo]:
    return model_manager.list_models()


@router.post("/{name}/download", response_model=MessageResponse)
def download_model(name: str) -> MessageResponse:
    spec = CATALOG.get(name)
    if spec is None:
        raise HTTPException(status_code=404, detail=f"Unknown model '{name}'")
    if not runtime_available(spec):
        requirements = "requirements.txt" if spec.role == "diarization" else "requirements-transformers.txt"
        raise HTTPException(
            status_code=400,
            detail=f"Install engine/{requirements} and restart to use this model.",
        )
    if model_manager.is_downloaded(name):
        return MessageResponse(message=f"Model '{name}' is already downloaded")
    if model_manager.is_downloading(name):
        return MessageResponse(message=f"Model '{name}' is already downloading")
    model_manager.start_download(name)
    broker.publish({"event": "models"})
    return MessageResponse(message=f"Downloading '{name}'")


def _in_use(aliases: list[str]) -> bool:
    for job in worker.active_jobs():
        if job.model in aliases or CATALOG[job.model].alignment_model in aliases:
            return True
        if job.speaker_labels and any(alias in SPEAKER_MODELS for alias in aliases):
            return True
    return False


@router.delete("/{name}", response_model=MessageResponse)
def delete_model(name: str) -> MessageResponse:
    if name not in model_manager.MODEL_REPOS:
        raise HTTPException(status_code=404, detail=f"Unknown model '{name}'")
    if model_manager.is_downloading(name):
        raise HTTPException(status_code=409, detail="Model is currently downloading")
    aliases = [n for n, repo in model_manager.MODEL_REPOS.items() if repo == model_manager.MODEL_REPOS[name]]
    if _in_use(aliases):
        raise HTTPException(status_code=409, detail="Model is used by an active or queued task")
    try:
        deleted = model_manager.delete_model(name)
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    if not deleted:
        raise HTTPException(status_code=404, detail="Model is not downloaded")
    worker.unload_models(aliases)
    broker.publish({"event": "models"})
    return MessageResponse(message=f"Deleted '{name}'")
