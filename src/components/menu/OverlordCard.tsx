"use client";

/**
 * The Overlord on the title's Race panel: builds the player's next race around where they lose time and tests it
 * against their clone first (lib/ai/overlord). "Use this race" only sets what the player could set themselves (the
 * circuit, laps, start and AI level); they still press Start. Anything failing leaves the Race panel as it was.
 */
import React, { useEffect, useRef, useState } from "react";
import { Button, Card } from "@/components/ui";
import { allCloneLaps, CLONE_MIN_LAPS } from "@/lib/ai/clone/clone-laps";
import { localAiOn, type EngineerAiConfig } from "@/lib/ai/engineer-radio";
import { OverlordHost } from "@/lib/ai/overlord/overlord-host";
import { aiChoice, planBrief } from "@/lib/ai/overlord/overlord-ai";
import { checkChoice, type OverlordPlan, type OverlordStudy } from "@/lib/ai/overlord/overlord";
import type { OverlordInput } from "@/lib/ai/overlord/overlord.worker";
import { LISTED_TRACKS } from "@/lib/track-registry";
import { withBasePath } from "@/lib/base-path";

export interface OverlordCardProps {
  vehicle: string;
  opponents: number;
  engineerAi: EngineerAiConfig;
  onApply: (plan: OverlordPlan) => void;
}

interface Built {
  plan: OverlordPlan;
  study: OverlordStudy;
  brief: string[];
  /** The local AI's own line, when it chose */
  aiWhy: string | null;
  /** Why the local AI did not choose, when it was set up */
  aiNote: string | null;
}

/** Kept across panel switches and the scene reload a new circuit brings */
let lastBuilt: Built | null = null;
const host = typeof window !== "undefined" ? new OverlordHost() : null;

export const trackName = (id: string): string => {
  const t = LISTED_TRACKS.find((x) => x.id === id);
  return t ? (t.layout ? `${t.name} (${t.layout})` : t.name) : id;
};

function overlordInput(vehicle: string, opponents: number): OverlordInput {
  const circuits: Record<string, string> = {};
  for (const t of LISTED_TRACKS) if (t.dataUrl) circuits[t.id] = new URL(withBasePath(t.dataUrl), window.location.href).href;
  return { vehicle, opponents, laps: allCloneLaps(), circuits };
}

const readyLaps = (): number => Object.values(allCloneLaps()).filter((laps) => laps.filter((l) => l.valid).length >= CLONE_MIN_LAPS).length;

export function OverlordCard({ vehicle, opponents, engineerAi, onApply }: OverlordCardProps) {
  const [built, setBuilt] = useState<Built | null>(lastBuilt);
  const [stage, setStage] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [ready, setReady] = useState(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    setReady(readyLaps());
    return () => {
      alive.current = false;
    };
  }, []);

  const build = async () => {
    if (!host) return;
    setNote(null);
    setStage("Starting");
    const input = overlordInput(vehicle, opponents);
    // Another race: not the one just built
    if (built) delete input.circuits[built.plan.trackId];
    const progress = (s: string) => alive.current && setStage(s);
    const studied = await host.run({ type: "study", input }, "study", progress);
    if (!studied.ok || !studied.value.study || !studied.value.study.shortlist.length) {
      if (alive.current) {
        setStage(null);
        setNote(
          !studied.ok
            ? `The Overlord couldn't finish (${studied.reason}). Your race setup is unchanged.`
            : !studied.value.study
              ? `The Overlord needs ${CLONE_MIN_LAPS} clean laps of a circuit to know how you drive.`
              : "None of the circuits could be tested in this car. Your race setup is unchanged."
        );
      }
      return;
    }
    const study = studied.value.study;
    // The local AI chooses among the tested races when it is set up; the game when it isn't, or says something unusable
    let aiWhy: string | null = null;
    let aiNote: string | null = null;
    let choice = checkChoice(study, null)!;
    let chosenBy: "ai" | "game" = "game";
    if (localAiOn(engineerAi)) {
      progress("Asking your local AI to choose");
      const said = await aiChoice(study, engineerAi);
      if (said && "choice" in said) {
        choice = said.choice;
        aiWhy = said.why || null;
        chosenBy = "ai";
      } else if (said && "error" in said) aiNote = `Your local AI's choice wasn't used (${said.error}); the game chose.`;
    }
    const tested = await host.run({ type: "test", input, study, choice, chosenBy }, "test", progress);
    if (!alive.current) return;
    setStage(null);
    if (!tested.ok || !tested.value.plan) {
      setNote(`The Overlord couldn't finish (${tested.ok ? "no plan" : tested.reason}). Your race setup is unchanged.`);
      return;
    }
    const plan = tested.value.plan;
    const b: Built = { plan, study, brief: planBrief(plan, study, trackName(plan.trackId)), aiWhy, aiNote };
    lastBuilt = b;
    setBuilt(b);
  };

  const stop = () => {
    host?.stop();
    setStage(null);
    setNote("Stopped. Your race setup is unchanged.");
  };

  const busy = stage !== null;
  return (
    <Card
      title="Overlord"
      description="Builds your next race around where you lose time, and races your clone there first. It only sets what you could set yourself: circuit, laps, start and AI level."
      bodyClassName="flex flex-col gap-3"
    >
      {ready === 0 && !built ? (
        <p className="text-sm opacity-80">Drive {CLONE_MIN_LAPS} clean laps of any circuit first: that is how it learns how you drive.</p>
      ) : null}
      {built && !busy ? (
        <div className="flex flex-col gap-2 text-sm" aria-live="polite">
          <p className="font-semibold">
            {trackName(built.plan.trackId)} · {built.plan.laps} laps · AI level {built.plan.aiSkill} · start from the {built.plan.grid}
            {built.plan.chosenBy === "ai" ? " · chosen by your local AI" : ""}
          </p>
          {built.aiWhy ? <p className="italic">“{built.aiWhy}”</p> : null}
          {built.brief.map((line) => (
            <p key={line} className="opacity-85">
              {line}
            </p>
          ))}
          {built.aiNote ? <p className="opacity-70">{built.aiNote}</p> : null}
        </div>
      ) : null}
      {busy ? (
        <p className="text-sm" aria-live="polite">
          {stage}… <span className="opacity-70">(about a minute; the menu stays usable)</span>
        </p>
      ) : null}
      {note ? <p className="text-sm opacity-80">{note}</p> : null}
      <div className="flex flex-wrap gap-2">
        {busy ? (
          <Button size="sm" variant="secondary" onClick={stop}>
            Stop
          </Button>
        ) : (
          <>
            <Button size="sm" variant={built ? "secondary" : "primary"} onClick={build} disabled={ready === 0 && !built}>
              {built ? "Build another" : "Build my next race"}
            </Button>
            {built ? (
              <Button size="sm" variant="primary" onClick={() => onApply(built.plan)}>
                Use this race
              </Button>
            ) : null}
          </>
        )}
      </div>
      {!localAiOn(engineerAi) ? (
        <p className="text-xs opacity-60">With a local AI set up (Settings, Audio, Race engineer AI), it chooses among the tested races and says why.</p>
      ) : null}
    </Card>
  );
}
