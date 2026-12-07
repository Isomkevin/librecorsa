/**
 * The track generator: a buildable circuit (the same track_data.json every hand-built circuit uses) from a `TrackSpec`.
 * The same spec always builds the same circuit, on any machine.
 *
 * How a circuit is made, after `scripts/tracks/build-test-pad.ts` (whose integration, racing line and speed profile
 * this follows), with the layout drawn at random instead of by hand:
 *
 *  1. Blueprint: a main straight, then corners drawn from the spec's character (hairpins, medium corners, fast sweeps,
 *     chicanes), with straights between them. The corners' signed angles are scaled to sum to exactly 360 degrees, so
 *     the road comes back pointing the way it left.
 *  2. Closure: the centreline is integrated (RK4, cosine-bell curvature ramps into and out of every corner, so heading
 *     and curvature are smooth). The main straight and the straight most across it are then lengthened or shortened,
 *     solved exactly, so the road also comes back to where it left. A blueprint that can't close sensibly is drawn again.
 *  3. Checks: the lap is scaled to the asked length; it must keep corners above a minimum radius, a main straight long
 *     enough for the grid, and every two stretches of road far enough apart for the road and a run-off between them.
 *     A layout that fails is drawn again from the next numbers of the same seed (deterministic).
 *  4. Dressing: racing line, a reference speed profile, kerbs, walls (tucked in wherever two stretches pass close),
 *     sectors, checkpoints, grid, TV cameras, and gentle elevation if the spec asks for it.
 *
 * No three.js and no DOM, so the browser can generate a circuit on demand as well as the `tracks:generate` script.
 */
import { circuitName, cornerName, type CornerKind } from "./names";
import { between, hashString, makeRng, weighted, type Rng } from "./rng";
import { sanitizeSpec, specId, type TrackCharacter, type TrackSpec } from "./spec";

export const SAMPLE_SPACING_M = 5;
const LAT_PROFILE_OFFSETS = [-12, -8, -5, -2.5, 0, 2.5, 5, 8, 12];
const GRID_SLOTS = 20;
const GRID_SPACING_M = 8;
const GRID_POLE_BACK_M = 6;
const GRID_LATERAL_M = 2.8;
/** Distance of the start line past the main straight's start (m): room for the 20-car grid behind it */
const START_OFFSET_M = 180;
/** Shortest run from the start line to the first corner (m) */
const MIN_RUN_TO_T1_M = 160;
/** Default distance from the centreline to the barrier beyond the road's half width (m) */
const RUNOFF_M = 12.5;
/** Least run-off kept anywhere, where two stretches pass close (m) */
const MIN_RUNOFF_M = 3;
const MIN_RADIUS_M = 12;
const MAX_ATTEMPTS = 600;
const DEG = Math.PI / 180;

const round = (n: number, dp = 3): number => {
  const f = 10 ** dp;
  const v = Math.round(n * f) / f;
  return Object.is(v, -0) ? 0 : v;
};
const wrapIdx = (i: number, n: number): number => ((i % n) + n) % n;

/** Which corners each character is made of, and how long its straights run (m) */
const CHARACTER: Record<TrackCharacter, { weights: Record<CornerKind, number>; straight: [number, number] }> = {
  balanced: { weights: { hairpin: 0.18, medium: 0.37, fast: 0.3, chicane: 0.15 }, straight: [40, 300] },
  technical: { weights: { hairpin: 0.28, medium: 0.42, fast: 0.12, chicane: 0.18 }, straight: [25, 180] },
  fast: { weights: { hairpin: 0.08, medium: 0.27, fast: 0.5, chicane: 0.15 }, straight: [80, 420] },
  flowing: { weights: { hairpin: 0.08, medium: 0.37, fast: 0.45, chicane: 0.1 }, straight: [40, 260] },
};

interface StraightSeg {
  kind: "straight";
  len: number;
}
interface TurnSeg {
  kind: "turn";
  /** Corner number in lap order, from 1 */
  number: number;
  corner: CornerKind;
  complexName: string;
  radiusM: number;
  /** Signed (+ right, - left), degrees */
  angleDeg: number;
  /** Cosine-bell curvature ramp length at entry and exit (m) */
  rampM: number;
}
type Segment = StraightSeg | TurnSeg;

interface TracePoint {
  s: number;
  x: number;
  z: number;
  theta: number;
  k: number;
  turn: number;
}
interface TurnSpan {
  seg: TurnSeg;
  startS: number;
  endS: number;
  apexS: number;
}

/** One corner (or two, for a chicane) as drawn, before the angles are scaled to close the loop */
interface CornerDraw {
  kind: CornerKind;
  /** angles in the loop's sense: + turns the way the lap goes round */
  turns: { angleDeg: number; radiusM: number }[];
  /** straight between a chicane's two turns */
  linkM?: number;
}

