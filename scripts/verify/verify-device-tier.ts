/**
 * The device's preset (src/lib/render/device-tier.ts) and Minimum's plan (adaptive-quality.ts): a first start picks
 * the tier the GPU suits, room to spare moves it up a tier, slow frames at the floor move it down and keep it from
 * coming back, a player's own preset is offered a step up once instead of being changed, a CPU rasteriser stays on
 * Minimum until the GPU changes, and Minimum draws Low with its cuts.
 *
 *   npx tsx scripts/verify/verify-device-tier.ts
 */
import {
  DEMOTE_DRIVING_MS,
  markOffered,
  planStart,
  PROMOTE_ROOM_MS,
  readProfile,
  recordSession,
  startTier,
  tierGraphics,
  tierOf,
  writeProfile,
  type DeviceTier,
  type SessionReport,
  type StartContext,
} from "../../src/lib/render/device-tier";
import { MINIMUM_SCALE, ladderFor, presetPlan, QualityGovernor, STEP_DOWN } from "../../src/lib/render/adaptive-quality";
import type { KeyValueStore } from "../../src/lib/render/gpu-health";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${!ok && detail ? ` (${detail})` : ""}`);
  if (!ok) failed++;
}

function mapStore(): KeyValueStore {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}

const RTX = "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0, D3D11)";
const UHD = "ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)";
const SWIFT = "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)";

let n = 0;
const report = (gpu: string, tier: DeviceTier, over: Partial<SessionReport> = {}): SessionReport => ({
  id: `s${n++}`,
  gpu,
  tier,
  drivingMs: 6 * 60_000,
  roomMs: PROMOTE_ROOM_MS,
  stepsDown: 0,
  slowAtFloor: false,
  ...over,
});

/** One page start: the plan, with its profile saved and its graphics applied as TrackGate does */
function start(store: KeyValueStore, ctx: StartContext) {
  const plan = planStart(store, ctx);
  writeProfile(store, plan.profile);
  if (plan.apply) Object.assign(ctx.graphics, plan.apply);
  return plan;
}

console.log("first starts");
check("CPU rasteriser starts on Minimum", startTier("software", false) === "minimum");
check("older Intel starts on Low", startTier("weak", false) === "low");
check("other desktop starts on High", startTier("ok", false) === "high");
check("phone starts on Medium", startTier("ok", true) === "medium");
check("tier <-> graphics", tierOf(tierGraphics("minimum")) === "minimum" && tierOf({ quality: "low", minimum: false }) === "low" && tierOf(tierGraphics("ultra")) === "ultra");

{
  const store = mapStore();
  const g = { quality: "high", minimum: false, presetAuto: true };
  const plan = start(store, { gpuName: SWIFT, gpuClass: "software", touch: false, webgpu: false, graphics: g });
  check("auto preset on a CPU rasteriser moves to Minimum", plan.moved === "start" && tierOf(g) === "minimum");
  recordSession(store, report(SWIFT, "minimum"));
  const again = start(store, { gpuName: SWIFT, gpuClass: "software", touch: false, webgpu: false, graphics: g });
  check("a CPU rasteriser with room stays on Minimum", again.apply === null && tierOf(g) === "minimum");
  // Graphics acceleration turned on: another renderer, a fresh start for its class
  recordSession(store, report(RTX, "minimum", { roomMs: 0 }));
  const on = start(store, { gpuName: SWIFT, gpuClass: "ok", touch: false, webgpu: true, graphics: g });
  check("the GPU changing starts again on its class's tier", on.moved === "start" && tierOf(g) === "high", `${on.moved} ${tierOf(g)}`);
}

console.log("moving up and down (the game's preset)");
{
  const store = mapStore();
  const g = { quality: "high", minimum: false, presetAuto: true };
  start(store, { gpuName: RTX, gpuClass: "ok", touch: false, webgpu: true, graphics: g });
  recordSession(store, report(RTX, "high", { roomMs: PROMOTE_ROOM_MS / 2 }));
  let p = start(store, { gpuName: RTX, gpuClass: "ok", touch: false, webgpu: true, graphics: g });
  check("half the room needed: no move yet", p.apply === null && tierOf(g) === "high" && (readProfile(store)?.roomMs ?? 0) === PROMOTE_ROOM_MS / 2);
  recordSession(store, report(RTX, "high", { roomMs: PROMOTE_ROOM_MS / 2 }));
  p = start(store, { gpuName: RTX, gpuClass: "ok", touch: false, webgpu: true, graphics: g });
  check("room adds up over sessions: High -> Ultra with WebGPU", p.moved === "up" && tierOf(g) === "ultra");
  recordSession(store, report(RTX, "ultra", { slowAtFloor: true, stepsDown: 9, roomMs: 0 }));
  p = start(store, { gpuName: RTX, gpuClass: "ok", touch: false, webgpu: true, graphics: g });
  check("slow at the floor: Ultra -> High", p.moved === "down" && tierOf(g) === "high");
  check("the tier it came down from is the ceiling", readProfile(store)?.ceiling === "ultra");
  recordSession(store, report(RTX, "high"));
  p = start(store, { gpuName: RTX, gpuClass: "ok", touch: false, webgpu: true, graphics: g });
  check("never back above the ceiling", p.apply === null && tierOf(g) === "high");
}
{
  const store = mapStore();
  const g = { quality: "high", minimum: false, presetAuto: true };
  start(store, { gpuName: RTX, gpuClass: "ok", touch: false, webgpu: false, graphics: g });
  recordSession(store, report(RTX, "high"));
  const p = start(store, { gpuName: RTX, gpuClass: "ok", touch: false, webgpu: false, graphics: g });
  check("no WebGPU: High is the top", p.apply === null && tierOf(g) === "high");
  recordSession(store, report(RTX, "high", { slowAtFloor: true, drivingMs: DEMOTE_DRIVING_MS - 1000 }));
  const q = start(store, { gpuName: RTX, gpuClass: "ok", touch: false, webgpu: false, graphics: g });
  check("a short slow session does not move it down", q.apply === null && tierOf(g) === "high");
  recordSession(store, report(RTX, "high", { stepsDown: 2, roomMs: PROMOTE_ROOM_MS }));
  check("a session that stepped down adds no room", (readProfile(store)?.pending.length ?? 0) === 1);
}
{
  const store = mapStore();
  const g = { quality: "low", minimum: false, presetAuto: true };
  start(store, { gpuName: UHD, gpuClass: "weak", touch: false, webgpu: false, graphics: g });
  recordSession(store, report(UHD, "low"));
  const p = start(store, { gpuName: UHD, gpuClass: "weak", touch: false, webgpu: false, graphics: g });
  check("an older Intel with room: Low -> Medium", p.moved === "up" && tierOf(g) === "medium");
}
{
  const store = mapStore();
  const g = { quality: "medium", minimum: false, presetAuto: true };
  start(store, { gpuName: "Apple GPU", gpuClass: "ok", touch: true, webgpu: false, graphics: g });
  recordSession(store, report("Apple GPU", "medium"));
  start(store, { gpuName: "Apple GPU", gpuClass: "ok", touch: true, webgpu: false, graphics: g });
  recordSession(store, report("Apple GPU", "high"));
  const p = start(store, { gpuName: "Apple GPU", gpuClass: "ok", touch: true, webgpu: false, graphics: g });
  check("a phone goes no higher than High", tierOf(g) === "high" && p.apply === null);
}

console.log("the player's own preset");
{
  const store = mapStore();
  const g = { quality: "medium", minimum: false, presetAuto: false };
  start(store, { gpuName: RTX, gpuClass: "ok", touch: false, webgpu: true, graphics: g });
  check("first start keeps the player's preset", tierOf(g) === "medium");
  recordSession(store, report(RTX, "medium"));
  const p = start(store, { gpuName: RTX, gpuClass: "ok", touch: false, webgpu: true, graphics: g });
  check("room: offered High, nothing changed", p.offer === "high" && p.apply === null && tierOf(g) === "medium");
  markOffered(store, "high");
  recordSession(store, report(RTX, "medium"));
  const q = start(store, { gpuName: RTX, gpuClass: "ok", touch: false, webgpu: true, graphics: g });
  check("offered once per tier", q.offer === null);
  recordSession(store, report(RTX, "medium", { slowAtFloor: true, stepsDown: 4, roomMs: 0 }));
  start(store, { gpuName: RTX, gpuClass: "ok", touch: false, webgpu: true, graphics: g });
  check("slow frames never move the player's own preset", tierOf(g) === "medium");
}

console.log("session reports");
{
  const store = mapStore();
  recordSession(store, report(RTX, "high", { id: "same", drivingMs: 30_000 }));
  recordSession(store, report(RTX, "high", { id: "same", drivingMs: 60_000 }));
  const pending = readProfile(store)?.pending ?? [];
  check("a later write of the same session replaces it", pending.length === 1 && pending[0].drivingMs === 60_000);
  store.setItem("overline.deviceTier.v1", "{not json");
  check("a broken profile reads as none", readProfile(store) === null);
}

console.log("Minimum's plan");
{
  const min = presetPlan("low", 1, { minimum: true });
  const low = presetPlan("low", 1, {});
  check("Minimum draws Low", min.quality === "low" && min.shadows === "off" && !min.reflections);
  check(`Minimum draws ${MINIMUM_SCALE * 100}% of Low's resolution`, Math.abs(min.renderScale - MINIMUM_SCALE) < 1e-9 && low.renderScale === 1);
  check("Minimum's cuts are on from the start", Boolean(min.farCars && min.shortScenery && min.halfMirrors));
  check("the flag means nothing above Low", !presetPlan("high", 1, { minimum: true }).minimum && presetPlan("high", 1, { minimum: true }).renderScale === 1);
  check("Minimum's ladder takes nothing Minimum already took", ladderFor("low", 1, { minimum: true }).every((r) => !["mirrors", "farCars", "scenery", "res85", "res70"].includes(r.id)));
}

console.log("the governor's session record");
{
  const gov = new QualityGovernor(3, 0, { recover: true });
  let t = 0;
  const budget = 1000 / 60;
  // Grace, then 40 s of fine frames with room
  for (; t < STEP_DOWN.startGraceMs + 41_000; t += budget) gov.frame(t, budget, budget, null, true);
  const fine = gov.sessionRecord;
  check("fine seconds at level 0 count as room", fine.roomMs >= 39_000 && fine.stepsDown === 0 && !fine.slowAtFloor, JSON.stringify(fine));
  // Slow frames until every rung is on and it is still slow
  for (const end = t + 60_000; t < end; t += 50) gov.frame(t, 50, budget, null, false);
  const slow = gov.sessionRecord;
  check("slow frames step down, then mark slow at the floor", slow.stepsDown === 3 && slow.slowAtFloor, JSON.stringify(slow));
  gov.clearSessionRecord();
  check("a new record starts clean", gov.sessionRecord.roomMs === 0 && gov.sessionRecord.stepsDown === 0 && !gov.sessionRecord.slowAtFloor);
}

if (failed) {
  console.error(`verify-device-tier: ${failed} check(s) failed`);
  process.exit(1);
}
console.log("verify-device-tier: all checks passed.");
