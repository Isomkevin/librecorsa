/**
 * Circuits the Overlord had made for the player (overlord-rules.ts `madeSpecFor`): kept as generator specs in its
 * memory and built again, the same circuit every time, whenever the game lists its circuits. Their track data is
 * served from memory (a blob: URL), so they need no file on any server and work offline.
 */
import { generateTrack } from "@/lib/trackgen/generate";
import { generatedTrackInfo, GENERATOR_CREDIT_AUTHOR, type GeneratedTrackInfo } from "@/lib/trackgen/listing";
import type { TrackSpec } from "@/lib/trackgen/spec";
import { MADE_LAYOUT } from "./overlord-rules";

const built = new Map<string, GeneratedTrackInfo>();

/** The listing of a made circuit, built from its spec (once per page) */
export function madeCircuitInfo(spec: Omit<TrackSpec, "name">): GeneratedTrackInfo | null {
  if (typeof URL === "undefined" || typeof Blob === "undefined" || !("createObjectURL" in URL)) return null;
  const key = JSON.stringify(spec);
  const hit = built.get(key);
  if (hit) return hit;
  try {
    const g = generateTrack(spec);
    const url = URL.createObjectURL(new Blob([JSON.stringify(g.data)], { type: "application/json" }));
    const info: GeneratedTrackInfo = {
      ...generatedTrackInfo(g),
      layout: MADE_LAYOUT,
      dataUrl: url,
      credit: { ...generatedTrackInfo(g).credit, author: `The Overlord (${GENERATOR_CREDIT_AUTHOR})` },
    };
    built.set(key, info);
    return info;
  } catch {
    return null;
  }
}
