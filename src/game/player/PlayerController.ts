import type { CollisionSystem, InputFrame, PlayerControllerSystem } from "../core/systems";
import type { MovementMode, PlayerTransform } from "@/types/game";
import { DEFAULT_TUNING, stepMovement, type Kinematics, type MovementState, type MovementTuning } from "./movement";
import type { Interactable, InteractionRegistry } from "./interactions";
import { perfAttribution } from "@/game/perf/attribution";

const FIXED_STEP = 1 / 120;
const CAMERA_SENSITIVITY = 0.0024;
const MIN_PITCH = -1.25;
const MAX_PITCH = 1.25;
const EMOTE_SECONDS = 1.4;

export type PlayerEvent =
  | { type: "mode-changed"; mode: MovementMode }
  | { type: "jumped" }
  | { type: "landed"; fallSpeed: number }
  | { type: "interaction-available"; id: string; label: string }
  | { type: "interaction-cleared"; id: string }
  | { type: "interact"; id: string };

export interface PlayerControllerOptions {
  spawn?: Partial<Pick<Kinematics, "x" | "y" | "z" | "yaw" | "pitch">>;
  tuning?: MovementTuning;
  interactions?: InteractionRegistry;
  onEvent?: (event: PlayerEvent) => void;
}

export interface PlayerController extends PlayerControllerSystem {
  readonly transform: PlayerTransform;
  readonly mode: MovementMode;
  readonly state: MovementState;
  readonly activeInteraction: Interactable | null;
  update(dt: number, input: InputFrame, collision: CollisionSystem): void;
  teleport(x: number, z: number, yaw?: number, groundY?: number): void;
  playEmote(id: string): void;
  dispose(): void;
}

/** Grounded walking/running/jumping controller. It intentionally exposes no
 * traversal unlocks, vehicles, grappling, or hidden speed states. */
export function createPlayerController(options: PlayerControllerOptions = {}): PlayerController {
  const tuning = options.tuning ?? DEFAULT_TUNING;
  const kin: Kinematics = {
    x: options.spawn?.x ?? 0,
    y: options.spawn?.y ?? 0,
    z: options.spawn?.z ?? 0,
    yaw: options.spawn?.yaw ?? 0,
    pitch: options.spawn?.pitch ?? 0,
  };
  const state: MovementState = {
    vx: 0,
    vy: 0,
    vz: 0,
    speed: 0,
    sprinting: false,
    groundY: kin.y,
    facingYaw: kin.yaw,
    slopeGrade: 0,
    coyoteTimer: 0,
    jumpBufferTimer: 0,
    landingRecovery: 0,
  };
  const transform: PlayerTransform = {
    x: kin.x,
    y: kin.y,
    z: kin.z,
    yaw: kin.yaw,
    pitch: kin.pitch,
    movementMode: "grounded",
    animation: "idle",
  };

  let mode: MovementMode = "grounded";
  let accumulator = 0;
  let activeInteraction: Interactable | null = null;
  let emote: string | null = null;
  let emoteTimer = 0;
  let disposed = false;

  function emit(event: PlayerEvent): void {
    options.onEvent?.(event);
  }

  function setMode(next: MovementMode): void {
    if (mode === next) return;
    mode = next;
    emit({ type: "mode-changed", mode });
  }

  function refreshInteraction(): void {
    const registry = options.interactions;
    const next = registry?.nearest(kin.x, kin.z) ?? null;
    if (next?.id === activeInteraction?.id) return;
    if (activeInteraction) emit({ type: "interaction-cleared", id: activeInteraction.id });
    activeInteraction = next;
    if (next) emit({ type: "interaction-available", id: next.id, label: next.label });
  }

  function syncTransform(): void {
    transform.x = kin.x;
    transform.y = kin.y;
    transform.z = kin.z;
    transform.yaw = kin.yaw;
    transform.pitch = kin.pitch;
    transform.movementMode = mode;
    if (emote) {
      transform.animation = emote === "wave" ? "wave" : mode === "jumping" ? "jump" : state.speed > 5.3 ? "run" : state.speed > 0.2 ? "walk" : "wave";
    } else if (mode === "jumping") {
      transform.animation = "jump";
    } else if (state.speed > 5.3) {
      transform.animation = "run";
    } else if (state.speed > 0.2) {
      transform.animation = "walk";
    } else {
      transform.animation = "idle";
    }
  }

  function update(dt: number, input: InputFrame, collision: CollisionSystem): void {
    if (disposed) return;
    kin.yaw -= input.cameraDeltaX * CAMERA_SENSITIVITY;
    kin.pitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, kin.pitch - input.cameraDeltaY * CAMERA_SENSITIVITY));
    if (dt <= 0) {
      refreshInteraction();
      syncTransform();
      return;
    }

    accumulator = Math.min(accumulator + dt, 0.25);
    const interactPressed = input.interactPressed;
    const instrumented = perfAttribution.enabled;
    while (accumulator >= FIXED_STEP) {
      if (instrumented) {
        perfAttribution.count("fixedSubsteps");
        perfAttribution.beginPhase("movement-fixed-substeps");
      }
      let result: ReturnType<typeof stepMovement>;
      try {
        result = stepMovement(FIXED_STEP, input, collision, kin, mode, state, tuning);
      } finally {
        if (instrumented) perfAttribution.endPhase("movement-fixed-substeps");
      }
      if (result.mode !== mode) setMode(result.mode);
      for (const emission of result.emissions) {
        if (emission.type === "jumped") emit({ type: "jumped" });
        else emit({ type: "landed", fallSpeed: emission.fallSpeed });
      }
      input = { ...input, jumpPressed: false, interactPressed: false, primaryActionPressed: false, cameraDeltaX: 0, cameraDeltaY: 0 };
      accumulator -= FIXED_STEP;
    }

    if (interactPressed && activeInteraction) emit({ type: "interact", id: activeInteraction.id });
    emoteTimer = Math.max(0, emoteTimer - dt);
    if (emoteTimer <= 0) emote = null;
    refreshInteraction();
    syncTransform();
  }

  function teleport(x: number, z: number, yaw = kin.yaw, groundY?: number): void {
    kin.x = x;
    kin.z = z;
    kin.yaw = yaw;
    state.vx = 0;
    state.vy = 0;
    state.vz = 0;
    state.speed = 0;
    state.coyoteTimer = tuning.coyoteTime;
    state.jumpBufferTimer = 0;
    state.landingRecovery = 0;
    if (groundY !== undefined) {
      kin.y = groundY;
      state.groundY = groundY;
      setMode("grounded");
    } else {
      state.groundY = kin.y;
      setMode("grounded");
    }
    refreshInteraction();
    syncTransform();
  }

  function playEmote(id: string): void {
    emote = id;
    emoteTimer = EMOTE_SECONDS;
    syncTransform();
  }

  function dispose(): void {
    disposed = true;
  }

  return {
    transform,
    get mode() {
      return mode;
    },
    get state() {
      return state;
    },
    get activeInteraction() {
      return activeInteraction;
    },
    update,
    teleport,
    playEmote,
    dispose,
  };
}
