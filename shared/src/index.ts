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

// --- AI summaries -----------------------------------------------------------

/** Reasoning effort, in pi's order from none to most. */
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

/** The level itself when supported, else the nearest stronger one, else the nearest weaker one, like pi's clamp. */
export function fitThinkingLevel(supported: readonly ThinkingLevel[], level: ThinkingLevel): ThinkingLevel {
  if (supported.includes(level)) return level;
  const index = THINKING_LEVELS.indexOf(level);
  const stronger = THINKING_LEVELS.slice(index + 1).find((l) => supported.includes(l));
  const weaker = THINKING_LEVELS.slice(0, index).reverse().find((l) => supported.includes(l));
  return stronger ?? weaker ?? supported[0] ?? "off";
}

/** A model and the effort it runs with. */
export interface AiModelChoice {
  provider: string;
  model: string;
  thinking_level: ThinkingLevel;
}

export type SummaryStatus = "running" | "completed" | "failed" | "cancelled";

export interface SummaryUsage {
  input: number;
  output: number;
  total_tokens: number;
  /** USD, when the model has pricing. */
  cost: number;
}

export interface Summary {
  id: string;
  task_id: string;
  template_name: string;
  provider: string;
  model: string;
  thinking_level: ThinkingLevel | null;
  status: SummaryStatus;
  /** Markdown; streams in while running. */
  content: string;
  /** What the agent is doing right now, while running. */
  activity: string | null;
  error: string | null;
  usage: SummaryUsage | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface CreateSummary {
  template_id: string;
  provider: string;
  model: string;
  thinking_level?: ThinkingLevel;
}

export interface SummaryTemplate {
  id: string;
  name: string;
  prompt: string;
  builtin: boolean;
}

export interface SummaryTemplateInput {
  name: string;
  prompt: string;
}

export type AiAuthType = "api_key" | "oauth";

export interface AiProvider {
  id: string;
  name: string;
  /** Sign-in methods the web UI can run. */
  methods: { type: AiAuthType; label: string }[];
  /** How requests authenticate now, or null when not set up. */
  configured: { type: AiAuthType; source: string | null; stored: boolean } | null;
  model_count: number;
  /** Set for OpenAI-compatible endpoints added in Whismur. */
  base_url: string | null;
  /** An added endpoint that runs on this machine's GPU, so it takes turns with transcriptions. */
  local: boolean;
}

export interface AiModel {
  provider: string;
  provider_name: string;
  id: string;
  name: string;
  reasoning: boolean;
  /** Efforts the model accepts; just `off` when it does not reason. */
  thinking_levels: ThinkingLevel[];
  context_window: number;
}

export interface CustomProviderInput {
  name: string;
  base_url: string;
  api_key?: string;
  local?: boolean;
}

export type AiLoginEvent =
  | { type: "info"; message: string; links?: { url: string; label?: string }[] }
  | { type: "auth_url"; url: string; instructions?: string }
  | { type: "device_code"; user_code: string; verification_uri: string }
  | { type: "progress"; message: string };

export interface AiLoginPrompt {
  id: string;
  type: "text" | "secret" | "select" | "manual_code";
  message: string;
  placeholder?: string;
  options?: { id: string; label: string; description?: string }[];
}

export interface AiLogin {
  id: string;
  provider: string;
  type: AiAuthType;
  status: "running" | "done" | "failed" | "cancelled";
  error: string | null;
  events: AiLoginEvent[];
  prompt: AiLoginPrompt | null;
}

export type MindmapNode = {
  label: string;
  /** Seconds into the recording where this comes up. */
  time: number | null;
  /** Verified 0-based segment indexes supporting this node. */
  segments?: number[];
  children: MindmapNode[];
};

export interface Mindmap {
  id: string;
  task_id: string;
  provider: string;
  model: string;
  thinking_level: ThinkingLevel | null;
  status: SummaryStatus;
  /** The map; grows while the model writes it. */
  root: MindmapNode | null;
  /** What the agent is doing right now, while running. */
  activity: string | null;
  error: string | null;
  usage: SummaryUsage | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface CreateMindmap {
  provider: string;
  model: string;
  thinking_level?: ThinkingLevel;
}

export interface Chat {
  id: string;
  task_id: string;
  /** The first question, shortened. */
  title: string;
  /** The model the latest question went to. */
  provider: string;
  model: string;
  thinking_level: ThinkingLevel | null;
  /** Whether the agent is answering. */
  busy: boolean;
  /** What the agent is doing right now, while busy. */
  activity: string | null;
  /** The answer streaming in, while busy. */
  draft: string;
  /** Why the latest question went unanswered. */
  error: string | null;
  created_at: string;
  updated_at: string;
}

export interface ChatMessage {
  id: number;
  role: "user" | "assistant";
  /** Markdown for answers. */
  text: string;
  /** How the agent looked through the transcription before answering. */
  steps: string[];
}

export interface ChatInput {
  text: string;
  provider: string;
  model: string;
  thinking_level?: ThinkingLevel;
}

export type ServerEvent =
  | { event: "task"; data: Task }
  | { event: "task_deleted"; data: { id: string } }
  | { event: "models"; data: Record<string, never> }
  | { event: "summary"; data: Summary }
  | { event: "summary_deleted"; data: { id: string; task_id: string } }
  | { event: "mindmap"; data: Mindmap }
  | { event: "mindmap_deleted"; data: { id: string; task_id: string } }
  | { event: "chat"; data: Chat }
  | { event: "chat_deleted"; data: { id: string; task_id: string } }
  | { event: "ai_login"; data: AiLogin }
  | { event: "ai_providers"; data: Record<string, never> };
