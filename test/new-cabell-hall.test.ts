import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import {
  NEW_CABELL_WALKWAY_EDGE_LIFT,
  NEW_CABELL_WALKWAY_JOINT_LIFT,
  NEW_CABELL_WALKWAY_SURFACE_LIFT,
  pathSurfaceJointSpec,
} from "../src/game/world/hardscape";
import { NEW_CABELL_COURT_JOINT } from "../src/game/world/landmarks/new-cabell";
import { collectMeasuredStairRuns } from "../src/game/world/steps";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;

interface RhythmSummary {
  orientation: "horizontal" | "vertical";
  outward: number;
  plane: number;
  start: number;
  end: number;
  bays: number;
  floors: number;
  windows: number;
  piers: number;
  walkingScaleReveals: number;
}

function targetWorld(): WorldSnapshot {
  const snapshot = emptyWorldSnapshot();
  snapshot.buildings.push(...structuredClone(world.buildings.filter((building) => building.landmarkId === "new-cabell-hall")));
  snapshot.landmarks.push(...structuredClone(world.landmarks.filter((landmark) => landmark.id === "new-cabell-hall")));
  snapshot.names.push(...world.names);
  return snapshot;
}

function buildNewCabell() {
  const materials = createWorldMaterials();
  const result = buildLandmarks(targetWorld(), materials, createTerrainSampler(world.terrain));
  const landmark = result.group.getObjectByName("landmark-new-cabell-hall");
  expect(landmark).toBeTruthy();
  return { materials, landmark: landmark as THREE.Object3D };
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

function vertexYs(object: THREE.Object3D): number[] {
  const ys: number[] = [];
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const position = child.geometry.getAttribute("position");
    for (let i = 0; i < position.count; i += 1) ys.push(position.getY(i));
  });
  return ys;
}

function horizontalTrianglesAt(object: THREE.Object3D, targetY: number, tolerance: number): number {
  let count = 0;
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const position = child.geometry.getAttribute("position");
    const normal = child.geometry.getAttribute("normal");
    for (let i = 0; i + 2 < position.count; i += 3) {
      const level = [0, 1, 2].every((offset) => Math.abs(position.getY(i + offset) - targetY) <= tolerance);
      const upward = [0, 1, 2].every((offset) => normal.getY(i + offset) > 0.7);
      if (level && upward) count += 1;
    }
  });
  return count;
}

interface CourtyardReliefGeometrySummary {
  protrudingVertices: number;
  wallAttachmentVertices: number;
  lowReliefVertices: number;
  clerestoryRevealVertices: number;
  minimumContactReliefY: number;
  maximumContactReliefY: number;
}

