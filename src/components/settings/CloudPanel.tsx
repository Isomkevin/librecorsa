"use client";

/**
 * Settings > Audio > Race engineer AI > Overline Cloud: connecting to an Overline Services server (Overline Cloud, or
 * anyone's own), its credits, and buying more with any way to pay it offers (a card checkout opens in a new tab; M-Pesa
 * prompts the phone). Everything fails soft: the engineer and the Overlord answer in the game's own words meanwhile.
 */
import React, { useEffect, useRef, useState } from "react";
import { COMMERCIAL } from "@/lib/hosted-content";
import {
  capabilities,
  connectServices,
  deleteServicesAccount,
  disconnectServices,
  servicesConnection,
  servicesMe,
  startCheckout,
  waitForPayment,
  type Capabilities,
} from "@/lib/services/overline-services";

const DEFAULT_CLOUD_URL = process.env.NEXT_PUBLIC_OVERLINE_CLOUD_URL ?? "";

export function CloudPanel({ playerName }: { playerName?: string }) {
  const [conn, setConn] = useState(() => servicesConnection());
  const [url, setUrl] = useState(conn?.url ?? DEFAULT_CLOUD_URL);
  const [credits, setCredits] = useState<number | null>(null);
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [pack, setPack] = useState("");
  const [provider, setProvider] = useState("");
  const [currency, setCurrency] = useState("");
  const [phone, setPhone] = useState("");
  const stop = useRef<AbortController | null>(null);
  const field = "w-full rounded border border-white/15 bg-black/30 px-2 py-1.5 text-sm text-white outline-none focus:border-lc-volt";
  const btn = "rounded border border-lc-volt px-3 py-1.5 text-lc-volt disabled:opacity-50";

  const refresh = async () => {
    const c = servicesConnection();
    setConn(c);
    if (!c) return;
    const [me, cp] = await Promise.all([servicesMe(), capabilities(c.url)]);
    if (me.ok) setCredits(me.value.credits);
    else setNote(`Can't reach your account: ${me.reason}`);
    if (cp.ok) setCaps(cp.value);
  };
  useEffect(() => {
    void refresh();
    return () => stop.current?.abort();
  }, []);

  const providers = caps?.credits.providers ?? [];
  const packs = caps?.credits.packs ?? [];
  const chosenProvider = providers.find((p) => p.id === provider) ?? providers[0];
  const chosenPack = packs.find((p) => p.id === pack) ?? packs[0];
  const currencies = chosenProvider && chosenPack ? chosenProvider.currencies.filter((c) => c in chosenPack.prices) : [];
  const chosenCurrency = currencies.includes(currency) ? currency : currencies[0];

  const connect = async () => {
    setBusy(true);
    setNote("Connecting…");
    const r = await connectServices(url, playerName);
    setBusy(false);
    if (!r.ok) return setNote(`Not connected: ${r.reason}`);
    setNote(r.value.caps.chat.available ? "Connected. Your engineer and the Overlord now use Overline Cloud's models." : "Connected, but no model is set up on that server yet: the game keeps answering itself.");
    void refresh();
  };

  const buy = async () => {
    if (!chosenPack || !chosenProvider || !chosenCurrency) return;
    setBusy(true);
    setNote("Starting the payment…");
    const r = await startCheckout({ pack: chosenPack.id, provider: chosenProvider.id, currency: chosenCurrency, ...(chosenProvider.needsPhone ? { phone } : {}) });
    if (!r.ok) {
      setBusy(false);
      return setNote(`Couldn't start the payment: ${r.reason}`);
    }
    if (r.value.redirectUrl) window.open(r.value.redirectUrl, "_blank", "noopener");
    setNote(r.value.instructions ?? `Finish paying ${r.value.amount} ${r.value.currency} in the tab that opened.`);
    stop.current?.abort();
    stop.current = new AbortController();
    const out = await waitForPayment(r.value.reference, (s) => setNote(`${r.value.instructions ?? "Finish paying in the other tab."} ${s}`), undefined, stop.current.signal);
    setBusy(false);
    setNote(out === "credited" ? `${r.value.credits} credits added.` : out === "failed" ? "The payment didn't go through: nothing was added." : "Still not confirmed. If you paid, the credits arrive as soon as the payment is confirmed.");
    void refresh();
  };

  if (!conn) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-white/70">
          Frontier AI models for your engineer and the Overlord, paid for in credits. An account is made on the server you connect to; its key stays in this browser. Without it, or when it can&apos;t answer, the game answers itself.
        </p>
        <label className="flex flex-col gap-1">
          <span className="text-white/60">Overline Cloud address</span>
          <input className={field} value={url} placeholder="https://cloud.example.com" spellCheck={false} onChange={(e) => setUrl(e.target.value)} />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={btn} disabled={busy || !url.trim()} onClick={connect}>
            Connect
          </button>
          <span className="text-white/70" aria-live="polite">
            {note}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p>
        Connected to <span className="text-white">{conn.url.replace(/^https?:\/\//, "")}</span>
        {credits !== null ? (
          <>
            {" "}
            · <span className="text-lc-volt">{Math.floor(credits)} credits</span>
          </>
        ) : null}
        {caps && !caps.chat.available ? <span className="text-white/60"> · no model set up there yet</span> : null}
      </p>
      {!COMMERCIAL ? (
        <p className="text-white/60">This is a research build: nothing is sold in it. Your account has its starter credits, and more can be granted to testers.</p>
      ) : packs.length && providers.length ? (
        <div className="flex flex-col gap-2 rounded border border-white/10 p-3">
          <span className="text-white/60">Buy credits</span>
          <div className="flex flex-wrap gap-2">
            <select className={field + " w-auto"} value={chosenPack?.id} onChange={(e) => setPack(e.target.value)} aria-label="Credit pack">
              {packs.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}: {p.credits} credits
                </option>
              ))}
            </select>
            <select className={field + " w-auto"} value={chosenProvider?.id} onChange={(e) => setProvider(e.target.value)} aria-label="Pay with">
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                  {p.test ? " (test, no money)" : ""}
                </option>
              ))}
            </select>
            {currencies.length > 1 ? (
              <select className={field + " w-auto"} value={chosenCurrency} onChange={(e) => setCurrency(e.target.value)} aria-label="Currency">
                {currencies.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            ) : null}
          </div>
          {chosenProvider?.needsPhone ? (
            <input className={field} value={phone} placeholder="Phone number for the M-Pesa prompt, e.g. 0712 345 678" inputMode="tel" onChange={(e) => setPhone(e.target.value)} />
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className={btn} disabled={busy || !chosenCurrency || (chosenProvider?.needsPhone && !phone.trim())} onClick={buy}>
              {chosenPack && chosenCurrency ? `Pay ${chosenPack.prices[chosenCurrency]} ${chosenCurrency}` : "Pay"}
            </button>
          </div>
        </div>
      ) : (
        <p className="text-white/60">{caps ? "This server sells no credits yet." : ""}</p>
      )}
      <span className="text-white/70" aria-live="polite">
        {note}
      </span>
      <div className="flex flex-wrap gap-3 text-xs">
        <button type="button" className="text-white/60 underline" onClick={() => void refresh()}>
          Refresh
        </button>
        <button
          type="button"
          className="text-white/60 underline"
          onClick={() => {
            disconnectServices();
            setConn(null);
            setCredits(null);
            setNote("Disconnected here. Your account and credits stay on the server; reconnecting makes a new account.");
          }}
        >
          Disconnect
        </button>
        <button
          type="button"
          className="text-red-300/80 underline"
          onClick={async () => {
            if (!window.confirm("Delete your Overline Cloud account and its credits? This can't be undone.")) return;
            const r = await deleteServicesAccount();
            if (r.ok) {
              setConn(null);
              setCredits(null);
              setNote("Account deleted.");
            } else setNote(`Couldn't delete it: ${r.reason}`);
          }}
        >
          Delete my account
        </button>
      </div>
    </div>
  );
}
