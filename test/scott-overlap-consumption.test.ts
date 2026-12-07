import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import { SCOTT_STADIUM_FRAME } from "../src/game/world/landmarks/athletic";
import { measureScottStadiumFootprintConsumption } from "../src/game/world/landmarks/scott-stadium";
import type { Vec2, WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const scott = world.landmarks.find((landmark) => landmark.id === "scott-stadium")!;
const measuredDuplicate = world.buildings.find((building) => building.id === "w44528259")!;
const measuredSouthernServiceCrescent = world.buildings.find((building) => building.id === "w339412259")!;

function scottPlanPoint(u: number, v: number): Vec2 {
  const [cx, cz] = scott.position;
  return [
    cx + u * SCOTT_STADIUM_FRAME.ux + v * SCOTT_STADIUM_FRAME.vx,
    cz + u * SCOTT_STADIUM_FRAME.uz + v * SCOTT_STADIUM_FRAME.vz,
  ];
}

describe("Scott Stadium ordinary-footprint consumption", () => {
  it("recognizes the untagged measured stadium footprint by two-way geometric overlap, not by kind or id", () => {
    expect(measuredDuplicate.landmarkId).toBeUndefined();
    expect(measuredDuplicate.kind).toBe("athletics");

    const match = measureScottStadiumFootprintConsumption(measuredDuplicate, scott.position);
    expect(match.consume).toBe(true);
    expect(match.planWidthMeters).toBeGreaterThan(200);
    expect(match.planDepthMeters).toBeGreaterThan(220);
    expect(match.candidateCoverage).toBeGreaterThan(0.8);
    expect(match.envelopeCoverage).toBeGreaterThan(0.55);
    expect(match.overlapCoefficient).toBeGreaterThan(0.5);
    expect(match.intersectionAreaSquareMeters).toBeGreaterThan(18_000);
  });

  it("does not consume small field or ancillary footprints merely because they lie inside the stadium envelope", () => {
    const smallFieldFootprint = [
      scottPlanPoint(-11, -18),
      scottPlanPoint(11, -18),
      scottPlanPoint(11, 2),
      scottPlanPoint(-11, 2),
    ];
    const match = measureScottStadiumFootprintConsumption({ footprint: smallFieldFootprint }, scott.position);

    expect(match.candidateCoverage).toBeGreaterThan(0.9);
    expect(match.envelopeCoverage).toBeLessThan(0.03);
    expect(match.consume).toBe(false);
  });

  it("consumes compact measured grandstand fragments whose centroids lie in the rebuilt bowl annulus", () => {
    const westBowlFragment = [
      scottPlanPoint(-76, -8),
      scottPlanPoint(-50, -8),
      scottPlanPoint(-50, 12),
      scottPlanPoint(-76, 12),
    ];
    const match = measureScottStadiumFootprintConsumption({ footprint: westBowlFragment }, scott.position);

    expect(match.candidateCoverage).toBeGreaterThan(0.9);
    expect(match.envelopeCoverage).toBeLessThan(0.03);
    expect(match.consume).toBe(true);
  });

  it("recognizes the elongated measured south arrival service crescent by direct envelope contact without using its parking kind or name", () => {
    expect(measuredSouthernServiceCrescent.kind).toBe("parking");
    const match = measureScottStadiumFootprintConsumption(measuredSouthernServiceCrescent, scott.position);

    expect(match.consume).toBe(true);
    expect(match.planWidthMeters).toBeGreaterThan(80);
    expect(match.planDepthMeters).toBeGreaterThan(45);
    expect(match.centroidPlanU).toBeGreaterThan(15);
    expect(match.centroidPlanU).toBeLessThan(85);
    expect(match.centroidPlanV).toBeLessThan(-75);
    expect(match.centroidPlanV).toBeGreaterThan(-135);
    expect(match.candidateCoverage).toBeGreaterThan(0.1);
    expect(match.candidateCoverage).toBeLessThan(0.45);
    expect(match.intersectionAreaSquareMeters).toBeGreaterThan(550);
  });

  it("rejects the same stadium-scale footprint when it is shifted away from the authored landmark", () => {
    const shifted = measuredDuplicate.footprint.map(([x, z]): Vec2 => [x + 260, z]);
    const match = measureScottStadiumFootprintConsumption({ footprint: shifted }, scott.position);

    expect(match.planWidthMeters).toBeGreaterThan(200);
    expect(match.candidateCoverage).toBe(0);
    expect(match.consume).toBe(false);
  });

  it("feeds the duplicate measured mass and contained grandstand fragments into the renderer consumption contract", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const stadium = result.group.getObjectByName("landmark-scott-stadium");

    expect(stadium).toBeTruthy();
    expect(result.consumedBuildingIds.has("w44528259")).toBe(true);
    expect(result.consumedBuildingIds.has("w339412259")).toBe(true);
    expect(stadium!.userData.consumedMeasuredFootprints).toContain("w44528259");
    expect(stadium!.userData.consumedMeasuredFootprints).toContain("w339412259");
    for (const id of ["r4811100", "r4811100:1", "w339403866", "w44528329"]) {
      expect(result.consumedBuildingIds.has(id)).toBe(true);
    }
    materials.dispose();
  });
});
