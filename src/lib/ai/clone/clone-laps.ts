/**
 * Overline's ghost clones: the laps a clone learns from. Each lap the player completes is kept as a compact trace on
 * the lap distance (speed and brake every 5 m), the last few per circuit and car, in this browser. A clone is fitted
 * from them when a race starts (clone-fit.ts). Small (a 5 km lap is about 2,000 numbers), and storage is wrapped so a
 * private window or a full quota only means no clone.
 */
import type { LapRecording } from "@/lib/sim/lap-types";
import { LAP_SAMPLE_FIELDS } from "@/lib/sim/lap-types";

/** Spacing of a trace (m) */
export const CLONE_TRACE_STEP_M = 5;
/** Laps kept per circuit and car: enough for a driver's spread, recent enough to follow their progress */
export const CLONE_LAPS_KEPT = 10;
/** Clean laps a clone needs before it races */
export const CLONE_MIN_LAPS = 3;

export interface CloneLap {
  trackId: string;
  vehicle: string;
  lengthM: number;
  lapTimeMs: number;
  /** Inside track limits and driven by the player (no autopilot) */
  valid: boolean;
  recordedAt: number;
  /** Speed (m/s, 0.1) and brake (0..1, 0.01) every CLONE_TRACE_STEP_M from the line */
  speed: number[];
  brake: number[];
  /** Where across the road the player was (m from the centre line, + to the right, 0.1) at the same points: their
   *  racing line. Absent from laps kept before lines were recorded */
  lat?: number[];
}

/** Where across the road a world position is (m from the centre line, + right), near lap distance `s` */
export type LateralAt = (x: number, z: number, s: number) => number;

const KEY = "overline.cloneLaps.v1";
const field = (name: string) => LAP_SAMPLE_FIELDS.indexOf(name as (typeof LAP_SAMPLE_FIELDS)[number]);

/** A lap recording as a clone trace: its samples resampled on the lap distance. Null for a lap too short to use */
export function traceOf(rec: LapRecording, valid: boolean, lateralAt?: LateralAt): CloneLap | null {
  const stride = LAP_SAMPLE_FIELDS.length;
  const iS = field("s");
  const iV = field("speedKmh");
  const iB = field("brake");
  const iX = field("x");
  const iZ = field("z");
  const n = Math.floor(rec.data.length / stride);
  const L = rec.trackLengthM ?? (n > 0 ? rec.data[(n - 1) * stride + iS] : 0);
  if (n < 20 || !(L > 200)) return null;
  const bins = Math.floor(L / CLONE_TRACE_STEP_M);
  const speed = new Array<number>(bins).fill(NaN);
  const brake = new Array<number>(bins).fill(NaN);
  const lat = lateralAt ? new Array<number>(bins).fill(NaN) : null;
  let prevS = -Infinity;
  for (let k = 0; k < n; k++) {
    const s = rec.data[k * stride + iS];
    // the samples run forward round the lap; one from before the line (s near L) or going back is skipped
    if (!(s >= 0 && s < L) || s < prevS - 50) continue;
    prevS = s;
    const b = Math.min(bins - 1, Math.floor(s / CLONE_TRACE_STEP_M));
    speed[b] = Math.round((rec.data[k * stride + iV] / 3.6) * 10) / 10;
    brake[b] = Math.round(rec.data[k * stride + iB] * 100) / 100;
    if (lat) {
      const v = lateralAt!(rec.data[k * stride + iX], rec.data[k * stride + iZ], s);
      if (Number.isFinite(v)) lat[b] = Math.round(v * 10) / 10;
    }
  }
  // fill the bins no sample landed in from their neighbours (a fast car covers more than 5 m between samples)
  for (const arr of lat ? [speed, brake, lat] : [speed, brake]) {
    let last = NaN;
    for (let i = 0; i < bins; i++) {
      if (Number.isNaN(arr[i])) arr[i] = last;
      else last = arr[i];
    }
    let next = NaN;
    for (let i = bins - 1; i >= 0; i--) {
      if (Number.isNaN(arr[i])) arr[i] = next;
      else next = arr[i];
    }
  }
  if (speed.some((v) => !Number.isFinite(v))) return null;
  const lap: CloneLap = { trackId: rec.trackId, vehicle: rec.vehicle, lengthM: L, lapTimeMs: rec.lapTimeMs, valid, recordedAt: rec.recordedAt, speed, brake };
  if (lat && lat.every((v) => Number.isFinite(v))) lap.lat = lat;
  return lap;
}

type Store = Record<string, CloneLap[]>;
const keyOf = (trackId: string, vehicle: string) => `${trackId}|${vehicle}`;

function read(): Store {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return v && typeof v === "object" ? (v as Store) : {};
  } catch {
    return {};
  }
}

function write(store: Store): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    // a full quota: drop the oldest circuit's laps and try once more, else keep none
    try {
      const keys = Object.keys(store).sort((a, b) => (store[a].at(-1)?.recordedAt ?? 0) - (store[b].at(-1)?.recordedAt ?? 0));
      if (keys.length > 1) {
        delete store[keys[0]];
        localStorage.setItem(KEY, JSON.stringify(store));
      }
    } catch {
      /* no clone laps on this browser */
    }
  }
}

/** Keeps a completed lap for the clone (the latest CLONE_LAPS_KEPT of its circuit and car) */
export function recordCloneLap(rec: LapRecording, valid: boolean, lateralAt?: LateralAt): void {
  const lap = traceOf(rec, valid, lateralAt);
  if (!lap) return;
  const store = read();
  const k = keyOf(lap.trackId, lap.vehicle);
  store[k] = [...(store[k] ?? []).filter((l) => Math.abs(l.lengthM - lap.lengthM) < 1), lap].slice(-CLONE_LAPS_KEPT);
  write(store);
}

/** The laps kept for a circuit and car, oldest first */
export function cloneLapsFor(trackId: string, vehicle: string): CloneLap[] {
  return read()[keyOf(trackId, vehicle)] ?? [];
}

/** Forgets a circuit and car's laps (or every one) */
export function clearCloneLaps(trackId?: string, vehicle?: string): void {
  if (trackId === undefined) {
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* nothing kept */
    }
    return;
  }
  const store = read();
  delete store[keyOf(trackId, vehicle ?? "")];
  write(store);
}

/** Whether a clone of the player can race on this circuit in this car */
export const cloneReady = (laps: readonly CloneLap[]): boolean => laps.filter((l) => l.valid).length >= CLONE_MIN_LAPS;

/** Every circuit and car's laps, keyed `trackId|vehicle` (the Overlord reads them all) */
export function allCloneLaps(): Record<string, CloneLap[]> {
  return read();
}
