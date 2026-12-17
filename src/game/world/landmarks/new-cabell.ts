import earcut from "earcut";
import type * as THREE from "three";
import type { Vec2, WorldBuilding, WorldLine } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  COLUMN_WHITE,
  GLASS,
  NEW_CABELL_COURTYARD_PLANT_DORMANT,
  NEW_CABELL_COURTYARD_PLANT_HIGH,
  NEW_CABELL_COURTYARD_PLANT_LOW,
  NEW_CABELL_COURTYARD_PLANT_MID,
  ROOF_DARK,
  ROOF_SLATE,
  STONE,
  TRIM_WHITE,
} from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { colorRGB, createSink, pushQuad, pushTri } from "../../render/merge";
import { pushExtrudedWalls, pushHipRoof, pushPolygonCap, pushPolygonCapTo } from "../extrude";
import { ensureCCW, majorAxis, simplifyRing } from "../geo";
import { measureTerrainPad, NEW_CABELL_CURVED_WALKWAY_PROFILE, NEW_CABELL_NORTH_CONNECTOR_PROFILE, type TerrainSampler } from "../terrain-sampler";
import { measureStairLine, type MeasuredStairRun } from "../steps";
import type { MeasuredStairFlight, MeasuredStairSupportCell } from "../measured-stair-partition";
import { pushBeamBetween } from "./classical";
import { newCabellBluestoneVertexColor } from "../ribbons";
import {
  createNewCabellTerminationProfile,
  NEWCABELL_WALLTOP_CONTRACT_NAVD88_TO_PRE_PAD_LOCAL_Y,
  newCabellOuterOriginElevationMeters,
  pushNewCabellMeasuredRoofscape,
  type NewCabellWallTopProfile,
} from "../newcabell-measured-roof";
import {
  NEW_CABELL_COURT_EDGE_CAP_CROWN_INSET_METERS,
  NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS,
  NEW_CABELL_COURT_EDGE_EMBED_METERS,
  NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS,
  NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS,
  NEW_CABELL_COURT_EDGE_WIDTH_METERS,
  NEW_CABELL_COURT_EDGE_GRAVEL_STRIP_WIDTH_METERS,
  NEW_CABELL_COURT_EDGE_GRAVEL_SURFACE_LIFT_METERS,
  NEW_CABELL_COURT_EDGE_CAP_JOINT_NORMAL_OFFSET_METERS,
  NEW_CABELL_COURT_EDGE_CAP_JOINT_WIDTH_METERS,
  NEW_CABELL_COURT_EDGE_SUPPORT_POST_FACE_OFFSET_METERS,
  NEW_CABELL_COURT_EDGE_SUPPORT_POST_WIDTH_METERS,
  newCabellCourtEdgeBaseY,
  newCabellCourtEdgeCapJointLayout,
  newCabellCourtEdgeFrames,
  newCabellCourtEdgeSupportLayout,
} from "../new-cabell-court-edge";
import {
  CURVED_BLUESTONE_COURSE_WIDTH_METERS,
  CURVED_BLUESTONE_JOINT_WIDTH_METERS,
  CURVED_BLUESTONE_UNIT_LENGTH_METERS,
  NEW_CABELL_BENCH_GRAVEL_METADATA_RED,
  NEW_CABELL_BENCH_SUPPORT_METADATA_RED,
  NEW_CABELL_BENCH_UNDERSIDE_METADATA_RED,
} from "../../render/materials";
import {
  MEMGYM_GLASS,
  ROOF_MEMBRANE,
  WINDOW_DARK,
  clamp,
  collectFacadeEdges,
  facadePoint3,
  finishLandmark,
  localRing,
  pushBoxFrame,
  pushOrientedPediment,
  pushOrientedSteps,
  pushPanel,
  type FacadeFrame,
} from "./central-academic";

const LIDAR_EAVE_HEIGHT = 18.52;
const LIDAR_ROOF_Q80_HEIGHT = 23.79;
const LIDAR_PEAK_HEIGHT = 27.1;
const FLOOR_COUNT = 6;
const FLOOR_PITCH = 2.86;
const FIRST_WINDOW_CENTER = 2.05;
const BAY_PITCH = 3.2;
const WINDOW_WIDTH = 1.08;
const WINDOW_HEIGHT = 1.52;

interface PlanFrame {
  ux: number;
  uz: number;
  vx: number;
  vz: number;
  centerX: number;
  centerZ: number;
  minU: number;
  maxU: number;
  minV: number;
  maxV: number;
}

interface UvSegment {
  index: number;
  orientation: "horizontal" | "vertical";
  u: number;
  v: number;
  plane: number;
  start: number;
  end: number;
  length: number;
  outward: number;
}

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

function derivePlanFrame(ring: readonly Vec2[]): PlanFrame {
  const axis = majorAxis(ring);
  let ux = axis.dirX;
  let uz = axis.dirZ;
  if (ux < 0 || (Math.abs(ux) < 1e-7 && uz < 0)) {
    ux = -ux;
    uz = -uz;
  }
  const vx = -uz;
  const vz = ux;
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [x, z] of ring) {
    const rx = x - axis.center[0];
    const rz = z - axis.center[1];
    const u = rx * ux + rz * uz;
    const v = rx * vx + rz * vz;
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  return { ux, uz, vx, vz, centerX: axis.center[0], centerZ: axis.center[1], minU, maxU, minV, maxV };
}

function uvPoint(plan: PlanFrame, x: number, z: number): [number, number] {
  const rx = x - plan.centerX;
  const rz = z - plan.centerZ;
  return [rx * plan.ux + rz * plan.uz, rx * plan.vx + rz * plan.vz];
}

function xzPoint(plan: PlanFrame, u: number, v: number): Vec2 {
  return [
    plan.centerX + u * plan.ux + v * plan.vx,
    plan.centerZ + u * plan.uz + v * plan.vz,
  ];
}

function uvRect(plan: PlanFrame, u0: number, v0: number, u1: number, v1: number): Vec2[] {
  return [
    xzPoint(plan, u0, v0),
    xzPoint(plan, u1, v0),
    xzPoint(plan, u1, v1),
    xzPoint(plan, u0, v1),
  ];
}

function centeredUvRect(plan: PlanFrame, u: number, v: number, width: number, depth: number): Vec2[] {
  return uvRect(plan, u - width / 2, v - depth / 2, u + width / 2, v + depth / 2);
}

function classifySegments(ring: readonly Vec2[], plan: PlanFrame): UvSegment[] {
  const segments: UvSegment[] = [];
  for (const edge of collectFacadeEdges(ring)) {
    const [u, v] = uvPoint(plan, edge.x, edge.z);
    const tu = edge.tx * plan.ux + edge.tz * plan.uz;
    const tv = edge.tx * plan.vx + edge.tz * plan.vz;
    const nu = edge.nx * plan.ux + edge.nz * plan.uz;
    const nv = edge.nx * plan.vx + edge.nz * plan.vz;
    if (Math.abs(tu) >= Math.abs(tv) && Math.abs(nv) > 0.72) {
      const outward = nv >= 0 ? 1 : -1;
      segments.push({
        index: edge.index,
        orientation: "horizontal",
        u,
        v,
        plane: v,
        start: u - edge.length / 2,
        end: u + edge.length / 2,
        length: edge.length,
        outward,
      });
    } else if (Math.abs(tv) > Math.abs(tu) && Math.abs(nu) > 0.72) {
      const outward = nu >= 0 ? 1 : -1;
      segments.push({
        index: edge.index,
        orientation: "vertical",
        u,
        v,
        plane: u,
        start: v - edge.length / 2,
        end: v + edge.length / 2,
        length: edge.length,
        outward,
      });
    }
  }
  return segments;
}

function mergeCoplanarSegments(segments: readonly UvSegment[]): UvSegment[] {
  const sorted = [...segments].sort((a, b) => a.orientation.localeCompare(b.orientation) || a.outward - b.outward || a.start - b.start || a.plane - b.plane);
  const merged: UvSegment[] = [];
  for (const segment of sorted) {
    const last = merged[merged.length - 1];
    if (
      last &&
      last.orientation === segment.orientation &&
      last.outward === segment.outward &&
      Math.abs(last.plane - segment.plane) < 0.34 &&
      segment.start <= last.end + 1.2
    ) {
      const end = Math.max(last.end, segment.end);
      const start = Math.min(last.start, segment.start);
      const length = end - start;
      const total = last.length + segment.length;
      last.plane = (last.plane * last.length + segment.plane * segment.length) / total;
      last.start = start;
      last.end = end;
      last.length = length;
      last.u = (start + end) / 2;
      last.v = last.orientation === "horizontal" ? last.plane : (last.v * last.length + segment.v * segment.length) / total;
    } else {
      merged.push({ ...segment });
    }
  }
  return merged;
}

function frameForSegment(plan: PlanFrame, segment: UvSegment): FacadeFrame {
  const center = (segment.start + segment.end) / 2;
  const length = segment.end - segment.start;
  if (segment.orientation === "horizontal") {
    const [x, z] = xzPoint(plan, center, segment.plane);
    return {
      index: segment.index,
      x,
      z,
      tx: plan.ux,
      tz: plan.uz,
      nx: plan.vx * segment.outward,
      nz: plan.vz * segment.outward,
      length,
    };
  }
  const [x, z] = xzPoint(plan, segment.plane, center);
  return {
    index: segment.index,
    x,
    z,
    tx: plan.vx,
    tz: plan.vz,
    nx: plan.ux * segment.outward,
    nz: plan.uz * segment.outward,
    length,
  };
}

function horizontalFrame(plan: PlanFrame, u: number, v: number, length: number, outward: number, index = 0): FacadeFrame {
  const [x, z] = xzPoint(plan, u, v);
  return {
    index,
    x,
    z,
    tx: plan.ux,
    tz: plan.uz,
    nx: plan.vx * outward,
    nz: plan.vz * outward,
    length,
  };
}

function pushOrientedQuad(
  solid: ReturnType<typeof createSink>,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
  d: readonly [number, number, number],
  normal: readonly [number, number, number],
  hex: number,
  tint = 1,
): void {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acy = c[1] - a[1];
  const acz = c[2] - a[2];
  const crossX = aby * acz - abz * acy;
  const crossY = abz * acx - abx * acz;
  const crossZ = abx * acy - aby * acx;
  const flip = crossX * normal[0] + crossY * normal[1] + crossZ * normal[2] < 0;
  const [r, g, bhex] = colorRGB(hex);
  if (flip) {
    pushQuad(
      solid,
      a[0], a[1], a[2],
      d[0], d[1], d[2],
      c[0], c[1], c[2],
      b[0], b[1], b[2],
      normal[0], normal[1], normal[2],
      r * tint,
      g * tint,
      bhex * tint,
    );
  } else {
    pushQuad(
      solid,
      a[0], a[1], a[2],
      b[0], b[1], b[2],
      c[0], c[1], c[2],
      d[0], d[1], d[2],
      normal[0], normal[1], normal[2],
      r * tint,
      g * tint,
      bhex * tint,
    );
  }
}

/** Exact-owner metadata carrier for existing concealed-bench-light recipient
 * triangles. It reuses `newCabellBluestoneVertexColor` so green/blue are the
 * same curved-walkway chainage/lateral metres as the hardscape ribbon; only the
 * negative-red ownership key differs. No parallel lighting coordinate system is
 * introduced. */
function newCabellBenchLightVertexColor(metadataRed: number, x: number, z: number): readonly [number, number, number] {
  const [, chainage, lateral] = newCabellBluestoneVertexColor(x, z);
  return [metadataRed, chainage, lateral];
}

function pushPerVertexColorTri(
  solid: ReturnType<typeof createSink>,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
  normal: readonly [number, number, number],
  colorA: readonly [number, number, number],
  colorB: readonly [number, number, number],
  colorC: readonly [number, number, number],
): void {
  // Same positions/normals/winding/triangle count as pushTri, but with exact
  // per-corner metadata colors. This direct local sink append is intentional:
  // merge.ts remains untouched because uniform-color pushTri/pushQuad cannot
  // represent the curved-walkway coordinate interpolation.
  solid.positions.push(
    a[0], a[1], a[2],
    b[0], b[1], b[2],
    c[0], c[1], c[2],
  );
  solid.normals.push(
    normal[0], normal[1], normal[2],
    normal[0], normal[1], normal[2],
    normal[0], normal[1], normal[2],
  );
  solid.colors.push(
    colorA[0], colorA[1], colorA[2],
    colorB[0], colorB[1], colorB[2],
    colorC[0], colorC[1], colorC[2],
  );
  solid.triangleCount += 1;
}

/** Local exact-owner replacement for the uniform-color oriented quads used by
 * the bench recipients. It reproduces `pushOrientedQuad`/`pushQuad` winding
 * exactly while assigning curved-walkway metadata independently per corner.
 * Geometry positions, normals, orientation, triangle count, collision, support,
 * cap, and end-embed behavior are unchanged because only color channels differ. */
function pushNewCabellBenchLightQuad(
  solid: ReturnType<typeof createSink>,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
  d: readonly [number, number, number],
  normal: readonly [number, number, number],
  metadataRed: number,
  localOriginX: number,
  localOriginZ: number,
): void {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acy = c[1] - a[1];
  const acz = c[2] - a[2];
  const crossX = aby * acz - abz * acy;
  const crossY = abz * acx - abx * acz;
  const crossZ = abx * acy - aby * acx;
  const flip = crossX * normal[0] + crossY * normal[1] + crossZ * normal[2] < 0;
  const colorA = newCabellBenchLightVertexColor(metadataRed, a[0] + localOriginX, a[2] + localOriginZ);
  const colorB = newCabellBenchLightVertexColor(metadataRed, b[0] + localOriginX, b[2] + localOriginZ);
  const colorC = newCabellBenchLightVertexColor(metadataRed, c[0] + localOriginX, c[2] + localOriginZ);
  const colorD = newCabellBenchLightVertexColor(metadataRed, d[0] + localOriginX, d[2] + localOriginZ);
  if (flip) {
    pushPerVertexColorTri(solid, a, d, c, normal, colorA, colorD, colorC);
    pushPerVertexColorTri(solid, a, c, b, normal, colorA, colorC, colorB);
  } else {
    pushPerVertexColorTri(solid, a, b, c, normal, colorA, colorB, colorC);
    pushPerVertexColorTri(solid, a, c, d, normal, colorA, colorC, colorD);
  }
}

function pushVerticalTonePanel(
  solid: ReturnType<typeof createSink>,
  frame: FacadeFrame,
  along: number,
  centerY: number,
  width: number,
  height: number,
  outward: number,
  hex: number,
  bottomTint: number,
  topTint: number,
): void {
  // Same two-triangle cost as pushPanel, but exact vertical corner colors keep
  // large linen blind planes from reading as uniform boards. Because both
  // bottom vertices and both top vertices share a tone, interpolation is purely
  // vertical and independent of the diagonal triangulation.
  const y0 = centerY - height / 2;
  const y1 = centerY + height / 2;
  const a = facadePoint3(frame, along - width / 2, outward, y0);
  const b = facadePoint3(frame, along + width / 2, outward, y0);
  const c = facadePoint3(frame, along + width / 2, outward, y1);
  const d = facadePoint3(frame, along - width / 2, outward, y1);
  const normal: readonly [number, number, number] = [frame.nx, 0, frame.nz];
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acy = c[1] - a[1];
  const acz = c[2] - a[2];
  const crossX = aby * acz - abz * acy;
  const crossY = abz * acx - abx * acz;
  const crossZ = abx * acy - aby * acx;
  const flip = crossX * normal[0] + crossZ * normal[2] < 0;
  const [r, g, bl] = colorRGB(hex);
  const bottom: readonly [number, number, number] = [r * bottomTint, g * bottomTint, bl * bottomTint];
  const top: readonly [number, number, number] = [r * topTint, g * topTint, bl * topTint];
  if (flip) {
    pushPerVertexColorTri(solid, a, d, c, normal, bottom, top, top);
    pushPerVertexColorTri(solid, a, c, b, normal, bottom, top, bottom);
  } else {
    pushPerVertexColorTri(solid, a, b, c, normal, bottom, bottom, top);
    pushPerVertexColorTri(solid, a, c, d, normal, bottom, top, top);
  }
}

function pushOrientedTri(
  solid: ReturnType<typeof createSink>,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
  normal: readonly [number, number, number],
  hex: number,
  tint = 1,
): void {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acy = c[1] - a[1];
  const acz = c[2] - a[2];
  const crossX = aby * acz - abz * acy;
  const crossY = abz * acx - abx * acz;
  const crossZ = abx * acy - aby * acx;
  const flip = crossX * normal[0] + crossY * normal[1] + crossZ * normal[2] < 0;
  const [r, g, bl] = colorRGB(hex);
  if (flip) {
    pushTri(solid, a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2], normal[0], normal[1], normal[2], r * tint, g * tint, bl * tint);
  } else {
    pushTri(solid, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], normal[0], normal[1], normal[2], r * tint, g * tint, bl * tint);
  }
}

function pushFacadeDepthQuad(
  solid: ReturnType<typeof createSink>,
  frame: FacadeFrame,
  along: number,
  y0: number,
  y1: number,
  innerOutward: number,
  outerOutward: number,
  normalSign: number,
  hex: number,
  tint: number,
): void {
  pushOrientedQuad(
    solid,
    facadePoint3(frame, along, innerOutward, y0),
    facadePoint3(frame, along, outerOutward, y0),
    facadePoint3(frame, along, outerOutward, y1),
    facadePoint3(frame, along, innerOutward, y1),
    [frame.tx * normalSign, 0, frame.tz * normalSign],
    hex,
    tint,
  );
}

function pushPunchedWindow(
  solid: ReturnType<typeof createSink>,
  glazing: ReturnType<typeof createSink>,
  frame: FacadeFrame,
  along: number,
  centerY: number,
  walkingScaleReveal: boolean,
  paleCasing = walkingScaleReveal,
  paleCasingMargin = 0.09,
  paleCasingTint = 0.88,
): void {
  // Cost-aware depth redesign: distant repetitive sashes are ordinarily a
  // single dark glass plane. The end-wall evidence is different: pale casings
  // are visible on every floor, so callers can opt into the thin backing card
  // without paying for full depth reveals everywhere. The saved budget is
  // still spent where people walk: ground-floor windows keep true side/head
  // reveal planes, while the courtyard receives physical masonry relief below.
  if (paleCasing) {
    pushPanel(solid, frame, along, centerY, WINDOW_WIDTH + paleCasingMargin * 2, WINDOW_HEIGHT + paleCasingMargin * 2, 0.018, TRIM_WHITE, paleCasingTint);
  }
  pushPanel(glazing, frame, along, centerY, WINDOW_WIDTH, WINDOW_HEIGHT, 0.034, MEMGYM_GLASS, 0.95);
  if (!walkingScaleReveal) return;
  const y0 = centerY - WINDOW_HEIGHT / 2;
  const y1 = centerY + WINDOW_HEIGHT / 2;
  const glassOutward = 0.034;
  const casingOutward = 0.15;
  // A shallow ground-floor casing needs only one alternating side cheek for
  // walking-scale parallax; the front casing and continuous head reveal still
  // encode the recess while avoiding hundreds of nearly hidden rear-side triangles.
  for (const side of [Math.abs(along) % (BAY_PITCH * 2) < BAY_PITCH ? -1 : 1] as const) {
    pushFacadeDepthQuad(
      solid,
      frame,
      along + side * WINDOW_WIDTH / 2,
      y0,
      y1,
      glassOutward,
      casingOutward,
      -side,
      TRIM_WHITE,
      0.68,
    );
  }
  pushOrientedQuad(
    solid,
    facadePoint3(frame, along - WINDOW_WIDTH / 2, glassOutward, y1),
    facadePoint3(frame, along + WINDOW_WIDTH / 2, glassOutward, y1),
    facadePoint3(frame, along + WINDOW_WIDTH / 2, casingOutward, y1),
    facadePoint3(frame, along - WINDOW_WIDTH / 2, casingOutward, y1),
    [0, -1, 0],
    TRIM_WHITE,
    0.62,
  );
}

function pushProjectingBayPier(
  solid: ReturnType<typeof createSink>,
  frame: FacadeFrame,
  along: number,
): void {
  // A shallow full-height brick pier is the outer masonry plane. Only its
  // exposed front and two side faces are emitted; the back, top, and bottom are
  // hidden in the wall/eave/base junctions. That keeps the depth redesign close
  // to triangle-neutral while preserving oblique parallax and shadow.
  const width = 0.28;
  const innerOutward = 0.012;
  const outerOutward = innerOutward + 0.22;
  const y0 = 0.62;
  const y1 = LIDAR_EAVE_HEIGHT - 0.42;
  pushPanel(solid, frame, along, (y0 + y1) / 2, width, y1 - y0, outerOutward, BRICK, 0.96);
  for (const side of [-1, 1]) {
    pushFacadeDepthQuad(
      solid,
      frame,
      along + side * width / 2,
      y0,
      y1,
      innerOutward,
      outerOutward,
      side,
      BRICK,
      side < 0 ? 0.82 : 0.9,
    );
  }
}

function pushContinuousBayRhythm(
  solid: ReturnType<typeof createSink>,
  glazing: ReturnType<typeof createSink>,
  plan: PlanFrame,
  segments: readonly UvSegment[],
  alignOrigin: number,
  skip?: (segment: UvSegment, coordinate: number, floor: number) => boolean,
): RhythmSummary[] {
  const floorCenters = Array.from({ length: FLOOR_COUNT }, (_, floor) => FIRST_WINDOW_CENTER + floor * FLOOR_PITCH);
  const summaries: RhythmSummary[] = [];
  for (const segment of segments) {
    const length = segment.end - segment.start;
    const inset = Math.min(1.12, Math.max(0.48, length * 0.055));
    const usableStart = segment.start + inset;
    const usableEnd = segment.end - inset;
    if (usableEnd - usableStart < WINDOW_WIDTH + 0.4) continue;
    const frame = frameForSegment(plan, segment);
    const centerCoordinate = (segment.start + segment.end) / 2;
    const first = Math.ceil((usableStart - alignOrigin) / BAY_PITCH) * BAY_PITCH + alignOrigin;
    let bays = 0;
    let windows = 0;
    let walkingScaleReveals = 0;
    let lastCoordinate = first;
    for (let coordinate = first; coordinate <= usableEnd + 1e-6; coordinate += BAY_PITCH) {
      bays += 1;
      lastCoordinate = coordinate;
      for (let floor = 0; floor < floorCenters.length; floor += 1) {
        if (skip?.(segment, coordinate, floor)) continue;
        pushPunchedWindow(solid, glazing, frame, coordinate - centerCoordinate, floorCenters[floor]!, floor === 0);
        if (floor === 0) walkingScaleReveals += 1;
        windows += 1;
      }
    }
    let piers = 0;
    if (bays > 0) {
      let pierCandidate = 0;
      for (let boundary = first - BAY_PITCH / 2; boundary <= lastCoordinate + BAY_PITCH / 2 + 1e-6; boundary += BAY_PITCH) {
        // Keep the entrance and short end returns clear. Emit alternate
        // intermediate piers: the rhythm remains legible at walking scale while
        // the courtyard reconstruction preserves the full ground-floor reveal
        // detail inside the fixed landmark triangle budget.
        if (boundary < usableStart + 0.34 || boundary > usableEnd - 0.34) continue;
        if (segment.orientation === "horizontal" && segment.outward > 0 && Math.abs(boundary - alignOrigin) < 4.8) continue;
        if (pierCandidate % 4 !== 3) {
          pushProjectingBayPier(solid, frame, boundary - centerCoordinate);
          piers += 1;
        }
        pierCandidate += 1;
      }
    }
    if (bays > 0 && windows > 0) {
      summaries.push({
        orientation: segment.orientation,
        outward: segment.outward,
        plane: segment.plane,
        start: segment.start,
        end: segment.end,
        bays,
        floors: floorCenters.length,
        windows,
        piers,
        walkingScaleReveals,
      });
    }
  }
  return summaries;
}

function pushBaseAndEaveBands(
  solid: ReturnType<typeof createSink>,
  plan: PlanFrame,
  segments: readonly UvSegment[],
): void {
  for (const segment of segments) {
    const frame = frameForSegment(plan, segment);
    const width = Math.max(1, frame.length - 1.35);
    pushPanel(solid, frame, 0, 0.48, width, 0.82, 0.027, BRICK_DARK, 0.86);
    pushPanel(solid, frame, 0, LIDAR_EAVE_HEIGHT - 0.23, width, 0.16, 0.04, TRIM_WHITE, 0.96);
  }
}

function roofMassRects(plan: PlanFrame): { name: string; ring: Vec2[]; width: number; depth: number }[] {
  const spanU = plan.maxU - plan.minU;
  const spanV = plan.maxV - plan.minV;
  const atU = (fraction: number) => plan.minU + spanU * fraction;
  const atV = (fraction: number) => plan.minV + spanV * fraction;
  const courtyardV = atV(0.596);
  const frontV = atV(0.885);
  const specs = [
    { name: "west-rear-wing", u0: atU(0.008), u1: atU(0.142), v0: atV(0.025), v1: courtyardV },
    { name: "west-front-pavilion", u0: atU(0.012), u1: atU(0.182), v0: courtyardV, v1: atV(0.985) },
    { name: "central-front-range", u0: atU(0.182), u1: atU(0.805), v0: courtyardV, v1: frontV },
    { name: "east-front-pavilion", u0: atU(0.805), u1: atU(0.988), v0: courtyardV, v1: atV(0.995) },
    { name: "east-rear-wing", u0: atU(0.867), u1: atU(0.99), v0: atV(0.012), v1: courtyardV },
  ];
  const inset = 0.32;
  return specs.map((spec) => ({
    name: spec.name,
    ring: uvRect(plan, spec.u0 + inset, spec.v0 + inset, spec.u1 - inset, spec.v1 - inset),
    width: spec.u1 - spec.u0 - inset * 2,
    depth: spec.v1 - spec.v0 - inset * 2,
  })).filter((spec) => spec.width > 2 && spec.depth > 2);
}

function pushMeasuredRoofscape(solid: ReturnType<typeof createSink>, plan: PlanFrame): { count: number; q80Masses: number } {
  const masses = roofMassRects(plan);
  let q80Masses = 0;
  for (const mass of masses) {
    const rise = Math.min(LIDAR_ROOF_Q80_HEIGHT - LIDAR_EAVE_HEIGHT, Math.min(mass.width, mass.depth) * 0.36);
    if (Math.abs(LIDAR_EAVE_HEIGHT + rise - LIDAR_ROOF_Q80_HEIGHT) < 0.08) q80Masses += 1;
    pushHipRoof(solid, mass.ring, LIDAR_EAVE_HEIGHT + 0.025, rise, ROOF_SLATE, ROOF_DARK);
  }
  return { count: masses.length, q80Masses };
}

function pushSouthEntrance(
  solid: ReturnType<typeof createSink>,
  glazing: ReturnType<typeof createSink>,
  frame: FacadeFrame,
): void {
  // Documented south-face hierarchy: a broad terrace stair, one-story columned
  // porch, shallow projecting center bay, and a small pedimented upper center
  // feature beneath the measured eave. The upper pediment is a facade-order
  // marker, not an invented temple front across the whole modernist building.
  for (const along of [-4.35, 4.35]) {
    pushBoxFrame(solid, frame, along, 0.035, 0.42, 0.24, 0.52, 15.28, BRICK_DARK, false);
    pushBoxFrame(solid, frame, along, 0.05, 0.58, 0.3, 15.08, 15.42, TRIM_WHITE);
  }
  pushPanel(solid, frame, 0, 14.98, 10.9, 0.24, 0.065, TRIM_WHITE, 0.96);
  pushOrientedPediment(solid, frame, 0, 9.7, 15.18, 17.18, 0.11, TRIM_WHITE);
  pushPanel(solid, frame, 0, 16.1, 7.9, 1.38, 0.045, BRICK_DARK, 0.82);
  pushPanel(solid, frame, 0, 1.76, 5.35, 3.2, 0.038, WINDOW_DARK, 0.68);
  pushPanel(glazing, frame, -0.86, 1.46, 1.55, 2.5, 0.074, GLASS, 0.72);
  pushPanel(glazing, frame, 0.86, 1.46, 1.55, 2.5, 0.074, GLASS, 0.72);
  pushPanel(glazing, frame, 0, 2.88, 3.55, 0.52, 0.074, GLASS, 0.62);
  for (const along of [-1.72, 0, 1.72]) {
    pushPanel(solid, frame, along, 1.64, 0.09, 2.9, 0.1, TRIM_WHITE, 0.98);
  }
  pushPanel(solid, frame, 0, 3.25, 5.45, 0.16, 0.104, TRIM_WHITE, 0.98);
  for (const along of [-3.05, -1.05, 1.05, 3.05]) {
    pushBoxFrame(solid, frame, along, 0.76, 0.24, 0.24, 0.18, 3.4, COLUMN_WHITE, false);
  }
  pushBoxFrame(solid, frame, 0, 0.05, 8.15, 1.86, 3.34, 3.62, TRIM_WHITE);
  pushBoxFrame(solid, frame, 0, 0.02, 8.45, 2.0, 3.6, 3.78, ROOF_SLATE);
  pushOrientedSteps(solid, frame, 0, 10.8, 4.25, 6, 0.42, STONE);
}

