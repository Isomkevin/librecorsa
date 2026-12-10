/**
 * Object Detection (Settings > Driving): nothing a car can reach is passed through.
 *
 * A circuit with a 3D model of its own has its barriers as wall colliders (`Track_Collider_Wall_*`), which every car
 * already hits. A circuit without one (the generated circuits, a mod's track made of samples alone) had only the
 * track data's barrier lines, which the classic physics reads (f1-physics-2026.ts applyWallLines) and the 6-DOF car
 * did not read at all: it drove through the fence and into the woods (playtest 10 Dec 2026). And the stand-in venue
 * round those circuits (render/procedural-venue.ts) was drawn only.
 *
 * With Object Detection on, such a circuit gets a collider root of its own (`objectColliderRoot`): its barrier lines as
 * upright walls, and the venue's buildings, grandstands and tree trunks as solid outlines. It is attached to every car
 * as a circuit model's root would be (`attachTrackRoot`), so the classic physics, the 6-DOF car, the AI field and the
 * physics worker all meet the same walls with the impacts, damage and sounds a barrier already gives. Collision only:
 * nothing here is drawn.
 */
import * as THREE from "three";
import type { TrackSamplePoint } from "@/types/f1";
import type { VenueColliders } from "@/lib/render/procedural-venue";

/** As f1-physics-2026.ts reads a barrier line: never nearer the road's edge than this (m), or this when none is given */
export const WALL_LINE_MIN_RUNOFF_M = 2.5;
export const WALL_LINE_DEFAULT_RUNOFF_M = 5.8;
/** The barrier walls stand from this far under the road to this far over it (m) */
const WALL_DOWN_M = 1.0;
const WALL_UP_M = 1.6;
/** Sides of the outline round a post (a tree trunk) */
const POST_SIDES = 8;

/** The barrier line's lateral offset on a side (-1 left, +1 right), as the classic physics reads it */
export function wallLineLat(s: Pick<TrackSamplePoint, "width" | "wallLeftM" | "wallRightM">, side: number): number {
  const wall = side > 0 ? s.wallRightM : s.wallLeftM;
  const edge = s.width * 0.5;
  return wall !== undefined && Number.isFinite(wall) ? Math.max(edge + WALL_LINE_MIN_RUNOFF_M, wall) : edge + WALL_LINE_DEFAULT_RUNOFF_M;
}

/** Upright quads, a corner pair at a time: (ax, az) to (bx, bz), from y0 to y1 */
class WallBuilder {
  readonly positions: number[] = [];

  quad(ax: number, az: number, bx: number, bz: number, y0: number, y1: number): void {
    if (Math.hypot(bx - ax, bz - az) < 0.05) return;
    this.positions.push(ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y0, az, bx, y1, bz, ax, y1, az);
  }

  mesh(name: string): THREE.Mesh | null {
    if (!this.positions.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ visible: false }));
    m.name = name;
    m.visible = false;
    return m;
  }
}

/** The barrier lines of a lap of samples as upright walls, both sides, closed round the lap */
export function barrierLineWalls(samples: readonly TrackSamplePoint[], builder = new WallBuilder()): WallBuilder {
  const n = samples.length;
  if (n < 2) return builder;
  for (const side of [-1, 1]) {
    for (let i = 0; i < n; i++) {
      const a = samples[i];
      const b = samples[(i + 1) % n];
      const la = wallLineLat(a, side);
      const lb = wallLineLat(b, side);
      const ra = Math.hypot(a.binormal.x, a.binormal.z) || 1;
      const rb = Math.hypot(b.binormal.x, b.binormal.z) || 1;
      const ax = a.position.x + (side * la * a.binormal.x) / ra;
      const az = a.position.z + (side * la * a.binormal.z) / ra;
      const bx = b.position.x + (side * lb * b.binormal.x) / rb;
      const bz = b.position.z + (side * lb * b.binormal.z) / rb;
      const y0 = Math.min(a.position.y, b.position.y) - WALL_DOWN_M;
      const y1 = Math.max(a.position.y, b.position.y) + WALL_UP_M;
      builder.quad(ax, az, bx, bz, y0, y1);
    }
  }
  return builder;
}

/** The venue's solid outlines: each box's four sides, each post as a ring of POST_SIDES */
export function venueWalls(c: VenueColliders, builder = new WallBuilder()): WallBuilder {
  for (const b of c.boxes) {
    // As addBox: the box's local x along `sx`, z along `sz`, turned by `yaw` about +Y, then moved to its centre
    const cos = Math.cos(b.yaw);
    const sin = Math.sin(b.yaw);
    const corner = (lx: number, lz: number) => [b.cx + lx * cos + lz * sin, b.cz - lx * sin + lz * cos] as const;
    const hx = b.sx / 2;
    const hz = b.sz / 2;
    const pts = [corner(-hx, -hz), corner(hx, -hz), corner(hx, hz), corner(-hx, hz)];
    for (let k = 0; k < 4; k++) {
      const [ax, az] = pts[k];
      const [bx, bz] = pts[(k + 1) % 4];
      builder.quad(ax, az, bx, bz, b.y0, b.y1);
    }
  }
  for (const p of c.posts) {
    for (let k = 0; k < POST_SIDES; k++) {
      const a0 = (k / POST_SIDES) * Math.PI * 2;
      const a1 = ((k + 1) / POST_SIDES) * Math.PI * 2;
      builder.quad(p.x + Math.cos(a0) * p.r, p.z + Math.sin(a0) * p.r, p.x + Math.cos(a1) * p.r, p.z + Math.sin(a1) * p.r, p.y0, p.y1);
    }
  }
  return builder;
}

/**
 * The collider root for a circuit with no model of its own: its barrier lines and its venue's solid things as wall
 * colliders (named `Track_Collider_Wall_*`, so sim/track-colliders.ts collects them as a model's barriers), no road
 * collider (the cars stay on the track samples' ground). Null when there is nothing to collide with
 */
export function objectColliderRoot(samples: readonly TrackSamplePoint[], venue: VenueColliders | null): THREE.Object3D | null {
  const root = new THREE.Group();
  root.name = "ObjectDetectionColliders";
  const line = barrierLineWalls(samples).mesh("Track_Collider_Wall_Line");
  const objects = venue ? venueWalls(venue).mesh("Track_Collider_Wall_Objects") : null;
  for (const m of [line, objects]) if (m) root.add(m);
  if (!root.children.length) return null;
  root.updateMatrixWorld(true);
  return root;
}
