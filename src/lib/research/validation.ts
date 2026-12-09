/**
 * Validation circuits for training on Overline's research environment: generated from their own fixed seeds, none of
 * them the benchmark's (benchmark.ts HELD_OUT), so a choice made on them (a safety margin, when to stop) leaves the
 * benchmark's held-out circuits unseen.
 */
import { generateTrack } from "@/lib/trackgen/generate";
import type { TrackSpec } from "@/lib/trackgen/spec";
import type { RawTrackJson } from "@/lib/track-data";

export const VALIDATION: readonly (Omit<TrackSpec, "name"> & { id: string })[] = [
  { id: "val-technical-a", seed: "overline-val-1", character: "technical", corners: 16, lengthM: 3200, widthM: 11, elevationM: 12, direction: "anticlockwise" },
  { id: "val-technical-b", seed: "overline-val-2", character: "technical", corners: 12, lengthM: 2800, widthM: 12, elevationM: 6, direction: "clockwise" },
  { id: "val-balanced", seed: "overline-val-3", character: "balanced", corners: 12, lengthM: 3600, widthM: 12, elevationM: 16, direction: "clockwise" },
  { id: "val-fast", seed: "overline-val-4", character: "fast", corners: 8, lengthM: 4500, widthM: 13, elevationM: 10, direction: "anticlockwise" },
  { id: "val-flowing", seed: "overline-val-5", character: "flowing", corners: 11, lengthM: 3900, widthM: 12, elevationM: 20, direction: "clockwise" },
  { id: "val-hairpins", seed: "overline-val-6", character: "technical", corners: 18, lengthM: 3500, widthM: 10, elevationM: 8, direction: "clockwise" },
];

const built = new Map<string, RawTrackJson>();

/** A validation circuit's track data, by id; null for an id that isn't one */
export function validationTrack(id: string): RawTrackJson | null {
  const spec = VALIDATION.find((v) => v.id === id);
  if (!spec) return null;
  let raw = built.get(id);
  if (!raw) {
    const { id: _id, ...s } = spec;
    built.set(id, (raw = generateTrack(s).data as unknown as RawTrackJson));
  }
  return raw;
}
