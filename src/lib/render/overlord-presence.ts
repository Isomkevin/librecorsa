/**
 * The Overlord in a trial it set: its omens and its voice.
 *
 *  - **Omen beacons**: at every corner it marked (the player's weakest kind, overlord.ts `markedCorners`), a pillar of
 *    crimson light stands on the outside of the corner with a ring on the ground, pulsing slowly. The player can see
 *    where the Overlord is watching before they reach it.
 *  - **The sigil**: while the trial runs, its mark sits at the top of the screen (its mood beside it), so the player
 *    always knows the race is the Overlord's.
 *  - **Its voice**: at the moments it cares about (the start, its weather, a marked corner on the first laps, the
 *    nemesis or the player's own clone close, the last lap, the verdict) it speaks, captioned in its own banner, in
 *    a slow, low voice of its own. It waits for the race engineer to finish rather than talk over him.
 *
 * It reads the race; it never changes it. Everything it shows is cosmetic and goes when the trial ends.
 */
import * as THREE from "three";
import type { BuiltTrackData } from "@/lib/track-data";
import type { RaceStandingEntry } from "@/types/f1";
import type { OverlordPlan } from "@/lib/ai/overlord/overlord";
import type { RaceRecorded } from "@/lib/ai/overlord/overlord-memory";
import { moodOf, omenLine, type OmenMoment } from "@/lib/ai/overlord/overlord-persona";

const SIGIL = "◬";
const CRIMSON = 0xff2b4f;

export interface OverlordSnapshot {
  phase?: "lights" | "racing" | "finished";
  raceLap?: number;
  totalLaps?: number;
  /** The player's position on the lap (m) */
  sMeters: number;
  standings?: readonly RaceStandingEntry[];
}

class OverlordVoice {
  private readonly synth: SpeechSynthesis | null = typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null;
  private voice: SpeechSynthesisVoice | null = null;
  private queue: string[] = [];
  private speaking = false;

  private pickVoice(): SpeechSynthesisVoice | null {
    if (!this.synth) return null;
    if (this.voice) return this.voice;
    const vs = this.synth.getVoices().filter((v) => v.lang.toLowerCase().startsWith("en"));
    // A low, measured English voice where one is installed; else any English one
    const prefer = [/daniel/i, /george/i, /uk english male/i, /arthur/i, /male/i, /en-gb/i];
    for (const re of prefer) {
      const v = vs.find((x) => re.test(x.name) || re.test(x.lang));
      if (v) return (this.voice = v);
    }
    return (this.voice = vs[0] ?? null);
  }

  say(text: string): void {
    this.queue.push(text);
    if (this.queue.length > 3) this.queue.shift();
  }

  /** One frame: speak the next line once nobody else is speaking. `volume` 0 is silent (captions still show) */
  pump(volume: number): void {
    if (!this.synth || this.speaking || !this.queue.length) return;
    if (this.synth.speaking || this.synth.pending) return;
    const text = this.queue.shift()!;
    if (volume <= 0) return;
    const u = new SpeechSynthesisUtterance(text);
    const v = this.pickVoice();
    if (v) u.voice = v;
    u.pitch = 0.55;
    u.rate = 0.88;
    u.volume = Math.max(0, Math.min(1, volume));
    this.speaking = true;
    u.onend = u.onerror = () => {
      this.speaking = false;
    };
    try {
      this.synth.speak(u);
    } catch {
      this.speaking = false;
    }
  }

  stop(): void {
    this.queue = [];
    if (this.speaking) this.synth?.cancel();
    this.speaking = false;
  }
}

class OverlordUi {
  private readonly root: HTMLDivElement;
  private readonly banner: HTMLDivElement;
  private readonly text: HTMLDivElement;
  private readonly mark: HTMLDivElement;
  private hideAt = 0;

