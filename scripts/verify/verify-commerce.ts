/**
 * Overline's commerce on the game's side (src/lib/commerce): licences checked with WebCrypto Ed25519 as the server
 * signs them, ownership unlocking paid content only in the commercial build, and the Cloud's circuit generator's specs
 * building with the game's own track generator.
 *
 *   npx tsx scripts/verify/verify-commerce.ts
 */
import { generateKeyPairSync, sign } from "node:crypto";
import { generateTrack } from "../../src/lib/trackgen/generate";
import { sanitizeSpec } from "../../src/lib/trackgen/spec";

let failed = 0;
const check = (name: string, ok: boolean) => {
  if (!ok) failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}`);
};

// a licence as Overline Cloud makes one (commerce.ts licence())
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const spki = publicKey.export({ format: "der", type: "spki" });
const rawKey = Buffer.from(spki.subarray(spki.length - 32)).toString("base64url");
const licenceFor = (items: { id: string; exp?: number }[]) => {
  const payload = Buffer.from(JSON.stringify({ v: 1, service: "https://cloud.test", account: "acc_x", items, issued: Date.now(), until: Date.now() + 7 * 86_400_000 }));
  return `${payload.toString("base64url")}.${sign(null, payload, privateKey).toString("base64url")}`;
};

async function main() {
  // the research build: everything unlocked, nothing to check
  process.env.NEXT_PUBLIC_COMMERCIAL = "";
  const rnd = await import("../../src/lib/commerce/commerce");
  check("research build: a pack's livery is unlocked without any licence", rnd.contentUnlocked("overline_gt_07") && rnd.contentUnlocked("overline_gt_01"));
  check("research build: buying is refused before any request", (await rnd.buySku({ sku: "x", provider: "p", currency: "USD" })).ok === false);

  const good = licenceFor([{ id: "content:gt-liveries-1" }, { id: "plan:creator", exp: Date.now() + 86_400_000 }]);
  const payload = await rnd.checkLicence(good, rawKey);
  check("a licence signed by the server checks out with WebCrypto", payload !== null && payload.items.length === 2);
  const [p, s] = good.split(".");
  const tampered = Buffer.from(Buffer.from(p, "base64url").toString().replace("gt-liveries-1", "gt-liveries-9")).toString("base64url");
  check("a changed licence does not", (await rnd.checkLicence(`${tampered}.${s}`, rawKey)) === null);
  const other = generateKeyPairSync("ed25519").publicKey.export({ format: "der", type: "spki" });
  check("nor one checked against another key", (await rnd.checkLicence(good, Buffer.from(other.subarray(other.length - 32)).toString("base64url"))) === null);
  check("nor something that is not a licence", (await rnd.checkLicence("not-a-licence", rawKey)) === null);

  // the Cloud's circuit generator answers within these limits (commerce.ts GENERATOR_CHECKS.circuit): each builds
  const specs = [
    { seed: "kerio", lengthM: 7000, widthM: 12, corners: 13, character: "flowing", direction: "anticlockwise", elevationM: 35, name: "Kerio Rise" },
    { seed: "short", lengthM: 1500, widthM: 16, corners: 5, character: "fast", direction: "clockwise", elevationM: 0, name: "Short Fast" },
    { seed: "twisty", lengthM: 4200, widthM: 10, corners: 20, character: "technical", direction: "clockwise", elevationM: 40, name: "Twisty" },
  ] as const;
  for (const sp of specs) {
    let built = false;
    try {
      const g = generateTrack({ ...sanitizeSpec(sp), seed: sp.seed });
      built = g.stats.lengthM > 1000 && !!g.data;
    } catch (e) {
      console.log(`      ${e instanceof Error ? e.message : String(e)}`);
    }
    check(`a generated spec builds with the game's generator: ${sp.name} (${sp.lengthM} m, ${sp.corners} corners, ${sp.character})`, built);
  }

  console.log(failed ? `verify-commerce: ${failed} failed` : "verify-commerce: all checks passed.");
  process.exit(failed ? 1 : 0);
}
void main();
