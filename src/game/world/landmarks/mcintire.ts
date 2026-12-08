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
const ARC_SEGMENTS = 15;
const OUTER_RETAINING_SEGMENTS = 12;
const INNER_WALK_SEGMENTS = 11;
const ARC_HALF_ANGLE = (81 * Math.PI) / 180;
export const MCINTIRE_STEP_TREAD = 0x989184;
export const MCINTIRE_STEP_RISER = 0x8a8377;
export const MCINTIRE_AISLE_STONE = 0xa59d8d;
export const MCINTIRE_CHEEK_STONE = 0x9a9284;
export const MCINTIRE_OUTER_STONE = 0xb8b1a2;
export const MCINTIRE_CHEEK_FRAGMENT_COUNT = 6;
const SURFACE_LIFT = 0.085;
const TREAD_STRUCTURE_CLEARANCE = 0.1;
export const MCINTIRE_STEP_RISER_HEIGHT_METERS = 0.31;
export const MCINTIRE_STEP_RISER_RUN_METERS = 0.13;
export const MCINTIRE_STEP_NOSING_LIFT_METERS = 0.009;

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
  tint = 1,
): void {
  pushQuadHex(sink, a, b, c, d, upwardNormal(a, b, c), hex, tint);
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
  tintAt: (segment: number) => number = () => 1,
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
      tintAt(segment),
    );
  }
}

function radialWorld(frame: BowlFrame, theta: number): Vec2 {
  const radialU = Math.sin(theta);
  const radialV = Math.cos(theta);
  return [
    frame.tx * radialU + frame.nx * radialV,
    frame.tz * radialU + frame.nz * radialV,
  ];
}

function tangentWorld(frame: BowlFrame, theta: number): Vec2 {
  const tangentU = Math.cos(theta);
  const tangentV = -Math.sin(theta);
  return [
    frame.tx * tangentU + frame.nx * tangentV,
    frame.tz * tangentU + frame.nz * tangentV,
  ];
}

function engineeredTierY(
  frame: BowlFrame,
  heightAt: (x: number, z: number) => number,
  theta: number,
  row: number,
  innerRadius: number,
  outerRadius: number,
  lift: number,
): number {
  const baseUv = radialUV(frame, SEATING_INNER_RADIUS, theta);
  const [baseX, baseZ] = framePoint(frame, baseUv[0], baseUv[1]);
  const engineered = heightAt(baseX, baseZ) + lift + row * MCINTIRE_STEP_RISER_HEIGHT_METERS;
  /* The natural bowl already rises outward at nearly the seating slope. If the
     tread were keyed only to the inner datum, the coarse terrain surface would
     intermittently cover the stone course. Keep the engineered row at least one
     stone thickness proud of local grade across its radial depth; the riser and
     retaining faces then key that constructed fill back into the depression. */
  let localGrade = -Infinity;
  for (const radius of [innerRadius, (innerRadius + outerRadius) / 2, outerRadius]) {
    const uv = radialUV(frame, radius, theta);
    const [x, z] = framePoint(frame, uv[0], uv[1]);
    localGrade = Math.max(localGrade, heightAt(x, z));
  }
  return Math.max(engineered, localGrade + TREAD_STRUCTURE_CLEARANCE);
}

