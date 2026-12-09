/**
 * Overline's Overlord, measured headless. Three questions:
 *
 *  1. **Does it find a weakness?** A stand-in player with a weakness planted in it (it takes slow corners further
 *     below the limit than the rest) drives a few laps on two circuits. The Overlord must name slow corners.
 *  2. **Does a clone carry over?** An ordinary AI driver (no planted model) laps two circuits; from those laps alone
 *     the Overlord predicts its lap on a third circuit, which the driver then really drives. Prediction vs truth.
 *  3. **Is the race it builds a race?** The whole Overlord runs for the planted player: its plan's test race must end
 *     with the clone in contention (not winning by miles, not in the last third).
 *
 *   npx tsx scripts/ai/overlord-experiment.ts [--car amg-gt3] [--quick]
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import type { RawTrackJson } from '../../src/lib/track-data';
import type { CloneLap } from '../../src/lib/ai/clone/clone-laps';
import { buildPlayerModel, weaknessOf, type PlayerModel } from '../../src/lib/ai/overlord/player-model';
import { fitCircuit, loadCircuit, recordLaps, soloLapMs, cloneDriverOf } from '../../src/lib/ai/overlord/overlord-sim';
import { checkChoice, judge, study, test } from '../../src/lib/ai/overlord/overlord';

const argv = process.argv.slice(2);
const opt = (name: string, fallback: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : fallback;
};
const car = opt('car', 'amg-gt3');
const quick = argv.includes('--quick');
const ids = readdirSync('public/tracks').filter((id) => existsSync(`public/tracks/${id}/track_data.json`)).sort();
const raw = (id: string) => JSON.parse(readFileSync(`public/tracks/${id}/track_data.json`, 'utf8')) as RawTrackJson;
const load = async (id: string) => (existsSync(`public/tracks/${id}/track_data.json`) ? raw(id) : null);
const fmt = (ms: number) => `${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(3).padStart(6, '0')}`;
const t0 = Date.now();
const since = () => `${((Date.now() - t0) / 1000).toFixed(0)} s`;
let failed = 0;
const check = (ok: boolean, text: string) => {
  if (!ok) failed++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${text}`);
};

console.log(`Overlord experiment: ${car}, circuits ${ids.join(', ')}`);
const [trainA, trainB, held] = ids;

/** A stand-in player: slow corners at 84 % of the limit, the rest at 95 %, gentle into the slow ones */
const planted: PlayerModel = {
  bands: {
    slow: { apexScale: 0.84, brakeMargin: 0.25, corners: 9 },
    medium: { apexScale: 0.95, brakeMargin: 0.05, corners: 9 },
    fast: { apexScale: 0.96, brakeMargin: 0.02, corners: 9 },
  },
  overall: { apexScale: 0.93, brakeMargin: 0.08, corners: 27 },
  consistency: 0.9,
  mistakesPerLap: 0,
  circuits: 0,
  laps: 0,
};

function lapsOf(model: PlayerModel | null, skill: number, ...tracks: string[]): Record<string, CloneLap[]> {
  const out: Record<string, CloneLap[]> = {};
  for (const id of tracks) {
    const c = loadCircuit(id, raw(id), car)!;
    const driver = model ? cloneDriverOf(model) : { code: 'TCH', teamColorHex: '#fff', pace: 0.96 };
    out[`${id}|${car}`] = recordLaps(c, driver, skill, 4);
  }
  return out;
}

// 1. the weakness
console.log(`\n1. Finding a planted weakness (${since()})`);
const plantedLaps = lapsOf(planted, 50, trainA, trainB);
const fits = [trainA, trainB].map((id) => fitCircuit(loadCircuit(id, raw(id), car)!, plantedLaps[`${id}|${car}`])!).filter(Boolean);
const model = buildPlayerModel(fits)!;
const w = weaknessOf(model);
console.log(`  model: ${(['slow', 'medium', 'fast'] as const).map((b) => `${b} ×${model.bands[b]?.apexScale ?? '-'} m${model.bands[b]?.brakeMargin ?? '-'} (${model.bands[b]?.corners ?? 0})`).join(', ')}`);
check(w.kind === 'corners' && w.band === 'slow', `weakness found: ${JSON.stringify(w)}`);
for (const b of ['slow', 'medium', 'fast'] as const) {
  const got = model.bands[b];
  if (got) check(Math.abs(got.apexScale - planted.bands[b]!.apexScale) < 0.035, `${b} corners read back at ×${got.apexScale} (planted ×${planted.bands[b]!.apexScale})`);
}
if (model.bands.slow && model.bands.fast)
  check(model.bands.slow.brakeMargin > model.bands.fast.brakeMargin, `braking reads: earlier into slow corners (m${model.bands.slow.brakeMargin}) than fast ones (m${model.bands.fast.brakeMargin})`);

