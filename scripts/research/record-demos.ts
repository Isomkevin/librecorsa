/**
 * A dataset of driving for imitation learning and world models: the game's own AI driver laps circuits in the
 * research environment, and every decision is written down as one JSON line, observation, action, reward and what
 * came next. Deterministic: the same arguments write the same file.
 *
 *   npx tsx scripts/research/record-demos.ts [--tracks gen_04zkdax,gen_0jp1s0g] [--vehicle amg-gt3] [--laps 2]
 *     [--pace 0.92,0.96,1] [--out data/demos.jsonl]
 *
 * Each line: {"track","vehicle","pace","episode","t","obs":[...],"action":[steer,throttle,brake],"reward","next_obs":[...],
 * "done"}. `--pace` sets how hard the AI driver pushes (its share of the car's limit), one episode each, so the data
 * has slower and faster driving of the same circuit. The first line is a header with the observation's names.
 */
import { createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { OBS_NAMES, OverlineEnv } from '../../src/lib/research/overline-env';
import type { RawTrackJson } from '../../src/lib/track-data';

const argv = process.argv.slice(2);
const opt = (name: string, fallback: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const all = readdirSync('public/tracks').filter((id) => existsSync(`public/tracks/${id}/track_data.json`)).sort();
const tracks = opt('tracks', all.slice(0, 2).join(',')).split(',');
const vehicle = opt('vehicle', 'amg-gt3');
const laps = Number(opt('laps', '1'));
const paces = opt('pace', '0.94,1').split(',').map(Number);
const out = opt('out', 'data/demos.jsonl');
const r4 = (a: ArrayLike<number>) => Array.from(a, (v) => Math.round(v * 1e4) / 1e4);

mkdirSync(dirname(out), { recursive: true });
const file = createWriteStream(out);
file.write(JSON.stringify({ header: true, version: 1, obs_names: OBS_NAMES, action: ['steer', 'throttle', 'brake'], tracks, vehicle, laps, paces }) + '\n');
let episode = 0;
let lines = 0;
for (const id of tracks) {
  const raw = JSON.parse(readFileSync(`public/tracks/${id}/track_data.json`, 'utf8')) as RawTrackJson;
  for (const pace of paces) {
    const env = new OverlineEnv({ trackId: id, track: raw, vehicle, laps });
    let { obs } = env.reset();
    if (env.simCar.aiPaceScale !== undefined) env.simCar.aiPaceScale = pace;
    for (let t = 0; ; t++) {
      const r = env.step('expert');
      const done = r.terminated || r.truncated;
      file.write(JSON.stringify({ track: id, vehicle, pace, episode, t, obs: r4(obs), action: r4(Object.values(r.info.action!)), reward: Math.round(r.reward * 1e4) / 1e4, next_obs: r4(r.obs), done }) + '\n');
      lines++;
      obs = r.obs;
      if (done) {
        process.stderr.write(`${id} pace ${pace}: ${t + 1} steps, laps ${JSON.stringify(r.info.laps)}, ${r.info.reason}\n`);
        break;
      }
    }
    episode++;
  }
}
file.end(() => process.stderr.write(`${lines} steps in ${episode} episodes → ${out}\n`));