function pushSteppedTier(
  sink: GeometrySink,
  frame: BowlFrame,
  heightAt: (x: number, z: number) => number,
  innerRadius: number,
  outerRadius: number,
  segments: number,
  lift: number,
  row: number,
): void {
  for (let segment = 0; segment < segments; segment += 1) {
    const theta0 = -ARC_HALF_ANGLE + ((segment / segments) * ARC_HALF_ANGLE * 2);
    const theta1 = -ARC_HALF_ANGLE + (((segment + 1) / segments) * ARC_HALF_ANGLE * 2);
    const inner0 = radialUV(frame, innerRadius, theta0);
    const inner1 = radialUV(frame, innerRadius, theta1);
    const riserBase0 = radialUV(frame, innerRadius - MCINTIRE_STEP_RISER_RUN_METERS, theta0);
    const riserBase1 = radialUV(frame, innerRadius - MCINTIRE_STEP_RISER_RUN_METERS, theta1);
    const outer0 = radialUV(frame, outerRadius, theta0);
    const outer1 = radialUV(frame, outerRadius, theta1);
    const [xi0, zi0] = framePoint(frame, inner0[0], inner0[1]);
    const [xi1, zi1] = framePoint(frame, inner1[0], inner1[1]);
    const [xb0, zb0] = framePoint(frame, riserBase0[0], riserBase0[1]);
    const [xb1, zb1] = framePoint(frame, riserBase1[0], riserBase1[1]);
    const [xo0, zo0] = framePoint(frame, outer0[0], outer0[1]);
    const [xo1, zo1] = framePoint(frame, outer1[0], outer1[1]);
    const y0 = engineeredTierY(frame, heightAt, theta0, row, innerRadius, outerRadius, lift);
    const y1 = engineeredTierY(frame, heightAt, theta1, row, innerRadius, outerRadius, lift);
    const pi0: Point3 = [xi0, y0, zi0];
    const pi1: Point3 = [xi1, y1, zi1];
    const po1: Point3 = [xo1, y1, zo1];
    const po0: Point3 = [xo0, y0, zo0];
    const aisle = AISLE_SEGMENT_INDICES.has(segment);
    pushSurfaceQuad(sink, pi0, pi1, po1, po0, aisle ? MCINTIRE_AISLE_STONE : MCINTIRE_STEP_TREAD, treadTint(row, segment));

    /* A slight stone-riser backset is intentional. A perfectly vertical riser is
       edge-on and backface-culled from the uphill arrival, causing the separate
       treads to merge into one graphic ring. The shallow weathered bevel remains
       a riser (not a ramp) while staying legible from both sides at walking scale. */
    const rib0: Point3 = [xb0, y0 - MCINTIRE_STEP_RISER_HEIGHT_METERS, zb0];
    const rib1: Point3 = [xb1, y1 - MCINTIRE_STEP_RISER_HEIGHT_METERS, zb1];
    const radial = radialWorld(frame, (theta0 + theta1) / 2);
    const riserNormal: Point3 = [-radial[0] * 0.22, 0.975, -radial[1] * 0.22];

    if (ARRIVAL_NOSING_SEGMENT_INDICES.has(segment)) {
      /* Split the arrival-face riser into a continuous lower bevel and a short,
         shallower stone nose. The pieces share exact vertices and terminate at the
         tread edge, so the nosing is construction geometry rather than a floating
         overlay strip. */
      const nosingBaseRadius = innerRadius - 0.035;
      const nosingUv0 = radialUV(frame, nosingBaseRadius, theta0);
      const nosingUv1 = radialUV(frame, nosingBaseRadius, theta1);
      const [xn0, zn0] = framePoint(frame, nosingUv0[0], nosingUv0[1]);
      const [xn1, zn1] = framePoint(frame, nosingUv1[0], nosingUv1[1]);
      const noseDrop = MCINTIRE_STEP_NOSING_LIFT_METERS;
      const rn0: Point3 = [xn0, y0 - noseDrop, zn0];
      const rn1: Point3 = [xn1, y1 - noseDrop, zn1];
      pushQuadHex(
        sink,
        rib0,
        rib1,
        rn1,
        rn0,
        riserNormal,
        MCINTIRE_STEP_RISER,
        riserTint(row, segment),
      );
      pushQuadHex(
        sink,
        rn0,
        rn1,
        pi1,
        pi0,
        [-radial[0] * 0.58, 1.0, -radial[1] * 0.58],
        MCINTIRE_STEP_RISER,
        riserTint(row, segment) + 0.018,
      );
    } else {
      pushQuadHex(
        sink,
        rib0,
        rib1,
        pi1,
        pi0,
        riserNormal,
        MCINTIRE_STEP_RISER,
        riserTint(row, segment),
      );
    }
  }
}

