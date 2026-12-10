import type { Database } from "bun:sqlite";
import { HTTPException } from "hono/http-exception";
import type { ConversationId, SubmissionId } from "@earendil-works/pi-durable";
import type { CreateSummary, Summary, SummaryStatus, SummaryUsage, ThinkingLevel } from "@whismur/shared";
import type { TaskStore } from "../db";
import type { EventHub } from "../events";
import { type AgentRuntime, ctx, type LiveProgress } from "./agent";
import { rangeCount, resolveStreamingCitations, validateAndResolveCitations } from "./evidence";
import type { AiProviders } from "./providers";
import type { TemplateStore } from "./templates";

interface SummaryRow {
  id: string;
  task_id: string;
  conversation_id: ConversationId | null;
  submission_id: SubmissionId | null;
  template_name: string;
  prompt: string;
  provider: string;
  model: string;
  thinking_level: ThinkingLevel | null;
  status: SummaryStatus;
  content: string;
  error: string | null;
  usage: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

type SummaryUpdate = Partial<Pick<SummaryRow, "conversation_id" | "submission_id" | "status" | "content" | "error" | "usage" | "completed_at">>;

/**
 * AI summaries of completed transcriptions. Each summary runs as its own
 * pi-durable conversation, so a server restart resumes it where it stopped.
 */
export class SummaryService {
  private readonly live = new Map<string, LiveProgress>();
  private readonly running = new Set<string>();
  private closing = false;

  constructor(
    private readonly db: Database,
    private readonly store: TaskStore,
    private readonly templates: TemplateStore,
    private readonly providers: AiProviders,
    private readonly hub: EventHub,
    private readonly agent: AgentRuntime,
  ) {}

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
    const streaming = live?.text ? resolveStreamingCitations(live.text, this.store.segments(row.task_id)) : "";
    return {
      id: row.id,
      task_id: row.task_id,
      template_name: row.template_name,
      provider: row.provider,
      model: row.model,
      thinking_level: row.thinking_level,
      status: row.status,
      content: streaming || row.content,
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
    const choice = await this.providers.choose(input);
    const { provider, model: modelId, thinking_level: thinkingLevel } = choice;

    const id = crypto.randomUUID().replaceAll("-", "");
    const now = new Date().toISOString();
    this.db
      .query(
        `INSERT INTO summaries (id, task_id, template_name, prompt, provider, model, thinking_level, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'running', ?, ?)`,
      )
      .run(id, taskId, template.name, template.prompt, provider, modelId, thinkingLevel, now, now);
    this.providers.remember(choice);
    this.publish(this.row(id));

    try {
      const conversation = await this.agent.harness.createConversation(
        {
          ownership: { kind: "ownerless" },
          agent: {
            model: { provider, modelId },
            thinkingLevel,
            instructions: template.prompt,
            maxTurns: 200,
            extensions: this.agent.summaryExtensions,
          },
        },
        ctx,
      );
      this.update(id, { conversation_id: conversation.id });
      const submission = await conversation.submit({ type: "input", content: "Summarize this transcription.", requestId: id }, ctx);
      const row = this.update(id, { submission_id: submission.id })!;
      void this.track(row);
      return this.serialize(row);
    } catch (error) {
      this.fail(id, error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  /** Follow a summary's conversation until its submission settles, then store the outcome. */
  private async track(row: SummaryRow): Promise<void> {
    const { id, conversation_id: conversationId, submission_id: submissionId } = row;
    if (!conversationId || !submissionId || this.running.has(id)) return;
    this.running.add(id);
    try {
      const settled = await this.agent.follow(conversationId, submissionId, row.provider, (progress) => {
        this.live.set(id, progress);
        const current = this.db.query<SummaryRow, [string]>("SELECT * FROM summaries WHERE id = ?").get(id);
        if (current?.status === "running") this.publish(current);
      });
      if (!settled) return this.fail(id, "The summary was lost. Generate it again.");
      const usage = await this.agent.usage(conversationId);
      if (settled.status === "done") {
        const raw = await this.agent.answer(conversationId, settled);
        if (!raw) {
          this.finish(id, { status: "failed", error: "The model returned no summary.", usage });
        } else {
          const segments = this.store.segments(row.task_id);
          const ledger = await this.agent.reads(conversationId);
          if (segments.length > 0 && rangeCount(ledger.read) < segments.length) {
            this.finish(id, { status: "failed", error: "The model finished before reading the entire transcript.", usage });
          } else {
            const validation = validateAndResolveCitations(raw, segments, ledger.inspected);
            if (!validation.ok) {
              this.finish(id, { status: "failed", error: "The model returned citations that could not be verified. Generate the summary again.", usage });
            } else {
              this.finish(id, { status: "completed", content: validation.text, usage });
            }
          }
        }
      } else if (settled.reason === "aborted") {
        this.finish(id, { status: "cancelled", usage });
      } else {
        this.finish(id, { status: "failed", error: await this.agent.failure(conversationId, settled), usage });
      }
    } catch (error) {
      if (!this.closing) this.fail(id, error instanceof Error ? error.message : String(error));
    } finally {
      this.running.delete(id);
    }
  }

  private finish(id: string, fields: { status: SummaryStatus; content?: string; error?: string; usage: SummaryUsage | null }): void {
    this.live.delete(id);
    this.publish(
      this.update(id, {
        status: fields.status,
        content: fields.content ?? "",
        error: fields.error ?? null,
        usage: fields.usage ? JSON.stringify(fields.usage) : null,
        completed_at: new Date().toISOString(),
      }),
    );
  }

  private fail(id: string, error: string): void {
    this.finish(id, { status: "failed", error, usage: null });
  }

  /** Continue tracking summaries that were running when the server stopped. */
  resume(): void {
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
    if (row.status === "running" && row.conversation_id) await this.agent.abort(row.conversation_id);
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

  close(): void {
    this.closing = true;
  }
}
