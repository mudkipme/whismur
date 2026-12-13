import { Database } from "bun:sqlite";
import { ACTIVE_STATUSES, type Segment, type SourceType, type Task, type TaskStatus } from "@whismur/shared";

// Append-only: each entry upgrades the schema by one `user_version`.
const MIGRATIONS = [
  `
  CREATE TABLE tasks (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    source_type TEXT NOT NULL,
    source_name TEXT NOT NULL,
    source_url TEXT,
    title TEXT NOT NULL,
    model TEXT NOT NULL,
    language_hint TEXT,
    speaker_labels INTEGER NOT NULL DEFAULT 0,
    language TEXT,
    language_probability REAL,
    duration REAL,
    progress REAL NOT NULL DEFAULT 0,
    error TEXT,
    audio_file TEXT,
    segment_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    completed_at TEXT
  );
  CREATE INDEX tasks_status_created ON tasks (status, created_at);
  CREATE TABLE segments (
    task_id TEXT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    start_time REAL NOT NULL,
    end_time REAL NOT NULL,
    text TEXT NOT NULL,
    speaker TEXT,
    PRIMARY KEY (task_id, position)
  ) WITHOUT ROWID;
  `,
  `
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE ai_credentials (
    provider_id TEXT PRIMARY KEY,
    credential TEXT NOT NULL
  );
  CREATE TABLE ai_custom_providers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    base_url TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE summary_templates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    prompt TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE summaries (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    conversation_id INTEGER,
    submission_id INTEGER,
    template_name TEXT NOT NULL,
    prompt TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    status TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    error TEXT,
    usage TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    completed_at TEXT
  );
  CREATE INDEX summaries_task ON summaries (task_id, created_at);
  CREATE UNIQUE INDEX summaries_conversation ON summaries (conversation_id);
  `,
  `
  CREATE TABLE chats (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    conversation_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    submission_id INTEGER,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX chats_task ON chats (task_id, updated_at);
  CREATE UNIQUE INDEX chats_conversation ON chats (conversation_id);
  `,
  `
  CREATE TABLE mindmaps (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
    conversation_id INTEGER,
    submission_id INTEGER,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    status TEXT NOT NULL,
    root TEXT,
    error TEXT,
    usage TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    completed_at TEXT
  );
  CREATE INDEX mindmaps_task ON mindmaps (task_id, created_at);
  CREATE UNIQUE INDEX mindmaps_conversation ON mindmaps (conversation_id);
  `,
  `
  ALTER TABLE ai_custom_providers ADD COLUMN local INTEGER NOT NULL DEFAULT 0;
  `,
  `
  ALTER TABLE summaries ADD COLUMN thinking_level TEXT;
  ALTER TABLE chats ADD COLUMN thinking_level TEXT;
  ALTER TABLE mindmaps ADD COLUMN thinking_level TEXT;
  CREATE TABLE ai_recent_models (
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    thinking_level TEXT NOT NULL,
    used_at TEXT NOT NULL,
    PRIMARY KEY (provider, model)
  );
  `,
];

export function openDatabase(path: string): Database {
  const db = new Database(path, { create: true, strict: true });
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  const { user_version } = db.query<{ user_version: number }, []>("PRAGMA user_version").get()!;
  for (let version = user_version; version < MIGRATIONS.length; version++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[version]!);
      db.exec(`PRAGMA user_version = ${version + 1}`);
    })();
  }
  return db;
}

export interface TaskRow {
  id: string;
  status: TaskStatus;
  source_type: SourceType;
  source_name: string;
  source_url: string | null;
  title: string;
  model: string;
  language_hint: string | null;
  speaker_labels: number;
  language: string | null;
  language_probability: number | null;
  duration: number | null;
  progress: number;
  error: string | null;
  audio_file: string | null;
  segment_count: number;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export type TaskUpdate = Partial<Omit<TaskRow, "id" | "created_at">>;

export interface NewTask {
  id: string;
  source_type: SourceType;
  source_name: string;
  source_url: string | null;
  title: string;
  model: string;
  language_hint: string | null;
  speaker_labels: boolean;
}

export interface TranscriptResult {
  language: string | null;
  language_probability: number | null;
  duration: number | null;
  segments: Segment[];
}

export function serializeTask(row: TaskRow): Task {
  const { source_url: _url, audio_file, speaker_labels, ...rest } = row;
  return {
    ...rest,
    speaker_labels: Boolean(speaker_labels),
    audio_url: audio_file ? `/api/tasks/${row.id}/audio` : null,
  };
}

const ACTIVE_SQL = ACTIVE_STATUSES.map((status) => `'${status}'`).join(", ");

export class TaskStore {
  constructor(private readonly db: Database) {}

