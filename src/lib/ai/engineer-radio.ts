/**
 * Overline: talk to the race engineer. The player keys the radio, asks a question ("what's the gap to the leader?",
 * "how are my tyres?"), and the engineer answers from the race as it stands.
 *
 * A local AI answers when one is set up: Ollama, or any OpenAI-compatible server on the player's own machine
 * (LM Studio, llama.cpp's server, vLLM, Jan…). It is handed a small, read-only account of the race (`raceContext`):
 * the facts the HUD shows, nothing else, and told to answer from those alone. It can read the race; nothing it says
 * reaches the car, the timing or the result.
 *
 * Without one, or when it is slow, off or unreachable, the game answers the common questions itself
 * (`answerLocally`), from the same facts. The radio never holds the frame loop: a question is a promise with a time
 * limit, one at a time, and a failure is just the deterministic answer.
 */
import type { CarTelemetry } from "@/types/f1";
import { servicesChat, servicesConnection, servicesMe, type ServicesPurpose } from "@/lib/services/overline-services";

export type EngineerAiProvider = "off" | "ollama" | "openai" | "cloud";

export interface EngineerAiConfig {
  provider: EngineerAiProvider;
  /** The server's address, e.g. http://localhost:11434 (Ollama) or http://localhost:1234 (LM Studio) */
  url: string;
  model: string;
}

export const DEFAULT_ENGINEER_AI: EngineerAiConfig = { provider: "off", url: "http://localhost:11434", model: "llama3.2" };
export const PROVIDER_DEFAULT_URL: Record<Exclude<EngineerAiProvider, "off" | "cloud">, string> = {
  ollama: "http://localhost:11434",
  openai: "http://localhost:1234",
};

/** How long an answer may take before the game answers itself (s): a small model on a laptop CPU, cold, is slow */
const AI_TIMEOUT_MS = 15_000;

/** The race as the engineer may know it: only what the HUD shows, rounded as a person would read it */
export interface RaceContext {
  session: "race" | "practice";
  racePhase?: string;
  position?: number;
  fieldSize?: number;
  lap?: number;
  totalLaps?: number;
  lapsLeft?: number;
  carAhead?: { driver: string; gapS: number; trend?: "closing" | "dropping back" | "steady" };
  carBehind?: { driver: string; gapS: number; trend?: "closing" | "dropping back" | "steady" };
  leader?: { driver: string; gapS?: number };
  currentLapS?: number;
  lastLapS?: number | null;
  bestLapS?: number | null;
  lastLapValid?: boolean;
  speedKmh: number;
  gear: number;
  fuelKg?: number;
  tyres?: { compound?: string; tempsC: number[]; windowC?: [number, number]; wearPct?: number[] };
  ersPct?: number;
  trackLimits?: { strikes: number; penaltyS: number };
  flags?: string[];
}

const round1 = (v: number) => Math.round(v * 10) / 10;
const trendOf = (changeS: number | undefined) =>
  changeS === undefined ? undefined : changeS < -0.1 ? "closing" : changeS > 0.1 ? "dropping back" : "steady";

