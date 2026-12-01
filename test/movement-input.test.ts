import { describe, expect, it } from "vitest";
import {
  DEFAULT_BINDINGS,
  anyPressed,
  axisFromKeys,
  createInputFrame,
  createRawInputState,
  directionFromKeys,
  normalizeInputFrame,
} from "../src/game/input/types";
import { computeJoystickVector } from "../src/game/input/VirtualJoystick";

describe("input normalization", () => {
  it("clamps diagonal input to unit magnitude", () => {
    const raw = createRawInputState();
    raw.moveX = 1;
    raw.moveZ = 1;
    const frame = createInputFrame();
    normalizeInputFrame(raw, frame);
    expect(Math.hypot(frame.moveX, frame.moveZ)).toBeCloseTo(1, 5);
    expect(frame.moveX).toBeCloseTo(Math.SQRT1_2, 4);
    expect(frame.moveZ).toBeCloseTo(Math.SQRT1_2, 4);
  });

  it("clamps oversized analog input", () => {
    const raw = createRawInputState();
    raw.moveX = 3.4;
    raw.moveZ = 0;
    const frame = createInputFrame();
    normalizeInputFrame(raw, frame);
    expect(frame.moveX).toBe(1);
    expect(frame.moveZ).toBe(0);
  });

  it("passes through edge and camera fields", () => {
    const raw = createRawInputState();
    raw.jumpPressed = true;
    raw.jumpHeld = true;
    raw.interactPressed = true;
    raw.primaryPressed = true;
    raw.sprint = true;
    raw.cameraDeltaX = 42;
    raw.cameraDeltaY = -17;
    const frame = createInputFrame();
    normalizeInputFrame(raw, frame);
    expect(frame.jumpPressed).toBe(true);
    expect(frame.jumpHeld).toBe(true);
    expect(frame.interactPressed).toBe(true);
    expect(frame.primaryActionPressed).toBe(true);
    expect(frame.sprint).toBe(true);
    expect(frame.cameraDeltaX).toBe(42);
    expect(frame.cameraDeltaY).toBe(-17);
  });

  it("derives direction from key bindings", () => {
    const keys = new Set(["KeyW", "KeyD"]);
    const out = { x: 0, z: 0 };
    directionFromKeys(DEFAULT_BINDINGS, keys, out);
    expect(out.x).toBe(1);
    expect(out.z).toBe(1);
  });

  it("opposing keys cancel on an axis", () => {
    const keys = new Set(["KeyA", "KeyD", "ArrowUp"]);
    expect(axisFromKeys(DEFAULT_BINDINGS.right, DEFAULT_BINDINGS.left, keys)).toBe(0);
    expect(axisFromKeys(DEFAULT_BINDINGS.forward, DEFAULT_BINDINGS.back, keys)).toBe(1);
  });

  it("matches any bound key", () => {
    expect(anyPressed(DEFAULT_BINDINGS.jump, new Set(["Space"]))).toBe(true);
    expect(anyPressed(DEFAULT_BINDINGS.forward, new Set(["ArrowUp"]))).toBe(true);
    expect(anyPressed(DEFAULT_BINDINGS.forward, new Set(["KeyS"]))).toBe(false);
  });
});

describe("joystick vector", () => {
  const out = { x: 0, y: 0 };

  it("returns zero inside the deadzone", () => {
    computeJoystickVector(4, -3, 60, 0.2, out);
    expect(out.x).toBe(0);
    expect(out.y).toBe(0);
  });

  it("clamps to unit magnitude beyond the radius", () => {
    computeJoystickVector(300, 0, 60, 0.1, out);
    expect(out.x).toBeCloseTo(1, 4);
    expect(out.y).toBeCloseTo(0, 4);
  });

  it("maps screen-up drag to positive forward", () => {
    computeJoystickVector(0, -60, 60, 0.1, out);
    expect(out.y).toBeGreaterThan(0.95);
    expect(out.x).toBeCloseTo(0, 4);
  });

  it("keeps direction proportional inside the radius", () => {
    computeJoystickVector(45, 0, 60, 0.1, out);
    expect(out.x).toBeGreaterThan(0.4);
    expect(out.x).toBeLessThan(1);
    expect(out.y).toBeCloseTo(0, 4);
  });
});