function pushSouthTerrace(
  solid: ReturnType<typeof createSink>,
  glazing: ReturnType<typeof createSink>,
  frame: FacadeFrame,
): void {
  pushPanel(solid, frame, 0, 16.42, 5.15, 2.08, 0.038, WINDOW_DARK, 0.68);
  pushPanel(glazing, frame, 0, 16.33, 4.35, 1.76, 0.073, GLASS, 0.66);
  for (const along of [-1.45, 0, 1.45]) {
    pushPanel(solid, frame, along, 16.34, 0.065, 1.82, 0.096, TRIM_WHITE, 0.96);
  }
  pushPanel(solid, frame, 0, 17.18, 5.45, 0.075, 0.56, TRIM_WHITE, 0.96);
  pushPanel(solid, frame, 0, 16.74, 5.45, 0.055, 0.55, TRIM_WHITE, 0.9);
  for (const along of [-2.55, -1.25, 0, 1.25, 2.55]) {
    pushPanel(solid, frame, along, 16.78, 0.06, 0.84, 0.57, TRIM_WHITE, 0.94);
  }
}

const COURTYARD_STAIR_BLUESTONE = 0xc3cfcc;
const COURTYARD_GALVANIZED_STEEL = 0x9aa5a4;
const COURTYARD_MESH_FILL = 0x3f4b4b;
const COURTYARD_STAIR_EDGE = 0xc9c1ae;
// Direct Siteworks/Streetview walkway pixels are nearly neutral even in mixed
// evening light; the former tan cast color was far too warm. Keep a slight
// warm-gray bias so sunlit mineral response rather than blue paint owns the
// finish, while the neutral-mineral shader lane supplies aggregate and pores.
export const NEW_CABELL_COURT_CONCRETE = 0xd8d2c7;
const COURTYARD_CONCRETE = NEW_CABELL_COURT_CONCRETE;
export const NEW_CABELL_COURT_JOINT = 0xb9b5ab;
const COURTYARD_STONE_CAP = 0xc4cfcd;
export const NEW_CABELL_COURT_CAP_STONE_HEX = COURTYARD_STONE_CAP;
export const NEW_CABELL_COURT_CAP_JOINT_TINT = 0.42;
const COURTYARD_STONE_FACE = 0xaaaead;
const COURTYARD_STONE_RECESSED_BASE = 0x343a3b;
const COURTYARD_PLANT_LOW = NEW_CABELL_COURTYARD_PLANT_LOW;
const COURTYARD_PLANT_MID = NEW_CABELL_COURTYARD_PLANT_MID;
const COURTYARD_PLANT_HIGH = NEW_CABELL_COURTYARD_PLANT_HIGH;
const COURTYARD_PLANT_DORMANT = NEW_CABELL_COURTYARD_PLANT_DORMANT;
const COURTYARD_MULCH = 0x765033;

// NCSEAT1: the curved court edge is a seat-height soapstone bench wall. All
// chain/lateral/cross-section dimensions are owned by the shared deterministic
// court-edge module so collision and rendering agree exactly; the bench-wall
// dimensions are bounded inference (documented inside the module), not
// surveyed measurements. Width retains the existing 0.32 m owner dimension.
const NEW_CABELL_STONE_EDGE_WIDTH = NEW_CABELL_COURT_EDGE_WIDTH_METERS;
const NEW_CABELL_STONE_EDGE_HEIGHT = NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS;
const NEW_CABELL_STONE_EDGE_EMBED = NEW_CABELL_COURT_EDGE_EMBED_METERS;

// The court walking finish uses exactly the same thin mineral thickness above
// authoritative terrain as the measured New Cabell footways. Bluestone unit
// joints are shader-owned inside the continuous surface metadata; there are no
// sparse cast-control joint strips and no raised/coplanar joint overlays.
export const NEW_CABELL_COURT_SURFACE_LIFT = 0.028;
// Visual closed bluestone joint width/recess response. The dimensions are
// bounded inference from the unit-paving evidence, not measured construction.
export const NEW_CABELL_COURT_JOINT_WIDTH = 0.010;
export const NEW_CABELL_COURT_JOINT_RECESS = 0.0032;
export const NEW_CABELL_COURT_JOINT_U_STATIONS: readonly number[] = Object.freeze([]);
export const NEW_CABELL_COURT_JOINT_V_STATIONS: readonly number[] = Object.freeze([]);
const NEW_CABELL_COURT_CONFORMANCE_TOLERANCE = 0.06;

// Inferred court finish boundary. It is inside the U-shaped enclosing facades
// and stops before the east stair's measured rising connector. The outline is
// simplified only enough to remove nearly collinear vertices; it remains the
// same coherent lower-court hardscape ground plane rather than natural grade.
const NEW_CABELL_COURT_SURFACE_POLYGON: readonly Vec2[] = Object.freeze([
  [-159.2, 315.9],
  [-154.5, 318.3],
  [-149.5, 321.7],
  [-144.0, 325.7],
  [-138.5, 328.0],
  [-131.5, 328.7],
  [-123.0, 327.5],
  [-119.5, 332.4],
  [-121.5, 335.2],
  [-128.5, 338.6],
  [-137.0, 339.4],
  [-143.0, 337.2],
  [-148.3, 335.2],
  [-154.0, 333.8],
  [-160.0, 331.3],
  [-161.5, 323.5],
] as Vec2[]);

export function newCabellCourtSurfacePolygon(): Vec2[] {
  return NEW_CABELL_COURT_SURFACE_POLYGON.map(([x, z]) => [x, z] as Vec2);
}

interface CourtyardPathFrame {
  readonly x: number;
  readonly z: number;
  readonly y: number;
  readonly dx: number;
  readonly dz: number;
  readonly nx: number;
  readonly nz: number;
}

function sampleCourtyardPathFrames(startFraction: number, endFraction: number, count: number): CourtyardPathFrame[] {
  const points = NEW_CABELL_CURVED_WALKWAY_PROFILE;
  const lengths: number[] = [];
  let total = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const length = Math.hypot(points[index + 1]!.x - points[index]!.x, points[index + 1]!.z - points[index]!.z);
    lengths.push(length);
    total += length;
  }
  const sampleAt = (fraction: number): CourtyardPathFrame => {
    let remaining = fraction * total;
    for (let index = 0; index < lengths.length; index += 1) {
      const length = Math.max(1e-7, lengths[index]!);
      if (remaining <= length || index === lengths.length - 1) {
        const a = points[index]!;
        const b = points[index + 1]!;
        const t = clamp(remaining / length, 0, 1);
        const dx = (b.x - a.x) / length;
        const dz = (b.z - a.z) / length;
        return {
          x: a.x + (b.x - a.x) * t,
          z: a.z + (b.z - a.z) * t,
          y: a.elevation + (b.elevation - a.elevation) * t,
          dx,
          dz,
          nx: dz,
          nz: -dx,
        };
      }
      remaining -= length;
    }
    const last = points[points.length - 1]!;
    return { x: last.x, z: last.z, y: last.elevation, dx: 1, dz: 0, nx: 0, nz: -1 };
  };
  return Array.from({ length: count }, (_, index) => sampleAt(startFraction + (endFraction - startFraction) * (index / Math.max(1, count - 1))));
}

function sliceCourtyardFrames(frames: readonly CourtyardPathFrame[], startIndex: number, endIndex: number): CourtyardPathFrame[] {
  return frames.slice(startIndex, endIndex + 1);
}

export interface NewCabellPlantingBedSpec {
  readonly id: "north" | "south-west" | "south-east";
  readonly startFraction: number;
  readonly endFraction: number;
  readonly lateralCenterMeters: number;
  readonly widthMeters: number;
  readonly heightScale: number;
  readonly maxStationSpacingMeters: number;
}

// Heterogeneous near-walk planting ownership is bounded inference from the
// recovered courtyard plan and photographs, not measured survey. The evidence
// proves a mature continuous mass beside the curved bench/stone edge and
// sparser young facade-side planting over exposed mulch, interrupted on the
// south side at the central access.
// These rounded constant-width envelopes reserve the mineral/bench corridor
// out to about ±2.35 m from the measured walkway centerline; they do not claim
// the chainage-varying architectural outer bed boundaries. The north bed keeps
// its conservative western start because end-connector registration remains
// unresolved, and extends only to fraction 0.78 as the bounded first increment.
// Stations remain chainage/vertex adaptive rather than every-other-frame
// slices: measured walkway vertices are explicit arris stations, and nonlinear
// terrain spans refine only enough for the bed surface to track grade.
export const NEW_CABELL_PLANTING_BED_MULCH_LIFT_METERS = 0.11;

export const NEW_CABELL_PLANTING_BED_SPECS: readonly NewCabellPlantingBedSpec[] = Object.freeze([
  { id: "north", startFraction: 0.04 + 0.82 / 14, endFraction: 0.78, lateralCenterMeters: 3.65, widthMeters: 2.6, heightScale: 1.05, maxStationSpacingMeters: 99 },
  { id: "south-west", startFraction: 0.04 + 0.82 * 2 / 14, endFraction: 0.04 + 0.82 * 8 / 14, lateralCenterMeters: -3.55, widthMeters: 2.4, heightScale: 0.9, maxStationSpacingMeters: 99 },
  { id: "south-east", startFraction: 0.04 + 0.82 * 9 / 14, endFraction: 0.04 + 0.82, lateralCenterMeters: -3.55, widthMeters: 2.4, heightScale: 0.78, maxStationSpacingMeters: 99 },
]);

interface CurvedWalkwayChainageSample extends CourtyardPathFrame {
  readonly chainage: number;
  readonly vertexIndex: number | null;
}

function curvedWalkwayChainages(): { cumulative: number[]; total: number } {
  const points = NEW_CABELL_CURVED_WALKWAY_PROFILE;
  const cumulative = [0];
  for (let index = 0; index < points.length - 1; index += 1) {
    cumulative.push(cumulative[index]! + Math.hypot(points[index + 1]!.x - points[index]!.x, points[index + 1]!.z - points[index]!.z));
  }
  return { cumulative, total: cumulative[cumulative.length - 1]! };
}

function sampleCurvedWalkwayAtChainage(chainage: number): CurvedWalkwayChainageSample {
  const points = NEW_CABELL_CURVED_WALKWAY_PROFILE;
  const { cumulative, total } = curvedWalkwayChainages();
  const clampedChainage = clamp(chainage, 0, total);
  let segmentIndex = points.length - 2;
  for (let index = 0; index < points.length - 1; index += 1) {
    if (clampedChainage <= cumulative[index + 1]! + 1e-7) {
      segmentIndex = index;
      break;
    }
  }
  const a = points[segmentIndex]!;
  const b = points[segmentIndex + 1]!;
  const length = Math.max(1e-7, cumulative[segmentIndex + 1]! - cumulative[segmentIndex]!);
  const t = clamp((clampedChainage - cumulative[segmentIndex]!) / length, 0, 1);
  const dx = (b.x - a.x) / length;
  const dz = (b.z - a.z) / length;
  let vertexIndex: number | null = null;
  for (let index = 1; index < points.length - 1; index += 1) {
    if (Math.abs(clampedChainage - cumulative[index]!) < 1e-5) vertexIndex = index;
  }
  return {
    x: a.x + (b.x - a.x) * t,
    z: a.z + (b.z - a.z) * t,
    y: a.elevation + (b.elevation - a.elevation) * t,
    dx,
    dz,
    nx: dz,
    nz: -dx,
    chainage: clampedChainage,
    vertexIndex,
  };
}

function courtyardLocalXZ(cx: number, cz: number, x: number, z: number): Vec2 {
  return [x - cx, z - cz];
}

function pushCurvedStoneEdge(
  solid: ReturnType<typeof createSink>,
  frames: readonly CourtyardPathFrame[],
  cx: number,
  cz: number,
  padBase: number,
  lateralCenter: number,
  baseElevations?: readonly number[],
): number {
  const halfWidth = NEW_CABELL_STONE_EDGE_WIDTH / 2;
  const side = Math.sign(lateralCenter) || 1;
  const innerLateral = lateralCenter - side * halfWidth;
  const outerLateral = lateralCenter + side * halfWidth;
  // NCBULLNOSE1: the cap crown arrises are inset by a restrained bounded
  // inference while the lower cap envelope retains the full owner width. Each
  // former vertical cheek quad becomes one sloped roundover/chamfer facet, so
  // the physical cross-section changes without any triangle growth. This is a
  // low-poly soapstone-nose abstraction, not a surveyed circular radius.
  const crownInset = NEW_CABELL_COURT_EDGE_CAP_CROWN_INSET_METERS;
  const innerCrownLateral = innerLateral + side * crownInset;
  const outerCrownLateral = outerLateral - side * crownInset;
  const roundoverLength = Math.hypot(NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS, crownInset);
  const roundoverHorizontalNormal = NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS / roundoverLength;
  const roundoverUpNormal = crownInset / roundoverLength;
  let segments = 0;
  const supportLayout = newCabellCourtEdgeSupportLayout();
  const capJointLayout = newCabellCourtEdgeCapJointLayout();
  const pointAt = (frame: CourtyardPathFrame, lateral: number, y: number): [number, number, number] => [
    frame.x + frame.nx * lateral - cx,
    y,
    frame.z + frame.nz * lateral - cz,
  ];
  for (let index = 0; index < frames.length - 1; index += 1) {
    // NCSEAT1/NCFRAME1: seat-height soapstone bench. The evidence profile is
    // a thick pale soapstone cap floating over discrete rectangular steel-frame
    // supports, open shadow gaps, and a dark gravel/pebble strip (Siteworks
    // bench construction and daytime/night courtyard photographs), with a
    // seated person establishing scale (IMG_1599). Continuous full-height dark
    // base planes are deliberately absent; only the horizontal cap underside
    // closure is retained so the shell cannot read as hollow. Heights are
    // founded in the local wall-base terrain datum so
    // the cap holds the documented seat band above the adjacent finished
    // mineral surface everywhere along the chain. Cross-section dimensions
    // are bounded inference owned by the shared court-edge module, not
    // surveyed measurements.
    const a = frames[index]!;
    const b = frames[index + 1]!;
    const baseA = (baseElevations?.[index] ?? a.y) - padBase;
    const baseB = (baseElevations?.[index + 1] ?? b.y) - padBase;
    const bottomA = baseA - NEW_CABELL_STONE_EDGE_EMBED;
    const bottomB = baseB - NEW_CABELL_STONE_EDGE_EMBED;
    const topA = baseA + NEW_CABELL_STONE_EDGE_HEIGHT;
    const topB = baseB + NEW_CABELL_STONE_EDGE_HEIGHT;
    const capBaseA = topA - NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS;
    const capBaseB = topB - NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS;
    // Pale cap seat surface, with slight per-unit mineral tone alternation.
    // The horizontal crown stops at the inset arrises; the full 0.32 m envelope
    // is retained only at the lower cap edge where the single-facet nose begins.
    pushOrientedQuad(
      solid,
      pointAt(a, innerCrownLateral, topA),
      pointAt(a, outerCrownLateral, topA),
      pointAt(b, outerCrownLateral, topB),
      pointAt(b, innerCrownLateral, topB),
      [0, 1, 0],
      COURTYARD_STONE_CAP,
      index % 2 === 0 ? 0.955 : 1.0,
    );
    // Walking-facing soapstone nose: the same quad count as the former cheek,
    // physically sloped from the full-width lower cap edge to the inset crown.
    pushOrientedQuad(
      solid,
      pointAt(a, innerLateral, capBaseA),
      pointAt(b, innerLateral, capBaseB),
      pointAt(b, innerCrownLateral, topB),
      pointAt(a, innerCrownLateral, topA),
      [-a.nx * side * roundoverHorizontalNormal, roundoverUpNormal, -a.nz * side * roundoverHorizontalNormal],
      COURTYARD_STONE_CAP,
      0.84,
    );
    // NCFRAME1 open steel-frame underside: the continuous full-height dark
    // walking-face wall is replaced by a horizontal recessed shadow closure at
    // the cap underside. This closes the otherwise hollow soapstone shell when
    // looking through a bay, but because it is horizontal it cannot read as a
    // solid wall or fill the open vertical gaps between posts.
    pushNewCabellBenchLightQuad(
      solid,
      pointAt(a, innerLateral, capBaseA),
      pointAt(a, outerLateral, capBaseA),
      pointAt(b, outerLateral, capBaseB),
      pointAt(b, innerLateral, capBaseB),
      [0, -1, 0],
      NEW_CABELL_BENCH_UNDERSIDE_METADATA_RED,
      cx,
      cz,
    );
    // Dark-to-mid neutral gravel/pebble strip beneath the bench. It is a
    // little wider than the 0.32 m cap, terrain-datum sloped with the bench
    // owner endpoints, and lifted 12 mm so it cannot z-fight either terrain or
    // the adjacent mineral walking finish.
    const gravelHalfWidth = NEW_CABELL_COURT_EDGE_GRAVEL_STRIP_WIDTH_METERS / 2;
    const gravelYA = baseA + NEW_CABELL_COURT_EDGE_GRAVEL_SURFACE_LIFT_METERS;
    const gravelYB = baseB + NEW_CABELL_COURT_EDGE_GRAVEL_SURFACE_LIFT_METERS;
    pushNewCabellBenchLightQuad(
      solid,
      pointAt(a, lateralCenter - side * gravelHalfWidth, gravelYA),
      pointAt(a, lateralCenter + side * gravelHalfWidth, gravelYA),
      pointAt(b, lateralCenter + side * gravelHalfWidth, gravelYB),
      pointAt(b, lateralCenter - side * gravelHalfWidth, gravelYB),
      [0, 1, 0],
      NEW_CABELL_BENCH_GRAVEL_METADATA_RED,
      cx,
      cz,
    );
    // Court-facing rear construction: the pale cap thickness band remains
    // continuous, while the former full-height dark rear wall is removed so
    // the underside reads as open bays rather than a solid masonry plinth.
    pushOrientedQuad(
      solid,
      pointAt(a, outerLateral, capBaseA),
      pointAt(b, outerLateral, capBaseB),
      pointAt(b, outerCrownLateral, topB),
      pointAt(a, outerCrownLateral, topA),
      [a.nx * side * roundoverHorizontalNormal, roundoverUpNormal, a.nz * side * roundoverHorizontalNormal],
      COURTYARD_STONE_CAP,
      0.8,
    );
    const endCaps: Array<readonly [CourtyardPathFrame, number, number, number]> = [];
    if (index === 0) endCaps.push([a, bottomA, topA, -1]);
    if (index === frames.length - 2) endCaps.push([b, bottomB, topB, 1]);
    for (const [frame, bottom, top, sign] of endCaps) {
      pushOrientedQuad(
        solid,
        pointAt(frame, innerLateral, bottom),
        pointAt(frame, outerLateral, bottom),
        pointAt(frame, outerLateral, top),
        pointAt(frame, innerLateral, top),
        [frame.dx * sign, 0, frame.dz * sign],
        COURTYARD_STONE_FACE,
        0.86,
      );
    }
    segments += 1;
  }

  // NCCAPJOINTS1: regular transverse cap-unit end joints. Final daylight and
  // construction photographs show narrow seams crossing the crown and wrapping
  // both exposed sloped soapstone noses. Exact spacing/depth/registration are
  // not surveyed; the deterministic owner layout closes the bounded chain with
  // equal-chainage units inside the audited pitch band. These are surface-
  // conforming seam-shadow ribbons, not grooves, bitmap decals, paint bands,
  // mineral veining, or per-unit color patchwork. Each joint is exactly three
  // quads: crown plus walking/court nose facets. A millimetric normal offset
  // prevents coplanar shimmer without creating a readable raised rib.
  const jointHalfWidth = NEW_CABELL_COURT_EDGE_CAP_JOINT_WIDTH_METERS / 2;
  const jointOffset = NEW_CABELL_COURT_EDGE_CAP_JOINT_NORMAL_OFFSET_METERS;
  for (const joint of capJointLayout.positions) {
    const frameA = frames[joint.segmentIndex]!;
    const frameB = frames[joint.segmentIndex + 1]!;
    const baseAtA = (baseElevations?.[joint.segmentIndex] ?? frameA.y) - padBase;
    const baseAtB = (baseElevations?.[joint.segmentIndex + 1] ?? frameB.y) - padBase;
    const ax = frameA.x + frameA.nx * lateralCenter;
    const az = frameA.z + frameA.nz * lateralCenter;
    const bx = frameB.x + frameB.nx * lateralCenter;
    const bz = frameB.z + frameB.nz * lateralCenter;
    const segmentLength = Math.max(1e-7, Math.hypot(bx - ax, bz - az));
    const baseAtJoint = baseAtA + (baseAtB - baseAtA) * joint.segmentT;
    const baseSlope = (baseAtB - baseAtA) / segmentLength;
    const capBaseCenterY = baseAtJoint + NEW_CABELL_STONE_EDGE_HEIGHT - NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS;
    const topCenterY = baseAtJoint + NEW_CABELL_STONE_EDGE_HEIGHT;
    const yAt = (centerY: number, alongOffset: number): number => centerY + baseSlope * alongOffset;
    const pointOnJoint = (
      alongOffset: number,
      lateralDelta: number,
      centerY: number,
      normal: readonly [number, number, number],
    ): [number, number, number] => [
      joint.x + joint.dx * alongOffset + joint.nx * lateralDelta + normal[0] * jointOffset - cx,
      yAt(centerY, alongOffset) + normal[1] * jointOffset,
      joint.z + joint.dz * alongOffset + joint.nz * lateralDelta + normal[2] * jointOffset - cz,
    ];
    const crownNormal: readonly [number, number, number] = [0, 1, 0];
    const walkingNoseNormal: readonly [number, number, number] = [
      -joint.nx * side * roundoverHorizontalNormal,
      roundoverUpNormal,
      -joint.nz * side * roundoverHorizontalNormal,
    ];
    const courtNoseNormal: readonly [number, number, number] = [
      joint.nx * side * roundoverHorizontalNormal,
      roundoverUpNormal,
      joint.nz * side * roundoverHorizontalNormal,
    ];
    const innerDelta = innerLateral - lateralCenter;
    const outerDelta = outerLateral - lateralCenter;
    const innerCrownDelta = innerCrownLateral - lateralCenter;
    const outerCrownDelta = outerCrownLateral - lateralCenter;
    pushOrientedQuad(
      solid,
      pointOnJoint(-jointHalfWidth, innerCrownDelta, topCenterY, crownNormal),
      pointOnJoint(-jointHalfWidth, outerCrownDelta, topCenterY, crownNormal),
      pointOnJoint(jointHalfWidth, outerCrownDelta, topCenterY, crownNormal),
      pointOnJoint(jointHalfWidth, innerCrownDelta, topCenterY, crownNormal),
      crownNormal,
      COURTYARD_STONE_CAP,
      NEW_CABELL_COURT_CAP_JOINT_TINT,
    );
    pushOrientedQuad(
      solid,
      pointOnJoint(-jointHalfWidth, innerDelta, capBaseCenterY, walkingNoseNormal),
      pointOnJoint(jointHalfWidth, innerDelta, capBaseCenterY, walkingNoseNormal),
      pointOnJoint(jointHalfWidth, innerCrownDelta, topCenterY, walkingNoseNormal),
      pointOnJoint(-jointHalfWidth, innerCrownDelta, topCenterY, walkingNoseNormal),
      walkingNoseNormal,
      COURTYARD_STONE_CAP,
      NEW_CABELL_COURT_CAP_JOINT_TINT,
    );
    pushOrientedQuad(
      solid,
      pointOnJoint(-jointHalfWidth, outerDelta, capBaseCenterY, courtNoseNormal),
      pointOnJoint(jointHalfWidth, outerDelta, capBaseCenterY, courtNoseNormal),
      pointOnJoint(jointHalfWidth, outerCrownDelta, topCenterY, courtNoseNormal),
      pointOnJoint(-jointHalfWidth, outerCrownDelta, topCenterY, courtNoseNormal),
      courtNoseNormal,
      COURTYARD_STONE_CAP,
      NEW_CABELL_COURT_CAP_JOINT_TINT,
    );
  }

  // Silhouette-grade discrete support posts at one continuous regular rhythm
  // across the entire bounded bench chain. Each honest low-poly post is the
  // walking-facing rectangular face of a centered steel-frame support block;
  // the zero-thickness face is offset 25 mm toward the walkway from the cap
  // centerline so it remains recessed behind both 160 mm cap arrises. The
  // existing warm pale stair-edge mineral color is the restrained low-poly
  // reading of the photographically pale blocking/frame material; its exact
  // substrate remains unresolved rather than invented. Bounded inference owns
  // pitch/width; owner dimensions fix the underside height.
  const postHalfWidth = NEW_CABELL_COURT_EDGE_SUPPORT_POST_WIDTH_METERS / 2;
  const postFaceOffset = -side * NEW_CABELL_COURT_EDGE_SUPPORT_POST_FACE_OFFSET_METERS;
  for (const support of supportLayout.positions) {
    const frameA = frames[support.segmentIndex]!;
    const frameB = frames[support.segmentIndex + 1]!;
    const baseAtA = (baseElevations?.[support.segmentIndex] ?? frameA.y) - padBase;
    const baseAtB = (baseElevations?.[support.segmentIndex + 1] ?? frameB.y) - padBase;
    const baseAtPost = baseAtA + (baseAtB - baseAtA) * support.segmentT;
    // Posts run from the owner base datum to the cap underside (0.355 m);
    // the gravel surface 12 mm above datum visually occludes their foot contact
    // without any coplanar overlap, reading as supports bedded in the pebbles.
    const bottomY = baseAtPost;
    const topY = baseAtPost + NEW_CABELL_STONE_EDGE_HEIGHT - NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS;
    const faceCenterX = support.x + support.nx * postFaceOffset;
    const faceCenterZ = support.z + support.nz * postFaceOffset;
    const startX = faceCenterX - support.dx * postHalfWidth - cx;
    const startZ = faceCenterZ - support.dz * postHalfWidth - cz;
    const endX = faceCenterX + support.dx * postHalfWidth - cx;
    const endZ = faceCenterZ + support.dz * postHalfWidth - cz;
    pushNewCabellBenchLightQuad(
      solid,
      [startX, bottomY, startZ],
      [endX, bottomY, endZ],
      [endX, topY, endZ],
      [startX, topY, startZ],
      [-support.nx * side, 0, -support.nz * side],
      NEW_CABELL_BENCH_SUPPORT_METADATA_RED,
      cx,
      cz,
    );
  }
  return segments;
}

function upwardSurfaceNormal(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
): [number, number, number] {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acy = c[1] - a[1];
  const acz = c[2] - a[2];
  let nx = aby * acz - abz * acy;
  let ny = abz * acx - abx * acz;
  let nz = abx * acy - aby * acx;
  if (ny < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  const length = Math.hypot(nx, ny, nz);
  if (length < 1e-8) return [0, 1, 0];
  return [nx / length, ny / length, nz / length];
}

interface BedCenterlineSample {
  readonly x: number;
  readonly z: number;
  readonly dx: number;
  readonly dz: number;
  readonly nx: number;
  readonly nz: number;
  readonly frameY: number;
}

function bedCenterlineChainages(bed: NewCabellPlantingBedConstruction): number[] {
  const chainages = [0];
  for (let index = 0; index < bed.centerline.length - 1; index += 1) {
    const a = bed.centerline[index]!;
    const b = bed.centerline[index + 1]!;
    chainages.push(chainages[index]! + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  return chainages;
}

function sampleBedCenterline(bed: NewCabellPlantingBedConstruction, chainage: number): BedCenterlineSample {
  const chainages = bedCenterlineChainages(bed);
  const total = chainages[chainages.length - 1]!;
  const clamped = clamp(chainage, 0, total);
  let segment = bed.centerline.length - 2;
  for (let index = 0; index < chainages.length - 1; index += 1) {
    if (clamped <= chainages[index + 1]! + 1e-7) {
      segment = index;
      break;
    }
  }
  const a = bed.centerline[segment]!;
  const b = bed.centerline[segment + 1]!;
  const span = Math.max(1e-7, chainages[segment + 1]! - chainages[segment]!);
  const t = clamp((clamped - chainages[segment]!) / span, 0, 1);
  const x = a[0] + (b[0] - a[0]) * t;
  const z = a[1] + (b[1] - a[1]) * t;
  const length = Math.max(1e-7, Math.hypot(b[0] - a[0], b[1] - a[1]));
  const dx = (b[0] - a[0]) / length;
  const dz = (b[1] - a[1]) / length;
  const frame = bed.frames[segment]!;
  return { x, z, dx, dz, nx: dz, nz: -dx, frameY: frame.y };
}

function pushVariedBedSurfaceQuad(
  solid: ReturnType<typeof createSink>,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
  d: readonly [number, number, number],
  hex: number,
  tintA: number,
  tintB: number,
  alternateDiagonal = false,
): void {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acy = c[1] - a[1];
  const acz = c[2] - a[2];
  const crossX = aby * acz - abz * acy;
  const crossY = abz * acx - abx * acz;
  const crossZ = abx * acy - aby * acx;
  const flip = crossY < 0;
  const [r, g, bl] = colorRGB(hex);
  if (alternateDiagonal) {
    if (flip) {
      pushTri(solid, a[0], a[1], a[2], d[0], d[1], d[2], b[0], b[1], b[2], 0, 1, 0, r * tintA, g * tintA, bl * tintA);
      pushTri(solid, b[0], b[1], b[2], d[0], d[1], d[2], c[0], c[1], c[2], 0, 1, 0, r * tintB, g * tintB, bl * tintB);
    } else {
      pushTri(solid, a[0], a[1], a[2], b[0], b[1], b[2], d[0], d[1], d[2], 0, 1, 0, r * tintA, g * tintA, bl * tintA);
      pushTri(solid, b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2], 0, 1, 0, r * tintB, g * tintB, bl * tintB);
    }
  } else if (flip) {
    pushTri(solid, a[0], a[1], a[2], d[0], d[1], d[2], c[0], c[1], c[2], 0, 1, 0, r * tintA, g * tintA, bl * tintA);
    pushTri(solid, a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2], 0, 1, 0, r * tintB, g * tintB, bl * tintB);
  } else {
    pushTri(solid, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], 0, 1, 0, r * tintA, g * tintA, bl * tintA);
    pushTri(solid, a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2], 0, 1, 0, r * tintB, g * tintB, bl * tintB);
  }
}

