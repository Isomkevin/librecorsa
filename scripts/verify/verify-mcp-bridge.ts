/**
 * Overline's MCP bridge end to end: the bridge process (tools/overline-mcp/overline-mcp.mjs) spoken to over stdio as
 * an MCP client would, and the game's side (src/lib/ai/mcp-bridge.ts) connected to it over WebSocket with stand-in
 * menus and a stand-in race. A wrong pairing code is refused; setting up is for the menus only; the radio is rate
 * limited; nothing drives.
 *
 *   npx tsx scripts/verify/verify-mcp-bridge.ts
 */
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const PORT = 47000 + Math.floor(Math.random() * 900);
const CODE = "TESTCODE";

let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${!ok && detail !== undefined ? `  (${JSON.stringify(detail).slice(0, 300)})` : ""}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// the browser's storage, for the game's side
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
(globalThis as { window?: unknown }).window = globalThis;

async function main() {
  const proc = spawn(process.execPath, [join(here, "../../tools/overline-mcp/overline-mcp.mjs")], {
    env: { ...process.env, OVERLINE_MCP_PORT: String(PORT), OVERLINE_MCP_CODE: CODE },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  proc.stderr.on("data", (d) => (stderr += d));
  const lines = createInterface({ input: proc.stdout });
  const waiting = new Map<number, (v: Record<string, unknown>) => void>();
  let raw: string[] = [];
  lines.on("line", (l) => {
    raw.push(l);
    const m = JSON.parse(l) as { id: number };
    waiting.get(m.id)?.(m as unknown as Record<string, unknown>);
  });
  let id = 0;
  const rpc = (method: string, params?: unknown) =>
    new Promise<Record<string, unknown>>((resolve) => {
      const n = ++id;
      waiting.set(n, resolve);
      proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: n, method, ...(params ? { params } : {}) })}\n`);
    });
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await rpc("tools/call", { name, arguments: args })).result as { content: { text: string }[]; isError?: boolean; structuredContent?: Record<string, unknown> };
    return { error: !!r.isError, text: r.content[0].text, data: r.structuredContent ?? {} };
  };

  try {
    await sleep(400);
    const init = (await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } })).result as { protocolVersion: string; serverInfo: { name: string } };
    proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    check("MCP: it initialises, on the protocol the client asked for", init.protocolVersion === "2025-06-18" && init.serverInfo.name === "overline");
    const tools = ((await rpc("tools/list")).result as { tools: { name: string; inputSchema: object }[] }).tools.map((t) => t.name);
    check("MCP: six tools, none that drives", tools.length === 6 && tools.includes("set_up_race") && !tools.some((t) => t.split("_").some((w) => ["drive", "steer", "throttle", "brake", "accelerate"].includes(w))), tools);
    check("MCP: an unknown method is answered with an error", ((await rpc("nope")).error as { code: number }).code === -32601);
    const pair = await call("pairing");
    check("the pairing tool gives the code, not connected yet", pair.data.code === CODE && pair.data.connected === false);
    check("a game tool before the game connects says how to connect it", (await call("get_race_state")).error);

    // a page with the wrong code is refused
    const bad = new WebSocket(`ws://127.0.0.1:${PORT}/overline?code=WRONG`);
    const badOutcome = await new Promise<string>((r) => {
      bad.onopen = () => r("open");
      bad.onerror = () => r("refused");
      bad.onclose = () => r("refused");
    });
    await sleep(200);
    check("a connection with the wrong pairing code is refused", badOutcome === "refused" && /wrong pairing code/.test(stderr), { badOutcome, stderr });

    // the game's side, with stand-ins for the menus and the race
    const bridge = await import("../../src/lib/ai/mcp-bridge");
    const applied: Record<string, unknown>[] = [];
    let driving = false;
    const said: string[] = [];
    bridge.setBridgeProvider("menu", {
      selection: () => ({ circuit: "gen_kerio", car: "overline-gt", laps: 5 }),
      catalogue: () => ({ circuits: [{ id: "gen_kerio", name: "Kerio" }], cars: [{ id: "overline-gt", name: "Overline GT" }] }),
      apply: (req) => {
        applied.push({ ...req });
        return { changed: Object.keys(req) };
      },
    });
    bridge.setBridgeProvider("race", {
      state: () => (driving ? { circuit: "gen_kerio", position: 3, lap: 2, totalLaps: 5, carAhead: { driver: "KIG", gapS: 1.2 } } : null),
      say: (t) => said.push(t),
    });
    bridge.setBridgeProvider("overlord", () => ({ learned: true, wrath: 2, nemesis: "MUS" }));
    bridge.saveMcpSettings({ enabled: true, port: PORT, code: CODE });
    for (let i = 0; i < 30 && bridge.bridgeStatus() !== "connected"; i++) await sleep(100);
    check("the game connects with the right code", bridge.bridgeStatus() === "connected");
    check("and the pairing tool sees it", (await call("pairing")).data.connected === true);

    const menus = await call("get_race_state");
    check("in the menus: the race that is set up", !menus.error && menus.data.where === "menus" && (menus.data.setUp as { car: string }).car === "overline-gt", menus.text);
    const cat = await call("list_circuits_and_cars");
    check("the circuits and cars listed", !cat.error && (cat.data.cars as unknown[]).length === 1);
    const set = await call("set_up_race", { trackId: "gen_kerio", laps: 8, weather: "light_rain" });
    check("a race set up from the menus goes to the menus' own handlers", !set.error && applied.length === 1 && applied[0].laps === 8);
    check("the radio is not for the menus", (await call("send_radio_message", { text: "Hello" })).error);

    driving = true;
    const race = await call("get_race_state");
    check("while driving: the race as it stands", !race.error && race.data.where === "driving" && race.data.position === 3);
    const midRace = await call("set_up_race", { laps: 20 });
    check("no setting up while the player drives", midRace.error && applied.length === 1 && /driving/.test(midRace.text));
    const radio = await call("send_radio_message", { text: "Box this lap, the rain is coming." });
    check("a word on the radio reaches the engineer", !radio.error && said[0] === "Box this lap, the rain is coming.");
    check("one message every ten seconds", (await call("send_radio_message", { text: "Again" })).error && said.length === 1);
    const prof = await call("get_driver_profile");
    check("the Overlord's view of the player, read-only", !prof.error && prof.data.nemesis === "MUS");

    bridge.saveMcpSettings({ enabled: false, port: PORT, code: CODE });
    await sleep(300);
    check("switched off, the game goes away", bridge.bridgeStatus() === "off" && (await call("pairing")).data.connected === false);
    check("stdout carried MCP messages only", raw.every((l) => JSON.parse(l).jsonrpc === "2.0"));
    raw = [];
  } finally {
    proc.stdin.end();
    proc.kill();
  }
  console.log(failed ? `verify-mcp-bridge: ${failed} failed` : "verify-mcp-bridge: all checks passed.");
  process.exit(failed ? 1 : 0);
}
void main();
