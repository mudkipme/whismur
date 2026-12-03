import type { Database } from "bun:sqlite";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { AssistantMessage, ToolCall } from "@earendil-works/pi-ai";
import {
  type ConversationId,
  createRegistry,
  type Extension,
  Harness,
  LiveDoc,
  type LiveState,
  type SettledSubmissionRecord,
  UsageDoc,
} from "@earendil-works/pi-durable";
import { SqliteStorage } from "@earendil-works/pi-durable/storage/sqlite";
import type { SummaryUsage } from "@whismur/shared";
import type { TaskStore } from "../db";
import type { AiProviders } from "./providers";
import { BunSqliteDatabase } from "./sqlite";
import { ChatGuide, describeCall, formatTime, SummaryGuide, transcriptExtension } from "./transcript-tools";

export { ctx };

const FAILURE_MESSAGES: Record<string, string> = {
  no_model: "The model is not available. Check that its provider is still connected.",
  turn_limit: "The model took too many steps without finishing.",
  interrupted: "The server stopped while the model was answering.",
  restart_limit: "The model kept failing after restarts.",
  nothing_to_answer: "The model had nothing to answer.",
};

export function messageText(message: Pick<AssistantMessage, "content"> | undefined): string {
  return (message?.content ?? [])
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("")
    .trim();
}

function toolCalls(message: Pick<AssistantMessage, "content"> | undefined): ToolCall[] {
  return (message?.content ?? []).filter((block): block is ToolCall => block.type === "toolCall");
}

export interface LiveProgress {
  activity: string | null;
  /** The answer streaming in, once the model writes text rather than calling tools. */
  text: string;
}

/** What a running conversation is doing, for a one-line status and a streamed answer. */
export function liveProgress(live: Readonly<LiveState>, previous?: LiveProgress): LiveProgress {
  const message = live.generation?.message as AssistantMessage | undefined;
  if (live.compactions?.length) return { activity: "Condensing what it has read", text: "" };
  if (live.generation?.retry) return { activity: `Retrying: ${live.generation.retry.error}`, text: "" };
  if (live.tools?.length) {
    const details = live.tools.map((slot) => slot.details as { activity?: string } | undefined).filter((d) => d?.activity);
    return { activity: details.at(-1)?.activity ?? previous?.activity ?? "Reading the transcript", text: "" };
  }
  if (message) {
    const calls = toolCalls(message);
    if (calls.length) return { activity: describeCall(calls.at(-1)!, "present"), text: "" };
    const text = messageText(message);
    return text ? { activity: "Writing", text } : { activity: "Thinking", text: "" };
  }
  if (live.run) return { activity: previous?.activity ?? "Thinking", text: previous?.text ?? "" };
  return { activity: null, text: "" };
}

/**
 * The pi-durable Harness shared by summaries and chats. Each summary or chat
 * is one conversation whose tools read the transcription it belongs to.
 */
export class AgentRuntime {
  private constructor(
    readonly harness: Harness,
    /** Extensions a summary conversation selects. */
    readonly summaryExtensions: Extension[],
    /** Extensions a chat conversation selects. */
    readonly chatExtensions: Extension[],
    private readonly db: Database,
    private readonly store: TaskStore,
  ) {}

