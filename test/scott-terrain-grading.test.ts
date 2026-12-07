import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createBlendedInnerGrid,
  createTerrainSampler,
  evaluateScottTerrainGrading,
  SCOTT_TERRAIN_GRADING,
  scottTerrainGradingDatum,
} from "../src/game/world/terrain-sampler";
import { createCollisionSystem } from "../src/game/world/collision";
import { buildLandmarks } from "../src/game/world/landmarks";
import { createWorldMaterials } from "../src/game/render/materials";
import type { WorldSnapshot } from "../src/types/world";

const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
const productionTerrain = world.terrain!;
const DATUM = -17.27811764979842;

function worldPoint(u: number, v: number): [number, number] {
  return [
    SCOTT_TERRAIN_GRADING.centerX + u * SCOTT_TERRAIN_GRADING.ux + v * SCOTT_TERRAIN_GRADING.vx,
    SCOTT_TERRAIN_GRADING.centerZ + u * SCOTT_TERRAIN_GRADING.uz + v * SCOTT_TERRAIN_GRADING.vz,
  ];
}

function sampleLocal(sampler: ReturnType<typeof createTerrainSampler>, u: number, v: number): number {
  const [x, z] = worldPoint(u, v);
  return sampler.sampleHeight(x, z);
}

describe("Scott Stadium bounded terrain grading", () => {
  it("keeps the field datum unchanged so landmark vertical alignment does not drift", () => {
    const sampler = createTerrainSampler(world.terrain);
    const datum = scottTerrainGradingDatum(productionTerrain);
    expect(datum).toBeCloseTo(DATUM, 8);
    expect(sampler.sampleHeight(SCOTT_TERRAIN_GRADING.centerX, SCOTT_TERRAIN_GRADING.centerZ)).toBeCloseTo(datum, 8);
  });

  it("documents the existing two-level landmark alignment contract without a +17m offset", () => {
    const sampler = createTerrainSampler(world.terrain);
    const materials = createWorldMaterials();
    const landmarks = buildLandmarks(world, materials, sampler);
    const stadium = landmarks.group.getObjectByName("landmark-scott-stadium");
    const merged = stadium?.children.find((child) => child.name === "landmark-scott-stadium-merged");
    expect(stadium).toBeTruthy();
    expect(merged).toBeTruthy();
    // buildLandmarks terrain-aligns the outer Scott group; the merged body-local
    // alignmentY is therefore correctly zero. Moving centerTerrain into the
    // body without changing the outer contract would double-apply the datum.
    expect(stadium!.position.y).toBeCloseTo(scottTerrainGradingDatum(productionTerrain), 8);
    expect(merged!.position.y).toBe(0);
    expect(stadium!.position.y + merged!.position.y).toBeCloseTo(sampler.sampleHeight(SCOTT_TERRAIN_GRADING.centerX, SCOTT_TERRAIN_GRADING.centerZ), 8);
    materials.dispose();
  });

  it("caps high hillside terrain inside the structural horseshoe at the excavated field datum", () => {
    const sampler = createTerrainSampler(world.terrain);
    const datum = scottTerrainGradingDatum(productionTerrain);
    for (const [u, v] of [[-84, -8], [84, -8], [0, -122]] as const) {
      expect(sampleLocal(sampler, u, v), `u${u} v${v}`).toBeCloseTo(datum, 3);
    }

    const [x, z] = worldPoint(-84, -8);
    const evaluation = evaluateScottTerrainGrading(x, z, -4.81, datum);
    expect(evaluation.capWeight).toBe(1);
    expect(evaluation.gradedHeight).toBeCloseTo(datum, 8);
    expect(evaluation.cutDepth).toBeCloseTo(12.46811764979842, 6);
  });

  it("cut-and-fill grades the authored north Hill and Brickyard pad to support the walking surface", () => {
    const sampler = createTerrainSampler(world.terrain);
    const datum = scottTerrainGradingDatum(productionTerrain);
    expect(sampleLocal(sampler, 0, 70) - datum).toBeCloseTo(2.520235343568377, 2);
    expect(sampleLocal(sampler, 0, 105) - datum).toBeCloseTo(SCOTT_TERRAIN_GRADING.brickyardElevation, 5);
    expect(sampleLocal(sampler, 0, 120) - datum).toBeCloseTo(SCOTT_TERRAIN_GRADING.brickyardElevation, 1);

    const [x, z] = worldPoint(0, 70);
    const evaluation = evaluateScottTerrainGrading(x, z, -17.41, datum);
    expect(evaluation.padWeight).toBe(1);
    expect(evaluation.gradedHeight).toBeCloseTo(datum + 2.520235343568377, 3);
    expect(evaluation.fillDepth).toBeCloseTo(2.65211764979842, 2);
  });

  it("preserves measured heights outside the bounded transition footprint", () => {
    const sampler = createTerrainSampler(world.terrain);
    for (const [u, v, expected] of [
      [0, 160, -3.751893858056251],
      [130, 0, -9.790440955894978],
      [-130, 0, -5.736246862714042],
      [0, -160, -15.470292092078619],
    ] as const) {
      expect(sampleLocal(sampler, u, v), `u${u} v${v}`).toBeCloseTo(expected, 8);
      const [x, z] = worldPoint(u, v);
      const evaluation = evaluateScottTerrainGrading(x, z, expected, scottTerrainGradingDatum(productionTerrain));
      expect(evaluation.capWeight).toBe(0);
      expect(evaluation.padWeight).toBe(0);
      expect(evaluation.gradedHeight).toBe(expected);
    }
  });

  it("uses one authoritative graded lattice for sampling and heightfield rendering nodes", () => {
    const sampler = createTerrainSampler(world.terrain);
    const blended = createBlendedInnerGrid(productionTerrain, productionTerrain.inner)!;
    const [x, z] = worldPoint(0, 105);
    const gx = Math.round((x - blended.originX) / blended.cellSize);
    const gz = Math.round((z - blended.originZ) / blended.cellSize);
    const nodeX = blended.originX + gx * blended.cellSize;
    const nodeZ = blended.originZ + gz * blended.cellSize;
    expect(blended.heightAt(gx, gz)).toBeCloseTo(sampler.sampleHeight(nodeX, nodeZ), 10);
  });

  it("keeps collision raycast ground on the same graded terrain surface", () => {
    const sampler = createTerrainSampler(world.terrain);
    const collision = createCollisionSystem(world);
    for (const [u, v] of [[0, -8], [0, 70], [0, 105], [0, 160]] as const) {
      const [x, z] = worldPoint(u, v);
      expect(collision.raycastDown(x, z, 40), `u${u} v${v}`).toBeCloseTo(sampler.sampleHeight(x, z), 6);
    }
    collision.dispose();
  });

  it("remains continuous across the outer cut transition", () => {
    const sampler = createTerrainSampler(world.terrain);
    for (const [u, v] of [[94, -8], [-94, -8], [0, -143], [52, 105]] as const) {
      const before = sampleLocal(sampler, u - 0.05, v);
      const after = sampleLocal(sampler, u + 0.05, v);
      expect(Math.abs(after - before), `u${u} v${v}`).toBeLessThan(0.25);
    }
  });
});
