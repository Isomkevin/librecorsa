/**
 * The preset a device plays on, chosen by the game until the player picks one (GraphicsSettings.presetAuto), so the
 * game runs on a weak PC and looks better the better the PC is, with nobody opening the settings.
 *
 * The tiers, cheapest first: Minimum (Low with more taken away: GraphicsSettings.minimum), Low, Medium, High, Ultra
 * (WebGPU desktops only). Graphics only: the simulation, the AI and lap validity are the same on every tier.
 *
 *   - First start, and whenever the GPU changes (a new card, graphics acceleration turned back on): the tier the GPU's
 *     class suits (startTier): a CPU rasteriser Minimum, an older Intel chip Low, any other desktop High, a phone or
 *     tablet Medium.
 *   - After each session, what automatic quality saw (QualityGovernor.sessionRecord) is kept here (recordSession) and
 *     folded in at the next page start (planStart), so a session that ends with the tab closed still counts:
 *       up a tier: PROMOTE_ROOM_MS of driving, over sessions, where the frames were fine with room to spare and nothing
 *         was turned down, and no session slow since on this tier;
 *       down a tier: a session of at least DEMOTE_DRIVING_MS that stayed slow with every step automatic quality has
 *         already taken. The tier it came down from becomes this GPU's ceiling: never offered again on this GPU.
 *   - The player's own preset (presetAuto false) is never changed: a step up the game would have taken is offered once
 *     per tier instead (StartPlan.offer).
 *   - A CPU rasteriser stays on Minimum: its frame rate is the browser's, not the game's, and turning graphics
 *     acceleration on is the cure (the GPU then changes, and the profile starts again).
 *
 * Storage goes through gpu-health's KeyValueStore so scripts/verify/verify-device-tier.ts can run it on a Map.
 */

import type { GpuClass, KeyValueStore } from "./gpu-health";

export type DeviceTier = "minimum" | "low" | "medium" | "high" | "ultra";
export const DEVICE_TIERS: readonly DeviceTier[] = ["minimum", "low", "medium", "high", "ultra"];

export const DEVICE_TIER_KEY = "overline.deviceTier.v1";

/** Driving where the frames had room to spare, on one tier, before it moves up (ms; over sessions) */
export const PROMOTE_ROOM_MS = 5 * 60_000;
/** A session at least this long (ms of driving) that stayed slow at the floor moves the tier down */
export const DEMOTE_DRIVING_MS = 60_000;
/** Touch screens go no higher than this: a phone that holds High while cool heats up and stutters on it */
export const TOUCH_CEILING: DeviceTier = "high";

/** What a session showed: kept as it goes (recordSession), folded in at the next page start */
export interface SessionReport {
  /** The session's id: a later write of the same session replaces the earlier one */
  id: string;
  /** The renderer the session drew with (gpu-health.ts noteRenderer's name) */
  gpu: string;
  tier: DeviceTier;
  /** Driving time judged by automatic quality (ms) */
  drivingMs: number;
  /** Judged seconds at the tier's own settings that were fine with room to spare (ms) */
  roomMs: number;
  /** Steps down automatic quality took */
  stepsDown: number;
  /** The frames stayed slow with every step taken */
  slowAtFloor: boolean;
}

export interface DeviceProfile {
  /** The renderer this profile is for: another one starts it again */
  gpu: string;
  /** The tier the game keeps this device on (or would, where the player chose their own) */
  tier: DeviceTier;
  /** Room on `tier` so far, over sessions (ms) */
  roomMs: number;
  /** A tier this GPU came down from: not offered again */
  ceiling: DeviceTier | null;
  /** The tiers already offered to a player who chose their own */
  offered: DeviceTier[];
  /** Sessions not yet folded in (one per session id) */
  pending: SessionReport[];
}

/** The graphics fields a tier sets */
export interface TierGraphics {
  quality: "low" | "medium" | "high" | "ultra";
  minimum: boolean;
}

export function tierGraphics(tier: DeviceTier): TierGraphics {
  return tier === "minimum" ? { quality: "low", minimum: true } : { quality: tier, minimum: false };
}

