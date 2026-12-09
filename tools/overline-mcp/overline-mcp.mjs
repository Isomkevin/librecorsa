#!/usr/bin/env node
/**
 * Overline's MCP bridge: lets an AI assistant on this computer (Claude Desktop, or any MCP client) see Overline's races
 * and set races up, the way the player could from the menus. It never drives, never changes a race under way, and
 * never touches physics, setups or the AI's pace.
 *
 *   An MCP client starts it:   { "command": "node", "args": ["/path/to/overline/tools/overline-mcp/overline-mcp.mjs"] }
 *   The game connects to it:   Settings > Audio > AI assistant on this computer: on, with the pairing code it shows
 *
 * Two sides, no dependencies:
 * - MCP over stdio (JSON-RPC 2.0, one message per line) to the assistant: tools that read the race and set one up.
 * - A WebSocket on 127.0.0.1 only (OVERLINE_MCP_PORT, 47615) that the game's page connects to, with a pairing code
 *   (OVERLINE_MCP_CODE, or one made at start and shown by the `pairing` tool), so no other page or program on this
 *   computer can pose as the game. The game answers each request from its own state (src/lib/ai/mcp-bridge.ts).
 *
 * stdout carries MCP only; everything else goes to stderr.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { createInterface } from "node:readline";

const VERSION = "1.0.0";
const PORT = Number(process.env.OVERLINE_MCP_PORT ?? 47615);
const CODE = (process.env.OVERLINE_MCP_CODE ?? randomBytes(5).toString("base64url").replace(/[-_]/g, "x").slice(0, 8)).toUpperCase();
const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const REQUEST_TIMEOUT_MS = 8000;
const log = (...a) => process.stderr.write(`[overline-mcp] ${a.join(" ")}\n`);

// ---------------------------------------------------------------------------------------------------------------------
// The game's side: a minimal WebSocket server (RFC 6455: text frames, ping, close), one game at a time
// ---------------------------------------------------------------------------------------------------------------------

/** @type {import("node:net").Socket | null} */
let game = null;
let gameInfo = null;
let nextId = 1;
/** @type {Map<number, { resolve: (v: unknown) => void, reject: (e: Error) => void, timer: NodeJS.Timeout }>} */
const pending = new Map();

function frame(text) {
  const body = Buffer.from(text, "utf8");
  const head = body.length < 126 ? Buffer.from([0x81, body.length]) : body.length < 65536 ? Buffer.from([0x81, 126, body.length >> 8, body.length & 255]) : (() => {
    const h = Buffer.alloc(10);
    h[0] = 0x81;
    h[1] = 127;
    h.writeBigUInt64BE(BigInt(body.length), 2);
    return h;
  })();
  return Buffer.concat([head, body]);
}

const sameCode = (a) => {
  const x = Buffer.from(String(a ?? "").toUpperCase());
  const y = Buffer.from(CODE);
  return x.length === y.length && timingSafeEqual(x, y);
};

const wsServer = createServer((req, res) => {
  res.writeHead(426, { "content-type": "text/plain" });
  res.end("Overline's MCP bridge: the game connects here over WebSocket.\n");
});

wsServer.on("upgrade", (req, socket) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const key = req.headers["sec-websocket-key"];
  if (url.pathname !== "/overline" || typeof key !== "string") return socket.destroy();
  if (!sameCode(url.searchParams.get("code"))) {
    socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n", () => socket.destroy());
    log(`refused a connection from ${req.headers.origin ?? "an unknown page"}: wrong pairing code`);
    return;
  }
  const accept = createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  if (game) game.destroy();
  game = socket;
  gameInfo = { origin: req.headers.origin ?? null, since: new Date().toISOString() };
  log(`the game connected (${gameInfo.origin ?? "no origin"})`);
  let buf = Buffer.alloc(0);
  socket.on("data", (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 2) return;
      const op = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let len = buf[1] & 0x7f;
      let at = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        at = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        at = 10;
      }
      if (len > 4 * 1024 * 1024) return socket.destroy();
      const need = at + (masked ? 4 : 0) + len;
      if (buf.length < need) return;
      const mask = masked ? buf.subarray(at, at + 4) : null;
      const data = Buffer.from(buf.subarray(at + (masked ? 4 : 0), need));
      if (mask) for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      buf = buf.subarray(need);
      if (op === 0x8) return socket.end(Buffer.from([0x88, 0]));
      if (op === 0x9) {
        socket.write(Buffer.concat([Buffer.from([0x8a, data.length]), data]));
        continue;
      }
      if (op !== 0x1) continue;
      let msg;
      try {
        msg = JSON.parse(data.toString("utf8"));
      } catch {
        continue;
      }
      const p = pending.get(msg.id);
      if (!p) continue;
      pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(String(msg.error)));
      else p.resolve(msg.result);
    }
  });
  const gone = () => {
    if (game === socket) {
      game = null;
      log("the game disconnected");
    }
  };
  socket.on("close", gone);
  socket.on("error", gone);
});

wsServer.on("error", (e) => log(`the game's side could not start on 127.0.0.1:${PORT}: ${e.message}`));
wsServer.listen(PORT, "127.0.0.1", () => log(`waiting for the game on ws://127.0.0.1:${PORT}/overline, pairing code ${CODE}`));

