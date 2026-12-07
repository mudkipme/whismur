import { HTTPException } from "hono/http-exception";
import type { ModelInfo, Segment } from "@whismur/shared";

export interface JobOptions {
  model: string;
  language: string | null;
  speaker_labels: boolean;
}

export interface JobRequest extends JobOptions {
  id: string;
  audio_path: string;
}

export type EngineEvent =
  | { type: "ping" | "queued" | "running" | "cancelled" }
  | { type: "progress"; progress: number }
  | { type: "error"; message: string }
  | {
      type: "result";
      language: string | null;
      language_probability: number | null;
      duration: number | null;
      segments: Segment[];
    };

export const ENGINE_UNAVAILABLE = "Transcription engine is unavailable";

/** Client for the internal Python engine (models + GPU inference). */
export class EngineClient {
  constructor(private readonly baseUrl: string) {}

  private async fetch(path: string, init?: RequestInit): Promise<Response> {
    try {
      return await fetch(this.baseUrl + path, init);
    } catch (error) {
      if (init?.signal?.aborted) throw error;
      throw new HTTPException(503, { message: ENGINE_UNAVAILABLE, cause: error });
    }
  }

  private static async detail(response: Response): Promise<string> {
    try {
      const body = (await response.json()) as { detail?: unknown };
      if (typeof body.detail === "string") return body.detail;
    } catch {
      // Not JSON; fall through to the status text.
    }
    return `${response.status} ${response.statusText}`;
  }

  /** Forward a request and its JSON response unchanged. */
  async proxy(path: string, method = "GET"): Promise<Response> {
    const response = await this.fetch(path, { method });
    return new Response(response.body, {
      status: response.status,
      headers: { "content-type": response.headers.get("content-type") ?? "application/json" },
    });
  }

  async models(): Promise<ModelInfo[]> {
    const response = await this.fetch("/models");
    if (!response.ok) throw new HTTPException(502, { message: await EngineClient.detail(response) });
    return (await response.json()) as ModelInfo[];
  }

  /** Throw a 400 with the engine's reason when these options cannot run. */
  async validate(options: JobOptions): Promise<void> {
    const response = await this.fetch("/validate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(options),
    });
    if (!response.ok) {
      throw new HTTPException(response.status === 400 ? 400 : 502, { message: await EngineClient.detail(response) });
    }
  }

  /** Run a job, yielding its events. Aborting `signal` cancels the job. */
  async *run(job: JobRequest, signal: AbortSignal): AsyncGenerator<EngineEvent> {
    const response = await this.fetch("/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(job),
      signal,
    });
    if (!response.ok || !response.body) throw new Error(await EngineClient.detail(response));
    yield* readLines<EngineEvent>(response.body, JSON.parse);
  }

  /** Unload the engine's model, after any job it is still finishing. */
  async releaseVram(): Promise<void> {
    await this.fetch("/system/release-vram", { method: "POST" }).catch(() => undefined);
  }

  async cancel(id: string): Promise<void> {
    await this.fetch(`/jobs/${encodeURIComponent(id)}/cancel`, { method: "POST" }).catch(() => undefined);
  }

  /** Call `onChange` for each engine model event, reconnecting until stopped. */
  watchModels(onChange: () => void): () => void {
    const controller = new AbortController();
    void (async () => {
      while (!controller.signal.aborted) {
        try {
          const response = await fetch(`${this.baseUrl}/events`, { signal: controller.signal });
          if (response.ok && response.body) {
            onChange();
            for await (const line of readLines(response.body, (line) => line)) {
              if (line === "event: models") onChange();
            }
          }
        } catch {
          // Engine restarting or not up yet.
        }
        if (!controller.signal.aborted) await Bun.sleep(2000);
      }
    })();
    return () => controller.abort();
  }
}

async function* readLines<T>(body: ReadableStream<Uint8Array>, parse: (line: string) => T): AsyncGenerator<T> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).replace(/\r$/, "");
      buffer = buffer.slice(newline + 1);
      if (line) yield parse(line);
    }
  }
  if (buffer.trim()) yield parse(buffer);
}
