/**
 * Overline's race engineer: a voice on the radio that tells the player what the race is doing, as a race engineer
 * does. It never works anything out for itself: every call is read off the session's own telemetry and race status
 * (the same commit the HUD draws), and it says nothing it has not seen there.
 *
 * Event-driven: each frame the session hands it a small snapshot; it compares it with the last one and turns what
 * changed into events (lights out, a launch, a place won or lost, a lap, a personal best, track limits, tyres out of
 * their window, the last lap, the flag). Each event has a priority (1 critical, 2 important, 3 information) and a
 * cooldown; the queue drops repeats, keeps at most a few calls waiting, and lets a critical call cut in on a lesser
 * one. The detail setting decides which priorities speak.
 *
 * The voice is the browser's own speech synthesis (no service, no download, works offline); the engine itself is
 * pure logic, so `scripts/verify/verify-race-engineer.ts` drives it with snapshots and checks what it says.
 */

export type EngineerDetail = "off" | "minimal" | "standard" | "professional";

/** One frame of what the engineer may know. Every field comes from the session's telemetry or race status */
export interface EngineerSnapshot {
  /** The race's phase (absent outside a race: practice, a hot lap) */
  phase?: "lights" | "racing" | "finished";
  position?: number;
  fieldSize?: number;
  /** Race length (laps) */
  totalLaps?: number;
  /** The lap counter (telemetry.lapCount): it steps once each time a lap is completed */
  lapCount: number;
  /** The race lap the player is on, 1-based (race status `lap`) */
  raceLap?: number;
  lastLapTimeMs: number | null;
  bestLapTimeMs: number | null;
  lastLapValid?: boolean;
  /** The player's reaction to the lights going out (ms) */
  reactionMs?: number;
  trackLimitStrikes?: number;
  penaltyS?: number;
  /** Tyre tread temperatures FL, FR, RL, RR (°C) and the compound's window */
  tireTempsC?: readonly number[];
  tireWindowC?: readonly [number, number];
  /** Gap to the car ahead (s) and how it moved (s; + = growing), from the race's splits */
  gapAheadS?: number;
  gapAheadChangeS?: number;
  aheadCode?: string;
  gapBehindS?: number;
  gapBehindChangeS?: number;
}

export type EngineerEventKind =
  | "lights_out"
  | "launch"
  | "position_gained"
  | "position_lost"
  | "leading"
  | "lap"
  | "personal_best"
  | "final_lap"
  | "track_limits"
  | "penalty"
  | "tyres_hot"
  | "tyres_cold"
  | "closing_ahead"
  | "pressure_behind"
  | "finished"
  /** An answer to the player's question on the radio (ai/engineer-radio.ts) */
  | "answer";

export interface EngineerCall {
  kind: EngineerEventKind;
  priority: 1 | 2 | 3;
  text: string;
  /** When it was raised (ms, the caller's clock) */
  atMs: number;
}

/** Each kind's priority and the shortest time between two of its calls (ms) */
const KINDS: Record<EngineerEventKind, { priority: 1 | 2 | 3; cooldownMs: number }> = {
  lights_out: { priority: 1, cooldownMs: 0 },
  finished: { priority: 1, cooldownMs: 0 },
  answer: { priority: 1, cooldownMs: 0 },
  penalty: { priority: 1, cooldownMs: 5000 },
  launch: { priority: 2, cooldownMs: 0 },
  position_gained: { priority: 2, cooldownMs: 6000 },
  position_lost: { priority: 2, cooldownMs: 6000 },
  leading: { priority: 2, cooldownMs: 20000 },
  final_lap: { priority: 2, cooldownMs: 0 },
  track_limits: { priority: 2, cooldownMs: 8000 },
  tyres_hot: { priority: 2, cooldownMs: 45000 },
  personal_best: { priority: 3, cooldownMs: 0 },
  lap: { priority: 3, cooldownMs: 0 },
  tyres_cold: { priority: 3, cooldownMs: 60000 },
  closing_ahead: { priority: 3, cooldownMs: 30000 },
  pressure_behind: { priority: 3, cooldownMs: 30000 },
};

