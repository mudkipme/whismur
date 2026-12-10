import type { Database } from "bun:sqlite";
import { HTTPException } from "hono/http-exception";
import type { ConversationId, SubmissionId } from "@earendil-works/pi-durable";
import type { CreateMindmap, Mindmap, MindmapNode, SummaryStatus, SummaryUsage, ThinkingLevel } from "@whismur/shared";
import type { TaskStore } from "../db";
import type { EventHub } from "../events";
import { type AgentRuntime, ctx, type LiveProgress } from "./agent";
import { toMindmap, WRITE_MINDMAP } from "./mindmap-tool";
import type { AiProviders } from "./providers";

interface MindmapRow {
  id: string;
  task_id: string;
  conversation_id: ConversationId | null;
  submission_id: SubmissionId | null;
  provider: string;
  model: string;
  thinking_level: ThinkingLevel | null;
  status: SummaryStatus;
  root: string | null;
  error: string | null;
  usage: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

type MindmapUpdate = Partial<Pick<MindmapRow, "conversation_id" | "submission_id" | "status" | "root" | "error" | "usage" | "completed_at">>;

/**
 * Mind maps of completed transcriptions. The model reads the transcript with the
 * transcript tools and hands the map to `write_mindmap`, whose schema shapes it.
 */
export class MindmapService {
  private readonly live = new Map<string, LiveProgress>();
  private readonly running = new Set<string>();
  private closing = false;

  constructor(
    private readonly db: Database,
    private readonly store: TaskStore,
    private readonly providers: AiProviders,
    private readonly hub: EventHub,
    private readonly agent: AgentRuntime,
  ) {}

  private find(id: string): MindmapRow | null {
    return this.db.query<MindmapRow, [string]>("SELECT * FROM mindmaps WHERE id = ?").get(id);
  }

  private row(id: string): MindmapRow {
    const row = this.find(id);
    if (!row) throw new HTTPException(404, { message: "Mind map not found" });
    return row;
  }

  private update(id: string, fields: MindmapUpdate): MindmapRow | null {
    const values = { ...fields, updated_at: new Date().toISOString() };
    const assignments = Object.keys(values).map((key) => `${key} = $${key}`).join(", ");
    return this.db
      .query<MindmapRow, Record<string, string | number | null>>(`UPDATE mindmaps SET ${assignments} WHERE id = $id RETURNING *`)
      .get({ ...values, id });
  }

  private serialize(row: MindmapRow): Mindmap {
    const live = row.status === "running" ? this.live.get(row.id) : undefined;
    const drafting = live?.call?.name === WRITE_MINDMAP ? toMindmap(live.call.arguments, this.store.segments(row.task_id)) : null;
    return {
      id: row.id,
      task_id: row.task_id,
      provider: row.provider,
      model: row.model,
      thinking_level: row.thinking_level,
      status: row.status,
      root: row.root ? (JSON.parse(row.root) as MindmapNode) : drafting,
      activity: live?.call?.name === WRITE_MINDMAP ? "Drawing the mind map" : (live?.activity ?? (row.status === "running" ? "Starting" : null)),
      error: row.error,
      usage: row.usage ? (JSON.parse(row.usage) as SummaryUsage) : null,
      created_at: row.created_at,
      updated_at: row.updated_at,
      completed_at: row.completed_at,
    };
  }

  private publish(row: MindmapRow | null): void {
    if (row) this.hub.publish({ event: "mindmap", data: this.serialize(row) });
  }

  list(taskId: string): Mindmap[] {
    return this.db
      .query<MindmapRow, [string]>("SELECT * FROM mindmaps WHERE task_id = ? ORDER BY created_at DESC")
      .all(taskId)
      .map((row) => this.serialize(row));
  }

