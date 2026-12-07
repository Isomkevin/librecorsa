# Overline

**An AI-driven racing simulator that runs in your browser.** A Dungeon & Games project.

Overline is built on [LibreCorsa](https://github.com/librecorsa/librecorsa) by Alp Yalay: it runs LibreCorsa's 500 Hz
vehicle physics, AI field, multiplayer and HUDs, and adds AI of its own on top. It is a renamed fork, not made, approved
or sponsored by LibreCorsa's author; see [TRADEMARK.md](TRADEMARK.md) for why it carries its own name and logo.

## What Overline adds

- **Generated circuits.** A track generator ([`src/lib/trackgen`](src/lib/trackgen)) builds complete, drivable
  circuits from a short spec: length, width, corner count, character (balanced, technical, fast, flowing), direction
  and elevation. The same spec always builds the same circuit. Every generated circuit gets a racing line, a reference
  speed profile, kerbs, walls that tuck in wherever two stretches pass close, sectors, checkpoints, a 20-car grid and
  TV cameras, and is proven drivable by full-physics AI races before it is listed.
- Coming next, in this order: the **AI Overlord** (an AI race director that shapes each session and orders new
  circuits from the generator), AI that runs on any PC with optional WebGPU and local-model upgrades, **ghost-clone
  rivals** learned from recorded laps, and reinforcement-learning training on the deterministic headless simulator.

## Run it

```sh
npm ci
npm run dev            # http://localhost:3000
```

The generated circuits are in the repository and listed in every build. `npm run dev` also offers LibreCorsa's own
RISE Motordrome and its LC26 and LC25 prototypes, which the dev server fetches from librecorsa.org; those are
LibreCorsa's content, for local development only.

## Generate circuits

```sh
npm run tracks:generate -- --seed dunes
npm run tracks:generate -- --seed dunes --character technical --length 4200 --corners 14 --elevation 20
npm run tracks:generate -- --seed season1 --count 8 --random
npm run tracks:generate -- --list
npm run tracks:generate -- --remove gen_0abc123
```

Each circuit is written to `public/tracks/<id>/` and listed in `src/lib/trackgen/generated-index.json`. Generated
circuits are dedicated to the public domain (CC0 1.0).

Prove them drivable:

```sh
npm run tracks:verify                                   # structure, determinism, GT3 AI races on every circuit
npm run tracks:verify -- --cars amg-gt3,f12026-car      # more classes of car
npm run tracks:verify -- --no-race                      # structure and determinism only
```

A headless AI race on any circuit:

```sh
npm run race:headless -- --track gen_04zkdax --car amg-gt3 --laps 5 --cars 8 --seed 1
```

The same seed replays the same race, exactly.

## Credits

Overline stands on LibreCorsa and on everyone who built it. The full credits for code, physics references, models,
sounds and fonts are in [CREDITS.md](CREDITS.md) and in the game's own credits.

LibreCorsa's code contributors: thank you to [**adamikoo**](https://github.com/adamikoo) for the Grand Prix HUD layout, the live HUD layout editor and start reaction timer, frame-loop scratches and Windows ARM GPU detection, live multiplayer livery sync, the voice spotter, lap telemetry analysis, Driver Profile 2.0 career totals, and HUD radar/panel visibility toggles ([#162](https://github.com/librecorsa/librecorsa/pull/162), [#182](https://github.com/librecorsa/librecorsa/pull/182), [#192](https://github.com/librecorsa/librecorsa/pull/192), [#193](https://github.com/librecorsa/librecorsa/pull/193), [#198](https://github.com/librecorsa/librecorsa/pull/198), [#200](https://github.com/librecorsa/librecorsa/pull/200), [#201](https://github.com/librecorsa/librecorsa/pull/201), [#202](https://github.com/librecorsa/librecorsa/pull/202)), [**dardalo-si**](https://github.com/dardalo-si) for the tyre gas law fix ([#17](https://github.com/librecorsa/librecorsa/pull/17)), [**hskl18**](https://github.com/hskl18) for Controls guide screenshots ([#205](https://github.com/librecorsa/librecorsa/pull/205)), and [**Ravi Giri**](https://github.com/Ravigiri2022) for the parallel verify runner ([#130](https://github.com/librecorsa/librecorsa/pull/130)).

## Licence

Code: [AGPL-3.0-or-later](LICENSE), as LibreCorsa's (code released by LibreCorsa before 15 November 2026 was MIT).
Anyone who runs a changed Overline for others over a network must offer them its source. Third-party assets keep their
own licences; see [CREDITS.md](CREDITS.md) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

LibreCorsa's own README, which documents the engine in depth, is kept at
[docs/UPSTREAM-README.md](docs/UPSTREAM-README.md).
