import type { Vec2, WorldBuilding, WorldSnapshot } from "@/types/world";
import { BRICK, BRICK_DARK, COLUMN_WHITE, STONE, TRIM_WHITE } from "../../materials/palette";
import { colorRGB, pushQuad, pushQuadHex, pushTri, type GeometrySink } from "../../render/merge";
import { pointInPolygon } from "../geo";
import { createTerrainConformance, pushTerrainConformingHorizontalTriangle, type TerrainConformance } from "../terrain-conformance";
import type { TerrainSampler } from "../terrain-sampler";
import { collectMeasuredStairRuns, type MeasuredStairRun } from "../steps";
import { pushOrientedBox } from "./classical";
import { facadeEdges, facadePoint, nearestEdge, projectAlong, pushFacadeBox, pushGlassGrid, type FacadeEdge } from "./fabric";

const MORTAR = 0x7b5145;
const PAVER = 0x93584a;
const PAVER_LIGHT = 0xa06654;
const SOIL = 0x766049;
const STAIR_TREAD = 0x9c968a;
const STAIR_WALL = 0x77473c;
const STAIR_CAP = 0xa9a397;
const CONNECTOR_JOINT = 0x7b766d;
const COURTYARD_GLASS = 0x18272c;
const PLANTING_GREEN = 0x2f4b32;
const PLANTING_LIGHT = 0x405f3d;

/**
 * Step-free evidence/probe chain authored from measured open space in the
 * committed OSM building footprints. It stays off the measured stair ways
 * w341343968/w341343974. The simplified
 * east-west link stays in open terrain rather than layering a second invented
 * zigzag over those measured stairs. This chain is a spatial continuity probe
 * and visual terrace organizer; it is not an ADA certification or a claim
 * that OSM measured a ramp centerline here.
 */
export const COMMERCE_ACCESSIBLE_ROUTE_CHAIN: readonly Vec2[] = Object.freeze([
  [-8, 342],
  [-4, 343],
  [2, 343],
  [8, 341.5],
  [14, 340.5],
  [20, 342],
  [25, 344],
  [30, 348],
  [31, 357],
  [34, 359],
]);

/** Existing authored entrance anchors retained from commerce.ts facade evidence. */
export const COMMERCE_PUBLIC_REALM_ENTRANCE_ANCHORS = Object.freeze({
  rouss: Object.freeze([-76.9, 300.8] as Vec2),
  robertson: Object.freeze([1.4, 313.6] as Vec2),
  cobb: Object.freeze([45.3, 328.8] as Vec2),
  shumway: Object.freeze([28.4, 386.9] as Vec2),
});

const COBB_TERRACE_WALK_MASK: readonly Vec2[] = Object.freeze([
  [18.2, 336.55],
  [55.13, 351.86],
  [53.34, 356.9],
  [16.41, 341.53],
]);

const SHUMWAY_CRESCENT_COURT_MASK: readonly Vec2[] = Object.freeze([
  [26, 354],
  [43, 354],
  [41, 363],
  [28, 364],
  [26, 357],
]);

const COURT_CONNECTOR_MASK: readonly Vec2[] = Object.freeze([
  [24, 343],
  [35, 346],
  [42, 354],
  [29, 356],
  [27, 350],
  [22, 344],
]);

export const COMMERCE_COURTYARD_MASKS: readonly (readonly Vec2[])[] = Object.freeze([
  COBB_TERRACE_WALK_MASK,
  SHUMWAY_CRESCENT_COURT_MASK,
  COURT_CONNECTOR_MASK,
]);

/** Probe points deliberately placed inside paver cells, not in mortar joints. */
export const COMMERCE_PUBLIC_REALM_SURFACE_PROBES = Object.freeze([
  { id: "west-terrace-walk", x: -4.0, z: 343.05, maximumClearance: 0.24 },
  { id: "middle-terrace-walk", x: 14.0, z: 340.55, maximumClearance: 0.24 },
  { id: "cobb-shumway-court", x: 34.0, z: 359.0, maximumClearance: 0.24 },
  { id: "cobb-terrace-walk", x: 30.0, z: 348.0, maximumClearance: 0.24 },
] as const);

export interface CommercePublicRealmStats {
  courtyardPaverCells: number;
  walkwaySegments: number;
  terraceEdgeSegments: number;
  terraceLevelCount: number;
  gardenRoomCount: number;
  shrubCount: number;
  shumwayAtriumEdges: number;
  courtyardThresholds: number;
  routeLengthMeters: number;
  routeElevationDropMeters: number;
}

function terrainHeight(terrain: TerrainSampler | undefined, x: number, z: number): number {
  return terrain ? terrain.sampleHeight(x, z) : 0;
}

const conformanceBySampler = new WeakMap<TerrainSampler, TerrainConformance>();

function conformanceFor(terrain: TerrainSampler): TerrainConformance {
  let conformance = conformanceBySampler.get(terrain);
  if (!conformance) {
    conformance = createTerrainConformance(terrain, { maximumLiftDeviation: 0.04 });
    conformanceBySampler.set(terrain, conformance);
  }
  return conformance;
}

function pushConformingTriangleDisplaced(
  sink: GeometrySink,
  a: Vec2,
  b: Vec2,
  c: Vec2,
  lift: number,
  rgb: readonly [number, number, number],
  terrain: TerrainSampler,
): void {
  const vertex = ([x, z]: Vec2) => ({ x, z, r: rgb[0], g: rgb[1], b: rgb[2] });
  const start = sink.positions.length;
  pushTerrainConformingHorizontalTriangle(sink, vertex(a), vertex(b), vertex(c), lift, conformanceFor(terrain));
  for (let index = start; index < sink.positions.length; index += 3) {
    sink.positions[index + 1] = (sink.positions[index + 1] ?? 0) + terrain.sampleHeight(sink.positions[index] ?? 0, sink.positions[index + 2] ?? 0);
  }
}


function signedPolygonArea(points: readonly Vec2[]): number {
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index]!;
    const b = points[(index + 1) % points.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area / 2;
}

function pointInTriangle2D(point: Vec2, a: Vec2, b: Vec2, c: Vec2): boolean {
  const cross = (u: Vec2, v: Vec2, w: Vec2) => (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]);
  const ab = cross(a, b, point);
  const bc = cross(b, c, point);
  const ca = cross(c, a, point);
  const epsilon = -1e-8;
  return ab >= epsilon && bc >= epsilon && ca >= epsilon;
}

/** Ear-clipping triangulation for the simple concave courtyard masks. Unlike
 * a fan from vertex zero, every emitted triangle remains inside the authored
 * polygon, including the concave connector mask. */
