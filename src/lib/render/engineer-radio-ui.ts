/**
 * Overline: the race engineer's radio on screen, drawn into the page beside the game's canvas (no React, nothing per
 * frame): a caption for every call the engineer makes, so nothing is only heard, and the push-to-talk box the radio
 * key opens to ask a question, typed or (where the browser offers speech recognition and the player turned it on)
 * spoken.
 */
import type { EngineerCall } from "@/lib/sim/race-engineer";

type Recognition = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
};

const recognitionCtor = (): (new () => Recognition) | null => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

const CAPTION_MS = 6000;

export class EngineerRadioUi {
  private readonly caption: HTMLDivElement;
  private readonly box: HTMLFormElement;
  private readonly input: HTMLInputElement;
  private readonly status: HTMLSpanElement;
  private captionTimer = 0;
  private recognition: Recognition | null = null;
  private onAsk: ((q: string) => void) | null = null;

  constructor(private readonly host: HTMLElement) {
    const accent = "#ccff00";
    this.caption = document.createElement("div");
    Object.assign(this.caption.style, {
      position: "absolute", left: "50%", top: "17%", transform: "translateX(-50%)", zIndex: "40", maxWidth: "min(620px, 80vw)",
      padding: "7px 14px", borderRadius: "6px", background: "rgba(8,10,14,0.82)", borderLeft: `3px solid ${accent}`,
      color: "#f4f6f8", font: "600 14px/1.35 system-ui, sans-serif", pointerEvents: "none", opacity: "0", transition: "opacity 200ms",
    });
    this.caption.setAttribute("role", "status");
    this.caption.setAttribute("aria-live", "polite");
    this.box = document.createElement("form");
    Object.assign(this.box.style, {
      position: "absolute", left: "50%", top: "24%", transform: "translateX(-50%)", zIndex: "41", display: "none", gap: "8px",
      alignItems: "center", padding: "8px 10px", borderRadius: "8px", background: "rgba(8,10,14,0.9)", border: `1px solid ${accent}`,
      font: "600 13px system-ui, sans-serif", color: accent,
    });
    const label = document.createElement("span");
    label.textContent = "RADIO";
    this.input = document.createElement("input");
    this.input.type = "text";
    this.input.placeholder = "Ask your engineer… (Enter to send, Esc to close)";
    Object.assign(this.input.style, {
      width: "min(420px, 60vw)", background: "transparent", border: "none", outline: "none", color: "#f4f6f8", font: "500 14px system-ui, sans-serif",
    });
    this.status = document.createElement("span");
    Object.assign(this.status.style, { color: "#7d8794", fontWeight: "500" });
    this.box.append(label, this.input, this.status);
    this.box.addEventListener("submit", (e) => {
      e.preventDefault();
      this.send(this.input.value);
    });
    this.input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      }
    });
    host.append(this.caption, this.box);
  }

  /** Shows a call as the caption, the engineer's or an answer */
  say(call: EngineerCall, source?: string): void {
    this.caption.textContent = `ENGINEER${source ? ` · ${source}` : ""}: ${call.text}`;
    this.caption.style.opacity = "1";
    window.clearTimeout(this.captionTimer);
    this.captionTimer = window.setTimeout(() => (this.caption.style.opacity = "0"), CAPTION_MS);
  }

  get isOpen(): boolean {
    return this.box.style.display !== "none";
  }

  /** The radio key: opens the box (listening too, when `voice`), or sends what is in it */
  toggle(onAsk: (q: string) => void, voice: boolean): void {
    if (this.isOpen) {
      if (this.input.value.trim()) this.send(this.input.value);
      else this.close();
      return;
    }
    this.onAsk = onAsk;
    this.input.value = "";
    this.status.textContent = "";
    this.box.style.display = "flex";
    // the key's own character is not typed into the box
    window.setTimeout(() => this.input.focus(), 0);
    const Ctor = voice ? recognitionCtor() : null;
    if (Ctor) {
      try {
        const r = new Ctor();
        r.lang = "en-GB";
        r.interimResults = false;
        r.maxAlternatives = 1;
        r.onresult = (e) => {
          const text = e.results[0]?.[0]?.transcript ?? "";
          if (text.trim()) this.send(text);
        };
        r.onerror = (e) => (this.status.textContent = e.error === "no-speech" ? "" : `mic: ${e.error}`);
        r.onend = () => {
          if (this.recognition === r) this.recognition = null;
          if (this.isOpen && this.status.textContent === "listening…") this.status.textContent = "";
        };
        r.start();
        this.recognition = r;
        this.status.textContent = "listening…";
      } catch {
        this.status.textContent = "";
      }
    }
  }

  /** While an answer is on its way */
  thinking(on: boolean): void {
    this.caption.textContent = on ? "ENGINEER: …" : this.caption.textContent;
    if (on) {
      this.caption.style.opacity = "1";
      window.clearTimeout(this.captionTimer);
    }
  }

  private send(text: string): void {
    const q = text.trim();
    this.close();
    if (q) this.onAsk?.(q);
  }

  close(): void {
    this.box.style.display = "none";
    this.recognition?.abort();
    this.recognition = null;
    this.input.blur();
  }

  dispose(): void {
    this.close();
    window.clearTimeout(this.captionTimer);
    this.caption.remove();
    this.box.remove();
  }
}