  insert(task: NewTask): TaskRow {
    const now = new Date().toISOString();
    return this.db
      .query<TaskRow, Record<string, string | number | null>>(
        `INSERT INTO tasks (id, status, source_type, source_name, source_url, title, model, language_hint, speaker_labels, created_at, updated_at)
         VALUES ($id, 'preparing', $source_type, $source_name, $source_url, $title, $model, $language_hint, $speaker_labels, $now, $now)
         RETURNING *`,
      )
      .get({ ...task, speaker_labels: task.speaker_labels ? 1 : 0, now })!;
  }

  get(id: string): TaskRow | null {
    return this.db.query<TaskRow, [string]>("SELECT * FROM tasks WHERE id = ?").get(id);
  }

  list(): TaskRow[] {
    return this.db.query<TaskRow, []>("SELECT * FROM tasks ORDER BY created_at DESC, id").all();
  }

  update(id: string, fields: TaskUpdate): TaskRow | null {
    const values = { ...fields, updated_at: new Date().toISOString() };
    const assignments = Object.keys(values).map((key) => `${key} = $${key}`).join(", ");
    return this.db
      .query<TaskRow, Record<string, string | number | null>>(`UPDATE tasks SET ${assignments} WHERE id = $id RETURNING *`)
      .get({ ...(values as Record<string, string | number | null>), id });
  }

  complete(id: string, result: TranscriptResult): TaskRow | null {
    return this.db.transaction(() => {
      this.db.query("DELETE FROM segments WHERE task_id = ?").run(id);
      const insert = this.db.query(
        "INSERT INTO segments (task_id, position, start_time, end_time, text, speaker) VALUES (?, ?, ?, ?, ?, ?)",
      );
      result.segments.forEach((segment, position) => {
        insert.run(id, position, segment.start, segment.end, segment.text, segment.speaker);
      });
      return this.update(id, {
        status: "completed",
        progress: 1,
        error: null,
        language: result.language,
        language_probability: result.language_probability,
        duration: result.duration,
        segment_count: result.segments.length,
        completed_at: new Date().toISOString(),
      });
    })();
  }

  delete(id: string): boolean {
    return this.db.query("DELETE FROM tasks WHERE id = ?").run(id).changes > 0;
  }

  segments(id: string, offset = 0, limit = -1): Segment[] {
    return this.db
      .query<Segment, [string, number, number]>(`SELECT start_time AS "start", end_time AS "end", text, speaker FROM segments WHERE task_id = ? ORDER BY position LIMIT ? OFFSET ?`)
      .all(id, limit, offset);
  }

  searchSegments(query: string, taskId: string | undefined, offset: number, limit: number) {
    const tasks = this.db.query<{ id: string; title: string }, [string | null, string | null]>(
      `SELECT id, title FROM tasks WHERE status = 'completed' AND (? IS NULL OR id = ?) ORDER BY created_at DESC, id`,
    );
    const segments = this.db.query<Segment & { index: number }, [string]>(
      `SELECT position AS "index", start_time AS "start", end_time AS "end", text, speaker
       FROM segments WHERE task_id = ? ORDER BY position`,
    );
    const needle = query.normalize("NFKC").toLowerCase();
    const matches = [];
    for (const { id, title } of tasks.iterate(taskId ?? null, taskId ?? null)) {
      for (const segment of segments.iterate(id)) {
        if (!segment.text.normalize("NFKC").toLowerCase().includes(needle)) continue;
        if (offset-- > 0) continue;
        matches.push({ task_id: id, title, ...segment });
        if (matches.length === limit) return matches;
      }
    }
    return matches;
  }

  /** Active work cannot survive a restart; surface it as failed. */
  failInterrupted(): void {
    this.db
      .query(`UPDATE tasks SET status = 'failed', error = 'Interrupted by server restart', updated_at = ? WHERE status IN (${ACTIVE_SQL})`)
      .run(new Date().toISOString());
  }
}