/** The read-only account of the race the engineer is given, from the frame's telemetry */
export function raceContext(t: CarTelemetry): RaceContext {
  const race = t.race;
  const ctx: RaceContext = { session: race ? "race" : "practice", speedKmh: Math.round(t.speedKmh), gear: t.gear };
  if (race) {
    ctx.racePhase = race.phase;
    ctx.position = race.position;
    ctx.fieldSize = race.fieldSize;
    ctx.lap = race.lap;
    if (race.totalLaps) {
      ctx.totalLaps = race.totalLaps;
      ctx.lapsLeft = Math.max(0, race.totalLaps - race.lap + 1);
    }
    const a = race.splits?.ahead;
    const b = race.splits?.behind;
    if (a) ctx.carAhead = { driver: a.driverCode, gapS: round1(a.gapS), trend: trendOf(a.changeS) };
    if (b) ctx.carBehind = { driver: b.driverCode, gapS: round1(b.gapS), trend: trendOf(b.changeS) };
    const lead = race.standings?.[0];
    const me = race.standings?.find((s) => s.isPlayer);
    if (lead && !lead.isPlayer) {
      ctx.leader = { driver: lead.driverCode };
      if (me && Number.isFinite(me.gapToLeaderS) && me.gapToLeaderS > 0) ctx.leader.gapS = round1(me.gapToLeaderS);
    }
    const flags: string[] = [];
    if (race.yellow) flags.push(race.doubleYellow ? "double yellow ahead" : "yellow ahead");
    if (race.blueFlag) flags.push(`blue flag for ${race.blueFlag}`);
    if (race.vsc) flags.push("virtual safety car");
    if (flags.length) ctx.flags = flags;
  }
  ctx.currentLapS = round1(t.currentLapTimeMs / 1000);
  ctx.lastLapS = t.lastLapTimeMs === null ? null : Math.round(t.lastLapTimeMs) / 1000;
  ctx.bestLapS = t.bestLapTimeMs === null ? null : Math.round(t.bestLapTimeMs) / 1000;
  if (t.lastLapValid !== undefined) ctx.lastLapValid = t.lastLapValid;
  if (Number.isFinite(t.fuelKg) && t.fuelKg > 0) ctx.fuelKg = round1(t.fuelKg);
  if (t.tireTempsC?.length === 4) {
    ctx.tyres = { tempsC: t.tireTempsC.map((v) => Math.round(v)) };
    if (t.tireOptimalTempC) ctx.tyres.windowC = [Math.round(t.tireOptimalTempC[0]), Math.round(t.tireOptimalTempC[1])];
    if (t.tireWearPct?.length === 4) ctx.tyres.wearPct = t.tireWearPct.map((v) => Math.round(v));
    const compound = race?.standings?.find((s) => s.isPlayer)?.compound;
    if (compound) ctx.tyres.compound = compound;
  }
  if (Number.isFinite(t.ersBatteryPercent)) ctx.ersPct = Math.round(t.ersBatteryPercent);
  if (t.trackLimits) ctx.trackLimits = { strikes: t.trackLimits.totalStrikes, penaltyS: t.trackLimits.penaltyS };
  return ctx;
}

const lapText = (s: number) => {
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return m > 0 ? `${m}:${r.toFixed(1).padStart(4, "0")}` : `${r.toFixed(1)} seconds`;
};
const gapText = (g: number) => `${g.toFixed(1)} seconds`;

/**
 * The game's own answers, from the race context alone: position, gaps, laps, lap times, fuel, tyres, ERS, track
 * limits. Null for a question it can't place, so the caller says so rather than guess
 */
