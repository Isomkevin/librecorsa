/**
 * The Overlord's own thread: it switches circuits and races clones headless (overlord-sim.ts), which would upset the
 * game's own circuit on the page. Two requests: `study` (the player, the circuits, the shortlist) and `test` (the
 * chosen race). Progress lines go back as they happen; any failure answers `error`, never silence.
 */
import type { RawTrackJson } from "@/lib/track-data";
import type { CloneLap } from "@/lib/ai/clone/clone-laps";
import { study, test, type OverlordStudy, type PlanChoice } from "./overlord";

export interface OverlordInput {
  vehicle: string;
  opponents: number;
  laps: Record<string, CloneLap[]>;
  /** Circuit id → absolute URL of its track_data.json */
  circuits: Record<string, string>;
  /** Its mood, the player's nemesis, and a seed for a circuit made to order (overlord-rules.ts) */
  wrath?: number;
  nemesis?: string | null;
  madeSeed?: string | null;
}

export type OverlordRequest =
  | { type: "study"; input: OverlordInput }
  | { type: "test"; input: OverlordInput; study: OverlordStudy; choice: PlanChoice; chosenBy: "ai" | "game" };

export type OverlordReply =
  | { type: "progress"; stage: string }
  | { type: "study"; study: OverlordStudy | null }
  | { type: "test"; plan: Awaited<ReturnType<typeof test>> }
  | { type: "error"; message: string };

const FETCH_TIMEOUT_MS = 15_000;

const loader = (urls: Record<string, string>) => async (id: string): Promise<RawTrackJson | null> => {
  const url = urls[id];
  if (!url) return null;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ac.signal });
    return res.ok ? ((await res.json()) as RawTrackJson) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
};

const post = (m: OverlordReply) => (self as unknown as Worker).postMessage(m);

self.onmessage = async (e: MessageEvent<OverlordRequest>) => {
  const req = e.data;
  const progress = (stage: string) => post({ type: "progress", stage });
  try {
    const load = loader(req.input.circuits);
    const input = { ...req.input, circuits: Object.keys(req.input.circuits) };
    if (req.type === "study") post({ type: "study", study: await study(input, load, progress) });
    else post({ type: "test", plan: await test(req.study, req.choice, input, load, progress, req.chosenBy) });
  } catch (err) {
    post({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
