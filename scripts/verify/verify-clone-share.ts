/**
 * Ghost clones' next steps: the player's racing line (clone-line.ts), the small neural clone (corner-net.ts and its
 * cross-validated use in player-model.ts) and shareable clones (clone-share.ts): files made, read back, refused when
 * malformed, kept, raced.
 */
import { fitLine, lineAt, CLONE_LINE_STEP_M } from "../../src/lib/ai/clone/clone-line";
import type { CloneLap } from "../../src/lib/ai/clone/clone-laps";
import { predictCorner, trainCornerNet, type CornerSample } from "../../src/lib/ai/clone/corner-net";
import { buildPlayerModel, usesNet, type FittedCircuit } from "../../src/lib/ai/overlord/player-model";
import { CLONE_FILE_MAX_BYTES, codeOf, exportClone, forgetSharedClone, keepSharedClone, parseSharedClone, sharedClones, sharedRivalsFor } from "../../src/lib/ai/clone/clone-share";
import { DEFAULT_RACE_SETUP, parseRaceSetup } from "../../src/lib/sim/race-setup";

let failed = 0;
const check = (name: string, ok: boolean, detail?: string) => {
  if (!ok) failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
};
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

const L = 1000;
const bins = L / 5;
const lap = (lat: (i: number) => number, ms = 60_000, valid = true): CloneLap => ({
  trackId: "gen_test",
  vehicle: "amg-gt3",
  lengthM: L,
  lapTimeMs: ms,
  valid,
  recordedAt: 1,
  speed: Array.from({ length: bins }, (_, i) => 30 + 10 * Math.sin(i / 20)),
  brake: Array.from({ length: bins }, () => 0),
  lat: Array.from({ length: bins }, (_, i) => Math.round(lat(i) * 10) / 10),
});

console.log("The racing line");
const wave = (i: number) => 3 * Math.sin((i * 2 * Math.PI) / bins);
const laps = [lap((i) => wave(i) + 0.2), lap((i) => wave(i) - 0.2), lap((i) => wave(i) + (i === 50 ? 4 : 0))];
const line = fitLine(laps, L)!;
check("fitted from the laps that recorded one, every 10 m", line !== null && line.length === L / CLONE_LINE_STEP_M);
check("the middle of the laps: one lap's wobble is not the line", Math.abs(lineAt(line, 250, L) - 3) < 0.2, `${lineAt(line, 250, L).toFixed(2)} at the peak`);
check("interpolated between its points, round the lap", Math.abs(lineAt(line, L + 250, L) - lineAt(line, 250, L)) < 1e-9);
check("no line from laps that never recorded one", fitLine(laps.map(({ lat: _drop, ...l }) => l), L) === null);
check("nor from cut laps", fitLine(laps.map((l) => ({ ...l, valid: false })), L) === null);

console.log("The small neural clone");
const sig = (v: number) => 1 / (1 + Math.exp(-v));
const smooth: CornerSample[] = Array.from({ length: 40 }, (_, i) => {
  const v = 12 + i;
  return { x: [v, v + 20, 20, 100], apexScale: 0.66 + 0.3 * sig((v - 32) / 5), brakeMargin: 0.2 };
});
const n1 = trainCornerNet(smooth, 3)!;
const n2 = trainCornerNet(smooth, 3)!;
check("trains, the same every time", n1 !== null && JSON.stringify(n1) === JSON.stringify(n2));
check("learns a smooth player", n1.trainMae < 0.02, `fit ${n1.trainMae}`);
check("does not extrapolate past what it saw", Math.abs(predictCorner(n1, [200, 0, 0, 0]).apexScale - predictCorner(n1, [51, 0, 0, 0]).apexScale) < 0.02);
check("no network from too few corners", trainCornerNet(smooth.slice(0, 5), 3) === null);
const fit = (k: number, apex: (v: number) => number): FittedCircuit => {
  const vs = Array.from({ length: 12 }, (_, i) => 14 + ((i * 7 + k * 3) % 40));
  return {
    trackId: `t${k}`,
    vehicle: "amg-gt3",
    apexSpeeds: vs,
    features: vs.map((v) => [v, v + 25, 25, 90]),
    profile: { corners: vs.map((v, i) => ({ label: `T${i + 1}`, apexScale: apex(v), brakeMargin: 0.2, samples: 3 })), consistency: 0.9, mistakesPerLap: 0, lapsUsed: 3, bestLapMs: 60_000, medianLapMs: 60_000 },
  };
};
const smoothModel = buildPlayerModel([0, 1, 2, 3].map((k) => fit(k, (v) => 0.66 + 0.3 * sig((v - 32) / 5))))!;
check("a smooth player's model uses it (cross-validated better than the bands)", usesNet(smoothModel), `${smoothModel.net?.cvMae} vs ${smoothModel.net?.bandsCvMae}`);
const stepModel = buildPlayerModel([0, 1, 2, 3].map((k) => fit(k, (v) => (v < 25 ? 0.74 : v > 44.5 ? 0.96 : 0.88))))!;
check("a player who changes in steps keeps the bands", !usesNet(stepModel), `${stepModel.net?.cvMae} vs ${stepModel.net?.bandsCvMae}`);