function drawCorner(rng: Rng, kind: CornerKind): CornerDraw {
  const sign = (pWith: number) => (rng() < pWith ? 1 : -1);
  switch (kind) {
    case "hairpin":
      return { kind, turns: [{ angleDeg: sign(0.9) * between(rng, 115, 165), radiusM: between(rng, 14, 26) }] };
    case "medium":
      return { kind, turns: [{ angleDeg: sign(0.72) * between(rng, 45, 105), radiusM: between(rng, 28, 75) }] };
    case "fast":
      return { kind, turns: [{ angleDeg: sign(0.62) * between(rng, 15, 55), radiusM: between(rng, 90, 260) }] };
    case "chicane": {
      const first = sign(0.5);
      const a = between(rng, 25, 55);
      const r = between(rng, 22, 40);
      return {
        kind,
        turns: [
          { angleDeg: first * a, radiusM: r },
          { angleDeg: -first * between(rng, a * 0.6, a * 1.15), radiusM: r * between(rng, 0.85, 1.2) },
        ],
        linkM: between(rng, 8, 24),
      };
    }
  }
}

/**
 * A blueprint for one attempt: corners of the spec's character until the corner count is reached, their angles scaled
 * so the lap turns exactly once round, straights sized so the lap comes out near the asked length before scaling.
 * Null when the drawn corners can't be made to close (the caller draws again).
 */
function drawBlueprint(rng: Rng, spec: TrackSpec, used: Set<string>): Segment[] | null {
  const ch = CHARACTER[spec.character];
  const draws: CornerDraw[] = [];
  let count = 0;
  while (count < spec.corners) {
    const kind = weighted(rng, ch.weights);
    if (kind === "chicane" && count + 2 > spec.corners) continue;
    const d = drawCorner(rng, kind);
    draws.push(d);
    count += d.turns.length;
  }
  // Scale the angles turning the lap's way so the total is exactly one turn round
  let pos = 0;
  let neg = 0;
  for (const d of draws) for (const t of d.turns) (t.angleDeg > 0 ? (pos += t.angleDeg) : (neg -= t.angleDeg));
  if (pos <= 0) return null;
  const f = (360 + neg) / pos;
  if (f < 0.55 || f > 1.9) return null;
  for (const d of draws) for (const t of d.turns) if (t.angleDeg > 0) t.angleDeg *= f;
  if (draws.some((d) => d.turns.some((t) => t.angleDeg > 172 || Math.abs(t.angleDeg) < 8))) return null;

  // Arc lengths, then straights sized to land near the target length (the main straight is solved later)
  let arcs = 0;
  for (const d of draws) for (const t of d.turns) arcs += Math.abs(t.angleDeg) * DEG * t.radiusM;
  const links = draws.reduce((sum, d) => sum + (d.linkM ?? 0), 0);
  const raw = draws.map(() => between(rng, ch.straight[0], ch.straight[1]));
  const mainGuess = between(rng, 420, 700);
  const budget = spec.lengthM - arcs - links - mainGuess;
  if (budget < raw.length * 15) return null;
  const sumRaw = raw.reduce((a, b) => a + b, 0);
  const straights = raw.map((r) => Math.max(15, (r / sumRaw) * budget));

  const dir = spec.direction === "clockwise" ? 1 : -1;
  const segs: Segment[] = [{ kind: "straight", len: mainGuess }];
  let number = 0;
  draws.forEach((d, i) => {
    const complexName = cornerName(rng, d.kind, used);
    d.turns.forEach((t, j) => {
      if (j > 0) segs.push({ kind: "straight", len: d.linkM ?? 12 });
      const arc = Math.abs(t.angleDeg) * DEG * t.radiusM;
      segs.push({
        kind: "turn",
        number: ++number,
        corner: d.kind,
        complexName,
        radiusM: t.radiusM,
        angleDeg: dir * t.angleDeg,
        rampM: Math.min(arc * 0.35, between(rng, 8, 26)),
      });
    });
    // a straight after every corner but the last: the lap's last corner leads onto the main straight
    if (i < draws.length - 1) segs.push({ kind: "straight", len: straights[i] });
  });
  return segs;
}

