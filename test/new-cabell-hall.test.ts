import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import { pathSurfaceJointSpec } from "../src/game/world/hardscape";
import { collectMeasuredStairRuns } from "../src/game/world/steps";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;

interface RhythmSummary {
  orientation: "horizontal" | "vertical";
  outward: number;
  plane: number;
  start: number;
  end: number;
  bays: number;
  floors: number;
  windows: number;
  piers: number;
  walkingScaleReveals: number;
}

function targetWorld(): WorldSnapshot {
  const snapshot = emptyWorldSnapshot();
  snapshot.buildings.push(...structuredClone(world.buildings.filter((building) => building.landmarkId === "new-cabell-hall")));
  snapshot.landmarks.push(...structuredClone(world.landmarks.filter((landmark) => landmark.id === "new-cabell-hall")));
  snapshot.names.push(...world.names);
  return snapshot;
}

function buildNewCabell() {
  const materials = createWorldMaterials();
  const result = buildLandmarks(targetWorld(), materials, createTerrainSampler(world.terrain));
  const landmark = result.group.getObjectByName("landmark-new-cabell-hall");
  expect(landmark).toBeTruthy();
  return { materials, landmark: landmark as THREE.Object3D };
}

function triangleCount(object: THREE.Object3D): number {
  let triangles = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      triangles += (child.geometry.index ? child.geometry.index.count : child.geometry.getAttribute("position").count) / 3;
    }
  });
  return Math.round(triangles);
}

function vertexYs(object: THREE.Object3D): number[] {
  const ys: number[] = [];
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const position = child.geometry.getAttribute("position");
    for (let i = 0; i < position.count; i += 1) ys.push(position.getY(i));
  });
  return ys;
}

function horizontalTrianglesAt(object: THREE.Object3D, targetY: number, tolerance: number): number {
  let count = 0;
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const position = child.geometry.getAttribute("position");
    const normal = child.geometry.getAttribute("normal");
    for (let i = 0; i + 2 < position.count; i += 3) {
      const level = [0, 1, 2].every((offset) => Math.abs(position.getY(i + offset) - targetY) <= tolerance);
      const upward = [0, 1, 2].every((offset) => normal.getY(i + offset) > 0.7);
      if (level && upward) count += 1;
    }
  });
  return count;
}