function triangulateSimplePolygon(points: readonly Vec2[]): [number, number, number][] {
  if (points.length < 3) return [];
  const source = signedPolygonArea(points) >= 0 ? [...points] : [...points].reverse();
  const remaining = source.map((_, index) => index);
  const triangles: [number, number, number][] = [];
  let guard = 0;
  while (remaining.length > 3 && guard < 256) {
    guard += 1;
    let clipped = false;
    for (let position = 0; position < remaining.length; position += 1) {
      const previousIndex = remaining[(position + remaining.length - 1) % remaining.length]!;
      const currentIndex = remaining[position]!;
      const nextIndex = remaining[(position + 1) % remaining.length]!;
      const a = source[previousIndex]!;
      const b = source[currentIndex]!;
      const c = source[nextIndex]!;
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (cross <= 1e-9) continue;
      let containsOtherPoint = false;
      for (const candidateIndex of remaining) {
        if (candidateIndex === previousIndex || candidateIndex === currentIndex || candidateIndex === nextIndex) continue;
        if (pointInTriangle2D(source[candidateIndex]!, a, b, c)) {
          containsOtherPoint = true;
          break;
        }
      }
      if (containsOtherPoint) continue;
      triangles.push([previousIndex, currentIndex, nextIndex]);
      remaining.splice(position, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (remaining.length === 3) triangles.push([remaining[0]!, remaining[1]!, remaining[2]!]);
  return triangles;
}


function cross2D(a: Vec2, b: Vec2, c: Vec2): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}


function isConvexPolygon(points: readonly Vec2[]): boolean {
  if (points.length < 4) return true;
  let sign = 0;
  for (let index = 0; index < points.length; index += 1) {
    const cross = cross2D(points[index]!, points[(index + 1) % points.length]!, points[(index + 2) % points.length]!);
    if (Math.abs(cross) < 1e-9) continue;
    const current = Math.sign(cross);
    if (sign !== 0 && current !== sign) return false;
    sign = current;
  }
  return true;
}

/** Clip a convex subject polygon to one convex CCW clipping polygon. Used for
 * axis-aligned paver cells against the ear triangles of the authored courtyard
 * masks, so mortar geometry cannot fan outside a concave mask. */
function clipConvexPolygon(subject: readonly Vec2[], clip: readonly Vec2[]): Vec2[] {
  let output = [...subject];
  for (let edgeIndex = 0; edgeIndex < clip.length; edgeIndex += 1) {
    const a = clip[edgeIndex]!;
    const b = clip[(edgeIndex + 1) % clip.length]!;
    const input = output;
    output = [];
    for (let index = 0; index < input.length; index += 1) {
      const current = input[index]!;
      const previous = input[(index + input.length - 1) % input.length]!;
      const currentInside = cross2D(a, b, current) >= -1e-8;
      const previousInside = cross2D(a, b, previous) >= -1e-8;
      if (currentInside !== previousInside) {
        const dx = current[0] - previous[0];
        const dz = current[1] - previous[1];
        const numerator = cross2D(a, b, previous);
        const denominator = (b[0] - a[0]) * dz - (b[1] - a[1]) * dx;
        if (Math.abs(denominator) > 1e-10) {
          const t = Math.max(0, Math.min(1, -numerator / denominator));
          output.push([previous[0] + dx * t, previous[1] + dz * t]);
        }
      }
      if (currentInside) output.push(current);
    }
    if (output.length === 0) break;
  }
  return output;
}

function pushHorizontalDrapedTriangle(
  sink: GeometrySink,
  a: Vec2,
  b: Vec2,
  c: Vec2,
  lift: number,
  rgb: readonly [number, number, number],
  terrain: TerrainSampler | undefined,
): void {
  const pa: readonly [number, number, number] = [a[0], terrainHeight(terrain, a[0], a[1]) + lift, a[1]];
  const pb: readonly [number, number, number] = [b[0], terrainHeight(terrain, b[0], b[1]) + lift, b[1]];
  const pc: readonly [number, number, number] = [c[0], terrainHeight(terrain, c[0], c[1]) + lift, c[1]];
  const ux = pb[0] - pa[0];
  const uy = pb[1] - pa[1];
  const uz = pb[2] - pa[2];
  const vx = pc[0] - pa[0];
  const vy = pc[1] - pa[1];
  const vz = pc[2] - pa[2];
  const upward = uz * vx - ux * vz > 0;
  const first = upward ? pa : pa;
  const second = upward ? pb : pc;
  const third = upward ? pc : pb;
  pushTri(sink, first[0], first[1], first[2], second[0], second[1], second[2], third[0], third[1], third[2], 0, 1, 0, rgb[0], rgb[1], rgb[2]);
}

function pushDrapedQuad(
  sink: GeometrySink,
  corners: readonly Vec2[],
  lift: number,
  hex: number,
  terrain: TerrainSampler | undefined,
  tint = 1,
  conformToTerrainInterior = true,
): void {
  if (corners.length !== 4) return;
  const [r, g, b] = colorRGB(hex);
  const rgb = [r * tint, g * tint, b * tint] as const;
  if (terrain && conformToTerrainInterior) {
    pushConformingTriangleDisplaced(sink, corners[0]!, corners[1]!, corners[2]!, lift, rgb, terrain);
    pushConformingTriangleDisplaced(sink, corners[0]!, corners[2]!, corners[3]!, lift, rgb, terrain);
    return;
  }
  const p = corners.map(([x, z]) => [x, terrainHeight(terrain, x, z) + lift, z] as const);
  pushQuad(
    sink,
    p[0]![0], p[0]![1], p[0]![2],
    p[1]![0], p[1]![1], p[1]![2],
    p[2]![0], p[2]![1], p[2]![2],
    p[3]![0], p[3]![1], p[3]![2],
    0, 1, 0,
    rgb[0], rgb[1], rgb[2],
  );
}

function pushDrapedPolygon(
  sink: GeometrySink,
  corners: readonly Vec2[],
  lift: number,
  hex: number,
  terrain: TerrainSampler | undefined,
  tint = 1,
  conformToTerrainInterior = true,
): void {
  if (corners.length < 3) return;
  const [r, g, b] = colorRGB(hex);
  const rgb = [r * tint, g * tint, b * tint] as const;
  const source = signedPolygonArea(corners) >= 0 ? [...corners] : [...corners].reverse();
  for (const [ia, ib, ic] of triangulateSimplePolygon(source)) {
    const a = source[ia]!;
    const b = source[ib]!;
    const c = source[ic]!;
    if (terrain && conformToTerrainInterior) {
      pushConformingTriangleDisplaced(sink, a, b, c, lift, rgb, terrain);
    } else {
      // Positive x/z polygon winding is clockwise when viewed from +Y in the
      // world coordinate frame, so emit the reversed order for an upward face.
      pushTri(
        sink,
        a[0], terrainHeight(terrain, a[0], a[1]) + lift, a[1],
        c[0], terrainHeight(terrain, c[0], c[1]) + lift, c[1],
        b[0], terrainHeight(terrain, b[0], b[1]) + lift, b[1],
        0, 1, 0,
        rgb[0], rgb[1], rgb[2],
      );
    }
  }
}

function insetRectangle(cx: number, cz: number, width: number, depth: number, inset: number): Vec2[] {
  const hw = width / 2 - inset;
  const hd = depth / 2 - inset;
  return [
    [cx - hw, cz - hd],
    [cx + hw, cz - hd],
    [cx + hw, cz + hd],
    [cx - hw, cz + hd],
  ];
}

function pointInsideAny(x: number, z: number, rings: readonly (readonly Vec2[])[]): boolean {
  return rings.some((ring) => pointInPolygon(x, z, ring));
}

interface CommerceStairCenterline {
  points: Vec2[];
  cumulative: number[];
  length: number;
}

interface CommerceStairFrame {
  x: number;
  z: number;
  nx: number;
  nz: number;
}

function createCommerceStairCenterline(points: readonly Vec2[]): CommerceStairCenterline | null {
  if (points.length < 2) return null;
  const cumulative = [0];
  let length = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    length += Math.hypot(points[index + 1]![0] - points[index]![0], points[index + 1]![1] - points[index]![1]);
    cumulative.push(length);
  }
  return length > 1e-6 ? { points: [...points], cumulative, length } : null;
}

function commerceStairFrameAt(centerline: CommerceStairCenterline, station: number): CommerceStairFrame {
  const clamped = Math.max(0, Math.min(centerline.length, station));
  let index = 0;
  while (index < centerline.cumulative.length - 2 && centerline.cumulative[index + 1]! < clamped) index += 1;
  const a = centerline.points[index]!;
  const b = centerline.points[index + 1]!;
  const segmentStart = centerline.cumulative[index]!;
  const segmentLength = Math.max(1e-7, centerline.cumulative[index + 1]! - segmentStart);
  const t = (clamped - segmentStart) / segmentLength;
  let dx = (b[0] - a[0]) / segmentLength;
  let dz = (b[1] - a[1]) / segmentLength;
  if (index > 0 && index < centerline.points.length - 1 && (clamped - segmentStart < 1e-6 || segmentLength - (clamped - segmentStart) < 1e-6)) {
    const before = centerline.points[index - 1]!;
    const at = centerline.points[clamped - segmentStart < 1e-6 ? index : index + 1]!;
    const after = centerline.points[Math.min(centerline.points.length - 1, (clamped - segmentStart < 1e-6 ? index : index + 1) + 1)]!;
    const bx = at[0] - before[0];
    const bz = at[1] - before[1];
    const cx = after[0] - at[0];
    const cz = after[1] - at[1];
    const bl = Math.hypot(bx, bz);
    const cl = Math.hypot(cx, cz);
    if (bl > 1e-7 && cl > 1e-7) {
      dx = (bx / bl + cx / cl) * 0.5;
      dz = (bz / bl + cz / cl) * 0.5;
      const dl = Math.hypot(dx, dz) || 1;
      dx /= dl;
      dz /= dl;
    }
  }
  return {
    x: a[0] + (b[0] - a[0]) * t,
    z: a[1] + (b[1] - a[1]) * t,
    nx: dz,
    nz: -dx,
  };
}

function stairProfilePoint(run: MeasuredStairRun, centerline: CommerceStairCenterline, station: number, terrainY: number) {
  const chord = run.startY + run.signedRise * (station / centerline.length);
  const structuralDepth = Math.max(0.42, run.riserHeight * 1.5);
  return {
    topY: Math.max(chord + run.riserHeight * 0.5 + 0.018, terrainY + 0.025),
    bottomY: Math.min(chord - structuralDepth, terrainY - 0.16),
  };
}

/**
 * Re-clads the measured Commerce stair structures inside this landmark's
 * public-realm scope. The underlying collision-support stairs remain measured;
 * this overlay is deliberately thin concrete/brick masonry surfacing keyed to
 * the same OSM centerlines, treads, risers, side profiles, and terrain heights.
 */
function pushMeasuredCommerceStairMasonry(
  sink: GeometrySink,
  world: WorldSnapshot,
  terrain: TerrainSampler | undefined,
): number {
  if (!terrain) return 0;
  const measured = collectMeasuredStairRuns(world, terrain).byLineId;
  let pieces = 0;
  for (const id of ["w341343968", "w341343974", "w339366938"]) {
    const run = measured.get(id);
    if (!run) continue;
    const centerline = createCommerceStairCenterline(run.centerline);
    if (!centerline) continue;
    const halfWidth = run.width / 2;
    const treadOffsetStart = -halfWidth;
    const treadOffsetEnd = halfWidth - run.rampWidth;

    for (const tread of run.treads) {
      const lift = 0.024;
      const p = tread.points;
      if (p.length === 4) {
        pushQuadHex(
          sink,
          [p[0]![0], tread.topY + lift, p[0]![1]],
          [p[1]![0], tread.topY + lift, p[1]![1]],
          [p[2]![0], tread.topY + lift, p[2]![1]],
          [p[3]![0], tread.topY + lift, p[3]![1]],
          [0, 1, 0],
          STAIR_TREAD,
          tread.index % 2 === 0 ? 0.97 : 1.0,
        );
        pieces += 1;
      }
      if (tread.topY - tread.lowerY > 1e-5) {
        const frame = commerceStairFrameAt(centerline, tread.riserStation);
        const shift = 0.016;
        const ax = frame.x + frame.nx * treadOffsetStart + tread.downhillX * shift;
        const az = frame.z + frame.nz * treadOffsetStart + tread.downhillZ * shift;
        const bx = frame.x + frame.nx * treadOffsetEnd + tread.downhillX * shift;
        const bz = frame.z + frame.nz * treadOffsetEnd + tread.downhillZ * shift;
        pushQuadHex(
          sink,
          [ax, tread.lowerY, az],
          [bx, tread.lowerY, bz],
          [bx, tread.topY + 0.006, bz],
          [ax, tread.topY + 0.006, az],
          [tread.downhillX, 0, tread.downhillZ],
          STAIR_TREAD,
          0.82,
        );
        pieces += 1;
      }
    }

    for (const [side, profile] of [[-1, run.sideProfiles.negative], [1, run.sideProfiles.positive]] as const) {
      for (let index = 0; index < profile.length - 1; index += 1) {
        const sample0 = profile[index]!;
        const sample1 = profile[index + 1]!;
        const f0 = commerceStairFrameAt(centerline, sample0.station);
        const f1 = commerceStairFrameAt(centerline, sample1.station);
        const y0 = stairProfilePoint(run, centerline, sample0.station, sample0.terrainY);
        const y1 = stairProfilePoint(run, centerline, sample1.station, sample1.terrainY);
        const outerOffset = side * (halfWidth + 0.176);
        const capInnerOffset = side * (halfWidth - 0.015);
        const capOuterOffset = side * (halfWidth + 0.215);
        const outer0x = f0.x + f0.nx * outerOffset;
        const outer0z = f0.z + f0.nz * outerOffset;
        const outer1x = f1.x + f1.nx * outerOffset;
        const outer1z = f1.z + f1.nz * outerOffset;
        const outwardX = f0.nx * side;
        const outwardZ = f0.nz * side;
        pushQuadHex(
          sink,
          [outer0x, y0.bottomY, outer0z],
          [outer1x, y1.bottomY, outer1z],
          [outer1x, y1.topY, outer1z],
          [outer0x, y0.topY, outer0z],
          [outwardX, 0, outwardZ],
          STAIR_WALL,
          0.88,
        );
        pieces += 1;

        const cap0ax = f0.x + f0.nx * capInnerOffset;
        const cap0az = f0.z + f0.nz * capInnerOffset;
        const cap0bx = f0.x + f0.nx * capOuterOffset;
        const cap0bz = f0.z + f0.nz * capOuterOffset;
        const cap1ax = f1.x + f1.nx * capInnerOffset;
        const cap1az = f1.z + f1.nz * capInnerOffset;
        const cap1bx = f1.x + f1.nx * capOuterOffset;
        const cap1bz = f1.z + f1.nz * capOuterOffset;
        pushQuadHex(
          sink,
          [cap0ax, y0.topY + 0.03, cap0az],
          [cap1ax, y1.topY + 0.03, cap1az],
          [cap1bx, y1.topY + 0.03, cap1bz],
          [cap0bx, y0.topY + 0.03, cap0bz],
          [0, 1, 0],
          STAIR_CAP,
          0.98,
        );
        pieces += 1;

        const courseTop = Math.min(y0.topY, y1.topY) - 0.1;
        const courseBottom = Math.max(y0.bottomY, y1.bottomY) + 0.16;
        for (let y = Math.ceil(courseBottom / 0.58) * 0.58; y < courseTop; y += 0.58) {
          const inset = 0.004;
          pushQuadHex(
            sink,
            [outer0x + outwardX * inset, y - 0.012, outer0z + outwardZ * inset],
            [outer1x + outwardX * inset, y - 0.012, outer1z + outwardZ * inset],
            [outer1x + outwardX * inset, y + 0.012, outer1z + outwardZ * inset],
            [outer0x + outwardX * inset, y + 0.012, outer0z + outwardZ * inset],
            [outwardX, 0, outwardZ],
            BRICK_DARK,
            0.74,
          );
          pieces += 1;
        }
      }
    }
  }
  return pieces;
}

function pushCourtyardPavers(
  sink: GeometrySink,
  world: WorldSnapshot,
  terrain: TerrainSampler | undefined,
): number {
  const minX = 15.5;
  const maxX = 55.5;
  const minZ = 336.5;
  const maxZ = 364.5;
  const cell = 1.42;
  const commerceFootprints = world.buildings
    .filter((building) => building.id === "w1290085119" || building.id === "w1290085120")
    .map((building) => building.footprint);

  interface CellRecord { ix: number; iz: number; x0: number; z0: number }
  const cells: CellRecord[] = [];
  const occupied = new Set<string>();
  for (let ix = 0; minX + ix * cell < maxX; ix += 1) {
    for (let iz = 0; minZ + iz * cell < maxZ; iz += 1) {
      const x0 = minX + ix * cell;
      const z0 = minZ + iz * cell;
      const cx = x0 + cell / 2;
      const cz = z0 + cell / 2;
      if (!pointInsideAny(cx, cz, COMMERCE_COURTYARD_MASKS)) continue;
      const clearancePoints = [
        [cx, cz] as Vec2,
        [x0 + 0.18, z0 + 0.18] as Vec2,
        [x0 + cell - 0.18, z0 + 0.18] as Vec2,
        [x0 + cell - 0.18, z0 + cell - 0.18] as Vec2,
        [x0 + 0.18, z0 + cell - 0.18] as Vec2,
      ];
      if (clearancePoints.some(([x, z]) => commerceFootprints.some((ring) => pointInPolygon(x, z, ring)))) continue;
      cells.push({ ix, iz, x0, z0 });
      occupied.add(`${ix},${iz}`);
    }
  }

  // Clip a continuous mortar bed to the authored masks on the same 1.42 m
  // grid. Crucially, clipped mortar vertices interpolate the plane of the
  // paver triangle directly above rather than resampling terrain. The bed is
  // therefore vertically parallel to the wearing course even where concave
  // mask clipping introduces partial cells; independently draped planes were
  // able to poke through the pavers on this steep courtyard terrain.
  const mortarRgb = colorRGB(MORTAR).map((channel) => channel * 0.92) as [number, number, number];
  const maskClipPieces = COMMERCE_COURTYARD_MASKS.map((mask) => {
    const source = signedPolygonArea(mask) >= 0 ? [...mask] : [...mask].reverse();
    if (isConvexPolygon(source)) return [source];
    return triangulateSimplePolygon(source).map(([ia, ib, ic]) => [source[ia]!, source[ib]!, source[ic]!] as Vec2[]);
  });
  interface PaverPlaneTriangle {
    a: Vec2;
    b: Vec2;
    c: Vec2;
    ay: number;
    by: number;
    cy: number;
  }
  const paverLift = 0.061;
  const half = cell / 2;
  const subcells: { x0: number; z0: number; x1: number; z1: number; px0: number; pz0: number; px1: number; pz1: number; hex: number; tint: number }[] = [];
  for (const record of cells) {
    for (const dx of [0, half]) {
      for (const dz of [0, half]) {
        const jointInset = 0.018;
        const x0 = record.x0 + dx;
        const z0 = record.z0 + dz;
        const x1 = record.x0 + dx + half;
        const z1 = record.z0 + dz + half;
        subcells.push({
          x0,
          z0,
          x1,
          z1,
          px0: x0 + jointInset,
          pz0: z0 + jointInset,
          px1: x1 - jointInset,
          pz1: z1 - jointInset,
          hex: PAVER,
          tint: 0.976 + ((record.x0 * 11 + record.z0 * 7 + dx * 3 + dz * 5) & 3) * 0.008,
        });
      }
    }
  }
  const planeYAt = (triangle: PaverPlaneTriangle, x: number, z: number): number => {
    const denominator = (triangle.b[1] - triangle.c[1]) * (triangle.a[0] - triangle.c[0]) + (triangle.c[0] - triangle.b[0]) * (triangle.a[1] - triangle.c[1]);
    const wa = ((triangle.b[1] - triangle.c[1]) * (x - triangle.c[0]) + (triangle.c[0] - triangle.b[0]) * (z - triangle.c[1])) / denominator;
    const wb = ((triangle.c[1] - triangle.a[1]) * (x - triangle.c[0]) + (triangle.a[0] - triangle.c[0]) * (z - triangle.c[1])) / denominator;
    const wc = 1 - wa - wb;
    return wa * triangle.ay + wb * triangle.by + wc * triangle.cy;
  };
  const pushPlanarMortarTriangle = (source: PaverPlaneTriangle, a: Vec2, b: Vec2, c: Vec2, drop: number, rgb: readonly [number, number, number]): void => {
    const pa: readonly [number, number, number] = [a[0], planeYAt(source, a[0], a[1]) - drop, a[1]];
    const pb: readonly [number, number, number] = [b[0], planeYAt(source, b[0], b[1]) - drop, b[1]];
    const pc: readonly [number, number, number] = [c[0], planeYAt(source, c[0], c[1]) - drop, c[1]];
    const ux = pb[0] - pa[0];
    const uy = pb[1] - pa[1];
    const uz = pb[2] - pa[2];
    const vx = pc[0] - pa[0];
    const vy = pc[1] - pa[1];
    const vz = pc[2] - pa[2];
    const upward = uz * vx - ux * vz > 0;
    const second = upward ? pb : pc;
    const third = upward ? pc : pb;
    pushTri(sink, pa[0], pa[1], pa[2], second[0], second[1], second[2], third[0], third[1], third[2], 0, 1, 0, rgb[0], rgb[1], rgb[2]);
  };
  for (const subcell of subcells) {
    const a = [subcell.x0, subcell.z0] as Vec2;
    const b = [subcell.x1, subcell.z0] as Vec2;
    const c = [subcell.x1, subcell.z1] as Vec2;
    const d = [subcell.x0, subcell.z1] as Vec2;
    const height = (point: Vec2) => terrainHeight(terrain, point[0], point[1]) + paverLift;
    const sourceTriangles: PaverPlaneTriangle[] = [
      { a, b, c, ay: height(a), by: height(b), cy: height(c) },
      { a, b: c, c: d, ay: height(a), by: height(c), cy: height(d) },
    ];
    for (const source of sourceTriangles) {
      const subject: Vec2[] = [source.a, source.b, source.c];
      // The authored masks overlap slightly at terrace/court transitions. Use
      // the single mask covering the largest part of each source triangle for
      // the hidden structural bed rather than emitting two or three coplanar
      // duplicate beds there. Visible paver coverage is unchanged; this only
      // removes z-fighting/cost in overlap zones.
      let bestMaskIndex = -1;
      let bestMaskArea = 0;
      maskClipPieces.forEach((clipPieces, maskIndex) => {
        let area = 0;
        for (const clipPiece of clipPieces) area += Math.abs(signedPolygonArea(clipConvexPolygon(subject, clipPiece)));
        if (area > bestMaskArea) {
          bestMaskArea = area;
          bestMaskIndex = maskIndex;
        }
      });
      if (bestMaskIndex >= 0) {
        const mortarLift = 0.022 + bestMaskIndex * 0.002;
        const drop = paverLift - mortarLift;
        for (const clipPiece of maskClipPieces[bestMaskIndex]!) {
          const clipped = clipConvexPolygon(subject, clipPiece);
          if (clipped.length < 3) continue;
          for (let index = 1; index < clipped.length - 1; index += 1) {
            pushPlanarMortarTriangle(source, clipped[0]!, clipped[index]!, clipped[index + 1]!, drop, mortarRgb);
          }
        }
      }
    }
  }

  // Emit the paver wearing course as a uniform shared-node grid. Adjacent
  // cells evaluate the exact same terrain height at their shared grid nodes,
  // so the walking surface is continuous even though every cell retains the
  // inferred 1.42 m unit-paver scale. Deliberately no adaptive midpoint
  // refinement is used here: that optimization created T-junctions and the
  // triangular courtyard seams visible at walking height.
  // Uniform 2 x 2 refinement is still a shared-node grid: every adjacent
  // paver evaluates identical coordinates/heights across the boundary, while
  // the 0.71 m nodes follow the courtyard's steep but smooth terrain much
  // more closely than a single large plane. Tint remains constant within
  // each 1.42 m paver, so the refinement does not add visual noise.
  for (const subcell of subcells) {
    pushDrapedQuad(sink, [
      [subcell.px0, subcell.pz0] as Vec2,
      [subcell.px1, subcell.pz0] as Vec2,
      [subcell.px1, subcell.pz1] as Vec2,
      [subcell.px0, subcell.pz1] as Vec2,
    ], paverLift, subcell.hex, terrain, subcell.tint, false);
  }
  return cells.length;
}

interface WalkStation {
  x: number;
  z: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
}

function resamplePolyline(points: readonly Vec2[], spacing: number): Vec2[] {
  const out: Vec2[] = [points[0]!];
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index]!;
    const b = points[index + 1]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const pieces = Math.max(1, Math.ceil(length / spacing));
    for (let piece = 1; piece <= pieces; piece += 1) {
      const t = piece / pieces;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

function walkStations(points: readonly Vec2[]): WalkStation[] {
  return points.map((point, index) => {
    const before = points[Math.max(0, index - 1)]!;
    const after = points[Math.min(points.length - 1, index + 1)]!;
    const dx = after[0] - before[0];
    const dz = after[1] - before[1];
    const length = Math.hypot(dx, dz) || 1;
    const tx = dx / length;
    const tz = dz / length;
    return { x: point[0], z: point[1], tx, tz, nx: tz, nz: -tx };
  });
}

function pushSlopedTerraceEdging(
  sink: GeometrySink,
  a: WalkStation,
  b: WalkStation,
  side: -1 | 1,
  halfWidth: number,
  terrain: TerrainSampler | undefined,
): void {
  const inner = halfWidth + 0.018;
  const outer = halfWidth + 0.115;
  const ribbon: Vec2[] = [
    [a.x + a.nx * side * inner, a.z + a.nz * side * inner],
    [a.x + a.nx * side * outer, a.z + a.nz * side * outer],
    [b.x + b.nx * side * outer, b.z + b.nz * side * outer],
    [b.x + b.nx * side * inner, b.z + b.nz * side * inner],
  ];
  // The edging is a terrain-following ribbon rather than a vertical extruded
  // retaining wall: it steps visually with the slope instead of becoming a
  // false monolithic fin where the measured grade changes quickly.
  pushDrapedQuad(sink, ribbon, 0.075, BRICK_DARK, terrain, 0.9);
  const capInset = 0.012;
  const cap: Vec2[] = [
    [a.x + a.nx * side * (inner - capInset), a.z + a.nz * side * (inner - capInset)],
    [a.x + a.nx * side * (outer + capInset), a.z + a.nz * side * (outer + capInset)],
    [b.x + b.nx * side * (outer + capInset), b.z + b.nz * side * (outer + capInset)],
    [b.x + b.nx * side * (inner - capInset), b.z + b.nz * side * (inner - capInset)],
  ];
  pushDrapedQuad(sink, cap, 0.082, BRICK_DARK, terrain, 0.82);
}

function stationForSegment(a: Vec2, b: Vec2): { a: WalkStation; b: WalkStation; length: number } | null {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const length = Math.hypot(dx, dz);
  if (length < 0.5) return null;
  const tx = dx / length;
  const tz = dz / length;
  const nx = tz;
  const nz = -tx;
  return {
    a: { x: a[0], z: a[1], tx, tz, nx, nz },
    b: { x: b[0], z: b[1], tx, tz, nx, nz },
    length,
  };
}

function pushAccessibleTerraceWalk(
  sink: GeometrySink,
  terrain: TerrainSampler | undefined,
): { segments: number; edgeSegments: number } {
  const width = 2.65;
  const half = width / 2;
  const spacing = 2.55;
  const stations = walkStations(resamplePolyline(COMMERCE_ACCESSIBLE_ROUTE_CHAIN, spacing));
  let segments = 0;
  let edgeSegments = 0;

  for (let index = 0; index < stations.length - 1; index += 1) {
    const a = stations[index]!;
    const b = stations[index + 1]!;
    const mortar = [
      [a.x + a.nx * half, a.z + a.nz * half] as Vec2,
      [a.x - a.nx * half, a.z - a.nz * half] as Vec2,
      [b.x - b.nx * half, b.z - b.nz * half] as Vec2,
      [b.x + b.nx * half, b.z + b.nz * half] as Vec2,
    ];
    pushDrapedQuad(sink, mortar, 0.04, MORTAR, terrain, 0.9);

    const shrink = 0.012;
    const paverHalf = half - 0.055;
    const ax = a.x + a.tx * shrink;
    const az = a.z + a.tz * shrink;
    const bx = b.x - b.tx * shrink;
    const bz = b.z - b.tz * shrink;
    const paver = [
      [ax + a.nx * paverHalf, az + a.nz * paverHalf] as Vec2,
      [ax - a.nx * paverHalf, az - a.nz * paverHalf] as Vec2,
      [bx - b.nx * paverHalf, bz - b.nz * paverHalf] as Vec2,
      [bx + b.nx * paverHalf, bz + b.nz * paverHalf] as Vec2,
    ];
    const westernTerrace = (a.x + b.x) * 0.5 < 8;
    pushDrapedQuad(sink, paver, 0.067, westernTerrace ? PAVER_LIGHT : PAVER, terrain, westernTerrace ? 0.94 : 1.0);

    // Narrow scoring joints divide each long terrace panel visually into
    // walking-scale pavers while keeping the draped support surface continuous.
    const score = 0.0035;
    const tx = (bx - ax) / Math.max(0.001, Math.hypot(bx - ax, bz - az));
    const tz = (bz - az) / Math.max(0.001, Math.hypot(bx - ax, bz - az));
    const nx = tz;
    const nz = -tx;
    for (const fraction of [1 / 3, 2 / 3]) {
      const mx = ax + (bx - ax) * fraction;
      const mz = az + (bz - az) * fraction;
      pushDrapedQuad(sink, [
        [mx - tx * score + nx * paverHalf, mz - tz * score + nz * paverHalf] as Vec2,
        [mx - tx * score - nx * paverHalf, mz - tz * score - nz * paverHalf] as Vec2,
        [mx + tx * score - nx * paverHalf, mz + tz * score - nz * paverHalf] as Vec2,
        [mx + tx * score + nx * paverHalf, mz + tz * score + nz * paverHalf] as Vec2,
      ], 0.07, MORTAR, terrain, 0.95);
    }
    for (const lateral of [-0.42, 0.42]) {
      pushDrapedQuad(sink, [
        [ax + nx * (lateral - score), az + nz * (lateral - score)] as Vec2,
        [ax + nx * (lateral + score), az + nz * (lateral + score)] as Vec2,
        [bx + nx * (lateral + score), bz + nz * (lateral + score)] as Vec2,
        [bx + nx * (lateral - score), bz + nz * (lateral - score)] as Vec2,
      ], 0.07, MORTAR, terrain, 0.95);
    }
    segments += 1;

    // Low, separate brick/stone terrace edging. These terrain-following
    // ribbons read as garden edges rather than a single engineered retaining
    // wall. Dimensions are inferred walking-scale construction, not OSM
    // measured wall evidence.
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const insideSharedCourt = pointInsideAny((a.x + b.x) * 0.5, (a.z + b.z) * 0.5, COMMERCE_COURTYARD_MASKS);
    if (length > 1.6 && !insideSharedCourt) {
      for (const side of [-1, 1] as const) {
        pushSlopedTerraceEdging(sink, a, b, side, half, terrain);
        edgeSegments += 1;
      }
    }
  }
  return { segments, edgeSegments };
}

/**
 * Resurface the short measured footway connector between the two Commerce
 * stair runs. The committed terrain renderer correctly keeps the OSM connector,
 * but on this steep slope its broad terrain-draped concrete ribbon reads as a
 * monolithic retaining plane. This thin measured-centerline overlay keeps the
 * same walkway while breaking it into masonry paving and low terrain-following
 * edges while leaving the already emitted measured edge bed visible as the
 * restrained concrete border.
 */
function pushMeasuredConnectorWalkOverlay(
  sink: GeometrySink,
  world: WorldSnapshot,
  terrain: TerrainSampler | undefined,
): number {
  const line = world.lines.find((candidate) => candidate.id === "w273581525");
  if (!line || line.points.length < 2) return 0;
  const width = line.width;
  const half = width / 2;
  const stations = walkStations(resamplePolyline(line.points, 1.08));
  let pieces = 0;
  for (let index = 0; index < stations.length - 1; index += 1) {
    const a = stations[index]!;
    const b = stations[index + 1]!;
    const mortar: Vec2[] = [
      [a.x + a.nx * half, a.z + a.nz * half],
      [a.x - a.nx * half, a.z - a.nz * half],
      [b.x - b.nx * half, b.z - b.nz * half],
      [b.x + b.nx * half, b.z + b.nz * half],
    ];
    pushDrapedQuad(sink, mortar, 0.096, CONNECTOR_JOINT, terrain, 0.9);
    const inset = 0.055;
    const paverHalf = half - 0.13;
    const ax = a.x + a.tx * inset;
    const az = a.z + a.tz * inset;
    const bx = b.x - b.tx * inset;
    const bz = b.z - b.tz * inset;
    const paver: Vec2[] = [
      [ax + a.nx * paverHalf, az + a.nz * paverHalf],
      [ax - a.nx * paverHalf, az - a.nz * paverHalf],
      [bx - b.nx * paverHalf, bz - b.nz * paverHalf],
      [bx + b.nx * paverHalf, bz + b.nz * paverHalf],
    ];
    pushDrapedQuad(sink, paver, 0.123, STAIR_TREAD, terrain, index % 2 === 0 ? 0.94 : 1.0);

    // Two restrained longitudinal joints make the connector read as narrow
    // walking-scale units rather than one continuous concrete plane.
    for (const lateral of [-0.42, 0.42]) {
      pushDrapedQuad(sink, [
        [ax + a.nx * (lateral - 0.0035), az + a.nz * (lateral - 0.0035)] as Vec2,
        [ax + a.nx * (lateral + 0.0035), az + a.nz * (lateral + 0.0035)] as Vec2,
        [bx + b.nx * (lateral + 0.0035), bz + b.nz * (lateral + 0.0035)] as Vec2,
        [bx + b.nx * (lateral - 0.0035), bz + b.nz * (lateral - 0.0035)] as Vec2,
      ], 0.126, CONNECTOR_JOINT, terrain, 0.95);
      pieces += 1;
    }

    for (const side of [-1, 1] as const) {
      const inner = half - 0.075;
      const outer = half + 0.035;
      pushDrapedQuad(sink, [
        [a.x + a.nx * side * inner, a.z + a.nz * side * inner] as Vec2,
        [a.x + a.nx * side * outer, a.z + a.nz * side * outer] as Vec2,
        [b.x + b.nx * side * outer, b.z + b.nz * side * outer] as Vec2,
        [b.x + b.nx * side * inner, b.z + b.nz * side * inner] as Vec2,
      ], 0.145, STAIR_CAP, terrain, 0.94);
      pieces += 1;

      if (terrain) {
        const edgeOffset = side * (half + 0.035);
        const outsideOffset = side * (half + 0.46);
        const e0x = a.x + a.nx * edgeOffset;
        const e0z = a.z + a.nz * edgeOffset;
        const e1x = b.x + b.nx * edgeOffset;
        const e1z = b.z + b.nz * edgeOffset;
        const top0 = terrain.sampleHeight(e0x, e0z) + 0.145;
        const top1 = terrain.sampleHeight(e1x, e1z) + 0.145;
        const o0x = a.x + a.nx * outsideOffset;
        const o0z = a.z + a.nz * outsideOffset;
        const o1x = b.x + b.nx * outsideOffset;
        const o1z = b.z + b.nz * outsideOffset;
        const bottom0 = terrain.sampleHeight(o0x, o0z) - 0.025;
        const bottom1 = terrain.sampleHeight(o1x, o1z) - 0.025;
        const retainedHeight0 = top0 - bottom0;
        const retainedHeight1 = top1 - bottom1;
        if ((retainedHeight0 + retainedHeight1) * 0.5 > 0.12) {
          const outwardX = a.nx * side;
          const outwardZ = a.nz * side;
          pushQuadHex(
            sink,
            [e0x, bottom0, e0z],
            [e1x, bottom1, e1z],
            [e1x, top1, e1z],
            [e0x, top0, e0z],
            [outwardX, 0, outwardZ],
            STAIR_WALL,
            0.86,
          );
          pieces += 1;
        }
      }
    }

    pieces += 2;
  }
  return pieces;
}

function pushShrubMound(
  sink: GeometrySink,
  x: number,
  z: number,
  ux: number,
  uz: number,
  length: number,
  width: number,
  groundY: number,
  height: number,
  hex: number,
): void {
  const vx = -uz;
  const vz = ux;
  const point = (alongScale: number, acrossScale: number, y: number): [number, number, number] => [
    x + ux * alongScale * length / 2 + vx * acrossScale * width / 2,
    y,
    z + uz * alongScale * length / 2 + vz * acrossScale * width / 2,
  ];
  const baseY = groundY - 0.045;
  const shoulderY = groundY + height * 0.68;
  const topY = groundY + height;
  const b00 = point(-1, -1, baseY);
  const b10 = point(1, -0.92, baseY);
  const b11 = point(0.94, 1, baseY);
  const b01 = point(-0.92, 0.9, baseY);
  const s00 = point(-0.9, -0.84, shoulderY);
  const s10 = point(0.9, -0.78, shoulderY);
  const s11 = point(0.86, 0.86, shoulderY);
  const s01 = point(-0.92, 0.8, shoulderY);
  const t00 = point(-0.68, -0.52, topY);
  const t10 = point(0.7, -0.48, topY);
  const t11 = point(0.64, 0.54, topY);
  const t01 = point(-0.72, 0.5, topY);
  const [r, g, b] = colorRGB(hex);
  const quad = (a: readonly [number, number, number], c: readonly [number, number, number], d: readonly [number, number, number], e: readonly [number, number, number], normal: readonly [number, number, number], tint: number): void => {
    pushQuad(sink, a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2], e[0], e[1], e[2], normal[0], normal[1], normal[2], r * tint, g * tint, b * tint);
  };
  quad(b00, b10, s10, s00, [vx, 0.42, vz], 0.84);
  quad(b10, b11, s11, s10, [ux, 0.38, uz], 0.9);
  quad(b11, b01, s01, s11, [-vx, 0.42, -vz], 0.88);
  quad(b01, b00, s00, s01, [-ux, 0.38, -uz], 0.8);
  quad(s00, s10, t10, t00, [vx, 0.72, vz], 0.95);
  quad(s10, s11, t11, t10, [ux, 0.68, uz], 1.0);
  quad(s11, s01, t01, t11, [-vx, 0.72, -vz], 0.98);
  quad(s01, s00, t00, t01, [-ux, 0.68, -uz], 0.9);
  quad(t00, t10, t11, t01, [0, 1, 0], 1.04);
}

function pushPlantingRoom(
  sink: GeometrySink,
  terrain: TerrainSampler | undefined,
  cx: number,
  cz: number,
  ux: number,
  uz: number,
  width: number,
  depth: number,
  shrubCount: number,
): number {
  const length = Math.hypot(ux, uz) || 1;
  ux /= length;
  uz /= length;
  const vx = -uz;
  const vz = ux;
  const point = (along: number, across: number): Vec2 => [cx + ux * along + vx * across, cz + uz * along + vz * across];
  const soil: Vec2[] = [point(-width / 2, -depth / 2), point(width / 2, -depth / 2), point(width / 2, depth / 2), point(-width / 2, depth / 2)];
  pushDrapedQuad(sink, soil, 0.104, SOIL, terrain, 0.92);

  for (const side of [-1, 1]) {
    const across = side * (depth / 2 + 0.08);
    const a = point(-width / 2, across);
    const b = point(width / 2, across);
    const brickEdge: Vec2[] = [
      [a[0] + vx * 0.06, a[1] + vz * 0.06],
      [a[0] - vx * 0.06, a[1] - vz * 0.06],
      [b[0] - vx * 0.06, b[1] - vz * 0.06],
      [b[0] + vx * 0.06, b[1] + vz * 0.06],
    ];
    const stoneCap: Vec2[] = [
      [a[0] + vx * 0.085, a[1] + vz * 0.085],
      [a[0] - vx * 0.085, a[1] - vz * 0.085],
      [b[0] - vx * 0.085, b[1] - vz * 0.085],
      [b[0] + vx * 0.085, b[1] + vz * 0.085],
    ];
    pushDrapedQuad(sink, brickEdge, 0.122, BRICK, terrain, 0.9);
    pushDrapedQuad(sink, stoneCap, 0.142, BRICK, terrain, 0.86);
  }

  // Sparse clipped evergreen masses inside the already-authored beds. Their
  // spacing follows the courtyard photographs only at walking-scale inference;
  // they are grounded below the mulch surface rather than floating shrub props.
  // Each plant is a low-cost two-tier clipped mass with small deterministic
  // offsets, avoiding both flat green discs and noisy per-leaf geometry.
  let planted = 0;
  for (let index = 0; index < shrubCount; index += 1) {
    const t = shrubCount === 1 ? 0.5 : index / (shrubCount - 1);
    const along = -width * 0.34 + width * 0.68 * t;
    const across = (index % 2 === 0 ? -1 : 1) * depth * (0.1 + (index % 3) * 0.035);
    const [x, z] = point(along, across);
    const ground = terrainHeight(terrain, x, z);
    const shrubLength = 1.08 + (index % 4) * 0.08;
    const shrubWidth = 0.56 + (index % 2) * 0.07;
    const height = 0.3 + (index % 3) * 0.04;
    const mainHex = index % 3 === 0 ? PLANTING_LIGHT : PLANTING_GREEN;
    pushShrubMound(sink, x, z, ux, uz, shrubLength, shrubWidth, ground, height, mainHex);
    planted += 1;
  }
  return planted;
}

function pushTerrainThreshold(
  sink: GeometrySink,
  edge: FacadeEdge,
  along: number,
  width: number,
  depth: number,
  terrain: TerrainSampler | undefined,
  conformToTerrainInterior = true,
): void {
  const hw = width / 2;
  const local = (a: number, o: number): Vec2 => facadePoint(edge, along + a, 0.08 + o);
  const corners = [local(-hw, 0), local(hw, 0), local(hw, depth), local(-hw, depth)];
  pushDrapedQuad(sink, corners, 0.096, STONE, terrain, 0.96, conformToTerrainInterior);
}

function decorateCobbThreshold(
  cobb: WorldBuilding,
  solid: GeometrySink,
  glazing: GeometrySink,
  terrain: TerrainSampler | undefined,
): boolean {
  const edge = facadeEdges(cobb.footprint).find((candidate) => candidate.index === 6) ?? nearestEdge(facadeEdges(cobb.footprint), 38.8, 345);
  if (!edge) return false;
  const along = projectAlong(edge, 31, 348);
  const [x, z] = facadePoint(edge, along, 0.6);
  const grade = terrainHeight(terrain, x, z);
  pushGlassGrid(solid, glazing, edge, along, grade + 0.12, 2.65, 2.45, 2, 1, COLUMN_WHITE, COURTYARD_GLASS, 0.13);
  pushFacadeBox(solid, edge, along, 0.04, 3.15, 0.28, grade + 2.58, grade + 2.82, TRIM_WHITE);
  pushTerrainThreshold(solid, edge, along, 3.4, 1.6, terrain);
  // Cobb's long courtyard elevation meets the terrace on a cross-slope. A
  // narrow continuous stone terrace edging, rather than exposed terrain,
  // closes the walking-scale gap between the authored paver field and the
  // preserved building footprint. It is shallow and adaptive so it remains
  // grounded without becoming a facade-wide plinth wall.
  for (let segment = 0; segment < 8; segment += 1) {
    const segmentAlong = (segment - 3.5) * edge.length / 8;
    pushTerrainThreshold(solid, edge, segmentAlong, edge.length / 8 + 0.04, 0.92, terrain, false);
  }
  return true;
}

function decorateShumwayCourtyardAtrium(
  shumway: WorldBuilding,
  solid: GeometrySink,
  glazing: GeometrySink,
  terrain: TerrainSampler | undefined,
): { edges: number; threshold: boolean } {
  const edges = facadeEdges(shumway.footprint).filter((edge) => edge.index >= 3 && edge.index <= 6);
  for (const edge of edges) {
    const [x, z] = facadePoint(edge, 0, 0.55);
    const grade = terrainHeight(terrain, x, z);
    const width = edge.length * 0.88;
    // Primary two-story crescent glazing is now constructed once in
    // commerce.ts at the measured 4.1 m floor pitch. This public-realm pass
    // deliberately does not paste a second, misaligned transom/mullion family
    // over it; doing so made the documented two-story wall read as extra
    // floors. Only the courtyard threshold below is retained here.
  }

  const doorEdge = edges.reduce<FacadeEdge | undefined>((best, edge) => {
    if (!best) return edge;
    const bestDistance = Math.hypot(best.x - 32.4, best.z - 365.6);
    const distance = Math.hypot(edge.x - 32.4, edge.z - 365.6);
    return distance < bestDistance ? edge : best;
  }, undefined);
  if (!doorEdge) return { edges: edges.length, threshold: false };
  const [doorX, doorZ] = facadePoint(doorEdge, 0, 0.65);
  const grade = terrainHeight(terrain, doorX, doorZ);
  pushGlassGrid(solid, glazing, doorEdge, 0, grade + 0.1, 2.45, 2.5, 2, 1, COLUMN_WHITE, COURTYARD_GLASS, 0.14);
  pushTerrainThreshold(solid, doorEdge, 0, 3.15, 1.7, terrain);
  return { edges: edges.length, threshold: true };
}

function pushCourtyardPergola(
  sink: GeometrySink,
  terrain: TerrainSampler | undefined,
): void {
  // Sparse inferred trellis edge at the east side of the Cobb/Shumway court.
  // It is deliberately a small pergola cue rather than cafe clutter or
  // unsupported furniture, and every post is grounded into terrain.
  const posts: readonly Vec2[] = [[38.6, 357.2], [41.6, 357.2], [38.6, 360.2], [41.6, 360.2]];
  const bottoms = posts.map(([x, z]) => terrainHeight(terrain, x, z) - 0.04);
  const top = Math.max(...posts.map(([x, z]) => terrainHeight(terrain, x, z))) + 2.28;
  for (let index = 0; index < posts.length; index += 1) {
    const [x, z] = posts[index]!;
    pushOrientedBox(sink, x, z, 1, 0, 0.13, 0.13, bottoms[index]!, top, COLUMN_WHITE);
  }
  const beamY0 = top - 0.18;
  pushOrientedBox(sink, 40.1, 357.2, 1, 0, 3.45, 0.16, beamY0, top + 0.05, COLUMN_WHITE);
  pushOrientedBox(sink, 40.1, 360.2, 1, 0, 3.45, 0.16, beamY0, top + 0.05, COLUMN_WHITE);
  pushOrientedBox(sink, 38.6, 358.7, 0, 1, 3.25, 0.13, beamY0 + 0.03, top + 0.07, COLUMN_WHITE);
  pushOrientedBox(sink, 41.6, 358.7, 0, 1, 3.25, 0.13, beamY0 + 0.03, top + 0.07, COLUMN_WHITE);
  for (const x of [38.68, 39.17, 39.66, 40.15, 40.64, 41.13, 41.52]) {
    pushOrientedBox(sink, x, 358.7, 0, 1, 3.34, 0.085, top + 0.05, top + 0.15, COLUMN_WHITE);
  }
  for (const z of [357.32, 358.07, 358.82, 359.57, 360.08]) {
    pushOrientedBox(sink, 40.1, z, 1, 0, 3.18, 0.07, top + 0.16, top + 0.24, COLUMN_WHITE);
  }
}

function polylineLength(points: readonly Vec2[]): number {
  let length = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    length += Math.hypot(points[index + 1]![0] - points[index]![0], points[index + 1]![1] - points[index]![1]);
  }
  return length;
}