function courtyardReliefGeometrySummary(object: THREE.Object3D): CourtyardReliefGeometrySummary {
  // Same measured inner-U wall controls used by the landmark, plus the solid
  // east return that dominates the fixed inner-court view. The test
  // independently verifies that the emitted walking-scale relief is attached
  // to those wall planes and grounded at the lower-court finish rather than
  // floating as decorative cards.
  const wallSegments: readonly (readonly [readonly [number, number], readonly [number, number]])[] = [
    [[-176.3, 326.0], [-149.0, 337.4]],
    [[-148.3, 335.7], [-143.0, 337.9]],
    [[-143.0, 337.9], [-137.1, 340.3]],
    [[-137.8, 342.0], [-110.5, 353.4]],
    [[-110.5, 353.4], [-104.1, 338.1]],
  ];
  const courtFloorLocalY = -14.62 - object.position.y;
  let protrudingVertices = 0;
  let wallAttachmentVertices = 0;
  let lowReliefVertices = 0;
  let clerestoryRevealVertices = 0;
  let minimumContactReliefY = Infinity;
  let maximumContactReliefY = -Infinity;
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const position = child.geometry.getAttribute("position");
    for (let index = 0; index < position.count; index += 1) {
      const x = position.getX(index);
      const y = position.getY(index);
      const z = position.getZ(index);
      for (const [a, b] of wallSegments) {
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const tx = (b[0] - a[0]) / length;
        const tz = (b[1] - a[1]) / length;
        const nx = tz;
        const nz = -tx;
        const mx = (a[0] + b[0]) / 2 - object.position.x;
        const mz = (a[1] + b[1]) / 2 - object.position.z;
        const along = (x - mx) * tx + (z - mz) * tz;
        const outward = (x - mx) * nx + (z - mz) * nz;
        if (Math.abs(along) > length / 2 + 0.25 || outward < -0.012 || outward > 0.52) continue;
        // The horizontal projection ledges and reveal/pier return planes all
        // retain inner vertices within 22 mm of the measured wall plane. Those
        // vertices are the physical attachment condition that rules out
        // unsupported floating decoration.
        if (outward >= 0.005 && outward <= 0.022) wallAttachmentVertices += 1;
        if (outward < 0.04) continue;
        protrudingVertices += 1;
        if (y < courtFloorLocalY + 1) lowReliefVertices += 1;
        if (y >= courtFloorLocalY + 0.35 && y <= courtFloorLocalY + 1.7) clerestoryRevealVertices += 1;
        if (Math.abs(y - courtFloorLocalY) < 0.09) {
          minimumContactReliefY = Math.min(minimumContactReliefY, y);
          maximumContactReliefY = Math.max(maximumContactReliefY, y);
        }
      }
    }
  });
  return {
    protrudingVertices,
    wallAttachmentVertices,
    lowReliefVertices,
    clerestoryRevealVertices,
    minimumContactReliefY,
    maximumContactReliefY,
  };
}

function solidRouteReliefGeometrySummary(object: THREE.Object3D): { protrudingVertices: number; wallAttachmentVertices: number; endpointGroundedVertices: number } {
  // Endpoint order is the walking-route-facing order used by the landmark.
  // Counting only vertices positive of these planes proves that the solid-wall
  // relief is emitted on the visible exterior side and remains physically
  // attached near the measured shell instead of floating in front of it.
  const wallSegments: readonly (readonly [readonly [number, number], readonly [number, number]])[] = [
    [[-176.3, 326.0], [-169.9, 310.4]],
    [[-186.5, 321.7], [-179.7, 305.6]],
    [[-168.3, 310.2], [-165.0, 302.2]],
  ];
  const terrain = createTerrainSampler(world.terrain);
  let protrudingVertices = 0;
  let wallAttachmentVertices = 0;
  let endpointGroundedVertices = 0;
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const position = child.geometry.getAttribute("position");
    for (let index = 0; index < position.count; index += 1) {
      const x = position.getX(index);
      const y = position.getY(index);
      const z = position.getZ(index);
      for (const [a, b] of wallSegments) {
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const tx = (b[0] - a[0]) / length;
        const tz = (b[1] - a[1]) / length;
        const nx = tz;
        const nz = -tx;
        const mx = (a[0] + b[0]) / 2 - object.position.x;
        const mz = (a[1] + b[1]) / 2 - object.position.z;
        const along = (x - mx) * tx + (z - mz) * tz;
        const outward = (x - mx) * nx + (z - mz) * nz;
        if (Math.abs(along) > length / 2 + 0.25 || outward < -0.012 || outward > 0.52) continue;
        if (outward >= 0.005 && outward <= 0.022) wallAttachmentVertices += 1;
        if (outward >= 0.04) protrudingVertices += 1;
        const insetHalfLength = length / 2 - 0.24;
        if (outward >= 0.19 && outward <= 0.36 && Math.abs(Math.abs(along) - insetHalfLength) <= 0.35) {
          // The sloped plinth bottom is generated 70 mm below the terrain
          // sampled on the measured wall line. Project each outer-bottom vertex
          // back to that line before sampling so perpendicular grade does not
          // create a false floating/contact result.
          const wallLineWorldX = x - nx * outward + object.position.x;
          const wallLineWorldZ = z - nz * outward + object.position.z;
          const expectedY = terrain.sampleHeight(wallLineWorldX, wallLineWorldZ) - object.position.y - 0.07;
          if (Math.abs(y - expectedY) <= 0.025) endpointGroundedVertices += 1;
        }
      }
    }
  });
  return { protrudingVertices, wallAttachmentVertices, endpointGroundedVertices };
}

