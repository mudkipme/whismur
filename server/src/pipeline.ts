import { unlink } from "node:fs/promises";
import { join } from "node:path";
import { serializeTask, type TaskStore, type TaskUpdate } from "./db";
import type { EngineClient } from "./engine";
import type { EventHub } from "./events";
import type { GpuHold, GpuLock } from "./gpu";
import { downloadUrl, storeAudio } from "./media";

/** Runs each task: fetch the source, store its audio, transcribe on the engine. */
export class Pipeline {
  private readonly running = new Map<string, AbortController>();

  constructor(
    private readonly store: TaskStore,
    private readonly engine: EngineClient,
    private readonly hub: EventHub,
    private readonly mediaDir: string,
    private readonly gpu: GpuLock,
  ) {}

  /** `source` is the uploaded file; URL tasks download theirs. */
  start(id: string, source?: string): void {
    const controller = new AbortController();
    this.running.set(id, controller);
    void this.run(id, source, controller.signal).finally(() => this.running.delete(id));
  }

  isRunning(id: string): boolean {
    return this.running.has(id);
  }

  cancel(id: string): boolean {
    const controller = this.running.get(id);
    if (!controller) return false;
    controller.abort();
    void this.engine.cancel(id);
    this.update(id, { status: "cancelled", progress: 0 });
    return true;
  }

  /** Delete every media file belonging to a task. */
  async removeMedia(id: string): Promise<void> {
    for await (const file of new Bun.Glob(`${id}.*`).scan({ cwd: this.mediaDir })) {
      await unlink(join(this.mediaDir, file)).catch(() => undefined);
    }
  }

  private update(id: string, fields: TaskUpdate): void {
    const row = this.store.update(id, fields);
    if (row) this.hub.publish({ event: "task", data: serializeTask(row) });
  }

  private async run(id: string, upload: string | undefined, signal: AbortSignal): Promise<void> {
    // Once cancelled, the task's status belongs to `cancel`.
    const update = (fields: TaskUpdate) => {
      if (!signal.aborted) this.update(id, fields);
    };
    let gpu: GpuHold | undefined;
    try {
      const task = this.store.get(id);
      if (!task) return;

      let source = upload;
      if (!source) {
        const download = await downloadUrl(task.source_url!, this.mediaDir, `${id}.source`, signal);
        source = download.path;
        if (download.title && task.title === task.source_name) update({ title: download.title });
      }
      const audio = await storeAudio(source, this.mediaDir, id, signal);
      update({ audio_file: audio.file, duration: audio.duration });

      gpu = await this.gpu.acquire("transcription", signal, () => update({ status: "queued", progress: 0 }));
      const events = this.engine.run(
        {
          id,
          audio_path: join(this.mediaDir, audio.file),
          model: task.model,
          language: task.language_hint,
          speaker_labels: Boolean(task.speaker_labels),
        },
        signal,
      );
      for await (const event of events) {
        switch (event.type) {
          case "queued":
            update({ status: "queued", progress: 0 });
            break;
          case "running":
            update({ status: "running", progress: 0 });
            break;
          case "progress":
            update({ progress: event.progress });
            break;
          case "result": {
            if (signal.aborted) return;
            const row = this.store.complete(id, event);
            if (row) this.hub.publish({ event: "task", data: serializeTask(row) });
            return;
          }
          case "error":
            update({ status: "failed", error: event.message });
            return;
          case "cancelled":
            update({ status: "cancelled", progress: 0 });
            return;
        }
      }
      throw new Error("The transcription engine stopped unexpectedly");
    } catch (error) {
      if (signal.aborted) return;
      update({ status: "failed", error: error instanceof Error ? error.message : String(error) });
    } finally {
      gpu?.release();
      if (signal.aborted) {
        await this.removeMedia(id);
        this.update(id, { audio_file: null });
      }
    }
  }
}
