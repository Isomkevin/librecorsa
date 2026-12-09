"use client";

/**
 * Settings > Audio > Race engineer AI > Ask by voice: who turns speech into text. On this computer (Whisper, the
 * model fetched once) keeps the audio here; the browser's own recogniser is quicker to start but, in Chrome and Edge,
 * sends the audio to their servers. A button fetches the model ahead of the race, and tries it.
 */
import React, { useState } from "react";
import { localStt, localSttSupported, recordMic } from "@/lib/ai/speech/local-stt";

export function VoiceChoice({ engine, onEngine }: { engine: "local" | "browser"; onEngine: (v: "local" | "browser") => void }) {
  const [note, setNote] = useState(localStt.state === "ready" ? "The voice model is ready." : "");
  const [busy, setBusy] = useState(false);
  const supported = localSttSupported();
  const options: { id: "local" | "browser"; label: string; hint: string }[] = [
    { id: "local", label: "On this computer", hint: "Whisper, about 40 MB fetched once; the audio never leaves this computer" },
    { id: "browser", label: "The browser's recogniser", hint: "starts at once; Chrome and Edge send the audio to their servers" },
  ];

  const getModel = async () => {
    setBusy(true);
    setNote("Fetching the voice model…");
    localStt.onProgress = (f) => setNote(`Fetching the voice model… ${Math.round(f * 100)} %`);
    try {
      await localStt.load();
      setNote("The voice model is ready. Say something after pressing Try it.");
    } catch {
      setNote(`Couldn't get the voice model (${localStt.lastError.slice(0, 80)}). Typing always works.`);
    }
    setBusy(false);
  };

  const tryIt = async () => {
    setBusy(true);
    try {
      const rec = await recordMic();
      setNote("Listening for 3 seconds…");
      await new Promise((r) => setTimeout(r, 3000));
      const audio = await rec.stop();
      setNote("Hearing you…");
      const out = await localStt.transcribe(audio);
      setNote(out.text ? `Heard: "${out.text}"${out.ms ? ` (${(out.ms / 1000).toFixed(1)} s)` : ""}` : out.error ? `Voice: ${out.error}` : "Didn't catch anything: is the right microphone selected?");
    } catch (e) {
      setNote(`Microphone: ${e instanceof Error ? e.message : String(e)}`);
    }
    setBusy(false);
  };

  return (
    <div className="ml-6 flex flex-col gap-2">
      {options.map((o) => (
        <label key={o.id} className="flex items-start gap-2">
          <input type="radio" name="voice-engine" className="mt-1" checked={engine === o.id} disabled={o.id === "local" && !supported} onChange={() => onEngine(o.id)} />
          <span>
            {o.label} <span className="text-white/50">({o.hint})</span>
          </span>
        </label>
      ))}
      {engine === "local" && supported ? (
        <div className="flex flex-wrap items-center gap-3">
          {localStt.state !== "ready" ? (
            <button type="button" className="rounded border border-lc-volt px-3 py-1.5 text-lc-volt disabled:opacity-50" disabled={busy} onClick={getModel}>
              Get the voice model now
            </button>
          ) : (
            <button type="button" className="rounded border border-lc-volt px-3 py-1.5 text-lc-volt disabled:opacity-50" disabled={busy} onClick={tryIt}>
              Try it
            </button>
          )}
          <span className="text-white/70" aria-live="polite">
            {note || "Or it's fetched the first time you ask by voice."}
          </span>
        </div>
      ) : null}
      {!supported ? <span className="text-white/50">This browser can't record for the voice model: the browser's recogniser or typing.</span> : null}
    </div>
  );
}
