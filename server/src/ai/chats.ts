import type { Database } from "bun:sqlite";
import { HTTPException } from "hono/http-exception";
import type { AssistantMessage, Message, ToolCall } from "@earendil-works/pi-ai";
import {
  type ConversationId,
  ConversationBusy,
  type Cursor,
  type EntryRecord,
  type Submission,
  type SubmissionId,
} from "@earendil-works/pi-durable";
import type { Chat, ChatInput, ChatMessage, Segment, ThinkingLevel } from "@whismur/shared";
import type { TaskStore } from "../db";
import type { EventHub } from "../events";
import { type AgentRuntime, ctx, type LiveProgress, messageText } from "./agent";
import {
  CITATION_REPAIR_PREFIX,
  isRealUserEntry,
  rangeCount,
  resolveStreamingCitations,
  USER_ENTRY_KIND,
  userEntryText,
  validateAndResolveCitations,
} from "./evidence";
import type { AiProviders } from "./providers";
import { describeCall } from "./transcript-tools";

const TITLE_LENGTH = 80;
const MAX_QUESTION_LENGTH = 10_000;
const PLACEMENT_WAIT_MS = 2_000;

interface ChatRow {
  id: string;
  task_id: string;
  conversation_id: ConversationId;
  title: string;
  provider: string;
  model: string;
  thinking_level: ThinkingLevel | null;
  submission_id: SubmissionId | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

type ChatUpdate = Partial<Pick<ChatRow, "provider" | "model" | "thinking_level" | "submission_id" | "error">>;

/** Turn a conversation's history into questions and answers, folding tool rounds into their answer. */
function toMessages(entries: EntryRecord[], segments: readonly Segment[], rejected: ReadonlySet<number>): ChatMessage[] {
  const messages: ChatMessage[] = [];
  for (const entry of entries) {
    if (isRealUserEntry(entry)) {
      const text = userEntryText(entry);
      if (text !== null) messages.push({ id: entry.id, role: "user", text, steps: [] });
      continue;
    }
    if (entry.kind === "pi.user") {
      // Internal `onYield` continuation: if it was a citation repair, drop the invalid draft text.
      const text = userEntryText(entry) ?? "";
      if (text.startsWith(CITATION_REPAIR_PREFIX)) {
        const last = messages.at(-1);
        if (last?.role === "assistant") last.text = "";
      }
      continue;
    }
    if (entry.kind !== "pi.assistant" || rejected.has(entry.id)) continue;
    for (const message of (entry.model ?? []) as Message[]) {
      if (message.role !== "assistant") continue;
      let answer = messages.at(-1);
      if (answer?.role !== "assistant") {
        answer = { id: entry.id, role: "assistant", text: "", steps: [] };
        messages.push(answer);
      }
      const calls = message.content.filter((block): block is ToolCall => block.type === "toolCall");
      answer.steps.push(...calls.map((call) => describeCall(call, "past")));
      const text = messageText(message as AssistantMessage);
      if (text) answer.text = resolveStreamingCitations(text, segments);
    }
  }
  return messages.filter((message) => message.role === "user" || Boolean(message.text) || message.steps.length > 0);
}

/**
 * Conversations about one transcription. Each chat is a pi-durable conversation,
 * so follow-up questions see the earlier answers and a restart resumes a run.
 */
export class ChatService {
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

  private row(id: string): ChatRow {
    const row = this.db.query<ChatRow, [string]>("SELECT * FROM chats WHERE id = ?").get(id);
    if (!row) throw new HTTPException(404, { message: "Chat not found" });
    return row;
  }

  private update(id: string, fields: ChatUpdate): ChatRow | null {
    const values = { ...fields, updated_at: new Date().toISOString() };
    const assignments = Object.keys(values).map((key) => `${key} = $${key}`).join(", ");
    return this.db
      .query<ChatRow, Record<string, string | number | null>>(`UPDATE chats SET ${assignments} WHERE id = $id RETURNING *`)
      .get({ ...values, id });
  }