interface ColoredHorizontalTriangleSummary {
  count: number;
  maximumPlanSpanMeters: number;
  constantYValues: number[];
}

function exactColorHorizontalTriangles(object: THREE.Object3D, hex: number, tint = 1): ColoredHorizontalTriangleSummary {
  const target = new THREE.Color(hex).multiplyScalar(tint);
  let count = 0;
  let maximumPlanSpanMeters = 0;
  const constantYValues = new Set<number>();
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const position = child.geometry.getAttribute("position");
    const normal = child.geometry.getAttribute("normal");
    const color = child.geometry.getAttribute("color");
    if (!color) return;
    for (let i = 0; i + 2 < position.count; i += 3) {
      const exactColor = [0, 1, 2].every((offset) =>
        Math.abs(color.getX(i + offset) - target.r) < 0.002 &&
        Math.abs(color.getY(i + offset) - target.g) < 0.002 &&
        Math.abs(color.getZ(i + offset) - target.b) < 0.002
      );
      const upward = [0, 1, 2].every((offset) => normal.getY(i + offset) > 0.7);
      if (!exactColor || !upward) continue;
      const xs = [position.getX(i), position.getX(i + 1), position.getX(i + 2)];
      const zs = [position.getZ(i), position.getZ(i + 1), position.getZ(i + 2)];
      const ys = [position.getY(i), position.getY(i + 1), position.getY(i + 2)];
      count += 1;
      maximumPlanSpanMeters = Math.max(
        maximumPlanSpanMeters,
        Math.max(...xs) - Math.min(...xs),
        Math.max(...zs) - Math.min(...zs),
      );
      if (Math.max(...ys) - Math.min(...ys) < 0.001) {
        constantYValues.add(Number((ys[0]! + object.position.y).toFixed(3)));
      }
    }
  });
  return { count, maximumPlanSpanMeters, constantYValues: [...constantYValues].sort((a, b) => a - b) };
}

