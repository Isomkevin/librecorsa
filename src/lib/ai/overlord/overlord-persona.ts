/**
 * The Overlord's character: what it says, and how. It is old, theatrical and coldly amused; it speaks in short
 * decrees, calls the player "driver" and its races "trials", owns the rain it sends, and respects being beaten more
 * than it admits. It remembers the trials it set and how they went, and says so. It never mocks the player's person,
 * only their laps, and it is never cruel: menace with a grin.
 *
 * Every line here is built from facts the game measured (the player model, the plan, the race); with a local AI set
 * up, the AI may write the decree instead (overlord-ai.ts), from the same facts and this same character, checked
 * before it is shown. The lines are deterministic for a given seed, so the tests can read them.
 */
import type { OverlordPlan } from "./overlord";
import type { OverlordMemory, PlanRecord, RaceRecorded, Rival } from "./overlord-memory";
import type { CornerBand, PlayerModel } from "./player-model";
import { WRATH_NAMES } from "./overlord-rules";
import type { TimeOfDayId, WeatherPresetId } from "@/lib/sim/weather";

/** For a local AI: who to be */
export const OVERLORD_CHARACTER = `You are the Overlord, the ancient game master of a racing game. You are theatrical, cold and amused, and you speak in short decrees. You call the player "driver" and your races "trials". You own the weather you send. You remember past trials and say so. You respect a driver who beats you, grudgingly. You never insult the person, only their laps, and you are never cruel: menace with a grin. No emoji, no exclamation marks, no stage directions.`;

const BAND: Record<CornerBand, string> = { slow: "the slow corners", medium: "the medium corners", fast: "the fast corners" };
const WEATHER: Record<WeatherPresetId, string> = {
  clear: "a clear sky",
  overcast: "a closed sky",
  light_rain: "rain",
  heavy_rain: "heavy rain",
  drying: "a drying track",
  dynamic: "weather of my choosing",
};
const TIME: Record<TimeOfDayId, string> = {
  dawn: "dawn",
  morning: "morning",
  noon: "noon",
  midday: "midday",
  afternoon: "the afternoon",
  golden_hour: "the last of the light",
  dusk: "dusk",
  night: "the dark",
};

const pct = (x: number) => `${Math.round(x * 100)} percent`;
/** A seeded pick, so a line is the same for the same moment */
const pick = <T,>(xs: readonly T[], seed: number): T => xs[Math.abs(Math.floor(seed)) % xs.length];
const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

export const moodOf = (wrath: number): string => WRATH_NAMES[Math.max(0, Math.min(3, Math.round(wrath)))];

/**
 * The decree: what it says when it sets a trial. Its last trial (if any) first, then the weakness, the ground,
 * the sky, the nemesis
 */
