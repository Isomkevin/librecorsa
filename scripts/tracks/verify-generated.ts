/**
 * Proves every listed generated circuit is drivable: the structural checks (src/lib/trackgen/validate.ts), the same
 * spec rebuilding byte-identical data (determinism), then full-physics headless AI races (scripts/physics/race-headless.ts)
 * in which every car must finish with no wall hits, no spins and no car stuck.
 *
 *   npm run tracks:verify                                  every listed circuit, GT3 field
 *   npm run tracks:verify -- --cars amg-gt3,f12026-car     more classes of car
 *   npm run tracks:verify -- --track gen_0abc123 --laps 3
 *   npm run tracks:verify -- --no-race                     structural and determinism checks only
 *
 * Exits non-zero when any circuit fails, printing why.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { generateTrack, type GeneratedTrackJson } from "../../src/lib/trackgen/generate";
import type { GeneratedIndexEntry } from "../../src/lib/trackgen/listing";
import { validateGeneratedTrack } from "../../src/lib/trackgen/validate";

const ROOT = path.resolve(__dirname, "../..");
const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const opt = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};

const index = JSON.parse(readFileSync(path.join(ROOT, "src/lib/trackgen/generated-index.json"), "utf8")) as GeneratedIndexEntry[];
const only = opt("track");
const entries = only ? index.filter((e) => e.info.id === only) : index;
if (!entries.length) throw new Error(only ? `${only} is not listed` : "No generated circuits listed");
const cars = (opt("cars") ?? "amg-gt3").split(",").filter(Boolean);
const laps = opt("laps") ?? "3";
const field = opt("field") ?? "5";

interface Row {
  car: string;
  time: string;
  off: number;
  wall: number;
  stuck: number;
  spin: number;
  best: string;
}

/** The results table of race-headless: one row per car */
function parseResults(out: string): Row[] {
  const lines = out.split("\n");
  const head = lines.findIndex((l) => l.startsWith("Pos Car"));
  if (head < 0) return [];
  const rows: Row[] = [];
  for (const l of lines.slice(head + 1)) {
    const m = l.match(/^\s*\d+\s+(\S+)\s+\d+\s+[\d.]+\s+(\S+)\s+(\S+)\s+\S+\s+\S+\s+(\d+)\s+(\d+)\s+(\d+)\s+\d+\s+\d+\s+(\d+)/);
    if (!m) break;
    rows.push({ car: m[1], time: m[2], best: m[3], off: +m[4], wall: +m[5], stuck: +m[6], spin: +m[7] });
  }
  return rows;
}

let failed = 0;
for (const e of entries) {
  const id = e.info.id;
  const problems: string[] = [];
  const data = JSON.parse(readFileSync(path.join(ROOT, "public/tracks", id, "track_data.json"), "utf8")) as GeneratedTrackJson;
  problems.push(...validateGeneratedTrack(data).problems);
  // Determinism: the listed spec rebuilds exactly the file on disk
  if (JSON.stringify(generateTrack(e.spec).data) !== JSON.stringify(data)) problems.push("the spec no longer rebuilds this file exactly");
  const lines: string[] = [];
  if (!flag("no-race")) {
    for (const car of cars) {
      const r = spawnSync(
        "node",
        ["--disable-warning=THREE_CJS_DEPRECATED", "--import", "tsx", "scripts/physics/race-headless.ts", "--track", id, "--car", car, "--laps", laps, "--cars", field, "--seed", "1"],
        { cwd: ROOT, encoding: "utf8", timeout: 15 * 60_000 }
      );
      const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
      const rows = parseResults(out);
      if (r.status !== 0 || rows.length !== Number(field)) {
        problems.push(`${car}: the race didn't run to a result (exit ${r.status}): ${out.trim().split("\n").slice(-3).join(" | ")}`);
        continue;
      }
      const bad = rows.filter((row) => row.wall > 0 || row.stuck > 0 || row.spin > 0 || !/\d/.test(row.time));
      const offs = rows.reduce((s, row) => s + row.off, 0);
      const best = rows.map((row) => row.best).sort()[0];
      lines.push(`${car}: ${rows.length}/${rows.length} finished, best ${best}, ${offs} off-track, ${bad.length} with incidents`);
      for (const row of bad) problems.push(`${car} ${row.car}: wall ${row.wall}, stuck ${row.stuck}, spin ${row.spin}, time ${row.time}`);
    }
  }
  const verdict = problems.length ? "FAIL" : "ok";
  if (problems.length) failed++;
  console.log(`${verdict.padEnd(4)} ${id}  ${e.info.name} (${e.spec.character}, ${e.stats.lengthM} m, ${e.stats.turns} turns)`);
  for (const l of lines) console.log(`       ${l}`);
  for (const p of problems) console.log(`       ! ${p}`);
}
console.log(`${entries.length - failed}/${entries.length} generated circuit(s) passed`);
process.exit(failed ? 1 : 0);
