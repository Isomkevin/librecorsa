/**
 * Made-up names for generated circuits and their corners, in English, from the seed. A name never names a real place
 * or a real circuit on purpose: the words are common landscape and trade words, put together.
 */
import { pick, type Rng } from "./rng";

const PLACE_FIRST = [
  "Ash", "Black", "Bright", "Cold", "Copper", "Crow", "Dun", "Elder", "Fern", "Flint", "Fox", "Glen", "Gold", "Grey",
  "Hart", "Hollow", "Iron", "Kestrel", "Lark", "Long", "Marsh", "Mill", "North", "Oak", "Pine", "Raven", "Red", "Rook",
  "Salt", "Silver", "Stone", "Storm", "Thorn", "West", "White", "Wolf",
] as const;
const PLACE_SECOND = [
  "brook", "bury", "cliff", "combe", "crest", "dale", "field", "ford", "gate", "haven", "hill", "holm", "hurst", "lake",
  "marsh", "mere", "moor", "port", "ridge", "stead", "ton", "vale", "water", "wick", "wood",
] as const;
const VENUE = ["Circuit", "Raceway", "Motor Park", "Ring", "Speedway", "Park Circuit", "Autodrome"] as const;

const CORNER_WORDS = [
  "Station", "Chapel", "Bridge", "Quarry", "Tower", "Farm", "Mill", "Lodge", "Forest", "Paddock", "Valley", "Railway",
  "Harbour", "Copse", "Signal", "Water", "Gravel", "Ridge", "Orchard", "Beacon", "Foundry", "Kiln", "Weir", "Barn",
] as const;

export type CornerKind = "hairpin" | "medium" | "fast" | "chicane";

const KIND_WORDS: Record<CornerKind, readonly string[]> = {
  hairpin: ["Hairpin", "Loop", "Turnback"],
  medium: ["Bend", "Corner", "Turn"],
  fast: ["Sweep", "Curve", "Kink"],
  chicane: ["Esses", "Chicane", "Switchback"],
};

/** "Kestrelridge Raceway" style: a place made of two common words, then the kind of venue */
export function circuitName(rng: Rng): { name: string; place: string } {
  const place = `${pick(rng, PLACE_FIRST)}${pick(rng, PLACE_SECOND)}`;
  return { name: `${place} ${pick(rng, VENUE)}`, place };
}

/** A corner complex's name, e.g. "Quarry Hairpin"; each word is used once per circuit while words are left */
export function cornerName(rng: Rng, kind: CornerKind, used: Set<string>): string {
  const free = CORNER_WORDS.filter((w) => !used.has(w));
  const word = pick(rng, free.length ? free : CORNER_WORDS);
  used.add(word);
  return `${word} ${pick(rng, KIND_WORDS[kind])}`;
}
