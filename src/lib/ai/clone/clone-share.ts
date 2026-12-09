/**
 * Overline's shareable ghost clones: a player's clone as a small file a friend can race.
 *
 * A clone file carries the player's clean laps of one circuit in one car (as clone-laps.ts keeps them: speed, braking
 * and their racing line every 5 m), and their player model when they have one (overlord/player-model.ts, with its
 * small neural clone), which lets the clone race on any circuit, carried over the way the Overlord carries the
 * player's own. Nothing else: no account, no name but the one they chose to show.
 *
 * A file from someone else is data from outside: `parseSharedClone` checks every field and size before anything is
 * kept, and a file that fails is refused whole. Imported clones are kept in this browser (up to SHARED_KEPT); up to
 * SHARED_PER_RACE race at once, each in an AI car's place, as the player's own clone does.
 */
import { CLONE_LAPS_KEPT, CLONE_MIN_LAPS, CLONE_TRACE_STEP_M, cloneLapsFor, cloneReady, type CloneLap } from "./clone-laps";
import type { PlayerModel } from "@/lib/ai/overlord/player-model";
import type { AiDriverDef } from "@/lib/sim/ai-drivers";

export const CLONE_FILE_FORMAT = "overline-clone";
export const CLONE_FILE_VERSION = 1;
/** Largest clone file taken (a 7 km circuit's ten laps with lines is about 250 kB) */
export const CLONE_FILE_MAX_BYTES = 2_000_000;
/** Imported clones kept, and how many race at once */
export const SHARED_KEPT = 24;
export const SHARED_PER_RACE = 3;

export interface SharedClone {
  format: typeof CLONE_FILE_FORMAT;
  version: typeof CLONE_FILE_VERSION;
  /** Who it is, as they chose to be shown */
  name: string;
  /** Three letters on the timing tower */
  code: string;
  color: string;
  createdAt: number;
  /** The circuit and car its laps are of (absent: a model only) */
  trackId?: string;
  trackName?: string;
  vehicle?: string;
  laps?: CloneLap[];
  /** Their player model: a clone of them on any circuit */
  model?: PlayerModel;
}

/** A shared clone kept in this browser */
export interface KeptClone extends SharedClone {
  /** This browser's id for it */
  id: string;
  importedAt: number;
}

const KEY = "overline.sharedClones.v1";

/** A tower code from a name: its first three letters, else its initials padded with X */
export function codeOf(name: string): string {
  const letters = name.normalize("NFKD").replace(/[^A-Za-z]/g, "").toUpperCase();
  return (letters + "XXX").slice(0, 3);
}

/**
 * The player's clone as a file, for `trackId` in `vehicle`: their laps there when they have enough clean ones, and
 * their player model when the Overlord has one. Null with neither
 */
export function exportClone(opts: { trackId: string; trackName?: string; vehicle: string; name: string; color?: string; model?: PlayerModel | null }): SharedClone | null {
  const laps = cloneLapsFor(opts.trackId, opts.vehicle).filter((l) => l.valid).slice(-CLONE_LAPS_KEPT);
  const withLaps = cloneReady(laps);
  if (!withLaps && !opts.model) return null;
  const name = opts.name.trim().slice(0, 40) || "Driver";
  return {
    format: CLONE_FILE_FORMAT,
    version: CLONE_FILE_VERSION,
    name,
    code: codeOf(name),
    color: /^#[0-9a-f]{6}$/i.test(opts.color ?? "") ? opts.color! : "#7ad7ff",
    createdAt: Date.now(),
    ...(withLaps ? { trackId: opts.trackId, ...(opts.trackName ? { trackName: opts.trackName.slice(0, 80) } : {}), vehicle: opts.vehicle, laps } : {}),
    ...(opts.model ? { model: opts.model } : {}),
  };
}

/** A clone file's name: who, where, and the extension the importer looks for */
export function cloneFileName(c: SharedClone): string {
  const part = (s: string) => s.replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "clone";
  return `${part(c.name)}-${part(c.trackName ?? c.trackId ?? "anywhere")}.overline-clone.json`;
}

const finite = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const numArray = (v: unknown, n: number, lo: number, hi: number): v is number[] => Array.isArray(v) && v.length === n && v.every((x) => finite(x, lo, hi));