export function tierOf(g: { quality: string; minimum?: boolean }): DeviceTier {
  if (g.quality === "low") return g.minimum ? "minimum" : "low";
  return (DEVICE_TIERS as readonly string[]).includes(g.quality) ? (g.quality as DeviceTier) : "high";
}

const rank = (t: DeviceTier) => DEVICE_TIERS.indexOf(t);

/** The tier a GPU's class suits on a first start */
export function startTier(gpu: GpuClass, touch: boolean): DeviceTier {
  if (gpu === "software") return "minimum";
  if (gpu === "weak") return "low";
  return touch ? "medium" : "high";
}

/** The highest tier this device may move to: Ultra only with WebGPU off touch screens, never past a ceiling */
export function topTier(o: { touch: boolean; webgpu: boolean; gpu: GpuClass; ceiling: DeviceTier | null }): DeviceTier {
  // A CPU rasteriser's cure is graphics acceleration, not a richer preset
  if (o.gpu === "software") return "minimum";
  let top: DeviceTier = o.touch ? TOUCH_CEILING : o.webgpu ? "ultra" : "high";
  if (o.ceiling !== null && rank(o.ceiling) <= rank(top)) top = DEVICE_TIERS[Math.max(0, rank(o.ceiling) - 1)];
  return top;
}

