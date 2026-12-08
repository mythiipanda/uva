import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createWorldRenderer } from "../src/game/world";
import { createCollisionSystem } from "../src/game/world/collision";
import { buildLandmarks } from "../src/game/world/landmarks";
import {
  GOOCH_DILLARD_HOUSE_SPECS,
  GOOCH_DILLARD_MEASURED_BUILDING_IDS,
  goochDillardHouseRing,
} from "../src/game/world/landmarks/gooch-dillard-district";
import { createWorldMaterials } from "../src/game/render/materials";
import { createTerrainSampler, measureTerrainPad } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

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

describe("Gooch/Dillard district measured evidence and massing", () => {
  it("consumes both measured OSM footprints once while replacing them with nine distinct house volumes", () => {
    const { materials, result, district } = buildDistrict();
    expect(district).toBeDefined();
    for (const id of GOOCH_DILLARD_MEASURED_BUILDING_IDS) {
      expect(result.consumedBuildingIds.has(id), id).toBe(true);
    }
    expect(district?.userData.features).toMatchObject({
      detailedResidenceHalls: 9,
      publishedNineBuildingCount: 9,
      goochHouseVolumes: 4,
      dillardHouseVolumes: 5,
      consumesBuildingFootprint: true,
      measuredHeightMeters: 13.5,
      recessedEntryDepthAndCanopies: true,
    });
    expect(district?.userData.features.consumedBuildingIds).toBe("w44528238,w44528276");
    expect(district?.userData.features.connectorVolumesNotCountedAsHouses).toBe(1);
    expect(district?.userData.evidenceQuality).toContain("measured-osm-footprints");
    expect(district?.userData.evidenceQuality).toContain("bounded-inferred-house-subdivision");
    materials.dispose();
  });

  it("preserves the committed 13.5m measured height as an absolute cap while allowing terrain-stepped pads", () => {
    const { materials, terrain, district } = buildDistrict();
    expect(district).toBeDefined();
    if (!district) throw new Error("missing Gooch/Dillard landmark");
    const pads = GOOCH_DILLARD_HOUSE_SPECS.map((spec) => measureTerrainPad(terrain, goochDillardHouseRing(spec)));
    const highestPad = Math.max(...pads.map((pad) => pad.base));
    const lowestPad = Math.min(...pads.map((pad) => pad.base));
    expect(highestPad - lowestPad).toBeGreaterThan(3.5);
    expect(maxGeometryY(district)).toBeCloseTo(highestPad + 13.5, 4);
    expect(district.userData.features.measuredHeightPolicy).toContain("13.5m");
    expect(district.userData.features.terrainConformingFoundationSegments).toBeGreaterThan(60);
    materials.dispose();
  });

  it("encodes courtyard-scale separation rather than a monolithic dormitory slab", () => {
    const goochChainCenters = GOOCH_DILLARD_HOUSE_SPECS
      .filter((spec) => spec.district === "gooch" && spec.key !== "gooch-4")
      .map((spec) => [(spec.a[0] + spec.b[0]) / 2, (spec.a[1] + spec.b[1]) / 2] as const);
    const dillardSpineCenters = GOOCH_DILLARD_HOUSE_SPECS
      .filter((spec) => spec.key === "dillard-1" || spec.key === "dillard-2" || spec.key === "dillard-3")
      .map((spec) => [(spec.a[0] + spec.b[0]) / 2, (spec.a[1] + spec.b[1]) / 2] as const);
    let minimumSeparation = Infinity;
    for (const [gx, gz] of goochChainCenters) {
      for (const [dx, dz] of dillardSpineCenters) {
        minimumSeparation = Math.min(minimumSeparation, Math.hypot(gx - dx, gz - dz));
      }
    }
    expect(minimumSeparation).toBeGreaterThan(55);
    expect(minimumSeparation).toBeLessThan(115);
    const lengths = GOOCH_DILLARD_HOUSE_SPECS.map((spec) => Math.hypot(spec.b[0] - spec.a[0], spec.b[1] - spec.a[1]));
    expect(Math.min(...lengths)).toBeGreaterThan(15);
    expect(Math.max(...lengths)).toBeLessThan(60);
  });

  it("keeps facade rhythm, entry, roof, foundation, evidence, and merged draw-call cost bounded", () => {
    const { materials, district } = buildDistrict();
    expect(district).toBeDefined();
    if (!district) throw new Error("missing Gooch/Dillard landmark");
    const features = district.userData.features;
    expect(features.repetitivePunchedWindowOpenings).toBeGreaterThan(550);
    expect(features.repetitivePunchedWindowOpenings).toBeLessThan(760);
    expect(features.lightWindowSills).toBeGreaterThan(550);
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
    expect(features.lightTrimCopingEdges).toBe(36);
    expect(features.roofscapeVolumesBelowMeasuredCap).toBe(6);
    expect(features.loweredConnectorLinksBelowMeasuredCap).toBe(1);
    expect(features.houseSubdivisionEvidence).toContain("derived/bounded inference");
    expect(features.facadeEvidence).toContain("derived/inferred");
    expect(features.terrainEvidence).toContain("measured");
    expect(features.courtyardEvidence).toContain("published Grounds Plan");
    expect(district.userData.triangleBudget.total).toBeGreaterThan(5_500);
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
