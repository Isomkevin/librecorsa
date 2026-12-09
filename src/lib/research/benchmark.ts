/**
 * Overline's time-trial benchmark, version 1: the same car on six circuits, two of them shipped with the game and
 * four that only exist here, generated from fixed seeds, so an agent trained on the game's circuits is measured on
 * circuits it never saw. Everything is deterministic: the same agent scores the same, on any machine.
 *
 * Score: for each circuit, the agent's lap time divided by the game's own AI driver's lap time on the same physics
 * (1.0 = matches it, below 1 = quicker). A lap that leaves the track limits, or no lap at all, counts as 2.0. The
 * benchmark's score is the mean over the circuits. Lower is better.
 */
import { generateTrack } from "@/lib/trackgen/generate";
import type { TrackSpec } from "@/lib/trackgen/spec";
import type { RawTrackJson } from "@/lib/track-data";
import { OverlineEnv, type EnvAction } from "./overline-env";

export const BENCHMARK_VERSION = "overline-tt-v1";
export const BENCHMARK_VEHICLE = "amg-gt3";
/** The penalty for a lap out of the track limits, or none */
export const NO_LAP_SCORE = 2;

/** The game's circuits in the benchmark (ids under public/tracks) */
export const SHIPPED = ["gen_04zkdax", "gen_0jp1s0g"] as const;

/** Circuits made for the benchmark alone: fixed seeds, one of each character */
export const HELD_OUT: readonly (Omit<TrackSpec, "name"> & { id: string })[] = [
  { id: "bench-technical", seed: "overline-tt-v1-a", character: "technical", corners: 14, lengthM: 3300, widthM: 12, elevationM: 10, direction: "clockwise" },
  { id: "bench-balanced", seed: "overline-tt-v1-b", character: "balanced", corners: 11, lengthM: 3800, widthM: 12, elevationM: 14, direction: "anticlockwise" },
  { id: "bench-fast", seed: "overline-tt-v1-c", character: "fast", corners: 9, lengthM: 4300, widthM: 13, elevationM: 8, direction: "clockwise" },
  { id: "bench-flowing", seed: "overline-tt-v1-d", character: "flowing", corners: 13, lengthM: 4000, widthM: 12, elevationM: 18, direction: "anticlockwise" },
];

export interface BenchmarkCircuit {
  id: string;
  raw: RawTrackJson;
  heldOut: boolean;
}

/** The benchmark's circuits; `readShipped` reads a shipped one (the file system in Node, fetch in a browser) */
export async function benchmarkCircuits(readShipped: (id: string) => Promise<RawTrackJson>): Promise<BenchmarkCircuit[]> {
  const out: BenchmarkCircuit[] = [];
  for (const id of SHIPPED) out.push({ id, raw: await readShipped(id), heldOut: false });
  for (const { id, ...spec } of HELD_OUT) out.push({ id, raw: generateTrack(spec).data as unknown as RawTrackJson, heldOut: true });
  return out;
}

export type Policy = (obs: Float32Array) => EnvAction | "expert";

export interface CircuitScore {
  id: string;
  heldOut: boolean;
  lapMs: number | null;
  valid: boolean;
  expertMs: number;
  score: number;
}

/** One flying lap with a policy, on the benchmark's car */
export function flyingLap(c: BenchmarkCircuit, policy: Policy): { lapMs: number | null; valid: boolean } {
  const env = new OverlineEnv({ trackId: c.id, track: c.raw, vehicle: BENCHMARK_VEHICLE, laps: 1 });
  let { obs } = env.reset();
  for (;;) {
    const r = env.step(policy(obs));
    obs = r.obs;
    if (r.terminated || r.truncated) {
      const lap = r.info.laps[0];
      return lap ? { lapMs: lap.ms, valid: lap.valid } : { lapMs: null, valid: false };
    }
  }
}

const expertCache = new Map<string, number>();

/** Scores a policy on every circuit of the benchmark */
export function runBenchmark(circuits: readonly BenchmarkCircuit[], policy: Policy): { version: string; score: number; circuits: CircuitScore[] } {
  const rows = circuits.map((c) => {
    let expertMs = expertCache.get(c.id);
    if (expertMs === undefined) {
      expertMs = flyingLap(c, () => "expert").lapMs ?? NaN;
      expertCache.set(c.id, expertMs);
    }
    const { lapMs, valid } = flyingLap(c, policy);
    const score = lapMs !== null && valid && Number.isFinite(expertMs) ? lapMs / expertMs : NO_LAP_SCORE;
    return { id: c.id, heldOut: c.heldOut, lapMs, valid, expertMs, score: Math.round(score * 10000) / 10000 };
  });
  const score = rows.reduce((a, r) => a + r.score, 0) / Math.max(1, rows.length);
  return { version: BENCHMARK_VERSION, score: Math.round(score * 10000) / 10000, circuits: rows };
}
