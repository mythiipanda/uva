import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;

function triangleCount(object: THREE.Object3D): number {
  let triangles = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      triangles += (child.geometry.index ? child.geometry.index.count : child.geometry.getAttribute("position").count) / 3;
    }
  });
  return Math.round(triangles);
}

function buildResidentialLandmarks() {
  const materials = createWorldMaterials();
  const result = buildLandmarks(world, materials, createTerrainSampler(world.terrain));
  return {
    materials,
    alderman: result.group.getObjectByName("landmark-alderman-road-new-dorms")!,
    brandon: result.group.getObjectByName("landmark-brandon-residential")!,
  };
}

describe("walking-scale residential fidelity corrections", () => {
  it("gives Alderman new dorms wrapped full-height stair towers while keeping entry canopies bounded to recessed edges", () => {
    const { materials, alderman } = buildResidentialLandmarks();
    expect(alderman.userData.features).toMatchObject({
      detailedResidenceHalls: 9,
      glazedCornerStairTowers: 9,
      fullHeightCornerStairTowers: true,
      entranceCanopiesScaledToRecessedEdges: true,
      paleUpperFloorBands: true,
      deepEaveFascias: true,
    });
    expect(alderman.userData.features.stairTowerGlassFaces).toBeGreaterThanOrEqual(9);
    expect(alderman.userData.features.stairTowerGlassFaces).toBeLessThanOrEqual(18);
    expect(alderman.userData.features.repetitivePunchedWindows).toBeGreaterThan(850);
    expect(alderman.userData.features.paleUpperBandWindows).toBeGreaterThan(150);
    expect(triangleCount(alderman)).toBeGreaterThan(2_300);
    expect(triangleCount(alderman)).toBeLessThan(7_000);
    materials.dispose();
  });

  it("gives Brandon continuous segmented ground-floor glass, cast-stone base rhythm, vertical strip windows, and Bond's large entry portal", () => {
    const { materials, brandon } = buildResidentialLandmarks();
    expect(brandon.userData.features).toMatchObject({
      detailedResidenceHalls: 4,
      segmentedGroundFloorGlassFrontages: 4,
      castStoneGroundFloorBasePanels: true,
      bondLargeEntryPortal: true,
      contemporaryFlatParapets: 4,
    });
    expect(brandon.userData.features.verticalRecessedStripWindows).toBeGreaterThanOrEqual(8);
    expect(brandon.userData.features.verticalRecessedStripWindows).toBeLessThanOrEqual(24);
    expect(brandon.userData.features.repetitivePunchedWindowOpenings).toBeGreaterThan(850);
    expect(triangleCount(brandon)).toBeGreaterThan(4_800);
    expect(triangleCount(brandon)).toBeLessThan(6_800);
    materials.dispose();
  });
});
