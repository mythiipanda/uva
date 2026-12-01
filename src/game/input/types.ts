import type { InputFrame } from "@/game/core/systems";

export interface InputBindings {
  forward: readonly string[];
  back: readonly string[];
  left: readonly string[];
  right: readonly string[];
  sprint: readonly string[];
  jump: readonly string[];
  interact: readonly string[];
  primary: readonly string[];
}

export const DEFAULT_BINDINGS: InputBindings = {
  forward: ["KeyW", "ArrowUp"],
  back: ["KeyS", "ArrowDown"],
  left: ["KeyA", "ArrowLeft"],
  right: ["KeyD", "ArrowRight"],
  sprint: ["ShiftLeft", "ShiftRight"],
  jump: ["Space"],
  interact: ["KeyE", "KeyF"],
  primary: ["Enter"],
};

export interface RawInputState {
  moveX: number;
  moveZ: number;
  sprint: boolean;
  jumpPressed: boolean;
  jumpHeld: boolean;
  interactPressed: boolean;
  primaryPressed: boolean;
  cameraDeltaX: number;
  cameraDeltaY: number;
}

export function createInputFrame(): InputFrame {
  return {
    moveX: 0,
    moveZ: 0,
    sprint: false,
    jumpPressed: false,
    jumpHeld: false,
    interactPressed: false,
    primaryActionPressed: false,
    cameraDeltaX: 0,
    cameraDeltaY: 0,
  };
}

export function createRawInputState(): RawInputState {
  return {
    moveX: 0,
    moveZ: 0,
    sprint: false,
    jumpPressed: false,
    jumpHeld: false,
    interactPressed: false,
    primaryPressed: false,
    cameraDeltaX: 0,
    cameraDeltaY: 0,
  };
}

export function anyPressed(codes: readonly string[], keys: ReadonlySet<string>): boolean {
  for (const code of codes) {
    if (keys.has(code)) return true;
  }
  return false;
}

export function axisFromKeys(positive: readonly string[], negative: readonly string[], keys: ReadonlySet<string>): number {
  const pos = anyPressed(positive, keys) ? 1 : 0;
  const neg = anyPressed(negative, keys) ? 1 : 0;
  return pos - neg;
}

export function directionFromKeys(
  bindings: InputBindings,
  keys: ReadonlySet<string>,
  out: { x: number; z: number },
): { x: number; z: number } {
  out.x = axisFromKeys(bindings.right, bindings.left, keys);
  out.z = axisFromKeys(bindings.forward, bindings.back, keys);
  return out;
}

export function normalizeInputFrame(raw: RawInputState, out: InputFrame): InputFrame {
  const magnitude = Math.hypot(raw.moveX, raw.moveZ);
  if (magnitude > 1) {
    out.moveX = raw.moveX / magnitude;
    out.moveZ = raw.moveZ / magnitude;
  } else {
    out.moveX = raw.moveX;
    out.moveZ = raw.moveZ;
  }
  if (out.moveX !== 0 && Math.abs(out.moveX) < 1e-4) out.moveX = 0;
  if (out.moveZ !== 0 && Math.abs(out.moveZ) < 1e-4) out.moveZ = 0;
  out.sprint = raw.sprint;
  out.jumpPressed = raw.jumpPressed;
  out.jumpHeld = raw.jumpHeld;
  out.interactPressed = raw.interactPressed;
  out.primaryActionPressed = raw.primaryPressed;
  out.cameraDeltaX = raw.cameraDeltaX;
  out.cameraDeltaY = raw.cameraDeltaY;
  return out;
}
