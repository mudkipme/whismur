// Types shared by the Bun server and the web frontend. The JSON API uses
// snake_case to match the Python engine, whose model payloads are proxied as-is.

export type TaskStatus =
  | "preparing"
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export const ACTIVE_STATUSES: readonly TaskStatus[] = ["preparing", "queued", "running"];

export type SourceType = "upload" | "url" | "microphone";

export const EXPORT_FORMATS = ["txt", "srt", "vtt"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export interface Task {
  id: string;
  status: TaskStatus;
  source_type: SourceType;
  /** Original file name or URL. */
  source_name: string;
  title: string;
  model: string;
  language_hint: string | null;
  speaker_labels: boolean;
  language: string | null;
  language_probability: number | null;
  /** Seconds. */
  duration: number | null;
  /** 0..1 */
  progress: number;
  error: string | null;
  audio_url: string | null;
  segment_count: number;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface Segment {
  start: number;
  end: number;
  text: string;
  speaker: string | null;
}

export interface TaskOptions {
  model?: string;
  language?: string | null;
  speaker_labels?: boolean;
}

export interface CreateUrlTask extends TaskOptions {
  url: string;
}

export interface ModelInfo {
  name: string;
  downloaded: boolean;
  downloading: boolean;
  download_progress?: number | null;
  size_bytes?: number | null;
  download_error?: string | null;
  engine: string;
  description: string;
  languages: string[];
  supports_language_hint: boolean;
  /** Produces word or segment timestamps (Qwen needs its aligner). */
  timestamps: boolean;
  license: string;
  model_url: string;
  vram_estimate: string;
  recommended: boolean;
  runtime_available: boolean;
  is_default: boolean;
  role: "transcription" | "alignment" | "diarization";
  alignment_model: string | null;
  alignment_downloaded: boolean;
  timestamp_languages: string[];
}

export interface GpuInfo {
  available: boolean;
  device_count: number;
  compute_type: string;
}

export interface Message {
  message: string;
}

export type ServerEvent =
  | { event: "task"; data: Task }
  | { event: "task_deleted"; data: { id: string } }
  | { event: "models"; data: Record<string, never> };
