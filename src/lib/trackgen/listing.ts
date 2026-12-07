/**
 * How a generated circuit is listed in the game: its `TrackInfo` (the circuit browser's card, the lap boards, the
 * credits). Shared by the `tracks:generate` script, which writes generated-index.json, and the track registry, which
 * reads it.
 */
import type { GeneratedStats, GeneratedTrack } from "./generate";
import type { TrackSpec } from "./spec";

/** The fields of `TrackInfo` (src/lib/track-registry.ts) a generated circuit fills */
export interface GeneratedTrackInfo {
  id: string;
  name: string;
  layout: string;
  country: string;
  city: string;
  lengthM: number;
  turns: number;
  direction: string;
  dataUrl: string;
  credit: { title: string; author: string; url: string; license: string; licenseUrl: string };
  quality: "generated";
  generated: true;
}

/** One line of generated-index.json */
export interface GeneratedIndexEntry {
  info: GeneratedTrackInfo;
  spec: TrackSpec;
  stats: GeneratedStats;
}

export const GENERATOR_CREDIT_AUTHOR = "Overline track generator";

const LAYOUT: Record<TrackSpec["character"], string> = {
  balanced: "Grand Prix",
  technical: "Technical",
  fast: "High speed",
  flowing: "Flowing",
};

export function generatedTrackInfo(g: GeneratedTrack): GeneratedTrackInfo {
  return {
    id: g.id,
    name: g.name,
    layout: LAYOUT[g.spec.character],
    country: "Overline",
    city: g.place,
    lengthM: g.stats.lengthM,
    turns: g.stats.turns,
    direction: g.spec.direction,
    dataUrl: `/tracks/${g.id}/track_data.json`,
    credit: {
      title: g.name,
      author: GENERATOR_CREDIT_AUTHOR,
      url: "https://github.com/Isomkevin/librecorsa/tree/main/src/lib/trackgen",
      license: "CC0 1.0",
      licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    },
    quality: "generated",
    generated: true,
  };
}
