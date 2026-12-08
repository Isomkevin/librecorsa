#!/usr/bin/env python3
"""
Overline: checks a synthesised engine bank (scripts/audio/synth_f1_2025_bank.py) is what the game needs it to be.
For every engine loop in its manifest: the file decodes, loops without a click at the seam, repeats at exactly one
engine cycle (720 degrees at the anchor's rpm, so it stays in pitch as the game crossfades and pitches it), carries its
firing order where the engine fires (cylinders / 2 per revolution), and gets louder with rpm; and every file the
manifest names is there.

  python3 scripts/audio/check_bank.py public/cars/overline-f1/audio --cylinders 6
  python3 scripts/audio/check_bank.py public/cars/overline-v8/audio --cylinders 8
"""
import argparse
import json
import subprocess
import sys
from pathlib import Path

import numpy as np

ap = argparse.ArgumentParser()
ap.add_argument("bank", type=Path)
ap.add_argument("--cylinders", type=int, required=True)
ap.add_argument("--ffmpeg", default="ffmpeg")
args = ap.parse_args()
man = json.loads((args.bank / "manifest.json").read_text())
rate = man["sampleRate"]
failed = 0


def check(name, ok, detail=""):
    global failed
    failed += 0 if ok else 1
    print(f"  {'ok  ' if ok else 'FAIL'} {name}{f'  ({detail})' if detail else ''}")


def decode(path):
    raw = subprocess.run([args.ffmpeg, "-v", "quiet", "-i", str(path), "-f", "f32le", "-ac", "1", "-ar", str(rate), "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32).astype(np.float64)


files = [e["file"] for v in man["engine"].values() for e in v] + [t["file"] for t in man.get("turbo", [])] + [o["file"] for o in man.get("oneshots", [])]
missing = [f for f in files if not (args.bank / f).exists()]
check(f"every file the manifest names is there ({len(files)})", not missing, ", ".join(missing))

for view, loops in man["engine"].items():
    for layer in ("on", "off"):
        entries = sorted((e for e in loops if e["layer"] == layer), key=lambda e: e["rpm"])
        levels = []
        for e in entries:
            x = decode(args.bank / e["file"])
            rpm = e["rpm"]
            cyc = rate * 120.0 / rpm
            lag = int(round(cyc))
            # one engine cycle later the sound repeats (the loop's period), and its seam joins without a step
            a, b = x[:-lag], x[lag:]
            corr = float(np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b) + 1e-12))
            seam = abs(x[-1] - x[0]) / (np.sqrt(np.mean(x * x)) + 1e-12)
            # the firing order: the strongest line near the firing frequency is on it
            spec = np.abs(np.fft.rfft(x * np.hanning(len(x))))
            freqs = np.fft.rfftfreq(len(x), 1 / rate)
            fire = rpm / 60.0 * args.cylinders / 2
            band = (freqs > fire * 0.8) & (freqs < fire * 1.2)
            peak = freqs[band][np.argmax(spec[band])]
            levels.append(np.sqrt(np.mean(x * x)))
            # on the overrun cylinders cut at random cycle to cycle (the burble), so a cycle repeats less closely
            ok = corr > (0.5 if layer == "on" else 0.2) and seam < 0.6 and abs(peak - fire) < max(3.0, fire * 0.02)
            check(f"{e['file']}: repeats each cycle, clean seam, fires at {fire:.0f} Hz", ok, f"corr {corr:.2f}, seam {seam:.2f}, peak {peak:.1f} Hz")
        check(f"{view}/{layer} gets louder with rpm", all(b >= a * 0.97 for a, b in zip(levels, levels[1:])), " ".join(f"{v:.3f}" for v in levels))

print(f"{args.bank}: {'all checks passed' if not failed else f'{failed} failed'}")
sys.exit(1 if failed else 0)
