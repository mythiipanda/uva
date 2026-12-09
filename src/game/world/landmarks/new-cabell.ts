import type * as THREE from "three";
import type { Vec2, WorldBuilding, WorldLine } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  COLUMN_WHITE,
  GLASS,
  ROOF_DARK,
  ROOF_SLATE,
  STONE,
  TRIM_WHITE,
} from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { colorRGB, createSink, pushQuad, pushTri } from "../../render/merge";
import { pushExtrudedWalls, pushHipRoof, pushPolygonCap, pushPolygonCapTo } from "../extrude";
import { appendRingCrossings, majorAxis, pointInPolygon, simplifyRing } from "../geo";
import { measureTerrainPad, NEW_CABELL_CURVED_WALKWAY_PROFILE, type TerrainSampler } from "../terrain-sampler";
import { measureStairLine, type MeasuredStairRun } from "../steps";
import type { MeasuredStairFlight, MeasuredStairSupportCell } from "../measured-stair-partition";
import { pushBeamBetween } from "./classical";
import {
  MEMGYM_GLASS,
  ROOF_MEMBRANE,
  WINDOW_DARK,
  clamp,
  collectFacadeEdges,
  facadePoint3,
  finishLandmark,
  localRing,
  pushBaseShell,
  pushBoxFrame,
  pushGlassStairBay,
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
): void {
  // Cost-aware depth redesign: distant repetitive sashes are a single dark
  // glass plane. The former individual pale backing cards were nearly hidden
  // behind that glass and cost almost five hundred triangles across the six
  // floors without creating inspectable depth. The saved budget is spent where
  // people walk: ground-floor windows keep a pale casing plus true side/head
  // reveal planes, while the courtyard receives physical masonry relief below.
  if (walkingScaleReveal) {
    pushPanel(solid, frame, along, centerY, WINDOW_WIDTH + 0.18, WINDOW_HEIGHT + 0.18, 0.018, TRIM_WHITE, 0.88);
  }
  pushPanel(glazing, frame, along, centerY, WINDOW_WIDTH, WINDOW_HEIGHT, 0.034, MEMGYM_GLASS, 0.95);
  if (!walkingScaleReveal) return;
  const y0 = centerY - WINDOW_HEIGHT / 2;
  const y1 = centerY + WINDOW_HEIGHT / 2;
  const glassOutward = 0.034;
  const casingOutward = 0.15;
  for (const side of [-1, 1]) {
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

const COURTYARD_STAIR_METAL = 0x4f5c60;
const COURTYARD_STAIR_METAL_LIGHT = 0x657276;
const COURTYARD_STAIR_EDGE = 0xc9c1ae;
const COURTYARD_CONCRETE = 0xf0cda0;
const COURTYARD_JOINT = 0xaa9a82;
const COURTYARD_DARK_STEEL = 0x3f4648;
const COURTYARD_RAIL_METAL = 0x252d2f;
const COURTYARD_STONE_CAP = 0xf4ead6;
const COURTYARD_STONE_FACE = 0xd0c6b4;
const COURTYARD_MULCH = 0x8a735a;
const COURTYARD_PLANT_LOW = 0x355f32;
const COURTYARD_PLANT_MID = 0x47743c;
const COURTYARD_PLANT_HIGH = 0x587f47;

const NEW_CABELL_STONE_EDGE_WIDTH = 0.32;
const NEW_CABELL_STONE_EDGE_HEIGHT = 0.14;
const NEW_CABELL_STONE_EDGE_EMBED = 0.035;

const NEW_CABELL_COURT_FLOOR_Y = -14.62;
const NEW_CABELL_COURT_SURFACE_Y = NEW_CABELL_COURT_FLOOR_Y + 0.034;
const NEW_CABELL_COURT_JOINT_WIDTH = 0.026;
// Joint filler is the shallow recessed continuous cast base visible only
// between individually emitted surface panels; no coplanar stripe is used.
const NEW_CABELL_COURT_JOINT_RECESS = 0.0032;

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
): number {
  const halfWidth = NEW_CABELL_STONE_EDGE_WIDTH / 2;
  const side = Math.sign(lateralCenter) || 1;
  const innerLateral = lateralCenter - side * halfWidth;
  const outerLateral = lateralCenter + side * halfWidth;
  let segments = 0;
  const pointAt = (frame: CourtyardPathFrame, lateral: number, y: number): [number, number, number] => [
    frame.x + frame.nx * lateral - cx,
    y,
    frame.z + frame.nz * lateral - cz,
  ];
  for (let index = 0; index < frames.length - 1; index += 1) {
    // Short stone units are butt-jointed. The reduced cross-section, unit
    // breaks in the frame chain, and slight mineral tone alternation prevent a
    // monolithic ribbon without spending triangles on hidden joint filler.
    const a = frames[index]!;
    const b = frames[index + 1]!;
    const bottomA = a.y - padBase - NEW_CABELL_STONE_EDGE_EMBED;
    const bottomB = b.y - padBase - NEW_CABELL_STONE_EDGE_EMBED;
    const topA = a.y - padBase + NEW_CABELL_STONE_EDGE_HEIGHT;
    const topB = b.y - padBase + NEW_CABELL_STONE_EDGE_HEIGHT;
    // Cap plus the path-facing low vertical cheek. The opposite cheek is
    // embedded in the adjoining mulch bed, so emitting it would spend hidden
    // triangles; the end caps still close the stone units where the bed stops.
    pushOrientedQuad(
      solid,
      pointAt(a, innerLateral, topA),
      pointAt(a, outerLateral, topA),
      pointAt(b, outerLateral, topB),
      pointAt(b, innerLateral, topB),
      [0, 1, 0],
      COURTYARD_STONE_CAP,
      index % 2 === 0 ? 0.955 : 1.0,
    );
    pushOrientedQuad(
      solid,
      pointAt(a, innerLateral, bottomA),
      pointAt(b, innerLateral, bottomB),
      pointAt(b, innerLateral, topB),
      pointAt(a, innerLateral, topA),
      [-a.nx * side, 0, -a.nz * side],
      COURTYARD_STONE_FACE,
      0.9,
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
  return segments;
}

interface RoundedProfilePoint {
  readonly position: [number, number, number];
  readonly lateral: number;
}

function roundedProfileStation(
  frame: CourtyardPathFrame,
  cx: number,
  cz: number,
  padBase: number,
  lateralCenter: number,
  width: number,
  baseLift: number,
  crownHeight: number,
  shape: readonly number[],
): RoundedProfilePoint[] {
  const groundY = frame.y - padBase + baseLift;
  return shape.map((amount, index) => {
    const normalized = shape.length === 1 ? 0 : index / (shape.length - 1) * 2 - 1;
    const lateral = lateralCenter + normalized * width / 2;
    return {
      lateral,
      position: [
        frame.x + frame.nx * lateral - cx,
        groundY + amount * crownHeight,
        frame.z + frame.nz * lateral - cz,
      ],
    };
  });
}

function capRoundedProfileEnd(
  solid: ReturnType<typeof createSink>,
  frame: CourtyardPathFrame,
  station: readonly RoundedProfilePoint[],
  sign: number,
  hex: number,
  tint: number,
): void {
  if (station.length < 3) return;
  const normal: [number, number, number] = [frame.dx * sign, 0, frame.dz * sign];
  const first = station[0]!;
  for (let index = 1; index < station.length - 1; index += 1) {
    const a = station[index]!;
    const b = station[index + 1]!;
    pushOrientedTri(solid, first.position, a.position, b.position, normal, hex, tint * 0.86);
  }
}

function pushRoundedPlantingRibbon(
  solid: ReturnType<typeof createSink>,
  frames: readonly CourtyardPathFrame[],
  cx: number,
  cz: number,
  padBase: number,
  lateralCenter: number,
  width: number,
  heightScale: number,
): number {
  // Five stations are enough for a continuous rounded shrub mass at walking
  // distance. NC8's seven-point profile spent 56 triangles on nearly identical
  // intermediate slope bands; that cost is reallocated here to architectural
  // depth while preserving the continuous non-triangular crown silhouette.
  const shape = [0, 0.42, 1, 0.42, 0];
  const endShape = [0, 0.38, 0.66, 0.38, 0];
  const seed = Math.abs(lateralCenter) * 0.73 + 0.37;
  const stations = frames.map((frame, index) => {
    const crownHeight = (0.425 + Math.sin(seed + index * 0.82) * 0.032) * heightScale;
    const isEnd = index === 0 || index === frames.length - 1;
    const widthScale = 1 + Math.sin(seed * 1.7 + index * 0.97) * 0.03;
    const centerOffset = lateralCenter + Math.sin(seed * 2.1 + index * 0.67) * 0.02;
    return roundedProfileStation(frame, cx, cz, padBase, centerOffset, width * widthScale, 0.052, crownHeight, isEnd ? endShape : shape);
  });

  const hex = COURTYARD_PLANT_LOW;
  for (let index = 0; index < stations.length - 1; index += 1) {
    const aFrame = frames[index]!;
    const bFrame = frames[index + 1]!;
    const nx = (aFrame.nx + bFrame.nx) / 2;
    const nz = (aFrame.nz + bFrame.nz) / 2;
    const a = stations[index]!;
    const b = stations[index + 1]!;
    for (let band = 0; band < shape.length - 1; band += 1) {
      const a0 = a[band]!;
      const a1 = a[band + 1]!;
      const b0 = b[band]!;
      const b1 = b[band + 1]!;
      const lateralDelta = Math.max(0.05, a1.lateral - a0.lateral);
      const slope = (a1.position[1] - a0.position[1]) / lateralDelta;
      const normalLength = Math.hypot(1, slope);
      const tint = 0.94 + ((index + band) % 4) * 0.018;
      const bandHex = band === 0 || band === shape.length - 2
        ? hex
        : band === 1 || band === shape.length - 3
          ? COURTYARD_PLANT_MID
          : COURTYARD_PLANT_HIGH;
      pushOrientedQuad(
        solid,
        a0.position,
        b0.position,
        b1.position,
        a1.position,
        [-nx * slope / normalLength, 1 / normalLength, -nz * slope / normalLength],
        bandHex,
        tint,
      );
    }
  }

  // Close only the two tiny ends. The long sides are continuous rounded
  // profile bands, so there are no isolated triangular fins or tent crowns.
  capRoundedProfileEnd(solid, frames[0]!, stations[0]!, -1, COURTYARD_PLANT_HIGH, 1.04);
  capRoundedProfileEnd(solid, frames[frames.length - 1]!, stations[stations.length - 1]!, 1, COURTYARD_PLANT_HIGH, 1.04);
  return frames.length - 1;
}

function pushLayeredPlantingBed(
  solid: ReturnType<typeof createSink>,
  frames: readonly CourtyardPathFrame[],
  cx: number,
  cz: number,
  padBase: number,
  lateralCenter: number,
  soilWidth: number,
  plantingWidth: number,
  heightScale: number,
): number {
  let segments = 0;
  const pointAt = (frame: CourtyardPathFrame, lateral: number, y: number): [number, number, number] => [
    frame.x + frame.nx * lateral - cx,
    y,
    frame.z + frame.nz * lateral - cz,
  ];
  const soilHalf = soilWidth / 2;
  for (let index = 0; index < frames.length - 1; index += 1) {
    const a = frames[index]!;
    const b = frames[index + 1]!;
    const soilYA = a.y - padBase + 0.042;
    const soilYB = b.y - padBase + 0.042;
    // Narrow mulch is a terrain-following bedding layer visible only as a
    // restrained mineral margin around the planting mass.
    pushOrientedQuad(
      solid,
      pointAt(a, lateralCenter - soilHalf, soilYA),
      pointAt(a, lateralCenter + soilHalf, soilYA),
      pointAt(b, lateralCenter + soilHalf, soilYB),
      pointAt(b, lateralCenter - soilHalf, soilYB),
      [0, 1, 0],
      COURTYARD_MULCH,
      0.94 + (index % 3) * 0.022,
    );
  }

  // The mass itself is continuous; using alternating measured frames keeps the
  // crown smoothly curved without paying for many nearly collinear 1.5 m
  // strips. The narrower mulch film above retains every measured frame.
  const ribbonFrames = frames.filter((_, index) => index % 2 === 0 || index === frames.length - 1);
  segments += pushRoundedPlantingRibbon(
    solid,
    ribbonFrames,
    cx,
    cz,
    padBase,
    lateralCenter,
    plantingWidth,
    heightScale,
  );
  return segments;
}

// Measured inner-U footprint edges. Courtyard facade treatment is bounded by
// these wall planes; it is masonry depth and a restrained clerestory rhythm,
// not an invented window-by-window survey of the renovation.
const NEW_CABELL_COURT_WALL_SEGMENTS: readonly (readonly [Vec2, Vec2])[] = [
  [[-176.3, 326.0], [-149.0, 337.4]],
  [[-148.3, 335.7], [-143.0, 337.9]],
  [[-143.0, 337.9], [-137.1, 340.3]],
  [[-137.8, 342.0], [-110.5, 353.4]],
];

// Additional measured footprint walls that dominate the curved-walkway and
// west-stair eye-level route. They are treated only as solid masonry planes:
// the evidence does not justify punching a repetitive window survey into these
// service/stair masses, but measured wall length/height does justify shallow
// pilaster, plinth, string-course, and eave relief. Endpoint order is chosen
// so the frame normal faces the walking route rather than the building core.
const NEW_CABELL_SOLID_ROUTE_WALL_SEGMENTS: readonly (readonly [Vec2, Vec2])[] = [
  [[-176.3, 326.0], [-169.9, 310.4]],
  [[-186.5, 321.7], [-179.7, 305.6]],
  [[-168.3, 310.2], [-165.0, 302.2]],
];

// Measured solid return from the east inner-U wall back toward the outer east
// range. In the fixed inner-court composition this is the large central blank
// plane; it remains solid masonry (no invented fenestration) but must carry
// the same base, pilaster, string-course, and eave depth as the other walls.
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

function pushClerestoryReveal(
  solid: ReturnType<typeof createSink>,
  frame: FacadeFrame,
  along: number,
  width: number,
): void {
  const centerY = 2.18;
  const height = 1.08;
  const y0 = centerY - height / 2;
  const y1 = centerY + height / 2;
  const glassOutward = 0.052;
  const casingOutward = 0.28;
  const strip = 0.17;

  // Vertical arrises and returns make each clerestory pane read as set into
  // masonry. Horizontal head/sill construction is emitted once per wall in
  // pushContinuousClerestoryCourses instead of being duplicated bay by bay;
  // that replacement is both cheaper and closer to a continuous cast course.
  for (const side of [-1, 1]) {
    const stripAlong = along + side * (width / 2 + strip / 2);
    pushPanel(solid, frame, stripAlong, centerY, strip, height, casingOutward, COURTYARD_STONE_FACE, 0.9);
    pushFacadeDepthQuad(
      solid,
      frame,
      along + side * width / 2,
      y0,
      y1,
      glassOutward,
      casingOutward,
      -side,
      COURTYARD_STONE_FACE,
      side < 0 ? 0.68 : 0.76,
    );
  }
}

function pushContinuousClerestoryCourses(
  solid: ReturnType<typeof createSink>,
  frame: FacadeFrame,
  usableWidth: number,
): void {
  const centerY = 2.18;
  const height = 1.08;
  const y0 = centerY - height / 2;
  const y1 = centerY + height / 2;
  const glassOutward = 0.052;
  const casingOutward = 0.28;
  const strip = 0.17;
  const faceWidth = usableWidth + strip * 2;
  const revealWidth = usableWidth;
  const half = revealWidth / 2;

  // Continuous cast head and sill courses cross the small masonry gaps between
  // panes. They pass behind the deeper brick pilasters, creating one coherent
  // horizontal shadow line rather than a row of separate appliqué frames.
  pushPanel(solid, frame, 0, y1 + strip / 2, faceWidth, strip, casingOutward, COURTYARD_STONE_FACE, 0.94);
  pushPanel(solid, frame, 0, y0 - strip / 2, faceWidth, strip, casingOutward, COURTYARD_STONE_CAP, 0.98);
  pushOrientedQuad(
    solid,
    facadePoint3(frame, -half, glassOutward, y1),
    facadePoint3(frame, half, glassOutward, y1),
    facadePoint3(frame, half, casingOutward, y1),
    facadePoint3(frame, -half, casingOutward, y1),
    [0, -1, 0],
    COURTYARD_STONE_FACE,
    0.62,
  );
  pushOrientedQuad(
    solid,
    facadePoint3(frame, -half, glassOutward, y0),
    facadePoint3(frame, half, glassOutward, y0),
    facadePoint3(frame, half, casingOutward, y0),
    facadePoint3(frame, -half, casingOutward, y0),
    [0, 1, 0],
    COURTYARD_STONE_CAP,
    0.96,
  );
}

function pushCourtyardFacadeBands(
  solid: ReturnType<typeof createSink>,
  glazing: ReturnType<typeof createSink>,
  cx: number,
  cz: number,
): { segments: number; bays: number; reveals: number } {
  let segments = 0;
  let bays = 0;
  let reveals = 0;
  for (const spec of courtyardWallSpecs(cx, cz)) {
    pushContinuousClerestoryCourses(solid, spec.frame, spec.usable);
    for (let bay = 0; bay < spec.bayCount; bay += 1) {
      const along = -spec.usable / 2 + (bay + 0.5) * (spec.usable / spec.bayCount);
      const width = Math.max(0.8, spec.usable / spec.bayCount - 0.5);
      pushPanel(glazing, spec.frame, along, 2.18, width, 1.08, 0.052, GLASS, 0.54);
      pushClerestoryReveal(solid, spec.frame, along, width);
      bays += 1;
      reveals += 1;
    }
    segments += 1;
  }
  return { segments, bays, reveals };
}

function pushCourtyardMasonryRelief(
  solid: ReturnType<typeof createSink>,
  cx: number,
  cz: number,
): { plinthSegments: number; stringCourses: number; piers: number } {
  let plinthSegments = 0;
  let stringCourses = 0;
  let piers = 0;
  for (const spec of courtyardWallSpecs(cx, cz)) {
    // The lower court finish is about 1.2 m above the building pad datum, so
    // the original buried base band is replaced visually by a court-contact
    // plinth and a projecting water-table course at the measured wall plane.
    pushProjectingHorizontalCourse(solid, spec.frame, 1.62, 0.82, 0.25, BRICK_DARK, 0.92);
    plinthSegments += 1;
    for (const y of [3.34, 6.76, 10.18, 13.6, 18.12]) {
      const eaveCourse = y > 17;
      pushProjectingHorizontalCourse(solid, spec.frame, y, eaveCourse ? 0.24 : 0.18, eaveCourse ? 0.26 : 0.19, BRICK_DARK, eaveCourse ? 0.98 : 0.94);
      stringCourses += 1;
    }
    const bayWidth = spec.usable / spec.bayCount;
    for (let boundary = 0; boundary <= spec.bayCount; boundary += 1) {
      const along = -spec.usable / 2 + boundary * bayWidth;
      pushCourtyardPier(solid, spec.frame, along);
      piers += 1;
    }
  }
  return { plinthSegments, stringCourses, piers };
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
): { wallSegments: number; slopedPlinthSegments: number; courtPlinthSegments: number; stringCourses: number; piers: number } {
  if (!terrain) return { wallSegments: 0, slopedPlinthSegments: 0, courtPlinthSegments: 0, stringCourses: 0, piers: 0 };
  let wallSegments = 0;
  let slopedPlinthSegments = 0;
  let courtPlinthSegments = 0;
  let stringCourses = 0;
  let piers = 0;
  const masonrySpecs = [
    ...solidRouteWallSpecs(cx, cz).map((spec) => ({ spec, courtContact: false })),
    ...courtSolidReturnWallSpecs(cx, cz).map((spec) => ({ spec, courtContact: true })),
  ];
  for (const { spec, courtContact } of masonrySpecs) {
    if (courtContact) {
      // The east solid return is the central blank wall in the fixed inner-
      // court view. Its walking surface is the lower court, not exterior grade,
      // so its base is a true court-contact plinth rather than a terrain strip.
      pushProjectingHorizontalCourse(solid, spec.frame, 1.62, 0.82, 0.25, BRICK_DARK, 0.92);
      courtPlinthSegments += 1;
    } else {
      pushSlopedRoutePlinth(solid, spec.frame, terrain, cx, cz, padBase);
      slopedPlinthSegments += 1;
    }
    // Restrained horizontal relief on solid service/stair masses: two
    // intermediate courses plus a deepened eave shadow line. No window rhythm
    // is invented on these measured but otherwise blank wall planes.
    for (const y of [6.76, 11.9, 18.12]) {
      const eaveCourse = y > 17;
      pushProjectingHorizontalCourse(solid, spec.frame, y, eaveCourse ? 0.3 : 0.24, eaveCourse ? 0.34 : 0.25, BRICK_DARK, eaveCourse ? 0.94 : 0.88);
      stringCourses += 1;
    }

    let pierBaseY = 1.22;
    if (!courtContact) {
      const half = spec.length / 2 - 0.24;
      const endpointLocalY = [-half, half].map((along) => {
        const local = facadePoint3(spec.frame, along, 0, 0);
        return terrain.sampleHeight(local[0] + cx, local[2] + cz) - padBase;
      });
      pierBaseY = Math.min(...endpointLocalY) - 0.05;
    }
    const fractions = spec.length > 15 ? [1 / 4, 1 / 2, 3 / 4] : spec.length > 12 ? [1 / 3, 2 / 3] : [0.5];
    for (const fraction of fractions) {
      pushCourtyardPier(solid, spec.frame, -spec.usable / 2 + fraction * spec.usable, pierBaseY, 0.82, 0.48);
      piers += 1;
    }
    wallSegments += 1;
  }
  return { wallSegments, slopedPlinthSegments, courtPlinthSegments, stringCourses, piers };
}

function clipLineInsideRing(ax: number, az: number, bx: number, bz: number, ring: readonly Vec2[]): [number, number][] {
  const crossings = [0, 1];
  appendRingCrossings(ax, az, bx, bz, ring, crossings);
  crossings.sort((a, b) => a - b);
  const unique: number[] = [];
  for (const t of crossings) {
    if (unique.length === 0 || t - unique[unique.length - 1]! > 1e-5) unique.push(t);
  }
  const runs: [number, number][] = [];
  for (let index = 0; index < unique.length - 1; index += 1) {
    const t0 = unique[index]!;
    const t1 = unique[index + 1]!;
    const tm = (t0 + t1) / 2;
    const x = ax + (bx - ax) * tm;
    const z = az + (bz - az) * tm;
    if (pointInPolygon(x, z, ring)) runs.push([t0, t1]);
  }
  return runs;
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

function pushPavedCourtSurface(
  solid: ReturnType<typeof createSink>,
  cx: number,
  cz: number,
  padBase: number,
): { jointRuns: number; exposedEdgeSegments: number; courtVertices: number; castPanels: number } {
  const ring = simplifyRing(NEW_CABELL_COURT_SURFACE_POLYGON, 0.12);
  const surfaceY = NEW_CABELL_COURT_SURFACE_Y - padBase;
  const axis = majorAxis(ring);
  const pointAt = (u: number, v: number): Vec2 => courtXz(axis, u, v);

  // The renovation finish is constructed as separate cast panels rather than a
  // single textured-over plate. Each panel is clipped from the measured court
  // boundary in the court's long-axis frame, inset around the control-joint
  // centerlines, and assigned only a very small mineral tone variation. The
  // joint filler below is real recessed geometry; no contrasting paint stripe
  // or coplanar decal is used.
  const uvRing = ring.map((point) => courtUv(axis, point));
  const us = uvRing.map((point) => point[0]);
  const vs = uvRing.map((point) => point[1]);
  const minU = Math.min(...us);
  const maxU = Math.max(...us);
  const minV = Math.min(...vs);
  const maxV = Math.max(...vs);
  const jointHalf = NEW_CABELL_COURT_JOINT_WIDTH / 2;
  const uJointStations = [-16.2, -10.8, -5.4, 0, 5.4, 10.8, 16.2]
    .filter((station) => station > minU + 0.42 && station < maxU - 0.42);
  const vJointStations = [-2.4, 2.4]
    .filter((station) => station > minV + 0.42 && station < maxV - 0.42);
  const uBounds = [minU, ...uJointStations, maxU];
  const vBounds = [minV, ...vJointStations, maxV];
  // Cast concrete remains structurally continuous below shallow sawcuts. The
  // recessed base is almost entirely hidden by the panel top planes and is
  // visible only in the narrow joint gaps, so no intersecting joint ribbons or
  // coplanar decal strips are needed.
  pushPolygonCap(
    solid,
    ring.map(([x, z]) => courtyardLocalXZ(cx, cz, x, z)),
    undefined,
    surfaceY - NEW_CABELL_COURT_JOINT_RECESS,
    COURTYARD_JOINT,
  );
  let castPanels = 0;
  for (let ui = 0; ui < uBounds.length - 1; ui += 1) {
    for (let vi = 0; vi < vBounds.length - 1; vi += 1) {
      const u0 = uBounds[ui]! + (ui > 0 ? jointHalf : 0);
      const u1 = uBounds[ui + 1]! - (ui < uBounds.length - 2 ? jointHalf : 0);
      const v0 = vBounds[vi]! + (vi > 0 ? jointHalf : 0);
      const v1 = vBounds[vi + 1]! - (vi < vBounds.length - 2 ? jointHalf : 0);
      if (u1 - u0 < 0.18 || v1 - v0 < 0.18) continue;
      const clippedUv = clipUvRect(uvRing, u0, v0, u1, v1);
      if (clippedUv.length < 3 || planarArea(clippedUv) < 0.025) continue;
      const localPanel = clippedUv.map(([u, v]) => {
        const [x, z] = courtXz(axis, u, v);
        return courtyardLocalXZ(cx, cz, x, z);
      });
      const mineralTint = 0.955 + ((ui * 7 + vi * 11) % 5) * 0.015;
      pushPolygonCapTo(localPanel, undefined, surfaceY, COURTYARD_CONCRETE, () => solid, () => mineralTint);
      castPanels += 1;
    }
  }

  let jointRuns = 0;
  const countJointLine = (a: Vec2, b: Vec2): void => {
    const lineLength = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (const [t0, t1] of clipLineInsideRing(a[0], a[1], b[0], b[1], ring)) {
      if ((t1 - t0) * lineLength >= 2.5) jointRuns += 1;
    }
  };
  for (const station of uJointStations) {
    countJointLine(pointAt(station, minV - 2), pointAt(station, maxV + 2));
  }
  for (const lateral of vJointStations) {
    countJointLine(pointAt(minU - 2, lateral), pointAt(maxU + 2, lateral));
  }

  const exposedEdgeIndices = [13, 0, 1, 2, 3, 4, 5];
  let exposedEdgeSegments = 0;
  for (const index of exposedEdgeIndices) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    if (!a || !b) continue;
    const length = Math.max(1e-7, Math.hypot(b[0] - a[0], b[1] - a[1]));
    const dx = (b[0] - a[0]) / length;
    const dz = (b[1] - a[1]) / length;
    const bottom = surfaceY - 0.065;
    pushOrientedQuad(
      solid,
      [a[0] - cx, bottom, a[1] - cz],
      [b[0] - cx, bottom, b[1] - cz],
      [b[0] - cx, surfaceY, b[1] - cz],
      [a[0] - cx, surfaceY, a[1] - cz],
      [dz, 0, -dx],
      COURTYARD_STONE_FACE,
      0.88,
    );
    exposedEdgeSegments += 1;
  }
  return { jointRuns, exposedEdgeSegments, courtVertices: ring.length, castPanels };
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
): {
  courtLandscape: boolean;
  courtPavingJointRuns: number;
  courtExposedEdgeSegments: number;
  courtSurfaceVertices: number;
  courtCastPanels: number;
  stoneEdgeSegments: number;
  walkwayEdgeCheekSegments: number;
  plantingBedSegments: number;
  plantingBeds: number;
  plantingBedWidthMeters: number;
} {
  const pavedCourt = pushPavedCourtSurface(solid, cx, cz, padBase);
  const frames = sampleCourtyardPathFrames(0.04, 0.86, 15);
  const stoneEdgeSegments = pushCurvedStoneEdge(solid, frames, cx, cz, padBase, 1.75);
  const walkwayEdgeCheekSegments = pushCurvedWalkwayEdgeCheeks(solid, frames, cx, cz, padBase);
  const northBed = sliceCourtyardFrames(frames, 1, 10);
  const southBedWest = sliceCourtyardFrames(frames, 2, 8);
  const southBedEast = sliceCourtyardFrames(frames, 9, 14);
  let plantingBedSegments = 0;
  plantingBedSegments += pushLayeredPlantingBed(solid, northBed, cx, cz, padBase, 3.45, 1.55, 1.16, 0.9);
  plantingBedSegments += pushLayeredPlantingBed(solid, southBedWest, cx, cz, padBase, -3.25, 1.62, 1.22, 1.0);
  plantingBedSegments += pushLayeredPlantingBed(solid, southBedEast, cx, cz, padBase, -3.2, 1.48, 1.1, 0.82);
  return {
    courtLandscape: true,
    courtPavingJointRuns: pavedCourt.jointRuns,
    courtExposedEdgeSegments: pavedCourt.exposedEdgeSegments,
    courtSurfaceVertices: pavedCourt.courtVertices,
    courtCastPanels: pavedCourt.castPanels,
    stoneEdgeSegments,
    walkwayEdgeCheekSegments,
    plantingBedSegments,
    plantingBeds: 3,
    plantingBedWidthMeters: 1.62,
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

/**
 * Emits the measured stair as an open industrial flight while preserving the
 * exact horizontal tread-top planes used by the production collision model.
 * The visual treads are individual thin planar surfaces with open risers;
 * continuous flat-bar side stringers and handrails follow the measured
 * centerline, including the east switchbacks. No solid stair mass or terrain-
 * draped zigzag ribbon is created.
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

  for (const [index, tread] of run.treads.entries()) {
    // Collision inserts a walkable surface at tread.topY over exactly this
    // polygon. Keeping the visible cap coplanar makes the machine support and
    // the visible stepping surface the same construction rather than separated
    // visual/collision approximations.
    pushPolygonCap(
      solid,
      localRing(tread.points),
      undefined,
      localY(tread.topY),
      index % 2 === 0 ? COURTYARD_STAIR_METAL_LIGHT : COURTYARD_STAIR_METAL,
    );
  }

  const points = run.centerline;
  const chainages = stairChainages(points);
  const frameAtVertex = (index: number): { dx: number; dz: number; nx: number; nz: number } => {
    const before = points[Math.max(0, index - 1)]!;
    const after = points[Math.min(points.length - 1, index + 1)]!;
    const length = Math.max(1e-7, Math.hypot(after[0] - before[0], after[1] - before[1]));
    const dx = (after[0] - before[0]) / length;
    const dz = (after[1] - before[1]) / length;
    return { dx, dz, nx: dz, nz: -dx };
  };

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
        COURTYARD_DARK_STEEL,
        0.92,
      );

      const railOffset = side * run.width * 0.53;
      const rax = a[0] + nx * railOffset - cx;
      const raz = a[1] + nz * railOffset - cz;
      const rbx = b[0] + nx * railOffset - cx;
      const rbz = b[1] + nz * railOffset - cz;
      const rya = localY(ya + 0.91);
      const ryb = localY(yb + 0.91);
      // A continuous flat-bar handrail. Its sloping top plane is visible from
      // walking height and reads as a thin steel bar without round-pipe cost.
      const railHalfWidth = 0.018;
      pushOrientedQuad(
        solid,
        [rax - nx * railHalfWidth, rya, raz - nz * railHalfWidth],
        [rax + nx * railHalfWidth, rya, raz + nz * railHalfWidth],
        [rbx + nx * railHalfWidth, ryb, rbz + nz * railHalfWidth],
        [rbx - nx * railHalfWidth, ryb, rbz - nz * railHalfWidth],
        [0, 1, 0],
        COURTYARD_RAIL_METAL,
        1.02,
      );
    }
  }

  // Uprights at close walking-scale intervals tie the continuous handrail back
  // to the stair chord. Measured switchback vertices are always included, and
  // long flights receive intermediate posts so the dark rails read as attached
  // stair construction rather than unsupported sky-crossing beams.
  const postChainages = new Set<number>();
  for (const chainage of chainages) postChainages.add(Number(chainage.toFixed(5)));
  const totalChainage = chainages[chainages.length - 1] ?? 0;
  for (let station = 2.35; station < totalChainage - 0.25; station += 2.35) {
    postChainages.add(Number(station.toFixed(5)));
  }
  const frameAtChainage = (chainage: number): { x: number; z: number; dx: number; dz: number; nx: number; nz: number } => {
    let segment = 0;
    while (segment < chainages.length - 2 && chainages[segment + 1]! < chainage) segment += 1;
    const a = points[segment]!;
    const b = points[Math.min(points.length - 1, segment + 1)]!;
    const segmentStart = chainages[segment] ?? 0;
    const segmentEnd = chainages[Math.min(chainages.length - 1, segment + 1)] ?? segmentStart + 1;
    const t = clamp((chainage - segmentStart) / Math.max(1e-7, segmentEnd - segmentStart), 0, 1);
    const frame = frameAtVertex(segment);
    return {
      x: a[0] + (b[0] - a[0]) * t,
      z: a[1] + (b[1] - a[1]) * t,
      dx: frame.dx,
      dz: frame.dz,
      nx: frame.nx,
      nz: frame.nz,
    };
  };
  for (const chainage of [...postChainages].sort((a, b) => a - b)) {
    const frame = frameAtChainage(chainage);
    const chord = stairChordHeight(run, chainage);
    for (const side of [-1, 1] as const) {
      const offset = side * run.width * 0.53;
      const px = frame.x + frame.nx * offset - cx;
      const pz = frame.z + frame.nz * offset - cz;
      const halfWidth = 0.02;
      const tangentX = frame.dx * halfWidth;
      const tangentZ = frame.dz * halfWidth;
      pushOrientedQuad(
        solid,
        [px - tangentX, localY(chord + 0.02), pz - tangentZ],
        [px + tangentX, localY(chord + 0.02), pz + tangentZ],
        [px + tangentX, localY(chord + 0.89), pz + tangentZ],
        [px - tangentX, localY(chord + 0.89), pz - tangentZ],
        [frame.nx * side, 0, frame.nz * side],
        COURTYARD_RAIL_METAL,
        0.96,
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

function pushRecessedPortalFrame(
  solid: ReturnType<typeof createSink>,
  frame: FacadeFrame,
  width: number,
  y0: number,
  y1: number,
): void {
  // Physical portal surround for the existing court-level pair of glass door
  // leaves. It does not create a new opening: the dark recessed door planes
  // remain the same size and position, while these jambs/head explain how the
  // leaves are built into the masonry stair bay.
  const glassOutward = 0.086;
  const casingOutward = 0.235;
  const strip = 0.16;
  const centerY = (y0 + y1) / 2;
  const height = y1 - y0;
  for (const side of [-1, 1]) {
    const stripAlong = side * (width / 2 + strip / 2);
    pushPanel(solid, frame, stripAlong, centerY, strip, height, casingOutward, COURTYARD_STONE_FACE, 0.9);
    pushFacadeDepthQuad(
      solid,
      frame,
      side * width / 2,
      y0,
      y1,
      glassOutward,
      casingOutward,
      -side,
      COURTYARD_STONE_FACE,
      side < 0 ? 0.64 : 0.72,
    );
  }
  pushPanel(solid, frame, 0, y1 + strip / 2, width + strip * 2, strip, casingOutward, COURTYARD_STONE_CAP, 0.94);
  pushOrientedQuad(
    solid,
    facadePoint3(frame, -width / 2, glassOutward, y1),
    facadePoint3(frame, width / 2, glassOutward, y1),
    facadePoint3(frame, width / 2, casingOutward, y1),
    facadePoint3(frame, -width / 2, casingOutward, y1),
    [0, -1, 0],
    COURTYARD_STONE_FACE,
    0.58,
  );
  // A recessed dark throat behind the paired leaves keeps the entrance reading
  // as a shaded opening rather than a blue sticker on the wall. It is inset
  // within the existing documented stair bay, not an additional punched door.
  pushPanel(solid, frame, 0, centerY, width - 0.08, height - 0.08, glassOutward - 0.018, WINDOW_DARK, 0.5);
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

  pushBaseShell(solid, ring, LIDAR_EAVE_HEIGHT, Math.max(1.8, pad.skirtDepth));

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

  pushBaseAndEaveBands(solid, plan, rhythmSegments);
  const rhythm = pushContinuousBayRhythm(solid, glazing, plan, rhythmSegments, entranceU, (segment, coordinate, floor) => {
    if (segment.orientation !== "horizontal" || segment.outward <= 0) return false;
    if (floor === 0 && Math.abs(coordinate - entranceU) < 4.2) return true;
    if (floor === FLOOR_COUNT - 1 && Math.abs(coordinate - entranceU) < 5.4) return true;
    if (floor === FLOOR_COUNT - 1 && (Math.abs(coordinate - terraceWestU) < 2.85 || Math.abs(coordinate - terraceEastU) < 2.85)) return true;
    return false;
  });

  const roofscape = pushMeasuredRoofscape(solid, plan);

  if (entranceSegment) {
    pushSouthEntrance(solid, glazing, frameForSegment(plan, entranceSegment));
  }

  const frontBasePlane = Math.min(...frontSegments.map((segment) => segment.plane));
  if (Number.isFinite(frontBasePlane)) {
    pushSouthTerrace(solid, glazing, horizontalFrame(plan, terraceWestU, frontBasePlane, 5.8, 1));
    pushSouthTerrace(solid, glazing, horizontalFrame(plan, terraceEastU, frontBasePlane, 5.8, 1));
  }

  const courtyardHorizontal = allSegments.filter((segment) =>
    segment.orientation === "horizontal" && segment.outward < 0 && segment.length > 8 && segment.start < entranceU && segment.end > entranceU
  );
  const northStairSegment = [...courtyardHorizontal].sort((a, b) => a.plane - b.plane)[0];
  let courtyardRecessedEntryPortals = 0;
  if (northStairSegment) {
    const stairFrame = frameForSegment(plan, northStairSegment);
    const stairBayWidth = clamp(stairFrame.length * 0.46, 4.8, 6.2);
    pushGlassStairBay(solid, glazing, stairFrame, stairBayWidth, 1.0, LIDAR_ROOF_Q80_HEIGHT - 0.34, FLOOR_PITCH);
    // Court-level entrance doors are legible as darker recessed glass leaves
    // within the documented full-height stair bay; no extra doorway or signage
    // is invented beyond the measured central stair volume.
    for (const along of [-0.48, 0.48]) {
      pushPanel(glazing, stairFrame, along, 2.38, 0.86, 2.18, 0.086, GLASS, 0.46);
    }
    pushPanel(solid, stairFrame, 0, 2.38, 0.07, 2.24, 0.105, TRIM_WHITE, 0.92);
    pushPanel(solid, stairFrame, 0, 1.32, Math.min(2.1, stairBayWidth - 0.6), 0.075, 0.108, TRIM_WHITE, 0.86);
    pushRecessedPortalFrame(solid, stairFrame, 2.05, 1.25, 3.48);
    courtyardRecessedEntryPortals = 1;

    const penthouseWidth = 6.4;
    const penthouseDepth = 4.4;
    const penthouseCenterV = northStairSegment.plane + 3.0;
    const penthouseRing = centeredUvRect(plan, entranceU, penthouseCenterV, penthouseWidth, penthouseDepth);
    pushExtrudedWalls(solid, penthouseRing, LIDAR_ROOF_Q80_HEIGHT - 0.22, LIDAR_PEAK_HEIGHT, BRICK_DARK);
    pushPolygonCap(solid, penthouseRing, undefined, LIDAR_PEAK_HEIGHT, ROOF_MEMBRANE);
    const penthouseFace = horizontalFrame(plan, entranceU, penthouseCenterV - penthouseDepth / 2 - 0.012, penthouseWidth, -1);
    pushPanel(glazing, penthouseFace, 0, 25.35, 2.75, 2.35, 0.065, GLASS, 0.66);
    for (const along of [-1.42, 0, 1.42]) {
      pushPanel(solid, penthouseFace, along, 25.35, 0.07, 2.42, 0.09, TRIM_WHITE, 0.95);
    }
  }

  const courtyardLandscape = buildCourtyardLandscape(solid, cx, cz, pad.base);
  const courtyardFacadeBands = pushCourtyardFacadeBands(solid, glazing, cx, cz);
  const courtyardMasonry = pushCourtyardMasonryRelief(solid, cx, cz);
  const solidRouteMasonry = pushSolidRouteWallMasonry(solid, terrain, cx, cz, pad.base);
  const courtyardStairs = buildNewCabellMeasuredStairs(solid, terrain, cx, cz, pad.base);

  const punchedWindows = rhythm.reduce((sum, item) => sum + item.windows, 0);
  const projectingBayPiers = rhythm.reduce((sum, item) => sum + item.piers, 0);
  finishLandmark(group, "landmark-new-cabell-hall", cx, cz, solid, glazing, materials, {
    sixStoryBrickClassroomMass: true,
    northGlassCentralStair: true,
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
    courtyardBuiltLowerCourt: courtyardLandscape.courtLandscape,
    courtyardMonolithicConcretePlate: false,
    courtyardCoherentPavedGroundPlane: true,
    courtyardPavingJointRuns: courtyardLandscape.courtPavingJointRuns,
    courtyardExposedPerimeterEdgeSegments: courtyardLandscape.courtExposedEdgeSegments,
    courtyardSurfaceVertices: courtyardLandscape.courtSurfaceVertices,
    courtyardCastConcretePanels: courtyardLandscape.courtCastPanels,
    courtyardRecessedPavingJoints: true,
    courtyardNarrowMeasuredWalkwayFinish: true,
    courtyardCurvedStoneEdgeSegments: courtyardLandscape.stoneEdgeSegments,
    courtyardCurvedStoneEdgeWidthMeters: NEW_CABELL_STONE_EDGE_WIDTH,
    courtyardCurvedStoneEdgeHeightMeters: NEW_CABELL_STONE_EDGE_HEIGHT,
    courtyardLayeredPlantingBeds: courtyardLandscape.plantingBeds,
    courtyardLayeredPlantingBedSegments: courtyardLandscape.plantingBedSegments,
    courtyardRoundedContinuousPlantingMasses: true,
    courtyardPlantingBedWidthMeters: courtyardLandscape.plantingBedWidthMeters,
    courtyardFacadeClerestorySegments: courtyardFacadeBands.segments,
    courtyardFacadeClerestoryBays: courtyardFacadeBands.bays,
    courtyardClerestoryWalkingScaleReveals: courtyardFacadeBands.reveals,
    courtyardMasonryPlinthSegments: courtyardMasonry.plinthSegments,
    courtyardProjectingStringCourses: courtyardMasonry.stringCourses,
    courtyardFullHeightMasonryPiers: courtyardMasonry.piers,
    solidRouteWallMasonrySegments: solidRouteMasonry.wallSegments,
    solidRouteWallSlopedPlinthSegments: solidRouteMasonry.slopedPlinthSegments,
    solidRouteWallCourtPlinthSegments: solidRouteMasonry.courtPlinthSegments,
    solidRouteWallStringCourses: solidRouteMasonry.stringCourses,
    solidRouteWallMasonryPiers: solidRouteMasonry.piers,
    courtyardRecessedEntryPortals,
    courtyardWalkwayEdgeCheekSegments: courtyardLandscape.walkwayEdgeCheekSegments,
    courtyardGlassStairEntranceDoors: 2,
    courtyardVisualStairPadFrameCorrected: true,
    courtyardTerrainDrapedWalkingSurfaces: false,
    measuredFacade: false,
    measuredMassing: true,
    measuredLowerWallEaveBand: true,
    uniformUpperWallPlate: false,
    localizedUpperRoofMasses: roofscape.count,
    roofQ80HeightMasses: roofscape.q80Masses,
    localizedStairPenthousePeakMass: true,
    lidarEaveMeters: LIDAR_EAVE_HEIGHT,
    lidarRoofQ80Meters: LIDAR_ROOF_Q80_HEIGHT,
    lidarPeakMeters: LIDAR_PEAK_HEIGHT,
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
  ], {
    evidenceQuality: "lidar-measured-massing-curated-public-evidence-inferred-details",
    includeTriangleBudget: true,
    provenance: {
      lidar: {
        buildingId: "w339366929",
        eaveMeters: LIDAR_EAVE_HEIGHT,
        roofQ80Meters: LIDAR_ROOF_Q80_HEIGHT,
        peakMeters: LIDAR_PEAK_HEIGHT,
        note: "Lane-brief LiDAR extraction used as the measured height control; tile was not re-derived in this lane.",
      },
      measured: [
        "full footprint wall plate terminates at the 18.52 m eave band",
        "localized slate hip roof masses rise toward the 23.79 m q80 control",
        "only the central stair penthouse reaches the 27.10 m peak control",
        "courtyard stair centerlines/widths preserve OSM ways w879956820 and w879956822; w879956820 keeps its measured switchback vertices",
        "short north footway connector w879956818 preserves both measured vertices and uses a narrow retained construction profile into the curved walkway junction",
        "west upper footway connectors w879956826 and w879956827 preserve their measured vertices as narrow stair-landing walking links",
      ],
      inferred: [
        "roof partition lines are inferred from the concave OSM footprint rather than a surveyed roof plan",
        "punched-window rhythm is a regularized six-tier inferred bay system, not a window-by-window survey",
        "full-height shallow brick bay piers are inferred masonry depth structure; their 0.22 m projection is a walking-scale design derivation, not a surveyed dimension",
        "terrace rail and porch profiles are restrained representations of documented renovation elements",
        "the west/north open flat-bar stair rails, thin plate stringers, vertex uprights, and alternating metal tread tints are inferred industrial construction details bounded by the measured stair centerlines rather than surveyed member sizes; the east courtyard switchback instead uses broad pale closed mineral treads, flat width-derived landings, and deep closed edge cheeks inferred from the courtyard terrace evidence, while its measured handrail tag is not visually reconstructed because post spacing/member sizes and landing turns are unmeasured",
        "low segmented curved stone edge profile, shallow outside-the-envelope walkway edge cheeks, restrained narrow mulch-bed widths, continuous rounded planting-mass profiles/heights, cast-concrete panel tone variation, recessed control-joint sizes, courtyard clerestory bay spacing, projecting clerestory reveals, full-height shallow masonry pilasters/string courses/plinths, sloped solid-route-wall foundation/pilaster/eave relief, and glass-stair portal surround sizes are inferred from renovation photography and bounded inside the measured courtyard circulation rather than surveyed dimensions; no unjointed monolithic concrete finish plate, triangular shrub-sheet construction, broad mulch polygon, continuous seat-height retaining wall, or window-by-window courtyard facade survey is claimed",
        "the east OSM eighteen-step tag is preserved as semantic evidence but treated as partial flight evidence because applying it to the whole six-metre measured rise would create non-walkable 343 mm risers",
      ],
      facadeRhythm: rhythm,
    },
  });
}
