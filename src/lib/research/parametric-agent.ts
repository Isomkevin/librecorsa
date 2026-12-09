/**
 * A driving policy with a handful of parameters, for policy search on Overline's research environment
 * (scripts/research/train-cem.ts trains it with the cross-entropy method). Its parameters at their defaults drive like
 * `baselineAction`; what training adds is the racing line (using the road's width ahead of and through a corner rather
 * than its centre) and how close to the grip limit it brakes and turns.
 *
 * It reads only the environment's observation (overline-env.ts `OBS_NAMES`): speed, place across the road, heading,
 * the road's curvature and width ahead. It knows nothing of the circuit beyond that, so a policy trained on some
 * circuits drives any other.
 */
import { LOOKAHEAD_M, type EnvAction } from "./overline-env";

export interface AgentParams {
  /** Grip the speed limit for a corner is worked from (v = sqrt(grip·g / curvature)) */
  grip: number;
  /** Braking it plans with (m/s²) */
  decel: number;
  /** Metres of the lookahead it plans braking from */
  brakeLead: number;
  /** Steering: curvature just ahead, place across the road, heading error */
  kCurv: number;
  kLat: number;
  kHead: number;
  /** Speed (m/s) at which its corrections are halved */
  softSpeed: number;
  /** Throttle and brake per m/s of speed error */
  throttleGain: number;
  brakeGain: number;
  /** The racing line: where across the road to be (share of half the width) from the curvature far ahead and near */
  lineFar: number;
  lineNear: number;
  /** How far towards the edge the line may go (share of half the width) */
  lineMax: number;
  /** Top speed it aims for (m/s) */
  vMax: number;
  /** The edge guard: past this share of half the width it lifts off (edgeCut per share beyond) and steers back (edgeSteer) */
  edgeGuard: number;
  edgeCut: number;
  edgeSteer: number;
  /** Traction: throttle given up per unit of steering past 0.3 (no full throttle at full lock) */
  steerCut: number;
}

/** baselineAction's choices: the starting point of training */
export const BASELINE_PARAMS: AgentParams = {
  grip: 1.3,
  decel: 9.81,
  brakeLead: 10,
  kCurv: 10,
  kLat: 1.5,
  kHead: 3,
  softSpeed: 25,
  throttleGain: 0.25,
  brakeGain: 0.125,
  lineFar: 0,
  lineNear: 0,
  lineMax: 0.7,
  vMax: 90,
  // off at the baseline: it has no guard
  edgeGuard: 0.85,
  edgeCut: 0,
  edgeSteer: 0,
  steerCut: 0,
};

/** The guard's values for a policy trained before it existed, or training started from one */
export const GUARD_DEFAULTS: Pick<AgentParams, "edgeGuard" | "edgeCut" | "edgeSteer" | "steerCut"> = { edgeGuard: 0.8, edgeCut: 6, edgeSteer: 1.5, steerCut: 1.2 };

export const PARAM_KEYS = Object.keys(BASELINE_PARAMS) as (keyof AgentParams)[];

/** What training may try for each parameter: its range */
export const PARAM_RANGES: Readonly<Record<keyof AgentParams, readonly [number, number]>> = {
  grip: [0.9, 2.6],
  decel: [5, 22],
  brakeLead: [0, 40],
  kCurv: [0, 30],
  kLat: [0, 4],
  kHead: [0, 8],
  softSpeed: [5, 80],
  throttleGain: [0.05, 2],
  brakeGain: [0.02, 1],
  lineFar: [-40, 40],
  lineNear: [-40, 40],
  lineMax: [0, 0.95],
  vMax: [40, 110],
  edgeGuard: [0.5, 1.2],
  edgeCut: [0, 20],
  edgeSteer: [0, 5],
  steerCut: [0, 3],
};

const clamp = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : 0);

export function clampParams(p: AgentParams): AgentParams {
  const out = { ...GUARD_DEFAULTS, ...p };
  for (const k of PARAM_KEYS) out[k] = clamp(p[k], PARAM_RANGES[k][0], PARAM_RANGES[k][1]);
  return out;
}

/** The observation's indices (overline-env.ts `observe`) */
const CURV0 = 9;
const N = LOOKAHEAD_M.length;

export function parametricAction(obs: Float32Array, p: AgentParams): EnvAction {
  const speed = obs[0] * 80;
  const lateral = obs[1];
  const heading = obs[2] * Math.PI;
  let target = p.vMax;
  for (let i = 0; i < N; i++) {
    const curv = Math.abs(obs[CURV0 + i] / 50);
    if (curv < 1e-4) continue;
    const vCorner = Math.sqrt((p.grip * 9.81) / curv);
    target = Math.min(target, Math.sqrt(vCorner * vCorner + 2 * p.decel * Math.max(0, LOOKAHEAD_M[i] - p.brakeLead)));
  }
  // the line: towards one edge as a corner comes (far curvature), across to the other at its apex (near curvature)
  const curvNearSigned = (obs[CURV0] + obs[CURV0 + 1]) / 2;
  const curvFarSigned = (obs[CURV0 + 3] + obs[CURV0 + 4] + obs[CURV0 + 5]) / 3;
  const line = clamp((p.lineFar * curvFarSigned - p.lineNear * curvNearSigned) / 50, -p.lineMax, p.lineMax);
  const gentle = 1 / (1 + speed / p.softSpeed);
  let steer = clamp(p.kCurv * (curvNearSigned / 50) - p.kLat * (lateral - line) * gentle - p.kHead * heading * gentle, -1, 1);
  const err = target - speed;
  let throttle = err > 0 ? clamp(err * p.throttleGain, 0, 1) : 0;
  throttle *= Math.max(0, 1 - (p.steerCut ?? 0) * Math.max(0, Math.abs(steer) - 0.3));
  // near the edge: ease off and turn back towards the road, harder the further out
  const beyond = Math.abs(lateral) - (p.edgeGuard ?? GUARD_DEFAULTS.edgeGuard);
  if (beyond > 0) {
    throttle *= Math.max(0, 1 - (p.edgeCut ?? 0) * beyond);
    steer = clamp(steer - Math.sign(lateral) * (p.edgeSteer ?? 0) * beyond, -1, 1);
  }
  return { steer, throttle, brake: err < -1 ? clamp(-err * p.brakeGain, 0, 1) : 0 };
}
