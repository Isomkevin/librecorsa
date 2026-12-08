/**
 * The page's side of the Overlord: runs its worker, one request at a time, with a time limit. Every failure (no
 * worker, a crash, too slow) answers null with a reason, and the game carries on as it was.
 */
import type { OverlordReply, OverlordRequest } from "./overlord.worker";

/** A study or a test that takes longer than this has gone wrong: on a slow laptop the test is a minute or two */
export const OVERLORD_TIMEOUT_MS = 6 * 60_000;

export type OverlordResult<T> = { ok: true; value: T } | { ok: false; reason: string };

export class OverlordHost {
  private worker: Worker | null = null;
  private busy: ((r: OverlordReply | null, reason?: string) => void) | null = null;

  private ensure(): Worker | null {
    if (this.worker) return this.worker;
    try {
      // The bundler finds the worker's code by this exact `new Worker(new URL(...))` form
      this.worker = new Worker(new URL("./overlord.worker.ts", import.meta.url), { type: "module", name: "overline-overlord" });
    } catch {
      return null;
    }
    return this.worker;
  }

  /** Sends a request; `onProgress` hears each stage. Never throws */
  run<T extends OverlordReply["type"]>(
    req: OverlordRequest,
    want: T,
    onProgress: (stage: string) => void
  ): Promise<OverlordResult<Extract<OverlordReply, { type: T }>>> {
    return new Promise((resolve) => {
      if (this.busy) return resolve({ ok: false, reason: "the Overlord is already working" });
      const w = this.ensure();
      if (!w) return resolve({ ok: false, reason: "this browser can't run the Overlord's worker" });
      const finish = (r: OverlordReply | null, reason?: string) => {
        clearTimeout(timer);
        w.onmessage = null;
        w.onerror = null;
        this.busy = null;
        if (r && r.type === want) resolve({ ok: true, value: r as Extract<OverlordReply, { type: T }> });
        else resolve({ ok: false, reason: reason ?? (r?.type === "error" ? r.message : "no answer") });
      };
      this.busy = finish;
      const timer = setTimeout(() => {
        this.stop();
        finish(null, "it took too long");
      }, OVERLORD_TIMEOUT_MS);
      w.onmessage = (e: MessageEvent<OverlordReply>) => {
        if (e.data.type === "progress") onProgress(e.data.stage);
        else finish(e.data);
      };
      w.onerror = (e) => {
        this.stop();
        finish(null, e.message || "the worker failed");
      };
      w.postMessage(req);
    });
  }

  /** Stops whatever is running (its promise answers "stopped") and frees the worker */
  stop(): void {
    this.worker?.terminate();
    this.worker = null;
    const b = this.busy;
    this.busy = null;
    b?.(null, "stopped");
  }
}