function pushLayeredPlantingBed(
  solid: ReturnType<typeof createSink>,
  bed: NewCabellPlantingBedConstruction,
  cx: number,
  cz: number,
  padBase: number,
  terrain: TerrainSampler | undefined,
): { bedSegments: number; plantingClumps: number } {
  // Direct New Cabell photographic evidence rejects both the former continuous
  // green extrusion and the widened flat-shard experiment. The bounded-inference
  // bed footprint is owned first by an explicit dark-brown mulch/bed surface;
  // separate type-level volumetric planting masses emerge from that surface with
  // restrained exposed mulch gaps. The 0.11 m lift is bounded built-up
  // mulch/planting depth and a disclosed numerical conformance allowance for the
  // sharply breaking courtyard grade, not a surveyed bed datum or a hidden
  // substitute for the lateral rails below. This is intentionally not species
  // geometry, leaf detail, bitmap texture, or a surveyed mature planting height.
  const mulchLiftMeters = NEW_CABELL_PLANTING_BED_MULCH_LIFT_METERS;
  const terrainY = (x: number, z: number, fallback: number): number => terrain ? terrain.sampleHeight(x, z) : fallback;
  const localSurfacePoint = (x: number, z: number, fallback: number, lift: number): [number, number, number] => [
    x - cx,
    terrainY(x, z, fallback) - padBase + lift,
    z - cz,
  ];

  // The widened south envelopes cross the courtyard-floor-to-slope terrain
  // break. A single interior triangulation rail, held constant along each of
  // those beds so no cross-station cracks open, lets the explicit mulch sheet
  // follow that sharp authoritative grade transition. The mostly level north
  // envelope does not carry that blanket cost. Rail positions are numerical
  // terrain-conformance stabilizers only; they are not architectural boundary
  // evidence.
  const interiorSurfaceRailT = bed.spec.id === "south-west" ? 0.15 : bed.spec.id === "south-east" ? 0.4 : 0.15;
  const lateralSurfaceRails = bed.spec.id === "north" ? [0, 1] : [0, interiorSurfaceRailT, 1];
  for (let index = 0; index < bed.centerline.length - 1; index += 1) {
    const fallbackA = bed.frames[index]!.y;
    const fallbackB = bed.frames[index + 1]!.y;
    const negativeA = bed.negativeEdge[index]!;
    const negativeB = bed.negativeEdge[index + 1]!;
    const positiveA = bed.positiveEdge[index]!;
    const positiveB = bed.positiveEdge[index + 1]!;
    const pointAtSection = (chainageT: number, lateralT: number): [number, number] => {
      const negativeX = negativeA[0] + (negativeB[0] - negativeA[0]) * chainageT;
      const negativeZ = negativeA[1] + (negativeB[1] - negativeA[1]) * chainageT;
      const positiveX = positiveA[0] + (positiveB[0] - positiveA[0]) * chainageT;
      const positiveZ = positiveA[1] + (positiveB[1] - positiveA[1]) * chainageT;
      return [
        negativeX + (positiveX - negativeX) * lateralT,
        negativeZ + (positiveZ - negativeZ) * lateralT,
      ];
    };
    const pulse = Math.sin(index * 1.91 + bed.spec.lateralCenterMeters * 0.73);
    for (let subdivision = 0; subdivision < lateralSurfaceRails.length - 1; subdivision += 1) {
      const startLateral = lateralSurfaceRails[subdivision]!;
      const endLateral = lateralSurfaceRails[subdivision + 1]!;
      const negativeStart = pointAtSection(0, startLateral);
      const negativeEnd = pointAtSection(1, startLateral);
      const positiveEnd = pointAtSection(1, endLateral);
      const positiveStart = pointAtSection(0, endLateral);
      const a = localSurfacePoint(negativeStart[0], negativeStart[1], fallbackA, mulchLiftMeters);
      const b = localSurfacePoint(negativeEnd[0], negativeEnd[1], fallbackB, mulchLiftMeters);
      const c = localSurfacePoint(positiveEnd[0], positiveEnd[1], fallbackB, mulchLiftMeters);
      const d = localSurfacePoint(positiveStart[0], positiveStart[1], fallbackA, mulchLiftMeters);
      const triangleY = (ta: readonly [number, number, number], tb: readonly [number, number, number], tc: readonly [number, number, number], x: number, z: number): number | null => {
        const denominator = (tb[2] - tc[2]) * (ta[0] - tc[0]) + (tc[0] - tb[0]) * (ta[2] - tc[2]);
        if (Math.abs(denominator) < 1e-9) return null;
        const wa = ((tb[2] - tc[2]) * (x - tc[0]) + (tc[0] - tb[0]) * (z - tc[2])) / denominator;
        const wb = ((tc[2] - ta[2]) * (x - tc[0]) + (ta[0] - tc[0]) * (z - tc[2])) / denominator;
        const wc = 1 - wa - wb;
        if (wa < -1e-7 || wb < -1e-7 || wc < -1e-7) return null;
        return ta[1] * wa + tb[1] * wb + tc[1] * wc;
      };
      const positiveTerrainReveal = (alternateDiagonal: boolean): number => {
        if (!terrain) return 0;
        let maximum = 0;
        for (const chainageT of [0.25, 0.5, 0.75]) {
          for (const lateralT of [0.25, 0.5, 0.75]) {
            const x = a[0] + (b[0] - a[0]) * chainageT + (d[0] - a[0]) * lateralT + (a[0] - b[0] + c[0] - d[0]) * chainageT * lateralT;
            const z = a[2] + (b[2] - a[2]) * chainageT + (d[2] - a[2]) * lateralT + (a[2] - b[2] + c[2] - d[2]) * chainageT * lateralT;
            const triangles = alternateDiagonal
              ? [[a, b, d], [b, c, d]] as const
              : [[a, b, c], [a, c, d]] as const;
            let surfaceY: number | null = null;
            for (const triangle of triangles) {
              surfaceY = triangleY(triangle[0], triangle[1], triangle[2], x, z);
              if (surfaceY !== null) break;
            }
            if (surfaceY !== null) {
              const terrainSurfaceY = terrain.sampleHeight(x + cx, z + cz) - padBase + mulchLiftMeters;
              maximum = Math.max(maximum, terrainSurfaceY - surfaceY);
            }
          }
        }
        return maximum;
      };
      // Quad diagonal choice is a zero-triangle-cost conformance control:
      // where the authoritative heightfield folds across a quad, choose the
      // diagonal whose two planes reveal less terrain. This does not replace
      // needed spatial refinement, and residual positive reveal is reported by
      // the composite ownership scan rather than hidden by extra lift.
      const primaryReveal = positiveTerrainReveal(false);
      const alternateReveal = positiveTerrainReveal(true);
      pushVariedBedSurfaceQuad(
        solid,
        a,
        b,
        c,
        d,
        COURTYARD_MULCH,
        0.88 + pulse * 0.045,
        1.04 - pulse * 0.04,
        alternateReveal < primaryReveal - 0.0005,
      );
    }
  }

  const chainages = bedCenterlineChainages(bed);
  const totalLength = chainages[chainages.length - 1]!;
  const phase = bed.spec.id === "north" ? 0 : bed.spec.id === "south-west" ? 0.48 : 0.18;
  let clumpIndex = 0;
  let plantingClumps = 0;
  const pointAt = (chainage: number, lateral: number, lift: number): [number, number, number] => {
    const sample = sampleBedCenterline(bed, chainage);
    const x = sample.x + sample.nx * lateral;
    const z = sample.z + sample.nz * lateral;
    return [x - cx, terrainY(x, z, sample.frameY) - padBase + lift, z - cz];
  };
  // Direct courtyard evidence is heterogeneous rather than either isolated
  // identical specimens or a flat green carpet: mature planting beside the
  // curved bench/stone edge overlaps into a continuous lumpy layer, while the
  // facade-side beds remain sparse young shrubs over dominant exposed mulch.
  // Each walking-scale mass is a compact irregular eight-sided mound. Lower
  // rings are buried below the explicit mulch surface, upper rings are inset,
  // and blunt offset crowns keep the silhouette faceted but shrub-like at the
  // simulator's low-poly scale. This adapts the proven multi-facet shrub-mound
  // principle used elsewhere in the world to the New Cabell chain frame; it
  // makes no species claim and uses no runtime randomness.
  const baseLift = mulchLiftMeters - 0.025;
  const pushPlantingMound = (
    center: number,
    centerLateral: number,
    radiusAlong: number,
    radiusAcross: number,
    heightAboveMulch: number,
    seed: number,
    dormantAccent: boolean,
  ): void => {
    const sides = 8;
    const lower: [number, number, number][] = [];
    const upper: [number, number, number][] = [];
    for (let side = 0; side < sides; side += 1) {
      const angle = seed * 0.37 + (side / sides) * Math.PI * 2;
      const irregular = 0.84 + (((seed * 17 + side * 11) % 7) / 6) * 0.22;
      const alongRadius = radiusAlong * irregular * (1 + ((seed + side) % 3) * 0.045);
      const acrossRadius = radiusAcross * (1.04 - ((seed + side * 2) % 3) * 0.04) * irregular;
      const along = Math.cos(angle) * alongRadius;
      const across = Math.sin(angle) * acrossRadius;
      lower.push(pointAt(center + along, centerLateral + across, baseLift));
      upper.push(pointAt(
        center + along * 0.68,
        centerLateral + across * 0.68,
        mulchLiftMeters + heightAboveMulch * 0.78,
      ));
    }
    // A single centered apex makes even a dense shrub chain read as repeated
    // crystals. Three offset crown lobes at unequal heights keep the same
    // bounded mound envelope while producing the compound silhouette of a
    // woody/leafy mass; connector triangles close the sector boundaries, so
    // this remains one continuous volume rather than intersecting filler.
    const crowns = [0, 1, 2].map((lobe) => {
      const lobeHash = (((seed * 13 + lobe * 5) % 11) + 11) % 11 / 10;
      const angle = seed * 0.37 + lobe * Math.PI * 2 / 3 + Math.PI / 3 + Math.sin(seed * 0.71) * 0.08;
      const crownAlong = Math.cos(angle) * radiusAlong * (0.19 + lobeHash * 0.075);
      const crownAcross = Math.sin(angle) * radiusAcross * (0.21 + (1 - lobeHash) * 0.07);
      const peakFactor = [1.06, 0.84, 0.94][lobe]! + (lobeHash - 0.5) * 0.075;
      return pointAt(
        center + crownAlong,
        centerLateral + crownAcross,
        mulchLiftMeters + heightAboveMulch * peakFactor,
      );
    });
    for (let side = 0; side < sides; side += 1) {
      const next = (side + 1) % sides;
      const lowerHex = dormantAccent && side === seed % sides ? COURTYARD_PLANT_DORMANT : COURTYARD_PLANT_LOW;
      const lowerTint = 0.9 + (side % 2) * 0.035;
      const upperTint = 0.96 + ((seed + side) % 3) * 0.02;
      const crownTint = 1.0 + (side % 2) * 0.018;
      pushOrientedTri(
        solid,
        lower[side]!,
        lower[next]!,
        upper[next]!,
        upwardSurfaceNormal(lower[side]!, lower[next]!, upper[next]!),
        lowerHex,
        lowerTint,
      );
      pushOrientedTri(
        solid,
        lower[side]!,
        upper[next]!,
        upper[side]!,
        upwardSurfaceNormal(lower[side]!, upper[next]!, upper[side]!),
        COURTYARD_PLANT_MID,
        upperTint,
      );
      const crown = crowns[side < 3 ? 0 : side < 6 ? 1 : 2]!;
      pushOrientedTri(
        solid,
        upper[side]!,
        upper[next]!,
        crown,
        upwardSurfaceNormal(upper[side]!, upper[next]!, crown),
        side % 2 === 0 ? COURTYARD_PLANT_HIGH : COURTYARD_PLANT_MID,
        crownTint,
      );
    }
    for (const [boundaryVertex, firstCrown, secondCrown] of [[3, 0, 1], [6, 1, 2], [0, 2, 0]] as const) {
      pushOrientedTri(
        solid,
        upper[boundaryVertex]!,
        crowns[firstCrown]!,
        crowns[secondCrown]!,
        upwardSurfaceNormal(upper[boundaryVertex]!, crowns[firstCrown]!, crowns[secondCrown]!),
        COURTYARD_PLANT_MID,
        0.96,
      );
    }
    pushOrientedTri(
      solid,
      crowns[0]!,
      crowns[1]!,
      crowns[2]!,
      upwardSurfaceNormal(crowns[0]!, crowns[1]!, crowns[2]!),
      COURTYARD_PLANT_HIGH,
      0.98,
    );
  };

  const hashUnit = (value: number): number => {
    const raw = Math.sin(value) * 43758.5453123;
    return raw - Math.floor(raw);
  };
  let center = 0.68 + phase * 0.25;
  while (center < totalLength - 0.52) {
    const clumpHash = hashUnit(clumpIndex * 17.731 + phase * 29.17 + 3.1);
    const matureDenseBed = bed.spec.id === "north";
    const edgeReserve = 0.055 + (clumpIndex % 3) * 0.006;
    const availableHalfWidth = Math.max(0.3, bed.spec.widthMeters / 2 - edgeReserve);
    const northWidthFactor = bed.spec.id === "north" ? 1.02 : 1;
    const radiusAcross = Math.min(
      availableHalfWidth * (matureDenseBed ? 0.76 : 0.5),
      ((matureDenseBed ? 0.75 : 0.43) + (clumpIndex % 3) * 0.024 + clumpHash * (matureDenseBed ? 0.045 : 0.028)) * northWidthFactor,
    );
    const centerDrift = Math.max(0, availableHalfWidth - radiusAcross - 0.014);
    const alternatingDrift = (clumpIndex % 2 === 0 ? -1 : 1) * centerDrift * 0.58;
    const centerLateral = alternatingDrift + Math.sin(clumpIndex * 2.13 + phase) * centerDrift * 0.28;
    const radiusAlong = (matureDenseBed ? 1.0 : 0.56) + Math.sin(clumpIndex * 1.41 + phase) * (matureDenseBed ? 0.07 : 0.045) + clumpHash * (matureDenseBed ? 0.075 : 0.04);
    const heightAboveMulch = ((matureDenseBed ? 0.36 : 0.25) + Math.sin(clumpIndex * 1.37 + phase * 2.0) * (matureDenseBed ? 0.052 : 0.034) + clumpHash * (matureDenseBed ? 0.028 : 0.02)) * bed.spec.heightScale;
    pushPlantingMound(center, centerLateral, radiusAlong, radiusAcross, heightAboveMulch, clumpIndex * 2 + 1, clumpIndex % 6 === 2);
    plantingClumps += 1;
    clumpIndex += 1;
    center += matureDenseBed ? 0.78 + clumpHash * 0.14 : 1.52 + clumpHash * 0.46;
  }

  return { bedSegments: bed.centerline.length - 1, plantingClumps };
}

// Measured inner-U footprint edges. Courtyard fenestration is registered to
// these wall planes; counts are evidence-bounded while dimensions/profiles are
// regularized inference, not an invented window-by-window measured survey.
const NEW_CABELL_COURT_WALL_SEGMENTS: readonly (readonly [Vec2, Vec2])[] = [
  [[-176.3, 326.0], [-149.0, 337.4]],
  [[-148.3, 335.7], [-143.0, 337.9]],
  [[-143.0, 337.9], [-137.1, 340.3]],
  [[-137.8, 342.0], [-110.5, 353.4]],
];

// Additional measured footprint walls that dominate the curved-walkway and
// west-stair eye-level route. Segment 0 is the west end of the same modernist
// bar whose east end is directly photographed with punched windows, so it
// receives the matching restrained grid as derived/inferred evidence. The
// further-west service/stair masses remain solid: their fenestration evidence
// is unresolved and they are secondary in the proof composition. Measured wall
// length/height still justifies the grounded base and pale roofline edge;
// fabricated pilaster/string-course relief is deliberately omitted. Endpoint
// order is preserved as measured; the end-wall fenestration explicitly selects
// the courtyard/proof-visible face rather than relying on endpoint winding.
const NEW_CABELL_SOLID_ROUTE_WALL_SEGMENTS: readonly (readonly [Vec2, Vec2])[] = [
  [[-176.3, 326.0], [-169.9, 310.4]],
  [[-186.5, 321.7], [-179.7, 305.6]],
  [[-168.3, 310.2], [-165.0, 302.2]],
];

// Measured solid return from the east inner-U wall back toward the outer east
// range. In the fixed inner-court composition this is the large central end
// plane. Direct eye-level renovation evidence (notably IMG_1641) shows a
// regular punched double-hung window grid and one narrow ground-floor door
// here, so the wall is fenestrated rather than treated as an invented blank
// fire wall; plinth/roofline construction remains unchanged.
const NEW_CABELL_COURT_SOLID_RETURN_WALL_SEGMENTS: readonly (readonly [Vec2, Vec2])[] = [
  [[-110.5, 353.4], [-104.1, 338.1]],
];

interface CourtyardWallSpec {
  readonly frame: FacadeFrame;
  readonly length: number;
  readonly bayCount: number;
  readonly usable: number;
}

function measuredWallSpec(a: Vec2, b: Vec2, cx: number, cz: number, index: number, bayCount: number): CourtyardWallSpec | null {
  const dxRaw = b[0] - a[0];
  const dzRaw = b[1] - a[1];
  const length = Math.hypot(dxRaw, dzRaw);
  if (length < 2.2) return null;
  const dx = dxRaw / length;
  const dz = dzRaw / length;
  return {
    frame: {
      index,
      x: (a[0] + b[0]) / 2 - cx,
      z: (a[1] + b[1]) / 2 - cz,
      tx: dx,
      tz: dz,
      nx: dz,
      nz: -dx,
      length,
    },
    length,
    bayCount,
    usable: length - 1.15,
  };
}

function courtyardWallSpecs(cx: number, cz: number): CourtyardWallSpec[] {
  const specs: CourtyardWallSpec[] = [];
  for (const [a, b] of NEW_CABELL_COURT_WALL_SEGMENTS) {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const spec = measuredWallSpec(a, b, cx, cz, specs.length, length > 15 ? 4 : length > 7 ? 2 : 1);
    if (spec) specs.push(spec);
  }
  return specs;
}

function solidRouteWallSpecs(cx: number, cz: number): CourtyardWallSpec[] {
  const specs: CourtyardWallSpec[] = [];
  for (const [a, b] of NEW_CABELL_SOLID_ROUTE_WALL_SEGMENTS) {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const spec = measuredWallSpec(a, b, cx, cz, specs.length, length > 12 ? 2 : 1);
    if (spec) specs.push(spec);
  }
  return specs;
}

function courtSolidReturnWallSpecs(cx: number, cz: number): CourtyardWallSpec[] {
  const specs: CourtyardWallSpec[] = [];
  for (const [a, b] of NEW_CABELL_COURT_SOLID_RETURN_WALL_SEGMENTS) {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const spec = measuredWallSpec(a, b, cx, cz, specs.length, 4);
    if (spec) specs.push(spec);
  }
  return specs;
}

const END_WALL_WINDOW_COLUMNS = 4;
const END_WALL_WINDOW_ROWS = 5;
const END_WALL_WINDOW_BAY_PITCH = 3.8;
const END_WALL_FIRST_WINDOW_CENTER_Y = 2.82;
const END_WALL_DOOR_WIDTH = 0.98;
const END_WALL_DOOR_BOTTOM_Y = 1.22;
const END_WALL_DOOR_TOP_Y = 3.58;
const END_WALL_DOOR_PLINTH_TOP_Y = 2.03;
const END_WALL_ATTIC_SLIT_WIDTH = 0.88;
const END_WALL_ATTIC_SLIT_HEIGHT = 0.22;
const END_WALL_ATTIC_SLIT_CENTER_Y = 17.68;

interface EndWallFenestrationSummary {
  readonly segments: number;
  readonly columnsPerSegment: number;
  readonly rowsPerSegment: number;
  readonly punchedWindows: number;
  readonly walkingScaleReveals: number;
  readonly doorOpenings: number;
  readonly atticSlitOpenings: number;
  readonly serviceMassesLeftSolid: number;
}

/** Bounded punched-window treatment for the two primary bar end walls only.
 * IMG_1641 directly shows the east return carrying four columns and five rows
 * of pale-cased multi-light double-hung openings, with the lower opening in
 * the second column from the court-view left replaced by one narrow door. The
 * west bar end is the matching end condition and is therefore derived/inferred,
 * not surveyed. The horizontal rhythm uses a restrained 3.8 m visual bay pitch;
 * the vertical rhythm keeps the existing floor pitch and window proportions.
 * Narrow horizontal attic slit/vents are visible in the night evidence. Four
 * simple dark rectangles are included east-only with the exact remaining eight
 * triangles because that wall is directly evidenced; their shape/placement is
 * still bounded inference, and the weaker-evidence west end omits them rather
 * than inventing a matching surveyed attic floor. */
function pushEndWallFenestration(
  solid: ReturnType<typeof createSink>,
  glazing: ReturnType<typeof createSink>,
  cx: number,
  cz: number,
): EndWallFenestrationSummary {
  const westPrimaryEnd = solidRouteWallSpecs(cx, cz)[0];
  const eastPrimaryEnd = courtSolidReturnWallSpecs(cx, cz)[0];
  const walls = [
    { spec: westPrimaryEnd, door: false },
    { spec: eastPrimaryEnd, door: true },
  ];
  let segments = 0;
  let punchedWindows = 0;
  let walkingScaleReveals = 0;
  let doorOpenings = 0;
  let atticSlitOpenings = 0;
  for (const { spec, door } of walls) {
    if (!spec) continue;
    const bayPitch = Math.min(END_WALL_WINDOW_BAY_PITCH, (spec.length - 2.6) / (END_WALL_WINDOW_COLUMNS - 1));
    if ((END_WALL_WINDOW_COLUMNS - 1) * bayPitch + WINDOW_WIDTH + 0.5 > spec.length) continue;
    segments += 1;
    const firstAlong = -bayPitch * (END_WALL_WINDOW_COLUMNS - 1) / 2;
    // The measured west segment's endpoint-derived normal points away from
    // the curved-walkway/courtyard side visible in the fixed proof. Reverse
    // only that local facade frame so the inferred west grid is emitted on the
    // same physical courtyard-facing end plane as the east evidence; measured
    // wall geometry, plinths, and collision ownership are unchanged.
    const facadeFrame = door ? spec.frame : { ...spec.frame, nx: -spec.frame.nx, nz: -spec.frame.nz };
    for (let column = 0; column < END_WALL_WINDOW_COLUMNS; column += 1) {
      const along = firstAlong + column * bayPitch;
      const doorReplacesThisOpening = door && column === 1;
      for (let row = 0; row < END_WALL_WINDOW_ROWS; row += 1) {
        if (doorReplacesThisOpening && row === 0) continue;
        const centerY = END_WALL_FIRST_WINDOW_CENTER_Y + row * FLOOR_PITCH;
        // End-wall photography keeps a clear white frame on every floor. Use
        // a bounded 0.14 m casing margin and full pale trim tint here only;
        // the shared/global punched-window calibration remains unchanged.
        pushPunchedWindow(solid, glazing, facadeFrame, along, centerY, row === 0, true, 0.14, 1.0);
        punchedWindows += 1;
        if (row === 0) walkingScaleReveals += 1;
      }
      if (door) {
        // Conservative east-only horizontal attic slit/vent read: one plain
        // narrow dark panel per bay, with no casing/depth or square-window
        // fiction. It stays below the unchanged pale roofline trim.
        pushPanel(solid, facadeFrame, along, END_WALL_ATTIC_SLIT_CENTER_Y, END_WALL_ATTIC_SLIT_WIDTH, END_WALL_ATTIC_SLIT_HEIGHT, 0.026, WINDOW_DARK, 0.72);
        atticSlitOpenings += 1;
      }
      if (!doorReplacesThisOpening) continue;

      // One narrow door-scale dark opening, not a storefront. The upper card
      // uses the same visually recessed plane as the punched windows. Because
      // the unchanged court-contact plinth projects 0.25 m across the lowest
      // band, a second exactly aligned narrow casing/glass pair continues the
      // opening across only that plinth band; this is a visual aperture
      // continuation, not hardware, stairs, rails, signage, or extra width.
      const doorHeight = END_WALL_DOOR_TOP_Y - END_WALL_DOOR_BOTTOM_Y;
      const doorCenterY = (END_WALL_DOOR_TOP_Y + END_WALL_DOOR_BOTTOM_Y) / 2;
      pushPanel(solid, facadeFrame, along, doorCenterY, END_WALL_DOOR_WIDTH + 0.28, doorHeight + 0.28, 0.018, TRIM_WHITE, 1.0);
      pushPanel(glazing, facadeFrame, along, doorCenterY, END_WALL_DOOR_WIDTH, doorHeight, 0.034, MEMGYM_GLASS, 0.48);
      const plinthHeight = END_WALL_DOOR_PLINTH_TOP_Y - END_WALL_DOOR_BOTTOM_Y;
      const plinthCenterY = (END_WALL_DOOR_PLINTH_TOP_Y + END_WALL_DOOR_BOTTOM_Y) / 2;
      pushPanel(solid, facadeFrame, along, plinthCenterY, END_WALL_DOOR_WIDTH + 0.28, plinthHeight, 0.258, TRIM_WHITE, 0.94);
      pushPanel(glazing, facadeFrame, along, plinthCenterY, END_WALL_DOOR_WIDTH, plinthHeight, 0.272, MEMGYM_GLASS, 0.42);
      doorOpenings += 1;
    }
  }
  return {
    segments,
    columnsPerSegment: END_WALL_WINDOW_COLUMNS,
    rowsPerSegment: END_WALL_WINDOW_ROWS,
    punchedWindows,
    walkingScaleReveals,
    doorOpenings,
    atticSlitOpenings,
    serviceMassesLeftSolid: Math.max(0, NEW_CABELL_SOLID_ROUTE_WALL_SEGMENTS.length - 1),
  };
}

function pushProjectingHorizontalCourse(
  solid: ReturnType<typeof createSink>,
  frame: FacadeFrame,
  centerY: number,
  height: number,
  projection: number,
  hex: number,
  tint: number,
): void {
  const width = Math.max(0.5, frame.length - 0.42);
  const half = width / 2;
  const topY = centerY + height / 2;
  const bottomY = centerY - height / 2;
  // The vertical front is the visible shadow-casting face. Above walking eye
  // height the physically important closure is the underside, not the hidden
  // top: it catches the shadowed return that makes the course project rather
  // than reading as a coplanar stripe. The low water-table/plinth keeps its
  // visible top bearing plane instead.
  const underside = centerY > 2.5;
  const closureY = underside ? bottomY : topY;
  pushPanel(solid, frame, 0, centerY, width, height, projection, hex, tint);
  pushOrientedQuad(
    solid,
    facadePoint3(frame, -half, 0.012, closureY),
    facadePoint3(frame, half, 0.012, closureY),
    facadePoint3(frame, half, projection, closureY),
    facadePoint3(frame, -half, projection, closureY),
    [0, underside ? -1 : 1, 0],
    hex,
    underside ? Math.max(0.58, tint - 0.24) : Math.min(1.04, tint + 0.05),
  );
}

function pushCourtyardPier(
  solid: ReturnType<typeof createSink>,
  frame: FacadeFrame,
  along: number,
  baseY = 1.22,
  width = 0.68,
  outerOutward = 0.42,
): void {
  // Full-height shallow pilasters break the court's otherwise continuous brick
  // plates into built masonry bays. Only exposed front and side faces are
  // emitted; backs are coincident with the measured wall shell and top/bottom
  // faces are hidden by the eave/plinth junctions.
  const innerOutward = 0.014;
  const y0 = baseY;
  const y1 = LIDAR_EAVE_HEIGHT - 0.48;
  pushPanel(solid, frame, along, (y0 + y1) / 2, width, y1 - y0, outerOutward, BRICK_DARK, 0.98);
  for (const side of [-1, 1]) {
    pushFacadeDepthQuad(
      solid,
      frame,
      along + side * width / 2,
      y0,
      y1,
      innerOutward,
      outerOutward,
      side,
      BRICK_DARK,
      side < 0 ? 0.68 : 0.78,
    );
  }
}

const COURTYARD_LONG_WALL_BAYS = 6;
const COURTYARD_LARGE_WINDOW_ROWS = 4;
const COURTYARD_WINDOW_VERTICAL_PITCH = 3.4;
const COURTYARD_LARGE_WINDOW_WIDTH_NARROW = 2.35;
const COURTYARD_LARGE_WINDOW_WIDTH_WIDE = 2.85;
const COURTYARD_LARGE_WINDOW_HEIGHT = 2.05;
const COURTYARD_WINDOW_CASING = 0.11;
const COURTYARD_WINDOW_GLASS_OUTWARD = 0.055;
const COURTYARD_WINDOW_BLIND_OUTWARD = 0.067;
const COURTYARD_WINDOW_SASH_OUTWARD = 0.091;
const COURTYARD_WINDOW_CASING_OUTWARD = 0.18;
const COURTYARD_WINDOW_SILL_OUTWARD = 0.25;
const COURTYARD_FIRST_LARGE_WINDOW_CENTER_Y = 3.55;
const COURTYARD_UPPER_WINDOW_WIDTH = 2.1;
const COURTYARD_UPPER_WINDOW_HEIGHT = 1.18;

