/**
 * Overline's small neural clone: how a player takes a corner, as a function of the corner, learned from every corner
 * of every circuit they have laps of, so that a clone of them can be built for a circuit they have never driven.
 *
 * The parametric player model (overlord/player-model.ts) sorts corners into three kinds by the car's speed at the
 * apex and keeps the player's median for each: a corner at 26 m/s counts the same as one at 44 m/s, and the kind of
 * approach (from a long straight, or a short run from the corner before) counts for nothing. This network takes the
 * corner as four numbers (the car's limit speed at the apex and on the way in, the speed it sheds, how long the
 * corner is) and gives the player's two numbers for it (`apexScale`, `brakeMargin`, as clone-fit.ts reads them).
 *
 * Small on purpose: 4 inputs, two layers of 10, 2 outputs, 182 weights. It trains in a few hundredths of a second on
 * a few dozen corners, on any PC, deterministically (seeded weights, full-batch Adam, weight decay towards a smooth
 * answer), and travels as JSON with the player model. Too few corners, or circuits, and there is no network: the
 * corner bands carry the clone as before.
 */
import type { TrackSection } from "@/lib/sim/ai-tuning";
import { inSection } from "@/lib/sim/ai-tuning";
import { CLONE_BOUNDS } from "./clone-fit";

export const NET_INPUTS = 4;
/** The features read by default: apex speed and the speed shed (entry speed and length added little and cost range) */
export const DEFAULT_USE = [0, 2];
export const NET_HIDDEN = 10;
/** Corner readings, and circuits, a network needs before it is trained */
export const NET_MIN_CORNERS = 12;
export const NET_MIN_CIRCUITS = 2;

export interface CornerNet {
  version: 1;
  /** Which of the corner's features it reads (indices into `cornerFeatures`) */
  use: number[];
  /** Standardisation of the inputs, (x - mean) / sd, then held to the range it was trained on (no extrapolating) */
  mean: number[];
  sd: number[];
  lo: number[];
  hi: number[];
  /** Layer weights, row-major [out][in], and biases */
  w1: number[][];
  b1: number[];
  w2: number[][];
  b2: number[];
  w3: number[][];
  b3: number[];
  /** Corners and circuits it learned from, and its fit on them (mean absolute error of apexScale) */
  corners: number;
  circuits: number;
  trainMae: number;
  /**
   * How well it, and the corner bands, predicted corners held back from them (player-model.ts cross-validates both on
   * the player's own corners). The clone uses the network only where it predicted better
   */
  cvMae?: number;
  bandsCvMae?: number;
}

export interface CornerSample {
  x: number[];
  apexScale: number;
  brakeMargin: number;
}

/**
 * Each corner as the network sees it: the car's limit speed at the apex (m/s), the highest on the 250 m before the
 * corner, the speed between them, and the corner's length (m). `base` is the car's limit profile round the lap
 */
export function cornerFeatures(sections: readonly TrackSection[], base: ArrayLike<number>, L: number): number[][] {
  const n = base.length;
  const at = (s: number) => base[Math.min(n - 1, Math.max(0, Math.floor(((((s % L) + L) % L) / L) * n)))];
  return sections.map((sec) => {
    let vApex = Infinity;
    for (let i = 0; i < n; i++) if (inSection(((i + 0.5) * L) / n, sec.fromM, sec.toM, L)) vApex = Math.min(vApex, base[i]);
    if (!Number.isFinite(vApex)) vApex = at(sec.fromM);
    let vEntry = vApex;
    for (let d = 0; d <= 250; d += 5) vEntry = Math.max(vEntry, at(sec.fromM - d));
    const len = (((sec.toM - sec.fromM) % L) + L) % L;
    return [vApex, vEntry, vEntry - vApex, len];
  });
}

const sig = (v: number) => 1 / (1 + Math.exp(-v));
const A_LO = CLONE_BOUNDS.apexScale[0];
const A_SPAN = CLONE_BOUNDS.apexScale[1] - CLONE_BOUNDS.apexScale[0];
const M_SPAN = CLONE_BOUNDS.brakeMargin[1];

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Pass {
  z: number[];
  h1: number[];
  h2: number[];
  o: number[];
}

function forward(net: CornerNet, x: readonly number[]): Pass {
  const z = net.use.map((f, i) => Math.min(net.hi[i], Math.max(net.lo[i], (x[f] - net.mean[i]) / net.sd[i])));
  const h1 = net.w1.map((row, j) => Math.tanh(row.reduce((a, w, i) => a + w * z[i], net.b1[j])));
  const h2 = net.w2.map((row, j) => Math.tanh(row.reduce((a, w, i) => a + w * h1[i], net.b2[j])));
  const o = net.w3.map((row, j) => sig(row.reduce((a, w, i) => a + w * h2[i], net.b3[j])));
  return { z, h1, h2, o };
}

/** The player's corner, by the network: `apexScale` and `brakeMargin`, within CLONE_BOUNDS */
export function predictCorner(net: CornerNet, x: readonly number[]): { apexScale: number; brakeMargin: number } {
  const { o } = forward(net, x);
  return { apexScale: A_LO + A_SPAN * o[0], brakeMargin: M_SPAN * o[1] };
}

