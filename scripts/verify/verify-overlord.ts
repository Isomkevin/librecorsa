/**
 * Overline's Overlord (src/lib/ai/overlord): the player model, its weakness, the circuits it would pick, the checks
 * on a choice, the test race's verdict, a clone carried to a circuit it never saw, and the local AI's choice against
 * stand-in servers (a good answer, an off-list circuit, nonsense, a slow server, none at all). The game must always
 * end with a race it could have chosen itself. The full loop with test races is scripts/ai/overlord-experiment.ts.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import type { RawTrackJson } from "../../src/lib/track-data";
import type { CloneProfile } from "../../src/lib/ai/clone/clone-fit";
import {
  bandOf,
  buildPlayerModel,
  transferClone,
  weaknessOf,
  type FittedCircuit,
  type PlayerModel,
} from "../../src/lib/ai/overlord/player-model";
import { checkChoice, circuitScore, judge, markedCorners, type OverlordPlan, type OverlordStudy } from "../../src/lib/ai/overlord/overlord";
import { conditionsFor, madeSpecFor, nextWrath, verdictOf, withNemesis } from "../../src/lib/ai/overlord/overlord-rules";
import { activePlanFor, nemesisOf, pastRaces, readMemory, recordRace, rememberPlan } from "../../src/lib/ai/overlord/overlord-memory";
import { decree, historyLine, moodOf, omenLine, verdictLine } from "../../src/lib/ai/overlord/overlord-persona";
import { aiDriversFor } from "../../src/lib/sim/ai-drivers";
import { generateTrack } from "../../src/lib/trackgen/generate";
import { aiChoice, planBrief } from "../../src/lib/ai/overlord/overlord-ai";
import { cloneDriverOf, fitCircuit, loadCircuit, recordLaps, soloLapMs } from "../../src/lib/ai/overlord/overlord-sim";
import { DEFAULT_ENGINEER_AI } from "../../src/lib/ai/engineer-radio";

let failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (!ok) failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
};

// A player's clones on two circuits: slow corners well under the limit, the rest close to it
const profile = (scales: number[]): CloneProfile => ({
  corners: scales.map((s, i) => ({ label: `T${i + 1}`, apexScale: s, brakeMargin: 0, samples: 4 })),
  consistency: 0.9,
  mistakesPerLap: 0,
  lapsUsed: 4,
  bestLapMs: 90_000,
  medianLapMs: 90_500,
});
const fits: FittedCircuit[] = [
  { trackId: "a", vehicle: "amg-gt3", profile: profile([0.82, 0.95, 0.83, 0.96, 0.97]), apexSpeeds: [18, 35, 20, 40, 55] },
  { trackId: "b", vehicle: "amg-gt3", profile: profile([0.84, 0.94, 0.96, 0.81]), apexSpeeds: [22, 30, 50, 15] },
];

console.log("Player model");
const m = buildPlayerModel(fits)!;
check("bands by the car's apex speed", bandOf(20) === "slow" && bandOf(35) === "medium" && bandOf(50) === "fast");
check("built from both circuits", m.circuits === 2 && m.laps === 8, `${m.circuits} circuits, ${m.laps} laps`);
check("slow corners read slow", m.bands.slow!.apexScale < 0.85 && m.bands.slow!.corners === 4, JSON.stringify(m.bands.slow));
const w = weaknessOf(m);
check("weakness: slow corners", w.kind === "corners" && w.band === "slow", JSON.stringify(w));
const even: PlayerModel = { ...m, bands: { slow: { apexScale: 0.95, brakeMargin: 0, corners: 4 }, medium: { apexScale: 0.95, brakeMargin: 0, corners: 4 }, fast: { apexScale: 0.955, brakeMargin: 0, corners: 4 } } };
check("an even driver has no corner weakness", weaknessOf(even).kind === "none");
check("an even, erratic driver's weakness is consistency", weaknessOf({ ...even, consistency: 0.6 }).kind === "consistency");
check("no laps, no model", buildPlayerModel([]) === null);

console.log("Picking circuits");
const rich = circuitScore(w, { counts: { slow: 6, medium: 2, fast: 1 }, lengthM: 3000 }, true);
const poor = circuitScore(w, { counts: { slow: 1, medium: 4, fast: 4 }, lengthM: 3000 }, false);
check("a circuit rich in the weak kind of corner scores higher, even against a new one", rich > poor, `${rich.toFixed(2)} vs ${poor.toFixed(2)}`);

console.log("Checking a choice");
const cand = (id: string, skill: number) => ({ trackId: id, lengthM: 3000, counts: { slow: 3, medium: 2, fast: 1 }, driven: false, marked: [], score: 0.5, cloneLapMs: 80_000, skill });
const s: OverlordStudy = { model: m, weakness: w, wrath: 0, conditions: { weather: "clear", timeOfDay: "midday" }, nemesis: null, shortlist: [cand("x", 40), cand("y", 55)], read: 2, skipped: [] };
check("a shortlisted circuit stands", checkChoice(s, { trackId: "y", laps: 8 })?.trackId === "y");
check("an off-list circuit becomes the first", checkChoice(s, { trackId: "monaco", laps: 5 })?.trackId === "x");
check("a length off the list becomes the nearest offered", checkChoice(s, { trackId: "x", laps: 7 })?.laps === 8 && checkChoice(s, { trackId: "x", laps: 1e9 })?.laps === 10);
check("a NaN length becomes the default", checkChoice(s, { trackId: "x", laps: NaN })?.laps === 5);
check("no shortlist, no choice", checkChoice({ ...s, shortlist: [] }, null) === null);

console.log("Judging a test race");
const r = (position: number, of: number, gapS: number) => ({ skill: 50, laps: 3, position, of, gapS, cloneBestLapMs: 80_000, winnerCode: "KIG", start: "back" as const });
check("a runaway win: the field goes up", judge(r(1, 6, -4)) === 1);
check("a close win stands", judge(r(1, 6, -0.4)) === 0);
check("a mid-field finish stands", judge(r(3, 6, 2.5)) === 0);
check("the last third: the field goes down", judge(r(6, 6, 9)) === -1);

console.log("The brief");
const plan: OverlordPlan = { trackId: "x", laps: 5, opponents: 5, aiSkill: 40, grid: "back", focus: w, counts: { slow: 3, medium: 2, fast: 1 }, driven: false, conditions: { weather: "light_rain", timeOfDay: "dusk" }, nemesis: "MUS", wrath: 2, marked: [{ label: "T2", apexM: 400 }, { label: "T5", apexM: 1200 }], test: r(3, 6, 2.5), tests: [r(3, 6, 2.5)], chosenBy: "game" };
const brief = planBrief(plan, s, "Circuit X");
check("says the weakness, the circuit and the test", brief.length >= 3 && brief[0].includes("slow corners") && brief[1].includes("3 slow corners") && brief[2].includes("P3 of 6"), brief.join(" | "));

console.log("Rules of engagement");
check("watchful: clear midday", JSON.stringify(conditionsFor(0, w)) === JSON.stringify({ weather: "clear", timeOfDay: "midday" }));
check("wrathful: heavy rain at night", JSON.stringify(conditionsFor(3, w)) === JSON.stringify({ weather: "heavy_rain", timeOfDay: "night" }));
check("an erratic driver gets the weather one step wetter", conditionsFor(1, { kind: "consistency", consistency: 0.6 }).weather === "light_rain");
check("verdicts: P1 triumph, P3/6 foreseen, P6/6 failure", verdictOf(1, 6) === "triumph" && verdictOf(3, 6) === "foreseen" && verdictOf(6, 6) === "failure");
check("wrath rises when beaten, falls when it wins, stays in 0..3", nextWrath(0, "triumph") === 1 && nextWrath(0, "failure") === 0 && nextWrath(3, "triumph") === 3 && nextWrath(2, "failure") === 1);
const field = withNemesis(aiDriversFor(3), "MUS");
check("a nemesis already in the field is made quicker and harder", field.find((d) => d.code === "MUS")!.pace > aiDriversFor(3).find((d) => d.code === "MUS")!.pace && (field.find((d) => d.code === "MUS")!.aggression ?? 0) >= 0.6);
const field2 = withNemesis([...aiDriversFor(2), { code: "CLN", teamColorHex: "#ccff00", pace: 1, clonePlayer: m }], "HUY");
check("a nemesis not in the field takes an AI driver's place, never the clone's", field2.some((d) => d.code === "HUY") && field2.some((d) => d.code === "CLN") && field2.length === 3);
check("an unknown nemesis changes nothing", JSON.stringify(withNemesis(aiDriversFor(3), "ZZZ")) === JSON.stringify(aiDriversFor(3)));
const made = madeSpecFor(w, "verify-seed");
check("a circuit made for slow corners is technical with many corners", made.character === "technical" && made.corners >= 14);

console.log("Memory");
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
check("an empty memory reads as watchful with nothing in it", readMemory().wrath === 0 && readMemory().plans.length === 0);
rememberPlan("Circuit X", plan, "Show me.");
check("a plan set is the circuit's active trial", activePlanFor("x")?.plan.trackId === "x" && activePlanFor("y") === null);
const res = (pos: Record<string, number>, t: Record<string, number>) =>
  Object.entries(pos).map(([code, p]) => ({ position: p, driverCode: code, name: code, teamColorHex: "#fff", isPlayer: code === "YOU", finishTimeS: t[code], gapS: 0, lapsDown: 0, lapsCompleted: 5, bestLapMs: 80000, dnf: false }));
const rec1 = recordRace("x", res({ YOU: 1, MUS: 2, KIG: 3, CLN: 4 }, { YOU: 400, MUS: 401, KIG: 410, CLN: 420 }));
check("a won trial is a triumph and its wrath rises", rec1.verdict === "triumph" && rec1.wrathAfter === 1 && activePlanFor("x") === null);
check("the driver beside the player within 2.5 s is a battle", rec1.battles.length === 1 && rec1.battles[0].code === "MUS" && rec1.battles[0].playerAhead);
recordRace("y", res({ KIG: 1, MUS: 2, YOU: 3 }, { KIG: 395, MUS: 399, YOU: 400 }));
check("two battles make a nemesis", nemesisOf()?.code === "MUS" && nemesisOf()?.battles === 2 && nemesisOf()?.won === 1);
check("a race that was not a trial moves no wrath", readMemory().wrath === 1);
check("the record line reads back", historyLine(pastRaces()[0]).includes("P1 of 4") && historyLine(pastRaces()[0]).includes("beaten"));

console.log("Its character");
const d1 = decree(plan, m, "Circuit X", { plans: [], wrath: 2 }, { code: "MUS", name: "Musa", battles: 3, won: 1 });
check("a first decree reads the laps, names the weakness, the sky and the nemesis", d1.includes("I have seen your laps") || d1.includes("I have watched") || d1.includes("reading"), d1);
check("… the weakness in its own words", d1.includes("slow corners") && d1.includes("Rain at dusk") && d1.includes("Musa"), d1);
const d2 = decree(plan, m, "Circuit X", readMemory(), null);
check("it remembers its last trial", d2.includes("Circuit X"), d2);
const rec = { plan: { ...pastRaces()[0] }, verdict: "triumph" as const, wrathBefore: 0 as const, wrathAfter: 1 as const, battles: [] };
check("a verdict line for a beaten trial, with its darker mood", verdictLine(rec).length > 10 && verdictLine(rec).includes("displeased"), verdictLine(rec));
check("omen lines for every moment", (["start", "weather", "finalLap", "cloneClose", "passedClone"] as const).every((k) => omenLine({ kind: k } as never, plan).length > 5) && omenLine({ kind: "marked", label: "T5" }, plan).includes("T5"));
check("its mood in a word", moodOf(0) === "watchful" && moodOf(3) === "wrathful");

console.log("A circuit made to order");
{
  const g = generateTrack(made);
  const L = g.data as unknown as RawTrackJson;
  const c = loadCircuit(g.id, L, "amg-gt3");
  const total = c ? c.study.counts.slow + c.study.counts.medium + c.study.counts.fast : 0;
  check("builds, and is rich in slow corners for this car", c !== null && c.study.counts.slow / total >= 0.4, c ? JSON.stringify(c.study.counts) : "not built");
  check("its marked corners are the slow ones", c !== null && markedCorners(w, c.study).length === c.study.counts.slow);
  check("the same spec builds the same circuit", generateTrack(made).id === g.id);
}

console.log("A clone carried to a circuit it never saw");
const ids = readdirSync("public/tracks").filter((id) => existsSync(`public/tracks/${id}/track_data.json`)).sort();
if (ids.length < 3) console.log("  skip: fewer than three circuits on disk");
else {
  const raw = (id: string) => JSON.parse(readFileSync(`public/tracks/${id}/track_data.json`, "utf8")) as RawTrackJson;
  const teacher = { code: "TCH", teamColorHex: "#fff", pace: 0.96 };
  const trained = [ids[0], ids[1]].map((id) => {
    const c = loadCircuit(id, raw(id), "amg-gt3")!;
    return fitCircuit(c, recordLaps(c, teacher, 60, 3));
  });
  const model = trained.every(Boolean) ? buildPlayerModel(trained as FittedCircuit[]) : null;
  check("a model from three laps each of two circuits", model !== null);
  if (model) {
    const b = loadCircuit(ids[2], raw(ids[2]), "amg-gt3")!;
    const tc = transferClone(model, b.study.sections, b.base, b.study.lengthM);
    check("the carried clone has a corner for every corner there", tc.corners.length === b.study.sections.length);
    const truth = soloLapMs(b, teacher, 60)!;
    const guess = soloLapMs(b, cloneDriverOf(model), 60)!;
    const err = guess / truth - 1;
    check("its lap on a third circuit is within 3 % of the driver's own", Math.abs(err) < 0.03, `${(truth / 1000).toFixed(2)} s vs ${(guess / 1000).toFixed(2)} s, ${(err * 100).toFixed(2)} %`);
  }
}

console.log("The local AI's choice");
let reply = "";
let delayMs = 0;
function stub(): Promise<Server> {
  const server = createServer((req, res) => {
    req.resume();
    req.on("end", async () => {
      await new Promise((r) => setTimeout(r, delayMs));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ message: { content: reply } }));
    });
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}
const main = async () => {
  const server = await stub();
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const cfg = { ...DEFAULT_ENGINEER_AI, provider: "ollama" as const, url, model: "stub" };
  reply = 'Here: {"track": "y", "laps": 8, "decree": "Three hairpins: brake later."}';
  let got = await aiChoice(s, cfg);
  check("a good answer is taken", got !== null && "choice" in got && got.choice.trackId === "y" && got.choice.laps === 8 && got.why.startsWith("Three"), JSON.stringify(got));
  reply = '<think>hmm</think>{"track": "monaco", "laps": 5, "why": "x"}';
  got = await aiChoice(s, cfg);
  check("an off-list circuit is refused", got !== null && "error" in got, JSON.stringify(got));
  reply = "I think you should race somewhere fun!";
  got = await aiChoice(s, cfg);
  check("no JSON is refused", got !== null && "error" in got);
  reply = '{"track": "x", "laps": 99, "why": "' + "long ".repeat(100) + '"}';
  got = await aiChoice(s, cfg);
  check("a wild length is made safe and a long why cut", got !== null && "choice" in got && got.choice.laps === 10 && got.why.length <= 400);
  check("off: not asked", (await aiChoice(s, DEFAULT_ENGINEER_AI)) === null);
  server.close();
  const gone = await aiChoice(s, { ...cfg, url: "http://127.0.0.1:9" });
  check("no server: an error, no throw", gone !== null && "error" in gone, JSON.stringify(gone));
  console.log(failed ? `verify-overlord: ${failed} failed` : "verify-overlord: all checks passed.");
  process.exit(failed ? 1 : 0);
};
void main();
