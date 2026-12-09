"use client";

/**
 * Mods > Overline Cloud: the store, the marketplace and the creator tools of the connected server (lib/commerce).
 *
 * - **Store**: packs and plans. In the research build (no NEXT_PUBLIC_COMMERCIAL) it shows what will be sold and
 *   sells nothing; everything in the game is already playable.
 * - **Marketplace**: free packages install from the catalogue above; paid ones are bought here (commercial build) and
 *   then appear in that catalogue. Creators publish their packages here, with a rights declaration, for review.
 * - **Creator tools**: the server's generators make a circuit, a livery or an Overlord campaign from a sentence; the
 *   circuit and livery join the game at once (commerce/creator-content.ts).
 *
 * Overline's own panel: its texts are English in every language for now (REBRANDING.md). Everything fails soft.
 */
import React, { useEffect, useRef, useState } from "react";
import {
  buyListing,
  buySku,
  COMMERCIAL,
  fetchMarket,
  fetchStore,
  generate,
  myEarnings,
  myListings,
  publishPackage,
  refreshLicence,
  type Earnings,
  type GeneratedCampaign,
  type GeneratedCircuit,
  type GeneratedLivery,
  type GeneratorTool,
  type MarketListing,
  type Store,
} from "@/lib/commerce/commerce";
import { addCreatorCircuit, addCreatorLivery } from "@/lib/commerce/creator-content";
import { servicesConnection, waitForPayment, type CheckoutStarted, type PayProvider, type Result } from "@/lib/services/overline-services";
import { modDefinitions } from "@/lib/mods/mod-content";
import { describePackage, zipSource } from "@/lib/mods/mod-store";

const field = "w-full rounded border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white outline-none focus:border-lc-volt";
const btn = "rounded border border-lc-volt px-3 py-1.5 text-sm text-lc-volt disabled:opacity-50";
const card = "flex flex-col gap-2 rounded border border-white/10 p-3";
const KINDS = ["livery", "circuit", "car", "challenge", "mixed"] as const;

function money(prices: Record<string, number>): string {
  return Object.entries(prices).map(([c, v]) => `${v} ${c}`).join(" · ");
}

/** Pay-with choice shared by the store and the marketplace */
function usePayChoice(providers: PayProvider[], prices: Record<string, number>) {
  const [provider, setProvider] = useState("");
  const [currency, setCurrency] = useState("");
  const [phone, setPhone] = useState("");
  const chosen = providers.find((p) => p.id === provider) ?? providers.find((p) => p.currencies.some((c) => c in prices)) ?? providers[0];
  const currencies = chosen ? chosen.currencies.filter((c) => c in prices) : [];
  const cur = currencies.includes(currency) ? currency : currencies[0];
  return { chosen, cur, currencies, phone, setProvider, setCurrency, setPhone };
}

