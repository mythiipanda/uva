import type { CollisionSystem } from "@/game/core/systems";
import type { MovementMode } from "@/types/game";

export const FIXED_SUBSTEP = 1 / 120;

/** Sprint multiplier granted by the Grounds stride unlock. */
export const STRIDE_SPEED_FACTOR = 1.15;

export interface MovementTuning {
  walkSpeed: number;
  runSpeed: number;
  rideSpeed: number;
  acceleration: number;
  airAcceleration: number;
  gravity: number;
  jumpVelocity: number;
  jumpCutMultiplier: number;
  terminalVelocity: number;
  coyoteTime: number;
  jumpBuffer: number;
  glideFallSpeed: number;
  glideForwardSpeed: number;
  glideSteerAcceleration: number;
  grappleSpeed: number;
  grappleArriveDistance: number;
  grappleExitBoost: number;
  radius: number;
  height: number;
  stepHeight: number;
  turnSpeed: number;
}

export const DEFAULT_TUNING: MovementTuning = {
  walkSpeed: 4.6,
  runSpeed: 8.4,
  rideSpeed: 11.5,
  acceleration: 42,
  airAcceleration: 18,
  gravity: 26,
  jumpVelocity: 9.2,
  jumpCutMultiplier: 1.9,
  terminalVelocity: 38,
  coyoteTime: 0.12,
  jumpBuffer: 0.14,
  glideFallSpeed: 3.1,
  glideForwardSpeed: 9.5,
  glideSteerAcceleration: 16,
  grappleSpeed: 15,
  grappleArriveDistance: 1.6,
  grappleExitBoost: 4.5,
  radius: 0.36,
  height: 1.7,
  stepHeight: 0.55,
  turnSpeed: 11,
};

export interface GrappleAnchor {
  x: number;
  y: number;
  z: number;
}

export interface MovementState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  facingYaw: number;
  mode: MovementMode;
  grounded: boolean;
  riding: boolean;
  coyote: number;
  bufferedJump: number;
  groundY: number;
  airTime: number;
  grappleX: number;
  grappleY: number;
  grappleZ: number;
}

export interface SpawnPoint {
  x: number;
  z: number;
  y?: number;
  yaw?: number;
}

export function createMovementState(spawn: SpawnPoint): MovementState {
  return {
    x: spawn.x,
    y: spawn.y ?? 0,
    z: spawn.z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: spawn.yaw ?? 0,
    pitch: 0,
    facingYaw: spawn.yaw ?? 0,
    mode: "grounded",
    grounded: true,
    riding: false,
    coyote: 0,
    bufferedJump: 0,
    groundY: 0,
    airTime: 0,
    grappleX: 0,
    grappleY: 0,
    grappleZ: 0,
  };
}

export interface SubstepInput {
  wishX: number;
  wishZ: number;
  speed: number;
  acceleration: number;
  jumpHeld: boolean;
  groundMode: "grounded" | "riding";
}

export interface SubstepEvents {
  leftGround: boolean;
  landed: boolean;
  landedVy: number;
  grappleArrived: boolean;
}

export function worldWishDirection(yaw: number, moveX: number, moveZ: number, out: { x: number; z: number }): void {
  const forwardX = -Math.sin(yaw);
  const forwardZ = -Math.cos(yaw);
  const rightX = Math.cos(yaw);
  const rightZ = -Math.sin(yaw);
  let x = rightX * moveX + forwardX * moveZ;
  let z = rightZ * moveX + forwardZ * moveZ;
  const magnitude = Math.hypot(x, z);
  if (magnitude > 1) {
    x /= magnitude;
    z /= magnitude;
  }
  out.x = x;
  out.z = z;
}

export function approach(current: number, target: number, delta: number): number {
  if (current < target) return Math.min(current + delta, target);
  if (current > target) return Math.max(current - delta, target);
  return target;
}

