/**
 * Overline's research environment: one car on one circuit, on the game's own deterministic physics, driven by an
 * agent through `reset` and `step`, the shape reinforcement-learning and world-model code expects (Gymnasium's).
 *
 * - **Observation** (`OBS_SIZE` floats, all roughly in -1..1): the car's speed, where it is across the road and how
 *   its heading differs from the road's, its steering, its g-forces, gear and revs, whether it is off the track, then
 *   the road ahead: curvature and width at `LOOKAHEAD_M` metres in front. Names in `OBS_NAMES`.
 * - **Action**: steer (-1 left .. 1 right), throttle (0..1), brake (0..1). The gearbox and clutch are automatic.
 * - **Reward**: metres of progress along the circuit this step, less a penalty per second off the track, scaled by
 *   1/100 so a lap is worth about its length/100.
 * - **End**: the laps are done (`terminated`), or the car has been off the track or stopped for too long, or the
 *   step budget runs out (`truncated`).
 *
 * The same circuit, car and actions give the same observations, step for step: nothing here is random. It runs in
 * Node (scripts/research) or in a worker, never beside a race in the page, because the circuit is the module-wide
 * active one (track-data.ts), as for the Overlord's headless races.
 */
import { setActiveTrack, getActiveTrackData, type BuiltTrackData, type RawTrackJson } from "@/lib/track-data";
import { createVehicleSim, isVehicleModelId } from "@/lib/cars/vehicle-models";
import type { VehicleModelId } from "@/types/f1";
import type { SimulatorCar } from "@/lib/sim/simulator-car";

/** One physics step of the call to the car (it steps its own 500 Hz inside) */
export const PHYSICS_DT_S = 1 / 120;
/** Where the agent sees the road ahead (m) */
export const LOOKAHEAD_M = [10, 25, 50, 75, 100, 150, 200, 300] as const;

export const OBS_NAMES = [
  "speed",
  "lateral",
  "heading",
  "steering",
  "longG",
  "latG",
  "gear",
  "rpm",
  "offTrack",
  ...LOOKAHEAD_M.map((m) => `curv${m}`),
  ...LOOKAHEAD_M.map((m) => `width${m}`),
] as const;
export const OBS_SIZE = OBS_NAMES.length;

export interface EnvOptions {
  trackId: string;
  track: RawTrackJson;
  /** A physics model id (vehicle-models.ts), e.g. "amg-gt3", "lc26" */
  vehicle: string;
  /** Laps to drive before the episode ends. Default 1 */
  laps?: number;
  /** Physics steps per agent step: 6 is 20 decisions a second. Default 6 */
  frameSkip?: number;
  /** Agent steps before the episode is cut short. Default 20 decisions a second for 6 minutes a lap */
  maxSteps?: number;
  /** Seconds off the track, or stopped, before the episode is cut short. Default 6 */
  patienceS?: number;
  /** Reward lost per second off the track, in metres. Default 20 */
  offTrackPenaltyM?: number;
  /** Start from a standstill on the grid (true) or flying, at the hot-lap start (false). Default false */
  standingStart?: boolean;
}

export interface EnvAction {
  steer: number;
  throttle: number;
  brake: number;
}

export interface EnvInfo {
  sMeters: number;
  lap: number;
  lapTimeMs: number;
  lastLapMs: number | null;
  /** Each lap done this episode, with whether it stayed within track limits */
  laps: { ms: number; valid: boolean }[];
  speedMs: number;
  offTrack: boolean;
  timeS: number;
  /** On an expert step: what the game's AI driver did */
  action?: EnvAction;
  /** Why the episode ended, when it did */
  reason?: "laps" | "offTrack" | "stopped" | "steps";
}

export interface StepResult {
  obs: Float32Array;
  reward: number;
  terminated: boolean;
  truncated: boolean;
  info: EnvInfo;
}

const clamp = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : 0);

export class OverlineEnv {
  readonly opts: Required<EnvOptions>;
  readonly vehicle: VehicleModelId;
  private track!: BuiltTrackData;
  private car!: SimulatorCar;
  private lap0 = 0;
  private lastS = 0;
  private steps = 0;
  private timeS = 0;
  private offS = 0;
  private stoppedS = 0;
  private laps: { ms: number; valid: boolean }[] = [];
  private done = true;