describe("New Cabell Hall measured massing", () => {
  it("replaces the erroneous uniform 27.2 m plate with measured eave, q80 roof, and localized peak masses", () => {
    const { materials, landmark } = buildNewCabell();
    const ys = vertexYs(landmark);
    const near = (target: number, tolerance = 0.035) => ys.filter((y) => Math.abs(y - target) <= tolerance).length;

    expect(Math.max(...ys)).toBeCloseTo(27.1, 2);
    expect(near(27.2, 0.02)).toBe(0);
    expect(near(18.52)).toBeGreaterThan(80);
    expect(near(23.79)).toBeGreaterThan(0);
    expect(near(27.1)).toBeGreaterThan(0);
    expect(near(27.1)).toBeLessThan(48);
    expect(horizontalTrianglesAt(landmark, 27.1, 0.035)).toBeLessThanOrEqual(3);

    expect(landmark.userData.features).toMatchObject({
      measuredMassing: true,
      measuredLowerWallEaveBand: true,
      uniformUpperWallPlate: false,
      localizedUpperRoofMasses: 5,
      localizedStairPenthousePeakMass: true,
      lidarEaveMeters: 18.52,
      lidarRoofQ80Meters: 23.79,
      lidarPeakMeters: 27.1,
    });
    expect(landmark.userData.provenance.lidar).toMatchObject({
      buildingId: "w339366929",
      eaveMeters: 18.52,
      roofQ80Meters: 23.79,
      peakMeters: 27.1,
    });
    materials.dispose();
  });

  it("extends a continuous restrained punched-bay rhythm across the dominant facades", () => {
    const { materials, landmark } = buildNewCabell();
    const rhythm = landmark.userData.provenance.facadeRhythm as RhythmSummary[];
    const frontRhythm = rhythm.filter((item) => item.orientation === "horizontal" && item.outward > 0);
    const sideRhythm = rhythm.filter((item) => item.orientation === "vertical");

    expect(rhythm.length).toBe(landmark.userData.features.continuousBayFacades);
    expect(frontRhythm.length).toBeGreaterThanOrEqual(5);
    expect(sideRhythm.length).toBeGreaterThanOrEqual(6);
    expect(landmark.userData.features.continuousPunchedWindows).toBeGreaterThan(280);
    expect(landmark.userData.features.projectingFacadeBayPiers).toBeGreaterThan(35);
    expect(landmark.userData.features.punchedWindowGlassRecessMeters).toBeCloseTo(0.19, 5);
    expect(landmark.userData.features.walkingScaleWindowReveals).toBeGreaterThanOrEqual(40);
    expect(landmark.userData.features.walkingScaleWindowReveals).toBe(
      (landmark.userData.provenance.facadeRhythm as RhythmSummary[]).reduce((sum, item) => sum + item.walkingScaleReveals, 0),
    );
    expect(landmark.userData.features.dominantFacadeBayPitchMeters).toBeCloseTo(3.2, 5);
    expect(landmark.userData.features.dominantFacadeFloorCount).toBe(6);
    for (const item of rhythm) {
      const length = item.end - item.start;
      expect(item.bays).toBeGreaterThanOrEqual(2);
      expect(item.bays * 3.2 / length).toBeGreaterThan(0.62);
      expect(item.windows / item.bays).toBeGreaterThan(4.2);
      expect(item.windows / item.bays).toBeLessThanOrEqual(6);
      expect(item.piers).toBeGreaterThanOrEqual(Math.max(1, Math.floor(item.bays / 2)));
    }
    materials.dispose();
  });

  it("stays within the landmark triangle budget and labels inferred details honestly", () => {
    const { materials, landmark } = buildNewCabell();
    const triangles = triangleCount(landmark);

    expect(triangles).toBeLessThanOrEqual(3152);
    expect(triangles).toBeLessThanOrEqual(3200);
    let mergedMeshCount = 0;
    landmark.traverse((child) => {
      if (child instanceof THREE.Mesh) mergedMeshCount += 1;
    });
    expect(mergedMeshCount).toBe(2);
    expect(landmark.userData.triangleBudget.total).toBe(triangles);
    expect(landmark.userData.features.measuredFacade).toBe(false);
    expect(landmark.userData.features.inferredFenestrationRegularized).toBe(true);
    expect(landmark.userData.evidenceQuality).toBe("lidar-measured-massing-curated-public-evidence-inferred-details");
    expect(landmark.userData.evidenceSources.join(" ")).toContain("lane-supplied-lidar-extraction:w339366929");
    expect(landmark.userData.provenance.inferred.join(" ")).toContain("not a window-by-window survey");
    expect(landmark.userData.provenance.inferred.join(" ")).toContain("restrained representations");
    expect(landmark.userData.provenance.inferred.join(" ")).toContain("not a surveyed dimension");
    expect(landmark.userData.features.projectingFacadeBayPiers).toBe(
      (landmark.userData.provenance.facadeRhythm as RhythmSummary[]).reduce((sum, item) => sum + item.piers, 0),
    );
    materials.dispose();
  });


  it("represents measured courtyard circulation as thin concrete, open west metal stair construction, and closed east stone partition construction", () => {
    const { materials, landmark } = buildNewCabell();
    const features = landmark.userData.features as Record<string, number | boolean | string>;
    expect(features.courtyardOpenMeasuredStairs).toBe(2);
    expect(features.courtyardMeasuredStairTreadPlanes).toBe(54);
    expect(features.courtyardNorthConnectorRetainingEdges).toBe(2);
    expect(features.courtyardBuiltLowerCourt).toBe(true);
    expect(features.courtyardMonolithicConcretePlate).toBe(false);
    expect(features.courtyardCoherentPavedGroundPlane).toBe(true);
    expect(features.courtyardPavingJointRuns).toBeGreaterThanOrEqual(1);
    expect(features.courtyardExposedPerimeterEdgeSegments).toBeGreaterThanOrEqual(6);
    expect(features.courtyardSurfaceVertices).toBe(16);
    expect(features.courtyardTerrainConformingTriangles).toBeGreaterThan(250);
    expect(features.courtyardTerrainConformingTriangles).toBeLessThanOrEqual(520);
    expect(features.courtyardCastConcretePanels).toBeGreaterThanOrEqual(2);
    expect(features.courtyardRecessedPavingJoints).toBe(true);
    expect(features.courtyardNarrowMeasuredWalkwayFinish).toBe(true);
    expect(features.courtyardCurvedStoneEdgeSegments).toBeGreaterThanOrEqual(3);
    expect(features.courtyardCurvedStoneEdgeWidthMeters).toBeLessThanOrEqual(0.32);
    expect(features.courtyardCurvedStoneEdgeHeightMeters).toBeLessThanOrEqual(0.14);
    expect(features.courtyardLayeredPlantingBeds).toBe(3);
    // NCPLANT1 keeps the exact measured bed arrises but replaces the former
    // continuous extruded planting prisms with explicit mulch surface ownership
    // and fragmented type-level low mixed planting clumps. Terrain-adaptive
    // arris conformance yields seventeen deliberate bed spans.
    expect(features.courtyardLayeredPlantingBedSegments).toBe(17);
    expect(features.courtyardRoundedContinuousPlantingMasses).toBe(false);
    expect(features.courtyardFragmentedMixedPlantingClumps).toBe(15);
    expect(features.courtyardExposedMulchBedSurface).toBe(true);
    expect(features.courtyardSpeciesLevelPlanting).toBe(false);
    expect(features.courtyardPlantingBedWidthMeters).toBeLessThanOrEqual(1.65);
    expect(features.courtyardFacadeClerestoryBays).toBeGreaterThanOrEqual(6);
    expect(features.courtyardClerestoryWalkingScaleReveals).toBe(features.courtyardFacadeClerestoryBays);
    expect(features.courtyardMasonryPlinthSegments).toBeGreaterThanOrEqual(4);
    expect(features.courtyardProjectingStringCourses).toBeGreaterThanOrEqual(16);
    expect(features.courtyardFullHeightMasonryPiers).toBeGreaterThanOrEqual(14);
    expect(features.solidRouteWallMasonrySegments).toBe(4);
    expect(features.solidRouteWallSlopedPlinthSegments).toBe(3);
    expect(features.solidRouteWallCourtPlinthSegments).toBe(1);
    expect(features.solidRouteWallStringCourses).toBeGreaterThanOrEqual(12);
    expect(features.solidRouteWallMasonryPiers).toBeGreaterThanOrEqual(10);
    expect(features.courtyardRecessedEntryPortals).toBe(1);
    expect(features.courtyardWalkwayEdgeCheekSegments).toBe(0);
    expect(features.courtyardGlassStairEntranceDoors).toBe(2);
    expect(features.courtyardVisualStairPadFrameCorrected).toBe(true);
    expect(features.duplicateMonolithicExteriorStairMass).toBe(false);
    expect(features.courtyardTerrainDrapedWalkingSurfaces).toBe(true);
    expect(features.westCourtyardExteriorStair).toBe(true);
    expect(landmark.userData.provenance.measured.join(" ")).toContain("w879956820");
    expect(landmark.userData.provenance.measured.join(" ")).toContain("w879956818");
    expect(landmark.userData.provenance.inferred.join(" ")).toContain("partial flight evidence");

    // Exact owner-attribution invariant: before NC7 the landmark emitted the
    // coherent court ground plane as an unjointed pale plate at constant world
    // Y -14.586, with individual plan spans up to 28.5 m. NC8 keeps the court
    // structurally continuous but recesses that base 3.2 mm below separate
    // large-format cast panels, so the sawtooth-free joint filler is visible
    // only in the narrow shallow gaps rather than as coplanar painted striping.
    const courtJointTriangles = exactColorHorizontalTriangles(landmark, NEW_CABELL_COURT_JOINT, 0.985);
    expect(courtJointTriangles.count).toBeGreaterThanOrEqual(8);
    expect(courtJointTriangles.count).toBeLessThanOrEqual(90);
    expect(courtJointTriangles.constantYValues).not.toContain(-14.589);

    // Independent geometry proof for NC9: relief is not a recolor or a set of
    // hovering cards. Many vertices project 40-480 mm from the measured inner-U
    // wall planes; separate inner vertices remain within 22 mm as attachment/
    // return geometry, and the lowest protruding plinth/pier vertices meet the
    // lower-court finish within 45 mm rather than floating above it.
    const relief = courtyardReliefGeometrySummary(landmark);
    const courtFloorLocalY = -14.62 - landmark.position.y;
    expect(relief.protrudingVertices).toBeGreaterThan(700);
    expect(relief.wallAttachmentVertices).toBeGreaterThan(100);
    expect(relief.lowReliefVertices).toBeGreaterThan(250);
    expect(relief.clerestoryRevealVertices).toBeGreaterThan(300);
    expect(relief.minimumContactReliefY - courtFloorLocalY).toBeGreaterThanOrEqual(0.005);
    expect(relief.minimumContactReliefY - courtFloorLocalY).toBeLessThanOrEqual(0.045);
    expect(relief.maximumContactReliefY - courtFloorLocalY).toBeLessThanOrEqual(0.12);

    const routeRelief = solidRouteReliefGeometrySummary(landmark);
    expect(routeRelief.protrudingVertices).toBeGreaterThan(150);
    expect(routeRelief.wallAttachmentVertices).toBeGreaterThan(60);
    expect(routeRelief.endpointGroundedVertices).toBeGreaterThanOrEqual(6);

    for (const id of ["w879956818", "w879956819", "w879956821", "w879956826", "w879956827"]) {
      const line = world.lines.find((candidate) => candidate.id === id)!;
      expect(line.width, id).toBeCloseTo(2, 8);
      const spec = pathSurfaceJointSpec(line);
      expect(spec?.spacing, id).toBeCloseTo(1.45, 5);
      expect(spec?.depth, id).toBeLessThanOrEqual(0.022);
      expect(spec?.construction, id).toBe("new-cabell-thin-concrete");
    }
    expect(NEW_CABELL_WALKWAY_SURFACE_LIFT).toBeLessThanOrEqual(0.03);
    expect(NEW_CABELL_WALKWAY_EDGE_LIFT - NEW_CABELL_WALKWAY_SURFACE_LIFT).toBeLessThanOrEqual(0.002);
    expect(NEW_CABELL_WALKWAY_JOINT_LIFT - NEW_CABELL_WALKWAY_SURFACE_LIFT).toBeLessThanOrEqual(0.004);

    const curved = world.lines.find((candidate) => candidate.id === "w879956821")!;
    expect(curved.points).toEqual([
      [-140.8, 331.90000000000003],
      [-145.70000000000002, 329],
      [-150.9, 325.5],
      [-155.3, 321.8],
      [-158.9, 317.40000000000003],
      [-159.4, 316.20000000000005],
    ]);

    const stairs = collectMeasuredStairRuns(world, createTerrainSampler(world.terrain));
    const west = stairs.byLineId.get("w879956822")!;
    const east = stairs.byLineId.get("w879956820")!;
    expect(west.stepCount).toBe(15);
    expect(east.semanticStepCount).toBe(18);
    expect(east.stepCount).toBe(36);
    expect(east.stepCountAdjusted).toBe(true);
    expect(east.riserHeight).toBeLessThanOrEqual(0.18);
    expect(stairs.rejections.filter((rejection) => rejection.lineId === "w879956820")).toHaveLength(0);

    // Visual landmark vertices are pad-relative, so adding the assembled
    // object's pad elevation must recover the exact measured tread planes used
    // by collision. This guards the NC5 correction from silently regressing
    // into floating or buried stair construction.
    const worldYs = vertexYs(landmark).map((y) => y + landmark.position.y);
    for (const tread of [west.treads[0]!, west.treads.at(-1)!, east.treads[0]!, east.treads.at(-1)!]) {
      expect(
        worldYs.some((y) => Math.abs(y - tread.topY) <= 0.001),
        `visual tread plane ${tread.topY}`,
      ).toBe(true);
    }
    materials.dispose();
  });

});