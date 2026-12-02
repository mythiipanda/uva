import type { InputFrame } from "@/game/core/systems";
import {
  DEFAULT_BINDINGS,
  anyPressed,
  createRawInputState,
  directionFromKeys,
  normalizeInputFrame,
  type InputBindings,
  type RawInputState,
} from "./types";

export interface KeyboardMouseInputOptions {
  bindings?: Partial<InputBindings>;
  preventGameKeys?: boolean;
  dragToLook?: boolean;
  pointerLockOnClick?: boolean;
}

function isTypingTarget(): boolean {
  const el = document.activeElement;
  if (el === null || !(el instanceof HTMLElement)) return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable;
}

export class KeyboardMouseInput {
  private readonly target: HTMLElement;
  private readonly bindings: InputBindings;
  private readonly preventGameKeys: boolean;
  private readonly dragToLook: boolean;
  private readonly pointerLockOnClick: boolean;
  private readonly boundCodes: Set<string>;
  private readonly keys = new Set<string>();
  private readonly edges = new Set<string>();
  private readonly raw: RawInputState = createRawInputState();
  private readonly keyDir = { x: 0, z: 0 };
  private lookDX = 0;
  private lookDY = 0;
  private dragPointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private pointerLocked = false;
  private primaryEdge = false;
  private attached = false;

  constructor(target: HTMLElement, options: KeyboardMouseInputOptions = {}) {
    this.target = target;
    this.bindings = { ...DEFAULT_BINDINGS, ...options.bindings };
    this.preventGameKeys = options.preventGameKeys ?? true;
    this.dragToLook = options.dragToLook ?? true;
    this.pointerLockOnClick = options.pointerLockOnClick ?? false;
    this.boundCodes = new Set<string>();
    for (const list of Object.values(this.bindings)) {
      for (const code of list) this.boundCodes.add(code);
    }
  }

  attach(): void {
    if (this.attached) return;
    this.attached = true;
    window.addEventListener("keydown", this.handleKeyDown);
    window.addEventListener("keyup", this.handleKeyUp);
    window.addEventListener("blur", this.handleBlur);
    this.target.addEventListener("pointerdown", this.handlePointerDown);
    window.addEventListener("pointermove", this.handlePointerMove);
    window.addEventListener("pointerup", this.handlePointerUp);
    window.addEventListener("pointercancel", this.handlePointerUp);
    document.addEventListener("pointerlockchange", this.handleLockChange);
  }

  dispose(): void {
    if (!this.attached) return;
    this.attached = false;
    window.removeEventListener("keydown", this.handleKeyDown);
    window.removeEventListener("keyup", this.handleKeyUp);
    window.removeEventListener("blur", this.handleBlur);
    this.target.removeEventListener("pointerdown", this.handlePointerDown);
    window.removeEventListener("pointermove", this.handlePointerMove);
    window.removeEventListener("pointerup", this.handlePointerUp);
    window.removeEventListener("pointercancel", this.handlePointerUp);
    document.removeEventListener("pointerlockchange", this.handleLockChange);
    this.keys.clear();
    this.edges.clear();
    this.dragPointerId = null;
  }

  get locked(): boolean {
    return this.pointerLocked;
  }

  requestPointerLock(): void {
    const request = this.target.requestPointerLock() as unknown as Promise<void> | undefined;
    request?.catch(() => undefined);
  }

  exitPointerLock(): void {
    if (this.pointerLocked) document.exitPointerLock();
  }

  readFrame(out: InputFrame, joystick?: { x: number; y: number; active: boolean } | null): InputFrame {
    const raw = this.raw;
    directionFromKeys(this.bindings, this.keys, this.keyDir);
    let moveX = this.keyDir.x;
    let moveZ = this.keyDir.z;
    if (joystick && joystick.active) {
      moveX += joystick.x;
      moveZ += joystick.y;
    }
    raw.moveX = moveX;
    raw.moveZ = moveZ;
    raw.sprint = anyPressed(this.bindings.sprint, this.keys);
    raw.jumpHeld = anyPressed(this.bindings.jump, this.keys);
    raw.jumpPressed = anyPressed(this.bindings.jump, this.edges);
    raw.interactPressed = anyPressed(this.bindings.interact, this.edges);
    raw.primaryPressed = this.primaryEdge || anyPressed(this.bindings.primary, this.edges);
    raw.cameraDeltaX = this.lookDX;
    raw.cameraDeltaY = this.lookDY;

    this.edges.clear();
    this.primaryEdge = false;
    this.lookDX = 0;
    this.lookDY = 0;

    return normalizeInputFrame(raw, out);
  }

  private handleKeyDown = (event: KeyboardEvent): void => {
    if (isTypingTarget()) return;
    const code = event.code;
    if (this.boundCodes.has(code) && this.preventGameKeys) event.preventDefault();
    if (!this.boundCodes.has(code)) return;
    if (!this.keys.has(code)) this.edges.add(code);
    this.keys.add(code);
  };

  private handleKeyUp = (event: KeyboardEvent): void => {
    this.keys.delete(event.code);
  };

  private handleBlur = (): void => {
    this.keys.clear();
    this.edges.clear();
    this.dragPointerId = null;
  };

  private handlePointerDown = (event: PointerEvent): void => {
    if (this.pointerLocked) {
      if (event.button === 0) this.primaryEdge = true;
      return;
    }
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (this.pointerLockOnClick && event.pointerType === "mouse") this.requestPointerLock();
    if (!this.dragToLook) return;
    if (this.dragPointerId !== null) return;
    this.dragPointerId = event.pointerId;
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;
  };

  private handlePointerMove = (event: PointerEvent): void => {
    if (this.pointerLocked) {
      this.lookDX += event.movementX;
      this.lookDY += event.movementY;
      return;
    }
    if (this.dragPointerId !== event.pointerId) return;
    this.lookDX += event.clientX - this.lastPointerX;
    this.lookDY += event.clientY - this.lastPointerY;
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;
  };

  private handlePointerUp = (event: PointerEvent): void => {
    if (this.dragPointerId === event.pointerId) this.dragPointerId = null;
  };

  private handleLockChange = (): void => {
    this.pointerLocked = document.pointerLockElement === this.target;
    if (this.pointerLocked) this.dragPointerId = null;
  };
}

export function createKeyboardMouseInput(target: HTMLElement, options?: KeyboardMouseInputOptions): KeyboardMouseInput {
  const input = new KeyboardMouseInput(target, options);
  input.attach();
  return input;
}