/** RK4 integration of the blueprint at 0.1 m, heading locked exactly at each corner's end */
function integrate(segments: Segment[]) {
  const stepTarget = 0.1;
  let s = 0;
  let x = 0;
  let z = 0;
  let theta = 0;
  const pts: TracePoint[] = [{ s: 0, x: 0, z: 0, theta: 0, k: 0, turn: 0 }];
  const turns: TurnSpan[] = [];
  /** heading at the start of each straight, by segment index */
  const straightHeading = new Map<number, number>();
  segments.forEach((seg, si) => {
    if (seg.kind === "straight") {
      straightHeading.set(si, theta);
      const n = Math.max(1, Math.round(seg.len / stepTarget));
      const ds = seg.len / n;
      const cx = Math.cos(theta);
      const cz = Math.sin(theta);
      for (let i = 0; i < n; i++) {
        s += ds;
        x += cx * ds;
        z += cz * ds;
        pts.push({ s, x, z, theta, k: 0, turn: 0 });
      }
      return;
    }
    const sign = Math.sign(seg.angleDeg);
    const totalAngle = Math.abs(seg.angleDeg) * DEG;
    const kMax = 1 / seg.radiusM;
    const coreLen = totalAngle / kMax - seg.rampM;
    const segLen = coreLen + 2 * seg.rampM;
    const startS = s;
    const n = Math.max(4, Math.round(segLen / stepTarget));
    const ds = segLen / n;
    const kAt = (u: number): number => {
      if (u <= 0 || u >= segLen) return 0;
      if (u < seg.rampM) return sign * kMax * 0.5 * (1 - Math.cos((Math.PI * u) / seg.rampM));
      if (u > segLen - seg.rampM) return sign * kMax * 0.5 * (1 - Math.cos((Math.PI * (segLen - u)) / seg.rampM));
      return sign * kMax;
    };
    const theta0 = theta;
    for (let i = 0; i < n; i++) {
      const u0 = i * ds;
      const k0 = kAt(u0);
      const km = kAt(u0 + 0.5 * ds);
      const k1 = kAt(u0 + ds);
      const th2 = theta + 0.5 * ds * k0;
      const th3 = theta + 0.5 * ds * km;
      const th4 = theta + ds * km;
      x += (ds / 6) * (Math.cos(theta) + 2 * Math.cos(th2) + 2 * Math.cos(th3) + Math.cos(th4));
      z += (ds / 6) * (Math.sin(theta) + 2 * Math.sin(th2) + 2 * Math.sin(th3) + Math.sin(th4));
      theta += (ds / 6) * (k0 + 4 * km + k1);
      s += ds;
      pts.push({ s, x, z, theta, k: k1, turn: seg.number });
    }
    theta = theta0 + sign * totalAngle;
    turns.push({ seg, startS, endS: s, apexS: startS + segLen * 0.5 });
  });
  return { pts, turns, totalLen: s, endX: x, endZ: z, straightHeading };
}

/**
 * Closes the loop exactly: the main straight (heading 0) and the straight most across it are solved so the lap ends
 * where it started. Null when the solution would make either too short.
 */
function close(segments: Segment[]): Segment[] | null {
  const probe = integrate(segments);
  let best = -1;
  let bestSin = 0;
  for (const [si, th] of probe.straightHeading) {
    if (si === 0) continue;
    const sn = Math.abs(Math.sin(th));
    if (sn > bestSin) {
      bestSin = sn;
      best = si;
    }
  }
  if (best < 0 || bestSin < 0.45) return null;
  const th = probe.straightHeading.get(best)!;
  // end + a·(1, 0) + b·(cos th, sin th) = 0
  const b = -probe.endZ / Math.sin(th);
  const a = -probe.endX - b * Math.cos(th);
  const out = segments.map((s) => ({ ...s }));
  const main = out[0] as StraightSeg;
  const other = out[best] as StraightSeg;
  main.len += a;
  other.len += b;
  if (main.len < 300 || other.len < 15) return null;
  return out;
}

interface Sample {
  s: number;
  x: number;
  z: number;
  tx: number;
  tz: number;
  rx: number;
  rz: number;
  k: number;
  turn: number;
}

/** The closed lap resampled every 5 m from the start line, scaled to the target length */
function resample(trace: ReturnType<typeof integrate>, lengthM: number, scale: number): Sample[] {
  const pts = trace.pts;
  const total = trace.totalLen;
  const at = (rawS: number) => {
    const w = ((rawS % total) + total) % total;
    let lo = 0;
    let hi = pts.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (pts[mid].s <= w) lo = mid;
      else hi = mid;
    }
    const p = pts[lo];
    const q = pts[hi];
    const t = Math.min(1, Math.max(0, (w - p.s) / Math.max(1e-9, q.s - p.s)));
    return {
      x: p.x + (q.x - p.x) * t,
      z: p.z + (q.z - p.z) * t,
      theta: p.theta + (q.theta - p.theta) * t,
      k: p.k + (q.k - p.k) * t,
      turn: t < 0.5 ? p.turn : q.turn,
    };
  };
  const startRaw = START_OFFSET_M / scale;
  const origin = at(startRaw);
  const n = lengthM / SAMPLE_SPACING_M;
  const out: Sample[] = [];
  for (let i = 0; i < n; i++) {
    const pt = at(startRaw + (i * SAMPLE_SPACING_M) / scale);
    const tx = Math.cos(pt.theta);
    const tz = Math.sin(pt.theta);
    out.push({
      s: i * SAMPLE_SPACING_M,
      x: (pt.x - origin.x) * scale,
      z: (pt.z - origin.z) * scale,
      tx,
      tz,
      rx: -tz,
      rz: tx,
      k: pt.k / scale,
      turn: pt.turn,
    });
  }
  return out;
}

