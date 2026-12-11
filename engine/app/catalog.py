"""Model capabilities shared by download, inference and API validation.

Each backend has its own model files: CUDA runs Transformers and CTranslate2
snapshots, Vulkan runs single GGUF/ggml files. Model names are the same where
both offer a model, so transcripts and settings carry over between images.
"""
from dataclasses import dataclass

from .config import settings


@dataclass(frozen=True)
class ModelSpec:
    name: str
    repo: str
    engine: str = "whisper"
    description: str = "Whisper transcription."
    languages: tuple[str, ...] = ()  # empty means Whisper's multilingual set
    language_hint: bool = True
    timestamps: bool = True
    license: str = "MIT"
    vram: str = "~1 GB VRAM"
    vram_gb: float = 1.0
    """Free VRAM to wait for before loading the model."""
    recommended: bool = False
    role: str = "transcription"
    alignment_model: str | None = None
    timestamp_languages: tuple[str, ...] = ()
    file: str | None = None
    """A single weights file to download; without it the whole repository snapshot is used."""
    onnx_file: str | None = None
    """The ONNX file inside a snapshot."""


QWEN_LANGUAGES = tuple("zh en yue ar de fr es pt id it ko ru th vi ja tr hi ms nl sv da fi pl cs fil fa el hu mk ro".split())
PARAKEET_LANGUAGES = tuple("bg hr cs da nl en et fi fr de el hu it lv lt mt pl pt ro sk sl es sv ru uk".split())
QWEN_ALIGNER = "qwen3-forced-aligner-0.6b"
SPEAKER_SEGMENTATION = "pyannote-segmentation-3.0"
SPEAKER_EMBEDDING = "3dspeaker-eres2net"
SPEAKER_MODELS = (SPEAKER_SEGMENTATION, SPEAKER_EMBEDDING)
SPEAKER_SEGMENTATION_REPO = "csukuangfj/sherpa-onnx-pyannote-segmentation-3-0"
SPEAKER_EMBEDDING_REPO = "csukuangfj/speaker-embedding-models"
SPEAKER_EMBEDDING_FILE = "3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx"
QWEN_DESCRIPTION = "Multilingual ASR, strong on English and Mandarin."
QWEN_SMALL_DESCRIPTION = "Smaller Qwen3-ASR with lower VRAM usage."
PARAKEET_DESCRIPTION = "Fast English and European-language ASR."
ALIGNER_DESCRIPTION = "Word-level alignment for Qwen3-ASR."
SEGMENTATION_DESCRIPTION = "Speaker turn detection (pair with 3dspeaker-eres2net)."
EMBEDDING_DESCRIPTION = "Speaker voice matching (pair with pyannote-segmentation-3.0)."


