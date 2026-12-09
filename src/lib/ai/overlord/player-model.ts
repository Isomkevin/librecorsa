/**
 * Overline's Overlord, part one: what it knows about how the player drives, in terms that carry over to circuits they
 * have never driven.
 *
 * A ghost clone (ai/clone) is fitted per circuit and car: for every corner, the player's speed through it over the
 * car's limit there (`apexScale`) and how much gentler than the car's full braking they stop for it (`brakeMargin`).
 * Both are relative to the car's limit, so they compare across circuits and cars. The player model pools every clone
 * the player has, sorted by the kind of corner: slow, medium and fast, by the car's own limit speed at the apex. A
 * player who loses most to the limit in slow corners does so on a circuit they have never seen too, which is what
 * lets the Overlord (a) find the kind of corner they are weakest in, (b) pick circuits rich in it, and (c) build a
 * clone of them for a circuit they have never driven (`transferClone`) and test the race against it before they do.
 *
 * Pure and deterministic: no storage, no sim, no network.
 */
import type { CloneCorner, CloneProfile } from "@/lib/ai/clone/clone-fit";
import { CLONE_BOUNDS } from "@/lib/ai/clone/clone-fit";
import { inSection, type TrackSection } from "@/lib/sim/ai-tuning";
import { cornerFeatures, predictCorner, trainCornerNet, type CornerNet, type CornerSample } from "@/lib/ai/clone/corner-net";

export type CornerBand = "slow" | "medium" | "fast";
export const CORNER_BANDS: readonly CornerBand[] = ["slow", "medium", "fast"];

/** Band edges on the car's limit speed at the apex (m/s): below 90 km/h slow, above 160 km/h fast */
export const BAND_EDGES_MS = { slowBelow: 25, fastAbove: 44.5 } as const;
export const bandOf = (vApexMs: number): CornerBand =>
  vApexMs < BAND_EDGES_MS.slowBelow ? "slow" : vApexMs > BAND_EDGES_MS.fastAbove ? "fast" : "medium";

/** The car's limit speed at each corner's apex: the lowest point of its limit profile in the section (m/s) */
export function sectionApexSpeeds(sections: readonly TrackSection[], base: ArrayLike<number>, L: number): number[] {
  const n = base.length;
  return sections.map((sec) => {
    let v = Infinity;
    for (let i = 0; i < n; i++) if (inSection(((i + 0.5) * L) / n, sec.fromM, sec.toM, L)) v = Math.min(v, base[i]);
    return Number.isFinite(v) ? v : NaN;
  });
}

export interface BandSkill {
  /** Median speed through this kind of corner over the car's limit there */
  apexScale: number;
  /** Median gentleness of the stop into it (0: the car's full braking) */
  brakeMargin: number;
  /** Corner readings behind it (corners × circuits) */
  corners: number;
}

export interface PlayerModel {
  bands: Record<CornerBand, BandSkill | null>;
  /** Every corner pooled: the fallback for a band the player has no reading of */
  overall: BandSkill;
  consistency: number;
  mistakesPerLap: number;
  /** Circuit-and-car pairs and clean laps it was built from */
  circuits: number;
  laps: number;
  /** The small neural clone (ai/clone/corner-net.ts), when there were corners enough to train it */
  net?: CornerNet;
}

/** One fitted clone and the car's apex speeds of its corners (same order as `profile.corners`) */
export interface FittedCircuit {
  trackId: string;
  vehicle: string;
  profile: CloneProfile;
  apexSpeeds: readonly number[];
  /** Each corner as the neural clone sees it (corner-net.ts `cornerFeatures`), same order; absent: no network */
  features?: readonly number[][];
}

const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const round = (v: number) => Math.round(v * 1000) / 1000;

function skillOf(corners: { c: CloneCorner }[]): BandSkill | null {
  if (!corners.length) return null;
  return {
    apexScale: round(median(corners.map((x) => x.c.apexScale))),
    brakeMargin: round(median(corners.map((x) => x.c.brakeMargin))),
    corners: corners.length,
  };
}

