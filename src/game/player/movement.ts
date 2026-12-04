import type { CollisionHit, CollisionSystem, InputFrame } from "../core/systems";

export interface Kinematics {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
}
import type { MovementMode } from "@/types/game";

/** Tuned for a human-scale walking simulator: brisk walks, believable sprint,
 * and a weighted but forgiving jump. There are no traversal unlocks or
 * hidden speed modifiers. */
export interface MovementTuning {
  walkSpeed: number;
  sprintSpeed: number;
  acceleration: number;
  groundDeceleration: number;
  gravity: number;
  jumpVelocity: number;
  jumpCutMultiplier: number;
  jumpGravityMultiplier: number;
  fallGravityMultiplier: number;
  /** Peak fall speed before drag caps descent. */
  terminalFallSpeed: number;
  /** Extra drag as the fall approaches terminal velocity. */
  terminalFallDrag: number;
  coyoteTime: number;
  jumpBufferTime: number;
  uprightingTorque: number;
  radius: number;
  height: number;
  slopeUphillPenalty: number;
  slopeDownhillAssist: number;
  landingRecoveryMinSpeed: number;
  landingRecoveryMaxSpeed: number;
  landingRecoveryMinTime: number;
  landingRecoveryMaxTime: number;
}

export const DEFAULT_TUNING: MovementTuning = {
  walkSpeed: 4.6,
  sprintSpeed: 7.4,
  acceleration: 38,
  groundDeceleration: 24,
  gravity: -13.5,
  jumpVelocity: 5.2,
  jumpCutMultiplier: 0.38,
  jumpGravityMultiplier: 0.78,
  fallGravityMultiplier: 1.5,
  terminalFallSpeed: 17,
  terminalFallDrag: 3.2,
  coyoteTime: 0.12,
  jumpBufferTime: 0.14,
  uprightingTorque: 14,
  radius: 0.36,
  height: 1.72,
  slopeUphillPenalty: 0.72,
  slopeDownhillAssist: 0.22,
  landingRecoveryMinSpeed: 6.5,
  landingRecoveryMaxSpeed: 13.5,
  landingRecoveryMinTime: 0.08,
  landingRecoveryMaxTime: 0.34,
};

/** Exposed locomotion internals for animation/FOV/audio and tests. */
export interface MovementState {
  vx: number;
  vy: number;
  vz: number;
  speed: number;
  sprinting: boolean;
  groundY: number;
  facingYaw: number;
  slopeGrade: number;
  coyoteTimer: number;
  jumpBufferTimer: number;
  landingRecovery: number;
}

export type MovementEmission =
  | { type: "jumped" }
  | { type: "landed"; fallSpeed: number };

const BACKPEDAL_FACTOR = 0.72;
const STRAFE_FACTOR = 0.88;
const TURN_RATE = 10;
/** Ordinary stair risers remain walkable; larger drops still become airborne. */
const MAX_STEP_HEIGHT = 0.34;

/** Multiplier applied to horizontal speed for the measured surface grade.
 * Uphill slows clearly but never stalls normal paths; downhill receives only
 * a small assist so slopes never turn into slides. */