export function answerLocally(question: string, c: RaceContext): string | null {
  const q = question.toLowerCase();
  const has = (...words: string[]) => words.some((w) => q.includes(w));
  if (has("leader", "lead", "first place", "p1")) {
    if (c.position === 1) return c.carBehind ? `You're leading. ${c.carBehind.driver} is ${gapText(c.carBehind.gapS)} behind.` : "You're leading the race.";
    if (c.leader?.gapS !== undefined) return `${gapText(c.leader.gapS)} to ${c.leader.driver} in the lead.`;
    if (c.leader) return `${c.leader.driver} is leading. You're P${c.position}.`;
  }
  if (has("behind", "back", "defend", "mirror")) {
    if (c.carBehind) return `${c.carBehind.driver} is ${gapText(c.carBehind.gapS)} behind${c.carBehind.trend && c.carBehind.trend !== "steady" ? `, ${c.carBehind.trend}` : ""}.`;
    if (c.position !== undefined && c.position === c.fieldSize) return "Nobody behind you.";
  }
  if (has("ahead", "in front", "gap", "gaining", "catching", "closing")) {
    if (c.carAhead) return `${gapText(c.carAhead.gapS)} to ${c.carAhead.driver}${c.carAhead.trend && c.carAhead.trend !== "steady" ? `, ${c.carAhead.trend}` : ""}.`;
    if (c.position === 1) return "Nobody ahead. You're leading.";
  }
  if (has("position", "where am i", "what place", "p?")) {
    if (c.position !== undefined) return `You're P${c.position} of ${c.fieldSize}.`;
  }
  if (has("laps left", "how many laps", "laps to go", "lap is it", "which lap")) {
    if (c.lapsLeft !== undefined) return c.lapsLeft <= 1 ? "This is the final lap." : `${c.lapsLeft} laps to go, including this one.`;
    if (c.lap !== undefined) return `You're on lap ${c.lap}.`;
  }
  if (has("best lap", "fastest", "personal best", "pb")) {
    return c.bestLapS ? `Your best is ${lapText(c.bestLapS)}.` : "No timed lap yet.";
  }
  if (has("last lap", "lap time", "my lap")) {
    if (c.lastLapS) return `Last lap ${lapText(c.lastLapS)}${c.lastLapValid === false ? ", deleted for track limits" : ""}.`;
    return "No lap completed yet.";
  }
  if (has("fuel", "conserve", "save fuel")) {
    if (c.fuelKg !== undefined) return `${c.fuelKg} kilos of fuel on board.`;
  }
  if (has("tyre", "tire", "grip", "temps", "temperature")) {
    const t = c.tyres;
    if (t) {
      const [fl, fr, rl, rr] = t.tempsC;
      const base = `Fronts ${Math.round((fl + fr) / 2)}, rears ${Math.round((rl + rr) / 2)} degrees`;
      if (!t.windowC) return `${base}.`;
      const hot = t.tempsC.some((v) => v > t.windowC![1] + 5);
      const cold = t.tempsC.some((v) => v < t.windowC![0] - 5);
      return `${base}. ${hot ? "Running hot, ease the slides." : cold ? "Still cold, push to bring them in." : "All in the window."}`;
    }
  }
  if (has("ers", "battery", "deploy", "energy", "overtake")) {
    if (c.ersPct !== undefined) return `Battery at ${c.ersPct} percent.`;
  }
  if (has("penalt", "track limit", "warning", "strike")) {
    if (c.trackLimits) return c.trackLimits.penaltyS > 0 ? `${c.trackLimits.penaltyS} seconds of penalties, ${c.trackLimits.strikes} strikes.` : `${c.trackLimits.strikes} track limits strikes, no penalty.`;
  }
  if (has("speed", "how fast")) return `${c.speedKmh} kilometres an hour, gear ${c.gear}.`;
  return null;
}

const SYSTEM_PROMPT = `You are the race engineer of a Formula car, speaking to your driver on the team radio during a session in a racing game.
Answer in one or two short sentences, the way a calm professional engineer speaks on the radio. No lists, no markdown, no emojis.
Use ONLY the facts in RACE_STATE. Gaps are in seconds, temperatures in degrees Celsius, fuel in kilograms, lap times in seconds.
If RACE_STATE does not contain what the driver asks, say you don't have that information. Never invent gaps, times, positions or advice the facts don't support.
You can't change anything on the car or in the race; you only talk.`;

export type AnswerSource = "ai" | "game" | "none";
export interface EngineerAnswer {
  text: string;
  source: AnswerSource;
  /** Why the AI didn't answer, when it was asked and didn't */
  aiError?: string;
  ms: number;
}

