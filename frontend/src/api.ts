// Typed fetch client for the Whismur server, served same-origin under /api.
import type {
  AiAuthType,
  AiLogin,
  AiModel,
  AiModelChoice,
  AiProvider,
  Chat,
  ChatInput,
  ChatMessage,
  CreateMindmap,
  CreateSummary,
  CreateUrlTask,
  CustomProviderInput,
  ExportFormat,
  GpuInfo,
  Message,
  Mindmap,
  ModelInfo,
  Segment,
  Summary,
  SummaryTemplate,
  SummaryTemplateInput,
  Task,
  TaskOptions,
} from "@whismur/shared";

export type * from "@whismur/shared";
export { ACTIVE_STATUSES, EXPORT_FORMATS, fitThinkingLevel, THINKING_LEVELS } from "@whismur/shared";

/** Error carrying the server's `detail` message when available. */
export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (typeof body?.detail === "string") detail = body.detail;
      else if (body?.detail) detail = JSON.stringify(body.detail);
    } catch {
      // Non-JSON body; keep the status text.
    }
    throw new ApiError(detail, res.status);
  }
  return (await res.json()) as T;
}

function json(method: string, body: unknown): RequestInit {
  return { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

// --- Tasks ----------------------------------------------------------------

export function listTasks(): Promise<Task[]> {
  return request<Task[]>("/api/tasks");
}

export function createUrlTask(input: CreateUrlTask): Promise<Task> {
  return request<Task>("/api/tasks", json("POST", input));
}

export function uploadTask(
  file: Blob,
  fileName: string,
  source: "upload" | "microphone",
  options: TaskOptions,
): Promise<Task> {
  const params = new URLSearchParams({ filename: fileName, source });
  if (options.model) params.set("model", options.model);
  if (options.language) params.set("language", options.language);
  if (options.speaker_labels) params.set("speaker_labels", "true");
  return request<Task>(`/api/tasks/upload?${params}`, {
    method: "POST",
    headers: { "content-type": "application/octet-stream" },
    body: file,
  });
}

export function renameTask(id: string, title: string): Promise<Task> {
  return request<Task>(`/api/tasks/${id}`, json("PATCH", { title }));
}

export function cancelTask(id: string): Promise<Message> {
  return request<Message>(`/api/tasks/${id}/cancel`, { method: "POST" });
}

export function deleteTask(id: string): Promise<Message> {
  return request<Message>(`/api/tasks/${id}`, { method: "DELETE" });
}

export function getTranscript(id: string): Promise<Segment[]> {
  return request<Segment[]>(`/api/tasks/${id}/transcript`);
}

export function exportUrl(id: string, format: ExportFormat): string {
  return `/api/tasks/${id}/export/${format}`;
}

export function audioDownloadUrl(task: Task): string | null {
  return task.audio_url ? `${task.audio_url}?download` : null;
}

// --- AI summaries -----------------------------------------------------------

export function listSummaries(taskId: string): Promise<Summary[]> {
  return request<Summary[]>(`/api/tasks/${taskId}/summaries`);
}

export function createSummary(taskId: string, input: CreateSummary): Promise<Summary> {
  return request<Summary>(`/api/tasks/${taskId}/summaries`, json("POST", input));
}

export function cancelSummary(id: string): Promise<Message> {
  return request<Message>(`/api/summaries/${id}/cancel`, { method: "POST" });
}

export function deleteSummary(id: string): Promise<Message> {
  return request<Message>(`/api/summaries/${id}`, { method: "DELETE" });
}

// --- Mind maps ----------------------------------------------------------------

export function listMindmaps(taskId: string): Promise<Mindmap[]> {
  return request<Mindmap[]>(`/api/tasks/${taskId}/mindmaps`);
}

export function createMindmap(taskId: string, input: CreateMindmap): Promise<Mindmap> {
  return request<Mindmap>(`/api/tasks/${taskId}/mindmaps`, json("POST", input));
}

export function cancelMindmap(id: string): Promise<Message> {
  return request<Message>(`/api/mindmaps/${id}/cancel`, { method: "POST" });
}

export function deleteMindmap(id: string): Promise<Message> {
  return request<Message>(`/api/mindmaps/${id}`, { method: "DELETE" });
}

// --- Ask AI -------------------------------------------------------------------

export function listChats(taskId: string): Promise<Chat[]> {
  return request<Chat[]>(`/api/tasks/${taskId}/chats`);
}

export function createChat(taskId: string, input: ChatInput): Promise<Chat> {
  return request<Chat>(`/api/tasks/${taskId}/chats`, json("POST", input));
}

export function listChatMessages(id: string): Promise<ChatMessage[]> {
  return request<ChatMessage[]>(`/api/chats/${id}/messages`);
}

export function sendChatMessage(id: string, input: ChatInput): Promise<Chat> {
  return request<Chat>(`/api/chats/${id}/messages`, json("POST", input));
}

export function stopChat(id: string): Promise<Message> {
  return request<Message>(`/api/chats/${id}/stop`, { method: "POST" });
}

export function deleteChat(id: string): Promise<Message> {
  return request<Message>(`/api/chats/${id}`, { method: "DELETE" });
}

export function listTemplates(): Promise<SummaryTemplate[]> {
  return request<SummaryTemplate[]>("/api/ai/templates");
}

export function createTemplate(input: SummaryTemplateInput): Promise<SummaryTemplate> {
  return request<SummaryTemplate>("/api/ai/templates", json("POST", input));
}

export function updateTemplate(id: string, input: SummaryTemplateInput): Promise<SummaryTemplate> {
  return request<SummaryTemplate>(`/api/ai/templates/${encodeURIComponent(id)}`, json("PUT", input));
}

export function deleteTemplate(id: string): Promise<Message> {
  return request<Message>(`/api/ai/templates/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function listAiProviders(): Promise<AiProvider[]> {
  return request<AiProvider[]>("/api/ai/providers");
}

export function listAiModels(): Promise<AiModel[]> {
  return request<AiModel[]>("/api/ai/models");
}

export function listRecentModels(): Promise<AiModelChoice[]> {
  return request<AiModelChoice[]>("/api/ai/recent-models");
}

export function addCustomProvider(input: CustomProviderInput): Promise<{ id: string }> {
  return request<{ id: string }>("/api/ai/providers", json("POST", input));
}

export function setProviderLocal(id: string, local: boolean): Promise<Message> {
  return request<Message>(`/api/ai/providers/${encodeURIComponent(id)}`, json("PATCH", { local }));
}

export function removeCustomProvider(id: string): Promise<Message> {
  return request<Message>(`/api/ai/providers/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function refreshProviderModels(id: string): Promise<Message> {
  return request<Message>(`/api/ai/providers/${encodeURIComponent(id)}/refresh`, { method: "POST" });
}

export function disconnectProvider(id: string): Promise<Message> {
  return request<Message>(`/api/ai/providers/${encodeURIComponent(id)}/credential`, { method: "DELETE" });
}

export function startLogin(provider: string, type: AiAuthType): Promise<AiLogin> {
  return request<AiLogin>("/api/ai/logins", json("POST", { provider, type }));
}

export function getLogin(id: string): Promise<AiLogin> {
  return request<AiLogin>(`/api/ai/logins/${id}`);
}

export function respondToLogin(id: string, promptId: string, value: string): Promise<Message> {
  return request<Message>(`/api/ai/logins/${id}/respond`, json("POST", { prompt_id: promptId, value }));
}

export function cancelLogin(id: string): Promise<Message> {
  return request<Message>(`/api/ai/logins/${id}`, { method: "DELETE" });
}

// --- Models ---------------------------------------------------------------

export function listModels(): Promise<ModelInfo[]> {
  return request<ModelInfo[]>("/api/models");
}

export function downloadModel(name: string): Promise<Message> {
  return request<Message>(`/api/models/${encodeURIComponent(name)}/download`, { method: "POST" });
}

export function deleteModel(name: string): Promise<Message> {
  return request<Message>(`/api/models/${encodeURIComponent(name)}`, { method: "DELETE" });
}

// --- System ---------------------------------------------------------------

export function getGpuInfo(): Promise<GpuInfo> {
  return request<GpuInfo>("/api/system/gpu");
}
