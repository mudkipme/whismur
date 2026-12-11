"""GPU discovery: NVML on CUDA, the ggml library bundled with CrispASR on Vulkan."""
from __future__ import annotations

import ctypes
from dataclasses import dataclass
from functools import cache
from pathlib import Path

from .config import settings

_GPU_TYPES = (1, 2)  # GGML_BACKEND_DEVICE_TYPE_GPU, _IGPU


@dataclass
class GpuDevice:
    name: str
    free: int
    total: int


@cache
def _ggml():
    import crispasr

    lib = ctypes.CDLL(str(Path(crispasr.__file__).with_name("libggml.so.1")))
    lib.ggml_backend_dev_count.restype = ctypes.c_size_t
    lib.ggml_backend_dev_get.argtypes = [ctypes.c_size_t]
    lib.ggml_backend_dev_get.restype = ctypes.c_void_p
    lib.ggml_backend_dev_type.argtypes = [ctypes.c_void_p]
    lib.ggml_backend_dev_type.restype = ctypes.c_int
    lib.ggml_backend_dev_description.argtypes = [ctypes.c_void_p]
    lib.ggml_backend_dev_description.restype = ctypes.c_char_p
    lib.ggml_backend_dev_memory.argtypes = [
        ctypes.c_void_p, ctypes.POINTER(ctypes.c_size_t), ctypes.POINTER(ctypes.c_size_t),
    ]
    return lib


def _cuda_devices() -> list[GpuDevice]:
    try:
        import ctranslate2

        count = ctranslate2.get_cuda_device_count()
    except Exception:
        return []
    try:
        import pynvml

        pynvml.nvmlInit()
        try:
            devices = []
            for index in range(count):
                handle = pynvml.nvmlDeviceGetHandleByIndex(index)
                memory = pynvml.nvmlDeviceGetMemoryInfo(handle)
                devices.append(GpuDevice(pynvml.nvmlDeviceGetName(handle), int(memory.free), int(memory.total)))
            return devices
        finally:
            pynvml.nvmlShutdown()
    except Exception:
        return [GpuDevice("NVIDIA GPU", 0, 0) for _ in range(count)]


def gpu_devices() -> list[GpuDevice]:
    """GPUs that the inference runtime can use, with their current memory."""
    if settings.backend == "cuda":
        return _cuda_devices()
    try:
        lib = _ggml()
    except OSError:
        return []
    devices = []
    for index in range(lib.ggml_backend_dev_count()):
        device = lib.ggml_backend_dev_get(index)
        if lib.ggml_backend_dev_type(device) not in _GPU_TYPES:
            continue
        free, total = ctypes.c_size_t(), ctypes.c_size_t()
        lib.ggml_backend_dev_memory(device, ctypes.byref(free), ctypes.byref(total))
        name = lib.ggml_backend_dev_description(device)
        devices.append(GpuDevice(name.decode(errors="replace") if name else "GPU", free.value, total.value))
    return devices


def gpu_available() -> bool:
    return bool(gpu_devices())


def gpu_memory() -> tuple[int, int] | None:
    """Free and total bytes on the first GPU, or None when it can't tell."""
    devices = gpu_devices()
    if not devices or devices[0].total == 0:
        return None
    return devices[0].free, devices[0].total


def no_gpu_message() -> str:
    if settings.backend == "cuda":
        return "No CUDA GPU available. This Whismur image requires an NVIDIA GPU; use the Vulkan image for AMD or Intel."
    return "No Vulkan GPU available. Whismur requires a GPU with a Vulkan driver."