/**
 * Nearest other stretch of road on each side of every sample (m from the centreline), skipping the stretch within
 * `skipM` along the lap. Infinity where nothing is near.
 */
function sideClearance(samples: Sample[], skipM: number): { left: Float64Array; right: Float64Array; min: number } {
  const n = samples.length;
  const left = new Float64Array(n).fill(Infinity);
  const right = new Float64Array(n).fill(Infinity);
  const lapM = n * SAMPLE_SPACING_M;
  let min = Infinity;
  for (let i = 0; i < n; i++) {
    const a = samples[i];
    for (let j = i + 1; j < n; j++) {
      const along = Math.min((j - i) * SAMPLE_SPACING_M, lapM - (j - i) * SAMPLE_SPACING_M);
      if (along < skipM) continue;
      const b = samples[j];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const d = Math.hypot(dx, dz);
      if (d > 120) continue;
      if (d < min) min = d;
      // which side of i is j, and of j is i
      if (dx * a.rx + dz * a.rz >= 0) right[i] = Math.min(right[i], d);
      else left[i] = Math.min(left[i], d);
      if (-dx * b.rx - dz * b.rz >= 0) right[j] = Math.min(right[j], d);
      else left[j] = Math.min(left[j], d);
    }
  }
  return { left, right, min };
}

/** Minimum-curvature racing line offset (m, + right), as in build-test-pad.ts */
function racingLine(samples: Sample[], maxOffsetM: number): number[] {
  const n = samples.length;
  const ds = SAMPLE_SPACING_M;
  const ro = new Float64Array(n);
  const reg = 2e-6;
  const step = 0.08 * ds ** 4;
  const grad = new Float64Array(n);
  const kLine = new Float64Array(n);
  const invDs2 = 1 / (ds * ds);
  for (let iter = 0; iter < 1500; iter++) {
    for (let i = 0; i < n; i++) kLine[i] = samples[i].k - (ro[wrapIdx(i + 1, n)] - 2 * ro[i] + ro[wrapIdx(i - 1, n)]) * invDs2;
    for (let i = 0; i < n; i++) {
      grad[i] = 2 * (-kLine[wrapIdx(i - 1, n)] + 2 * kLine[i] - kLine[wrapIdx(i + 1, n)]) * invDs2 + 2 * reg * ro[i];
    }
    for (let i = 0; i < n; i++) ro[i] = Math.max(-maxOffsetM, Math.min(maxOffsetM, ro[i] - step * grad[i]));
  }
  const tmp = new Float64Array(n);
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 0; i < n; i++) tmp[i] = 0.25 * ro[wrapIdx(i - 1, n)] + 0.5 * ro[i] + 0.25 * ro[wrapIdx(i + 1, n)];
    ro.set(tmp);
  }
  return Array.from(ro);
}

/** Quasi-steady reference speed (km/h) and pedals along the racing line, as in build-test-pad.ts */
function speedProfile(samples: Sample[], ro: number[]) {
  const n = samples.length;
  const ds = SAMPLE_SPACING_M;
  const pts = samples.map((s, i) => [s.x + s.rx * ro[i], s.z + s.rz * ro[i]] as const);
  const vMax = 92;
  const v = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p0 = pts[wrapIdx(i - 2, n)];
    const p1 = pts[i];
    const p2 = pts[wrapIdx(i + 2, n)];
    const ax = p1[0] - p0[0];
    const az = p1[1] - p0[1];
    const bx = p2[0] - p1[0];
    const bz = p2[1] - p1[1];
    const al = Math.hypot(ax, az) || 1;
    const bl = Math.hypot(bx, bz) || 1;
    const cross = (ax * bz - az * bx) / (al * bl);
    const dot = Math.max(-1, Math.min(1, (ax * bx + az * bz) / (al * bl)));
    const k = Math.abs(Math.atan2(cross, dot)) / (0.5 * (Math.hypot(p2[0] - p0[0], p2[1] - p0[1]) || 1));
    if (k < 1e-4) v[i] = vMax;
    else {
      let vi = Math.sqrt(18 / k);
      for (let it = 0; it < 4; it++) vi = Math.min(vMax, Math.sqrt((18.5 + 0.0042 * vi * vi) / k));
      v[i] = vi;
    }
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const next = wrapIdx(i + 1, n);
      const vn = Math.sqrt(v[i] * v[i] + 2 * Math.max(1.5, 13.5 * (1 - (v[i] / vMax) ** 1.6)) * ds);
      if (vn < v[next]) v[next] = vn;
    }
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let i = n - 1; i >= 0; i--) {
      const prev = wrapIdx(i - 1, n);
      const vp = Math.sqrt(v[i] * v[i] + 2 * (22 + 0.0045 * v[i] * v[i]) * ds);
      if (vp < v[prev]) v[prev] = vp;
    }
  }
  const vKmh: number[] = [];
  const gas: number[] = [];
  const brk: number[] = [];
  let lapS = 0;
  for (let i = 0; i < n; i++) {
    const dv = v[wrapIdx(i + 1, n)] - v[i];
    vKmh.push(round(v[i] * 3.6, 1));
    lapS += ds / Math.max(1, v[i]);
    if (dv < -0.35) {
      gas.push(0);
      brk.push(1);
    } else if (dv < 0.05 && v[i] < vMax - 2) {
      gas.push(0.5);
      brk.push(0);
    } else {
      gas.push(1);
      brk.push(0);
    }
  }
  return { vKmh, gas, brk, lapS };
}

