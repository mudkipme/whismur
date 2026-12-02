// Typed fetch client + shared types for the Whismur backend.
// Everything is served same-origin under /api (dev: proxied to :8000).

export type TaskStatus =
  | "queued"
  | "downloading"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export type SourceType = "upload" | "url" | "microphone";

export type OutputFormat = "txt" | "srt" | "vtt";

export interface Task {
  id: string;
  status: TaskStatus;
  source_type: SourceType;
  source_name: string;
  model: string;
  output_format: OutputFormat;
  speaker_labels: boolean;
  language?: string | null;
  language_probability?: number | null;
  progress: number; // 0..1
  audio_duration?: number | null;
  error?: string | null;
  created_at: string;
  updated_at: string;
  result_available: boolean;
  result_url?: string | null;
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
  output_formats: OutputFormat[];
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

export interface CreateTaskInput {
  source_type: SourceType;
  model: string;
  output_format: OutputFormat;
  speaker_labels?: boolean;
  language?: string;
  file?: Blob;
  fileName?: string;
  url?: string;
}

/** Error carrying the backend `detail` message when available. */
export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function parseError(res: Response): Promise<never> {
  let detail = `${res.status} ${res.statusText}`;
  try {
    const body = await res.json();
    if (body && typeof body.detail === "string") {
      detail = body.detail;
    } else if (body && typeof body.detail === "object") {
      detail = JSON.stringify(body.detail);
    }
  } catch {
    // non-JSON body — keep the status text
  }
  throw new ApiError(detail, res.status);
}

async function request<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(path, init);
  if (!res.ok) return parseError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

// --- Tasks ----------------------------------------------------------------

export function listTasks(): Promise<Task[]> {
  return request<Task[]>("/api/tasks");
}

export function createTask(
  input: CreateTaskInput,
): Promise<{ id: string; status: TaskStatus }> {
  const form = new FormData();
  form.append("source_type", input.source_type);
  form.append("model", input.model);
  form.append("output_format", input.output_format);
  if (input.speaker_labels) form.append("speaker_labels", "true");
  if (input.language) form.append("language", input.language);
  if (input.file) {
    form.append("file", input.file, input.fileName ?? "audio");
  }
  if (input.url) form.append("url", input.url);

  return request<{ id: string; status: TaskStatus }>("/api/tasks", {
    method: "POST",
    body: form,
  });
}

export function cancelTask(id: string): Promise<{ message: string }> {
  return request<{ message: string }>(`/api/tasks/${id}/cancel`, {
    method: "POST",
  });
}

export function deleteTask(id: string): Promise<{ message: string }> {
  return request<{ message: string }>(`/api/tasks/${id}`, {
    method: "DELETE",
  });
}

export function downloadUrl(task: Task): string {
  return task.result_url ?? `/api/tasks/${task.id}/download`;
}

// --- Models ---------------------------------------------------------------

export function listModels(): Promise<ModelInfo[]> {
  return request<ModelInfo[]>("/api/models");
}

export function downloadModel(name: string): Promise<{ message: string }> {
  return request<{ message: string }>(
    `/api/models/${encodeURIComponent(name)}/download`,
    { method: "POST" },
  );
}

export function deleteModel(name: string): Promise<{ message: string }> {
  return request<{ message: string }>(
    `/api/models/${encodeURIComponent(name)}`,
    { method: "DELETE" },
  );
}

// --- System ---------------------------------------------------------------

export function getGpuInfo(): Promise<GpuInfo> {
  return request<GpuInfo>("/api/system/gpu");
}
