import type { CollisionSystem, InputFrame, PlayerControllerSystem } from "@/game/core/systems";
import type { MovementMode, PlayerTransform } from "@/types/game";
import {
  DEFAULT_TUNING,
  FIXED_SUBSTEP,
  STRIDE_SPEED_FACTOR,
  createMovementState,
  stepSubstep,
  turnToward,
  worldWishDirection,
  type GrappleAnchor,
  type MovementState,
  type MovementTuning,
  type SpawnPoint,
  type SubstepEvents,
  type SubstepInput,
} from "./movement";
import type { Interactable, InteractionRegistry } from "./interactions";

export type PlayerEvent =
  | { type: "jumped" }
  | { type: "landed"; fallSpeed: number }
  | { type: "rolled"; fallSpeed: number }
  | { type: "flow-streak"; count: number }
  | { type: "mode-changed"; mode: MovementMode; previous: MovementMode }
  | { type: "interact"; id: string }
  | { type: "primary-action" }
  | { type: "interaction-available"; id: string; label: string }
  | { type: "interaction-cleared" };

export interface GrapplePoint extends GrappleAnchor {
  id?: string;
  radius?: number;
}

export interface PlayerControllerOptions {
  spawn?: SpawnPoint;
  tuning?: Partial<MovementTuning>;
  glideUnlocked?: boolean;
  /** Sprint speed bonus earned by hearing every Grounds echo. */
  strideUnlocked?: boolean;
  lookSensitivity?: number;
  invertY?: boolean;
  pitchLimit?: number;
  interactions?: InteractionRegistry;
  grapplePoints?: readonly GrapplePoint[];
  onEvent?: (event: PlayerEvent) => void;
}

export interface PlayerController extends PlayerControllerSystem {
  readonly transform: PlayerTransform;
  readonly state: MovementState;
  readonly mode: MovementMode;
  readonly riding: boolean;
  readonly activeInteraction: Interactable | null;
  setGlideUnlocked(unlocked: boolean): void;
  setStrideUnlocked(unlocked: boolean): void;
  playEmote(kind: "wave", durationSeconds?: number): void;
  startRiding(): boolean;
  stopRiding(): void;
  beginGrapple(point: GrappleAnchor): boolean;
  cancelGrapple(): void;
  nearestGrapplePoint(maxDistance: number): GrapplePoint | null;
  setGrapplePoints(points: readonly GrapplePoint[]): void;
}

const MAX_SUBSTEPS = 12;
const TELEPORT_PROBE_HEIGHT = 12;

class DefaultPlayerController implements PlayerController {
  readonly transform: PlayerTransform = {
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    pitch: 0,
    movementMode: "grounded",
    animation: "idle",
  };
  readonly state: MovementState;

  activeInteraction: Interactable | null = null;

  private readonly tuning: MovementTuning;
  private readonly sensitivity: number;
  private readonly invertY: boolean;
  private readonly pitchLimit: number;
  private readonly interactions: InteractionRegistry | null;
  private grapplePoints: readonly GrapplePoint[];
  private readonly onEvent: ((event: PlayerEvent) => void) | undefined;
  private readonly wish = { x: 0, z: 0 };
  private readonly substep: SubstepInput = {
    wishX: 0,
    wishZ: 0,
    speed: 0,
    acceleration: 0,
    jumpHeld: false,
    groundMode: "grounded",
  };
  private readonly events: SubstepEvents = {
    leftGround: false,
    landed: false,
    landedVy: 0,
    grappleArrived: false,
  };

  private glideUnlocked: boolean;
  private strideUnlocked: boolean;
  private emoteTimer = 0;
  private pendingGroundSnap = false;
  private disposed = false;

  constructor(options: PlayerControllerOptions = {}) {
    this.state = createMovementState(options.spawn ?? { x: 0, z: 0 });
    this.tuning = { ...DEFAULT_TUNING, ...options.tuning };
    this.sensitivity = options.lookSensitivity ?? 0.0038;
    this.invertY = options.invertY ?? false;
    this.pitchLimit = options.pitchLimit ?? 1.35;
    this.interactions = options.interactions ?? null;
    this.grapplePoints = options.grapplePoints ?? [];
    this.onEvent = options.onEvent;
    this.glideUnlocked = options.glideUnlocked ?? false;
    this.strideUnlocked = options.strideUnlocked ?? false;
    this.writeTransform();
  }

