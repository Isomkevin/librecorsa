/**
 * Overline's race engineer (src/lib/sim/race-engineer.ts), driven through a race by hand-made snapshots: what it says
 * at the start, for places, laps, track limits, tyres and the flag, its priorities, cooldowns and queue, and that it
 * says nothing it was not shown.
 */
import { RaceEngineer, spokenLap, type EngineerDetail, type EngineerSnapshot } from "../../src/lib/sim/race-engineer";

let failed = 0;
const check = (name: string, ok: boolean, detail = "") => {
  if (!ok) failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
};

const base: EngineerSnapshot = { phase: "lights", position: 4, fieldSize: 8, totalLaps: 3, raceLap: 1, lapCount: 0, lastLapTimeMs: null, bestLapTimeMs: null };

/** Runs snapshots 100 ms apart (each a patch on the last), saying every call as it comes; returns what was said */
function run(steps: Partial<EngineerSnapshot>[], detail: EngineerDetail = "professional", hold = 1): string[] {
  const e = new RaceEngineer();
  const said: string[] = [];
  let s = { ...base };
  let t = 0;
  for (const step of steps) {
    s = { ...s, ...step };
    for (let i = 0; i < hold; i++) {
      e.update(s, t, detail);
      const c = e.next(t);
      if (c) said.push(c.text);
      t += 100;
    }
  }
  return said;
}

console.log("Race engineer");
check("Lap times read as an engineer says them", spokenLap(83_412) === "1:23.4" && spokenLap(59_960) === "1:00.0" && spokenLap(45_250) === "45.3 seconds");

let said = run([{}, { phase: "racing" }, { reactionMs: 210 }]);
check("Lights out is called, then the launch", said[0]?.startsWith("Lights out") && said[1] === "Great launch.", said.join(" | "));

said = run([{}, { phase: "racing" }, { position: 3 }, { position: 3 }], "professional", 30);
check("A place won is called once it has held", said.filter((x) => x.includes("P3")).length === 1, said.join(" | "));

said = run([{}, { phase: "racing" }, { position: 3 }, { position: 4 }], "professional", 1);
check("A place won and lost again at once is never called", !said.some((x) => /P3|P4/.test(x)), said.join(" | "));

said = run([{}, { phase: "racing", position: 2 }, { position: 1 }], "professional", 30);
check("Taking the lead is its own call", said.some((x) => x.startsWith("You're leading")), said.join(" | "));

said = run([{}, { phase: "racing" }, { lapCount: 1, raceLap: 2, lastLapTimeMs: 84_000, bestLapTimeMs: 84_000, lastLapValid: true }, { lapCount: 2, raceLap: 3, lastLapTimeMs: 83_100, bestLapTimeMs: 83_100, lastLapValid: true }], "professional", 2);
check("A lap is read with the place; a faster one is a personal best", said.includes("1:24.0. P4.") && said.includes("Personal best. 1:23.1."), said.join(" | "));
check("The last lap is called once a lap is left", said.some((x) => x.startsWith("Final lap. You're P4")), said.join(" | "));

said = run([{}, { phase: "racing" }, { lapCount: 1, lastLapTimeMs: 84_000, bestLapTimeMs: null, lastLapValid: false }], "professional", 2);
check("A lap over the limits is called deleted, not timed", said.includes("That lap's deleted, track limits."), said.join(" | "));

said = run([{}, { phase: "racing", trackLimitStrikes: 0 }, { trackLimitStrikes: 1 }, { trackLimitStrikes: 2 }], "professional", 2);
check("Track limits: a strike is called, the next inside the cooldown is not", said.filter((x) => x.startsWith("Track limits")).length === 1, said.join(" | "));

said = run([{}, { phase: "racing", penaltyS: 0, trackLimitStrikes: 3 }, { penaltyS: 5, trackLimitStrikes: 4 }], "minimal", 2);
check("A penalty is critical: it speaks even on Minimal", said.includes("That's a 5 second penalty for track limits."), said.join(" | "));

const hot = { tireTempsC: [118, 116, 100, 101], tireWindowC: [85, 105] as [number, number] };
said = run([{}, { phase: "racing", ...hot }], "standard", 80);
check("Tyres out of their window for a while are called, once", said.filter((x) => x.includes("running hot")).length === 1 && said.some((x) => x.startsWith("Fronts")), said.join(" | "));
said = run([{}, { phase: "racing", ...hot }], "standard", 40);
check("…but not before they have stayed out a few seconds", !said.some((x) => x.includes("running hot")), said.join(" | "));

said = run([{}, { phase: "racing", position: 2 }, { phase: "finished" }]);
check("The flag is called with the result", said.includes("Chequered flag. You finish P2. Good job."), said.join(" | "));
said = run([{}, { phase: "racing", position: 1 }, { phase: "finished" }, { phase: "finished" }], "professional", 3);
check("…once", said.filter((x) => x.startsWith("Chequered")).length === 1, said.join(" | "));

said = run([{}, { phase: "racing" }, { lapCount: 1, lastLapTimeMs: 84_000, bestLapTimeMs: 84_000 }], "minimal", 2);
check("Minimal says only critical calls (no lap times)", said.length === 1 && said[0].startsWith("Lights out"), said.join(" | "));
said = run([{}, { phase: "racing" }, { lapCount: 1, lastLapTimeMs: 84_000 }], "off", 2);
check("Off says nothing", said.length === 0);

said = run([{ phase: undefined, position: undefined }, { lapCount: 1, lastLapTimeMs: 90_000, bestLapTimeMs: 90_000 }]);
check("Outside a race only the laps speak", said.length === 1 && said[0] === "1:30.0.", said.join(" | "));

// Priorities and the queue: with calls waiting, a critical one goes first and the queue never grows past three
{
  const e = new RaceEngineer();
  let s: EngineerSnapshot = { ...base, phase: "racing", trackLimitStrikes: 0, penaltyS: 0 };
  e.update(s, 0, "professional");
  s = { ...s, lapCount: 1, lastLapTimeMs: 84_000, bestLapTimeMs: 84_000, trackLimitStrikes: 1 };
  e.update(s, 100, "professional");
  s = { ...s, penaltyS: 5 };
  e.update(s, 200, "professional");
  check("A critical call goes ahead of what waits, and cuts in on a lesser one", e.pending[0]?.kind === "penalty" && e.preempts(3) && !e.preempts(1), e.pending.map((c) => c.kind).join(","));
  check("The queue holds three at most", e.pending.length <= 3);
  // a lesser call left waiting too long is dropped
  e.next(300);
  check("A stale lesser call is dropped, not said late", e.next(10_000) === null);
}

// It says nothing it was not shown: no gaps without splits, no place without a position
said = run([{ position: undefined }, { phase: "racing", position: undefined }, { lapCount: 1, lastLapTimeMs: 84_000 }], "professional", 2);
check("No place is said without one", !said.some((x) => /P\d/.test(x)), said.join(" | "));

console.log(failed ? `Race engineer: ${failed} failed` : "Race engineer: all checks passed.");
process.exit(failed ? 1 : 0);