export function readProfile(store: KeyValueStore | null): DeviceProfile | null {
  if (!store) return null;
  try {
    const raw = store.getItem(DEVICE_TIER_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<DeviceProfile>;
    if (!v || typeof v.gpu !== "string" || !DEVICE_TIERS.includes(v.tier as DeviceTier)) return null;
    return {
      gpu: v.gpu,
      tier: v.tier as DeviceTier,
      roomMs: typeof v.roomMs === "number" && v.roomMs >= 0 ? v.roomMs : 0,
      ceiling: DEVICE_TIERS.includes(v.ceiling as DeviceTier) ? (v.ceiling as DeviceTier) : null,
      offered: Array.isArray(v.offered) ? v.offered.filter((t): t is DeviceTier => DEVICE_TIERS.includes(t as DeviceTier)) : [],
      pending: Array.isArray(v.pending) ? v.pending.filter(validReport).slice(-8) : [],
    };
  } catch {
    return null;
  }
}

function validReport(r: unknown): r is SessionReport {
  const v = r as SessionReport;
  return (
    !!v &&
    typeof v.id === "string" &&
    typeof v.gpu === "string" &&
    DEVICE_TIERS.includes(v.tier) &&
    Number.isFinite(v.drivingMs) &&
    Number.isFinite(v.roomMs) &&
    Number.isFinite(v.stepsDown) &&
    typeof v.slowAtFloor === "boolean"
  );
}

export function writeProfile(store: KeyValueStore | null, p: DeviceProfile): void {
  if (!store) return;
  try {
    store.setItem(DEVICE_TIER_KEY, JSON.stringify(p));
  } catch {
    // Storage full or blocked: the game keeps the player's settings as they are
  }
}

/**
 * Keeps what a session showed so far (called as it goes and when it ends): replaces the same session's earlier report.
 * Without a profile yet (a first start that made none: storage was blocked then) one is made on the session's GPU
 */
export function recordSession(store: KeyValueStore | null, report: SessionReport): void {
  if (!store || !report.gpu) return;
  const p = readProfile(store) ?? { gpu: report.gpu, tier: report.tier, roomMs: 0, ceiling: null, offered: [], pending: [] };
  const pending = p.pending.filter((r) => r.id !== report.id);
  pending.push(report);
  writeProfile(store, { ...p, pending: pending.slice(-8) });
}

export interface StartContext {
  /** The renderer known at the page's start (the last session's, or a fresh probe's), null where unknown */
  gpuName: string | null;
  gpuClass: GpuClass;
  touch: boolean;
  /** WebGPU can draw Ultra here (render/webgpu-support.ts, no recent failure) */
  webgpu: boolean;
  /** The saved graphics */
  graphics: { quality: string; minimum?: boolean; presetAuto: boolean };
}

export interface StartPlan {
  /** The profile to save */
  profile: DeviceProfile;
  /** The graphics to save and start on, where the game moves the preset (presetAuto); null to keep them */
  apply: TierGraphics | null;
  /** Why it moved: for the quiet line at the start */
  moved: "start" | "up" | "down" | null;
  /** A tier to offer a player who chose their own preset (once per tier), else null */
  offer: DeviceTier | null;
}

/**
 * What this page start does with the profile: folds in the sessions since the last start, moves the tier, and says
 * whether the saved graphics change (the game's choice) or a step up is offered (the player's)
 */
export function planStart(store: KeyValueStore | null, ctx: StartContext): StartPlan {
  const saved = tierOf(ctx.graphics);
  // The GPU the last session drew with is surer than the page start's (the stored name may be older than the card)
  let profile = readProfile(store);
  const latest = profile?.pending.at(-1)?.gpu ?? null;
  const gpuName = latest ?? ctx.gpuName;
  let moved: StartPlan["moved"] = null;

  if (!profile || (gpuName && profile.gpu !== gpuName)) {
    // A first start, or another GPU: the tier its class suits. The pending sessions on the new GPU still count below
    const fresh = startTier(ctx.gpuClass, ctx.touch);
    const keep = profile?.pending.filter((r) => r.gpu === gpuName) ?? [];
    profile = { gpu: gpuName ?? "", tier: ctx.graphics.presetAuto ? fresh : saved, roomMs: 0, ceiling: null, offered: [], pending: keep };
    if (ctx.graphics.presetAuto && fresh !== saved) moved = "start";
  } else if (!ctx.graphics.presetAuto) {
    // The player's own preset is the one the frames were seen on
    if (profile.tier !== saved) profile = { ...profile, tier: saved, roomMs: 0 };
  }

  let tier = profile.tier;
  let roomMs = profile.roomMs;
  let ceiling = profile.ceiling;
  for (const r of profile.pending) {
    if (r.gpu !== profile.gpu || r.tier !== tier) continue;
    if (r.slowAtFloor && r.drivingMs >= DEMOTE_DRIVING_MS && rank(tier) > 0) {
      ceiling = ceiling === null || rank(tier) < rank(ceiling) ? tier : ceiling;
      tier = DEVICE_TIERS[rank(tier) - 1];
      roomMs = 0;
      if (moved === null) moved = "down";
      continue;
    }
    if (r.stepsDown === 0 && !r.slowAtFloor) roomMs += r.roomMs;
  }
  const upTop = topTier({ touch: ctx.touch, webgpu: ctx.webgpu, gpu: ctx.gpuClass, ceiling });
  let offer: DeviceTier | null = null;
  if (roomMs >= PROMOTE_ROOM_MS && rank(tier) < rank(upTop)) {
    const next = DEVICE_TIERS[rank(tier) + 1];
    if (ctx.graphics.presetAuto) {
      tier = next;
      roomMs = 0;
      moved = moved === "down" ? "down" : "up";
    } else if (!profile.offered.includes(next)) {
      offer = next;
    }
  }
  // Never above what this device may draw (a ceiling found, WebGPU gone)
  if (ctx.graphics.presetAuto && rank(tier) > rank(upTop)) {
    tier = upTop;
    roomMs = 0;
  }

  const next: DeviceProfile = { ...profile, tier, roomMs, ceiling, pending: [] };
  const apply = ctx.graphics.presetAuto && tier !== saved ? tierGraphics(tier) : null;
  if (apply && moved === null) moved = rank(tier) > rank(saved) ? "up" : "down";
  return { profile: next, apply, moved: apply ? moved : null, offer };
}

/** The offer was shown: never again for that tier on this device */
export function markOffered(store: KeyValueStore | null, tier: DeviceTier): void {
  const p = readProfile(store);
  if (!p || p.offered.includes(tier)) return;
  writeProfile(store, { ...p, offered: [...p.offered, tier] });
}

/** The step up this page start found to offer (TrackGate sets it, the title menu shows it once): not stored */
let offerThisPage: { current: DeviceTier; next: DeviceTier } | null = null;

export function setTierOffer(offer: { current: DeviceTier; next: DeviceTier } | null): void {
  offerThisPage = offer;
}

/** The offer for this page, if any is still to show */
export function tierOfferThisPage(): { current: DeviceTier; next: DeviceTier } | null {
  return offerThisPage;
}
