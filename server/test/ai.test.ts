import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, type JsonObject, type TranscriptContext } from "@earendil-works/pi-ai";
import type { AiLogin, AiModel, Chat, ChatMessage, Mindmap, Segment, Summary, SummaryTemplate } from "@whismur/shared";
import { createApp } from "../src/app";
import { readTranscript, searchTranscript } from "../src/ai/transcript-tools";
import { toMindmap } from "../src/ai/mindmap-tool";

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

async function waitForMindmap(taskId: string): Promise<Mindmap> {
  for (let i = 0; i < 200; i++) {
    const [mindmap] = (await (await request(`/api/tasks/${taskId}/mindmaps`)).json()) as Mindmap[];
    if (mindmap && mindmap.status !== "running") return mindmap;
    await Bun.sleep(25);
  }
  throw new Error("mind map did not settle");
}

async function waitForChat(id: string, taskId: string): Promise<Chat> {
  for (let i = 0; i < 200; i++) {
    const chat = ((await (await request(`/api/tasks/${taskId}/chats`)).json()) as Chat[]).find((c) => c.id === id);
    if (chat && !chat.busy) return chat;
    await Bun.sleep(25);
  }
  throw new Error("chat did not settle");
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
      [
        fauxToolCall("read_transcript", { offset: 0 }),
        fauxToolCall("read_transcript", { offset: 30 }),
        fauxToolCall("read_transcript", { offset: 60 }),
        fauxToolCall("search_transcript", { query: "budget" }),
      ],
      { stopReason: "toolUse" },
    ),
    (context) => {
      seen = toolResults(context);
      return fauxAssistantMessage([fauxText("## Overview\nThe team agreed to ship the budget review [#42].")]);
    },
  ]);

  const response = await request(`/api/tasks/${taskId}/summaries`, send("POST", { template_id: "builtin:meeting", provider: "faux", model: faux.getModel().id }));
  expect(response.status).toBe(201);
  expect(await response.json()).toMatchObject({ status: "running", template_name: "Meeting minutes" });

  const summary = await waitForSummary(taskId, (s) => s.status !== "running");
  expect(summary).toMatchObject({ status: "completed", content: "## Overview\nThe team agreed to ship the budget review [2:48](#s=42).", activity: null });
  expect(summary.usage?.total_tokens).toBeGreaterThan(0);
  expect(seen).toHaveLength(4);
  expect(seen[0]).toStartWith("Segments #0–#29 of 75:");
  expect(seen[1]).toStartWith("Segments #30–#59 of 75:");
  expect(seen[2]).toStartWith("Segments #60–#74 of 75:");
  expect(seen[3]).toContain("#42");
});

test("a summary enforces full-read coverage and repairs invalid citations before saving", async () => {
  const taskId = completedTask();
  let prompts: string[] = [];
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall("read_transcript", { offset: 0 })], { stopReason: "toolUse" }),
    fauxAssistantMessage("Premature summary."),
    fauxAssistantMessage([fauxToolCall("read_transcript", { offset: 30 }), fauxToolCall("read_transcript", { offset: 60 })], { stopReason: "toolUse" }),
    fauxAssistantMessage("They agreed to ship on Friday [2:48]."),
    (context) => {
      prompts = context.messages.flatMap((m) => (m.role === "user" && typeof m.content === "string" ? [m.content] : []));
      return fauxAssistantMessage("They agreed to ship on Friday [#42].");
    },
  ]);

  await request(`/api/tasks/${taskId}/summaries`, send("POST", { template_id: "builtin:summary", provider: "faux", model: faux.getModel().id }));
  const summary = await waitForSummary(taskId, (s) => s.status !== "running");
  expect(summary).toMatchObject({ status: "completed", content: "They agreed to ship on Friday [2:48](#s=42)." });
  expect(prompts.some((p) => p.includes("Read the remaining segments") && p.includes("offset 30"))).toBe(true);
  expect(prompts.some((p) => p.includes("draft failed citation validation"))).toBe(true);
  expect(faux.getPendingResponseCount()).toBe(0);
});