export function StoreAndCreators() {
  const conn = servicesConnection();
  const [store, setStore] = useState<Store | null>(null);
  const [market, setMarket] = useState<MarketListing[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const stop = useRef<AbortController | null>(null);

  const load = async () => {
    if (!servicesConnection()) return;
    const [s, m] = await Promise.all([fetchStore(), fetchMarket()]);
    if (s.ok) setStore(s.value);
    else setNote(`The store can't be reached: ${s.reason}`);
    if (m.ok) setMarket(m.value.listings);
  };
  useEffect(() => {
    void load();
    return () => stop.current?.abort();
  }, []);

  /** Starts a payment, waits for it, then refreshes the licence */
  const pay = async (start: () => Promise<Result<CheckoutStarted>>, what: string) => {
    setBusy(true);
    setNote("Starting the payment…");
    const r = await start();
    if (!r.ok) {
      setBusy(false);
      return setNote(`Couldn't start the payment: ${r.reason}`);
    }
    if (r.value.redirectUrl) window.open(r.value.redirectUrl, "_blank", "noopener");
    stop.current?.abort();
    stop.current = new AbortController();
    const out = await waitForPayment(r.value.reference, (s) => setNote(`${r.value.instructions ?? "Finish paying in the other tab."} ${s}`), undefined, stop.current.signal);
    if (out === "credited") await refreshLicence();
    setBusy(false);
    setNote(out === "credited" ? `${what} is yours.` : out === "failed" ? "The payment didn't go through: nothing was taken." : "Still not confirmed. If you paid, it arrives as soon as the payment is confirmed.");
    void load();
  };

  if (!conn) {
    return (
      <section className={card}>
        <h3 className="m-0 text-base text-white">Overline Cloud: store, marketplace and creator tools</h3>
        <p className="m-0 text-sm text-white/70">
          Connect to an Overline Cloud server (Settings, Audio, Race engineer AI) to browse the marketplace, publish your own packages, and make circuits, liveries and
          Overlord campaigns with its creator tools.
        </p>
      </section>
    );
  }

  const forSale = COMMERCIAL && !!store?.forSale;
  const paidListings = market.filter((l) => l.paid);
  return (
    <section className="flex flex-col gap-3">
      <h3 className="m-0 text-base text-white">Overline Cloud</h3>
      {!forSale ? (
        <p className="m-0 text-sm text-white/70">
          This is a research build: everything in the game is yours to play, and nothing is sold. The store below shows what will be on offer at launch.
        </p>
      ) : null}

      {store?.skus.length ? (
        <div className={card}>
          <span className="text-white/60">Store{store.plan ? ` · your plan: ${store.plan}` : ""}</span>
          {store.skus.map((s) => (
            <SkuRow key={s.id} sku={s} forSale={forSale} providers={store.providers} busy={busy} onBuy={(b) => pay(() => buySku({ sku: s.id, ...b }), s.label)} />
          ))}
        </div>
      ) : null}

      {forSale && paidListings.length ? (
        <div className={card}>
          <span className="text-white/60">From creators</span>
          {paidListings.map((l) => (
            <ListingRow key={l.id} listing={l} providers={store?.providers ?? []} busy={busy} onBuy={(b) => pay(() => buyListing(l.id, b), l.title)} />
          ))}
          <span className="text-xs text-white/50">What you own appears in the catalogue above, to install like any package. Creators keep 80% to 88% of every sale.</span>
        </div>
      ) : null}

      <span className="text-sm text-white/70" aria-live="polite">
        {note}
      </span>
      <CreatorTools />
      <Publish />
    </section>
  );
}

function SkuRow({
  sku,
  forSale,
  providers,
  busy,
  onBuy,
}: {
  sku: Store["skus"][number];
  forSale: boolean;
  providers: PayProvider[];
  busy: boolean;
  onBuy: (b: { provider: string; currency: string; phone?: string }) => void;
}) {
  const p = usePayChoice(providers, sku.prices);
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-white/5 pt-2">
      <div className="min-w-0 flex-1">
        <div className="text-white">{sku.label}</div>
        {sku.description ? <div className="text-xs text-white/60">{sku.description}</div> : null}
      </div>
      {sku.owned ? (
        <span className="text-sm text-lc-volt">Yours</span>
      ) : !forSale ? (
        <span className="text-xs text-white/50">At launch</span>
      ) : (
        <>
          {providers.length > 1 ? (
            <select className={field + " w-auto"} value={p.chosen?.id} onChange={(e) => p.setProvider(e.target.value)} aria-label="Pay with">
              {providers.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                  {x.test ? " (test)" : ""}
                </option>
              ))}
            </select>
          ) : null}
          {p.currencies.length > 1 ? (
            <select className={field + " w-auto"} value={p.cur} onChange={(e) => p.setCurrency(e.target.value)} aria-label="Currency">
              {p.currencies.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          ) : null}
          {p.chosen?.needsPhone ? <input className={field + " w-40"} value={p.phone} placeholder="Phone (M-Pesa)" inputMode="tel" onChange={(e) => p.setPhone(e.target.value)} /> : null}
          <button
            type="button"
            className={btn}
            disabled={busy || !p.chosen || !p.cur || (p.chosen.needsPhone && !p.phone.trim())}
            onClick={() => p.chosen && p.cur && onBuy({ provider: p.chosen.id, currency: p.cur, ...(p.chosen.needsPhone ? { phone: p.phone } : {}) })}
          >
            {p.cur ? `Pay ${sku.prices[p.cur]} ${p.cur}` : money(sku.prices) || "Not priced"}
          </button>
        </>
      )}
    </div>
  );
}

