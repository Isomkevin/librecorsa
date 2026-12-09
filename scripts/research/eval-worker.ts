/**
 * One evaluation process for train-cem.ts: reads parameter sets from its parent, drives a flying lap with each on
 * each circuit it names (a shipped one by its folder, a validation one by its id), and answers with the laps and how
 * near the edge of the road each ran. Runs as a child process so training uses every core.
 */
import { readFileSync } from "node:fs";
import { OverlineEnv } from "../../src/lib/research/overline-env";
import { parametricAction, type AgentParams } from "../../src/lib/research/parametric-agent";
import { validationTrack } from "../../src/lib/research/validation";
import { BENCHMARK_VEHICLE } from "../../src/lib/research/benchmark";
import type { RawTrackJson } from "../../src/lib/track-data";

const cache = new Map<string, RawTrackJson>();
const track = (id: string): RawTrackJson => {
  let t = cache.get(id);
  if (!t) cache.set(id, (t = validationTrack(id) ?? (JSON.parse(readFileSync(`public/tracks/${id}/track_data.json`, "utf8")) as RawTrackJson)));
  return t;
};

function lap(id: string, params: AgentParams | "expert") {
  const env = new OverlineEnv({ trackId: id, track: track(id), vehicle: BENCHMARK_VEHICLE, laps: 1 });
  let { obs } = env.reset();
  let offS = 0;
  let maxLat = 0;
  for (;;) {
    const r = env.step(params === "expert" ? "expert" : parametricAction(obs, params));
    obs = r.obs;
    maxLat = Math.max(maxLat, Math.abs(obs[1]));
    if (r.info.offTrack) offS += env.opts.frameSkip / 120;
    if (r.terminated || r.truncated) {
      const l = r.info.laps[0];
      return { id, lapMs: l ? l.ms : null, valid: l ? l.valid : false, offS, maxLat };
    }
  }
}

process.on("message", (m: { job: number; params: AgentParams | "expert"; tracks: string[] }) => {
  process.send!({ job: m.job, laps: m.tracks.map((id) => lap(id, m.params)) });
});
