import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Segment, Task } from "@whismur/shared";
import { createApp } from "../src/app";
import { openDatabase, TaskStore } from "../src/db";

type Mode = "complete" | "hang";

const segments: Segment[] = [
  { start: 0, end: 0.8, text: "Hello there.", speaker: "Speaker 1" },
  { start: 1, end: 1.9, text: "Hi!", speaker: "Speaker 2" },
];

let mode: Mode = "complete";
const submitted: { id: string; audio_path: string; model: string; language: string | null }[] = [];
const cancelled: string[] = [];
const hanging = new Map<string, () => void>();

const engine = Bun.serve({
  port: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/validate") {
      const body = (await request.json()) as { model: string };
      return body.model === "unsupported"
        ? Response.json({ detail: "Model 'unsupported' is not downloaded." }, { status: 400 })
        : Response.json({ message: "ok" });
    }
    if (pathname === "/models") return Response.json([{ name: "tiny", is_default: true }]);
    if (pathname === "/events") {
      return new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode(": ping\n\n")) }), {
        headers: { "content-type": "text/event-stream" },
      });
    }
    const cancel = /^\/jobs\/(.+)\/cancel$/.exec(pathname);
    if (cancel) {
      cancelled.push(cancel[1]!);
      hanging.get(cancel[1]!)?.();
      return Response.json({ message: "ok" });
    }
    if (pathname === "/jobs") {
      const job = (await request.json()) as (typeof submitted)[number];
      submitted.push(job);
      const line = (event: object) => new TextEncoder().encode(JSON.stringify(event) + "\n");
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(line({ type: "queued" }));
          controller.enqueue(line({ type: "running" }));
          if (mode === "hang") {
            // Usually unused: the server drops the connection when cancelling.
            hanging.set(job.id, () => {
              try {
                controller.enqueue(line({ type: "cancelled" }));
                controller.close();
              } catch {
                // Already closed by the client.
              }
            });
            return;
          }
          controller.enqueue(line({ type: "progress", progress: 0.5 }));
          controller.enqueue(line({ type: "result", language: "en", language_probability: 0.9, duration: 2, segments }));
          controller.close();
        },
      });
      return new Response(stream, { headers: { "content-type": "application/x-ndjson" } });
    }
    return new Response("not found", { status: 404 });
  },
});

const fixtures = mkdtempSync(join(tmpdir(), "whismur-fixtures-"));
let dataDir: string;
let instance: Awaited<ReturnType<typeof createApp>>;

async function ffmpeg(...args: string[]) {
  const proc = Bun.spawn(["ffmpeg", "-v", "error", "-y", ...args], { stdout: "ignore", stderr: "inherit" });
  expect(await proc.exited).toBe(0);
}

beforeAll(async () => {
  await ffmpeg("-f", "lavfi", "-i", "sine=frequency=440:duration=2", join(fixtures, "tone.wav"));
  await ffmpeg(
    "-f", "lavfi", "-i", "testsrc=size=64x64:rate=10:duration=2",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
    "-c:v", "mpeg4", "-c:a", "aac", "-shortest", join(fixtures, "clip.mp4"),
  );
});

beforeEach(async () => {
  await instance?.close();
  mode = "complete";
  submitted.length = 0;
  cancelled.length = 0;
  dataDir = mkdtempSync(join(tmpdir(), "whismur-data-"));
  instance = await createApp({ dataDir, engineUrl: engine.url.origin });
});

afterAll(async () => {
  await instance?.close();
  engine.stop(true);
  rmSync(fixtures, { recursive: true, force: true });
});

const request = (path: string, init?: RequestInit) => instance.app.request(path, init);
const media = () => readdirSync(join(dataDir, "media")).sort();

async function upload(file: string, query = "model=tiny"): Promise<Task> {
  const response = await request(`/api/tasks/upload?${query}&filename=${encodeURIComponent(file)}`, {
    method: "POST",
    body: Bun.file(join(fixtures, file)),
  });
  expect(response.status).toBe(201);
  return (await response.json()) as Task;
}

async function waitFor(id: string, statuses: Task["status"][]): Promise<Task> {
  for (let i = 0; i < 200; i++) {
    const task = (await (await request(`/api/tasks/${id}`)).json()) as Task;
    if (statuses.includes(task.status)) return task;
    await Bun.sleep(25);
  }
  throw new Error(`Task ${id} never reached ${statuses.join("/")}`);
}

