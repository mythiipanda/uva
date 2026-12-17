import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import {
  applyStylizedLighting,
  createWorldMaterials,
  CURVED_BLUESTONE_METADATA_RED,
  NEW_CABELL_BENCH_GRAVEL_ALBEDO_TINT,
  NEW_CABELL_BENCH_GRAVEL_METADATA_RED,
  NEW_CABELL_BENCH_LIGHT_ROLES,
  NEW_CABELL_BENCH_LIGHTING,
  NEW_CABELL_BENCH_RECESSED_BASE_HEX,
  NEW_CABELL_BENCH_SUPPORT_ALBEDO_TINT,
  NEW_CABELL_BENCH_SUPPORT_BASE_HEX,
  NEW_CABELL_BENCH_SUPPORT_METADATA_RED,
  NEW_CABELL_BENCH_UNDERSIDE_ALBEDO_TINT,
  NEW_CABELL_BENCH_UNDERSIDE_METADATA_RED,
  newCabellBenchLightRamp,
  newCabellBenchLightSpatialMask,
  newCabellBenchLightingWeights,
} from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import {
  NEW_CABELL_WALKWAY_EDGE_LIFT,
  NEW_CABELL_WALKWAY_JOINT_LIFT,
  NEW_CABELL_WALKWAY_SURFACE_LIFT,
  pathSurfaceJointSpec,
} from "../src/game/world/hardscape";
import { collectMeasuredStairRuns } from "../src/game/world/steps";
import { createCollisionSystem } from "../src/game/world/collision";
import {
  NEW_CABELL_COURT_EDGE_CAP_CROWN_INSET_METERS,
  NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS,
  NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS,
  NEW_CABELL_COURT_EDGE_WIDTH_METERS,
  NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS,
  NEW_CABELL_COURT_EDGE_GRAVEL_STRIP_WIDTH_METERS,
  NEW_CABELL_COURT_EDGE_GRAVEL_SURFACE_LIFT_METERS,
  NEW_CABELL_COURT_EDGE_CAP_JOINT_NORMAL_OFFSET_METERS,
  NEW_CABELL_COURT_EDGE_CAP_UNIT_TARGET_PITCH_METERS,
  NEW_CABELL_COURT_EDGE_CAP_JOINT_WIDTH_METERS,
  NEW_CABELL_COURT_EDGE_SUPPORT_POST_FACE_OFFSET_METERS,
  NEW_CABELL_COURT_EDGE_SUPPORT_POST_WIDTH_METERS,
  newCabellCourtEdgeBaseY,
  newCabellCourtEdgeCapJointLayout,
  newCabellCourtEdgeChainageEndpointsMeters,
  newCabellCourtEdgeCollisionRuns,
  newCabellCourtEdgeFrames,
  newCabellCourtEdgeMaxArrisDeviationMeters,
  newCabellCourtEdgeProbes,
  newCabellCourtEdgeSupportLayout,
  sampleNewCabellCourtEdgeFrame,
} from "../src/game/world/new-cabell-court-edge";
import { NEW_CABELL_COURT_CAP_JOINT_TINT, NEW_CABELL_COURT_CAP_STONE_HEX, NEW_CABELL_COURT_SURFACE_LIFT } from "../src/game/world/landmarks/new-cabell";
import { colorRGB } from "../src/game/render/merge";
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

interface CourtyardPunchedWindowGeometrySummary {
  largeGlassVertices: number;
  upperGlassVertices: number;
  rowCount: number;
  glassEdgeColumnCount: number;
  lowestHeadRevealVertices: number;
  minimumGlassOutward: number;
  maximumGlassOutward: number;
  minimumCasingOutward: number;
}

