/**
 * Runs Overline's time-trial benchmark (src/lib/research/benchmark.ts) for the built-in drivers: the plain baseline,
 * the policy trained by train-cem.ts (src/lib/research/agents/cem-v1.json), and the game's own AI driver (which scores
 * 1.0 by definition). Prints a table, and the JSON a leaderboard takes.
 *
 *   npx tsx scripts/research/benchmark.ts [--json results.json]
 *
 * Your own agent: call runBenchmark(circuits, policy) with your policy, or drive the same circuits through the
 * server (env-server.ts: make with track "bench-technical" etc.) and divide your lap by the expert's.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { benchmarkCircuits, runBenchmark, BENCHMARK_VERSION } from '../../src/lib/research/benchmark';
import { baselineAction } from '../../src/lib/research/overline-env';
import { parametricAction, type AgentParams } from '../../src/lib/research/parametric-agent';
import type { RawTrackJson } from '../../src/lib/track-data';

const argv = process.argv.slice(2);
const jsonAt = argv.includes('--json') ? argv[argv.indexOf('--json') + 1] : null;
const fmt = (ms: number | null) => (ms === null || !Number.isFinite(ms) ? '-' : `${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(3).padStart(6, '0')}`);

async function main() {
  const circuits = await benchmarkCircuits(async (id) => JSON.parse(readFileSync(`public/tracks/${id}/track_data.json`, 'utf8')) as RawTrackJson);
  // the policy trained by scripts/research/train-cem.ts, when there is one
  const trained = existsSync('src/lib/research/agents/cem-v1.json') ? (JSON.parse(readFileSync('src/lib/research/agents/cem-v1.json', 'utf8')) as { params: AgentParams }).params : null;
  const results = {
    baseline: runBenchmark(circuits, (obs) => baselineAction(obs)),
    ...(trained ? { 'cem-v1': runBenchmark(circuits, (obs) => parametricAction(obs, trained)) } : {}),
    expert: runBenchmark(circuits, () => 'expert'),
  };
  console.log(`${BENCHMARK_VERSION}, ${circuits.length} circuits (${circuits.filter((c) => c.heldOut).length} held out)`);
  for (const [name, r] of Object.entries(results)) {
    console.log(`\n${name}: score ${r.score}`);
    for (const c of r.circuits) console.log(`  ${c.id.padEnd(16)} ${c.heldOut ? 'held out' : 'shipped '}  lap ${fmt(c.lapMs)}${c.valid ? '' : ' (out of limits)'}  expert ${fmt(c.expertMs)}  ${c.score}`);
  }
  if (jsonAt) writeFileSync(jsonAt, JSON.stringify(results, null, 2));
}
main();
