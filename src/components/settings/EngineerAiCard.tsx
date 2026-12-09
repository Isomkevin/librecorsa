"use client";

import React, { useState } from "react";
import { listModels, PROVIDER_DEFAULT_URL, type EngineerAiProvider } from "@/lib/ai/engineer-radio";
import { SettingsCard } from "./fields";
import { useSettingsEnv } from "./env";
import { CloudPanel } from "./CloudPanel";

/**
 * Settings > Audio > Race engineer AI: which local AI answers the radio (Ollama, or any OpenAI-compatible server such
 * as LM Studio), its address and model, a check that lists the server's models, and voice questions. Overline's own
 * card: the texts are English in every language for now (REBRANDING.md).
 */
export function EngineerAiCard() {
  const env = useSettingsEnv();
  const ai = env.settings.audio.engineerAi;
  const [check, setCheck] = useState<{ busy: boolean; text: string; models: string[] }>({ busy: false, text: "", models: [] });
  const set = (patch: Partial<typeof ai>) => env.update((s) => ({ ...s, audio: { ...s.audio, engineerAi: { ...s.audio.engineerAi, ...patch } } }));
  const off = ai.provider === "off";
  const field = "w-full rounded border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white outline-none focus:border-lc-volt";
  const test = async () => {
    setCheck({ busy: true, text: "Checking…", models: [] });
    const r = await listModels(ai);
    if ("error" in r) setCheck({ busy: false, text: `Not connected: ${r.error}`, models: [] });
    else
      setCheck({
        busy: false,
        models: r.models,
        text: r.models.length ? `Connected. ${r.models.length} model${r.models.length > 1 ? "s" : ""}${r.models.includes(ai.model) ? "" : ` — "${ai.model}" is not one of them`}.` : "Connected, but no models installed.",
      });
  };
  const providers: { id: EngineerAiProvider; label: string }[] = [
    { id: "off", label: "Off" },
    { id: "ollama", label: "Ollama" },
    { id: "openai", label: "OpenAI-compatible (LM Studio, llama.cpp…)" },
    { id: "cloud", label: "Overline Cloud (frontier models)" },
  ];
  return (
    <SettingsCard
      title="Race engineer AI"
      description="Press ` (the key under Esc) while driving to radio your engineer a question. A local AI on this computer, or Overline Cloud's frontier models, answers from the race as it stands; it can read the race, never change it. The Overlord speaks through it too. Off, or if the AI doesn't answer in time, the game answers the common questions itself."
    >
      <div className="flex flex-col gap-3 px-4 py-3 text-sm text-lc-chalk">
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="AI provider">
          {providers.map((p) => (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={ai.provider === p.id}
              className={`rounded border px-3 py-1.5 ${ai.provider === p.id ? "border-lc-volt text-lc-volt" : "border-white/15 text-white/80"}`}
              onClick={() => set(p.id === "off" || p.id === "cloud" ? { provider: p.id } : { provider: p.id, url: ai.provider === p.id ? ai.url : PROVIDER_DEFAULT_URL[p.id] })}
            >
              {p.label}
            </button>
          ))}
        </div>
        {ai.provider === "cloud" && <CloudPanel playerName={env.settings.profile?.name} />}
        {!off && ai.provider !== "cloud" && (
          <>
            <label className="flex flex-col gap-1">
              <span className="text-white/60">Server address</span>
              <input className={field} value={ai.url} spellCheck={false} onChange={(e) => set({ url: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-white/60">Model</span>
              <input className={field} value={ai.model} spellCheck={false} list="engineer-ai-models" onChange={(e) => set({ model: e.target.value })} />
              <datalist id="engineer-ai-models">
                {check.models.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" disabled={check.busy} className="rounded border border-lc-volt px-3 py-1.5 text-lc-volt disabled:opacity-50" onClick={test}>
                Test connection
              </button>
              <span className="text-white/70" aria-live="polite">{check.text}</span>
            </div>
            {check.models.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {check.models.map((m) => (
                  <button key={m} type="button" className={`rounded px-2 py-0.5 text-xs ${m === ai.model ? "bg-lc-volt text-black" : "bg-white/10 text-white/80"}`} onClick={() => set({ model: m })}>
                    {m}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={ai.voiceInput} onChange={(e) => set({ voiceInput: e.target.checked })} />
          <span>
            Ask by voice too <span className="text-white/50">(the browser's speech recognition: Chrome and Edge send the audio to their own servers; typing stays on this computer)</span>
          </span>
        </label>
      </div>
    </SettingsCard>
  );
}