function checkLap(l: unknown, trackId: string, vehicle: string): CloneLap | string {
  if (!l || typeof l !== "object") return "a lap is not an object";
  const o = l as Record<string, unknown>;
  if (o.trackId !== trackId || o.vehicle !== vehicle) return "a lap is of another circuit or car";
  if (!finite(o.lengthM, 200, 50_000)) return "a lap's length is out of range";
  if (!finite(o.lapTimeMs, 5_000, 3_600_000)) return "a lap's time is out of range";
  const bins = Math.floor((o.lengthM as number) / CLONE_TRACE_STEP_M);
  if (!numArray(o.speed, bins, 0, 150)) return "a lap's speeds do not match its length";
  if (!numArray(o.brake, bins, 0, 1)) return "a lap's braking does not match its length";
  if (o.lat !== undefined && !numArray(o.lat, bins, -60, 60)) return "a lap's line does not match its length";
  return {
    trackId,
    vehicle,
    lengthM: o.lengthM as number,
    lapTimeMs: o.lapTimeMs as number,
    valid: true,
    recordedAt: finite(o.recordedAt, 0, 1e14) ? (o.recordedAt as number) : 0,
    speed: [...(o.speed as number[])],
    brake: [...(o.brake as number[])],
    ...(o.lat !== undefined ? { lat: [...(o.lat as number[])] } : {}),
  };
}

function checkModel(m: unknown): PlayerModel | string {
  if (!m || typeof m !== "object") return "the player model is not an object";
  const o = m as Record<string, unknown>;
  const band = (b: unknown): boolean => b === null || (typeof b === "object" && b !== null && finite((b as Record<string, unknown>).apexScale, 0.3, 1.2) && finite((b as Record<string, unknown>).brakeMargin, 0, 1) && finite((b as Record<string, unknown>).corners, 0, 10_000));
  const bands = o.bands as Record<string, unknown> | undefined;
  if (!bands || !band(bands.slow) || !band(bands.medium) || !band(bands.fast) || !band(o.overall) || o.overall === null) return "the player model's corners are out of range";
  if (!finite(o.consistency, 0, 1) || !finite(o.mistakesPerLap, 0, 1) || !finite(o.circuits, 0, 10_000) || !finite(o.laps, 0, 1e6)) return "the player model's numbers are out of range";
  const model: PlayerModel = {
    bands: { slow: bands.slow as PlayerModel["bands"]["slow"], medium: bands.medium as PlayerModel["bands"]["medium"], fast: bands.fast as PlayerModel["bands"]["fast"] },
    overall: o.overall as PlayerModel["overall"],
    consistency: o.consistency as number,
    mistakesPerLap: o.mistakesPerLap as number,
    circuits: o.circuits as number,
    laps: o.laps as number,
  };
  if (o.net !== undefined) {
    const n = o.net as Record<string, unknown>;
    const mat = (v: unknown, rows: number, cols: number) => Array.isArray(v) && v.length === rows && v.every((r) => numArray(r, cols, -1e3, 1e3));
    const use = n.use;
    const k = Array.isArray(use) ? use.length : 0;
    const h = Array.isArray(n.b1) ? n.b1.length : 0;
    const ok =
      n.version === 1 &&
      k >= 1 && k <= 4 && (use as unknown[]).every((f) => Number.isInteger(f) && (f as number) >= 0 && (f as number) < 4) &&
      h >= 1 && h <= 32 &&
      numArray(n.mean, k, -1e4, 1e4) && numArray(n.sd, k, 1e-6, 1e4) && numArray(n.lo, k, -1e3, 1e3) && numArray(n.hi, k, -1e3, 1e3) &&
      mat(n.w1, h, k) && numArray(n.b1, h, -1e3, 1e3) && mat(n.w2, h, h) && numArray(n.b2, h, -1e3, 1e3) && mat(n.w3, 2, h) && numArray(n.b3, 2, -1e3, 1e3) &&
      finite(n.corners, 0, 1e5) && finite(n.circuits, 0, 1e4) && finite(n.trainMae, 0, 1) &&
      (n.cvMae === undefined || finite(n.cvMae, 0, 1)) && (n.bandsCvMae === undefined || finite(n.bandsCvMae, 0, 1));
    if (!ok) return "the player model's network is malformed";
    model.net = JSON.parse(JSON.stringify(n)) as PlayerModel["net"];
  }
  return model;
}

