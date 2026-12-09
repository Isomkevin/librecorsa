/**
 * Overline's money paths, on the game's side, behind one switch: `NEXT_PUBLIC_COMMERCIAL=1` (hosted-content.ts
 * `COMMERCIAL`). docs/DEPLOY.md says how to build each; docs/SERVICES.md ("Commerce") is the protocol.
 *
 * - **Research build** (the switch off, the default): everything in the game is playable and nothing is sold. No buy
 *   button anywhere; the store shows what will be sold; the marketplace shares free packages; no sponsor is shown.
 * - **Commercial build**: packs and plans for sale, paid marketplace listings, sponsor slots. Content in a pack
 *   (`PAID_CONTENT`) is the player's to pick once a licence from the server says they own it; the AI field still races
 *   in it, so everyone sees what is on offer.
 *
 * Money never buys lap time: nothing here touches physics, setups, the AI's pace or the Overlord's rules.
 *
 * Licences are signed by the server (Ed25519) and checked here with WebCrypto against a key the build pins
 * (`NEXT_PUBLIC_LICENCE_KEYS`, comma-separated) or, with none pinned, the connected server's own. The game is open
 * source, so this keeps honest players honest; it is not DRM, and is not meant to be.
 */
import { COMMERCIAL } from "@/lib/hosted-content";
import {
  capabilities,
  servicesConnection,
  servicesRequest,
  servicesUpload,
  type CheckoutStarted,
  type PayProvider,
  type Result,
} from "@/lib/services/overline-services";

export { COMMERCIAL };

/**
 * Content sold in packs: a content id (a livery's id, a car's or a circuit's) and the licence item that unlocks it.
 * The server's SKUs grant these items (setup.example.json in Overline Cloud)
 */
export const PAID_CONTENT: Readonly<Record<string, string>> = {
  overline_gt_07: "content:gt-liveries-1",
  overline_gt_14: "content:gt-liveries-1",
  overline_gt_22: "content:gt-liveries-1",
};

const LICENCE_KEY = "overline.licence.v1";
const PINNED = (process.env.NEXT_PUBLIC_LICENCE_KEYS ?? "").split(",").map((s) => s.trim()).filter(Boolean);

interface KeptLicence {
  service: string;
  licence: string;
  publicKey: string;
}

interface LicencePayload {
  v: number;
  service: string;
  account: string;
  items: { id: string; exp?: number }[];
  issued: number;
  until: number;
}

let owned: ReadonlySet<string> = new Set();
let licenceUntil = 0;
const listeners = new Set<() => void>();

/** The licence items this player owns, as last checked (empty until a licence is checked) */
export const ownedItems = (): ReadonlySet<string> => owned;

/** Whether a piece of content is the player's to pick: always in the research build and for anything not in a pack */
export function contentUnlocked(id: string): boolean {
  if (!COMMERCIAL) return true;
  const item = PAID_CONTENT[id];
  return !item || owned.has(item);
}

/** Called when what the player owns changes */
export function onOwnershipChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const b64urlBytes = (s: string): Uint8Array => {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, (ch) => ch.charCodeAt(0));
};

/** A licence's payload when its signature checks out against `publicKey` (and the key is one this build trusts) */
export async function checkLicence(licence: string, publicKey: string): Promise<LicencePayload | null> {
  if (PINNED.length && !PINNED.includes(publicKey)) return null;
  const [p, s] = licence.split(".");
  if (!p || !s || typeof crypto === "undefined" || !crypto.subtle) return null;
  try {
    const key = await crypto.subtle.importKey("raw", b64urlBytes(publicKey) as BufferSource, { name: "Ed25519" }, false, ["verify"]);
    const ok = await crypto.subtle.verify({ name: "Ed25519" }, key, b64urlBytes(s) as BufferSource, b64urlBytes(p) as BufferSource);
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(b64urlBytes(p))) as LicencePayload;
    return payload.v === 1 && Array.isArray(payload.items) ? payload : null;
  } catch {
    // a browser without Ed25519 in WebCrypto: nothing paid is unlocked, everything free still is
    return null;
  }
}

function apply(payload: LicencePayload | null): void {
  const now = Date.now();
  owned = new Set((payload?.items ?? []).filter((i) => !i.exp || i.exp > now).map((i) => i.id));
  licenceUntil = payload?.until ?? 0;
  for (const fn of listeners) fn();
}