export function slopeSpeedFactor(grade: number, tuning: MovementTuning): number {
  const uphill = 1 - Math.max(0, grade) * tuning.slopeUphillPenalty;
  const downhill = 1 + Math.max(0, -grade) * tuning.slopeDownhillAssist;
  return clamp(uphill * downhill, 0.48, 1.1);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Shortest signed angular distance in radians, wrapped to [-PI, PI]. */
export function shortestAngle(delta: number): number {
  let wrapped = delta % (Math.PI * 2);
  if (wrapped > Math.PI) wrapped -= Math.PI * 2;
  if (wrapped < -Math.PI) wrapped += Math.PI * 2;
  return wrapped;
}

function angleLerp(a: number, b: number, t: number): number {
  let delta = (b - a) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return a + delta * t;
}

/** Camera-relative input projected into world coordinates. yaw 0 faces
 * north (-z); positive moveX moves east (+x). */
export function worldWishDirection(yaw: number, moveX: number, moveZ: number, out: { x: number; z: number }): void {
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  out.x = -sin * moveZ + cos * moveX;
  out.z = -cos * moveZ - sin * moveX;
}

function inputDirection(input: InputFrame): { x: number; z: number; magnitude: number } {
  const magnitude = Math.hypot(input.moveX, input.moveZ);
  if (magnitude <= 1e-4) return { x: 0, z: 0, magnitude: 0 };
  return { x: input.moveX / Math.max(1, magnitude), z: input.moveZ / Math.max(1, magnitude), magnitude: Math.min(1, magnitude) };
}

/**
 * Fixed-step friendly grounded/jumping locomotion. The fixeddt stepping lives
 * in PlayerController; this stepper receives one substep at a time.
 */
export function stepMovement(
  dt: number,
  input: InputFrame,
  collision: CollisionSystem,
  kin: Kinematics,
  mode: MovementMode,
  state: MovementState,
  tuning: MovementTuning,
): { mode: MovementMode; emissions: MovementEmission[] } {
  const emissions: MovementEmission[] = [];
  if (dt <= 0) return { mode, emissions };

  const direction = inputDirection(input);
  const sin = Math.sin(kin.yaw);
  const cos = Math.cos(kin.yaw);
  const forwardX = -sin;
  const forwardZ = -cos;
  const rightX = cos;
  const rightZ = -sin;
  let wishX = forwardX * direction.z + rightX * direction.x;
  let wishZ = forwardZ * direction.z + rightZ * direction.x;
  const wishLength = Math.hypot(wishX, wishZ);
  if (wishLength > 1e-4) {
    wishX /= wishLength;
    wishZ /= wishLength;
  }

  state.sprinting = input.sprint && direction.z > 0;
  let targetSpeed = state.sprinting ? tuning.sprintSpeed : tuning.walkSpeed;
  if (direction.z < 0) targetSpeed *= BACKPEDAL_FACTOR;
  if (direction.z === 0 && direction.x !== 0) targetSpeed *= STRAFE_FACTOR;
  targetSpeed *= direction.magnitude;

  if (mode === "grounded" && wishLength > 1e-4) {
    const ahead = 0.65;
    const here = collision.raycastDown(kin.x, kin.z, kin.y + tuning.height);
    const there = collision.raycastDown(kin.x + wishX * ahead, kin.z + wishZ * ahead, kin.y + tuning.height);
    if (here !== null && there !== null) {
      state.slopeGrade = (there - here) / ahead;
      targetSpeed *= slopeSpeedFactor(state.slopeGrade, tuning);
    } else {
      state.slopeGrade = 0;
    }
  } else {
    state.slopeGrade = 0;
  }

  const control = mode === "grounded" ? 1 : 0.32;
  const accel = tuning.acceleration * control;
  state.vx = approach(state.vx, wishX * targetSpeed, accel * dt);
  state.vz = approach(state.vz, wishZ * targetSpeed, accel * dt);
  if (wishLength <= 1e-4 && mode === "grounded") {
    state.vx = approach(state.vx, 0, tuning.groundDeceleration * dt);
    state.vz = approach(state.vz, 0, tuning.groundDeceleration * dt);
  }

  state.coyoteTimer = mode === "grounded" ? tuning.coyoteTime : Math.max(0, state.coyoteTimer - dt);
  state.jumpBufferTimer = input.jumpPressed ? tuning.jumpBufferTime : Math.max(0, state.jumpBufferTimer - dt);

  if (state.jumpBufferTimer > 0 && state.coyoteTimer > 0) {
    state.vy = tuning.jumpVelocity;
    state.coyoteTimer = 0;
    state.jumpBufferTimer = 0;
    mode = "jumping";
    emissions.push({ type: "jumped" });
  }

  if (mode === "jumping") {
    let gravityScale = state.vy > 0 && input.jumpHeld ? tuning.jumpGravityMultiplier : 1;
    if (state.vy < 0) gravityScale = tuning.fallGravityMultiplier;
    state.vy += tuning.gravity * gravityScale * dt;
    if (!input.jumpHeld && state.vy > 0) state.vy *= Math.pow(tuning.jumpCutMultiplier, dt * 8);
    if (state.vy < -tuning.terminalFallSpeed) {
      state.vy = approach(state.vy, -tuning.terminalFallSpeed, tuning.terminalFallDrag * dt);
    }
  } else {
    state.vy = Math.min(0, state.vy);
  }

  const previousVy = state.vy;
  let nextX = kin.x + state.vx * dt;
  let nextZ = kin.z + state.vz * dt;
  let nextY = kin.y + state.vy * dt;

  const hits = collision.resolveCircle(nextX, nextZ, tuning.radius, nextY);
  for (const hit of hits) {
    if (hit.depth <= 0) continue;
    nextX += hit.normalX * hit.depth;
    nextZ += hit.normalZ * hit.depth;
    const normalSpeed = state.vx * hit.normalX + state.vz * hit.normalZ;
    if (normalSpeed < 0) {
      state.vx -= hit.normalX * normalSpeed;
      state.vz -= hit.normalZ * normalSpeed;
    }
  }

  const groundY = collision.raycastDown(nextX, nextZ, nextY + tuning.height);
  state.groundY = groundY ?? -Infinity;
  if (groundY !== null && nextY <= groundY && state.vy <= 0) {
    if (mode === "jumping") {
      const fallSpeed = Math.max(0, -previousVy);
      emissions.push({ type: "landed", fallSpeed });
      const recovery01 = clamp(
        (fallSpeed - tuning.landingRecoveryMinSpeed) /
          Math.max(0.001, tuning.landingRecoveryMaxSpeed - tuning.landingRecoveryMinSpeed),
        0,
        1,
      );
      state.landingRecovery = lerp(tuning.landingRecoveryMinTime, tuning.landingRecoveryMaxTime, recovery01);
    }
    nextY = groundY;
    state.vy = 0;
    mode = "grounded";
  } else if (groundY !== null && mode === "grounded" && nextY <= groundY + MAX_STEP_HEIGHT) {
    nextY = groundY;
    state.vy = 0;
  } else if (mode === "grounded" && nextY > (groundY ?? -Infinity) + MAX_STEP_HEIGHT) {
    mode = "jumping";
  }

  state.landingRecovery = Math.max(0, state.landingRecovery - dt);
  state.speed = Math.hypot(state.vx, state.vz);

  if (wishLength > 1e-4 && direction.z >= 0) {
    const targetFacing = Math.atan2(-wishX, -wishZ);
    state.facingYaw = angleLerp(state.facingYaw, targetFacing, Math.min(1, TURN_RATE * dt));
  }

  kin.x = nextX;
  kin.y = nextY;
  kin.z = nextZ;
  return { mode, emissions };
}

function approach(value: number, target: number, amount: number): number {
  if (value < target) return Math.min(target, value + amount);
  if (value > target) return Math.max(target, value - amount);
  return target;
}

export type { CollisionHit };
