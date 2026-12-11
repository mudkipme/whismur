"""Measure one local ASR model on real audio, including sampled GPU memory.

Run from engine: python scripts/benchmark_asr.py --model qwen3-asr-0.6b \
    --audio speech.wav --download
"""
import argparse
import json
from pathlib import Path
import sys
import threading
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import model_manager
from app.catalog import CATALOG, validate_options
from app.config import settings
from app.gpu import gpu_memory
from app.transcriber import transcriber


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--model', choices=[n for n, s in CATALOG.items() if s.role == 'transcription'], required=True)
    parser.add_argument('--audio', type=Path, required=True)
    parser.add_argument('--language', default=None)
    parser.add_argument('--download', action='store_true')
    args = parser.parse_args()
    settings.ensure_dirs()
    if not args.audio.is_file():
        parser.error('Audio file does not exist')
    validate_options(args.model, args.language)
    # Qwen also uses its aligner when it is downloaded, as in the app.
    if not model_manager.is_downloaded(args.model):
        if not args.download:
            parser.error(f'Download {args.model} in the app or pass --download')
        model_manager._run_download(args.model)
        if not model_manager.is_downloaded(args.model):
            raise RuntimeError(model_manager._downloads.get(args.model))

    done = threading.Event()
    peak_mib = []
    baseline = gpu_memory()

    def monitor():
        # Device-wide usage above the starting point; Vulkan has no per-process view.
        while not done.is_set():
            memory = gpu_memory()
            if memory is not None and baseline is not None:
                peak_mib.append((baseline[0] - memory[0]) // 2 ** 20)
            done.wait(0.25)

    thread = threading.Thread(target=monitor, daemon=True)
    thread.start()
    try:
        start = time.monotonic()
        transcriber._load(args.model)
        load_seconds = time.monotonic() - start
        start = time.monotonic()
        result = transcriber.transcribe(str(args.audio.resolve()), args.model, language=args.language)
        inference_seconds = time.monotonic() - start
        print(json.dumps({
            'model': args.model,
            'chunk_seconds': settings.chunk_seconds,
            'load_seconds': round(load_seconds, 3),
            'inference_seconds': round(inference_seconds, 3),
            'audio_seconds': result.duration,
            'sampled_peak_device_mib': max(peak_mib) if peak_mib else None,
            'language': result.language,
            'text': '\n'.join(s.text for s in result.segments),
            'segments': [s.to_json() for s in result.segments],
        }, ensure_ascii=False, indent=2))
    finally:
        transcriber.unload()
        done.set()
        thread.join()


if __name__ == '__main__':
    main()
