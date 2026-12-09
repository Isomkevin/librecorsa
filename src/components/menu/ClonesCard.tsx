"use client";

/**
 * Ghost clones on the title's Race panel: the player's own clone here (laps, racing line, the model the Overlord
 * carries it with), sharing it as a file, and the clones friends shared, imported, listed and removed
 * (lib/ai/clone/clone-share.ts). A file that fails its checks is refused with the reason; nothing else changes.
 */
import React, { useRef, useState } from "react";
import { Button, Card } from "@/components/ui";
import { CLONE_MIN_LAPS, cloneLapsFor } from "@/lib/ai/clone/clone-laps";
import { cloneFileName, exportClone, forgetSharedClone, keepSharedClone, parseSharedClone, sharedClones, SHARED_PER_RACE, type KeptClone } from "@/lib/ai/clone/clone-share";
import { readMemory } from "@/lib/ai/overlord/overlord-memory";
import { usesNet } from "@/lib/ai/overlord/player-model";
import { TRACKS } from "@/lib/track-registry";

export interface ClonesCardProps {
  trackId: string;
  trackName: string;
  vehicle: string;
  playerName?: string;
  playerColor?: string;
}

const placeOf = (c: KeptClone, trackId: string, vehicle: string): string => {
  if (c.trackId === trackId && c.vehicle === vehicle) return "races here";
  if (c.model) return c.trackId ? `laps of ${c.trackName ?? TRACKS.find((t) => t.id === c.trackId)?.name ?? c.trackId}; races anywhere` : "races anywhere";
  return `only on ${c.trackName ?? TRACKS.find((t) => t.id === c.trackId)?.name ?? c.trackId} in the ${c.vehicle}`;
};

export function ClonesCard({ trackId, trackName, vehicle, playerName, playerColor }: ClonesCardProps): React.ReactElement {
  const [list, setList] = useState<KeptClone[]>(() => sharedClones());
  const [note, setNote] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const laps = cloneLapsFor(trackId, vehicle);
  const clean = laps.filter((l) => l.valid);
  const withLine = clean.filter((l) => l.lat).length;
  const model = readMemory().model;

  const share = () => {
    const c = exportClone({ trackId, trackName, vehicle, name: playerName ?? "Driver", color: playerColor, model });
    if (!c) {
      setNote(`Drive ${CLONE_MIN_LAPS} clean laps here first (or let the Overlord study you): there is no clone of you to share yet.`);
      return;
    }
    try {
      const url = URL.createObjectURL(new Blob([JSON.stringify(c)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = cloneFileName(c);
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setNote(`Saved ${a.download}. Send it to a friend: they import it here and race you.`);
    } catch {
      setNote("This browser could not save the file.");
    }
  };

  const importFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 2_000_000) {
      setNote("That file is too large to be a clone.");
      return;
    }
    const parsed = parseSharedClone(await f.text());
    if ("error" in parsed) {
      setNote(`Not imported: ${parsed.error}.`);
      return;
    }
    const kept = keepSharedClone(parsed);
    if (!kept) {
      setNote("Not imported: this browser's storage is full or blocked.");
      return;
    }
    setList(sharedClones());
    setNote(`${kept.name}'s clone is in: it ${placeOf(kept, trackId, vehicle)}.`);
  };

  return (
    <Card
      title="Ghost clones"
      description="Clones drive like their players: their corner speeds, their braking, their racing line. Share yours as a file; import a friend's and race them."
      bodyClassName="flex flex-col gap-3 text-sm"
    >
      <p>
        <span className="font-semibold">Your clone here: </span>
        {clean.length >= CLONE_MIN_LAPS
          ? `ready from ${clean.length} clean laps${withLine >= 2 ? ", on your racing line" : " (your line is recorded from your next laps)"}.`
          : `${CLONE_MIN_LAPS - clean.length} more clean lap${CLONE_MIN_LAPS - clean.length === 1 ? "" : "s"} of ${trackName} in this car.`}
        {model ? ` Elsewhere it is carried by your player model${usesNet(model) ? ", read corner by corner by a small neural network" : ", by kind of corner"}.` : ""}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={share} disabled={clean.length < CLONE_MIN_LAPS && !model}>
          Share my clone
        </Button>
        <Button size="sm" variant="secondary" onClick={() => file.current?.click()}>
          Import a clone…
        </Button>
        <input
          ref={file}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            void importFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>
      {note ? (
        <p className="opacity-80" aria-live="polite">
          {note}
        </p>
      ) : null}
      {list.length ? (
        <ul className="flex flex-col gap-1">
          {list.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate">
                <span className="mr-2 inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ background: c.color }} />
                <span className="font-semibold">{c.code}</span> {c.name} <span className="opacity-60">· {placeOf(c, trackId, vehicle)}</span>
              </span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  forgetSharedClone(c.id);
                  setList(sharedClones());
                }}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {list.length ? <p className="text-xs opacity-60">Up to {SHARED_PER_RACE} race at once, in AI cars&apos; places (Race rules: Friends&apos; clones).</p> : null}
    </Card>
  );
}