/** The player model from every clone the player has; null with none */
export function buildPlayerModel(fits: readonly FittedCircuit[]): PlayerModel | null {
  const usable = fits.filter((f) => f.profile.corners.length === f.apexSpeeds.length && f.profile.lapsUsed > 0);
  if (!usable.length) return null;
  const pooled: Record<CornerBand, { c: CloneCorner }[]> = { slow: [], medium: [], fast: [] };
  const all: { c: CloneCorner }[] = [];
  for (const f of usable) {
    f.profile.corners.forEach((c, i) => {
      const v = f.apexSpeeds[i];
      if (!(v > 0) || c.samples < 2) return;
      pooled[bandOf(v)].push({ c });
      all.push({ c });
    });
  }
  const overall = skillOf(all);
  if (!overall) return null;
  const laps = usable.reduce((a, f) => a + f.profile.lapsUsed, 0);
  const w = (f: FittedCircuit) => f.profile.lapsUsed / laps;
  // the neural clone, from every corner read on at least two laps, kept only where it predicts the player's corners
  // better than the bands do (cross-validated on their own corners: some drivers really do change in steps)
  const net = neuralClone(usable);
  return {
    ...(net ? { net } : {}),
    bands: { slow: skillOf(pooled.slow), medium: skillOf(pooled.medium), fast: skillOf(pooled.fast) },
    overall,
    consistency: round(usable.reduce((a, f) => a + f.profile.consistency * w(f), 0)),
    mistakesPerLap: round(usable.reduce((a, f) => a + f.profile.mistakesPerLap * w(f), 0)),
    circuits: usable.length,
    laps,
  };
}

interface BandedSample extends CornerSample {
  band: CornerBand;
  circuit: number;
}

/** Trains the neural clone and cross-validates it against the bands; null with too few corners */
function neuralClone(fits: readonly FittedCircuit[]): CornerNet | null {
  const withFeatures = fits.filter((f) => f.features?.length === f.profile.corners.length);
  const samples: BandedSample[] = [];
  withFeatures.forEach((f, k) =>
    f.profile.corners.forEach((c, i) => {
      const v = f.apexSpeeds[i];
      if (c.samples >= 2 && v > 0) samples.push({ x: [...f.features![i]], apexScale: c.apexScale, brakeMargin: c.brakeMargin, band: bandOf(v), circuit: k });
    })
  );
  const net = trainCornerNet(samples, withFeatures.length);
  if (!net) return null;
  // folds: one circuit each when there are three or more, else every fourth corner
  const byCircuit = withFeatures.length >= 3;
  const folds = byCircuit ? withFeatures.length : 4;
  let netErr = 0;
  let bandErr = 0;
  let n = 0;
  for (let f = 0; f < folds; f++) {
    const held = samples.filter((s, i) => (byCircuit ? s.circuit === f : i % folds === f));
    const rest = samples.filter((s, i) => (byCircuit ? s.circuit !== f : i % folds !== f));
    if (!held.length) continue;
    const foldNet = trainCornerNet(rest, Math.max(2, withFeatures.length - (byCircuit ? 1 : 0)));
    const all = median(rest.map((s) => s.apexScale));
    const bandMed = (b: CornerBand) => {
      const xs = rest.filter((s) => s.band === b).map((s) => s.apexScale);
      return xs.length ? median(xs) : all;
    };
    for (const s of held) {
      bandErr += Math.abs(bandMed(s.band) - s.apexScale);
      netErr += Math.abs((foldNet ? predictCorner(foldNet, s.x).apexScale : bandMed(s.band)) - s.apexScale);
      n++;
    }
  }
  if (!n) return null;
  return { ...net, cvMae: round(netErr / n), bandsCvMae: round(bandErr / n) };
}

/** Whether a model's clone takes its corners from the network */
export const usesNet = (m: PlayerModel): boolean => m.net !== undefined && (m.net.cvMae ?? Infinity) < (m.net.bandsCvMae ?? 0);