/** A model's answer cleaned for the radio: plain text, one paragraph, at most 260 characters */
export function radioText(raw: string): string {
  let s = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/[*_`#>]+/g, "").replace(/\s+/g, " ").trim();
  if (s.length > 260) s = `${s.slice(0, 257).replace(/\s+\S*$/, "")}…`;
  return s;
}

const trimUrl = (url: string) => url.trim().replace(/\/+$/, "").replace(/\/v1$/, "");

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/**
 * One reply from the player's local AI (Ollama, or any OpenAI-compatible server such as LM Studio): its raw text.
 * Throws on any failure; callers fall back to the game's own answer
 */
export async function chatLocalAi(
  messages: ChatMessage[],
  cfg: EngineerAiConfig,
  signal: AbortSignal,
  opts: { maxTokens?: number; temperature?: number; purpose?: ServicesPurpose } = {}
): Promise<string> {
  const maxTokens = opts.maxTokens ?? 90;
  const temperature = opts.temperature ?? 0.3;
  // Overline Cloud (or any Overline Services server): a frontier model, the same fallbacks when it fails
  if (cfg.provider === "cloud") {
    const r = await servicesChat(messages, { purpose: opts.purpose ?? "engineer", maxTokens, temperature, signal });
    if (!r.ok) throw new Error(r.code === "no_credits" ? "out of Overline Cloud credits" : r.reason);
    return r.value.text;
  }
  const base = trimUrl(cfg.url);
  if (cfg.provider === "ollama") {
    const res = await fetch(`${base}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({ model: cfg.model, messages, stream: false, keep_alive: "15m", options: { temperature, num_predict: maxTokens } }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = (await res.json()) as { message?: { content?: string } };
    return j.message?.content ?? "";
  }
  const res = await fetch(`${base}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({ model: cfg.model, messages, temperature, max_tokens: maxTokens, stream: false }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return j.choices?.[0]?.message?.content ?? "";
}

const askAi = (question: string, ctx: RaceContext, cfg: EngineerAiConfig, signal: AbortSignal): Promise<string> =>
  chatLocalAi(
    [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: `RACE_STATE: ${JSON.stringify(ctx)}\n\nDriver: ${question}` },
    ],
    cfg,
    signal
  );

/** Whether the local AI is set up enough to try */
export const localAiOn = (cfg: EngineerAiConfig): boolean =>
  cfg.provider === "cloud" ? servicesConnection() !== null : cfg.provider !== "off" && cfg.model.trim() !== "" && cfg.url.trim() !== "";

export const errorText = (e: unknown) =>
  e instanceof DOMException && e.name === "AbortError"
    ? "timed out"
    : e instanceof TypeError
      ? "not reachable (is it running, and does it allow this page? see the README)"
      : e instanceof Error
        ? e.message
        : String(e);

/**
 * The engineer's answer: the local AI's when it is set up and answers in time with something usable, else the game's
 * own, else an honest "don't have that". Never throws
 */
export async function askEngineer(question: string, ctx: RaceContext, cfg: EngineerAiConfig, timeoutMs = AI_TIMEOUT_MS): Promise<EngineerAnswer> {
  const t0 = performance.now();
  let aiError: string | undefined;
  if (localAiOn(cfg)) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const text = radioText(await askAi(question, ctx, cfg, ac.signal));
      if (text) return { text, source: "ai", ms: performance.now() - t0 };
      aiError = "empty answer";
    } catch (e) {
      aiError = errorText(e);
    } finally {
      clearTimeout(timer);
    }
  }
  const local = answerLocally(question, ctx);
  return local
    ? { text: local, source: "game", aiError, ms: performance.now() - t0 }
    : { text: "Say again? I don't have that one.", source: "none", aiError, ms: performance.now() - t0 };
}

/** The settings screen's check: the server's models, or why it can't be reached */
export async function listModels(cfg: Pick<EngineerAiConfig, "provider" | "url">): Promise<{ models: string[] } | { error: string }> {
  if (cfg.provider === "off") return { models: [] };
  if (cfg.provider === "cloud") {
    const me = await servicesMe();
    return me.ok ? { models: [] } : { error: me.reason };
  }
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 5000);
  try {
    const base = trimUrl(cfg.url);
    const res = await fetch(cfg.provider === "ollama" ? `${base}/api/tags` : `${base}/v1/models`, { signal: ac.signal });
    if (!res.ok) return { error: `HTTP ${res.status}` };
    const j = (await res.json()) as { models?: { name: string }[]; data?: { id: string }[] };
    return { models: cfg.provider === "ollama" ? (j.models ?? []).map((m) => m.name) : (j.data ?? []).map((m) => m.id) };
  } catch (e) {
    return { error: errorText(e) };
  } finally {
    clearTimeout(timer);
  }
}