function cheekPoint(
  centerX: number,
  centerZ: number,
  radial: readonly [number, number],
  tangent: readonly [number, number],
  radialOffset: number,
  tangentOffset: number,
  y: number,
): Point3 {
  return [
    centerX + radial[0] * radialOffset + tangent[0] * tangentOffset,
    y,
    centerZ + radial[1] * radialOffset + tangent[1] * tangentOffset,
  ];
}

/** Short low stone cheek fragment occupying one seating tier beside a radial aisle.
 * The inner end is intentionally omitted because it disappears into the next step;
 * this keeps the fragment solid from walking views without paying for hidden faces. */
function pushRadialCheekFragment(
  sink: GeometrySink,
  frame: BowlFrame,
  heightAt: (x: number, z: number) => number,
  theta: number,
  radius: number,
  row: number,
): void {
  const [u, v] = radialUV(frame, radius, theta);
  const [centerX, centerZ] = framePoint(frame, u, v);
  const radial = radialWorld(frame, theta);
  const tangent = tangentWorld(frame, theta);
  const length = 1.55;
  const thickness = 0.3;
  const halfLength = length / 2;
  const halfThickness = thickness / 2;
  const rowInner = SEATING_INNER_RADIUS + row * SEATING_TIER_DEPTH;
  const rowOuter = SEATING_INNER_RADIUS + (row + 1) * SEATING_TIER_DEPTH;
  const treadY = engineeredTierY(frame, heightAt, theta, row, rowInner, rowOuter, SURFACE_LIFT);
  const y0 = treadY - 0.012;
  const y1 = y0 + 0.37;
  const point = (radialOffset: number, tangentOffset: number, y: number): Point3 => cheekPoint(
    centerX,
    centerZ,
    radial,
    tangent,
    radialOffset,
    tangentOffset,
    y,
  );
  const ibnl = point(-halfLength, -halfThickness, y0);
  const ibpl = point(-halfLength, halfThickness, y0);
  const obnl = point(halfLength, -halfThickness, y0);
  const obpl = point(halfLength, halfThickness, y0);
  const ibn = point(-halfLength, -halfThickness, y1);
  const ibp = point(-halfLength, halfThickness, y1);
  const obn = point(halfLength, -halfThickness, y1);
  const obp = point(halfLength, halfThickness, y1);
  pushQuadHex(sink, ibn, ibp, obp, obn, [0, 1, 0], MCINTIRE_CHEEK_STONE, 1.02);
  pushQuadHex(sink, ibnl, obnl, obn, ibn, [-tangent[0] * 0.82, 0.42, -tangent[1] * 0.82], MCINTIRE_CHEEK_STONE, 0.95);
  pushQuadHex(sink, obpl, ibpl, ibp, obp, [tangent[0] * 0.82, 0.42, tangent[1] * 0.82], MCINTIRE_CHEEK_STONE, 0.98);
  pushQuadHex(sink, obnl, obpl, obp, obn, [radial[0] * 0.82, 0.42, radial[1] * 0.82], MCINTIRE_CHEEK_STONE, 0.98);
}

/** Low curved retaining face at the outer rim of the engineered stepped bowl.
 * Its top follows the final seating tier while its bottom keys into the sampled
 * terrain, avoiding a floating unthicknessed edge where the constructed bowl
 * rises above the shallow natural depression. */