export function buildCommercePublicRealm(
  world: WorldSnapshot,
  solid: GeometrySink,
  glazing: GeometrySink,
  terrain: TerrainSampler | undefined,
  cobb: WorldBuilding | undefined,
  shumway: WorldBuilding | undefined,
): CommercePublicRealmStats {
  pushMeasuredCommerceStairMasonry(solid, world, terrain);
  pushMeasuredConnectorWalkOverlay(solid, world, terrain);
  const courtyardPaverCells = pushCourtyardPavers(solid, world, terrain);
  const walk = pushAccessibleTerraceWalk(solid, terrain);

  // Keep only the ground-plane mulched planting rooms. The prior low-poly
  // shrub/pergola cues read as unsupported blocky props at walking scale, and
  // the evidence does not justify their exact geometry. Removing them is more
  // restrained than reclassifying feature slop as architecture.
  const westShrubs = pushPlantingRoom(solid, terrain, 4, 345.7, 1, 0.15, 4.4, 1.55, 0);
  const courtShrubs = pushPlantingRoom(solid, terrain, 34.6, 355.15, 0.923, 0.384, 7.2, 1.72, 0);

  const cobbThreshold = cobb ? decorateCobbThreshold(cobb, solid, glazing, terrain) : false;
  const atrium = shumway ? decorateShumwayCourtyardAtrium(shumway, solid, glazing, terrain) : { edges: 0, threshold: false };

  const heights = COMMERCE_ACCESSIBLE_ROUTE_CHAIN.map((point) => terrainHeight(terrain, point[0], point[1]));
  const lowest = Math.min(...heights);
  const highest = Math.max(...heights);

  return {
    courtyardPaverCells,
    walkwaySegments: walk.segments,
    terraceEdgeSegments: walk.edgeSegments,
    terraceLevelCount: 2,
    gardenRoomCount: 2,
    shrubCount: westShrubs + courtShrubs,
    shumwayAtriumEdges: atrium.edges,
    courtyardThresholds: (cobbThreshold ? 1 : 0) + (atrium.threshold ? 1 : 0),
    routeLengthMeters: Number(polylineLength(COMMERCE_ACCESSIBLE_ROUTE_CHAIN).toFixed(2)),
    routeElevationDropMeters: Number((highest - lowest).toFixed(2)),
  };
}

export function commerceAccessibleRouteLengthMeters(): number {
  return polylineLength(COMMERCE_ACCESSIBLE_ROUTE_CHAIN);
}
