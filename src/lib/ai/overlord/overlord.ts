/**
 * Overline's Overlord: an AI game master that builds the player's next race around where they lose time, and tests it
 * against their clone before they drive it.
 *
 *  1. **Study the player.** Every circuit and car the player has three clean laps of gives a clone (ai/clone); pooled
 *     by the kind of corner, they become the player model (player-model.ts), and its weakest kind of corner (or their
 *     consistency) is the race's focus.
 *  2. **Pick circuits.** Each circuit the game has is read against the player's car: how many of its corners are the
 *     focus kind. The richest few, a circuit the player has not driven counting a little extra, go forward.
 *  3. **Calibrate.** On each, the player's clone (by their own laps there, else carried over from the model) laps
 *     alone, and so does the field's typical driver at two AI levels: the level where they match is the field's.
 *  4. **Choose.** One of them is chosen: by the game, or by the player's local AI (overlord-ai.ts) among the checked
 *     options. Either way the choice only picks from what was tested and is checked against fixed limits.
 *  5. **Test.** The clone races the field there from the back. Won easily: the field is raised; at the back: lowered;
 *     at most twice more. The plan says what came of it.
 *
 * The plan is only settings a player could choose themselves (circuit, laps, field size, AI level): the Overlord
 * shapes the race and never touches the race itself. Steps 1 to 5 run in a worker (overlord.worker.ts); this module
 * is the part that does not care where it runs.
 */
import type { RawTrackJson } from "@/lib/track-data";
import type { CloneLap } from "@/lib/ai/clone/clone-laps";
import { CLONE_MIN_LAPS } from "@/lib/ai/clone/clone-laps";
import { buildPlayerModel, weaknessOf, type CornerBand, type FittedCircuit, type PlayerModel, type Weakness } from "./player-model";
import { cloneDriverOf, fitCircuit, loadCircuit, matchSkill, soloLapMs, testRace, type CircuitStudy, type TestRaceResult } from "./overlord-sim";
import { bandOf } from "./player-model";
import { conditionsFor, madeSpecFor, type OverlordConditions } from "./overlord-rules";
import { generateTrack } from "@/lib/trackgen/generate";
import type { TrackSpec } from "@/lib/trackgen/spec";

export const OVERLORD_LIMITS = {
  laps: [3, 5, 8, 10] as const,
  skill: [0, 100] as const,
  /** Field of the test race at most (a bigger field costs the test minutes; the real race keeps the player's) */
  testOpponents: 7,
  /** Circuits calibrated (each costs three solo runs) */
  shortlist: 3,
  /** Test races at most (the first and two adjustments) */
  testRaces: 3,
  testLaps: 3,
  /** Field level steps after a test race that went too well or too badly */
  skillStep: 8,
} as const;

/** A corner of the player's weakest kind on a circuit: where an omen stands */
export interface MarkedCorner {
  label: string;
  apexM: number;
}

export interface OverlordCandidate {
  trackId: string;
  /** A circuit the Overlord had made: its generator spec (the game builds the same circuit from it) and its name */
  made?: Omit<TrackSpec, "name">;
  name?: string;
  marked: MarkedCorner[];
  lengthM: number;
  counts: Record<CornerBand, number>;
  /** The player has laps here (their own clone drives it) */
  driven: boolean;
  score: number;
  /** After calibration */
  cloneLapMs?: number;
  skill?: number;
}

export interface OverlordStudy {
  model: PlayerModel;
  weakness: Weakness;
  /** Its mood when it studied, the conditions that mood sets, and the nemesis it will put on the grid */
  wrath: number;
  conditions: OverlordConditions;
  nemesis: string | null;
  /** Shortlist, calibrated, best first; empty when no circuit could be calibrated */
  shortlist: OverlordCandidate[];
  /** Circuits read and why some were not (for the report) */
  read: number;
  skipped: string[];
}

export interface OverlordPlan {
  trackId: string;
  laps: number;
  opponents: number;
  aiSkill: number;
  /** Where the player starts: the back, or the front when even the slowest field is quicker than them */
  grid: "back" | "front";
  focus: Weakness;
  counts: Record<CornerBand, number>;
  driven: boolean;
  conditions: OverlordConditions;
  nemesis: string | null;
  wrath: number;
  marked: MarkedCorner[];
  made?: Omit<TrackSpec, "name">;
  name?: string;
  test: TestRaceResult | null;
  /** Every test race run, in order */
  tests: TestRaceResult[];
  chosenBy: "ai" | "game";
}

export type Progress = (stage: string) => void;
export type LoadTrack = (trackId: string) => Promise<RawTrackJson | null>;

const keyParts = (k: string) => {
  const i = k.lastIndexOf("|");
  return { trackId: k.slice(0, i), vehicle: k.slice(i + 1) };
};

const cleanLaps = (laps: readonly CloneLap[]) => laps.filter((l) => l.valid).length;

