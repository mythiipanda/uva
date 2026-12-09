import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import { createTerrainSampler, measureTerrainPad } from "../src/game/world/terrain-sampler";
import { facadeEdges, facadePoint, nearestEdge, projectAlong, type FacadeEdge } from "../src/game/world/landmarks/fabric";
import { measureBondPortalModel, type BondPortalModel } from "../src/game/world/landmarks/brandon-residential";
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
  const terrain = createTerrainSampler(world.terrain);
  const result = buildLandmarks(world, materials, terrain);
  return {
    materials,
    terrain,
    alderman: result.group.getObjectByName("landmark-alderman-road-new-dorms")!,
    brandon: result.group.getObjectByName("landmark-brandon-residential")!,
  };
}

function portalCoordinates(model: BondPortalModel, x: number, z: number): { depth: number; lateral: number } {
  const dx = x - model.originX;
  const dz = z - model.originZ;
  return {
    depth: dx * model.dirX + dz * model.dirZ,
    lateral: dx * model.widthDirX + dz * model.widthDirZ,
  };
}

function horizontalPortalPassageTriangles(
  object: THREE.Object3D,
  model: BondPortalModel,
  normalDirection: "up" | "down",
  expectedY?: number,
  terrain?: ReturnType<typeof createTerrainSampler>,
): number {
  let count = 0;
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    const normals = child.geometry.getAttribute("normal");
    for (let index = 0; index < positions.count; index += 3) {
      const cx = (positions.getX(index) + positions.getX(index + 1) + positions.getX(index + 2)) / 3;
      const cy = (positions.getY(index) + positions.getY(index + 1) + positions.getY(index + 2)) / 3;
      const cz = (positions.getZ(index) + positions.getZ(index + 1) + positions.getZ(index + 2)) / 3;
      const ny = (normals.getY(index) + normals.getY(index + 1) + normals.getY(index + 2)) / 3;
      const portal = portalCoordinates(model, cx, cz);
      const inPassage = Math.abs(portal.lateral) < model.clearWidth / 2 + 0.08 && portal.depth > -0.08 && portal.depth < model.depth + 0.08;
      const yMatches = expectedY !== undefined
        ? Math.abs(cy - expectedY) < 0.045
        : terrain !== undefined && Math.abs(cy - (terrain.sampleHeight(cx, cz) + 0.035)) < 0.07;
      if (inPassage && yMatches && (normalDirection === "up" ? ny > 0.92 : ny < -0.92)) count += 1;
    }
  });
  return count;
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
    expect(alderman.userData.features.repetitivePunchedWindows).toBeGreaterThan(760);
    expect(alderman.userData.features.paleUpperBandWindows).toBeGreaterThan(140);
    expect(alderman.userData.features.physicalRevealOpenings).toBeGreaterThan(120);
    expect(alderman.userData.features.ordinaryFallbackVisibilityMaskPanels).toBe(0);
    expect(alderman.userData.features.recessedEntryDepthReveals).toBe(9);
    expect(alderman.userData.features.consumesBuildingFootprint).toBe(true);
    expect(alderman.userData.features.fallbackConsumptionRequiresSharedRegistration).toBeUndefined();
    expect(alderman.userData.features.measuredFootprintPrimaryMassing).toBe(true);
    expect(alderman.userData.features.gibbonsHeightMeters).toBe(12.9);
    expect(alderman.userData.features.facadeDepthEvidence).toContain("measured");
    expect(alderman.userData.features.facadeDepthEvidence).toContain("derived");
    expect(alderman.userData.features.facadeDepthEvidence).toContain("bounded inference");
    expect(triangleCount(alderman)).toBeGreaterThan(6_800);
    expect(triangleCount(alderman)).toBeLessThan(8_500);
    materials.dispose();
  });

  it("gives Brandon continuous segmented ground-floor glass, cast-stone base rhythm, vertical strip windows, and Bond's large entry portal", () => {
    const { materials, brandon } = buildResidentialLandmarks();
    expect(brandon.userData.features).toMatchObject({
      detailedResidenceHalls: 4,
      segmentedGroundFloorGlassFrontages: 4,
      castStoneGroundFloorBasePanels: true,
      bondLargeEntryPortal: true,
      bondPortalRecessedUpperGlazing: true,
      bondPortalPassageDepthReturns: true,
      recessedEntryDepthReveals: 4,
      contemporaryFlatParapets: 4,
    });
    expect(brandon.userData.features.verticalRecessedStripWindows).toBeGreaterThanOrEqual(8);
    expect(brandon.userData.features.verticalRecessedStripWindows).toBeLessThanOrEqual(24);
    expect(brandon.userData.features.repetitivePunchedWindowOpenings).toBeGreaterThan(850);
    expect(triangleCount(brandon)).toBeGreaterThan(4_800);
    expect(triangleCount(brandon)).toBeLessThan(6_800);
    materials.dispose();
  });

  it("constructs Bond's portal with terrain-continuous floor strips and a full-depth level soffit rather than a flush decorative patch", () => {
    const { materials, terrain, brandon } = buildResidentialLandmarks();
    const building = world.buildings.find((candidate) => candidate.id === "w856078339")!;
    const model = measureBondPortalModel(building.footprint)!;
    const edge = nearestEdge(facadeEdges(building.footprint), -93.5, 687)!;
    const along = projectAlong(edge, -93.5, 687);
    const [gradeX, gradeZ] = facadePoint(edge, along, 0.72);
    const absoluteSoffitY = terrain.sampleHeight(gradeX, gradeZ) + 0.08 + model.passageClearHeight;

    expect(model.depth).toBeGreaterThan(12);
    expect(model.clearWidth).toBeGreaterThan(8.8);
    expect(horizontalPortalPassageTriangles(brandon, model, "up", undefined, terrain)).toBeGreaterThanOrEqual(12);
    expect(horizontalPortalPassageTriangles(brandon, model, "down", absoluteSoffitY)).toBeGreaterThanOrEqual(2);
    materials.dispose();
  });
});
