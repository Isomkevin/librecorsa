/**
 * What the Overlord remembers, in the player's browser (localStorage; nothing leaves the machine): its model of how
 * they drive, the races it set and how each went, its mood (wrath), the rivals the player keeps meeting, and the
 * circuits it had made for them. Every read survives a missing or broken store: the Overlord then simply knows less.
 */
import type { RaceResultEntry } from "@/types/f1";
import type { PlayerModel } from "./player-model";
import type { OverlordPlan } from "./overlord";
import { BATTLE_GAP_S, NEMESIS_MIN_BATTLES, nextWrath, verdictOf, type Verdict, type Wrath } from "./overlord-rules";

const KEY = "overline.overlord.v1";
/** Races kept, newest first; an unraced plan older than this is no longer its active one */
const PLANS_KEPT = 12;
const PLAN_LIFE_MS = 7 * 24 * 3600 * 1000;
const CIRCUITS_KEPT = 3;

export interface Outcome {
  at: number;
  position: number;
  of: number;
  verdict: Verdict;
  /** Where the clone and the nemesis finished, when they raced */
  clonePosition?: number;
  nemesisPosition?: number;
}

export interface PlanRecord {
  id: string;
  createdAt: number;
  trackName: string;
  plan: OverlordPlan;
  /** The line it spoke when it set the race */
  decree: string;
  outcome?: Outcome;
}

export interface Rival {
  code: string;
  name?: string;
  battles: number;
  /** Battles the player came out ahead in */
  won: number;
}

export interface OverlordMemory {
  v: 1;
  model: PlayerModel | null;
  wrath: Wrath;
  plans: PlanRecord[];
  rivals: Record<string, Rival>;
  /** Made circuits, newest first: their id, name and generator spec (the game builds them again from it) */
  circuits: { id: string; name: string; spec: NonNullable<OverlordPlan["made"]> }[];
}

const empty = (): OverlordMemory => ({ v: 1, model: null, wrath: 0, plans: [], rivals: {}, circuits: [] });

export function readMemory(): OverlordMemory {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
    if (!raw) return empty();
    const m = JSON.parse(raw) as Partial<OverlordMemory>;
    if (m.v !== 1) return empty();
    return {
      ...empty(),
      ...m,
      wrath: (Math.max(0, Math.min(3, Number(m.wrath) || 0)) as Wrath),
      plans: Array.isArray(m.plans) ? m.plans : [],
      rivals: m.rivals && typeof m.rivals === "object" ? m.rivals : {},
      circuits: Array.isArray(m.circuits) ? m.circuits : [],
    };
  } catch {
    return empty();
  }
}

function write(m: OverlordMemory): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(m));
  } catch {
    // full or blocked storage: the Overlord forgets, the game goes on
  }
}

export function rememberModel(model: PlayerModel): void {
  const m = readMemory();
  m.model = model;
  write(m);
}

/** A race it set: kept as the active plan of its circuit until raced or a week old */
export function rememberPlan(trackName: string, plan: OverlordPlan, decree: string): PlanRecord {
  const m = readMemory();
  const rec: PlanRecord = { id: `${Date.now().toString(36)}-${plan.trackId}`, createdAt: Date.now(), trackName, plan, decree };
  m.plans = [rec, ...m.plans].slice(0, PLANS_KEPT);
  if (plan.made && plan.name) {
    m.circuits = [{ id: plan.trackId, name: plan.name, spec: plan.made }, ...m.circuits.filter((c) => c.id !== plan.trackId)].slice(0, CIRCUITS_KEPT);
  }
  write(m);
  return rec;
}

/** The race it set on this circuit and the player has not raced yet, if any */
export function activePlanFor(trackId: string | null | undefined, mem: OverlordMemory = readMemory()): PlanRecord | null {
  if (!trackId) return null;
  const now = Date.now();
  return mem.plans.find((p) => p.plan.trackId === trackId && !p.outcome && now - p.createdAt < PLAN_LIFE_MS) ?? null;
}

/** The AI driver the player has battled most, once they have met at least twice */
export function nemesisOf(mem: OverlordMemory = readMemory()): Rival | null {
  const all = Object.values(mem.rivals).filter((r) => r.battles >= NEMESIS_MIN_BATTLES);
  all.sort((a, b) => b.battles - a.battles || a.won - b.won);
  return all[0] ?? null;
}

/** The AI drivers who finished beside the player, within `BATTLE_GAP_S`: this race's battles */
export function battlesIn(results: readonly RaceResultEntry[]): { code: string; name: string; playerAhead: boolean }[] {
  const me = results.find((r) => r.isPlayer);
  if (!me || me.dnf) return [];
  const out: { code: string; name: string; playerAhead: boolean }[] = [];
  for (const r of results) {
    if (r.isPlayer || r.dnf || Math.abs(r.position - me.position) !== 1) continue;
    if (r.driverCode === "CLN") continue;
    const gap = me.finishTimeS !== null && r.finishTimeS !== null ? Math.abs(me.finishTimeS - r.finishTimeS) : Infinity;
    if (gap <= BATTLE_GAP_S) out.push({ code: r.driverCode, name: r.name, playerAhead: me.position < r.position });
  }
  return out;
}

export interface RaceRecorded {
  /** The Overlord's race this was, with how it judged it; null for any other race */
  plan: PlanRecord | null;
  verdict: Verdict | null;
  wrathBefore: Wrath;
  wrathAfter: Wrath;
  battles: { code: string; name: string; playerAhead: boolean }[];
}

/**
 * A finished race: its battles join the rivalries (every race counts), and when it was the Overlord's race on this
 * circuit, its outcome is kept and its wrath moves
 */
export function recordRace(trackId: string | null | undefined, results: readonly RaceResultEntry[]): RaceRecorded {
  const m = readMemory();
  const wrathBefore = m.wrath;
  const battles = battlesIn(results);
  for (const b of battles) {
    const r = m.rivals[b.code] ?? { code: b.code, battles: 0, won: 0 };
    r.battles++;
    if (b.playerAhead) r.won++;
    r.name = b.name;
    m.rivals[b.code] = r;
  }
  const plan = activePlanFor(trackId, m);
  const me = results.find((r) => r.isPlayer);
  let verdict: Verdict | null = null;
  if (plan && me && !me.dnf) {
    verdict = verdictOf(me.position, results.length);
    plan.outcome = {
      at: Date.now(),
      position: me.position,
      of: results.length,
      verdict,
      clonePosition: results.find((r) => r.driverCode === "CLN")?.position,
      nemesisPosition: plan.plan.nemesis ? results.find((r) => r.driverCode === plan.plan.nemesis)?.position : undefined,
    };
    m.wrath = nextWrath(m.wrath, verdict);
  }
  write(m);
  return { plan, verdict, wrathBefore, wrathAfter: m.wrath, battles };
}

/** The last races it set that were raced, newest first */
export const pastRaces = (mem: OverlordMemory = readMemory()): PlanRecord[] => mem.plans.filter((p) => p.outcome);

/** Forget everything (Settings) */
export function forgetOverlord(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nothing to forget
  }
}