/** Trains a network on the player's corners; null with too few of them */
export function trainCornerNet(
  samples: readonly CornerSample[],
  circuits: number,
  opts: { seed?: number; epochs?: number; decay?: number; use?: number[]; huber?: number } = {}
): CornerNet | null {
  if (samples.length < NET_MIN_CORNERS || circuits < NET_MIN_CIRCUITS) return null;
  const r = rng(opts.seed ?? 1234);
  const use = opts.use ?? DEFAULT_USE;
  const init = (rows: number, cols: number) => Array.from({ length: rows }, () => Array.from({ length: cols }, () => (r() * 2 - 1) * Math.sqrt(1 / cols)));
  const mean = use.map((f) => samples.reduce((a, s) => a + s.x[f], 0) / samples.length);
  const sd = use.map((f, i) => Math.max(1e-3, Math.sqrt(samples.reduce((a, s) => a + (s.x[f] - mean[i]) ** 2, 0) / samples.length)));
  const zs = samples.map((s) => use.map((f, i) => (s.x[f] - mean[i]) / sd[i]));
  const net: CornerNet = {
    version: 1,
    use: [...use],
    mean,
    sd,
    lo: use.map((_, i) => Math.min(...zs.map((z) => z[i]))),
    hi: use.map((_, i) => Math.max(...zs.map((z) => z[i]))),
    w1: init(NET_HIDDEN, use.length),
    b1: new Array(NET_HIDDEN).fill(0),
    w2: init(NET_HIDDEN, NET_HIDDEN),
    b2: new Array(NET_HIDDEN).fill(0),
    w3: init(2, NET_HIDDEN),
    b3: [0, 0],
    corners: samples.length,
    circuits,
    trainMae: 0,
  };
  // targets on the outputs' own 0..1 scale
  const ys = samples.map((s) => [(s.apexScale - A_LO) / A_SPAN, s.brakeMargin / M_SPAN]);
  const params: { w: number[]; g: number[]; m: number[]; v: number[]; decay: boolean }[] = [];
  const flat = (mats: number[][], decay: boolean) => mats.forEach((row) => params.push({ w: row, g: new Array(row.length).fill(0), m: new Array(row.length).fill(0), v: new Array(row.length).fill(0), decay }));
  flat(net.w1, true);
  flat([net.b1], false);
  flat(net.w2, true);
  flat([net.b2], false);
  flat(net.w3, true);
  flat([net.b3], false);
  const [gw1, gb1, gw2, gb2, gw3, gb3] = [0, NET_HIDDEN, NET_HIDDEN + 1, 2 * NET_HIDDEN + 1, 2 * NET_HIDDEN + 2, 2 * NET_HIDDEN + 4];
  const lr = 0.02;
  const decay = opts.decay ?? 1e-3;
  const huber = opts.huber ?? 0.02;
  const epochs = opts.epochs ?? 1500;
  // brake margin is read less reliably than apex speed: it counts for less
  const outWeight = [1, 0.4];
  for (let ep = 1; ep <= epochs; ep++) {
    for (const p of params) p.g.fill(0);
    samples.forEach((s, k) => {
      const { z, h1, h2, o } = forward(net, s.x);
      // Huber loss: a reading far off (a corner misread) pulls no harder than one just off, as a median would
      const dO = o.map((v, j) => {
        const r0 = v - ys[k][j];
        const r1 = Math.abs(r0) < huber ? r0 : huber * Math.sign(r0);
        return ((2 * r1 * outWeight[j]) / samples.length) * v * (1 - v);
      });
      const dH2 = h2.map((h, i) => (1 - h * h) * dO.reduce((a, d, j) => a + d * net.w3[j][i], 0));
      const dH1 = h1.map((h, i) => (1 - h * h) * dH2.reduce((a, d, j) => a + d * net.w2[j][i], 0));
      dO.forEach((d, j) => {
        params[gw3 + j].g.forEach((_, i, g) => (g[i] += d * h2[i]));
        params[gb3].g[j] += d;
      });
      dH2.forEach((d, j) => {
        params[gw2 + j].g.forEach((_, i, g) => (g[i] += d * h1[i]));
        params[gb2].g[j] += d;
      });
      dH1.forEach((d, j) => {
        params[gw1 + j].g.forEach((_, i, g) => (g[i] += d * z[i]));
        params[gb1].g[j] += d;
      });
    });
    const c1 = 1 - 0.9 ** ep;
    const c2 = 1 - 0.999 ** ep;
    for (const p of params) {
      for (let i = 0; i < p.w.length; i++) {
        const g = p.g[i] + (p.decay ? decay * p.w[i] : 0);
        p.m[i] = 0.9 * p.m[i] + 0.1 * g;
        p.v[i] = 0.999 * p.v[i] + 0.001 * g * g;
        p.w[i] -= (lr * (p.m[i] / c1)) / (Math.sqrt(p.v[i] / c2) + 1e-8);
      }
    }
  }
  const round = (v: number) => Math.round(v * 1e5) / 1e5;
  for (const mats of [net.w1, net.w2, net.w3, [net.b1, net.b2, net.b3]]) mats.forEach((row) => row.forEach((v, i) => (row[i] = round(v))));
  net.trainMae = Math.round((samples.reduce((a, s) => a + Math.abs(predictCorner(net, s.x).apexScale - s.apexScale), 0) / samples.length) * 1e4) / 1e4;
  return net;
}
