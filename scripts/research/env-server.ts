/**
 * Overline's research environment over stdin/stdout, one JSON object a line, for agents in any language (the Python
 * client is scripts/research/python/overline_env.py). Requests and answers:
 *
 *   {"cmd":"spec"}                                     → {"obs_names":[...],"obs_size":25,"action":["steer","throttle","brake"],
 *                                                         "tracks":[...],"vehicles":[...]}
 *   {"cmd":"make","track":"gen_04zkdax","vehicle":"amg-gt3","laps":1,"frame_skip":6}
 *                                                      → {"ok":true,"length_m":3600}
 *   {"cmd":"reset"}                                    → {"obs":[...],"info":{...}}
 *   {"cmd":"step","action":[steer,throttle,brake]}     → {"obs":[...],"reward":r,"terminated":b,"truncated":b,"info":{...}}
 *   {"cmd":"step","action":"expert"}                   → the same, the game's AI driving; info.action is what it did
 *   {"cmd":"close"}                                    → exits
 *
 * A request that fails answers {"error":"..."} and the server goes on. Nothing but answers is written to stdout.
 *
 *   npx tsx scripts/research/env-server.ts
 */
import { createInterface } from 'node:readline';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { OBS_NAMES, OBS_SIZE, OverlineEnv } from '../../src/lib/research/overline-env';
import { VEHICLE_MODELS } from '../../src/lib/cars/vehicle-models';
import type { RawTrackJson } from '../../src/lib/track-data';
import { HELD_OUT } from '../../src/lib/research/benchmark';
import { generateTrack } from '../../src/lib/trackgen/generate';

// The game's modules log to the console as they load: keep stdout for answers only
const say = (o: unknown) => process.stdout.write(JSON.stringify(o) + '\n');
console.log = console.info = console.warn = (...a: unknown[]) => process.stderr.write(a.map(String).join(' ') + '\n');

const tracks = () => readdirSync('public/tracks').filter((id) => existsSync(`public/tracks/${id}/track_data.json`)).sort();
let env: OverlineEnv | null = null;

function handle(req: Record<string, unknown>): unknown {
  switch (req.cmd) {
    case 'spec':
      return { obs_names: OBS_NAMES, obs_size: OBS_SIZE, action: ['steer', 'throttle', 'brake'], tracks: tracks(), benchmark: HELD_OUT.map((h) => h.id), vehicles: Object.keys(VEHICLE_MODELS) };
    case 'make': {
      const id = String(req.track ?? 'gen_04zkdax');
      const held = HELD_OUT.find((h) => h.id === id);
      const path = `public/tracks/${id}/track_data.json`;
      if (!held && (!/^[\w-]+$/.test(id) || !existsSync(path))) return { error: `no circuit ${id}` };
      const { id: _drop, ...spec } = held ?? { id };
      env = new OverlineEnv({
        trackId: id,
        track: held ? (generateTrack(spec as typeof held).data as unknown as RawTrackJson) : (JSON.parse(readFileSync(path, 'utf8')) as RawTrackJson),
        vehicle: String(req.vehicle ?? 'amg-gt3'),
        laps: Number(req.laps ?? 1),
        frameSkip: Number(req.frame_skip ?? 6),
        ...(req.max_steps !== undefined ? { maxSteps: Number(req.max_steps) } : {}),
        ...(req.standing_start !== undefined ? { standingStart: Boolean(req.standing_start) } : {}),
      });
      const first = env.reset();
      return { ok: true, length_m: env.lengthM, obs: Array.from(first.obs) };
    }
    case 'reset': {
      if (!env) return { error: 'make an environment first' };
      const r = env.reset();
      return { obs: Array.from(r.obs), info: r.info };
    }
    case 'step': {
      if (!env) return { error: 'make an environment first' };
      const a = req.action;
      const action =
        a === 'expert' ? 'expert' : Array.isArray(a) && a.length === 3 ? { steer: Number(a[0]), throttle: Number(a[1]), brake: Number(a[2]) } : null;
      if (!action) return { error: 'action: [steer, throttle, brake] or "expert"' };
      const r = env.step(action);
      return { obs: Array.from(r.obs), reward: r.reward, terminated: r.terminated, truncated: r.truncated, info: r.info };
    }
    case 'close':
      process.exit(0);
    default:
      return { error: `unknown cmd ${String(req.cmd)}` };
  }
}

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  try {
    say(handle(JSON.parse(line) as Record<string, unknown>));
  } catch (e) {
    say({ error: e instanceof Error ? e.message : String(e) });
  }
});
rl.on('close', () => process.exit(0));
