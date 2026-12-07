import { expect, test } from "bun:test";
import { GpuLock } from "../src/gpu";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("transcriptions and the local LLM take turns, freeing VRAM before the LLM", async () => {
  const events: string[] = [];
  const gpu = new GpuLock(async () => {
    events.push("free");
  });

  const first = await gpu.acquire("transcription");
  const second = await gpu.acquire("transcription");
  const llm = gpu.acquire("llm", undefined, () => events.push("llm waits")).then((hold) => {
    events.push("llm");
    return hold;
  });
  await tick();
  first.release();
  await tick();
  expect(events).toEqual(["llm waits"]);

  second.release();
  const hold = await llm;
  expect(events).toEqual(["llm waits", "free", "llm"]);

  let transcribing = false;
  void gpu.acquire("transcription").then(() => (transcribing = true));
  const joined = await gpu.acquire("llm");
  hold.release();
  await tick();
  expect(transcribing).toBe(false);
  joined.release();
  await tick();
  expect(transcribing).toBe(true);
});

test("an aborted wait gives up its place", async () => {
  const gpu = new GpuLock(async () => undefined);
  const transcription = await gpu.acquire("transcription");
  const controller = new AbortController();
  const waiting = gpu.acquire("llm", controller.signal);
  const hold = gpu.hold("llm");
  expect(hold.waiting).toBe(true);
  controller.abort();
  await expect(waiting).rejects.toBeDefined();
  hold.release();

  transcription.release();
  const next = await gpu.acquire("transcription");
  expect(next.waiting).toBe(false);
});
