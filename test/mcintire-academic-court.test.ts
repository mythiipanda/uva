import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials, type WorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import { MCINTIRE_ACADEMIC_COURT_ORDERED_IDS } from "../src/game/world/landmarks/mcintire-academic-court";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const [BRYAN_ID, COCKE_ID, MINOR_ID] = MCINTIRE_ACADEMIC_COURT_ORDERED_IDS;

function courtWorld(includeAmphitheatreLandmark = true): WorldSnapshot {
  const snapshot = emptyWorldSnapshot();
  snapshot.buildings.push(...structuredClone(world.buildings.filter((building) => MCINTIRE_ACADEMIC_COURT_ORDERED_IDS.includes(building.id as never))));
  if (includeAmphitheatreLandmark) {
    snapshot.landmarks.push(...structuredClone(world.landmarks.filter((landmark) => landmark.id === "mcintire-amphitheatre")));
  }
  snapshot.names.push(...world.names);
  return snapshot;
}

function buildCourt(materials: WorldMaterials, terrain = false) {
  return buildLandmarks(
    courtWorld(),
    materials,
    terrain ? createTerrainSampler(world.terrain) : undefined,
  );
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

function meshCount(object: THREE.Object3D): number {
  let count = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) count += 1;
  });
  return count;
}

function verticalExtent(object: THREE.Object3D): { minY: number; maxY: number } {
  let minY = Infinity;
  let maxY = -Infinity;
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    for (let index = 0; index < positions.count; index += 1) {
      minY = Math.min(minY, positions.getY(index));
      maxY = Math.max(maxY, positions.getY(index));
    }
  });
  return { minY, maxY };
}