test("a summary fails if citations remain invalid after repair attempts", async () => {
  const taskId = completedTask();
  faux.setResponses([
    fauxAssistantMessage(
      [fauxToolCall("read_transcript", { offset: 0 }), fauxToolCall("read_transcript", { offset: 30 }), fauxToolCall("read_transcript", { offset: 60 })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage("Bad citation [#999]."),
    fauxAssistantMessage("Still bad [#999]."),
    fauxAssistantMessage("Still bad [#999]."),
  ]);

  await request(`/api/tasks/${taskId}/summaries`, send("POST", { template_id: "builtin:brief", provider: "faux", model: faux.getModel().id }));
  const summary = await waitForSummary(taskId, (s) => s.status !== "running");
  expect(summary.status).toBe("failed");
  expect(summary.content).toBe("");
  expect(summary.error).toContain("citations");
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

test("a chat answers follow-up questions with the earlier turns in context", async () => {
  const taskId = completedTask();
  let system = "";
  let followUp: string[] = [];
  faux.setResponses([
    (context) => {
      system = JSON.stringify(context.messages.filter((m) => m.role !== "user"));
      return fauxAssistantMessage([fauxToolCall("search_transcript", { query: "budget" })], { stopReason: "toolUse" });
    },
    fauxAssistantMessage([fauxToolCall("read_transcript", { offset: 40, limit: 5 })], { stopReason: "toolUse" }),
    fauxAssistantMessage("They agreed to ship the budget review on Friday [#42]."),
    (context) => {
      followUp = context.messages.flatMap((m) => (m.role === "user" && typeof m.content === "string" ? [m.content] : []));
      return fauxAssistantMessage("Speaker 1 said it.");
    },
  ]);
  const model = faux.getModel().id;

  const created = await request(`/api/tasks/${taskId}/chats`, send("POST", { text: "What was decided?", provider: "faux", model }));
  expect(created.status).toBe(201);
  const chat = (await created.json()) as Chat;
  expect(chat).toMatchObject({ title: "What was decided?", busy: true });
  expect(await waitForChat(chat.id, taskId)).toMatchObject({ busy: false, error: null, draft: "" });
  expect(system).toContain("Title: Standup");
  expect(system).toContain("Speakers: Speaker 1, Speaker 2");

  const busy = await request(`/api/chats/${chat.id}/messages`, send("POST", { text: "Who said it?", provider: "faux", model }));
  expect(busy.status).toBe(200);
  await waitForChat(chat.id, taskId);
  expect(followUp).toEqual(["What was decided?", "Who said it?"]);

  const messages = (await (await request(`/api/chats/${chat.id}/messages`)).json()) as ChatMessage[];
  expect(messages.map(({ role, text, steps }) => ({ role, text, steps }))).toEqual([
    { role: "user", text: "What was decided?", steps: [] },
    {
      role: "assistant",
      text: "They agreed to ship the budget review on Friday [2:48](#s=42).",
      steps: ["Searched for “budget”", "Read segments 41–45"],
    },
    { role: "user", text: "Who said it?", steps: [] },
    { role: "assistant", text: "Speaker 1 said it.", steps: [] },
  ]);
});

test("reasoning effort comes from the catalog, reaches the model, and is remembered", async () => {
  const taskId = completedTask();
  const thinker = fauxProvider({ provider: "faux-r", models: [{ id: "thinker", reasoning: true }] });
  instance.services.providers.models.setProvider(thinker.provider);
  const efforts: (string | undefined)[] = [];
  const reply = (message: ReturnType<typeof fauxAssistantMessage>) => (_: TranscriptContext, options?: { reasoning?: string }) => {
    efforts.push(options?.reasoning);
    return message;
  };
  thinker.setResponses([
    reply(fauxAssistantMessage([fauxToolCall("read_transcript", { offset: 40, limit: 5 })], { stopReason: "toolUse" })),
    reply(fauxAssistantMessage("They agreed to ship the budget review [#42].")),
    reply(fauxAssistantMessage("Yes.")),
  ]);

  const models = (await (await request("/api/ai/models")).json()) as AiModel[];
  expect(models.find((m) => m.id === "thinker")?.thinking_levels).toEqual(["off", "minimal", "low", "medium", "high"]);
  expect(models.find((m) => m.provider === "faux")?.thinking_levels).toEqual(["off"]);

  const invalid = await request(`/api/tasks/${taskId}/chats`, send("POST", { text: "Hi", provider: "faux-r", model: "thinker", thinking_level: "huge" }));
  expect(invalid.status).toBe(400);

  const chat = (await (
    await request(`/api/tasks/${taskId}/chats`, send("POST", { text: "What was decided?", provider: "faux-r", model: "thinker", thinking_level: "max" }))
  ).json()) as Chat;
  expect(chat.thinking_level).toBe("high");
  await waitForChat(chat.id, taskId);

  await request(`/api/chats/${chat.id}/messages`, send("POST", { text: "Sure?", provider: "faux-r", model: "thinker", thinking_level: "low" }));
  expect((await waitForChat(chat.id, taskId)).thinking_level).toBe("low");
  expect(efforts).toEqual(["high", "high", "low"]);

  expect(await (await request("/api/ai/recent-models")).json()).toEqual([{ provider: "faux-r", model: "thinker", thinking_level: "low" }]);
});

test("Ask AI does not require full-read coverage, repairs unread citations, and hides internal nudges", async () => {
  const taskId = completedTask();
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall("read_transcript", { offset: 40, limit: 5 })], { stopReason: "toolUse" }),
    fauxAssistantMessage("Ship on Friday [#70]."),
    fauxAssistantMessage("Ship on Friday [#42]."),
    // Second turn cites an unread segment and fails after 2 repair attempts.
    fauxAssistantMessage("Also see [#70]."),
    fauxAssistantMessage("Still [#70]."),
    fauxAssistantMessage("Still [#70]."),
  ]);
  const model = faux.getModel().id;
  const chat = (await (await request(`/api/tasks/${taskId}/chats`, send("POST", { text: "When do we ship?", provider: "faux", model }))).json()) as Chat;
  expect(await waitForChat(chat.id, taskId)).toMatchObject({ busy: false, error: null });

  let messages = (await (await request(`/api/chats/${chat.id}/messages`)).json()) as ChatMessage[];
  expect(messages.map(({ role, text }) => ({ role, text }))).toEqual([
    { role: "user", text: "When do we ship?" },
    { role: "assistant", text: "Ship on Friday [2:48](#s=42)." },
  ]);

  await request(`/api/chats/${chat.id}/messages`, send("POST", { text: "Anything else?", provider: "faux", model }));
  expect((await waitForChat(chat.id, taskId)).error).toContain("citations");
  messages = (await (await request(`/api/chats/${chat.id}/messages`)).json()) as ChatMessage[];
  // The failed turn's unverified draft is not shown as an assistant answer.
  expect(messages.map(({ role, text }) => ({ role, text }))).toEqual([
    { role: "user", text: "When do we ship?" },
    { role: "assistant", text: "Ship on Friday [2:48](#s=42)." },
    { role: "user", text: "Anything else?" },
  ]);
});