const SPEAKS: Record<EngineerDetail, number> = { off: 0, minimal: 1, standard: 2, professional: 3 };
/** A place has to hold this long before it is called (a pass that is undone at once is not one) */
const POSITION_SETTLE_MS = 2500;
/** Tyres outside their window this long before it is called */
const TYRE_SETTLE_MS = 6000;
/** At most this many calls wait; a call that has waited this long is stale and dropped */
const QUEUE_MAX = 3;
const STALE_MS = 6000;

const ordinal = (n: number) => `P${n}`;

/** A lap time as an engineer reads it: "one twenty-three point four", written as "1:23.4" */
export function spokenLap(ms: number): string {
  const tenths = Math.round(ms / 100);
  const m = Math.floor(tenths / 600);
  const s = (tenths % 600) / 10;
  return m > 0 ? `${m}:${s.toFixed(1).padStart(4, "0")}` : `${s.toFixed(1)} seconds`;
}

export class RaceEngineer {
  private prev: EngineerSnapshot | null = null;
  private lastCallAt = new Map<EngineerEventKind, number>();
  private queue: EngineerCall[] = [];
  /** A place seen but not yet called: the place and since when */
  private pendingPlace: { position: number; since: number; from: number } | null = null;
  private reactionCalled = false;
  private tyreOutSince: { hot: number | null; cold: number | null } = { hot: null, cold: null };
  private finalLapCalled = false;
  private finishCalled = false;
  /** For the debug overlay: the last event raised, and the last call made */
  lastEvent: EngineerEventKind | null = null;
  lastSpoken: EngineerCall | null = null;

  reset(): void {
    this.prev = null;
    this.lastCallAt.clear();
    this.queue = [];
    this.pendingPlace = null;
    this.reactionCalled = false;
    this.tyreOutSince = { hot: null, cold: null };
    this.finalLapCalled = false;
    this.finishCalled = false;
    this.lastEvent = null;
    this.lastSpoken = null;
  }

  get pending(): readonly EngineerCall[] {
    return this.queue;
  }

  private raise(kind: EngineerEventKind, text: string, now: number, detail: EngineerDetail): void {
    this.lastEvent = kind;
    const { priority, cooldownMs } = KINDS[kind];
    if (priority > SPEAKS[detail]) return;
    const last = this.lastCallAt.get(kind);
    if (last !== undefined && now - last < cooldownMs) return;
    // a newer call of the same kind replaces one still waiting (a place won and lost again says only the latest)
    this.queue = this.queue.filter((c) => c.kind !== kind && !(isPlace(c.kind) && isPlace(kind)));
    this.lastCallAt.set(kind, now);
    this.queue.push({ kind, priority, text, atMs: now });
    this.queue.sort((a, b) => a.priority - b.priority || a.atMs - b.atMs);
    if (this.queue.length > QUEUE_MAX) this.queue.length = QUEUE_MAX;
  }