  constructor(opts: EnvOptions) {
    if (!isVehicleModelId(opts.vehicle)) throw new Error(`unknown vehicle model ${opts.vehicle}`);
    const frameSkip = Math.max(1, Math.round(opts.frameSkip ?? 6));
    const laps = Math.max(1, Math.round(opts.laps ?? 1));
    this.opts = {
      laps,
      frameSkip,
      maxSteps: opts.maxSteps ?? Math.round((laps * 360) / (frameSkip * PHYSICS_DT_S)),
      patienceS: opts.patienceS ?? 6,
      offTrackPenaltyM: opts.offTrackPenaltyM ?? 20,
      standingStart: opts.standingStart ?? false,
      ...opts,
    } as Required<EnvOptions>;
    this.vehicle = opts.vehicle as VehicleModelId;
  }

  /** The circuit's length (m), once reset */
  get lengthM(): number {
    return this.track?.totalLengthM ?? 0;
  }

  /** A fresh episode: the circuit made active, a new car at the start */
  reset(): { obs: Float32Array; info: EnvInfo } {
    setActiveTrack(this.opts.trackId, this.opts.track);
    this.track = getActiveTrackData(1200);
    this.car = createVehicleSim(this.vehicle, this.track, null);
    const car = this.car;
    car.autoGearbox = true;
    car.autoClutch = true;
    car.aiAutopilot = false;
    // the expert drives at the car's full pace unless a caller sets otherwise (record-demos.ts)
    if (car.aiPaceScale !== undefined) car.aiPaceScale = 1;
    car.resetToStartGrid(!this.opts.standingStart, 0, 1, this.opts.standingStart);
    this.lap0 = car.telemetry.lapCount;
    this.lastS = car.telemetry.trackDistanceM;
    this.steps = 0;
    this.timeS = 0;
    this.offS = 0;
    this.stoppedS = 0;
    this.laps = [];
    this.done = false;
    return { obs: this.observe(), info: this.info() };
  }

  /**
   * One decision: the action held for `frameSkip` physics steps. `"expert"` lets the game's own AI driver take this
   * step instead, and `info.action` says what it did: demonstrations to learn from, or a time to compare against
   */
  step(action: EnvAction | "expert"): StepResult {
    if (this.done) throw new Error("step after the episode ended: call reset()");
    const car = this.car;
    const expert = action === "expert";
    car.aiAutopilot = expert;
    if (expert) action = { steer: 0, throttle: 0, brake: 0 };
    const steer = clamp((action as EnvAction).steer, -1, 1);
    const inputs = {
      throttle: clamp((action as EnvAction).throttle, 0, 1),
      brake: clamp((action as EnvAction).brake, 0, 1),
      steerLeft: 0,
      steerRight: 0,
      analogSteer: steer,
      steerRim: true,
      manualOverride: false,
      toggleXMode: false,
      shiftUp: false,
      shiftDown: false,
    };
    const L = this.track.totalLengthM;
    let progress = 0;
    let offTime = 0;
    for (let i = 0; i < this.opts.frameSkip; i++) {
      const lapsBefore = car.telemetry.lapCount;
      car.step(PHYSICS_DT_S, expert ? {} : inputs);
      this.timeS += PHYSICS_DT_S;
      const t = car.telemetry;
      let ds = t.trackDistanceM - this.lastS;
      if (ds < -L / 2) ds += L;
      else if (ds > L / 2) ds -= L;
      progress += ds;
      this.lastS = t.trackDistanceM;
      if (t.offTrack) offTime += PHYSICS_DT_S;
      if (t.lapCount > lapsBefore && t.lastLapTimeMs) this.laps.push({ ms: t.lastLapTimeMs, valid: t.lastLapValid !== false });
    }
    this.steps++;
    const t = car.telemetry;
    this.offS = t.offTrack ? this.offS + offTime : 0;
    this.stoppedS = t.speedMs < 1 ? this.stoppedS + this.opts.frameSkip * PHYSICS_DT_S : 0;
    const reward = (progress - this.opts.offTrackPenaltyM * offTime) / 100;
    let reason: EnvInfo["reason"];
    if (t.lapCount - this.lap0 >= this.opts.laps) reason = "laps";
    else if (this.offS > this.opts.patienceS) reason = "offTrack";
    else if (this.stoppedS > this.opts.patienceS) reason = "stopped";
    else if (this.steps >= this.opts.maxSteps) reason = "steps";
    const terminated = reason === "laps";
    const truncated = reason !== undefined && !terminated;
    this.done = terminated || truncated;
    const info = this.info(reason);
    if (expert) info.action = { steer: clamp(t.steering, -1, 1), throttle: clamp(t.throttle, 0, 1), brake: clamp(t.brake, 0, 1) };
    return { obs: this.observe(), reward, terminated, truncated, info };
  }

