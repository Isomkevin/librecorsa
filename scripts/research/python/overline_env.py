"""
Overline's research environment from Python: the game's deterministic physics, one car on one circuit, through a
Gymnasium-style reset/step. No dependencies beyond the standard library (NumPy and Gymnasium are used if present).

    from overline_env import OverlineEnv
    env = OverlineEnv(track="gen_04zkdax", vehicle="amg-gt3")
    obs, info = env.reset()
    while True:
        obs, reward, terminated, truncated, info = env.step([0.0, 1.0, 0.0])   # steer, throttle, brake
        if terminated or truncated:
            break
    env.close()

It runs scripts/research/env-server.ts with `npx tsx` from the repository's root (pass `repo=` if you are elsewhere).
`env.step("expert")` lets the game's AI driver take the step and returns what it did in info["action"].
"""
import json
import os
import subprocess

try:
    import numpy as np
except ImportError:  # plain lists then
    np = None

_HERE = os.path.dirname(os.path.abspath(__file__))
_REPO = os.path.abspath(os.path.join(_HERE, "..", "..", ".."))


class OverlineEnv:
    def __init__(self, track="gen_04zkdax", vehicle="amg-gt3", laps=1, frame_skip=6, repo=_REPO, **extra):
        self._p = subprocess.Popen(
            ["npx", "tsx", "scripts/research/env-server.ts"],
            cwd=repo,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            bufsize=1,
            shell=os.name == "nt",
        )
        self.spec_info = self._ask({"cmd": "spec"})
        made = self._ask({"cmd": "make", "track": track, "vehicle": vehicle, "laps": laps, "frame_skip": frame_skip, **extra})
        self.length_m = made["length_m"]
        self.obs_names = self.spec_info["obs_names"]
        self.observation_size = self.spec_info["obs_size"]

    def _ask(self, req):
        self._p.stdin.write(json.dumps(req) + "\n")
        self._p.stdin.flush()
        line = self._p.stdout.readline()
        if not line:
            raise RuntimeError("the environment server stopped")
        ans = json.loads(line)
        if "error" in ans:
            raise RuntimeError(ans["error"])
        return ans

    def _obs(self, o):
        return np.asarray(o, dtype=np.float32) if np is not None else o

    def reset(self, seed=None, options=None):
        ans = self._ask({"cmd": "reset"})
        return self._obs(ans["obs"]), ans["info"]

    def step(self, action):
        a = action if action == "expert" else [float(x) for x in action]
        ans = self._ask({"cmd": "step", "action": a})
        return self._obs(ans["obs"]), ans["reward"], ans["terminated"], ans["truncated"], ans["info"]

    def close(self):
        try:
            self._p.stdin.write(json.dumps({"cmd": "close"}) + "\n")
            self._p.stdin.flush()
        except Exception:
            pass
        self._p.wait(timeout=10)


if __name__ == "__main__":
    # The game's own AI driver laps once: the environment end to end
    env = OverlineEnv()
    obs, info = env.reset()
    total, steps = 0.0, 0
    while True:
        obs, r, term, trunc, info = env.step("expert")
        total += r
        steps += 1
        if term or trunc:
            break
    print(f"{steps} steps, return {total:.1f}, laps {info['laps']}, ended: {info.get('reason')}")
    env.close()
