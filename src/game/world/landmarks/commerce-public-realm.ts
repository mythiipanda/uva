import type { Vec2, WorldBuilding, WorldSnapshot } from "@/types/world";
import { BRICK, BRICK_DARK, COLUMN_WHITE, STONE, TRIM_WHITE } from "../../materials/palette";
import { COMMERCE_COURT_BRICK_HEX, COMMERCE_COURT_SLAB_HEX, COMMERCE_RETAINING_BRICK_HEX } from "../../render/materials";
import { colorRGB, pushQuad, pushQuadHex, pushTri, type GeometrySink } from "../../render/merge";
import { pointInPolygon } from "../geo";
import { createTerrainConformance, pushTerrainConformingHorizontalTriangle, type TerrainConformance } from "../terrain-conformance";
import { sampleRawTerrainHeight, type TerrainSampler } from "../terrain-sampler";
import {
  COMMERCE_COURTYARD_MASKS,
  commerceTerraceContactBands,
  triangulateSimplePolygon,
  convexTrianglesFromPolygon,
  createCommerceTerraceModel,
  intersectConvexPolygons,
  normalizeConvexCCW,
  orientedRectangle,
  signedPolygonArea,
  subtractConvexSet,
  unionConvexComponents,
  distanceToRingBoundary,
  type CommerceTerraceModel,
  type ConvexPolygon,
} from "../commerce-terrace-model";
import { collectMeasuredStairRuns } from "../steps";
import {
  COMMERCE_MEASURED_STAIR_RAIL_IDS,
  COMMERCE_MASONRY_FACE_FROM_HALF_WIDTH_METERS,
  COMMERCE_RAIL_CENTER_FROM_HALF_WIDTH_METERS,
  COMMERCE_RAIL_HEIGHT_METERS,
  COMMERCE_RAIL_MOUNT_CLEARANCE_METERS,
  COMMERCE_RAIL_TOP_THICKNESS_METERS,
  COMMERCE_RAIL_TOP_WIDTH_METERS,
  COMMERCE_RAIL_VERTICAL_CUE_SPACING_METERS,
  COMMERCE_RAIL_VERTICAL_THICKNESS_OFFSET_METERS,
  commerceRailNodeAt,
  commerceStairFrameAt,
  createCommerceRailNodes,
  createCommerceStairCenterline,
  createCommerceStairMasonryChain,
  type CommerceRailNode,
} from "../commerce-stair-rail-profile";
import { pushOrientedBox } from "./classical";
import { facadeEdges, facadePoint, nearestEdge, projectAlong, pushFacadeBox, pushGlassGrid, type FacadeEdge } from "./fabric";

// Warm mineral court palette. The prior dark red-brown pairing read as one
// broad dark-red sheet at walking scale; the reconstructed court uses lighter
// warm brick/sand mineral tones with shallow low-contrast control joints.
const MORTAR = 0x8a705c;
const COURT_ARRIS_HEX = COMMERCE_RETAINING_BRICK_HEX;
const PAVER = 0xb08162;
const PAVER_LIGHT = 0xc0926f;
const SOIL = 0x766049;
const STAIR_TREAD = 0x9c968a;
const STAIR_WALL = 0x77473c;
const STAIR_CAP = 0xa9a397;
const CONNECTOR_JOINT = 0x7b766d;
const COURTYARD_GLASS = 0x18272c;
const PLANTING_GREEN = 0x334831;
const PLANTING_LIGHT = 0x3e5135;
export const COMMERCE_STAIR_RAIL_HEX = 0x111518;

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

export { COMMERCE_COURTYARD_MASKS };

/**
 * Adaptive measured building-contact court bands, delegated to the shared
 * terrace model. See `commerceTerraceContactBands` in
 * `../commerce-terrace-model` for the exact ownership/evidence contract.
 */
export function commerceCourtContactBands(
  world: WorldSnapshot,
  rawHeightAt: (x: number, z: number) => number,
  datum: number,
): Vec2[][] {
  return commerceTerraceContactBands(world, rawHeightAt, datum);
}

export const COMMERCE_PUBLIC_REALM_SURFACE_PROBES = Object.freeze([
  { id: "west-terrace-walk", x: -4.0, z: 343.05, maximumClearance: 0.24 },
  { id: "middle-terrace-walk", x: 14.0, z: 340.55, maximumClearance: 0.24 },
  { id: "cobb-shumway-court", x: 34.0, z: 359.0, maximumClearance: 0.24 },
  { id: "cobb-terrace-walk", x: 30.0, z: 348.0, maximumClearance: 0.24 },
] as const);

export interface CommerceMeasuredStairRailScan {
  lineId: string;
  stairLengthMeters: number;
  railLengthMeters: number;
  stairWidthMeters: number;
  sideCount: number;
  railSegments: number;
  verticalCueCount: number;
  postCueCount: number;
  balusterCueCount: number;
  triangles: number;
  maximumCapProfileDeviationMeters: number;
  minimumCapMountClearanceMeters: number;
  minimumMasonryFaceSeparationMeters: number;
  omissionReason: string | null;
}

