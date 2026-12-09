/**
 * Does a clone drive its player's racing line? Headless, on the game's physics:
 *  1. The AI laps a circuit; its laps keep where across the road it was (the line it drives).
 *  2. Those laps are shifted `--shift` m to the right, as a player who takes a wider line would drive.
 *  3. A clone of the shifted laps races alone, and its own laps are recorded the same way.
 * The clone's line should be the shifted one, not the AI's, and its lap a clean one.
 *
 *   npx tsx scripts/ai/clone-line-experiment.ts [--track gen_0jp1s0g] [--car amg-gt3] [--shift 1.5]
 */
import { readFileSync } from 'node:fs';
import type { RawTrackJson } from '../../src/lib/track-data';
import { loadCircuit, recordLaps } from '../../src/lib/ai/overlord/overlord-sim';
import { fitLine } from '../../src/lib/ai/clone/clone-line';
import { aiDriversFor } from '../../src/lib/sim/ai-drivers';

const argv = process.argv.slice(2);
const opt = (n: string, d: string) => (argv.includes(`--${n}`) ? argv[argv.indexOf(`--${n}`) + 1] : d);
const id = opt('track', 'gen_0jp1s0g');
const car = opt('car', 'amg-gt3');
const shift = Number(opt('shift', '1.5'));
let failed = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) failed++;
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${what}`);
};

const c = loadCircuit(id, JSON.parse(readFileSync(`public/tracks/${id}/track_data.json`, 'utf8')) as RawTrackJson, car)!;
const L = c.track.totalLengthM;
const ai = { ...aiDriversFor(1)[0], code: 'AIX' };
const aiLaps = recordLaps(c, ai, 60, 3);
check(aiLaps.length >= 3 && aiLaps.every((l) => l.lat?.length === l.speed.length), `the AI's ${aiLaps.length} laps keep a line`);
const aiLine = fitLine(aiLaps, L)!;

// a wider driver: the same laps, shifted right but kept on the road
const half = (s: number) => c.track.getSampleAtDistance(s).width / 2 - 1.3;
const wide = aiLaps.map((l) => ({ ...l, lat: l.lat!.map((v, i) => Math.round(Math.max(-half(i * 5), Math.min(half(i * 5), v + shift)) * 10) / 10) }));
const wideLine = fitLine(wide, L)!;
const cloneLaps = recordLaps(c, { code: 'CLN', name: 'Clone', teamColorHex: '#ccff00', pace: 1, cloneLaps: wide }, 60, 3);
check(cloneLaps.length >= 2, `the clone lapped ${cloneLaps.length} times (${cloneLaps.map((l) => (l.lapTimeMs / 1000).toFixed(2)).join(', ')} s; the AI ${aiLaps.map((l) => (l.lapTimeMs / 1000).toFixed(2)).join(', ')} s)`);
const cloneLine = fitLine(cloneLaps.map((l) => ({ ...l, valid: true })), L)!;
const mae = (a: number[], b: number[]) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
const toWide = mae(cloneLine, wideLine);
const toAi = mae(cloneLine, aiLine);
const wantGap = mae(wideLine, aiLine);
console.log(`  the wide line is ${wantGap.toFixed(2)} m from the AI's on average; the clone's is ${toWide.toFixed(2)} m from the wide one, ${toAi.toFixed(2)} m from the AI's`);
check(toWide < toAi * 0.5, "the clone drives the player's line, not the AI's");
check(toWide < 0.6, 'within 0.6 m of it on average');
process.exit(failed ? 1 : 0);
