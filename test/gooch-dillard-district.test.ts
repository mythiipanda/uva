import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createWorldRenderer } from "../src/game/world";
import { createCollisionSystem } from "../src/game/world/collision";
import { buildLandmarks } from "../src/game/world/landmarks";
import {
  GOOCH_DILLARD_HOUSE_SPECS,
  GOOCH_DILLARD_MEASURED_BUILDING_IDS,
  createGoochDillardMassingModel,
} from "../src/game/world/landmarks/gooch-dillard-district";
import { createWorldMaterials } from "../src/game/render/materials";
import { createTerrainSampler, measureTerrainPad } from "../src/game/world/terrain-sampler";
import type { Vec2, WorldSnapshot } from "../src/types/world";

const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;

function buildDistrict() {
  const materials = createWorldMaterials();
  const terrain = createTerrainSampler(world.terrain);
  const result = buildLandmarks(world, materials, terrain);
  const district = result.group.getObjectByName("landmark-gooch-dillard-district");
  return { materials, terrain, result, district };
}

function maxGeometryY(object: THREE.Object3D): number {
  let maxY = -Infinity;
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    for (let index = 0; index < positions.count; index += 1) maxY = Math.max(maxY, positions.getY(index));
  });
  return maxY;
}

function ringArea(ring: readonly Vec2[]): number {
  let area = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index]!;
    const b = ring[(index + 1) % ring.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(area / 2);
}

