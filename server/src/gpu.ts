export type GpuUse = "transcription" | "llm";

interface Waiter {
  use: GpuUse;
  granted: boolean;
  ready: boolean;
  released: boolean;
  onReady?: () => void;
}

export interface GpuHold {
  /** True until the GPU is free for this use. */
  readonly waiting: boolean;
  /** Give the GPU back, or stop waiting for it. Safe to call more than once. */
  release(): void;
}

/**
 * Keeps transcriptions and local LLM requests off the GPU at the same time.
 * Holders of one use share the GPU; the other use waits until every one of them
 * has released it. Switching to the LLM first frees the engine's VRAM.
 */
export class GpuLock {
  private use: GpuUse | null = null;
  private holders = 0;
  private waiters: Waiter[] = [];
  private switched: Promise<void> = Promise.resolve();

  constructor(private readonly freeForLlm: () => Promise<void>) {}

  hold(use: GpuUse, onReady?: () => void): GpuHold {
    return this.enqueue(use, onReady).hold;
  }

  /** Resolves once the GPU is free for `use`; rejects if `signal` aborts first. `onWait` runs if the other use has it. */
  acquire(use: GpuUse, signal?: AbortSignal, onWait?: () => void): Promise<GpuHold> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const abort = () => {
        hold.release();
        reject(signal!.reason);
      };
      const { hold, waiter } = this.enqueue(use, () => {
        signal?.removeEventListener("abort", abort);
        resolve(hold);
      });
      signal?.addEventListener("abort", abort, { once: true });
      if (!waiter.granted) onWait?.();
    });
  }

  private enqueue(use: GpuUse, onReady?: () => void): { hold: GpuHold; waiter: Waiter } {
    const waiter: Waiter = { use, granted: false, ready: false, released: false, onReady };
    this.waiters.push(waiter);
    this.drain();
    const hold: GpuHold = {
      get waiting() {
        return !waiter.ready;
      },
      release: () => {
        if (waiter.released) return;
        waiter.released = true;
        if (waiter.granted) this.holders--;
        else this.waiters = this.waiters.filter((other) => other !== waiter);
        this.drain();
      },
    };
    return { hold, waiter };
  }

  private drain(): void {
    const head = this.waiters[0];
    if (!head) return;
    if (this.holders === 0 && head.use !== this.use) {
      this.use = head.use;
      this.switched = head.use === "llm" ? this.freeForLlm().catch(() => undefined) : Promise.resolve();
    }
    for (const waiter of this.waiters) {
      if (waiter.use !== this.use) continue;
      waiter.granted = true;
      this.holders++;
      void this.switched.then(() => {
        if (waiter.released) return;
        waiter.ready = true;
        waiter.onReady?.();
      });
    }
    this.waiters = this.waiters.filter((waiter) => !waiter.granted);
  }
}