interface CourtyardPunchedRhythmSummary {
  readonly longSegments: number;
  readonly baysPerSegment: number;
  readonly largeRowsPerSegment: number;
  readonly largeOpenings: number;
  readonly upperOpenings: number;
  readonly bayPitchMeters: number;
  readonly narrowLargeWindowWidthMeters: number;
  readonly wideLargeWindowWidthMeters: number;
  readonly largeWindowHeightMeters: number;
  readonly verticalPitchMeters: number;
  readonly casingMeters: number;
  readonly revealDepthMeters: number;
  readonly sillProjectionMeters: number;
  readonly walkingScaleReveals: number;
}

function pushBeveledCourtyardCasingSide(
  solid: ReturnType<typeof createSink>,
  frame: FacadeFrame,
  along: number,
  side: number,
  windowWidth: number,
  y0: number,
  y1: number,
): void {
  // Replacement-first depth construction: this one sheared quad is both the
  // slim pale exterior casing and the masonry reveal. Its inner arris meets the
  // punched opening at the recessed glass plane while its outer arris reaches
  // the proud casing plane, avoiding the former floating front-only strip.
  const half = windowWidth / 2;
  const innerAlong = along + side * half;
  const outerAlong = along + side * (half + COURTYARD_WINDOW_CASING);
  const inner = COURTYARD_WINDOW_GLASS_OUTWARD;
  const outer = COURTYARD_WINDOW_CASING_OUTWARD;
  const depth = outer - inner;
  const normalLength = Math.hypot(depth, COURTYARD_WINDOW_CASING);
  pushOrientedQuad(
    solid,
    facadePoint3(frame, innerAlong, inner, y0),
    facadePoint3(frame, outerAlong, outer, y0),
    facadePoint3(frame, outerAlong, outer, y1),
    facadePoint3(frame, innerAlong, inner, y1),
    [
      (frame.nx * COURTYARD_WINDOW_CASING - frame.tx * side * depth) / normalLength,
      0,
      (frame.nz * COURTYARD_WINDOW_CASING - frame.tz * side * depth) / normalLength,
    ],
    TRIM_WHITE,
    side < 0 ? 0.76 : 0.84,
  );
}

function pushContinuousPunchedWindowCourses(
  solid: ReturnType<typeof createSink>,
  frame: FacadeFrame,
  courseWidth: number,
  y0: number,
  y1: number,
  includeHeadReveal: boolean,
): void {
  const half = courseWidth / 2;
  // Aggregated pale head/sill faces are deliberate cost-by-redesign construction:
  // one continuous narrow cast strip serves all six aligned punched openings in
  // a row instead of paying for four separate applique frame rectangles around
  // every opening. They remain shallow mineral casing/sill pieces, not dark
  // floor-by-floor brick string courses.
  pushPanel(solid, frame, 0, y1 + COURTYARD_WINDOW_CASING / 2, courseWidth, COURTYARD_WINDOW_CASING, COURTYARD_WINDOW_CASING_OUTWARD, COURTYARD_STONE_FACE, 0.92);
  pushPanel(solid, frame, 0, y0 - COURTYARD_WINDOW_CASING / 2, courseWidth, COURTYARD_WINDOW_CASING, COURTYARD_WINDOW_SILL_OUTWARD, COURTYARD_STONE_CAP, 0.98);
  // The underside of the head strip is the principal walking-scale reveal: it
  // physically spans from the separated glazing plane to the deeper casing face,
  // so the rhythm reads as punched construction rather than coplanar decoration.
  if (!includeHeadReveal) return;
  pushOrientedQuad(
    solid,
    facadePoint3(frame, -half, COURTYARD_WINDOW_GLASS_OUTWARD, y1),
    facadePoint3(frame, half, COURTYARD_WINDOW_GLASS_OUTWARD, y1),
    facadePoint3(frame, half, COURTYARD_WINDOW_CASING_OUTWARD, y1),
    facadePoint3(frame, -half, COURTYARD_WINDOW_CASING_OUTWARD, y1),
    [0, -1, 0],
    COURTYARD_STONE_FACE,
    0.62,
  );
}

/** Evidence-bounded inner-court punched-window rhythm on the two measured
 * 29.585 m long walls only. Counts and wall registration are direct/derived.
 * Daylight and dusk courtyard evidence shows two related punched-window
 * families rather than one identical sheet: the west/receding long wall reads
 * materially narrower, while the east/right long wall carries broader composite
 * openings with cream lined shades above a lower three-lite sash. Separate
 * narrow end-wall double-hung evidence confirms that the courtyard is not a
 * single-width system, but that end-wall family is not extrapolated onto these
 * long walls. Exact surveyed dimensions are unresolved; 2.35/2.85 x 2.05 m is
 * restrained bounded inference from the brick module and visible sash
 * proportions, not a window-by-window survey. */
function pushCourtyardFacadeBands(
  solid: ReturnType<typeof createSink>,
  glazing: ReturnType<typeof createSink>,
  cx: number,
  cz: number,
): CourtyardPunchedRhythmSummary {
  let longSegments = 0;
  let largeOpenings = 0;
  let upperOpenings = 0;
  let walkingScaleReveals = 0;
  let bayPitchMeters = 0;
  for (const spec of courtyardWallSpecs(cx, cz)) {
    if (spec.length < 15) continue;
    longSegments += 1;
    const wallIndex = longSegments - 1;
    const largeWindowWidth = wallIndex === 0 ? COURTYARD_LARGE_WINDOW_WIDTH_NARROW : COURTYARD_LARGE_WINDOW_WIDTH_WIDE;
    bayPitchMeters = spec.length / COURTYARD_LONG_WALL_BAYS;
    const firstCenterAlong = -spec.length / 2 + bayPitchMeters / 2;
    const rhythmWidth = (COURTYARD_LONG_WALL_BAYS - 1) * bayPitchMeters + largeWindowWidth + COURTYARD_WINDOW_CASING * 2;
    walkingScaleReveals += 1;
    for (let row = 0; row < COURTYARD_LARGE_WINDOW_ROWS; row += 1) {
      const centerY = COURTYARD_FIRST_LARGE_WINDOW_CENTER_Y + row * COURTYARD_WINDOW_VERTICAL_PITCH;
      const y0 = centerY - COURTYARD_LARGE_WINDOW_HEIGHT / 2;
      const y1 = centerY + COURTYARD_LARGE_WINDOW_HEIGHT / 2;
      pushContinuousPunchedWindowCourses(solid, spec.frame, rhythmWidth, y0, y1, row === 0);
      const lowerHeight = COURTYARD_LARGE_WINDOW_HEIGHT * 0.4;
      const divisionY = y0 + lowerHeight;
      for (let bay = 0; bay < COURTYARD_LONG_WALL_BAYS; bay += 1) {
        const along = firstCenterAlong + bay * bayPitchMeters;
        const glassWidth = largeWindowWidth - 0.04;
        // Courtyard evidence is a repeatable physical sash hierarchy rather
        // than a uniform glass sheet: a dark lower three-lite sliding/open
        // band, a thick pale transom rail, and cream lined shades above it.
        // The same photograph also shows minority full-drop and raised-shade
        // states. Those two documented states are distributed as a stable
        // row/bay pattern; no warm dusk emission or per-window novel detail is
        // invented. Exact slat spacing and sash profiles remain bounded
        // inference, so the strips are deliberately broad and restrained.
        const fullDrop = (row + bay * 2 + wallIndex) % 7 === 0;
        const raisedDrop = !fullDrop && (row * 2 + bay + wallIndex) % 5 === 0;
        const blindDrop = fullDrop ? 0.86 : raisedDrop ? 0.52 : 0.6;
        const blindBottomY = y1 - COURTYARD_LARGE_WINDOW_HEIGHT * blindDrop;
        const blindHeight = y1 - blindBottomY;
        pushPanel(glazing, spec.frame, along, (y0 + divisionY) / 2, glassWidth, lowerHeight, COURTYARD_WINDOW_GLASS_OUTWARD, MEMGYM_GLASS, 0.42);
        // Three coplanar-but-nonoverlapping tonal bands cost exactly the same
        // six triangles as one blind card plus two raised slat strips. Resetting
        // the vertical tone at each band boundary gives a restrained linen/
        // venetian line rhythm at walking scale without boarded-up blank cards,
        // barcode striping, textures, or extra draw ownership.
        for (let band = 0; band < 3; band += 1) {
          const bandTopY = y1 - blindHeight * (band / 3);
          const bandBottomY = y1 - blindHeight * ((band + 1) / 3);
          pushVerticalTonePanel(
            solid,
            spec.frame,
            along,
            (bandBottomY + bandTopY) / 2,
            glassWidth,
            bandTopY - bandBottomY,
            COURTYARD_WINDOW_BLIND_OUTWARD,
            TRIM_WHITE,
            fullDrop ? 0.68 : 0.74,
            fullDrop ? 0.8 : 0.87,
          );
        }
        // The lower band is a three-lite sash in the close courtyard evidence.
        // Two interior meeting stiles plus the continuous sill/head courses
        // carry that division without a coplanar applique grid.
        pushPanel(solid, spec.frame, along, divisionY, glassWidth + 0.02, 0.095, COURTYARD_WINDOW_SASH_OUTWARD, TRIM_WHITE, 0.94);
        for (const muntinOffset of [-glassWidth / 6, glassWidth / 6]) {
          pushPanel(
            solid,
            spec.frame,
            along + muntinOffset,
            (y0 + divisionY) / 2,
            0.085,
            lowerHeight - 0.1,
            COURTYARD_WINDOW_SASH_OUTWARD,
            TRIM_WHITE,
            0.9,
          );
        }
        for (const side of [-1, 1]) {
          pushBeveledCourtyardCasingSide(solid, spec.frame, along, side, largeWindowWidth, y0, y1);
        }
        largeOpenings += 1;
      }
    }

    const upperCenterY = COURTYARD_FIRST_LARGE_WINDOW_CENTER_Y + COURTYARD_LARGE_WINDOW_ROWS * COURTYARD_WINDOW_VERTICAL_PITCH;
    const upperY0 = upperCenterY - COURTYARD_UPPER_WINDOW_HEIGHT / 2;
    const upperY1 = upperCenterY + COURTYARD_UPPER_WINDOW_HEIGHT / 2;
    const upperRhythmWidth = (COURTYARD_LONG_WALL_BAYS - 1) * bayPitchMeters + COURTYARD_UPPER_WINDOW_WIDTH + COURTYARD_WINDOW_CASING * 2;
    pushContinuousPunchedWindowCourses(solid, spec.frame, upperRhythmWidth, upperY0, upperY1, false);
    for (let bay = 0; bay < COURTYARD_LONG_WALL_BAYS; bay += 1) {
      const along = firstCenterAlong + bay * bayPitchMeters;
      // One simplified smaller upper opening row is direct visible evidence.
      // Exact sash sizes remain bounded inference. A cost-neutral vertical tone
      // card replaces the former cyan sticker: darker toward the lower sash and
      // pale linen above, consistent with the same shaded punched-window family
      // but without spending large-opening transom/stile triangles at roofline.
      pushVerticalTonePanel(
        solid,
        spec.frame,
        along,
        upperCenterY,
        COURTYARD_UPPER_WINDOW_WIDTH,
        COURTYARD_UPPER_WINDOW_HEIGHT,
        COURTYARD_WINDOW_BLIND_OUTWARD,
        TRIM_WHITE,
        0.42,
        0.82,
      );
      upperOpenings += 1;
    }
  }
  return {
    longSegments,
    baysPerSegment: COURTYARD_LONG_WALL_BAYS,
    largeRowsPerSegment: COURTYARD_LARGE_WINDOW_ROWS,
    largeOpenings,
    upperOpenings,
    bayPitchMeters,
    narrowLargeWindowWidthMeters: COURTYARD_LARGE_WINDOW_WIDTH_NARROW,
    wideLargeWindowWidthMeters: COURTYARD_LARGE_WINDOW_WIDTH_WIDE,
    largeWindowHeightMeters: COURTYARD_LARGE_WINDOW_HEIGHT,
    verticalPitchMeters: COURTYARD_WINDOW_VERTICAL_PITCH,
    casingMeters: COURTYARD_WINDOW_CASING,
    revealDepthMeters: COURTYARD_WINDOW_CASING_OUTWARD - COURTYARD_WINDOW_GLASS_OUTWARD,
    sillProjectionMeters: COURTYARD_WINDOW_SILL_OUTWARD - COURTYARD_WINDOW_CASING_OUTWARD,
    walkingScaleReveals,
  };
}

function pushCourtyardMasonryRelief(
  solid: ReturnType<typeof createSink>,
  cx: number,
  cz: number,
): { plinthSegments: number; rooflineTrimSegments: number; stringCourses: number; piers: number } {
  let plinthSegments = 0;
  let rooflineTrimSegments = 0;
  for (const spec of courtyardWallSpecs(cx, cz)) {
    // The lower court finish is about 1.2 m above the building pad datum, so
    // the original buried base band is replaced visually by a court-contact
    // plinth and a projecting water-table course at the measured wall plane.
    pushPanel(solid, spec.frame, 0, 1.62, Math.max(0.5, spec.frame.length - 0.42), 0.82, 0.25, BRICK_DARK, 0.92);
    plinthSegments += 1;
    // Replacement-first ownership: the unsupported dark floor-by-floor string
    // grid and fabricated full-height pilasters are gone. Only the shallow pale
    // roofline trim visible in the renovation evidence remains; its exact
    // profile is unresolved bounded inference rather than a measured cornice.
    pushPanel(solid, spec.frame, 0, 18.12, Math.max(0.5, spec.frame.length - 0.42), 0.24, 0.24, COURTYARD_STONE_CAP, 0.96);
    rooflineTrimSegments += 1;
  }
  return { plinthSegments, rooflineTrimSegments, stringCourses: 0, piers: 0 };
}

function pushSlopedRoutePlinth(
  solid: ReturnType<typeof createSink>,
  frame: FacadeFrame,
  terrain: TerrainSampler,
  cx: number,
  cz: number,
  padBase: number,
): void {
  // Solid route walls cross the steep west/south grade. A constant lower-court
  // datum would either float or bury the base, so the water-table here is a
  // single shallow sloped masonry strip constrained to sampled ground at the
  // measured wall ends. It is visual foundation contact only; terrain and
  // collision are unchanged.
  const half = frame.length / 2 - 0.24;
  const projection = 0.2;
  const endpoints = [-half, half].map((along) => {
    const local = facadePoint3(frame, along, 0, 0);
    const groundY = terrain.sampleHeight(local[0] + cx, local[2] + cz) - padBase;
    return { along, bottomY: groundY - 0.07, topY: groundY + 0.52 };
  });
  const a = endpoints[0]!;
  const b = endpoints[1]!;
  const point = (along: number, outward: number, y: number) => facadePoint3(frame, along, outward, y);
  pushOrientedQuad(
    solid,
    point(a.along, projection, a.bottomY),
    point(b.along, projection, b.bottomY),
    point(b.along, projection, b.topY),
    point(a.along, projection, a.topY),
    [frame.nx, 0, frame.nz],
    BRICK_DARK,
    0.9,
  );
  pushOrientedQuad(
    solid,
    point(a.along, 0.012, a.topY),
    point(b.along, 0.012, b.topY),
    point(b.along, projection, b.topY),
    point(a.along, projection, a.topY),
    [0, 1, 0],
    BRICK_DARK,
    0.98,
  );
}

function pushSolidRouteWallMasonry(
  solid: ReturnType<typeof createSink>,
  terrain: TerrainSampler | undefined,
  cx: number,
  cz: number,
  padBase: number,
): { wallSegments: number; slopedPlinthSegments: number; courtPlinthSegments: number; stringCourses: number; piers: number; paleRooflineTrimSegments: number } {
  if (!terrain) return { wallSegments: 0, slopedPlinthSegments: 0, courtPlinthSegments: 0, stringCourses: 0, piers: 0, paleRooflineTrimSegments: 0 };
  let wallSegments = 0;
  let slopedPlinthSegments = 0;
  let courtPlinthSegments = 0;
  const stringCourses = 0;
  const piers = 0;
  let paleRooflineTrimSegments = 0;
  const masonrySpecs = [
    ...solidRouteWallSpecs(cx, cz).map((spec) => ({ spec, courtContact: false })),
    ...courtSolidReturnWallSpecs(cx, cz).map((spec) => ({ spec, courtContact: true })),
  ];
  for (const { spec, courtContact } of masonrySpecs) {
    if (courtContact) {
      // The east solid return is the central end wall in the fixed inner-
      // court view. Its walking surface is the lower court, not exterior grade,
      // so its base is a true court-contact plinth rather than a terrain strip.
      pushProjectingHorizontalCourse(solid, spec.frame, 1.62, 0.82, 0.25, BRICK_DARK, 0.92);
      courtPlinthSegments += 1;
    } else {
      pushSlopedRoutePlinth(solid, spec.frame, terrain, cx, cz, padBase);
      slopedPlinthSegments += 1;
    }
    // The primary bar end walls receive their evidence-bounded punched grids
    // separately below. This masonry pass remains limited to the physically
    // grounded base and one shallow pale roofline trim course; the unresolved
    // further-west service/stair masses stay otherwise plain, with no
    // fabricated full-height pilasters, dark floor-by-floor string courses, or
    // invented ornamental grid relief.
    pushProjectingHorizontalCourse(solid, spec.frame, 18.12, 0.24, 0.24, COURTYARD_STONE_CAP, 0.96);
    paleRooflineTrimSegments += 1;
    wallSegments += 1;
  }
  return { wallSegments, slopedPlinthSegments, courtPlinthSegments, stringCourses, piers, paleRooflineTrimSegments };
}

type CourtAxis = ReturnType<typeof majorAxis>;

function courtUv(axis: CourtAxis, point: Vec2): Vec2 {
  const rx = point[0] - axis.center[0];
  const rz = point[1] - axis.center[1];
  return [rx * axis.dirX + rz * axis.dirZ, rx * -axis.dirZ + rz * axis.dirX];
}

function courtXz(axis: CourtAxis, u: number, v: number): Vec2 {
  const vx = -axis.dirZ;
  const vz = axis.dirX;
  return [
    axis.center[0] + u * axis.dirX + v * vx,
    axis.center[1] + u * axis.dirZ + v * vz,
  ];
}

function clipUvHalfPlane(points: readonly Vec2[], coordinate: 0 | 1, threshold: number, keepGreater: boolean): Vec2[] {
  if (points.length === 0) return [];
  const inside = (point: Vec2): boolean => keepGreater ? point[coordinate] >= threshold - 1e-7 : point[coordinate] <= threshold + 1e-7;
  const intersection = (a: Vec2, b: Vec2): Vec2 => {
    const av = a[coordinate];
    const bv = b[coordinate];
    const denominator = Math.abs(bv - av) < 1e-9 ? 1e-9 : bv - av;
    const t = clamp((threshold - av) / denominator, 0, 1);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  const output: Vec2[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index]!;
    const b = points[(index + 1) % points.length]!;
    const aInside = inside(a);
    const bInside = inside(b);
    if (aInside && bInside) {
      output.push(b);
    } else if (aInside && !bInside) {
      output.push(intersection(a, b));
    } else if (!aInside && bInside) {
      output.push(intersection(a, b), b);
    }
  }
  return output;
}

function clipUvRect(points: readonly Vec2[], u0: number, v0: number, u1: number, v1: number): Vec2[] {
  let output = [...points];
  output = clipUvHalfPlane(output, 0, u0, true);
  output = clipUvHalfPlane(output, 0, u1, false);
  output = clipUvHalfPlane(output, 1, v0, true);
  output = clipUvHalfPlane(output, 1, v1, false);
  return output;
}

function planarArea(points: readonly Vec2[]): number {
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index]!;
    const b = points[(index + 1) % points.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(area) / 2;
}

interface RibbonOffsetFrame {
  readonly dx: number;
  readonly dz: number;
  readonly nx: number;
  readonly nz: number;
}

function ribbonSegmentFrames(points: readonly Vec2[]): RibbonOffsetFrame[] {
  const frames: RibbonOffsetFrame[] = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index]!;
    const b = points[index + 1]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < 1e-7) continue;
    const dx = (b[0] - a[0]) / length;
    const dz = (b[1] - a[1]) / length;
    frames.push({ dx, dz, nx: dz, nz: -dx });
  }
  return frames;
}

function joinedRibbonOffset(
  point: Vec2,
  before: RibbonOffsetFrame,
  after: RibbonOffsetFrame,
  side: 1 | -1,
  halfWidth: number,
): Vec2 {
  // Same miter join rule as render-time flat ribbons. The court arris is cut
  // against the actual measured walking-ribbon footprint, not a capsule guess.
  const denominator = before.dx * after.dz - before.dz * after.dx;
  let ox = before.nx * side * halfWidth;
  let oz = before.nz * side * halfWidth;
  if (Math.abs(denominator) > 1e-7) {
    const rx = (after.nx - before.nx) * side * halfWidth;
    const rz = (after.nz - before.nz) * side * halfWidth;
    const along = (rx * after.dz - rz * after.dx) / denominator;
    ox += before.dx * along;
    oz += before.dz * along;
  }
  const length = Math.hypot(ox, oz);
  const cap = halfWidth * 2.15;
  if (length > cap) {
    ox = (ox / length) * cap;
    oz = (oz / length) * cap;
  }
  return [point[0] + ox, point[1] + oz];
}

function measuredRibbonSides(points: readonly Vec2[], width: number): { positive: Vec2[]; negative: Vec2[] } {
  const frames = ribbonSegmentFrames(points);
  const halfWidth = width / 2;
  const positive: Vec2[] = [];
  const negative: Vec2[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index]!;
    if (index === 0) {
      const frame = frames[0]!;
      positive.push([point[0] + frame.nx * halfWidth, point[1] + frame.nz * halfWidth]);
      negative.push([point[0] - frame.nx * halfWidth, point[1] - frame.nz * halfWidth]);
    } else if (index === points.length - 1) {
      const frame = frames[frames.length - 1]!;
      positive.push([point[0] + frame.nx * halfWidth, point[1] + frame.nz * halfWidth]);
      negative.push([point[0] - frame.nx * halfWidth, point[1] - frame.nz * halfWidth]);
    } else {
      positive.push(joinedRibbonOffset(point, frames[index - 1]!, frames[index]!, 1, halfWidth));
      negative.push(joinedRibbonOffset(point, frames[index - 1]!, frames[index]!, -1, halfWidth));
    }
  }
  return { positive, negative };
}

export function measuredRibbonFootprint(points: readonly Vec2[], width: number): Vec2[] {
  if (points.length < 2 || width <= 0) return [];
  const { positive, negative } = measuredRibbonSides(points, width);
  return [...positive, ...negative.reverse()];
}

export interface NewCabellPlantingBedConstruction {
  readonly spec: NewCabellPlantingBedSpec;
  readonly centerline: Vec2[];
  readonly frames: CourtyardPathFrame[];
  readonly positiveEdge: Vec2[];
  readonly negativeEdge: Vec2[];
  readonly footprint: Vec2[];
  readonly ownershipPieces: Vec2[][];
  readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

function dedupeChainages(chainages: readonly number[]): number[] {
  const sorted = [...chainages].sort((a, b) => a - b);
  const result: number[] = [];
  for (const chainage of sorted) {
    if (result.length === 0 || chainage - result[result.length - 1]! > 0.045) result.push(chainage);
  }
  return result;
}

export function newCabellPlantingBedConstruction(spec: NewCabellPlantingBedSpec, terrain?: TerrainSampler): NewCabellPlantingBedConstruction {
  const walkwayPoints = NEW_CABELL_CURVED_WALKWAY_PROFILE.map((point) => [point.x, point.z] as Vec2);
  const segmentFrames = ribbonSegmentFrames(walkwayPoints);
  const { cumulative, total } = curvedWalkwayChainages();
  const startChainage = spec.startFraction * total;
  const endChainage = spec.endFraction * total;
  const breakpoints = [startChainage, endChainage];
  for (let index = 1; index < cumulative.length - 1; index += 1) {
    const chainage = cumulative[index]!;
    if (chainage > startChainage + 1e-6 && chainage < endChainage - 1e-6) breakpoints.push(chainage);
  }
  breakpoints.sort((a, b) => a - b);
  const chainages: number[] = [];
  for (let index = 0; index < breakpoints.length - 1; index += 1) {
    const intervalStart = breakpoints[index]!;
    const intervalEnd = breakpoints[index + 1]!;
    const divisions = Math.max(1, Math.ceil((intervalEnd - intervalStart) / spec.maxStationSpacingMeters));
    for (let division = 0; division < divisions; division += 1) {
      chainages.push(intervalStart + (intervalEnd - intervalStart) * (division / divisions));
    }
  }
  chainages.push(endChainage);

  const side = spec.lateralCenterMeters >= 0 ? 1 as const : -1 as const;
  const lateralMagnitude = Math.abs(spec.lateralCenterMeters);
  const centerlinePointAt = (chainage: number, lateralMeters: number): Vec2 => {
    const sample = sampleCurvedWalkwayAtChainage(chainage);
    const pointSide = lateralMeters >= 0 ? 1 as const : -1 as const;
    if (sample.vertexIndex !== null) {
      const vertex = walkwayPoints[sample.vertexIndex]!;
      const before = segmentFrames[sample.vertexIndex - 1]!;
      const after = segmentFrames[sample.vertexIndex]!;
      return joinedRibbonOffset(vertex, before, after, pointSide, Math.abs(lateralMeters));
    }
    return [
      sample.x + sample.nx * lateralMeters,
      sample.z + sample.nz * lateralMeters,
    ];
  };

  // Measured vertices are mandatory arris breakpoints, but they are not a
  // permission to chord across the north-connector grade transition. Where the
  // authoritative terrain is nonlinear along a long straight chainage span,
  // recursively split that span only until the linearly interpolated bed
  // surface tracks the grade closely. Flat court spans remain deliberately
  // sparse, so the cost is paid exactly where conformance requires it.
  const baseChainages = dedupeChainages(chainages);
  let adaptedChainages = baseChainages;
  if (terrain) {
    const lateralProbes = [
      spec.lateralCenterMeters - spec.widthMeters / 2,
      spec.lateralCenterMeters,
      spec.lateralCenterMeters + spec.widthMeters / 2,
    ];
    const heightAt = (chainage: number, lateral: number): number => {
      const point = centerlinePointAt(chainage, lateral);
      return terrain.sampleHeight(point[0], point[1]);
    };
    const refineSpan = (start: number, end: number, depth: number, output: number[]): void => {
      const middle = (start + end) / 2;
      let maximumError = 0;
      for (const lateral of lateralProbes) {
        const startY = heightAt(start, lateral);
        const endY = heightAt(end, lateral);
        const middleY = heightAt(middle, lateral);
        maximumError = Math.max(maximumError, Math.abs(middleY - (startY + endY) / 2));
      }
      if (maximumError > 0.025 && end - start > 0.28 && depth < 7) {
        refineSpan(start, middle, depth + 1, output);
        refineSpan(middle, end, depth + 1, output);
      } else {
        output.push(end);
      }
    };
    adaptedChainages = [baseChainages[0]!];
    for (let index = 0; index < baseChainages.length - 1; index += 1) {
      refineSpan(baseChainages[index]!, baseChainages[index + 1]!, 0, adaptedChainages);
    }
  }

  const centerline: Vec2[] = [];
  const elevations: number[] = [];
  for (const chainage of dedupeChainages(adaptedChainages)) {
    centerline.push(centerlinePointAt(chainage, spec.lateralCenterMeters));
    elevations.push(sampleCurvedWalkwayAtChainage(chainage).y);
  }

  const frames = centerline.map((point, index) => {
    const before = centerline[Math.max(0, index - 1)]!;
    const after = centerline[Math.min(centerline.length - 1, index + 1)]!;
    const length = Math.max(1e-7, Math.hypot(after[0] - before[0], after[1] - before[1]));
    const dx = (after[0] - before[0]) / length;
    const dz = (after[1] - before[1]) / length;
    return {
      x: point[0],
      z: point[1],
      y: elevations[index]!,
      dx,
      dz,
      nx: dz,
      nz: -dx,
    };
  });
  const sides = measuredRibbonSides(centerline, spec.widthMeters);
  const footprint = [...sides.positive, ...[...sides.negative].reverse()];
  const ownershipCenterline = centerline.filter((point, index) => {
    if (index === 0 || index === centerline.length - 1) return true;
    const before = centerline[index - 1]!;
    const after = centerline[index + 1]!;
    const abx = point[0] - before[0];
    const abz = point[1] - before[1];
    const acx = after[0] - before[0];
    const acz = after[1] - before[1];
    const scale = Math.max(1e-9, Math.hypot(abx, abz) * Math.hypot(acx, acz));
    return Math.abs(abx * acz - abz * acx) / scale > 1e-7;
  });
  const ownershipSides = measuredRibbonSides(ownershipCenterline, spec.widthMeters);
  const ownershipPieces: Vec2[][] = [];
  for (let index = 0; index < ownershipCenterline.length - 1; index += 1) {
    ownershipPieces.push([
      ownershipSides.positive[index]!,
      ownershipSides.positive[index + 1]!,
      ownershipSides.negative[index + 1]!,
      ownershipSides.negative[index]!,
    ]);
  }
  return {
    spec,
    centerline,
    frames,
    positiveEdge: sides.positive,
    negativeEdge: sides.negative,
    footprint,
    ownershipPieces,
    bounds: {
      minX: Math.min(...footprint.map((point) => point[0])),
      maxX: Math.max(...footprint.map((point) => point[0])),
      minZ: Math.min(...footprint.map((point) => point[1])),
      maxZ: Math.max(...footprint.map((point) => point[1])),
    },
  };
}

export function newCabellPlantingBedConstructions(terrain?: TerrainSampler): NewCabellPlantingBedConstruction[] {
  return NEW_CABELL_PLANTING_BED_SPECS.map((spec) => newCabellPlantingBedConstruction(spec, terrain));
}

interface ScanBoundary {
  readonly slope: number;
  readonly intercept: number;
  readonly scanZ: number;
  readonly edgeKey: number;
}

interface ScanInterval {
  readonly lower: ScanBoundary;
  readonly upper: ScanBoundary;
}

function scanBoundaryValue(boundary: ScanBoundary, x: number): number {
  return boundary.intercept + boundary.slope * x;
}

function scanPolygonAtX(points: readonly Vec2[], x: number, edgeBase = 0): ScanInterval[] {
  const hits: ScanBoundary[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index]!;
    const b = points[(index + 1) % points.length]!;
    const dx = b[0] - a[0];
    if (Math.abs(dx) < 1e-10) continue;
    if (x <= Math.min(a[0], b[0]) + 1e-9 || x >= Math.max(a[0], b[0]) - 1e-9) continue;
    const t = (x - a[0]) / dx;
    const scanZ = a[1] + (b[1] - a[1]) * t;
    const slope = (b[1] - a[1]) / dx;
    hits.push({ slope, intercept: scanZ - slope * x, scanZ, edgeKey: edgeBase + index });
  }
  hits.sort((a, b) => a.scanZ - b.scanZ);
  const intervals: ScanInterval[] = [];
  for (let index = 0; index + 1 < hits.length; index += 2) {
    intervals.push({ lower: hits[index]!, upper: hits[index + 1]! });
  }
  return intervals;
}

