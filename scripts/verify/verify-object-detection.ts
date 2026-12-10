/**
 * Object Detection (src/lib/sim/object-walls.ts): on a generated circuit (no model of its own), the rigid-body F1
 * meets the barrier lines as walls and stops at them, where without them it drove through; the venue's solid things
 * (buildings, grandstands, tree trunks) become wall outlines where they stand.
 *
 *   npx tsx scripts/verify/verify-object-detection.ts
 */
import * as THREE from "three";
import { generateTrack } from "../../src/lib/trackgen/generate";
import { getActiveTrackData, setActiveTrack, type RawTrackJson } from "../../src/lib/track-data";
import { trackColliders } from "../../src/lib/sim/track-colliders";
import { objectColliderRoot, venueWalls, wallLineLat } from "../../src/lib/sim/object-walls";
import { createLc26Sim } from "../../src/lib/sim/f12026-car/Lc26Sim";
import { runBarrierCrash, vehicleCrashCar } from "../lib/barrier-crash";
import { TrackWallQuery, WALL_SEGMENT_STRIDE } from "../../src/lib/sim/f12026-car/TrackColliderQuery";

let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) failed++;
}

const gen = generateTrack({ seed: "object-detection" });
setActiveTrack(gen.id, gen.data as unknown as RawTrackJson);
const track = getActiveTrackData(1200);
console.log(`circuit ${gen.name}: ${Math.round(track.totalLengthM)} m, ${track.samples.length} samples`);

console.log("the collider root");
const root = objectColliderRoot(track.samples, null);
check("built for a circuit with no model", root !== null && root.getObjectByName("Track_Collider_Wall_Line") !== undefined);
const { ground, walls } = trackColliders(root!);
check("walls only: the cars stay on the samples' ground", ground === null && walls.segments.length / WALL_SEGMENT_STRIDE >= track.samples.length * 2 - 4, `${walls.segments.length / WALL_SEGMENT_STRIDE} segments`);

// The line stands where the classic physics reads it
{
  const s = track.samples[Math.floor(track.samples.length / 3)];
  const lat = wallLineLat(s, 1);
  const bl = Math.hypot(s.binormal.x, s.binormal.z) || 1;
  const x = s.position.x + (lat * s.binormal.x) / bl;
  const z = s.position.z + (lat * s.binormal.z) / bl;
  const ids = new Int32Array(64);
  const n = walls.near(x, z, 1.5, ids);
  check("a wall stands on the right barrier line", n > 0);
}

console.log("flat out into the barriers (rigid-body F1)");
// Two corners each side: the tightest apexes' outsides, and a straight
const hits: { s: number; side: -1 | 1 }[] = [];
const L = track.totalLengthM;
for (const frac of [0.2, 0.55]) for (const side of [-1, 1] as const) hits.push({ s: L * frac, side });
for (const h of hits) {
  const car = createLc26Sim(track, root);
  const r = runBarrierCrash(track, walls, vehicleCrashCar(car), { sHit: h.s, side: h.side, angleDeg: 25, speedKmh: 160, fps: 120 });
  check(
    `${h.side < 0 ? "left" : "right"} barrier at ${Math.round(h.s)} m: stopped at the face`,
    r.finite && r.maxCgPenM <= 0.05 && !r.cgBehind && r.maxPenM < 0.35,
    `hit at ${Math.round(r.impactKmh)} km/h, outline ${r.maxPenM.toFixed(2)} m past, CG ${r.maxCgPenM.toFixed(2)} m`
  );
}

console.log("without Object Detection (as before)");
{
  const car = createLc26Sim(track, null);
  const r = runBarrierCrash(track, walls, vehicleCrashCar(car), { sHit: hits[0].s, side: hits[0].side, angleDeg: 25, speedKmh: 160, fps: 120 });
  check("the same crash with no colliders drives through the line", r.cgBehind || r.maxCgPenM > 1, `CG ${r.maxCgPenM.toFixed(1)} m past`);
}

console.log("the venue's solid things");
{
  const b = venueWalls({
    boxes: [{ cx: 100, cz: 50, sx: 40, sz: 16, yaw: 0.6, y0: 0, y1: 8 }],
    posts: [{ x: -30, z: 20, r: 0.35, y0: 0, y1: 6 }],
  });
  const m = b.mesh("Track_Collider_Wall_Objects")!;
  const q = new TrackWallQuery([m]);
  check("a box is its four sides, a trunk an outline of eight", q.segmentCount === 12, `${q.segmentCount}`);
  const ids = new Int32Array(32);
  check("the trunk stands where the tree is", q.near(-30, 20, 0.5, ids) > 0 && q.near(-30, 25, 0.5, ids) === 0);
  // The box turned as addBox turns it: a corner of a 40 x 16 box at yaw 0.6
  const cos = Math.cos(0.6), sin = Math.sin(0.6);
  const cx = 100 + 20 * cos + 8 * sin;
  const cz = 50 - 20 * sin + 8 * cos;
  check("the box turned as drawn", q.near(cx, cz, 0.2, ids) > 0);
  check("hidden: collision only", m.visible === false);
}
void THREE;

if (failed) {
  console.error(`verify-object-detection: ${failed} check(s) failed`);
  process.exit(1);
}
console.log("verify-object-detection: all checks passed.");
