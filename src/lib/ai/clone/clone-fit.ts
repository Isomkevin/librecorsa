/**
 * Overline's ghost clones: a parametric model of how a player drives one circuit in one car, fitted from their laps
 * (clone-laps.ts) against the AI's own limit profile, in the terms the AI field already drives by
 * (ai-tuning.ts `buildTargetSpeedProfile`): for every corner,
 *
 *  - `apexScale`: the player's slowest speed through it over the car's limit speed there (the AI multiplies its limit
 *    profile by this through braking zones and corners), and
 *  - `brakeMargin`: how much less than the car's full braking the player uses on the way in (the AI brakes at
 *    `(1 - margin)` of its deceleration envelope, so a larger margin is an earlier, gentler stop),
 *
 * plus how consistent the player is lap to lap (the spread of their corner speeds, which becomes the clone's own
 * lap-to-lap error) and how often a lap goes wrong (laps outside track limits). A clone then races as an AI car of the
 * field with these numbers in place of the skill level's, so it is as quick as the player where they are quick and as
 * hesitant where they are hesitant, and it races, defends and passes like any AI car.
 *
 * Pure, deterministic and small: a clone can be fitted anywhere the field is built (the page, the worker, a headless
 * run), and sent as JSON to share.
 */
import type { TrackSection } from "@/lib/sim/ai-tuning";
import { inSection } from "@/lib/sim/ai-tuning";
import { CLONE_MIN_LAPS, CLONE_TRACE_STEP_M, type CloneLap } from "./clone-laps";
import { fitLine } from "./clone-line";

export interface CloneCorner {
  label: string;
  apexScale: number;
  brakeMargin: number;
  /** Laps that gave this corner a reading */
  samples: number;
}

export interface CloneProfile {
  corners: CloneCorner[];
  /** 0..1, as the AI's `consistency` (0.85 its default): how alike the player's laps are */
  consistency: number;
  /** Proper mistakes per lap (a lap outside track limits counts as one) */
  mistakesPerLap: number;
  lapsUsed: number;
  bestLapMs: number;
  medianLapMs: number;
  /** The player's racing line (clone-line.ts): m from the centre every CLONE_LINE_STEP_M, when their laps recorded it */
  line?: number[];
}

/** What a clone may take from a player's laps: a very slow corner still drives, an optimistic one still brakes */
/**
 * How a braking fit maps to the margin the AI drives by: an AI told margin m reads `offset + slope · m` (measured on
 * the C-26 and the GT3, slow corners, margins 0 and 0.4: 0.34-0.36 and 0.50). Only stops that shed at least
 * `minDropMs` are read: a lift into a fast kink has too little braking in it to tell anything
 */
export const BRAKE_CAL = { offset: 0.35, slope: 0.38, minDropMs: 14 } as const;

export const CLONE_BOUNDS = { apexScale: [0.55, 1.04] as const, brakeMargin: [0, 0.7] as const };

const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, v));
const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

interface CornerReading {
  vMin: number;
  apexScale: number;
  brakeMargin: number | null;
}

