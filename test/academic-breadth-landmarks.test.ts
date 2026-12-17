import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import { MCINTIRE_STEP_RISER_HEIGHT_METERS } from "../src/game/world/landmarks/mcintire";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const buildingIds = ["w44528583", "w44528141", "w44528176", "w44528558"] as const;
const objectNames = [
  "landmark-mcintire-amphitheatre",
  "landmark-clemons-library",
  "landmark-campbell-hall",
  "landmark-gilmer-hall",
] as const;

function targetWorld(): WorldSnapshot {
  const snapshot = emptyWorldSnapshot();
  snapshot.buildings.push(...structuredClone(world.buildings.filter((building) => buildingIds.includes(building.id as never))));
  snapshot.landmarks.push(...structuredClone(world.landmarks.filter((landmark) => landmark.id === "mcintire-amphitheatre")));
  snapshot.lines.push(...structuredClone(world.lines));
  snapshot.areas.push(...structuredClone(world.areas));
  snapshot.points.push(...structuredClone(world.points));
  snapshot.names.push(...world.names);
  if (world.terrain) snapshot.terrain = structuredClone(world.terrain);
  return snapshot;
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

function buildBreadthLandmarks() {
  const materials = createWorldMaterials();
  const snapshot = targetWorld();
  const terrain = createTerrainSampler(snapshot.terrain);
  const result = buildLandmarks(snapshot, materials, terrain);
  return { materials, result };
}

describe("central academic breadth landmarks", () => {
  it("consumes the four measured academic footprints and keeps each reconstruction inside a bounded merged cost", () => {
    const { materials, result } = buildBreadthLandmarks();
    for (const id of buildingIds) expect(result.consumedBuildingIds.has(id)).toBe(true);
    for (const name of objectNames) expect(result.group.getObjectByName(name)).toBeTruthy();

    const mcintire = result.group.getObjectByName("landmark-mcintire-amphitheatre")!;
    const clemons = result.group.getObjectByName("landmark-clemons-library")!;
    const campbell = result.group.getObjectByName("landmark-campbell-hall")!;
    const gilmer = result.group.getObjectByName("landmark-gilmer-hall")!;
    expect(triangleCount(mcintire)).toBeGreaterThan(880);
    expect(triangleCount(mcintire)).toBeLessThan(980);
    expect(triangleCount(clemons)).toBeGreaterThan(520);
    expect(triangleCount(clemons)).toBeLessThan(720);
    expect(triangleCount(campbell)).toBeGreaterThan(810);
    expect(triangleCount(campbell)).toBeLessThan(940);
    expect(triangleCount(gilmer)).toBeGreaterThan(1500);
    expect(triangleCount(gilmer)).toBeLessThan(2500);
    materials.dispose();
  });

  it("records honest evidence-aware breadth features rather than generic-box or measured-facade claims", () => {
    const { materials, result } = buildBreadthLandmarks();
    const mcintire = result.group.getObjectByName("landmark-mcintire-amphitheatre")!;
    const clemons = result.group.getObjectByName("landmark-clemons-library")!;
    const campbell = result.group.getObjectByName("landmark-campbell-hall")!;
    const gilmer = result.group.getObjectByName("landmark-gilmer-hall")!;

    expect(mcintire.userData.features).toMatchObject({
      continuousCurvedStoneStepBowl: true,
      alternatingGrassSeatingStripes: false,
      seatingTiers: 7,
      engineeredStepRiserHeightMeters: MCINTIRE_STEP_RISER_HEIGHT_METERS,
      outerBowlRetainingArc: true,
      radialAccessAisles: 3,
      measuredFacade: false,
      inventedFenestration: false,
    });
    expect(MCINTIRE_STEP_RISER_HEIGHT_METERS).toBeGreaterThan(0.24);
    expect(mcintire.userData.provenance.seatingBowl.construction).toContain("engineered seating-row risers");

    expect(clemons.userData.features).toMatchObject({
      measuredOsmFootprint: true,
      modernistFlatRoof: true,
      hippedRoof: false,
      steppedNorthTerraces: 3,
      innerTerraceCheekRibbonWindows: 3,
      terraceAccessStairRuns: 2,
      recessedMainEntrance: true,
      measuredFacade: false,
    });
    expect(clemons.userData.provenance.inferred).toContain("two utilitarian terrace-access stair run locations");

    expect(campbell.userData.features).toMatchObject({
      measuredOsmFootprint: true,
      modernistFlatRoofs: true,
      hippedRoof: false,
      northTerraceEntrance: true,
      brickNorthEntryCourt: true,
      groundFloorPilotis: true,
      projectingMultiStoryGlassBays: 5,
      documentedLibraryBridge: true,
    });

    expect(gilmer.userData.features).toMatchObject({
      measuredOsmFootprint: true,
      renovatedCurtainWallNorth: true,
      aluminumSolarShadingFins: true,
      southPromenadeCommonsGlazing: true,
      terrainKeyedSouthEntrances: true,
      downhillMultiStoryCommonsOpenings: true,
      measuredLazRoofscape: true,
      piecewiseMeasuredWalltopTermination: true,
      measuredHeightEvidence: true,
    });
    expect(String(gilmer.userData.provenance.inferred)).toContain("terrain-keyed south promenade commons entrances");

    for (const object of [mcintire, clemons, campbell, gilmer]) {
      expect(object.userData.evidenceSources.length).toBeGreaterThan(0);
      expect(object.userData.triangleBudget.total).toBeGreaterThan(0);
    }
    materials.dispose();
  });
});
