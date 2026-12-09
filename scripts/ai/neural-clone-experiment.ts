/**
 * Does the small neural clone (ai/clone/corner-net.ts) carry a player to circuits they never drove better than the
 * corner bands (overlord/player-model.ts)? Headless, on the game's physics:
 *  1. A stand-in player is planted whose speed through a corner rises smoothly with the corner's speed (and who
 *     brakes more gently into the big stops), as real drivers do, not in three steps.
 *  2. They lap four circuits; their clone is fitted on each and the player model built from those fits.
 *  3. On three circuits they never drove, the model's clone is built twice (bands, network) and compared with the
 *     player planted there: corner by corner, and by lap time (each raced alone the same way).
 *  4. A second player whose skill changes in steps at the bands' own edges: the model should keep the bands for them
 *     (it cross-validates both on the player's corners and uses the network only where it predicts better).
 *
 *   npx tsx scripts/ai/neural-clone-experiment.ts [--car amg-gt3]
 */
import { readFileSync } from 'node:fs';
import type { RawTrackJson } from '../../src/lib/track-data';
import type { CloneProfile } from '../../src/lib/ai/clone/clone-fit';
import { cornerFeatures } from '../../src/lib/ai/clone/corner-net';
import { buildPlayerModel, transferClone, usesNet } from '../../src/lib/ai/overlord/player-model';
import { fitCircuit, loadCircuit, recordLaps, soloLapMs } from '../../src/lib/ai/overlord/overlord-sim';

const argv = process.argv.slice(2);
const car = argv.includes('--car') ? argv[argv.indexOf('--car') + 1] : 'amg-gt3';
const raw = (id: string) => JSON.parse(readFileSync(`public/tracks/${id}/track_data.json`, 'utf8')) as RawTrackJson;
const TRAIN = ['gen_04zkdax', 'gen_0jp1s0g', 'gen_0wejrfq', 'gen_0yunqf0'];
const TEST = ['gen_1godwb8', 'gen_1j8dmfr', 'gen_1nwgxcb'];
const SKILL = 60;
const t0 = Date.now();
let failed = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) failed++;
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${what}`);
};

// the planted player: smooth in the corner's speed, gentler into big stops
const sig = (v: number) => 1 / (1 + Math.exp(-v));
let plantedApex = (vApex: number) => 0.66 + 0.3 * sig((vApex - 32) / 5);
const plantedMargin = (drop: number) => Math.max(0.02, Math.min(0.6, 0.12 + 0.012 * drop));
const plantedOn = (id: string): CloneProfile => {
  const c = loadCircuit(id, raw(id), car)!;
  const f = cornerFeatures(c.study.sections, c.base, c.track.totalLengthM);
  return {
    corners: c.study.sections.map((s, i) => ({ label: s.label, apexScale: plantedApex(f[i][0]), brakeMargin: plantedMargin(f[i][2]), samples: 3 })),
    consistency: 0.92,
    mistakesPerLap: 0,
    lapsUsed: 3,
    bestLapMs: 0,
    medianLapMs: 0,
  };
};
const driver = (p: CloneProfile) => ({ code: 'PLY', teamColorHex: '#ffffff', pace: 1, cloneProfile: p });
const lapsOn = (id: string) => {
  const p = plantedOn(id);
  const c = loadCircuit(id, raw(id), car)!;
  return recordLaps(c, driver(p), SKILL, 3);
};

console.log(`Recording the planted player on ${TRAIN.length} circuits`);
const fits = TRAIN.map((id) => {
  const laps = lapsOn(id);
  return fitCircuit(loadCircuit(id, raw(id), car)!, laps)!;
}).filter(Boolean);
const model = buildPlayerModel(fits)!;
check(usesNet(model), `the network trained on ${model.net?.corners} corners of ${model.net?.circuits} circuits; cross-validated ${model.net?.cvMae} against the bands' ${model.net?.bandsCvMae}: used (${((Date.now() - t0) / 1000).toFixed(0)} s)`);

const mae = (a: number[], b: number[]) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
let bandsApex = 0;
let netApex = 0;
let bandsLap = 0;
let netLap = 0;
for (const id of TEST) {
  const planted = plantedOn(id);
  const c = loadCircuit(id, raw(id), car)!;
  const L = c.track.totalLengthM;
  const bands = transferClone(model, c.study.sections, c.base, L, { bandsOnly: true });
  const net = transferClone(model, c.study.sections, c.base, L);
  const truth = planted.corners.map((x) => x.apexScale);
  const eb = mae(bands.corners.map((x) => x.apexScale), truth);
  const en = mae(net.corners.map((x) => x.apexScale), truth);
  const realMs = soloLapMs(loadCircuit(id, raw(id), car)!, driver(planted), SKILL, 3)!;
  const bMs = soloLapMs(loadCircuit(id, raw(id), car)!, driver(bands), SKILL, 3)!;
  const nMs = soloLapMs(loadCircuit(id, raw(id), car)!, driver(net), SKILL, 3)!;
  const pb = Math.abs(bMs / realMs - 1) * 100;
  const pn = Math.abs(nMs / realMs - 1) * 100;
  bandsApex += eb / TEST.length;
  netApex += en / TEST.length;
  bandsLap += pb / TEST.length;
  netLap += pn / TEST.length;
  console.log(`  ${id}: corners off by ${eb.toFixed(3)} (bands) / ${en.toFixed(3)} (network); lap ${(realMs / 1000).toFixed(2)} s, bands ${(bMs / 1000).toFixed(2)} (${pb.toFixed(2)} %), network ${(nMs / 1000).toFixed(2)} (${pn.toFixed(2)} %)`);
}
console.log(`  mean: corners ${bandsApex.toFixed(3)} vs ${netApex.toFixed(3)}; lap ${bandsLap.toFixed(2)} % vs ${netLap.toFixed(2)} % (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
check(netApex < bandsApex, 'the network reads unseen corners closer than the bands');
check(netLap <= bandsLap + 0.1, 'and its clone laps at least as close to the player');

console.log('A player who changes in steps, at the bands\' own edges');
plantedApex = (v: number) => (v < 25 ? 0.74 : v > 44.5 ? 0.96 : 0.88);
const stepModel = buildPlayerModel(TRAIN.map((id) => fitCircuit(loadCircuit(id, raw(id), car)!, lapsOn(id))!).filter(Boolean))!;
check(!usesNet(stepModel), `the model keeps the bands for them (network ${stepModel.net?.cvMae} against the bands' ${stepModel.net?.bandsCvMae})`);
process.exit(failed ? 1 : 0);
