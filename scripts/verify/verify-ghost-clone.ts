/**
 * Overline's ghost clones (src/lib/ai/clone): a clone fitted from a driver's laps must drive like that driver. Runs the
 * clone experiment (scripts/ai/clone-experiment.ts) short: teachers at two skills on a generated circuit, each clone's
 * lap time within 2.5 % of its teacher's and its corner speeds within 5 %, and the clones in their teachers' order.
 */
import { spawnSync } from "node:child_process";

const run = spawnSync("npx", ["tsx", "scripts/ai/clone-experiment.ts", "--track", "gen_04zkdax", "--car", "amg-gt3", "--skills", "40,90", "--laps", "4"], {
  encoding: "utf8",
  timeout: 600_000,
});
const out = `${run.stdout ?? ""}${run.stderr ?? ""}`;
for (const line of out.split("\n")) if (/^\s+(ok|FAIL)\b|^Ghost clone/.test(line)) console.log(line);
process.exit(run.status === 0 && out.includes("all checks passed") ? 0 : 1);
