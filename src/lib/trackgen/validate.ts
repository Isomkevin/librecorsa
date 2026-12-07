/**
 * Structural checks on a generated circuit's track data: what must hold before the game offers it. The
 * `tracks:verify` script runs them on every listed circuit, and anything that generates circuits at run time (the AI
 * Overlord) runs them before registering one. No three.js and no DOM.
 */
import { SAMPLE_SPACING_M, type GeneratedTrackJson } from "./generate";

export interface ValidationReport {
  ok: boolean;
  problems: string[];
}

const finite = (v: unknown): boolean => typeof v === "number" && Number.isFinite(v);
const vecOk = (v: unknown, len = 3): boolean => Array.isArray(v) && v.length === len && v.every(finite);

export function validateGeneratedTrack(data: GeneratedTrackJson): ValidationReport {
  const problems: string[] = [];
  const fail = (msg: string) => problems.push(msg);
  const L = data.metadata.lengthMeters;
  const n = data.samples.length;
  const half = Number.parseFloat(data.metadata.widthMeters) / 2;

  if (!finite(L) || L <= 0) fail(`length ${L} is not a positive number`);
  if (n * SAMPLE_SPACING_M !== L) fail(`${n} samples at ${SAMPLE_SPACING_M} m make ${n * SAMPLE_SPACING_M} m, not the ${L} m stated`);
  for (const key of ["left", "right", "wallLeft", "wallRight"] as const) {
    if (data.boundaries[key].length !== n) fail(`boundary ${key} has ${data.boundaries[key].length} points for ${n} samples`);
  }

  // Every sample well formed and 5 m from the next, the last one included (the lap closes)
  for (let i = 0; i < n; i++) {
    const a = data.samples[i];
    const b = data.samples[(i + 1) % n];
    if (!vecOk(a.p) || !vecOk(a.r) || !vecOk(a.t) || !vecOk(a.yProf, 9) || ![a.v, a.ro, a.wL, a.wR].every(finite)) {
      fail(`sample ${i} has a missing or non-finite value`);
      break;
    }
    const d = Math.hypot(b.p[0] - a.p[0], b.p[2] - a.p[2]);
    if (Math.abs(d - SAMPLE_SPACING_M) > 0.25) {
      fail(`samples ${i} and ${(i + 1) % n} are ${d.toFixed(2)} m apart, not ${SAMPLE_SPACING_M} m`);
      break;
    }
    if (Math.abs(a.ro) > half) fail(`racing line at sample ${i} is off the road (${a.ro} m)`);
    if (a.wL < half + 2.9 || a.wR < half + 2.9) fail(`barrier at sample ${i} is inside the least run-off`);
    if (problems.length > 12) break;
  }

  // Gradient: the road never steeper than 7 % between samples
  for (let i = 0; i < n; i++) {
    const g = Math.abs(data.samples[(i + 1) % n].p[1] - data.samples[i].p[1]) / SAMPLE_SPACING_M;
    if (g > 0.07) {
      fail(`gradient ${(g * 100).toFixed(1)} % at sample ${i}`);
      break;
    }
  }

  // Grid: 20 slots, on the road, behind the line, on the straight
  if (data.spawnGrid.length !== 20) fail(`${data.spawnGrid.length} grid slots, not 20`);
  for (const slot of data.spawnGrid) {
    if (!vecOk(slot.position) || Math.abs(slot.lateral) > half - 1) fail(`grid slot ${slot.slot} is off the road`);
    const i = Math.floor(slot.s / SAMPLE_SPACING_M) % n;
    if (data.samples[i].turn !== 0) fail(`grid slot ${slot.slot} is in a corner`);
  }

  // Turns numbered 1..N in lap order; sectors cover the lap; gates and cameras well formed
  data.turns.forEach((t, i) => {
    if (t.number !== i + 1) fail(`turn ${i + 1} is numbered ${t.number}`);
    if (i > 0 && t.sApprox <= data.turns[i - 1].sApprox) fail(`turn ${t.number} is not after turn ${t.number - 1}`);
  });
  const sec = data.sectors;
  if (sec.length !== 3 || sec[0].startS !== 0 || sec[2].endS !== L || sec[0].endS !== sec[1].startS || sec[1].endS !== sec[2].startS) {
    fail("sectors don't cover the lap in order");
  }
  if (data.checkpoints.some((c) => !vecOk(c.left) || !vecOk(c.right) || !vecOk(c.normal))) fail("a checkpoint gate is malformed");
  if (data.cameras.some((c) => !vecOk(c.position) || !vecOk(c.forward))) fail("a camera is malformed");

  return { ok: problems.length === 0, problems };
}
