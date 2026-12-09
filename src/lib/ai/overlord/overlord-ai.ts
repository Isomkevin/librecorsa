/**
 * The Overlord's voice and, when the player has a local AI set up (the race engineer's: Settings > Audio > Race
 * engineer AI), its choice. The AI is shown the player model and the tested shortlist and asked to pick one circuit
 * and a race length, with a line on why. What it says is checked (`checkChoice`): only a shortlisted circuit and an
 * offered length stand; anything else falls back to the game's own pick. No AI, a slow one or nonsense: the game picks
 * and writes the brief itself. The AI shapes the race; it never reaches into one.
 */
import { chatLocalAi, errorText, localAiOn, type EngineerAiConfig } from "@/lib/ai/engineer-radio";
import { checkChoice, OVERLORD_LIMITS, type OverlordPlan, type OverlordStudy, type PlanChoice } from "./overlord";
import type { CornerBand, PlayerModel, Weakness } from "./player-model";
import { OVERLORD_CHARACTER, historyLine, moodOf } from "./overlord-persona";
import type { PlanRecord, Rival } from "./overlord-memory";

export const OVERLORD_AI_TIMEOUT_MS = 20_000;

const BAND_WORDS: Record<CornerBand, string> = { slow: "slow corners", medium: "medium-speed corners", fast: "fast corners" };
const pct = (x: number) => `${Math.round(x * 100)} %`;

/** The weakness in a sentence */
export function weaknessText(w: Weakness, m: PlayerModel): string {
  if (w.kind === "corners") {
    const b = m.bands[w.band]!;
    return `You lose most in ${BAND_WORDS[w.band]}: you take them at ${pct(b.apexScale)} of the car's limit, against ${pct(bestOther(m, w.band))} in your best kind.`;
  }
  if (w.kind === "consistency") return `Your corners are quick, but no two laps alike (consistency ${pct(w.consistency)}).`;
  return "No kind of corner stands out as a weakness: you are even all round.";
}

function bestOther(m: PlayerModel, band: CornerBand): number {
  return Math.max(...(["slow", "medium", "fast"] as const).filter((b) => b !== band).map((b) => m.bands[b]?.apexScale ?? 0));
}

const SYSTEM = `${OVERLORD_CHARACTER}
You choose the driver's next trial from a shortlist the game has already tested, and you announce it.
Answer with JSON only: {"track": "<one id from SHORTLIST>", "laps": <one of ${OVERLORD_LIMITS.laps.join(", ")}>, "decree": "<what you say to the driver, under 60 words, in character>"}.
Use ONLY the facts given: the driver's weakness, the shortlist, your mood, the sky you chose, the nemesis and past trials. Aim the trial at the weakness. Do not invent circuits, numbers or results.`;

/** Asks the local AI to choose. Null (with the reason) when it is off, fails or answers something unusable */
export async function aiChoice(
  s: OverlordStudy,
  cfg: EngineerAiConfig,
  ctx: { names?: Record<string, string>; nemesis?: Rival | null; past?: readonly PlanRecord[] } = {}
): Promise<{ choice: PlanChoice; why: string } | { error: string } | null> {
  if (!localAiOn(cfg) || s.shortlist.length === 0) return null;
  const facts = {
    DRIVER: { weakness: weaknessText(s.weakness, s.model), bands: s.model.bands, consistency: s.model.consistency },
    SHORTLIST: s.shortlist.map((c) => ({
      id: c.trackId,
      name: c.name ?? ctx.names?.[c.trackId] ?? c.trackId,
      madeByYouForThisDriver: Boolean(c.made),
      lengthM: c.lengthM,
      corners: c.counts,
      alreadyDriven: c.driven,
      fieldLevelToMatchDriver: c.skill,
    })),
    YOU: { mood: moodOf(s.wrath), sky: s.conditions },
    NEMESIS: ctx.nemesis ? { name: ctx.nemesis.name ?? ctx.nemesis.code, battles: ctx.nemesis.battles, driverAhead: ctx.nemesis.won } : null,
    PAST_TRIALS: (ctx.past ?? []).slice(0, 3).map(historyLine),
  };
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), OVERLORD_AI_TIMEOUT_MS);
  try {
    const raw = await chatLocalAi(
      [
        { role: "system", content: SYSTEM },
        { role: "user", content: JSON.stringify(facts) },
      ],
      cfg,
      ac.signal,
      { maxTokens: 220, temperature: 0.6, purpose: "overlord" }
    );
    const json = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").match(/\{[\s\S]*\}/)?.[0];
    if (!json) return { error: "no JSON in the answer" };
    const said = JSON.parse(json) as { track?: unknown; laps?: unknown; decree?: unknown; why?: unknown };
    const onList = s.shortlist.some((c) => c.trackId === said.track);
    if (!onList) return { error: `chose a circuit off the shortlist (${String(said.track)})` };
    const choice = checkChoice(s, { trackId: String(said.track), laps: Number(said.laps) });
    if (!choice) return null;
    const line = typeof said.decree === "string" ? said.decree : typeof said.why === "string" ? said.why : "";
    const why = line.replace(/\s+/g, " ").replace(/^["'“]|["'”]$/g, "").trim().slice(0, 400);
    return { choice, why };
  } catch (e) {
    return { error: errorText(e) };
  } finally {
    clearTimeout(timer);
  }
}

const fmtLap = (ms: number) => `${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(1).padStart(4, "0")}`;

/** The plan in the game's own words: why this race, and what the test race showed */
export function planBrief(p: OverlordPlan, s: OverlordStudy, trackName: string): string[] {
  const out: string[] = [weaknessText(s.weakness, s.model)];
  const total = p.counts.slow + p.counts.medium + p.counts.fast;
  if (p.focus.kind === "corners") out.push(`${trackName} has ${p.counts[p.focus.band]} ${BAND_WORDS[p.focus.band]} in ${total}${p.driven ? "" : ", and you have not raced it yet"}.`);
  else if (p.focus.kind === "consistency") out.push(`${trackName}: ${total} corners a lap over ${p.laps} laps. The race goes to whoever repeats.`);
  else out.push(`${trackName}${p.driven ? "" : ", a circuit you have not raced yet"}: ${total} corners a lap.`);
  const t = p.test;
  if (t) {
    const where = t.start === "front" ? "from the front" : "from the back";
    const res =
      t.position === 1
        ? `won${Number.isFinite(t.gapS) && t.gapS < 0 ? ` by ${Math.abs(t.gapS).toFixed(1)} s` : ""}`
        : `finished P${t.position} of ${t.of}${Number.isFinite(t.gapS) ? `, ${t.gapS.toFixed(1)} s behind the winner` : ""}`;
    const sky = p.conditions.weather === "clear" ? "" : `, in ${p.conditions.weather.replace("_", " ")}`;
    const nem = p.nemesis ? `, ${p.nemesis} on the grid` : "";
    out.push(`Tested: your clone started ${where} in a ${t.laps}-lap race against AI at level ${p.aiSkill}${sky}${nem}, and ${res}${t.cloneBestLapMs ? ` (best lap ${fmtLap(t.cloneBestLapMs)})` : ""}.`);
    if (p.tests.length > 1) out.push(`It took ${p.tests.length} test races to set the field.`);
  }
  if (p.grid === "front") out.push("Even the slowest field is quicker than you here, so you start from the front.");
  if (p.marked.length) out.push(`Omens will mark ${p.marked.map((m) => m.label).join(", ")}.`);
  return out;
}