function pushOuterRetainingArc(
  sink: GeometrySink,
  frame: BowlFrame,
  heightAt: (x: number, z: number) => number,
): void {
  const topRow = MCINTIRE_SEATING_TIER_COUNT - 1;
  for (let segment = 0; segment < OUTER_RETAINING_SEGMENTS; segment += 1) {
    const theta0 = -ARC_HALF_ANGLE + ((segment / OUTER_RETAINING_SEGMENTS) * ARC_HALF_ANGLE * 2);
    const theta1 = -ARC_HALF_ANGLE + (((segment + 1) / OUTER_RETAINING_SEGMENTS) * ARC_HALF_ANGLE * 2);
    const capTheta = (theta: number): number => 0.026 + Math.sin(theta * 4.3) * 0.02 + Math.sin(theta * 7.1) * 0.011;
    const courseFraction = (theta: number): number => 0.24 + Math.sin(theta * 2.7 + 0.4) * 0.04;
    const topRadius = SEATING_OUTER_RADIUS + 0.16;
    const courseRadius = SEATING_OUTER_RADIUS + 0.72;
    const bottomRadius = SEATING_OUTER_RADIUS + 1.05;
    const outer0 = radialUV(frame, topRadius, theta0);
    const outer1 = radialUV(frame, topRadius, theta1);
    const courseUv0 = radialUV(frame, courseRadius, theta0);
    const courseUv1 = radialUV(frame, courseRadius, theta1);
    const bottomUv0 = radialUV(frame, bottomRadius, theta0);
    const bottomUv1 = radialUV(frame, bottomRadius, theta1);
    const [x0, z0] = framePoint(frame, outer0[0], outer0[1]);
    const [x1, z1] = framePoint(frame, outer1[0], outer1[1]);
    const [xc0, zc0] = framePoint(frame, courseUv0[0], courseUv0[1]);
    const [xc1, zc1] = framePoint(frame, courseUv1[0], courseUv1[1]);
    const [xb0, zb0] = framePoint(frame, bottomUv0[0], bottomUv0[1]);
    const [xb1, zb1] = framePoint(frame, bottomUv1[0], bottomUv1[1]);
    const rowInner = SEATING_INNER_RADIUS + topRow * SEATING_TIER_DEPTH;
    const top0 = engineeredTierY(frame, heightAt, theta0, topRow, rowInner, SEATING_OUTER_RADIUS, SURFACE_LIFT) + capTheta(theta0);
    const top1 = engineeredTierY(frame, heightAt, theta1, topRow, rowInner, SEATING_OUTER_RADIUS, SURFACE_LIFT) + capTheta(theta1);
    const bottom0 = Math.min(heightAt(xb0, zb0) - 0.06, top0 - 0.06);
    const bottom1 = Math.min(heightAt(xb1, zb1) - 0.06, top1 - 0.06);
    const mid0 = bottom0 + (top0 - bottom0) * courseFraction(theta0);
    const mid1 = bottom1 + (top1 - bottom1) * courseFraction(theta1);
    /* Two continuous battered courses replace the former vertical silhouette. The
       upper course is more strongly sloped so it catches daylight like a stone cap;
       the lower course remains a restrained shadowed base keyed into grade. Height/course variation is a continuous
       function of theta, so adjacent segments share exact vertices and cannot
       z-fight or open seams. */
    pushSurfaceQuad(
      sink,
      [xb0, bottom0, zb0],
      [xb1, bottom1, zb1],
      [xc1, mid1, zc1],
      [xc0, mid0, zc0],
      MCINTIRE_OUTER_STONE,
      1.0 + Math.sin(segment * 1.91) * 0.045,
    );
    pushSurfaceQuad(
      sink,
      [xc0, mid0, zc0],
      [xc1, mid1, zc1],
      [x1, top1, z1],
      [x0, top0, z0],
      MCINTIRE_OUTER_STONE,
      1.1 + Math.sin(segment * 1.37 + 0.6) * 0.045,
    );
  }
}

const AISLE_SEGMENT_INDICES = new Set([2, 7, 12]);
const ARRIVAL_NOSING_SEGMENT_INDICES = new Set([6, 7, 8]);

function treadTint(row: number, segment: number): number {
  const weathering = 0.975 + Math.sin(row * 2.13 + segment * 1.71) * 0.058;
  return weathering + (AISLE_SEGMENT_INDICES.has(segment) ? 0.04 : 0);
}

function riserTint(row: number, segment: number): number {
  return 0.94 + Math.sin(row * 1.47 + segment * 2.31) * 0.072 + (AISLE_SEGMENT_INDICES.has(segment) ? 0.024 : 0);
}

