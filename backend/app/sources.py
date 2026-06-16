"""Resolve task inputs into a local audio file.

Uploads (including microphone recordings) are written straight to disk by the
router. URLs are fetched here with yt-dlp at task time (off the request path,
inside the worker's DOWNLOADING phase).
"""
from __future__ import annotations

import logging
from pathlib import Path
from typing import Tuple

import yt_dlp

logger = logging.getLogger(__name__)


def download_url(url: str, dest_dir: Path, task_id: str) -> Tuple[str, str]:
    """Download best audio for `url` into `dest_dir`.

    Returns ``(file_path, title)``. faster-whisper decodes the container
    directly via PyAV/ffmpeg, so we keep yt-dlp's native bestaudio stream
    without a re-encode step.
    """
    outtmpl = str(dest_dir / f"{task_id}.%(ext)s")
    ydl_opts = {
        "format": "bestaudio/best",
        "outtmpl": outtmpl,
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "restrictfilenames": True,
    }
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(url, download=True)
        if info is None:
            raise RuntimeError(f"yt-dlp returned no media for {url}")
        file_path = ydl.prepare_filename(info)
        title = info.get("title") or url

    if not Path(file_path).exists():
        raise RuntimeError(f"Downloaded file not found: {file_path}")

    logger.info("Downloaded %s -> %s", url, file_path)
    return file_path, title