describe("New Cabell Hall measured massing", () => {
  it("replaces the erroneous uniform 27.2 m plate with measured eave, q80 roof, and localized peak masses", () => {
    const { materials, landmark } = buildNewCabell();
    const ys = vertexYs(landmark);
    const near = (target: number, tolerance = 0.035) => ys.filter((y) => Math.abs(y - target) <= tolerance).length;

    expect(Math.max(...ys)).toBeCloseTo(27.1, 2);
    expect(near(27.2, 0.02)).toBe(0);
    expect(near(18.52)).toBeGreaterThan(80);
    expect(near(23.79)).toBeGreaterThan(0);
    expect(near(27.1)).toBeGreaterThan(0);
    expect(near(27.1)).toBeLessThan(48);
    expect(horizontalTrianglesAt(landmark, 27.1, 0.035)).toBeLessThanOrEqual(3);

    expect(landmark.userData.features).toMatchObject({
      measuredMassing: true,
      measuredLowerWallEaveBand: true,
      uniformUpperWallPlate: false,
      localizedUpperRoofMasses: 5,
      localizedStairPenthousePeakMass: true,
      lidarEaveMeters: 18.52,
      lidarRoofQ80Meters: 23.79,
      lidarPeakMeters: 27.1,
    });
    expect(landmark.userData.provenance.lidar).toMatchObject({
      buildingId: "w339366929",
      eaveMeters: 18.52,
      roofQ80Meters: 23.79,
      peakMeters: 27.1,
    });
    materials.dispose();
  });

  it("extends a continuous restrained punched-bay rhythm across the dominant facades", () => {
    const { materials, landmark } = buildNewCabell();
    const rhythm = landmark.userData.provenance.facadeRhythm as RhythmSummary[];
    const frontRhythm = rhythm.filter((item) => item.orientation === "horizontal" && item.outward > 0);
    const sideRhythm = rhythm.filter((item) => item.orientation === "vertical");

    expect(rhythm.length).toBe(landmark.userData.features.continuousBayFacades);
    expect(frontRhythm.length).toBeGreaterThanOrEqual(5);
    expect(sideRhythm.length).toBeGreaterThanOrEqual(6);
    expect(landmark.userData.features.continuousPunchedWindows).toBeGreaterThan(280);
    expect(landmark.userData.features.projectingFacadeBayPiers).toBeGreaterThan(35);
    expect(landmark.userData.features.punchedWindowGlassRecessMeters).toBeCloseTo(0.19, 5);
    expect(landmark.userData.features.walkingScaleWindowReveals).toBeGreaterThanOrEqual(40);
    expect(landmark.userData.features.walkingScaleWindowReveals).toBe(
      (landmark.userData.provenance.facadeRhythm as RhythmSummary[]).reduce((sum, item) => sum + item.walkingScaleReveals, 0),
    );
    expect(landmark.userData.features.dominantFacadeBayPitchMeters).toBeCloseTo(3.2, 5);
    expect(landmark.userData.features.dominantFacadeFloorCount).toBe(6);
    for (const item of rhythm) {
      const length = item.end - item.start;
      expect(item.bays).toBeGreaterThanOrEqual(2);
      expect(item.bays * 3.2 / length).toBeGreaterThan(0.62);
      expect(item.windows / item.bays).toBeGreaterThan(4.2);
      expect(item.windows / item.bays).toBeLessThanOrEqual(6);
      expect(item.piers).toBeGreaterThanOrEqual(Math.max(1, Math.floor(item.bays / 2)));
    }
    materials.dispose();
  });

  it("stays within the landmark triangle budget and labels inferred details honestly", () => {
    const { materials, landmark } = buildNewCabell();
    const triangles = triangleCount(landmark);

    expect(triangles).toBeLessThanOrEqual(3000);
    expect(landmark.userData.triangleBudget.total).toBe(triangles);
    expect(landmark.userData.features.measuredFacade).toBe(false);
    expect(landmark.userData.features.inferredFenestrationRegularized).toBe(true);
    expect(landmark.userData.evidenceQuality).toBe("lidar-measured-massing-curated-public-evidence-inferred-details");
    expect(landmark.userData.evidenceSources.join(" ")).toContain("lane-supplied-lidar-extraction:w339366929");
    expect(landmark.userData.provenance.inferred.join(" ")).toContain("not a window-by-window survey");
    expect(landmark.userData.provenance.inferred.join(" ")).toContain("restrained representations");
    expect(landmark.userData.provenance.inferred.join(" ")).toContain("not a surveyed dimension");
    expect(landmark.userData.features.projectingFacadeBayPiers).toBe(
      (landmark.userData.provenance.facadeRhythm as RhythmSummary[]).reduce((sum, item) => sum + item.piers, 0),
    );
    materials.dispose();
  });


  it("represents measured courtyard circulation as thin concrete and open collision-matched stair construction", () => {
    const { materials, landmark } = buildNewCabell();
    const features = landmark.userData.features as Record<string, number | boolean | string>;
    expect(features.courtyardOpenMeasuredStairs).toBe(2);
    expect(features.courtyardMeasuredStairTreadPlanes).toBe(51);
    expect(features.courtyardNorthConnectorRetainingEdges).toBe(2);
    expect(features.courtyardBuiltLowerCourt).toBe(true);
    expect(features.courtyardCurvedStoneEdgeSegments).toBeGreaterThanOrEqual(12);
    expect(features.courtyardLayeredPlantingBeds).toBe(3);
    expect(features.courtyardLayeredPlantingBedSegments).toBeGreaterThanOrEqual(18);
    expect(features.courtyardFacadeClerestoryBays).toBeGreaterThanOrEqual(6);
    expect(features.courtyardGlassStairEntranceDoors).toBe(2);
    expect(features.courtyardVisualStairPadFrameCorrected).toBe(true);
    expect(features.duplicateMonolithicExteriorStairMass).toBe(false);
    expect(features.courtyardTerrainDrapedWalkingSurfaces).toBe(false);
    expect(features.westCourtyardExteriorStair).toBe(true);
    expect(landmark.userData.provenance.measured.join(" ")).toContain("w879956820");
    expect(landmark.userData.provenance.measured.join(" ")).toContain("w879956818");
    expect(landmark.userData.provenance.inferred.join(" ")).toContain("partial flight evidence");

    for (const id of ["w879956818", "w879956819", "w879956821"]) {
      const line = world.lines.find((candidate) => candidate.id === id)!;
      const spec = pathSurfaceJointSpec(line);
      expect(spec?.spacing, id).toBeCloseTo(4.35, 5);
      expect(spec?.depth, id).toBeLessThanOrEqual(0.022);
      expect(spec?.construction, id).toBeUndefined();
    }

    const stairs = collectMeasuredStairRuns(world, createTerrainSampler(world.terrain));
    const west = stairs.byLineId.get("w879956822")!;
    const east = stairs.byLineId.get("w879956820")!;
    expect(west.stepCount).toBe(15);
    expect(east.semanticStepCount).toBe(18);
    expect(east.stepCount).toBe(36);
    expect(east.stepCountAdjusted).toBe(true);
    expect(east.riserHeight).toBeLessThanOrEqual(0.18);
    expect(stairs.rejections.filter((rejection) => rejection.lineId === "w879956820")).toHaveLength(0);

    // Visual landmark vertices are pad-relative, so adding the assembled
    // object's pad elevation must recover the exact measured tread planes used
    // by collision. This guards the NC5 correction from silently regressing
    // into floating or buried stair construction.
    const worldYs = vertexYs(landmark).map((y) => y + landmark.position.y);
    for (const tread of [west.treads[0]!, west.treads.at(-1)!, east.treads[0]!, east.treads.at(-1)!]) {
      expect(
        worldYs.some((y) => Math.abs(y - tread.topY) <= 0.001),
        `visual tread plane ${tread.topY}`,
      ).toBe(true);
    }
    materials.dispose();
  });

});