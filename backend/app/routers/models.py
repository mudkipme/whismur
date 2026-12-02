"""Model management endpoints: list / download / delete."""
from __future__ import annotations

from typing import List

from fastapi import APIRouter, HTTPException
from sqlmodel import select

from .. import model_manager
from ..catalog import CATALOG, SPEAKER_MODELS, runtime_available
from ..events import broker
from ..db import session_scope
from ..models import Task
from ..schemas import MessageResponse, ModelInfo, OutputFormat, TaskStatus
from ..worker import worker

router = APIRouter(prefix="/api/models", tags=["models"])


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
            detail=f"Install backend/{requirements} and restart to use this model.",
        )
    if model_manager.is_downloaded(name):
        return MessageResponse(message=f"Model '{name}' is already downloaded")
    if model_manager.is_downloading(name):
        return MessageResponse(message=f"Model '{name}' is already downloading")
    model_manager.start_download(name)
    broker.publish({"event": "models"})
    return MessageResponse(message=f"Downloading '{name}'")


@router.delete("/{name}", response_model=MessageResponse)
def delete_model(name: str) -> MessageResponse:
    if name not in model_manager.MODEL_REPOS:
        raise HTTPException(status_code=404, detail=f"Unknown model '{name}'")
    if model_manager.is_downloading(name):
        raise HTTPException(status_code=409, detail="Model is currently downloading")
    aliases = [n for n, repo in model_manager.MODEL_REPOS.items() if repo == model_manager.MODEL_REPOS[name]]
    dependents = [n for n, spec in CATALOG.items() if spec.alignment_model in aliases]
    in_use = Task.model.in_(aliases) | (
        Task.model.in_(dependents) & ((Task.output_format != OutputFormat.TXT) | Task.speaker_labels)
    )
    if name in SPEAKER_MODELS:
        in_use = in_use | Task.speaker_labels
    with session_scope() as session:
        active = session.exec(select(Task).where(
            in_use,
            Task.status.in_([TaskStatus.QUEUED, TaskStatus.DOWNLOADING, TaskStatus.RUNNING]),
        )).first()
        if active:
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
