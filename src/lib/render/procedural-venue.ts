import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { TrackSamplePoint } from "@/types/f1";

/**
 * Overline: the scenery of a circuit that has no 3D model of its own (the generated circuits: lib/trackgen), drawn
 * round the procedural stand-in: a pit building along the start straight, grandstands on it and on the outside of
 * the slowest corners, and woods across the infield and beyond.
 *
 * Visual only. Physics, the AI and the race all run on track_data.json, as on the stand-in it dresses: nothing here is
 * a surface or a wall. Everything stands clear of the circuit's walls (`wallOuterAt`) by a margin, checked against
 * every sample near it, so no car is ever seen driving through a building or a tree.
 *
 * Seeded from the circuit's id: a circuit always looks the same. Built as a handful of draws: the buildings merged
 * into one mesh per material, the trees two instanced meshes (trunks and crowns).
 */

/**
 * What the venue puts where a car could reach it, for Object Detection (sim/object-walls.ts): boxes as built (`addBox`'s
 * centre, size and yaw) and the trees' trunks as posts. Kept on the venue group's `userData.colliders`
 */
export interface VenueColliders {
  boxes: { cx: number; cz: number; sx: number; sz: number; yaw: number; y0: number; y1: number }[];
  posts: { x: number; z: number; r: number; y0: number; y1: number }[];
}

export interface ProceduralVenueOptions {
  id: string;
  samples: readonly TrackSamplePoint[];
  totalLengthM: number;
  /** Distance from the centre line to the outer face of the wall on a side (-1 left, +1 right) */
  wallOuterAt: (s: TrackSamplePoint, side: number) => number;
  /** The stand-in's ground plane */
  groundY: number;
  /** Where the start straight's pole slot sits (m along the lap) */
  startS: number;
  /** Fewer trees on a weak device */
  light?: boolean;
}

/** mulberry32, from the circuit id's hash */
function rngFor(id: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Nearest-sample lookup on a 2D grid (x, z), for the clearance checks */
class SampleGrid {
  private readonly cells = new Map<string, number[]>();
  private readonly reach: Float32Array;
  constructor(private readonly samples: readonly TrackSamplePoint[], wallOuterAt: ProceduralVenueOptions["wallOuterAt"], private readonly cell = 24) {
    this.reach = new Float32Array(samples.length);
    samples.forEach((s, i) => {
      this.reach[i] = Math.max(wallOuterAt(s, -1), wallOuterAt(s, 1));
      const key = this.key(s.position.x, s.position.z);
      const list = this.cells.get(key);
      if (list) list.push(i);
      else this.cells.set(key, [i]);
    });
  }
  private key(x: number, z: number): string {
    return `${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`;
  }
  /** Whether (x, z) is at least `margin` past the walls of every sample within `search` m */
  clear(x: number, z: number, margin: number): boolean {
    const span = Math.ceil((margin + 40) / this.cell);
    const cx = Math.floor(x / this.cell);
    const cz = Math.floor(z / this.cell);
    for (let i = -span; i <= span; i++) {
      for (let j = -span; j <= span; j++) {
        const list = this.cells.get(`${cx + i},${cz + j}`);
        if (!list) continue;
        for (const k of list) {
          const p = this.samples[k].position;
          const need = this.reach[k] + margin;
          const dx = p.x - x;
          const dz = p.z - z;
          if (dx * dx + dz * dz < need * need) return false;
        }
      }
    }
    return true;
  }
}

/** A canvas texture, sRGB, repeating */
function canvasTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): THREE.Texture | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  draw(ctx);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

/** A crowd on its seats: rows of coloured heads over the seat colour */
function crowdTexture(rng: () => number): THREE.Texture | null {
  return canvasTexture(256, 64, (ctx) => {
    ctx.fillStyle = "#2a2f3a";
    ctx.fillRect(0, 0, 256, 64);
    const shirts = ["#e8e8e8", "#ccff00", "#1d4ed8", "#dc2626", "#111827", "#f59e0b", "#06b6d4", "#f472b6", "#22c55e"];
    for (let row = 0; row < 4; row++) {
      for (let x = 2; x < 256; x += 5 + Math.floor(rng() * 3)) {
        if (rng() < 0.18) continue;
        const y = row * 16 + 6;
        ctx.fillStyle = shirts[Math.floor(rng() * shirts.length)];
        ctx.fillRect(x - 2, y, 4, 7);
        ctx.fillStyle = rng() < 0.5 ? "#c58c5c" : "#7a4b2a";
        ctx.fillRect(x - 1.5, y - 3, 3, 3);
      }
    }
  });
}

