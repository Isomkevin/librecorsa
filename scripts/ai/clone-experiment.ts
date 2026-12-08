/**
 * Overline's ghost clones, measured: does a clone fitted from a driver's laps drive like that driver?
 *
 * Deterministic and headless. A "teacher" (an AI driver at a known skill, standing in for a player) laps a circuit
 * alone and its laps are recorded as the game records a player's (ai/clone/clone-laps.ts). A clone is fitted from
 * them (clone-fit.ts) and laps the same circuit alone. Compared: lap time, and the slowest speed through every
 * corner. Run for teachers of several skills, a clone must land near its own teacher, and the clones must keep their
 * teachers' order.
 *
 *   npx tsx scripts/ai/clone-experiment.ts [--track gen_04zkdax] [--car amg-gt3] [--skills 30,60,90] [--laps 6]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { setActiveTrack, getActiveTrackData, type RawTrackJson } from '../../src/lib/track-data';
import { vehicleModelSpec } from '../../src/lib/cars/vehicle-models';
import { createAmgGt3Sim } from '../../src/lib/sim/gt3/AmgGt3Sim';
import { AiOpponentField, type AiDriverDef } from '../../src/lib/sim/ai-opponents';
import { TrackEnvironment } from '../../src/lib/sim/track-environment';
import { DEFAULT_SESSION_CONDITIONS } from '../../src/lib/sim/weather';
import { LAP_SAMPLE_FIELDS, type LapRecording } from '../../src/lib/sim/lap-types';
import { traceOf, type CloneLap } from '../../src/lib/ai/clone/clone-laps';
import { fitClone } from '../../src/lib/ai/clone/clone-fit';
import { cornerSections, decelEnvelope } from '../../src/lib/sim/ai-tuning';
import type { SimulatorCar } from '../../src/lib/sim/simulator-car';

const argv = process.argv.slice(2);
const opt = (name: string, fallback: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : fallback;
};
const trackId = opt('track', 'gen_04zkdax');
const carKind = opt('car', 'amg-gt3');
const skills = opt('skills', '30,60,90').split(',').map(Number);
const laps = Number(opt('laps', '6'));
const DT = 1 / 120;

setActiveTrack(trackId, JSON.parse(readFileSync(`public/tracks/${trackId}/track_data.json`, 'utf8')) as RawTrackJson);
const track = getActiveTrackData(1200);
const L = track.totalLengthM;
const sections = cornerSections(track);
const makeSim = (): SimulatorCar => (carKind === 'amg-gt3' ? createAmgGt3Sim(track, null) : vehicleModelSpec(carKind as never).createSim(track, null));

interface Run {
  lapTimesMs: number[];
  traces: CloneLap[];
  report: ReturnType<AiOpponentField['report']>;
}

/** One car alone for `laps` laps; its laps after the first (the standing start) recorded as a player's would be */
function lapAlone(driver: AiDriverDef, skill: number): Run {
  const env = new TrackEnvironment(track, { ...DEFAULT_SESSION_CONDITIONS });
  const field = new AiOpponentField(track, makeSim(), [driver], env, { skill, seed: 7, learning: false, spectate: true, trackId, damage: 'off' });
  field.raceLaps = laps;
  field.startRace(true);
  const sim = field.sims()[0];
  const stride = LAP_SAMPLE_FIELDS.length;
  const iS = LAP_SAMPLE_FIELDS.indexOf('s');
  const iV = LAP_SAMPLE_FIELDS.indexOf('speedKmh');
  const iB = LAP_SAMPLE_FIELDS.indexOf('brake');
  let data: number[] = [];
  let lapStart = 0;
  let lastS = sim.sMeters;
  let lapsSeen = 0;
  let t = 0;
  const lapTimesMs: number[] = [];
  const traces: CloneLap[] = [];
  while (field.phase !== 'finished' && t < 60 + laps * 240) {
    env.update(DT, field.sims());
    field.update(DT);
    t += DT;
    const s = sim.sMeters;
    if (s < lastS - L / 2) {
      // over the line: a lap done (the first one only after the start)
      if (lapsSeen > 0) {
        const ms = (t - lapStart) * 1000;
        lapTimesMs.push(ms);
        const rec = { trackId, vehicle: carKind, lapTimeMs: ms, recordedAt: 0, trackLengthM: L, data } as unknown as LapRecording;
        const lap = traceOf(rec, true);
        if (lap) traces.push(lap);
      }
      lapsSeen++;
      lapStart = t;
      data = [];
    }
    lastS = s;
    if (lapsSeen > 0) {
      const row = new Array<number>(stride).fill(0);
      row[iS] = s;
      row[iV] = sim.telemetry.speedKmh;
      row[iB] = sim.telemetry.brake;
      data.push(...row);
    }
  }
  return { lapTimesMs, traces, report: field.report() };
}

