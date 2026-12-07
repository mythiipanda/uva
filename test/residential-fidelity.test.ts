import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import { createTerrainSampler, measureTerrainPad } from "../src/game/world/terrain-sampler";
import { facadeEdges, facadePoint, nearestEdge, projectAlong, type FacadeEdge } from "../src/game/world/landmarks/fabric";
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

function horizontalPortalPanelTriangles(
  object: THREE.Object3D,
  edge: FacadeEdge,
  along: number,
  y: number,
  halfWidth: number,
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
      const outward = (cx - edge.x) * edge.nx + (cz - edge.z) * edge.nz;
      if (
        Math.abs(cy - y) < 0.035 &&
        Math.abs(ny) > 0.92 &&
        Math.abs(projectAlong(edge, cx, cz) - along) < halfWidth + 0.16 &&
        outward > -0.04 &&
        outward < 0.92
      ) {
        count += 1;
      }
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
    expect(alderman.userData.features.repetitivePunchedWindows).toBeGreaterThan(1_200);
    expect(alderman.userData.features.paleUpperBandWindows).toBeGreaterThan(240);
    expect(alderman.userData.features.fullPerimeterPunchedWindowEdges).toBeGreaterThanOrEqual(24);
    expect(alderman.userData.features.ordinaryFallbackVisibilityMaskPanels).toBeGreaterThanOrEqual(100);
    expect(alderman.userData.features.recessedEntryDepthReveals).toBe(9);
    expect(alderman.userData.features.fallbackConsumptionRequiresSharedRegistration).toBe(true);
    expect(alderman.userData.features.facadeDepthEvidence).toContain("derived");
    expect(alderman.userData.features.facadeDepthEvidence).toContain("bounded inference");
    expect(triangleCount(alderman)).toBeGreaterThan(5_800);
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

  it("constructs Bond's portal with measurable recessed floor and soffit planes rather than a flush decorative patch", () => {
    const { materials, terrain, brandon } = buildResidentialLandmarks();
    const building = world.buildings.find((candidate) => candidate.id === "w856078339")!;
    const edge = nearestEdge(facadeEdges(building.footprint), -93.5, 687)!;
    const along = projectAlong(edge, -93.5, 687);
    const pad = measureTerrainPad(terrain, building.footprint);
    const [gradeX, gradeZ] = facadePoint(edge, along, 0.72);
    const relativeBaseY = terrain.sampleHeight(gradeX, gradeZ) - pad.base + 0.08;
    const portalWidth = Math.min(11.4, Math.max(8.8, edge.length * 0.32));
    const glassHalfWidth = (portalWidth - 1.18) / 2;

    const floorY = pad.base + relativeBaseY + 0.035;
    const passageSoffitY = pad.base + relativeBaseY + 3.12;
    expect(horizontalPortalPanelTriangles(brandon, edge, along, floorY, glassHalfWidth)).toBeGreaterThanOrEqual(2);
    expect(horizontalPortalPanelTriangles(brandon, edge, along, passageSoffitY, glassHalfWidth)).toBeGreaterThanOrEqual(2);
    materials.dispose();
  });
});
