import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials, type WorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import { MCCORMICK_GEORGIAN_DORM_BUILDING_IDS, MCCORMICK_GEORGIAN_DORM_ENTRANCES } from "../src/game/world/mccormick-georgian-dorm";
import { MEASURED_BUILDING_HEIGHT_BY_ID } from "../src/game/world/measured-building-evidence";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const cohortBuildings = MCCORMICK_GEORGIAN_DORM_BUILDING_IDS.map((id) => {
  const building = world.buildings.find((candidate) => candidate.id === id);
  if (!building) throw new Error(`missing ${id}`);
  return building;
});

function cohortOnlyWorld(): WorldSnapshot {
  const snapshot = emptyWorldSnapshot();
  for (const building of cohortBuildings) snapshot.buildings.push(structuredClone(building));
  return snapshot;
}

function buildCohort(materials: WorldMaterials, terrain = false) {
  const result = buildLandmarks(cohortOnlyWorld(), materials, terrain ? createTerrainSampler(world.terrain) : undefined);
  const object = result.group.getObjectByName("landmark-mccormick-georgian-dorm-cohort");
  expect(object).toBeTruthy();
  return { object: object!, consumed: result.consumedBuildingIds };
}

function triangleCount(object: THREE.Object3D): number {
  let triangles = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) triangles += (child.geometry.index ? child.geometry.index.count : child.geometry.getAttribute("position").count) / 3;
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

