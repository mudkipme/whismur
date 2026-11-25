"""Measure one local ASR model on real audio, including sampled process VRAM.

Run from backend: python scripts/benchmark_asr.py --model qwen3-asr-0.6b \
    --audio speech.wav --download
"""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import model_manager
from app.catalog import CATALOG, validate_options
from app.config import settings
from app.transcriber import transcriber
from app.schemas import OutputFormat
from app.subtitles import render


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--model', choices=[n for n, s in CATALOG.items() if s.role == 'transcription'], required=True)
    parser.add_argument('--audio', type=Path, required=True)
    parser.add_argument('--language', default=None)
    parser.add_argument('--output-format', choices=['txt', 'srt', 'vtt'], default='txt')
    parser.add_argument('--download', action='store_true')
    args = parser.parse_args()
    settings.ensure_dirs()
    if not args.audio.is_file():
        parser.error('Audio file does not exist')
    validate_options(args.model, args.output_format, args.language)
    required = [args.model]
    if args.output_format != 'txt' and CATALOG[args.model].alignment_model:
        required.append(CATALOG[args.model].alignment_model)
    for name in required:
        if not model_manager.is_downloaded(name):
            if not args.download:
                parser.error(f'Download {name} in the app or pass --download')
            model_manager._run_download(name)
            if not model_manager.is_downloaded(name):
                raise RuntimeError(model_manager._downloads.get(name))

    done = threading.Event()
    peak_mib = []

    def monitor():
        while not done.is_set():
            try:
                output = subprocess.run(
                    ['nvidia-smi', '--query-compute-apps=pid,used_gpu_memory', '--format=csv,noheader,nounits'],
                    capture_output=True, text=True, timeout=2, check=True,
                ).stdout
                for line in output.splitlines():
                    pid, memory = (value.strip() for value in line.split(','))
                    if pid == str(os.getpid()):
                        peak_mib.append(int(memory))
            except (OSError, ValueError, subprocess.SubprocessError):
                pass  # Some drivers do not expose per-process memory.
            done.wait(0.25)

    thread = threading.Thread(target=monitor, daemon=True)
    thread.start()
    try:
        start = time.monotonic()
        transcriber._load(args.model)
        load_seconds = time.monotonic() - start
        start = time.monotonic()
        result = transcriber.transcribe(str(args.audio.resolve()), args.model, language=args.language, output_format=args.output_format)
        inference_seconds = time.monotonic() - start
        print(json.dumps({
            'model': args.model,
            'chunk_seconds': settings.chunk_seconds,
            'load_seconds': round(load_seconds, 3),
            'inference_seconds': round(inference_seconds, 3),
            'audio_seconds': result.duration,
            'sampled_peak_process_mib': max(peak_mib) if peak_mib else None,
            'language': result.language,
            'text': '\n'.join(s.text for s in result.segments),
            'output_format': args.output_format,
            'output': render(result.segments, OutputFormat(args.output_format)),
        }, ensure_ascii=False, indent=2))
    finally:
        transcriber.unload()
        done.set()
        thread.join()


if __name__ == '__main__':
    main()
