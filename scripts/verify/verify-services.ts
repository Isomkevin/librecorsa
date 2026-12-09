/**
 * The game's Overline Services client (lib/services/overline-services.ts) against a stand-in server speaking the open
 * protocol (docs/SERVICES.md): connecting, chat by purpose, the engineer and the Overlord through it, credits bought,
 * and every failure (unreachable, out of credits, a server that speaks something else) falling back to the game.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { askEngineer } from "../../src/lib/ai/engineer-radio";
import { capabilities, checkoutStatus, connectServices, deleteServicesAccount, normaliseUrl, servicesChat, servicesConnection, servicesMe, startCheckout } from "../../src/lib/services/overline-services";

let failed = 0;
const check = (name: string, ok: boolean, detail?: string) => {
  if (!ok) failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
};
const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

let credits = 10;
let lastChat: { purpose?: string; messages?: { role: string; content: string }[] } = {};
let paid = false;
const KEY = "ovk_test_key_0123456789abcdef";

function stub(protocol = "overline-services/1") {
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    let body = "";
    for await (const c of req) body += c;
    const send = (status: number, o: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(o));
    };
    const authed = req.headers.authorization === `Bearer ${KEY}`;
    const url = req.url ?? "/";
    if (url === "/v1/capabilities")
      return send(200, {
        protocol,
        service: "Stand-in",
        chat: { available: true, purposes: ["default", "engineer", "overlord"], maxOutputTokens: 1024 },
        credits: { starter: 10, packs: [{ id: "small", label: "Small", credits: 500, prices: { KES: 650 } }], providers: [{ id: "p_mpesa", label: "M-Pesa", type: "mpesa", currencies: ["KES"], needsPhone: true, test: false }] },
      });
    if (url === "/v1/accounts" && req.method === "POST") return send(201, { accountId: "acc_1", key: KEY, credits });
    if (!authed) return send(401, { error: { code: "bad_key", message: "unknown key" } });
    if (url === "/v1/me" && req.method === "GET") return send(200, { accountId: "acc_1", name: null, credits });
    if (url === "/v1/me" && req.method === "DELETE") return send(200, { deleted: true });
    if (url === "/v1/chat") {
      lastChat = JSON.parse(body);
      if (credits <= 0) return send(402, { error: { code: "no_credits", message: "not enough credits" } });
      credits -= 1;
      const sys = lastChat.messages?.find((m) => m.role === "system")?.content ?? "";
      const text = lastChat.purpose === "overlord" ? '{"track":"x","laps":5,"decree":"Kneel."}' : sys ? "**Box** this lap." : "hi";
      return send(200, { text, model: "frontier-1", provider: "Stand-in", usage: { inputTokens: 10, outputTokens: 5 }, cost: 1, credits, fellThrough: 0 });
    }
    if (url === "/v1/checkout" && req.method === "POST") {
      const b = JSON.parse(body) as { phone?: string };
      if (!b.phone) return send(400, { error: { code: "need_phone", message: "a phone number is needed" } });
      return send(201, { reference: "ovl_1", status: "pending", redirectUrl: null, instructions: "Check your phone", amount: 650, currency: "KES", credits: 500, provider: "M-Pesa" });
    }
    if (url === "/v1/checkout/ovl_1") {
      if (paid) credits += 500;
      const status = paid ? "credited" : "pending";
      paid = false;
      return send(200, { reference: "ovl_1", status, credits: 500, detail: null, account: { credits } });
    }
    send(404, { error: { code: "not_found", message: "no" } });
  });
  return new Promise<{ url: string; close: () => void }>((r) => server.listen(0, "127.0.0.1", () => r({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() })));
}

const ctx = { position: 3, fieldSize: 6, lap: 2, totalLaps: 5, lapsLeft: 4, carAhead: { code: "NYA", gapS: 1.4, trend: "closing" as const } } as never;

async function main() {
  console.log("Addresses");
  check("https unless it is this computer", normaliseUrl("cloud.example.com/") === "https://cloud.example.com" && normaliseUrl("localhost:8787") === "http://localhost:8787");
  check("a plain-http address elsewhere is refused (keys never go in clear)", normaliseUrl("http://cloud.example.com") === null);

  const s = await stub();
  console.log("Connecting");
  check("not connected at first: the engineer answers itself", servicesConnection() === null && (await askEngineer("gap ahead?", ctx, { provider: "cloud", url: "", model: "" })).source !== "ai");
  const other = await stub("something-else/9");
  check("a server that speaks another protocol is refused", !(await capabilities(other.url)).ok);
  other.close();
  const c = await connectServices(s.url, "Kevin");
  check("connecting makes an account and keeps its key here", c.ok && servicesConnection()?.key === KEY && c.value.credits === 10);
  check("the account reads back", (await servicesMe()).ok);

  console.log("Chat");
  const r = await servicesChat([{ role: "user", content: "hi" }], { purpose: "coach" });
  check("chat by purpose", r.ok && r.value.text === "hi" && lastChat.purpose === "coach");
  const a = await askEngineer("gap ahead?", ctx, { provider: "cloud", url: "", model: "" });
  check("the engineer asks it, as the engineer, and its answer is cleaned for the radio", a.source === "ai" && a.text === "Box this lap." && lastChat.purpose === "engineer", a.text);
  credits = 0;
  const b = await askEngineer("gap ahead?", ctx, { provider: "cloud", url: "", model: "" });
  check("out of credits: the game answers itself, and says why", b.source === "game" && /credits/.test(b.aiError ?? ""), `${b.source}: ${b.aiError}`);

  console.log("Credits");
  check("M-Pesa needs a phone number", !(await startCheckout({ pack: "small", provider: "p_mpesa", currency: "KES" })).ok);
  const co = await startCheckout({ pack: "small", provider: "p_mpesa", currency: "KES", phone: "0712345678" });
  check("a payment starts, with the provider's instructions", co.ok && co.value.instructions === "Check your phone");
  check("pending until it is confirmed", (await checkoutStatus("ovl_1")).ok);
  paid = true;
  const done = await checkoutStatus("ovl_1");
  check("then credited", done.ok && done.value.status === "credited" && done.value.account.credits === 500);
  check("and the engineer is back on the frontier model", (await askEngineer("gap ahead?", ctx, { provider: "cloud", url: "", model: "" })).source === "ai");

  console.log("Failing soft");
  s.close();
  const down = await askEngineer("gap ahead?", ctx, { provider: "cloud", url: "", model: "" }, 3000);
  check("the server gone: the game answers itself", down.source !== "ai" && !!down.aiError, down.aiError);
  check("deleting the account when the server is gone keeps the connection (nothing lost silently)", !(await deleteServicesAccount()).ok && servicesConnection() !== null);

  console.log(failed ? `verify-services: ${failed} failed` : "verify-services: all checks passed.");
  process.exit(failed ? 1 : 0);
}
main();