  /** The car itself, for code that needs more than the observation (read only, please) */
  get simCar(): SimulatorCar {
    return this.car;
  }

  observe(): Float32Array {
    const t = this.car.telemetry;
    const s = t.trackDistanceM;
    const here = this.track.getSampleAtDistance(s);
    const half = Math.max(1, here.width / 2);
    const o = new Float32Array(OBS_SIZE);
    let k = 0;
    o[k++] = t.speedMs / 80;
    o[k++] = clamp(t.lateralOffsetM / half, -3, 3);
    o[k++] = clamp(t.headingErrorRad / Math.PI, -1, 1);
    o[k++] = clamp(t.steering, -1, 1);
    o[k++] = clamp(t.longitudinalG / 4, -2, 2);
    o[k++] = clamp(t.lateralG / 4, -2, 2);
    o[k++] = t.gear / 8;
    o[k++] = clamp(t.rpm / 10000, 0, 2);
    o[k++] = t.offTrack ? 1 : 0;
    const L = this.track.totalLengthM;
    for (const m of LOOKAHEAD_M) {
      const p = this.track.getSampleAtDistance((s + m) % L);
      o[k++] = clamp(p.curvature * 50, -3, 3);
    }
    for (const m of LOOKAHEAD_M) {
      const p = this.track.getSampleAtDistance((s + m) % L);
      o[k++] = p.width / 20;
    }
    return o;
  }

  private info(reason?: EnvInfo["reason"]): EnvInfo {
    const t = this.car.telemetry;
    return {
      sMeters: t.trackDistanceM,
      lap: t.lapCount - this.lap0,
      lapTimeMs: t.currentLapTimeMs,
      lastLapMs: t.lastLapTimeMs,
      laps: [...this.laps],
      speedMs: t.speedMs,
      offTrack: t.offTrack,
      timeS: this.timeS,
      ...(reason ? { reason } : {}),
    };
  }
}

/**
 * A plain driver to check the environment with, and a floor for agents to beat: it steers by the road's curvature
 * just ahead and back towards the centre line (more gently the faster it goes), and brakes for the tightest corner in
 * sight to the speed its grip allows there (v = sqrt(mu·g / curvature)), braking at about 1 g. It laps all of the
 * benchmark's circuits within track limits, 4 to 9 % slower than the game's AI driver.
 */
export function baselineAction(obs: Float32Array, grip = 1.3): EnvAction {
  const speed = obs[0] * 80;
  const lateral = obs[1];
  const heading = obs[2] * Math.PI;
  let target = 90;
  LOOKAHEAD_M.forEach((m, i) => {
    const curv = Math.abs(obs[9 + i] / 50);
    if (curv < 1e-4) return;
    const vCorner = Math.sqrt((grip * 9.81) / curv);
    target = Math.min(target, Math.sqrt(vCorner * vCorner + 2 * 9.81 * Math.max(0, m - 10)));
  });
  const curvNear = (obs[9] + obs[10]) / 100;
  const gentle = 1 / (1 + speed / 25);
  const steer = clamp(10 * curvNear - 1.5 * lateral * gentle - 3 * heading * gentle, -1, 1);
  const err = target - speed;
  return { steer, throttle: err > 0 ? clamp(err / 4, 0, 1) : 0, brake: err < -1 ? clamp(-err / 8, 0, 1) : 0 };
}