function addBowl(
  solid: GeometrySink,
  frame: BowlFrame,
  heightAt: (x: number, z: number) => number,
): void {
  pushArcBand(
    solid,
    frame,
    heightAt,
    INNER_WALK_INNER_RADIUS,
    SEATING_INNER_RADIUS,
    INNER_WALK_SEGMENTS,
    SURFACE_LIFT,
    PATH,
    (segment) => 0.985 + Math.sin(segment * 1.37) * 0.008,
  );
  for (let row = 0; row < MCINTIRE_SEATING_TIER_COUNT; row += 1) {
    const inner = SEATING_INNER_RADIUS + row * SEATING_TIER_DEPTH;
    const outer = SEATING_INNER_RADIUS + (row + 1) * SEATING_TIER_DEPTH;
    const lift = SURFACE_LIFT;
    pushSteppedTier(
      solid,
      frame,
      heightAt,
      inner,
      outer,
      ARC_SEGMENTS,
      lift,
      row,
    );
  }
  pushOuterRetainingArc(solid, frame, heightAt);

  for (const [segmentIndex, width, row] of [[7, 3.15, 3], [2, 1.85, 4], [12, 1.85, 2]] as const) {
    const theta = -ARC_HALF_ANGLE + (((segmentIndex + 0.5) / ARC_SEGMENTS) * ARC_HALF_ANGLE * 2);
    const radius = SEATING_INNER_RADIUS + (row + 0.52) * SEATING_TIER_DEPTH;
    for (const side of [-1, 1] as const) {
      const edgeTheta = theta + side * (width * 0.5) / radius;
      pushRadialCheekFragment(solid, frame, heightAt, edgeTheta, radius, row);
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
    continuousCurvedStoneStepBowl: true,
    alternatingGrassSeatingStripes: false,
    seatingTiers: MCINTIRE_SEATING_TIER_COUNT,
    seatingArcSegments: ARC_SEGMENTS,
    stoneStepRisers: MCINTIRE_SEATING_TIER_COUNT,
    engineeredStepRiserHeightMeters: MCINTIRE_STEP_RISER_HEIGHT_METERS,
    engineeredStepRiserRunMeters: MCINTIRE_STEP_RISER_RUN_METERS,
    arrivalStepNosingLiftMeters: MCINTIRE_STEP_NOSING_LIFT_METERS,
    arrivalStepNosingSegments: 3,
    treadStructureClearanceMeters: TREAD_STRUCTURE_CLEARANCE,
    outerBowlRetainingArc: true,
    outerBowlBatteredRetainingArc: true,
    stoneCheekBalustradeFragments: MCINTIRE_CHEEK_FRAGMENT_COUNT,
    radialAccessAisles: 3,
    outerLawnBeyondBowl: true,
    stageFloorWidthMeters: MCINTIRE_STAGE_WIDTH_METERS,
    stageFloorDepthMeters: MCINTIRE_STAGE_DEPTH_METERS,
    stageWings: 2,
    backstageSkene: true,
    innerArcGravelWalkwayWidthMeters: INNER_WALK_WIDTH_METERS,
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
    "https://commons.wikimedia.org/wiki/File:University_of_Virginia_Amphitheater.jpg",
    "https://readthehook.net/67831/greek-revival-uvas-amphitheatre-gets-historic-touch",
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
        construction: "continuous curved weathered concrete/stone treads with engineered seating-row risers in weathered stone keyed to an inner bowl datum, shallow non-coplanar step nosings, a battered outer terrain-retained curved rim, radial access aisles, and restrained stone cheek fragments",
        riserHeightMeters: MCINTIRE_STEP_RISER_HEIGHT_METERS,
        riserRunMeters: MCINTIRE_STEP_RISER_RUN_METERS,
        arrivalNosingLiftMeters: MCINTIRE_STEP_NOSING_LIFT_METERS,
        cheekFragmentCount: MCINTIRE_CHEEK_FRAGMENT_COUNT,
        evidenceClassification: "continuous stone-step material and gravel inner arc are reference evidence; exact tier radii, riser height/run, nosing placement, aisle widths, weathering tint, battered rim profile, and fragment placement are interpretive inference",
      },
      interpretation: "Existing-condition reconstruction: OSM skene/wing footprint plus public event dimensions and photo-reference stone-step construction; tier radii, riser height, and cheek fragment positions are interpretive, not surveyed.",
    },
  });
}
