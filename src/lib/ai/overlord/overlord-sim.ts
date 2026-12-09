/**
 * Overline's Overlord, part two: the test track. Headless and deterministic, it studies circuits and races the
 * player's clone on them before the player drives there.
 *
 * Every function here switches the active circuit (`setActiveTrack`), so it runs only where that is the whole
 * world: the Overlord's own worker (overlord.worker.ts) or a Node script, never the page's main thread.
 */
import { cornerFeatures } from "@/lib/ai/clone/corner-net";
import { setActiveTrack, getActiveTrackData, type RawTrackJson, type BuiltTrackData } from "@/lib/track-data";
import { createVehicleSim, isVehicleModelId } from "@/lib/cars/vehicle-models";
import type { VehicleModelId } from "@/types/f1";
import { AiOpponentField } from "@/lib/sim/ai-opponents";
import { aiDriversFor, type AiDriverDef } from "@/lib/sim/ai-drivers";
import { cornerSections, decelEnvelope, inSection, type TrackSection } from "@/lib/sim/ai-tuning";
import { TrackEnvironment } from "@/lib/sim/track-environment";
import { DEFAULT_SESSION_CONDITIONS, type SessionConditions } from "@/lib/sim/weather";
import { fitClone } from "@/lib/ai/clone/clone-fit";
import { traceOf, type CloneLap } from "@/lib/ai/clone/clone-laps";
import { LAP_SAMPLE_FIELDS, type LapRecording } from "@/lib/sim/lap-types";
import { withNemesis } from "./overlord-rules";
import { bandCounts, sectionApexSpeeds, type CornerBand, type FittedCircuit, type PlayerModel } from "./player-model";

/** The physics step of the test races: the clone experiment's, coarser than the game's and plenty for lap times */
const DT = 1 / 120;

export interface CircuitStudy {
  trackId: string;
  lengthM: number;
  sections: TrackSection[];
  counts: Record<CornerBand, number>;
  /** Each corner: its label, the car's limit speed at its apex (m/s) and where that apex is (m from the line) */
  apexes: { label: string; vApex: number; apexM: number }[];
}

/** The weather and time of day a solo lap or a test race runs in (the Overlord's choice; default: clear midday) */
export type RaceConditions = Partial<Pick<SessionConditions, "weather" | "timeOfDay">>;
const conditionsOf = (cond?: RaceConditions): SessionConditions => ({ ...DEFAULT_SESSION_CONDITIONS, ...(cond ?? {}) });

interface Loaded {
  track: BuiltTrackData;
  vehicle: VehicleModelId;
  study: CircuitStudy;
  base: ArrayLike<number>;
}

/** Makes a circuit the active one and reads its corners against the car's limit. Null for a car or circuit it can't */
export function loadCircuit(trackId: string, raw: RawTrackJson, vehicle: string): Loaded | null {
  if (!isVehicleModelId(vehicle)) return null;
  if ((raw.metadata as { pointToPoint?: unknown }).pointToPoint) return null;
  setActiveTrack(trackId, raw);
  const track = getActiveTrackData(1200);
  const sim = createVehicleSim(vehicle, track, null);
  const base = sim.aiBaseSpeedProfile?.();
  if (!base || !base.length) return null;
  const sections = cornerSections(track);
  if (sections.length < 3) return null;
  const L = track.totalLengthM;
  const n = base.length;
  const apexes = sections.map((sec) => {
    let iMin = -1;
    for (let i = 0; i < n; i++) if (inSection(((i + 0.5) * L) / n, sec.fromM, sec.toM, L) && (iMin < 0 || base[i] < base[iMin])) iMin = i;
    return { label: sec.label, vApex: iMin >= 0 ? base[iMin] : NaN, apexM: iMin >= 0 ? ((iMin + 0.5) * L) / n : sec.fromM };
  });
  return { track, vehicle, base, study: { trackId, lengthM: L, sections, counts: bandCounts(sections, base, L), apexes } };
}

/** A player's clone on a circuit they have laps of: the fit the field itself would make, with its corners' apex speeds */
export function fitCircuit(c: Loaded, laps: readonly CloneLap[]): FittedCircuit | null {
  const L = c.track.totalLengthM;
  const profile = fitClone(laps, c.study.sections, L, c.base, decelEnvelope(c.base, L));
  if (!profile) return null;
  return { trackId: c.study.trackId, vehicle: c.vehicle, profile, apexSpeeds: sectionApexSpeeds(c.study.sections, c.base, L), features: cornerFeatures(c.study.sections, c.base, L) };
}