function segmentIntersectionX(a0: Vec2, a1: Vec2, b0: Vec2, b1: Vec2): number | null {
  const adx = a1[0] - a0[0];
  const adz = a1[1] - a0[1];
  const bdx = b1[0] - b0[0];
  const bdz = b1[1] - b0[1];
  const denominator = adx * bdz - adz * bdx;
  if (Math.abs(denominator) < 1e-10) return null;
  const rx = b0[0] - a0[0];
  const rz = b0[1] - a0[1];
  const ta = (rx * bdz - rz * bdx) / denominator;
  const tb = (rx * adz - rz * adx) / denominator;
  if (ta <= 1e-8 || ta >= 1 - 1e-8 || tb <= 1e-8 || tb >= 1 - 1e-8) return null;
  return a0[0] + adx * ta;
}

function unionScanIntervals(intervals: readonly ScanInterval[], x: number): ScanInterval[] {
  const sorted = [...intervals].sort((a, b) => scanBoundaryValue(a.lower, x) - scanBoundaryValue(b.lower, x));
  const merged: ScanInterval[] = [];
  for (const interval of sorted) {
    const last = merged[merged.length - 1];
    if (!last || scanBoundaryValue(interval.lower, x) > scanBoundaryValue(last.upper, x) + 1e-7) {
      merged.push(interval);
    } else if (scanBoundaryValue(interval.upper, x) > scanBoundaryValue(last.upper, x)) {
      merged[merged.length - 1] = { lower: last.lower, upper: interval.upper };
    }
  }
  return merged;
}

function subtractScanIntervals(outer: readonly ScanInterval[], subtractors: readonly ScanInterval[], x: number): ScanInterval[] {
  const result: ScanInterval[] = [];
  for (const interval of outer) {
    let pieces: ScanInterval[] = [interval];
    for (const cut of subtractors) {
      const next: ScanInterval[] = [];
      const cutLower = scanBoundaryValue(cut.lower, x);
      const cutUpper = scanBoundaryValue(cut.upper, x);
      for (const piece of pieces) {
        const pieceLower = scanBoundaryValue(piece.lower, x);
        const pieceUpper = scanBoundaryValue(piece.upper, x);
        if (cutUpper <= pieceLower + 1e-8 || cutLower >= pieceUpper - 1e-8) {
          next.push(piece);
          continue;
        }
        if (cutLower > pieceLower + 1e-8) next.push({ lower: piece.lower, upper: cut.lower });
        if (cutUpper < pieceUpper - 1e-8) next.push({ lower: cut.upper, upper: piece.upper });
      }
      pieces = next;
    }
    result.push(...pieces);
  }
  return result;
}

function clipConvexHalfPlane(points: readonly Vec2[], a: Vec2, b: Vec2, keepPositive: boolean): Vec2[] {
  if (points.length === 0) return [];
  const signedDistance = (point: Vec2): number => (b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0]);
  const inside = (point: Vec2): boolean => keepPositive ? signedDistance(point) >= -1e-8 : signedDistance(point) <= 1e-8;
  const output: Vec2[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const p0 = points[index]!;
    const p1 = points[(index + 1) % points.length]!;
    const d0 = signedDistance(p0);
    const d1 = signedDistance(p1);
    const p0Inside = inside(p0);
    const p1Inside = inside(p1);
    if (p0Inside && p1Inside) {
      output.push(p1);
    } else if (p0Inside !== p1Inside) {
      const denominator = d0 - d1;
      const t = Math.abs(denominator) < 1e-12 ? 0 : clamp(d0 / denominator, 0, 1);
      const intersection: Vec2 = [p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t];
      output.push(intersection);
      if (p1Inside) output.push(p1);
    }
  }
  return output;
}

function subtractConvexPolygon(subject: readonly Vec2[], subtractor: readonly Vec2[]): Vec2[][] {
  if (subject.length < 3 || subtractor.length < 3) return [];
  let carry: Vec2[][] = [[...subject]];
  const completed: Vec2[][] = [];
  for (let edgeIndex = 0; edgeIndex < subtractor.length; edgeIndex += 1) {
    const a = subtractor[edgeIndex]!;
    const b = subtractor[(edgeIndex + 1) % subtractor.length]!;
    const nextCarry: Vec2[][] = [];
    for (const piece of carry) {
      // A convex hole is the intersection of the positive half-planes of its
      // CCW edges. Anything outside any one edge is already outside the hole;
      // only the inside remainder continues to the next edge.
      const outside = clipConvexHalfPlane(piece, a, b, false);
      if (outside.length >= 3 && planarArea(outside) > 1e-7) completed.push(outside);
      const inside = clipConvexHalfPlane(piece, a, b, true);
      if (inside.length >= 3 && planarArea(inside) > 1e-7) nextCarry.push(inside);
    }
    carry = nextCarry;
    if (carry.length === 0) break;
  }
  return completed;
}

function removeCollinearRingVertices(points: readonly Vec2[]): Vec2[] {
  const deduplicated: Vec2[] = [];
  for (const point of points) {
    const last = deduplicated[deduplicated.length - 1];
    if (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) > 1e-8) deduplicated.push(point);
  }
  while (deduplicated.length > 1 && Math.hypot(deduplicated[0]![0] - deduplicated[deduplicated.length - 1]![0], deduplicated[0]![1] - deduplicated[deduplicated.length - 1]![1]) <= 1e-8) deduplicated.pop();
  for (let pass = 0; pass < 4; pass += 1) {
    let removed = false;
    for (let index = 0; index < deduplicated.length && deduplicated.length > 3; index += 1) {
      const before = deduplicated[(index - 1 + deduplicated.length) % deduplicated.length]!;
      const point = deduplicated[index]!;
      const after = deduplicated[(index + 1) % deduplicated.length]!;
      const abx = point[0] - before[0];
      const abz = point[1] - before[1];
      const acx = after[0] - before[0];
      const acz = after[1] - before[1];
      const scale = Math.max(1e-9, Math.hypot(abx, abz) * Math.hypot(acx, acz));
      if (Math.abs(abx * acz - abz * acx) / scale < 2e-8) {
        deduplicated.splice(index, 1);
        removed = true;
      }
    }
    if (!removed) break;
  }
  return deduplicated;
}

function subtractPolygonSet(subject: readonly Vec2[], subtractors: readonly Vec2[][]): Vec2[][] {
  let pieces: Vec2[][] = [[...subject]];
  for (const subtractorRing of subtractors) {
    if (subtractorRing.length < 3) continue;
    const ring = ensureCCW(subtractorRing);
    let convex = true;
    for (let index = 0; index < ring.length; index += 1) {
      const before = ring[(index - 1 + ring.length) % ring.length]!;
      const point = ring[index]!;
      const after = ring[(index + 1) % ring.length]!;
      const abx = point[0] - before[0];
      const abz = point[1] - before[1];
      const acx = after[0] - point[0];
      const acz = after[1] - point[1];
      if (abx * acz - abz * acx < -1e-9) {
        convex = false;
        break;
      }
    }
    const decomposition: Vec2[][] = [];
    if (convex) {
      decomposition.push(ring);
    } else {
      const flat: number[] = [];
      for (const [x, z] of ring) flat.push(x, z);
      const indices = earcut(flat, undefined, 2);
      for (let index = 0; index + 2 < indices.length; index += 3) {
        decomposition.push([indices[index]!, indices[index + 1]!, indices[index + 2]!].map((vertexIndex) => [
          flat[vertexIndex * 2]!,
          flat[vertexIndex * 2 + 1]!,
        ] as Vec2));
      }
    }
    for (const part of decomposition) {
      let hole = part;
      let signed = 0;
      for (let vertex = 0; vertex < hole.length; vertex += 1) {
        const a = hole[vertex]!;
        const b = hole[(vertex + 1) % hole.length]!;
        signed += a[0] * b[1] - b[0] * a[1];
      }
      if (signed < 0) hole = [...hole].reverse();
      const next: Vec2[][] = [];
      const holeMinX = Math.min(...hole.map((point) => point[0]));
      const holeMaxX = Math.max(...hole.map((point) => point[0]));
      const holeMinZ = Math.min(...hole.map((point) => point[1]));
      const holeMaxZ = Math.max(...hole.map((point) => point[1]));
      for (const piece of pieces) {
        const pieceMinX = Math.min(...piece.map((point) => point[0]));
        const pieceMaxX = Math.max(...piece.map((point) => point[0]));
        const pieceMinZ = Math.min(...piece.map((point) => point[1]));
        const pieceMaxZ = Math.max(...piece.map((point) => point[1]));
        const disjoint = pieceMaxX < holeMinX - 1e-8 || pieceMinX > holeMaxX + 1e-8 || pieceMaxZ < holeMinZ - 1e-8 || pieceMinZ > holeMaxZ + 1e-8;
        if (disjoint) {
          next.push(piece);
          continue;
        }
        // Bounding boxes overlap many lattice cells whose actual geometries
        // never meet. Compute the real half-plane intersection before
        // partitioning so distant non-contact holes do not multiply fragments.
        let overlap: Vec2[] = [...piece];
        for (let edgeIndex = 0; edgeIndex < hole.length; edgeIndex += 1) {
          overlap = clipConvexHalfPlane(overlap, hole[edgeIndex]!, hole[(edgeIndex + 1) % hole.length]!, true);
          if (overlap.length < 3) break;
        }
        if (overlap.length >= 3 && planarArea(overlap) > 1e-7) next.push(...subtractConvexPolygon(piece, hole));
        else next.push(piece);
      }
      pieces = next;
      if (pieces.length === 0) return [];
    }
  }
  return pieces.map((piece) => removeCollinearRingVertices(piece)).filter((piece) => piece.length >= 3 && planarArea(piece) > 1e-6);
}

export function polygonDifferenceByVerticalDecomposition(outer: readonly Vec2[], subtractors: readonly Vec2[][]): Vec2[][] {
  if (outer.length < 3) return [];
  const polygons = [outer, ...subtractors.filter((polygon) => polygon.length >= 3)];
  const criticalX: number[] = [];
  const edges: Array<readonly [Vec2, Vec2]> = [];
  for (const polygon of polygons) {
    for (let index = 0; index < polygon.length; index += 1) {
      const a = polygon[index]!;
      const b = polygon[(index + 1) % polygon.length]!;
      criticalX.push(a[0]);
      edges.push([a, b]);
    }
  }
  for (let aIndex = 0; aIndex < edges.length; aIndex += 1) {
    for (let bIndex = aIndex + 1; bIndex < edges.length; bIndex += 1) {
      const x = segmentIntersectionX(edges[aIndex]![0], edges[aIndex]![1], edges[bIndex]![0], edges[bIndex]![1]);
      if (x !== null) criticalX.push(x);
    }
  }
  criticalX.sort((a, b) => a - b);
  const uniqueX: number[] = [];
  for (const x of criticalX) {
    if (uniqueX.length === 0 || x - uniqueX[uniqueX.length - 1]! > 5e-8) uniqueX.push(x);
  }

  interface DecompositionStrip {
    lower: Vec2[];
    upper: Vec2[];
    lowerEdgeKey: number;
    upperEdgeKey: number;
  }

  const fragments: Vec2[][] = [];
  const closeStrip = (strip: DecompositionStrip): void => {
    const ring = [...strip.lower, ...[...strip.upper].reverse()];
    const deduplicated: Vec2[] = [];
    for (const point of ring) {
      const last = deduplicated[deduplicated.length - 1];
      if (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) > 1e-7) deduplicated.push(point);
    }
    while (
      deduplicated.length > 1 &&
      Math.hypot(deduplicated[0]![0] - deduplicated[deduplicated.length - 1]![0], deduplicated[0]![1] - deduplicated[deduplicated.length - 1]![1]) <= 1e-7
    ) deduplicated.pop();
    // Vertical decomposition introduces artificial vertices on unchanged
    // straight boundaries. Removing exactly collinear vertices before earcut
    // keeps this construction seam cost-competitive without deleting real
    // measured walkway vertices.
    for (let pass = 0; pass < 4; pass += 1) {
      let removed = false;
      for (let index = 0; index < deduplicated.length && deduplicated.length > 3; index += 1) {
        const before = deduplicated[(index - 1 + deduplicated.length) % deduplicated.length]!;
        const point = deduplicated[index]!;
        const after = deduplicated[(index + 1) % deduplicated.length]!;
        const abx = point[0] - before[0];
        const abz = point[1] - before[1];
        const acx = after[0] - before[0];
        const acz = after[1] - before[1];
        const cross = Math.abs(abx * acz - abz * acx);
        const scale = Math.max(1e-9, Math.hypot(abx, abz) * Math.hypot(acx, acz));
        if (cross / scale < 2e-7) {
          deduplicated.splice(index, 1);
          removed = true;
        }
      }
      if (!removed) break;
    }
    if (deduplicated.length >= 3 && planarArea(deduplicated) > 1e-6) fragments.push(deduplicated);
  };

  let activeStrips: DecompositionStrip[] = [];
  for (let index = 0; index < uniqueX.length - 1; index += 1) {
    const x0 = uniqueX[index]!;
    const x1 = uniqueX[index + 1]!;
    if (x1 - x0 < 1e-7) continue;
    const xm = (x0 + x1) / 2;
    const outerIntervals = scanPolygonAtX(outer, xm, 0);
    if (outerIntervals.length === 0) continue;
    const subtractorIntervals = unionScanIntervals(polygons.slice(1).flatMap((polygon, polygonIndex) => scanPolygonAtX(polygon, xm, (polygonIndex + 1) * 1000)), xm);
    const intervals = subtractScanIntervals(outerIntervals, subtractorIntervals, xm);
    const nextStrips: DecompositionStrip[] = [];
    const continued = new Set<DecompositionStrip>();
    for (const [intervalIndex, interval] of intervals.entries()) {
      const lower0: Vec2 = [x0, scanBoundaryValue(interval.lower, x0)];
      const upper0: Vec2 = [x0, scanBoundaryValue(interval.upper, x0)];
      const lower1: Vec2 = [x1, scanBoundaryValue(interval.lower, x1)];
      const upper1: Vec2 = [x1, scanBoundaryValue(interval.upper, x1)];
      const candidate = activeStrips[intervalIndex];
      const canContinue = candidate && !continued.has(candidate) &&
        candidate.lowerEdgeKey === interval.lower.edgeKey &&
        candidate.upperEdgeKey === interval.upper.edgeKey &&
        Math.hypot(candidate.lower[candidate.lower.length - 1]![0] - lower0[0], candidate.lower[candidate.lower.length - 1]![1] - lower0[1]) < 2e-6 &&
        Math.hypot(candidate.upper[candidate.upper.length - 1]![0] - upper0[0], candidate.upper[candidate.upper.length - 1]![1] - upper0[1]) < 2e-6;
      if (canContinue) {
        candidate.lower.push(lower1);
        candidate.upper.push(upper1);
        nextStrips.push(candidate);
        continued.add(candidate);
      } else {
        nextStrips.push({ lower: [lower0, lower1], upper: [upper0, upper1], lowerEdgeKey: interval.lower.edgeKey, upperEdgeKey: interval.upper.edgeKey });
      }
    }
    for (const strip of activeStrips) {
      if (!continued.has(strip)) closeStrip(strip);
    }
    activeStrips = nextStrips;
  }
  for (const strip of activeStrips) closeStrip(strip);
  return fragments;
}

export function newCabellMeasuredCourtFootprints(): { curvedWalkway: Vec2[]; northConnector: Vec2[] } {
  // Exact two-metre measured footprints. The court terminates at the same
  // arris as hardscape, so the surfaces meet flush without a dark filler gap.
  const curvedPoints = NEW_CABELL_CURVED_WALKWAY_PROFILE.map((point) => [point.x, point.z] as Vec2);
  const northPoints = NEW_CABELL_NORTH_CONNECTOR_PROFILE.map((point) => [point.x, point.z] as Vec2);
  return {
    curvedWalkway: measuredRibbonFootprint(curvedPoints, 2),
    northConnector: measuredRibbonFootprint(northPoints, 2),
  };
}

function pushTerrainConformingCourtPolygon(
  solid: ReturnType<typeof createSink>,
  polygonWorld: readonly Vec2[],
  cx: number,
  cz: number,
  padBase: number,
  terrain: TerrainSampler,
  lift: number,
  hex: number,
  tint: number,
  bluestoneMetadata = false,
): number {
  if (polygonWorld.length < 3 || planarArea(polygonWorld) < 1e-6) return 0;
  const outer = ensureCCW(polygonWorld);
  const flat: number[] = [];
  for (const [x, z] of outer) flat.push(x, z);
  const indices = earcut(flat, undefined, 2);
  if (indices.length < 3) return 0;
  const [r, g, b] = colorRGB(hex);
  const cr = r * tint;
  const cg = g * tint;
  const cb = b * tint;
  const sampleHeight = terrain.sampleHeight;
  type TerrainVertex = { x: number; z: number; h: number };
  const vertexAt = (x: number, z: number): TerrainVertex => ({ x, z, h: sampleHeight(x, z) });
  const interpolateHeight = (a: TerrainVertex, b: TerrainVertex, c: TerrainVertex, x: number, z: number): number => {
    const denominator = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
    if (Math.abs(denominator) < 1e-9) return Math.max(a.h, b.h, c.h);
    const wa = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / denominator;
    const wb = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / denominator;
    const wc = 1 - wa - wb;
    return a.h * wa + b.h * wb + c.h * wc;
  };
  const emitVertex = (vertex: TerrainVertex): void => {
    solid.positions.push(vertex.x - cx, vertex.h + lift - padBase, vertex.z - cz);
    // Match the measured concrete footway shading convention. The vertices
    // still carry the true terrain-conforming height; using the same upward
    // mineral-surface normal avoids false per-facet color patchwork while the
    // low connector grade remains evident in walking-scale perspective.
    solid.normals.push(0, 1, 0);
    if (bluestoneMetadata) solid.colors.push(...newCabellBluestoneVertexColor(vertex.x, vertex.z));
    else solid.colors.push(cr, cg, cb);
  };
  let emitted = 0;
  const emitAdaptiveTriangle = (a: TerrainVertex, b: TerrainVertex, c: TerrainVertex, depth: number): void => {
    const mab = vertexAt((a.x + b.x) / 2, (a.z + b.z) / 2);
    const mbc = vertexAt((b.x + c.x) / 2, (b.z + c.z) / 2);
    const mca = vertexAt((c.x + a.x) / 2, (c.z + a.z) / 2);
    const centroidX = (a.x + b.x + c.x) / 3;
    const centroidZ = (a.z + b.z + c.z) / 3;
    const probes = [
      [mab, interpolateHeight(a, b, c, mab.x, mab.z)],
      [mbc, interpolateHeight(a, b, c, mbc.x, mbc.z)],
      [mca, interpolateHeight(a, b, c, mca.x, mca.z)],
      [{ h: sampleHeight(centroidX, centroidZ) }, interpolateHeight(a, b, c, centroidX, centroidZ)],
    ] as const;
    const maxError = Math.max(...probes.map(([probe, planeHeight]) => Math.abs(probe.h - planeHeight)));
    if (maxError <= NEW_CABELL_COURT_CONFORMANCE_TOLERANCE || depth >= 4) {
      // Match the upward winding convention used by pushPolygonCapTo.
      emitVertex(a);
      emitVertex(c);
      emitVertex(b);
      solid.triangleCount += 1;
      emitted += 1;
      return;
    }
    emitAdaptiveTriangle(a, mab, mca, depth + 1);
    emitAdaptiveTriangle(mab, b, mbc, depth + 1);
    emitAdaptiveTriangle(mca, mbc, c, depth + 1);
    emitAdaptiveTriangle(mab, mbc, mca, depth + 1);
  };
  for (let index = 0; index + 2 < indices.length; index += 3) {
    // Earcut indexing is planar only. Adaptive midpoint subdivision then carries
    // nonlinear connector grading without paying two-metre lattice cost across
    // the broad flat mineral field.
    const triangleIndices = [indices[index]!, indices[index + 1]!, indices[index + 2]!];
    const [ia, ib, ic] = triangleIndices;
    if (ia === undefined || ib === undefined || ic === undefined) continue;
    emitAdaptiveTriangle(
      vertexAt(flat[ia * 2]!, flat[ia * 2 + 1]!),
      vertexAt(flat[ib * 2]!, flat[ib * 2 + 1]!),
      vertexAt(flat[ic * 2]!, flat[ic * 2 + 1]!),
      0,
    );
  }
  return emitted;
}

function pushPavedCourtSurface(
  solid: ReturnType<typeof createSink>,
  cx: number,
  cz: number,
  padBase: number,
  terrain: TerrainSampler | undefined,
  plantingSubtractors: readonly Vec2[][],
): {
  jointRuns: number;
  exposedEdgeSegments: number;
  exposedEdgeMaxDepthMeters: number;
  courtVertices: number;
  castPanels: number;
  castPanelFragments: number;
  jointFragments: number;
  conformalTriangles: number;
} {
  // Keep the exact authored court boundary used by the terrain grading operator.
  // The visible mineral construction is not a separate flat datum fighting that
  // grade: every emitted bluestone-field vertex is displaced by the authoritative
  // terrain sampler plus the explicit thin cast thickness.
  const ring = NEW_CABELL_COURT_SURFACE_POLYGON.map(([x, z]) => [x, z] as Vec2);
  const axis = majorAxis(ring);
  const courtTerrain: TerrainSampler = terrain ?? {
    terrain: undefined,
    hasTerrain: false,
    sampleHeight: () => -14.62,
    cellSizeAt: () => 0,
  };
  const uvRing = ring.map((point) => courtUv(axis, point));
  const measuredFootprints = newCabellMeasuredCourtFootprints();
  // Planting beds are explicit mineral subtractors, not pasted-over appliqué.
  // The same production footprints are used by the court clip and by the solid
  // terrain-conforming planting masses, so ownership of the arris is exact.
  const walkwaySubtractors = [measuredFootprints.curvedWalkway, measuredFootprints.northConnector, ...plantingSubtractors];
  let conformalTriangles = 0;

  const emitClippedUvPolygon = (
    clippedUv: readonly Vec2[],
    lift: number,
    hex: number,
    tint: number,
  ): number => {
    if (clippedUv.length < 3 || planarArea(clippedUv) < 0.00008) return 0;
    // Mesh on the production terrain lattice in world X/Z, not on the rotated
    // joint UV lattice. Broad planar cells remain coarse; nonlinear connector
    // and court-edge transition cells recursively refine only until their
    // piecewise-planar mineral surface meets the same conformance tolerance.
    const worldPanel = clippedUv.map(([u, v]) => courtXz(axis, u, v));
    const surfaceSubtractors = walkwaySubtractors;
    const panelXs = worldPanel.map((point) => point[0]);
    const panelZs = worldPanel.map((point) => point[1]);
    const latticeX0 = -1000;
    const latticeZ0 = -1000;
    const fineStep = 2;
    const coarseStep = 16;
    const firstX = latticeX0 + Math.floor((Math.min(...panelXs) - latticeX0) / coarseStep) * coarseStep;
    const lastX = Math.max(...panelXs);
    const firstZ = latticeZ0 + Math.floor((Math.min(...panelZs) - latticeZ0) / coarseStep) * coarseStep;
    const lastZ = Math.max(...panelZs);
    let emittedFragments = 0;

    const emitTerrainCell = (cellX: number, cellZ: number, step: number): void => {
      const x1 = cellX + step;
      const z1 = cellZ + step;
      const terrainTriangles: readonly Vec2[][] = [
        [[cellX, cellZ], [x1, cellZ], [cellX, z1]],
        [[x1, z1], [cellX, z1], [x1, cellZ]],
      ];
      for (const terrainTriangle of terrainTriangles) {
        let cellPiece: Vec2[] = [...worldPanel];
        for (let edgeIndex = 0; edgeIndex < 3; edgeIndex += 1) {
          cellPiece = clipConvexHalfPlane(cellPiece, terrainTriangle[edgeIndex]!, terrainTriangle[(edgeIndex + 1) % 3]!, true);
          if (cellPiece.length < 3) break;
        }
        if (cellPiece.length < 3 || planarArea(cellPiece) < 0.00008) continue;
        for (const fragment of subtractPolygonSet(cellPiece, surfaceSubtractors)) {
          // Fine cells are already exact production-lattice triangles. Coarse
          // cells are emitted only after the lattice-resolution planar scan below passes,
          // and bounded adaptive subdivision remains enabled everywhere as a
          // support check rather than as a cost shortcut across nonlinear grade.
          const triangles = pushTerrainConformingCourtPolygon(solid, fragment, cx, cz, padBase, courtTerrain, lift, hex, tint, hex === COURTYARD_CONCRETE && lift === NEW_CABELL_COURT_SURFACE_LIFT);
          if (triangles > 0) {
            emittedFragments += 1;
            conformalTriangles += triangles;
          }
        }
      }
    };

    const triangleIsTerrainPlanar = (triangle: readonly Vec2[], cellX: number, cellZ: number, step: number): boolean => {
      const [a, b, c] = triangle;
      if (!a || !b || !c) return false;
      const ha = courtTerrain.sampleHeight(a[0], a[1]);
      const hb = courtTerrain.sampleHeight(b[0], b[1]);
      const hc = courtTerrain.sampleHeight(c[0], c[1]);
      const denominator = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
      if (Math.abs(denominator) < 1e-9) return false;
      for (let x = cellX; x <= cellX + step + 1e-7; x += fineStep) {
        for (let z = cellZ; z <= cellZ + step + 1e-7; z += fineStep) {
          const wa = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (z - c[1])) / denominator;
          const wb = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (z - c[1])) / denominator;
          const wc = 1 - wa - wb;
          if (wa < -1e-7 || wb < -1e-7 || wc < -1e-7) continue;
          const planeHeight = ha * wa + hb * wb + hc * wc;
          if (Math.abs(courtTerrain.sampleHeight(x, z) - planeHeight) > 0.055) return false;
        }
      }
      return true;
    };

    const emitAdaptiveTerrainCell = (cellX: number, cellZ: number, step: number): void => {
      const x1 = cellX + step;
      const z1 = cellZ + step;
      const triangles: readonly Vec2[][] = [
        [[cellX, cellZ], [x1, cellZ], [cellX, z1]],
        [[x1, z1], [cellX, z1], [x1, cellZ]],
      ];
      if (step <= fineStep || triangles.every((triangle) => triangleIsTerrainPlanar(triangle, cellX, cellZ, step))) {
        emitTerrainCell(cellX, cellZ, step);
        return;
      }
      const halfStep = step / 2;
      for (let offsetX = 0; offsetX < step; offsetX += halfStep) {
        for (let offsetZ = 0; offsetZ < step; offsetZ += halfStep) {
          emitAdaptiveTerrainCell(cellX + offsetX, cellZ + offsetZ, halfStep);
        }
      }
    };

    for (let cellX = firstX; cellX < lastX - 1e-7; cellX += coarseStep) {
      for (let cellZ = firstZ; cellZ < lastZ - 1e-7; cellZ += coarseStep) {
        emitAdaptiveTerrainCell(cellX, cellZ, coarseStep);
      }
    }
    return emittedFragments;
  };

  // The bluestone court is one continuous terrain-conforming mineral sheet in
  // XY ownership. Unit courses and staggered joints are exact-owner shader
  // detail inside that sheet; no sparse cast-control-joint strips, panel arris
  // subtraction network, raised overlay ribbons, or coplanar filler geometry
  // remain. Planting and measured-footway subtraction still happen exactly in
  // emitClippedUvPolygon.
  const castPanels = planarArea(uvRing) >= 0.025 ? 1 : 0;
  const castPanelFragments = emitClippedUvPolygon(uvRing, NEW_CABELL_COURT_SURFACE_LIFT, COURTYARD_CONCRETE, 1);
  const jointFragments = 0;
  const jointRuns = 0;

  const exposedEdgeIndices = [13, 0, 1, 2, 3, 4];
  let exposedEdgeSegments = 0;
  let exposedEdgeMaxDepthMeters = 0.065;
  const courtTopAt = (x: number, z: number): number => courtTerrain.sampleHeight(x, z) + NEW_CABELL_COURT_SURFACE_LIFT - padBase;
  for (const index of exposedEdgeIndices) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    if (!a || !b) continue;
    const length = Math.max(1e-7, Math.hypot(b[0] - a[0], b[1] - a[1]));
    const dx = (b[0] - a[0]) / length;
    const dz = (b[1] - a[1]) / length;
    const topA = courtTopAt(a[0], a[1]);
    const topB = courtTopAt(b[0], b[1]);
    let lowestTerrain = Infinity;
    for (let sample = 0; sample <= 6; sample += 1) {
      const t = sample / 6;
      lowestTerrain = Math.min(
        lowestTerrain,
        courtTerrain.sampleHeight(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t) - padBase,
      );
    }
    const minimumTop = Math.min(topA, topB);
    const bottom = Math.max(
      minimumTop - 0.52,
      Math.min(minimumTop - 0.065, lowestTerrain - 0.018),
    );
    exposedEdgeMaxDepthMeters = Math.max(exposedEdgeMaxDepthMeters, minimumTop - bottom);
    pushOrientedQuad(
      solid,
      [a[0] - cx, bottom, a[1] - cz],
      [b[0] - cx, bottom, b[1] - cz],
      [b[0] - cx, topB, b[1] - cz],
      [a[0] - cx, topA, a[1] - cz],
      [dz, 0, -dx],
      COURTYARD_STONE_FACE,
      0.88,
    );
    exposedEdgeSegments += 1;
  }
  return {
    jointRuns,
    exposedEdgeSegments,
    exposedEdgeMaxDepthMeters,
    courtVertices: ring.length,
    castPanels,
    castPanelFragments,
    jointFragments,
    conformalTriangles,
  };
}

