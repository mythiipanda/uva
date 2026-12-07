import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createRouteSequenceDefinitions,
  groundRouteSequenceFrames,
  planRouteSequence,
  ROUTE_SEQUENCE_EXPECTED_COUNT,
  ROUTE_SEQUENCE_MIN_FRAMES,
  ROUTE_SEQUENCE_PROOF_SCHEMA_VERSION,
} from "../scripts/lib/route-sequence-proof";
import {
  CENTRAL_TO_MCCORMICK_RESIDENTIAL_EDGE_POSITIONS,
  MCCORMICK_RESIDENTIAL_COURT_LOOP_POSITIONS,
} from "../scripts/lib/central-mccormick-route-evidence";
import { createCollisionSystem } from "../src/game/world/collision";
import type { WorldSnapshot } from "../src/types/world";

const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;

describe("route sequence proof planner", () => {
  it("uses schema v2 for provenance, phase timing, and artifact retention evidence", () => {
    expect(ROUTE_SEQUENCE_PROOF_SCHEMA_VERSION).toBe(2);
    const definitions = createRouteSequenceDefinitions(world);
    expect(definitions.reduce((sum, definition) => sum + definition.positions.length, 0)).toBe(295);
  });

  it("defines the required Lawn, Corner, control, and McCormick sequences", () => {
    const definitions = createRouteSequenceDefinitions(world);
    expect(definitions).toHaveLength(ROUTE_SEQUENCE_EXPECTED_COUNT);
    expect(definitions.map((definition) => definition.proofRole)).toEqual([
      "lawn-southward",
      "corner-threshold",
      "control",
      "mccormick-residential-edge",
      "mccormick-court-loop",
      "scott-stadium-arrival",
      "jpj-arena-arrival",
      "observatory-hill-arrival",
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
        expect(frame.nearestLineDistanceMeters).not.toBeNull();
        if (frame.classification.kind === "intentional-open-space-origin") {
          expect(frame.classification.rationale).toContain("open-space");
          expect(frame.nearestLineDistanceMeters!).toBeLessThanOrEqual(frame.classification.maxNearestLineDistanceMeters!);
        } else {
          expect(frame.classification.kind).toBe("surface-pedestrian-line");
          expect(frame.nearestLineDistanceMeters!).toBeLessThanOrEqual(5);
        }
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

  it("registers the exact McCormick proof positions and open-space classification", () => {
    const definitions = createRouteSequenceDefinitions(world);
    const edge = definitions.find((definition) => definition.proofRole === "mccormick-residential-edge");
    const court = definitions.find((definition) => definition.proofRole === "mccormick-court-loop");
    expect(edge?.positions).toEqual(CENTRAL_TO_MCCORMICK_RESIDENTIAL_EDGE_POSITIONS);
    expect(court?.positions).toEqual(MCCORMICK_RESIDENTIAL_COURT_LOOP_POSITIONS);
    expect(edge?.positions).toHaveLength(33);
    expect(court?.positions).toHaveLength(20);

    const edgePlan = planRouteSequence(world, edge!);
    const courtPlan = planRouteSequence(world, court!);
    expect(edgePlan.path.lengthMeters).toBeCloseTo(833.881, 3);
    expect(courtPlan.path.lengthMeters).toBeCloseTo(479.237, 3);
    expect(edgePlan.frames).toHaveLength(33);
    expect(courtPlan.frames).toHaveLength(20);
    expect(edgePlan.frames[0]?.classification.kind).toBe("intentional-open-space-origin");
    expect(edgePlan.frames[0]?.nearestLineDistanceMeters).toBeCloseTo(29.227, 3);
    expect(edgePlan.connectivity.maxInteriorNearestLineDistanceMeters).toBeLessThanOrEqual(1.482);
    expect(courtPlan.connectivity.maxNearestLineDistanceMeters).toBe(0);
    expect(courtPlan.frames.every((frame) => frame.classification.kind === "surface-pedestrian-line")).toBe(true);
  });

  it("uses a compact four-frame straight-line control", () => {
    const control = createRouteSequenceDefinitions(world).find((definition) => definition.proofRole === "control");
    const plan = planRouteSequence(world, control!);
    expect(plan.frames).toHaveLength(4);
    expect(plan.sampling.meanFrameSpacingMeters).toBeLessThan(30);
    expect(plan.frames.every((frame) => frame.nearestLineFeature === "sidewalk")).toBe(true);
  });
});
