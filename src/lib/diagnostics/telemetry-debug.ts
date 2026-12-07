import type { CarTelemetry } from "@/types/f1";
import type { RaceEngineer } from "@/lib/sim/race-engineer";

/**
 * Overline's developer overlay, `?debug=telemetry`: the raw physics beside the values the HUD and the wheel's screen
 * draw (the one telemetry commit they all read), the race's state and clocks, the commit's number and age, and the
 * race engineer's last event, queue and voice. Drawn 5 times a second into a fixed corner; nothing of it exists
 * without the flag, so it costs ordinary players nothing.
 */
export interface TelemetryDebugFrame {
  frame: number;
  rawSpeedKmh: number;
  tel: CarTelemetry;
  commit: { seq: number; atMs: number; last: CarTelemetry | null };
  engineer: RaceEngineer;
  engineerVoice: boolean;
  radio: { provider: string; model: string; busy: boolean; lastQuestion: string; lastSource: string; lastError: string; lastMs: number };
}

const fmt = (ms: number | null | undefined) =>
  ms === null || ms === undefined || !Number.isFinite(ms) ? "—" : `${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(3).padStart(6, "0")}`;

export class TelemetryDebugOverlay {
  private lastDraw = 0;
  private constructor(private readonly el: HTMLPreElement) {}

  static fromUrl(): TelemetryDebugOverlay | null {
    if (typeof window === "undefined") return null;
    if (new URLSearchParams(window.location.search).get("debug") !== "telemetry") return null;
    const el = document.createElement("pre");
    el.setAttribute("data-debug", "telemetry");
    Object.assign(el.style, {
      position: "fixed", right: "8px", bottom: "120px", zIndex: "9999", margin: "0", padding: "8px 10px",
      font: "11px/1.35 ui-monospace, monospace", color: "#d7ffd0", background: "rgba(0,0,0,0.78)",
      border: "1px solid #ccff00", borderRadius: "4px", pointerEvents: "none", whiteSpace: "pre",
    });
    document.body.appendChild(el);
    return new TelemetryDebugOverlay(el);
  }

  update(nowMs: number, f: TelemetryDebugFrame): void {
    if (nowMs - this.lastDraw < 200) return;
    this.lastDraw = nowMs;
    const t = f.tel;
    const shown = f.commit.last;
    const race = t.race;
    const age = f.commit.atMs ? performance.now() - f.commit.atMs : NaN;
    const diff = (a: number, b: number | undefined) => (b === undefined ? "" : Math.abs(a - b) > 1.5 ? "  ≠ !" : "  =");
    const e = f.engineer;
    this.el.textContent = [
      "VEHICLE      this frame / HUD commit",
      `speed km/h   ${t.speedKmh.toFixed(1).padStart(6)} / ${shown?.speedKmh.toFixed(1) ?? "—"}${diff(t.speedKmh, shown?.speedKmh)}  (vx ${f.rawSpeedKmh.toFixed(1)})`,
      `gear         ${String(t.gear).padStart(6)} / ${shown?.gear ?? "—"}`,
      `rpm          ${Math.round(t.rpm).toString().padStart(6)} / ${shown ? Math.round(shown.rpm) : "—"}`,
      `thr/brk/str  ${t.throttle.toFixed(2)} ${t.brake.toFixed(2)} ${t.steering.toFixed(2)}`,
      "RACE",
      `phase ${race?.phase ?? "(no race)"}  lights ${race?.lightsOn ?? "—"}  P${race?.position ?? "—"}/${race?.fieldSize ?? "—"}`,
      `lap ${race?.lap ?? "—"}/${race?.totalLaps ?? "—"} (counter ${t.lapCount})  cur ${fmt(t.currentLapTimeMs)}  last ${fmt(t.lastLapTimeMs)}  best ${fmt(t.bestLapTimeMs)}`,
      `reaction ${t.startReactionMs ?? "—"} ms  limits ${t.trackLimits?.totalStrikes ?? "—"}  pen ${t.trackLimits?.penaltyS ?? 0}s`,
      "SYNC",
      `frame ${f.frame}  commit #${f.commit.seq}  age ${Number.isFinite(age) ? age.toFixed(0) : "—"} ms${age > 250 ? " STALE" : ""}  run ${String(t.runId ?? "—")}`,
      "ENGINEER",
      `voice ${f.engineerVoice ? "speech synthesis" : "unavailable"}  event ${e.lastEvent ?? "—"}`,
      `last "${e.lastSpoken?.text ?? "—"}" (P${e.lastSpoken?.priority ?? "-"})`,
      `queue ${e.pending.map((c) => `${c.kind}:P${c.priority}`).join(", ") || "empty"}`,
      "RADIO AI",
      `${f.radio.provider === "off" ? "off (game answers)" : `${f.radio.provider} ${f.radio.model}`}${f.radio.busy ? "  asking…" : ""}`,
      `last "${f.radio.lastQuestion || "—"}" → ${f.radio.lastSource || "—"} ${f.radio.lastMs ? `${f.radio.lastMs} ms` : ""}${f.radio.lastError ? `  AI: ${f.radio.lastError}` : ""}`,
    ].join("\n");
  }
}
