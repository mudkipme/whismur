import { unlink } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { EXPORT_FORMATS, type CreateUrlTask, type ExportFormat, type SourceType, type TaskOptions } from "@whismur/shared";
import { serializeTask, type TaskRow } from "../db";
import type { JobOptions } from "../engine";
import { EXPORT_CONTENT_TYPES, renderTranscript } from "../exports";
import { AUDIO_CONTENT_TYPES } from "../media";
import type { Services } from "../app";

function newId(): string {
  return crypto.randomUUID().replaceAll("-", "");
}

function attachment(filename: string): string {
  const fallback = filename.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

function fileStem(title: string): string {
  return title.replace(/[\\/:*?"<>|\x00-\x1f]+/g, "_").replace(/^[\s.]+|[\s.]+$/g, "").slice(0, 150) || "transcription";
}

function parseBoolean(value: unknown): boolean {
  return value === true || value === "true" || value === "1" || value === "on";
}

function parseLanguage(value: unknown): string | null {
  const language = typeof value === "string" ? value.trim().toLowerCase() : "";
  return language && language !== "auto" ? language : null;
}

export function taskRoutes({ store, engine, pipeline, hub, mediaDir, summaries, chats, mindmaps }: Services) {
  const app = new Hono();

  async function jobOptions(input: TaskOptions | Record<string, string | undefined>): Promise<JobOptions> {
    let model = typeof input.model === "string" ? input.model.trim() : "";
    if (!model) {
      const models = await engine.models();
      model = models.find((m) => m.is_default)?.name ?? "";
    }
    const options = {
      model,
      language: parseLanguage(input.language),
      speaker_labels: parseBoolean(input.speaker_labels),
    };
    await engine.validate(options);
    return options;
  }

  function create(id: string, sourceType: SourceType, sourceName: string, title: string, options: JobOptions, sourceUrl: string | null, upload?: string) {
    const row = store.insert({
      id,
      source_type: sourceType,
      source_name: sourceName,
      source_url: sourceUrl,
      title,
      model: options.model,
      language_hint: options.language,
      speaker_labels: options.speaker_labels,
    });
    const task = serializeTask(row);
    hub.publish({ event: "task", data: task });
    pipeline.start(id, upload);
    return task;
  }

  function find(id: string): TaskRow {
    const row = store.get(id);
    if (!row) throw new HTTPException(404, { message: "Task not found" });
    return row;
  }

  app.get("/", (c) => c.json(store.list().map(serializeTask)));

  async function createUrl(body: CreateUrlTask | null) {
    const url = typeof body?.url === "string" ? body.url.trim() : "";
    if (!/^https?:\/\//i.test(url)) throw new HTTPException(400, { message: "An http(s) URL is required." });
    const options = await jobOptions(body!);
    return create(newId(), "url", url, url, options, url);
  }

  app.post("/", async (c) => {
    const body = await c.req.json<CreateUrlTask>().catch(() => null);
    return c.json(await createUrl(body), 201);
  });

  // The request body is the raw file, streamed to disk. Options go in the query.
  app.post("/upload", async (c) => {
    const query = c.req.query();
    const options = await jobOptions(query);
    const body = c.req.raw.body;
    if (!body) throw new HTTPException(400, { message: "A file is required." });

    const filename = basename(query.filename ?? "").trim() || "audio";
    const ext = extname(filename).toLowerCase();
    const id = newId();
    const path = join(mediaDir, `${id}.upload${/^\.[a-z0-9]{1,8}$/.test(ext) ? ext : ""}`);
    let size = 0;
    try {
      size = await Bun.write(path, new Response(body));
    } catch {
      await unlink(path).catch(() => undefined);
      throw new HTTPException(400, { message: "Upload failed." });
    }
    if (size === 0) {
      await unlink(path).catch(() => undefined);
      throw new HTTPException(400, { message: "The file is empty." });
    }
    const sourceType = query.source === "microphone" ? "microphone" : "upload";
    const title = filename.slice(0, filename.length - ext.length) || filename;
    return c.json(create(id, sourceType, filename, title, options, null, path), 201);
  });

  app.get("/:id", (c) => c.json(serializeTask(find(c.req.param("id")))));

  app.patch("/:id", async (c) => {
    const id = c.req.param("id");
    find(id);
    const body = await c.req.json<{ title?: unknown }>().catch(() => null);
    const title = typeof body?.title === "string" ? body.title.trim() : "";
    if (!title) throw new HTTPException(400, { message: "A title is required." });
    const task = serializeTask(store.update(id, { title: title.slice(0, 500) })!);
    hub.publish({ event: "task", data: task });
    return c.json(task);
  });

  app.post("/:id/cancel", (c) => {
    const id = c.req.param("id");
    find(id);
    if (!pipeline.cancel(id)) throw new HTTPException(409, { message: "Task is not running" });
    return c.json({ message: "Task cancelled" });
  });

  app.delete("/:id", async (c) => {
    const id = c.req.param("id");
    find(id);
    pipeline.cancel(id);
    await Promise.all([summaries.stopForTask(id), chats.stopForTask(id), mindmaps.stopForTask(id)]);
    store.delete(id);
    await pipeline.removeMedia(id);
    hub.publish({ event: "task_deleted", data: { id } });
    return c.json({ message: "Task deleted" });
  });

  function completed(id: string): TaskRow {
    const row = find(id);
    if (row.status !== "completed") throw new HTTPException(409, { message: "Transcription is not complete" });
    return row;
  }

  app.get("/:id/transcript", (c) => {
    const row = completed(c.req.param("id"));
    return c.json(store.segments(row.id));
  });

  app.get("/:id/export/:format", (c) => {
    const format = c.req.param("format") as ExportFormat;
    if (!EXPORT_FORMATS.includes(format)) throw new HTTPException(404, { message: "Unknown format" });
    const row = completed(c.req.param("id"));
    return c.body(renderTranscript(store.segments(row.id), format), 200, {
      "content-type": EXPORT_CONTENT_TYPES[format],
      "content-disposition": attachment(`${fileStem(row.title)}.${format}`),
    });
  });

  // Range support lets the browser seek without downloading the whole file.
  app.get("/:id/audio", async (c) => {
    const row = find(c.req.param("id"));
    const file = row.audio_file ? Bun.file(join(mediaDir, row.audio_file)) : null;
    if (!file || !(await file.exists())) throw new HTTPException(404, { message: "Audio not available" });

    const ext = extname(row.audio_file!);
    const headers: Record<string, string> = {
      "accept-ranges": "bytes",
      "content-type": AUDIO_CONTENT_TYPES[ext] ?? "application/octet-stream",
    };
    if (c.req.query("download") !== undefined) headers["content-disposition"] = attachment(fileStem(row.title) + ext);

    const size = file.size;
    const range = /^bytes=(\d*)-(\d*)$/.exec(c.req.header("range") ?? "");
    if (!range) return new Response(file, { headers });

    let start: number;
    let end: number;
    if (range[1]) {
      start = Number(range[1]);
      end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    } else {
      start = Math.max(0, size - Number(range[2]));
      end = size - 1;
    }
    if (!range[1] && !range[2] || start > end || start >= size) {
      return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${size}` } });
    }
    return new Response(file.slice(start, end + 1), {
      status: 206,
      headers: { ...headers, "content-range": `bytes ${start}-${end}/${size}` },
    });
  });

  return { app, createUrl };
}