/** One car alone for `laps` laps from a standing start: its flying laps' mean time (ms), or null if it never got one */
export function soloLapMs(c: Loaded, driver: AiDriverDef, skill: number, laps = 2, seed = 7, cond?: RaceConditions): number | null {
  const env = new TrackEnvironment(c.track, conditionsOf(cond));
  const field = new AiOpponentField(c.track, createVehicleSim(c.vehicle, c.track, null), [driver], env, {
    skill,
    seed,
    learning: false,
    spectate: true,
    trackId: c.study.trackId,
    damage: "off",
  });
  field.raceLaps = laps;
  field.startRace(true);
  const sim = field.sims()[0];
  const L = c.track.totalLengthM;
  let lastS = sim.sMeters;
  let crossings = 0;
  let lapStart = 0;
  let t = 0;
  const times: number[] = [];
  while (field.phase !== "finished" && t < 60 + laps * 300) {
    env.update(DT, field.sims());
    field.update(DT);
    t += DT;
    const s = sim.sMeters;
    if (s < lastS - L / 2) {
      if (crossings > 0) times.push((t - lapStart) * 1000);
      crossings++;
      lapStart = t;
    }
    lastS = s;
  }
  return times.length ? times.reduce((a, b) => a + b, 0) / times.length : null;
}

/** The clone of the player the Overlord races: by their own laps here when it has enough, else by the player model */
export const cloneDriverOf = (model: PlayerModel, laps?: readonly CloneLap[]): AiDriverDef => ({
  code: "CLN",
  name: "Your clone",
  teamColorHex: "#ccff00",
  pace: 1,
  ...(laps?.length ? { cloneLaps: [...laps] } : {}),
  clonePlayer: model,
});

/** The field's typical driver: the median pace of the AI drivers who would race */
export function medianAiDriver(opponents: number): AiDriverDef {
  const ds = [...aiDriversFor(opponents)].sort((a, b) => a.pace - b.pace);
  return { ...ds[ds.length >> 1], aggression: 0, consistencyBias: 0 };
}

export const SKILL_PROBES = [35, 85] as const;

/**
 * The AI skill at which the field's typical driver laps as fast as the player's clone (`edge` > 0: a little faster),
 * from the typical driver's laps at two skills, in a straight line between and beyond them. Null if a lap failed
 */
export function matchSkill(c: Loaded, cloneMs: number, opponents: number, edge = 0, cond?: RaceConditions): { skill: number; aiMsAt: Record<number, number> } | null {
  const driver = medianAiDriver(opponents);
  const [lo, hi] = SKILL_PROBES;
  const a = soloLapMs(c, driver, lo, 2, 7, cond);
  const b = soloLapMs(c, driver, hi, 2, 7, cond);
  if (a === null || b === null || !(a > b)) return null;
  const want = cloneMs * (1 - edge);
  const skill = lo + ((a - want) / (a - b)) * (hi - lo);
  return { skill: Math.round(Math.min(100, Math.max(0, skill))), aiMsAt: { [lo]: Math.round(a), [hi]: Math.round(b) } };
}

export interface TestRaceResult {
  skill: number;
  laps: number;
  /** The clone's finishing place and the field's size (the clone counted) */
  position: number;
  of: number;
  /** Seconds behind the winner (0 when the clone won), ahead of second when it won (negative) */
  gapS: number;
  cloneBestLapMs: number | null;
  winnerCode: string;
  start: "back" | "front";
}

/**
 * A race of the clone against the field, lined up in qualifying order as the real race is, with the clone at the back
 * (where a player starts by default) or at the front
 */