  get mode(): MovementMode {
    return this.state.mode;
  }

  get riding(): boolean {
    return this.state.riding;
  }

  update(dt: number, input: InputFrame, collision: CollisionSystem): void {
    if (this.disposed) return;
    const state = this.state;
    const tuning = this.tuning;
    const clampedDt = Math.min(Math.max(dt, 0), 0.1);

    state.yaw -= input.cameraDeltaX * this.sensitivity;
    const pitchDelta = input.cameraDeltaY * this.sensitivity * (this.invertY ? 1 : -1);
    state.pitch = Math.min(this.pitchLimit, Math.max(-this.pitchLimit, state.pitch + pitchDelta));

    if (this.pendingGroundSnap) {
      this.pendingGroundSnap = false;
      const ground = collision.raycastDown(state.x, state.z, state.y + TELEPORT_PROBE_HEIGHT);
      if (ground !== null) {
        state.y = ground;
        state.groundY = ground;
        state.grounded = true;
      }
    }

    if (input.jumpPressed) {
      state.bufferedJump = tuning.jumpBuffer;
      if (state.mode === "gliding") {
        this.setMode("jumping");
      } else if (state.mode === "grappling") {
        this.setMode("jumping");
      } else if (this.glideUnlocked && state.mode === "jumping" && state.vy < 1) {
        this.setMode("gliding");
      }
    }
    const canJump =
      (state.grounded || state.coyote > 0) &&
      state.mode !== "gliding" &&
      state.mode !== "grappling" &&
      state.mode !== "mantling";
    if (state.bufferedJump > 0 && canJump) {
      state.riding = false;
      state.vy = tuning.jumpVelocity;
      state.grounded = false;
      state.coyote = 0;
      state.bufferedJump = 0;
      this.setMode("jumping");
      this.emit({ type: "jumped" });
      const hopSpeed = Math.hypot(state.vx, state.vz);
      if (state.flowWindow > 0 && input.sprint && hopSpeed > tuning.walkSpeed) {
        state.flow = Math.min(tuning.flowCap, state.flow + tuning.flowHopGain);
        state.flowStreak += 1;
        this.emit({ type: "flow-streak", count: state.flowStreak });
      }
    }
    if (input.interactPressed && this.activeInteraction !== null) {
      this.emit({ type: "interact", id: this.activeInteraction.id });
    }
    if (input.primaryActionPressed) {
      this.emit({ type: "primary-action" });
    }

    state.coyote = Math.max(0, state.coyote - clampedDt);
    state.bufferedJump = Math.max(0, state.bufferedJump - clampedDt);
    state.mantleCooldown = Math.max(0, state.mantleCooldown - clampedDt);
    state.flowWindow = Math.max(0, state.flowWindow - clampedDt);
    state.landingRecovery = Math.max(0, state.landingRecovery - clampedDt);
    this.emoteTimer = Math.max(0, this.emoteTimer - clampedDt);
    if (!state.grounded) state.airTime += clampedDt;

    worldWishDirection(state.yaw, input.moveX, input.moveZ, this.wish);
    const wishMag = Math.hypot(this.wish.x, this.wish.z);
    const sprintMoving = input.sprint && wishMag > 0.15;
    state.sprinting = sprintMoving;
    if (state.grounded && state.rollTime <= 0) {
      const decay = sprintMoving ? tuning.flowDecaySprint : tuning.flowDecayIdle;
      state.flow = Math.max(0, state.flow - decay * clampedDt);
      if (state.flow <= 0) state.flowStreak = 0;
    }

    const sub = this.substep;
    sub.wishX = this.wish.x;
    sub.wishZ = this.wish.z;
    const stride = this.strideUnlocked ? STRIDE_SPEED_FACTOR : 1;
    const baseSpeed = state.riding
      ? tuning.rideSpeed * (input.sprint ? 1.15 : 1)
      : input.sprint
        ? tuning.runSpeed * stride
        : tuning.walkSpeed;
    sub.speed = input.sprint ? baseSpeed + state.flow : baseSpeed;
    sub.acceleration = tuning.acceleration;
    sub.jumpHeld = input.jumpHeld;
    sub.groundMode = state.riding ? "riding" : "grounded";

    let remaining = clampedDt;
    let iterations = 0;
    while (remaining > 1e-6 && iterations < MAX_SUBSTEPS) {
      const h = Math.min(remaining, FIXED_SUBSTEP);
      remaining -= h;
      iterations += 1;
      const previousMode = state.mode;
      const events = this.events;
      events.leftGround = false;
      events.landed = false;
      events.landedVy = 0;
      events.grappleArrived = false;
      stepSubstep(state, sub, collision, tuning, h, events);
      if (events.landed) {
        this.onLanded(-events.landedVy);
        this.emit({ type: "landed", fallSpeed: -events.landedVy });
      }
      if (state.mode !== previousMode) {
        this.emit({ type: "mode-changed", mode: state.mode, previous: previousMode });
      }
    }

    const horizontalSpeed = Math.hypot(state.vx, state.vz);
    state.speed = horizontalSpeed;
    let facingTarget = state.facingYaw;
    if (state.mode === "gliding") {
      facingTarget = state.yaw;
    } else if (state.mode === "grappling") {
      facingTarget = Math.atan2(-(state.grappleX - state.x), -(state.grappleZ - state.z));
    } else if (state.mode === "mantling") {
      facingTarget = Math.atan2(-(state.mantleToX - state.x), -(state.mantleToZ - state.z));
    } else if (state.rollTime > 0) {
      facingTarget = Math.atan2(-state.rollDirX, -state.rollDirZ);
    } else if (horizontalSpeed > 0.4) {
      const backpedaling = input.moveZ < -0.2 && Math.abs(input.moveX) < 0.35 && !input.sprint;
      facingTarget = backpedaling ? state.yaw : Math.atan2(-state.vx, -state.vz);
    }
    const turnRate = state.grounded ? tuning.turnSpeed : tuning.turnSpeed * 0.55;
    state.facingYaw = turnToward(state.facingYaw, facingTarget, turnRate * clampedDt);

    this.updateInteractions();
    this.writeTransform();
  }

