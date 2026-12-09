import { useSyncExternalStore } from "react";
import { carById, carSkin, type CarId, type CarSkin } from "@/lib/cars/car-registry";
import { parseModContentId } from "@/lib/mods/mod-manifest";
import { contentUnlocked, onOwnershipChange } from "@/lib/commerce/commerce";

/**
 * The livery picked for each car that has its own (`CarDefinition.skins`, the ported mods' skins), kept in the
 * browser like the F1 physics switch: car id -> skin id. A car not in it wears its first skin, the paint its model was
 * made in.
 */
const STORAGE_KEY = "librecorsa.carSkins";

const BUILT_IN_ID = /^[\w-]{1,60}$/;
/** A car or livery id: the game's own, or a mod package's (`mod:<package>/<id>`) */
const isId = (v: unknown): v is string => typeof v === "string" && (BUILT_IN_ID.test(v) || parseModContentId(v) !== null);

function load(): Record<string, string> {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as unknown;
    const out: Record<string, string> = {};
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      for (const [car, skin] of Object.entries(raw)) if (isId(car) && isId(skin)) out[car] = skin;
    }
    return out;
  } catch {
    return {};
  }
}

let current: Record<string, string> | null = null;
const listeners = new Set<() => void>();

function all(): Record<string, string> {
  if (current === null) current = typeof window === "undefined" ? {} : load();
  return current;
}

/**
 * The skin a car wears (null for a car without skins of its own). Overline: a livery from a pack the player doesn't own
 * (commerce.ts, the commercial build only) gives way to the car's first
 */
export const carSkinFor = (car: CarId): CarSkin | null => {
  const picked = all()[car];
  return carSkin(car, picked && contentUnlocked(picked) ? picked : undefined);
};

export function setCarSkin(car: CarId, skinId: string): void {
  if (!carById(car).skins?.some((s) => s.id === skinId) || all()[car] === skinId || !contentUnlocked(skinId)) return;
  current = { ...all(), [car]: skinId };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Storage unavailable: the choice lasts for this session only
  }
  listeners.forEach((l) => l());
}

export function subscribeCarSkins(listener: () => void): () => void {
  listeners.add(listener);
  // a pack bought (or a licence checked) can change which livery a car wears
  const off = onOwnershipChange(listener);
  return () => {
    listeners.delete(listener);
    off();
  };
}

/** The skin id a car wears, for the menus (re-renders when it changes) */
export function useCarSkinId(car: CarId): string | null {
  return useSyncExternalStore(
    subscribeCarSkins,
    () => carSkinFor(car)?.id ?? null,
    () => null
  );
}