/** Asks the game; rejects when it isn't connected or doesn't answer in time */
function ask(method, params = {}) {
  if (!game) return Promise.reject(new Error("Overline isn't connected. In the game: Settings > Audio > AI assistant on this computer, switch it on and enter the pairing code (the `pairing` tool gives it)."));
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("the game did not answer in time (is its tab in the background?)"));
    }, REQUEST_TIMEOUT_MS);
    pending.set(id, { resolve, reject, timer });
    game.write(frame(JSON.stringify({ id, method, params })));
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// The assistant's side: MCP over stdio
// ---------------------------------------------------------------------------------------------------------------------

// as the game names them (src/lib/sim/weather.ts)
const WEATHER = ["clear", "overcast", "light_rain", "heavy_rain", "drying", "dynamic"];
const TIME_OF_DAY = ["dawn", "morning", "midday", "afternoon", "golden_hour", "dusk", "night"];

const TOOLS = [
  {
    name: "pairing",
    description: "How to connect Overline to this assistant: the pairing code to type into the game, and whether it is connected now.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    run: async () => ({ connected: !!game, game: gameInfo, code: CODE, port: PORT, howTo: "In Overline: Settings > Audio > AI assistant on this computer. Switch it on and type this pairing code." }),
  },
  {
    name: "get_race_state",
    description:
      "What is happening in Overline now: in the menus, the race that is set up (circuit, car, laps, opponents, AI level, weather); while driving, the race as it stands (position, lap, gaps ahead and behind, lap times, fuel, tyres, flags, the running order). Read-only.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    run: () => ask("state.get"),
  },
  {
    name: "list_circuits_and_cars",
    description: "The circuits and cars this copy of Overline lists, with their ids, for set_up_race.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    run: () => ask("catalogue.get"),
  },
  {
    name: "set_up_race",
    description:
      "Sets up the player's next race, as they could themselves in the menus: circuit, car, laps, number of AI opponents, AI level and conditions. Only from the menus (not during a race, a career round or an online room); the player starts the race. Give only what should change.",
    inputSchema: {
      type: "object",
      properties: {
        trackId: { type: "string", description: "A circuit id from list_circuits_and_cars" },
        carId: { type: "string", description: "A car id from list_circuits_and_cars" },
        laps: { type: "integer", minimum: 1, maximum: 50 },
        opponents: { type: "integer", minimum: 1, maximum: 11 },
        aiSkill: { type: "integer", minimum: 0, maximum: 100, description: "AI level, 0 to 100" },
        weather: { type: "string", enum: WEATHER },
        timeOfDay: { type: "string", enum: TIME_OF_DAY },
      },
      additionalProperties: false,
    },
    run: (args) => ask("setup.apply", args),
  },
  {
    name: "send_radio_message",
    description:
      "Says something to the player over their race engineer's radio while they drive (shown and, if voice is on, spoken): advice, encouragement, a reminder. At most one message every 10 seconds, 160 characters. It informs; it cannot change the race.",
    inputSchema: { type: "object", properties: { text: { type: "string", maxLength: 160 } }, required: ["text"], additionalProperties: false },
    run: (args) => ask("radio.say", args),
  },
  {
    name: "get_driver_profile",
    description:
      "What Overline's Overlord has learned about how the player drives (where they lose time: slow, medium or fast corners, braking), its mood towards them, their nemesis and its current trial. Read-only.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    run: () => ask("overlord.get"),
  },
];

const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
const reply = (id, result) => send({ jsonrpc: "2.0", id, result });
const fail = (id, code, message) => send({ jsonrpc: "2.0", id, error: { code, message } });

async function handle(msg) {
  const { id, method, params } = msg;
  const isRequest = id !== undefined && id !== null;
  switch (method) {
    case "initialize": {
      const asked = params?.protocolVersion;
      return reply(id, {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "overline", title: "Overline", version: VERSION },
        instructions:
          "Overline is an AI racing game. These tools read its races and set races up the way the player could from the menus; they never drive or change a race under way. If a tool says the game isn't connected, give the player the pairing code from the `pairing` tool.",
      });
    }
    case "notifications/initialized":
    case "notifications/cancelled":
      return;
    case "ping":
      return reply(id, {});
    case "tools/list":
      return reply(id, { tools: TOOLS.map(({ run, ...t }) => t) });
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === params?.name);
      if (!tool) return fail(id, -32602, `no tool named ${params?.name}`);
      try {
        const out = await tool.run(params?.arguments ?? {});
        return reply(id, { content: [{ type: "text", text: JSON.stringify(out, null, 2) }], structuredContent: out && typeof out === "object" && !Array.isArray(out) ? out : { value: out } });
      } catch (e) {
        return reply(id, { content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }], isError: true });
      }
    }
    default:
      if (isRequest) return fail(id, -32601, `method not found: ${method}`);
  }
}

const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
  }
  for (const m of Array.isArray(msg) ? msg : [msg]) void handle(m).catch((e) => log(`error: ${e instanceof Error ? e.message : e}`));
});
rl.on("close", () => {
  wsServer.close();
  game?.destroy();
  process.exit(0);
});