  teleport(x: number, z: number, yaw?: number, groundY?: number): void {
    const state = this.state;
    state.x = x;
    state.y = groundY ?? state.groundY;
    state.groundY = state.y;
    state.z = z;
    state.vx = 0;
    state.vy = 0;
    state.vz = 0;
    if (yaw !== undefined) {
      state.yaw = yaw;
      state.facingYaw = yaw;
    }
    state.grounded = true;
    state.mode = state.riding ? "riding" : "grounded";
    state.coyote = 0;
    state.bufferedJump = 0;
    state.rollTime = 0;
    state.mantleT = 0;
    state.mantleCooldown = 0;
    state.flow = 0;
    state.flowStreak = 0;
    state.flowWindow = 0;
    state.speed = 0;
    state.slopeGrade = 0;
    state.landingRecovery = 0;
    state.sprinting = false;
    this.pendingGroundSnap = true;
    this.writeTransform();
  }

  setGlideUnlocked(unlocked: boolean): void {
    this.glideUnlocked = unlocked;
    if (!unlocked && this.state.mode === "gliding") {
      this.setMode("jumping");
    }
  }

  setStrideUnlocked(unlocked: boolean): void {
    this.strideUnlocked = unlocked;
  }

  playEmote(kind: "wave", durationSeconds = 1.6): void {
    this.emoteTimer = durationSeconds;
    this.writeTransform();
  }

  startRiding(): boolean {
    const state = this.state;
    if (!state.grounded || state.mode !== "grounded") return false;
    state.riding = true;
    this.setMode("riding");
    return true;
  }

  stopRiding(): void {
    this.state.riding = false;
    if (this.state.mode === "riding") {
      this.setMode("grounded");
    }
  }

  beginGrapple(point: GrappleAnchor): boolean {
    const state = this.state;
    if (state.mode === "mantling") return false;
    state.grappleX = point.x;
    state.grappleY = point.y;
    state.grappleZ = point.z;
    state.grounded = false;
    state.riding = false;
    state.coyote = 0;
    state.rollTime = 0;
    this.setMode("grappling");
    return true;
  }

  cancelGrapple(): void {
    if (this.state.mode === "grappling") {
      this.setMode("jumping");
    }
  }

