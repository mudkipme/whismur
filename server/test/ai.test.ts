import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, type TranscriptContext } from "@earendil-works/pi-ai";
import type { AiLogin, Segment, Summary, SummaryTemplate } from "@whismur/shared";
import { createApp } from "../src/app";
import { readTranscript, searchTranscript } from "../src/ai/transcript-tools";

const segments: Segment[] = Array.from({ length: 75 }, (_, i) => ({
  start: i * 4,
  end: i * 4 + 3.5,
  text: i === 42 ? "We agreed to ship the Budget review on Friday." : `Line ${i} about nothing.`,
  speaker: i % 2 ? "Speaker 2" : "Speaker 1",
}));

let dataDir: string;
let instance: Awaited<ReturnType<typeof createApp>>;
let faux: ReturnType<typeof fauxProvider>;

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "whismur-ai-"));
  instance = await createApp({ dataDir, engineUrl: "http://127.0.0.1:9" });
  faux = fauxProvider();
  instance.services.providers.models.setProvider(faux.provider);
});

afterEach(async () => {
  await instance.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const request = (path: string, init?: RequestInit) => instance.app.request(path, init);
const send = (method: string, body: unknown) => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

function completedTask(id = "t1") {
  const { store } = instance.services;
  store.insert({
    id,
    source_type: "upload",
    source_name: "standup.m4a",
    source_url: null,
    title: "Standup",
    model: "tiny",
    language_hint: null,
    speaker_labels: true,
  });
  store.complete(id, { language: "en", language_probability: 0.99, duration: 300, segments });
  return id;
}

async function waitForSummary(taskId: string, done: (s: Summary) => boolean): Promise<Summary> {
  for (let i = 0; i < 200; i++) {
    const [summary] = (await (await request(`/api/tasks/${taskId}/summaries`)).json()) as Summary[];
    if (summary && done(summary)) return summary;
    await Bun.sleep(25);
  }
  throw new Error("summary did not settle");
}

function toolResults(context: TranscriptContext): string[] {
  return context.messages.flatMap((message) =>
    message.role === "toolResult" ? message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])) : [],
  );
}

test("read_transcript pages by offset and caps the limit at 30", () => {
  const first = readTranscript(segments, 0);
  const text = first.output[0]!.text;
  expect(text).toStartWith("Segments #0–#29 of 75:");
  expect(text).toContain("#1 [0:04–0:07] Speaker 2: Line 1 about nothing.");
  expect(text).toEndWith("Next offset: 30.");
  expect(readTranscript(segments, 60, 50).output[0]!.text).toEndWith("End of transcript.");
  expect(readTranscript(segments, 75)).toMatchObject({ isError: true });
});

test("search_transcript matches phrases and terms case-insensitively", () => {
  expect(searchTranscript(segments, "budget REVIEW").output[0]!.text).toContain("#42 [2:48–2:51] Speaker 1: We agreed");
  expect(searchTranscript(segments, "nothing", 5).output[0]!.text).toStartWith("74 matching segments, best 5 shown in order:");
  expect(searchTranscript(segments, "absent").output[0]!.text).toBe("No segments mention “absent”.");
});

test("a summary reads the transcript through tools and stores the answer", async () => {
  const taskId = completedTask();
  let seen: string[] = [];
  faux.setResponses([
    fauxAssistantMessage(
      [fauxToolCall("read_transcript", { offset: 0 }), fauxToolCall("read_transcript", { offset: 30 }), fauxToolCall("search_transcript", { query: "budget" })],
      { stopReason: "toolUse" },
    ),
    (context) => {
      seen = toolResults(context);
      return fauxAssistantMessage([fauxText("## Overview\nThe team agreed to ship the budget review [2:48].")]);
    },
  ]);

  const response = await request(`/api/tasks/${taskId}/summaries`, send("POST", { template_id: "builtin:meeting", provider: "faux", model: faux.getModel().id }));
  expect(response.status).toBe(201);
  expect(await response.json()).toMatchObject({ status: "running", template_name: "Meeting minutes" });

  const summary = await waitForSummary(taskId, (s) => s.status !== "running");
  expect(summary).toMatchObject({ status: "completed", content: "## Overview\nThe team agreed to ship the budget review [2:48].", activity: null });
  expect(summary.usage?.total_tokens).toBeGreaterThan(0);
  expect(seen).toHaveLength(3);
  expect(seen[0]).toStartWith("Segments #0–#29 of 75:");
  expect(seen[1]).toStartWith("Segments #30–#59 of 75:");
  expect(seen[2]).toContain("#42");
});

