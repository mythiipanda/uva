import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createCollisionSystem } from "../src/game/world/collision";
import { collectMeasuredStairRuns } from "../src/game/world/steps";
import { createCachedTerrainSampler } from "../src/game/world/terrain";
import {
  createTerrainSampler,
  evaluateNewCabellWalkwayTerrainGrading,
  NEW_CABELL_CURVED_WALKWAY_PROFILE,
  NEW_CABELL_NORTH_CONNECTOR_PROFILE,
  NEW_CABELL_WALKWAY_TERRAIN_GRADING,
  NEW_CABELL_WEST_UPPER_FOOTWAY_PROFILE,
} from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;

function line(id: string) {
  const found = world.lines.find((candidate) => candidate.id === id);
  expect(found, id).toBeTruthy();
  return found!;
}

describe("New Cabell narrow walkway terrain grading", () => {
  it("supports the measured curved footway and short north connector at their exact vertices", () => {
    const sampler = createTerrainSampler(world.terrain);
    for (const node of NEW_CABELL_CURVED_WALKWAY_PROFILE) {
      expect(Math.abs(sampler.sampleHeight(node.x, node.z) - node.elevation), `${node.x},${node.z}`).toBeLessThanOrEqual(0.075);
    }
    for (const node of NEW_CABELL_NORTH_CONNECTOR_PROFILE) {
      expect(Math.abs(sampler.sampleHeight(node.x, node.z) - node.elevation), `${node.x},${node.z}`).toBeLessThanOrEqual(0.075);
    }
    for (const node of NEW_CABELL_WEST_UPPER_FOOTWAY_PROFILE) {
      expect(Math.abs(sampler.sampleHeight(node.x, node.z) - node.elevation), `${node.x},${node.z}`).toBeLessThanOrEqual(0.075);
    }

    const connector = line("w879956818");
    expect(connector.points[0]![0]).toBeCloseTo(-141.5, 10);
    expect(connector.points[0]![1]).toBeCloseTo(333.7, 10);
    expect(connector.points[1]![0]).toBeCloseTo(-140.8, 10);
    expect(connector.points[1]![1]).toBeCloseTo(331.9, 10);
    expect(sampler.sampleHeight(-141.15, 332.8)).toBeGreaterThan(-14.9);
    expect(sampler.sampleHeight(-141.15, 332.8)).toBeLessThan(-14.7);
  });

  it("keeps the operator narrow and leaves the outer south slope bit-exact", () => {
    expect(NEW_CABELL_WALKWAY_TERRAIN_GRADING.footwayHalfWidthMeters).toBeLessThanOrEqual(1.04);
    expect(NEW_CABELL_WALKWAY_TERRAIN_GRADING.footwayTransitionMeters).toBeLessThanOrEqual(1.8);
    expect(NEW_CABELL_WALKWAY_TERRAIN_GRADING.stairHalfWidthMeters).toBeLessThanOrEqual(1.28);
    expect(NEW_CABELL_WALKWAY_TERRAIN_GRADING.stairTransitionMeters).toBeLessThanOrEqual(0.9);

    const outside = evaluateNewCabellWalkwayTerrainGrading(-143, 385, -18.065);
    expect(outside.footwayWeight).toBe(0);
    expect(outside.stairWeight).toBe(0);
    expect(outside.gradedHeight).toBe(-18.065);
    expect(outside.cutDepth).toBe(0);
    expect(outside.fillDepth).toBe(0);

    const sampler = createTerrainSampler(world.terrain);
    expect(sampler.sampleHeight(-143, 385)).toBeCloseTo(-18.065, 8);
  });

  it("flattens only the bounded inner lower court while preserving measured circulation elevations", () => {
    const inside = evaluateNewCabellWalkwayTerrainGrading(-136, 335, -13);
    expect(inside.courtyardWeight).toBe(1);
    expect(inside.gradedHeight).toBeCloseTo(-14.62, 2);

    const sampler = createTerrainSampler(world.terrain);
    expect(sampler.sampleHeight(-136, 335)).toBeCloseTo(-14.62, 2);
    expect(Math.abs(sampler.sampleHeight(-136.1, 333.1) - (-14.62))).toBeLessThanOrEqual(0.075);
    expect(sampler.sampleHeight(-143, 385)).toBeCloseTo(-18.065, 8);
  });

  it("uses one graded lattice in authoritative and cached production samplers", () => {
    const sampler = createTerrainSampler(world.terrain);
    const cached = createCachedTerrainSampler(sampler);
    for (const [x, z] of [
      [-140.8, 331.9],
      [-141.5, 333.7],
      [-159.4, 316.2],
      [-153.5, 302.5],
      [-116.4, 332.1],
      [-98.9, 325.5],
      [-143, 385],
    ] as const) {
      expect(cached.sampleHeight(x, z), `${x},${z}`).toBe(sampler.sampleHeight(x, z));
    }
  });

  it("keeps visible stair tread planes coplanar with raycast collision support", () => {
    const terrain = createTerrainSampler(world.terrain);
    const stairs = collectMeasuredStairRuns(world, terrain);
    const collision = createCollisionSystem(world);
    for (const id of ["w879956822", "w879956820"] as const) {
      const run = stairs.byLineId.get(id);
      expect(run, id).toBeTruthy();
      for (const tread of run!.treads) {
        const support = collision.raycastDown(tread.centerX, tread.centerZ, tread.topY + 0.5);
        expect(support, `${id} tread ${tread.index + 1}`).not.toBeNull();
        expect(Math.abs(support! - tread.topY), `${id} tread ${tread.index + 1}`).toBeLessThanOrEqual(0.001);
      }
    }

    // On the footway there is no hidden separate walking structure: collision
    // is the same graded terrain that the thin visible concrete finish follows.
    for (const [x, z] of [
      [-140.8, 331.9],
      [-136.1, 333.1],
      [-141.5, 333.7],
      [-145.7, 329.0],
      [-158.0, 306.5],
    ] as const) {
      expect(collision.raycastDown(x, z, 0)).toBeCloseTo(terrain.sampleHeight(x, z), 8);
    }
  });
});