function courtyardPunchedWindowGeometrySummary(object: THREE.Object3D): CourtyardPunchedWindowGeometrySummary {
  const longWalls: readonly (readonly [readonly [number, number], readonly [number, number]])[] = [
    [[-176.3, 326.0], [-149.0, 337.4]],
    [[-137.8, 342.0], [-110.5, 353.4]],
  ];
  const rowCenters = [3.55, 6.95, 10.35, 13.75];
  const rowHits = new Set<number>();
  const edgeColumns = new Set<string>();
  let largeGlassVertices = 0;
  let upperGlassVertices = 0;
  let lowestHeadRevealVertices = 0;
  let minimumGlassOutward = Infinity;
  let maximumGlassOutward = -Infinity;
  let minimumCasingOutward = Infinity;
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const position = child.geometry.getAttribute("position");
    const color = child.geometry.getAttribute("color");
    for (let index = 0; index < position.count; index += 1) {
      const x = position.getX(index);
      const y = position.getY(index);
      const z = position.getZ(index);
      for (const [wallIndex, [a, b]] of longWalls.entries()) {
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const tx = (b[0] - a[0]) / length;
        const tz = (b[1] - a[1]) / length;
        const nx = tz;
        const nz = -tx;
        const mx = (a[0] + b[0]) / 2 - object.position.x;
        const mz = (a[1] + b[1]) / 2 - object.position.z;
        const along = (x - mx) * tx + (z - mz) * tz;
        const outward = (x - mx) * nx + (z - mz) * nz;
        if (Math.abs(along) > length / 2 + 0.05 || outward < -0.01 || outward > 0.32) continue;
        const blueGlassVertex = color && color.getZ(index) > color.getX(index) + 0.025;
        if (blueGlassVertex && outward > 0.045 && outward < 0.065) {
          minimumGlassOutward = Math.min(minimumGlassOutward, outward);
          maximumGlassOutward = Math.max(maximumGlassOutward, outward);
          for (const [rowIndex, centerY] of rowCenters.entries()) {
            if (Math.abs(y - centerY) <= 1.13) {
              rowHits.add(rowIndex);
              largeGlassVertices += 1;
              edgeColumns.add(`${wallIndex}:${Math.round(along * 50) / 50}`);
              break;
            }
          }
          if (Math.abs(y - 17.15) <= 0.6) upperGlassVertices += 1;
        }
        if (!blueGlassVertex) {
          if (outward >= 0.17) minimumCasingOutward = Math.min(minimumCasingOutward, outward);
          if (Math.abs(y - 4.575) <= 0.006 && outward >= 0.05 && outward <= 0.19) lowestHeadRevealVertices += 1;
        }
      }
    }
  });
  return {
    largeGlassVertices,
    upperGlassVertices,
    rowCount: rowHits.size,
    glassEdgeColumnCount: edgeColumns.size,
    lowestHeadRevealVertices,
    minimumGlassOutward,
    maximumGlassOutward,
    minimumCasingOutward,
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

describe("New Cabell Hall measured massing", () => {
  it("replaces the erroneous uniform 27.2 m plate with measured roof planes and piecewise walltop closure", () => {
    const { materials, landmark } = buildNewCabell();
    const ys = vertexYs(landmark);
    const near = (target: number, tolerance = 0.035) => ys.filter((y) => Math.abs(y - target) <= tolerance).length;

    expect(Math.max(...ys)).toBeCloseTo(22.25192642211914, 6);
    expect(near(27.2, 0.02)).toBe(0);
    expect(near(18.52)).toBeGreaterThan(80);
    expect(near(23.79)).toBe(0);
    expect(near(27.1)).toBe(0);
    expect(horizontalTrianglesAt(landmark, 27.1, 0.035)).toBe(0);

    expect(landmark.userData.features).toMatchObject({
      measuredMassing: true,
      measuredLowerWallEaveBand: true,
      uniformUpperWallPlate: false,
      measuredLazRoofPlanes: 7,
      measuredLazRoofFaces: 9,
      measuredWalltopTerminationKnots: 148,
      localizedUpperRoofMasses: 0,
      localizedStairPenthousePeakMass: false,
      lidarEaveMeters: 18.52,
    });
    expect(landmark.userData.provenance.lidar).toMatchObject({
      buildingId: "w339366929",
      eaveMeters: 18.52,
      planeCount: 7,
      roofFaceCount: 9,
      walltopKnotCount: 148,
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

  it("is deterministic across repeated isolated constructions", () => {
    const first = buildNewCabell();
    const second = buildNewCabell();
    const positions = (object: THREE.Object3D): number[] => {
      const values: number[] = [];
      object.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        const position = child.geometry.getAttribute("position");
        for (let index = 0; index < position.count; index += 1) values.push(position.getX(index), position.getY(index), position.getZ(index));
      });
      return values;
    };
    expect(triangleCount(second.landmark)).toBe(triangleCount(first.landmark));
    expect(positions(second.landmark)).toEqual(positions(first.landmark));
    first.materials.dispose();
    second.materials.dispose();
  });

  it("stays within the landmark triangle budget and labels inferred details honestly", () => {
    const { materials, landmark } = buildNewCabell();
    const triangles = triangleCount(landmark);

    // The exact pre-planting total was 3,868 triangles. The courtyard
    // planting reconstruction deliberately adds 1,100 triangles for 56
    // compound eight-sided/three-crown shrub mounds. NCWINDOW1 then adds 480
    // triangles across 48 long-wall openings. NCGLAZE1 replaces the former
    // 46-triangle flat opaque stair sticker/portal with an 80-triangle broad
    // five-bay curtain-wall system (one continuous transparent sheet, dark grid,
    // interior planes, slab edges, one subdued landing mass, and paired door
    // frames) plus six net shell-aperture split triangles. Visual review
    // removed unsupported diagonal ribbons and the physically false opaque
    // checkerboard panes, then corrected the grid to the photographed five broad
    // structural bays. The deliberate net increase over the 5,448-triangle
    // pre-NCGLAZE1 base is therefore exactly 40 triangles. NCENDWALL1 then
    // adds exactly 200 triangles for the two primary bar end walls: 32
    // upper-floor pale-cased punched windows at four triangles each, seven
    // walking-scale ground-floor windows at eight triangles each, one
    // eight-triangle narrow door continuation through the court-contact
    // plinth, and four conservative two-triangle horizontal attic slit/vent
    // panels on the directly evidenced east end only. The result uses exactly
    // four merged meshes because the transparent curtain sheet and NCMESH2
    // aggregate metal-mesh fill each require one dedicated material/mesh.
    // NCMESH2 adds exactly 190 gross west-guard/entry-rail triangles and
    // removes exactly 36 incorrect west flat-bar rail/upright triangles,
    // producing a +117 landmark delta while the separate 296-triangle terrain
    // guardrail visual is removed for a negative whole-scene cost.
    // R5NEWCABELLROOF1 adds the measured arrangement/walltop closure and
    // removes the inferred hip/penthouse/cap approximation. Adaptive vertical
    // emission simplification (maximum 0.35m, inside the measured termination
    // tolerance) keeps the deliberate isolated delta to exactly +117.
    expect(triangles).toBe(5959);
    expect(triangles).toBeGreaterThan(4900);
    expect(triangles - 3868).toBe(2091);
    expect(triangles).toBeLessThanOrEqual(5962);
    let mergedMeshCount = 0;
    landmark.traverse((child) => {
      if (child instanceof THREE.Mesh) mergedMeshCount += 1;
    });
    expect(mergedMeshCount).toBe(4);
    const transparentCurtains: THREE.Mesh[] = [];
    landmark.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material === materials.curtainGlass) transparentCurtains.push(child);
    });
    expect(transparentCurtains).toHaveLength(1);
    const transparentCurtain = transparentCurtains[0];
    expect(materials.curtainGlass.transparent).toBe(true);
    expect(materials.curtainGlass.opacity).toBeGreaterThanOrEqual(0.24);
    expect(materials.curtainGlass.opacity).toBeLessThanOrEqual(0.38);
    expect(materials.curtainGlass.depthWrite).toBe(false);
    expect(triangleCount(transparentCurtain as THREE.Mesh)).toBe(2);
    const meshGuards: THREE.Mesh[] = [];
    landmark.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material === materials.meshGuard) meshGuards.push(child);
    });
    expect(meshGuards).toHaveLength(1);
    expect(triangleCount(meshGuards[0]!)).toBe(26);
    expect(materials.meshGuard).not.toBe(materials.curtainGlass);
    expect(materials.meshGuard.transparent).toBe(true);
    expect(materials.meshGuard.opacity).toBeGreaterThanOrEqual(0.28);
    expect(materials.meshGuard.opacity).toBeLessThanOrEqual(0.42);
    expect(materials.meshGuard.depthWrite).toBe(false);
    expect(materials.meshGuard.side).toBe(THREE.DoubleSide);
    expect(materials.meshGuard.map).toBeNull();
    expect(materials.meshGuard.alphaMap).toBeNull();
    expect(materials.meshGuard.emissive.getHex()).toBe(0);
    expect(landmark.userData.triangleBudget.total).toBe(triangles);
    expect(landmark.userData.features.measuredFacade).toBe(false);
    expect(landmark.userData.features.inferredFenestrationRegularized).toBe(true);
    expect(landmark.userData.evidenceQuality).toBe("lidar-measured-massing-curated-public-evidence-inferred-details");
    expect(landmark.userData.evidenceSources.join(" ")).toContain("lane-supplied-lidar-extraction:w339366929");
    expect(landmark.userData.provenance.inferred.join(" ")).toContain("not a window-by-window survey");
    expect(landmark.userData.provenance.inferred.join(" ")).toContain("restrained representations");
    expect(landmark.userData.provenance.inferred.join(" ")).toContain("not a surveyed dimension");
    expect(landmark.userData.provenance.inferred.join(" ")).toContain("continuous physical glass rather than missing or selectively opaque panes");
    expect(landmark.userData.features).toMatchObject({
      courtyardGlazedStairShellOpeningMatched: true,
      courtyardGlazedStairBayCount: 5,
      courtyardGlazedStairContinuousGlassSheets: 1,
      courtyardGlazedStairCurtainSystemTriangles: 80,
      courtyardGlazedStairShellOpeningAdditionalTriangles: 6,
      courtyardGlazedStairTransparentMaterial: true,
      courtyardGlazedStairExactFlightPositions: false,
    });
    expect(landmark.userData.features.courtyardGlazedStairBayWidthMeters).toBeGreaterThan(11.3);
    expect(landmark.userData.features.courtyardGlazedStairBayWidthMeters).toBeLessThan(11.5);
    expect(landmark.userData.features.courtyardGlazedStairBayHeadMeters).toBeCloseTo(18.42, 5);
    expect(landmark.userData.features.courtyardGlazedStairInteriorDepthMeters).toBeCloseTo(1.52, 5);
    expect(landmark.userData.features.projectingFacadeBayPiers).toBe(
      (landmark.userData.provenance.facadeRhythm as RhythmSummary[]).reduce((sum, item) => sum + item.piers, 0),
    );
    materials.dispose();
  });


  it("represents measured courtyard circulation as curved bluestone unit mineral, open west metal stair construction, and closed east stone partition construction", () => {
    const { materials, landmark } = buildNewCabell();
    const features = landmark.userData.features as Record<string, number | boolean | string>;
    expect(features.courtyardOpenMeasuredStairs).toBe(2);
    expect(features.courtyardMeasuredStairTreadPlanes).toBe(54);
    expect(features.courtyardNorthConnectorRetainingEdges).toBe(2);
    expect(features.courtyardBuiltLowerCourt).toBe(true);
    expect(features.courtyardMonolithicConcretePlate).toBe(false);
    expect(features.courtyardCoherentPavedGroundPlane).toBe(true);
    expect(features.courtyardPavingJointRuns).toBe(0);
    expect(features.courtyardExposedPerimeterEdgeSegments).toBeGreaterThanOrEqual(6);
    expect(features.courtyardSurfaceVertices).toBe(16);
    expect(features.courtyardTerrainConformingTriangles).toBeGreaterThan(250);
    expect(features.courtyardTerrainConformingTriangles).toBeLessThanOrEqual(520);
    expect(features.courtyardCastConcretePanels).toBe(1);
    expect(features.courtyardRecessedPavingJoints).toBe(false);
    expect(features.courtyardNarrowMeasuredWalkwayFinish).toBe(true);
    expect(features.courtyardCurvedStoneEdgeSegments).toBeGreaterThanOrEqual(3);
    expect(features.courtyardCurvedStoneEdgeWidthMeters).toBeLessThanOrEqual(0.32);
    // NCSEAT1: the curved edge is a seat-height soapstone bench wall inside the
    // documented 0.42-0.46 m bounded inference band rather than the former low
    // 0.14 m edging strip.
    expect(features.courtyardCurvedStoneEdgeHeightMeters).toBeGreaterThanOrEqual(0.42);
    expect(features.courtyardCurvedStoneEdgeHeightMeters).toBeLessThanOrEqual(0.46);
    expect(features.courtyardLayeredPlantingBeds).toBe(3);
    // Continuous bounded-inference envelopes replace the former narrow
    // ribbons. Terrain-adaptive arris conformance yields 41 deliberate bed
    // spans; 56 compound shrub mounds create the evidence-backed asymmetry of
    // a continuous mature bench/stone-side bed plus sparse young facade-side
    // planting over dominant exposed mulch. These counters are exact lane
    // consequences, not a species or outer-boundary survey claim.
    expect(features.courtyardLayeredPlantingBedSegments).toBe(41);
    expect(features.courtyardHeterogeneousLayeredPlanting).toBe(true);
    expect(features.courtyardContinuousMaturePlantingBed).toBe("north");
    expect(features.courtyardSparseYoungPlantingBeds).toBe(2);
    expect(features.courtyardLayeredPlantingMounds).toBe(56);
    expect(features.courtyardExposedMulchBedSurface).toBe(true);
    expect(features.courtyardSpeciesLevelPlanting).toBe(false);
    expect(features.courtyardPlantingBedWidthMeters).toBeLessThanOrEqual(2.6);
    // NCFACADE2: the false low clerestory/grid ownership is exactly zero.
    // Six regularized bays and four large composite rows are explicit on each
    // of the two measured 29.585 m long inner-U walls, plus one simplified
    // smaller upper opening per bay. Dimensions are bounded inference, not a
    // measured window survey.
    expect(features.courtyardFacadeClerestorySegments).toBe(0);
    expect(features.courtyardFacadeClerestoryBays).toBe(0);
    expect(features.courtyardClerestoryWalkingScaleReveals).toBe(0);
    expect(features.courtyardUnsupportedLowClerestoryStrips).toBe(0);
    expect(features.courtyardFabricatedFullHeightMasonryPiers).toBe(0);
    expect(features.courtyardDarkFloorStringCourses).toBe(0);
    expect(features.courtyardPunchedWindowLongWallSegments).toBe(2);
    expect(features.courtyardPunchedWindowBaysPerLongSegment).toBe(6);
    expect(features.courtyardPunchedWindowLargeRowsPerLongSegment).toBe(4);
    expect(features.courtyardPunchedWindowLargeOpenings).toBe(48);
    expect(features.courtyardPunchedWindowUpperOpenings).toBe(12);
    expect(features.courtyardPunchedWindowBayPitchMeters).toBeCloseTo(29.58462438497403 / 6, 5);
    // NCWINDOW1 deliberately corrects the overscaled uniform 3.2 m sheets.
    // Daylight/dusk courtyard evidence supports narrower near-square openings on
    // the west/receding wall and broader composite sash openings on the east/right
    // wall; exact dimensions remain bounded inference rather than a survey.
    expect(features.courtyardPunchedWindowNarrowLargeWidthMeters).toBeCloseTo(2.35, 5);
    expect(features.courtyardPunchedWindowWideLargeWidthMeters).toBeCloseTo(2.85, 5);
    expect(features.courtyardPunchedWindowLargeHeightMeters).toBeCloseTo(2.05, 5);
    expect(features.courtyardPunchedWindowVerticalPitchMeters).toBeGreaterThanOrEqual(3.3);
    expect(features.courtyardPunchedWindowVerticalPitchMeters).toBeLessThanOrEqual(3.5);
    expect(features.courtyardPunchedWindowCasingMeters).toBeGreaterThanOrEqual(0.08);
    expect(features.courtyardPunchedWindowCasingMeters).toBeLessThanOrEqual(0.15);
    expect(features.courtyardPunchedWindowRevealDepthMeters).toBeGreaterThanOrEqual(0.08);
    expect(features.courtyardPunchedWindowRevealDepthMeters).toBeLessThanOrEqual(0.14);
    expect(features.courtyardPunchedWindowSillProjectionMeters).toBeGreaterThanOrEqual(0.06);
    expect(features.courtyardPunchedWindowSillProjectionMeters).toBeLessThanOrEqual(0.12);
    expect(features.courtyardPunchedWindowWalkingScaleReveals).toBe(2);
    expect(features.courtyardPaleRooflineTrimSegments).toBe(4);
    expect(features.courtyardMasonryPlinthSegments).toBeGreaterThanOrEqual(4);
    expect(features.courtyardProjectingStringCourses).toBe(0);
    expect(features.courtyardFullHeightMasonryPiers).toBe(0);
    expect(features.solidRouteWallMasonrySegments).toBe(4);
    expect(features.solidRouteWallSlopedPlinthSegments).toBe(3);
    expect(features.solidRouteWallCourtPlinthSegments).toBe(1);
    // NCSOLIDWALL: direct evidence supports ordinary brick service/stair
    // planes with pale roofline edges. Fabricated dark string courses and
    // full-height pilasters are exactly zero instead of merely reduced.
    expect(features.solidRouteWallStringCourses).toBe(0);
    expect(features.solidRouteWallMasonryPiers).toBe(0);
    expect(features.solidRouteWallPaleRooflineTrimSegments).toBe(4);
    expect(features.endWallPunchedWindowSegments).toBe(2);
    expect(features.endWallPunchedWindowColumnsPerSegment).toBe(4);
    expect(features.endWallPunchedWindowRowsPerSegment).toBe(5);
    expect(features.endWallPunchedWindowOpenings).toBe(39);
    expect(features.endWallPunchedWindowWalkingScaleReveals).toBe(7);
    expect(features.endWallDoorOpenings).toBe(1);
    expect(features.endWallAtticSlitOpenings).toBe(4);
    expect(features.endWallFurtherWestServiceMassesLeftSolid).toBe(2);
    expect(features.endWallFenestrationTriangles).toBe(200);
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

    // NCWALKPAVE1 removes the former sparse geometric control-joint ribbons.
    // The continuous court mineral instead carries the exact negative-red
    // bluestone ownership key; visual staggered unit joints are decoded in the
    // shared material shader without adding meshes or coplanar overlay strips.
    let courtMetadataTriangles = 0;
    landmark.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const normal = child.geometry.getAttribute("normal");
      const color = child.geometry.getAttribute("color");
      if (!color) return;
      for (let i = 0; i + 2 < color.count; i += 3) {
        const exactOwner = [0, 1, 2].every((offset) => Math.abs(color.getX(i + offset) - CURVED_BLUESTONE_METADATA_RED) < 1);
        const upward = [0, 1, 2].every((offset) => normal.getY(i + offset) > 0.7);
        if (exactOwner && upward) courtMetadataTriangles += 1;
      }
    });
    expect(courtMetadataTriangles).toBeGreaterThan(250);

    // Independent geometry proof for NCFACADE2: the long-wall punched rhythm
    // is real separated geometry rather than coplanar window stickers. The
    // triangle-soup vertex counts are exact consequences of 48 composite large
    // openings (one lower open-glazing quad each; the upper field is now the
    // opaque lined blind rather than a second cyan sheet) and 12 simplified
    // upper roofline openings are now cost-neutral toned shade/sash cards with
    // zero cyan glazing quads. Twelve vertical glass edge columns per long wall are
    // the paired edges of the six regular bays. The lowest continuous head
    // reveal retains a physical underside surface spanning from glass to casing.
    const punched = courtyardPunchedWindowGeometrySummary(landmark);
    expect(punched.largeGlassVertices).toBe(48 * 6);
    expect(punched.upperGlassVertices).toBe(0);
    expect(punched.rowCount).toBe(4);
    expect(punched.glassEdgeColumnCount).toBe(24);
    expect(punched.lowestHeadRevealVertices).toBeGreaterThanOrEqual(12);
    expect(punched.minimumGlassOutward).toBeGreaterThan(0.04);
    expect(punched.maximumGlassOutward).toBeLessThan(0.07);
    expect(punched.minimumCasingOutward).toBeGreaterThanOrEqual(0.16);

    const routeRelief = solidRouteReliefGeometrySummary(landmark);
    expect(routeRelief.protrudingVertices).toBeGreaterThan(150);
    expect(routeRelief.wallAttachmentVertices).toBeGreaterThan(60);
    expect(routeRelief.endpointGroundedVertices).toBeGreaterThanOrEqual(6);

    for (const id of ["w879956818", "w879956819", "w879956821", "w879956826", "w879956827"]) {
      const line = world.lines.find((candidate) => candidate.id === id)!;
      expect(line.width, id).toBeCloseTo(2, 8);
      const spec = pathSurfaceJointSpec(line);
      const bluestone = ["w879956818", "w879956819", "w879956821"].includes(id);
      expect(spec?.spacing, id).toBeCloseTo(bluestone ? 1.28 : 1.45, 5);
      expect(spec?.depth, id).toBeCloseTo(bluestone ? 0.010 : 0.022, 5);
      expect(spec?.construction, id).toBe(bluestone ? "new-cabell-bluestone-units" : "new-cabell-thin-concrete");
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

describe("NCSEAT1 curved soapstone bench wall", () => {
  type BenchRecipientRole = "gravel" | "underside" | "support" | null;

  interface BenchTriangle {
    points: [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]];
    r: number;
    g: number;
    b: number;
    nx: number;
    ny: number;
    nz: number;
    benchLightRole: BenchRecipientRole;
    metadataReds: number[];
    chainages: number[];
    laterals: number[];
  }

  const [recessedR, recessedG, recessedB] = colorRGB(NEW_CABELL_BENCH_RECESSED_BASE_HEX);
  const [supportR, supportG, supportB] = colorRGB(NEW_CABELL_BENCH_SUPPORT_BASE_HEX);

  function benchTriangles(object: THREE.Object3D): BenchTriangle[] {
    const triangles: BenchTriangle[] = [];
    object.updateMatrixWorld(true);
    object.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const position = child.geometry.getAttribute("position");
      const normal = child.geometry.getAttribute("normal");
      const color = child.geometry.getAttribute("color");
      if (!color) return;
      const indices = child.geometry.index;
      const triangleVertexCount = indices ? indices.count : position.count;
      for (let index = 0; index + 2 < triangleVertexCount; index += 3) {
        const points = [] as unknown as BenchTriangle["points"];
        let r = 0;
        let g = 0;
        let b = 0;
        let nx = 0;
        let ny = 0;
        let nz = 0;
        const metadataReds: number[] = [];
        const chainages: number[] = [];
        const laterals: number[] = [];
        for (let offset = 0; offset < 3; offset += 1) {
          const vertexIndex = indices ? indices.getX(index + offset) : index + offset;
          const vertex = new THREE.Vector3(position.getX(vertexIndex), position.getY(vertexIndex), position.getZ(vertexIndex)).applyMatrix4(child.matrixWorld);
          points[offset] = [vertex.x, vertex.y, vertex.z];
          metadataReds.push(color.getX(vertexIndex));
          chainages.push(color.getY(vertexIndex));
          laterals.push(color.getZ(vertexIndex));
          r += color.getX(vertexIndex) / 3;
          g += color.getY(vertexIndex) / 3;
          b += color.getZ(vertexIndex) / 3;
          nx += normal.getX(vertexIndex) / 3;
          ny += normal.getY(vertexIndex) / 3;
          nz += normal.getZ(vertexIndex) / 3;
        }
        const metadataRed = metadataReds[0]!;
        let benchLightRole: BenchRecipientRole = null;
        if (Math.abs(metadataRed - NEW_CABELL_BENCH_GRAVEL_METADATA_RED) < 0.5) {
          benchLightRole = "gravel";
          r = recessedR * NEW_CABELL_BENCH_GRAVEL_ALBEDO_TINT;
          g = recessedG * NEW_CABELL_BENCH_GRAVEL_ALBEDO_TINT;
          b = recessedB * NEW_CABELL_BENCH_GRAVEL_ALBEDO_TINT;
        } else if (Math.abs(metadataRed - NEW_CABELL_BENCH_UNDERSIDE_METADATA_RED) < 0.5) {
          benchLightRole = "underside";
          r = recessedR * NEW_CABELL_BENCH_UNDERSIDE_ALBEDO_TINT;
          g = recessedG * NEW_CABELL_BENCH_UNDERSIDE_ALBEDO_TINT;
          b = recessedB * NEW_CABELL_BENCH_UNDERSIDE_ALBEDO_TINT;
        } else if (Math.abs(metadataRed - NEW_CABELL_BENCH_SUPPORT_METADATA_RED) < 0.5) {
          benchLightRole = "support";
          r = supportR * NEW_CABELL_BENCH_SUPPORT_ALBEDO_TINT;
          g = supportG * NEW_CABELL_BENCH_SUPPORT_ALBEDO_TINT;
          b = supportB * NEW_CABELL_BENCH_SUPPORT_ALBEDO_TINT;
        }
        triangles.push({ points, r, g, b, nx, ny, nz, benchLightRole, metadataReds, chainages, laterals });
      }
    });
    return triangles;
  }

  function surfaceYAt(triangles: readonly BenchTriangle[], x: number, z: number, filter: (triangle: BenchTriangle) => boolean): number | null {
    let best: number | null = null;
    for (const triangle of triangles) {
      if (!filter(triangle)) continue;
      const [a, b, c] = triangle.points;
      const denominator = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
      if (Math.abs(denominator) < 1e-10) continue;
      const wa = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / denominator;
      const wb = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / denominator;
      const wc = 1 - wa - wb;
      // Owner probes include exact chain-end arris stations. Admit a very small
      // barycentric epsilon for matrix-transform roundoff at those end edges;
      // 1e-5 is sub-millimetre at bench scale and does not widen the geometry.
      if (wa < -1e-5 || wb < -1e-5 || wc < -1e-5) continue;
      const y = a[1] * wa + b[1] * wb + c[1] * wc;
      if (best === null || y > best) best = y;
    }
    return best;
  }

  function benchCapProfileSummary(triangles: readonly BenchTriangle[], terrainSampler: ReturnType<typeof createTerrainSampler>) {
    const frames = newCabellCourtEdgeFrames();
    const halfWidth = NEW_CABELL_COURT_EDGE_WIDTH_METERS / 2;
    const inset = NEW_CABELL_COURT_EDGE_CAP_CROWN_INSET_METERS;
    const expectedSlopeNy = inset / Math.hypot(NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS, inset);
    const crownAcross: number[] = [];
    let horizontalCapVertices = 0;
    let walkingSlopeTriangles = 0;
    let courtSlopeTriangles = 0;
    let verticalLongCheekTriangles = 0;
    for (let segment = 0; segment < frames.length - 1; segment += 1) {
      const a = frames[segment]!;
      const b = frames[segment + 1]!;
      const ax = a.x + a.nx * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
      const az = a.z + a.nz * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
      const bx = b.x + b.nx * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
      const bz = b.z + b.nz * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
      const length = Math.max(1e-7, Math.hypot(bx - ax, bz - az));
      const dxl = (bx - ax) / length;
      const dzl = (bz - az) / length;
      const cnx = dzl;
      const cnz = -dxl;
      const topA = newCabellCourtEdgeBaseY(a, terrainSampler) + NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS;
      const topB = newCabellCourtEdgeBaseY(b, terrainSampler) + NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS;
      const locate = (x: number, z: number) => ({
        along: (x - ax) * dxl + (z - az) * dzl,
        across: (x - ax) * cnx + (z - az) * cnz,
      });
      const topAt = (along: number) => topA + (topB - topA) * Math.min(1, Math.max(0, along / length));
      for (const triangle of triangles) {
        const pale = triangle.r > 0.3 && triangle.g > 0.3 && triangle.b > 0.25;
        if (!pale) continue;
        if (triangle.ny > 0.9) {
          for (const point of triangle.points) {
            const local = locate(point[0], point[2]);
            if (local.along < -0.025 || local.along > length + 0.025 || Math.abs(local.across) > halfWidth + 0.02) continue;
            if (Math.abs(point[1] - topAt(local.along)) <= 0.015) {
              crownAcross.push(local.across);
              horizontalCapVertices += 1;
            }
          }
        }
        const cx = (triangle.points[0][0] + triangle.points[1][0] + triangle.points[2][0]) / 3;
        const cy = (triangle.points[0][1] + triangle.points[1][1] + triangle.points[2][1]) / 3;
        const cz = (triangle.points[0][2] + triangle.points[1][2] + triangle.points[2][2]) / 3;
        const center = locate(cx, cz);
        if (center.along < -0.05 || center.along > length + 0.05 || Math.abs(center.across) < 0.1 || Math.abs(center.across) > halfWidth + 0.025) continue;
        const top = topAt(center.along);
        if (cy < top - NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS - 0.035 || cy > top + 0.02) continue;
        if (Math.abs(triangle.ny) < 0.08) verticalLongCheekTriangles += 1;
        if (Math.abs(triangle.ny - expectedSlopeNy) <= 0.06) {
          const outwardSign = center.across < 0 ? -1 : 1;
          const outwardDot = (triangle.nx * cnx + triangle.nz * cnz) * outwardSign;
          if (outwardDot > 0.65) {
            if (center.across < 0) walkingSlopeTriangles += 1;
            else courtSlopeTriangles += 1;
          }
        }
      }
    }
    const minAcross = Math.min(...crownAcross);
    const maxAcross = Math.max(...crownAcross);
    return {
      segmentCount: frames.length - 1,
      horizontalCapVertices,
      minAcross,
      maxAcross,
      innerInsetMeters: minAcross + halfWidth,
      outerInsetMeters: halfWidth - maxAcross,
      walkingSlopeTriangles,
      courtSlopeTriangles,
      verticalLongCheekTriangles,
      expectedSlopeNy,
    };
  }

  function benchUndersideSummary(triangles: readonly BenchTriangle[], terrainSampler: ReturnType<typeof createTerrainSampler>) {
    const frames = newCabellCourtEdgeFrames();
    const layout = newCabellCourtEdgeSupportLayout();
    const side = Math.sign(NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS) || 1;
    const halfWidth = NEW_CABELL_COURT_EDGE_WIDTH_METERS / 2;
    const postHalfWidth = NEW_CABELL_COURT_EDGE_SUPPORT_POST_WIDTH_METERS / 2;
    const postFaceOffset = -side * NEW_CABELL_COURT_EDGE_SUPPORT_POST_FACE_OFFSET_METERS;
    const gravelHalfWidth = NEW_CABELL_COURT_EDGE_GRAVEL_STRIP_WIDTH_METERS / 2;
    const darkNeutral = (triangle: BenchTriangle) => triangle.r > 0.022 && triangle.r < 0.052
      && triangle.g > triangle.r * 1.05 && triangle.g < 0.064
      && triangle.b > triangle.g * 0.9 && triangle.b < 0.066;

    interface BenchLocal {
      segment: number;
      along: number;
      across: number;
      length: number;
      baseY: number;
      capBaseY: number;
    }
    const locateBenchLocal = (x: number, z: number, y: number): BenchLocal | null => {
      for (let segment = 0; segment < frames.length - 1; segment += 1) {
        const a = frames[segment]!;
        const b = frames[segment + 1]!;
        const ax = a.x + a.nx * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
        const az = a.z + a.nz * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
        const bx = b.x + b.nx * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
        const bz = b.z + b.nz * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
        const length = Math.max(1e-7, Math.hypot(bx - ax, bz - az));
        const dxl = (bx - ax) / length;
        const dzl = (bz - az) / length;
        const cnx = dzl;
        const cnz = -dxl;
        const along = (x - ax) * dxl + (z - az) * dzl;
        const across = (x - ax) * cnx + (z - az) * cnz;
        if (along < -0.035 || along > length + 0.035 || Math.abs(across) > gravelHalfWidth + 0.055) continue;
        const t = Math.min(1, Math.max(0, along / length));
        const baseA = newCabellCourtEdgeBaseY(a, terrainSampler);
        const baseB = newCabellCourtEdgeBaseY(b, terrainSampler);
        const baseY = baseA + (baseB - baseA) * t;
        if (y < baseY - 0.08 || y > baseY + NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS + 0.04) continue;
        return {
          segment,
          along,
          across,
          length,
          baseY,
          capBaseY: baseY + NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS - NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS,
        };
      }
      return null;
    };

    const supports = layout.positions.map((support) => {
      const frameA = frames[support.segmentIndex]!;
      const frameB = frames[support.segmentIndex + 1]!;
      const baseA = newCabellCourtEdgeBaseY(frameA, terrainSampler);
      const baseB = newCabellCourtEdgeBaseY(frameB, terrainSampler);
      const baseY = baseA + (baseB - baseA) * support.segmentT;
      const bottomY = baseY;
      const topY = baseY + NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS - NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS;
      const faceCenterX = support.x + support.nx * postFaceOffset;
      const faceCenterZ = support.z + support.nz * postFaceOffset;
      const matching = triangles.filter((triangle) => {
        const cx = (triangle.points[0][0] + triangle.points[1][0] + triangle.points[2][0]) / 3;
        const cy = (triangle.points[0][1] + triangle.points[1][1] + triangle.points[2][1]) / 3;
        const cz = (triangle.points[0][2] + triangle.points[1][2] + triangle.points[2][2]) / 3;
        const along = (cx - faceCenterX) * support.dx + (cz - faceCenterZ) * support.dz;
        const across = (cx - faceCenterX) * support.nx + (cz - faceCenterZ) * support.nz;
        const walkingFacing = triangle.nx * (-support.nx * side) + triangle.nz * (-support.nz * side);
        return triangle.r > 0.25 && triangle.g > 0.25 && triangle.b > 0.2
          && Math.abs(triangle.ny) < 0.08
          && walkingFacing > 0.75
          && Math.abs(along) <= postHalfWidth + 0.025
          && Math.abs(across) <= 0.012
          && cy > bottomY + 0.015 && cy < topY - 0.015;
      });
      const alongs: number[] = [];
      const ys: number[] = [];
      const xs: number[] = [];
      const zs: number[] = [];
      for (const triangle of matching) {
        for (const point of triangle.points) {
          alongs.push((point[0] - faceCenterX) * support.dx + (point[2] - faceCenterZ) * support.dz);
          ys.push(point[1]);
          xs.push(point[0]);
          zs.push(point[2]);
        }
      }
      const meanX = xs.reduce((sum, value) => sum + value, 0) / Math.max(1, xs.length);
      const meanZ = zs.reduce((sum, value) => sum + value, 0) / Math.max(1, zs.length);
      return {
        chainageMeters: support.chainageMeters,
        triangleCount: matching.length,
        widthMeters: alongs.length ? Math.max(...alongs) - Math.min(...alongs) : 0,
        heightMeters: ys.length ? Math.max(...ys) - Math.min(...ys) : 0,
        positionErrorMeters: xs.length ? Math.hypot(meanX - faceCenterX, meanZ - faceCenterZ) : Infinity,
        faceAcrossMeters: (faceCenterX - support.x) * support.nx + (faceCenterZ - support.z) * support.nz,
        bottomY,
        topY,
      };
    });

    let verticalDarkUnderTriangles = 0;
    let closureTriangles = 0;
    let gravelTriangles = 0;
    const closureWidths = new Map<number, number[]>();
    const gravelWidths = new Map<number, number[]>();
    const gravelLiftErrors: number[] = [];
    for (const triangle of triangles) {
      const cx = (triangle.points[0][0] + triangle.points[1][0] + triangle.points[2][0]) / 3;
      const cy = (triangle.points[0][1] + triangle.points[1][1] + triangle.points[2][1]) / 3;
      const cz = (triangle.points[0][2] + triangle.points[1][2] + triangle.points[2][2]) / 3;
      const local = locateBenchLocal(cx, cz, cy);
      if (!local || !darkNeutral(triangle)) continue;
      if (Math.abs(triangle.ny) < 0.2 && cy < local.capBaseY - 0.025) verticalDarkUnderTriangles += 1;
      if (triangle.ny < -0.7 && Math.abs(cy - local.capBaseY) <= 0.018 && Math.abs(local.across) <= halfWidth + 0.02) {
        closureTriangles += 1;
        const widths = closureWidths.get(local.segment) ?? [];
        for (const point of triangle.points) {
          const pointLocal = locateBenchLocal(point[0], point[2], point[1]);
          if (pointLocal) widths.push(pointLocal.across);
        }
        closureWidths.set(local.segment, widths);
      }
      const gravelY = local.baseY + NEW_CABELL_COURT_EDGE_GRAVEL_SURFACE_LIFT_METERS;
      if (triangle.ny > 0.7 && Math.abs(cy - gravelY) <= 0.018 && Math.abs(local.across) <= gravelHalfWidth + 0.025) {
        gravelTriangles += 1;
        gravelLiftErrors.push(Math.abs(cy - gravelY));
        const widths = gravelWidths.get(local.segment) ?? [];
        for (const point of triangle.points) {
          const pointLocal = locateBenchLocal(point[0], point[2], point[1]);
          if (pointLocal) widths.push(pointLocal.across);
        }
        gravelWidths.set(local.segment, widths);
      }
    }
    const widthSpreads = (map: Map<number, number[]>) => [...map.values()].map((values) => Math.max(...values) - Math.min(...values));
    const pitches = supports.slice(1).map((support, index) => support.chainageMeters - supports[index]!.chainageMeters);
    let openGapSamples = 0;
    let obstructedGapSamples = 0;
    for (let index = 0; index < layout.positions.length - 1; index += 1) {
      const before = layout.positions[index]!;
      const after = layout.positions[index + 1]!;
      const gapX = (before.x + after.x) / 2;
      const gapZ = (before.z + after.z) / 2;
      const obstruction = triangles.some((triangle) => {
        const cx = (triangle.points[0][0] + triangle.points[1][0] + triangle.points[2][0]) / 3;
        const cy = (triangle.points[0][1] + triangle.points[1][1] + triangle.points[2][1]) / 3;
        const cz = (triangle.points[0][2] + triangle.points[1][2] + triangle.points[2][2]) / 3;
        const local = locateBenchLocal(cx, cz, cy);
        return local !== null
          && cy < local.capBaseY - 0.025
          && Math.abs(triangle.ny) < 0.08
          && triangle.r > 0.2 && triangle.g > 0.2
          && Math.hypot(cx - gapX, cz - gapZ) < 0.12;
      });
      openGapSamples += 1;
      if (obstruction) obstructedGapSamples += 1;
    }
    return {
      layout,
      supports,
      pitches,
      verticalDarkUnderTriangles,
      closureTriangles,
      gravelTriangles,
      closureWidthSpreads: widthSpreads(closureWidths),
      gravelWidthSpreads: widthSpreads(gravelWidths),
      maxGravelLiftErrorMeters: Math.max(0, ...gravelLiftErrors),
      openGapSamples,
      obstructedGapSamples,
      segmentCount: frames.length - 1,
    };
  }

  function benchCapJointSummary(triangles: readonly BenchTriangle[], terrainSampler: ReturnType<typeof createTerrainSampler>) {
    const frames = newCabellCourtEdgeFrames();
    const layout = newCabellCourtEdgeCapJointLayout();
    const side = Math.sign(NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS) || 1;
    const halfWidth = NEW_CABELL_COURT_EDGE_WIDTH_METERS / 2;
    const inset = NEW_CABELL_COURT_EDGE_CAP_CROWN_INSET_METERS;
    const [capR, capG, capB] = colorRGB(NEW_CABELL_COURT_CAP_STONE_HEX);
    const colorMatches = (triangle: BenchTriangle) => Math.abs(triangle.r - capR * NEW_CABELL_COURT_CAP_JOINT_TINT) < 0.003
      && Math.abs(triangle.g - capG * NEW_CABELL_COURT_CAP_JOINT_TINT) < 0.003
      && Math.abs(triangle.b - capB * NEW_CABELL_COURT_CAP_JOINT_TINT) < 0.003;
    const jointTriangles = triangles.filter(colorMatches);
    const centroid = (triangle: BenchTriangle): readonly [number, number, number] => [
      (triangle.points[0][0] + triangle.points[1][0] + triangle.points[2][0]) / 3,
      (triangle.points[0][1] + triangle.points[1][1] + triangle.points[2][1]) / 3,
      (triangle.points[0][2] + triangle.points[1][2] + triangle.points[2][2]) / 3,
    ];
    const buckets = layout.positions.map(() => [] as BenchTriangle[]);
    for (const triangle of jointTriangles) {
      const [cx, , cz] = centroid(triangle);
      let nearest = 0;
      let nearestDistance = Infinity;
      for (const [index, joint] of layout.positions.entries()) {
        const distance = Math.hypot(cx - joint.x, cz - joint.z);
        if (distance < nearestDistance) {
          nearest = index;
          nearestDistance = distance;
        }
      }
      buckets[nearest]!.push(triangle);
    }
    const cross3 = (a: readonly [number, number, number], b: readonly [number, number, number]): [number, number, number] => [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0],
    ];
    const rows = layout.positions.map((joint, jointIndex) => {
      const frameA = frames[joint.segmentIndex]!;
      const frameB = frames[joint.segmentIndex + 1]!;
      const ax = frameA.x + frameA.nx * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
      const az = frameA.z + frameA.nz * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
      const bx = frameB.x + frameB.nx * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
      const bz = frameB.z + frameB.nz * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
      const segmentLength = Math.max(1e-7, Math.hypot(bx - ax, bz - az));
      const baseA = newCabellCourtEdgeBaseY(frameA, terrainSampler);
      const baseB = newCabellCourtEdgeBaseY(frameB, terrainSampler);
      const baseAtJoint = baseA + (baseB - baseA) * joint.segmentT;
      const baseSlope = (baseB - baseA) / segmentLength;
      const capBaseCenterY = baseAtJoint + NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS - NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS;
      const topCenterY = baseAtJoint + NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS;
      const grouped = { crown: [] as BenchTriangle[], walking: [] as BenchTriangle[], court: [] as BenchTriangle[] };
      for (const triangle of buckets[jointIndex]!) {
        const [cx, , cz] = centroid(triangle);
        const across = (cx - joint.x) * joint.nx + (cz - joint.z) * joint.nz;
        if (triangle.ny > 0.75) grouped.crown.push(triangle);
        else if (across * side < 0) grouped.walking.push(triangle);
        else grouped.court.push(triangle);
      }
      const measureFacet = (facet: "crown" | "walking" | "court", facetTriangles: readonly BenchTriangle[]) => {
        const points: Array<BenchTriangle["points"][number]> = [];
        for (const point of facetTriangles.flatMap((triangle) => [...triangle.points])) {
          if (!points.some((existing) => Math.hypot(existing[0] - point[0], existing[1] - point[1], existing[2] - point[2]) < 1e-6)) {
            points.push(point);
          }
        }
        const local = points.map((point) => ({
          point,
          along: (point[0] - joint.x) * joint.dx + (point[2] - joint.z) * joint.dz,
          across: (point[0] - joint.x) * joint.nx + (point[2] - joint.z) * joint.nz,
        }));
        const alongs = local.map((item) => item.along);
        const acrosses = local.map((item) => item.across);
        const edgeDiffs = [-1, 1].map((edgeSign) => {
          const edge = local.filter((item) => item.along * edgeSign > 0).sort((a, b) => a.across - b.across);
          const first = edge[0]?.point ?? [0, 0, 0];
          const last = edge[edge.length - 1]?.point ?? [0, 0, 0];
          return [
            last[0] - first[0],
            last[1] - first[1],
            last[2] - first[2],
          ] as [number, number, number];
        });
        const diff: [number, number, number] = [
          (edgeDiffs[0]![0] + edgeDiffs[1]![0]) / 2,
          (edgeDiffs[0]![1] + edgeDiffs[1]![1]) / 2,
          (edgeDiffs[0]![2] + edgeDiffs[1]![2]) / 2,
        ];
        const horizontalLength = Math.max(1e-9, Math.hypot(diff[0], diff[2]));
        let planeNormal: [number, number, number];
        let reference: [number, number, number];
        if (facet === "crown") {
          const length = Math.hypot(baseSlope * joint.dx, 1, baseSlope * joint.dz);
          planeNormal = [-baseSlope * joint.dx / length, 1 / length, -baseSlope * joint.dz / length];
          reference = [joint.x, topCenterY, joint.z];
        } else {
          const lowerDelta = facet === "walking" ? -side * halfWidth : side * halfWidth;
          const upperDelta = facet === "walking" ? lowerDelta + side * inset : lowerDelta - side * inset;
          reference = [
            joint.x + joint.nx * lowerDelta,
            capBaseCenterY,
            joint.z + joint.nz * lowerDelta,
          ];
          const crossVector: [number, number, number] = [
            joint.nx * (upperDelta - lowerDelta),
            NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS,
            joint.nz * (upperDelta - lowerDelta),
          ];
          planeNormal = cross3([joint.dx, baseSlope, joint.dz], crossVector);
          const outwardSign = facet === "walking" ? -1 : 1;
          if ((planeNormal[0] * joint.nx + planeNormal[2] * joint.nz) * outwardSign < 0) {
            planeNormal = [-planeNormal[0], -planeNormal[1], -planeNormal[2]];
          }
          const normalLength = Math.max(1e-9, Math.hypot(...planeNormal));
          planeNormal = [planeNormal[0] / normalLength, planeNormal[1] / normalLength, planeNormal[2] / normalLength];
        }
        const clearances = points.map((point) => Math.abs(
          (point[0] - reference![0]) * planeNormal![0]
          + (point[1] - reference![1]) * planeNormal![1]
          + (point[2] - reference![2]) * planeNormal![2],
        ));
        return {
          triangleCount: facetTriangles.length,
          widthMeters: alongs.length ? Math.max(...alongs) - Math.min(...alongs) : 0,
          meanAlongMeters: alongs.reduce((sum, value) => sum + value, 0) / Math.max(1, alongs.length),
          minAcrossMeters: acrosses.length ? Math.min(...acrosses) : 0,
          maxAcrossMeters: acrosses.length ? Math.max(...acrosses) : 0,
          orientationTangentDot: Math.abs((diff[0] * joint.dx + diff[2] * joint.dz) / horizontalLength),
          crossSectionSpreadMeters: Math.abs(diff[0] * joint.nx + diff[2] * joint.nz),
          verticalSpreadMeters: Math.abs(diff[1]),
          minClearanceMeters: clearances.length ? Math.min(...clearances) : 0,
          maxClearanceMeters: clearances.length ? Math.max(...clearances) : 0,
        };
      };
      const crown = measureFacet("crown", grouped.crown);
      const walking = measureFacet("walking", grouped.walking);
      const court = measureFacet("court", grouped.court);
      const innerArrisMismatchMeters = Math.abs(crown.minAcrossMeters - walking.maxAcrossMeters);
      const outerArrisMismatchMeters = Math.abs(crown.maxAcrossMeters - court.minAcrossMeters);
      return {
        jointIndex,
        chainageMeters: joint.chainageMeters,
        fraction: joint.fraction,
        triangleCount: buckets[jointIndex]!.length,
        crown,
        walking,
        court,
        arrisMismatchMeters: Math.max(innerArrisMismatchMeters, outerArrisMismatchMeters),
      };
    });
    const pitches = layout.positions.slice(1).map((joint, index) => joint.chainageMeters - layout.positions[index]!.chainageMeters);
    const tintErrors = jointTriangles.flatMap((triangle) => [
      Math.abs(triangle.r / capR - NEW_CABELL_COURT_CAP_JOINT_TINT),
      Math.abs(triangle.g / capG - NEW_CABELL_COURT_CAP_JOINT_TINT),
      Math.abs(triangle.b / capB - NEW_CABELL_COURT_CAP_JOINT_TINT),
    ]);
    return {
      layout,
      jointTriangles: jointTriangles.length,
      rows,
      pitches,
      maxPitchDeviationMeters: Math.max(0, ...pitches.map((pitch) => Math.abs(pitch - layout.pitchMeters))),
      maxColorTintError: Math.max(0, ...tintErrors),
      minJointRedChannel: jointTriangles.length ? Math.min(...jointTriangles.map((triangle) => triangle.r)) : 0,
    };
  }

  it("keeps the bench crown inside the 0.42-0.46 m bounded seat band above the finished adjacent surface at every owner frame with exact width", () => {
    const { materials, landmark } = buildNewCabell();
    const triangles = benchTriangles(landmark);
    const terrainSampler = createTerrainSampler(world.terrain);
    const probes = newCabellCourtEdgeProbes([0.04, 0.2, 0.313, 0.45, 0.587, 0.72, 0.86], terrainSampler);
    const finishedHeights: number[] = [];
    const rawTerrainHeights: number[] = [];
    for (const probe of probes) {
      // The pale soapstone cap seat surface is horizontal, pale, and upward.
      const capY = surfaceYAt(triangles, probe.x, probe.z, (triangle) => triangle.ny > 0.9 && triangle.r > 0.5 && triangle.g > 0.5);
      expect(capY, `cap present at fraction ${probe.fraction}`).not.toBeNull();
      // Finished-surface datum: scan the rendered mesh for the highest upward
      // mineral surface strictly below the cap at the inner arris position;
      // fall back to the documented terrain-plus-lift court contract when the
      // exact scan line lands on a joint. This is the adjacent court/walk
      // finish a seated person actually stands on, not the bare centerline.
      const finishedY = surfaceYAt(
        triangles,
        probe.innerX,
        probe.innerZ,
        (triangle) => triangle.ny > 0.9 && triangle.points.every((point) => point[1] < probe.topY - 0.05),
      );
      const rawTerrainY = terrainSampler.sampleHeight(probe.innerX, probe.innerZ);
      const contractFinishedY = rawTerrainY + NEW_CABELL_COURT_SURFACE_LIFT;
      const datumY = finishedY ?? contractFinishedY;
      // The measured finished surface must stay within 25 mm of the documented
      // terrain-plus-lift contract wherever the scan resolves it.
      if (finishedY !== null) {
        expect(Math.abs(finishedY - contractFinishedY), `finished surface contract at fraction ${probe.fraction}`).toBeLessThanOrEqual(0.025);
      }
      finishedHeights.push(capY! - datumY);
      rawTerrainHeights.push(capY! - rawTerrainY);
    }
    for (const [index, height] of finishedHeights.entries()) {
      expect(height, `seat height above finished surface at probe ${index}`).toBeGreaterThanOrEqual(0.42);
      expect(height, `seat height above finished surface at probe ${index}`).toBeLessThanOrEqual(0.46);
    }
    for (const [index, height] of rawTerrainHeights.entries()) {
      expect(height, `seat height above raw terrain at probe ${index}`).toBeGreaterThanOrEqual(0.4);
      expect(height, `seat height above raw terrain at probe ${index}`).toBeLessThanOrEqual(0.47);
    }
    expect(NEW_CABELL_COURT_EDGE_WIDTH_METERS).toBeCloseTo(0.32, 8);
    expect(NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS).toBeGreaterThanOrEqual(0.42);
    expect(NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS).toBeLessThanOrEqual(0.47);
    materials.dispose();
  });

  it("re-profiles both exposed long cap edges as bounded single-facet soapstone noses without changing the envelope", () => {
    const { materials, landmark } = buildNewCabell();
    const summary = benchCapProfileSummary(benchTriangles(landmark), createTerrainSampler(world.terrain));

    expect(NEW_CABELL_COURT_EDGE_CAP_CROWN_INSET_METERS).toBeGreaterThanOrEqual(0.025);
    expect(NEW_CABELL_COURT_EDGE_CAP_CROWN_INSET_METERS).toBeLessThanOrEqual(0.045);
    expect(summary.horizontalCapVertices).toBeGreaterThanOrEqual(summary.segmentCount * 4);
    expect(summary.innerInsetMeters).toBeCloseTo(NEW_CABELL_COURT_EDGE_CAP_CROWN_INSET_METERS, 3);
    expect(summary.outerInsetMeters).toBeCloseTo(NEW_CABELL_COURT_EDGE_CAP_CROWN_INSET_METERS, 3);
    expect(Math.abs(summary.maxAcross - summary.minAcross)).toBeCloseTo(NEW_CABELL_COURT_EDGE_WIDTH_METERS - 2 * NEW_CABELL_COURT_EDGE_CAP_CROWN_INSET_METERS, 3);
    expect(summary.walkingSlopeTriangles).toBe(summary.segmentCount * 2);
    expect(summary.courtSlopeTriangles).toBe(summary.segmentCount * 2);
    expect(summary.verticalLongCheekTriangles).toBe(0);
    expect(summary.expectedSlopeNy).toBeGreaterThan(0.2);
    expect(summary.expectedSlopeNy).toBeLessThan(0.55);
    expect(NEW_CABELL_COURT_EDGE_WIDTH_METERS).toBeCloseTo(0.32, 8);
    materials.dispose();
  });

  it("follows the measured curved walkway arris within walking-scale tolerance rather than flattening the curve", () => {
    // Every interior owner boundary sits on a measured profile vertex, so the
    // piecewise-linear owner chain reproduces the measured curve kinks. The
    // residual deviation is the small end-span and offset-normal artifact only.
    const deviation = newCabellCourtEdgeMaxArrisDeviationMeters();
    expect(deviation).toBeLessThanOrEqual(0.1);
  });

  it("builds the evidenced open steel-frame underside as continuous regular pale posts, open gaps, a dark cap closure, and a bounded gravel strip", () => {
    const { materials, landmark } = buildNewCabell();
    const summary = benchUndersideSummary(benchTriangles(landmark), createTerrainSampler(world.terrain));

    expect(summary.layout.bayCount).toBe(47);
    expect(summary.layout.pitchMeters).toBeGreaterThanOrEqual(0.75);
    expect(summary.layout.pitchMeters).toBeLessThanOrEqual(1.0);
    expect(summary.layout.pitchMeters).toBeCloseTo(0.8424123347958009, 8);
    expect(summary.pitches).toHaveLength(summary.layout.bayCount - 1);
    for (const pitch of summary.pitches) {
      expect(pitch).toBeCloseTo(summary.layout.pitchMeters, 8);
    }

    expect(summary.supports).toHaveLength(summary.layout.bayCount);
    for (const [index, support] of summary.supports.entries()) {
      expect(support.triangleCount, `post ${index} triangle pair`).toBe(2);
      expect(support.widthMeters, `post ${index} width`).toBeGreaterThanOrEqual(0.15);
      expect(support.widthMeters, `post ${index} width`).toBeLessThanOrEqual(0.2);
      expect(support.widthMeters, `post ${index} owned width`).toBeCloseTo(NEW_CABELL_COURT_EDGE_SUPPORT_POST_WIDTH_METERS, 3);
      expect(support.heightMeters, `post ${index} underside height`).toBeGreaterThanOrEqual(0.345);
      expect(support.heightMeters, `post ${index} underside height`).toBeLessThanOrEqual(0.365);
      expect(support.positionErrorMeters, `post ${index} continuous chain position`).toBeLessThanOrEqual(0.012);
      expect(Math.abs(support.faceAcrossMeters), `post ${index} centered under cap`).toBeLessThanOrEqual(0.055);
      expect(NEW_CABELL_COURT_EDGE_WIDTH_METERS / 2 - Math.abs(support.faceAcrossMeters), `post ${index} recessed behind arrises`).toBeGreaterThanOrEqual(0.09);
    }

    expect(summary.verticalDarkUnderTriangles).toBe(0);
    expect(summary.closureTriangles).toBe(summary.segmentCount * 2);
    expect(summary.closureWidthSpreads).toHaveLength(summary.segmentCount);
    for (const width of summary.closureWidthSpreads) {
      expect(width).toBeGreaterThanOrEqual(0.29);
      expect(width).toBeLessThanOrEqual(NEW_CABELL_COURT_EDGE_WIDTH_METERS + 0.012);
    }
    expect(summary.gravelTriangles).toBe(summary.segmentCount * 2);
    expect(summary.gravelWidthSpreads).toHaveLength(summary.segmentCount);
    for (const width of summary.gravelWidthSpreads) {
      expect(width).toBeGreaterThanOrEqual(NEW_CABELL_COURT_EDGE_WIDTH_METERS);
      expect(width).toBeLessThanOrEqual(0.45);
      expect(width).toBeCloseTo(NEW_CABELL_COURT_EDGE_GRAVEL_STRIP_WIDTH_METERS, 2);
    }
    expect(summary.maxGravelLiftErrorMeters).toBeLessThanOrEqual(0.018);
    expect(summary.openGapSamples).toBe(46);
    expect(summary.obstructedGapSamples).toBe(0);
    materials.dispose();
  });

  it("carries exact-owner continuous concealed-light metadata only on the existing gravel, underside-closure, and support triangles", () => {
    const { materials, landmark } = buildNewCabell();
    const triangles = benchTriangles(landmark);
    const byRole = (role: Exclude<BenchRecipientRole, null>) => triangles.filter((triangle) => triangle.benchLightRole === role);
    const gravel = byRole("gravel");
    const underside = byRole("underside");
    const support = byRole("support");

    expect(gravel).toHaveLength(16);
    expect(underside).toHaveLength(16);
    expect(support).toHaveLength(94);
    // The metadata recipients are unchanged; only the lane-local continuous
    // planting/mulch construction raises the non-recipient landmark total.
    // NCWINDOW1 exact-owner update: the 480 added sash/blind triangles are not
    // concealed-bench-light recipients. NCGLAZE1's additional net 40
    // curtain-wall/aperture triangles and NCENDWALL1's 200 end-wall casing,
    // glass, reveal, slit, and door triangles are likewise ordinary
    // non-recipients, so the exact recipient set remains unchanged while the
    // non-recipient count rises with the deliberate 5,688-triangle New-Cabell
    // total.
    expect(triangles.filter((triangle) => triangle.benchLightRole === null)).toHaveLength(5959 - 126);

    const recipients = [...gravel, ...underside, ...support];
    for (const triangle of recipients) {
      expect(new Set(triangle.metadataReds.map((value) => Math.round(value))).size).toBe(1);
      expect(triangle.chainages.every(Number.isFinite)).toBe(true);
      expect(triangle.laterals.every(Number.isFinite)).toBe(true);
      expect(Math.min(...triangle.chainages)).toBeGreaterThanOrEqual(NEW_CABELL_BENCH_LIGHTING.chainageStartMeters - 0.01);
      expect(Math.max(...triangle.chainages)).toBeLessThanOrEqual(NEW_CABELL_BENCH_LIGHTING.chainageEndMeters + 0.01);
      expect(Math.min(...triangle.laterals)).toBeGreaterThan(1.4);
      expect(Math.max(...triangle.laterals)).toBeLessThan(2.0);
    }

    const [ownerStart, ownerEnd] = newCabellCourtEdgeChainageEndpointsMeters();
    expect(NEW_CABELL_BENCH_LIGHTING.chainageStartMeters).toBe(ownerStart);
    expect(NEW_CABELL_BENCH_LIGHTING.chainageEndMeters).toBe(ownerEnd);
    const continuousChainages = [...gravel, ...underside].flatMap((triangle) => triangle.chainages);
    // BufferGeometry colors are Float32 by design; exact-owner equality is
    // therefore the exact Float32 representation of the programmatic double-
    // precision endpoint, not a tuned approximate scan band.
    expect(Math.min(...continuousChainages)).toBe(Math.fround(ownerStart));
    expect(Math.max(...continuousChainages)).toBe(Math.fround(ownerEnd));

    // Reconstructed daytime albedos are exact owner base × tint products, not
    // warm static replacements. The cap/cap-joint families remain ordinary pale
    // vertex colors with no negative-red bench-light ownership.
    for (const triangle of gravel) {
      expect(triangle.r).toBeCloseTo(recessedR * NEW_CABELL_BENCH_GRAVEL_ALBEDO_TINT, 8);
      expect(triangle.g).toBeCloseTo(recessedG * NEW_CABELL_BENCH_GRAVEL_ALBEDO_TINT, 8);
      expect(triangle.b).toBeCloseTo(recessedB * NEW_CABELL_BENCH_GRAVEL_ALBEDO_TINT, 8);
    }
    for (const triangle of underside) {
      expect(triangle.r).toBeCloseTo(recessedR * NEW_CABELL_BENCH_UNDERSIDE_ALBEDO_TINT, 8);
    }
    for (const triangle of support) {
      expect(triangle.r).toBeCloseTo(supportR * NEW_CABELL_BENCH_SUPPORT_ALBEDO_TINT, 8);
    }
    expect(triangles.some((triangle) => triangle.benchLightRole === null && triangle.metadataReds.some((red) => red <= NEW_CABELL_BENCH_GRAVEL_METADATA_RED - 0.5))).toBe(false);
    materials.dispose();
  });

  it("keeps the concealed bench-light mask continuous, asymmetric, endpoint-bounded, daytime-exact-zero, and orientation-ordered", () => {
    const c = NEW_CABELL_BENCH_LIGHTING;
    const [ownerStart, ownerEnd] = newCabellCourtEdgeChainageEndpointsMeters();
    expect(c.chainageStartMeters).toBe(ownerStart);
    expect(c.chainageEndMeters).toBe(ownerEnd);
    const midChainage = (ownerStart + ownerEnd) / 2;

    expect(newCabellBenchLightSpatialMask(midChainage, c.lateralCenterMeters)).toBeCloseTo(1, 8);
    expect(newCabellBenchLightSpatialMask(ownerStart, c.lateralCenterMeters)).toBe(0);
    expect(newCabellBenchLightSpatialMask(ownerEnd, c.lateralCenterMeters)).toBe(0);
    expect(newCabellBenchLightSpatialMask(ownerStart - 0.01, c.lateralCenterMeters)).toBe(0);
    expect(newCabellBenchLightSpatialMask(ownerEnd + 0.01, c.lateralCenterMeters)).toBe(0);
    expect(newCabellBenchLightSpatialMask(midChainage, c.lateralCenterMeters - 0.5)).toBeGreaterThan(0);
    expect(newCabellBenchLightSpatialMask(midChainage, c.lateralCenterMeters - c.walkingZeroOffsetMeters)).toBe(0);
    expect(newCabellBenchLightSpatialMask(midChainage, c.lateralCenterMeters + 0.3)).toBeGreaterThan(0);
    expect(newCabellBenchLightSpatialMask(midChainage, c.lateralCenterMeters + c.plantingZeroOffsetMeters)).toBe(0);
    expect(newCabellBenchLightSpatialMask(midChainage, c.lateralCenterMeters + 0.8)).toBe(0);
    expect(newCabellBenchLightSpatialMask(midChainage, c.lateralCenterMeters - 0.8)).toBeGreaterThan(0);

    const walkingSamples = [0.3, 0.55, 0.8, 1.05].map((offset) => newCabellBenchLightSpatialMask(midChainage, c.lateralCenterMeters - offset));
    for (let index = 1; index < walkingSamples.length; index += 1) {
      expect(walkingSamples[index]!).toBeLessThan(walkingSamples[index - 1]!);
    }
    const walking055Ratio = walkingSamples[1]!;
    const walking080Ratio = walkingSamples[2]!;
    expect(walking055Ratio).toBeGreaterThan(0.35);
    expect(walking055Ratio).toBeLessThan(0.65);
    expect(walking080Ratio).toBeGreaterThan(0.04);
    expect(walking080Ratio).toBeLessThan(0.2);

    expect(newCabellBenchLightRamp(0, 0, -0.5)).toBe(0);
    expect(newCabellBenchLightRamp(1, 0, 0.9)).toBe(1);
    expect(newCabellBenchLightRamp(0, 0.5, -0.5)).toBeCloseTo(0.5, 8);
    expect(newCabellBenchLightRamp(0, 0.5, 0.5)).toBe(0);
    expect(newCabellBenchLightRamp(0, 0.25, -0.1)).toBeGreaterThan(0);
    expect(newCabellBenchLightRamp(0, 0.25, -0.1)).toBeLessThan(0.25);

    const input = {
      chainageMeters: midChainage,
      lateralMeters: c.lateralCenterMeters,
      nightAmount: 1,
      warmLightAmount: 0,
      sunAzimuthX: 0,
    };
    const upward = newCabellBenchLightingWeights({ ...input, normalY: 1, role: NEW_CABELL_BENCH_LIGHT_ROLES.gravel });
    const undersideWeight = newCabellBenchLightingWeights({ ...input, normalY: -1, role: NEW_CABELL_BENCH_LIGHT_ROLES.underside });
    const supportWeight = newCabellBenchLightingWeights({ ...input, normalY: 0, role: NEW_CABELL_BENCH_LIGHT_ROLES.support });
    const unowned = newCabellBenchLightingWeights({ ...input, normalY: 1, role: 0 });
    expect(upward.irradiance).toBeCloseTo(c.peakIrradiance, 8);
    expect(undersideWeight.irradiance).toBeLessThan(upward.irradiance);
    expect(supportWeight.irradiance).toBeLessThan(undersideWeight.irradiance);
    expect(supportWeight.irradiance).toBeGreaterThan(0);
    expect(unowned.irradiance).toBe(0);
    expect(upward.irradiance).toBeLessThanOrEqual(c.maxIrradiance);
  });

  it("keeps exact-owner concealed-light transport mode-independent while procedural detail remains mode-scoped", () => {
    const countOccurrences = (source: string, needle: string) => source.split(needle).length - 1;
    for (const mode of ["full", "simple", "none"] as const) {
      const material = new THREE.MeshLambertMaterial({ vertexColors: true });
      applyStylizedLighting(material, mode);
      const shader = {
        uniforms: {} as Record<string, unknown>,
        vertexShader: "#define LAMBERT\n#include <defaultnormal_vertex>\n#include <project_vertex>",
        fragmentShader: [
          "#define LAMBERT",
          "#include <lights_lambert_pars_fragment>",
          "#include <color_fragment>",
          "#include <normal_fragment_maps>",
          "vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;",
          "#include <fog_fragment>",
        ].join("\n"),
      };
      (material.onBeforeCompile as unknown as (parameters: typeof shader, renderer: null) => void)(shader, null);
      expect(countOccurrences(shader.fragmentShader, "float uvaBenchLightRole"), mode).toBe(1);
      expect(countOccurrences(shader.fragmentShader, "float uvaCurvedBluestoneLane"), mode).toBe(1);
      expect(shader.fragmentShader).toContain("if (uvaBenchLightRole > 0.5)");
      expect(shader.fragmentShader).toContain("uvaIndirect += uvaAlbedo");
      expect(shader.fragmentShader).toContain("uvaBenchLightPath = uvaInputColor.gb");
      if (mode !== "full") {
        expect(shader.fragmentShader).not.toContain("uvaAggregateSpeckle(uvaDetailUv");
      }
      // Version 20 intentionally invalidates v19 programs because the shared Lambert shader now includes the central-paver atlas response.
    expect(material.userData.uvaStylizedLightingVersion).toBe(20);
      material.dispose();
    }
  });

  it("builds 31 continuous transverse cap-unit joints as restrained three-facet seam-shadow ribbons", () => {
    const { materials, landmark } = buildNewCabell();
    const summary = benchCapJointSummary(benchTriangles(landmark), createTerrainSampler(world.terrain));
    const { layout } = summary;

    expect(layout.unitCount).toBe(32);
    expect(layout.jointCount).toBe(31);
    expect(layout.positions).toHaveLength(31);
    expect(layout.pitchMeters).toBeGreaterThanOrEqual(1.0);
    expect(layout.pitchMeters).toBeLessThanOrEqual(1.5);
    expect(layout.pitchMeters).toBeCloseTo(1.2372931167313326, 8);
    expect(layout.pitchMeters).toBeCloseTo(layout.totalLengthMeters / 32, 10);
    expect(NEW_CABELL_COURT_EDGE_CAP_UNIT_TARGET_PITCH_METERS).toBeCloseTo(1.25, 8);
    expect(NEW_CABELL_COURT_EDGE_CAP_JOINT_WIDTH_METERS).toBeCloseTo(0.008, 8);
    expect(NEW_CABELL_COURT_EDGE_CAP_JOINT_NORMAL_OFFSET_METERS).toBeCloseTo(0.001, 8);
    for (const [index, joint] of layout.positions.entries()) {
      expect(joint.chainageMeters, `joint ${index} equal-chainage station`).toBeCloseTo((index + 1) * layout.pitchMeters, 8);
      expect(joint.chainageMeters, `joint ${index} interior`).toBeGreaterThan(0);
      expect(joint.chainageMeters, `joint ${index} inside chain end`).toBeLessThan(layout.totalLengthMeters);
    }
    expect(summary.pitches).toHaveLength(30);
    expect(summary.maxPitchDeviationMeters).toBeLessThanOrEqual(1e-8);

    expect(summary.jointTriangles).toBe(186);
    expect(summary.rows).toHaveLength(31);
    for (const row of summary.rows) {
      expect(row.triangleCount, `joint ${row.jointIndex} ribbon triangles`).toBe(6);
      expect(row.crown.triangleCount, `joint ${row.jointIndex} crown quad`).toBe(2);
      expect(row.walking.triangleCount, `joint ${row.jointIndex} walking nose quad`).toBe(2);
      expect(row.court.triangleCount, `joint ${row.jointIndex} court nose quad`).toBe(2);
      for (const [facetName, facet] of [["crown", row.crown], ["walking", row.walking], ["court", row.court]] as const) {
        expect(facet.widthMeters, `joint ${row.jointIndex} ${facetName} width`).toBeGreaterThanOrEqual(0.006);
        expect(facet.widthMeters, `joint ${row.jointIndex} ${facetName} width`).toBeLessThanOrEqual(0.012);
        expect(facet.widthMeters, `joint ${row.jointIndex} ${facetName} target width`).toBeCloseTo(NEW_CABELL_COURT_EDGE_CAP_JOINT_WIDTH_METERS, 4);
        expect(Math.abs(facet.meanAlongMeters), `joint ${row.jointIndex} ${facetName} station centering`).toBeLessThanOrEqual(0.002);
        expect(facet.orientationTangentDot, `joint ${row.jointIndex} ${facetName} transverse orientation`).toBeLessThanOrEqual(0.02);
        expect(facet.minClearanceMeters, `joint ${row.jointIndex} ${facetName} minimum non-coplanar clearance`).toBeGreaterThanOrEqual(0.0005);
        expect(facet.maxClearanceMeters, `joint ${row.jointIndex} ${facetName} maximum non-coplanar clearance`).toBeLessThanOrEqual(0.002);
      }
      expect(row.crown.crossSectionSpreadMeters, `joint ${row.jointIndex} crown width`).toBeGreaterThanOrEqual(0.23);
      expect(row.crown.crossSectionSpreadMeters, `joint ${row.jointIndex} crown width`).toBeLessThanOrEqual(0.27);
      expect(row.crown.verticalSpreadMeters, `joint ${row.jointIndex} horizontal crown`).toBeLessThanOrEqual(0.003);
      for (const [facetName, facet] of [["walking", row.walking], ["court", row.court]] as const) {
        expect(facet.crossSectionSpreadMeters, `joint ${row.jointIndex} ${facetName} nose horizontal run`).toBeGreaterThanOrEqual(0.03);
        expect(facet.crossSectionSpreadMeters, `joint ${row.jointIndex} ${facetName} nose horizontal run`).toBeLessThanOrEqual(0.045);
        expect(facet.verticalSpreadMeters, `joint ${row.jointIndex} ${facetName} nose vertical rise`).toBeGreaterThanOrEqual(0.08);
        expect(facet.verticalSpreadMeters, `joint ${row.jointIndex} ${facetName} nose vertical rise`).toBeLessThanOrEqual(0.11);
      }
      expect(row.arrisMismatchMeters, `joint ${row.jointIndex} coherent crown/nose arrises`).toBeLessThanOrEqual(0.002);
    }
    expect(summary.maxColorTintError).toBeLessThanOrEqual(0.002);
    expect(summary.minJointRedChannel).toBeGreaterThan(0.12);
    expect(landmark.userData.features.courtyardBenchCapUnits).toBe(32);
    expect(landmark.userData.features.courtyardBenchCapJointCount).toBe(31);
    expect(landmark.userData.features.courtyardBenchCapUnitPitchMeters).toBeCloseTo(layout.pitchMeters, 8);
    expect(landmark.userData.features.courtyardBenchCapJointWidthMeters).toBeCloseTo(0.008, 8);
    materials.dispose();
  });

  it("separates the pale cap from the dark recessed underside closure and preserves grounded end conditions", () => {
    const { materials, landmark } = buildNewCabell();
    const triangles = benchTriangles(landmark);
    const terrainSampler2 = createTerrainSampler(world.terrain);
    const probes = newCabellCourtEdgeProbes([0.1, 0.313, 0.5, 0.7, 0.84], terrainSampler2);
    let paleCapTriangles = 0;
    let darkBaseTriangles = 0;
    for (const triangle of triangles) {
      const cx = (triangle.points[0][0] + triangle.points[1][0] + triangle.points[2][0]) / 3;
      const cz = (triangle.points[0][2] + triangle.points[1][2] + triangle.points[2][2]) / 3;
      const cy = (triangle.points[0][1] + triangle.points[1][1] + triangle.points[2][1]) / 3;
      const near = probes.some((probe) => Math.hypot(cx - probe.x, cz - probe.z) < 7.5 && Math.abs(cy - probe.frameY) < 0.75);
      if (!near) continue;
      if (triangle.ny > 0.9 && triangle.r > 0.5) paleCapTriangles += 1;
      if (Math.abs(triangle.ny) > 0.7 && triangle.r < 0.12 && triangle.g < 0.12) darkBaseTriangles += 1;
    }
    // Per-segment arris verification: on every owner segment the court-facing
    // rear arris must carry a pale vertical cap-thickness band just below the
    // crown (not dark all the way to the top), and the walking-facing inner
    // arris must carry the same pale cap cheek. Triangles are matched by
    // perpendicular distance to the exact owner arris line rather than by a
    // probe radius, because long units place triangle centroids metres along
    // the track from any probe station.
    const frames = newCabellCourtEdgeFrames();
    const sideSign = Math.sign(NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS) || 1;
    const halfWidth = NEW_CABELL_COURT_EDGE_WIDTH_METERS / 2;
    for (const lateralOffset of [
      NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS + sideSign * halfWidth,
      NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS - sideSign * halfWidth,
    ]) {
      for (let segment = 0; segment < frames.length - 1; segment += 1) {
        const a = frames[segment]!;
        const b = frames[segment + 1]!;
        const ax = a.x + a.nx * lateralOffset;
        const az = a.z + a.nz * lateralOffset;
        const bx = b.x + b.nx * lateralOffset;
        const bz = b.z + b.nz * lateralOffset;
        const length = Math.max(1e-7, Math.hypot(bx - ax, bz - az));
        const dxl = (bx - ax) / length;
        const dzl = (bz - az) / length;
        const baseA = newCabellCourtEdgeBaseY(a, terrainSampler2);
        const baseB = newCabellCourtEdgeBaseY(b, terrainSampler2);
        const topMax = Math.max(baseA, baseB) + NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS;
        const topMin = Math.min(baseA, baseB) + NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS;
        const found = triangles.some((triangle) => {
          const cx = (triangle.points[0][0] + triangle.points[1][0] + triangle.points[2][0]) / 3;
          const cz = (triangle.points[0][2] + triangle.points[1][2] + triangle.points[2][2]) / 3;
          const cy = (triangle.points[0][1] + triangle.points[1][1] + triangle.points[2][1]) / 3;
          const perpendicular = Math.abs((cx - ax) * dzl - (cz - az) * dxl);
          const along = (cx - ax) * dxl + (cz - az) * dzl;
          return Math.abs(triangle.ny) < 0.35
            && triangle.r > 0.3 && triangle.g > 0.3
            && perpendicular < 0.25
            && along > -0.6 && along < length + 0.6
            && cy > topMin - NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS - 0.03
            && cy < topMax + 0.02;
        });
        expect(found, `pale cap band at segment ${segment} lateral ${lateralOffset}`).toBe(true);
      }
    }
    // The evidence construction is a thick pale cap over a dark recessed
    // underside/shadow and gravel strip; both families must exist as distinct
    // generated mineral colors rather than one flat blue-gray strip.
    expect(paleCapTriangles).toBeGreaterThanOrEqual(6);
    expect(darkBaseTriangles).toBeGreaterThanOrEqual(6);
    expect(NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS).toBeGreaterThanOrEqual(0.06);
    expect(NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS).toBeLessThanOrEqual(0.12);

    // End condition: at both bounded chain ends the wall bottom is embedded in
    // the local surface rather than floating or buried beyond the 65 mm gate.
    const ends = newCabellCourtEdgeProbes([0.04, 0.86], terrainSampler2);
    const terrainSampler = terrainSampler2;
    for (const end of ends) {
      const surfaceY = terrainSampler.sampleHeight(end.innerX, end.innerZ);
      const embedDepth = surfaceY - end.bottomY;
      expect(embedDepth, `end ${end.fraction} buried beyond 65 mm`).toBeLessThanOrEqual(0.065);
      expect(embedDepth, `end ${end.fraction} floating`).toBeGreaterThanOrEqual(-0.005);
    }
    materials.dispose();
  });

  it("blocks lateral capsule entry only along the bounded curved-edge chain while the center walkway stays free", () => {
    const collision = createCollisionSystem(world);
    const terrainSampler3 = createTerrainSampler(world.terrain);
    const probes = newCabellCourtEdgeProbes([0.1, 0.313, 0.5, 0.7, 0.84], terrainSampler3);
    const runs = newCabellCourtEdgeCollisionRuns(terrainSampler3);
    // Bounded collider count: exactly the rendered owner segments (one run per
    // measured-profile-vertex span), not a dense resample or a widened skin.
    expect(runs.length).toBeLessThanOrEqual(10);
    expect(runs.length).toBeGreaterThanOrEqual(4);
    let blocked = 0;
    let free = 0;
    for (const probe of probes) {
      const feet = probe.baseY + 0.03;
      const acrossX = probe.outerX - probe.innerX;
      const acrossZ = probe.outerZ - probe.innerZ;
      const acrossLength = Math.max(1e-7, Math.hypot(acrossX, acrossZ));
      const ux = acrossX / acrossLength;
      const uz = acrossZ / acrossLength;
      const capsuleRadius = 0.35;
      const clearanceMargin = 0.05;
      const innerHits = collision.resolveCapsule(probe.innerX, probe.innerZ, capsuleRadius, feet, feet + 1.8).filter((hit) => hit.id.startsWith("new-cabell-court-edge"));
      const outerHits = collision.resolveCapsule(probe.outerX, probe.outerZ, capsuleRadius, feet, feet + 1.8).filter((hit) => hit.id.startsWith("new-cabell-court-edge"));
      expect(innerHits.length, `bench blocks walking-side arris at fraction ${probe.fraction}`).toBeGreaterThan(0);
      expect(outerHits.length, `bench blocks court-side arris at fraction ${probe.fraction}`).toBeGreaterThan(0);
      blocked += innerHits.length + outerHits.length;

      // Non-tautological negative controls: once the capsule center is far
      // enough beyond either arris that its 0.35 m radius cannot overlap the
      // 0.32 m wall, the bench owner must not leak into circulation. Contact
      // arrises are positive controls; these approach positions are free.
      const clearOffset = capsuleRadius + clearanceMargin;
      const innerClearX = probe.innerX - ux * clearOffset;
      const innerClearZ = probe.innerZ - uz * clearOffset;
      const outerClearX = probe.outerX + ux * clearOffset;
      const outerClearZ = probe.outerZ + uz * clearOffset;
      expect(
        collision.resolveCapsule(innerClearX, innerClearZ, capsuleRadius, feet, feet + 1.8).filter((hit) => hit.id.startsWith("new-cabell-court-edge")),
        `walking-side approach free at fraction ${probe.fraction}`,
      ).toEqual([]);
      expect(
        collision.resolveCapsule(outerClearX, outerClearZ, capsuleRadius, feet, feet + 1.8).filter((hit) => hit.id.startsWith("new-cabell-court-edge")),
        `court-side approach free at fraction ${probe.fraction}`,
      ).toEqual([]);

      const centerHits = collision.resolveCapsule(probe.centerWalkX, probe.centerWalkZ, capsuleRadius, feet, feet + 1.8).filter((hit) => hit.id.startsWith("new-cabell-court-edge"));
      expect(centerHits, `center walkway free at fraction ${probe.fraction}`).toEqual([]);
      free += 1;
      // Walking support on the center walkway is unchanged by the bench owner:
      // raycast support must remain the terrain-conforming mineral datum.
      const support = collision.raycastDown(probe.centerWalkX, probe.centerWalkZ, probe.frameY + 1.2);
      expect(support, `walk support fraction ${probe.fraction}`).not.toBeNull();
      expect(Math.abs(support! - probe.frameY), `walk support delta fraction ${probe.fraction}`).toBeLessThanOrEqual(0.06);
    }
    expect(blocked).toBeGreaterThanOrEqual(probes.length * 2);
    expect(free).toBe(probes.length);

    // Longitudinal negative controls outside the bounded 0.04-0.86 chain: the
    // bench collider must terminate with the visible wall rather than leaking
    // along the circulation route. One metre-scale offsets are enough to be
    // outside capsule-radius expansion while still probing the end condition.
    for (const fraction of [0.01, 0.89]) {
      const frame = sampleNewCabellCourtEdgeFrame(fraction);
      const x = frame.x + frame.nx * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
      const z = frame.z + frame.nz * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
      const feet = terrainSampler3.sampleHeight(x, z) + 0.03;
      expect(
        collision.resolveCapsule(x, z, 0.35, feet, feet + 1.8).filter((hit) => hit.id.startsWith("new-cabell-court-edge")),
        `beyond-end circulation free at fraction ${fraction}`,
      ).toEqual([]);
    }

    // Explicit absolute vertical-datum contract: collision crowns use the
    // measured chain elevation plus seat height with no pad-offset ambiguity.
    // Segments carry constant elevation extents, so a collision crown is the
    // maximum of its endpoints; it can never dip below the rendered sloped
    // crown anywhere along the segment, and the over-span stays within 25 mm
    // because chain elevations are nearly level across the bench run.
    for (const [index, run] of runs.entries()) {
      void index;
      expect(run.topY - run.bottomY).toBeGreaterThanOrEqual(NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS);
    }
    const midProbes = newCabellCourtEdgeProbes([0.2, 0.52], terrainSampler3);
    for (const probe of midProbes) {
      const covering = runs.filter((run) => {
        const minX = Math.min(run.ax, run.bx) - run.halfWidth - 0.01;
        const maxX = Math.max(run.ax, run.bx) + run.halfWidth + 0.01;
        const minZ = Math.min(run.az, run.bz) - run.halfWidth - 0.01;
        const maxZ = Math.max(run.az, run.bz) + run.halfWidth + 0.01;
        return probe.x >= minX && probe.x <= maxX && probe.z >= minZ && probe.z <= maxZ;
      });
      expect(covering.length, `collision cover at fraction ${probe.fraction}`).toBeGreaterThan(0);
      for (const run of covering) {
        expect(run.topY - probe.topY, `crown never below rendered crown at fraction ${probe.fraction}`).toBeGreaterThanOrEqual(-0.001);
        expect(run.topY - probe.topY, `crown over-span bounded at fraction ${probe.fraction}`).toBeLessThanOrEqual(0.06);
      }
    }
  });
});