def _cuda_catalog() -> tuple[dict[str, ModelSpec], tuple[str, ...]]:
    from faster_whisper.utils import _MODELS

    # Japanese/Korean need additional upstream tokenizers not installed by this app.
    alignment_languages = tuple("zh en yue fr de it pt ru es".split())
    catalog = {
        "qwen3-asr-1.7b": ModelSpec(
            "qwen3-asr-1.7b", "Qwen/Qwen3-ASR-1.7B-hf", "qwen3-asr", QWEN_DESCRIPTION,
            QWEN_LANGUAGES, license="Apache-2.0",
            alignment_model=QWEN_ALIGNER, timestamp_languages=alignment_languages,
            vram="~6–8 GB VRAM", vram_gb=6, recommended=True,
        ),
        "qwen3-asr-0.6b": ModelSpec(
            "qwen3-asr-0.6b", "Qwen/Qwen3-ASR-0.6B-hf", "qwen3-asr", QWEN_SMALL_DESCRIPTION,
            QWEN_LANGUAGES, license="Apache-2.0",
            alignment_model=QWEN_ALIGNER, timestamp_languages=alignment_languages,
            vram="~3–4 GB VRAM", vram_gb=3, recommended=True,
        ),
        "parakeet-tdt-0.6b-v3": ModelSpec(
            "parakeet-tdt-0.6b-v3", "nvidia/parakeet-tdt-0.6b-v3", "parakeet", PARAKEET_DESCRIPTION,
            PARAKEET_LANGUAGES, language_hint=False, license="CC-BY-4.0",
            vram="~3–5 GB VRAM", vram_gb=3,
        ),
        "granite-speech-5.0-470m": ModelSpec(
            "granite-speech-5.0-470m", "ibm-granite/granite-speech-5.0-470m-turboctc", "granite",
            "Compact English-only ASR.",
            ("en",), timestamps=False, license="Apache-2.0",
            vram="~2–4 GB VRAM", vram_gb=2,
        ),
        QWEN_ALIGNER: ModelSpec(
            QWEN_ALIGNER, "Qwen/Qwen3-ForcedAligner-0.6B-hf", "qwen3-aligner", ALIGNER_DESCRIPTION,
            alignment_languages, language_hint=False, timestamps=False, license="Apache-2.0",
            vram="Runs after ASR", role="alignment",
        ),
        SPEAKER_SEGMENTATION: ModelSpec(
            SPEAKER_SEGMENTATION, SPEAKER_SEGMENTATION_REPO, "sherpa-onnx", SEGMENTATION_DESCRIPTION,
            language_hint=False, timestamps=False, vram="Runs before ASR", role="diarization",
            onnx_file="model.onnx",
        ),
        SPEAKER_EMBEDDING: ModelSpec(
            SPEAKER_EMBEDDING, SPEAKER_EMBEDDING_REPO, "sherpa-onnx", EMBEDDING_DESCRIPTION,
            language_hint=False, timestamps=False, license="Apache-2.0", vram="Runs before ASR", role="diarization",
            onnx_file=SPEAKER_EMBEDDING_FILE,
        ),
    }
    whisper_vram_gb = {"tiny": 1, "base": 1, "small": 2, "medium": 3}
    for name, repo in _MODELS.items():
        vram_gb = next((gb for size, gb in whisper_vram_gb.items() if size in name), 4)
        catalog[name] = ModelSpec(
            name, repo, "faster-whisper",
            languages=("en",) if name.endswith(".en") or name.startswith("distil-") else (),
            recommended=name in ("large-v3", "large-v3-turbo"),
            vram="~4–6 GB VRAM" if name in ("large-v3", "large-v3-turbo", "turbo") else f"~{vram_gb} GB VRAM",
            vram_gb=vram_gb,
        )
    return catalog, alignment_languages