  /**
   * One frame. Returns the calls raised (already queued); `next()` hands the voice the next call to say.
   * `now` is any monotonic clock in ms (the session's frame time)
   */
  update(s: EngineerSnapshot, now: number, detail: EngineerDetail): void {
    const p = this.prev;
    this.prev = s;
    if (detail === "off") {
      this.queue = [];
      return;
    }
    if (!s.phase) {
      // Outside a race only the laps speak
      if (p && s.lapCount > p.lapCount && s.lastLapTimeMs !== null) this.lapCall(s, p, now, detail);
      return;
    }
    if (!p || !p.phase) return;

    // The start
    if (p.phase === "lights" && s.phase === "racing") {
      this.reactionCalled = false;
      this.finalLapCalled = false;
      this.finishCalled = false;
      this.raise("lights_out", "Lights out, go go go!", now, detail);
    }
    if (s.phase === "racing" && !this.reactionCalled && s.reactionMs !== undefined && s.reactionMs > 0) {
      this.reactionCalled = true;
      const r = s.reactionMs;
      this.raise("launch", r < 250 ? "Great launch." : r < 500 ? "Good launch." : "Slow off the line, keep at it.", now, detail);
    }

    if (s.phase === "racing" && s.position !== undefined && p.position !== undefined) {
      // A place won or lost, called once it has held
      if (s.position !== p.position) {
        const from = this.pendingPlace?.from ?? p.position;
        this.pendingPlace = { position: s.position, since: now, from };
      }
      const pp = this.pendingPlace;
      if (pp && now - pp.since >= POSITION_SETTLE_MS) {
        this.pendingPlace = null;
        if (pp.position < pp.from) {
          if (pp.position === 1) this.raise("leading", "You're leading the race. Keep it clean.", now, detail);
          else this.raise("position_gained", `Good move. ${ordinal(pp.position)}.`, now, detail);
        } else if (pp.position > pp.from) {
          this.raise("position_lost", `Lost a place. ${ordinal(pp.position)} now.`, now, detail);
        }
      }
    }

    // Laps
    if (s.phase === "racing" && s.lapCount > p.lapCount) {
      this.lapCall(s, p, now, detail);
    }
    if (s.phase === "racing" && s.totalLaps && s.raceLap !== undefined && s.raceLap !== p.raceLap && s.totalLaps > 1) {
      if (!this.finalLapCalled && s.raceLap === s.totalLaps) {
        this.finalLapCalled = true;
        this.raise("final_lap", `Final lap. ${s.position !== undefined ? `You're ${ordinal(s.position)}.` : ""}`.trim(), now, detail);
      }
    }

    // Track limits and penalties
    if ((s.penaltyS ?? 0) > (p.penaltyS ?? 0)) {
      this.raise("penalty", `That's a ${Math.round((s.penaltyS ?? 0) - (p.penaltyS ?? 0))} second penalty for track limits.`, now, detail);
    } else if ((s.trackLimitStrikes ?? 0) > (p.trackLimitStrikes ?? 0)) {
      this.raise("track_limits", "Track limits. Keep it inside the white lines.", now, detail);
    }

    // Tyres out of their window, held a while
    if (s.phase === "racing" && s.tireTempsC && s.tireWindowC && s.tireTempsC.length === 4) {
      const [lo, hi] = s.tireWindowC;
      const hottest = Math.max(...s.tireTempsC);
      const coolest = Math.min(...s.tireTempsC);
      const front = (s.tireTempsC[0] + s.tireTempsC[1]) / 2 > (s.tireTempsC[2] + s.tireTempsC[3]) / 2;
      this.tyreOutSince.hot = hottest > hi + 8 ? (this.tyreOutSince.hot ?? now) : null;
      this.tyreOutSince.cold = s.lapCount >= 1 && coolest < lo - 10 ? (this.tyreOutSince.cold ?? now) : null;
      if (this.tyreOutSince.hot !== null && now - this.tyreOutSince.hot > TYRE_SETTLE_MS) {
        this.tyreOutSince.hot = null;
        this.raise("tyres_hot", `${front ? "Fronts" : "Rears"} are running hot. Manage the slides.`, now, detail);
      }
      if (this.tyreOutSince.cold !== null && now - this.tyreOutSince.cold > TYRE_SETTLE_MS) {
        this.tyreOutSince.cold = null;
        this.raise("tyres_cold", "Tyres are cold. Push to get some temperature in.", now, detail);
      }
    }

    // Gaps, from the race's splits
    if (s.phase === "racing" && s.gapAheadS !== undefined && s.gapAheadChangeS !== undefined) {
      if (s.gapAheadS < 1.2 && s.gapAheadS > 0.3 && s.gapAheadChangeS < -0.15) {
        this.raise("closing_ahead", `${s.gapAheadS.toFixed(1)} to ${s.aheadCode ?? "the car ahead"}. You're closing.`, now, detail);
      }
    }
    if (s.phase === "racing" && s.gapBehindS !== undefined && s.gapBehindChangeS !== undefined) {
      if (s.gapBehindS < 0.8 && s.gapBehindChangeS < -0.15) this.raise("pressure_behind", "Car behind is within a second. Defend.", now, detail);
    }

    // The flag
    if (!this.finishCalled && p.phase === "racing" && s.phase === "finished") {
      this.finishCalled = true;
      const pos = s.position;
      const text =
        pos === 1 ? "Chequered flag. You've won it! Brilliant drive." : pos !== undefined ? `Chequered flag. You finish ${ordinal(pos)}. Good job.` : "Chequered flag.";
      this.raise("finished", text, now, detail);
    }
  }

  private lapCall(s: EngineerSnapshot, p: EngineerSnapshot, now: number, detail: EngineerDetail): void {
    if (s.lastLapTimeMs === null) return;
    const pb = s.lastLapValid !== false && s.bestLapTimeMs !== null && s.bestLapTimeMs === s.lastLapTimeMs && p.bestLapTimeMs !== s.bestLapTimeMs;
    if (pb && p.bestLapTimeMs !== null) this.raise("personal_best", `Personal best. ${spokenLap(s.lastLapTimeMs)}.`, now, detail);
    else if (s.lastLapValid === false) this.raise("lap", "That lap's deleted, track limits.", now, detail);
    else this.raise("lap", `${spokenLap(s.lastLapTimeMs)}.${s.position !== undefined ? ` ${ordinal(s.position)}.` : ""}`, now, detail);
  }

  /** An answer to the player's question: said next, whatever the detail setting (they asked) */
  answer(text: string, now: number): void {
    this.lastEvent = "answer";
    this.queue = this.queue.filter((c) => c.kind !== "answer");
    this.queue.unshift({ kind: "answer", priority: 1, text, atMs: now });
  }

  /** The next call to say, or null. A call that waited too long is dropped */
  next(now: number): EngineerCall | null {
    this.queue = this.queue.filter((c) => now - c.atMs < STALE_MS || c.priority === 1);
    const call = this.queue.shift() ?? null;
    if (call) this.lastSpoken = call;
    return call;
  }

  /** Whether a call waiting should cut in on one being said at this priority */
  preempts(speakingPriority: number): boolean {
    return this.queue.length > 0 && this.queue[0].priority === 1 && speakingPriority > 1;
  }
}

const isPlace = (k: EngineerEventKind) => k === "position_gained" || k === "position_lost" || k === "leading";

/**
 * The engineer's voice: the browser's speech synthesis, an English voice, a little quick as on a radio. Speaks one
 * call at a time; a critical call cuts in. Silent (and harmless) where the browser has no speech synthesis
 */
export class EngineerVoice {
  /** Every call as it is said (the radio caption: nothing the engineer says is heard only) */
  onSay: ((call: EngineerCall) => void) | null = null;
  private speaking: EngineerCall | null = null;
  private voice: SpeechSynthesisVoice | null = null;
  private readonly synth: SpeechSynthesis | null = typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null;