/** A pit building's front: garage doors under a glass band */
function pitFrontTexture(): THREE.Texture | null {
  return canvasTexture(256, 128, (ctx) => {
    ctx.fillStyle = "#d9dde3";
    ctx.fillRect(0, 0, 256, 128);
    ctx.fillStyle = "#1f2937";
    ctx.fillRect(0, 8, 256, 34);
    ctx.fillStyle = "#64748b";
    for (let x = 0; x < 256; x += 32) ctx.fillRect(x, 8, 2, 34);
    for (let x = 8; x < 256; x += 128) {
      ctx.fillStyle = "#0b0f17";
      ctx.fillRect(x, 62, 112, 66);
      ctx.fillStyle = "#ccff00";
      ctx.fillRect(x, 58, 112, 3);
    }
  });
}

interface Builder {
  parts: THREE.BufferGeometry[];
}

/** A box from its centre, size and yaw (about +Y), into `b` */
function addBox(b: Builder, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, yaw: number, uScale = 0, vScale = uScale) {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  if (uScale > 0) {
    // Its faces' UVs in metres over the tile's size, so a texture repeats at a fixed size on any box
    const uv = g.getAttribute("uv") as THREE.BufferAttribute;
    const pos = g.getAttribute("position") as THREE.BufferAttribute;
    const nrm = g.getAttribute("normal") as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) {
      const ax = Math.abs(nrm.getX(i));
      const ay = Math.abs(nrm.getY(i));
      const u = ax > 0.5 ? pos.getZ(i) : pos.getX(i);
      const v = ay > 0.5 ? pos.getZ(i) : pos.getY(i);
      uv.setXY(i, u / uScale, v / vScale + 0.5);
    }
  }
  g.rotateY(yaw);
  g.translate(cx, cy, cz);
  b.parts.push(g);
}

function meshOf(b: Builder, material: THREE.Material, name: string): THREE.Mesh | null {
  if (!b.parts.length) return null;
  const geo = mergeGeometries(b.parts, false);
  for (const g of b.parts) g.dispose();
  b.parts.length = 0;
  if (!geo) return null;
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  return mesh;
}