export function shortestAngle(angle: number): number {
  let a = angle % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function turnToward(current: number, target: number, maxDelta: number): number {
  const diff = shortestAngle(target - current);
  if (Math.abs(diff) <= maxDelta) return target;
  return current + Math.sign(diff) * maxDelta;
}

export function resolveHorizontalCollisions(state: MovementState, collision: CollisionSystem, radius: number): void {
  for (let iteration = 0; iteration < 3; iteration += 1) {
    const hits = collision.resolveCircle(state.x, state.z, radius);
    if (hits.length === 0) return;
    for (const hit of hits) {
      state.x += hit.normalX * hit.depth;
      state.z += hit.normalZ * hit.depth;
      const inward = state.vx * hit.normalX + state.vz * hit.normalZ;
      if (inward < 0) {
        state.vx -= inward * hit.normalX;
        state.vz -= inward * hit.normalZ;
      }
    }
  }
}

export function probeGround(state: MovementState, collision: CollisionSystem, stepHeight: number): number | null {
  const ground = collision.raycastDown(state.x, state.z, state.y + stepHeight);
  if (ground === null) return null;
  if (ground - state.y > stepHeight) return null;
  if (state.y - ground > stepHeight) return null;
  return ground;
}

export function stepSubstep(
  state: MovementState,
  input: SubstepInput,
  collision: CollisionSystem,
  tuning: MovementTuning,
  dt: number,
  events: SubstepEvents,
): void {
  switch (state.mode) {
    case "grounded":
    case "riding": {
      state.vx = approach(state.vx, input.wishX * input.speed, input.acceleration * dt);
      state.vz = approach(state.vz, input.wishZ * input.speed, input.acceleration * dt);
      state.vy = 0;
      state.x += state.vx * dt;
      state.z += state.vz * dt;
      resolveHorizontalCollisions(state, collision, tuning.radius);
      const ground = probeGround(state, collision, tuning.stepHeight);
      if (ground === null) {
        state.grounded = false;
        state.mode = "jumping";
        state.coyote = tuning.coyoteTime;
        events.leftGround = true;
      } else {
        state.y = ground;
        state.groundY = ground;
      }
      break;
    }
    case "jumping": {
      const airAccel = input.acceleration * (tuning.airAcceleration / tuning.acceleration);
      state.vx = approach(state.vx, input.wishX * input.speed, airAccel * dt);
      state.vz = approach(state.vz, input.wishZ * input.speed, airAccel * dt);
      const cut = state.vy > 0 && !input.jumpHeld ? tuning.jumpCutMultiplier : 1;
      state.vy = Math.max(state.vy - tuning.gravity * cut * dt, -tuning.terminalVelocity);
      state.x += state.vx * dt;
      state.y += state.vy * dt;
      state.z += state.vz * dt;
      resolveHorizontalCollisions(state, collision, tuning.radius);
      tryLand(state, collision, tuning, input.groundMode, events);
      break;
    }
    case "gliding": {
      const forwardX = -Math.sin(state.yaw);
      const forwardZ = -Math.cos(state.yaw);
      const targetX = forwardX * tuning.glideForwardSpeed + input.wishX * tuning.glideSteerAcceleration * 0.4;
      const targetZ = forwardZ * tuning.glideForwardSpeed + input.wishZ * tuning.glideSteerAcceleration * 0.4;
      state.vx = approach(state.vx, targetX, tuning.glideSteerAcceleration * dt);
      state.vz = approach(state.vz, targetZ, tuning.glideSteerAcceleration * dt);
      state.vy = approach(state.vy, -tuning.glideFallSpeed, tuning.gravity * 0.75 * dt);
      state.x += state.vx * dt;
      state.y += state.vy * dt;
      state.z += state.vz * dt;
      resolveHorizontalCollisions(state, collision, tuning.radius);
      tryLand(state, collision, tuning, input.groundMode, events);
      break;
    }
    case "grappling": {
      const dx = state.grappleX - state.x;
      const dy = state.grappleY - state.y;
      const dz = state.grappleZ - state.z;
      const distance = Math.hypot(dx, dy, dz);
      if (distance <= tuning.grappleArriveDistance) {
        events.grappleArrived = true;
        state.mode = "jumping";
        state.vy = tuning.grappleExitBoost;
        state.grounded = false;
        break;
      }
      const travel = Math.min(tuning.grappleSpeed * dt, distance);
      const scale = travel / distance;
      state.x += dx * scale;
      state.y += dy * scale;
      state.z += dz * scale;
      state.vx = (dx / distance) * tuning.grappleSpeed;
      state.vy = (dy / distance) * tuning.grappleSpeed;
      state.vz = (dz / distance) * tuning.grappleSpeed;
      resolveHorizontalCollisions(state, collision, tuning.radius);
      break;
    }
  }
}

function tryLand(
  state: MovementState,
  collision: CollisionSystem,
  tuning: MovementTuning,
  groundMode: "grounded" | "riding",
  events: SubstepEvents,
): void {
  if (state.vy > 0) return;
  const ground = probeGround(state, collision, tuning.stepHeight);
  if (ground === null) return;
  if (state.y > ground + 0.02) return;
  events.landed = true;
  events.landedVy = state.vy;
  state.y = ground;
  state.groundY = ground;
  state.vy = 0;
  state.grounded = true;
  state.airTime = 0;
  state.mode = groundMode;
}
