/// <reference lib="webworker" />
/**
 * Speech recognition on this computer: Whisper (transformers.js, ONNX Runtime Web) in a worker, so the race never
 * waits for it. WebGPU where the browser has it, else WebAssembly on the CPU. The model is fetched once and kept in
 * the browser's cache.
 */
import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";

type In =
  | { type: "load"; model: string; host?: string; wasm?: string }
  | { type: "transcribe"; id: number; audio: Float32Array };

let asr: Promise<AutomaticSpeechRecognitionPipeline> | null = null;
const post = (m: unknown) => (self as unknown as Worker).postMessage(m);

async function load(model: string, host?: string, wasm?: string): Promise<AutomaticSpeechRecognitionPipeline> {
  if (host) {
    env.remoteHost = host.endsWith("/") ? host : `${host}/`;
    env.remotePathTemplate = "{model}/";
  }
  env.allowLocalModels = false;
  env.useBrowserCache = true;
  if (wasm && env.backends.onnx.wasm) env.backends.onnx.wasm.wasmPaths = wasm.endsWith("/") ? wasm : `${wasm}/`;
  const gpu = typeof navigator !== "undefined" && "gpu" in navigator && !!(await (navigator as unknown as { gpu: { requestAdapter(): Promise<unknown> } }).gpu.requestAdapter().catch(() => null));
  const progress = (p: { status?: string; file?: string; progress?: number; loaded?: number; total?: number }) => {
    if (p.status === "progress" && p.file?.endsWith(".onnx")) post({ type: "progress", file: p.file, loaded: p.loaded ?? 0, total: p.total ?? 0 });
  };
  try {
    return (await pipeline("automatic-speech-recognition", model, { device: gpu ? "webgpu" : "wasm", dtype: gpu ? "fp32" : "q8", progress_callback: progress })) as AutomaticSpeechRecognitionPipeline;
  } catch (e) {
    if (!gpu) throw e;
    // WebGPU there but failing (drivers, memory): the CPU then
    return (await pipeline("automatic-speech-recognition", model, { device: "wasm", dtype: "q8", progress_callback: progress })) as AutomaticSpeechRecognitionPipeline;
  }
}

self.onmessage = async (e: MessageEvent<In>) => {
  const m = e.data;
  if (m.type === "load") {
    asr ??= load(m.model, m.host, m.wasm);
    asr.then(
      () => post({ type: "ready" }),
      (err: unknown) => {
        asr = null;
        post({ type: "error", message: err instanceof Error ? err.message : String(err) });
      }
    );
    return;
  }
  if (m.type === "transcribe") {
    try {
      if (!asr) throw new Error("the speech model is not loaded");
      const p = await asr;
      const t0 = performance.now();
      const english = /\.en$/.test(String((p as unknown as { model?: { config?: { _name_or_path?: string } } }).model?.config?._name_or_path ?? ""));
      const out = (await p(m.audio, english ? {} : { language: "english", task: "transcribe" })) as { text?: string };
      post({ type: "text", id: m.id, text: (out.text ?? "").trim(), ms: Math.round(performance.now() - t0) });
    } catch (err) {
      post({ type: "text", id: m.id, text: "", error: err instanceof Error ? err.message : String(err) });
    }
  }
};
