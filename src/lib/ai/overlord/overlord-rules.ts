/**
 * The Overlord's rules of engagement: pure decisions, shared by its worker (the test races) and the game (the race
 * itself), so what it tested is what it sets.
 *
 *  - **Wrath**: its mood, 0 (watchful) to 3 (wrathful). It rises when the player beats a race it set and falls when
 *    the race beat them; it chooses the conditions.
 *  - **Conditions**: calm skies when it is watchful, rain and the dark when it is wrathful; a player whose weakness is
 *    consistency gets the weather one step wetter (rain punishes laps that are not alike).
 *  - **The nemesis**: the AI driver the player has battled most (finished beside, within a couple of seconds). In an
 *    Overlord race the nemesis is always on the grid, a little quicker and harder than usual.
 *  - **A circuit made for the player**: a spec for the circuit generator rich in the player's weakest kind of corner.
 *  - **Marked corners**: the corners of that kind on the chosen circuit, where the omens stand.
 *
 * Every choice is a setting a player could make themselves, inside fixed limits; nothing here touches a race in
 * progress.
 */
import { AI_DRIVERS, AI_RESERVE_DRIVERS, type AiDriverDef } from "@/lib/sim/ai-drivers";
import type { TimeOfDayId, WeatherPresetId } from "@/lib/sim/weather";
import type { TrackSpec } from "@/lib/trackgen/spec";
import type { CornerBand, Weakness } from "./player-model";

export const WRATH_MAX = 3;
export type Wrath = 0 | 1 | 2 | 3;
export const WRATH_NAMES = ["watchful", "displeased", "angered", "wrathful"] as const;

export interface OverlordConditions {
  weather: WeatherPresetId;
  timeOfDay: TimeOfDayId;
}

const WEATHER_BY_LEVEL: WeatherPresetId[] = ["clear", "overcast", "light_rain", "heavy_rain"];
const TIME_BY_WRATH: TimeOfDayId[] = ["midday", "golden_hour", "dusk", "night"];

/** The conditions the Overlord sets at a level of wrath, for a weakness */
export function conditionsFor(wrath: number, weakness: Weakness): OverlordConditions {
  const w = Math.max(0, Math.min(WRATH_MAX, Math.round(wrath)));
  const wet = Math.min(WEATHER_BY_LEVEL.length - 1, w + (weakness.kind === "consistency" ? 1 : 0));
  return { weather: WEATHER_BY_LEVEL[wet], timeOfDay: TIME_BY_WRATH[w] };
}

/** How a finished Overlord race moves its wrath: beaten (the player won, or finished in the top third) it rises */
export type Verdict = "triumph" | "foreseen" | "failure";
export function verdictOf(position: number, of: number): Verdict {
  if (position === 1 || position <= Math.max(1, Math.floor(of / 3))) return "triumph";
  if (position > Math.ceil((of * 2) / 3)) return "failure";
  return "foreseen";
}
export function nextWrath(wrath: number, v: Verdict): Wrath {
  const n = wrath + (v === "triumph" ? 1 : v === "failure" ? -1 : 0);
  return Math.max(0, Math.min(WRATH_MAX, n)) as Wrath;
}

/** A battle: an AI driver who finished next to the player, within this many seconds */
export const BATTLE_GAP_S = 2.5;
export const NEMESIS_MIN_BATTLES = 2;
export const NEMESIS_PACE_BOOST = 0.012;
export const NEMESIS_AGGRESSION = 0.6;

const ALL_DRIVERS = [...AI_DRIVERS, ...AI_RESERVE_DRIVERS];
export const driverByCode = (code: string): AiDriverDef | undefined => ALL_DRIVERS.find((d) => d.code === code);

/**
 * The field with the nemesis in it: kept if already there, else in place of the last AI driver (never the clone),
 * a little quicker and harder than usual. Unknown code or no nemesis: the field as it was
 */
export function withNemesis(drivers: readonly AiDriverDef[], code: string | null): AiDriverDef[] {
  const out = [...drivers];
  if (!code) return out;
  const def = driverByCode(code);
  if (!def) return out;
  const boosted = (d: AiDriverDef): AiDriverDef => ({
    ...d,
    pace: d.pace + NEMESIS_PACE_BOOST,
    aggression: Math.max(d.aggression ?? 0, NEMESIS_AGGRESSION),
  });
  const at = out.findIndex((d) => d.code === code);
  if (at >= 0) {
    out[at] = boosted(out[at]);
    return out;
  }
  for (let i = out.length - 1; i >= 0; i--) {
    if (out[i].code === "CLN" || out[i].cloneLaps || out[i].clonePlayer) continue;
    out[i] = boosted(def);
    return out;
  }
  return out;
}

const CHARACTER_BY_BAND: Record<CornerBand, TrackSpec["character"]> = { slow: "technical", medium: "balanced", fast: "fast" };

/** The spec of a circuit made for a weakness: the generator's character and corner count that breed that corner */
export function madeSpecFor(weakness: Weakness, seed: string): Omit<TrackSpec, "name"> {
  const base = { seed, widthM: 12, elevationM: 14, direction: "clockwise" as const };
  if (weakness.kind === "corners") {
    const band = weakness.band;
    return {
      ...base,
      character: CHARACTER_BY_BAND[band],
      corners: band === "slow" ? 15 : band === "medium" ? 12 : 9,
      lengthM: band === "fast" ? 4200 : 3300,
      direction: band === "slow" ? "anticlockwise" : "clockwise",
    };
  }
  // consistency (or no clear weakness): a long, busy lap that asks for the same lap again and again
  return { ...base, character: "flowing", corners: 14, lengthM: 4000 };
}

/** The Overlord's own name for a circuit it made */
export const MADE_LAYOUT = "Made by the Overlord";