def _vulkan_catalog() -> tuple[dict[str, ModelSpec], tuple[str, ...]]:
    alignment_languages = tuple("zh en yue fr de it pt ru es ja ko".split())
    catalog = {
        "qwen3-asr-1.7b": ModelSpec(
            "qwen3-asr-1.7b", "cstr/qwen3-asr-1.7b-GGUF", "qwen3-asr", QWEN_DESCRIPTION,
            QWEN_LANGUAGES, license="Apache-2.0",
            alignment_model=QWEN_ALIGNER, timestamp_languages=alignment_languages,
            vram="~4 GB VRAM", vram_gb=4, recommended=True, file="qwen3-asr-1.7b-q8_0.gguf",
        ),
        "qwen3-asr-0.6b": ModelSpec(
            "qwen3-asr-0.6b", "cstr/qwen3-asr-0.6b-GGUF", "qwen3-asr", QWEN_SMALL_DESCRIPTION,
            QWEN_LANGUAGES, license="Apache-2.0",
            alignment_model=QWEN_ALIGNER, timestamp_languages=alignment_languages,
            vram="~2 GB VRAM", vram_gb=2, recommended=True, file="qwen3-asr-0.6b-q8_0.gguf",
        ),
        "parakeet-tdt-0.6b-v3": ModelSpec(
            "parakeet-tdt-0.6b-v3", "cstr/parakeet-tdt-0.6b-v3-GGUF", "parakeet", PARAKEET_DESCRIPTION,
            PARAKEET_LANGUAGES, language_hint=False, license="CC-BY-4.0",
            file="parakeet-tdt-0.6b-v3-q8_0.gguf",
        ),
        QWEN_ALIGNER: ModelSpec(
            QWEN_ALIGNER, "cstr/qwen3-forced-aligner-0.6b-GGUF", "qwen3-aligner", ALIGNER_DESCRIPTION,
            alignment_languages, language_hint=False, timestamps=False, license="Apache-2.0",
            vram="Runs after ASR", role="alignment", file="qwen3-forced-aligner-0.6b-q8_0.gguf",
        ),
        SPEAKER_SEGMENTATION: ModelSpec(
            SPEAKER_SEGMENTATION, SPEAKER_SEGMENTATION_REPO, "sherpa-onnx", SEGMENTATION_DESCRIPTION,
            language_hint=False, timestamps=False, vram="Runs on the CPU", role="diarization",
            file="model.onnx",
        ),
        SPEAKER_EMBEDDING: ModelSpec(
            SPEAKER_EMBEDDING, SPEAKER_EMBEDDING_REPO, "sherpa-onnx", EMBEDDING_DESCRIPTION,
            language_hint=False, timestamps=False, license="Apache-2.0", vram="Runs on the CPU", role="diarization",
            file=SPEAKER_EMBEDDING_FILE,
        ),
    }
    whisper_cpp = "ggerganov/whisper.cpp"
    whisper_models = {
        "tiny.en": (whisper_cpp, "ggml-tiny.en-q8_0.bin"),
        "tiny": (whisper_cpp, "ggml-tiny-q8_0.bin"),
        "base.en": (whisper_cpp, "ggml-base.en-q8_0.bin"),
        "base": (whisper_cpp, "ggml-base-q8_0.bin"),
        "small.en": (whisper_cpp, "ggml-small.en-q8_0.bin"),
        "small": (whisper_cpp, "ggml-small-q8_0.bin"),
        "medium.en": (whisper_cpp, "ggml-medium.en-q8_0.bin"),
        "medium": (whisper_cpp, "ggml-medium-q8_0.bin"),
        "large-v1": (whisper_cpp, "ggml-large-v1.bin"),
        "large-v2": (whisper_cpp, "ggml-large-v2-q8_0.bin"),
        "large-v3": (whisper_cpp, "ggml-large-v3.bin"),
        "large": (whisper_cpp, "ggml-large-v3.bin"),
        "distil-large-v2": ("distil-whisper/distil-large-v2", "ggml-large-32-2.en.bin"),
        "distil-medium.en": ("distil-whisper/distil-medium.en", "ggml-medium-32-2.en.bin"),
        "distil-small.en": ("distil-whisper/distil-small.en", "ggml-distil-small.en.bin"),
        "distil-large-v3": ("distil-whisper/distil-large-v3-ggml", "ggml-distil-large-v3.bin"),
        "distil-large-v3.5": ("distil-whisper/distil-large-v3.5-ggml", "ggml-model.bin"),
        "large-v3-turbo": (whisper_cpp, "ggml-large-v3-turbo-q8_0.bin"),
        "turbo": (whisper_cpp, "ggml-large-v3-turbo-q8_0.bin"),
    }
    whisper_vram_gb = {"tiny": 1, "base": 1, "small": 1, "medium": 2, "turbo": 2, "distil": 2, "large-v2": 3}
    for name, (repo, file) in whisper_models.items():
        vram_gb = next((gb for key, gb in whisper_vram_gb.items() if key in name), 4)
        catalog[name] = ModelSpec(
            name, repo, languages=("en",) if name.endswith(".en") or name.startswith("distil-") else (),
            recommended=name in ("large-v3", "large-v3-turbo"), vram=f"~{vram_gb} GB VRAM", vram_gb=vram_gb,
            file=file,
        )
    return catalog, alignment_languages


CATALOG, ALIGNMENT_LANGUAGES = _cuda_catalog() if settings.backend == "cuda" else _vulkan_catalog()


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
