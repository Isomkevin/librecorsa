/**
 * Overline: fetches the content of LibreCorsa's site whose licences let anyone use it (scripts/site/open-content.json:
 * the public-domain soundtrack, the CC BY 4.0 car models, and the CC BY-NC-SA 4.0 ones for while Overline is
 * non-commercial) into public/, then writes public/open-content.json: the items whose files all arrived. The game
 * lists only those (next.config.ts reads it), so a fetch that fails, in part or whole, leaves a game that works with
 * what it has. Sealed files are never taken: those are licensed to LibreCorsa alone.
 *
 *   npm run fetch-open-content            fetch what is missing (and skip the rest)
 *   npm run fetch-open-content -- --force fetch every file again
 *   npm run fetch-open-content -- --no-nc leave the non-commercial models out
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const PUBLIC = path.join(ROOT, "public");
const LIST = JSON.parse(readFileSync(path.join(HERE, "open-content.json"), "utf8"));
const MANIFEST = path.join(PUBLIC, "open-content.json");
const PARALLEL = 6;
const TRIES = 3;
const TIMEOUT_MS = 60_000;
const SEAL_MAGIC = "LCE1";

const args = new Set(process.argv.slice(2));
const origin = String(LIST.origin).replace(/\/+$/, "");
const items = LIST.items.filter((it) => !(args.has("--no-nc") && it.nonCommercial));

/** One file, written beside its place first so a cut-off download never stands in for it */
async function fetchOne(rel) {
  const dest = path.join(PUBLIC, rel);
  if (!args.has("--force") && existsSync(dest)) return "have";
  let body;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(`${origin}/${rel.split("/").map(encodeURIComponent).join("/")}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if ((res.headers.get("content-type") ?? "").startsWith("text/html")) throw new Error("got a page, not the file");
      body = Buffer.from(await res.arrayBuffer());
      break;
    } catch (err) {
      if (attempt >= TRIES) throw new Error(`${rel}: ${err instanceof Error ? err.message : err}`);
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
  if (body.subarray(0, 4).toString("latin1") === SEAL_MAGIC) throw new Error(`${rel}: sealed (licensed to LibreCorsa only), not taken`);
  mkdirSync(path.dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  try {
    writeFileSync(part, body);
    renameSync(part, dest);
  } finally {
    rmSync(part, { force: true });
  }
  return "fetched";
}

const jobs = items.flatMap((it) => it.files.map((rel) => ({ it, rel })));
const failed = [];
let fetched = 0;
let next = 0;
await Promise.all(
  Array.from({ length: Math.min(PARALLEL, jobs.length) }, async () => {
    while (next < jobs.length) {
      const job = jobs[next++];
      try {
        if ((await fetchOne(job.rel)) === "fetched") fetched++;
      } catch (err) {
        failed.push(err instanceof Error ? err.message : String(err));
      }
    }
  })
);

// What the game may list: an item whose files are all here (the soundtrack: every track that is)
const manifest = { cars: [], music: [], fetchedAt: new Date().toISOString() };
for (const it of items) {
  const have = it.files.filter((rel) => existsSync(path.join(PUBLIC, rel)));
  if (it.kind === "music") manifest.music = have.map((rel) => path.basename(rel, ".mp3"));
  else if (have.length === it.files.length) manifest.cars.push(it.id);
}
writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Open content: ${fetched} file(s) fetched; listed cars ${manifest.cars.join(", ") || "none"}, ${manifest.music.length} music track(s)`);
if (failed.length) {
  console.log(`${failed.length} file(s) not fetched (the game goes on without them):`);
  for (const f of failed.slice(0, 20)) console.log(`  ${f}`);
}
// Never fails the caller: whatever arrived is listed, whatever didn't is not
process.exit(0);