function pushCurvedWalkwayEdgeCheeks(
  solid: ReturnType<typeof createSink>,
  frames: readonly CourtyardPathFrame[],
  cx: number,
  cz: number,
  padBase: number,
): number {
  // The measured footway is two metres wide. These shallow noncoplanar cheek
  // faces sit just outside that envelope (inner face at 1.005 m) and give the
  // thin terrain-following hardscape a visible cast edge without narrowing the
  // walk or changing collision. A small outside cap closes the edge thickness.
  let segments = 0;
  const pointAt = (frame: CourtyardPathFrame, lateral: number, y: number): [number, number, number] => [
    frame.x + frame.nx * lateral - cx,
    y,
    frame.z + frame.nz * lateral - cz,
  ];
  for (let index = 0; index < frames.length - 1; index += 1) {
    const a = frames[index]!;
    const b = frames[index + 1]!;
    for (const side of [-1, 1] as const) {
      const faceLateral = side * 1.005;
      const capInner = side * 1.005;
      const capOuter = side * 1.095;
      const bottomA = a.y - padBase - 0.058;
      const bottomB = b.y - padBase - 0.058;
      const topA = a.y - padBase + 0.027;
      const topB = b.y - padBase + 0.027;
      pushOrientedQuad(
        solid,
        pointAt(a, faceLateral, bottomA),
        pointAt(b, faceLateral, bottomB),
        pointAt(b, faceLateral, topB),
        pointAt(a, faceLateral, topA),
        [a.nx * side, 0, a.nz * side],
        COURTYARD_CONCRETE,
        0.76,
      );
      pushOrientedQuad(
        solid,
        pointAt(a, capInner, topA),
        pointAt(a, capOuter, topA),
        pointAt(b, capOuter, topB),
        pointAt(b, capInner, topB),
        [0, 1, 0],
        COURTYARD_STONE_FACE,
        index % 2 === 0 ? 0.86 : 0.91,
      );
      segments += 1;
    }
  }
  return segments;
}

function buildCourtyardLandscape(
  solid: ReturnType<typeof createSink>,
  cx: number,
  cz: number,
  padBase: number,
  terrain?: TerrainSampler,
): {
  courtLandscape: boolean;
  courtPavingJointRuns: number;
  courtExposedEdgeSegments: number;
  courtExposedEdgeMaxDepthMeters: number;
  courtSurfaceVertices: number;
  courtCastPanels: number;
  courtCastPanelFragments: number;
  courtJointFragments: number;
  courtConformalTriangles: number;
  stoneEdgeSegments: number;
  walkwayEdgeCheekSegments: number;
  plantingBedSegments: number;
  plantingMounds: number;
  plantingBeds: number;
  plantingBedWidthMeters: number;
} {
  const plantingBedConstructions = newCabellPlantingBedConstructions(terrain);
  const pavedCourt = pushPavedCourtSurface(
    solid,
    cx,
    cz,
    padBase,
    terrain,
    plantingBedConstructions.flatMap((bed) => bed.ownershipPieces),
  );
  // The seat-height soapstone bench wall consumes the shared deterministic
  // court-edge owner chain so rendering and collision agree exactly; three
  // long units preserve the bounded edge while recovering cost for the dense
  // grade-conforming court surface.
  const stoneEdgeFrames = newCabellCourtEdgeFrames();
  const stoneEdgeBaseElevations = stoneEdgeFrames.map((frame) => terrain ? newCabellCourtEdgeBaseY(frame, terrain) : frame.y);
  const stoneEdgeSegments = pushCurvedStoneEdge(solid, stoneEdgeFrames, cx, cz, padBase, NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS, stoneEdgeBaseElevations);
  // The measured hardscape already owns the footway arris and vertical edge
  // face. Repeating that construction here created a second seam ribbon and
  // cost over a hundred triangles without adding walked support.
  const walkwayEdgeCheekSegments = 0;
  let plantingBedSegments = 0;
  let plantingMounds = 0;
  for (const bed of plantingBedConstructions) {
    const planting = pushLayeredPlantingBed(
      solid,
      bed,
      cx,
      cz,
      padBase,
      terrain,
    );
    plantingBedSegments += planting.bedSegments;
    plantingMounds += planting.plantingClumps;
  }
  return {
    courtLandscape: true,
    courtPavingJointRuns: pavedCourt.jointRuns,
    courtExposedEdgeSegments: pavedCourt.exposedEdgeSegments,
    courtExposedEdgeMaxDepthMeters: pavedCourt.exposedEdgeMaxDepthMeters,
    courtSurfaceVertices: pavedCourt.courtVertices,
    courtCastPanels: pavedCourt.castPanels,
    courtCastPanelFragments: pavedCourt.castPanelFragments,
    courtJointFragments: pavedCourt.jointFragments,
    courtConformalTriangles: pavedCourt.conformalTriangles,
    stoneEdgeSegments,
    walkwayEdgeCheekSegments,
    plantingBedSegments,
    plantingMounds,
    plantingBeds: 3,
    plantingBedWidthMeters: Math.max(...NEW_CABELL_PLANTING_BED_SPECS.map((spec) => spec.widthMeters)),
  };
}

const NEW_CABELL_WEST_STAIR_LINE: WorldLine = {
  id: "w879956822",
  kind: "path",
  width: 2.5,
  points: [
    [-159.4, 316.2],
    [-153.5, 302.5],
  ],
  circulation: { feature: "steps" },
};

const NEW_CABELL_EAST_STAIR_LINE: WorldLine = {
  id: "w879956820",
  kind: "path",
  width: 2.5,
  points: [
    [-116.4, 332.1],
    [-115.9, 330.8],
    [-113.1, 331.9],
    [-112.1, 329.4],
    [-109.2, 330.6],
    [-105.9, 322.6],
    [-98.9, 325.5],
  ],
  circulation: {
    feature: "steps",
    surface: "paving-stones",
    stairs: { incline: "up", stepCount: 18, handrail: true, ramp: "no" },
  },
};

const NEW_CABELL_WEST_MESH_GUARD_LINE: WorldLine = {
  id: "w879956823",
  kind: "barrier",
  width: 0.4,
  points: [
    [-155.3, 303.3],
    [-160.1, 314.6],
    [-169.9, 310.4],
  ],
  circulation: { feature: "barrier" },
};

const NEW_CABELL_GLAZED_ENTRY_STAIR_LINE: WorldLine = {
  id: "w879956817",
  kind: "path",
  width: 2.5,
  points: [
    [-143.0, 337.9],
    [-141.5, 333.7],
  ],
  circulation: {
    feature: "steps",
    stairs: { incline: "down", handrail: true, ramp: "no" },
  },
};

function stairChainages(points: readonly Vec2[]): number[] {
  const cumulative = [0];
  for (let index = 0; index < points.length - 1; index += 1) {
    cumulative.push(cumulative[index]! + Math.hypot(points[index + 1]![0] - points[index]![0], points[index + 1]![1] - points[index]![1]));
  }
  return cumulative;
}

function stairChordHeight(run: MeasuredStairRun, chainage: number): number {
  return run.startY + run.signedRise * (chainage / Math.max(1e-7, run.length));
}

function stairSideTerrainY(run: MeasuredStairRun, side: -1 | 1, station: number): number | null {
  const profile = side < 0 ? run.sideProfiles.negative : run.sideProfiles.positive;
  if (profile.length === 0) return null;
  if (station <= profile[0]!.station) return profile[0]!.terrainY;
  const last = profile[profile.length - 1]!;
  if (station >= last.station) return last.terrainY;
  for (let index = 0; index < profile.length - 1; index += 1) {
    const a = profile[index]!;
    const b = profile[index + 1]!;
    if (station > b.station) continue;
    const span = Math.max(1e-7, b.station - a.station);
    const t = (station - a.station) / span;
    return a.terrainY + (b.terrainY - a.terrainY) * t;
  }
  return last.terrainY;
}

function stairLowestSideTerrainY(run: MeasuredStairRun, station: number): number | null {
  const negative = stairSideTerrainY(run, -1, station);
  const positive = stairSideTerrainY(run, 1, station);
  if (negative === null) return positive;
  if (positive === null) return negative;
  return Math.min(negative, positive);
}

function pushDoubleSidedVerticalQuad(
  solid: ReturnType<typeof createSink>,
  aBottom: readonly [number, number, number],
  bBottom: readonly [number, number, number],
  aTop: readonly [number, number, number],
  bTop: readonly [number, number, number],
  normal: readonly [number, number, number],
  hex: number,
  tint = 1,
): void {
  pushOrientedQuad(solid, aBottom, bBottom, bTop, aTop, normal, hex, tint);
  pushOrientedQuad(solid, aTop, bTop, bBottom, aBottom, [-normal[0], -normal[1], -normal[2]], hex, tint);
}

type GuardVector3 = readonly [number, number, number];

function normalizeGuardVector(v: GuardVector3): [number, number, number] {
  const length = Math.hypot(v[0], v[1], v[2]);
  return length < 1e-8 ? [0, 0, 0] : [v[0] / length, v[1] / length, v[2] / length];
}

function crossGuardVector(a: GuardVector3, b: GuardVector3): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

/** Four-side uncapped rectangular tube between arbitrary endpoints. End caps
 * are intentionally omitted because every use is continuously buried into a
 * post/rail junction; this preserves the square-tube silhouette at walking
 * scale without spending hidden triangles. */
