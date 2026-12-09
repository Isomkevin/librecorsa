/**
 * What a player made with the Cloud's creator tools (commerce.ts `generate`), kept in this browser and part of the
 * game from then on, offline included:
 *
 * - **Circuits**: the circuit generator answers with a spec for the game's own track generator (trackgen/spec.ts); the
 *   game builds it here, as it builds the Overlord's made circuits, and lists it with the rest.
 * - **Liveries**: the livery generator answers with a GT3 livery; it is painted by the GT3 livery engine onto the
 *   Overline GT, and joins the car's liveries.
 *
 * Both are data the game builds from: a made circuit races on the same physics as every other, a livery is paint.
 */
import { generateTrack } from "@/lib/trackgen/generate";
import { generatedTrackInfo, GENERATOR_CREDIT_AUTHOR } from "@/lib/trackgen/listing";
import { sanitizeSpec } from "@/lib/trackgen/spec";
import { registerCreatorTracks, type TrackInfo } from "@/lib/track-registry";
import { registerCreatorSkins, type CarSkin } from "@/lib/cars/car-registry";
import { registerGt3Liveries, type Gt3LiverySpec, type Gt3LiveryPattern } from "@/lib/render/gt3-livery-painter";
import type { GeneratedCircuit, GeneratedLivery } from "./commerce";

const CIRCUITS_KEY = "overline.creator.circuits.v1";
const LIVERIES_KEY = "overline.creator.liveries.v1";
/** The most of each kept: the oldest go */
const KEPT = 24;
/** The car the generated liveries are for */
export const CREATOR_LIVERY_CAR = "overline-gt";

export interface CreatorCircuit {
  name: string;
  spec: Omit<GeneratedCircuit, "name" | "story">;
  story: string;
  at: number;
}

export interface CreatorLivery extends GeneratedLivery {
  id: string;
  at: number;
}

const read = <T>(key: string): T[] => {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
};
const write = (key: string, v: unknown[]): void => {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* kept for this page only */
  }
};

// ---- circuits ----

const builtCircuits = new Map<string, TrackInfo>();

/** A made circuit's listing, built from its spec (once per page); null when the generator can't build it */
function circuitInfo(c: CreatorCircuit): TrackInfo | null {
  const key = JSON.stringify(c.spec);
  const hit = builtCircuits.get(key);
  if (hit) return hit;
  if (typeof URL === "undefined" || !("createObjectURL" in URL)) return null;
  try {
    const spec = sanitizeSpec({ ...c.spec, name: c.name });
    const g = generateTrack({ ...spec, seed: spec.seed });
    const url = URL.createObjectURL(new Blob([JSON.stringify(g.data)], { type: "application/json" }));
    const base = generatedTrackInfo(g);
    const info = {
      ...base,
      id: `made_${base.id}`,
      layout: "Made by you",
      dataUrl: url,
      credit: { ...base.credit, author: `You, with Overline Cloud (${GENERATOR_CREDIT_AUTHOR})` },
    } as TrackInfo;
    builtCircuits.set(key, info);
    return info;
  } catch {
    return null;
  }
}

export const creatorCircuits = (): CreatorCircuit[] => read<CreatorCircuit>(CIRCUITS_KEY);

function listCircuits(list: CreatorCircuit[]): TrackInfo[] {
  const infos = list.map(circuitInfo).filter((t): t is TrackInfo => t !== null);
  registerCreatorTracks(infos);
  return infos;
}

/** Builds a generated circuit, keeps it and lists it; its track's id, or null when it couldn't be built */
export function addCreatorCircuit(g: GeneratedCircuit): string | null {
  const { name, story, ...spec } = g;
  const c: CreatorCircuit = { name, spec, story, at: Date.now() };
  const info = circuitInfo(c);
  if (!info) return null;
  const list = [c, ...creatorCircuits().filter((x) => JSON.stringify(x.spec) !== JSON.stringify(spec))].slice(0, KEPT);
  write(CIRCUITS_KEY, list);
  listCircuits(list);
  return info.id;
}

export function removeCreatorCircuit(at: number): void {
  const list = creatorCircuits().filter((c) => c.at !== at);
  write(CIRCUITS_KEY, list);
  listCircuits(list);
}

// ---- liveries ----

const PATTERNS: readonly Gt3LiveryPattern[] = ["mamba", "iron_lynx_lime", "getspeed", "schubert", "express_75", "gruppem", "turner", "paul_miller", "rowe"];

function liverySpec(l: CreatorLivery): Gt3LiverySpec {
  const pattern = PATTERNS.includes(l.pattern as Gt3LiveryPattern) ? (l.pattern as Gt3LiveryPattern) : "getspeed";
  const s = l.sponsors;
  return {
    id: l.id,
    car: "overline-gt",
    name: `#${l.number} ${l.name}`,
    team: l.name,
    number: l.number,
    pattern,
    finish: l.finish,
    swatch: [l.primary, l.secondary, l.accent],
    primary: l.primary,
    secondary: l.secondary,
    accent: l.accent,
    highlight: "#ffffff",
    mirrorColor: l.secondary,
    wingColor: l.primary,
    wingText: l.name.toUpperCase().slice(0, 24),
    wingTextColor: l.secondary,
    carbonExposure: 0.6,
    plate: { bg: "#ffffff", text: "#0b0e13", headerBg: l.primary, headerText: l.secondary, headerLabel: "OVL", border: l.primary },
    sponsors: { door: s.door, doorSub: s.doorSub, hood: s.hood, hoodSub: s.hoodSub, rear: s.rear, fender: [s.fender[0] ?? "", s.fender[1] ?? "", s.fender[2] ?? ""] },
  };
}

export const creatorLiveries = (): CreatorLivery[] => read<CreatorLivery>(LIVERIES_KEY);

function listLiveries(list: CreatorLivery[]): void {
  registerGt3Liveries(list.map(liverySpec));
  const skins: CarSkin[] = list.map((l) => ({ id: l.id, name: `#${l.number} ${l.name} (yours)`, swatch: [l.primary, l.secondary, l.accent], procedural: l.id }));
  registerCreatorSkins(new Map([[CREATOR_LIVERY_CAR, skins]]));
}

/** Keeps a generated livery and adds it to the Overline GT's liveries; its id */
export function addCreatorLivery(g: GeneratedLivery): string {
  const id = `creator_gt_${Date.now().toString(36)}`;
  const list = [{ ...g, id, at: Date.now() }, ...creatorLiveries()].slice(0, KEPT);
  write(LIVERIES_KEY, list);
  listLiveries(list);
  return id;
}

export function removeCreatorLivery(id: string): void {
  const list = creatorLiveries().filter((l) => l.id !== id);
  write(LIVERIES_KEY, list);
  listLiveries(list);
}

/** Lists what was made before, as the game starts */
export function loadCreatorContent(): void {
  if (typeof window === "undefined") return;
  try {
    const circuits = creatorCircuits();
    if (circuits.length) listCircuits(circuits);
    const liveries = creatorLiveries();
    if (liveries.length) listLiveries(liveries);
  } catch {
    // nothing made, or the store unreadable: the game's own content is all there
  }
}
