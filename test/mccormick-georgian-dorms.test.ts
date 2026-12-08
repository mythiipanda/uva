import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials, type WorldMaterials } from "../src/game/render/materials";
import { createCollisionSystem } from "../src/game/world/collision";
import { buildLandmarks } from "../src/game/world/landmarks";
import { MCCORMICK_GEORGIAN_DORM_BUILDING_IDS, MCCORMICK_GEORGIAN_DORM_ENTRANCES } from "../src/game/world/mccormick-georgian-dorm";
import { MEASURED_BUILDING_HEIGHT_BY_ID } from "../src/game/world/measured-building-evidence";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const EXPECTED_COHORT_IDS = [
  "w338429403",
  "w44528132",
  "w44528094",
  "w44528657",
  "w44528229",
  "w44528738",
  "w44528235",
  "w338429291",
  "w338429400",
  "w338429292",
] as const;
const MEASURED_HEIGHT_IDS = new Set(["w338429403", "w44528132", "w44528094"]);
const cohortBuildings = EXPECTED_COHORT_IDS.map((id) => {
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

function hasVertexNear(object: THREE.Object3D, x: number, z: number, ys: readonly number[], xyTolerance = 0.04): boolean {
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

function pointInRing(x: number, z: number, ring: readonly (readonly [number, number])[]): boolean {
  let inside = false;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index]!;
    const b = ring[(index + 1) % ring.length]!;
    if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function pointSegmentDistance(x: number, z: number, a: readonly [number, number], b: readonly [number, number]): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const lengthSquared = dx * dx + dz * dz;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / lengthSquared));
  return Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t));
}

function footprintClearance(x: number, z: number): number {
  let clearance = Infinity;
  for (const building of cohortBuildings) {
    if (pointInRing(x, z, building.footprint)) return -1;
    for (let index = 0; index < building.footprint.length; index += 1) {
      clearance = Math.min(clearance, pointSegmentDistance(x, z, building.footprint[index]!, building.footprint[(index + 1) % building.footprint.length]!));
    }
  }
  return clearance;
}

function routeSamples(route: readonly (readonly [number, number])[], stepMeters = 0.5): [number, number][] {
  const samples: [number, number][] = [];
  for (let segment = 0; segment < route.length - 1; segment += 1) {
    const [x0, z0] = route[segment]!;
    const [x1, z1] = route[segment + 1]!;
    const length = Math.hypot(x1 - x0, z1 - z0);
    const count = Math.max(1, Math.ceil(length / stepMeters));
    for (let index = 0; index <= count; index += 1) {
      const t = index / count;
      samples.push([x0 + (x1 - x0) * t, z0 + (z1 - z0) * t]);
    }
  }
  return samples;
}

