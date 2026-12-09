"use client";

/**
 * The Overlord on the title's Race panel: an AI game master with a character, a memory and a mood
 * (lib/ai/overlord). It builds the player's next trial around where they lose time, has a circuit made for them,
 * chooses the sky by its mood, puts their nemesis on the grid, and races their clone there before they do. "Use this
 * race" only sets what the player could set themselves (circuit, laps, start, AI level, weather and time of day); they
 * still press Start. Anything failing leaves the Race panel as it was.
 */
import { COMMERCIAL, sponsorSlots } from "@/lib/commerce/commerce";
import React, { useEffect, useRef, useState } from "react";
import { Button, Card } from "@/components/ui";
import { allCloneLaps, CLONE_MIN_LAPS } from "@/lib/ai/clone/clone-laps";
import { localAiOn, type EngineerAiConfig } from "@/lib/ai/engineer-radio";
import { OverlordHost } from "@/lib/ai/overlord/overlord-host";
import { aiChoice, planBrief } from "@/lib/ai/overlord/overlord-ai";
import { checkChoice, type OverlordPlan, type OverlordStudy } from "@/lib/ai/overlord/overlord";
import type { OverlordInput } from "@/lib/ai/overlord/overlord.worker";
import { nemesisOf, pastRaces, readMemory, rememberModel, rememberPlan } from "@/lib/ai/overlord/overlord-memory";
import { decree as gameDecree, historyLine, moodOf, standing } from "@/lib/ai/overlord/overlord-persona";
import { madeCircuitInfo } from "@/lib/ai/overlord/overlord-circuits";
import { LISTED_TRACKS, TRACKS, registerOverlordTracks, type TrackInfo } from "@/lib/track-registry";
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
  trackName: string;
  decree: string;
  /** Who wrote the decree */
  decreeBy: "ai" | "game";
  brief: string[];
  /** Why the local AI did not choose, when it was set up */
  aiNote: string | null;
}

/** Kept across panel switches and the scene reload a new circuit brings */
let lastBuilt: Built | null = null;
const host = typeof window !== "undefined" ? new OverlordHost() : null;

export const trackName = (id: string, made?: string): string => {
  if (made) return made;
  const t = TRACKS.find((x) => x.id === id);
  return t ? (t.layout ? `${t.name} (${t.layout})` : t.name) : id;
};

function overlordInput(vehicle: string, opponents: number): OverlordInput {
  const mem = readMemory();
  const circuits: Record<string, string> = {};
  // the game's own circuits (a made circuit's data lives in this page only: the worker builds its own copy)
  for (const t of LISTED_TRACKS) if (t.dataUrl && !t.dataUrl.startsWith("blob:")) circuits[t.id] = new URL(withBasePath(t.dataUrl), window.location.href).href;
  return {
    vehicle,
    opponents,
    laps: allCloneLaps(),
    circuits,
    wrath: mem.wrath,
    nemesis: nemesisOf(mem)?.code ?? null,
    // a new circuit every build: its seed from the day and how many trials it has set
    madeSeed: `overlord-${new Date().toISOString().slice(0, 10)}-${mem.plans.length}`,
  };
}

const readyLaps = (): number => Object.values(allCloneLaps()).filter((laps) => laps.filter((l) => l.valid).length >= CLONE_MIN_LAPS).length;

/** Makes a made circuit drivable in this page before the race moves to it */
export function ensureMadeCircuit(plan: OverlordPlan): boolean {
  if (!plan.made) return true;
  const info = madeCircuitInfo(plan.made);
  if (!info || info.id !== plan.trackId) return false;
  const mem = readMemory();
  const made = mem.circuits.map((c) => madeCircuitInfo(c.spec)).filter((t): t is NonNullable<typeof t> => t !== null);
  if (!made.some((t) => t.id === info.id)) made.unshift(info);
  registerOverlordTracks(made as TrackInfo[]);
  return true;
}