function ListingRow({ listing, providers, busy, onBuy }: { listing: MarketListing; providers: PayProvider[]; busy: boolean; onBuy: (b: { provider: string; currency: string; phone?: string }) => void }) {
  const p = usePayChoice(providers, listing.prices);
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-white/5 pt-2">
      <div className="min-w-0 flex-1">
        <div className="text-white">
          {listing.title} <span className="text-xs text-white/50">by {listing.creator} · {listing.kind}</span>
        </div>
        {listing.description ? <div className="text-xs text-white/60">{listing.description}</div> : null}
      </div>
      {listing.owned ? (
        <span className="text-sm text-lc-volt">Yours</span>
      ) : (
        <>
          {p.chosen?.needsPhone ? <input className={field + " w-40"} value={p.phone} placeholder="Phone (M-Pesa)" inputMode="tel" onChange={(e) => p.setPhone(e.target.value)} /> : null}
          <button
            type="button"
            className={btn}
            disabled={busy || !p.chosen || !p.cur}
            onClick={() => p.chosen && p.cur && onBuy({ provider: p.chosen.id, currency: p.cur, ...(p.chosen.needsPhone ? { phone: p.phone } : {}) })}
          >
            {p.cur ? `Buy · ${listing.prices[p.cur]} ${p.cur}` : money(listing.prices)}
          </button>
        </>
      )}
    </div>
  );
}

/** The server's generators: a sentence in, something the game builds from out */
function CreatorTools() {
  const [tool, setTool] = useState<GeneratorTool>("circuit");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [circuit, setCircuit] = useState<GeneratedCircuit | null>(null);
  const [livery, setLivery] = useState<GeneratedLivery | null>(null);
  const [campaign, setCampaign] = useState<GeneratedCampaign | null>(null);
  const hints: Record<GeneratorTool, string> = {
    circuit: "A fast, flowing circuit on a hillside above a lake, about 5 km, with one heavy stop at the end of the straight",
    livery: "Deep green and gold, inspired by the Kenyan highlands at dawn",
    campaign: "Five night races that punish my late braking",
  };
  const run = async () => {
    setBusy(true);
    setNote("Making it…");
    setCircuit(null);
    setLivery(null);
    setCampaign(null);
    const text = prompt.trim() || hints[tool];
    const r = tool === "circuit" ? await generate("circuit", text) : tool === "livery" ? await generate("livery", text) : await generate("campaign", text);
    setBusy(false);
    if (!r.ok) return setNote(r.code === "allowance" ? r.reason : `Not made: ${r.reason}`);
    setNote(`Made with ${r.value.model} for ${r.value.cost} credits · ${Math.floor(r.value.credits)} credits left · ${r.value.left} more today`);
    if (tool === "circuit") setCircuit(r.value.result as GeneratedCircuit);
    else if (tool === "livery") setLivery(r.value.result as GeneratedLivery);
    else setCampaign(r.value.result as GeneratedCampaign);
  };
  return (
    <div className={card}>
      <span className="text-white/60">Creator tools</span>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Make">
        {(["circuit", "livery", "campaign"] as const).map((t) => (
          <button key={t} type="button" role="radio" aria-checked={tool === t} className={`rounded border px-3 py-1 text-sm ${tool === t ? "border-lc-volt text-lc-volt" : "border-white/15 text-white/80"}`} onClick={() => setTool(t)}>
            {t === "circuit" ? "A circuit" : t === "livery" ? "A livery" : "An Overlord campaign"}
          </button>
        ))}
      </div>
      <textarea className={field} rows={2} value={prompt} placeholder={hints[tool]} onChange={(e) => setPrompt(e.target.value)} maxLength={1200} />
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={btn} disabled={busy} onClick={run}>
          Make it
        </button>
        <span className="text-xs text-white/60" aria-live="polite">
          {note}
        </span>
      </div>
      {circuit ? (
        <div className="flex flex-col gap-1 text-sm">
          <div className="text-white">{circuit.name}</div>
          <div className="text-white/70">
            {(circuit.lengthM / 1000).toFixed(1)} km · {circuit.corners} corners · {circuit.character} · {circuit.direction} · {circuit.elevationM} m of climb
          </div>
          {circuit.story ? <div className="italic text-white/60">{circuit.story}</div> : null}
          <button
            type="button"
            className={btn + " self-start"}
            onClick={() => {
              const id = addCreatorCircuit(circuit);
              setNote(id ? `${circuit.name} is in Circuits now, built on this computer. Race it, or let the Overlord use it.` : "The generator couldn't build that one: make another.");
            }}
          >
            Build it and add it to my circuits
          </button>
        </div>
      ) : null}
      {livery ? (
        <div className="flex flex-col gap-1 text-sm">
          <div className="flex items-center gap-2">
            {[livery.primary, livery.secondary, livery.accent].map((c) => (
              <span key={c} className="inline-block h-5 w-5 rounded-full border border-white/20" style={{ background: c }} />
            ))}
            <span className="text-white">
              #{livery.number} {livery.name}
            </span>
          </div>
          <div className="text-xs text-white/60">
            {livery.sponsors.door} · {livery.sponsors.hood} · {livery.sponsors.fender.filter(Boolean).join(" · ")}
          </div>
          <button
            type="button"
            className={btn + " self-start"}
            onClick={() => {
              addCreatorLivery(livery);
              setNote(`#${livery.number} ${livery.name} is now one of the Overline GT's liveries.`);
            }}
          >
            Add it to the Overline GT
          </button>
        </div>
      ) : null}
      {campaign ? (
        <div className="flex flex-col gap-1 text-sm">
          <div className="text-white">{campaign.title}</div>
          <div className="italic text-white/70">{campaign.intro}</div>
          <ol className="m-0 list-decimal pl-5 text-white/80">
            {campaign.events.map((e, i) => (
              <li key={i}>
                {e.circuit}, {e.conditions}, {e.laps} laps: {e.objective}
                {e.line ? <span className="italic text-white/50"> “{e.line}”</span> : null}
              </li>
            ))}
          </ol>
          <span className="text-xs text-white/50">Set each up from Race: pick a circuit of that kind and those conditions, and race your clone.</span>
        </div>
      ) : null}
    </div>
  );
}