export function decree(
  plan: OverlordPlan,
  model: PlayerModel,
  trackName: string,
  mem: Pick<OverlordMemory, "plans" | "wrath">,
  nemesis: Rival | null
): string {
  const seed = hash(`${plan.trackId}:${mem.plans.length}`);
  const out: string[] = [];
  const last = mem.plans.find((p) => p.outcome);
  if (!last) out.push(pick(["I have seen your laps, driver.", "So. You are the driver whose laps I have been reading.", "I have watched you drive. Now I set the trials."], seed));
  else if (last.outcome!.verdict === "triumph") out.push(pick([`You beat my trial at ${last.trackName}. I noticed.`, `${last.trackName} did not stop you. I have taken that personally.`], seed));
  else if (last.outcome!.verdict === "failure") out.push(pick([`${last.trackName} was too much for you. I will be patient.`, `I remember ${last.trackName}. So do you.`], seed));
  else out.push(pick([`P${last.outcome!.position} at ${last.trackName}. As I foresaw.`, `${last.trackName} went as I expected. Expectation bores me.`], seed));

  const f = plan.focus;
  if (f.kind === "corners") {
    const b = model.bands[f.band];
    if (b) out.push(`You leave ${pct(1 - b.apexScale)} of the car on the table in ${BAND[f.band]}.`);
    const n = plan.counts[f.band];
    out.push(plan.made ? `So I had a circuit built for you, ${trackName}, with ${n} of them. It has no history but yours.` : `${trackName} has ${n} of them${plan.driven ? "" : ", and you have never raced it"}.`);
  } else if (f.kind === "consistency") {
    out.push(`Your fast laps are fast. Your laps are not alike. ${plan.laps} laps of ${trackName} will show me which driver you are.`);
  } else {
    out.push(plan.made ? `You have no weakness I can name, so I had ${trackName} built to find one.` : `You have no weakness I can name. ${trackName} will find one.`);
  }
  if (plan.wrath >= 1 || plan.conditions.weather !== "clear") out.push(`${cap(WEATHER[plan.conditions.weather])} at ${TIME[plan.conditions.timeOfDay]}. My choice.`);
  if (nemesis) out.push(`${nemesis.name ?? nemesis.code} will be there. You have met ${nemesis.battles} times; you came out ahead ${nemesis.won}.`);
  return out.join(" ");
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The moments of a trial the Overlord speaks at */
export type OmenMoment =
  | { kind: "start" }
  | { kind: "weather" }
  | { kind: "marked"; label: string }
  | { kind: "nemesisClose"; name: string }
  | { kind: "cloneClose" }
  | { kind: "passedClone" }
  | { kind: "finalLap" }
  | { kind: "verdict"; recorded: RaceRecorded };

export function omenLine(m: OmenMoment, plan: OverlordPlan, seed = 0): string {
  switch (m.kind) {
    case "start":
      return pick(["The trial begins. I am watching.", "Ground of my choosing. Begin.", "Show me, driver."], seed);
    case "weather":
      return plan.conditions.weather.includes("rain") ? pick(["The rain is mine.", "I brought the rain. Mind it."], seed) : `${cap(TIME[plan.conditions.timeOfDay])}. As I decided.`;
    case "marked":
      return pick([`${m.label}. Marked. Show me you have learned.`, `${m.label}. This is where you bleed time.`, `${m.label}. I am watching this one.`], seed + m.label.length);
    case "nemesisClose":
      return pick([`${m.name} remembers you.`, `${m.name} is close. I put it there.`], seed);
    case "cloneClose":
      return pick(["Your shadow is close. It drives as you did.", "That is you behind the glass. Do better than it."], seed);
    case "passedClone":
      return pick(["You have passed yourself. Interesting.", "Your shadow falls behind. Good."], seed);
    case "finalLap":
      return pick(["One lap remains. Make it count.", "The last lap. I will remember it."], seed);
    case "verdict":
      return verdictLine(m.recorded, seed);
  }
}

export function verdictLine(r: RaceRecorded, seed = 0): string {
  const o = r.plan?.outcome;
  if (!o) return "";
  const mood = r.wrathAfter > r.wrathBefore ? ` My mood darkens: ${moodOf(r.wrathAfter)}.` : r.wrathAfter < r.wrathBefore ? ` I will be gentler. For now.` : "";
  const shadow = o.clonePosition !== undefined ? (o.position < o.clonePosition ? " You beat your own shadow." : " Your shadow beat you.") : "";
  if (o.verdict === "triumph") return pick(["You beat my trial.", "Well driven. I did not expect it.", "You passed my trial, driver."], seed) + shadow + mood;
  if (o.verdict === "failure") return pick(["The trial was too much.", "Not today, driver.", "I asked too much. Or you gave too little."], seed) + shadow + mood;
  return pick([`P${o.position}. As I foresaw.`, `P${o.position}. Neither triumph nor ruin.`], seed) + shadow + mood;
}

/** A line for the card when it has no trial in hand: its mood and what it remembers */
export function standing(mem: Pick<OverlordMemory, "wrath" | "plans">, nemesis: Rival | null): string {
  const raced = mem.plans.filter((p) => p.outcome);
  const parts = [`Its mood: ${moodOf(mem.wrath)}.`];
  if (raced.length) {
    const won = raced.filter((p) => p.outcome!.verdict === "triumph").length;
    parts.push(`${raced.length} trial${raced.length === 1 ? "" : "s"} raced, ${won} beaten.`);
  }
  if (nemesis) parts.push(`Your nemesis: ${nemesis.name ?? nemesis.code}.`);
  return parts.join(" ");
}

/** The trial's last record of a plan, for its history list */
export const historyLine = (p: PlanRecord): string =>
  p.outcome ? `${p.trackName}: P${p.outcome.position} of ${p.outcome.of}, ${p.outcome.verdict === "triumph" ? "beaten" : p.outcome.verdict === "failure" ? "failed" : "as foreseen"}` : `${p.trackName}: not raced`;
