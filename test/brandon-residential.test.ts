import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import {
  BRANDON_RESIDENTIAL_BUILDING_IDS,
  buildBrandonResidentialLandmark,
} from "../src/game/world/landmarks/brandon-residential";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const targetIds = Object.values(BRANDON_RESIDENTIAL_BUILDING_IDS);

function triangleCount(object: THREE.Object3D): number {
  let triangles = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      triangles += (child.geometry.index ? child.geometry.index.count : child.geometry.getAttribute("position").count) / 3;
    }
  });
  return Math.round(triangles);
}

function meshCount(object: THREE.Object3D): number {
  let count = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) count += 1;
  });
  return count;
}

function localBounds(object: THREE.Object3D): THREE.Box3 {
  const bounds = new THREE.Box3();
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.geometry.computeBoundingBox();
    bounds.union(child.geometry.boundingBox!);
  });
  return bounds;
}

describe("Brandon residential landmark replacement", () => {
  it("consumes exactly the four target fallback footprints and stays within the merged geometry budget", () => {
    const materials = createWorldMaterials();
    const directGroup = new THREE.Group();
    const directConsumed = buildBrandonResidentialLandmark(directGroup, world, materials, createTerrainSampler(world.terrain));
    expect([...directConsumed].sort()).toEqual([...targetIds].sort());

    const result = buildLandmarks(world, materials, createTerrainSampler(world.terrain));
    const landmark = result.group.getObjectByName("landmark-brandon-residential");
    expect(landmark).toBeTruthy();
    for (const id of targetIds) {
      expect(result.consumedBuildingIds.has(id), `${id} should be removed from ordinary fallback massing`).toBe(true);
    }

    expect(meshCount(landmark!)).toBeLessThanOrEqual(2);
    const triangles = triangleCount(landmark!);
    expect(triangles).toBeGreaterThan(4_000);
    expect(triangles).toBeLessThanOrEqual(10_000);
    expect(landmark!.userData.triangleBudget.total).toBe(triangles);
    expect(landmark!.userData.triangleBudget.solid).toBeGreaterThan(2_000);
    expect(landmark!.userData.triangleBudget.glazing).toBeGreaterThan(1_500);

    const usedMaterials = new Set<THREE.Material>();
    landmark!.traverse((child) => {
      if (child instanceof THREE.Mesh) usedMaterials.add(child.material as THREE.Material);
    });
    expect(usedMaterials).toEqual(new Set([materials.solid, materials.window]));
    materials.dispose();
  });

  it("records honest measured-versus-inferred heights and contemporary residential systems", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials, createTerrainSampler(world.terrain));
    const landmark = result.group.getObjectByName("landmark-brandon-residential")!;

    expect(landmark.userData.features).toMatchObject({
      detailedResidenceHalls: 4,
      consumesBuildingFootprint: true,
      consumedBuildingIds: "w1316238491,w1316238492,w856078339,w44528357",
      gradeRegisteredEntrances: 4,
      contemporaryFlatParapets: 4,
      roofMechanicalVolumes: 4,
      gastonHeightMeters: 19.3,
      ramazaniHeightMeters: 23.2,
      bondHeightMeters: 22.7,
      biceHeightMeters: 24.3,
    });
    expect(landmark.userData.features.repetitivePunchedWindowOpenings).toBeGreaterThan(850);
    expect(landmark.userData.features.terrainConformingFoundationSegments).toBeGreaterThan(100);
    expect(landmark.userData.evidenceQuality).toBe("mixed-usgs-measured-and-bounded-inference");

    const features = landmark.userData.features as Record<string, string | number | boolean>;
    expect(features.gastonHeightProvenance).toContain("bounded inference");
    expect(features.ramazaniHeightProvenance).toContain("bounded inference");
    expect(features.bondHeightProvenance).toContain("bounded inference");
    expect(features.biceHeightProvenance).toContain("measured");
    expect(features.biceHeightProvenance).toContain("nine-story");
    expect(JSON.stringify(landmark.userData)).toContain("Ramazani");
    expect(JSON.stringify(landmark.userData)).not.toContain("Ramaswami");

    const sources = landmark.userData.evidenceSources as string[];
    expect(sources.some((url) => url.includes("clarknexsen.com"))).toBe(true);
    expect(sources.some((url) => url.includes("goodyclancy.com"))).toBe(true);
    expect(sources.some((url) => url.includes("usgs.gov"))).toBe(true);
    materials.dispose();
  });

  it("spans the precinct at contemporary mid-rise scale with terrain registration and real glazing", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials, createTerrainSampler(world.terrain));
    const landmark = result.group.getObjectByName("landmark-brandon-residential")!;
    const bounds = localBounds(landmark);

    expect(bounds.min.x).toBeLessThan(-150);
    expect(bounds.max.x).toBeGreaterThan(-65);
    expect(bounds.min.z).toBeLessThan(495);
    expect(bounds.max.z).toBeGreaterThan(750);
    expect(bounds.min.y).toBeLessThan(-33);
    expect(bounds.max.y).toBeGreaterThan(-1.2);
    expect(bounds.max.y - bounds.min.y).toBeGreaterThan(30);

    let glazingTriangles = 0;
    landmark.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material === materials.window) {
        glazingTriangles += (child.geometry.index ? child.geometry.index.count : child.geometry.getAttribute("position").count) / 3;
      }
    });
    expect(Math.round(glazingTriangles)).toBeGreaterThan(1_500);
    materials.dispose();
  });
});
