"""Decode arbitrary media to disk, then read bounded 16 kHz mono chunks."""
from contextlib import contextmanager
import subprocess
import tempfile
import wave

import numpy as np

SAMPLE_RATE = 16000


@contextmanager
def decoded_wav(path, check_cancel):
    # Disk-backed PCM avoids holding a multi-hour recording in system RAM.
    with tempfile.TemporaryDirectory(prefix="whismur-audio-") as directory:
        wav_path = f"{directory}/audio.wav"
        with tempfile.TemporaryFile() as errors:
            process = subprocess.Popen(
                ["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", path,
                 "-vn", "-ac", "1", "-ar", str(SAMPLE_RATE), "-c:a", "pcm_s16le", wav_path],
                stdout=subprocess.DEVNULL, stderr=errors,
            )
            try:
                while process.poll() is None:
                    check_cancel()
                    try:
                        process.wait(timeout=0.2)
                    except subprocess.TimeoutExpired:
                        pass
                if process.returncode:
                    errors.seek(0)
                    raise RuntimeError(f"Audio decoding failed: {errors.read(4096).decode(errors='replace')}")
                check_cancel()
                yield wav_path
            finally:
                if process.poll() is None:
                    process.kill()
                process.wait()


@contextmanager
def decoded_audio(path, check_cancel):
    with decoded_wav(path, check_cancel) as wav_path, wave.open(wav_path, "rb") as audio:
        yield audio


def iter_chunks(audio, seconds):
    """Prefer a quiet boundary in the final two seconds; never overlap or skip."""
    rate = audio.getframerate()
    while audio.tell() < audio.getnframes():
        position = audio.tell()
        samples = np.frombuffer(audio.readframes(seconds * rate), dtype="<i2").astype(np.float32) / 32768
        if audio.tell() < audio.getnframes() and len(samples) >= 3 * rate:
            window = rate // 10
            tail_start = len(samples) - 2 * rate
            tail = samples[tail_start:]
            energy = np.mean(tail.reshape(-1, window) ** 2, axis=1)
            quiet = int(np.argmin(energy))
            # Only shorten at silence. Otherwise keep the bounded hard cut.
            if energy[quiet] < 0.0001:
                end = tail_start + (quiet + 1) * window
                samples = samples[:end]
                audio.setpos(position + end)
        yield position / rate, samples
