/**
 * Overline: places the procedural venue (render/procedural-venue.ts) round every generated circuit and checks it:
 * what it built, and that nothing stands within the clearance of the circuit's walls.
 *   npx tsx scripts/tracks/check-venue.ts
 */
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { getActiveTrackData, setActiveTrack, type RawTrackJson } from "../../src/lib/track-data";
import { buildProceduralVenue } from "../../src/lib/render/procedural-venue";

const index = JSON.parse(readFileSync("src/lib/trackgen/generated-index.json", "utf8")) as { info: { id: string } }[];
let failed = 0;
for (const { info: { id } } of index) {
  setActiveTrack(id, JSON.parse(readFileSync(`public/tracks/${id}/track_data.json`, "utf8")) as RawTrackJson);
  const track = getActiveTrackData();
  const wallOuterAt = (s: (typeof track.samples)[number], side: number) => {
    const hw = s.width * 0.5;
    const w = side === -1 ? s.wallLeftM : s.wallRightM;
    return w !== undefined && Number.isFinite(w) && w > hw + 1 ? w : hw + 12;
  };
  const minY = Math.min(...track.samples.map((s) => s.position.y));
  const venue = buildProceduralVenue({
    id, samples: track.samples, totalLengthM: track.totalLengthM, wallOuterAt, groundY: minY - 0.14,
    startS: track.spawnGrid[0]?.s ?? 0,
  });
  // the closest any vertex of a building, or any tree, comes to the circuit past its walls
  let worst = Infinity;
  const near = (x: number, z: number) => {
    let d = Infinity;
    for (const s of track.samples) {
      const reach = Math.max(wallOuterAt(s, -1), wallOuterAt(s, 1));
      d = Math.min(d, Math.hypot(s.position.x - x, s.position.z - z) - reach);
    }
    return d;
  };
  const parts: string[] = [];
  const v = new THREE.Vector3();
  const m = new THREE.Matrix4();
  for (const child of venue.children) {
    if ((child as THREE.InstancedMesh).isInstancedMesh) {
      const im = child as THREE.InstancedMesh;
      for (let i = 0; i < im.count; i += 1) {
        im.getMatrixAt(i, m);
        v.setFromMatrixPosition(m);
        worst = Math.min(worst, near(v.x, v.z));
      }
      parts.push(`${child.name} ${im.count}`);
    } else {
      const pos = (child as THREE.Mesh).geometry.getAttribute("position");
      for (let i = 0; i < pos.count; i += 7) worst = Math.min(worst, near(pos.getX(i), pos.getZ(i)));
      parts.push(`${child.name} ${Math.round(pos.count / 24)} boxes`);
    }
  }
  const ok = worst > 3 && venue.children.some((c) => c.name === "Venue_Seats");
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${id}: ${parts.join(", ")}; nearest ${worst.toFixed(1)} m past the walls`);
}
process.exit(failed ? 1 : 0);