export function buildProceduralVenue(o: ProceduralVenueOptions): THREE.Group {
  const group = new THREE.Group();
  group.name = "OverlineProceduralVenue";
  const { samples } = o;
  const n = samples.length;
  if (n < 8) return group;
  const rng = rngFor(o.id);
  const grid = new SampleGrid(samples, o.wallOuterAt);
  const at = (s: number) => samples[Math.floor((((s % o.totalLengthM) + o.totalLengthM) % o.totalLengthM) / o.totalLengthM * n) % n];

  const concrete: Builder = { parts: [] };
  const seats: Builder = { parts: [] };
  const roofs: Builder = { parts: [] };
  const fronts: Builder = { parts: [] };
  const footprints: { x: number; z: number; r: number }[] = [];
  const colliders: VenueColliders = { boxes: [], posts: [] };
  /** A solid box for Object Detection, as `addBox` builds it */
  const solid = (cx: number, cz: number, sx: number, sz: number, yaw: number, y0: number, y1: number) => colliders.boxes.push({ cx, cz, sx, sz, yaw, y0, y1 });

  /**
   * A building `lengthM` long along the track at `s`, its near face `gapM` past the wall on `side`: placed only where
   * every corner of its footprint, and points along its faces, stand clear of the circuit
   */
  const place = (s: number, side: number, lengthM: number, depthM: number, gapM: number) => {
    const c = at(s);
    const fwd = new THREE.Vector3(c.tangent.x, 0, c.tangent.z).normalize();
    const right = new THREE.Vector3(c.binormal.x, 0, c.binormal.z).normalize();
    const off = o.wallOuterAt(c, side) + gapM + depthM / 2;
    const centre = c.position.clone().addScaledVector(right, side * off);
    for (let a = -1; a <= 1; a += 0.25) {
      for (const d of [-1, 1]) {
        const p = centre.clone().addScaledVector(fwd, (a * lengthM) / 2).addScaledVector(right, (side * d * depthM) / 2);
        if (!grid.clear(p.x, p.z, gapM * 0.6)) return null;
      }
    }
    for (const f of footprints) if (Math.hypot(f.x - centre.x, f.z - centre.z) < f.r + Math.max(lengthM, depthM) / 2) return null;
    footprints.push({ x: centre.x, z: centre.z, r: Math.hypot(lengthM, depthM) / 2 + 6 });
    // yaw: the building's local +X along the track, local +Z away from it
    const yaw = Math.atan2(-fwd.z, fwd.x);
    const away = right.clone().multiplyScalar(side);
    return { centre, fwd, away, yaw, baseY: Math.max(o.groundY, c.position.y - 0.3), roadY: c.position.y };
  };

  /** Tiered seats rising away from the track, a roof over the back rows */
  const grandstand = (s: number, side: number, lengthM: number, rows = 9) => {
    const depth = rows * 1.0 + 2;
    const p = place(s, side, lengthM, depth, 7);
    if (!p) return false;
    const { centre, away, yaw, baseY } = p;
    const groundY = o.groundY;
    // a solid plinth from the ground to the first row
    const plinth = Math.max(0.6, baseY - groundY + 1.2);
    const near = centre.clone().addScaledVector(away, -depth / 2);
    addBox(concrete, centre.x, groundY + plinth / 2, centre.z, lengthM, plinth, depth, yaw);
    solid(centre.x, centre.z, lengthM, depth, yaw, groundY, groundY + plinth + 0.55 * rows + 3.4);
    for (let r = 0; r < rows; r++) {
      const rise = plinth + 0.55 * (r + 1);
      const mid = near.clone().addScaledVector(away, 1.0 + r + 0.5);
      // each row a step: its riser face carries the crowd
      addBox(seats, mid.x, groundY + rise - 0.275, mid.z, lengthM, 0.55, 1.0, yaw, 12, 2.2);
    }
    const top = plinth + 0.55 * rows;
    const back = near.clone().addScaledVector(away, depth - 0.4);
    addBox(concrete, back.x, groundY + (top + 3.4) / 2, back.z, lengthM, top + 3.4, 0.8, yaw);
    // the roof, cantilevered over the upper rows, on posts at the back
    const roofMid = near.clone().addScaledVector(away, depth * 0.62);
    addBox(roofs, roofMid.x, groundY + top + 3.6, roofMid.z, lengthM + 2, 0.35, depth * 0.8, yaw);
    for (let x = -lengthM / 2 + 2; x <= lengthM / 2 - 2; x += 12) {
      const post = back.clone().addScaledVector(p.fwd, x).addScaledVector(away, -0.6);
      addBox(roofs, post.x, groundY + (top + 3.6) / 2, post.z, 0.4, top + 3.6, 0.4, yaw);
    }
    return true;
  };

  // The pit building and the main grandstand face each other across the start straight
  const startS = Number.isFinite(o.startS) ? o.startS : 0;
  const pitSide = rng() < 0.5 ? -1 : 1;
  for (const len of [180, 140, 100, 70]) {
    const p = place(startS + 30, pitSide, len, 16, 14);
    if (!p) continue;
    const { centre, away, yaw, fwd } = p;
    const h = 8.5;
    addBox(concrete, centre.x, o.groundY + h / 2, centre.z, len, h, 16, yaw);
    solid(centre.x, centre.z, len, 16, yaw, o.groundY, o.groundY + h);
    // its front: doors and the glass band, on a thin skin facing the track
    const face = centre.clone().addScaledVector(away, -8.05);
    addBox(fronts, face.x, o.groundY + h / 2, face.z, len, h, 0.1, yaw, 8.5);
    addBox(roofs, centre.x, o.groundY + h + 0.25, centre.z, len + 1.5, 0.5, 17.5, yaw);
    // the race control tower at one end
    const tower = centre.clone().addScaledVector(fwd, len / 2 - 8);
    addBox(concrete, tower.x, o.groundY + 9, tower.z, 12, 18, 12, yaw);
    solid(tower.x, tower.z, 12, 12, yaw, o.groundY, o.groundY + 18);
    addBox(fronts, tower.clone().addScaledVector(away, -6.05).x, o.groundY + 14, tower.clone().addScaledVector(away, -6.05).z, 12, 6, 0.1, yaw, 8.5);
    break;
  }
  for (const len of [160, 120, 80]) if (grandstand(startS - 20, -pitSide, len, 12)) break;

  // Grandstands on the outside of the slowest corners: the apex samples of the tightest turns, apart from each other
  const apexes: { s: number; k: number; side: number }[] = [];
  for (let i = 0; i < n; i++) {
    const k = samples[i].curvature;
    const prev = samples[(i - 1 + n) % n].curvature;
    const next = samples[(i + 1) % n].curvature;
    if (Math.abs(k) > 0.012 && Math.abs(k) >= Math.abs(prev) && Math.abs(k) >= Math.abs(next)) {
      // positive curvature turns right: its outside is on the left
      apexes.push({ s: samples[i].s, k: Math.abs(k), side: k > 0 ? -1 : 1 });
    }
  }
  apexes.sort((a, b) => b.k - a.k);
  const used: number[] = [startS];
  let stands = 0;
  for (const a of apexes) {
    if (stands >= 3) break;
    if (used.some((u) => Math.min(Math.abs(u - a.s), o.totalLengthM - Math.abs(u - a.s)) < 250)) continue;
    for (const len of [80, 60, 40]) {
      if (grandstand(a.s, a.side, len, 8)) {
        used.push(a.s);
        stands++;
        break;
      }
    }
  }

  const crowd = crowdTexture(rng);
  const front = pitFrontTexture();
  const meshes = [
    meshOf(concrete, new THREE.MeshStandardMaterial({ color: 0xbfc4cc, roughness: 0.9 }), "Venue_Concrete"),
    meshOf(seats, new THREE.MeshStandardMaterial({ color: crowd ? 0xffffff : 0x3b4252, map: crowd, roughness: 0.95 }), "Venue_Seats"),
    meshOf(roofs, new THREE.MeshStandardMaterial({ color: 0x1b1f27, roughness: 0.6, metalness: 0.3 }), "Venue_Roofs"),
    meshOf(fronts, new THREE.MeshStandardMaterial({ color: front ? 0xffffff : 0xd9dde3, map: front, roughness: 0.5 }), "Venue_PitFront"),
  ];
  for (const m of meshes) if (m) group.add(m);

  // Woods: trees in clumps, a value-noise field deciding where the woods are, none within 22 m of a wall
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const s of samples) {
    minX = Math.min(minX, s.position.x);
    maxX = Math.max(maxX, s.position.x);
    minZ = Math.min(minZ, s.position.z);
    maxZ = Math.max(maxZ, s.position.z);
  }
  const pad = 260;
  minX -= pad; maxX += pad; minZ -= pad; maxZ += pad;
  const lattice = 90;
  const noise = new Map<string, number>();
  const node = (i: number, j: number) => {
    const key = `${i},${j}`;
    let v = noise.get(key);
    if (v === undefined) noise.set(key, (v = rng()));
    return v;
  };
  const woods = (x: number, z: number) => {
    const fx = (x - minX) / lattice, fz = (z - minZ) / lattice;
    const i = Math.floor(fx), j = Math.floor(fz);
    const tx = fx - i, tz = fz - j;
    const sx = tx * tx * (3 - 2 * tx), sz = tz * tz * (3 - 2 * tz);
    const a = node(i, j) + (node(i + 1, j) - node(i, j)) * sx;
    const b = node(i, j + 1) + (node(i + 1, j + 1) - node(i, j + 1)) * sx;
    return a + (b - a) * sz;
  };
  const wanted = o.light ? 450 : 1100;
  const trees: { x: number; z: number; h: number; tone: number }[] = [];
  for (let tries = 0; tries < wanted * 12 && trees.length < wanted; tries++) {
    const x = minX + rng() * (maxX - minX);
    const z = minZ + rng() * (maxZ - minZ);
    const w = woods(x, z);
    if (w < 0.52 || rng() > (w - 0.52) * 3.2) continue;
    if (!grid.clear(x, z, 22)) continue;
    if (footprints.some((f) => Math.hypot(f.x - x, f.z - z) < f.r + 4)) continue;
    trees.push({ x, z, h: 7 + rng() * 9, tone: rng() });
  }
  if (trees.length) {
    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 1, 6);
    trunkGeo.translate(0, 0.5, 0);
    const crownGeo = new THREE.IcosahedronGeometry(1, 1);
    const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x4a3626, roughness: 1 }), trees.length);
    const crowns = new THREE.InstancedMesh(crownGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true }), trees.length);
    trunks.name = "Venue_TreeTrunks";
    crowns.name = "Venue_TreeCrowns";
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const v = new THREE.Vector3();
    const sc = new THREE.Vector3();
    const colour = new THREE.Color();
    trees.forEach((t, i) => {
      // the trunk (0.28 m at its foot, a little more for the roots)
      colliders.posts.push({ x: t.x, z: t.z, r: 0.35, y0: o.groundY, y1: o.groundY + t.h * 0.45 });
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.tone * Math.PI * 2);
      m.compose(v.set(t.x, o.groundY, t.z), q, sc.set(1, t.h * 0.45, 1));
      trunks.setMatrixAt(i, m);
      const r = t.h * (0.26 + t.tone * 0.08);
      m.compose(v.set(t.x, o.groundY + t.h * 0.62, t.z), q, sc.set(r, t.h * 0.42, r));
      crowns.setMatrixAt(i, m);
      // conifers darker and bluer, broadleaf lighter: one hue range across the woods
      colour.setHSL(0.24 + t.tone * 0.09, 0.42 + t.tone * 0.12, 0.2 + (1 - t.tone) * 0.1);
      crowns.setColorAt(i, colour);
    });
    for (const im of [trunks, crowns]) {
      im.castShadow = true;
      im.receiveShadow = true;
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      group.add(im);
    }
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
  }
  group.userData.colliders = colliders;
  group.updateMatrixWorld(true);
  return group;
}
