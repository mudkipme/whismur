"""Model capabilities shared by download, inference and API validation."""
from dataclasses import dataclass
from importlib.util import find_spec
from importlib.metadata import PackageNotFoundError, version
from packaging.version import Version

from faster_whisper.utils import _MODELS


@dataclass(frozen=True)
class ModelSpec:
    name: str
    repo: str
    engine: str = "faster-whisper"
    description: str = "Whisper transcription with native timestamps."
    languages: tuple[str, ...] = ()  # empty means Whisper's multilingual set
    language_hint: bool = True
    timestamps: bool = True
    license: str = "MIT"
    vram: str = "Depends on model size and compute type"
    vram_gb: float = 4.0
    """Free VRAM to wait for before loading the model."""
    recommended: bool = False
    role: str = "transcription"
    alignment_model: str | None = None
    timestamp_languages: tuple[str, ...] = ()
    onnx_file: str | None = None


QWEN_LANGUAGES = tuple("zh en yue ar de fr es pt id it ko ru th vi ja tr hi ms nl sv da fi pl cs fil fa el hu mk ro".split())
PARAKEET_LANGUAGES = tuple("bg hr cs da nl en et fi fr de el hu it lv lt mt pl pt ro sk sl es sv ru uk".split())
QWEN_ALIGNER = "qwen3-forced-aligner-0.6b"
SPEAKER_SEGMENTATION = "pyannote-segmentation-3.0"
SPEAKER_EMBEDDING = "3dspeaker-eres2net"
SPEAKER_MODELS = (SPEAKER_SEGMENTATION, SPEAKER_EMBEDDING)
# Japanese/Korean need additional upstream tokenizers not installed by this app.
ALIGNMENT_LANGUAGES = tuple("zh en yue fr de it pt ru es".split())
WHISPER_VRAM_GB = {"tiny": 1, "base": 1, "small": 2, "medium": 3}

CATALOG = {
    "qwen3-asr-1.7b": ModelSpec(
        "qwen3-asr-1.7b", "Qwen/Qwen3-ASR-1.7B-hf", "qwen3-asr",
        "English and Mandarin transcription; precise timestamps with the shared Qwen aligner. Review mixed-language recordings for omissions.",
        QWEN_LANGUAGES, license="Apache-2.0",
        alignment_model=QWEN_ALIGNER, timestamp_languages=ALIGNMENT_LANGUAGES,
        vram="Estimated 6–8 GB (BF16, batch 1, 20 s chunks)", vram_gb=6, recommended=True,
    ),
    "qwen3-asr-0.6b": ModelSpec(
        "qwen3-asr-0.6b", "Qwen/Qwen3-ASR-0.6B-hf", "qwen3-asr",
        "English and Mandarin with more VRAM headroom; precise timestamps with the shared Qwen aligner.",
        QWEN_LANGUAGES, license="Apache-2.0",
        alignment_model=QWEN_ALIGNER, timestamp_languages=ALIGNMENT_LANGUAGES,
        vram="Estimated 3–4 GB (BF16, batch 1, 20 s chunks)", vram_gb=3, recommended=True,
    ),
    "parakeet-tdt-0.6b-v3": ModelSpec(
        "parakeet-tdt-0.6b-v3", "nvidia/parakeet-tdt-0.6b-v3", "parakeet",
        "Fast English / European-language transcription. Does not support Mandarin.",
        PARAKEET_LANGUAGES, language_hint=False, license="CC-BY-4.0",
        vram="Estimated 3–5 GB (FP32, batch 1, 20 s chunks)", vram_gb=3,
    ),
    "granite-speech-5.0-470m": ModelSpec(
        "granite-speech-5.0-470m", "ibm-granite/granite-speech-5.0-470m-turboctc", "granite",
        "Compact, fast English-only transcription with coarse timestamps. Does not support Mandarin.",
        ("en",), timestamps=False, license="Apache-2.0",
        vram="Estimated 2–4 GB (FP32, batch 1, 20 s chunks)", vram_gb=2,
    ),
    QWEN_ALIGNER: ModelSpec(
        QWEN_ALIGNER, "Qwen/Qwen3-ForcedAligner-0.6B-hf", "qwen3-aligner",
        "Shared word-timing model for both Qwen3-ASR models. Download once for precise timestamps and speaker labels.",
        ALIGNMENT_LANGUAGES, language_hint=False, timestamps=False, license="Apache-2.0",
        vram="Runs after the ASR model is unloaded; batch 1, 20 s chunks", role="alignment",
    ),
    SPEAKER_SEGMENTATION: ModelSpec(
        SPEAKER_SEGMENTATION, "csukuangfj/sherpa-onnx-pyannote-segmentation-3-0", "sherpa-onnx",
        "Detects speaker turns for speaker labels. Download with 3dspeaker-eres2net.",
        language_hint=False, timestamps=False, vram="Runs on GPU before the ASR model loads", role="diarization",
        onnx_file="model.onnx",
    ),
    SPEAKER_EMBEDDING: ModelSpec(
        SPEAKER_EMBEDDING, "csukuangfj/speaker-embedding-models", "sherpa-onnx",
        "Matches voices across turns. Download with pyannote-segmentation-3.0.",
        language_hint=False, timestamps=False, license="Apache-2.0", vram="Runs on GPU before the ASR model loads", role="diarization",
        onnx_file="3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx",
    ),
}
for name, repo in _MODELS.items():
    CATALOG[name] = ModelSpec(
        name, repo, languages=("en",) if name.endswith(".en") or name.startswith("distil-") else (),
        recommended=name in ("large-v3", "large-v3-turbo"),
        vram="Plan for 4–6 GB; int8_float16 saves memory" if name in ("large-v3", "large-v3-turbo", "turbo") else "Depends on model size and compute type",
        vram_gb=next((gb for size, gb in WHISPER_VRAM_GB.items() if size in name), 4),
    )


def runtime_available(spec: ModelSpec) -> bool:
    if spec.engine == "faster-whisper":
        return True
    if spec.engine == "sherpa-onnx":
        try:
            return find_spec("sherpa_onnx") is not None and "+cuda" in version("sherpa-onnx")
        except PackageNotFoundError:
            return False
    packages = ("torch", "transformers", "librosa")
    if spec.engine == "granite":
        packages += ("torchaudio",)
    try:
        return Version(version("transformers")) >= Version("5.16.0") and all(find_spec(p) is not None for p in packages)
    except PackageNotFoundError:
        return False


def validate_options(name: str, language: str | None, speaker_labels: bool = False) -> None:
    spec = CATALOG[name]
    if spec.role != "transcription":
        raise ValueError("Select a transcription model.")
    if speaker_labels and not spec.timestamps:
        raise ValueError("Speaker labels require Whisper, Qwen (with aligner), or Parakeet.")
    if language and not spec.language_hint:
        raise ValueError(f"{name} detects language automatically and cannot accept a language hint.")
    if language and spec.languages and language not in spec.languages:
        raise ValueError(f"Language '{language}' is not supported by {name}.")
    if speaker_labels and spec.timestamp_languages and language and language not in spec.timestamp_languages:
        raise ValueError(f"Qwen speaker labels need alignment, which supports {', '.join(spec.timestamp_languages)}.")