test("a busy chat refuses new questions until stopped, and records model errors", async () => {
  const taskId = completedTask();
  const started = Promise.withResolvers<void>();
  faux.setResponses([
    async (_context, options) => {
      started.resolve();
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 5_000);
        options?.signal?.addEventListener("abort", () => resolve(clearTimeout(timer)));
      });
      return fauxAssistantMessage("late");
    },
    fauxAssistantMessage([], { stopReason: "error", errorMessage: "quota exceeded" }),
  ]);
  const model = faux.getModel().id;
  const chat = (await (await request(`/api/tasks/${taskId}/chats`, send("POST", { text: "Hi", provider: "faux", model }))).json()) as Chat;

  await started.promise;
  const refused = await request(`/api/chats/${chat.id}/messages`, send("POST", { text: "Again", provider: "faux", model }));
  expect(refused.status).toBe(409);
  expect((await request(`/api/chats/${chat.id}/stop`, { method: "POST" })).status).toBe(200);
  expect(await waitForChat(chat.id, taskId)).toMatchObject({ busy: false, error: null });

  await request(`/api/chats/${chat.id}/messages`, send("POST", { text: "Again", provider: "faux", model }));
  expect((await waitForChat(chat.id, taskId)).error).toContain("quota exceeded");

  expect((await request(`/api/chats/${chat.id}`, { method: "DELETE" })).status).toBe(200);
  expect(await (await request(`/api/tasks/${taskId}/chats`)).json()).toEqual([]);
});

const MAP: JsonObject = {
  title: "  Weekly   standup ",
  nodes: [
    { id: 1, parent: 0, label: "Budget", refs: [] },
    { id: 2, parent: 1, label: "Ship the review on Friday", refs: [42] },
    { id: 3, parent: 2, label: "Owner: Speaker 1", refs: [42] },
    { id: 4, parent: 0, label: "Wrap-up", refs: [70] },
  ],
};