/** One lap through one corner section: its slowest point, and the stop that led into it */
function readCorner(lap: CloneLap, sec: TrackSection, L: number, baseAt: (s: number) => number, decelAt: (v: number) => number): CornerReading | null {
  const bins = lap.speed.length;
  const idx: number[] = [];
  for (let b = 0; b < bins; b++) if (inSection((b + 0.5) * CLONE_TRACE_STEP_M, sec.fromM, sec.toM, L)) idx.push(b);
  if (idx.length < 4) return null;
  // walk the section in driving order from its start (it may wrap over the line)
  const start = idx.find((b) => !idx.includes((b - 1 + bins) % bins)) ?? idx[0];
  const order = idx.map((_, i) => (start + i) % bins).filter((b) => idx.includes(b));
  // The corner's apex is where the car's own limit is lowest in the section (the section begins at the previous
  // corner's exit, where a driver is still slow from that corner): the player's slowest speed near it, over that limit
  let iApex = order[0];
  for (const b of order) if (baseAt((b + 0.5) * CLONE_TRACE_STEP_M) < baseAt((iApex + 0.5) * CLONE_TRACE_STEP_M)) iApex = b;
  const baseMin = baseAt((iApex + 0.5) * CLONE_TRACE_STEP_M);
  const reach = 6; // ±30 m: a driver's apex is rarely exactly the limit profile's
  const a = order.indexOf(iApex);
  let iMin = iApex;
  for (let j = Math.max(0, a - reach); j <= Math.min(order.length - 1, a + reach); j++) if (lap.speed[order[j]] < lap.speed[iMin]) iMin = order[j];
  const vMin = lap.speed[iMin];
  if (!(baseMin > 1) || !(vMin > 1)) return null;
  // The stop, read by synthesis: from the last peak of speed before the corner down to its slowest point, the
  // approach the AI itself would drive back from that speed at each braking margin (the car's deceleration envelope
  // times 1 - margin, as `buildTargetSpeedProfile` builds it), and the margin whose curve lies closest to the
  // driver's. Reading only the stretch with the pedal down (as the first version did) read every driver as braking
  // at the full envelope, because a lift before the pedal hides the gentleness: every clone came out at margin 0.
  // The fit is then mapped to the margin that makes the AI drive the same curve (`BRAKE_CAL`): the AI's controller
  // never quite reaches the envelope, so a raw fit reads it 0.35 gentler than it was told.
  let k = order.indexOf(iMin);
  while (k > 0 && lap.speed[order[k - 1]] >= lap.speed[order[k]] - 0.05) k--;
  const vPeak = lap.speed[order[k]];
  const span = order.indexOf(iMin) - k;
  let brakeMargin: number | null = null;
  if (span * CLONE_TRACE_STEP_M >= 20 && vPeak - vMin >= BRAKE_CAL.minDropMs) {
    const seg = order.slice(k, k + span + 1).map((bb) => lap.speed[bb]);
    let best = 0;
    let bestErr = Infinity;
    for (let m = 0; m <= 0.9001; m += 0.02) {
      let v = vMin;
      let err = 0;
      for (let j = seg.length - 1; j >= 0; j--) {
        if (j < seg.length - 1) v = Math.sqrt(v * v + 2 * (1 - m) * decelAt(v) * CLONE_TRACE_STEP_M);
        err += (Math.min(v, vPeak) - seg[j]) ** 2;
      }
      if (err < bestErr) {
        bestErr = err;
        best = m;
      }
    }
    brakeMargin = (best - BRAKE_CAL.offset) / BRAKE_CAL.slope;
  }
  return { vMin, apexScale: vMin / baseMin, brakeMargin };
}

/**
 * The clone of a player on one circuit and car, from their laps there, or null with fewer than CLONE_MIN_LAPS clean
 * laps. `base` is the AI's limit speed profile of that car round the lap (m/s on an even grid), `env` its braking
 * envelope (m/s² by speed in whole m/s), as the field has them (`driveHooksFor`)
 */
export function fitClone(laps: readonly CloneLap[], sections: readonly TrackSection[], L: number, base: ArrayLike<number>, env: ArrayLike<number>): CloneProfile | null {
  const usable = laps.filter((l) => Math.abs(l.lengthM - L) < Math.max(5, L * 0.01));
  const clean = usable.filter((l) => l.valid);
  if (clean.length < CLONE_MIN_LAPS || !sections.length) return null;
  const n = base.length;
  const baseAt = (s: number) => base[Math.min(n - 1, Math.floor((((s % L) + L) % L) / L * n))];
  const decelAt = (v: number) => env[Math.min(env.length - 1, Math.max(0, Math.floor(v)))];
  const corners: CloneCorner[] = [];
  const cvs: number[] = [];
  for (const sec of sections) {
    const reads = clean.map((lap) => readCorner(lap, sec, L, baseAt, decelAt)).filter((r): r is CornerReading => r !== null);
    const margins = reads.map((r) => r.brakeMargin).filter((m): m is number => m !== null);
    const apex = median(reads.map((r) => r.apexScale));
    corners.push({
      label: sec.label,
      apexScale: Number.isFinite(apex) ? clamp(apex, CLONE_BOUNDS.apexScale) : 1,
      // a corner taken without braking keeps the AI's own margin there (0)
      brakeMargin: margins.length ? clamp(median(margins), CLONE_BOUNDS.brakeMargin) : 0,
      samples: reads.length,
    });
    if (reads.length >= 2) {
      const vs = reads.map((r) => r.vMin);
      const mean = vs.reduce((a, b) => a + b, 0) / vs.length;
      const sd = Math.sqrt(vs.reduce((a, v) => a + (v - mean) * (v - mean), 0) / (vs.length - 1));
      cvs.push(sd / mean);
    }
  }
  // corner-speed spread → consistency: a 1 % spread is the AI's default 0.85, a perfectly repeatable driver 0.98
  const cv = cvs.length ? median(cvs) : 0.01;
  const consistency = Math.min(0.98, Math.max(0.3, 1 - cv * 15));
  const times = clean.map((l) => l.lapTimeMs);
  const line = fitLine(clean, L);
  return {
    ...(line ? { line } : {}),
    corners: corners.map((c) => ({ ...c, apexScale: round(c.apexScale), brakeMargin: round(c.brakeMargin) })),
    consistency: round(consistency),
    mistakesPerLap: round(Math.min(0.5, (usable.length - clean.length) / Math.max(1, usable.length))),
    lapsUsed: clean.length,
    bestLapMs: Math.min(...times),
    medianLapMs: median(times),
  };
}

const round = (v: number) => Math.round(v * 1000) / 1000;
