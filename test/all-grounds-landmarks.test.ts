import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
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

function glazingTriangles(object: THREE.Object3D, materials: ReturnType<typeof createWorldMaterials>): number {
  let count = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh && child.material === materials.window) {
      count += (child.geometry.index ? child.geometry.index.count : child.geometry.getAttribute("position").count) / 3;
    }
  });
  return Math.round(count);
}

describe("all-Grounds non-central landmark cohort", () => {
  it("builds six bounded anchors across engineering, residential, and athletic-edge districts", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const expectations = [
      ["landmark-thornton-hall", 250, 2200],
      ["landmark-olsson-hall", 250, 2200],
      ["landmark-wilsdorf-hall", 150, 1600],
      ["landmark-alderman-road-new-dorms", 800, 8500],
      ["landmark-davenport-field", 950, 8500],
      ["landmark-aquatic-fitness-center", 450, 3800],
    ] as const;

    let cohortTriangles = 0;
    for (const [name, minimum, maximum] of expectations) {
      const landmark = result.group.getObjectByName(name);
      expect(landmark, name).toBeTruthy();
      expect(meshCount(landmark!), `${name} mesh count`).toBeLessThanOrEqual(2);
      const triangles = triangleCount(landmark!);
      expect(triangles, `${name} lower triangle bound`).toBeGreaterThanOrEqual(minimum);
      expect(triangles, `${name} upper triangle bound`).toBeLessThanOrEqual(maximum);
      expect(landmark!.userData.triangleBudget.total).toBe(triangles);
      expect(landmark!.userData.evidenceQuality).toBe("curated-public-evidence-inferred-dimensions");
      expect(Array.isArray(landmark!.userData.evidenceSources)).toBe(true);
      expect((landmark!.userData.evidenceSources as string[]).length).toBeGreaterThanOrEqual(3);
      cohortTriangles += triangles;
    }
    expect(cohortTriangles).toBeLessThanOrEqual(23_000);
    materials.dispose();
  });

  it("consumes replaced athletic and Alderman footprints while keeping unrelated science massing as collision-safe fallback", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);

    expect(result.consumedBuildingIds.has("w44528309")).toBe(true);
    expect(result.consumedBuildingIds.has("w44528462")).toBe(true);
    for (const id of [
      "w44528364",
      "w44528664",
      "w121836436",
      "w210899372",
      "w210899373",
      "w339417458",
      "w339417460",
      "w339417462",
      "w497020255",
    ]) {
      expect(result.consumedBuildingIds.has(id), `${id} should be consumed by measured Alderman fabric`).toBe(true);
    }
    for (const id of ["r330904", "w44528325", "w44528451"]) {
      expect(result.consumedBuildingIds.has(id), `${id} should remain in ordinary massing`).toBe(false);
    }

    const thornton = result.group.getObjectByName("landmark-thornton-hall")!;
    const olsson = result.group.getObjectByName("landmark-olsson-hall")!;
    const wilsdorf = result.group.getObjectByName("landmark-wilsdorf-hall")!;
    const alderman = result.group.getObjectByName("landmark-alderman-road-new-dorms")!;
    expect(thornton.userData.features.consumesBuildingFootprint).toBe(false);
    expect(olsson.userData.features.consumesBuildingFootprint).toBe(false);
    expect(wilsdorf.userData.features.consumesBuildingFootprint).toBe(false);
    expect(alderman.userData.features.consumesBuildingFootprint).toBe(true);
    materials.dispose();
  });

  it("records factual district-specific features and public evidence rather than invented ornament", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);

    expect(result.group.getObjectByName("landmark-thornton-hall")!.userData.features).toMatchObject({
      dardenCourtArchedBays: 9,
      tripleArchedCourtEntrance: true,
      continuousWhiteStringcourses: 2,
    });
    expect(result.group.getObjectByName("landmark-olsson-hall")!.userData.features).toMatchObject({
      engineersWayPedimentedPortico: true,
      twoColumnPedimentedEntrance: true,
      raisedEntranceStair: true,
    });
    expect(result.group.getObjectByName("landmark-wilsdorf-hall")!.userData.features).toMatchObject({
      twoFloorAtriumCurtainWall: true,
      brickAndArchitecturalPrecastBands: true,
      linkedLaboratoryMass: true,
    });
    expect(result.group.getObjectByName("landmark-alderman-road-new-dorms")!.userData.features).toMatchObject({
      detailedResidenceHalls: 9,
      entryCanopies: 9,
      brickPierEntryCanopies: true,
      glazedCornerStairTowers: 9,
      paleUpperFloorBands: true,
    });
    expect(result.group.getObjectByName("landmark-davenport-field")!.userData.features).toMatchObject({
      curvedGrandstandBowl: true,
      rightFieldGrandEntry: true,
      wrapAroundElevatedConcourse: true,
      thirdBaseGrassBerm: true,
    });
    expect(result.group.getObjectByName("landmark-aquatic-fitness-center")!.userData.features).toMatchObject({
      natatoriumStorefrontGlass: true,
      threeCourtGymnasiumMass: true,
      precastEntranceCanopies: 3,
      metalRoofSeams: true,
    });

    const allEvidence = [
      "landmark-thornton-hall",
      "landmark-olsson-hall",
      "landmark-wilsdorf-hall",
      "landmark-alderman-road-new-dorms",
      "landmark-davenport-field",
      "landmark-aquatic-fitness-center",
    ].flatMap((name) => result.group.getObjectByName(name)!.userData.evidenceSources as string[]);
    expect(allEvidence.some((url) => url.includes("engineering.virginia.edu"))).toBe(true);
    expect(allEvidence.some((url) => url.includes("ayerssaintgross.com"))).toBe(true);
    expect(allEvidence.some((url) => url.includes("grimmandparker.com"))).toBe(true);
    expect(allEvidence.some((url) => url.includes("rec.virginia.edu"))).toBe(true);
    expect(allEvidence.some((url) => url.includes("openstreetmap.org"))).toBe(true);
    materials.dispose();
  });

  it("gives Davenport Field and the Aquatic and Fitness Center large, legible non-generic forms", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const davenport = result.group.getObjectByName("landmark-davenport-field")!;
    const aquatic = result.group.getObjectByName("landmark-aquatic-fitness-center")!;

    const davenportBounds = localBounds(davenport);
    expect(davenportBounds.max.x - davenportBounds.min.x).toBeGreaterThan(115);
    expect(davenportBounds.max.z - davenportBounds.min.z).toBeGreaterThan(125);
    expect(davenportBounds.max.y).toBeGreaterThan(18);
    expect(glazingTriangles(davenport, materials)).toBeGreaterThan(10);

    const aquaticBounds = localBounds(aquatic);
    expect(aquaticBounds.max.x - aquaticBounds.min.x).toBeGreaterThan(70);
    expect(aquaticBounds.max.z - aquaticBounds.min.z).toBeGreaterThan(65);
    expect(aquaticBounds.max.y).toBeGreaterThan(9.5);
    expect(glazingTriangles(aquatic, materials)).toBeGreaterThan(30);
    materials.dispose();
  });
});
