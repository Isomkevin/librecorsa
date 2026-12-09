/**
 * Trains the parametric driving policy (src/lib/research/parametric-agent.ts) on Overline's research environment
 * with the cross-entropy method: each round, sample policies around the current mean, drive a flying lap with each
 * on the training circuits, keep the fastest, move the mean and spread towards them. Training circuits are generated
 * circuits outside the benchmark, so overline-tt-v1's held-out circuits stay unseen.
 *
 *   npx tsx scripts/research/train-cem.ts [--rounds 20] [--pop 12] [--elite 4] [--tracks a,b,c] [--workers 2]
 *     [--out src/lib/research/agents/cem-v1.json]
 *
 * Fitness: the mean over the circuits of lap time / the game's AI driver's lap time there (as the benchmark scores),
 * a lap out of the track limits or none counting 2. Deterministic: the sampler is seeded.
 */
import { fork } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BASELINE_PARAMS, clampParams, PARAM_KEYS, PARAM_RANGES, type AgentParams } from "../../src/lib/research/parametric-agent";
import { NO_LAP_SCORE } from "../../src/lib/research/benchmark";

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name: string, fallback: string) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const ROUNDS = Number(opt("rounds", "20"));
const POP = Number(opt("pop", "12"));
const ELITE = Number(opt("elite", "4"));
const TRACKS = opt("tracks", "gen_0wejrfq,gen_0yunqf0,gen_1godwb8").split(",");
const WORKERS = Number(opt("workers", "2"));
const OUT = opt("out", "src/lib/research/agents/cem-v1.json");
const START = opt("start", "");
/** How much riding the edge costs in the fitness (0: the benchmark's score alone) */
const MARGIN = Number(opt("margin", "1"));
/** Validation circuits (validation.ts) the safety margin is chosen on at the end; none: no choice */
const VALIDATE = opt("validate", "").split(",").filter(Boolean);
/** --resume: carry on from what OUT holds (its best parameters as the new mean, its rounds and log kept) */
const RESUME = argv.includes("--resume") && existsSync(OUT) ? (JSON.parse(readFileSync(OUT, "utf8")) as { rounds: number; params: AgentParams; trainedParams?: AgentParams; fitness: number; log: { round: number; best: number; meanFit: number; eliteFit: number }[] }) : null;

// a seeded normal sampler (mulberry32 + Box-Muller)
let seed = 0x0e11a;
const rand = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const normal = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());

type Lap = { id: string; lapMs: number | null; valid: boolean; offS: number; maxLat: number };
const workers = Array.from({ length: WORKERS }, () => fork(join(here, "eval-worker.ts"), [], { execArgv: ["--import", "tsx"] }));
let nextJob = 0;
const waiting = new Map<number, (laps: Lap[]) => void>();
for (const w of workers) w.on("message", (m: { job: number; laps: Lap[] }) => waiting.get(m.job)?.(m.laps));
const queue: (() => void)[] = [];
const idle = [...workers];
function run(params: AgentParams | "expert", tracks: string[] = TRACKS): Promise<Lap[]> {
  return new Promise((resolve) => {
    const go = () => {
      const w = idle.pop()!;
      const job = nextJob++;
      waiting.set(job, (laps) => {
        waiting.delete(job);
        idle.push(w);
        queue.shift()?.();
        resolve(laps);
      });
      w.send({ job, params, tracks });
    };
    if (idle.length) go();
    else queue.push(go);
  });
}

