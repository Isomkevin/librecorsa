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
circuit within track limits and scores about 1.06: the floor to beat. Matching the expert is 1.0. The trained policy below scores 1.0109. The held-out circuits can be driven through the server too: `make` with `"track": "bench-technical"`,
`"bench-balanced"`, `"bench-fast"` or `"bench-flowing"`.

### A trained policy: cem-v1

`scripts/research/train-cem.ts` trains a driving policy with a handful of parameters
(`src/lib/research/parametric-agent.ts`: braking to the grip the corners ahead allow, a racing line across the road's
width, an edge guard and a traction rule) with the cross-entropy method, a black-box policy search: each round it
samples twelve policies around the current one, drives a flying lap with each on the training circuits, and moves
towards the four fastest. It sees only the observation.

- **Training circuits**: six of the game's generated circuits, none of them in the benchmark.
- **Objective**: the benchmark's score, plus a price for riding the edge of the road (time off it, and running wide
  past it) even on a valid lap. Without that price the policy learned to sit on the limit of its training circuits
  and left the road on unseen ones.
- **Safety margin**: chosen at the end on six validation circuits generated from their own seeds
  (`src/lib/research/validation.ts`): the fastest scaling of its grip and braking whose laps there all stay within
  the limits.
- **Disclosure**: the edge guard and the traction rule were added to the policy's form after an earlier version left
  the road on a held-out circuit (a hairpin tighter than the observation's curvature range). Their values were then
  trained on the training circuits and chosen on the validation circuits only.

Result on overline-tt-v1 (every lap within the limits):

| Circuit | Baseline | cem-v1 |
|---|---|---|
| gen_04zkdax (shipped) | 1.0453 | 0.9967 |
| gen_0jp1s0g (shipped) | 1.0686 | 1.0145 |
| bench-technical (held out) | 1.0413 | 0.9832 |
| bench-balanced (held out) | 1.0476 | 1.0193 |
| bench-fast (held out) | 1.0864 | 1.0360 |
| bench-flowing (held out) | 1.0668 | 1.0156 |
| **Score** | **1.0593** | **1.0109** |

It closes about four fifths of the gap between the baseline and the game's AI driver, and is quicker than the AI
driver on two circuits, one of them held out. On the held-out four alone: 1.0135 against the baseline's 1.0605. The
parameters are in `src/lib/research/agents/cem-v1.json`, with the training log and the validation sweep.

```sh
npx tsx scripts/research/train-cem.ts --rounds 25 --workers 2 \
  --tracks gen_0wejrfq,gen_0yunqf0,gen_1godwb8,gen_1j8dmfr,gen_1nwgxcb,gen_1rmm9wq \
  --validate val-technical-a,val-technical-b,val-balanced,val-fast,val-flowing,val-hairpins
npx tsx scripts/research/benchmark.ts       # baseline, cem-v1 and the expert
```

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