function hasVertexNear(object: THREE.Object3D, x: number, z: number, ys: readonly number[], xyTolerance = 0.035): boolean {
  let found = false;
  object.traverse((child) => {
    if (found || !(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    for (let index = 0; index < positions.count; index += 1) {
      const y = positions.getY(index);
      if (Math.abs(positions.getX(index) - x) <= xyTolerance && Math.abs(positions.getZ(index) - z) <= xyTolerance && ys.some((target) => Math.abs(y - target) <= 0.03)) {
        found = true;
        return;
      }
    }
  });
  return found;
}

describe("McCormick Georgian dormitory cohort landmark", () => {
  it("replaces exactly Kent, Dabney, and Hancock with one merged evidence-backed residential cohort", () => {
    const materials = createWorldMaterials();
    const { object, consumed } = buildCohort(materials);
    for (const id of MCCORMICK_GEORGIAN_DORM_BUILDING_IDS) expect(consumed.has(id)).toBe(true);
    expect(consumed.has("w44528229")).toBe(false);
    expect(meshCount(object)).toBe(2);

    const triangles = triangleCount(object);
    expect(triangles).toBeGreaterThan(5000);
    expect(triangles).toBeLessThan(8500);
    expect(object.userData.triangleBudget.total).toBe(triangles);
    expect(object.userData.features).toMatchObject({
      measuredOsmFootprints: true,
      cohortBuildingCount: 3,
      connectedResidentialEdge: true,
      kentDabneySharedPartyWallEdges: 1,
      georgianRevivalDormitoryRhythm: true,
      redBrickMassing: true,
      paintedWhiteTrimAndEaves: true,
      restrainedOsmEntranceEmphasis: 7,
      recessedEntranceMasonryDepth: true,
      deepSetSashCasingAndSills: true,
      eaveSoffitAndFasciaEdges: true,
      stoneWaterTableCaps: true,
      gableRakeTrimBoards: true,
      pitchedSlateRoofscape: true,
      exactStraightSkeletonRoofs: true,
      measuredHeightEvidence: true,
      unsupportedDormersAndChimneysOmitted: true,
    });
    expect(object.userData.features.repetitivePunchedSashWindows).toBeGreaterThan(250);
    expect(object.userData.features.repetitivePunchedSashWindows).toBeLessThan(550);
    expect(object.userData.features.raisedBasementWindows).toBeGreaterThan(30);

    const evidence = object.userData.evidenceSources.join("\n");
    expect(evidence).toContain("ways 338429403, 44528132, and 44528094");
    expect(evidence).toContain("mccormick-georgian-dorm.v1.json");
    expect(evidence).toContain("Architecture After Jefferson");
    expect(evidence).toContain("Housing & Residence Life");
    materials.dispose();
  });

  it("preserves every measured OSM footprint vertex in the wall shell and consumes the measured wall heights", () => {
    const materials = createWorldMaterials();
    const { object } = buildCohort(materials);
    expect(object.position.x).toBe(0);
    expect(object.position.z).toBe(0);
    for (const building of cohortBuildings) {
      const evidence = MEASURED_BUILDING_HEIGHT_BY_ID.get(building.id)!;
      const fit = object.userData.provenance.terrainFit[building.id];
      expect(fit.measuredWallHeightMeters).toBeCloseTo(evidence.heightMeters, 5);
      expect(fit.footprintVertices).toBe(building.footprint.length);
      expect(fit.roofQuality).toBe("exact");
      for (const [x, z] of building.footprint) {
        expect(hasVertexNear(object, x, z, [-1.6, evidence.heightMeters], 0.04), `${building.id} footprint vertex ${x},${z}`).toBe(true);
      }
    }
    materials.dispose();
  });

  it("uses restrained entrance emphasis at all preserved OSM entrance anchors without cross-corner cloning", () => {
    const materials = createWorldMaterials();
    const { object } = buildCohort(materials);
    const fit = object.userData.provenance.terrainFit;
    for (const [id, anchors] of Object.entries(MCCORMICK_GEORGIAN_DORM_ENTRANCES)) {
      expect(fit[id].entranceCount).toBe(anchors.length);
      for (const clamped of fit[id].entranceClampMeters) {
        expect(clamped).toBeGreaterThanOrEqual(0);
        expect(clamped).toBeLessThanOrEqual(1.351);
      }
    }
    expect(object.userData.provenance.uncertainty.join(" ")).toContain("footprint corners/vertices");
    expect(object.userData.provenance.uncertainty.join(" ")).toContain("no unsupported chimneys");
    materials.dispose();
  });

  it("follows three different terrain pads in world-space geometry instead of forcing one leveling elevation", () => {
    const materials = createWorldMaterials();
    const { object } = buildCohort(materials, true);
    const fit = object.userData.provenance.terrainFit;
    expect(object.position.y).toBe(0);
    expect(fit.w338429403.padBase).toBeCloseTo(-2.769, 3);
    expect(fit.w44528132.padBase).toBeCloseTo(-4.325, 3);
    expect(fit.w44528094.padBase).toBeCloseTo(-7.986, 3);
    expect(fit.w44528094.padBase).toBeLessThan(fit.w44528132.padBase - 3);
    expect(fit.w338429403.wallTopY).toBeCloseTo(fit.w338429403.padBase + 10.8, 5);
    expect(fit.w44528132.wallTopY).toBeCloseTo(fit.w44528132.padBase + 11.2, 5);
    expect(fit.w44528094.wallTopY).toBeCloseTo(fit.w44528094.padBase + 14.1, 5);
    expect(object.userData.features.terrainFollowingFoundations).toBe(true);
    expect(object.userData.features.terrainAdaptiveEntranceThresholds).toBe(4);
    expect(object.userData.features.lowerLevelEntranceOpenings).toBe(1);
    expect(fit.w338429403.entranceTreatments).toEqual(["lower-level", "raised"]);
    expect(fit.w338429403.entranceStairRiseMeters[1]).toBeCloseTo(0.788, 3);
    expect(fit.w44528132.entranceTreatments).toEqual(["grade", "raised"]);
    expect(fit.w44528094.entranceTreatments).toEqual(["raised", "grade", "raised"]);
    expect(object.userData.provenance.uncertainty.join(" ")).toContain("do not carry level metadata");
    materials.dispose();
  });
});
