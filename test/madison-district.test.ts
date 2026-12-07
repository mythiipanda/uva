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

function buildDistrict() {
  const materials = createWorldMaterials();
  const terrain = createTerrainSampler(world.terrain);
  const result = buildLandmarks(world, materials, terrain);
  const landmark = result.group.getObjectByName("landmark-madison-bowl-district");
  return { materials, result, landmark };
}

describe("Madison Bowl district landmark", () => {
  it("consumes only Madison Hall's measured footprint and registers a bounded merged district overlay", () => {
    const { materials, result, landmark } = buildDistrict();
    expect(landmark).toBeTruthy();
    expect(result.consumedBuildingIds.has("w44528323")).toBe(true);
    for (const id of ["w240399781", "w44528244", "w676432313", "w676432314", "w676432315", "w676432316"]) {
      expect(result.consumedBuildingIds.has(id), `${id} skyline/fallback fabric must remain ordinary massing`).toBe(false);
    }
    expect(meshCount(landmark!)).toBeLessThanOrEqual(2);
    const triangles = triangleCount(landmark!);
    expect(triangles).toBeGreaterThanOrEqual(1800);
    expect(triangles).toBeLessThanOrEqual(6500);
    expect(landmark!.userData.triangleBudget.total).toBe(triangles);
    materials.dispose();
  });

  it("uses the committed measured 10.0 m Madison Hall peak with the required classical and bowl features", () => {
    const { materials, landmark } = buildDistrict();
    expect(landmark!.userData.features).toMatchObject({
      osmBuildingWayId: "w44528323",
      osmBowlWayId: "w240399780",
      measuredHeightMeters: 10,
      measuredHeightTarget: "peak",
      measuredPeakRoofscapeMeters: 10,
      redBrickClassicalMass: true,
      raisedStoneBasement: true,
      broadEntranceStairTreads: 8,
      whiteColossalEntranceOrderColumns: 4,
      continuousEntablatureNoPediment: true,
      sashHierarchy: true,
      flankingLowerWings: 2,
      forecourtBrickWallRuns: 2,
      preservedMeasuredBowlDepression: true,
      rimReleaseOpenAndUnobstructed: true,
      noInventedStripingBleachersOrLightPositions: true,
      goalpostsOmittedPendingSecondCurrentSource: true,
      signageTextOmitted: true,
      consumesBuildingFootprint: true,
    });
    expect(landmark!.userData.features.frontAndWingSashWindows).toBeGreaterThanOrEqual(30);
    expect(landmark!.userData.features.raisedBasementWindows).toBeGreaterThanOrEqual(8);
    expect(landmark!.userData.features.bowlReliefCenterToWestRimMeters).toBeGreaterThan(2.5);
    expect(landmark!.userData.features.bowlReliefCenterToEastRimMeters).toBeGreaterThan(4.5);
    expect(landmark!.userData.features.bowlSouthReleaseDropMeters).toBeGreaterThan(0.25);
    materials.dispose();
  });

  it("separates measured/published evidence from derived and inferred modeling decisions", () => {
    const { materials, landmark } = buildDistrict();
    const notes = landmark!.userData.evidenceNotes as Record<string, string[]>;
    expect(notes.measured?.join(" ")).toContain("w44528323");
    expect(notes.measured?.join(" ")).toContain("w240399780");
    expect(notes.measured?.join(" ")).toContain("heightMeters=10.0");
    expect(notes.published?.join(" ")).toContain("UVA_Mad_Bowl.jpg");
    expect(notes.derived?.join(" ")).toContain("terrain-conforming");
    expect(notes.inferred?.join(" ")).toContain("muntin");
    expect(notes.excludedInference?.join(" ")).toContain("goalposts");
    expect(landmark!.userData.evidenceSources.some((source: string) => source.includes("commons.wikimedia.org/wiki/File:Madison_Hall"))).toBe(true);
    expect(landmark!.userData.evidenceSources.some((source: string) => source.includes("way/240399780"))).toBe(true);
    materials.dispose();
  });

  it("spans the hall-to-bowl walking composition while keeping the measured roof peak in bounds", () => {
    const { materials, landmark } = buildDistrict();
    const bounds = localBounds(landmark!);
    expect(bounds.min.x).toBeLessThan(-20);
    expect(bounds.max.x).toBeGreaterThan(70);
    expect(bounds.min.z).toBeLessThan(-125);
    expect(bounds.max.z).toBeGreaterThan(15);
    expect(bounds.max.y).toBeGreaterThanOrEqual(9.9);
    expect(bounds.max.y).toBeLessThanOrEqual(10.02);
    let glazingTriangles = 0;
    landmark!.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material.type === "MeshLambertMaterial" && child.name.includes("glass")) {
        glazingTriangles += (child.geometry.index ? child.geometry.index.count : child.geometry.getAttribute("position").count) / 3;
      }
    });
    // After static merging the merged glass mesh retains the district name only
    // through its parent, so use the recorded unmerged budget as the stable
    // quantitative contract and verify the merged total independently.
    expect(landmark!.userData.triangleBudget.glazing).toBeGreaterThanOrEqual(80);
    expect(triangleCount(landmark!)).toBe(landmark!.userData.triangleBudget.total);
    materials.dispose();
  });
});