console.log("Sharing a clone");
check("a tower code from a name", codeOf("Kevin") === "KEV" && codeOf("Zoë") === "ZOE" && codeOf("A") === "AXX");
store.set("overline.cloneLaps.v1", JSON.stringify({ "gen_test|amg-gt3": [lap(wave), lap(wave), lap(wave), lap(wave, 70_000, false)] }));
const file = exportClone({ trackId: "gen_test", trackName: "Test Ring", vehicle: "amg-gt3", name: "Kevin", color: "#ff8800", model: smoothModel })!;
check("made from clean laps only, with the player model", file.laps?.length === 3 && file.model !== undefined && file.code === "KEV");
check("nothing to share with no laps and no model", exportClone({ trackId: "nowhere", vehicle: "amg-gt3", name: "K" }) === null);
const back = parseSharedClone(JSON.stringify(file));
check("reads back whole, its network included", !("error" in back) && JSON.stringify(back.laps) === JSON.stringify(file.laps) && JSON.stringify(back.model?.net) === JSON.stringify(file.model?.net));
const bad = (name: string, mutate: (o: Record<string, unknown>) => void) => {
  const o = JSON.parse(JSON.stringify(file)) as Record<string, unknown>;
  mutate(o);
  const r = parseSharedClone(JSON.stringify(o));
  check(`refused: ${name}`, "error" in r, "error" in r ? r.error : "accepted");
};
check("refused: not JSON", "error" in parseSharedClone("{nope"));
check("refused: too large", "error" in parseSharedClone(" ".repeat(CLONE_FILE_MAX_BYTES + 1)));
bad("another format", (o) => (o.format = "something-else"));
bad("a future version", (o) => (o.version = 9));
bad("a lap of another circuit", (o) => ((o.laps as Record<string, unknown>[])[0].trackId = "elsewhere"));
bad("speeds that do not match the lap", (o) => ((o.laps as Record<string, unknown>[])[0].speed = [1, 2, 3]));
bad("an impossible speed", (o) => (((o.laps as Record<string, unknown>[])[0].speed as number[])[5] = 1e9));
bad("a circuit id with a path in it", (o) => (o.trackId = "../../etc"));
bad("too few laps", (o) => (o.laps = (o.laps as unknown[]).slice(0, 2)));
bad("a malformed network", (o) => (((o.model as Record<string, unknown>).net as Record<string, unknown>).w1 = [[1]]));
bad("a model out of range", (o) => ((o.model as Record<string, unknown>).consistency = 7));
const odd = parseSharedClone(JSON.stringify({ ...file, name: "<b>Kev</b>\u0007", code: "lowercase" }));
check("a name's markup and control characters are dropped, a bad code replaced", !("error" in odd) && !odd.name.includes("<") && odd.code === codeOf(odd.name), "error" in odd ? odd.error : odd.name);

console.log("Racing friends' clones");
const k1 = keepSharedClone(back as never)!;
keepSharedClone({ ...(back as object), name: "Musa", code: "MUS", laps: undefined, trackId: undefined, vehicle: undefined } as never);
keepSharedClone({ ...(back as object), createdAt: 2 } as never);
check("a newer file from the same person for the same circuit replaces the older", sharedClones().filter((c) => c.name === "Kevin").length === 1 && sharedClones().length === 2);
const rivals = sharedRivalsFor("gen_test", "amg-gt3", ["MUS", "KIG"]);
check("here: the one with laps of this circuit, then the one with a model", rivals.length === 2 && rivals[0].cloneLaps?.length === 3 && rivals[1].clonePlayer !== undefined);
check("each with a tower code of its own (MUS was taken)", new Set(rivals.map((r) => r.code)).size === 2 && rivals[1].code !== "MUS", rivals.map((r) => r.code).join(" "));
keepSharedClone({ ...(back as object), name: "Nyambura", code: "NYA", model: undefined } as never);
const away = sharedRivalsFor("gen_other", "amg-gt3");
check("elsewhere only clones that carry a model race, carried over", away.length === 2 && away.every((r) => r.clonePlayer !== undefined) && !away.some((r) => r.name?.startsWith("Nyambura")));
forgetSharedClone(sharedClones().find((c) => c.name === "Kevin")!.id);
check("removed", sharedClones().length === 2 && k1.id.startsWith("sc-"));
check("Friends' clones race by default, and the setting is kept", DEFAULT_RACE_SETUP.sharedClones === true && parseRaceSetup({ sharedClones: false }).sharedClones === false);

console.log(failed ? `verify-clone-share: ${failed} failed` : "verify-clone-share: all checks passed.");
process.exit(failed ? 1 : 0);