  constructor(container: HTMLElement) {
    this.root = document.createElement("div");
    this.root.setAttribute("data-overlord", "");
    Object.assign(this.root.style, {
      position: "absolute",
      top: "clamp(96px, 13vh, 124px)", // below the rear-view mirror
      left: "50%",
      transform: "translateX(-50%)",
      display: "none",
      flexDirection: "column",
      alignItems: "center",
      gap: "8px",
      pointerEvents: "none",
      zIndex: "30",
      fontFamily: "var(--font-chakra, system-ui), system-ui, sans-serif",
    } satisfies Partial<CSSStyleDeclaration>);
    this.mark = document.createElement("div");
    Object.assign(this.mark.style, {
      color: "#ff2b4f",
      fontSize: "13px",
      letterSpacing: "0.22em",
      textTransform: "uppercase",
      textShadow: "0 0 12px rgba(255,43,79,0.7)",
      animation: "overlord-pulse 3.2s ease-in-out infinite",
    } satisfies Partial<CSSStyleDeclaration>);
    this.banner = document.createElement("div");
    Object.assign(this.banner.style, {
      display: "none",
      maxWidth: "min(720px, 86vw)",
      padding: "10px 18px 11px",
      background: "linear-gradient(180deg, rgba(28,6,14,0.92), rgba(12,3,8,0.88))",
      border: "1px solid rgba(255,43,79,0.55)",
      borderRadius: "10px",
      boxShadow: "0 0 28px rgba(255,43,79,0.28)",
      color: "#ffe9ee",
      fontSize: "16px",
      lineHeight: "1.35",
      textAlign: "center",
    } satisfies Partial<CSSStyleDeclaration>);
    const who = document.createElement("span");
    who.textContent = `${SIGIL} THE OVERLORD  `;
    Object.assign(who.style, { color: "#ff2b4f", fontWeight: "700", letterSpacing: "0.12em", fontSize: "12px" } satisfies Partial<CSSStyleDeclaration>);
    this.text = document.createElement("div");
    this.banner.append(who, this.text);
    this.root.append(this.mark, this.banner);
    if (!document.getElementById("overlord-style")) {
      const st = document.createElement("style");
      st.id = "overlord-style";
      st.textContent = "@keyframes overlord-pulse{0%,100%{opacity:.55}50%{opacity:1}}";
      document.head.append(st);
    }
    container.append(this.root);
  }

  show(markText: string): void {
    this.mark.textContent = markText;
    this.root.style.display = "flex";
  }

  say(text: string, now: number): void {
    this.text.textContent = text;
    this.banner.style.display = "block";
    this.hideAt = now + Math.max(4500, text.length * 70);
  }

  tick(now: number): void {
    if (this.hideAt && now > this.hideAt) {
      this.banner.style.display = "none";
      this.hideAt = 0;
    }
  }

  hide(): void {
    this.root.style.display = "none";
    this.banner.style.display = "none";
  }

  dispose(): void {
    this.root.remove();
  }
}

