import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createRouteSequenceDefinitions,
  groundRouteSequenceFrames,
  planRouteSequence,
  ROUTE_SEQUENCE_MIN_FRAMES,
} from "../scripts/lib/route-sequence-proof";
import { createCollisionSystem } from "../src/game/world/collision";
import type { WorldSnapshot } from "../src/types/world";

const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;

describe("route sequence proof planner", () => {
  it("defines the required Lawn, Corner, and control sequences", () => {
    const definitions = createRouteSequenceDefinitions(world);
    expect(definitions.map((definition) => definition.proofRole)).toEqual([
      "lawn-southward",
      "corner-threshold",
      "control",
    ]);
    expect(definitions.every((definition) => definition.positions.length >= ROUTE_SEQUENCE_MIN_FRAMES)).toBe(true);
  });

  it("plans deterministic ordered walking-scale frames with pedestrian-line associations", () => {
    for (const definition of createRouteSequenceDefinitions(world)) {
      const first = planRouteSequence(world, definition);
      expect(planRouteSequence(world, definition)).toEqual(first);
      expect(first.ordered).toBe(true);
      expect(first.frames.length).toBeGreaterThanOrEqual(ROUTE_SEQUENCE_MIN_FRAMES);
      expect(first.path.lengthMeters).toBeGreaterThan(0);
      expect(first.connectivity.method).toBe("curated-ordered-pedestrian-frame-sequence");
      expect(first.connectivity.maxNearestLineDistanceMeters).toBeLessThanOrEqual(30);
      expect(first.connectivity.maxInteriorNearestLineDistanceMeters).toBeLessThanOrEqual(5);
      expect(first.connectivity.lineIds.length).toBeGreaterThan(0);
      for (const [index, frame] of first.frames.entries()) {
        expect(frame.index).toBe(index);
        expect(Number.isFinite(frame.yaw)).toBe(true);
        expect(frame.nearestLineId).not.toBeNull();
        if (index > 0) expect(frame.distanceFromPreviousMeters).toBeGreaterThan(0);
        const forwardX = -Math.sin(frame.yaw);
        const forwardZ = -Math.cos(frame.yaw);
        expect((frame.targetX - frame.x) * forwardX + (frame.targetZ - frame.z) * forwardZ).toBeGreaterThan(0);
      }
    }
  });

  it("keeps every curated capture position outdoor, grounded, and collision-free", () => {
    const collision = createCollisionSystem(world);
    try {
      for (const definition of createRouteSequenceDefinitions(world)) {
        const plan = planRouteSequence(world, definition);
        const grounded = groundRouteSequenceFrames(world, collision, plan.frames);
        expect(grounded).toHaveLength(plan.frames.length);
        for (const frame of grounded) {
          expect(Number.isFinite(frame.groundY)).toBe(true);
          expect(frame.collisionViolation).toBe(false);
          expect(frame.collisionCircleHitIds).toEqual([]);
          expect(frame.collisionCapsuleHitIds).toEqual([]);
        }
      }
    } finally {
      collision.dispose();
    }
  });

  it("uses a compact four-frame straight-line control", () => {
    const control = createRouteSequenceDefinitions(world).find((definition) => definition.proofRole === "control");
    const plan = planRouteSequence(world, control!);
    expect(plan.frames).toHaveLength(4);
    expect(plan.sampling.meanFrameSpacingMeters).toBeLessThan(30);
    expect(plan.frames.every((frame) => frame.nearestLineFeature === "sidewalk")).toBe(true);
  });
});
