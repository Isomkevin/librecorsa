# Overline

**An AI-driven racing simulator that runs in your browser.** A small R&D project of Dungeon & Games (D&G), LESOM Dynamics
Venture Studio's umbrella project for AI in games, exploring AI in games and world models: read the [vision](docs/VISION.md) for what Overline is for (and [DEPLOY.md](docs/DEPLOY.md) to put it online), how it is meant to sustain itself,
and where the open code ends and paid services begin.

Overline is built on [LibreCorsa](https://github.com/librecorsa/librecorsa) by Alp Yalay: it runs LibreCorsa's 500 Hz
vehicle physics, AI field, multiplayer and HUDs, and adds AI of its own on top. It is a renamed fork, not made, approved
or sponsored by LibreCorsa's author; see [TRADEMARK.md](TRADEMARK.md) for why it carries its own name and logo.

## What Overline adds

- **Generated circuits.** A track generator ([`src/lib/trackgen`](src/lib/trackgen)) builds complete, drivable
  circuits from a short spec: length, width, corner count, character (balanced, technical, fast, flowing), direction
  and elevation. The same spec always builds the same circuit. Every generated circuit gets a racing line, a reference
  speed profile, kerbs, walls that tuck in wherever two stretches pass close, sectors, checkpoints, a 20-car grid and
  TV cameras, and is proven drivable by full-physics AI races before it is listed.
- **Cars of its own.** The Overline OR-26 (2026 rules) and OR-25 (2025 rules) are generated from a short JSON spec
  by a procedural Blender pipeline ([`scripts/cars/overline`](scripts/cars/overline)): monocoque, sidepods, multi-element
  wings, halo, suspension, branded tyres, livery, decals, and a live steering wheel whose screen and 15 shift lights
  run from the car's telemetry. They drive on LibreCorsa's LC26 and LC25 vehicle models, carry the AI field, and come
  with a clean-room synthesised engine sound. No LibreCorsa model is needed.
- **Your AI assistant in the paddock.** An MCP bridge ([`tools/overline-mcp`](tools/overline-mcp)) lets Claude
  Desktop or any MCP client on your computer read your races, set up your next one from the menus and say a word on
  your radio. It never drives.
- **A GT car of its own.** The Overline GT is a closed GT3-class coupe built the same way
  ([`build_gt.py`](scripts/cars/overline/build_gt.py)): body, glass cabin, cage, aero and wheels made in code, six
  liveries of its own (the Overlord's black and red among them) painted by the GT3 livery engine, and Overline's
  synthesised V8, on the GT3 vehicle model. It is the GT3 field's car in every build, so the AI, your clone and the
  Overlord race on a car Overline owns outright.
- **Venues for generated circuits.** Every generated circuit gets a pit building, grandstands at its start and its
  slowest corners, and woods, placed from its own seed and kept clear of its walls (visual only: the race runs on the
  track data).
- **A race engineer on the radio.** Calls the start and your launch, places won and lost, the lead, lap times and
  personal bests, the final lap, track limits and penalties, tyres out of their window, gaps closing, and the flag,
  read off the same telemetry the HUD draws ([`src/lib/sim/race-engineer.ts`](src/lib/sim/race-engineer.ts)).
  Priorities, cooldowns and a short queue keep it from talking over itself; a critical call cuts in. It speaks with
  the browser's own speech synthesis: no AI service, no download, works offline. Settings → Audio: Off, Minimal
  (critical only), Standard, Professional (every lap), and its volume.
- **Talk to your engineer, answered by a local AI.** Press <kbd>`</kbd> (the key under Esc) while driving and ask:
  "gap to the leader?", "how are my tyres?", "should I save fuel?". A local AI on your own machine answers
  ([`src/lib/ai/engineer-radio.ts`](src/lib/ai/engineer-radio.ts)): it is handed a small read-only account of the race
  (the HUD's facts) and told to answer from those alone; it can read the race, never change it. When no AI is set up,
  or it is slow, off or unreachable, the game answers the common questions itself, so the radio always works. Every
  call is captioned on screen too. See [Local AI](#local-ai).
- **Race your own clone.** After three clean laps of a circuit in a car, an AI driver that drives like you takes one
  AI car's place: fitted from your laps ([`src/lib/ai/clone`](src/lib/ai/clone)) as your speed through every corner
  and your braking into it, against the car's own limits, plus your lap-to-lap consistency and how often a lap goes
  wrong. It races, defends and passes like any AI car. Measured headless (`scripts/ai/clone-experiment.ts`): clones
  of AI "teachers" at three skills land within 0.6 % of their teacher's lap time and 1.2 % of its corner speeds, in
  their teachers' order. Race setup → Your clone.
- **The Overlord sets your trials.** An AI game master with a character: theatrical, cold, amused, and it remembers
  ([`src/lib/ai/overlord`](src/lib/ai/overlord)). It pools every clone you have into a model of how you drive by kind
  of corner (slow, medium, fast, against the car's limit; braking read by fitting the speed trace), finds where you
  lose most, and has a circuit made for that weakness by the track generator alongside the circuits richest in it. It
  races your clone there headless with its weather and its nemesis, moving the AI level until the race is close.
  "Accept the trial" sets the circuit, laps, start, AI level, weather and time of day, and puts your clone on the
  grid: nothing you couldn't set yourself. Its mood (watchful, displeased, angered, wrathful) rises when you beat its
  trials and darkens the sky; the AI driver you battle most becomes your nemesis, a little quicker and harder, on
  your next grids. During a trial it shows itself with omens: crimson beacons at the corners it marked, its sigil on
  the HUD, and a voice at its moments (the start, a marked corner, your nemesis close, passing your clone, the last
  lap, its verdict). With a local AI set up, the AI chooses among the tested races and writes the decree in
  character; its choice is checked and anything off the list falls back to the game's. It shapes the race, never
  the physics, and a failure leaves your setup as it was. Measured headless (`scripts/ai/overlord-experiment.ts`): a
  planted weakness is found and read back within about 1 %, a clone carried to a circuit it never saw laps within
  0.6 % of its driver there, and a made circuit puts the weak kind of corner at about two thirds of its corners.
- **Ghost clones that drive like you.** Your clone takes each corner at your speed, brakes where you brake and now
  follows your racing line (to within about 0.1 m in tests). Carried to circuits you've never driven, a small neural
  network reads you corner by corner where it predicts you better than the kinds-of-corner model (corner error down
  from 0.030 to 0.009, lap time from 4.6 % to 2.2 % off, in `scripts/ai/neural-clone-experiment.ts`). Share your
  clone as a file; import a friend's and race them (the Race panel's Ghost clones card).
- **Talk to your engineer, privately.** With "Ask by voice" on this computer, the radio key records you and Whisper
  (in the browser, about 40 MB fetched once) writes down what you said: the audio never leaves your computer. The
  browser's own recogniser remains an option; typing always works.
- **Overline Cloud, optional.** Frontier models for the engineer and the Overlord through any Overline Services server
  ([docs/SERVICES.md](docs/SERVICES.md)), paid for in credits; everything falls back to the local AI or the game's own
  words.
- **Creator tools and a marketplace.** With a server connected (Mods panel), its generators make a circuit, a GT
  livery or an Overlord campaign from a sentence: the circuit is built by the game's own generator on your computer
  and listed with the rest, the livery joins the Overline GT. Publish your mod packages to the server's marketplace
  with a rights declaration, for review; free ones install from the Mods panel like any catalogue's. Selling (packs,
  plans, paid listings, sponsor boards) exists only in a commercial build (`NEXT_PUBLIC_COMMERCIAL=1`): the default
  research build sells nothing and has no buy button anywhere.
- **A research environment.** The game's deterministic physics as a reset/step environment for reinforcement
  learning and world models ([`src/lib/research`](src/lib/research)), from TypeScript or Python (a stdio server and a
  dependency-free client), a recorder for datasets of expert driving, and a benchmark, overline-tt-v1, scored on four
  circuits generated for it alone. [docs/RESEARCH.md](docs/RESEARCH.md).
- **A cockpit to sit in.** Both cars have a seat, a padded rim, headrest pads, a scuttle over the driver's legs and a
  steering column to the wheel.
- **Developer overlay.** `?debug=telemetry` on the game's URL shows this frame's values beside the HUD's commit, the
  race state and clocks, the commit's number and age, the race engineer's last event and queue, and the radio AI's
  last question, who answered it, how long it took and why the AI didn't, when it didn't.
- **A trained driver.** A policy trained by policy search on the headless simulator (`scripts/research/train-cem.ts`)
  scores 1.0109 on overline-tt-v1 against the plain baseline's 1.0593, every lap within limits, and beats the game's
  own AI driver on a circuit it never trained on ([docs/RESEARCH.md](docs/RESEARCH.md)).

## Run it

```sh
npm ci
npm run dev            # http://localhost:3000
```

Everything the game lists is in the repository: the generated circuits, the OR-26, OR-25 and GT, and their sound. Nothing is
fetched from librecorsa.org.

To compare with LibreCorsa's own content (RISE Motordrome, the LC26 and LC25, which are LibreCorsa's, for local
development only), opt in:

```sh
NEXT_PUBLIC_UPSTREAM_CONTENT=1 npm run fetch-dev-content
NEXT_PUBLIC_UPSTREAM_CONTENT=1 npm run dev
```

## Open content from LibreCorsa

Some of what librecorsa.org hosts is openly licensed, and Overline can use it (its credits stay, as the licences ask):
the public-domain soundtrack, three CC BY 4.0 car models (listed as the Overline C-26, C-25 and LMDh) and, while
Overline is non-commercial, two CC BY-NC-SA 4.0 GT3 models. LibreCorsa's engine sounds, tyre art and liveries are
licensed to it alone, so these cars play with Overline's own sounds (the V6 on the F1 models, a cross-plane V8 on the
GT3s and the LMDh), and its sealed files are never taken.

Overline's engine sounds are synthesised, with no recordings, by `scripts/audio/synth_f1_2025_bank.py`, and checked by
`scripts/audio/check_bank.py` (every loop seamless, one engine cycle long, firing at the right order, louder with rpm):

```sh
python3 scripts/audio/synth_f1_2025_bank.py --engine v6 --out public/cars/overline-f1/audio   # needs numpy, scipy, ffmpeg
python3 scripts/audio/synth_f1_2025_bank.py --engine v8 --out public/cars/overline-v8/audio
python3 scripts/audio/check_bank.py public/cars/overline-v8/audio --cylinders 8
```

```sh
npm run fetch-open-content                 # into public/ (gitignored); lists only what arrived
npm run fetch-open-content -- --no-nc      # without the non-commercial models
NEXT_PUBLIC_COMMERCIAL=1 npm run build     # a commercial build: lists nothing non-commercial, whatever is on disk
```

The fetch never fails the game: a file that doesn't arrive leaves its car unlisted, a track that doesn't leaves the
soundtrack shorter, and with nothing fetched the game is as it was. `scripts/site/open-content.json` is the list.

## Local AI

The race engineer's radio can be answered by any local model, on the CPU or a GPU. In Settings → Audio → Race
engineer AI pick the server, press **Test connection**, and pick a model from the list.

**Ollama** (recommended): install it from ollama.com, then

```sh
ollama pull llama3.2          # 3B, ~2 GB; runs on a laptop CPU. qwen2.5:3b and phi3.5 work well too
```

Ollama listens on `http://localhost:11434` and already accepts requests from `localhost` pages, so `npm run dev`
works as it is. For a build served from another address, allow it: `OLLAMA_ORIGINS=https://your.site ollama serve`.

**LM Studio** (or llama.cpp's `llama-server`, Jan, vLLM…): load a model, start its server (LM Studio: Developer →
Start server, and switch **Enable CORS** on), choose "OpenAI-compatible" with `http://localhost:1234`.

The first answer waits for the model to load (a few seconds); after that a 3B model answers in about a second on a
recent CPU. Answers taking over 15 s give way to the game's own. Asking by voice uses the browser's speech
recognition (Chrome and Edge send the audio to their own servers); typing keeps everything on your machine.

```sh
npx tsx scripts/verify/verify-engineer-radio.ts   # the radio against stand-in Ollama / OpenAI-compatible servers,
                                                  # a slow one, a failing one and none
```

## Build the cars

The cars are built by Blender's Python module, on the CPU (no GPU needed):

```sh
pip install bpy brotli                     # Blender as a Python module (Python 3.13)
python3 scripts/cars/overline/build_car.py scripts/cars/overline/specs/or26.json            # -> public/cars/overline-or26/model/
python3 scripts/cars/overline/build_car.py scripts/cars/overline/specs/or25.json --render   # + Cycles preview renders
python3 scripts/cars/overline/build_gt.py scripts/cars/overline/specs/gt.json --render       # the Overline GT
npm run car-thumbs -- overline-or26 overline-or25                                          # the car browser's pictures
```

A spec sets the car's dimensions (wheelbase, tracks, tyre sizes, matching its vehicle model), its era (wheel covers,
front winglets), its wings and its livery. A new livery or a new car is a new spec file.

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
npm run tracks:verify -- --cars lc26,lc25               # the OR-26's and OR-25's vehicle models
npx tsx scripts/tracks/check-venue.ts                   # every circuit's venue, and its clearance from the walls
npx tsx scripts/verify/verify-race-engineer.ts          # what the race engineer says, and when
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
