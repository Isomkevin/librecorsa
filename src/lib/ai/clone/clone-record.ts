/** Where the page's lap recording gets the player's racing line from: the circuit being driven */
import type { LateralAt } from "./clone-laps";
import { getActiveTrackData, getActiveTrackSource } from "@/lib/track-data";

/** Where across the road a position is on the active circuit, for a lap of that circuit (else undefined: no line) */
export function lateralOnActiveTrack(trackId: string): LateralAt | undefined {
  try {
    if (getActiveTrackSource().id !== trackId) return undefined;
    const track = getActiveTrackData(1200);
    return (x, z, s) => track.projectWorldToTrack(x, z, s).lateralOffset;
  } catch {
    return undefined;
  }
}
