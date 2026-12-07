import type { Database } from "bun:sqlite";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { AssistantMessage, Message, ToolCall } from "@earendil-works/pi-ai";
import {
  type ConversationId,
  createRegistry,
  type Cursor,
  type Extension,
  Harness,
  LiveDoc,
  type LiveState,
  type SettledSubmissionRecord,
  type SubmissionId,
  UsageDoc,
} from "@earendil-works/pi-durable";
import { SqliteStorage } from "@earendil-works/pi-durable/storage/sqlite";
import type { SummaryUsage } from "@whismur/shared";
import type { TaskStore } from "../db";
import type { GpuLock } from "../gpu";
import type { AiProviders } from "./providers";
import { mindmapExtension } from "./mindmap-tool";
import { BunSqliteDatabase } from "./sqlite";
import { TranscriptReadDoc, type TranscriptReadState } from "./evidence";
import { chatExtension, describeCall, formatTime, summaryExtension, transcriptExtension, type TranscriptSource } from "./transcript-tools";

export { ctx };

const PROGRESS_INTERVAL_MS = 150;
const WAITING_FOR_GPU = "Waiting for transcriptions to finish";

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
  /** The newest tool call the model wrote, with its arguments as far as they have streamed in. */
  call?: ToolCall;
}

/** What a running conversation is doing, for a one-line status and a streamed answer. */
export function liveProgress(live: Readonly<LiveState>, previous?: LiveProgress): LiveProgress {
  const message = live.generation?.message as AssistantMessage | undefined;
  if (live.compactions?.length) return { activity: "Condensing what it has read", text: "" };
  if (live.generation?.retry) return { activity: `Retrying: ${live.generation.retry.error}`, text: "" };
  if (live.tools?.length) {
    const details = live.tools.map((slot) => slot.details as { activity?: string } | undefined).filter((d) => d?.activity);
    return { activity: details.at(-1)?.activity ?? previous?.activity ?? "Reading the transcript", text: "", call: previous?.call };
  }
  if (message) {
    const calls = toolCalls(message);
    if (calls.length) return { activity: describeCall(calls.at(-1)!, "present"), text: "", call: calls.at(-1) };
    const text = messageText(message);
    return text ? { activity: "Writing", text } : { activity: "Thinking", text: "" };
  }
  if (live.run) return { activity: previous?.activity ?? "Thinking", text: previous?.text ?? "", call: previous?.call };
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
    /** Extensions a mind map conversation selects. */
    readonly mindmapExtensions: Extension[],
    private readonly db: Database,
    private readonly store: TaskStore,
    private readonly providers: AiProviders,
    private readonly gpu: GpuLock,
  ) {}

  static async open({
    db,
    store,
    providers,
    gpu,
    dataDir,
  }: {
    db: Database;
    store: TaskStore;
    providers: AiProviders;
    gpu: GpuLock;
    dataDir: string;
  }) {
    const taskFor = (conversationId: ConversationId) =>
      db
        .query<{ task_id: string }, [number]>(
          `SELECT task_id FROM summaries WHERE conversation_id = ?1
           UNION ALL SELECT task_id FROM chats WHERE conversation_id = ?1
           UNION ALL SELECT task_id FROM mindmaps WHERE conversation_id = ?1`,
        )
        .get(conversationId)?.task_id ?? null;

    let runtime: AgentRuntime | undefined;
    const source: TranscriptSource = {
      segments: (id) => {
        const taskId = taskFor(id);
        return taskId ? store.segments(taskId) : null;
      },
      facts: (id) => {
        const taskId = taskFor(id);
        return taskId && runtime ? runtime.facts(taskId) : null;
      },
    };
    const transcript = transcriptExtension(source);
    const summaryGuide = summaryExtension(source);
    const chatGuide = chatExtension(source);
    const mindmapGuide = mindmapExtension(source);
    const registry = createRegistry();
    for (const extension of [transcript, summaryGuide, chatGuide, mindmapGuide]) registry.install(extension);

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
    runtime = new AgentRuntime(harness, [transcript, summaryGuide], [transcript, chatGuide], [transcript, mindmapGuide], db, store, providers, gpu);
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

  private async watch(conversationId: ConversationId, onChange: (live: Readonly<LiveState>) => void): Promise<() => Promise<void>> {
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

  /**
   * Follow a submission until it settles, reporting what its run does at most every 150 ms. Resolves `undefined`
   * when the submission no longer exists, and rejects when the Harness closes; a restart resumes the run.
   * A local model keeps transcriptions off the GPU until the submission settles, not just during each request.
   */
  async follow(
    conversationId: ConversationId,
    submissionId: SubmissionId,
    provider: string,
    onProgress: (progress: LiveProgress) => void,
  ): Promise<SettledSubmissionRecord | undefined> {
    const submission = await this.harness.submission(submissionId, ctx).catch(() => undefined);
    if (!submission) return undefined;
    let progress: LiveProgress = { activity: null, text: "" };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const report = () => {
      timer ??= setTimeout(() => {
        timer = undefined;
        onProgress(gpu?.waiting ? { ...progress, activity: WAITING_FOR_GPU } : progress);
      }, PROGRESS_INTERVAL_MS);
    };
    const gpu = this.providers.isLocal(provider) ? this.gpu.hold("llm", report) : undefined;
    try {
      const stopWatching = await this.watch(conversationId, (live) => {
        progress = liveProgress(live, progress);
        report();
      });
      try {
        return await submission.wait(ctx);
      } finally {
        clearTimeout(timer);
        await stopWatching();
      }
    } finally {
      gpu?.release();
    }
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

  /** The newest successful result of a tool in a conversation. */
  async toolResult(conversationId: ConversationId, toolName: string): Promise<Extract<Message, { role: "toolResult" }> | undefined> {
    const conversation = await this.harness.conversation(conversationId, ctx);
    if (!conversation) return undefined;
    let cursor: Cursor | undefined;
    do {
      const page = await conversation.entries({}, 50, cursor, ctx);
      for (const entry of page.items) {
        if (entry.kind !== "pi.tool-result") continue;
        const result = (entry.model as Message[] | undefined)?.find((message) => message.role === "toolResult");
        if (result?.toolName === toolName && !result.isError) return result;
      }
      cursor = page.next;
    } while (cursor);
    return undefined;
  }

  async reads(conversationId: ConversationId): Promise<TranscriptReadState> {
    const state = await this.harness.snapshot(TranscriptReadDoc, conversationId, ctx).catch(() => undefined);
    return state
      ? { read: [...state.read], inspected: [...state.inspected], rejectedEntries: [...state.rejectedEntries] }
      : { read: [], inspected: [], rejectedEntries: [] };
  }

  async rejectEntry(conversationId: ConversationId, entryId: number): Promise<void> {
    await this.harness.commit(async (tx) => {
      const doc = await tx.doc(TranscriptReadDoc, conversationId);
      if (!doc.rejectedEntries.includes(entryId)) doc.rejectedEntries.push(entryId);
    }, ctx);
  }

  async abort(conversationId: ConversationId): Promise<void> {
    const conversation = await this.harness.conversation(conversationId, ctx);
    await conversation?.abort(ctx);
  }

  close(): Promise<void> {
    return this.harness.close(ctx);
  }
}