/** Score of a circuit for the focus: the share of its corners of the weak kind, with a little for a new circuit */
export function circuitScore(w: Weakness, s: Pick<CircuitStudy, "counts" | "lengthM">, driven: boolean): number {
  const total = s.counts.slow + s.counts.medium + s.counts.fast;
  if (!total) return -1;
  const novelty = driven ? 0 : 0.08;
  if (w.kind === "corners") return s.counts[w.band] / total + novelty;
  // consistency (or no clear weakness): a busy lap, corners per kilometre, tested over more laps
  return Math.min(1, total / (s.lengthM / 1000) / 6) + novelty;
}

export interface StudyInput {
  vehicle: string;
  opponents: number;
  laps: Record<string, CloneLap[]>;
  circuits: readonly string[];
  /** Its mood (overlord-rules.ts), the player's nemesis, and a seed when it should have a circuit made */
  wrath?: number;
  nemesis?: string | null;
  madeSeed?: string | null;
}

/** The track data of a circuit the Overlord made: built again from its spec, the same every time */
export const madeTrackData = (spec: Omit<TrackSpec, "name">): RawTrackJson => generateTrack(spec).data as unknown as RawTrackJson;

/** The corners of the focus kind on a circuit, in lap order */
export function markedCorners(w: Weakness, st: Pick<CircuitStudy, "apexes">): MarkedCorner[] {
  if (w.kind !== "corners") return [];
  return st.apexes.filter((a) => a.vApex > 0 && bandOf(a.vApex) === w.band).map((a) => ({ label: a.label, apexM: Math.round(a.apexM) }));
}