/** A clone file checked field by field: the clone, or why it was refused */
export function parseSharedClone(text: string): SharedClone | { error: string } {
  if (text.length > CLONE_FILE_MAX_BYTES) return { error: "the file is too large to be a clone" };
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { error: "the file is not a clone file (not JSON)" };
  }
  if (!v || typeof v !== "object") return { error: "the file is not a clone file" };
  const o = v as Record<string, unknown>;
  if (o.format !== CLONE_FILE_FORMAT) return { error: "the file is not an Overline clone" };
  if (o.version !== CLONE_FILE_VERSION) return { error: `clone files of version ${String(o.version)} are not read by this version of the game` };
  if (!str(o.name, 40)) return { error: "the clone has no name" };
  const name = (o.name as string).replace(/[\u0000-\u001f<>]/g, "").trim() || "Driver";
  const out: SharedClone = {
    format: CLONE_FILE_FORMAT,
    version: CLONE_FILE_VERSION,
    name,
    code: typeof o.code === "string" && /^[A-Z]{3}$/.test(o.code) ? o.code : codeOf(name),
    color: typeof o.color === "string" && /^#[0-9a-f]{6}$/i.test(o.color) ? o.color : "#7ad7ff",
    createdAt: finite(o.createdAt, 0, 1e14) ? (o.createdAt as number) : 0,
  };
  if (o.laps !== undefined) {
    if (!str(o.trackId, 120) || !str(o.vehicle, 60) || !/^[\w.-]+$/.test(o.trackId as string) || !/^[\w.-]+$/.test(o.vehicle as string)) return { error: "the clone's circuit or car is not named" };
    if (!Array.isArray(o.laps) || o.laps.length > CLONE_LAPS_KEPT) return { error: "the clone has too many laps" };
    const laps: CloneLap[] = [];
    for (const l of o.laps) {
      const r = checkLap(l, o.trackId as string, o.vehicle as string);
      if (typeof r === "string") return { error: r };
      laps.push(r);
    }
    if (laps.length < CLONE_MIN_LAPS) return { error: `the clone needs ${CLONE_MIN_LAPS} clean laps` };
    out.trackId = o.trackId as string;
    out.vehicle = o.vehicle as string;
    if (str(o.trackName, 80)) out.trackName = (o.trackName as string).replace(/[\u0000-\u001f<>]/g, "");
    out.laps = laps;
  }
  if (o.model !== undefined) {
    const m = checkModel(o.model);
    if (typeof m === "string") return { error: m };
    out.model = m;
  }
  if (!out.laps && !out.model) return { error: "the clone has neither laps nor a player model" };
  return out;
}

function read(): KeptClone[] {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return Array.isArray(v) ? (v as KeptClone[]) : [];
  } catch {
    return [];
  }
}

function write(list: KeptClone[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

/** The clones imported into this browser, newest first */
export function sharedClones(): KeptClone[] {
  return read();
}

/** Keeps an imported clone (a newer one from the same person for the same circuit and car replaces it) */
export function keepSharedClone(c: SharedClone): KeptClone | null {
  const same = (k: KeptClone) => k.name === c.name && k.trackId === c.trackId && k.vehicle === c.vehicle;
  const kept: KeptClone = { ...c, id: `sc-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`, importedAt: Date.now() };
  const list = [kept, ...read().filter((k) => !same(k))].slice(0, SHARED_KEPT);
  return write(list) ? kept : null;
}

export function forgetSharedClone(id: string): void {
  write(read().filter((k) => k.id !== id));
}

/**
 * The imported clones that race here: those with laps of this circuit in this car first, then those with a player
 * model (raced anywhere, carried over); at most SHARED_PER_RACE, each with a tower code of its own
 */
export function sharedRivalsFor(trackId: string, vehicle: string, taken: readonly string[] = []): AiDriverDef[] {
  const list = read();
  const here = list.filter((c) => c.trackId === trackId && c.vehicle === vehicle && c.laps?.length);
  const anywhere = list.filter((c) => !here.includes(c) && c.model);
  const used = new Set(taken);
  const out: AiDriverDef[] = [];
  for (const c of [...here, ...anywhere].slice(0, SHARED_PER_RACE)) {
    let code = c.code;
    for (let i = 0; used.has(code) && i < 26; i++) code = code.slice(0, 2) + String.fromCharCode(65 + i);
    used.add(code);
    const base = { code, name: `${c.name} (clone)`, teamColorHex: c.color, pace: 1 };
    out.push(here.includes(c) ? { ...base, cloneLaps: c.laps } : { ...base, clonePlayer: c.model });
  }
  return out;
}
