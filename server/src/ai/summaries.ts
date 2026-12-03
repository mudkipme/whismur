import type { Database } from "bun:sqlite";
import { join } from "node:path";
import { HTTPException } from "hono/http-exception";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { type ConversationId, createRegistry, Harness, LiveDoc, type LiveState, type SubmissionId, UsageDoc } from "@earendil-works/pi-durable";
import { SqliteStorage } from "@earendil-works/pi-durable/storage/sqlite";
import type { CreateSummary, Summary, SummaryStatus, SummaryUsage } from "@whismur/shared";
import type { TaskStore } from "../db";
import type { EventHub } from "../events";
import type { AiProviders } from "./providers";
import { BunSqliteDatabase } from "./sqlite";
import type { TemplateStore } from "./templates";
import { formatTime, READ_LIMIT, transcriptExtension } from "./transcript-tools";

const PUBLISH_INTERVAL_MS = 150;

interface SummaryRow {
  id: string;
  task_id: string;
  conversation_id: ConversationId | null;
  submission_id: SubmissionId | null;
  template_name: string;
  prompt: string;
  provider: string;
  model: string;
  status: SummaryStatus;
  content: string;
  error: string | null;
  usage: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

type SummaryUpdate = Partial<Pick<SummaryRow, "conversation_id" | "submission_id" | "status" | "content" | "error" | "usage" | "completed_at">>;

const FAILURE_MESSAGES: Record<string, string> = {
  no_model: "The model is not available. Check that its provider is still connected.",
  turn_limit: "The model took too many steps without finishing.",
  interrupted: "The server stopped while the model was answering.",
  restart_limit: "The summary kept failing after restarts.",
  nothing_to_answer: "The model had nothing to answer.",
};

function messageText(message: Pick<AssistantMessage, "content"> | undefined): string {
  return (message?.content ?? [])
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("")
    .trim();
}

function hasToolCalls(message: Pick<AssistantMessage, "content"> | undefined): boolean {
  return (message?.content ?? []).some((block) => block.type === "toolCall");
}

/**
 * AI summaries of completed transcriptions. Each summary runs as its own
 * pi-durable conversation, so a server restart resumes it where it stopped.
 */
export class SummaryService {
  private readonly live = new Map<string, { activity: string | null; content: string }>();
  private readonly running = new Set<string>();
  private closing = false;

  private constructor(
    private readonly db: Database,
    private readonly store: TaskStore,
    private readonly templates: TemplateStore,
    private readonly providers: AiProviders,
    private readonly hub: EventHub,
    private readonly harness: Harness,
  ) {}

  static async open(options: {
    db: Database;
    store: TaskStore;
    templates: TemplateStore;
    providers: AiProviders;
    hub: EventHub;
    dataDir: string;
  }): Promise<SummaryService> {
    const { db, store } = options;
    const segmentsFor = (conversationId: ConversationId) => {
      const row = db
        .query<{ task_id: string }, [number]>("SELECT task_id FROM summaries WHERE conversation_id = ?")
        .get(conversationId);
      return row ? store.segments(row.task_id) : null;
    };
    const registry = createRegistry();
    registry.install(transcriptExtension(segmentsFor));

    const storage = await SqliteStorage.open(BunSqliteDatabase.open(join(options.dataDir, "agent.db")));
    const harness = await Harness.open(
      storage,
      {
        models: options.providers.models,
        registry,
        identity: { attribution: null },
        settings: { toolExecution: "parallel" },
        onReport: (report) => console.warn(`[ai] ${report.kind}:`, report.error),
      },
      ctx,
    );
    const service = new SummaryService(db, store, options.templates, options.providers, options.hub, harness);
    // A resumed run needs its model, and custom endpoints list theirs asynchronously.
    void options.providers.ready.then(() => service.resume());
    return service;
  }

  private row(id: string): SummaryRow {
    const row = this.db.query<SummaryRow, [string]>("SELECT * FROM summaries WHERE id = ?").get(id);
    if (!row) throw new HTTPException(404, { message: "Summary not found" });
    return row;
  }

  private update(id: string, fields: SummaryUpdate): SummaryRow | null {
    const values = { ...fields, updated_at: new Date().toISOString() };
    const assignments = Object.keys(values).map((key) => `${key} = $${key}`).join(", ");
    return this.db
      .query<SummaryRow, Record<string, string | number | null>>(`UPDATE summaries SET ${assignments} WHERE id = $id RETURNING *`)
      .get({ ...values, id });
  }