/** Steps 1 to 3: the player model, its focus, and the shortlist calibrated. Null with no laps to learn from */
export async function study(
  input: StudyInput,
  load: LoadTrack,
  progress: Progress
): Promise<OverlordStudy | null> {
  const skipped: string[] = [];
  const raws = new Map<string, RawTrackJson | null>();
  const raw = async (id: string) => {
    if (!raws.has(id)) raws.set(id, await load(id).catch(() => null));
    return raws.get(id) ?? null;
  };
  // 1. the player
  progress("Studying your laps");
  const fits: FittedCircuit[] = [];
  for (const [key, laps] of Object.entries(input.laps)) {
    if (cleanLaps(laps) < CLONE_MIN_LAPS) continue;
    const { trackId, vehicle } = keyParts(key);
    const r = await raw(trackId);
    const c = r ? loadCircuit(trackId, r, vehicle) : null;
    const fit = c ? fitCircuit(c, laps) : null;
    if (fit) fits.push(fit);
    else skipped.push(`${trackId}: laps not readable here`);
  }
  const model = buildPlayerModel(fits);
  if (!model) return null;
  const weakness = weaknessOf(model);
  const wrath = Math.max(0, Math.min(3, Math.round(input.wrath ?? 0)));
  const conditions = conditionsFor(wrath, weakness);
  const nemesis = input.nemesis ?? null;
  // 2. the circuits, and one made to order for the weakness (first in line: the Overlord's own work)
  const lapsHere = (trackId: string) => input.laps[`${trackId}|${input.vehicle}`] ?? [];
  const all: OverlordCandidate[] = [];
  let madeFirst: OverlordCandidate | null = null;
  if (input.madeSeed) {
    progress("Having a circuit made for you");
    try {
      const spec = madeSpecFor(weakness, input.madeSeed);
      const g = generateTrack(spec);
      raws.set(g.id, g.data as unknown as RawTrackJson);
      const c = loadCircuit(g.id, g.data as unknown as RawTrackJson, input.vehicle);
      if (c) {
        madeFirst = {
          trackId: g.id,
          made: spec,
          name: g.name,
          lengthM: Math.round(c.study.lengthM),
          counts: c.study.counts,
          driven: false,
          marked: markedCorners(weakness, c.study),
          score: circuitScore(weakness, c.study, false),
        };
      }
    } catch (e) {
      skipped.push(`made circuit: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  progress("Reading the circuits");
  for (const id of input.circuits) {
    const r = await raw(id);
    const c = r ? loadCircuit(id, r, input.vehicle) : null;
    if (!c) {
      skipped.push(`${id}: not available`);
      continue;
    }
    const driven = cleanLaps(lapsHere(id)) >= CLONE_MIN_LAPS;
    all.push({
      trackId: id,
      lengthM: Math.round(c.study.lengthM),
      counts: c.study.counts,
      driven,
      marked: markedCorners(weakness, c.study),
      score: circuitScore(weakness, c.study, driven),
    });
  }
  all.sort((a, b) => b.score - a.score || a.lengthM - b.lengthM);
  if (madeFirst) all.unshift(madeFirst);
  // 3. calibration of the best few (the next one along stands in for one that fails)
  const shortlist: OverlordCandidate[] = [];
  const opponents = Math.min(input.opponents, OVERLORD_LIMITS.testOpponents);
  for (const cand of all) {
    if (shortlist.length >= OVERLORD_LIMITS.shortlist) break;
    progress(`Timing your clone on ${cand.trackId}`);
    const c = loadCircuit(cand.trackId, (await raw(cand.trackId))!, input.vehicle);
    if (!c) continue;
    const clone = cloneDriverOf(model, cand.driven ? lapsHere(cand.trackId) : undefined);
    const cloneMs = soloLapMs(c, clone, 50, 2, 7, conditions);
    if (cloneMs === null) {
      skipped.push(`${cand.trackId}: the clone did not complete a lap`);
      continue;
    }
    progress(`Matching the field to you on ${cand.trackId}`);
    const m = matchSkill(c, cloneMs, opponents, 0, conditions);
    if (!m) {
      skipped.push(`${cand.trackId}: the field could not be timed`);
      continue;
    }
    shortlist.push({ ...cand, cloneLapMs: Math.round(cloneMs), skill: m.skill });
  }
  return { model, weakness, wrath, conditions, nemesis, shortlist, read: all.length, skipped };
}

/** What the player (or their AI) may ask of the plan, checked: a shortlisted circuit, an offered race length */
export interface PlanChoice {
  trackId: string;
  laps: number;
}

/** A choice made safe: a circuit off the shortlist becomes the first, a length off the list the nearest offered */
export function checkChoice(s: OverlordStudy, c: Partial<PlanChoice> | null): PlanChoice | null {
  const first = s.shortlist[0];
  if (!first) return null;
  const pick = s.shortlist.find((x) => x.trackId === c?.trackId) ?? first;
  const want = typeof c?.laps === "number" && Number.isFinite(c.laps) ? c.laps : defaultLaps(s.weakness);
  const laps = [...OVERLORD_LIMITS.laps].sort((a, b) => Math.abs(a - want) - Math.abs(b - want))[0];
  return { trackId: pick.trackId, laps };
}

export const defaultLaps = (w: Weakness): number => (w.kind === "consistency" ? 8 : 5);

/** Steps 5: the clone races the chosen circuit; the field is moved until the race is close, at most twice */
export async function test(
  s: OverlordStudy,
  choice: PlanChoice,
  input: { vehicle: string; opponents: number; laps: Record<string, CloneLap[]> },
  load: LoadTrack,
  progress: Progress,
  chosenBy: "ai" | "game"
): Promise<OverlordPlan | null> {
  const cand = s.shortlist.find((x) => x.trackId === choice.trackId);
  if (!cand || cand.skill === undefined) return null;
  const r = cand.made ? madeTrackData(cand.made) : await load(cand.trackId).catch(() => null);
  const c = r ? loadCircuit(cand.trackId, r, input.vehicle) : null;
  const plan: OverlordPlan = {
    trackId: cand.trackId,
    laps: choice.laps,
    opponents: input.opponents,
    aiSkill: cand.skill,
    grid: "back",
    focus: s.weakness,
    counts: cand.counts,
    driven: cand.driven,
    conditions: s.conditions,
    nemesis: s.nemesis,
    wrath: s.wrath,
    marked: cand.marked,
    ...(cand.made ? { made: cand.made, name: cand.name } : {}),
    test: null,
    tests: [],
    chosenBy,
  };
  if (!c) return plan;
  const clone = cloneDriverOf(s.model, cand.driven ? (input.laps[`${cand.trackId}|${input.vehicle}`] ?? []) : undefined);
  const opponents = Math.min(input.opponents, OVERLORD_LIMITS.testOpponents);
  let skill = cand.skill;
  let step: number = OVERLORD_LIMITS.skillStep;
  let last: -1 | 0 | 1 = 0;
  for (let i = 0; i < OVERLORD_LIMITS.testRaces; i++) {
    progress(i === 0 ? `Racing your clone on ${cand.trackId}` : `Racing your clone again: field at ${skill}, from the ${plan.grid}`);
    const res = testRace(c, clone, opponents, skill, OVERLORD_LIMITS.testLaps, 11 + i, plan.grid, s.conditions, s.nemesis);
    if (!res) break;
    plan.tests.push(res);
    plan.test = res;
    plan.aiSkill = skill;
    const verdict = judge(res);
    if (verdict === 0) break;
    // Too hard even at the slowest field: a head start instead (once)
    if (verdict < 0 && skill === 0) {
      if (plan.grid === "front") break;
      plan.grid = "front";
      progress("Even the slowest field is quicker: trying you from the front");
      continue;
    }
    // overshot the last time: back by half as much
    if (last !== 0 && verdict !== last) step = Math.max(2, Math.round(step / 2));
    last = verdict;
    const next = Math.min(100, Math.max(0, skill + verdict * step));
    if (next === skill) break;
    skill = next;
  }
  return plan;
}

/**
 * A test race's verdict: +1 the field is too easy (the clone won by over a second), -1 too hard (it finished in the
 * last third), 0 a race worth driving
 */
export function judge(r: TestRaceResult): -1 | 0 | 1 {
  if (r.position === 1 && (!Number.isFinite(r.gapS) || r.gapS < -1)) return 1;
  if (r.position > Math.ceil((r.of * 2) / 3)) return -1;
  return 0;
}
