/**
 * Overline's side of the MCP bridge (tools/overline-mcp/overline-mcp.mjs): when the player switches it on, the game
 * connects to the bridge on this computer (ws://127.0.0.1, with its pairing code) and answers an AI assistant's
 * requests from its own state:
 *
 * - `state.get`: the race set up in the menus, or the race as it stands (the engineer's read-only account of it)
 * - `catalogue.get`: the circuits and cars this copy lists
 * - `setup.apply`: the next race's circuit, car, laps, opponents, AI level and conditions, as the menus would set them,
 *   and only in the menus (not mid-race, in a career round or an online room)
 * - `radio.say`: a short message on the engineer's radio while driving, at most one every 10 s
 * - `overlord.get`: what the Overlord learned about the player's driving
 *
 * The assistant never drives and never changes a race under way. Off by default; nothing leaves this computer.
 */

const KEY = "overline.mcp.v1";
export const MCP_DEFAULT_PORT = 47615;
const RETRY_MS = 5000;
const RADIO_GAP_MS = 10_000;

export interface McpBridgeSettings {
  enabled: boolean;
  port: number;
  code: string;
}

export function readMcpSettings(): McpBridgeSettings {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<McpBridgeSettings>;
    return { enabled: v.enabled === true, port: Number.isInteger(v.port) && v.port! > 1024 && v.port! < 65536 ? v.port! : MCP_DEFAULT_PORT, code: typeof v.code === "string" ? v.code.slice(0, 16) : "" };
  } catch {
    return { enabled: false, port: MCP_DEFAULT_PORT, code: "" };
  }
}

export function saveMcpSettings(s: McpBridgeSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* kept for this page only */
  }
  restart();
}

/** What the game lends the bridge: each part registered by whoever has it (the menus, the driving session) */
export interface BridgeProviders {
  /** The menus: what is set up, what is listed, and setting the next race up (null where the menus can't now) */
  menu?: {
    selection: () => Record<string, unknown>;
    catalogue: () => Record<string, unknown>;
    apply: ((p: SetupRequest) => Record<string, unknown>) | null;
  };
  /** The driving session: the race as it stands, and the engineer's radio */
  race?: {
    /** The race as it stands; null when the player isn't driving */
    state: () => Record<string, unknown> | null;
    say: (text: string) => void;
  };
  overlord?: () => Record<string, unknown>;
}

export interface SetupRequest {
  trackId?: string;
  carId?: string;
  laps?: number;
  opponents?: number;
  aiSkill?: number;
  weather?: string;
  timeOfDay?: string;
}

const providers: BridgeProviders = {};

/** Lends the bridge a part of the game, or takes it back (null) */
export function setBridgeProvider<K extends keyof BridgeProviders>(key: K, value: BridgeProviders[K] | null): void {
  if (value) providers[key] = value;
  else delete providers[key];
}

/** Takes back a part lent earlier, unless another has taken its place since (a new session before the old one's end) */
export function releaseBridgeProvider<K extends keyof BridgeProviders>(key: K, value: BridgeProviders[K]): void {
  if (providers[key] === value) delete providers[key];
}

/** off; connecting; connected; waiting: not reached (the assistant not running, or the code not its code) */
export type BridgeStatus = "off" | "connecting" | "connected" | "waiting";
let status: BridgeStatus = "off";
const statusListeners = new Set<(s: BridgeStatus) => void>();
const setStatus = (s: BridgeStatus) => {
  status = s;
  for (const fn of statusListeners) fn(s);
};
export const bridgeStatus = (): BridgeStatus => status;
export function onBridgeStatus(fn: (s: BridgeStatus) => void): () => void {
  statusListeners.add(fn);
  return () => statusListeners.delete(fn);
}

let socket: WebSocket | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
/** Each connection attempt's number: an old socket's end, after a restart, schedules nothing */
let generation = 0;
let lastRadio = 0;

function answer(method: string, params: Record<string, unknown>): Record<string, unknown> {
  switch (method) {
    case "state.get": {
      const race = providers.race?.state();
      return race ? { where: "driving", ...race } : { where: "menus", setUp: providers.menu?.selection() ?? null };
    }
    case "catalogue.get":
      if (!providers.menu) throw new Error("the game is still loading");
      return providers.menu.catalogue();
    case "setup.apply":
      if (providers.race?.state()) throw new Error("the player is driving: a race can be set up from the menus only");
      if (!providers.menu?.apply) throw new Error("the race can't be set up from here now (a career round or an online room sets its own)");
      return providers.menu.apply(params as SetupRequest);
    case "radio.say": {
      if (!providers.race?.state()) throw new Error("the player isn't driving: the radio is for the car");
      const text = String(params.text ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
      if (!text) throw new Error("text: what to say");
      const now = Date.now();
      if (now - lastRadio < RADIO_GAP_MS) throw new Error(`one message every ${RADIO_GAP_MS / 1000} seconds: wait ${Math.ceil((RADIO_GAP_MS - (now - lastRadio)) / 1000)} s`);
      lastRadio = now;
      providers.race!.say(text);
      return { said: text };
    }
    case "overlord.get":
      return providers.overlord?.() ?? { learned: false };
    default:
      throw new Error(`no such request: ${method}`);
  }
}

function connect(): void {
  const s = readMcpSettings();
  if (!s.enabled || !s.code || typeof WebSocket === "undefined") return setStatus("off");
  setStatus("connecting");
  const mine = ++generation;
  let opened = false;
  let ws: WebSocket;
  try {
    ws = new WebSocket(`ws://127.0.0.1:${s.port}/overline?code=${encodeURIComponent(s.code)}`);
  } catch {
    return schedule();
  }
  socket = ws;
  ws.onopen = () => {
    opened = true;
    setStatus("connected");
  };
  ws.onmessage = (e) => {
    let msg: { id?: number; method?: string; params?: Record<string, unknown> };
    try {
      msg = JSON.parse(String(e.data));
    } catch {
      return;
    }
    if (typeof msg.id !== "number" || typeof msg.method !== "string") return;
    let reply: string;
    try {
      reply = JSON.stringify({ id: msg.id, result: answer(msg.method, msg.params ?? {}) });
    } catch (err) {
      reply = JSON.stringify({ id: msg.id, error: err instanceof Error ? err.message : String(err) });
    }
    if (ws.readyState === WebSocket.OPEN) ws.send(reply);
  };
  let ended = false;
  // a refused or failed connection: a browser sends error then close; either ends this attempt, once
  const end = () => {
    if (ended) return;
    ended = true;
    if (socket === ws) socket = null;
    if (mine !== generation) return;
    // never opened: nothing listening yet, or a code the bridge refuses (the two look the same from a page)
    setStatus(opened ? "connecting" : "waiting");
    schedule();
  };
  ws.onclose = end;
  ws.onerror = () => {
    if (!opened) end();
  };
}

function schedule(): void {
  if (timer) clearTimeout(timer);
  if (!readMcpSettings().enabled) return setStatus("off");
  timer = setTimeout(connect, RETRY_MS);
}

function restart(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  const s = socket;
  socket = null;
  s?.close();
  connect();
}

/** Starts the bridge if the player switched it on (once, as the game starts) */
export function startMcpBridge(): void {
  if (typeof window === "undefined" || socket || timer) return;
  connect();
}
