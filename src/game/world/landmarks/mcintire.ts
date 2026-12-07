import type * as THREE from "three";
import type { Vec2, WorldBuilding } from "@/types/world";
import { CONCRETE, PATH, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { createSink, pushQuadHex, type GeometrySink } from "../../render/merge";
import { pushBuildingArchitecture } from "../architecture-details";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import { pushOrientedBox } from "./classical";
import {
  MCINTIRE_STUCCO,
  MCINTIRE_STUCCO_DARK,
  STAGE_RECESS,
  baseArchitecture,
  collectFacadeEdges,
  directionalEdge,
  finishLandmark,
  localRing,
  pushBaseShell,
  pushBoxFrame,
  pushPanel,
  type FacadeFrame,
} from "./central-academic";

const FEET_TO_METERS = 0.3048;
export const MCINTIRE_STAGE_WIDTH_METERS = 82 * FEET_TO_METERS;
export const MCINTIRE_STAGE_DEPTH_METERS = 23 * FEET_TO_METERS;
export const MCINTIRE_SEATING_TIER_COUNT = 7;

const INNER_WALK_INNER_RADIUS = 17.5;
const INNER_WALK_WIDTH_METERS = 10 * FEET_TO_METERS;
const SEATING_INNER_RADIUS = INNER_WALK_INNER_RADIUS + INNER_WALK_WIDTH_METERS;
const SEATING_OUTER_RADIUS = 33.4;
const SEATING_TIER_DEPTH = (SEATING_OUTER_RADIUS - SEATING_INNER_RADIUS) / MCINTIRE_SEATING_TIER_COUNT;
const OUTER_WALK_OUTER_RADIUS = SEATING_OUTER_RADIUS + 2.55;
const ARC_SEGMENTS = 29;
const ARC_HALF_ANGLE = (81 * Math.PI) / 180;
export const MCINTIRE_TIER_GRASS_LIGHT = 0xa8b96e;
export const MCINTIRE_TIER_GRASS_DARK = 0x3f713d;
const SURFACE_LIFT = 0.07;
const AISLE_LIFT = 0.105;

type Point3 = [number, number, number];

interface BowlFrame {
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  centerU: number;
  centerV: number;
  wallV: number;
}

function projectPoint(frame: Pick<BowlFrame, "tx" | "tz" | "nx" | "nz">, x: number, z: number): Vec2 {
  return [x * frame.tx + z * frame.tz, x * frame.nx + z * frame.nz];
}

function framePoint(frame: BowlFrame, u: number, v: number): Vec2 {
  return [u * frame.tx + v * frame.nx, u * frame.tz + v * frame.nz];
}

function createBowlFrame(ring: readonly Vec2[], stageFront: FacadeFrame | undefined): BowlFrame {
  const tx = stageFront?.tx ?? 1;
  const tz = stageFront?.tz ?? 0;
  const nx = stageFront?.nx ?? 0;
  const nz = stageFront?.nz ?? -1;
  const basis = { tx, tz, nx, nz };
  let minU = Infinity;
  let maxU = -Infinity;
  for (const [x, z] of ring) {
    const [u] = projectPoint(basis, x, z);
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
  }
  if (!Number.isFinite(minU) || !Number.isFinite(maxU)) {
    minU = -MCINTIRE_STAGE_WIDTH_METERS / 2;
    maxU = MCINTIRE_STAGE_WIDTH_METERS / 2;
  }
  const wallV = stageFront ? stageFront.x * nx + stageFront.z * nz : 0;
  return {
    tx,
    tz,
    nx,
    nz,
    centerU: (minU + maxU) / 2,
    centerV: wallV + MCINTIRE_STAGE_DEPTH_METERS / 2,
    wallV,
  };
}

function upwardNormal(a: Point3, b: Point3, c: Point3): Point3 {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acy = c[1] - a[1];
  const acz = c[2] - a[2];
  let nx = aby * acz - abz * acy;
  let ny = abz * acx - abx * acz;
  let nz = abx * acy - aby * acx;
  const length = Math.hypot(nx, ny, nz) || 1;
  nx /= length;
  ny /= length;
  nz /= length;
  if (ny < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  return [nx, ny, nz];
}

function pushSurfaceQuad(
  sink: GeometrySink,
  a: Point3,
  b: Point3,
  c: Point3,
  d: Point3,
  hex: number,
): void {
  pushQuadHex(sink, a, b, c, d, upwardNormal(a, b, c), hex);
}

function radialUV(frame: BowlFrame, radius: number, theta: number): Vec2 {
  return [
    frame.centerU + Math.sin(theta) * radius,
    frame.centerV + Math.cos(theta) * radius,
  ];
}

function liftedPoint(
  frame: BowlFrame,
  heightAt: (x: number, z: number) => number,
  u: number,
  v: number,
  lift: number,
): Point3 {
  const [x, z] = framePoint(frame, u, v);
  return [x, heightAt(x, z) + lift, z];
}

function pushArcBand(
  sink: GeometrySink,
  frame: BowlFrame,
  heightAt: (x: number, z: number) => number,
  innerRadius: number,
  outerRadius: number,
  segments: number,
  lift: number,
  hex: number,
): void {
  for (let segment = 0; segment < segments; segment += 1) {
    const theta0 = -ARC_HALF_ANGLE + ((segment / segments) * ARC_HALF_ANGLE * 2);
    const theta1 = -ARC_HALF_ANGLE + (((segment + 1) / segments) * ARC_HALF_ANGLE * 2);
    const uv00 = radialUV(frame, innerRadius, theta0);
    const uv01 = radialUV(frame, innerRadius, theta1);
    const uv11 = radialUV(frame, outerRadius, theta1);
    const uv10 = radialUV(frame, outerRadius, theta0);
    pushSurfaceQuad(
      sink,
      liftedPoint(frame, heightAt, uv00[0], uv00[1], lift),
      liftedPoint(frame, heightAt, uv01[0], uv01[1], lift),
      liftedPoint(frame, heightAt, uv11[0], uv11[1], lift),
      liftedPoint(frame, heightAt, uv10[0], uv10[1], lift),
      hex,
    );
  }
}

function aisleUV(frame: BowlFrame, theta: number, radius: number, side: number, width: number): Vec2 {
  const radialU = Math.sin(theta);
  const radialV = Math.cos(theta);
  const tangentU = Math.cos(theta);
  const tangentV = -Math.sin(theta);
  return [
    frame.centerU + radialU * radius + tangentU * side * width * 0.5,
    frame.centerV + radialV * radius + tangentV * side * width * 0.5,
  ];
}

function pushAislePiece(
  sink: GeometrySink,
  frame: BowlFrame,
  heightAt: (x: number, z: number) => number,
  theta: number,
  radius0: number,
  radius1: number,
  width: number,
): void {
  const uv00 = aisleUV(frame, theta, radius0, -1, width);
  const uv01 = aisleUV(frame, theta, radius0, 1, width);
  const uv11 = aisleUV(frame, theta, radius1, 1, width);
  const uv10 = aisleUV(frame, theta, radius1, -1, width);
  pushSurfaceQuad(
    sink,
    liftedPoint(frame, heightAt, uv00[0], uv00[1], AISLE_LIFT),
    liftedPoint(frame, heightAt, uv01[0], uv01[1], AISLE_LIFT),
    liftedPoint(frame, heightAt, uv11[0], uv11[1], AISLE_LIFT),
    liftedPoint(frame, heightAt, uv10[0], uv10[1], AISLE_LIFT),
    CONCRETE,
  );
}

function addBowl(
  solid: GeometrySink,
  frame: BowlFrame,
  heightAt: (x: number, z: number) => number,
): void {
  pushArcBand(solid, frame, heightAt, INNER_WALK_INNER_RADIUS, SEATING_INNER_RADIUS, ARC_SEGMENTS, SURFACE_LIFT, PATH);
  for (let row = 0; row < MCINTIRE_SEATING_TIER_COUNT; row += 1) {
    const inner = SEATING_INNER_RADIUS + row * SEATING_TIER_DEPTH - (row > 0 ? 0.045 : 0);
    const outer = SEATING_INNER_RADIUS + (row + 1) * SEATING_TIER_DEPTH;
    pushArcBand(
      solid,
      frame,
      heightAt,
      inner,
      outer,
      ARC_SEGMENTS,
      SURFACE_LIFT + row * 0.004,
      row % 2 === 0 ? MCINTIRE_TIER_GRASS_LIGHT : MCINTIRE_TIER_GRASS_DARK,
    );
  }
  pushArcBand(solid, frame, heightAt, SEATING_OUTER_RADIUS, OUTER_WALK_OUTER_RADIUS, ARC_SEGMENTS, SURFACE_LIFT + 0.006, PATH);

  const radialBands: Array<readonly [number, number]> = [[INNER_WALK_INNER_RADIUS, SEATING_INNER_RADIUS]];
  for (let row = 0; row < MCINTIRE_SEATING_TIER_COUNT; row += 1) {
    radialBands.push([
      SEATING_INNER_RADIUS + row * SEATING_TIER_DEPTH,
      SEATING_INNER_RADIUS + (row + 1) * SEATING_TIER_DEPTH,
    ]);
  }
  radialBands.push([SEATING_OUTER_RADIUS, OUTER_WALK_OUTER_RADIUS]);
  for (const [theta, width] of [[0, 3.15], [-0.98, 1.85], [0.98, 1.85]] as const) {
    for (const [radius0, radius1] of radialBands) {
      pushAislePiece(solid, frame, heightAt, theta, radius0, radius1, width);
    }
  }
}

function addStageFloor(
  solid: GeometrySink,
  frame: BowlFrame,
  heightAt: (x: number, z: number) => number,
): void {
  const halfWidth = MCINTIRE_STAGE_WIDTH_METERS / 2;
  const upstage = frame.wallV + 0.025;
  const downstage = frame.wallV + MCINTIRE_STAGE_DEPTH_METERS;
  const center = framePoint(frame, frame.centerU, (upstage + downstage) / 2);
  const heights: number[] = [];
  for (const [u, v] of [
    [frame.centerU - halfWidth, upstage],
    [frame.centerU + halfWidth, upstage],
    [frame.centerU + halfWidth, downstage],
    [frame.centerU - halfWidth, downstage],
    [frame.centerU, (upstage + downstage) / 2],
  ] as const) {
    const [x, z] = framePoint(frame, u, v);
    heights.push(heightAt(x, z));
  }
  const bottom = Math.min(...heights) - 0.22;
  const top = Math.max(...heights) + 0.115;
  pushOrientedBox(solid, center[0], center[1], frame.tx, frame.tz, MCINTIRE_STAGE_WIDTH_METERS, MCINTIRE_STAGE_DEPTH_METERS - 0.025, bottom, top, CONCRETE);
}

export function buildMcIntireAmphitheatreLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const [cx, cz] = position;
  const ring = localRing(building, cx, cz, 46, 10, 0.5);
  const edges = collectFacadeEdges(ring);
  const wallHeight = 6.5;
  const pavilionHeight = building?.height ?? 8.3;
  const pad = terrain && building ? measureTerrainPad(terrain, building.footprint) : { base: 0, min: 0, max: 0, skirtDepth: 1.8 };
  const solid = createSink();
  const glazing = createSink();
  pushBaseShell(solid, ring, wallHeight, Math.max(1.8, pad.skirtDepth), MCINTIRE_STUCCO, MCINTIRE_STUCCO_DARK);

  const stageFront = directionalEdge(edges, 0, -1);
  const detailed: WorldBuilding = {
    ...(building ?? {
      id: "w44528583",
      footprint: ring,
      height: pavilionHeight,
      kind: "landmark",
      roof: "flat",
      material: "concrete",
    }),
    footprint: ring,
    height: wallHeight,
    material: "concrete",
    architecture: {
      ...baseArchitecture("classical-academic", "blank", "none"),
      floorPitch: 3.1,
      bayPitch: 4.8,
    },
  };
  pushBuildingArchitecture(solid, glazing, detailed, ring, wallHeight, {
    skipEntrance: true,
    ...(stageFront ? { frontEdgeIndex: stageFront.index } : {}),
  });

  let recessedPanels = 0;
  for (const edge of edges) {
    if (edge.nz > -0.65 || edge.length < 5) continue;
    const count = Math.max(1, Math.floor(edge.length / 5.4));
    for (let index = 0; index < count; index += 1) {
      const along = (index - (count - 1) / 2) * Math.min(4.4, edge.length / Math.max(1, count));
      pushPanel(solid, edge, along, 3.55, 3.05, 5.05, 0.045, MCINTIRE_STUCCO_DARK, 0.9);
      pushPanel(solid, edge, along, 3.05, 0.9, 3.35, 0.078, STAGE_RECESS, 0.82);
      pushPanel(solid, edge, along, 6.12, 3.12, 0.18, 0.096, TRIM_WHITE, 0.92);
      pushPanel(solid, edge, along, 1.24, 2.86, 0.12, 0.096, TRIM_WHITE, 0.86);
      recessedPanels += 1;
    }
  }

  if (stageFront) {
    let minU = Infinity;
    let maxU = -Infinity;
    for (const [x, z] of ring) {
      const u = (x - stageFront.x) * stageFront.tx + (z - stageFront.z) * stageFront.tz;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
    }
    const depth = 8.2;
    for (const along of [minU + 3.55, maxU - 3.55]) {
      pushBoxFrame(solid, stageFront, along, -depth, 7.1, depth, wallHeight - 0.04, pavilionHeight, MCINTIRE_STUCCO);
      pushBoxFrame(solid, stageFront, along, -depth - 0.05, 7.45, depth + 0.16, pavilionHeight - 0.02, pavilionHeight + 0.18, TRIM_WHITE);
      for (const side of [-1, 1]) {
        pushBoxFrame(solid, stageFront, along + side * 3.18, 0.02, 0.36, 0.26, 0.45, pavilionHeight - 0.18, MCINTIRE_STUCCO_DARK, false);
      }
    }
  }

  const bowlFrame = createBowlFrame(ring, stageFront);
  const syntheticHeight = (x: number, z: number): number => {
    const [u, v] = projectPoint(bowlFrame, x, z);
    const radius = Math.hypot(u - bowlFrame.centerU, v - bowlFrame.centerV);
    return Math.max(0, radius - SEATING_INNER_RADIUS) * 0.17;
  };
  const heightAt = (x: number, z: number): number => (
    terrain ? terrain.sampleHeight(cx + x, cz + z) - pad.base : syntheticHeight(x, z)
  );
  addStageFloor(solid, bowlFrame, heightAt);
  addBowl(solid, bowlFrame, heightAt);

  finishLandmark(group, "landmark-mcintire-amphitheatre", cx, cz, solid, glazing, materials, {
    classicalSkeneWall: true,
    steppedSkeneEndPavilions: 2,
    stageFacingRecessedPanels: recessedPanels,
    blankOpenAirStageStructure: true,
    tieredGrassSeatingBowl: true,
    seatingTiers: MCINTIRE_SEATING_TIER_COUNT,
    seatingArcSegments: ARC_SEGMENTS,
    stageFloorWidthMeters: MCINTIRE_STAGE_WIDTH_METERS,
    stageFloorDepthMeters: MCINTIRE_STAGE_DEPTH_METERS,
    stageWings: 2,
    backstageSkene: true,
    innerArcGravelWalkwayWidthMeters: INNER_WALK_WIDTH_METERS,
    outerEdgePath: true,
    centerAccessAisle: true,
    sideAccessAisles: 2,
    capacityPeople: 2500,
    naturalDepressionTerrainRegistered: Boolean(terrain),
    inventedFenestration: false,
    measuredFacade: false,
  }, [
    "https://studentaffairs.virginia.edu/subsite/event-management/student-activity-spaces/outdoor/amphitheatre",
    "https://explore.lib.virginia.edu/items/show/136",
    "https://explore.lib.virginia.edu/files/original/iv-11_000003490_0003_ae00977eb7.jpg",
    "https://uvamagazine.org/photos/mcintire_amphitheatre",
    "https://theatreconsultants.org/downloads/challenge-2021/UVA-ASTC-Final-Presentation-2021-sml.pdf",
  ], {
    includeTriangleBudget: true,
    provenance: {
      stageDimensions: {
        widthFeet: 82,
        depthFeet: 23,
        widthMeters: MCINTIRE_STAGE_WIDTH_METERS,
        depthMeters: MCINTIRE_STAGE_DEPTH_METERS,
        conversion: "feet multiplied by 0.3048",
      },
      capacityPeople: 2500,
      innerArcWalkway: {
        widthFeet: 10,
        widthMeters: INNER_WALK_WIDTH_METERS,
      },
      seatingBowl: {
        tierCount: MCINTIRE_SEATING_TIER_COUNT,
        innerRadiusMeters: SEATING_INNER_RADIUS,
        outerRadiusMeters: SEATING_OUTER_RADIUS,
        tierDepthMeters: SEATING_TIER_DEPTH,
        spanDegrees: 162,
        localFrame: {
          tangentX: bowlFrame.tx,
          tangentZ: bowlFrame.tz,
          audienceNormalX: bowlFrame.nx,
          audienceNormalZ: bowlFrame.nz,
          centerU: bowlFrame.centerU,
          centerV: bowlFrame.centerV,
        },
        registration: terrain ? "USGS 3DEP terrain sampler heights relative to the skene pad" : "synthetic fallback depression",
      },
      interpretation: "Existing-condition reconstruction: OSM skene/wing footprint plus public event dimensions; tier radii and aisle widths are interpretive, not surveyed.",
    },
  });
}
