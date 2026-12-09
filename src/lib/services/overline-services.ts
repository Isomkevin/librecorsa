/**
 * The game's client for an Overline Services server (docs/SERVICES.md): frontier AI models and credits, from Overline
 * Cloud or anyone's own server speaking the open protocol. Optional in every way: the connection is kept in this
 * browser only, every call has a time limit, and every failure comes back as a value the caller falls back from (the
 * local AI, or the game's own words). Nothing here is needed to play.
 */

export const SERVICES_PROTOCOL = "overline-services/1";
const KEY = "overline.services.v1";
const TIMEOUT_MS = 20_000;

export interface ServicesConnection {
  url: string;
  key: string;
  accountId: string;
  name?: string;
}

export interface Pack {
  id: string;
  label: string;
  credits: number;
  prices: Record<string, number>;
}

export interface PayProvider {
  id: string;
  label: string;
  type: string;
  currencies: string[];
  needsPhone: boolean;
  test: boolean;
}

export interface Capabilities {
  protocol: string;
  service: string;
  chat: { available: boolean; purposes: string[]; maxOutputTokens: number };
  credits: { starter: number; packs: Pack[]; providers: PayProvider[] };
  /** The store, marketplace, sponsors and generators, when the server has them (docs/SERVICES.md "Commerce") */
  commerce?: {
    forSale: boolean;
    licenceKey: string;
    store: string;
    market: { listings: string; catalogue: string; kinds: string[]; maxBytes: number; creatorShare: Record<string, number> };
    sponsors: string | null;
    generators: { endpoint: string; tools: string[]; perDay: Record<string, number> };
  };
}

export type ServicesPurpose = "default" | "engineer" | "overlord" | "coach" | "creator";

export type Result<T> = { ok: true; value: T } | { ok: false; reason: string; code?: string; status?: number };

export function servicesConnection(): ServicesConnection | null {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
    const v = raw ? (JSON.parse(raw) as Partial<ServicesConnection>) : null;
    return v && typeof v.url === "string" && typeof v.key === "string" && typeof v.accountId === "string" ? (v as ServicesConnection) : null;
  } catch {
    return null;
  }
}

function keep(c: ServicesConnection | null): void {
  try {
    if (c) localStorage.setItem(KEY, JSON.stringify(c));
    else localStorage.removeItem(KEY);
  } catch {
    /* not kept: the connection lasts this page */
  }
}

