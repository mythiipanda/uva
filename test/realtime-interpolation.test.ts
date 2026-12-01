import { describe, expect, it } from "vitest";
import type { PlayerTransform } from "../src/types/game";
import { TransformInterpolationBuffer } from "../src/game/net/interpolation";

function transform(overrides: Partial<PlayerTransform>): PlayerTransform {
  return {
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    pitch: 0,
    movementMode: "grounded",
    animation: "walk",
    ...overrides,
  };
}

describe("TransformInterpolationBuffer", () => {
  it("interpolates position and rotation halfway between two samples", () => {
    const buffer = new TransformInterpolationBuffer({ delayMs: 100 });
    buffer.addSample(transform({ x: 0, z: 0, yaw: (350 * Math.PI) / 180, pitch: 0, animation: "walk" }), 900, 1000);
    buffer.addSample(transform({ x: 10, z: -4, yaw: (10 * Math.PI) / 180, pitch: 0.2, animation: "run" }), 1000, 1100);

    const sample = buffer.sample(1150);
    expect(sample).not.toBeNull();
    expect(sample?.x).toBeCloseTo(5);
    expect(sample?.z).toBeCloseTo(-2);
    expect(sample?.pitch).toBeCloseTo(0.1);
    expect(sample?.yaw).toBeCloseTo(Math.PI * 2);
    expect(sample?.animation).toBe("run");
  });

  it("uses local receive order even when samples arrive out of order", () => {
    const buffer = new TransformInterpolationBuffer({ delayMs: 100 });
    buffer.addSample(transform({ x: 10 }), 1000, 1100);
    buffer.addSample(transform({ x: 0 }), 900, 1000);

    expect(buffer.sample(1150)?.x).toBeCloseTo(5);
  });

  it("clamps to the newest sample instead of extrapolating", () => {
    const buffer = new TransformInterpolationBuffer({ delayMs: 100 });
    buffer.addSample(transform({ x: 0 }), 900, 1000);
    buffer.addSample(transform({ x: 10, movementMode: "jumping", animation: "jump" }), 1000, 1100);

    const sample = buffer.sample(1400);
    expect(sample?.x).toBe(10);
    expect(sample?.movementMode).toBe("jumping");
    expect(sample?.animation).toBe("jump");
  });

  it("drops the oldest samples when the buffer is full", () => {
    const buffer = new TransformInterpolationBuffer({ delayMs: 100, maxSamples: 2 });
    buffer.addSample(transform({ x: 0 }), 900, 1000);
    buffer.addSample(transform({ x: 10 }), 1000, 1100);
    buffer.addSample(transform({ x: 20 }), 1100, 1200);

    expect(buffer.sample(1100)?.x).toBe(10);
  });

  it("returns null before the first sample", () => {
    expect(new TransformInterpolationBuffer().sample(1000)).toBeNull();
  });
});