  private serialize(row: ChatRow): Chat {
    const busy = row.submission_id !== null;
    const live = busy ? this.live.get(row.id) : undefined;
    const draft = live?.text ? resolveStreamingCitations(live.text, this.store.segments(row.task_id)) : "";
    return {
      id: row.id,
      task_id: row.task_id,
      title: row.title,
      provider: row.provider,
      model: row.model,
      thinking_level: row.thinking_level,
      busy,
      activity: live?.activity ?? (busy ? "Thinking" : null),
      draft,
      error: row.error,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  private publish(row: ChatRow | null): void {
    if (row) this.hub.publish({ event: "chat", data: this.serialize(row) });
  }

  list(taskId: string): Chat[] {
    return this.db
      .query<ChatRow, [string]>("SELECT * FROM chats WHERE task_id = ? ORDER BY updated_at DESC")
      .all(taskId)
      .map((row) => this.serialize(row));
  }

  private async validate(input: Partial<ChatInput> | null): Promise<Required<ChatInput>> {
    const text = typeof input?.text === "string" ? input.text.trim() : "";
    if (!text) throw new HTTPException(400, { message: "Ask a question." });
    if (text.length > MAX_QUESTION_LENGTH) throw new HTTPException(400, { message: "The question is too long." });
    return { text, ...(await this.providers.choose(input)) };
  }

  async create(taskId: string, body: Partial<ChatInput> | null): Promise<Chat> {
    const task = this.store.get(taskId);
    if (!task) throw new HTTPException(404, { message: "Task not found" });
    if (task.status !== "completed") throw new HTTPException(409, { message: "Transcription is not complete" });
    if (task.segment_count === 0) throw new HTTPException(409, { message: "The transcription has no text to ask about." });
    const input = await this.validate(body);

    const conversation = await this.agent.harness.createConversation(
      {
        ownership: { kind: "ownerless" },
        agent: {
          model: { provider: input.provider, modelId: input.model },
          thinkingLevel: input.thinking_level,
          maxTurns: 100,
          extensions: this.agent.chatExtensions,
        },
      },
      ctx,
    );
    const firstLine = input.text.replace(/\s+/g, " ");
    const title = firstLine.length > TITLE_LENGTH ? `${firstLine.slice(0, TITLE_LENGTH - 1)}…` : firstLine;
    const id = crypto.randomUUID().replaceAll("-", "");
    const now = new Date().toISOString();
    this.db
      .query(
        `INSERT INTO chats (id, task_id, conversation_id, title, provider, model, thinking_level, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, taskId, conversation.id, title, input.provider, input.model, input.thinking_level, now, now);
    return this.ask(this.row(id), input);
  }

  async send(id: string, body: Partial<ChatInput> | null): Promise<Chat> {
    const row = this.row(id);
    if (row.submission_id !== null) throw new HTTPException(409, { message: "Wait for the answer, or stop it." });
    return this.ask(row, await this.validate(body));
  }

  private async ask(row: ChatRow, input: Required<ChatInput>): Promise<Chat> {
    const conversation = await this.agent.harness.conversation(row.conversation_id, ctx);
    if (!conversation) throw new HTTPException(410, { message: "This chat can no longer be continued." });
    if (input.provider !== row.provider || input.model !== row.model || input.thinking_level !== row.thinking_level) {
      await conversation.configure(
        { model: { provider: input.provider, modelId: input.model }, thinkingLevel: input.thinking_level },
        ctx,
      );
    }
    let submission: Submission;
    try {
      submission = await conversation.submit(
        { type: "input", content: input.text, whenBusy: "reject", entry: { kind: USER_ENTRY_KIND } },
        ctx,
      );
    } catch (error) {
      if (error instanceof ConversationBusy) throw new HTTPException(409, { message: "Wait for the answer, or stop it." });
      throw error;
    }
    const updated = this.update(row.id, {
      provider: input.provider,
      model: input.model,
      thinking_level: input.thinking_level,
      submission_id: submission.id,
      error: null,
    })!;
    this.providers.remember(input);
    // The question shows up in the history once it is placed, which happens as the run starts.
    const deadline = Date.now() + PLACEMENT_WAIT_MS;
    while ((await submission.status(ctx)).status === "queued" && Date.now() < deadline) await Bun.sleep(25);
    this.publish(updated);
    void this.track(updated);
    return this.serialize(updated);
  }

  /** Follow a chat's run until the question settles. */
  private async track(row: ChatRow): Promise<void> {
    const { id, conversation_id: conversationId, submission_id: submissionId } = row;
    if (submissionId === null || this.running.has(id)) return;
    this.running.add(id);
    try {
      const settled = await this.agent.follow(conversationId, submissionId, row.provider, (progress) => {
        this.live.set(id, progress);
        const current = this.db.query<ChatRow, [string]>("SELECT * FROM chats WHERE id = ?").get(id);
        if (current?.submission_id === submissionId) this.publish(current);
      });
      if (!settled) this.settle(id, "The question was lost. Ask it again.");
      else if (settled.status === "done") {
        const segments = this.store.segments(row.task_id);
        if (settled.answer !== undefined && segments.length > 0) {
          const ledger = await this.agent.reads(conversationId);
          if (rangeCount(ledger.read) === 0) {
            await this.agent.rejectEntry(conversationId, settled.answer);
            this.settle(id, "The model answered without reading the transcript. Try asking again.");
            return;
          }
          const raw = await this.agent.answer(conversationId, settled);
          const validation = validateAndResolveCitations(raw, segments, ledger.inspected);
          if (!validation.ok) {
            await this.agent.rejectEntry(conversationId, settled.answer);
            this.settle(id, "The model returned citations that could not be verified. Try asking again.");
            return;
          }
        }
        this.settle(id, null);
      } else if (settled.reason === "aborted") this.settle(id, null);
      else this.settle(id, await this.agent.failure(conversationId, settled));
    } catch (error) {
      if (!this.closing) this.settle(id, error instanceof Error ? error.message : String(error));
    } finally {
      this.running.delete(id);
    }
  }

  private settle(id: string, error: string | null): void {
    this.live.delete(id);
    if (this.db.query("SELECT 1 FROM chats WHERE id = ?").get(id)) this.publish(this.update(id, { submission_id: null, error }));
  }

  async messages(id: string): Promise<ChatMessage[]> {
    const row = this.row(id);
    const conversation = await this.agent.harness.conversation(row.conversation_id, ctx);
    if (!conversation) return [];
    const entries: EntryRecord[] = [];
    let cursor: Cursor | undefined;
    do {
      const page = await conversation.entries({ order: "ascending" }, 200, cursor, ctx);
      entries.push(...page.items);
      cursor = page.next;
    } while (cursor);
    const segments = this.store.segments(row.task_id);
    const ledger = await this.agent.reads(row.conversation_id);
    return toMessages(entries, segments, new Set(ledger.rejectedEntries));
  }

  /** Continue tracking chats that were answering when the server stopped. */
  resume(): void {
    for (const row of this.db.query<ChatRow, []>("SELECT * FROM chats WHERE submission_id IS NOT NULL").all()) void this.track(row);
  }

  async stop(id: string): Promise<void> {
    const row = this.row(id);
    if (row.submission_id === null) return;
    await this.agent.abort(row.conversation_id);
  }

  async delete(id: string): Promise<void> {
    const row = this.row(id);
    if (row.submission_id !== null) await this.agent.abort(row.conversation_id);
    this.live.delete(id);
    this.db.query("DELETE FROM chats WHERE id = ?").run(id);
    this.hub.publish({ event: "chat_deleted", data: { id, task_id: row.task_id } });
  }

  /** Stop the chats of a transcription before it is deleted. */
  async stopForTask(taskId: string): Promise<void> {
    const rows = this.db
      .query<ChatRow, [string]>("SELECT * FROM chats WHERE task_id = ? AND submission_id IS NOT NULL")
      .all(taskId);
    await Promise.all(rows.map((row) => this.agent.abort(row.conversation_id)));
  }

  close(): void {
    this.closing = true;
  }
}