  async create(taskId: string, input: Partial<CreateMindmap> | null): Promise<Mindmap> {
    const task = this.store.get(taskId);
    if (!task) throw new HTTPException(404, { message: "Task not found" });
    if (task.status !== "completed") throw new HTTPException(409, { message: "Transcription is not complete" });
    if (task.segment_count === 0) throw new HTTPException(409, { message: "The transcription has no text to map." });
    const choice = await this.providers.choose(input);
    const { provider, model: modelId, thinking_level: thinkingLevel } = choice;

    const id = crypto.randomUUID().replaceAll("-", "");
    const now = new Date().toISOString();
    this.db
      .query(
        `INSERT INTO mindmaps (id, task_id, provider, model, thinking_level, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'running', ?, ?)`,
      )
      .run(id, taskId, provider, modelId, thinkingLevel, now, now);
    this.providers.remember(choice);
    this.publish(this.row(id));

    try {
      const conversation = await this.agent.harness.createConversation(
        {
          ownership: { kind: "ownerless" },
          agent: { model: { provider, modelId }, thinkingLevel, maxTurns: 200, extensions: this.agent.mindmapExtensions },
        },
        ctx,
      );
      this.update(id, { conversation_id: conversation.id });
      const submission = await conversation.submit({ type: "input", content: "Make a mind map of this transcription.", requestId: id }, ctx);
      const row = this.update(id, { submission_id: submission.id })!;
      void this.track(row);
      return this.serialize(row);
    } catch (error) {
      this.finish(id, { status: "failed", error: error instanceof Error ? error.message : String(error), usage: null });
      throw error;
    }
  }

  /** Follow a mind map's conversation until its submission settles, then store the map it wrote. */
  private async track(row: MindmapRow): Promise<void> {
    const { id, conversation_id: conversationId, submission_id: submissionId } = row;
    if (!conversationId || !submissionId || this.running.has(id)) return;
    this.running.add(id);
    try {
      const settled = await this.agent.follow(conversationId, submissionId, row.provider, (progress) => {
        this.live.set(id, progress);
        const current = this.find(id);
        if (current?.status === "running") this.publish(current);
      });
      if (!settled) {
        this.finish(id, { status: "failed", error: "The mind map was lost. Generate it again.", usage: null });
        return;
      }
      const usage = await this.agent.usage(conversationId);
      const result = settled.reason === "aborted" ? undefined : await this.agent.toolResult(conversationId, WRITE_MINDMAP);
      const root = (result?.details as { mindmap?: MindmapNode } | undefined)?.mindmap;
      if (root) this.finish(id, { status: "completed", root, usage });
      else if (settled.reason === "aborted") this.finish(id, { status: "cancelled", usage });
      else if (settled.status === "done") this.finish(id, { status: "failed", error: "The model did not draw a mind map.", usage });
      else this.finish(id, { status: "failed", error: await this.agent.failure(conversationId, settled), usage });
    } catch (error) {
      if (!this.closing) this.finish(id, { status: "failed", error: error instanceof Error ? error.message : String(error), usage: null });
    } finally {
      this.running.delete(id);
    }
  }

  private finish(id: string, fields: { status: SummaryStatus; root?: MindmapNode; error?: string; usage: SummaryUsage | null }): void {
    this.live.delete(id);
    this.publish(
      this.update(id, {
        status: fields.status,
        root: fields.root ? JSON.stringify(fields.root) : null,
        error: fields.error ?? null,
        usage: fields.usage ? JSON.stringify(fields.usage) : null,
        completed_at: new Date().toISOString(),
      }),
    );
  }

  /** Continue tracking mind maps that were running when the server stopped. */
  resume(): void {
    for (const row of this.db.query<MindmapRow, []>("SELECT * FROM mindmaps WHERE status = 'running'").all()) {
      if (row.submission_id) void this.track(row);
      else this.finish(row.id, { status: "failed", error: "Interrupted by server restart", usage: null });
    }
  }

  async cancel(id: string): Promise<void> {
    const row = this.row(id);
    if (row.status !== "running") throw new HTTPException(409, { message: "Mind map is not running" });
    await this.stop(row);
    if (this.row(id).status === "running") this.finish(id, { status: "cancelled", usage: null });
  }

  private async stop(row: MindmapRow): Promise<void> {
    if (row.status === "running" && row.conversation_id) await this.agent.abort(row.conversation_id);
  }

  async delete(id: string): Promise<void> {
    const row = this.row(id);
    await this.stop(row);
    this.live.delete(id);
    this.db.query("DELETE FROM mindmaps WHERE id = ?").run(id);
    this.hub.publish({ event: "mindmap_deleted", data: { id, task_id: row.task_id } });
  }

  /** Stop the mind maps of a transcription before it is deleted. */
  async stopForTask(taskId: string): Promise<void> {
    const rows = this.db.query<MindmapRow, [string]>("SELECT * FROM mindmaps WHERE task_id = ? AND status = 'running'").all(taskId);
    await Promise.all(rows.map((row) => this.stop(row)));
  }

  close(): void {
    this.closing = true;
  }
}