/** Gentle periodic elevation (m) with the asked peak-to-peak height and grades under 6 %; lowest point at 0 */
function elevation(rng: Rng, n: number, heightM: number): number[] {
  if (heightM <= 0) return new Array(n).fill(0);
  const waves = [1, 2, 3].map((m) => ({ m, a: between(rng, 0.3, 1) / m, ph: between(rng, 0, Math.PI * 2) }));
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const u = (i / n) * Math.PI * 2;
    y[i] = waves.reduce((sum, w) => sum + w.a * Math.sin(w.m * u + w.ph), 0);
  }
  const lo = Math.min(...y);
  const hi = Math.max(...y);
  let scale = heightM / Math.max(1e-6, hi - lo);
  let maxGrade = 0;
  for (let i = 0; i < n; i++) maxGrade = Math.max(maxGrade, Math.abs(y[wrapIdx(i + 1, n)] - y[i]) * scale / SAMPLE_SPACING_M);
  if (maxGrade > 0.06) scale *= 0.06 / maxGrade;
  return Array.from(y, (v) => (v - lo) * scale);
}

function estimateGear(kmh: number): number {
  return kmh < 85 ? 2 : kmh < 125 ? 3 : kmh < 165 ? 4 : kmh < 210 ? 5 : kmh < 255 ? 6 : kmh < 295 ? 7 : 8;
}

/** What the generator says about a circuit it built: for listings, for the Overlord's choices and for the tests */
export interface GeneratedStats {
  lengthM: number;
  turns: number;
  /** of the turns: hairpins, medium corners, fast sweeps, chicane turns */
  kinds: Record<CornerKind, number>;
  longestStraightM: number;
  minRadiusM: number;
  elevationM: number;
  /** nearest two stretches of road pass, centreline to centreline (m) */
  minClearanceM: number;
  /** reference lap of the speed profile (an open-wheeler on the racing line), s */
  refLapS: number;
  /** blueprints drawn before one passed every check */
  attempts: number;
}

export interface GeneratedTrack {
  id: string;
  spec: TrackSpec;
  name: string;
  place: string;
  /** track_data.json, the format every circuit uses (src/lib/track-data.ts reads it) */
  data: GeneratedTrackJson;
  stats: GeneratedStats;
}

/** The track_data.json a generated circuit writes; `track-data.ts` reads it as RawTrackJson */
export type GeneratedTrackJson = ReturnType<typeof dress>;

export class TrackGenerationError extends Error {}

/**
 * Builds the circuit a spec asks for. Throws `TrackGenerationError` only if no layout passes the checks in
 * `MAX_ATTEMPTS` draws (an extreme spec: many corners on a short lap); the spec's limits keep that rare.
 */