/** Publishing a mod package to the marketplace, with a rights declaration, for review */
function Publish() {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [info, setInfo] = useState<{ id: string; name: string; version: string; hash: string } | null>(null);
  const [kind, setKind] = useState<(typeof KINDS)[number]>("livery");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [license, setLicense] = useState("All rights reserved by the creator");
  const [ownWork, setOwnWork] = useState(false);
  const [licensed, setLicensed] = useState(false);
  const [statement, setStatement] = useState("");
  const [price, setPrice] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [mine, setMine] = useState<MarketListing[]>([]);
  const [earn, setEarn] = useState<Earnings | null>(null);

  const loadMine = async () => {
    const [l, e] = await Promise.all([myListings(), myEarnings()]);
    if (l.ok) setMine(l.value.listings);
    if (e.ok) setEarn(e.value);
  };
  useEffect(() => {
    if (open) void loadMine();
  }, [open]);

  const pick = async (f: File | null) => {
    setFile(f);
    setInfo(null);
    if (!f) return;
    setNote("Reading the package…");
    const d = await describePackage(await zipSource(f), modDefinitions());
    if (!d.ok) return setNote(`Not a package the game can install: ${d.errors.join("; ")}`);
    setInfo(d);
    setTitle((t) => t || d.name);
    setKind(d.cars ? "car" : d.circuits ? "circuit" : d.liveries ? "livery" : "mixed");
    setNote(`${d.id} ${d.version}: ${d.cars} cars, ${d.circuits} circuits, ${d.liveries} liveries.`);
  };

  const submit = async () => {
    if (!file || !info) return;
    setBusy(true);
    setNote("Sending it for review…");
    const prices: Record<string, number> = {};
    for (const part of price.split(",")) {
      const m = /^\s*([\d.]+)\s*([A-Za-z]{3})\s*$/.exec(part);
      if (m) prices[m[2].toUpperCase()] = Number(m[1]);
    }
    const r = await publishPackage(
      {
        packageId: info.id,
        kind,
        title: title.trim(),
        description: description.trim() || undefined,
        version: info.version,
        license: license.trim(),
        contentHash: info.hash,
        prices: COMMERCIAL ? prices : undefined,
        rights: { ownWork, licensed, statement: statement.trim() },
        provenance: { tool: "Overline game", at: new Date().toISOString() },
      },
      file,
    );
    setBusy(false);
    setNote(r.ok ? "Sent. It goes live once it is reviewed; its status is below." : `Not sent: ${r.reason}`);
    if (r.ok) void loadMine();
  };

  if (!open) {
    return (
      <button type="button" className="self-start text-sm text-white/70 underline" onClick={() => setOpen(true)}>
        Publish a package to the marketplace
      </button>
    );
  }
  return (
    <div className={card}>
      <span className="text-white/60">Publish to the marketplace</span>
      <p className="m-0 text-xs text-white/60">
        A mod package (a .zip, as <code>npm run mod -- pack</code> makes one). It is reviewed before it goes live. {COMMERCIAL ? "Price it, or leave it free: you keep 80% of every sale (85% on the Creator plan, 88% on Studio)." : "Listings are free during research; paid listings open at launch."}
      </p>
      <input type="file" accept=".zip,application/zip" className="text-sm text-white/80" onChange={(e) => void pick(e.target.files?.[0] ?? null)} />
      {info ? (
        <>
          <input className={field} value={title} placeholder="Title" maxLength={80} onChange={(e) => setTitle(e.target.value)} />
          <textarea className={field} rows={2} value={description} placeholder="What it is" maxLength={1000} onChange={(e) => setDescription(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            <select className={field + " w-auto"} value={kind} onChange={(e) => setKind(e.target.value as (typeof KINDS)[number])} aria-label="Kind">
              {KINDS.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <input className={field + " flex-1"} value={license} placeholder="Licence" maxLength={120} onChange={(e) => setLicense(e.target.value)} />
            {COMMERCIAL ? <input className={field + " w-48"} value={price} placeholder="Free, or 2.99 USD, 300 KES" onChange={(e) => setPrice(e.target.value)} /> : null}
          </div>
          <label className="flex items-center gap-2 text-sm text-white/80">
            <input type="checkbox" checked={ownWork} onChange={(e) => setOwnWork(e.target.checked)} /> It is all my own work
          </label>
          <label className="flex items-center gap-2 text-sm text-white/80">
            <input type="checkbox" checked={licensed} onChange={(e) => setLicensed(e.target.checked)} /> I hold a licence for every part I didn&apos;t make, that allows this
          </label>
          <textarea className={field} rows={2} value={statement} placeholder="Where every part of it comes from, in your own words (required)" maxLength={1000} onChange={(e) => setStatement(e.target.value)} />
          <button type="button" className={btn + " self-start"} disabled={busy || !title.trim() || !statement.trim() || !(ownWork || licensed)} onClick={submit}>
            Send for review
          </button>
        </>
      ) : null}
      <span className="text-xs text-white/70" aria-live="polite">
        {note}
      </span>
      {mine.length ? (
        <div className="flex flex-col gap-1 text-sm">
          <span className="text-white/60">Your listings</span>
          {mine.map((l) => (
            <div key={l.id} className="text-white/80">
              {l.title} {l.version} · {l.status}
              {l.paid ? ` · ${money(l.prices)}` : " · free"} · {l.downloads} downloads{l.note ? <span className="text-white/50"> · {l.note}</span> : null}
            </div>
          ))}
        </div>
      ) : null}
      {earn?.balances.length ? (
        <div className="text-sm text-white/80">
          Earnings ({Math.round(earn.share * 100)}% share):{" "}
          {earn.balances.map((b) => `${(b.owedMinor / 100).toFixed(2)} ${b.currency} owed of ${(b.earnedMinor / 100).toFixed(2)} earned (${b.sales} sales)`).join(" · ")}
        </div>
      ) : null}
    </div>
  );
}