describe("Gooch/Dillard district measured evidence and massing", () => {
  it("consumes exactly two measured OSM footprints once as attached articulated courtyard housing", () => {
    const { materials, result, district } = buildDistrict();
    expect(district).toBeDefined();
    for (const id of GOOCH_DILLARD_MEASURED_BUILDING_IDS) {
      expect(result.consumedBuildingIds.has(id), id).toBe(true);
    }
    expect(GOOCH_DILLARD_MEASURED_BUILDING_IDS).toEqual(["w44528238", "w44528276"]);
    expect(district?.userData.features).toMatchObject({
      detailedResidenceHalls: 9,
      publishedNineBuildingCount: 9,
      goochAttachedHouseIdentities: 4,
      dillardAttachedHouseIdentities: 5,
      consumesBuildingFootprint: true,
      measuredHeightMeters: 13.5,
      recessedEntryDepthAndCanopies: true,
      measuredMassingShells: 2,
      attachedHouseArticulationWithoutFootprintGaps: true,
    });
    expect(district?.userData.features.consumedBuildingIds).toBe("w44528238,w44528276");
    expect(district?.userData.features.connectorVolumesNotCountedAsHouses).toBe(1);
    expect(district?.userData.evidenceQuality).toContain("measured-osm-footprints");
    expect(district?.userData.evidenceQuality).toContain("bounded-inferred-house-subdivision");
    materials.dispose();
  });

  it("uses the production measured rings and deterministic contiguous-run assignments for actual geometry", () => {
    const model = createGoochDillardMassingModel(world);
    expect(model).toHaveLength(2);
    expect(model.map((shell) => shell.buildingId)).toEqual([...GOOCH_DILLARD_MEASURED_BUILDING_IDS]);
    expect(model.flatMap((shell) => shell.assignments)).toHaveLength(9);

    for (const shell of model) {
      const measured = world.buildings.find((building) => building.id === shell.buildingId);
      expect(measured).toBeDefined();
      if (!measured) throw new Error(`missing measured building ${shell.buildingId}`);
      expect(shell.ring).toEqual(measured.footprint);
      expect(ringArea(shell.ring)).toBeCloseTo(ringArea(measured.footprint), 8);
      expect(shell.primaryMassingCoverageRatio).toBeGreaterThanOrEqual(0.99);
      expect(shell.primaryMassingOutsideRatio).toBeLessThanOrEqual(0.01);

      const expectedHouseKeys = GOOCH_DILLARD_HOUSE_SPECS
        .filter((spec) => spec.district === (shell.buildingId === "w44528276" ? "gooch" : "dillard"))
        .map((spec) => spec.key);
      expect(shell.assignments.map((assignment) => assignment.houseKey)).toEqual(expectedHouseKeys);
      expect(shell.edgeHouseKeys).toHaveLength(shell.ring.length);

      const assignedEdgeIndexes = shell.assignments.flatMap((assignment) => assignment.edgeIndexes);
      expect(new Set(assignedEdgeIndexes).size, `${shell.buildingId} unique assigned edges`).toBe(shell.ring.length);
      expect([...assignedEdgeIndexes].sort((a, b) => a - b)).toEqual(Array.from({ length: shell.ring.length }, (_, index) => index));
      for (const assignment of shell.assignments) {
        expect(assignment.edgeIndexes.length).toBeGreaterThan(0);
        expect(assignment.perimeterMeters).toBeGreaterThan(15);
        for (const run of assignment.runs) {
          expect(run.perimeterMeters).toBeGreaterThanOrEqual(7);
          for (let index = 0; index < run.edgeIndexes.length - 1; index += 1) {
            expect((run.edgeIndexes[index]! + 1) % shell.ring.length, `${assignment.houseKey} contiguous run`).toBe(run.edgeIndexes[index + 1]);
          }
        }
      }
    }

    const jointCount = model.flatMap((shell) => shell.assignments).filter((assignment) => assignment.jointRevealEdgeIndex !== undefined).length;
    expect(jointCount).toBeGreaterThanOrEqual(7);
  });

  it("preserves the committed 13.5m measured height as an absolute cap while following measured-ring terrain pads", () => {
    const { materials, terrain, district } = buildDistrict();
    expect(district).toBeDefined();
    if (!district) throw new Error("missing Gooch/Dillard landmark");
    const model = createGoochDillardMassingModel(world);
    const pads = model.map((shell) => measureTerrainPad(terrain, shell.ring));
    const highestPad = Math.max(...pads.map((pad) => pad.base));
    const lowestPad = Math.min(...pads.map((pad) => pad.base));
    expect(highestPad - lowestPad).toBeGreaterThan(3.5);
    expect(maxGeometryY(district)).toBeCloseTo(highestPad + 13.5, 4);
    expect(district.userData.features.measuredHeightPolicy).toContain("13.5m");
    expect(district.userData.features.terrainConformingFoundationSegments).toBeGreaterThan(60);
    materials.dispose();
  });

  it("keeps facade rhythm, entries, reveals, roof, foundation, evidence, and merged draw-call cost bounded", () => {
    const { materials, district } = buildDistrict();
    expect(district).toBeDefined();
    if (!district) throw new Error("missing Gooch/Dillard landmark");
    const features = district.userData.features;
    expect(features.repetitivePunchedWindowOpenings).toBeGreaterThan(400);
    expect(features.repetitivePunchedWindowOpenings).toBeLessThan(560);
    expect(features.lightWindowSills).toBeGreaterThan(400);
    expect(features.punchedWindowLintels).toBeGreaterThan(200);
    expect(features.punchedWindowLintels).toBeLessThan(features.repetitivePunchedWindowOpenings);
    expect(features.attachedResidentialBayFins).toBeGreaterThanOrEqual(60);
    expect(features.groundFloorCommonRoomGlazingStrips).toBeGreaterThanOrEqual(6);
    expect(features.groundFloorCommonRoomGlazingStrips).toBeLessThanOrEqual(9);
    expect(features.courtyardPathOverlayTriangles).toBeLessThan(700);
    expect(features.articulatedEntries).toBe(9);
    expect(features.pavedEntryAprons).toBe(9);
    expect(features.foundationPlantingBedSegments).toBeGreaterThanOrEqual(27);
    expect(features.clippedFoundationHedges).toBe(9);
    expect(features.measuredCourtyardPathOverlays).toBe(12);
    expect(features.pavedCourtyardNodes).toBe(5);
    expect(features.wornOliveLawnPatches).toBeGreaterThanOrEqual(10);
    expect(features.groundedCourtyardSeatEdges).toBe(0);
    expect(features.courtyardAccessTerraces).toBe(9);
    expect(features.terraceBrickFins).toBe(18);
    expect(features.terraceRailingPosts).toBeGreaterThan(50);
    const measuredEdgeCount = createGoochDillardMassingModel(world).reduce((sum, shell) => sum + shell.ring.length, 0);
    expect(features.lightTrimCopingEdges).toBe(measuredEdgeCount);
    expect(features.roofscapeVolumesBelowMeasuredCap).toBe(6);
    expect(features.loweredConnectorLinksBelowMeasuredCap).toBe(1);
    expect(features.connectorEvidence).toContain("bounded inferred secondary circulation fabric");
    expect(features.houseTransitionJointReveals).toBeGreaterThanOrEqual(7);
    expect(features.houseTransitionJointRevealPolicy).toContain("no physical circulation gap");
    expect(features.measuredMassingCoverageRatios).toBe("w44528238:1.0000,w44528276:1.0000");
    expect(features.measuredMassingOutsideRatios).toBe("w44528238:0.0000,w44528276:0.0000");
    expect(features.measuredMassingRatioExclusions).toContain("bounded inferred connector");
    expect(features.houseSubdivisionEvidence).toContain("derived/bounded inference");
    expect(features.facadeEvidence).toContain("derived/inferred");
    expect(features.terrainEvidence).toContain("measured");
    expect(features.courtyardEvidence).toContain("published Grounds Plan");
    expect(district.userData.triangleBudget.total).toBeGreaterThan(5_500);
    expect(district.userData.triangleBudget.total).toBeLessThanOrEqual(9_400);
    expect(district.userData.triangleBudget.total).toBeLessThan(9_500);
    expect(district.children.filter((child) => child instanceof THREE.Mesh)).toHaveLength(2);
    materials.dispose();
  });
});

describe("Gooch/Dillard walking and renderer cost gates", () => {
  it("keeps the named courtyard and pedestrian proof positions collision-free at walking height", () => {
    const terrain = createTerrainSampler(world.terrain);
    const collision = createCollisionSystem(world);
    const positions = [
      [-1120.0, 646.0],
      [-1256.0, 675.0],
      [-1236.0, 704.0],
      [-1248.0, 664.0],
      [-1232.0, 706.0],
      [-1164.0, 724.0],
    ] as const;
    for (const [x, z] of positions) {
      const ground = terrain.sampleHeight(x, z);
      expect(collision.resolveCircle(x, z, 0.62, ground), `${x},${z} circle`).toHaveLength(0);
      expect(collision.resolveCapsule(x, z, 0.62, ground + 0.03, ground + 1.95), `${x},${z} capsule`).toHaveLength(0);
      expect(collision.raycastDown(x, z, ground + 3), `${x},${z} raycast`).not.toBeNull();
    }
    collision.dispose();
  });

  it("keeps the full renderer under the existing district triangle ceiling after footprint consumption", () => {
    const renderer = createWorldRenderer(world);
    expect(renderer.stats.triangles).toBeLessThan(1_250_000);
    renderer.dispose();
  }, 30_000);
});