export function generateTrack(input: Partial<TrackSpec> & { seed: string }): GeneratedTrack {
  const spec = sanitizeSpec(input);
  const rng = makeRng(hashString(`${specId(spec)}:${spec.seed}`));
  const nameRng = makeRng(hashString(`name:${spec.seed}`));
  const named = circuitName(nameRng);
  const name = spec.name ?? named.name;
  const half = spec.widthM / 2;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const used = new Set<string>();
    const bp = drawBlueprint(rng, spec, used);
    if (!bp) continue;
    const closed = close(bp);
    if (!closed) continue;
    const trace = integrate(closed);
    if (Math.hypot(trace.endX, trace.endZ) > 1e-3) continue;
    const scale = spec.lengthM / trace.totalLen;
    if (scale < 0.72 || scale > 1.4) continue;
    const mainLen = (closed[0] as StraightSeg).len * scale;
    if (mainLen - START_OFFSET_M < MIN_RUN_TO_T1_M) continue;
    if (trace.turns.some((t) => t.seg.radiusM * scale < MIN_RADIUS_M)) continue;
    const samples = resample(trace, spec.lengthM, scale);
    const clear = sideClearance(samples, 90);
    // the road, the least run-off on both sides and a metre of barrier must fit between any two stretches
    if (clear.min < 2 * (half + MIN_RUNOFF_M) + 2) continue;
    const ro = racingLine(samples, half - 2.3);
    const speed = speedProfile(samples, ro);
    const ys = elevation(rng, samples.length, spec.elevationM);
    const data = dress({ spec, name, place: named.place, samples, trace, scale, ro, speed, ys, clear, mainLen });
    const kinds: Record<CornerKind, number> = { hairpin: 0, medium: 0, fast: 0, chicane: 0 };
    for (const t of trace.turns) kinds[t.seg.corner]++;
    let longest = mainLen;
    for (const s of closed) if (s.kind === "straight") longest = Math.max(longest, s.len * scale);
    return {
      id: specId(spec),
      spec,
      name,
      place: named.place,
      data,
      stats: {
        lengthM: spec.lengthM,
        turns: trace.turns.length,
        kinds,
        longestStraightM: Math.round(longest),
        minRadiusM: round(Math.min(...trace.turns.map((t) => t.seg.radiusM * scale)), 1),
        elevationM: round(Math.max(...ys) - Math.min(...ys), 1),
        minClearanceM: round(clear.min, 1),
        refLapS: round(speed.lapS, 2),
        attempts: attempt,
      },
    };
  }
  throw new TrackGenerationError(`No layout for ${JSON.stringify(spec)} passed the checks in ${MAX_ATTEMPTS} draws`);
}

interface DressInput {
  spec: TrackSpec;
  name: string;
  place: string;
  samples: Sample[];
  trace: ReturnType<typeof integrate>;
  scale: number;
  ro: number[];
  speed: ReturnType<typeof speedProfile>;
  ys: number[];
  clear: ReturnType<typeof sideClearance>;
  mainLen: number;
}