describe("McIntire academic court reconstruction", () => {
  it("consumes exactly the three scoped OSM footprints without touching amphitheatre ownership", () => {
    const materials = createWorldMaterials();
    const result = buildCourt(materials);
    expect([...result.consumedBuildingIds].sort()).toEqual([...MCINTIRE_ACADEMIC_COURT_ORDERED_IDS].sort());
    expect(result.consumedBuildingIds.has(BRYAN_ID)).toBe(true);
    expect(result.consumedBuildingIds.has(COCKE_ID)).toBe(true);
    expect(result.consumedBuildingIds.has(MINOR_ID)).toBe(true);
    expect(result.consumedBuildingIds.size).toBe(3);

    const amphitheatre = result.group.getObjectByName("landmark-mcintire-amphitheatre")!;
    expect(amphitheatre).toBeTruthy();
    expect(amphitheatre.userData.features.continuousCurvedStoneStepBowl).toBe(true);
    for (const name of ["landmark-bryan-hall-court-edge", "landmark-cocke-hall-court-edge", "landmark-minor-hall-court-edge"]) {
      const object = result.group.getObjectByName(name)!;
      expect(object).toBeTruthy();
      expect(object.userData.features.inventedAmphitheatreGeometry).toBe(false);
      expect(object.userData.features.continuousCurvedStoneStepBowl).toBeUndefined();
    }
    materials.dispose();
  });

  it("preserves the committed measured Bryan and Cocke height controls and marks Minor non-measured", () => {
    const materials = createWorldMaterials();
    const result = buildCourt(materials);
    const bryan = result.group.getObjectByName("landmark-bryan-hall-court-edge")!;
    const cocke = result.group.getObjectByName("landmark-cocke-hall-court-edge")!;
    const minor = result.group.getObjectByName("landmark-minor-hall-court-edge")!;

    expect(bryan.userData.features.measuredHeightEvidence).toBe(true);
    expect(bryan.userData.features.measuredHeightMeters).toBe(13.7);
    expect(verticalExtent(bryan).maxY).toBeCloseTo(13.7, 4);

    expect(cocke.userData.features.measuredHeightEvidence).toBe(true);
    expect(cocke.userData.features.measuredHeightMeters).toBe(10.3);
    expect(verticalExtent(cocke).maxY).toBeLessThanOrEqual(10.301);
    expect(verticalExtent(cocke).maxY).toBeGreaterThan(10.1);

    expect(minor.userData.features.measuredHeightEvidence).toBe(false);
    expect(minor.userData.features.measuredHeightMeters).toBe("non-measured");
    expect(String(minor.userData.features.uncertainty)).toContain("no committed measured-height row");
    expect(minor.userData.evidenceQuality).toContain("non-measured-height");
    materials.dispose();
  });

  it("encodes the evidence-backed court-facing visual mechanisms with bounded merged cost", () => {
    const materials = createWorldMaterials();
    const result = buildCourt(materials);
    const bryan = result.group.getObjectByName("landmark-bryan-hall-court-edge")!;
    const cocke = result.group.getObjectByName("landmark-cocke-hall-court-edge")!;
    const minor = result.group.getObjectByName("landmark-minor-hall-court-edge")!;

    expect(bryan.userData.features).toMatchObject({
      measuredOsmFootprint: true,
      exactScopedOsmWay: BRYAN_ID,
      postmodernLongBrickMass: true,
      whiteStoaArcade: true,
      rooftopMonitorClerestory: 1,
      connectorMassingPreserved: true,
      measuredFacade: false,
    });
    expect(bryan.userData.features.arcadeBays).toBeGreaterThanOrEqual(8);
    expect(bryan.userData.features.oversizedSquareWhiteFramedOpenings).toBeGreaterThanOrEqual(8);
    expect(bryan.userData.features.recessedMasonryApertures).toBeGreaterThanOrEqual(24);
    expect(bryan.userData.features.apertureMinimumGlazingBehindExteriorAnnulusMeters).toBeGreaterThanOrEqual(0.1);
    expect(String(bryan.userData.features.apertureJoinery)).toContain("inferred");

    expect(cocke.userData.features).toMatchObject({
      measuredOsmFootprint: true,
      exactScopedOsmWay: COCKE_ID,
      raisedStoneBasement: true,
      brickPianoNobile: true,
      whiteEntablature: true,
      pedimentedEndCompositions: 2,
      connectorMassingPreserved: true,
      measuredFacade: false,
    });
    expect(cocke.userData.features.tallSashRhythm).toBeGreaterThanOrEqual(5);
    expect(cocke.userData.features.classicalPilasters).toBeGreaterThanOrEqual(8);
    expect(cocke.userData.features.recessedMasonryApertures).toBeGreaterThanOrEqual(10);
    expect(cocke.userData.features.apertureMinimumGlazingBehindExteriorAnnulusMeters).toBeGreaterThanOrEqual(0.1);

    expect(minor.userData.features).toMatchObject({
      measuredOsmFootprint: true,
      exactScopedOsmWay: MINOR_ID,
      compactClassicalPortico: true,
      porticoColumns: 4,
      classicalEntablature: true,
      masonryBase: true,
      connectorMassingPreserved: true,
      measuredFacade: false,
    });
    expect(minor.userData.features.courtSashWindows).toBeGreaterThanOrEqual(4);
    expect(minor.userData.features.recessedMasonryApertures).toBeGreaterThanOrEqual(5);
    expect(minor.userData.features.apertureMinimumGlazingBehindExteriorAnnulusMeters).toBeGreaterThanOrEqual(0.1);

    for (const object of [bryan, cocke, minor]) {
      expect(meshCount(object)).toBeLessThanOrEqual(2);
      expect(object.userData.evidenceSources.join("\n")).toContain("Wikimedia Commons");
      expect(object.userData.provenance.measured.join(" ")).toContain("footprint");
    }
    expect(triangleCount(bryan)).toBeGreaterThan(250);
    expect(triangleCount(bryan)).toBeLessThan(850);
    expect(triangleCount(cocke)).toBeGreaterThan(300);
    expect(triangleCount(cocke)).toBeLessThan(800);
    expect(triangleCount(minor)).toBeGreaterThan(180);
    expect(triangleCount(minor)).toBeLessThan(600);
    expect(triangleCount(bryan) + triangleCount(cocke) + triangleCount(minor)).toBeLessThan(1800);
    materials.dispose();
  });

  it("places the court buildings on terrain pads without changing their local measured height controls", () => {
    const materials = createWorldMaterials();
    const result = buildCourt(materials, true);
    for (const name of ["landmark-bryan-hall-court-edge", "landmark-cocke-hall-court-edge", "landmark-minor-hall-court-edge"]) {
      const object = result.group.getObjectByName(name)!;
      const terrainFit = object.userData.provenance.terrainFit as { padBase: number; skirtDepth: number };
      expect(object.position.y).toBeCloseTo(terrainFit.padBase, 5);
      expect(terrainFit.skirtDepth).toBeGreaterThan(0);
      expect(verticalExtent(object).minY).toBeLessThanOrEqual(-terrainFit.skirtDepth + 0.01);
    }
    materials.dispose();
  });
});
