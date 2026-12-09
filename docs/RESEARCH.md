# Research with Overline

Overline's driving runs on a deterministic physics simulation, and the same simulation runs without a screen, many
times faster than real time. That makes it a research environment: train an agent to drive, learn a model of the
car and the world from data, or compare methods on a benchmark that gives the same score on any machine. Everything
here is open source under the AGPL, like the rest of the game.

## The environment

`src/lib/research/overline-env.ts` puts one car on one circuit and gives an agent the shape that reinforcement-learning
and world-model code expects (Gymnasium's `reset` and `step`).

| | |
|---|---|
| **Observation** | 25 numbers, roughly in -1..1: the car's speed, where it is across the road, how its heading differs from the road's, its steering, its g-forces, gear and revs, whether it is off the track, then the road's curvature and width at 10, 25, 50, 75, 100, 150, 200 and 300 m ahead. Their names are in `OBS_NAMES`. |
| **Action** | steer (-1 left to 1 right), throttle (0 to 1), brake (0 to 1). The gearbox and clutch are automatic. |
| **Reward** | metres of progress along the circuit in the step, less 20 m for every second off the track, divided by 100. A clean lap is worth about the circuit's length / 100. |
| **End** | the laps are done (terminated); or the car has been off the track or stopped for 6 s, or the step budget is spent (truncated). |
| **Rate** | 20 decisions a second by default (`frameSkip` 6 physics calls of 1/120 s; the car steps its own 500 Hz inside). A lap runs in about 3 to 7 s of computer time. |
| **Expert** | `step("expert")` lets the game's own AI driver take the step, at the car's full pace, and `info.action` says what it did. |

The same circuit, car and actions give the same observations and rewards, step for step: nothing in it is random
(`scripts/verify/verify-research.ts` checks this). Any circuit in `public/tracks`, any circuit from the track
generator, and any car physics model in `src/lib/cars/vehicle-models.ts` can be used.

```ts
import { OverlineEnv, baselineAction } from "@/lib/research/overline-env";

const env = new OverlineEnv({ trackId: "gen_04zkdax", track: rawTrackJson, vehicle: "amg-gt3", laps: 1 });
let { obs } = env.reset();
for (;;) {
  const r = env.step(baselineAction(obs)); // or your policy: { steer, throttle, brake }
  obs = r.obs;
  if (r.terminated || r.truncated) break;
}
```

## From Python, or any language

`scripts/research/env-server.ts` serves the environment over stdin and stdout, one JSON object a line (the protocol
is at the top of the file). `scripts/research/python/overline_env.py` is a client with no dependencies beyond the
standard library; it gives NumPy arrays when NumPy is installed.

```python
from overline_env import OverlineEnv

env = OverlineEnv(track="gen_04zkdax", vehicle="amg-gt3")
obs, info = env.reset()
while True:
    obs, reward, terminated, truncated, info = env.step([0.0, 1.0, 0.0])  # steer, throttle, brake
    if terminated or truncated:
        break
env.close()
```

Run it from a clone of the repository after `npm install`; it starts the server with `npx tsx`. Wrapping it as a
`gymnasium.Env` takes a few lines: the observation space is a 25-value box and the action space a 3-value box.

## Datasets

`scripts/research/record-demos.ts` writes the game's AI driver lapping circuits as JSON lines: each decision's
observation, action, reward, the next observation and whether the episode ended. It suits imitation learning
(behaviour cloning) and world models (predict the next observation from this one and the action). `--pace` records the
same circuit at several levels of push, so the data has slower and faster driving.

```sh
npx tsx scripts/research/record-demos.ts --tracks gen_04zkdax,gen_0jp1s0g --pace 0.9,0.95,1 --laps 2 --out data/demos.jsonl
```

The same arguments write the same file. Two circuits at two paces is about 6,800 decisions and 3 MB.

## The benchmark: overline-tt-v1

One car (the AMG GT3) for one flying lap on six circuits: two shipped with the game and four generated from fixed
seeds for the benchmark alone (`src/lib/research/benchmark.ts`), one of each character (technical, balanced, fast,
flowing). An agent trained on the game's circuits is measured on circuits it has never seen.

- **Score per circuit**: the agent's lap time divided by the game's AI driver's at full pace on the same physics.
  1.0 matches it; below 1 is quicker.
- **A lap out of track limits, or no lap**: 2.0.
- **Score**: the mean over the six circuits. Lower is better.

```sh
npx tsx scripts/research/benchmark.ts --json results.json
```

prints the table for the plain baseline (`baselineAction`: it steers by the road just ahead and back towards the centre
line, and brakes to the speed the next corners allow) and for the expert (1.0 by definition). The baseline laps every
circuit within track limits and scores about 1.06: the floor to beat. Matching the expert is 1.0. The held-out circuits can be driven through the server too: `make` with `"track": "bench-technical"`,
`"bench-balanced"`, `"bench-fast"` or `"bench-flowing"`.

### Taking part

A result is reproducible by anyone: send the policy (code and weights) and the JSON from the benchmark, and the
score is checked by running it again. The rules for a result to stand:

1. The policy sees only the observation; no reading of the simulator's state, the circuit files or the expert.
2. No training on the four held-out circuits. Training on any other circuit, shipped or generated, is fair.
3. The benchmark's version is in every result. A change to the physics, the observation or the circuits makes a
   new version; scores are compared within a version only.

## What it is for, and what comes next

Overline is the research project of Dungeon & Games, LESOM Dynamics Venture Studio's work on AI in games. The
environment is how the game's own AI gets better (the clones and the Overlord already run on the same headless
races), and how others can measure their methods on a real vehicle simulation rather than a toy. Next: several cars
on track at once (racing, not only lapping), observations of the cars around, and a hosted leaderboard.