/** Checks the licence kept in this browser (at start; works offline) */
export async function loadLicence(): Promise<void> {
  try {
    const raw = localStorage.getItem(LICENCE_KEY);
    const kept = raw ? (JSON.parse(raw) as KeptLicence) : null;
    const conn = servicesConnection();
    if (!kept || !conn || kept.service !== conn.url) return apply(null);
    apply(await checkLicence(kept.licence, kept.publicKey));
    if (Date.now() > licenceUntil) void refreshLicence();
  } catch {
    apply(null);
  }
}

/** Fetches a fresh licence from the connected server, checks it and keeps it */
export async function refreshLicence(): Promise<Result<ReadonlySet<string>>> {
  const conn = servicesConnection();
  if (!conn) return { ok: false, reason: "not connected" };
  const r = await servicesRequest<{ licence: string; publicKey: string }>("/v1/me/licence");
  if (!r.ok) return r;
  const payload = await checkLicence(r.value.licence, r.value.publicKey);
  if (!payload) return { ok: false, reason: "the server's licence did not check out (or this browser cannot check it)" };
  try {
    localStorage.setItem(LICENCE_KEY, JSON.stringify({ service: conn.url, licence: r.value.licence, publicKey: r.value.publicKey } satisfies KeptLicence));
  } catch {
    /* kept for this page only */
  }
  apply(payload);
  return { ok: true, value: owned };
}

// ---- the store ----

export interface StoreSku {
  id: string;
  kind: "pack" | "plan";
  label: string;
  description: string | null;
  prices: Record<string, number>;
  grants: { items?: string[]; plan?: string; days?: number; credits?: number };
  owned: boolean;
}

export interface Store {
  forSale: boolean;
  skus: StoreSku[];
  plan: "creator" | "studio" | null;
  providers: PayProvider[];
}

export const fetchStore = (): Promise<Result<Store>> => servicesRequest<Store>("/v1/store");

/** Starts paying for a pack or plan (the commercial build only: the research build has no buy button to call it) */
export async function buySku(body: { sku: string; provider: string; currency: string; phone?: string }): Promise<Result<CheckoutStarted>> {
  if (!COMMERCIAL) return { ok: false, reason: "this is a research build: nothing is sold in it" };
  return servicesRequest<CheckoutStarted>("/v1/store/checkout", { body });
}

// ---- the marketplace ----

export interface MarketListing {
  id: string;
  packageId: string;
  kind: string;
  title: string;
  description: string | null;
  version: string;
  license: string;
  creator: string;
  prices: Record<string, number>;
  paid: boolean;
  owned: boolean;
  bytes: number | null;
  counts: { cars?: number; circuits?: number; liveries?: number } | null;
  downloads: number;
  status?: string;
  note?: string | null;
}

export const fetchMarket = (q: { kind?: string; text?: string } = {}): Promise<Result<{ listings: MarketListing[] }>> =>
  servicesRequest(`/v1/market?${new URLSearchParams({ ...(q.kind ? { kind: q.kind } : {}), ...(q.text ? { q: q.text } : {}) })}`);

export async function buyListing(id: string, body: { provider: string; currency: string; phone?: string }): Promise<Result<CheckoutStarted>> {
  if (!COMMERCIAL) return { ok: false, reason: "this is a research build: nothing is sold in it" };
  return servicesRequest<CheckoutStarted>(`/v1/market/${encodeURIComponent(id)}/checkout`, { body });
}

/**
 * The marketplace as a mod catalogue for the Mods panel (mod-catalogue.ts): this account's own, which adds the paid
 * packages it owns; null when no server with a marketplace is connected
 */
export async function marketCatalogueUrl(): Promise<string | null> {
  const conn = servicesConnection();
  if (!conn) return null;
  const caps = await capabilities(conn.url);
  if (!caps.ok || !caps.value.commerce) return null;
  const mine = await servicesRequest<{ url: string }>("/v1/me/catalogue");
  return mine.ok ? mine.value.url : `${conn.url}${caps.value.commerce.market.catalogue}`;
}

export interface NewListing {
  packageId: string;
  kind: string;
  title: string;
  description?: string;
  version: string;
  license: string;
  contentHash: string;
  prices?: Record<string, number>;
  rights: { ownWork?: boolean; licensed?: boolean; statement: string; sources?: string[] };
  provenance?: Record<string, unknown>;
  checks?: Record<string, unknown>;
}

