"""Render transcription segments into txt / srt / vtt files."""
from __future__ import annotations

from dataclasses import dataclass
from typing import List

from .schemas import OutputFormat


@dataclass
class Segment:
    start: float
    end: float
    text: str
    speaker: str | None = None


def _cue_text(segment: Segment) -> str:
    text = segment.text.strip()
    return f"{segment.speaker}: {text}" if segment.speaker else text


def _format_timestamp(seconds: float, *, decimal: str) -> str:
    """HH:MM:SS<decimal>mmm — `decimal` is ',' for SRT, '.' for VTT."""
    if seconds < 0:
        seconds = 0.0
    milliseconds = round(seconds * 1000.0)
    hours, milliseconds = divmod(milliseconds, 3_600_000)
    minutes, milliseconds = divmod(milliseconds, 60_000)
    secs, milliseconds = divmod(milliseconds, 1_000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d}{decimal}{milliseconds:03d}"


def to_txt(segments: List[Segment]) -> str:
    return "\n".join(_cue_text(s) for s in segments) + "\n"


def to_srt(segments: List[Segment]) -> str:
    lines: List[str] = []
    for i, seg in enumerate(segments, start=1):
        start = _format_timestamp(seg.start, decimal=",")
        end = _format_timestamp(seg.end, decimal=",")
        lines.append(f"{i}\n{start} --> {end}\n{_cue_text(seg)}\n")
    return "\n".join(lines)


def to_vtt(segments: List[Segment]) -> str:
    lines: List[str] = ["WEBVTT", ""]
    for seg in segments:
        start = _format_timestamp(seg.start, decimal=".")
        end = _format_timestamp(seg.end, decimal=".")
        lines.append(f"{start} --> {end}\n{_cue_text(seg)}\n")
    return "\n".join(lines)


def render(segments: List[Segment], fmt: OutputFormat) -> str:
    if fmt == OutputFormat.TXT:
        return to_txt(segments)
    if fmt == OutputFormat.SRT:
        return to_srt(segments)
    if fmt == OutputFormat.VTT:
        return to_vtt(segments)
    raise ValueError(f"Unsupported output format: {fmt}")