/** A server's address as typed: https unless it is this computer, no trailing slash */
export function normaliseUrl(u: string): string | null {
  let s = u.trim().replace(/\/+$/, "");
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = `${/^(localhost|127\.|\[::1\])/.test(s) ? "http" : "https"}://${s}`;
  try {
    const url = new URL(s);
    if (url.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return null;
    return url.origin + url.pathname.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

async function call<T>(base: string, path: string, init: { method?: string; key?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<Result<T>> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  const stop = () => ctl.abort();
  init.signal?.addEventListener("abort", stop);
  try {
    const res = await fetch(`${base}${path}`, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: { ...(init.body === undefined ? {} : { "content-type": "application/json" }), ...(init.key ? { authorization: `Bearer ${init.key}` } : {}) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: ctl.signal,
    });
    const data = (await res.json().catch(() => ({}))) as T & { error?: { code?: string; message?: string } };
    if (!res.ok) return { ok: false, reason: data.error?.message ?? `HTTP ${res.status}`, code: data.error?.code, status: res.status };
    return { ok: true, value: data };
  } catch (e) {
    return { ok: false, reason: ctl.signal.aborted ? "the server did not answer in time" : `could not reach the server (${e instanceof Error ? e.message : String(e)})` };
  } finally {
    clearTimeout(timer);
    init.signal?.removeEventListener("abort", stop);
  }
}

/** A request to the connected server, with this browser's account key; `null` key: without it */
export async function servicesRequest<T>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal; anonymous?: boolean } = {}): Promise<Result<T>> {
  const c = servicesConnection();
  if (!c) return { ok: false, reason: "not connected to an Overline Cloud server" };
  return call<T>(c.url, path, { ...init, key: init.anonymous ? undefined : c.key });
}

/** Sends a file (a mod package's zip) to the connected server, as the request's whole body */
export async function servicesUpload<T>(path: string, file: Blob, signal?: AbortSignal): Promise<Result<T>> {
  const c = servicesConnection();
  if (!c) return { ok: false, reason: "not connected to an Overline Cloud server" };
  try {
    const res = await fetch(`${c.url}${path}`, { method: "PUT", headers: { "content-type": "application/zip", authorization: `Bearer ${c.key}` }, body: file, signal });
    const data = (await res.json().catch(() => ({}))) as T & { error?: { code?: string; message?: string } };
    if (!res.ok) return { ok: false, reason: data.error?.message ?? `HTTP ${res.status}`, code: data.error?.code, status: res.status };
    return { ok: true, value: data };
  } catch (e) {
    return { ok: false, reason: `could not reach the server (${e instanceof Error ? e.message : String(e)})` };
  }
}

export async function capabilities(url: string): Promise<Result<Capabilities>> {
  const base = normaliseUrl(url);
  if (!base) return { ok: false, reason: "that address is not a valid https address" };
  const r = await call<Capabilities>(base, "/v1/capabilities");
  if (r.ok && !String(r.value.protocol ?? "").startsWith(SERVICES_PROTOCOL)) return { ok: false, reason: "that server does not speak the Overline Services protocol" };
  return r;
}

/** Connects to a server: checks it speaks the protocol, makes an account there, keeps its key in this browser */
export async function connectServices(url: string, name?: string): Promise<Result<{ connection: ServicesConnection; credits: number; caps: Capabilities }>> {
  const base = normaliseUrl(url);
  if (!base) return { ok: false, reason: "that address is not a valid https address" };
  const caps = await capabilities(base);
  if (!caps.ok) return caps;
  const acc = await call<{ accountId: string; key: string; credits: number }>(base, "/v1/accounts", { body: name ? { name } : {} });
  if (!acc.ok) return acc;
  const connection = { url: base, key: acc.value.key, accountId: acc.value.accountId, ...(name ? { name } : {}) };
  keep(connection);
  return { ok: true, value: { connection, credits: acc.value.credits, caps: caps.value } };
}

/** Forgets the connection in this browser (the account stays on the server) */
export function disconnectServices(): void {
  keep(null);
}

/** Deletes the account on the server, then forgets it here */
export async function deleteServicesAccount(): Promise<Result<true>> {
  const c = servicesConnection();
  if (!c) return { ok: true, value: true };
  const r = await call<{ deleted: boolean }>(c.url, "/v1/me", { method: "DELETE", key: c.key });
  if (r.ok || r.status === 401) {
    keep(null);
    return { ok: true, value: true };
  }
  return r;
}

export async function servicesMe(): Promise<Result<{ accountId: string; credits: number; name: string | null }>> {
  const c = servicesConnection();
  if (!c) return { ok: false, reason: "not connected" };
  return call(c.url, "/v1/me", { key: c.key });
}

export interface ChatOut {
  text: string;
  model: string;
  provider: string;
  credits: number;
  cost: number;
}

/** A frontier model's answer, through the connected server; a failure says why (the caller falls back) */
export async function servicesChat(
  messages: { role: "system" | "user" | "assistant"; content: string }[],
  opts: { purpose?: ServicesPurpose; maxTokens?: number; temperature?: number; signal?: AbortSignal } = {}
): Promise<Result<ChatOut>> {
  const c = servicesConnection();
  if (!c) return { ok: false, reason: "Overline Cloud is not connected (Settings, Audio, Race engineer AI)" };
  return call<ChatOut>(c.url, "/v1/chat", {
    key: c.key,
    signal: opts.signal,
    body: { purpose: opts.purpose ?? "default", messages, maxTokens: opts.maxTokens ?? 300, temperature: opts.temperature ?? 0.6 },
  });
}

export interface CheckoutStarted {
  reference: string;
  redirectUrl: string | null;
  instructions: string | null;
  amount: number;
  currency: string;
  credits: number;
  provider: string;
}

export async function startCheckout(body: { pack: string; provider: string; currency: string; phone?: string; email?: string }): Promise<Result<CheckoutStarted>> {
  const c = servicesConnection();
  if (!c) return { ok: false, reason: "not connected" };
  return call(c.url, "/v1/checkout", { key: c.key, body });
}

export async function checkoutStatus(reference: string): Promise<Result<{ status: "pending" | "credited" | "failed"; detail: string | null; account: { credits: number } }>> {
  const c = servicesConnection();
  if (!c) return { ok: false, reason: "not connected" };
  return call(c.url, `/v1/checkout/${encodeURIComponent(reference)}`, { key: c.key });
}

/** Waits for a payment to be credited or to fail, asking every few seconds, for up to `forMs` */
export async function waitForPayment(reference: string, onTick: (s: string) => void, forMs = 6 * 60_000, signal?: AbortSignal): Promise<"credited" | "failed" | "pending"> {
  const until = Date.now() + forMs;
  while (Date.now() < until && !signal?.aborted) {
    await new Promise((r) => setTimeout(r, 3000));
    const s = await checkoutStatus(reference);
    if (!s.ok) {
      onTick(`Waiting (${s.reason})`);
      continue;
    }
    if (s.value.status === "credited" || s.value.status === "failed") return s.value.status;
    onTick("Waiting for the payment to be confirmed…");
  }
  return "pending";
}
