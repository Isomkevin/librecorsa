/**
 * Talking to the race engineer without the audio leaving this computer: the microphone recorded while the radio box
 * is open, then Whisper (in a worker, local-stt.worker.ts) writes down what was said. The model (Whisper tiny, about
 * 40 MB) is fetched the first time and then comes from the browser's cache. Anything that fails leaves the box open for
 * typing: speech is a convenience, never the only way to ask.
 *
 * Where the model comes from can be set at build time: NEXT_PUBLIC_STT_MODEL (a transformers.js Whisper model id,
 * default Xenova/whisper-tiny.en), NEXT_PUBLIC_STT_MODEL_HOST (a host serving `<model id>/<file>`, to self-host it;
 * default Hugging Face) and NEXT_PUBLIC_STT_WASM_URL (where ONNX Runtime's .wasm files are; default jsDelivr's copy of
 * the version installed). The bundler's own copy of the .wasm is removed after the build (too large for some hosts).
 */
import { racingWords } from "./racing-words";

export const STT_MODEL = process.env.NEXT_PUBLIC_STT_MODEL || "Xenova/whisper-tiny.en";
const STT_HOST = process.env.NEXT_PUBLIC_STT_MODEL_HOST || undefined;
const ORT = process.env.NEXT_PUBLIC_ORT_VERSION;
const STT_WASM = process.env.NEXT_PUBLIC_STT_WASM_URL || (ORT ? `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT}/dist/` : undefined);
/** Longest question recorded (s) */
export const MAX_RECORD_S = 12;
const TRANSCRIBE_TIMEOUT_MS = 20_000;

export type SttState = "idle" | "loading" | "ready" | "error";

type Out =
  | { type: "ready" }
  | { type: "error"; message: string }
  | { type: "progress"; file: string; loaded: number; total: number }
  | { type: "text"; id: number; text: string; ms?: number; error?: string };

class LocalStt {
  private worker: Worker | null = null;
  private loading: Promise<void> | null = null;
  private next = 1;
  private waiting = new Map<number, (r: { text: string; error?: string; ms?: number }) => void>();
  private progress = new Map<string, { loaded: number; total: number }>();
  state: SttState = "idle";
  lastError = "";
  onProgress: ((fraction: number) => void) | null = null;

  /** Fetches and starts the model (once); resolves when it can transcribe */
  load(): Promise<void> {
    if (this.loading) return this.loading;
    this.state = "loading";
    this.loading = new Promise<void>((resolve, reject) => {
      try {
        this.worker = new Worker(new URL("./local-stt.worker.ts", import.meta.url), { type: "module" });
      } catch (e) {
        this.fail(e instanceof Error ? e.message : String(e));
        reject(e);
        return;
      }
      this.worker.onmessage = (e: MessageEvent<Out>) => {
        const m = e.data;
        if (m.type === "ready") {
          this.state = "ready";
          resolve();
        } else if (m.type === "error") {
          this.fail(m.message);
          reject(new Error(m.message));
        } else if (m.type === "progress") {
          this.progress.set(m.file, { loaded: m.loaded, total: m.total });
          const all = [...this.progress.values()];
          const total = all.reduce((a, p) => a + p.total, 0);
          if (total > 0) this.onProgress?.(all.reduce((a, p) => a + p.loaded, 0) / total);
        } else if (m.type === "text") {
          this.waiting.get(m.id)?.({ text: m.text, error: m.error, ms: m.ms });
          this.waiting.delete(m.id);
        }
      };
      this.worker.onerror = (e) => {
        this.fail(e.message || "the speech worker stopped");
        reject(new Error(this.lastError));
      };
      this.worker.postMessage({ type: "load", model: STT_MODEL, host: STT_HOST, wasm: STT_WASM });
    });
    return this.loading;
  }

  private fail(message: string): void {
    this.state = "error";
    this.lastError = message;
    this.loading = null;
    this.worker?.terminate();
    this.worker = null;
    for (const done of this.waiting.values()) done({ text: "", error: message });
    this.waiting.clear();
  }

  /** What was said in 16 kHz mono audio, with racing words put right ("" when nothing was heard) */
  async transcribe(audio: Float32Array): Promise<{ text: string; error?: string; ms?: number }> {
    await this.load();
    const id = this.next++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        resolve({ text: "", error: "transcribing took too long on this computer" });
      }, TRANSCRIBE_TIMEOUT_MS);
      this.waiting.set(id, (r) => {
        clearTimeout(timer);
        resolve({ ...r, text: racingWords(r.text.replace(/\[(?:BLANK_AUDIO|MUSIC|NOISE)[^\]]*\]|\((?:silence|music)[^)]*\)/gi, "")) });
      });
      this.worker!.postMessage({ type: "transcribe", id, audio }, [audio.buffer]);
    });
  }
}

/** The one recogniser the page shares */
export const localStt = new LocalStt();

/** Whether this browser can record and run the model at all */
export function localSttSupported(): boolean {
  return typeof window !== "undefined" && typeof Worker !== "undefined" && typeof WebAssembly !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";
}

export interface Recording {
  /** Stops and gives the audio as 16 kHz mono (empty when nothing was recorded) */
  stop(): Promise<Float32Array>;
  /** Stops and throws the audio away */
  cancel(): void;
}

/** Starts recording the microphone (asks for it the first time); stops itself after MAX_RECORD_S */
export async function recordMic(onAutoStop?: () => void): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  const rec = new MediaRecorder(stream);
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.start();
  const auto = setTimeout(() => onAutoStop?.(), MAX_RECORD_S * 1000);
  const end = () => {
    clearTimeout(auto);
    for (const t of stream.getTracks()) t.stop();
  };
  return {
    stop: () =>
      new Promise<Float32Array>((resolve) => {
        rec.onstop = async () => {
          end();
          try {
            resolve(await to16kMono(new Blob(chunks, { type: rec.mimeType })));
          } catch {
            resolve(new Float32Array(0));
          }
        };
        if (rec.state !== "inactive") rec.stop();
        else rec.onstop?.(new Event("stop"));
      }),
    cancel: () => {
      rec.onstop = null;
      if (rec.state !== "inactive") rec.stop();
      end();
    },
  };
}

async function to16kMono(blob: Blob): Promise<Float32Array> {
  if (!blob.size) return new Float32Array(0);
  const ctx = new AudioContext();
  try {
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    const frames = Math.ceil(decoded.duration * 16000);
    if (frames < 1600) return new Float32Array(0); // under 0.1 s: nothing said
    const off = new OfflineAudioContext(1, frames, 16000);
    const src = off.createBufferSource();
    src.buffer = decoded;
    src.connect(off.destination);
    src.start();
    return (await off.startRendering()).getChannelData(0).slice();
  } finally {
    void ctx.close();
  }
}
