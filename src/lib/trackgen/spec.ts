/**
 * What a generated circuit should be: the one input of the track generator (`generate.ts`). Everything that asks for a
 * circuit goes through here, the `npm run tracks:generate` command now and the AI Overlord later, so a request written
 * by a person, a script or a language model is clamped to what the generator can build before it runs.
 *
 * No three.js and no DOM: the generator runs in Node scripts and in the browser alike.
 */

/** How the circuit drives: which kinds of corner it is made of */
export type TrackCharacter = "balanced" | "technical" | "fast" | "flowing";
export const TRACK_CHARACTERS: readonly TrackCharacter[] = ["balanced", "technical", "fast", "flowing"];

export type TrackDirection = "clockwise" | "anticlockwise";

export interface TrackSpec {
  /** Any text: the same seed and spec always build the same circuit */
  seed: string;
  /** Lap length (m), rounded to the 5 m sample spacing */
  lengthM: number;
  /** Road width (m) */
  widthM: number;
  /** Roughly how many corners (a chicane counts two) */
  corners: number;
  character: TrackCharacter;
  direction: TrackDirection;
  /** Height difference between the lowest and the highest point of the lap (m); 0 is flat */
  elevationM: number;
  /** The circuit's name; absent: one is made up from the seed */
  name?: string;
}

/** What the generator can build: a request outside these is clamped to them */
export const SPEC_LIMITS = {
  lengthM: [1500, 7000],
  widthM: [10, 16],
  corners: [5, 20],
  elevationM: [0, 40],
} as const;

export const DEFAULT_SPEC: Omit<TrackSpec, "seed"> = {
  lengthM: 3200,
  widthM: 13,
  corners: 10,
  character: "balanced",
  direction: "clockwise",
  elevationM: 12,
};

const clamp = (v: number, [lo, hi]: readonly [number, number]): number => Math.min(hi, Math.max(lo, v));
const finite = (v: unknown, fallback: number): number => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

/**
 * A full, buildable spec from any partial one: missing fields take the defaults, numbers are clamped to `SPEC_LIMITS`,
 * unknown words fall back. Safe on untrusted input (a language model's JSON, a URL).
 */
export function sanitizeSpec(input: Partial<Record<keyof TrackSpec, unknown>>): TrackSpec {
  const seed = typeof input.seed === "string" && input.seed.trim() ? input.seed.trim().slice(0, 64) : "overline";
  const character = TRACK_CHARACTERS.includes(input.character as TrackCharacter)
    ? (input.character as TrackCharacter)
    : DEFAULT_SPEC.character;
  const direction: TrackDirection = input.direction === "anticlockwise" ? "anticlockwise" : "clockwise";
  const name = typeof input.name === "string" && input.name.trim() ? input.name.trim().slice(0, 48) : undefined;
  return {
    seed,
    lengthM: Math.round(clamp(finite(input.lengthM, DEFAULT_SPEC.lengthM), SPEC_LIMITS.lengthM) / 5) * 5,
    widthM: Math.round(clamp(finite(input.widthM, DEFAULT_SPEC.widthM), SPEC_LIMITS.widthM) * 2) / 2,
    corners: Math.round(clamp(finite(input.corners, DEFAULT_SPEC.corners), SPEC_LIMITS.corners)),
    character,
    direction,
    elevationM: Math.round(clamp(finite(input.elevationM, DEFAULT_SPEC.elevationM), SPEC_LIMITS.elevationM)),
    ...(name ? { name } : {}),
  };
}

/** A circuit's id from its spec: stable, short and safe as a folder name */
export function specId(spec: TrackSpec): string {
  const key = JSON.stringify([spec.seed, spec.lengthM, spec.widthM, spec.corners, spec.character, spec.direction, spec.elevationM]);
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `gen_${(h >>> 0).toString(36).padStart(7, "0")}`;
}