export function testRace(
  c: Loaded,
  clone: AiDriverDef,
  opponents: number,
  skill: number,
  laps: number,
  seed = 11,
  start: "back" | "front" = "back",
  cond?: RaceConditions,
  nemesis: string | null = null
): TestRaceResult | null {
  // the field the race will have: the nemesis in it (overlord-rules.ts), the clone where the player would be
  const drivers = [...withNemesis(aiDriversFor(opponents), nemesis), clone];
  const env = new TrackEnvironment(c.track, conditionsOf(cond));
  const field = new AiOpponentField(c.track, createVehicleSim(c.vehicle, c.track, null), drivers, env, {
    skill,
    seed,
    learning: false,
    spectate: true,
    trackId: c.study.trackId,
    damage: "off",
    // the field in qualifying order, as the real race lines it up, with the clone where the player starts
    gridOrder: "qualifying",
    gridPin: { code: clone.code, slot: start === "front" ? "first" : "last" },
  });
  field.raceLaps = laps;
  field.startRace(true);
  let t = 0;
  const limit = 90 + laps * 360;
  while (field.phase !== "finished" && t < limit) {
    env.update(DT, field.sims());
    field.update(DT);
    t += DT;
    // Once the clone is home its place is settled (when it won, once second is home too, for the margin)
    if (t % 1 < DT) {
      const cars = field.report().cars;
      const me = cars.find((x) => x.code === "CLN");
      if (me?.finishTimeS != null && (me.position > 1 || cars.some((x) => x.code !== "CLN" && x.finishTimeS != null))) break;
    }
  }
  const rep = field.report();
  const me = rep.cars.find((x) => x.code === "CLN");
  if (!me) return null;
  const ordered = [...rep.cars].sort((a, b) => a.position - b.position);
  const winner = ordered[0];
  const second = ordered[1];
  const finish = (x: (typeof ordered)[number]) => x.finishTimeS ?? null;
  let gapS = 0;
  if (me.position === 1) gapS = second && finish(second) !== null && finish(me) !== null ? -(finish(second)! - finish(me)!) : 0;
  else if (finish(me) !== null && finish(winner) !== null) gapS = finish(me)! - finish(winner)!;
  else gapS = NaN;
  return {
    skill,
    laps,
    position: me.position,
    of: rep.cars.length,
    gapS: Math.round(gapS * 10) / 10,
    cloneBestLapMs: me.bestLapMs ?? null,
    winnerCode: winner.code,
    start,
  };
}

/**
 * A car's laps alone, recorded as the game records a player's (clone-laps.ts): for experiments and checks, a driver
 * standing in for a player. Its flying laps only (the first lap starts from the grid)
 */
export function recordLaps(c: Loaded, driver: AiDriverDef, skill: number, laps: number, seed = 7): CloneLap[] {
  const env = new TrackEnvironment(c.track, { ...DEFAULT_SESSION_CONDITIONS });
  const field = new AiOpponentField(c.track, createVehicleSim(c.vehicle, c.track, null), [driver], env, {
    skill,
    seed,
    learning: false,
    spectate: true,
    trackId: c.study.trackId,
    damage: "off",
  });
  field.raceLaps = laps + 1;
  field.startRace(true);
  const sim = field.sims()[0];
  const stride = LAP_SAMPLE_FIELDS.length;
  const iS = LAP_SAMPLE_FIELDS.indexOf("s");
  const iV = LAP_SAMPLE_FIELDS.indexOf("speedKmh");
  const iB = LAP_SAMPLE_FIELDS.indexOf("brake");
  const iX = LAP_SAMPLE_FIELDS.indexOf("x");
  const iZ = LAP_SAMPLE_FIELDS.indexOf("z");
  const L = c.track.totalLengthM;
  let data: number[] = [];
  let lastS = sim.sMeters;
  let crossings = 0;
  let lapStart = 0;
  let t = 0;
  const out: CloneLap[] = [];
  while (field.phase !== "finished" && t < 60 + (laps + 1) * 300) {
    env.update(DT, field.sims());
    field.update(DT);
    t += DT;
    const s = sim.sMeters;
    if (s < lastS - L / 2) {
      if (crossings > 0) {
        const rec = { trackId: c.study.trackId, vehicle: c.vehicle, lapTimeMs: (t - lapStart) * 1000, recordedAt: 0, trackLengthM: L, data } as unknown as LapRecording;
        const lap = traceOf(rec, true, (x, z, s) => c.track.projectWorldToTrack(x, z, s).lateralOffset);
        if (lap) out.push(lap);
      }
      crossings++;
      lapStart = t;
      data = [];
    }
    lastS = s;
    if (crossings > 0) {
      const row = new Array<number>(stride).fill(0);
      row[iS] = s;
      row[iV] = sim.telemetry.speedKmh;
      row[iB] = sim.telemetry.brake;
      row[iX] = sim.worldPosition.x;
      row[iZ] = sim.worldPosition.z;
      for (const v of row) data.push(v);
    }
  }
  return out;
}
