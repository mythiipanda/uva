import type { InterfaceCommand, TouchButton } from "@/lib/interface";

export interface TouchJoystickOwner {
  readonly activePointerId: number | null;
  claim(pointerId: number): boolean;
  owns(pointerId: number): boolean;
  release(pointerId: number): boolean;
}

export function createTouchJoystickOwner(): TouchJoystickOwner {
  let activePointerId: number | null = null;
  return {
    get activePointerId() {
      return activePointerId;
    },
    claim(pointerId) {
      if (activePointerId !== null) return false;
      activePointerId = pointerId;
      return true;
    },
    owns(pointerId) {
      return activePointerId === pointerId;
    },
    release(pointerId) {
      if (activePointerId !== pointerId) return false;
      activePointerId = null;
      return true;
    },
  };
}

export function createTouchInteractHandler(
  send: (command: InterfaceCommand) => void,
): () => void {
  return () => send({ type: "interact" });
}

export interface TouchHoldHandlers {
  onPointerDown(): void;
  onPointerUp(): void;
  onPointerCancel(): void;
  onPointerLeave(): void;
}

export function createTouchHoldHandlers(
  send: (command: InterfaceCommand) => void,
  button: TouchButton,
): TouchHoldHandlers {
  const hold = (pressed: boolean) => send({ type: "touch-button", button, pressed });
  return {
    onPointerDown: () => hold(true),
    onPointerUp: () => hold(false),
    onPointerCancel: () => hold(false),
    onPointerLeave: () => hold(false),
  };
}