export function OverlordCard({ vehicle, opponents, engineerAi, onApply }: OverlordCardProps) {
  const [built, setBuilt] = useState<Built | null>(lastBuilt);
  const [stage, setStage] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [ready, setReady] = useState(0);
  const [mem, setMem] = useState(() => (typeof window !== "undefined" ? readMemory() : null));
  /** Overline: the season's sponsor (commerce.ts; the commercial build with a server connected only) */
  const [presenter, setPresenter] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    if (!COMMERCIAL) return;
    void sponsorSlots().then((slots) => {
      const season = slots.find((x) => x.kind === "season");
      if (alive.current) setPresenter(season ? season.sponsor : null);
    });
  }, []);
  useEffect(() => {
    alive.current = true;
    setReady(readyLaps());
    setMem(readMemory());
    return () => {
      alive.current = false;
    };
  }, []);

  const build = async () => {
    if (!host) return;
    setNote(null);
    setStage("It is studying you");
    const input = overlordInput(vehicle, opponents);
    // Another trial: not the one just set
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
    rememberModel(study.model);
    const memNow = readMemory();
    const nemesis = nemesisOf(memNow);
    const names: Record<string, string> = {};
    for (const c of study.shortlist) names[c.trackId] = trackName(c.trackId, c.name);
    // The local AI chooses among the tested trials and speaks the decree when it is set up; the game when it isn't,
    // or says something unusable
    let aiLine: string | null = null;
    let aiNote: string | null = null;
    let choice = checkChoice(study, null)!;
    let chosenBy: "ai" | "game" = "game";
    if (localAiOn(engineerAi)) {
      progress("Asking your local AI to speak for it");
      const said = await aiChoice(study, engineerAi, { names, nemesis, past: pastRaces(memNow) });
      if (said && "choice" in said) {
        choice = said.choice;
        aiLine = said.why || null;
        chosenBy = "ai";
      } else if (said && "error" in said) aiNote = `Your local AI's words weren't used (${said.error}); the game spoke instead.`;
    }
    const tested = await host.run({ type: "test", input, study, choice, chosenBy }, "test", progress);
    if (!alive.current) return;
    setStage(null);
    if (!tested.ok || !tested.value.plan) {
      setNote(`The Overlord couldn't finish (${tested.ok ? "no plan" : tested.reason}). Your race setup is unchanged.`);
      return;
    }
    const plan = tested.value.plan;
    const name = trackName(plan.trackId, plan.name);
    const words = aiLine ?? gameDecree(plan, study.model, name, memNow, nemesis);
    const b: Built = { plan, study, trackName: name, decree: words, decreeBy: aiLine ? "ai" : "game", brief: planBrief(plan, study, name), aiNote };
    lastBuilt = b;
    setBuilt(b);
  };

  const apply = () => {
    if (!built) return;
    if (!ensureMadeCircuit(built.plan)) {
      setNote("The circuit it made could not be built in this browser. Your race setup is unchanged.");
      return;
    }
    rememberPlan(built.trackName, built.plan, built.decree);
    setMem(readMemory());
    onApply(built.plan);
  };

  const stop = () => {
    host?.stop();
    setStage(null);
    setNote("Stopped. Your race setup is unchanged.");
  };

  const busy = stage !== null;
  const nemesis = mem ? nemesisOf(mem) : null;
  const history = mem ? pastRaces(mem).slice(0, 3) : [];
  return (
    <Card
      title="◬ The Overlord"
      description="An AI game master. It studies how you drive, sets you trials built on your weakness, and races your clone there first. It only sets what you could set yourself: circuit, laps, start, AI level and the sky."
      bodyClassName="flex flex-col gap-3"
    >
      {presenter ? <p className="text-xs uppercase tracking-[0.16em] opacity-60">This season presented by {presenter}</p> : null}
      {mem ? <p className="text-xs uppercase tracking-[0.16em] text-[#ff2b4f]">{standing(mem, nemesis)}</p> : null}
      {ready === 0 && !built ? (
        <p className="text-sm opacity-80">Drive {CLONE_MIN_LAPS} clean laps of any circuit first: that is how it learns how you drive.</p>
      ) : null}
      {built && !busy ? (
        <div className="flex flex-col gap-2 text-sm" aria-live="polite">
          <blockquote className="border-l-2 border-[#ff2b4f] pl-3 italic leading-relaxed">
            {built.decree}
            {built.decreeBy === "ai" ? <span className="not-italic opacity-60"> (spoken by your local AI)</span> : null}
          </blockquote>
          <p className="font-semibold">
            {built.trackName} · {built.plan.laps} laps · AI level {built.plan.aiSkill} · start from the {built.plan.grid} ·{" "}
            {built.plan.conditions.weather.replace("_", " ")}, {built.plan.conditions.timeOfDay.replace("_", " ")}
            {built.plan.nemesis ? ` · nemesis ${built.plan.nemesis}` : ""} · its mood: {moodOf(built.plan.wrath)}
          </p>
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
          {stage}… <span className="opacity-70">(a minute or two; the menu stays usable)</span>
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
              {built ? "Set another trial" : "Set my next trial"}
            </Button>
            {built ? (
              <Button size="sm" variant="primary" onClick={apply}>
                Accept the trial
              </Button>
            ) : null}
          </>
        )}
      </div>
      {history.length ? <p className="text-xs opacity-60">Past trials: {history.map(historyLine).join(" · ")}</p> : null}
      {!localAiOn(engineerAi) ? (
        <p className="text-xs opacity-60">With a local AI or Overline Cloud set up (Settings, Audio, Race engineer AI), it chooses among the tested trials and speaks in its own words.</p>
      ) : null}
    </Card>
  );
}