async function main() {
  const t0 = Date.now();
  const expert = await run("expert");
  const expertMs = new Map(expert.map((l) => [l.id, l.lapMs ?? NaN]));
  console.log(`training circuits: ${expert.map((l) => `${l.id} (AI driver ${((l.lapMs ?? 0) / 1000).toFixed(3)} s)`).join(", ")}`);
  // the benchmark's score per lap, plus a price for riding the edge even on a valid lap: a policy that only just
  // stays on its training circuits leaves the road on others
  const robust = (l: Lap, expertOf: (id: string) => number) =>
    l.lapMs !== null && l.valid ? l.lapMs / expertOf(l.id) + MARGIN * (0.3 * l.offS + 0.5 * Math.max(0, l.maxLat - 1)) : NO_LAP_SCORE;
  const fitness = (laps: Lap[]) => laps.reduce((a, l) => a + robust(l, (id) => expertMs.get(id)!), 0) / laps.length;

  // the search runs in each parameter's range scaled to 0..1
  const toUnit = (p: AgentParams) => PARAM_KEYS.map((k) => (p[k] - PARAM_RANGES[k][0]) / (PARAM_RANGES[k][1] - PARAM_RANGES[k][0]));
  const fromUnit = (u: number[]) => clampParams(Object.fromEntries(PARAM_KEYS.map((k, i) => [k, PARAM_RANGES[k][0] + u[i] * (PARAM_RANGES[k][1] - PARAM_RANGES[k][0])])) as unknown as AgentParams);
  let mean = toUnit(RESUME ? (RESUME.trainedParams ?? RESUME.params) : START ? (JSON.parse(START) as AgentParams) : BASELINE_PARAMS);
  let std: number[] = PARAM_KEYS.map((k) => (k === "lineFar" || k === "lineNear" ? 0.12 : 0.06).valueOf() * (RESUME ? 0.5 : 1));
  const baseFit = fitness(await run(fromUnit(mean)));
  let best = { fit: baseFit, params: fromUnit(mean) };
  console.log(`start: ${baseFit.toFixed(4)}`);
  const log: { round: number; best: number; meanFit: number; eliteFit: number }[] = RESUME ? [...RESUME.log] : [];
  const first = (RESUME?.rounds ?? 0) + 1;
  for (let round = first; round < first + ROUNDS; round++) {
    const samples = Array.from({ length: POP }, (_, i) => (i === 0 ? [...mean] : mean.map((m, j) => Math.min(1, Math.max(0, m + std[j] * normal())))));
    const fits = await Promise.all(samples.map(async (u) => fitness(await run(fromUnit(u)))));
    const order = fits.map((f, i) => [f, i] as const).sort((a, b) => a[0] - b[0]);
    const elite = order.slice(0, ELITE).map(([, i]) => samples[i]);
    const newMean = mean.map((_, j) => elite.reduce((a, u) => a + u[j], 0) / ELITE);
    const newStd = mean.map((_, j) => Math.sqrt(elite.reduce((a, u) => a + (u[j] - newMean[j]) ** 2, 0) / ELITE));
    // smoothed, with a floor so the search keeps looking
    mean = mean.map((m, j) => 0.3 * m + 0.7 * newMean[j]);
    std = std.map((s, j) => Math.max(0.008, 0.3 * s + 0.7 * newStd[j]));
    if (order[0][0] < best.fit) best = { fit: order[0][0], params: fromUnit(samples[order[0][1]]) };
    const eliteFit = order.slice(0, ELITE).reduce((a, [f]) => a + f, 0) / ELITE;
    log.push({ round, best: best.fit, meanFit: fits[0], eliteFit });
    console.log(`round ${round}: best ${best.fit.toFixed(4)}  mean policy ${fits[0].toFixed(4)}  elite ${eliteFit.toFixed(4)}  (${Math.round((Date.now() - t0) / 1000)} s)`);
    mkdirSync(dirname(OUT), { recursive: true });
    writeFileSync(OUT, JSON.stringify({ method: "cross-entropy method", tracks: TRACKS, rounds: round, population: POP, elite: ELITE, fitness: Math.round(best.fit * 10000) / 10000, params: best.params, log }, null, 2) + "\n");
  }
  // the safety margin, chosen on circuits that are neither training nor benchmark: the fastest scaling of grip and
  // braking whose laps all stay within the limits there
  let chosen = best.params;
  let validation: { grip: number; decel: number; score: number; valid: number }[] = [];
  if (VALIDATE.length) {
    const vExpert = new Map((await run("expert", VALIDATE)).map((l) => [l.id, l.lapMs ?? NaN]));
    const options = [1, 0.98, 0.96, 0.94].flatMap((g) => [1, 0.93].map((d) => ({ grip: g, decel: d })));
    validation = await Promise.all(
      options.map(async (o) => {
        const laps = await run(clampParams({ ...best.params, grip: best.params.grip * o.grip, decel: best.params.decel * o.decel }), VALIDATE);
        const valid = laps.filter((l) => l.lapMs !== null && l.valid).length;
        const score = laps.reduce((a, l) => a + (l.lapMs !== null && l.valid ? l.lapMs / vExpert.get(l.id)! : NO_LAP_SCORE), 0) / laps.length;
        return { ...o, score: Math.round(score * 10000) / 10000, valid };
      }),
    );
    for (const v of validation) console.log(`validation: grip x${v.grip} braking x${v.decel}: ${v.score} (${v.valid}/${VALIDATE.length} within limits)`);
    const pick = [...validation].sort((a, b) => a.score - b.score)[0];
    chosen = clampParams({ ...best.params, grip: best.params.grip * pick.grip, decel: best.params.decel * pick.decel });
    console.log(`chosen: grip x${pick.grip}, braking x${pick.decel}`);
  }
  const saved = JSON.parse(readFileSync(OUT, "utf8"));
  writeFileSync(OUT, JSON.stringify({ ...saved, params: chosen, trainedParams: best.params, validation: VALIDATE.length ? { circuits: VALIDATE, options: validation } : undefined }, null, 2) + "\n");
  for (const w of workers) w.kill();
  console.log(`best ${best.fit.toFixed(4)} → ${OUT}`);
}
void main();