  static async open({ db, store, providers, dataDir }: { db: Database; store: TaskStore; providers: AiProviders; dataDir: string }) {
    const taskFor = (conversationId: ConversationId) =>
      db
        .query<{ task_id: string }, [number, number]>(
          "SELECT task_id FROM summaries WHERE conversation_id = ? UNION ALL SELECT task_id FROM chats WHERE conversation_id = ?",
        )
        .get(conversationId, conversationId)?.task_id ?? null;

    let runtime: AgentRuntime | undefined;
    const transcript = transcriptExtension({
      segments: (id) => {
        const taskId = taskFor(id);
        return taskId ? store.segments(taskId) : null;
      },
      facts: (id) => {
        const taskId = taskFor(id);
        return taskId && runtime ? runtime.facts(taskId) : null;
      },
    });
    const registry = createRegistry();
    for (const extension of [transcript, SummaryGuide, ChatGuide]) registry.install(extension);

    const storage = await SqliteStorage.open(BunSqliteDatabase.open(join(dataDir, "agent.db")));
    const harness = await Harness.open(
      storage,
      {
        models: providers.models,
        registry,
        identity: { attribution: null },
        settings: { toolExecution: "parallel" },
        onReport: (report) => console.warn(`[ai] ${report.kind}:`, report.error),
      },
      ctx,
    );
    runtime = new AgentRuntime(harness, [transcript, SummaryGuide], [transcript, ChatGuide], db, store);
    return runtime;
  }

  facts(taskId: string): string | null {
    const task = this.store.get(taskId);
    if (!task) return null;
    const speakers = this.db
      .query<{ speaker: string }, [string]>(
        "SELECT speaker FROM segments WHERE task_id = ? AND speaker IS NOT NULL GROUP BY speaker ORDER BY MIN(position)",
      )
      .all(taskId)
      .map((row) => row.speaker);
    return [
      `Title: ${task.title}`,
      `Transcribed on: ${task.created_at.slice(0, 10)}`,
      task.duration != null ? `Duration: ${formatTime(task.duration)}` : null,
      `Segments: ${task.segment_count}`,
      task.language ? `Detected language: ${task.language}` : null,
      speakers.length ? `Speakers: ${speakers.join(", ")}` : null,
    ]
      .filter(Boolean)
      .join("\n");
  }

  /** Watch a conversation's live state until the returned stop function is called. */
  async watch(conversationId: ConversationId, onChange: (live: Readonly<LiveState>) => void): Promise<() => Promise<void>> {
    const watch = await this.harness.watchDoc(LiveDoc, conversationId, ctx).catch(() => undefined);
    if (!watch) return async () => undefined;
    onChange(watch.value);
    watch.start(async (call) => {
      if (call.kind === "value") onChange(call.value);
    });
    return async () => {
      await watch.stop();
    };
  }

  async usage(conversationId: ConversationId): Promise<SummaryUsage | null> {
    const state = await this.harness.snapshot(UsageDoc, conversationId, ctx).catch(() => undefined);
    if (!state) return null;
    const total: SummaryUsage = { input: 0, output: 0, total_tokens: 0, cost: 0 };
    for (const usage of Object.values(state.models)) {
      total.input += usage.input + usage.cacheRead + usage.cacheWrite;
      total.output += usage.output;
      total.total_tokens += usage.totalTokens;
      total.cost += usage.cost.total;
    }
    return total;
  }

  /** Why a submission ended without an answer, for people. */
  async failure(conversationId: ConversationId, settled: SettledSubmissionRecord): Promise<string> {
    const live = await this.harness.snapshot(LiveDoc, conversationId, ctx).catch(() => undefined);
    const detail = live?.runFailure?.detail ?? (typeof settled.detail === "string" ? settled.detail : undefined);
    const reason = settled.reason ?? "unknown";
    return (reason === "model_error" && detail) || FAILURE_MESSAGES[reason] || detail || `Stopped: ${reason}`;
  }

  /** The text of an answer entry. */
  async answer(conversationId: ConversationId, settled: SettledSubmissionRecord): Promise<string> {
    if (settled.answer === undefined) return "";
    const conversation = await this.harness.conversation(conversationId, ctx);
    const page = await conversation?.entries({ minEntryId: settled.answer, maxEntryId: settled.answer }, 1, undefined, ctx);
    return messageText(page?.items[0]?.model?.[0] as AssistantMessage | undefined);
  }

  async abort(conversationId: ConversationId): Promise<void> {
    const conversation = await this.harness.conversation(conversationId, ctx);
    await conversation?.abort(ctx);
  }

  close(): Promise<void> {
    return this.harness.close(ctx);
  }
}