function pushUncappedRectangularBeam(
  solid: ReturnType<typeof createSink>,
  a: GuardVector3,
  b: GuardVector3,
  thickness: number,
  hex: number,
  tint = 1,
): void {
  const axis = normalizeGuardVector([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
  if (axis[0] === 0 && axis[1] === 0 && axis[2] === 0) return;
  let side = normalizeGuardVector([axis[2], 0, -axis[0]]);
  if (side[0] === 0 && side[1] === 0 && side[2] === 0) side = [1, 0, 0];
  const up = normalizeGuardVector(crossGuardVector(axis, side));
  const half = thickness / 2;
  const corner = (point: GuardVector3, sideSign: number, upSign: number): [number, number, number] => [
    point[0] + side[0] * sideSign * half + up[0] * upSign * half,
    point[1] + side[1] * sideSign * half + up[1] * upSign * half,
    point[2] + side[2] * sideSign * half + up[2] * upSign * half,
  ];
  const a00 = corner(a, -1, -1);
  const a01 = corner(a, -1, 1);
  const a10 = corner(a, 1, -1);
  const a11 = corner(a, 1, 1);
  const b00 = corner(b, -1, -1);
  const b01 = corner(b, -1, 1);
  const b10 = corner(b, 1, -1);
  const b11 = corner(b, 1, 1);
  pushOrientedQuad(solid, a00, b00, b10, a10, [-up[0], -up[1], -up[2]], hex, tint);
  pushOrientedQuad(solid, a01, a11, b11, b01, up, hex, tint);
  pushOrientedQuad(solid, a00, a01, b01, b00, [-side[0], -side[1], -side[2]], hex, tint);
  pushOrientedQuad(solid, a10, b10, b11, a11, side, hex, tint);
}

/** Six-sided uncapped pipe prism. It is the lowest-cost round-reading rail
 * section allowed for the measured glazed-entry stair; no chrome shader,
 * torus/curve mesh, or high-resolution cylinder is introduced. */
function pushHexPipeBetween(
  solid: ReturnType<typeof createSink>,
  a: GuardVector3,
  b: GuardVector3,
  diameter: number,
  hex: number,
): void {
  const axis = normalizeGuardVector([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
  if (axis[0] === 0 && axis[1] === 0 && axis[2] === 0) return;
  let u = normalizeGuardVector([axis[2], 0, -axis[0]]);
  if (u[0] === 0 && u[1] === 0 && u[2] === 0) u = [1, 0, 0];
  const v = normalizeGuardVector(crossGuardVector(axis, u));
  const radius = diameter / 2;
  const pointAt = (origin: GuardVector3, index: number): [number, number, number] => {
    const angle = index * Math.PI / 3;
    const cu = Math.cos(angle) * radius;
    const cv = Math.sin(angle) * radius;
    return [origin[0] + u[0] * cu + v[0] * cv, origin[1] + u[1] * cu + v[1] * cv, origin[2] + u[2] * cu + v[2] * cv];
  };
  for (let index = 0; index < 6; index += 1) {
    const next = (index + 1) % 6;
    const a0 = pointAt(a, index);
    const a1 = pointAt(a, next);
    const b0 = pointAt(b, index);
    const b1 = pointAt(b, next);
    const angle = (index + 0.5) * Math.PI / 3;
    const normal = normalizeGuardVector([
      u[0] * Math.cos(angle) + v[0] * Math.sin(angle),
      u[1] * Math.cos(angle) + v[1] * Math.sin(angle),
      u[2] * Math.cos(angle) + v[2] * Math.sin(angle),
    ]);
    pushOrientedQuad(solid, a0, b0, b1, a1, normal, hex, 1.0);
  }
}

/**
 * Emits the measured stair as an open industrial flight while preserving the
 * exact horizontal tread-top planes used by the production collision model.
 * The visual treads are individual thin planar surfaces with open risers;
 * galvanized side stringers follow the measured centerline; unsupported dark
 * flat-bar handrail strokes are removed because measured mesh ownership sits
 * on w879956823 rather than duplicated stair-edge lines. No solid stair mass
 * or terrain-draped zigzag ribbon is created.
 */
function pushOpenMeasuredStairConstruction(
  solid: ReturnType<typeof createSink>,
  run: MeasuredStairRun,
  cx: number,
  cz: number,
  _padBase: number,
): void {
  const localRing = (points: readonly Vec2[]): Vec2[] => points.map(([x, z]) => [x - cx, z - cz]);
  // finishLandmark stores geometry in the building-pad frame; buildLandmarks
  // then shifts the completed landmark down by pad.base. Convert absolute
  // measured terrain/collision heights into that local frame here. This makes
  // the visible tread planes coincident with the collision treads instead of
  // burying the open stair one pad-datum below the courtyard.
  const localY = (absoluteY: number): number => absoluteY - _padBase;

  for (const tread of run.treads) {
    // Collision inserts a walkable surface at tread.topY over exactly this
    // polygon. Keeping the visible cap coplanar makes the machine support and
    // the visible stepping surface the same construction rather than separated
    // visual/collision approximations.
    pushPolygonCap(
      solid,
      localRing(tread.points),
      undefined,
      localY(tread.topY),
      COURTYARD_STAIR_BLUESTONE,
    );
  }

  const points = run.centerline;
  const chainages = stairChainages(points);
  for (let segment = 0; segment < points.length - 1; segment += 1) {
    const a = points[segment]!;
    const b = points[segment + 1]!;
    const segmentLength = Math.max(1e-7, Math.hypot(b[0] - a[0], b[1] - a[1]));
    const dx = (b[0] - a[0]) / segmentLength;
    const dz = (b[1] - a[1]) / segmentLength;
    const nx = dz;
    const nz = -dx;
    const ya = stairChordHeight(run, chainages[segment]!);
    const yb = stairChordHeight(run, chainages[segment + 1]!);

    for (const side of [-1, 1] as const) {
      const offset = side * run.width * 0.46;
      const ax = a[0] + nx * offset - cx;
      const az = a[1] + nz * offset - cz;
      const bx = b[0] + nx * offset - cx;
      const bz = b[1] + nz * offset - cz;
      // Continuous thin plate stringer. It is visibly open below the treads,
      // unlike the generic stair's deep monolithic side skirt.
      pushOrientedQuad(
        solid,
        [ax, localY(ya - 0.16), az],
        [bx, localY(yb - 0.16), bz],
        [bx, localY(yb + 0.006), bz],
        [ax, localY(ya + 0.006), az],
        [nx * side, 0, nz * side],
        COURTYARD_GALVANIZED_STEEL,
        0.92,
      );
    }
  }
}



function closedFlightWalkingEdgeHeight(flight: MeasuredStairFlight, atStart: boolean): number {
  if (flight.riserCount >= 2) {
    return atStart
      ? flight.startY + (flight.endY - flight.startY) / flight.riserCount
      : flight.endY;
  }
  if (flight.riserCount === 1) return Math.min(flight.startY, flight.endY);
  return flight.startY;
}

function closedFlightTrimmedSideEndpoints(
  flight: MeasuredStairFlight,
  segmentStart: Vec2,
  side: -1 | 1,
): { start: Vec2; end: Vec2; outwardX: number; outwardZ: number } | null {
  const normalX = flight.tangentZ;
  const normalZ = -flight.tangentX;
  const sidePoints = flight.points.flatMap((point) => {
    const dx = point[0] - segmentStart[0];
    const dz = point[1] - segmentStart[1];
    const station = dx * flight.tangentX + dz * flight.tangentZ;
    const lateral = dx * normalX + dz * normalZ;
    return lateral * side > 0.05 ? [{ point, station }] : [];
  });
  if (sidePoints.length < 2) return null;
  const minStation = Math.min(...sidePoints.map((sample) => sample.station));
  const maxStation = Math.max(...sidePoints.map((sample) => sample.station));
  const averageAt = (station: number): Vec2 | null => {
    const matches = sidePoints.filter((sample) => Math.abs(sample.station - station) <= 0.002);
    if (matches.length === 0) return null;
    return [
      matches.reduce((sum, sample) => sum + sample.point[0], 0) / matches.length,
      matches.reduce((sum, sample) => sum + sample.point[1], 0) / matches.length,
    ];
  };
  const start = averageAt(minStation);
  const end = averageAt(maxStation);
  return start && end ? { start, end, outwardX: normalX * side, outwardZ: normalZ * side } : null;
}

function closedFlightTrimmedEndEdge(
  flight: MeasuredStairFlight,
  segmentStart: Vec2,
  atStart: boolean,
): { start: Vec2; end: Vec2 } | null {
  const normalX = flight.tangentZ;
  const normalZ = -flight.tangentX;
  const samples = flight.points.map((point) => {
    const dx = point[0] - segmentStart[0];
    const dz = point[1] - segmentStart[1];
    return {
      point,
      station: dx * flight.tangentX + dz * flight.tangentZ,
      lateral: dx * normalX + dz * normalZ,
    };
  });
  const station = atStart ? Math.min(...samples.map((sample) => sample.station)) : Math.max(...samples.map((sample) => sample.station));
  const matches = samples.filter((sample) => Math.abs(sample.station - station) <= 0.002);
  const averageSide = (side: -1 | 1): Vec2 | null => {
    const sideMatches = matches.filter((sample) => sample.lateral * side > 0);
    if (sideMatches.length === 0) return null;
    return [
      sideMatches.reduce((sum, sample) => sum + sample.point[0], 0) / sideMatches.length,
      sideMatches.reduce((sum, sample) => sum + sample.point[1], 0) / sideMatches.length,
    ];
  };
  const negative = averageSide(-1);
  const positive = averageSide(1);
  return negative && positive ? { start: negative, end: positive } : null;
}

function edgeEndpointsAlmostEqual(a0: Vec2, a1: Vec2, b0: Vec2, b1: Vec2): boolean {
  const distance = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  return Math.max(distance(a0, b0), distance(a1, b1)) < 0.0002 || Math.max(distance(a0, b1), distance(a1, b0)) < 0.0002;
}

function stairCellEdgeIsShared(cell: MeasuredStairSupportCell, edgeStart: Vec2, edgeEnd: Vec2, cells: readonly MeasuredStairSupportCell[]): boolean {
  for (const other of cells) {
    if (other === cell) continue;
    for (let index = 0; index < other.points.length; index += 1) {
      if (edgeEndpointsAlmostEqual(edgeStart, edgeEnd, other.points[index]!, other.points[(index + 1) % other.points.length]!)) return true;
    }
  }
  return false;
}

/**
 * East courtyard switchback construction: broad pale mineral/stone closed
 * treads, terrace links, and flat landings emitted from the same canonical
 * support cells as collision. This is deliberately evidence-separated from the
 * west/north open metal stair treatment: no alternating bare-metal floating
 * cards or open risers are reused here.
 */
function pushClosedPartitionMeasuredStairConstruction(
  solid: ReturnType<typeof createSink>,
  run: MeasuredStairRun,
  cx: number,
  cz: number,
  padBase: number,
): void {
  const localRing = (points: readonly Vec2[]): Vec2[] => points.map(([x, z]) => [x - cx, z - cz]);
  const localY = (absoluteY: number): number => absoluteY - padBase;

  for (const cell of run.supportCells) {
    pushPolygonCap(
      solid,
      localRing(cell.points),
      undefined,
      localY(cell.topY),
      COURTYARD_STONE_CAP,
    );
  }

  for (const riser of run.risers) {
    const ax = riser.edgeStart[0] - cx;
    const az = riser.edgeStart[1] - cz;
    const bx = riser.edgeEnd[0] - cx;
    const bz = riser.edgeEnd[1] - cz;
    pushOrientedQuad(
      solid,
      [ax, localY(riser.lowerY), az],
      [bx, localY(riser.lowerY), bz],
      [bx, localY(riser.upperY), bz],
      [ax, localY(riser.upperY), az],
      [riser.downhillX, 0, riser.downhillZ],
      COURTYARD_STONE_FACE,
      0.82,
    );
  }

  // The measured handrail tag proves edge protection exists, but the available
  // evidence does not measure member sizes, post spacing, or how the rails turn
  // through five small landings. The landmark triangle budget also cannot carry
  // a continuously anchored post-and-rail system here. Omit the former thin
  // strokes rather than leaving visually unsupported black lines; the mineral
  // walking mass below remains the canonical construction.
  const points = run.centerline;
  const chainages = stairChainages(points);
  const edgeDepth = Math.min(0.72, Math.max(0.56, run.constructionClearanceMeters + 0.42));

  // Flat landing perimeters are structural cheek edges. Shared edges belong to
  // the adjoining tread/terrace riser and are deliberately not redrawn.
  for (const cell of run.supportCells) {
    if (cell.kind !== "switchback-landing") continue;
    for (let edgeIndex = 0; edgeIndex < cell.points.length; edgeIndex += 1) {
      const edgeStart = cell.points[edgeIndex]!;
      const edgeEnd = cell.points[(edgeIndex + 1) % cell.points.length]!;
      if (stairCellEdgeIsShared(cell, edgeStart, edgeEnd, run.supportCells)) continue;
      const ex = edgeEnd[0] - edgeStart[0];
      const ez = edgeEnd[1] - edgeStart[1];
      const mx = (edgeStart[0] + edgeEnd[0]) / 2;
      const mz = (edgeStart[1] + edgeEnd[1]) / 2;
      let outwardX = ez;
      let outwardZ = -ex;
      const outwardLength = Math.hypot(outwardX, outwardZ);
      if (outwardLength < 1e-7) continue;
      outwardX /= outwardLength;
      outwardZ /= outwardLength;
      if ((mx - cell.centerX) * outwardX + (mz - cell.centerZ) * outwardZ < 0) {
        outwardX = -outwardX;
        outwardZ = -outwardZ;
      }
      const ax = edgeStart[0] - cx;
      const az = edgeStart[1] - cz;
      const bx = edgeEnd[0] - cx;
      const bz = edgeEnd[1] - cz;
      const top = localY(cell.topY);
      const landingStation = (cell.stationStart + cell.stationEnd) / 2;
      const landingTerrain = stairLowestSideTerrainY(run, landingStation);
      const bottom = Math.min(top - edgeDepth, (landingTerrain === null ? top - edgeDepth : localY(landingTerrain) - 0.08));
      pushOrientedQuad(
        solid,
        [ax, bottom, az],
        [bx, bottom, bz],
        [bx, top, bz],
        [ax, top, az],
        [outwardX, 0, outwardZ],
        COURTYARD_STONE_FACE,
        0.78,
      );
    }
  }

  // Close the exposed measured end cross-sections. A one-centimetre outward
  // offset makes this the outer face of the edge thickness and avoids z-fighting
  // any endpoint riser already emitted inside the canonical walking footprint.
  for (const spec of [
    { flight: run.flights[0], cell: run.supportCells[0], atStart: true as const, outwardSign: -1 },
    { flight: run.flights[run.flights.length - 1], cell: run.supportCells[run.supportCells.length - 1], atStart: false as const, outwardSign: 1 },
  ]) {
    if (!spec.flight || !spec.cell) continue;
    const segmentStart = points[spec.flight.segmentIndex];
    if (!segmentStart) continue;
    const edge = closedFlightTrimmedEndEdge(spec.flight, segmentStart, spec.atStart);
    if (!edge) continue;
    const outwardX = spec.flight.tangentX * spec.outwardSign;
    const outwardZ = spec.flight.tangentZ * spec.outwardSign;
    const outset = 0.012;
    const ax = edge.start[0] + outwardX * outset - cx;
    const az = edge.start[1] + outwardZ * outset - cz;
    const bx = edge.end[0] + outwardX * outset - cx;
    const bz = edge.end[1] + outwardZ * outset - cz;
    const top = localY(spec.cell.topY);
    const endpointStation = spec.atStart ? spec.cell.stationStart : spec.cell.stationEnd;
    const endpointTerrain = stairLowestSideTerrainY(run, endpointStation);
    const bottom = Math.min(top - edgeDepth, (endpointTerrain === null ? top - edgeDepth : localY(endpointTerrain) - 0.08));
    pushOrientedQuad(
      solid,
      [ax, bottom, az],
      [bx, bottom, bz],
      [bx, top, bz],
      [ax, top, az],
      [outwardX, 0, outwardZ],
      COURTYARD_STONE_FACE,
      0.78,
    );
  }

  // Deep closed side stringers follow the measured straight flight edges. Their
  // depth is sufficient to read as retained mineral construction at eye level,
  // while the sloped cheeks remain non-walking construction rather than a
  // monolithic terrain-conforming slab or hidden support surface.
  for (let segment = 0; segment < points.length - 1; segment += 1) {
    const a = points[segment]!;
    const b = points[segment + 1]!;
    const flight = run.flights[segment];
    if (!flight) continue;
    const length = Math.max(1e-7, Math.hypot(b[0] - a[0], b[1] - a[1]));
    const dx = (b[0] - a[0]) / length;
    const dz = (b[1] - a[1]) / length;
    const nx = dz;
    const nz = -dx;
    for (const side of [-1, 1] as const) {
      const endpoints = closedFlightTrimmedSideEndpoints(flight, a, side);
      if (!endpoints) continue;
      const ax = endpoints.start[0] + endpoints.outwardX * 0.012 - cx;
      const az = endpoints.start[1] + endpoints.outwardZ * 0.012 - cz;
      const bx = endpoints.end[0] + endpoints.outwardX * 0.012 - cx;
      const bz = endpoints.end[1] + endpoints.outwardZ * 0.012 - cz;
      const topA = localY(closedFlightWalkingEdgeHeight(flight, true));
      const topB = localY(closedFlightWalkingEdgeHeight(flight, false));
      const segmentChainage = chainages[segment] ?? 0;
      const startStation = segmentChainage + (endpoints.start[0] - a[0]) * flight.tangentX + (endpoints.start[1] - a[1]) * flight.tangentZ;
      const endStation = segmentChainage + (endpoints.end[0] - a[0]) * flight.tangentX + (endpoints.end[1] - a[1]) * flight.tangentZ;
      const terrainStart = stairSideTerrainY(run, side, startStation);
      const terrainEnd = stairSideTerrainY(run, side, endStation);
      const bottomA = Math.min(topA - edgeDepth, (terrainStart === null ? topA - edgeDepth : localY(terrainStart) - 0.08));
      const bottomB = Math.min(topB - edgeDepth, (terrainEnd === null ? topB - edgeDepth : localY(terrainEnd) - 0.08));
      pushOrientedQuad(
        solid,
        [ax, bottomA, az],
        [bx, bottomB, bz],
        [bx, topB, bz],
        [ax, topA, az],
        [nx * side, 0, nz * side],
        COURTYARD_STONE_FACE,
        0.78,
      );
    }
  }
}

function pushNorthConnectorRetainingEdges(
  solid: ReturnType<typeof createSink>,
  cx: number,
  cz: number,
  padBase: number,
): void {
  // w879956818 is only 1.9 m long, but the raw heightfield drops almost a metre
  // at its upper end. These two slim cheek planes close the retained fill at the
  // exact measured footway edges. They are low construction edges, not a court
  // wall or landscape terrace.
  const a = { x: -141.5, z: 333.7, y: -14.95 };
  const b = { x: -140.8, z: 331.9, y: -14.62 };
  const length = Math.max(1e-7, Math.hypot(b.x - a.x, b.z - a.z));
  const dx = (b.x - a.x) / length;
  const dz = (b.z - a.z) / length;
  const nx = dz;
  const nz = -dx;
  for (const side of [-1, 1] as const) {
    const offset = side * 1.04;
    const ax = a.x + nx * offset - cx;
    const az = a.z + nz * offset - cz;
    const bx = b.x + nx * offset - cx;
    const bz = b.z + nz * offset - cz;
    pushDoubleSidedVerticalQuad(
      solid,
      [ax, a.y - padBase - 1.06, az],
      [bx, b.y - padBase - 1.06, bz],
      [ax, a.y - padBase + 0.015, az],
      [bx, b.y - padBase + 0.015, bz],
      [nx * side, 0, nz * side],
      COURTYARD_STAIR_EDGE,
      0.86,
    );
  }
}

interface NewCabellGlazedBayControls {
  width: number;
  y0: number;
  y1: number;
  endClearance: number;
}

/** Bounded-inference envelope for the courtyard curtain wall. The measured
 * connector edge is the only hard horizontal control; the narrow equal end
 * clearances, 1.02 m sill/base transition, 18.42 m head, 1.52 m interior
 * depth, transom rhythm, and restrained interior landing mass are inferred from
 * the renovation photographs rather than surveyed dimensions. */
function newCabellGlazedBayControls(frame: FacadeFrame): NewCabellGlazedBayControls {
  const endClearance = 0.36;
  return {
    width: Math.max(4.8, frame.length - endClearance * 2),
    y0: 1.02,
    y1: LIDAR_EAVE_HEIGHT - 0.1,
    endClearance,
  };
}

function pushShellEdgeQuad(
  solid: ReturnType<typeof createSink>,
  ax: number,
  az: number,
  cx: number,
  cz: number,
  y0: number,
  y1: number,
  hex: number,
  inset = 0,
): void {
  const length = Math.hypot(cx - ax, cz - az);
  if (length < 1e-6 || y1 <= y0) return;
  const nx = (cz - az) / length;
  const nz = -(cx - ax) / length;
  const ox = -nx * inset;
  const oz = -nz * inset;
  pushOrientedQuad(
    solid,
    [ax + ox, y0, az + oz],
    [ax + ox, y1, az + oz],
    [cx + ox, y1, cz + oz],
    [cx + ox, y0, cz + oz],
    [nx, 0, nz],
    hex,
  );
}


function pushShellEdgeSlopedQuad(
  solid: ReturnType<typeof createSink>,
  ax: number,
  az: number,
  cx: number,
  cz: number,
  y0: number,
  ya: number,
  yb: number,
  hex: number,
  inset = 0,
): void {
  const length = Math.hypot(cx - ax, cz - az);
  if (length < 1e-6 || Math.max(ya, yb) <= y0 + 1e-6) return;
  const nx = (cz - az) / length;
  const nz = -(cx - ax) / length;
  const ox = -nx * inset;
  const oz = -nz * inset;
  pushOrientedQuad(
    solid,
    [ax + ox, y0, az + oz],
    [ax + ox, ya, az + oz],
    [cx + ox, yb, cz + oz],
    [cx + ox, y0, cz + oz],
    [nx, 0, nz],
    hex,
  );
}

/** Emit a vertical wall whose top follows the measured piecewise termination
 * profile. Breakpoints are evidence-knot projections, so flat eaves remain flat
 * and measured triangular rake/gable sections retain their sloped brick closure
 * instead of being clipped to a uniform wallplate. */
function pushProfiledShellEdge(
  solid: ReturnType<typeof createSink>,
  edgeIndex: number,
  ax: number,
  az: number,
  cx: number,
  cz: number,
  y0: number,
  profile: NewCabellWallTopProfile,
  hex: number,
  inset = 0,
  globalStartT = 0,
  globalEndT = 1,
): void {
  // Breakpoints and sampled heights are parameterized over the complete shell
  // edge. Opening-side masonry returns are only subranges of that edge, so clip
  // the measured knot sequence into the requested global range rather than
  // compressing the entire termination profile into each narrow return.
  const startT = Math.max(0, Math.min(1, globalStartT));
  const endT = Math.max(startT, Math.min(1, globalEndT));
  const stops = [
    startT,
    ...profile.breakpointsForEdge(edgeIndex).filter((t) => t > startT + 1e-7 && t < endT - 1e-7),
    endT,
  ];
  for (let index = 0; index + 1 < stops.length; index += 1) {
    const t0 = stops[index]!;
    const t1 = stops[index + 1]!;
    if (t1 - t0 < 1e-7) continue;
    const x0 = ax + (cx - ax) * t0;
    const z0 = az + (cz - az) * t0;
    const x1 = ax + (cx - ax) * t1;
    const z1 = az + (cz - az) * t1;
    pushShellEdgeSlopedQuad(
      solid,
      x0,
      z0,
      x1,
      z1,
      y0,
      profile.heightAtEdge(edgeIndex, t0),
      profile.heightAtEdge(edgeIndex, t1),
      hex,
      inset,
    );
  }
}

/** Above the inherited uniform shell plate, emit only the positive measured
 * closure wedge. Where the measured termination is at/below that plate the strip
 * vanishes; where gable/rake evidence rises above it, brick ownership continues
 * to the measured sloped line at unchanged boundary XY. */
function pushProfiledClosureStripEdge(
  solid: ReturnType<typeof createSink>,
  edgeIndex: number,
  ax: number,
  az: number,
  cx: number,
  cz: number,
  lowerY: number,
  profile: NewCabellWallTopProfile,
  hex: number,
): void {
  const stops = [0, ...profile.breakpointsForEdge(edgeIndex), 1];
  for (let index = 0; index + 1 < stops.length; index += 1) {
    const t0 = stops[index]!;
    const t1 = stops[index + 1]!;
    const ya = profile.heightAtEdge(edgeIndex, t0);
    const yb = profile.heightAtEdge(edgeIndex, t1);
    if (Math.max(ya, yb) <= lowerY + 0.025) continue;
    const x0 = ax + (cx - ax) * t0;
    const z0 = az + (cz - az) * t0;
    const x1 = ax + (cx - ax) * t1;
    const z1 = az + (cz - az) * t1;
    pushShellEdgeSlopedQuad(solid, x0, z0, x1, z1, lowerY, Math.max(lowerY, ya), Math.max(lowerY, yb), hex);
  }
}

/** Whole-triangle ownership filter for additive facade detail. Complete lower
 * fragments survive; fragments crossing above the nearest measured termination
 * are not clipped into invented partial sills, casing pieces, or upper openings. */
function appendSinkTrianglesBelowNewCabellTermination(
  target: ReturnType<typeof createSink>,
  source: ReturnType<typeof createSink>,
  profile: NewCabellWallTopProfile,
): void {
  for (let triangle = 0; triangle < source.triangleCount; triangle += 1) {
    const offset = triangle * 9;
    const x = ((source.positions[offset] ?? 0) + (source.positions[offset + 3] ?? 0) + (source.positions[offset + 6] ?? 0)) / 3;
    const z = ((source.positions[offset + 2] ?? 0) + (source.positions[offset + 5] ?? 0) + (source.positions[offset + 8] ?? 0)) / 3;
    const maximumY = profile.heightAtPoint([x, z]) + 0.08;
    if (
      (source.positions[offset + 1] ?? Infinity) > maximumY + 1e-6
      || (source.positions[offset + 4] ?? Infinity) > maximumY + 1e-6
      || (source.positions[offset + 7] ?? Infinity) > maximumY + 1e-6
    ) continue;
    target.positions.push(...source.positions.slice(offset, offset + 9));
    target.normals.push(...source.normals.slice(offset, offset + 9));
    target.colors.push(...source.colors.slice(offset, offset + 9));
    target.triangleCount += 1;
  }
}

/** New-Cabell-local base shell replacement. It preserves the shared shell's
 * brick wall, continuous dark base band, skirt depth, and roof-cap behavior on
 * every edge, but cuts the one measured courtyard connector edge into masonry
 * end returns plus bottom/head masonry around a real vertical aperture. Edge
 * matching uses midpoint/length geometry rather than mutable array order. */
function pushNewCabellBaseShellWithStairOpening(
  solid: ReturnType<typeof createSink>,
  ring: readonly Vec2[],
  wallHeight: number,
  skirtDepth: number,
  openingFrame: FacadeFrame | undefined,
  opening: NewCabellGlazedBayControls | undefined,
  measuredTopProfile?: NewCabellWallTopProfile,
): { openingMatched: boolean; openingAdditionalTriangles: number } {
  const shellRing = ensureCCW(ring);
  let openingMatched = false;
  for (let index = 0; index < shellRing.length; index += 1) {
    const a = shellRing[index]!;
    const c = shellRing[(index + 1) % shellRing.length]!;
    const length = Math.hypot(c[0] - a[0], c[1] - a[1]);
    if (length < 1e-6) continue;
    const midpointX = (a[0] + c[0]) / 2;
    const midpointZ = (a[1] + c[1]) / 2;
    const isOpening = openingFrame !== undefined && opening !== undefined
      && Math.hypot(midpointX - openingFrame.x, midpointZ - openingFrame.z) <= 0.08
      && Math.abs(length - openingFrame.length) <= 0.08;

    if (!isOpening) {
      if (measuredTopProfile) {
        pushProfiledShellEdge(solid, index, a[0], a[1], c[0], c[1], -skirtDepth, measuredTopProfile, BRICK);
      } else {
        pushShellEdgeQuad(solid, a[0], a[1], c[0], c[1], -skirtDepth, wallHeight, BRICK);
      }
      pushShellEdgeQuad(solid, a[0], a[1], c[0], c[1], -skirtDepth, 0.62, BRICK_DARK, -0.045);
      continue;
    }

    openingMatched = true;
    const ux = (c[0] - a[0]) / length;
    const uz = (c[1] - a[1]) / length;
    const halfWidth = Math.min(opening.width / 2, length / 2 - 0.08);
    const openAx = midpointX - ux * halfWidth;
    const openAz = midpointZ - uz * halfWidth;
    const openCx = midpointX + ux * halfWidth;
    const openCz = midpointZ + uz * halfWidth;
    // Narrow full-height masonry returns survive at both ends. Between them the
    // connector wall is genuinely open from the sill/base transition to the
    // eave-height head; only low masonry and the head band remain in the plane.
    if (measuredTopProfile) {
      const openT0 = Math.max(0, Math.min(1, (Math.hypot(openAx - a[0], openAz - a[1]) / length)));
      const openT1 = Math.max(0, Math.min(1, (Math.hypot(openCx - a[0], openCz - a[1]) / length)));
      pushProfiledShellEdge(solid, index, a[0], a[1], c[0], c[1], -skirtDepth, measuredTopProfile, BRICK, 0, 0, openT0);
      pushProfiledShellEdge(solid, index, a[0], a[1], c[0], c[1], -skirtDepth, measuredTopProfile, BRICK, 0, openT1, 1);
      pushShellEdgeQuad(solid, openAx, openAz, openCx, openCz, -skirtDepth, opening.y0, BRICK);
      pushShellEdgeSlopedQuad(
        solid,
        openAx,
        openAz,
        openCx,
        openCz,
        opening.y1,
        Math.max(opening.y1, measuredTopProfile.heightAtEdge(index, openT0)),
        Math.max(opening.y1, measuredTopProfile.heightAtEdge(index, openT1)),
        BRICK,
      );
    } else {
      pushShellEdgeQuad(solid, a[0], a[1], openAx, openAz, -skirtDepth, wallHeight, BRICK);
      pushShellEdgeQuad(solid, openCx, openCz, c[0], c[1], -skirtDepth, wallHeight, BRICK);
      pushShellEdgeQuad(solid, openAx, openAz, openCx, openCz, -skirtDepth, opening.y0, BRICK);
      pushShellEdgeQuad(solid, openAx, openAz, openCx, openCz, opening.y1, wallHeight, BRICK);
    }
    // The existing darker base band remains continuous because the aperture
    // starts above it; it is outward-offset exactly as in the shared shell.
    pushShellEdgeQuad(solid, a[0], a[1], c[0], c[1], -skirtDepth, 0.62, BRICK_DARK, -0.045);
  }
  if (!measuredTopProfile) pushPolygonCap(solid, shellRing, undefined, wallHeight + 0.015, ROOF_MEMBRANE);
  return { openingMatched, openingAdditionalTriangles: openingMatched ? 6 : 0 };
}

function pushInteriorFloorPlate(
  solid: ReturnType<typeof createSink>,
  frame: FacadeFrame,
  width: number,
  y: number,
  frontOutward: number,
  rearOutward: number,
  upward: boolean,
): void {
  pushOrientedQuad(
    solid,
    facadePoint3(frame, -width / 2, frontOutward, y),
    facadePoint3(frame, width / 2, frontOutward, y),
    facadePoint3(frame, width / 2, rearOutward, y),
    facadePoint3(frame, -width / 2, rearOutward, y),
    [0, upward ? 1 : -1, 0],
    TRIM_WHITE,
    upward ? 0.72 : 0.95,
  );
}

function pushInferredStairRibbon(
  solid: ReturnType<typeof createSink>,
  frame: FacadeFrame,
  along0: number,
  y0: number,
  along1: number,
  y1: number,
  ribbonWidth: number,
  outward: number,
): void {
  const deltaAlong = along1 - along0;
  const deltaY = y1 - y0;
  const length = Math.max(1e-6, Math.hypot(deltaAlong, deltaY));
  const offsetAlong = (-deltaY / length) * ribbonWidth / 2;
  const offsetY = (deltaAlong / length) * ribbonWidth / 2;
  pushOrientedQuad(
    solid,
    facadePoint3(frame, along0 + offsetAlong, outward, y0 + offsetY),
    facadePoint3(frame, along1 + offsetAlong, outward, y1 + offsetY),
    facadePoint3(frame, along1 - offsetAlong, outward, y1 - offsetY),
    facadePoint3(frame, along0 - offsetAlong, outward, y0 - offsetY),
    [frame.nx, 0, frame.nz],
    COURTYARD_STONE_FACE,
    0.18,
  );
}

/** Evidence-bounded New Cabell curtain-wall/stair volume. Direct daytime and
 * architectural evidence reads as continuous transparent glass with pale floor
 * slabs and interior mass visible through every pane, so this lane uses the
 * dedicated opt-in transparent curtain-glass material rather than the shared
 * opaque punched-window material. The dark aluminum frame grid remains opaque
 * and proud of the single continuous glass sheet. */
function pushNewCabellGlazedStairBay(
  solid: ReturnType<typeof createSink>,
  transparentGlazing: ReturnType<typeof createSink>,
  frame: FacadeFrame,
  controls: NewCabellGlazedBayControls,
  floorPitch: number,
): { bayCount: number; continuousGlassSheets: number; interiorDepthMeters: number } {
  const { width, y0, y1 } = controls;
  const height = y1 - y0;
  const centerY = (y0 + y1) / 2;
  const frameOutward = 0.052;
  const glassOutward = 0.027;
  const perimeter = 0.13;
  // Direct courtyard photography shows five broad structural bays across the
  // measured connector width (roughly 2.2-2.4 m each), not a dense narrow
  // storefront rhythm. Keep the rounding explicit because the measured width is
  // the hard control while exact mullion spacing is bounded visual inference.
  const bayCount = Math.max(5, Math.round(width / 2.28));
  const cellWidth = width / bayCount;

  // Continuous dark bronze/black aluminum perimeter frame.
  for (const side of [-1, 1]) {
    pushPanel(solid, frame, side * (width / 2 - perimeter / 2), centerY, perimeter, height, frameOutward, WINDOW_DARK, 0.98);
  }
  pushPanel(solid, frame, 0, y0 + perimeter / 2, width, perimeter, frameOutward, WINDOW_DARK, 0.98);
  pushPanel(solid, frame, 0, y1 - perimeter / 2, width, perimeter, frameOutward, WINDOW_DARK, 0.98);

  // Equal vertical divisions target the photographed broad structural bay
  // rhythm; exact spacing/profile dimensions remain bounded inference.
  for (let bay = 1; bay < bayCount; bay += 1) {
    const along = -width / 2 + bay * cellWidth;
    pushPanel(solid, frame, along, centerY, 0.075, height - perimeter * 2, frameOutward + 0.006, WINDOW_DARK, 0.96);
  }

  const primaryLevels: number[] = [];
  for (let y = y0 + floorPitch; y < y1 - 0.18; y += floorPitch) primaryLevels.push(y);
  const intermediateLevels = primaryLevels.map((y) => y - floorPitch / 2).filter((y) => y > y0 + 0.34 && y < y1 - 0.3);
  for (const y of primaryLevels) {
    pushPanel(solid, frame, 0, y, width - perimeter * 2, 0.11, frameOutward + 0.007, WINDOW_DARK, 0.98);
  }
  for (const y of intermediateLevels) {
    pushPanel(solid, frame, 0, y, width - perimeter * 2, 0.048, frameOutward + 0.005, WINDOW_DARK, 0.9);
  }

  // One continuous transparent sheet sits just behind the opaque frame grid.
  // It intentionally spans mullions/transoms and the door leaves as a single
  // physical enclosure; the dark metal geometry in front supplies the visual
  // subdivision, so there are no missing/checkerboard panes and no coplanar
  // transparent layers.
  pushPanel(transparentGlazing, frame, 0, centerY, width - 0.14, height - 0.14, glassOutward, GLASS, 0.92);

  // Shallow interior volume: rear plane, side cheeks, slab edges, and partial
  // floor plates. The 1.52 m depth is a bounded visual inference, not a
  // surveyed building section.
  const interiorDepth = 1.52;
  const rearOutward = -interiorDepth;
  pushPanel(solid, frame, 0, centerY, width - 0.36, height - 0.28, rearOutward, TRIM_WHITE, 0.68);
  for (const side of [-1, 1]) {
    pushFacadeDepthQuad(
      solid,
      frame,
      side * (width / 2 - 0.08),
      y0 + 0.06,
      y1 - 0.06,
      rearOutward,
      -0.015,
      side < 0 ? 1 : -1,
      TRIM_WHITE,
      side < 0 ? 0.58 : 0.68,
    );
  }
  const slabLevels = primaryLevels.slice(0, 5);
  for (const y of slabLevels) {
    pushPanel(solid, frame, 0, y, width - 0.34, 0.14, -0.18, TRIM_WHITE, 0.9);
    // Walking-scale courtyard cameras sit below all slab levels here, so the
    // downward-facing pale soffit plane is the visible interior surface.
    pushInteriorFloorPlate(solid, frame, width - 0.42, y, -0.2, rearOutward + 0.04, false);
  }

  // Restrained schematic landing mass. Stair use is evidence-backed, but exact
  // flight positions, turn locations, riser counts, and landing dimensions are
  // not; visual review rejected diagonal ribbons as unsupported/artifact-like,
  // so only one subdued horizontal interior mass remains behind the continuous transparent enclosure.
  pushInferredStairRibbon(solid, frame, -0.9, y0 + 2.82, 0.95, y0 + 2.82, 0.42, -1.04);

  // Paired dark-metal glazed entry doors occupy approximately the center
  // structural bay in the direct daytime evidence, not a four-metre storefront
  // opening. Existing exterior steps/rails are outside this helper and unchanged.
  const doorWidth = Math.min(cellWidth - 0.28, 2.05);
  const doorY0 = y0 + 0.04;
  const doorY1 = y0 + 2.5;
  const doorHeight = doorY1 - doorY0;
  const doorCenterY = (doorY0 + doorY1) / 2;
  for (const along of [-doorWidth / 2 + 0.04, 0, doorWidth / 2 - 0.04]) {
    pushPanel(solid, frame, along, doorCenterY, 0.08, doorHeight, 0.083, WINDOW_DARK, 1.0);
  }
  pushPanel(solid, frame, 0, doorY1 - 0.045, doorWidth, 0.09, 0.084, WINDOW_DARK, 1.0);
  pushPanel(solid, frame, 0, doorY0 + 0.035, doorWidth, 0.07, 0.084, WINDOW_DARK, 0.92);

  return { bayCount, continuousGlassSheets: 1, interiorDepthMeters: interiorDepth };
}

interface NewCabellMeshGuardSummary {
  panels: number;
  posts: number;
  frameUprights: number;
  solidTriangles: number;
  meshTriangles: number;
  pipeRails: number;
  pipePosts: number;
  pipeRailTriangles: number;
  measuredLineVertices: number;
  panelPitchMeters: number;
}

function interpolateVec2(a: Vec2, b: Vec2, t: number): Vec2 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Measured west stair/terrace guard w879956823. The centerline and corner are
 * hard measured anchors; only the 1.75 m-class panel division, small member
 * sizes, and aggregate fill opacity are bounded photographic inference. The
 * visual guard remains centered in the existing 0.4 m generic barrier collision
 * envelope and creates no collision owner of its own. */
function pushMeasuredWestMeshGuard(
  solid: ReturnType<typeof createSink>,
  mesh: ReturnType<typeof createSink>,
  terrain: TerrainSampler,
  cx: number,
  cz: number,
  padBase: number,
): Omit<NewCabellMeshGuardSummary, "pipeRails" | "pipePosts" | "pipeRailTriangles"> {
  const points = NEW_CABELL_WEST_MESH_GUARD_LINE.points;
  const segmentSpecs = [
    { a: points[0]!, b: points[1]!, bays: 7 },
    { a: points[1]!, b: points[2]!, bays: 6 },
  ];
  interface Boundary {
    x: number;
    z: number;
    ground: number;
    dx: number;
    dz: number;
    structural: boolean;
  }
  const boundaries = new Map<string, Boundary>();
  const panels: Array<{ a: Vec2; b: Vec2; groundA: number; groundB: number; dx: number; dz: number }> = [];
  let pitchSum = 0;
  let pitchCount = 0;

  for (const spec of segmentSpecs) {
    const length = Math.max(1e-7, Math.hypot(spec.b[0] - spec.a[0], spec.b[1] - spec.a[1]));
    const dx = (spec.b[0] - spec.a[0]) / length;
    const dz = (spec.b[1] - spec.a[1]) / length;
    pitchSum += length / spec.bays;
    pitchCount += 1;
    for (let boundaryIndex = 0; boundaryIndex <= spec.bays; boundaryIndex += 1) {
      const t = boundaryIndex / spec.bays;
      const [x, z] = interpolateVec2(spec.a, spec.b, t);
      const key = `${x.toFixed(5)}:${z.toFixed(5)}`;
      const structural = boundaryIndex === 0 || boundaryIndex === spec.bays || boundaryIndex === Math.round(spec.bays / 2);
      const existing = boundaries.get(key);
      if (existing) existing.structural = existing.structural || structural;
      else boundaries.set(key, { x, z, ground: terrain.sampleHeight(x, z), dx, dz, structural });
    }
    for (let bay = 0; bay < spec.bays; bay += 1) {
      const t0 = bay / spec.bays;
      const t1 = (bay + 1) / spec.bays;
      const a = interpolateVec2(spec.a, spec.b, t0);
      const b = interpolateVec2(spec.a, spec.b, t1);
      panels.push({ a, b, groundA: terrain.sampleHeight(a[0], a[1]), groundB: terrain.sampleHeight(b[0], b[1]), dx, dz });
    }
  }

  const localX = (x: number): number => x - cx;
  const localZ = (z: number): number => z - cz;
  const localY = (y: number): number => y - padBase;
  let posts = 0;
  let frameUprights = 0;
  let solidTriangles = 0;

  // Deeper square tube posts occur at the measured endpoints/corner and the
  // midpoint of each measured straight run. The narrower intermediate uprights
  // are panel perimeter frames, preserving the photographed fine rhythmic mesh
  // bays without pretending that unsurveyed spacing is a post-by-post survey.
  for (const boundary of boundaries.values()) {
    const x = localX(boundary.x);
    const z = localZ(boundary.z);
    if (boundary.structural) {
      pushUncappedRectangularBeam(
        solid,
        [x, localY(boundary.ground - 0.04), z],
        [x, localY(boundary.ground + 0.96), z],
        0.055,
        COURTYARD_GALVANIZED_STEEL,
        1.02,
      );
      posts += 1;
      solidTriangles += 8;
    } else {
      const halfWidth = 0.028;
      const ax = x - boundary.dx * halfWidth;
      const az = z - boundary.dz * halfWidth;
      const bx = x + boundary.dx * halfWidth;
      const bz = z + boundary.dz * halfWidth;
      pushDoubleSidedVerticalQuad(
        solid,
        [ax, localY(boundary.ground + 0.11), az],
        [bx, localY(boundary.ground + 0.11), bz],
        [ax, localY(boundary.ground + 0.89), az],
        [bx, localY(boundary.ground + 0.89), bz],
        [boundary.dz, 0, -boundary.dx],
        COURTYARD_GALVANIZED_STEEL,
        0.95,
      );
      frameUprights += 1;
      solidTriangles += 4;
    }
  }

  // Continuous square-tube cap and lower ledger. Each is centered exactly on
  // the measured centerline; even the largest 70 mm cap thickness is well inside
  // the existing 400 mm generic barrier collision envelope.
  for (const spec of segmentSpecs) {
    const ga = terrain.sampleHeight(spec.a[0], spec.a[1]);
    const gb = terrain.sampleHeight(spec.b[0], spec.b[1]);
    for (const [height, thickness] of [[0.955, 0.07], [0.13, 0.045]] as const) {
      pushUncappedRectangularBeam(
        solid,
        [localX(spec.a[0]), localY(ga + height), localZ(spec.a[1])],
        [localX(spec.b[0]), localY(gb + height), localZ(spec.b[1])],
        thickness,
        COURTYARD_GALVANIZED_STEEL,
        height > 0.5 ? 1.04 : 0.9,
      );
      solidTriangles += 8;
    }
  }

  // One flat transparent quad per framed bay. The Lambert mesh material is
  // double-sided, so these remain two triangles per bay rather than duplicated
  // coplanar cards; horizontal/vertical insets keep the fill inside the opaque
  // perimeter frame and avoid z-fighting the posts, cap, or ledger.
  for (const panel of panels) {
    const inset = 0.04;
    const ax = panel.a[0] + panel.dx * inset;
    const az = panel.a[1] + panel.dz * inset;
    const bx = panel.b[0] - panel.dx * inset;
    const bz = panel.b[1] - panel.dz * inset;
    pushOrientedQuad(
      mesh,
      [localX(ax), localY(panel.groundA + 0.17), localZ(az)],
      [localX(bx), localY(panel.groundB + 0.17), localZ(bz)],
      [localX(bx), localY(panel.groundB + 0.875), localZ(bz)],
      [localX(ax), localY(panel.groundA + 0.875), localZ(az)],
      [panel.dz, 0, -panel.dx],
      COURTYARD_MESH_FILL,
      1.0,
    );
  }

  return {
    panels: panels.length,
    posts,
    frameUprights,
    solidTriangles,
    meshTriangles: panels.length * 2,
    measuredLineVertices: points.length,
    panelPitchMeters: pitchSum / Math.max(1, pitchCount),
  };
}

/** Bounded pipe handrails for measured glazed-entry stair w879956817. The
 * generic closed-mineral stair walking surface remains owned by terrain/steps;
 * these rails are visual-only because exact post continuity and turns are not
 * surveyed. Rail centers sit outside the measured 1.25 m half-width. */
function pushGlazedEntryPipeHandrails(
  solid: ReturnType<typeof createSink>,
  terrain: TerrainSampler,
  cx: number,
  cz: number,
  padBase: number,
): { pipeRails: number; pipePosts: number; pipeRailTriangles: number } {
  const measured = measureStairLine(NEW_CABELL_GLAZED_ENTRY_STAIR_LINE, terrain);
  if (!measured || "reason" in measured) return { pipeRails: 0, pipePosts: 0, pipeRailTriangles: 0 };
  const a = measured.centerline[0]!;
  const b = measured.centerline[measured.centerline.length - 1]!;
  const length = Math.max(1e-7, Math.hypot(b[0] - a[0], b[1] - a[1]));
  const dx = (b[0] - a[0]) / length;
  const dz = (b[1] - a[1]) / length;
  const nx = dz;
  const nz = -dx;
  const localY = (y: number): number => y - padBase;
  let triangles = 0;
  for (const side of [-1, 1] as const) {
    const lateral = side * (measured.width * 0.5 + 0.065);
    const ax = a[0] + nx * lateral - cx;
    const az = a[1] + nz * lateral - cz;
    const bx = b[0] + nx * lateral - cx;
    const bz = b[1] + nz * lateral - cz;
    const ya = measured.startY;
    const yb = measured.endY;
    pushHexPipeBetween(
      solid,
      [ax, localY(ya + 0.9), az],
      [bx, localY(yb + 0.9), bz],
      0.045,
      COURTYARD_GALVANIZED_STEEL,
    );
    triangles += 12;
    for (const [x, z, y] of [[ax, az, ya], [bx, bz, yb]] as const) {
      pushUncappedRectangularBeam(
        solid,
        [x, localY(y + 0.025), z],
        [x, localY(y + 0.875), z],
        0.035,
        COURTYARD_GALVANIZED_STEEL,
        0.94,
      );
      triangles += 8;
    }
  }
  return { pipeRails: 2, pipePosts: 4, pipeRailTriangles: triangles };
}

function buildNewCabellMeshGuardSystems(
  solid: ReturnType<typeof createSink>,
  mesh: ReturnType<typeof createSink>,
  terrain: TerrainSampler | undefined,
  cx: number,
  cz: number,
  padBase: number,
): NewCabellMeshGuardSummary {
  if (!terrain) {
    return { panels: 0, posts: 0, frameUprights: 0, solidTriangles: 0, meshTriangles: 0, pipeRails: 0, pipePosts: 0, pipeRailTriangles: 0, measuredLineVertices: 0, panelPitchMeters: 0 };
  }
  const west = pushMeasuredWestMeshGuard(solid, mesh, terrain, cx, cz, padBase);
  const entry = pushGlazedEntryPipeHandrails(solid, terrain, cx, cz, padBase);
  return { ...west, ...entry };
}

function buildNewCabellMeasuredStairs(
  solid: ReturnType<typeof createSink>,
  terrain: TerrainSampler | undefined,
  cx: number,
  cz: number,
  padBase: number,
): { stairs: number; treadPlanes: number; retainingEdges: number; eastStepCount: number | null; eastSemanticStepCount: number | null } {
  if (!terrain) return { stairs: 0, treadPlanes: 0, retainingEdges: 0, eastStepCount: null, eastSemanticStepCount: null };
  let stairs = 0;
  let treadPlanes = 0;
  let eastStepCount: number | null = null;
  let eastSemanticStepCount: number | null = null;
  for (const line of [NEW_CABELL_WEST_STAIR_LINE, NEW_CABELL_EAST_STAIR_LINE] as const) {
    const measured = measureStairLine(line, terrain);
    if (!measured || "reason" in measured) continue;
    if (line.id === "w879956820" && measured.partition) pushClosedPartitionMeasuredStairConstruction(solid, measured, cx, cz, padBase);
    else pushOpenMeasuredStairConstruction(solid, measured, cx, cz, padBase);
    stairs += 1;
    treadPlanes += measured.treads.length;
    if (line.id === "w879956820") {
      eastStepCount = measured.stepCount;
      eastSemanticStepCount = measured.semanticStepCount ?? null;
    }
  }
  pushNorthConnectorRetainingEdges(solid, cx, cz, padBase);
  return { stairs, treadPlanes, retainingEdges: 2, eastStepCount, eastSemanticStepCount };
}


/** NCSEAT1 cost-by-redesign: drop generated triangles that are provably
 * invisible because every vertex sits at least `marginMeters` below the
 * authoritative terrain surface. The terrain surface is opaque and owns the
 * grade everywhere the landmark stands, so a fully buried triangle can never
 * contribute a single pixel; emitting it only spends the hard landmark
 * triangle budget. This culls construction debris such as stair-stringer and
 * plinth fragments swallowed by the graded slope — never partial triangles
 * (a partly exposed triangle is retained whole, so no visible edge arris can
 * open). Positions in the sink are stored in the building-pad frame, so the
 * world comparison re-adds the pad base and landmark origin exactly. */
function cullFullyBuriedSinkTriangles(
  solid: ReturnType<typeof createSink>,
  terrain: TerrainSampler,
  cx: number,
  cz: number,
  padBase: number,
  marginMeters: number,
): number {
  const positions = solid.positions;
  const normals = solid.normals;
  const colors = solid.colors;
  const keptPositions: number[] = [];
  const keptNormals: number[] = [];
  const keptColors: number[] = [];
  let culled = 0;
  for (let index = 0; index + 8 < positions.length; index += 9) {
    let minBurial = Infinity;
    for (let vertex = 0; vertex < 3; vertex += 1) {
      const offset = index + vertex * 3;
      const worldX = positions[offset]! + cx;
      const worldY = positions[offset + 1]! + padBase;
      const worldZ = positions[offset + 2]! + cz;
      minBurial = Math.min(minBurial, terrain.sampleHeight(worldX, worldZ) - worldY);
    }
    if (minBurial >= marginMeters) {
      culled += 1;
      continue;
    }
    for (let component = 0; component < 9; component += 1) {
      keptPositions.push(positions[index + component]!);
      keptNormals.push(normals[index + component]!);
      keptColors.push(colors[index + component]!);
    }
  }
  if (culled > 0) {
    solid.positions = keptPositions;
    solid.normals = keptNormals;
    solid.colors = keptColors;
    solid.triangleCount -= culled;
  }
  return culled;
}

export function buildNewCabellLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const [cx, cz] = position;
  const ring = localRing(building, cx, cz, 88, 62, 0.5);
  const plan = derivePlanFrame(ring);
  const pad = terrain && building ? measureTerrainPad(terrain, building.footprint) : { base: 0, skirtDepth: 1.8 };
  const solid = createSink();
  const glazing = createSink();
  const transparentCurtainGlazing = createSink();
  const transparentMeshGuard = createSink();

  const allSegments = classifySegments(ring, plan);
  const frontThreshold = plan.minV + (plan.maxV - plan.minV) * 0.72;
  const frontSegments = mergeCoplanarSegments(allSegments.filter((segment) =>
    segment.orientation === "horizontal" && segment.outward > 0 && segment.length > 6 && segment.plane > frontThreshold
  ));
  const westOuterSegments = allSegments.filter((segment) =>
    segment.orientation === "vertical" && segment.outward < 0 && segment.length > 6 && segment.plane < plan.minU + 2.6
  );
  const eastOuterSegments = allSegments.filter((segment) =>
    segment.orientation === "vertical" && segment.outward > 0 && segment.length > 6 && segment.plane > plan.maxU - 2.6
  );
  const rhythmSegments = [...frontSegments, ...westOuterSegments, ...eastOuterSegments];
  const entranceSegment = [...frontSegments].sort((a, b) => Math.abs(a.u) - Math.abs(b.u))[0];
  const entranceU = entranceSegment?.u ?? 0;
  const terraceWestU = entranceU - 18.2;
  const terraceEastU = entranceU + 18.2;

  // Keep the existing measured connector-plane discovery. The shell is built
  // only after that plane is known so the connector can carry a true vertical
  // aperture instead of hiding a brick wall behind the glazing system.
  const courtyardHorizontal = allSegments.filter((segment) =>
    segment.orientation === "horizontal" && segment.outward < 0 && segment.length > 8 && segment.start < entranceU && segment.end > entranceU
  );
  const northStairSegment = [...courtyardHorizontal].sort((a, b) => a.plane - b.plane)[0];
  const stairFrame = northStairSegment ? frameForSegment(plan, northStairSegment) : undefined;
  const glazedBayControls = stairFrame ? newCabellGlazedBayControls(stairFrame) : undefined;
  const outerOriginElevation = newCabellOuterOriginElevationMeters(terrain);
  // Landmark geometry is authored in the parent-pad frame even when a
  // terrainless structural probe cannot measure that pad. The immutable probe
  // fallback is the R5LAZSCAN0 production pad snapshot; live terrain still
  // recomputes the pad/provenance chain rather than freezing it.
  const measuredPadBase = terrain ? pad.base : -15.821375;
  const terminationVerticalOffset = NEWCABELL_WALLTOP_CONTRACT_NAVD88_TO_PRE_PAD_LOCAL_Y - (outerOriginElevation + measuredPadBase);
  const measuredWallTopProfile = createNewCabellTerminationProfile(ring, cx, cz, Infinity, terminationVerticalOffset);
  const lowerWallTopProfile = createNewCabellTerminationProfile(ring, cx, cz, LIDAR_EAVE_HEIGHT, terminationVerticalOffset);
  const shellConstruction = pushNewCabellBaseShellWithStairOpening(
    solid,
    ring,
    LIDAR_EAVE_HEIGHT,
    Math.max(1.8, pad.skirtDepth),
    stairFrame,
    glazedBayControls,
    lowerWallTopProfile,
  );
  for (let edgeIndex = 0; edgeIndex < ring.length; edgeIndex += 1) {
    const a = ring[edgeIndex]!;
    const c = ring[(edgeIndex + 1) % ring.length]!;
    pushProfiledClosureStripEdge(solid, edgeIndex, a[0], a[1], c[0], c[1], LIDAR_EAVE_HEIGHT, measuredWallTopProfile, BRICK);
  }
  let glazedBay = { bayCount: 0, continuousGlassSheets: 0, interiorDepthMeters: 0 };
  let glazedBayTriangles = 0;

  const upperFacadeDetailSolid = createSink();
  const upperFacadeDetailGlazing = createSink();
  pushBaseAndEaveBands(upperFacadeDetailSolid, plan, rhythmSegments);
  const rhythm = pushContinuousBayRhythm(upperFacadeDetailSolid, upperFacadeDetailGlazing, plan, rhythmSegments, entranceU, (segment, coordinate, floor) => {
    if (segment.orientation !== "horizontal" || segment.outward <= 0) return false;
    if (floor === 0 && Math.abs(coordinate - entranceU) < 4.2) return true;
    if (floor === FLOOR_COUNT - 1 && Math.abs(coordinate - entranceU) < 5.4) return true;
    if (floor === FLOOR_COUNT - 1 && (Math.abs(coordinate - terraceWestU) < 2.85 || Math.abs(coordinate - terraceEastU) < 2.85)) return true;
    return false;
  });
  appendSinkTrianglesBelowNewCabellTermination(solid, upperFacadeDetailSolid, measuredWallTopProfile);
  appendSinkTrianglesBelowNewCabellTermination(glazing, upperFacadeDetailGlazing, measuredWallTopProfile);

  const measuredRoofTriangles = pushNewCabellMeasuredRoofscape(solid, cx, cz, measuredPadBase, outerOriginElevation, ROOF_SLATE);
  const roofscape = { count: 7, q80Masses: 0, triangles: measuredRoofTriangles };

  if (entranceSegment) {
    pushSouthEntrance(solid, glazing, frameForSegment(plan, entranceSegment));
  }

  const frontBasePlane = Math.min(...frontSegments.map((segment) => segment.plane));
  if (Number.isFinite(frontBasePlane)) {
    pushSouthTerrace(solid, glazing, horizontalFrame(plan, terraceWestU, frontBasePlane, 5.8, 1));
    pushSouthTerrace(solid, glazing, horizontalFrame(plan, terraceEastU, frontBasePlane, 5.8, 1));
  }

  let courtyardRecessedEntryPortals = 0;
  if (northStairSegment && stairFrame && glazedBayControls) {
    const beforeGlazedBayTriangles = solid.triangleCount + glazing.triangleCount + transparentCurtainGlazing.triangleCount;
    glazedBay = pushNewCabellGlazedStairBay(solid, transparentCurtainGlazing, stairFrame, glazedBayControls, FLOOR_PITCH);
    glazedBayTriangles = solid.triangleCount + glazing.triangleCount + transparentCurtainGlazing.triangleCount - beforeGlazedBayTriangles;
    courtyardRecessedEntryPortals = 1;

  }

  const courtyardLandscape = buildCourtyardLandscape(solid, cx, cz, pad.base, terrain);
  const courtyardBenchSupports = newCabellCourtEdgeSupportLayout();
  const courtyardBenchCapJoints = newCabellCourtEdgeCapJointLayout();
  const courtyardFacadeBands = pushCourtyardFacadeBands(solid, glazing, cx, cz);
  const courtyardMasonry = pushCourtyardMasonryRelief(solid, cx, cz);
  const solidRouteMasonry = pushSolidRouteWallMasonry(solid, terrain, cx, cz, pad.base);
  const beforeEndWallFenestrationTriangles = solid.triangleCount + glazing.triangleCount + transparentCurtainGlazing.triangleCount;
  const endWallFenestration = pushEndWallFenestration(solid, glazing, cx, cz);
  const endWallFenestrationTriangles = solid.triangleCount + glazing.triangleCount + transparentCurtainGlazing.triangleCount - beforeEndWallFenestrationTriangles;
  const courtyardStairs = buildNewCabellMeasuredStairs(solid, terrain, cx, cz, pad.base);
  const meshGuardSystems = buildNewCabellMeshGuardSystems(solid, transparentMeshGuard, terrain, cx, cz, pad.base);

  // NCSEAT1: recover the curved bench-wall triangle cost by culling generated
  // triangles that are provably invisible under the opaque terrain surface.
  // The 0.1 m margin is deliberately conservative against heightfield
  // interpolation; only whole triangles whose every vertex is buried deeper
  // than the margin are dropped, so no visible arris or seam can open.
  if (terrain) {
    cullFullyBuriedSinkTriangles(solid, terrain, cx, cz, pad.base, 0.1);
  }
  const punchedWindows = rhythm.reduce((sum, item) => sum + item.windows, 0);
  const projectingBayPiers = rhythm.reduce((sum, item) => sum + item.piers, 0);
  finishLandmark(group, "landmark-new-cabell-hall", cx, cz, solid, glazing, materials, {
    sixStoryBrickClassroomMass: true,
    northGlassCentralStair: true,
    courtyardGlazedStairShellOpeningMatched: shellConstruction.openingMatched,
    courtyardGlazedStairBayWidthMeters: glazedBayControls?.width ?? 0,
    courtyardGlazedStairBayEndClearanceMeters: glazedBayControls?.endClearance ?? 0,
    courtyardGlazedStairBayBottomMeters: glazedBayControls?.y0 ?? 0,
    courtyardGlazedStairBayHeadMeters: glazedBayControls?.y1 ?? 0,
    courtyardGlazedStairBayCount: glazedBay.bayCount,
    courtyardGlazedStairContinuousGlassSheets: glazedBay.continuousGlassSheets,
    courtyardGlazedStairInteriorDepthMeters: glazedBay.interiorDepthMeters,
    courtyardGlazedStairCurtainSystemTriangles: glazedBayTriangles,
    courtyardGlazedStairShellOpeningAdditionalTriangles: shellConstruction.openingAdditionalTriangles,
    courtyardGlazedStairTransparentMaterial: true,
    courtyardGlazedStairExactFlightPositions: false,
    southEntryPorch: true,
    southMonumentalStairWidthMeters: 10.8,
    southCenterPedimentedBay: true,
    continuousFloorBands: 5,
    punchedWindowShadowLiners: true,
    southTopFloorTerraces: 2,
    westCourtyardExteriorStair: true,
    courtyardOpenMeasuredStairs: courtyardStairs.stairs,
    courtyardMeasuredStairTreadPlanes: courtyardStairs.treadPlanes,
    courtyardEastSemanticStepCount: courtyardStairs.eastSemanticStepCount ?? 0,
    courtyardEastHumanScaleStepCount: courtyardStairs.eastStepCount ?? 0,
    duplicateMonolithicExteriorStairMass: false,
    courtyardNorthConnectorRetainingEdges: courtyardStairs.retainingEdges,
    courtyardWestMeshGuardMeasuredLine: "w879956823",
    courtyardWestMeshGuardPanels: meshGuardSystems.panels,
    courtyardWestMeshGuardPosts: meshGuardSystems.posts,
    courtyardWestMeshGuardFrameUprights: meshGuardSystems.frameUprights,
    courtyardWestMeshGuardPanelPitchMeters: meshGuardSystems.panelPitchMeters,
    courtyardWestMeshGuardSolidTriangles: meshGuardSystems.solidTriangles,
    courtyardWestMeshGuardTransparentTriangles: meshGuardSystems.meshTriangles,
    courtyardWestMeshGuardCollisionOwnersAdded: 0,
    courtyardWestFlatBarRailTrianglesRemoved: 36,
    glazedEntryPipeHandrails: meshGuardSystems.pipeRails,
    glazedEntryPipeHandrailPosts: meshGuardSystems.pipePosts,
    glazedEntryPipeHandrailTriangles: meshGuardSystems.pipeRailTriangles,
    glazedEntryPipeHandrailCollisionOwnersAdded: 0,
    eastSwitchbackMeshGuardExcluded: true,
    courtyardBuiltLowerCourt: courtyardLandscape.courtLandscape,
    courtyardMonolithicConcretePlate: false,
    courtyardCoherentPavedGroundPlane: true,
    courtyardPavingJointRuns: courtyardLandscape.courtPavingJointRuns,
    courtyardExposedPerimeterEdgeSegments: courtyardLandscape.courtExposedEdgeSegments,
    courtyardExposedPerimeterEdgeMaxDepthMeters: courtyardLandscape.courtExposedEdgeMaxDepthMeters,
    courtyardSurfaceVertices: courtyardLandscape.courtSurfaceVertices,
    courtyardCastConcretePanels: courtyardLandscape.courtCastPanels,
    courtyardCastConcretePanelFragments: courtyardLandscape.courtCastPanelFragments,
    courtyardRecessedJointFragments: courtyardLandscape.courtJointFragments,
    courtyardTerrainConformingTriangles: courtyardLandscape.courtConformalTriangles,
    courtyardRecessedPavingJoints: false,
    courtyardShaderOwnedBluestoneUnits: true,
    courtyardBluestoneCourseWidthMeters: CURVED_BLUESTONE_COURSE_WIDTH_METERS,
    courtyardBluestoneUnitLengthMeters: CURVED_BLUESTONE_UNIT_LENGTH_METERS,
    courtyardBluestoneJointWidthMeters: CURVED_BLUESTONE_JOINT_WIDTH_METERS,
    courtyardNarrowMeasuredWalkwayFinish: true,
    courtyardCurvedStoneEdgeSegments: courtyardLandscape.stoneEdgeSegments,
    courtyardCurvedStoneEdgeWidthMeters: NEW_CABELL_STONE_EDGE_WIDTH,
    courtyardCurvedStoneEdgeHeightMeters: NEW_CABELL_STONE_EDGE_HEIGHT,
    courtyardBenchOpenSteelFrame: true,
    courtyardBenchSupportPosts: courtyardBenchSupports.bayCount,
    courtyardBenchSupportPitchMeters: courtyardBenchSupports.pitchMeters,
    courtyardBenchSupportPostWidthMeters: NEW_CABELL_COURT_EDGE_SUPPORT_POST_WIDTH_METERS,
    courtyardBenchGravelStripWidthMeters: NEW_CABELL_COURT_EDGE_GRAVEL_STRIP_WIDTH_METERS,
    courtyardBenchCapUnits: courtyardBenchCapJoints.unitCount,
    courtyardBenchCapUnitPitchMeters: courtyardBenchCapJoints.pitchMeters,
    courtyardBenchCapJointCount: courtyardBenchCapJoints.jointCount,
    courtyardBenchCapJointWidthMeters: NEW_CABELL_COURT_EDGE_CAP_JOINT_WIDTH_METERS,
    courtyardLayeredPlantingBeds: courtyardLandscape.plantingBeds,
    courtyardLayeredPlantingBedSegments: courtyardLandscape.plantingBedSegments,
    courtyardHeterogeneousLayeredPlanting: true,
    courtyardContinuousMaturePlantingBed: "north",
    courtyardSparseYoungPlantingBeds: 2,
    courtyardLayeredPlantingMounds: courtyardLandscape.plantingMounds,
    courtyardExposedMulchBedSurface: true,
    courtyardSpeciesLevelPlanting: false,
    courtyardPlantingBedWidthMeters: courtyardLandscape.plantingBedWidthMeters,
    courtyardFacadeClerestorySegments: 0,
    courtyardFacadeClerestoryBays: 0,
    courtyardClerestoryWalkingScaleReveals: 0,
    courtyardUnsupportedLowClerestoryStrips: 0,
    courtyardFabricatedFullHeightMasonryPiers: 0,
    courtyardDarkFloorStringCourses: 0,
    courtyardPunchedWindowLongWallSegments: courtyardFacadeBands.longSegments,
    courtyardPunchedWindowBaysPerLongSegment: courtyardFacadeBands.baysPerSegment,
    courtyardPunchedWindowLargeRowsPerLongSegment: courtyardFacadeBands.largeRowsPerSegment,
    courtyardPunchedWindowLargeOpenings: courtyardFacadeBands.largeOpenings,
    courtyardPunchedWindowUpperOpenings: courtyardFacadeBands.upperOpenings,
    courtyardPunchedWindowBayPitchMeters: courtyardFacadeBands.bayPitchMeters,
    courtyardPunchedWindowNarrowLargeWidthMeters: courtyardFacadeBands.narrowLargeWindowWidthMeters,
    courtyardPunchedWindowWideLargeWidthMeters: courtyardFacadeBands.wideLargeWindowWidthMeters,
    courtyardPunchedWindowLargeHeightMeters: courtyardFacadeBands.largeWindowHeightMeters,
    courtyardPunchedWindowVerticalPitchMeters: courtyardFacadeBands.verticalPitchMeters,
    courtyardPunchedWindowCasingMeters: courtyardFacadeBands.casingMeters,
    courtyardPunchedWindowRevealDepthMeters: courtyardFacadeBands.revealDepthMeters,
    courtyardPunchedWindowSillProjectionMeters: courtyardFacadeBands.sillProjectionMeters,
    courtyardPunchedWindowWalkingScaleReveals: courtyardFacadeBands.walkingScaleReveals,
    courtyardMasonryPlinthSegments: courtyardMasonry.plinthSegments,
    courtyardPaleRooflineTrimSegments: courtyardMasonry.rooflineTrimSegments,
    courtyardProjectingStringCourses: courtyardMasonry.stringCourses,
    courtyardFullHeightMasonryPiers: courtyardMasonry.piers,
    solidRouteWallMasonrySegments: solidRouteMasonry.wallSegments,
    solidRouteWallSlopedPlinthSegments: solidRouteMasonry.slopedPlinthSegments,
    solidRouteWallCourtPlinthSegments: solidRouteMasonry.courtPlinthSegments,
    solidRouteWallStringCourses: solidRouteMasonry.stringCourses,
    solidRouteWallMasonryPiers: solidRouteMasonry.piers,
    solidRouteWallPaleRooflineTrimSegments: solidRouteMasonry.paleRooflineTrimSegments,
    endWallPunchedWindowSegments: endWallFenestration.segments,
    endWallPunchedWindowColumnsPerSegment: endWallFenestration.columnsPerSegment,
    endWallPunchedWindowRowsPerSegment: endWallFenestration.rowsPerSegment,
    endWallPunchedWindowOpenings: endWallFenestration.punchedWindows,
    endWallPunchedWindowWalkingScaleReveals: endWallFenestration.walkingScaleReveals,
    endWallDoorOpenings: endWallFenestration.doorOpenings,
    endWallAtticSlitOpenings: endWallFenestration.atticSlitOpenings,
    endWallFurtherWestServiceMassesLeftSolid: endWallFenestration.serviceMassesLeftSolid,
    endWallFenestrationTriangles,
    courtyardRecessedEntryPortals,
    courtyardWalkwayEdgeCheekSegments: courtyardLandscape.walkwayEdgeCheekSegments,
    courtyardGlassStairEntranceDoors: 2,
    courtyardVisualStairPadFrameCorrected: true,
    courtyardTerrainDrapedWalkingSurfaces: true,
    measuredFacade: false,
    measuredMassing: true,
    measuredLowerWallEaveBand: true,
    uniformUpperWallPlate: false,
    measuredLazRoofPlanes: roofscape.count,
    measuredLazRoofFaces: 9,
    measuredLazRoofTriangles: roofscape.triangles,
    measuredWalltopTerminationKnots: 148,
    localizedUpperRoofMasses: 0,
    roofQ80HeightMasses: 0,
    localizedStairPenthousePeakMass: false,
    lidarEaveMeters: LIDAR_EAVE_HEIGHT,
    continuousBayFacades: rhythm.length,
    continuousPunchedWindows: punchedWindows,
    walkingScaleWindowReveals: rhythm.reduce((sum, item) => sum + item.walkingScaleReveals, 0),
    projectingFacadeBayPiers: projectingBayPiers,
    punchedWindowGlassRecessMeters: 0.19,
    dominantFacadeBayPitchMeters: BAY_PITCH,
    dominantFacadeFloorCount: FLOOR_COUNT,
    inferredFenestrationRegularized: true,
  }, [
    "lane-supplied-lidar-extraction:w339366929:eave=18.52m;roof-q80=23.79m;peak=27.10m",
    "https://as.virginia.edu/news/after-four-years-facelift-complete-new-cabell-hall",
    "https://www.goodyclancy.com/project/new-cabell-hall/",
    "https://facilities.virginia.edu/centennial/projects/new-cabell-hall-renovation",
    "local-evidence:new-cabell-hall-courtyard-12-IMG_1641.jpg",
    "local-evidence:new-call-hall-live-06-UVa_New_Cabel_Panorama_15.jpg",
  ], {
    evidenceQuality: "lidar-measured-massing-curated-public-evidence-inferred-details",
    includeTriangleBudget: true,
    transparentGlazing: transparentCurtainGlazing,
    transparentMeshGuard,
    provenance: {
      lidar: {
        buildingId: "w339366929",
        eaveMeters: LIDAR_EAVE_HEIGHT,
        planeCount: 7,
        roofFaceCount: 9,
        walltopKnotCount: 148,
        note: "R5LAZSCAN0 USGS plane segmentation and walltop termination evidence supersede the earlier scalar q80/peak roof approximation; plane equations are preserved without vertical retuning.",
      },
      measured: [
        "seven measured LAZ roof planes are emitted as nine mutually exclusive ownership faces without vertical retuning",
        "piecewise walltop termination preserves flat eaves flat and measured gable/rake profiles sloped",
        "the uniform 27.2 m packed slab and unmeasured rooftop penthouse are suppressed for this shell",
        "courtyard stair centerlines/widths preserve OSM ways w879956820 and w879956822; w879956820 keeps its measured switchback vertices",
        "short north footway connector w879956818 preserves both measured vertices and uses a narrow retained construction profile into the curved walkway junction",
        "west upper footway connectors w879956826 and w879956827 preserve their measured vertices as narrow stair-landing walking links",
        "west guard mesh/frame centerline preserves all three measured vertices of barrier w879956823 inside its existing 0.4 m collision envelope; glazed-entry handrail centerlines/endpoints preserve measured stair w879956817 width and straight run without transferring walking-surface ownership",
      ],
      inferred: [
        "roof-face ownership is derived from measured seam-line arrangement and LAZ majority support; sparse/zero-coverage connector walltop runs use explicitly classified conservative interpolation rather than independent measurement",
        "punched-window rhythm is a regularized six-tier inferred bay system, not a window-by-window survey",
        "full-height shallow brick bay piers are inferred masonry depth structure; their 0.22 m projection is a walking-scale design derivation, not a surveyed dimension",
        "terrace rail and porch profiles are restrained representations of documented renovation elements",
        "the west open stair now uses pale bluestone/mineral tread planes, open risers, and thin galvanized plate stringers bounded by measured centerline w879956822; its former alternating bare-metal tread tints, dark flat-bar rails, and sparse invented uprights are removed rather than duplicated because w879956823 owns the adjacent measured guard edge. Mesh panel division, small square-tube/frame sizes, pipe diameter/post sizing, and the 0.28 aggregate subpixel mesh opacity are bounded photographic inference rather than surveyed product dimensions; the east courtyard switchback instead uses broad pale closed mineral treads, flat width-derived landings, and deep closed edge cheeks inferred from the courtyard terrace evidence, while its measured handrail tag is not visually reconstructed because post spacing/member sizes and landing turns are unmeasured",
        "low segmented curved stone edge profile, asymmetric dense-mature/sparse-young planting-mass profiles/heights, recessed control-joint sizes, courtyard punched-window dimensions/vertical pitch/casing/reveal/sill/roofline profiles, and sloped solid-route-wall foundation/pale-roofline relief are inferred from renovation photography and bounded inside the measured courtyard circulation rather than surveyed dimensions; the inner-court six-bay/four-large-row rhythm is registered to measured 29.585 m wall segments but is regularized evidence-bounded fenestration, not a window-by-window survey; no unjointed monolithic concrete finish plate, duplicated walkway cheek ribbon, triangular shrub-sheet construction, broad decorative mulch sheet, continuous seat-height retaining wall, fabricated solid-route pilaster/string-course grid, or measured courtyard window survey is claimed",
        "the courtyard glazed-stair clear width uses nearly all of the measured connector edge with narrow equal end clearances, while its exact clear width, 1.02 m base transition, 18.42 m eave-height head, 1.52 m interior depth, five broad structural bays with equalized spacing, dense transom rhythm, continuous transparent sheet tint/opacity/reflection calibration, paired-door frame sizes, and one subdued interior landing mass are bounded visual inference rather than surveyed dimensions; the sheet represents continuous physical glass rather than missing or selectively opaque panes, diagonal stair ribbons were rejected as unsupported visual artifacts, and exact stair flight positions or riser counts are not claimed",
        "regular transverse soapstone cap-unit joints are evidenced construction segmentation, but their 1.25 m target pitch, 8 mm seam-shadow abstraction, millimetric non-coplanar visualization offset, and lack of claimed support registration are bounded inference rather than surveyed spacing/depth/registration",
        "the east OSM eighteen-step tag is preserved as semantic evidence but treated as partial flight evidence because applying it to the whole six-metre measured rise would create non-walkable 343 mm risers",
        "the east bar end-wall punched-grid presence and door replacement are direct visual evidence in IMG_1641, while the matching west end-wall treatment, exact 4-column/5-row regularization, 3.8 m visual bay pitch, casing profile, and door position remain bounded derived/inferred visual reads rather than a measured window survey; four narrow horizontal attic slit/vent panels are included east-only as conservative dark rectangles within the exact +200-triangle end-wall cap, their shape/placement remains inferred rather than surveyed, the weaker-evidence west end omits them, and the further-west service masses remain solid because their fenestration evidence is unresolved and they are secondary in the proof composition",
      ],
      facadeRhythm: rhythm,
    },
  });
}
