import type { ExportFormat, Segment } from "@whismur/shared";

function cueText(segment: Segment): string {
  const text = segment.text.trim();
  return segment.speaker ? `${segment.speaker}: ${text}` : text;
}

function timestamp(seconds: number, decimal: "," | "."): string {
  let ms = Math.round(Math.max(0, seconds) * 1000);
  const hours = Math.floor(ms / 3_600_000);
  ms -= hours * 3_600_000;
  const minutes = Math.floor(ms / 60_000);
  ms -= minutes * 60_000;
  const secs = Math.floor(ms / 1000);
  ms -= secs * 1000;
  const pad = (value: number, width = 2) => String(value).padStart(width, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(secs)}${decimal}${pad(ms, 3)}`;
}

export function renderTranscript(segments: Segment[], format: ExportFormat): string {
  switch (format) {
    case "txt":
      return segments.map(cueText).join("\n") + "\n";
    case "srt":
      return segments
        .map((s, i) => `${i + 1}\n${timestamp(s.start, ",")} --> ${timestamp(s.end, ",")}\n${cueText(s)}\n`)
        .join("\n");
    case "vtt":
      return ["WEBVTT", "", ...segments.map((s) => `${timestamp(s.start, ".")} --> ${timestamp(s.end, ".")}\n${cueText(s)}\n`)].join("\n");
  }
}

export const EXPORT_CONTENT_TYPES: Record<ExportFormat, string> = {
  txt: "text/plain; charset=utf-8",
  srt: "application/x-subrip; charset=utf-8",
  vtt: "text/vtt; charset=utf-8",
};