  nearestGrapplePoint(maxDistance: number): GrapplePoint | null {
    const state = this.state;
    let best: GrapplePoint | null = null;
    let bestDistanceSq = Infinity;
    for (const point of this.grapplePoints) {
      const reach = point.radius ?? maxDistance;
      const dx = point.x - state.x;
      const dy = point.y - state.y;
      const dz = point.z - state.z;
      const distanceSq = dx * dx + dy * dy + dz * dz;
      if (distanceSq <= reach * reach && distanceSq < bestDistanceSq) {
        best = point;
        bestDistanceSq = distanceSq;
      }
    }
    return best;
  }

  dispose(): void {
    this.disposed = true;
  }

  setGrapplePoints(points: readonly GrapplePoint[]): void {
    this.grapplePoints = points;
  }

  private onLanded(fallSpeed: number): void {
    const state = this.state;
    const tuning = this.tuning;
    const hSpeed = Math.hypot(state.vx, state.vz);
    if (hSpeed > tuning.runSpeed) {
      state.flow = Math.min(tuning.flowCap, state.flow + (hSpeed - tuning.runSpeed) * tuning.flowLandFactor);
    }
    state.flowWindow = tuning.flowHopWindow;
    if (fallSpeed >= tuning.rollThreshold) {
      this.startRoll(fallSpeed);
    } else {
      const severity = Math.min(1, Math.max(0, (fallSpeed - 5.5) / 9));
      if (severity > 0) {
        state.landingRecovery = Math.max(state.landingRecovery, severity * tuning.landingRecoveryMax);
        const speedScale = 1 - severity * 0.22;
        state.vx *= speedScale;
        state.vz *= speedScale;
      }
    }
  }

  private startRoll(fallSpeed: number): void {
    const state = this.state;
    const tuning = this.tuning;
    const speed = Math.hypot(state.vx, state.vz);
    if (speed > 0.5) {
      state.rollDirX = state.vx / speed;
      state.rollDirZ = state.vz / speed;
    } else {
      state.rollDirX = -Math.sin(state.facingYaw);
      state.rollDirZ = -Math.cos(state.facingYaw);
    }
    state.rollTime = tuning.rollDuration;
    state.rollSpeed = Math.min(Math.max(speed * tuning.rollBoost, tuning.runSpeed * 0.85), tuning.rollMaxSpeed);
    state.flow = Math.min(tuning.flowCap, state.flow + 0.5 + fallSpeed * tuning.flowLandFactor * 0.25);
    state.riding = false;
    if (state.mode === "riding") this.setMode("grounded");
    this.emit({ type: "rolled", fallSpeed });
  }

  private setMode(next: MovementMode): void {
    const previous = this.state.mode;
    if (previous === next) return;
    this.state.mode = next;
    this.emit({ type: "mode-changed", mode: next, previous });
  }

  private updateInteractions(): void {
    if (
      this.interactions === null ||
      this.state.mode === "grappling" ||
      this.state.mode === "mantling"
    ) {
      if (this.activeInteraction !== null) {
        this.activeInteraction = null;
        this.emit({ type: "interaction-cleared" });
      }
      return;
    }
    const next = this.interactions.nearest(this.state.x, this.state.z);
    if (next?.id === this.activeInteraction?.id) return;
    this.activeInteraction = next;
    if (next === null) {
      this.emit({ type: "interaction-cleared" });
    } else {
      this.emit({ type: "interaction-available", id: next.id, label: next.label });
    }
  }

  private writeTransform(): void {
    const state = this.state;
    const transform = this.transform;
    transform.x = state.x;
    transform.y = state.y;
    transform.z = state.z;
    transform.yaw = state.yaw;
    transform.pitch = state.pitch;
    transform.movementMode = state.mode;
    transform.animation = this.selectAnimation();
  }

  private selectAnimation(): PlayerTransform["animation"] {
    const state = this.state;
    const speed = Math.hypot(state.vx, state.vz);
    if (this.emoteTimer > 0 && state.mode === "grounded" && speed < 0.6) return "wave";
    switch (state.mode) {
      case "grounded":
        if (state.rollTime > 0) return "roll";
        if (speed < 0.35) return "idle";
        return speed > this.tuning.walkSpeed * 1.18 ? "run" : "walk";
      case "riding":
        return "ride";
      case "gliding":
        return "glide";
      case "mantling":
      case "grappling":
      case "jumping":
        return "jump";
    }
  }

  private emit(event: PlayerEvent): void {
    this.onEvent?.(event);
  }
}

export function createPlayerController(options: PlayerControllerOptions = {}): PlayerController {
  return new DefaultPlayerController(options);
}