export interface CommercePublicRealmStats {
  courtyardSurfaceTriangles: number;
  courtyardArrisEdges: number;
  courtyardCopingSegments: number;
  courtyardRetainingWallHeightMax: number;
  courtyardTerraceDatum: number;
  courtyardMaxWalkableSurfaceGradient: number;
  walkwaySegments: number;
  terraceEdgeSegments: number;
  terraceLevelCount: number;
  gardenRoomCount: number;
  shrubCount: number;
  shumwayAtriumEdges: number;
  courtyardThresholds: number;
  routeLengthMeters: number;
  routeElevationDropMeters: number;
  measuredStairRailTriangles: number;
  measuredStairRails: CommerceMeasuredStairRailScan[];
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

function pushRailTopBarSegment(sink: GeometrySink, a: CommerceRailNode, b: CommerceRailNode): void {
  const halfWidth = COMMERCE_RAIL_TOP_WIDTH_METERS / 2;
  const point = (node: CommerceRailNode, outwardScale: number, bottom: boolean): readonly [number, number, number] => {
    const y = node.capY + COMMERCE_RAIL_HEIGHT_METERS - (bottom ? COMMERCE_RAIL_TOP_THICKNESS_METERS : 0);
    return [
      node.x + node.outwardX * outwardScale,
      y,
      node.z + node.outwardZ * outwardScale,
    ];
  };
  // Sloped horizontal crown. This is the strong continuous evidence-visible
  // black line; it is keyed to the same segmented cap profile as the masonry.
  pushQuadHex(
    sink,
    point(a, -halfWidth, false),
    point(a, halfWidth, false),
    point(b, halfWidth, false),
    point(b, -halfWidth, false),
    [0, 1, 0],
    COMMERCE_STAIR_RAIL_HEX,
    0.92,
  );
  // Two thin planar side faces give the bar a real rectangular metal profile
  // without cylindrical tube cost. End caps are omitted only because adjacent
  // segments share exact nodes; exposed ends are visually negligible at 7 cm.
  for (const side of [-1, 1] as const) {
    const offset = side * halfWidth;
    pushQuadHex(
      sink,
      point(a, offset, true),
      point(b, offset, true),
      point(b, offset, false),
      point(a, offset, false),
      [a.outwardX * side, 0, a.outwardZ * side],
      COMMERCE_STAIR_RAIL_HEX,
      side > 0 ? 0.86 : 0.72,
    );
  }
}

function pushRailVerticalCue(
  sink: GeometrySink,
  node: CommerceRailNode,
  width: number,
): void {
  const halfWidth = width / 2;
  const bottomCenterY = node.capY + COMMERCE_RAIL_MOUNT_CLEARANCE_METERS;
  const topCenterY = node.capY + COMMERCE_RAIL_HEIGHT_METERS - COMMERCE_RAIL_TOP_THICKNESS_METERS;
  const edgeY = (centerY: number, along: number) => centerY + node.capSlope * along;
  for (const side of [-1, 1] as const) {
    const outwardOffset = side * COMMERCE_RAIL_VERTICAL_THICKNESS_OFFSET_METERS;
    const cx = node.x + node.outwardX * outwardOffset;
    const cz = node.z + node.outwardZ * outwardOffset;
    // Slope the short bottom/top edges with the local cap/rail profile. The
    // cue remains vertical, but its finite width neither hovers above nor
    // coplanar-z-fights the sloped masonry cap at steep stair sections.
    pushQuadHex(
      sink,
      [cx - node.tx * halfWidth, edgeY(bottomCenterY, -halfWidth), cz - node.tz * halfWidth],
      [cx + node.tx * halfWidth, edgeY(bottomCenterY, halfWidth), cz + node.tz * halfWidth],
      [cx + node.tx * halfWidth, edgeY(topCenterY, halfWidth), cz + node.tz * halfWidth],
      [cx - node.tx * halfWidth, edgeY(topCenterY, -halfWidth), cz - node.tz * halfWidth],
      [node.outwardX * side, 0, node.outwardZ * side],
      COMMERCE_STAIR_RAIL_HEX,
      side > 0 ? 0.78 : 0.64,
    );
  }
}

/**
 * Evidence-bounded dark metal guard/handrail family for the measured Commerce
 * stairs. Direct final-project photography establishes black metal rails with
 * a continuous top rail and vertical baluster/post rhythm [M]. Height,
 * rectangular metal profile, 0.48 m simplified cue pitch, and exact mount
 * position are restrained walking-scale inference [I]/[U], not measured facts.
 * The geometry deliberately uses planar merged strips inside the existing
 * solid sink: no cylinders, picket forest, extra mesh, material, or draw call.
 */
function pushMeasuredCommerceStairRails(
  sink: GeometrySink,
  world: WorldSnapshot,
  terrain: TerrainSampler | undefined,
): CommerceMeasuredStairRailScan[] {
  const scans: CommerceMeasuredStairRailScan[] = [];
  if (!terrain) {
    for (const lineId of COMMERCE_MEASURED_STAIR_RAIL_IDS) {
      scans.push({
        lineId,
        stairLengthMeters: 0,
        railLengthMeters: 0,
        stairWidthMeters: 0,
        sideCount: 0,
        railSegments: 0,
        verticalCueCount: 0,
        postCueCount: 0,
        balusterCueCount: 0,
        triangles: 0,
        maximumCapProfileDeviationMeters: 0,
        minimumCapMountClearanceMeters: 0,
        minimumMasonryFaceSeparationMeters: 0,
        omissionReason: "terrain-sampler-unavailable",
      });
    }
    return scans;
  }

  const measured = collectMeasuredStairRuns(world, terrain).byLineId;
  for (const lineId of COMMERCE_MEASURED_STAIR_RAIL_IDS) {
    const run = measured.get(lineId);
    const centerline = run ? createCommerceStairCenterline(run.centerline) : null;
    if (!run || !centerline) {
      scans.push({
        lineId,
        stairLengthMeters: 0,
        railLengthMeters: 0,
        stairWidthMeters: 0,
        sideCount: 0,
        railSegments: 0,
        verticalCueCount: 0,
        postCueCount: 0,
        balusterCueCount: 0,
        triangles: 0,
        maximumCapProfileDeviationMeters: 0,
        minimumCapMountClearanceMeters: 0,
        minimumMasonryFaceSeparationMeters: 0,
        omissionReason: run ? "invalid-measured-centerline" : "measured-stair-run-missing",
      });
      continue;
    }

    const runStartTriangles = sink.triangleCount;
    let railLength = 0;
    let railSegments = 0;
    let verticalCueCount = 0;
    let postCueCount = 0;
    let maximumDeviation = 0;
    for (const side of [-1, 1] as const) {
      const nodes = createCommerceRailNodes(run, centerline, side);
      for (let index = 0; index < nodes.length - 1; index += 1) {
        const a = nodes[index]!;
        const b = nodes[index + 1]!;
        const horizontalLength = Math.hypot(b.x - a.x, b.z - a.z);
        railLength += horizontalLength;
        railSegments += 1;
        pushRailTopBarSegment(sink, a, b);
      }

      const chain = createCommerceStairMasonryChain(run, centerline, side);
      for (const sample of chain) {
        const node = commerceRailNodeAt(nodes, sample.station);
        const independentCapY = sample.topY + 0.03;
        maximumDeviation = Math.max(maximumDeviation, Math.abs(node.capY - independentCapY));
      }

      const intervalCount = Math.max(1, Math.round(centerline.length / COMMERCE_RAIL_VERTICAL_CUE_SPACING_METERS));
      for (let interval = 0; interval <= intervalCount; interval += 1) {
        const station = (centerline.length * interval) / intervalCount;
        const node = commerceRailNodeAt(nodes, station);
        const isPostCue = interval === 0 || interval === intervalCount || interval % 4 === 0;
        pushRailVerticalCue(sink, node, isPostCue ? 0.068 : 0.042);
        verticalCueCount += 1;
        if (isPostCue) postCueCount += 1;
      }
    }

    scans.push({
      lineId,
      stairLengthMeters: Number(centerline.length.toFixed(3)),
      railLengthMeters: Number(railLength.toFixed(3)),
      stairWidthMeters: Number(run.width.toFixed(3)),
      sideCount: 2,
      railSegments,
      verticalCueCount,
      postCueCount,
      balusterCueCount: verticalCueCount - postCueCount,
      triangles: sink.triangleCount - runStartTriangles,
      maximumCapProfileDeviationMeters: Number(maximumDeviation.toFixed(5)),
      minimumCapMountClearanceMeters: COMMERCE_RAIL_MOUNT_CLEARANCE_METERS,
      minimumMasonryFaceSeparationMeters: Number((COMMERCE_MASONRY_FACE_FROM_HALF_WIDTH_METERS - COMMERCE_RAIL_CENTER_FROM_HALF_WIDTH_METERS).toFixed(3)),
      omissionReason: null,
    });
  }
  return scans;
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
  for (const id of COMMERCE_MEASURED_STAIR_RAIL_IDS) {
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

    for (const side of [-1, 1] as const) {
      const chain = createCommerceStairMasonryChain(run, centerline, side);
      // Continuous-construction span merging: where consecutive chain segments
      // are exactly coplanar in plan (straight measured-centerline legs share
      // frame normals) and exactly collinear in their coping-top slope, the
      // cheek wall and cap are one continuous masonry plane. Emitting them as
      // one span is a visually exact merge — same plane, same tint, same
      // silhouette — that removes redundant tessellation rather than adding
      // any. Kinked/curved stations and envelope-slope changes never merge,
      // so the measured centerline and the continuous profile are preserved
      // exactly wherever construction actually bends.
      const spans: Array<{ start: number; end: number }> = [];
      for (let index = 0; index < chain.length - 1; index += 1) spans.push({ start: index, end: index + 1 });
      const mergedSpans: Array<{ start: number; end: number }> = [];
      const slopeOf = (from: number, to: number) =>
        (chain[to]!.topY - chain[from]!.topY) / Math.max(1e-9, chain[to]!.station - chain[from]!.station);
      const planDirection = (from: number, to: number) => {
        const fa = commerceStairFrameAt(centerline, chain[from]!.station);
        const fb = commerceStairFrameAt(centerline, chain[to]!.station);
        const dx = fb.x - fa.x;
        const dz = fb.z - fa.z;
        const length = Math.hypot(dx, dz) || 1;
        return [dx / length, dz / length] as const;
      };
      for (const span of spans) {
        const previous = mergedSpans[mergedSpans.length - 1];
        if (previous && previous.end === span.start) {
          const [adx, adz] = planDirection(previous.start, previous.end);
          const [bdx, bdz] = planDirection(span.start, span.end);
          const coplanar = Math.abs(adx * bdz - adz * bdx) < 1e-9;
          const collinear = Math.abs(slopeOf(previous.start, previous.end) - slopeOf(span.start, span.end)) < 1e-9;
          if (coplanar && collinear) {
            previous.end = span.end;
            continue;
          }
        }
        mergedSpans.push({ ...span });
      }
      for (const span of mergedSpans) {
        const sample0 = chain[span.start]!;
        const sample1 = chain[span.end]!;
        const f0 = commerceStairFrameAt(centerline, sample0.station);
        const f1 = commerceStairFrameAt(centerline, sample1.station);
        // The buried bottom edge uses the deepest sample bottom anywhere in
        // the merged span at both ends. The bottom is always at least 0.16 m
        // below adjacent grade and never visible; a constant deep bottom keeps
        // the merged wall buried even where mid-span terrain dips below the
        // endpoint interpolation.
        let spanBottom = Math.min(sample0.bottomY, sample1.bottomY);
        for (let inner = span.start + 1; inner < span.end; inner += 1) {
          spanBottom = Math.min(spanBottom, chain[inner]!.bottomY);
        }
        const y0 = { ...sample0, bottomY: spanBottom };
        const y1 = { ...sample1, bottomY: spanBottom };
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
        // Decorative brick-course stripes fully below the adjacent retained
        // grade are invisible buried construction. Culling them keeps the
        // renderer under the hard triangle ceiling with no visible change.
        // Visibility is tested against the face-line terrain at the endpoints
        // and two interior third-points so mid-segment terrain dips cannot
        // expose a culled stripe; the 0.02 margin covers residual noise
        // between the third-point samples.
        let faceGrade = sample0.terrainY;
        for (let leg = span.start; leg < span.end; leg += 1) {
          const leg0 = chain[leg]!;
          const leg1 = chain[leg + 1]!;
          faceGrade = Math.min(faceGrade, leg0.terrainY, leg1.terrainY);
          for (const fraction of [1 / 3, 2 / 3] as const) {
            const midStation = leg0.station + (leg1.station - leg0.station) * fraction;
            const midFrame = commerceStairFrameAt(centerline, midStation);
            faceGrade = Math.min(faceGrade, terrain.sampleHeight(midFrame.x + midFrame.nx * outerOffset, midFrame.z + midFrame.nz * outerOffset));
          }
        }
        const buriedBelow = faceGrade - 0.02;
        for (let y = Math.ceil(courseBottom / 0.58) * 0.58; y < courseTop; y += 0.58) {
          if (y + 0.012 < buriedBelow) continue;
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

interface CourtSurfaceEmission {
  supportTriangles: number;
  arrisEdges: number;
  copingSegments: number;
  retainingWallHeightMax: number;
  maxWalkableSurfaceGradient: number;
}

function pushPlanarHorizontalPiece(
  sink: GeometrySink,
  piece: readonly Vec2[],
  elevation: number,
  rgb: readonly [number, number, number],
): number {
  if (piece.length < 3) return 0;
  let emitted = 0;
  for (let index = 1; index < piece.length - 1; index += 1) {
    const a = piece[0]!;
    const b = piece[index]!;
    const c = piece[index + 1]!;
    // Positive-xz CCW plan winding is clockwise viewed from +Y in this world
    // frame, so emit the reversed order for an upward-facing mineral surface.
    pushTri(
      sink,
      a[0], elevation, a[1],
      c[0], elevation, c[1],
      b[0], elevation, b[1],
      0, 1, 0,
      rgb[0], rgb[1], rgb[2],
    );
    emitted += 1;
  }
  return emitted;
}

/**
 * Terrace court construction emitter. Every walkable mineral surface is a
 * planar plate owned by the shared terrace model; there is no terrain-keyed
 * deletion or steep conversion anywhere. Vertical construction closes every
 * arris: facade-contact edges are owned by the measured wall/plinth, bed
 * edges by the raised planter construction, and every remaining outer edge is
 * an intentional brick retaining face with a pale coping cap whose skirt is
 * buried below the graded terrain.
 */
type TerraceBoundarySegment = CommerceTerraceModel["boundarySegments"][number];

/**
 * Merge adjacent exactly collinear retaining-boundary segments before
 * emission. The deterministic model intentionally keeps short ownership
 * segments for scans/grading, but emitting a separate wall and cap quad for
 * every short scan segment wastes hundreds of triangles and makes the coping
 * read as repeated patching. Merging is geometry-only: endpoints, plane,
 * normal, top datum, and outside-terrain burial logic are unchanged, and runs
 * are capped at walking scale so the buried bottom still follows grade in
 * short steps.
 */
function mergeTerraceBoundarySegmentsForEmission(
  segments: readonly TerraceBoundarySegment[],
  maxLength = 6.4,
): TerraceBoundarySegment[] {
  const closePoint = (ax: number, az: number, bx: number, bz: number): boolean =>
    Math.hypot(ax - bx, az - bz) < 1e-6;
  const sameRun = (a: TerraceBoundarySegment, b: TerraceBoundarySegment): boolean =>
    a.kind === b.kind && Math.abs(a.nx * b.nx + a.nz * b.nz - 1) < 1e-6;
  const unused = [...segments];
  const merged: TerraceBoundarySegment[] = [];
  while (unused.length > 0) {
    let current = unused.shift()!;
    let extended = true;
    while (extended) {
      extended = false;
      const currentLength = Math.hypot(current.bx - current.ax, current.bz - current.az);
      for (let index = 0; index < unused.length; index += 1) {
        const candidate = unused[index]!;
        if (!sameRun(current, candidate)) continue;
        const candidateLength = Math.hypot(candidate.bx - candidate.ax, candidate.bz - candidate.az);
        if (currentLength + candidateLength > maxLength) continue;
        if (closePoint(current.bx, current.bz, candidate.ax, candidate.az)) {
          current = { ...current, bx: candidate.bx, bz: candidate.bz };
        } else if (closePoint(candidate.bx, candidate.bz, current.ax, current.az)) {
          current = { ...current, ax: candidate.ax, az: candidate.az };
        } else {
          continue;
        }
        unused.splice(index, 1);
        extended = true;
        break;
      }
    }
    merged.push(current);
  }
  return merged;
}

function pushCourtyardPavers(
  sink: GeometrySink,
  world: WorldSnapshot,
  terrain: TerrainSampler | undefined,
  model: CommerceTerraceModel,
): CourtSurfaceEmission {
  void world;
  const datum = model.datum;
  const [brickR, brickG, brickB] = colorRGB(COMMERCE_COURT_BRICK_HEX);
  const [slabR, slabG, slabB] = colorRGB(COMMERCE_COURT_SLAB_HEX);

  let supportTriangles = 0;
  for (const piece of model.brickPieces) {
    supportTriangles += pushPlanarHorizontalPiece(sink, piece, datum, [brickR, brickG, brickB]);
  }
  for (const piece of model.slabPieces) {
    supportTriangles += pushPlanarHorizontalPiece(sink, piece, datum, [slabR, slabG, slabB]);
  }

  // Recessed control-joint bottoms are closed mineral: planar recessed slab
  // bottoms plus vertical side walls on every bottom-piece perimeter edge, so
  // no sample inside a joint can ever expose terrain.
  const jointRecess = 0.007;
  for (const piece of model.jointBottomPieces) {
    supportTriangles += pushPlanarHorizontalPiece(sink, piece, datum - jointRecess, [slabR * 0.82, slabG * 0.82, slabB * 0.82]);
  }
  const jointWallRgb = [slabR * 0.62, slabG * 0.62, slabB * 0.62] as const;
  const jointWallKeys = new Set<string>();
  for (const piece of model.jointBottomPieces) {
    for (let edgeIndex = 0; edgeIndex < piece.length; edgeIndex += 1) {
      const a = piece[edgeIndex]!;
      const b = piece[(edgeIndex + 1) % piece.length]!;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 0.005) continue;
      const forwardKey = `${a[0].toFixed(3)},${a[1].toFixed(3)}|${b[0].toFixed(3)},${b[1].toFixed(3)}`;
      const reverseKey = `${b[0].toFixed(3)},${b[1].toFixed(3)}|${a[0].toFixed(3)},${a[1].toFixed(3)}`;
      const key = forwardKey < reverseKey ? forwardKey : reverseKey;
      if (jointWallKeys.has(key)) continue;
      jointWallKeys.add(key);
      const nx = (b[1] - a[1]) / length;
      const nz = -(b[0] - a[0]) / length;
      // The wall must face INTO the recessed slot interior: viewers look into
      // the joint from above/outside, so the visible face is the slot-facing
      // one. Perimeter winding alone would face outward into the slab body and
      // be backface-culled, reopening a visible slit. The reversed winding is
      // deliberate single-sided inward-facing construction, not duplication.
      pushQuad(
        sink,
        b[0], datum - jointRecess, b[1],
        a[0], datum - jointRecess, a[1],
        a[0], datum, a[1],
        b[0], datum, b[1],
        -nx, 0, -nz,
        jointWallRgb[0], jointWallRgb[1], jointWallRgb[2],
      );
      supportTriangles += 2;
    }
  }

  // Intentional vertical arris/retaining construction at every owned outer
  // terrace boundary. The wall top is planar at the plate arris; the skirt
  // bottom is horizontal at the lowest graded-terrain sample along the
  // segment minus a burial depth, so the face remains planar cost-efficient
  // construction while never leaving an open slit.
  const [arrisR, arrisG, arrisB] = colorRGB(COURT_ARRIS_HEX);
  const [capR, capG, capB] = colorRGB(COMMERCE_COURT_SLAB_HEX);
  let arrisEdges = 0;
  let copingSegments = 0;
  let retainingWallHeightMax = 0;
  for (const segment of mergeTerraceBoundarySegmentsForEmission(model.boundarySegments)) {
    if (segment.kind !== "retaining-edge") continue;
    let lowest = Infinity;
    const sampleCount = Math.max(5, Math.ceil(Math.hypot(segment.bx - segment.ax, segment.bz - segment.az) / 0.8) + 1);
    for (let sampleIndex = 0; sampleIndex < sampleCount; sampleIndex += 1) {
      const station = sampleIndex / (sampleCount - 1);
      const sx = segment.ax + (segment.bx - segment.ax) * station + segment.nx * 0.12;
      const sz = segment.az + (segment.bz - segment.az) * station + segment.nz * 0.12;
      lowest = Math.min(lowest, terrainHeight(terrain, sx, sz));
    }
    if (!Number.isFinite(lowest)) lowest = datum - 0.4;
    const topY = datum - 0.003;
    const bottomY = Math.min(lowest - 0.28, datum - 0.24);
    retainingWallHeightMax = Math.max(retainingWallHeightMax, topY - bottomY);
    pushQuad(
      sink,
      segment.ax, bottomY, segment.az,
      segment.bx, bottomY, segment.bz,
      segment.bx, topY, segment.bz,
      segment.ax, topY, segment.az,
      segment.nx, 0, segment.nz,
      arrisR, arrisG, arrisB,
    );
    arrisEdges += 1;
    // Pale coping cap: a thin horizontal strip straddling the arris line,
    // slightly proud of the plate so it reads as the evidence-shaped pale
    // terrace-edge cap rather than a z-fighting overlay.
    const capY = datum + 0.008;
    const innerOffset = 0.15;
    const outerOffset = 0.09;
    const iax = segment.ax - segment.nx * innerOffset;
    const iaz = segment.az - segment.nz * innerOffset;
    const ibx = segment.bx - segment.nx * innerOffset;
    const ibz = segment.bz - segment.nz * innerOffset;
    const oax = segment.ax + segment.nx * outerOffset;
    const oaz = segment.az + segment.nz * outerOffset;
    const obx = segment.bx + segment.nx * outerOffset;
    const obz = segment.bz + segment.nz * outerOffset;
    pushQuad(
      sink,
      iax, capY, iaz,
      ibx, capY, ibz,
      obx, capY, obz,
      oax, capY, oaz,
      0, 1, 0,
      capR * 0.98, capG * 0.98, capB * 0.98,
    );
    copingSegments += 1;
  }

  return {
    supportTriangles,
    arrisEdges,
    copingSegments,
    retainingWallHeightMax: Number(retainingWallHeightMax.toFixed(3)),
    // The terrace plate system is exactly level, so the finished walkable
    // surface gradient is zero by construction; raw terrain steepness appears
    // only as retaining/grading evidence, never as surface ownership.
    maxWalkableSurfaceGradient: 0,
  };
}

/**
 * Raised evidence-shaped planter-bed construction tied to the terrace plate
 * datum: brick retaining walls with pale caps closing the bed perimeter and a
 * planar soil fill inside. The bed wall owns the plate boundary closure at
 * bed edges, so no open vertical slit can exist there.
 */
function pushTerracePlanterBed(
  sink: GeometrySink,
  bed: readonly Vec2[],
  datum: number,
): number {
  const soilY = datum + 0.16;
  const wallTop = datum + 0.3;
  const wallBase = datum - 0.02;
  const [soilR, soilG, soilB] = colorRGB(SOIL);
  const [brickR2, brickG2, brickB2] = colorRGB(BRICK_DARK);
  const [capR2, capG2, capB2] = colorRGB(COMMERCE_COURT_SLAB_HEX);
  // Planar soil fill inside the bed, slightly inset from the perimeter walls.
  const inset = 0.09;
  const cx = bed.reduce((sum, p) => sum + p[0], 0) / bed.length;
  const cz = bed.reduce((sum, p) => sum + p[1], 0) / bed.length;
  const soilPiece: Vec2[] = bed.map(([x, z]) => {
    const dx = x - cx;
    const dz = z - cz;
    const length = Math.hypot(dx, dz) || 1;
    return [x - (dx / length) * inset, z - (dz / length) * inset] as Vec2;
  });
  pushPlanarHorizontalPiece(sink, soilPiece, soilY, [soilR * 0.92, soilG * 0.92, soilB * 0.92]);
  for (let edgeIndex = 0; edgeIndex < bed.length; edgeIndex += 1) {
    const a = bed[edgeIndex]!;
    const b = bed[(edgeIndex + 1) % bed.length]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < 0.01) continue;
    // Outward normal in plan (away from bed interior).
    let nx = (b[1] - a[1]) / length;
    let nz = -(b[0] - a[0]) / length;
    const midX = (a[0] + b[0]) / 2 + nx * 0.05;
    const midZ = (a[1] + b[1]) / 2 + nz * 0.05;
    if (pointInPolygon(midX, midZ, bed)) {
      nx = -nx;
      nz = -nz;
    }
    // Outer brick retaining face, closing down onto the plate surface.
    pushQuad(
      sink,
      a[0], wallBase, a[1],
      b[0], wallBase, b[1],
      b[0], wallTop, b[1],
      a[0], wallTop, a[1],
      nx, 0, nz,
      brickR2, brickG2, brickB2,
    );
    // Inner face from the wall top down to the soil fill.
    pushQuad(
      sink,
      b[0], soilY - 0.02, b[1],
      a[0], soilY - 0.02, a[1],
      a[0], wallTop, a[1],
      b[0], wallTop, b[1],
      -nx, 0, -nz,
      brickR2 * 0.86, brickG2 * 0.86, brickB2 * 0.86,
    );
    // Pale cap strip straddling the wall crown.
    const capY = wallTop + 0.012;
    const halfCap = 0.13;
    pushQuad(
      sink,
      a[0] - nx * halfCap, capY, a[1] - nz * halfCap,
      b[0] - nx * halfCap, capY, b[1] - nz * halfCap,
      b[0] + nx * halfCap, capY, b[1] + nz * halfCap,
      a[0] + nx * halfCap, capY, a[1] + nz * halfCap,
      0, 1, 0,
      capR2 * 0.96, capG2 * 0.96, capB2 * 0.96,
    );
  }

  // Type-level sparse low/young planting supported by the reference courtyard
  // photography. The clustered mechanism stays inside the raised soil
  // rectangle and leaves visible mulch between plants rather than filling the
  // bed with cartoon-dense foliage. Exact species/spacing are unresolved and
  // deliberately not claimed.
  let longestA = bed[0]!;
  let longestB = bed[1]!;
  let longestLength = 0;
  for (let edgeIndex = 0; edgeIndex < bed.length; edgeIndex += 1) {
    const a = bed[edgeIndex]!;
    const b = bed[(edgeIndex + 1) % bed.length]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length > longestLength) {
      longestLength = length;
      longestA = a;
      longestB = b;
    }
  }
  const ux = longestLength > 1e-6 ? (longestB[0] - longestA[0]) / longestLength : 1;
  const uz = longestLength > 1e-6 ? (longestB[1] - longestA[1]) / longestLength : 0;
  const vx = -uz;
  const vz = ux;
  let planted = 0;
  for (const [index, alongFraction] of [-0.31, -0.1, 0.12, 0.33].entries()) {
    const across = (index % 2 === 0 ? -1 : 1) * (0.12 + (index % 3) * 0.025);
    const x = cx + ux * alongFraction * longestLength + vx * across;
    const z = cz + uz * alongFraction * longestLength + vz * across;
    const turn = (index - 1.5) * 0.43;
    const turnCos = Math.cos(turn);
    const turnSin = Math.sin(turn);
    const sux = ux * turnCos - uz * turnSin;
    const suz = ux * turnSin + uz * turnCos;
    const shrubLength = 0.66 + (index % 2) * 0.11 + index * 0.015;
    const shrubWidth = 0.46 + (index % 3) * 0.045;
    const height = 0.2 + (index % 3) * 0.035;
    pushShrubMound(sink, x, z, sux, suz, shrubLength, shrubWidth, soilY, height, index % 3 === 0 ? PLANTING_LIGHT : PLANTING_GREEN);
    planted += 1;
  }
  return planted;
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
  bands: readonly (readonly Vec2[])[] = [],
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
    const midX = (a.x + b.x) * 0.5;
    const midZ = (a.z + b.z) * 0.5;
    // Inside the positive court the canonical shared-node court surface is
    // the single walking-surface owner. The terrace-walk overlay must not
    // layer independent mortar/paver sheets over it there; the route remains
    // continuous because the court surface itself is the step-free walking
    // construction across this chain.
    const insideCourtOwnership = pointInsideAny(midX, midZ, COMMERCE_COURTYARD_MASKS) || pointInsideAny(midX, midZ, bands);
    if (insideCourtOwnership) continue;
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

type PlantingPoint = [number, number, number];

const PLANTING_OLIVE = 0x465236;
const PLANTING_WOOD = 0x51402e;

function upwardPlantingTriangle(
  sink: GeometrySink,
  a: PlantingPoint,
  b: PlantingPoint,
  c: PlantingPoint,
  r: number,
  g: number,
  bl: number,
): void {
  const ux = b[0] - a[0];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vz = c[2] - a[2];
  const upward = uz * vx - ux * vz > 0;
  const second = upward ? b : c;
  const third = upward ? c : b;
  // Use the actual sloping facet normal rather than a uniform vertical normal;
  // otherwise the crown caps shade as single bright planar shards even when
  // their vertices are intentionally uneven.
  const sx = second[0] - a[0];
  const sy = second[1] - a[1];
  const sz = second[2] - a[2];
  const tx = third[0] - a[0];
  const ty = third[1] - a[1];
  const tz = third[2] - a[2];
  let nx = sy * tz - sz * ty;
  let ny = sz * tx - sx * tz;
  let nz = sx * ty - sy * tx;
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl;
  ny /= nl;
  nz /= nl;
  if (ny < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  pushTri(sink, a[0], a[1], a[2], second[0], second[1], second[2], third[0], third[1], third[2], nx, ny, nz, r, g, bl);
}

/**
 * Emit one open-bottom triangular crown frustum. The upper triangle is
 * smaller, rotated, and vertically uneven, so the crown reads as an irregular
 * shoulder/plane set rather than a single-apex pyramid. Exact shared input
 * vertices also preserve connected-component ownership with the basal foliage.
 */
function pushSeparatedCrownFrustum(
  sink: GeometrySink,
  lower: readonly PlantingPoint[],
  upper: readonly PlantingPoint[],
  rgb: readonly [number, number, number],
  hash: (index: number, salt: number) => number,
  salt: number,
  capFacets: 2 | 3,
): void {
  const centerX = (lower[0]![0] + lower[1]![0] + lower[2]![0]) / 3;
  const centerZ = (lower[0]![2] + lower[1]![2] + lower[2]![2]) / 3;
  for (let index = 0; index < 3; index += 1) {
    const next = (index + 1) % 3;
    const a = lower[index]!;
    const b = lower[next]!;
    const ua = upper[index]!;
    const ub = upper[next]!;
    const ex = b[0] - a[0];
    const ez = b[2] - a[2];
    let nx = ez;
    let nz = -ex;
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl;
    nz /= nl;
    const mx = (a[0] + b[0]) * 0.5 - centerX;
    const mz = (a[2] + b[2]) * 0.5 - centerZ;
    if (nx * mx + nz * mz < 0) {
      nx = -nx;
      nz = -nz;
    }
    const tint = 0.72 + hash(index, salt) * 0.26;
    pushQuad(
      sink,
      a[0], a[1], a[2],
      b[0], b[1], b[2],
      ub[0], ub[1], ub[2],
      ua[0], ua[1], ua[2],
      nx, 0.28, nz,
      rgb[0] * tint, rgb[1] * tint, rgb[2] * tint,
    );
  }
  const topTint = 0.82 + hash(4, salt) * 0.15;
  if (capFacets === 3) {
    // A shallow off-center interior crown vertex subdivides this cap into
    // three uneven sloping facets. This is deliberately not a closure fan
    // around the whole plant: each small crown has its own shoulder volume.
    const cap: PlantingPoint = [
      (upper[0]![0] + upper[1]![0] + upper[2]![0]) / 3 + (hash(5, salt) - 0.5) * 0.06,
      (upper[0]![1] + upper[1]![1] + upper[2]![1]) / 3 + (hash(6, salt) - 0.38) * 0.07,
      (upper[0]![2] + upper[1]![2] + upper[2]![2]) / 3 + (hash(7, salt) - 0.5) * 0.06,
    ];
    for (let index = 0; index < 3; index += 1) {
      upwardPlantingTriangle(
        sink,
        cap,
        upper[index]!,
        upper[(index + 1) % 3]!,
        rgb[0] * (topTint - hash(index, salt + 2) * 0.05),
        rgb[1] * (topTint - hash(index, salt + 2) * 0.05),
        rgb[2] * (topTint - hash(index, salt + 2) * 0.05),
      );
    }
  } else {
    // The companion crown uses a cheaper two-facet folded cap. Its ridge point
    // lies on one upper edge in plan but is vertically displaced, producing a
    // real asymmetric shoulder rather than a coplanar subdivision trick.
    const edgeT = 0.38 + hash(5, salt) * 0.24;
    const ridge: PlantingPoint = [
      upper[0]![0] + (upper[1]![0] - upper[0]![0]) * edgeT,
      upper[0]![1] + (upper[1]![1] - upper[0]![1]) * edgeT + (hash(6, salt) - 0.42) * 0.065,
      upper[0]![2] + (upper[1]![2] - upper[0]![2]) * edgeT,
    ];
    upwardPlantingTriangle(
      sink,
      upper[0]!,
      ridge,
      upper[2]!,
      rgb[0] * topTint,
      rgb[1] * topTint,
      rgb[2] * topTint,
    );
    upwardPlantingTriangle(
      sink,
      ridge,
      upper[1]!,
      upper[2]!,
      rgb[0] * (topTint - 0.05),
      rgb[1] * (topTint - 0.05),
      rgb[2] * (topTint - 0.05),
    );
  }
}

/**
 * Type-level sparse young planting: two small separated crown volumes,
 * restrained woody vertical structure, and a low embedded basal connector.
 * This deliberately redistributes the same 21 triangles formerly used by the
 * heptagonal single-crown mound. It makes no species or exact-layout claim;
 * the unresolved evidence supports only heterogeneous low planting/young woody
 * structure with exposed mulch gaps at walking scale.
 */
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
  const fract = (value: number): number => value - Math.floor(value);
  const seed = fract(x * 0.317 + z * 0.173);
  const hash = (index: number, salt: number): number => fract((index + 1) * 0.61803398875 + seed * 0.731 + salt * 0.219);
  const point = (along: number, across: number, y: number): PlantingPoint => [
    x + ux * along + vx * across,
    y,
    z + uz * along + vz * across,
  ];
  const crownHeight = Math.max(height * 1.18, 0.24);
  const baseY = groundY - 0.045;

  // Narrow triangular woody stem, open at top/bottom. One bottom vertex is
  // exactly shared with the basal connector, making the brown structure part
  // of the same physical planting component without raising the mulch surface.
  const stemRadius = 0.042 + hash(0, 11) * 0.016;
  const stemAngle = hash(1, 11) * Math.PI * 2;
  const stemBottom: PlantingPoint[] = [];
  const stemTop: PlantingPoint[] = [];
  const stemTopY = groundY + crownHeight * (0.56 + hash(2, 11) * 0.1);
  for (let index = 0; index < 3; index += 1) {
    const angle = stemAngle + (Math.PI * 2 * index) / 3;
    stemBottom.push(point(Math.cos(angle) * stemRadius, Math.sin(angle) * stemRadius, baseY));
    stemTop.push(point(
      length * (hash(3, 12) - 0.5) * 0.05 + Math.cos(angle + 0.18) * stemRadius * 0.68,
      width * (hash(4, 12) - 0.5) * 0.05 + Math.sin(angle + 0.18) * stemRadius * 0.68,
      stemTopY + hash(index, 12) * 0.018,
    ));
  }
  const [woodR, woodG, woodB] = colorRGB(PLANTING_WOOD);
  for (let index = 0; index < 3; index += 1) {
    const next = (index + 1) % 3;
    const a = stemBottom[index]!;
    const b = stemBottom[next]!;
    const ex = b[0] - a[0];
    const ez = b[2] - a[2];
    let nx = ez;
    let nz = -ex;
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl;
    nz /= nl;
    if (nx * ((a[0] + b[0]) * 0.5 - x) + nz * ((a[2] + b[2]) * 0.5 - z) < 0) {
      nx = -nx;
      nz = -nz;
    }
    const tint = 0.78 + hash(index, 13) * 0.18;
    // Each narrow stem side is a single diagonal triangular facet rather than
    // a closed prism face pair. At 3-4 cm radius the missing half is visually
    // negligible, and the saved triangles are reused in the divided crowns.
    const c = stemTop[index]!;
    const d = stemTop[next]!;
    const abx = c[0] - a[0];
    const aby = c[1] - a[1];
    const abz = c[2] - a[2];
    const acx = d[0] - a[0];
    const acy = d[1] - a[1];
    const acz = d[2] - a[2];
    const crossX = aby * acz - abz * acy;
    const crossY = abz * acx - abx * acz;
    const crossZ = abx * acy - aby * acx;
    const flip = crossX * nx + crossY * 0.04 + crossZ * nz < 0;
    pushTri(
      sink,
      a[0], a[1], a[2],
      (flip ? d : c)[0], (flip ? d : c)[1], (flip ? d : c)[2],
      (flip ? c : d)[0], (flip ? c : d)[1], (flip ? c : d)[2],
      nx, 0.04, nz,
      woodR * tint, woodG * tint, woodB * tint,
    );
  }

  const makeCrown = (side: -1 | 1, crownIndex: number): { lower: PlantingPoint[]; upper: PlantingPoint[] } => {
    const centerAlong = side * length * (0.15 + hash(crownIndex, 20) * 0.045);
    const centerAcross = -side * width * (0.035 + hash(crownIndex, 21) * 0.045);
    const radiusAlong = length * (0.18 + hash(crownIndex, 22) * 0.045);
    const radiusAcross = width * (0.27 + hash(crownIndex, 23) * 0.055);
    // The first lower vertex points inward toward the other crown. It is
    // exactly reused by the basal connector, so the two separated crowns are
    // physically one sparse plant component rather than floating fragments.
    const inwardAngle = side < 0 ? 0 : Math.PI;
    const rotation = inwardAngle + (hash(crownIndex, 24) - 0.5) * 0.44;
    const lower: PlantingPoint[] = [];
    const upper: PlantingPoint[] = [];
    const upperShiftAlong = (hash(crownIndex, 25) - 0.5) * length * 0.1;
    const upperShiftAcross = (hash(crownIndex, 26) - 0.5) * width * 0.12;
    for (let index = 0; index < 3; index += 1) {
      const angle = rotation + (Math.PI * 2 * index) / 3 + (hash(index, 27 + crownIndex) - 0.5) * 0.18;
      const radial = 0.84 + hash(index, 30 + crownIndex) * 0.28;
      const along = centerAlong + Math.cos(angle) * radiusAlong * radial;
      const across = centerAcross + Math.sin(angle) * radiusAcross * radial;
      const lowScale = index === 0 ? 0.018 : 0.035 + hash(index, 33 + crownIndex) * 0.045;
      lower.push(point(along, across, groundY + lowScale));

      const upperAngle = angle + 0.22 + (hash(index, 36 + crownIndex) - 0.5) * 0.42;
      const upperRadial = radial * (0.52 + hash(index, 39 + crownIndex) * 0.24);
      const upperAlong = centerAlong + upperShiftAlong + Math.cos(upperAngle) * radiusAlong * upperRadial;
      const upperAcross = centerAcross + upperShiftAcross + Math.sin(upperAngle) * radiusAcross * upperRadial;
      const vertical = crownHeight * (0.68 + hash(index, 42 + crownIndex) * 0.34);
      upper.push(point(upperAlong, upperAcross, groundY + vertical));
    }
    return { lower, upper };
  };

  const crownA = makeCrown(-1, 0);
  const crownB = makeCrown(1, 1);
  const [r, g, b] = colorRGB(hex);
  const [oliveR, oliveG, oliveB] = colorRGB(PLANTING_OLIVE);
  pushSeparatedCrownFrustum(sink, crownA.lower, crownA.upper, [r, g, b], hash, 50, 3);
  pushSeparatedCrownFrustum(sink, crownB.lower, crownB.upper, [oliveR, oliveG, oliveB], hash, 60, 2);

  // A single narrow basal foliage/branching triangle connects the separated
  // crowns and the woody stem below the mulch surface. Its small area
  // preserves open soil; it is not a continuous bed-covering skirt.
  upwardPlantingTriangle(
    sink,
    stemBottom[0]!,
    crownA.lower[0]!,
    crownB.lower[0]!,
    oliveR * 0.82,
    oliveG * 0.82,
    oliveB * 0.82,
  );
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

  // Sparse low planting masses inside the already-authored bed. Their spacing
  // is only a walking-scale inference, not a bed-by-bed planting-layout claim;
  // they are grounded below the mulch surface rather than floating props.
  // Separated crown/shoulder volumes and restrained woody structure avoid both
  // single-apex pyramid masses and noisy per-leaf geometry.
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

/**
 * Terrain-following planted margins in the narrow court-edge wedge left
 * outside positive mineral coverage. The exact pieces come from the shared
 * terrace model after mineral/building subtraction; soil cannot overlap the
 * walking court. Sparse clipped masses are grounded into that soil, while
 * narrow inset brick ribbons make the outer boundary read as an intentional
 * planted margin rather than an unowned grass wedge.
 */
function pushTerracePlantingMargins(
  sink: GeometrySink,
  terrain: TerrainSampler | undefined,
  model: CommerceTerraceModel,
): { pieces: number; shrubs: number; edgingSegments: number } {
  const soilLift = 0.052;
  let pieces = 0;
  let edgingSegments = 0;
  let shrubs = 0;
  const ux = 0.923;
  const uz = 0.383;

  for (const margin of model.plantedMargins) {
    const edgeUse = new Map<string, number>();
    const edgeKey = (a: Vec2, b: Vec2): string => {
      const one = `${a[0].toFixed(5)},${a[1].toFixed(5)}`;
      const two = `${b[0].toFixed(5)},${b[1].toFixed(5)}`;
      return one < two ? `${one}|${two}` : `${two}|${one}`;
    };
    for (const piece of margin.pieces) {
      for (let edgeIndex = 0; edgeIndex < piece.length; edgeIndex += 1) {
        const key = edgeKey(piece[edgeIndex]!, piece[(edgeIndex + 1) % piece.length]!);
        edgeUse.set(key, (edgeUse.get(key) ?? 0) + 1);
      }
    }
    for (const piece of margin.pieces) {
      pushDrapedPolygon(sink, piece, soilLift, SOIL, terrain, 0.9, false);
      pieces += 1;
      const area = Math.abs(signedPolygonArea(piece));
      if (area < 0.05) continue;
      const cx = piece.reduce((sum, point) => sum + point[0], 0) / piece.length;
      const cz = piece.reduce((sum, point) => sum + point[1], 0) / piece.length;
      for (let edgeIndex = 0; edgeIndex < piece.length; edgeIndex += 1) {
        const a = piece[edgeIndex]!;
        const b = piece[(edgeIndex + 1) % piece.length]!;
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (length < 0.12) continue;
        if ((edgeUse.get(edgeKey(a, b)) ?? 0) > 1) continue;
        const tx = (b[0] - a[0]) / length;
        const tz = (b[1] - a[1]) / length;
        let ix = -tz;
        let iz = tx;
        const midX = (a[0] + b[0]) * 0.5;
        const midZ = (a[1] + b[1]) * 0.5;
        if ((cx - midX) * ix + (cz - midZ) * iz < 0) {
          ix = -ix;
          iz = -iz;
        }
        const shrink = Math.min(0.035, length * 0.18);
        const inset = 0.045;
        const width = Math.min(0.115, Math.max(0.055, area * 0.02));
        const ax = a[0] + tx * shrink;
        const az = a[1] + tz * shrink;
        const bx = b[0] - tx * shrink;
        const bz = b[1] - tz * shrink;
        pushDrapedQuad(sink, [
          [ax + ix * inset, az + iz * inset],
          [bx + ix * inset, bz + iz * inset],
          [bx + ix * (inset + width), bz + iz * (inset + width)],
          [ax + ix * (inset + width), az + iz * (inset + width)],
        ], soilLift + 0.018, BRICK_DARK, terrain, 0.88, false);
        edgingSegments += 1;
      }
    }

    // Deterministic walking-scale planting anchors. They are selected only
    // where the exact subtracted ownership is deep enough to contain a low
    // clustered mass; greedy minimum separation prevents dense cartoon bedding
    // while preserving exposed mulch/soil gaps.
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const piece of margin.pieces) {
      for (const [x, z] of piece) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minZ = Math.min(minZ, z);
        maxZ = Math.max(maxZ, z);
      }
    }
    const candidates: { x: number; z: number; depth: number }[] = [];
    for (let z = minZ + 0.18; z <= maxZ - 0.18 + 1e-9; z += 0.32) {
      for (let x = minX + 0.18; x <= maxX - 0.18 + 1e-9; x += 0.32) {
        let bestDepth = 0;
        let inside = false;
        for (const piece of margin.pieces) {
          if (!pointInPolygon(x, z, piece)) continue;
          inside = true;
          bestDepth = Math.max(bestDepth, distanceToRingBoundary(x, z, piece));
        }
        if (inside && bestDepth >= 0.38) candidates.push({ x, z, depth: bestDepth });
      }
    }
    candidates.sort((a, b) => (b.depth - a.depth) || (a.x - b.x) || (a.z - b.z));
    const anchors: Vec2[] = [];
    for (const candidate of candidates) {
      if (anchors.some(([ax, az]) => Math.hypot(ax - candidate.x, az - candidate.z) < 0.9)) continue;
      anchors.push([candidate.x, candidate.z]);
      if (anchors.length >= 5) break;
    }
    for (const [index, [x, z]] of anchors.entries()) {
      const groundY = terrainHeight(terrain, x, z) + soilLift;
      const turn = (index % 2 === 0 ? -1 : 1) * (0.24 + index * 0.09);
      const turnCos = Math.cos(turn);
      const turnSin = Math.sin(turn);
      const sux = ux * turnCos - uz * turnSin;
      const suz = ux * turnSin + uz * turnCos;
      const shrubLength = 0.64 + (index % 3) * 0.1;
      const shrubWidth = 0.42 + (index % 2) * 0.07;
      const height = 0.18 + (index % 3) * 0.04;
      pushShrubMound(sink, x, z, sux, suz, shrubLength, shrubWidth, groundY, height, index % 3 === 1 ? PLANTING_LIGHT : PLANTING_GREEN);
      shrubs += 1;
    }
  }
  return { pieces, shrubs, edgingSegments };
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
  // Cobb's long courtyard elevation is now closed physically by the canonical
  // court surface ownership graph: the measured-facade contact band carries
  // the shared-node mineral surface exactly to the wall face, so the prior
  // row of independent overlapping terrace-threshold sheets is removed.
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
  // The shared deterministic terrace model is the single source of truth for
  // plate ownership/elevations, material regions, vertical-edge ownership,
  // and planted beds. Its datum is seeded from the raw ungraded terrain
  // lattice so terrain grading can consume the same model without a circular
  // height dependency.
  const rawHeightAt = (x: number, z: number): number =>
    world.terrain ? sampleRawTerrainHeight(world.terrain, x, z) : 0;
  const terraceModel = createCommerceTerraceModel(world, rawHeightAt);
  const courtyardSurface = pushCourtyardPavers(solid, world, terrain, terraceModel);
  const walk = pushAccessibleTerraceWalk(solid, terrain, terraceModel.contactBands);

  // In-court planting ownership is the raised evidence-shaped planter-bed
  // construction tied to the terrace datum. The west walk bed remains the
  // legacy ground-plane mulched room outside the court terrace footprint.
  let courtBeds = 0;
  for (const bed of terraceModel.plantedBeds) {
    const intersectsCourt = terraceModel.mineralPieces.length > 0
      && bed.polygon.some(([x, z]) => pointInsideAny(x, z, COMMERCE_COURTYARD_MASKS) || pointInsideAny(x, z, terraceModel.contactBands));
    if (!intersectsCourt) continue;
    pushTerracePlanterBed(solid, bed.polygon, terraceModel.datum);
    courtBeds += 1;
  }
  const plantedMargins = pushTerracePlantingMargins(solid, terrain, terraceModel);
  const westShrubs = pushPlantingRoom(solid, terrain, 4, 345.7, 1, 0.15, 4.4, 1.55, 0);

  const cobbThreshold = cobb ? decorateCobbThreshold(cobb, solid, glazing, terrain) : false;
  const atrium = shumway ? decorateShumwayCourtyardAtrium(shumway, solid, glazing, terrain) : { edges: 0, threshold: false };

  // Keep this emitter strictly after all pre-existing Commerce public-realm
  // geometry. Besides being the physically exposed outermost rail layer, that
  // append-only ordering lets the focused zero-slop scan prove every baseline
  // non-rail solid triangle remains byte-identical before the rail suffix.
  const measuredStairRails = pushMeasuredCommerceStairRails(solid, world, terrain);
  const measuredStairRailTriangles = measuredStairRails.reduce((sum, scan) => sum + scan.triangles, 0);

  const heights = COMMERCE_ACCESSIBLE_ROUTE_CHAIN.map((point) => terrainHeight(terrain, point[0], point[1]));
  const lowest = Math.min(...heights);
  const highest = Math.max(...heights);

  return {
    courtyardSurfaceTriangles: courtyardSurface.supportTriangles,
    courtyardArrisEdges: courtyardSurface.arrisEdges,
    courtyardCopingSegments: courtyardSurface.copingSegments,
    courtyardRetainingWallHeightMax: courtyardSurface.retainingWallHeightMax,
    courtyardTerraceDatum: terraceModel.datum,
    courtyardMaxWalkableSurfaceGradient: courtyardSurface.maxWalkableSurfaceGradient,
    walkwaySegments: walk.segments,
    terraceEdgeSegments: walk.edgeSegments,
    terraceLevelCount: 1,
    gardenRoomCount: courtBeds + terraceModel.plantedMargins.length + 1,
    // Terrace-bed and facade-margin additions are clustered low/young type-level
    // planting masses, not discrete inferred shrub specimens; keep the existing inferred-shrub
    // provenance counter limited to the legacy west planting-room metadata.
    shrubCount: westShrubs,
    shumwayAtriumEdges: atrium.edges,
    courtyardThresholds: (cobbThreshold ? 1 : 0) + (atrium.threshold ? 1 : 0),
    routeLengthMeters: Number(polylineLength(COMMERCE_ACCESSIBLE_ROUTE_CHAIN).toFixed(2)),
    routeElevationDropMeters: Number((highest - lowest).toFixed(2)),
    measuredStairRailTriangles,
    measuredStairRails,
  };
}

export function commerceAccessibleRouteLengthMeters(): number {
  return polylineLength(COMMERCE_ACCESSIBLE_ROUTE_CHAIN);
}
