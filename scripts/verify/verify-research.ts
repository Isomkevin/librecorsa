/**
 * Overline's research environment (src/lib/research): the observation, determinism, the reward, how an episode ends,
 * the expert, the stdio server's protocol, and the benchmark's scoring.
 */
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { readFileSync } from "node:fs";
import { OBS_NAMES, OBS_SIZE, OverlineEnv, baselineAction } from "../../src/lib/research/overline-env";
import { benchmarkCircuits, runBenchmark, NO_LAP_SCORE } from "../../src/lib/research/benchmark";
import type { RawTrackJson } from "../../src/lib/track-data";

let failed = 0;
const check = (name: string, ok: boolean, detail?: string) => {
  if (!ok) failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
};
const raw = (id: string) => JSON.parse(readFileSync(`public/tracks/${id}/track_data.json`, "utf8")) as RawTrackJson;
const ID = "gen_0jp1s0g";
const make = (extra = {}) => new OverlineEnv({ trackId: ID, track: raw(ID), vehicle: "amg-gt3", ...extra });

async function main() {
  console.log("The observation");
  const env = make();
  const { obs } = env.reset();
  check("has a name for every value", OBS_NAMES.length === OBS_SIZE && obs.length === OBS_SIZE);
  check("is finite and small", Array.from(obs).every((v) => Number.isFinite(v) && Math.abs(v) <= 4), Array.from(obs, (v) => v.toFixed(2)).join(" "));
  check("a flying start is moving", obs[0] > 0.2, `speed ${(obs[0] * 80).toFixed(1)} m/s`);

  console.log("Determinism");
  const run = () => {
    const e = make();
    let o = e.reset().obs;
    const trace: number[] = [];
    for (let i = 0; i < 300; i++) {
      const r = e.step(baselineAction(o));
      o = r.obs;
      trace.push(r.reward, ...o);
    }
    return trace;
  };
  const a = run();
  const b = run();
  check("the same actions give the same observations and rewards, step for step", a.length === b.length && a.every((v, i) => v === b[i]));

  console.log("An expert lap");
  const e2 = make();
  e2.reset();
  let R = 0;
  let last;
  for (;;) {
    last = e2.step("expert");
    R += last.reward;
    if (last.terminated || last.truncated) break;
  }
  const lap = last.info.laps[0];
  check("the game's AI driver finishes the lap, within track limits", last.terminated && last.info.reason === "laps" && lap?.valid === true, JSON.stringify(last.info.laps));
  check("at its full pace on this circuit (1:05-1:15)", lap !== undefined && lap.ms > 65_000 && lap.ms < 75_000, `${lap?.ms} ms`);
  check("the return is about the lap's length / 100", Math.abs(R - e2.lengthM / 100) < 1.5, `${R.toFixed(2)} vs ${(e2.lengthM / 100).toFixed(2)}`);
  check("each expert step says what the AI did", last.info.action !== undefined && Math.abs(last.info.action.steer) <= 1);
  let threw = false;
  try {
    e2.step({ steer: 0, throttle: 0, brake: 0 });
  } catch {
    threw = true;
  }
  check("a step after the end is refused", threw);

  console.log("An episode cut short");
  const e3 = make({ patienceS: 3 });
  e3.reset();
  let r3;
  for (let i = 0; i < 2000; i++) {
    r3 = e3.step({ steer: 1, throttle: 1, brake: 0 });
    if (r3.terminated || r3.truncated) break;
  }
  check("full lock off the road ends it, not as a finished lap", r3 !== undefined && r3.truncated && !r3.terminated && (r3.info.reason === "offTrack" || r3.info.reason === "stopped"), r3?.info.reason);
  const e4 = make({ maxSteps: 5 });
  e4.reset();
  let r4;
  for (let i = 0; i < 5; i++) r4 = e4.step({ steer: 0, throttle: 1, brake: 0 });
  check("the step budget ends it", r4?.truncated === true && r4.info.reason === "steps");

  console.log("The server");
  const server = spawn(process.execPath, ["--import", "tsx", "scripts/research/env-server.ts"], { stdio: ["pipe", "pipe", "ignore"] });
  const lines = createInterface({ input: server.stdout! });
  const queue: string[] = [];
  const waiters: ((l: string) => void)[] = [];
  lines.on("line", (l) => (waiters.length ? waiters.shift()!(l) : queue.push(l)));
  const ask = (o: unknown) =>
    new Promise<Record<string, unknown>>((res) => {
      server.stdin!.write(JSON.stringify(o) + "\n");
      const take = (l: string) => res(JSON.parse(l));
      if (queue.length) take(queue.shift()!);
      else waiters.push(take);
    });
  const spec = await ask({ cmd: "spec" });
  check("spec names the observation and the circuits", spec.obs_size === OBS_SIZE && Array.isArray(spec.tracks) && (spec.benchmark as string[]).includes("bench-fast"));
  check("an unknown circuit is an error, and the server goes on", "error" in (await ask({ cmd: "make", track: "../../etc" })));
  const made = await ask({ cmd: "make", track: "bench-fast", vehicle: "amg-gt3" });
  check("a benchmark circuit is made", made.ok === true && Number(made.length_m) > 3000, `${made.length_m} m`);
  await ask({ cmd: "reset" });
  let s: Record<string, unknown> = {};
  for (let i = 0; i < 20; i++) s = await ask({ cmd: "step", action: [0, 1, 0] });
  check("steps answer with an observation and a reward", Array.isArray(s.obs) && (s.obs as number[]).length === OBS_SIZE && typeof s.reward === "number" && (s.reward as number) > 0);
  check("a bad action is an error", "error" in (await ask({ cmd: "step", action: [1, 2] })));
  server.stdin!.write(JSON.stringify({ cmd: "close" }) + "\n");
  await new Promise((r) => server.on("exit", r));

  console.log("The benchmark");
  const circuits = await benchmarkCircuits(async (id) => raw(id));
  check("six circuits, four held out, generated the same every time", circuits.length === 6 && circuits.filter((c) => c.heldOut).length === 4 && JSON.stringify((await benchmarkCircuits(async (id) => raw(id)))[5].raw).length === JSON.stringify(circuits[5].raw).length);
  const two = [circuits[1], circuits[4]];
  const expert = runBenchmark(two, () => "expert");
  check("the expert scores 1", expert.score === 1, JSON.stringify(expert.circuits.map((c) => c.lapMs)));
  const stopped = runBenchmark([circuits[1]], () => ({ steer: 0, throttle: 0, brake: 1 }));
  check("no lap scores the penalty", stopped.score === NO_LAP_SCORE);

  console.log(failed ? `verify-research: ${failed} failed` : "verify-research: all checks passed.");
  process.exit(failed ? 1 : 0);
}
main();