test("toMindmap builds a streaming tree incrementally from flat nodes", () => {
  const partial = toMindmap(
    {
      title: "Weekly standup",
      nodes: [
        { id: 1, parent: 0, label: "Budget", refs: [] },
        { id: 2, parent: 1, label: "Ship Friday", refs: [42] },
        { id: 3, parent: 1 }, // incomplete streaming item is safely skipped
      ],
    },
    segments,
  );
  expect(partial).toEqual({
    label: "Weekly standup",
    time: null,
    segments: [42],
    children: [
      {
        label: "Budget",
        time: 168,
        segments: [42],
        children: [{ label: "Ship Friday", time: 168, segments: [42], children: [] }],
      },
    ],
  });
});

test("a mind map enforces full-read coverage, lone submission, flat-tree rules, and verified segment refs", async () => {
  const taskId = completedTask();
  faux.setResponses([
    // Partial read followed by premature write_mindmap is rejected.
    fauxAssistantMessage([fauxToolCall("read_transcript", { offset: 0 })], { stopReason: "toolUse" }),
    fauxAssistantMessage([fauxToolCall("write_mindmap", MAP)], { stopReason: "toolUse" }),
    // Finish reading, but mixing read_transcript with write_mindmap in one round blocks write_mindmap.
    fauxAssistantMessage(
      [fauxToolCall("read_transcript", { offset: 30 }), fauxToolCall("read_transcript", { offset: 60 }), fauxToolCall("write_mindmap", MAP)],
      { stopReason: "toolUse" },
    ),
    // Missing parent (or parent listed after child) is rejected.
    fauxAssistantMessage(
      [fauxToolCall("write_mindmap", { title: "Standup", nodes: [{ id: 1, parent: 99, label: "Orphan", refs: [42] }] })],
      { stopReason: "toolUse" },
    ),
    // Leaf without refs is rejected for in-run repair.
    fauxAssistantMessage(
      [fauxToolCall("write_mindmap", { title: "Standup", nodes: [{ id: 1, parent: 0, label: "No refs", refs: [] }] })],
      { stopReason: "toolUse" },
    ),
    // Out-of-range ref is rejected.
    fauxAssistantMessage(
      [fauxToolCall("write_mindmap", { title: "Standup", nodes: [{ id: 1, parent: 0, label: "Bad ref", refs: [999] }] })],
      { stopReason: "toolUse" },
    ),
    // Valid lone submission succeeds and derives parent refs/times.
    fauxAssistantMessage([fauxToolCall("write_mindmap", MAP)], { stopReason: "toolUse" }),
  ]);

  const response = await request(`/api/tasks/${taskId}/mindmaps`, send("POST", { provider: "faux", model: faux.getModel().id }));
  expect(response.status).toBe(201);
  const mindmap = await waitForMindmap(taskId);
  expect(mindmap).toMatchObject({ status: "completed", error: null, activity: null });
  expect(mindmap.root).toEqual({
    label: "Weekly standup",
    time: null,
    segments: [42, 70],
    children: [
      {
        label: "Budget",
        time: 168,
        segments: [42],
        children: [
          {
            label: "Ship the review on Friday",
            time: 168,
            segments: [42],
            children: [{ label: "Owner: Speaker 1", time: 168, segments: [42], children: [] }],
          },
        ],
      },
      { label: "Wrap-up", time: 280, segments: [70], children: [] },
    ],
  });
  expect(faux.getPendingResponseCount()).toBe(0);
  expect(faux.state.callCount).toBe(7);
});

test("a mind map fails when the model answers in text instead", async () => {
  const taskId = completedTask();
  faux.setResponses([
    fauxAssistantMessage(
      [fauxToolCall("read_transcript", { offset: 0 }), fauxToolCall("read_transcript", { offset: 30 }), fauxToolCall("read_transcript", { offset: 60 })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage("Here is a mind map: …"),
    fauxAssistantMessage("Still text."),
    fauxAssistantMessage("Refusing to call the tool."),
  ]);
  await request(`/api/tasks/${taskId}/mindmaps`, send("POST", { provider: "faux", model: faux.getModel().id }));
  expect(await waitForMindmap(taskId)).toMatchObject({ status: "failed", root: null, error: "The model did not draw a mind map." });
  expect(faux.getPendingResponseCount()).toBe(0);
});
