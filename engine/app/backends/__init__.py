"""Inference backends. Each module exposes ``load(name, path)``; only the
configured one is imported, since the other runtime is not installed."""
from ..config import settings


def load(name, path):
    if settings.backend == "cuda":
        from .cuda import load as load_backend
    else:
        from .vulkan import load as load_backend
    return load_backend(name, path)