describe("McCormick Georgian dormitory ten-house cohort landmark", () => {
  it("consumes exactly the ten measured house footprints as one paired-courtyard merged cohort within the committed cost budget", () => {
    expect(MCCORMICK_GEORGIAN_DORM_BUILDING_IDS).toEqual(EXPECTED_COHORT_IDS);
    const materials = createWorldMaterials();
    const { object, consumed } = buildCohort(materials);
    expect([...consumed].sort()).toEqual([...EXPECTED_COHORT_IDS].sort());
    expect(meshCount(object)).toBe(2);

    const triangles = triangleCount(object);
    expect(triangles).toBeGreaterThan(20000);
    expect(triangles).toBeLessThan(30000);
    expect(object.userData.triangleBudget.total).toBe(triangles);
    expect(object.userData.features).toMatchObject({
      measuredOsmFootprints: true,
      cohortBuildingCount: 10,
      connectedResidentialEdge: true,
      pairedSharedPartyWallEdges: 4,
      pairedCourtyardNegativeSpacePreserved: true,
      individualMeasuredHouseFootprints: true,
      monolithicDormitorySlabAvoided: true,
      georgianRevivalDormitoryRhythm: true,
      redBrickMassing: true,
      paintedWhiteTrimAndEaves: true,
      restrainedOsmEntranceEmphasis: 21,
      recessedEntranceMasonryDepth: true,
      deepSetSashCasingAndSills: true,
      splayedMasonryRevealReturns: true,
      slopingStoneSillNoses: true,
      entranceSurroundShadowSeparation: true,
      inferredSashRevealDepthMeters: 0.097,
      inferredEntranceRevealDepthMeters: 0.12,
      eaveSoffitAndFasciaEdges: true,
      stoneWaterTableCaps: true,
      gableRakeTrimBoards: true,
      pitchedSlateRoofscape: true,
      measuredWallHeightEvidenceCount: 3,
      derivedOsmLevelWallHeightCount: 7,
      wallHeightEvidence: "3-measured-7-derived-osm-levels",
      committedTriangleBudgetMax: 30000,
      unsupportedDormersAndChimneysOmitted: true,
    });
    expect(object.userData.features.repetitivePunchedSashWindows).toBeGreaterThan(1000);
    expect(object.userData.features.raisedBasementWindows).toBeGreaterThan(100);

    const evidence = object.userData.evidenceSources.join("\n");
    for (const way of ["338429403", "44528132", "44528094", "44528657", "44528229", "44528738", "44528235", "338429291", "338429400", "338429292"]) {
      expect(evidence).toContain(way);
    }
    expect(evidence).toContain("21 preserved entrance-node positions");
    expect(evidence).toContain("mccormick-georgian-dorm.v1.json");
    expect(evidence).toContain("Architecture After Jefferson");
    expect(evidence).toContain("Housing & Residence Life");
    expect(evidence).toContain("other seven wall heights remain derived");
    materials.dispose();
  });

  it("preserves every measured OSM footprint vertex and keeps height provenance measured or derived rather than invented", () => {
    const materials = createWorldMaterials();
    const { object } = buildCohort(materials);
    expect(object.position.x).toBe(0);
    expect(object.position.z).toBe(0);
    for (const building of cohortBuildings) {
      const fit = object.userData.provenance.terrainFit[building.id];
      const measured = MEASURED_BUILDING_HEIGHT_BY_ID.get(building.id);
      const expectedHeight = measured?.heightMeters ?? building.height;
      expect(fit.wallHeightMeters).toBeCloseTo(expectedHeight, 5);
      expect(fit.measuredWallHeightMeters).toBeCloseTo(expectedHeight, 5);
      expect(fit.wallHeightProvenance).toBe(MEASURED_HEIGHT_IDS.has(building.id) ? "measured" : "derived-osm-levels");
      expect(fit.footprintVertices).toBe(building.footprint.length);
      expect(["exact", "coarse"]).toContain(fit.roofQuality);
      expect(fit.roofQuality).not.toBe("fallback-flat-cap");
      expect(fit.roofTriangles).toBeGreaterThan(0);
      for (const [x, z] of building.footprint) {
        expect(hasVertexNear(object, x, z, [-1.6, expectedHeight], 0.04), `${building.id} footprint vertex ${x},${z}`).toBe(true);
      }
    }
    expect(Object.values(object.userData.provenance.terrainFit).filter((fit) => (fit as { roofQuality: string }).roofQuality === "exact")).toHaveLength(9);
    materials.dispose();
  });

  it("preserves all 21 exact OSM entrance anchors within 0.05 m XY and records the production point-layer nodes", () => {
    const materials = createWorldMaterials();
    const { object } = buildCohort(materials, true);
    const fit = object.userData.provenance.terrainFit;
    const flattened = Object.entries(MCCORMICK_GEORGIAN_DORM_ENTRANCES).flatMap(([id, anchors]) => anchors.map((anchor) => ({ id, anchor })));
    expect(flattened).toHaveLength(21);
    for (const [id, anchors] of Object.entries(MCCORMICK_GEORGIAN_DORM_ENTRANCES)) {
      expect(fit[id].entranceCount).toBe(anchors.length);
      expect(fit[id].entranceOsmNodeIds).toEqual(anchors.map((anchor) => anchor.osmNodeId));
      for (const [index, anchor] of anchors.entries()) {
        const point = world.points.find((candidate) => candidate.id === anchor.osmNodeId);
        expect(point?.position[0]).toBeCloseTo(anchor.position[0], 5);
        expect(point?.position[1]).toBeCloseTo(anchor.position[1], 5);
        expect(fit[id].entrancePositionsXY[index][0]).toBeCloseTo(anchor.position[0], 3);
        expect(fit[id].entrancePositionsXY[index][1]).toBeCloseTo(anchor.position[1], 3);
        expect(fit[id].entranceAnchorDisplacementMeters[index]).toBeLessThanOrEqual(0.05);
        expect(fit[id].entranceClampMeters[index]).toBe(0);
      }
    }
    expect(object.userData.features.terrainAdaptiveEntranceThresholds).toBe(13);
    expect(object.userData.features.lowerLevelEntranceOpenings).toBe(2);
    expect(object.userData.provenance.uncertainty.join(" ")).toContain("without XY clamping");
    expect(object.userData.provenance.uncertainty.join(" ")).toContain("no unsupported chimneys");
    materials.dispose();
  });

  it("keeps the paired-courtyard negative space and north-south walking spine collision-free instead of forming a superblock", () => {
    const courtyardProbes = [
      [-738, 103],
      [-732, 96],
      [-728, 88],
      [-720, 35],
      [-710, 25],
      [-700, 15],
      [-695, -10],
      [-690, -15],
    ] as const;
    for (const [x, z] of courtyardProbes) {
      expect(footprintClearance(x, z), `${x},${z}`).toBeGreaterThan(5);
    }

    const collision = createCollisionSystem(cohortOnlyWorld());
    const walkingSpine = [
      [-738, 103],
      [-725, 75],
      [-720, 35],
      [-710, 25],
      [-700, 0],
      [-695, -10],
      [-690, -15],
    ] as const;
    for (const [x, z] of routeSamples(walkingSpine)) {
      expect(collision.resolveCircle(x, z, 0.36), `${x},${z}`).toEqual([]);
    }
    expect(collision.resolveCircle(-650.6, 70.2, 0.36).length).toBeGreaterThan(0);
    collision.dispose();
  });

  it("follows independent terrain pads and bounds grade-step entrance treatments without universal leveling", () => {
    const materials = createWorldMaterials();
    const { object } = buildCohort(materials, true);
    const fit = object.userData.provenance.terrainFit;
    expect(object.position.y).toBe(0);
    expect(fit.w338429403.padBase).toBeCloseTo(-2.769, 3);
    expect(fit.w44528132.padBase).toBeCloseTo(-4.325, 3);
    expect(fit.w44528094.padBase).toBeCloseTo(-7.986, 3);
    const pads = Object.values(fit).map((entry) => (entry as { padBase: number }).padBase);
    expect(Math.max(...pads) - Math.min(...pads)).toBeGreaterThan(6.5);
    expect(new Set(pads.map((pad) => pad.toFixed(3))).size).toBeGreaterThanOrEqual(9);
    expect(fit.w338429403.entranceTreatments).toEqual(["lower-level", "raised"]);
    expect(fit.w338429403.entranceStairRiseMeters[1]).toBeCloseTo(0.788, 3);
    expect(fit.w44528132.entranceTreatments).toEqual(["grade", "raised"]);
    expect(fit.w44528094.entranceTreatments).toEqual(["raised", "grade", "raised"]);
    expect(fit.w338429292.entranceTreatments).toEqual(["raised", "lower-level"]);
    expect(object.userData.features.terrainFollowingFoundations).toBe(true);
    expect(object.userData.provenance.uncertainty.join(" ")).toContain("do not carry level metadata");
    materials.dispose();
  });

  it("separates measured, derived, inferred, and authored claims and omits unsupported ornament", () => {
    const materials = createWorldMaterials();
    const { object } = buildCohort(materials);
    const provenance = object.userData.provenance;
    expect(provenance.measured).toContain("all ten OSM way footprints");
    expect(provenance.measured).toContain("Kent/Dabney/Hancock only");
    expect(provenance.derived).toContain("packed OSM level/height wall envelopes");
    expect(provenance.derived).toContain("paired-courtyard negative space");
    expect(provenance.inferred).toContain("roof pitch/rise for the seven houses");
    expect(provenance.authoredDesign).toContain("low-poly sash casing");
    const uncertainty = provenance.uncertainty.join(" ");
    expect(uncertainty).toContain("does not measure exact bay pitch");
    expect(uncertainty).toContain("seven additional house heights are derived");
    expect(uncertainty).toContain("no unsupported chimneys, dormers, shutters");
    for (const key of Object.keys(object.userData.features)) {
      if (/dormer|chimney|shutter/i.test(key)) expect(key).toBe("unsupportedDormersAndChimneysOmitted");
    }
    materials.dispose();
  });
});