test("model errors fail the summary with the provider's message", async () => {
  const taskId = completedTask();
  faux.setResponses([fauxAssistantMessage([], { stopReason: "error", errorMessage: "quota exceeded" })]);
  await request(`/api/tasks/${taskId}/summaries`, send("POST", { template_id: "builtin:brief", provider: "faux", model: faux.getModel().id }));
  const summary = await waitForSummary(taskId, (s) => s.status !== "running");
  expect(summary.status).toBe("failed");
  expect(summary.error).toContain("quota exceeded");
});

test("summaries need a completed transcription and an available model", async () => {
  const taskId = completedTask();
  const unknown = await request(`/api/tasks/${taskId}/summaries`, send("POST", { template_id: "builtin:brief", provider: "faux", model: "nope" }));
  expect(unknown.status).toBe(400);
  const template = await request(`/api/tasks/${taskId}/summaries`, send("POST", { template_id: "x", provider: "faux", model: faux.getModel().id }));
  expect(template.status).toBe(404);
});

test("cancelling stops a running summary and deleting the task removes it", async () => {
  const taskId = completedTask();
  faux.setResponses([
    async (_context, options) => {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 5_000);
        options?.signal?.addEventListener("abort", () => resolve(clearTimeout(timer)));
      });
      return fauxAssistantMessage("late");
    },
  ]);
  const created = (await (await request(`/api/tasks/${taskId}/summaries`, send("POST", { template_id: "builtin:brief", provider: "faux", model: faux.getModel().id }))).json()) as Summary;
  await Bun.sleep(50);
  expect((await request(`/api/summaries/${created.id}/cancel`, { method: "POST" })).status).toBe(200);
  expect((await waitForSummary(taskId, (s) => s.status !== "running")).status).toBe("cancelled");

  expect((await request(`/api/tasks/${taskId}`, { method: "DELETE" })).status).toBe(200);
  expect(instance.services.summaries.list(taskId)).toEqual([]);
});

test("custom templates can be created, edited and deleted, built-ins cannot", async () => {
  const created = (await (await request("/api/ai/templates", send("POST", { name: "Sales call", prompt: "List objections." }))).json()) as SummaryTemplate;
  expect(created).toMatchObject({ name: "Sales call", builtin: false });
  const updated = await request(`/api/ai/templates/${created.id}`, send("PUT", { name: "Sales", prompt: "List objections and next steps." }));
  expect(await updated.json()).toMatchObject({ name: "Sales" });
  expect((await request("/api/ai/templates/builtin:brief", { method: "DELETE" })).status).toBe(400);
  expect((await request(`/api/ai/templates/${created.id}`, { method: "DELETE" })).status).toBe(200);
  const names = ((await (await request("/api/ai/templates")).json()) as SummaryTemplate[]).map((t) => t.name);
  expect(names).not.toContain("Sales");
  expect(names).toContain("Meeting minutes");
});

test("an API key sign-in relays its prompt and stores the key", async () => {
  const providers = (await (await request("/api/ai/providers")).json()) as { id: string; configured: unknown; methods: unknown[] }[];
  const openai = providers.find((p) => p.id === "openai")!;
  expect(openai.methods).toContainEqual({ type: "api_key", label: expect.any(String) });

  const started = (await (await request("/api/ai/logins", send("POST", { provider: "deepseek", type: "api_key" }))).json()) as AiLogin;
  let login = started;
  for (let i = 0; i < 50 && !login.prompt; i++) {
    await Bun.sleep(10);
    login = (await (await request(`/api/ai/logins/${started.id}`)).json()) as AiLogin;
  }
  expect(login.prompt?.type).toBe("secret");
  const answered = await request(`/api/ai/logins/${login.id}/respond`, send("POST", { prompt_id: login.prompt!.id, value: "sk-test" }));
  expect(answered.status).toBe(200);
  for (let i = 0; i < 50 && login.status === "running"; i++) {
    await Bun.sleep(10);
    login = (await (await request(`/api/ai/logins/${started.id}`)).json()) as AiLogin;
  }
  expect(login.status).toBe("done");

  const after = (await (await request("/api/ai/providers")).json()) as { id: string; configured: { stored: boolean } | null }[];
  expect(after.find((p) => p.id === "deepseek")?.configured).toMatchObject({ type: "api_key", stored: true });
  expect((await request("/api/ai/providers/deepseek/credential", { method: "DELETE" })).status).toBe(200);
});
