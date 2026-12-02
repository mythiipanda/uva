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
  groundDeceleration: number;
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
  rollThreshold: number;
  rollDuration: number;
  rollBoost: number;
  rollMaxSpeed: number;
  rollSteer: number;
  mantleReach: number;
  mantleProbe: number;
  mantleDuration: number;
  mantleCooldown: number;
  mantleExitSpeed: number;
  mantleMaxRise: number;
  flowCap: number;
  flowHopGain: number;
  flowHopWindow: number;
  flowLandFactor: number;
  flowDecaySprint: number;
  flowDecayIdle: number;
  radius: number;
  height: number;
  stepHeight: number;
  turnSpeed: number;
  slopeUphillPenalty: number;
  slopeDownhillBoost: number;
  slopeFeedbackRate: number;
  landingRecoveryMax: number;
}

export const DEFAULT_TUNING: MovementTuning = {
  walkSpeed: 4.6,
  runSpeed: 8.4,
  rideSpeed: 11.5,
  acceleration: 34,
  groundDeceleration: 44,
  airAcceleration: 12,
  gravity: 31,
  jumpVelocity: 8,
  jumpCutMultiplier: 2.1,
  terminalVelocity: 34,
  coyoteTime: 0.12,
  jumpBuffer: 0.14,
  glideFallSpeed: 3.1,
  glideForwardSpeed: 9.5,
  glideSteerAcceleration: 16,
  grappleSpeed: 15,
  grappleArriveDistance: 1.6,
  grappleExitBoost: 4.5,
  rollThreshold: 14.5,
  rollDuration: 0.55,
  rollBoost: 1.06,
  rollMaxSpeed: 11.5,
  rollSteer: 2.6,
  mantleReach: 2.7,
  mantleProbe: 0.6,
  mantleDuration: 0.3,
  mantleCooldown: 0.4,
  mantleExitSpeed: 3.2,
  mantleMaxRise: 4,
  flowCap: 3.4,
  flowHopGain: 0.75,
  flowHopWindow: 0.16,
  flowLandFactor: 0.5,
  flowDecaySprint: 0.5,
  flowDecayIdle: 5,
  radius: 0.36,
  height: 1.7,
  stepHeight: 0.55,
  turnSpeed: 12,
  slopeUphillPenalty: 1.15,
  slopeDownhillBoost: 0.28,
  slopeFeedbackRate: 10,
  landingRecoveryMax: 0.34,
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
  rollTime: number;
  rollDirX: number;
  rollDirZ: number;
  rollSpeed: number;
  mantleT: number;
  mantleFromX: number;
  mantleFromY: number;
  mantleFromZ: number;
  mantleToX: number;
  mantleToY: number;
  mantleToZ: number;
  mantleCooldown: number;
  flow: number;
  flowStreak: number;
  flowWindow: number;
  speed: number;
  slopeGrade: number;
  landingRecovery: number;
  sprinting: boolean;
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
    rollTime: 0,
    rollDirX: 0,
    rollDirZ: -1,
    rollSpeed: 0,
    mantleT: 0,
    mantleFromX: 0,
    mantleFromY: 0,
    mantleFromZ: 0,
    mantleToX: 0,
    mantleToY: 0,
    mantleToZ: 0,
    mantleCooldown: 0,
    flow: 0,
    flowStreak: 0,
    flowWindow: 0,
    speed: 0,
    slopeGrade: 0,
    landingRecovery: 0,
    sprinting: false,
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

export function slopeSpeedFactor(grade: number, tuning: MovementTuning): number {
  if (grade > 0) return Math.max(0.48, Math.min(1, 1 - grade * tuning.slopeUphillPenalty));
  return Math.min(1.1, Math.max(1, 1 - grade * tuning.slopeDownhillBoost));
}

function approachHorizontal(state: MovementState, targetX: number, targetZ: number, delta: number): void {
  const dx = targetX - state.vx;
  const dz = targetZ - state.vz;
  const distance = Math.hypot(dx, dz);
  if (distance <= delta || distance < 1e-6) {
    state.vx = targetX;
    state.vz = targetZ;
    return;
  }
  const scale = delta / distance;
  state.vx += dx * scale;
  state.vz += dz * scale;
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
    const hits = collision.resolveCircle(state.x, state.z, radius, state.y);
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

/** Probes just ahead of an airborne mover for a crown within mantle range.
 * Requires a committed push toward the ledge so brushing a wall sideways
 * never yanks the player up it. */
function tryStartMantle(
  state: MovementState,
  input: SubstepInput,
  collision: CollisionSystem,
  tuning: MovementTuning,
): void {
  if (state.mantleCooldown > 0 || state.vy > tuning.mantleMaxRise) return;
  const hSpeed = Math.hypot(state.vx, state.vz);
  const wishMag = Math.hypot(input.wishX, input.wishZ);
  let dirX: number;
  let dirZ: number;
  if (hSpeed > 1.2) {
    dirX = state.vx / hSpeed;
    dirZ = state.vz / hSpeed;
  } else if (wishMag > 0.3) {
    dirX = input.wishX / wishMag;
    dirZ = input.wishZ / wishMag;
  } else {
    return;
  }
  if (input.wishX * dirX + input.wishZ * dirZ < 0.2) return;
  const px = state.x + dirX * (tuning.radius + tuning.mantleProbe);
  const pz = state.z + dirZ * (tuning.radius + tuning.mantleProbe);
  const ledge = collision.raycastDown(px, pz, state.y + tuning.mantleReach);
  if (ledge === null) return;
  const rise = ledge - state.y;
  if (rise <= tuning.stepHeight || rise > tuning.mantleReach + 0.6) return;
  state.mantleT = 0;
  state.mantleFromX = state.x;
  state.mantleFromY = state.y;
  state.mantleFromZ = state.z;
  state.mantleToX = px;
  state.mantleToY = ledge;
  state.mantleToZ = pz;
  state.vx = 0;
  state.vy = 0;
  state.vz = 0;
  state.grounded = false;
  state.mode = "mantling";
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
      if (state.rollTime > 0) {
        state.rollTime = Math.max(0, state.rollTime - dt);
        const wishMag = Math.hypot(input.wishX, input.wishZ);
        if (wishMag > 0.25) {
          const dirAngle = Math.atan2(state.rollDirZ, state.rollDirX);
          const wishAngle = Math.atan2(input.wishZ, input.wishX);
          const next = turnToward(dirAngle, wishAngle, tuning.rollSteer * dt);
          state.rollDirX = Math.cos(next);
          state.rollDirZ = Math.sin(next);
        }
        const ease = 0.45 + 0.55 * (state.rollTime / tuning.rollDuration);
        const target = state.rollSpeed * ease;
        approachHorizontal(state, state.rollDirX * target, state.rollDirZ * target, input.acceleration * 1.5 * dt);
      } else {
        const wishMag = Math.hypot(input.wishX, input.wishZ);
        let targetSpeed = input.speed;
        if (wishMag > 0.05) {
          const wishDirX = input.wishX / wishMag;
          const wishDirZ = input.wishZ / wishMag;
          const velocityMag = Math.hypot(state.vx, state.vz);
          const referenceX = velocityMag > 0.5 ? state.vx / velocityMag : wishDirX;
          const referenceZ = velocityMag > 0.5 ? state.vz / velocityMag : wishDirZ;
          const alignment = referenceX * wishDirX + referenceZ * wishDirZ;
          targetSpeed *= slopeSpeedFactor(state.slopeGrade * alignment, tuning);
        }
        const targetX = input.wishX * targetSpeed;
        const targetZ = input.wishZ * targetSpeed;
        const targetMag = Math.hypot(targetX, targetZ);
        const recoveryScale = state.landingRecovery > 0 ? 0.68 : 1;
        const rate = targetMag > 0.05 ? input.acceleration * recoveryScale : tuning.groundDeceleration;
        approachHorizontal(state, targetX, targetZ, rate * dt);
      }
      state.vy = 0;
      const previousX = state.x;
      const previousY = state.y;
      const previousZ = state.z;
      state.x += state.vx * dt;
      state.z += state.vz * dt;
      resolveHorizontalCollisions(state, collision, tuning.radius);
      const ground = probeGround(state, collision, tuning.stepHeight);
      if (ground === null) {
        state.grounded = false;
        state.mode = "jumping";
        state.coyote = tuning.coyoteTime;
        state.rollTime = 0;
        state.slopeGrade *= Math.max(0, 1 - dt * 4);
        events.leftGround = true;
      } else {
        const travel = Math.hypot(state.x - previousX, state.z - previousZ);
        if (travel > 1e-5) {
          const grade = Math.max(-0.75, Math.min(0.75, (ground - previousY) / travel));
          const blend = Math.min(1, tuning.slopeFeedbackRate * dt);
          state.slopeGrade += (grade - state.slopeGrade) * blend;
        } else {
          state.slopeGrade *= Math.max(0, 1 - dt * 2);
        }
        state.y = ground;
        state.groundY = ground;
      }
      break;
    }
    case "jumping": {
      approachHorizontal(state, input.wishX * input.speed, input.wishZ * input.speed, tuning.airAcceleration * dt);
      const cut = state.vy > 0 && !input.jumpHeld ? tuning.jumpCutMultiplier : 1;
      state.vy = Math.max(state.vy - tuning.gravity * cut * dt, -tuning.terminalVelocity);
      state.x += state.vx * dt;
      state.y += state.vy * dt;
      state.z += state.vz * dt;
      resolveHorizontalCollisions(state, collision, tuning.radius);
      tryStartMantle(state, input, collision, tuning);
      if (state.mode === "jumping") {
        tryLand(state, collision, tuning, input.groundMode, events);
      }
      break;
    }
    case "gliding": {
      const forwardX = -Math.sin(state.yaw);
      const forwardZ = -Math.cos(state.yaw);
      const targetX = forwardX * tuning.glideForwardSpeed + input.wishX * tuning.glideSteerAcceleration * 0.4;
      const targetZ = forwardZ * tuning.glideForwardSpeed + input.wishZ * tuning.glideSteerAcceleration * 0.4;
      approachHorizontal(state, targetX, targetZ, tuning.glideSteerAcceleration * dt);
      state.vy = approach(state.vy, -tuning.glideFallSpeed, tuning.gravity * 0.75 * dt);
      state.x += state.vx * dt;
      state.y += state.vy * dt;
      state.z += state.vz * dt;
      resolveHorizontalCollisions(state, collision, tuning.radius);
      tryStartMantle(state, input, collision, tuning);
      if (state.mode === "gliding") {
        tryLand(state, collision, tuning, input.groundMode, events);
      }
      break;
    }
    case "mantling": {
      state.mantleT += dt / tuning.mantleDuration;
      const t = Math.min(1, state.mantleT);
      const ease = 1 - (1 - t) * (1 - t);
      state.x = state.mantleFromX + (state.mantleToX - state.mantleFromX) * ease;
      state.y = state.mantleFromY + (state.mantleToY - state.mantleFromY) * ease;
      state.z = state.mantleFromZ + (state.mantleToZ - state.mantleFromZ) * ease;
      state.vx = 0;
      state.vy = 0;
      state.vz = 0;
      if (state.mantleT >= 1) {
        const dx = state.mantleToX - state.mantleFromX;
        const dz = state.mantleToZ - state.mantleFromZ;
        const d = Math.hypot(dx, dz) || 1;
        state.vx = (dx / d) * tuning.mantleExitSpeed;
        state.vz = (dz / d) * tuning.mantleExitSpeed;
        state.grounded = true;
        state.groundY = state.mantleToY;
        state.mantleCooldown = tuning.mantleCooldown;
        state.mode = input.groundMode;
      }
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