/** Pillars of crimson light at the marked corners */
function buildBeacons(track: BuiltTrackData, plan: OverlordPlan): { group: THREE.Group; materials: THREE.Material[] } {
  const group = new THREE.Group();
  group.name = "overlord-omens";
  const materials: THREE.Material[] = [];
  const beamGeo = new THREE.CylinderGeometry(0.45, 0.9, 46, 10, 1, true);
  beamGeo.translate(0, 23, 0);
  const ringGeo = new THREE.RingGeometry(2.2, 3.1, 40);
  ringGeo.rotateX(-Math.PI / 2);
  for (const m of plan.marked) {
    const smp = track.getSampleAtDistance(m.apexM);
    // on the outside of the corner: left of a right-hander, right of a left-hander
    const side = smp.curvature > 0 ? -1 : 1;
    const at = smp.position.clone().addScaledVector(smp.binormal, side * (smp.width / 2 + 5));
    const beamMat = new THREE.MeshBasicMaterial({ color: CRIMSON, transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const ringMat = new THREE.MeshBasicMaterial({ color: CRIMSON, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const beam = new THREE.Mesh(beamGeo, beamMat);
    const ring = new THREE.Mesh(ringGeo, ringMat);
    beam.position.copy(at);
    ring.position.copy(at).add(new THREE.Vector3(0, 0.08, 0));
    beam.renderOrder = ring.renderOrder = 5;
    group.add(beam, ring);
    materials.push(beamMat, ringMat);
  }
  return { group, materials };
}

export class OverlordPresence {
  private ui: OverlordUi | null;
  private readonly voice = new OverlordVoice();
  private plan: OverlordPlan | null = null;
  private beacons: { group: THREE.Group; materials: THREE.Material[] } | null = null;
  private said = new Set<string>();
  private markedSeen = new Map<string, number>();
  private wasBehindClone: boolean | null = null;
  private seed = 0;

  constructor(
    container: HTMLElement | null,
    private readonly scene: THREE.Object3D
  ) {
    this.ui = container && typeof document !== "undefined" ? new OverlordUi(container) : null;
  }

  get active(): boolean {
    return this.plan !== null;
  }

  /** A trial of its begins on this circuit */
  begin(plan: OverlordPlan, track: BuiltTrackData, wrath: number): void {
    this.end();
    this.plan = plan;
    this.seed = Math.floor(Math.random() * 1000);
    this.said.clear();
    this.markedSeen.clear();
    this.wasBehindClone = null;
    if (plan.marked.length) {
      this.beacons = buildBeacons(track, plan);
      this.scene.add(this.beacons.group);
    }
    this.ui?.show(`${SIGIL} The Overlord's trial · ${moodOf(wrath)}`);
  }

  private speak(key: string, moment: OmenMoment, now: number): void {
    if (!this.plan || this.said.has(key)) return;
    this.said.add(key);
    const line = omenLine(moment, this.plan, this.seed + this.said.size);
    if (!line) return;
    this.ui?.say(line, now);
    this.voice.say(line);
  }

  /** One frame of the trial. `volume` 0..1 for its voice */
  update(s: OverlordSnapshot, now: number, volume: number): void {
    const plan = this.plan;
    if (!plan) return;
    this.ui?.tick(now);
    // the omens breathe
    if (this.beacons) {
      const k = 0.5 + 0.5 * Math.sin(now / 900);
      this.beacons.materials.forEach((m, i) => ((m as THREE.MeshBasicMaterial).opacity = (i % 2 ? 0.35 : 0.18) + k * (i % 2 ? 0.35 : 0.2)));
    }
    if (s.phase === "racing") {
      this.speak("start", { kind: "start" }, now);
      if (plan.conditions.weather !== "clear" || plan.wrath >= 2) this.speak("weather", { kind: "weather" }, now);
      // a marked corner, on the first two laps: said as the car comes within 150 m of its apex
      if ((s.raceLap ?? 1) <= 2) {
        for (const m of plan.marked) {
          const d = m.apexM - s.sMeters;
          if (d > 0 && d < 150 && !this.markedSeen.has(m.label) && this.markedSeen.size < 3 && this.said.size < 8) {
            this.markedSeen.set(m.label, now);
            this.speak(`marked:${m.label}`, { kind: "marked", label: m.label }, now);
            break;
          }
        }
      }
      if (s.totalLaps && s.raceLap === s.totalLaps) this.speak("final", { kind: "finalLap" }, now);
      const st = s.standings ?? [];
      const me = st.find((x) => x.isPlayer);
      if (me) {
        const gap = (x: RaceStandingEntry) => (x.lap === me.lap ? Math.abs(x.gapToLeaderS - me.gapToLeaderS) : Infinity);
        const nem = plan.nemesis ? st.find((x) => x.driverCode === plan.nemesis) : undefined;
        if (nem && gap(nem) < 1) this.speak("nemesis", { kind: "nemesisClose", name: nem.name ?? nem.driverCode }, now);
        const clone = st.find((x) => x.driverCode === "CLN");
        if (clone) {
          if (gap(clone) < 1) this.speak("clone", { kind: "cloneClose" }, now);
          const behind = st.indexOf(me) > st.indexOf(clone);
          if (this.wasBehindClone === true && !behind) this.speak("passedClone", { kind: "passedClone" }, now);
          this.wasBehindClone = behind;
        }
      }
    }
    this.voice.pump(volume);
  }

  /** The trial is over: its verdict, then its omens go */
  verdict(recorded: RaceRecorded, now: number): void {
    if (!this.plan || !recorded.plan) return;
    this.said.delete("verdict");
    this.speak("verdict", { kind: "verdict", recorded }, now);
    this.clearBeacons();
  }

  /** Keep speaking (the verdict) after the race without the rest of a frame */
  pumpVoice(now: number, volume: number): void {
    this.ui?.tick(now);
    this.voice.pump(volume);
  }

  private clearBeacons(): void {
    if (!this.beacons) return;
    this.scene.remove(this.beacons.group);
    this.beacons.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.beacons.materials.forEach((m) => m.dispose());
    this.beacons = null;
  }

  end(): void {
    this.clearBeacons();
    this.voice.stop();
    this.ui?.hide();
    this.plan = null;
  }

  dispose(): void {
    this.end();
    this.ui?.dispose();
    this.ui = null;
  }
}