async function probeStreams(path: string): Promise<string[]> {
  const proc = Bun.spawn(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", path]);
  return (await new Response(proc.stdout).text()).trim().split("\n");
}

test("video uploads keep only their audio track", async () => {
  const created = await upload("clip.mp4");
  expect(created.title).toBe("clip");
  const task = await waitFor(created.id, ["completed", "failed"]);
  expect(task.status).toBe("completed");
  expect(media()).toEqual([`${task.id}.m4a`]);
  expect(await probeStreams(join(dataDir, "media", `${task.id}.m4a`))).toEqual(["audio"]);
  expect(submitted[0]!.audio_path).toBe(join(dataDir, "media", `${task.id}.m4a`));
});

test("completed transcriptions expose transcript, exports and seekable audio", async () => {
  const created = await upload("tone.wav", "model=tiny&language=EN&speaker_labels=true");
  const task = await waitFor(created.id, ["completed", "failed"]);
  expect(task).toMatchObject({
    status: "completed",
    language: "en",
    language_hint: "en",
    speaker_labels: true,
    segment_count: 2,
    audio_url: `/api/tasks/${task.id}/audio`,
  });
  expect(media()).toEqual([`${task.id}.wav`]);

  expect(await (await request(`/api/tasks/${task.id}/transcript`)).json()).toEqual(segments);

  await request(`/api/tasks/${task.id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Café talk" }),
  });
  const srt = await request(`/api/tasks/${task.id}/export/srt`);
  expect(srt.headers.get("content-disposition")).toContain("filename*=UTF-8''Caf%C3%A9%20talk.srt");
  expect(await srt.text()).toContain("00:00:01,000 --> 00:00:01,900\nSpeaker 2: Hi!");
  expect((await request(`/api/tasks/${task.id}/export/pdf`)).status).toBe(404);

  const size = Bun.file(join(dataDir, "media", `${task.id}.wav`)).size;
  const partial = await request(`/api/tasks/${task.id}/audio`, { headers: { range: "bytes=10-109" } });
  expect(partial.status).toBe(206);
  expect(partial.headers.get("content-range")).toBe(`bytes 10-109/${size}`);
  expect((await partial.arrayBuffer()).byteLength).toBe(100);
  expect((await request(`/api/tasks/${task.id}/audio`, { headers: { range: `bytes=${size}-` } })).status).toBe(416);
  const download = await request(`/api/tasks/${task.id}/audio?download`);
  expect(download.headers.get("content-disposition")).toContain("Caf%C3%A9%20talk.wav");

  expect((await request(`/api/tasks/${task.id}`, { method: "DELETE" })).status).toBe(200);
  expect(media()).toEqual([]);
  expect((await request(`/api/tasks/${task.id}`)).status).toBe(404);
});

test("cancelling a running task stops the engine job and removes its audio", async () => {
  mode = "hang";
  const created = await upload("tone.wav");
  await waitFor(created.id, ["running"]);
  expect((await request(`/api/tasks/${created.id}/cancel`, { method: "POST" })).status).toBe(200);
  const task = await waitFor(created.id, ["cancelled"]);
  for (let i = 0; i < 40 && (media().length || !cancelled.length); i++) await Bun.sleep(25);
  expect(cancelled).toEqual([task.id]);
  expect(media()).toEqual([]);
  expect((await request(`/api/tasks/${task.id}`)).status).toBe(200);
  expect((await request(`/api/tasks/${task.id}/transcript`)).status).toBe(409);
});

test("rejected options never store the upload", async () => {
  const response = await request("/api/tasks/upload?model=unsupported&filename=tone.wav", {
    method: "POST",
    body: Bun.file(join(fixtures, "tone.wav")),
  });
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ detail: "Model 'unsupported' is not downloaded." });
  expect(media()).toEqual([]);
});

test("files without audio fail clearly", async () => {
  await ffmpeg("-f", "lavfi", "-i", "testsrc=size=64x64:rate=10:duration=1", "-c:v", "mpeg4", join(fixtures, "silent.mp4"));
  const task = await waitFor((await upload("silent.mp4")).id, ["failed", "completed"]);
  expect(task.error).toBe("The file has no audio track");
});

test("an unreachable engine is reported as unavailable", async () => {
  await instance.close();
  instance = await createApp({ dataDir, engineUrl: "http://127.0.0.1:9" });
  const response = await request("/api/tasks", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url: "https://example.com/talk", model: "tiny" }),
  });
  expect(response.status).toBe(503);
  expect(((await response.json()) as { detail: string }).detail).toBe("Transcription engine is unavailable");
});

test("restarts fail tasks that were in progress", async () => {
  await instance.close();
  const store = new TaskStore(openDatabase(join(dataDir, "whismur.db")));
  store.insert({
    id: "abc",
    source_type: "url",
    source_name: "https://example.com",
    source_url: "https://example.com",
    title: "x",
    model: "tiny",
    language_hint: null,
    speaker_labels: false,
  });
  instance = await createApp({ dataDir, engineUrl: engine.url.origin });
  expect(instance.services.store.get("abc")).toMatchObject({ status: "failed", error: "Interrupted by server restart" });
});

test("MCP discovers, searches and pages uploaded recordings over Streamable HTTP", async () => {
  const { id } = await upload("tone.wav");
  await waitFor(id, ["completed"]);
  const http = Bun.serve({ port: 0, fetch: instance.app.fetch });
  const client = new Client({ name: "test", version: "1" });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", http.url)));
    const { tools } = await client.listTools();
    expect(tools.filter(tool => !tool.annotations?.readOnlyHint).map(tool => tool.name)).toEqual(["transcribe_url"]);
    const call = (name: string, args = {}) => client.callTool({ name, arguments: args });
    expect((await call("list_models")).structuredContent).toMatchObject({ models: [{ name: "tiny" }] });
    expect((await call("list_tasks", { title: "TONE" })).structuredContent).toMatchObject({ tasks: [{ id }] });
    expect((await call("get_task", { task_id: id })).structuredContent).toMatchObject({ task: { status: "completed" } });
    expect((await call("search_transcripts", { query: "HELLO" })).structuredContent).toMatchObject({
      matches: [{ task_id: id, index: 0, ...segments[0] }],
    });
    expect((await call("read_transcript", { task_id: id, limit: 1 })).structuredContent).toMatchObject({
      segments: [{ index: 0, ...segments[0] }], next_offset: 1,
    });
    expect((await call("read_transcript", { task_id: id, offset: 1 })).structuredContent).toMatchObject({
      segments: [{ index: 1, ...segments[1] }], next_offset: null,
    });
    expect((await call("get_notes", { task_id: id })).structuredContent).toEqual({ summaries: [], mindmaps: [] });
    expect((await call("get_task", { task_id: "missing" })).isError).toBe(true);
    expect((await call("transcribe_url", { url: "file:///tmp/test" })).isError).toBe(true);
    const failed = await call("transcribe_url", { url: "https://example.org/video", model: "unsupported" });
    expect(failed.isError).toBe(true);
    expect(JSON.stringify(failed.content)).toContain("not downloaded");
  } finally {
    await client.close();
    http.stop(true);
  }
});

test("MCP rejects foreign browser origins and standalone streams", async () => {
  expect((await request("/mcp", { method: "POST", headers: { Origin: "https://example.org" } })).status).toBe(403);
  expect((await request("/mcp")).status).toBe(405);
});

test.skipIf(!Bun.which("yt-dlp"))("MCP transcribes a media URL and searches across recordings", async () => {
  const uploaded = await upload("tone.wav");
  await waitFor(uploaded.id, ["completed"]);
  const http = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      if (new URL(request.url).pathname === "/clip.mp4") return new Response(Bun.file(join(fixtures, "clip.mp4")));
      return instance.app.fetch(request);
    },
  });
  const client = new Client({ name: "test", version: "1" });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", http.url)));
    const call = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args });
    const created = await call("transcribe_url", {
      url: new URL("/clip.mp4", http.url).href, language: "en", speaker_labels: true,
    });
    expect(created.structuredContent).toMatchObject({
      task: { source_type: "url", model: "tiny", language_hint: "en", speaker_labels: true },
    });
    const { id } = (created.structuredContent as { task: Task }).task;
    const finished = await waitFor(id, ["completed", "failed"]);
    expect(finished.error).toBeNull();
    expect((await call("get_task", { task_id: id })).structuredContent).toMatchObject({ task: { status: "completed" } });
    expect((await call("read_transcript", { task_id: id })).structuredContent).toMatchObject({ segments });
    const query = { query: "hello", limit: 1 };
    expect((await call("search_transcripts", query)).structuredContent).toMatchObject({
      matches: [{ task_id: id }], next_offset: 1,
    });
    expect((await call("search_transcripts", { ...query, offset: 1 })).structuredContent).toMatchObject({
      matches: [{ task_id: uploaded.id }], next_offset: null,
    });
    expect((await call("search_transcripts", { ...query, task_id: id })).structuredContent).toMatchObject({
      matches: [{ task_id: id }], next_offset: null,
    });
  } finally {
    await client.close();
    http.stop(true);
  }
}, 15000);