  get available(): boolean {
    return this.synth !== null;
  }

  private pickVoice(): SpeechSynthesisVoice | null {
    if (this.voice || !this.synth) return this.voice;
    const voices = this.synth.getVoices();
    this.voice =
      voices.find((v) => /en-GB/i.test(v.lang) && /male|george|ryan|daniel/i.test(v.name)) ??
      voices.find((v) => /en-GB/i.test(v.lang)) ??
      voices.find((v) => /^en/i.test(v.lang)) ??
      null;
    return this.voice;
  }

  /** One frame: say the engineer's next call when free, or cut in for a critical one. `volume` 0..1 (0: silent) */
  pump(engineer: RaceEngineer, now: number, volume: number): void {
    if (!this.synth) {
      // no voice in this browser: the calls still show as captions
      const call = engineer.next(now);
      if (call) this.onSay?.(call);
      return;
    }
    if (this.speaking && engineer.preempts(this.speaking.priority)) this.stop();
    if (this.speaking || this.synth.speaking || this.synth.pending) return;
    const call = engineer.next(now);
    if (!call) return;
    this.onSay?.(call);
    if (volume <= 0) return;
    const u = new SpeechSynthesisUtterance(call.text);
    const voice = this.pickVoice();
    if (voice) u.voice = voice;
    u.lang = voice?.lang ?? "en-GB";
    u.rate = 1.12;
    u.volume = Math.max(0, Math.min(1, volume));
    this.speaking = call;
    u.onend = u.onerror = () => {
      if (this.speaking === call) this.speaking = null;
    };
    this.synth.speak(u);
  }

  /** Cuts the call being said, if any (only the engineer's own: a frame with nothing to cut touches nothing) */
  stop(): void {
    if (!this.speaking) return;
    this.speaking = null;
    this.synth?.cancel();
  }
}
