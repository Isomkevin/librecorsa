/**
 * Overline's engineer radio (src/lib/ai/engineer-radio.ts) against stand-in local AI servers: an Ollama one and an
 * OpenAI-compatible one (LM Studio's API), one that is slow, one that fails and one that is not there. The game must
 * answer every time; the AI is handed the race read-only and its answer cleaned for the radio.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { answerLocally, askEngineer, listModels, radioText, raceContext, type RaceContext } from "../../src/lib/ai/engineer-radio";
import type { CarTelemetry } from "../../src/types/f1";

let failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (!ok) failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
};

const ctx: RaceContext = {
  session: "race", racePhase: "racing", position: 3, fieldSize: 8, lap: 4, totalLaps: 5, lapsLeft: 2,
  carAhead: { driver: "NYA", gapS: 1.4, trend: "closing" }, carBehind: { driver: "KIG", gapS: 0.6, trend: "closing" },
  leader: { driver: "RUB", gapS: 4.2 }, currentLapS: 31.2, lastLapS: 83.412, bestLapS: 83.1, lastLapValid: true,
  speedKmh: 288, gear: 8, fuelKg: 21.4, tyres: { tempsC: [112, 110, 98, 97], windowC: [85, 105] }, ersPct: 64,
  trackLimits: { strikes: 2, penaltyS: 0 },
};

const body = (req: IncomingMessage) => new Promise<string>((r) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => r(b)); });
let lastPrompt = "";
let delayMs = 0;
let fail = false;
function stub(): Promise<Server> {
  const server = createServer(async (req, res) => {
    const send = (code: number, j: unknown) => {
      res.writeHead(code, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
      res.end(JSON.stringify(j));
    };
    if (req.method === "GET" && req.url === "/api/tags") return send(200, { models: [{ name: "llama3.2:latest" }, { name: "qwen2.5:3b" }] });
    if (req.method === "GET" && req.url === "/v1/models") return send(200, { data: [{ id: "qwen2.5-3b-instruct" }] });
    const j = JSON.parse((await body(req)) || "{}");
    lastPrompt = JSON.stringify(j.messages ?? []);
    await new Promise((r) => setTimeout(r, delayMs));
    if (fail) return send(500, { error: "model crashed" });
    const answer = "**Gap** to NYA is 1.4 seconds and closing. <think>secret</think>Keep pushing.";
    if (req.url === "/api/chat") return send(200, { message: { role: "assistant", content: answer } });
    if (req.url === "/v1/chat/completions") return send(200, { choices: [{ message: { role: "assistant", content: answer } }] });
    send(404, {});
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

async function main() {
  console.log("Engineer radio");
  check("The game answers the common questions itself", answerLocally("what's the gap to the car ahead?", ctx) === "1.4 seconds to NYA, closing." && answerLocally("how far to the leader", ctx) === "4.2 seconds to RUB in the lead." && answerLocally("how are my tyres?", ctx)?.includes("Running hot") === true && answerLocally("how much fuel do I have", ctx) === "21.4 kilos of fuel on board." && answerLocally("what's my best lap", ctx) === "Your best is 1:23.1." && answerLocally("how many laps left", ctx) === "2 laps to go, including this one.");
  check("…and says it can't place what it doesn't know", answerLocally("what's the weather doing at turn 9?", ctx) === null);
  check("…and never answers from facts it hasn't got", answerLocally("how much fuel", { ...ctx, fuelKg: undefined }) === null);
  check("An AI answer is cleaned for the radio", radioText("**Gap** to NYA <think>x</think> is 1.4s.\n\n- push") === "Gap to NYA is 1.4s. - push");

  const t = { speedKmh: 200.4, gear: 7, currentLapTimeMs: 31_000, lastLapTimeMs: 83_412, bestLapTimeMs: 83_100, fuelKg: 20, tireTempsC: [90, 91, 92, 93], tireOptimalTempC: [85, 105], ersBatteryPercent: 55.5, lapCount: 3,
    race: { phase: "racing", lightsOn: 0, position: 2, fieldSize: 6, lap: 3, totalLaps: 5, standings: [{ driverCode: "RUB", isPlayer: false, gapToLeaderS: 0 }, { driverCode: "YOU", isPlayer: true, gapToLeaderS: 2.345, compound: "soft" }], splits: { ahead: { driverCode: "RUB", teamColorHex: "#fff", gapS: 2.345, changeS: -0.3 } } } } as unknown as CarTelemetry;
  const rc = raceContext(t);
  check("The race context carries the HUD's facts, rounded", rc.position === 2 && rc.leader?.gapS === 2.3 && rc.carAhead?.trend === "closing" && rc.ersPct === 56 && rc.lapsLeft === 3 && rc.tyres?.compound === "soft", JSON.stringify(rc));

  const server = await stub();
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const tags = await listModels({ provider: "ollama", url });
  check("The settings check lists an Ollama server's models", "models" in tags && tags.models.join() === "llama3.2:latest,qwen2.5:3b");
  const v1 = await listModels({ provider: "openai", url: `${url}/v1/` });
  check("…and an OpenAI-compatible server's (an address ending in /v1 too)", "models" in v1 && v1.models.join() === "qwen2.5-3b-instruct");

  let a = await askEngineer("gap ahead?", ctx, { provider: "ollama", url, model: "llama3.2" });
  check("Ollama answers, cleaned", a.source === "ai" && a.text === "Gap to NYA is 1.4 seconds and closing. Keep pushing.", a.text);
  check("…handed the race read-only as RACE_STATE, with the rules", lastPrompt.includes("RACE_STATE") && lastPrompt.includes('\\"gapS\\":1.4') && lastPrompt.includes("Use ONLY the facts"));
  a = await askEngineer("gap ahead?", ctx, { provider: "openai", url, model: "qwen" });
  check("An OpenAI-compatible server answers", a.source === "ai" && a.text.startsWith("Gap to NYA"));

  delayMs = 800;
  a = await askEngineer("how far to the leader", ctx, { provider: "ollama", url, model: "llama3.2" }, 200);
  check("Too slow: the game answers in its place, and says why", a.source === "game" && a.text.startsWith("4.2 seconds") && a.aiError === "timed out" && a.ms < 600, `${a.aiError} ${Math.round(a.ms)} ms`);
  delayMs = 0;
  fail = true;
  a = await askEngineer("how far to the leader", ctx, { provider: "ollama", url, model: "llama3.2" });
  check("A failing model: the game answers", a.source === "game" && a.aiError === "HTTP 500");
  fail = false;
  server.close();
  a = await askEngineer("how far to the leader", ctx, { provider: "ollama", url: "http://127.0.0.1:9", model: "llama3.2" });
  check("No server there: the game answers", a.source === "game" && Boolean(a.aiError?.startsWith("not reachable")), a.aiError);
  a = await askEngineer("sing me a song", ctx, { provider: "off", url, model: "x" });
  check("AI off and a question the game can't place: it says so, nothing made up", a.source === "none" && a.text.startsWith("Say again"));

  console.log(failed ? `Engineer radio: ${failed} failed` : "Engineer radio: all checks passed.");
  process.exit(failed ? 1 : 0);
}
void main();