/** The slowest speed through every corner, averaged over the run's laps (m/s) */
function cornerSpeeds(traces: CloneLap[]): number[] {
  return sections.map((sec) => {
    const vs = traces.map((tr) => {
      let v = Infinity;
      for (let b = 0; b < tr.speed.length; b++) {
        const s = (b + 0.5) * 5;
        const inside = sec.fromM <= sec.toM ? s >= sec.fromM && s < sec.toM : s >= sec.fromM || s < sec.toM;
        if (inside) v = Math.min(v, tr.speed[b]);
      }
      return v;
    });
    return vs.reduce((a, b) => a + b, 0) / vs.length;
  });
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const fmt = (ms: number) => `${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(3).padStart(6, '0')}`;

console.log(`Ghost clone experiment: ${trackId}, ${carKind}, ${laps} laps each, teachers at skill ${skills.join(', ')}`);
const results: { skill: number; teacherMs: number; cloneMs: number; cornerErrPct: number }[] = [];
let failed = 0;
for (const skill of skills) {
  const teacher = lapAlone({ code: 'TCH', teamColorHex: '#ffffff', pace: 0.96 }, skill);
  const clone = lapAlone({ code: 'CLN', teamColorHex: '#ccff00', pace: 1, cloneLaps: teacher.traces }, skill);
  if (process.env.CLONE_DEBUG) {
    // where the clone loses time: the mean speed of teacher and clone along the lap, every 100 m
    const avg = (tr: CloneLap[], b: number) => mean(tr.map((x) => x.speed[b]));
    const brk = (tr: CloneLap[], b: number) => mean(tr.map((x) => x.brake[b]));
    const rows: string[] = [];
    for (let b = 0; b < teacher.traces[0].speed.length; b += 10) rows.push(`${b * 5}m t${avg(teacher.traces, b).toFixed(0)}/${brk(teacher.traces, b).toFixed(1)} c${avg(clone.traces, b).toFixed(0)}/${brk(clone.traces, b).toFixed(1)}`);
    console.log(rows.join('  '));
    console.log(sections.map((x) => `${x.label}:${x.fromM.toFixed(0)}-${x.toM.toFixed(0)}`).join(' '));
  }
  const tv = cornerSpeeds(teacher.traces);
  const cv = cornerSpeeds(clone.traces);
  const errs = tv.map((v, i) => Math.abs(cv[i] - v) / v);
  const r = { skill, teacherMs: mean(teacher.lapTimesMs), cloneMs: mean(clone.lapTimesMs), cornerErrPct: mean(errs) * 100 };
  results.push(r);
  const lapErr = Math.abs(r.cloneMs - r.teacherMs) / r.teacherMs;
  const ok = lapErr < 0.025 && r.cornerErrPct < 5;
  if (!ok) failed++;
  console.log(
    `  ${ok ? 'ok  ' : 'FAIL'} skill ${String(skill).padStart(3)}: teacher ${fmt(r.teacherMs)}  clone ${fmt(r.cloneMs)}  (${((r.cloneMs / r.teacherMs - 1) * 100).toFixed(2)} %), ` +
      `corner speeds within ${r.cornerErrPct.toFixed(2)} %  [${teacher.traces.length} laps learnt]`
  );
}
const ordered = results.every((r, i) => i === 0 || Math.sign(r.cloneMs - results[i - 1].cloneMs) === Math.sign(r.teacherMs - results[i - 1].teacherMs));
if (!ordered) failed++;
console.log(`  ${ordered ? 'ok  ' : 'FAIL'} the clones keep their teachers' order`);
// the fitted profile of the last teacher, for a look at what a clone holds (--out: its laps, as the game keeps them)
const last = lapAlone({ code: 'TCH', teamColorHex: '#ffffff', pace: 0.96 }, skills[skills.length - 1]);
if (opt('out', '')) writeFileSync(opt('out', ''), JSON.stringify({ [`${trackId}|${carKind}`]: last.traces }));
const probe = makeSim() as unknown as { aiBaseSpeedProfile?: () => Float64Array };
const base = probe.aiBaseSpeedProfile?.();
if (base) {
  const prof = fitClone(last.traces, sections, L, base, decelEnvelope(base, L));
  console.log(`  profile: consistency ${prof?.consistency}, mistakes/lap ${prof?.mistakesPerLap}, corners ` + prof?.corners.map((c) => `${c.label} ×${c.apexScale} m${c.brakeMargin}`).join(', '));
}
console.log(failed ? `Ghost clone experiment: ${failed} failed` : 'Ghost clone experiment: all checks passed.');
process.exit(failed ? 1 : 0);