/** Lists a package (its details, then its zip), for review before it goes live */
export async function publishPackage(listing: NewListing, zip: Blob): Promise<Result<{ id: string; status: string }>> {
  if (!COMMERCIAL && listing.prices && Object.keys(listing.prices).length) return { ok: false, reason: "paid listings open at launch: list it free for now" };
  const made = await servicesRequest<{ id: string; upload: string }>("/v1/market", { body: listing });
  if (!made.ok) return made;
  const up = await servicesUpload<{ id: string; status: string }>(made.value.upload, zip);
  return up;
}

export const myListings = (): Promise<Result<{ listings: MarketListing[] }>> => servicesRequest("/v1/me/listings");

export interface Earnings {
  share: number;
  balances: { currency: string; sales: number; earnedMinor: number; paidMinor: number; owedMinor: number }[];
}
export const myEarnings = (): Promise<Result<Earnings>> => servicesRequest("/v1/me/earnings");

// ---- sponsors ----

export interface SponsorSlot {
  id: string;
  kind: "season" | "event" | "boards" | "ai_team" | "benchmark";
  sponsor: string;
  text: string | null;
  image: string | null;
  link: string | null;
  colours: string[];
  ends: number;
}

let sponsorCache: { at: number; slots: SponsorSlot[] } | null = null;

/** The player's country, as the browser's language gives it (KE from en-KE), for regional boards; nothing is sent else */
export function playerRegion(): string | null {
  if (typeof navigator === "undefined") return null;
  for (const lang of navigator.languages ?? [navigator.language]) {
    const m = /-([A-Z]{2})$/i.exec(lang ?? "");
    if (m) return m[1].toUpperCase();
  }
  return null;
}

/** The sponsor slots running now: none in the research build, without a server, or when it can't be reached */
export async function sponsorSlots(): Promise<SponsorSlot[]> {
  if (!COMMERCIAL || !servicesConnection()) return [];
  if (sponsorCache && Date.now() - sponsorCache.at < 10 * 60_000) return sponsorCache.slots;
  const region = playerRegion();
  const r = await servicesRequest<{ slots: SponsorSlot[] }>(`/v1/sponsors${region ? `?region=${region}` : ""}`, { anonymous: true });
  sponsorCache = { at: Date.now(), slots: r.ok ? r.value.slots : [] };
  return sponsorCache.slots;
}

const seen = new Map<string, number>();
/** A slot was shown (once per race): counted here, sent in a batch; nothing about the player goes with it */
export function sponsorSeen(slotId: string): void {
  if (!COMMERCIAL) return;
  seen.set(slotId, (seen.get(slotId) ?? 0) + 1);
}
export async function flushSponsorReach(): Promise<void> {
  if (!seen.size || !servicesConnection()) return;
  const counts = Object.fromEntries(seen);
  seen.clear();
  await servicesRequest("/v1/sponsors/reach", { body: { counts }, anonymous: true });
}

// ---- generators ----

export type GeneratorTool = "circuit" | "livery" | "campaign";

export interface GeneratedCircuit {
  name: string;
  seed: string;
  lengthM: number;
  widthM: number;
  corners: number;
  character: "balanced" | "technical" | "fast" | "flowing";
  direction: "clockwise" | "anticlockwise";
  elevationM: number;
  story: string;
}

export interface GeneratedLivery {
  name: string;
  number: string;
  pattern: string;
  primary: string;
  secondary: string;
  accent: string;
  finish: "gloss" | "satin" | "matte" | "metallic";
  sponsors: { door: string; doorSub: string; hood: string; hoodSub: string; rear: string; fender: string[] };
}

export interface GeneratedCampaign {
  title: string;
  intro: string;
  events: { circuit: string; conditions: "dry" | "damp" | "wet" | "night"; laps: number; objective: string; line: string }[];
}

export interface Generated<T> {
  tool: GeneratorTool;
  result: T;
  model: string;
  cost: number;
  credits: number;
  left: number;
}

export function generate(tool: "circuit", prompt: string): Promise<Result<Generated<GeneratedCircuit>>>;
export function generate(tool: "livery", prompt: string): Promise<Result<Generated<GeneratedLivery>>>;
export function generate(tool: "campaign", prompt: string): Promise<Result<Generated<GeneratedCampaign>>>;
export function generate(tool: GeneratorTool, prompt: string): Promise<Result<Generated<unknown>>> {
  return servicesRequest("/v1/generate", { body: { tool, prompt } });
}