/** What a band costs the player against the car's limit: speed given away, and a little for a gentle stop */
export const bandDeficit = (b: BandSkill): number => 1 - b.apexScale + 0.25 * b.brakeMargin;

export type Weakness =
  | { kind: "corners"; band: CornerBand; deficit: number; margin: number }
  | { kind: "consistency"; consistency: number }
  | { kind: "none" };

/** Readings a band needs before the Overlord trusts it */
export const MIN_BAND_CORNERS = 3;
/** How much worse than the player's next-best kind of corner a band must be to count as a weakness */
export const WEAKNESS_MARGIN = 0.02;

/**
 * Where the player loses most: the kind of corner furthest below the car's limit, when it is clearly worse than the
 * others; else their consistency when it is low; else none
 */
export function weaknessOf(m: PlayerModel): Weakness {
  const known = CORNER_BANDS.map((band) => ({ band, b: m.bands[band] })).filter(
    (x): x is { band: CornerBand; b: BandSkill } => x.b !== null && x.b.corners >= MIN_BAND_CORNERS
  );
  if (known.length >= 2) {
    const ranked = known.map((x) => ({ band: x.band, d: bandDeficit(x.b) })).sort((a, b) => b.d - a.d);
    const margin = ranked[0].d - ranked[1].d;
    if (margin >= WEAKNESS_MARGIN) return { kind: "corners", band: ranked[0].band, deficit: round(ranked[0].d), margin: round(margin) };
  }
  if (m.consistency < 0.8) return { kind: "consistency", consistency: m.consistency };
  return { kind: "none" };
}

const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, v));

/**
 * A clone of the player for a circuit they may never have driven: every corner taken as they take that kind of
 * corner elsewhere. `base` is the car's limit profile there, as for `fitClone`
 */
export function transferClone(m: PlayerModel, sections: readonly TrackSection[], base: ArrayLike<number>, L: number, opts: { bandsOnly?: boolean } = {}): CloneProfile {
  const apex = sectionApexSpeeds(sections, base, L);
  // the neural clone, when the model has one: each corner as the player takes corners like it
  if (usesNet(m) && !opts.bandsOnly) {
    const feats = cornerFeatures(sections, base, L);
    const corners: CloneCorner[] = sections.map((sec, i) => {
      const p = predictCorner(m.net!, feats[i]);
      return {
        label: sec.label,
        apexScale: round(clamp(p.apexScale, CLONE_BOUNDS.apexScale)),
        brakeMargin: round(clamp(p.brakeMargin, CLONE_BOUNDS.brakeMargin)),
        samples: m.net!.corners,
      };
    });
    return { corners, consistency: m.consistency, mistakesPerLap: m.mistakesPerLap, lapsUsed: m.laps, bestLapMs: 0, medianLapMs: 0 };
  }
  const corners: CloneCorner[] = sections.map((sec, i) => {
    const b = (apex[i] > 0 ? m.bands[bandOf(apex[i])] : null) ?? m.overall;
    return {
      label: sec.label,
      apexScale: round(clamp(b.apexScale, CLONE_BOUNDS.apexScale)),
      brakeMargin: round(clamp(b.brakeMargin, CLONE_BOUNDS.brakeMargin)),
      samples: b.corners,
    };
  });
  return { corners, consistency: m.consistency, mistakesPerLap: m.mistakesPerLap, lapsUsed: m.laps, bestLapMs: 0, medianLapMs: 0 };
}

/** How many of a circuit's corners are of each kind, by the car's limit there */
export function bandCounts(sections: readonly TrackSection[], base: ArrayLike<number>, L: number): Record<CornerBand, number> {
  const out: Record<CornerBand, number> = { slow: 0, medium: 0, fast: 0 };
  for (const v of sectionApexSpeeds(sections, base, L)) if (v > 0) out[bandOf(v)]++;
  return out;
}
