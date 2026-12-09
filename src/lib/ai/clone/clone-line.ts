/**
 * Overline's ghost clones: the player's racing line. Their laps keep where across the road they were every 5 m
 * (clone-laps.ts `lat`); a clone takes the middle of those laps, smoothed, as its own line, and steers to it wherever
 * traffic leaves it free to (ai-opponents.ts), so it turns in, clips the apex and runs out where the player does.
 */
import { CLONE_TRACE_STEP_M, type CloneLap } from "./clone-laps";

/** The line's spacing (m) once fitted: fine enough for a chicane, small enough to share */
export const CLONE_LINE_STEP_M = 10;
/** Laps with a recorded line a clone needs before it drives the player's line (else the AI's) */
export const CLONE_LINE_MIN_LAPS = 2;

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * The player's line from their clean laps: m from the centre line every CLONE_LINE_STEP_M round the lap, or null
 * without CLONE_LINE_MIN_LAPS laps that recorded one
 */
export function fitLine(laps: readonly CloneLap[], L: number): number[] | null {
  const withLine = laps.filter((l) => l.valid && l.lat && Math.abs(l.lengthM - L) < Math.max(5, L * 0.01));
  if (withLine.length < CLONE_LINE_MIN_LAPS) return null;
  const bins = withLine[0].lat!.length;
  const mid = new Array<number>(bins);
  for (let i = 0; i < bins; i++) mid[i] = median(withLine.map((l) => l.lat![Math.min(i, l.lat!.length - 1)]));
  // smoothed over ±15 m (a lap's wobble is not the line), then sampled at the line's own spacing
  const per = Math.round(CLONE_LINE_STEP_M / CLONE_TRACE_STEP_M);
  const out: number[] = [];
  for (let i = 0; i < bins; i += per) {
    let a = 0;
    let n = 0;
    for (let d = -3; d <= 3; d++) {
      a += mid[(i + d + bins) % bins];
      n++;
    }
    out.push(Math.round((a / n) * 10) / 10);
  }
  return out;
}

/** The player's line at lap distance `s` (m from the centre line), interpolated */
export function lineAt(line: readonly number[], s: number, L: number): number {
  const n = line.length;
  const x = ((((s % L) + L) % L) / L) * n;
  const i = Math.floor(x) % n;
  const f = x - Math.floor(x);
  return line[i] * (1 - f) + line[(i + 1) % n] * f;
}