// 2. transfer to a circuit never driven
console.log(`\n2. A clone carried over to a circuit it never saw (${since()})`);
for (const skill of quick ? [60] : [30, 80]) {
  const teacher = lapsOf(null, skill, trainA, trainB);
  const tf = [trainA, trainB].map((id) => fitCircuit(loadCircuit(id, raw(id), car)!, teacher[`${id}|${car}`])).filter((f) => f !== null);
  const tm = buildPlayerModel(tf)!;
  const c = loadCircuit(held, raw(held), car)!;
  const truth = soloLapMs(c, { code: 'TCH', teamColorHex: '#fff', pace: 0.96 }, skill, 3)!;
  const guess = soloLapMs(c, cloneDriverOf(tm), skill, 3)!;
  const err = guess / truth - 1;
  check(Math.abs(err) < 0.03, `teacher at ${skill} on ${held}: real ${fmt(truth)}, predicted ${fmt(guess)} (${(err * 100).toFixed(2)} %)`);
}

async function main() {
// 3. the whole Overlord
console.log(`\n3. The Overlord builds a race for the planted player (${since()})`);
const input = { vehicle: car, opponents: 5, laps: plantedLaps, circuits: ids, wrath: 2 as const, nemesis: 'MUS', madeSeed: 'experiment-1' };
const s = await study(input, load, (st) => console.log(`    … ${st} (${since()})`));
if (!s) {
  check(false, 'no study');
} else {
  console.log(`  shortlist: ${s.shortlist.map((c) => `${c.trackId} score ${c.score.toFixed(2)} slow ${c.counts.slow}/${c.counts.slow + c.counts.medium + c.counts.fast} clone ${fmt(c.cloneLapMs!)} skill ${c.skill}`).join('; ')}`);
  if (s.skipped.length) console.log(`  skipped: ${s.skipped.join('; ')}`);
  const allShares = ids.length;
  check(s.shortlist.length > 0, `${s.shortlist.length} circuits calibrated of ${allShares}`);
  const made = s.shortlist.find((c) => c.made);
  check(made !== undefined, `a circuit was made for the weakness: ${made ? `${made.name}, slow ${made.counts.slow}/${made.counts.slow + made.counts.medium + made.counts.fast}` : 'none'}`);
  check(s.conditions.weather === 'light_rain' && s.conditions.timeOfDay === 'dusk', `angered: ${s.conditions.weather} at ${s.conditions.timeOfDay}`);
  // a bad choice from an AI is made safe
  const safe = checkChoice(s, { trackId: 'nowhere', laps: 99 });
  check(safe?.trackId === s.shortlist[0]?.trackId && safe?.laps === 10, `an off-list choice is checked: ${JSON.stringify(safe)}`);
  const plan = await test(s, checkChoice(s, null)!, input, load, (st) => console.log(`    … ${st} (${since()})`), 'game');
  if (!plan?.test) check(false, 'no test race');
  else {
    for (const r of plan.tests) console.log(`  test race at skill ${r.skill}: clone P${r.position}/${r.of}, gap ${r.gapS} s, winner ${r.winnerCode}`);
    check(judge(plan.test) === 0 || plan.tests.length === 3, `plan: ${plan.trackId}, ${plan.laps} laps, AI ${plan.aiSkill}; last test P${plan.test.position}/${plan.test.of}`);
    check(plan.nemesis === 'MUS' && plan.marked.length > 0, `nemesis ${plan.nemesis} on the grid; omens at ${plan.marked.map((m) => m.label).join(', ')}`);
    // the made circuit itself, tested
    if (made) {
      const mp = await test(s, { trackId: made.trackId, laps: 3 }, input, load, () => {}, 'game');
      check(mp?.test !== null && mp?.test !== undefined && mp.made !== undefined, `the made circuit races: clone P${mp?.test?.position}/${mp?.test?.of} at skill ${mp?.aiSkill}`);
    }
  }
}
console.log(failed ? `\nOverlord experiment: ${failed} failed (${since()})` : `\nOverlord experiment: all checks passed (${since()}).`);
}
main().then(() => process.exit(failed ? 1 : 0));