/** Everything the simulator reads besides the centreline: sectors, gates, grid, cameras, kerbs, walls, turns */
function dress({ spec, name, place, samples, trace, scale, ro, speed, ys, clear, mainLen }: DressInput) {
  const L = spec.lengthM;
  const n = samples.length;
  const half = spec.widthM / 2;
  const { vKmh, gas, brk } = speed;
  const at = (s: number) => Math.round((((s % L) + L) % L) / SAMPLE_SPACING_M) % n;
  const wrapS = (v: number) => ((v % L) + L) % L;
  const turns = trace.turns.map((t) => ({
    ...t,
    startS: wrapS(t.startS * scale - START_OFFSET_M),
    endS: wrapS(t.endS * scale - START_OFFSET_M),
    apexS: wrapS(t.apexS * scale - START_OFFSET_M),
    radiusM: t.seg.radiusM * scale,
  }));

  // Sector lines near a third and two thirds of the lap, moved onto a straight where one is close
  const onStraight = (target: number): number => {
    for (let d = 0; d < L / 6; d += SAMPLE_SPACING_M) {
      for (const s of [target + d, target - d]) if (samples[at(s)].turn === 0) return wrapS(Math.round(s / 5) * 5);
    }
    return Math.round(target / 5) * 5;
  };
  const sec2 = onStraight(L / 3);
  const sec3 = onStraight((2 * L) / 3);
  const sectorOf = (s: number): 1 | 2 | 3 => (s < sec2 ? 1 : s < sec3 ? 2 : 3);

  const gate = (s: number) => {
    const p = samples[at(s)];
    const y = round(ys[at(s)], 3);
    return {
      s: round(s, 1),
      left: [round(p.x - p.rx * half), y, round(p.z - p.rz * half)],
      right: [round(p.x + p.rx * half), y, round(p.z + p.rz * half)],
      normal: [round(p.tx, 5), 0, round(p.tz, 5)],
    };
  };
  const sectors = [
    { id: 1, startS: 0, endS: sec2, gate: gate(0) },
    { id: 2, startS: sec2, endS: sec3, gate: gate(sec2) },
    { id: 3, startS: sec3, endS: L, gate: gate(sec3) },
  ];
  const nCheck = Math.max(10, Math.round(L / 200));
  const checkpoints = Array.from({ length: nCheck }, (_, id) => {
    const g = gate(Math.round((id * L) / nCheck / 5) * 5);
    return { id, s: g.s, left: g.left, right: g.right, normal: g.normal };
  });

  const spawnGrid = Array.from({ length: GRID_SLOTS }, (_, i) => {
    const slot = i + 1;
    const s = L - GRID_POLE_BACK_M - i * GRID_SPACING_M;
    const lateral = slot % 2 === 1 ? GRID_LATERAL_M : -GRID_LATERAL_M;
    const lo = Math.floor(s / SAMPLE_SPACING_M) % n;
    const hi = (lo + 1) % n;
    const t = s / SAMPLE_SPACING_M - Math.floor(s / SAMPLE_SPACING_M);
    const a = samples[lo];
    const b = samples[hi];
    const x = a.x + (b.x - a.x) * t + a.rx * lateral;
    const z = a.z + (b.z - a.z) * t + a.rz * lateral;
    const y = ys[lo] + (ys[hi] - ys[lo]) * t;
    return {
      slot,
      s: round(s, 2),
      lateral: round(lateral, 2),
      position: [round(x), round(y, 3), round(z)],
      yawRad: round(Math.atan2(a.tx, a.tz), 5),
      forward: [round(a.tx, 5), 0, round(a.tz, 5)],
    };
  });

  const turnMeta = turns.map((t) => {
    let minV = Infinity;
    const i0 = Math.floor(t.startS / SAMPLE_SPACING_M);
    let i1 = Math.ceil(t.endS / SAMPLE_SPACING_M);
    if (i1 < i0) i1 += n;
    for (let i = i0; i <= i1; i++) minV = Math.min(minV, vKmh[wrapIdx(i, n)]);
    const dir = t.seg.angleDeg > 0 ? "right" : "left";
    const r = Math.round(t.radiusM);
    const deg = Math.round(Math.abs(t.seg.angleDeg));
    const apex = Math.round(minV);
    const gear = estimateGear(apex);
    return {
      number: t.seg.number,
      name: `Turn ${t.seg.number} - ${t.seg.complexName}`,
      complexName: t.seg.complexName,
      sector: sectorOf(t.apexS),
      elevationM: round(ys[at(t.apexS)], 1),
      bankingDeg: 0,
      apexSpeedKmh: apex,
      gear,
      direction: dir,
      radiusM: r,
      angleDeg: deg,
      description: `${dir === "right" ? "Right" : "Left"}-hander, ${deg} deg at R=${r} m, apex ${apex} km/h in gear ${gear}.`,
      sApprox: Math.round(t.apexS),
    };
  });

  // DRS on the main straight, from just past the line to well before turn 1
  const runToT1 = mainLen - START_OFFSET_M;
  const drsEnd = Math.max(80, Math.min(runToT1 - 90, 600));
  const drsZones = [{ id: "DRS_1", detection: round((L - 300) / L, 4), start: round(20 / L, 4), end: round(drsEnd / L, 4) }];

  const nCams = Math.min(16, Math.max(6, Math.round(L / 300)));
  const cameras = Array.from({ length: nCams }, (_, c) => {
    const midS = ((c + 0.5) / nCams) * L;
    const p = samples[at(midS)];
    const look = samples[at(midS - 35)];
    const side = p.k >= 0 ? -1 : 1;
    const camX = p.x + p.rx * side * (half + 13);
    const camZ = p.z + p.rz * side * (half + 13);
    const camY = ys[at(midS)] + 8;
    const lookY = ys[at(midS - 35)] + 1;
    const dx = look.x - camX;
    const dy = lookY - camY;
    const dz = look.z - camZ;
    const dl = Math.hypot(dx, dy, dz) || 1;
    return {
      name: `CAM_${c + 1}`,
      position: [round(camX), round(camY, 2), round(camZ)],
      forward: [round(dx / dl, 5), round(dy / dl, 5), round(dz / dl, 5)],
      up: [0, 1, 0],
      minFov: 16,
      maxFov: 46,
      inPoint: round(c / nCams, 4),
      outPoint: round((c + 1) / nCams, 4),
    };
  });

  // Kerbs: inside of every corner, outside for a stretch past its exit
  const kL = new Uint8Array(n);
  const kR = new Uint8Array(n);
  for (const t of turns) {
    const right = t.seg.angleDeg > 0;
    const inside = right ? kR : kL;
    const outside = right ? kL : kR;
    let a = Math.floor((t.startS + 10) / SAMPLE_SPACING_M);
    let b = Math.ceil((t.endS - 5) / SAMPLE_SPACING_M);
    if (b < a) b += n;
    for (let i = a; i <= b; i++) inside[wrapIdx(i, n)] = 1;
    a = Math.floor((t.endS - 15) / SAMPLE_SPACING_M);
    b = Math.ceil((t.endS + 25) / SAMPLE_SPACING_M);
    if (b < a) b += n;
    for (let i = a; i <= b; i++) outside[wrapIdx(i, n)] = 1;
  }

  // Walls: the default run-off, tucked inside tight apexes, and never past half way to another stretch of road
  const full = half + RUNOFF_M;
  const least = half + MIN_RUNOFF_M;
  const rawL = new Float64Array(n);
  const rawR = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const k = samples[i].k;
    rawL[i] = k < -1e-4 ? Math.min(full, Math.max(half + 4, 0.65 / Math.abs(k))) : full;
    rawR[i] = k > 1e-4 ? Math.min(full, Math.max(half + 4, 0.65 / Math.abs(k))) : full;
  }
  const smooth = (arr: Float64Array, cap: Float64Array): Float64Array => {
    const out = new Float64Array(arr);
    const tmp = new Float64Array(n);
    for (let pass = 0; pass < 6; pass++) {
      for (let i = 0; i < n; i++) tmp[i] = 0.25 * out[wrapIdx(i - 1, n)] + 0.5 * out[i] + 0.25 * out[wrapIdx(i + 1, n)];
      for (let i = 0; i < n; i++) out[i] = Math.min(tmp[i], cap[i]);
    }
    return out;
  };
  const capL = new Float64Array(n);
  const capR = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    capL[i] = Math.max(least, Math.min(full, clear.left[i] / 2 - 1));
    capR[i] = Math.max(least, Math.min(full, clear.right[i] / 2 - 1));
  }
  const wallL = smooth(Float64Array.from(rawL, (v, i) => Math.min(v, capL[i])), capL);
  const wallR = smooth(Float64Array.from(rawR, (v, i) => Math.min(v, capR[i])), capR);

  const left: number[][] = [];
  const right: number[][] = [];
  const wallLeft: number[][] = [];
  const wallRight: number[][] = [];
  const rawSamples = samples.map((p, i) => {
    const y = round(ys[i], 3);
    const wl = round(wallL[i], 2);
    const wr = round(wallR[i], 2);
    left.push([round(p.x - p.rx * half), y, round(p.z - p.rz * half)]);
    right.push([round(p.x + p.rx * half), y, round(p.z + p.rz * half)]);
    wallLeft.push([round(p.x - p.rx * wl), y, round(p.z - p.rz * wl)]);
    wallRight.push([round(p.x + p.rx * wr), y, round(p.z + p.rz * wr)]);
    return {
      s: p.s,
      p: [round(p.x), y, round(p.z)],
      r: [round(p.x + p.rx * ro[i]), y, round(p.z + p.rz * ro[i])],
      t: [round(p.tx, 5), 0, round(p.tz, 5)],
      yProf: LAT_PROFILE_OFFSETS.map(() => y),
      ro: round(ro[i], 3),
      w: spec.widthM,
      b: 0,
      g: 1,
      v: vKmh[i],
      gas: gas[i],
      brk: brk[i],
      sec: sectorOf(p.s),
      turn: p.turn,
      zone: p.turn === 0 ? "straight" : "corner",
      kL: kL[i],
      kR: kR[i],
      rL: round(wl - half, 2),
      rR: round(wr - half, 2),
      gL: 0,
      gR: 0,
      wL: wl,
      wR: wr,
      roGt3: round(ro[i], 3),
    };
  });

  const yMin = Math.min(...ys);
  const yMax = Math.max(...ys);
  return {
    metadata: {
      name,
      shortName: name,
      description: `Generated ${spec.character} circuit, ${(L / 1000).toFixed(2)} km and ${turns.length} turns, from seed "${spec.seed}".`,
      country: "Overline",
      city: place,
      lengthMeters: L,
      widthMeters: `${spec.widthM}m`,
      pitboxes: 0,
      direction: spec.direction,
      geotags: [] as string[],
      author: "Overline track generator (src/lib/trackgen)",
      originOffset: [0, 0, 0],
      latProfileOffsets: LAT_PROFILE_OFFSETS,
      sampleSpacingM: SAMPLE_SPACING_M,
      elevationRangeM: [round(yMin, 2), round(yMax, 2)],
      baseAltitudeM: 0,
      surfaces: { roadGrip: 1, tarmacGrip: 0.78, kerbGrip: 0.96 },
      surfaceTable: { kerb: { bumpHeightM: 0.016, bumpLengthM: 0.8, bumpRise: 0.8125 } },
      otherLayoutRoads: [] as unknown[],
      generator: { spec },
    },
    drsZones,
    cameras,
    turns: turnMeta,
    sectors,
    checkpoints,
    spawnGrid,
    pitLane: { none: true },
    boundaries: { spacingM: SAMPLE_SPACING_M, left, right, wallLeft, wallRight },
    samples: rawSamples,
  };
}