  private serialize(row: SummaryRow): Summary {
    const live = row.status === "running" ? this.live.get(row.id) : undefined;
    return {
      id: row.id,
      task_id: row.task_id,
      template_name: row.template_name,
      provider: row.provider,
      model: row.model,
      status: row.status,
      content: live?.content ?? row.content,
      activity: live?.activity ?? (row.status === "running" ? "Starting" : null),
      error: row.error,
      usage: row.usage ? (JSON.parse(row.usage) as SummaryUsage) : null,
      created_at: row.created_at,
      updated_at: row.updated_at,
      completed_at: row.completed_at,
    };
  }

  private publish(row: SummaryRow | null): void {
    if (row) this.hub.publish({ event: "summary", data: this.serialize(row) });
  }

  list(taskId: string): Summary[] {
    return this.db
      .query<SummaryRow, [string]>("SELECT * FROM summaries WHERE task_id = ? ORDER BY created_at DESC")
      .all(taskId)
      .map((row) => this.serialize(row));
  }

  async create(taskId: string, input: Partial<CreateSummary> | null): Promise<Summary> {
    const task = this.store.get(taskId);
    if (!task) throw new HTTPException(404, { message: "Task not found" });
    if (task.status !== "completed") throw new HTTPException(409, { message: "Transcription is not complete" });
    if (task.segment_count === 0) throw new HTTPException(409, { message: "The transcription has no text to summarize." });

    const template = this.templates.get(String(input?.template_id ?? ""));
    const provider = String(input?.provider ?? "");
    const modelId = String(input?.model ?? "");
    const model = this.providers.models.getModel(provider, modelId);
    if (!model) throw new HTTPException(400, { message: "Choose an available model." });
    if (!(await this.providers.models.checkAuth(provider).catch(() => undefined))) {
      throw new HTTPException(400, { message: `Connect ${this.providers.provider(provider).name} first.` });
    }

    const id = crypto.randomUUID().replaceAll("-", "");
    const now = new Date().toISOString();
    this.db
      .query(
        `INSERT INTO summaries (id, task_id, template_name, prompt, provider, model, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'running', ?, ?)`,
      )
      .run(id, taskId, template.name, template.prompt, provider, modelId, now, now);
    this.publish(this.row(id));

    try {
      const conversation = await this.harness.createConversation(
        {
          ownership: { kind: "ownerless" },
          agent: { model: { provider, modelId }, instructions: template.prompt, maxTurns: 200 },
        },
        ctx,
      );
      this.update(id, { conversation_id: conversation.id });
      const submission = await conversation.submit({ type: "input", content: this.request(taskId), requestId: id }, ctx);
      const row = this.update(id, { submission_id: submission.id })!;
      void this.track(row);
      return this.serialize(row);
    } catch (error) {
      this.fail(id, error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  private request(taskId: string): string {
    const task = this.store.get(taskId)!;
    const speakers = [...new Set(this.store.segments(taskId).flatMap((segment) => (segment.speaker ? [segment.speaker] : [])))];
    const facts = [
      `Title: ${task.title}`,
      task.duration != null ? `Duration: ${formatTime(task.duration)}` : null,
      `Segments: ${task.segment_count} (read them ${READ_LIMIT} at a time)`,
      task.language ? `Detected language: ${task.language}` : null,
      speakers.length ? `Speakers: ${speakers.join(", ")}` : null,
    ].filter(Boolean);
    return `Summarize this transcription.\n\n${facts.join("\n")}`;
  }

  /** Follow a summary's conversation until its submission settles, then store the outcome. */
  private async track(row: SummaryRow): Promise<void> {
    const { id, conversation_id: conversationId, submission_id: submissionId } = row;
    if (!conversationId || !submissionId || this.running.has(id)) return;
    this.running.add(id);
    const submission = await this.harness.submission(submissionId, ctx).catch(() => undefined);
    if (!submission) {
      this.running.delete(id);
      this.fail(id, "The summary was lost. Generate it again.");
      return;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      timer ??= setTimeout(() => {
        timer = undefined;
        const current = this.db.query<SummaryRow, [string]>("SELECT * FROM summaries WHERE id = ?").get(id);
        if (current?.status === "running") this.publish(current);
      }, PUBLISH_INTERVAL_MS);
    };
    const watch = await this.harness.watchDoc(LiveDoc, conversationId, ctx).catch(() => undefined);
    if (watch) {
      this.observe(id, watch.value);
      watch.start(async (call) => {
        if (call.kind !== "value") return;
        this.observe(id, call.value);
        schedule();
      });
    }

    try {
      const settled = await submission.wait(ctx);
      const usage = await this.usage(conversationId);
      if (settled.status === "done" && settled.answer !== undefined) {
        const conversation = await this.harness.conversation(conversationId, ctx);
        const page = await conversation!.entries({ minEntryId: settled.answer, maxEntryId: settled.answer }, 1, undefined, ctx);
        const content = messageText(page.items[0]?.model?.[0] as AssistantMessage | undefined);
        this.finish(id, content ? { status: "completed", content, usage } : { status: "failed", error: "The model returned no summary.", usage });
      } else if (settled.reason === "aborted") {
        this.finish(id, { status: "cancelled", usage });
      } else {
        const live = await this.harness.snapshot(LiveDoc, conversationId, ctx);
        const failure = live?.runFailure;
        const detail = failure?.detail ?? (typeof settled.detail === "string" ? settled.detail : undefined);
        const reason = settled.reason ?? "unknown";
        const error = (reason === "model_error" && detail) || FAILURE_MESSAGES[reason] || detail || `Stopped: ${reason}`;
        this.finish(id, { status: "failed", error, usage });
      }
    } catch (error) {
      // The Harness closed (shutdown); a restart resumes the run.
      if (!this.closing) this.fail(id, error instanceof Error ? error.message : String(error));
    } finally {
      clearTimeout(timer);
      await watch?.stop();
      this.running.delete(id);
    }
  }

  private observe(id: string, live: Readonly<LiveState>): void {
    const message = live.generation?.message as AssistantMessage | undefined;
    const previous = this.live.get(id);
    let activity: string | null = null;
    let content = previous?.content ?? "";

    if (live.compactions?.length) activity = "Condensing what it has read";
    else if (live.generation?.retry) activity = `Retrying: ${live.generation.retry.error}`;
    else if (live.tools?.length) {
      const details = live.tools.map((slot) => slot.details as { activity?: string } | undefined).filter((d) => d?.activity);
      activity = details.at(-1)?.activity ?? "Reading the transcript";
    } else if (message) {
      const text = messageText(message);
      if (text && !hasToolCalls(message)) {
        activity = "Writing";
        content = text;
      } else {
        activity = "Thinking";
      }
    } else if (live.run) {
      activity = previous?.activity ?? "Thinking";
    }
    if (activity !== "Writing" && hasToolCalls(message)) content = "";
    this.live.set(id, { activity, content });
  }

  private async usage(conversationId: ConversationId): Promise<string | null> {
    const state = await this.harness.snapshot(UsageDoc, conversationId, ctx).catch(() => undefined);
    if (!state) return null;
    const total: SummaryUsage = { input: 0, output: 0, total_tokens: 0, cost: 0 };
    for (const usage of Object.values(state.models)) {
      total.input += usage.input + usage.cacheRead + usage.cacheWrite;
      total.output += usage.output;
      total.total_tokens += usage.totalTokens;
      total.cost += usage.cost.total;
    }
    return JSON.stringify(total);
  }

  private finish(id: string, fields: { status: SummaryStatus; content?: string; error?: string; usage: string | null }): void {
    this.live.delete(id);
    this.publish(
      this.update(id, {
        status: fields.status,
        content: fields.content ?? "",
        error: fields.error ?? null,
        usage: fields.usage,
        completed_at: new Date().toISOString(),
      }),
    );
  }

  private fail(id: string, error: string): void {
    this.finish(id, { status: "failed", error, usage: null });
  }

  /** Continue tracking summaries that were running when the server stopped. */
  private resume(): void {
    if (this.closing) return;
    this.harness.resume();
    const rows = this.db.query<SummaryRow, []>("SELECT * FROM summaries WHERE status = 'running'").all();
    for (const row of rows) {
      if (row.submission_id) void this.track(row);
      else this.fail(row.id, "Interrupted by server restart");
    }
  }

  async cancel(id: string): Promise<void> {
    const row = this.row(id);
    if (row.status !== "running") throw new HTTPException(409, { message: "Summary is not running" });
    await this.stop(row);
    if (this.row(id).status === "running") this.finish(id, { status: "cancelled", usage: null });
  }

  private async stop(row: SummaryRow): Promise<void> {
    if (row.status !== "running" || !row.conversation_id) return;
    const conversation = await this.harness.conversation(row.conversation_id, ctx);
    await conversation?.abort(ctx);
  }

  async delete(id: string): Promise<void> {
    const row = this.row(id);
    await this.stop(row);
    this.live.delete(id);
    this.db.query("DELETE FROM summaries WHERE id = ?").run(id);
    this.hub.publish({ event: "summary_deleted", data: { id, task_id: row.task_id } });
  }

  /** Stop the summaries of a transcription before it is deleted. */
  async stopForTask(taskId: string): Promise<void> {
    const rows = this.db.query<SummaryRow, [string]>("SELECT * FROM summaries WHERE task_id = ? AND status = 'running'").all(taskId);
    await Promise.all(rows.map((row) => this.stop(row)));
  }

  async close(): Promise<void> {
    this.closing = true;
    await this.harness.close(ctx);
  }
}
