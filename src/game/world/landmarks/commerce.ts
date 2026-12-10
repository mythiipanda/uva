import type * as THREE from "three";
import type { Vec2, WorldBuilding, WorldSnapshot } from "@/types/world";
import { BRICK, BRICK_DARK, COLUMN_WHITE, CONCRETE, STONE, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { colorRGB, createSink, pushQuad, pushTri } from "../../render/merge";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import { MEASURED_BUILDING_HEIGHT_BY_ID } from "../measured-building-evidence";
import { pushOrientedBox, pushPrism } from "./classical";
import { buildCommercePublicRealm } from "./commerce-public-realm";
import {
  facadeEdges,
  facadePoint,
  finishFabricLandmark,
  nearestEdge,
  projectAlong,
  pushCorniceBand,
  pushFacadeBox,
  pushGlassGrid,
  pushOrientedPedimentFace,
  pushOrientedSteps,
  pushPanel,
  type FacadeEdge,
} from "./fabric";

export const COMMERCE_PRECINCT_BUILDING_IDS = {
  rouss: "w44528563",
  robertson: "w341343965",
  cobb: "w1290085119",
  shumway: "w1290085120",
} as const;

const COMMERCE_EVIDENCE_SOURCES = [
  "https://www.ramsa.com/expertise/project/mcintire-school-commerce",
  "https://www.glaveandholmes.com/projects/mcintire-school-of-commerce",
  "https://www.hartmancox.com/mcintire-school-of-commerce",
  "https://news.virginia.edu/content/mcintire-school-commerce-expansion-involves-blending-old-and-new",
  "https://experience.mcintire.virginia.edu/news/peek-into-mcintires-exciting-expansion/",
  "https://uvamagazine.org/photos/blue_ridge_courtyard",
  "https://commons.wikimedia.org/wiki/File:RoussHall_03.jpg",
  "https://www.openstreetmap.org/way/19779353",
  "https://www.openstreetmap.org/way/273581525",
  "https://www.usgs.gov/programs/national-geospatial-program",
] as const;

type Sink = ReturnType<typeof createSink>;

/**
 * Desaturated interior glass used by this landmark overlay. The shared window
 * material supplies reflections; the vertex color must still read as a deep
 * recessed interior rather than a cyan sticker at walking scale.
 */
const COMMERCE_GLASS = 0x18272c;
const COMMERCE_GLASS_LIT = 0x243a40;
const OPENING_SHADOW = 0x241c18;
const MASKED_OPENING_BACKING_OUT = 0.215;
// Conflict veneers use the same masonry color as the underlying shell so the
// masking band reads as continuous brick rather than a flat applied sticker.
const CONFLICT_MASK_BRICK = BRICK;
const PRECAST_PALE = 0xcfc6b5;

// Synchronous construction-time census of Commerce-local ordinary-shell
// conflict masks. Reset for each landmark build; geometry construction is
// synchronous, so no cross-build interleaving is possible.
let ordinaryShellConflictMaskCount = 0;

interface CommerceStairConstructionTally {
  flights: number;
  treads: number;
  risers: number;
  sideCheekPlanes: number;
  bottomLandings: number;
  intermediateLandings: number;
  maximumRiserMeters: number;
  minimumTreadDepthMeters: number;
}

function emptyCommerceStairConstructionTally(): CommerceStairConstructionTally {
  return {
    flights: 0,
    treads: 0,
    risers: 0,
    sideCheekPlanes: 0,
    bottomLandings: 0,
    intermediateLandings: 0,
    maximumRiserMeters: 0,
    minimumTreadDepthMeters: Infinity,
  };
}

// Synchronous construction-time stair census. Like the conflict-mask census,
// it is reset for each landmark build and cannot interleave because geometry
// construction is synchronous.
let commerceStairConstructionTally = emptyCommerceStairConstructionTally();

interface CommerceArchEmitter {
  kind: "fan" | "ring";
  edgeIndex: number;
  x: number;
  z: number;
  segments: number;
  radius: number;
}

// Synchronous arch-emitter census used by the construction machine scan. It
// records actual emitters rather than inferring opening type from metadata.
let commerceArchEmitters: CommerceArchEmitter[] = [];

function recordArchEmitter(kind: "fan" | "ring", edge: FacadeEdge, along: number, radius: number, segments: number): void {
  const [x, z] = facadePoint(edge, along, 0);
  commerceArchEmitters.push({ kind, edgeIndex: edge.index, x, z, segments, radius });
}

function pointInFootprint(footprint: readonly Vec2[], x: number, z: number): boolean {
  let inside = false;
  for (let index = 0, previous = footprint.length - 1; index < footprint.length; previous = index, index += 1) {
    const [xi, zi] = footprint[index]!;
    const [xj, zj] = footprint[previous]!;
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function distanceToFootprintBoundary(footprint: readonly Vec2[], x: number, z: number): number {
  let best = Infinity;
  for (let index = 0, previous = footprint.length - 1; index < footprint.length; previous = index, index += 1) {
    const [ax, az] = footprint[previous]!;
    const [bx, bz] = footprint[index]!;
    const dx = bx - ax;
    const dz = bz - az;
    const lengthSquared = dx * dx + dz * dz;
    const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lengthSquared));
    best = Math.min(best, Math.hypot(x - (ax + dx * t), z - (az + dz * t)));
  }
  return best;
}

function archEmitterCountsFor(building: WorldBuilding | undefined): { fan: number; ring: number } {
  if (!building) return { fan: 0, ring: 0 };
  const belongs = (emitter: CommerceArchEmitter) => pointInFootprint(building.footprint, emitter.x, emitter.z)
    || distanceToFootprintBoundary(building.footprint, emitter.x, emitter.z) <= 0.2;
  return {
    fan: commerceArchEmitters.filter((emitter) => emitter.kind === "fan" && belongs(emitter)).length,
    ring: commerceArchEmitters.filter((emitter) => emitter.kind === "ring" && belongs(emitter)).length,
  };
}

function pushFacadeVerticalReveal(
  sink: Sink,
  edge: FacadeEdge,
  along: number,
  y0: number,
  y1: number,
  innerOutward: number,
  outerOutward: number,
  hex: number,
  normalSign: -1 | 1,
): void {
  const [x0, z0] = facadePoint(edge, along, innerOutward);
  const [x1, z1] = facadePoint(edge, along, outerOutward);
  const [r, g, b] = colorRGB(hex);
  pushQuad(
    sink,
    x0, y0, z0,
    x1, y0, z1,
    x1, y1, z1,
    x0, y1, z0,
    edge.tx * normalSign, 0, edge.tz * normalSign,
    r * 0.78, g * 0.78, b * 0.78,
  );
}

function pushFacadeHorizontalReveal(
  sink: Sink,
  edge: FacadeEdge,
  along: number,
  width: number,
  y: number,
  innerOutward: number,
  outerOutward: number,
  hex: number,
  upward: boolean,
  tint = 1,
): void {
  const [ax, az] = facadePoint(edge, along - width / 2, innerOutward);
  const [bx, bz] = facadePoint(edge, along + width / 2, innerOutward);
  const [cx, cz] = facadePoint(edge, along + width / 2, outerOutward);
  const [dx, dz] = facadePoint(edge, along - width / 2, outerOutward);
  const [r, g, b] = colorRGB(hex);
  pushQuad(
    sink,
    ax, y, az,
    bx, y, bz,
    cx, y, cz,
    dx, y, dz,
    0, upward ? 1 : -1, 0,
    r * tint, g * tint, b * tint,
  );
}

/**
 * Commerce-local masonry conflict mask. The ordinary collision-safe shell is
 * owned elsewhere and cannot be suppressed here, so prioritized composed bays
 * first receive a shallow brick-colored veneer plane just beyond ordinary
 * applied trim. This is deliberately opening/row-sized rather than a full fake
 * brick skin; correct layered openings are then rebuilt proud of the veneer.
 */
function pushMasonryRowMask(
  solid: Sink,
  edge: FacadeEdge,
  along: number,
  width: number,
  centerY: number,
  height: number,
  hex = CONFLICT_MASK_BRICK,
): void {
  const wallOut = 0.028;
  const faceOut = 0.2;
  const y0 = centerY - height / 2;
  const y1 = centerY + height / 2;
  pushPanel(solid, edge, along, centerY, width, height, faceOut, hex, 0.94);
  for (const side of [-1, 1]) {
    pushFacadeVerticalReveal(solid, edge, along + side * width / 2, y0, y1, wallOut, faceOut, BRICK_DARK, side as -1 | 1);
  }
  pushFacadeHorizontalReveal(solid, edge, along, width, y0, wallOut, faceOut, BRICK_DARK, true, 0.78);
  pushFacadeHorizontalReveal(solid, edge, along, width, y1, wallOut, faceOut, BRICK_DARK, false, 0.82);
  ordinaryShellConflictMaskCount += 1;
}

/** Facade-attached shallow box which omits the wall-facing rear surface. */
function pushAttachedReliefBox(
  solid: Sink,
  edge: FacadeEdge,
  along: number,
  outward: number,
  width: number,
  depth: number,
  y0: number,
  y1: number,
  hex: number,
): void {
  const faceOut = outward + depth;
  const centerY = (y0 + y1) / 2;
  // Visible front, two side returns, and a top return only: no rear wall-facing
  // plane and no hidden underside. This keeps small dentils/relief attached to
  // the substrate instead of emitting complete floating boxes.
  pushPanel(solid, edge, along, centerY, width, y1 - y0, faceOut, hex, 0.98);
  for (const side of [-1, 1]) {
    pushFacadeVerticalReveal(solid, edge, along + side * width / 2, y0, y1, outward, faceOut, hex, side as -1 | 1);
  }
  pushFacadeHorizontalReveal(solid, edge, along, width, y1, outward, faceOut, hex, false, 0.96);
}

/** Restrained twelve-sided tapered classical column owned locally by Commerce. */
function pushCommerceColumn(
  solid: Sink,
  x: number,
  z: number,
  y0: number,
  y1: number,
  radius: number,
  hex: number,
): void {
  const shaftY0 = y0 + 0.18;
  const shaftY1 = y1 - 0.2;
  pushPrism(solid, x, z, radius * 1.34, radius * 1.28, y0, y0 + 0.075, 6, hex, false, true);
  pushPrism(solid, x, z, radius * 1.18, radius * 1.08, y0 + 0.07, shaftY0, 6, hex, false, true);
  pushPrism(solid, x, z, radius, radius * 0.86, shaftY0, shaftY1, 6, hex, false, true);
  pushPrism(solid, x, z, radius * 0.92, radius * 1.08, shaftY1, y1 - 0.07, 6, hex, false, true);
  pushPrism(solid, x, z, radius * 1.18, radius * 1.3, y1 - 0.075, y1, 6, hex, false, true);
}

function pushFacadeFreeTri(
  sink: Sink,
  edge: FacadeEdge,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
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
  const flip = crossX * edge.nx + crossY * 0 + crossZ * edge.nz < 0;
  const [r, g, bl] = colorRGB(hex);
  if (flip) pushTri(sink, a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2], edge.nx, 0, edge.nz, r * tint, g * tint, bl * tint);
  else pushTri(sink, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], edge.nx, 0, edge.nz, r * tint, g * tint, bl * tint);
}

function pushFreeQuadFacing(
  sink: Sink,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
  d: readonly [number, number, number],
  nx: number,
  ny: number,
  nz: number,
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
  const flip = crossX * nx + crossY * ny + crossZ * nz < 0;
  const [r, g, bl] = colorRGB(hex);
  if (flip) {
    pushQuad(sink, a[0], a[1], a[2], d[0], d[1], d[2], c[0], c[1], c[2], b[0], b[1], b[2], nx, ny, nz, r * tint, g * tint, bl * tint);
  } else {
    pushQuad(sink, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2], nx, ny, nz, r * tint, g * tint, bl * tint);
  }
}

function pushArchIntradosReturn(
  sink: Sink,
  edge: FacadeEdge,
  along: number,
  springY: number,
  radius: number,
  innerOutward: number,
  outerOutward: number,
  hex: number,
  segments: number,
): void {
  const point = (angle: number, outward: number): readonly [number, number, number] => {
    const [x, z] = facadePoint(edge, along + Math.cos(angle) * radius, outward);
    return [x, springY + Math.sin(angle) * radius, z];
  };
  // The curved underside is a real depth return from the dark recessed backing
  // to the proud masonry ring. Four large segments are enough for walking-scale
  // curvature while keeping the repeated court order inside the replacement
  // triangle budget.
  for (let segment = 0; segment < segments; segment += 1) {
    const a0 = (segment / segments) * Math.PI;
    const a1 = ((segment + 1) / segments) * Math.PI;
    pushFreeQuadFacing(
      sink,
      point(a0, innerOutward),
      point(a1, innerOutward),
      point(a1, outerOutward),
      point(a0, outerOutward),
      edge.nx * 0.28,
      -0.96,
      edge.nz * 0.28,
      hex,
      0.68,
    );
  }
}

function pushArchFan(
  sink: Sink,
  edge: FacadeEdge,
  along: number,
  springY: number,
  radius: number,
  outward: number,
  hex: number,
  segments: number,
  tint = 1,
): void {
  recordArchEmitter("fan", edge, along, radius, segments);
  const [cx, cz] = facadePoint(edge, along, outward);
  for (let segment = 0; segment < segments; segment += 1) {
    const a0 = (segment / segments) * Math.PI;
    const a1 = ((segment + 1) / segments) * Math.PI;
    const p0x = cx + edge.tx * Math.cos(a0) * radius;
    const p0z = cz + edge.tz * Math.cos(a0) * radius;
    const p1x = cx + edge.tx * Math.cos(a1) * radius;
    const p1z = cz + edge.tz * Math.cos(a1) * radius;
    pushFacadeFreeTri(
      sink,
      edge,
      [cx, springY, cz],
      [p0x, springY + Math.sin(a0) * radius, p0z],
      [p1x, springY + Math.sin(a1) * radius, p1z],
      hex,
      tint,
    );
  }
}

function pushArchRing(
  sink: Sink,
  edge: FacadeEdge,
  along: number,
  springY: number,
  innerRadius: number,
  outerRadius: number,
  outward: number,
  hex: number,
  segments: number,
): void {
  recordArchEmitter("ring", edge, along, outerRadius, segments);
  const [cx, cz] = facadePoint(edge, along, outward);
  const [r, g, b] = colorRGB(hex);
  for (let segment = 0; segment < segments; segment += 1) {
    const a0 = (segment / segments) * Math.PI;
    const a1 = ((segment + 1) / segments) * Math.PI;
    const point = (angle: number, radius: number): readonly [number, number, number] => [
      cx + edge.tx * Math.cos(angle) * radius,
      springY + Math.sin(angle) * radius,
      cz + edge.tz * Math.cos(angle) * radius,
    ];
    const p0 = point(a0, innerRadius);
    const p1 = point(a1, innerRadius);
    const p2 = point(a1, outerRadius);
    const p3 = point(a0, outerRadius);
    pushQuad(
      sink,
      p0[0], p0[1], p0[2],
      p1[0], p1[1], p1[2],
      p2[0], p2[1], p2[2],
      p3[0], p3[1], p3[2],
      edge.nx, 0, edge.nz,
      r, g, b,
    );
  }
}

/** Sloped pediment-edge strips and shallow end returns, restrained classical inference. */
function pushRakingCornice(
  solid: Sink,
  edge: FacadeEdge,
  along: number,
  width: number,
  baseY: number,
  apexY: number,
  outward: number,
  hex: number,
): void {
  const strip = 0.18;
  const projection = 0.09;
  const [r, g, b] = colorRGB(hex);
  for (const side of [-1, 1]) {
    const eaveAlong = along + side * width / 2;
    const [ex, ez] = facadePoint(edge, eaveAlong, outward + projection);
    const [ax, az] = facadePoint(edge, along, outward + projection);
    const eave: readonly [number, number, number] = [ex, baseY, ez];
    const apex: readonly [number, number, number] = [ax, apexY, az];
    const eaveInner: readonly [number, number, number] = [ex, baseY + strip, ez];
    const apexInner: readonly [number, number, number] = [ax, apexY - strip * 0.72, az];
    pushQuad(solid, eave[0], eave[1], eave[2], apex[0], apex[1], apex[2], apexInner[0], apexInner[1], apexInner[2], eaveInner[0], eaveInner[1], eaveInner[2], edge.nx, 0, edge.nz, r, g, b);
    // Short vertical end return keeps the strip from reading as a floating line.
    pushPanel(solid, edge, eaveAlong, baseY + strip * 0.35, 0.12, strip * 1.3, outward + projection + 0.01, hex, 0.92);
  }
  pushPanel(solid, edge, along, baseY - 0.055, width + 0.32, 0.15, outward + projection, hex, 0.98);
}

function nearestLongEdge(edges: readonly FacadeEdge[], x: number, z: number, minimumLength = 5): FacadeEdge | undefined {
  return nearestEdge(edges.filter((edge) => edge.length >= minimumLength), x, z);
}

interface ContinuousOrderEdgePlan {
  edge: FacadeEdge;
  centerAlongChain: number;
  bayAlongs: number[];
}

/**
 * Deterministic bay grid shared by collinear measured-footprint fragments.
 * The anchor is the longest fragment center, so bay phase remains stable when
 * the OSM wall is articulated by short measured jogs instead of restarting a
 * new applied strip at every fragment.
 */
function continuousOrderPlan(chainInput: readonly FacadeEdge[], pitch: number, centerMargin: number): ContinuousOrderEdgePlan[] {
  if (chainInput.length === 0) return [];
  const primary = [...chainInput].sort((a, b) => b.length - a.length)[0]!;
  const projection = (edge: FacadeEdge): number => (edge.x - primary.x) * primary.tx + (edge.z - primary.z) * primary.tz;
  const chain = [...chainInput].sort((a, b) => projection(a) - projection(b));
  const centers = chain.map((edge) => projection(edge));
  const minS = Math.min(...chain.map((edge, index) => centers[index]! - edge.length / 2));
  const maxS = Math.max(...chain.map((edge, index) => centers[index]! + edge.length / 2));
  const firstBay = Math.ceil((minS + pitch * 0.5) / pitch) * pitch;
  return chain.map((edge, index) => {
    const centerS = centers[index]!;
    const direction = edge.tx * primary.tx + edge.tz * primary.tz >= 0 ? 1 : -1;
    const half = edge.length / 2 - centerMargin;
    const bayAlongs: number[] = [];
    for (let s = firstBay; s <= maxS + 0.001; s += pitch) {
      const local = s - centerS;
      if (Math.abs(local) <= half) bayAlongs.push(Number((local * direction).toFixed(4)));
    }
    if (bayAlongs.length === 0) bayAlongs.push(0);
    bayAlongs.sort((a, b) => a - b);
    return { edge, centerAlongChain: Number(centerS.toFixed(4)), bayAlongs };
  });
}

function continuousPilasterAlongs(edge: FacadeEdge, bayAlongs: readonly number[], pitch: number): number[] {
  const sorted = [...bayAlongs].sort((a, b) => a - b);
  const candidates: number[] = [];
  if (sorted.length > 0) {
    candidates.push(sorted[0]! - pitch / 2);
    for (let index = 1; index < sorted.length; index += 1) candidates.push((sorted[index - 1]! + sorted[index]!) / 2);
    candidates.push(sorted[sorted.length - 1]! + pitch / 2);
  }
  const limit = edge.length / 2 - 0.34;
  return candidates
    .filter((along) => Math.abs(along) <= limit)
    .map((along) => Number(along.toFixed(4)))
    .filter((along, index, all) => index === 0 || Math.abs(along - all[index - 1]!) > 0.28);
}

function groupCollinearFacadeEdges(selected: readonly FacadeEdge[]): FacadeEdge[][] {
  const groups: FacadeEdge[][] = [];
  for (const edge of selected) {
    let group = groups.find((candidates) => {
      const first = candidates[0]!;
      return edge.tx * first.tx + edge.tz * first.tz > 0.995 && edge.nx * first.nx + edge.nz * first.nz > 0.995;
    });
    if (!group) {
      group = [];
      groups.push(group);
    }
    group.push(edge);
  }
  return groups;
}

function baseYFor(building: WorldBuilding, terrain?: TerrainSampler): number {
  return terrain ? measureTerrainPad(terrain, building.footprint).base : 0;
}

function wallHeightFor(building: WorldBuilding): number {
  return MEASURED_BUILDING_HEIGHT_BY_ID.get(building.id)?.heightMeters ?? building.height;
}

function edgeGradeY(edge: FacadeEdge, fallbackY: number, terrain?: TerrainSampler, along = 0, outward = 0.65): number {
  if (!terrain) return fallbackY;
  const [x, z] = facadePoint(edge, along, outward);
  return terrain.sampleHeight(x, z);
}

/**
 * Draw a facade-aligned ground-contact box whose flat bottom is low enough to
 * meet the least favorable sampled corner. Slope therefore buries part of the
 * masonry instead of leaving a visible daylight gap beneath a terrace or
 * stair support. The horizontal envelope is unchanged.
 */
function pushTerrainGroundedFacadeBox(
  solid: Sink,
  edge: FacadeEdge,
  along: number,
  outward: number,
  width: number,
  depth: number,
  topY: number,
  hex: number,
  terrain: TerrainSampler | undefined,
  fallbackBottomY: number,
): void {
  let bottomY = fallbackBottomY;
  if (terrain) {
    const samples: number[] = [];
    for (const side of [-1, 1]) {
      for (const outwardFraction of [0.08, 0.92]) {
        const [x, z] = facadePoint(edge, along + side * width * 0.44, outward + depth * outwardFraction);
        samples.push(terrain.sampleHeight(x, z));
      }
    }
    const [centerX, centerZ] = facadePoint(edge, along, outward + depth * 0.5);
    samples.push(terrain.sampleHeight(centerX, centerZ));
    bottomY = Math.min(Math.min(...samples) - 0.16, topY - 0.08);
  }
  pushFacadeBox(solid, edge, along, outward, width, depth, bottomY, topY, hex);
}

function proudEdge(edge: FacadeEdge, outward: number): FacadeEdge {
  return { ...edge, x: edge.x + edge.nx * outward, z: edge.z + edge.nz * outward };
}

/**
 * Walking-scale sash opening used only by this precinct overlay. The base
 * massing cannot be cut without consuming the collision footprint, so the
 * glass remains in the wall plane while jambs, heads, sills, and muntins are
 * given real projection. That layered construction reads as a recessed masonry
 * opening at close range instead of a coplanar pasted rectangle.
 */
function pushSashWindow(
  solid: Sink,
  glazing: Sink,
  edge: FacadeEdge,
  along: number,
  centerY: number,
  width: number,
  height: number,
  trimHex: number,
  glassHex: number,
): void {
  const y0 = centerY - height / 2;
  const y1 = centerY + height / 2;
  const wallOut = 0.024;
  const glassOut = 0.24;
  const trimOut = 0.31;

  // Shallow masonry returns make the aperture read as a recessed hole in the
  // wall even though the collision-safe ordinary mass is not cut. The opaque
  // dark glazing already carries the interior shadow color, so no duplicative
  // hidden backing rectangle is emitted behind it.
  for (const side of [-1, 1]) {
    pushFacadeVerticalReveal(solid, edge, along + side * width / 2, y0, y1, wallOut, trimOut, BRICK_DARK, side as -1 | 1);
  }
  pushFacadeHorizontalReveal(solid, edge, along, width, y0, wallOut, trimOut, BRICK_DARK, true, 0.72);
  pushFacadeHorizontalReveal(solid, edge, along, width, y1, wallOut, trimOut, BRICK_DARK, false, 0.72);

  pushPanel(glazing, edge, along, centerY, width, height, glassOut, glassHex, 0.84);

  // Narrow pale casing, a projected sill cap, and a restrained lintel. These
  // are thin constructional surfaces rather than high-cost solid blocks.
  for (const side of [-1, 1]) {
    pushPanel(solid, edge, along + side * (width / 2 + 0.052), centerY, 0.108, height + 0.12, trimOut, trimHex, 0.96);
  }
  pushPanel(solid, edge, along, y1 + 0.052, width + 0.26, 0.13, trimOut + 0.004, trimHex, 0.98);
  pushPanel(solid, edge, along, y0 - 0.072, width + 0.34, 0.15, trimOut + 0.006, trimHex, 1.0);
  pushFacadeHorizontalReveal(solid, edge, along, width + 0.34, y0 - 0.018, 0.032, 0.22, trimHex, true, 0.96);
  pushFacadeHorizontalReveal(solid, edge, along, width + 0.25, y1 + 0.118, 0.03, 0.17, trimHex, false, 0.9);

  // Fine sash hierarchy: two narrow vertical muntins divide the lights into
  // thirds, with a stronger meeting rail and two secondary horizontal bars.
  for (const fraction of [-1 / 6, 1 / 6]) {
    pushPanel(solid, edge, along + width * fraction, centerY, 0.027, height, trimOut + 0.018, trimHex, 0.92);
  }
  pushPanel(solid, edge, along, centerY, width, 0.052, trimOut + 0.02, trimHex, 0.96);
  for (const fraction of [-0.27, 0.27]) {
    pushPanel(solid, edge, along, centerY + height * fraction, width, 0.029, trimOut + 0.018, trimHex, 0.92);
  }
}

function pushSubdividedPortalGlazing(
  solid: Sink,
  glazing: Sink,
  edge: FacadeEdge,
  along: number,
  baseY: number,
  width: number,
  height: number,
  columns: number,
  transomFraction: number,
  outward: number,
  frameHex: number,
  glassHex: number,
): { paneCount: number; verticalDivisions: number; horizontalDivisions: number } {
  // Separate pane quads are deliberate: the entrance must not contain one
  // uninterrupted dark sheet behind applied muntins. Equal vertical lights are
  // bounded inference; the horizontal break represents the transom line visible
  // in the qualitative RAMSA/Hartman Cox entrance evidence.
  const insetAlong = 0.038;
  const insetY = 0.03;
  const splitY = baseY + height * transomFraction;
  const rowSpecs = [
    { y0: baseY, y1: splitY },
    { y0: splitY, y1: baseY + height },
  ];
  let paneCount = 0;
  for (let column = 0; column < columns; column += 1) {
    const left = along - width / 2 + (width / columns) * column;
    const right = along - width / 2 + (width / columns) * (column + 1);
    const paneWidth = Math.max(0.08, right - left - insetAlong * 2);
    const paneAlong = (left + right) / 2;
    for (const row of rowSpecs) {
      const paneHeight = Math.max(0.08, row.y1 - row.y0 - insetY * 2);
      pushPanel(glazing, edge, paneAlong, (row.y0 + row.y1) / 2, paneWidth, paneHeight, outward, glassHex, 0.84);
      paneCount += 1;
    }
  }

  // physical inner mullion/transom hierarchy, proud of the individual panes
  for (let column = 1; column < columns; column += 1) {
    const mullionAlong = along - width / 2 + (width / columns) * column;
    const isCenterMeetingStile = Math.abs(column - columns / 2) < 0.01;
    pushPanel(solid, edge, mullionAlong, baseY + height / 2, isCenterMeetingStile ? 0.105 : 0.072, height, outward + 0.045, frameHex, 0.98);
  }
  pushPanel(solid, edge, along, splitY, width, 0.095, outward + 0.047, frameHex, 0.98);
  pushPanel(solid, edge, along, baseY + 0.065, width, 0.13, outward + 0.047, frameHex, 0.98);
  pushPanel(solid, edge, along, baseY + height - 0.055, width, 0.11, outward + 0.047, frameHex, 0.98);
  return { paneCount, verticalDivisions: Math.max(0, columns - 1), horizontalDivisions: 1 };
}

function pushPrecastGridWindow(
  solid: Sink,
  glazing: Sink,
  edge: FacadeEdge,
  along: number,
  centerY: number,
  width: number,
  height: number,
  columns: number,
  rows: number,
): void {
  const y0 = centerY - height / 2;
  const y1 = centerY + height / 2;
  const wallOut = 0.026;
  const glassOut = 0.24;
  const trimOut = 0.31;
  for (const side of [-1, 1]) {
    pushFacadeVerticalReveal(solid, edge, along + side * width / 2, y0, y1, wallOut, trimOut, BRICK_DARK, side as -1 | 1);
    pushPanel(solid, edge, along + side * (width / 2 + 0.065), centerY, 0.13, height + 0.14, trimOut, PRECAST_PALE, 0.98);
  }
  pushFacadeHorizontalReveal(solid, edge, along, width, y0, wallOut, trimOut, BRICK_DARK, true, 0.72);
  pushFacadeHorizontalReveal(solid, edge, along, width, y1, wallOut, trimOut, BRICK_DARK, false, 0.72);
  pushPanel(glazing, edge, along, centerY, width, height, glassOut, COMMERCE_GLASS_LIT, 0.86);
  pushPanel(solid, edge, along, y1 + 0.06, width + 0.28, 0.14, trimOut + 0.004, PRECAST_PALE, 0.98);
  pushPanel(solid, edge, along, y0 - 0.065, width + 0.34, 0.15, trimOut + 0.006, PRECAST_PALE, 1.0);
  pushFacadeHorizontalReveal(solid, edge, along, width + 0.34, y0 - 0.014, 0.032, 0.2, PRECAST_PALE, true, 0.96);

  // RAMSA's new hall uses large gridded lights: finer equal muntins rather
  // than a traditional double-hung meeting rail. Counts are photo-derived
  // walking-scale inference, not surveyed sash shop drawings.
  for (let column = 1; column < columns; column += 1) {
    pushPanel(solid, edge, along - width / 2 + (width / columns) * column, centerY, 0.031, height, trimOut + 0.018, COLUMN_WHITE, 0.94);
  }
  for (let row = 1; row < rows; row += 1) {
    pushPanel(solid, edge, along, y0 + (height / rows) * row, width, 0.031, trimOut + 0.018, COLUMN_WHITE, 0.94);
  }
}

// Replacement-first arch refinement budget: proof-visible Rouss/Robertson
// lower arches use thirteen chords (less than 14 degrees per visible ring
// chord) and seven curved intrados returns. Former hidden backing tessellation
// is removed entirely: visible curvature is carried by the ring/glazing/
// intrados, not by duplicative concealed triangles.
const COMMERCE_ARCH_CONSTRUCTION_SEGMENTS = {
  backingFan: 0,
  glazingFan: 13,
  ring: 13,
  intrados: 7,
} as const;

function pushDetailedArchedWindow(
  solid: Sink,
  glazing: Sink,
  edge: FacadeEdge,
  along: number,
  baseY: number,
  width: number,
  rectangularHeight: number,
  trimHex: number,
  glassHex: number,
  revealDepth = 0.32,
): void {
  const springY = baseY + rectangularHeight;
  const radius = width / 2;
  const wallOut = 0.026;
  const trimOut = wallOut + revealDepth;
  const backingOut = Math.max(MASKED_OPENING_BACKING_OUT + 0.012, trimOut - revealDepth * 0.52);
  const glassOut = backingOut + 0.038;
  const centerY = baseY + rectangularHeight / 2;

  // Real perimeter depth carries the recessed reading. The opaque dark glazing
  // already terminates the opening, so the former rectangular/fan backing pair
  // is removed as hidden duplicate geometry; vertical jambs, the bottom return,
  // and the curved intrados remain perpendicular construction surfaces rather
  // than arch decals.
  for (const side of [-1, 1]) {
    pushFacadeVerticalReveal(solid, edge, along + side * radius, baseY, springY, wallOut, trimOut, BRICK_DARK, side as -1 | 1);
  }
  pushFacadeHorizontalReveal(solid, edge, along, width, baseY, wallOut, trimOut, BRICK_DARK, true, 0.72);
  pushArchIntradosReturn(solid, edge, along, springY, radius * 0.98, backingOut, trimOut, BRICK_DARK, COMMERCE_ARCH_CONSTRUCTION_SEGMENTS.intrados);

  pushPanel(glazing, edge, along, centerY, width, rectangularHeight, glassOut, glassHex, 0.84);
  pushArchFan(glazing, edge, along, springY, radius * 0.96, glassOut, glassHex, COMMERCE_ARCH_CONSTRUCTION_SEGMENTS.glazingFan, 0.84);

  for (const side of [-1, 1]) {
    pushPanel(solid, edge, along + side * (radius + 0.055), baseY + rectangularHeight / 2, 0.11, rectangularHeight + 0.08, trimOut, trimHex, 0.97);
  }
  pushArchRing(solid, edge, along, springY, radius * 0.98, radius + 0.16, trimOut + 0.004, trimHex, COMMERCE_ARCH_CONSTRUCTION_SEGMENTS.ring);
  pushPanel(solid, edge, along, baseY - 0.065, width + 0.34, 0.14, trimOut + 0.004, trimHex, 0.98);
  pushFacadeHorizontalReveal(solid, edge, along, width + 0.34, baseY - 0.012, 0.035, 0.22, trimHex, true, 0.95);

  // Fine lower sash/grid bars; for very small lunettes the vertical center
  // bar alone preserves the scale cue without turning the arch into noise.
  pushPanel(solid, edge, along, centerY, 0.03, rectangularHeight + radius * 0.72, trimOut + 0.018, trimHex, 0.92);
  if (rectangularHeight > 1.0) {
    for (const fraction of [0.34, 0.67]) {
      pushPanel(solid, edge, along, baseY + rectangularHeight * fraction, width, 0.03, trimOut + 0.018, trimHex, 0.92);
    }
  }
}

function pushDentilCourse(solid: Sink, edge: FacadeEdge, along: number, width: number, baseY: number, hex: number): void {
  const count = Math.max(2, Math.floor(width / 0.68));
  for (let index = 0; index < count; index += 1) {
    const dentilAlong = along - width / 2 + 0.34 + ((width - 0.68) / Math.max(1, count - 1)) * index;
    pushAttachedReliefBox(solid, edge, dentilAlong, 0.035, 0.2, 0.18, baseY, baseY + 0.18, hex);
  }
}

function pushLayeredCornice(
  solid: Sink,
  edge: FacadeEdge,
  along: number,
  width: number,
  baseY: number,
  hex: number,
  dentils = false,
): void {
  pushFacadeBox(solid, edge, along, 0.0, width, 0.15, baseY - 0.56, baseY - 0.1, hex);
  // Dentils are reserved for the primary evidence-supported classical fronts.
  // Secondary cornices keep a continuous shadow course instead of hundreds of
  // noisy attached cubes whose cost crowds out walking-scale openings.
  if (dentils) pushDentilCourse(solid, edge, along, Math.max(1.5, width - 0.3), baseY - 0.34, hex);
  pushCorniceBand(solid, edge, along, width, baseY, hex);
}

function pushColumnBaseAndCapital(
  solid: Sink,
  edge: FacadeEdge,
  along: number,
  outward: number,
  y0: number,
  y1: number,
  hex: number,
): void {
  const [x, z] = facadePoint(edge, along, outward);
  pushOrientedBox(solid, x, z, edge.tx, edge.tz, 0.52, 0.52, y0 - 0.08, y0 + 0.17, hex);
  pushOrientedBox(solid, x, z, edge.tx, edge.tz, 0.44, 0.44, y1 - 0.2, y1 + 0.04, hex);
}

function pushTerrainContactSteps(
  solid: Sink,
  edge: FacadeEdge,
  along: number,
  width: number,
  depth: number,
  stepCount: number,
  fallbackY: number,
  floorRise: number,
  hex: number,
  terrain?: TerrainSampler,
): void {
  if (!terrain) {
    pushOrientedSteps(solid, edge, along, width, depth, stepCount, fallbackY, floorRise, hex);
    return;
  }
  const [thresholdX, thresholdZ] = facadePoint(edge, along, 0.35);
  const [walkX, walkZ] = facadePoint(edge, along, depth + 0.65);
  const thresholdGrade = terrain.sampleHeight(thresholdX, thresholdZ);
  const walkGrade = terrain.sampleHeight(walkX, walkZ);
  // Keep the run inside the designed entry depth. An earlier terrain-
  // adaptive run could chase uphill grade more than five metres into the
  // public walking corridor; the measured entry stair must remain a compact
  // threshold construction rather than a route-blocking terrace.
  const uphillDepth = depth;
  const [approachX, approachZ] = facadePoint(edge, along, uphillDepth + 0.35);
  const approachGrade = terrain.sampleHeight(approachX, approachZ);
  const lowerGrade = Math.min(thresholdGrade, walkGrade);
  const totalRise = Math.max(floorRise, thresholdGrade - lowerGrade + floorRise);
  if (approachGrade > thresholdGrade + floorRise + 0.15) {
    // Where the measured terrain climbs away from the door, a normal facade-
    // ascending stair run is buried by the lawn. Reverse the sequence so each
    // tread samples and clears the uphill grade, making the paved entry path
    // read as a physical descent to the threshold rather than a floating or
    // grass-swallowed plinth.
    const climb = approachGrade - (thresholdGrade + floorRise);
    const uphillCount = Math.max(stepCount, Math.ceil(climb / 0.18));
    const stepDepth = uphillDepth / uphillCount;
    for (let step = 0; step < uphillCount; step += 1) {
      const outward = stepDepth * (step + 0.5);
      const [x, z] = facadePoint(edge, along, outward);
      const localGrade = terrain.sampleHeight(x, z);
      const progress = (step + 1) / uphillCount;
      const rampedTop = thresholdGrade + floorRise + climb * progress;
      const top = Math.max(rampedTop, localGrade + 0.075);
      const bottom = Math.min(localGrade, thresholdGrade) - 0.18;
      pushFacadeBox(solid, edge, along, outward - stepDepth / 2, width + step * 0.04, stepDepth + 0.035, bottom, top, hex);
    }
    return;
  }
  pushTerrainGroundedFacadeBox(
    solid,
    edge,
    along,
    0.05,
    Math.max(0.8, width - 0.28),
    Math.max(0.5, depth - 0.1),
    lowerGrade + 0.035,
    hex,
    terrain,
    lowerGrade - 0.2,
  );
  pushOrientedSteps(solid, edge, along, width, depth, stepCount, lowerGrade, totalRise, hex);
  if (walkGrade <= thresholdGrade + 0.15) {
    // Grade the stair into the paving with flanking cheek/apron pieces rather
    // than a deep slab projecting beyond the bottom tread. The aprons stay
    // inside the stair footprint's outward envelope and preserve the physical
    // masonry contact without narrowing the public walking route.
    for (const side of [-1, 1]) {
      const apronAlong = along + side * (width / 2 + 0.38);
      const apronDepth = Math.max(0.52, depth * 0.5);
      const [apronEndX, apronEndZ] = facadePoint(edge, apronAlong, depth * 0.45 + apronDepth);
      const apronEndGrade = terrain.sampleHeight(apronEndX, apronEndZ);
      pushFacadeBox(
        solid,
        edge,
        apronAlong,
        depth * 0.45,
        0.68,
        apronDepth,
        Math.min(walkGrade, apronEndGrade) - 0.14,
        walkGrade + 0.06,
        hex,
      );
    }
  }
}

function pushRoussTemplePortico(
  solid: Sink,
  glazing: Sink,
  edge: FacadeEdge,
  baseY: number,
  width: number,
  depth: number,
  columnHeight: number,
): void {
  const columnTop = baseY + columnHeight;
  const entablatureY = columnTop;

  // Rouss' evidence photographs show a tetrastyle temple front, not the six-
  // column generic portico previously pasted onto the facade. The recessed
  // brick wall remains visible between four widely spaced Ionic-order columns.
  const spacing = width * 0.62 / 3;
  for (let column = 0; column < 4; column += 1) {
    const along = -width * 0.31 + spacing * column;
    const [x, z] = facadePoint(edge, along, depth * 0.78);
    pushCommerceColumn(solid, x, z, baseY + 0.22, columnTop - 0.18, 0.18, COLUMN_WHITE);
  }

  // Layered architrave/frieze/cornice. Shallow attached dentil blocks
  // provide scale without the cost of a full-height portico lattice.
  const beamOut = depth * 0.78 - 0.29;
  pushFacadeBox(solid, edge, 0, beamOut, width, 0.58, entablatureY, entablatureY + 0.24, COLUMN_WHITE);
  pushFacadeBox(solid, edge, 0, beamOut - 0.025, width + 0.22, 0.64, entablatureY + 0.22, entablatureY + 0.43, COLUMN_WHITE);
  pushFacadeBox(solid, edge, 0, beamOut - 0.045, width + 0.42, 0.72, entablatureY + 0.4, entablatureY + 0.57, COLUMN_WHITE);
  const dentils = 13;
  for (let index = 0; index < dentils; index += 1) {
    const along = -width * 0.43 + (width * 0.86 / (dentils - 1)) * index;
    // Dentils are attached shallow blocks at the outer cornice face, not
    // floating parallel stickers in front of the portico.
    pushAttachedReliefBox(solid, edge, along, beamOut + 0.69, 0.09, 0.11, entablatureY + 0.25, entablatureY + 0.38, COLUMN_WHITE);
  }

  // A smaller inset triangle leaves a legible pediment border instead of the
  // former single flat white triangle. The brick inset belongs to the masonry
  // wall behind; exact carved ornament is not supported by close evidence.
  // The pediment is constructed as a recessed brick tympanum bounded by a
  // horizontal cornice and two sloping raking-cornice strips. This is generic
  // classical construction inference only; no unsupported carved ornament is
  // invented for the tympanum field.
  pushOrientedPedimentFace(solid, edge, 0, width - 0.72, entablatureY + 0.73, entablatureY + 1.47, depth + 0.105, BRICK);
  pushRakingCornice(solid, edge, 0, width + 0.42, entablatureY + 0.6, entablatureY + 1.7, depth + 0.09, COLUMN_WHITE);
  pushPanel(solid, edge, 0, entablatureY + 0.79, width * 0.44, 0.055, depth + 0.132, COLUMN_WHITE, 0.94);

  // Restrained dark double door with side lights deep in the portico shadow.
  pushGlassGrid(solid, glazing, edge, 0, baseY + 0.12, 2.35, 2.48, 2, 1, COLUMN_WHITE, COMMERCE_GLASS, 0.24);
}

function decorateRoussContinuousCourtOrder(
  solid: Sink,
  glazing: Sink,
  chain: readonly FacadeEdge[],
  front: FacadeEdge,
  baseY: number,
  wallHeight: number,
  terrain?: TerrainSampler,
): { fragments: number; archedOpenings: number; pilasters: number; upperWindows: number; chainSpanMeters: number } {
  const pitch = 3.35;
  const plans = continuousOrderPlan(chain, pitch, 0.96);
  let archedOpenings = 0;
  let pilasters = 0;
  let upperWindows = 0;
  const chainSpan = plans.length === 0
    ? 0
    : Math.max(...plans.map((plan) => plan.centerAlongChain + plan.edge.length / 2))
      - Math.min(...plans.map((plan) => plan.centerAlongChain - plan.edge.length / 2));

  for (const plan of plans) {
    const edge = plan.edge;
    const usable = Math.max(3.2, edge.length - 0.46);
    const [outsideX, outsideZ] = facadePoint(edge, 0, 0.65);
    const gradeY = terrain ? terrain.sampleHeight(outsideX, outsideZ) : baseY;
    const lowerY = Math.min(gradeY, baseY);

    // The three measured southwest fragments are treated as one ordered court
    // elevation: continuous plinth, lower arcade datum, upper sash rows, and a
    // shared cornice. The veneer rows suppress ordinary-shell rectangular
    // backing while the openings themselves are rebuilt with depth.
    pushFacadeBox(solid, edge, 0, 0.0, usable, 0.18, lowerY - 0.08, baseY + 0.42, BRICK);
    pushFacadeBox(solid, edge, 0, 0.0, usable + 0.16, 0.24, baseY + 0.38, baseY + 0.56, STONE);
    pushMasonryRowMask(solid, edge, 0, usable, baseY + 1.95, 3.28, CONFLICT_MASK_BRICK);
    pushFacadeBox(solid, edge, 0, 0.025, usable + 0.12, 0.2, baseY + 3.66, baseY + 3.9, COLUMN_WHITE);
    for (const floorY of [baseY + 5.37, baseY + 8.82]) {
      pushMasonryRowMask(solid, edge, 0, usable, floorY, floorY === baseY + 5.37 ? 2.5 : 2.16, CONFLICT_MASK_BRICK);
    }
    pushLayeredCornice(solid, edge, 0, usable + 0.25, baseY + wallHeight - 0.48, COLUMN_WHITE);

    for (const along of plan.bayAlongs) {
      // The central measured portico bay remains a door/foreground temple-front
      // hierarchy. Flanking lower bays receive the evidence-supported brick
      // arcade rather than punching an invented arch through the portico door.
      if (!(edge.index === front.index && Math.abs(along) < 2.05)) {
        pushDetailedArchedWindow(solid, glazing, edge, along, gradeY + 0.52, 1.52, 2.08, TRIM_WHITE, COMMERCE_GLASS, 0.45);
        archedOpenings += 1;
      }
      pushSashWindow(solid, glazing, edge, along, baseY + 5.37, 1.04, 1.98, COLUMN_WHITE, COMMERCE_GLASS);
      pushSashWindow(solid, glazing, edge, along, baseY + 8.82, 0.94, 1.4, COLUMN_WHITE, COMMERCE_GLASS);
      upperWindows += 2;
    }

    for (const along of continuousPilasterAlongs(edge, plan.bayAlongs, pitch)) {
      // Shallow attached pilasters carry the restrained white upper-order
      // rhythm visible in the Rouss evidence. They are relief construction,
      // not a second freestanding colonnade competing with the tetrastyle portico.
      pushAttachedReliefBox(solid, edge, along, 0.12, 0.24, 0.18, baseY + 3.94, baseY + wallHeight - 0.58, COLUMN_WHITE);
      pilasters += 1;
    }
  }
  return {
    fragments: plans.length,
    archedOpenings,
    pilasters,
    upperWindows,
    chainSpanMeters: Number(chainSpan.toFixed(2)),
  };
}

function decorateRouss(building: WorldBuilding, solid: Sink, glazing: Sink, baseY: number, terrain?: TerrainSampler): { courtOrderFragments: number; archedOpenings: number; upperOrderPilasters: number; upperWindows: number; chainSpanMeters: number } {
  const edges = facadeEdges(building.footprint);
  const front = nearestLongEdge(edges, -76.9, 300.8, 8);
  const empty = { courtOrderFragments: 0, archedOpenings: 0, upperOrderPilasters: 0, upperWindows: 0, chainSpanMeters: 0 };
  if (!front) return empty;
  const wallHeight = wallHeightFor(building);

  // The measured Rouss southwest elevation is articulated into short footprint
  // fragments, but the registered Rouss evidence reads as one collegiate court
  // order. Select only same-facing long fragments; short measured jogs remain
  // massing transitions rather than independent decorated strips.
  const courtChain = edges.filter((edge) => edge.length >= 8
    && edge.tx * front.tx + edge.tz * front.tz > 0.995
    && edge.nx * front.nx + edge.nz * front.nz > 0.995);

  const entryTerraceGrade = Math.max(
    edgeGradeY(front, baseY, terrain, 0, 0.35),
    edgeGradeY(front, baseY, terrain, 0, 1.5),
    edgeGradeY(front, baseY, terrain, 0, 2.35),
  );
  const porticoBase = Math.max(baseY + 0.48, entryTerraceGrade + 0.16);
  const porticoColumnTop = baseY + 0.48 + wallHeight * 0.66;
  const porticoColumnHeight = Math.max(4.2, porticoColumnTop - porticoBase);
  pushRoussTemplePortico(solid, glazing, front, porticoBase, 10.4, 2.85, porticoColumnHeight);
  pushTerrainGroundedFacadeBox(solid, front, 0, 0.0, 9.4, 2.35, porticoBase, STONE, terrain, porticoBase - 0.42);
  pushTerrainMediatedEntranceSteps(solid, front, 0, 8.6, 2.4, porticoBase, CONCRETE, terrain);

  const courtOrder = decorateRoussContinuousCourtOrder(solid, glazing, courtChain, front, baseY, wallHeight, terrain);
  return {
    courtOrderFragments: courtOrder.fragments,
    archedOpenings: courtOrder.archedOpenings,
    upperOrderPilasters: courtOrder.pilasters,
    upperWindows: courtOrder.upperWindows,
    chainSpanMeters: courtOrder.chainSpanMeters,
  };
}

function decorateRobertsonEdge(
  solid: Sink,
  glazing: Sink,
  edge: FacadeEdge,
  bayAlongs: readonly number[],
  baseY: number,
  wallHeight: number,
  terrain?: TerrainSampler,
): { archedOpenings: number; upperOrderPilasters: number } {
  // Full measured-fragment span: the court order is no longer truncated to a
  // twelve-metre applied patch. Short end margins only keep construction off
  // the measured corner returns.
  const usable = Math.max(3.2, edge.length - 0.46);
  const [outsideX, outsideZ] = facadePoint(edge, 0, 0.65);
  const gradeY = terrain ? terrain.sampleHeight(outsideX, outsideZ) : baseY;
  const lowerY = Math.min(gradeY, baseY);
  // Row-scale masonry masks suppress the ordinary shell's rectangular
  // backing/applied-frame family before the reconstructed arcade and sash
  // openings are layered proud of them.
  pushMasonryRowMask(solid, edge, 0, usable, gradeY + 1.95, 3.34, CONFLICT_MASK_BRICK);
  pushMasonryRowMask(solid, edge, 0, usable, baseY + 5.47, 2.55, CONFLICT_MASK_BRICK);
  pushMasonryRowMask(solid, edge, 0, usable, baseY + 9.02, 2.55, CONFLICT_MASK_BRICK);
  for (const along of bayAlongs) {
    pushDetailedArchedWindow(solid, glazing, edge, along, gradeY + 0.52, 1.52, 2.08, TRIM_WHITE, COMMERCE_GLASS, 0.45);
    pushSashWindow(solid, glazing, edge, along, baseY + 5.47, 1.08, 2.05, COLUMN_WHITE, COMMERCE_GLASS);
    pushSashWindow(solid, glazing, edge, along, baseY + 9.02, 1.08, 1.7, COLUMN_WHITE, COMMERCE_GLASS);
  }

  pushFacadeBox(solid, edge, 0, 0.02, usable + 0.18, 0.42, baseY + 3.78, baseY + 4.02, COLUMN_WHITE);
  let upperOrderPilasters = 0;
  for (const along of continuousPilasterAlongs(edge, bayAlongs, 3.35)) {
    // Restrained attached upper order. The prior free-standing miniature
    // columns and dense balustrade made every Robertson range read as the same
    // applied arcade; shallow pilasters preserve only the evidence-bounded
    // collegiate rhythm and recover cost for physical opening depth.
    pushAttachedReliefBox(solid, edge, along, 0.11, 0.22, 0.17, baseY + 4.02, baseY + wallHeight - 0.62, COLUMN_WHITE);
    upperOrderPilasters += 1;
  }
  pushLayeredCornice(solid, edge, 0, usable + 0.25, baseY + wallHeight - 0.5, COLUMN_WHITE);
  pushFacadeBox(solid, edge, 0, 0.0, usable, 0.18, lowerY - 0.08, baseY + 0.42, BRICK);
  pushFacadeBox(solid, edge, 0, 0.0, usable + 0.16, 0.24, baseY + 0.38, baseY + 0.56, STONE);
  return { archedOpenings: bayAlongs.length, upperOrderPilasters };
}

const ROBERTSON_PORTAL_DEPTH_CONSTRUCTION = {
  backingOutwardMeters: 0.218,
  glazingOutwardMeters: 0.255,
  masonryFaceOutwardMeters: 0.72,
  casingFaceOutwardMeters: 0.765,
  capFaceOutwardMeters: 0.825,
  minimumGlazingToMasonrySeparationMeters: 0.465,
  minimumCasingProudSeparationMeters: 0.045,
  minimumContinuousReturnDepthMeters: 0.44,
} as const;

/**
 * Robertson's large rectangular entrance portal. The base shell cannot be cut,
 * so a shadow backing and separately subdivided door/sidelight/transom panes
 * remain behind a deep projected masonry/precast frame. Continuous side, head,
 * and threshold returns run from the wall veneer into the portal depth; the
 * pale casing and cap are additional noncoplanar layers, not a rectangular
 * picture frame pasted around black glass.
 */
function pushRobertsonConstructedEntrancePortal(
  solid: Sink,
  glazing: Sink,
  edge: FacadeEdge,
  along: number,
  entranceBase: number,
): { paneCount: number; verticalDivisions: number; horizontalDivisions: number } {
  const depth = ROBERTSON_PORTAL_DEPTH_CONSTRUCTION;
  const openingWidth = 4.18;
  const openingBase = entranceBase + 0.32;
  const openingHeight = 2.68;
  const headY = openingBase + openingHeight;
  const centerY = openingBase + openingHeight / 2;
  const wallOut = 0.026;
  const jambBackOut = 0.28;
  const headBackOut = 0.25;
  const thresholdBackOut = 0.18;

  pushPanel(solid, edge, along, centerY, openingWidth + 0.34, openingHeight + 0.18, depth.backingOutwardMeters, OPENING_SHADOW, 0.62);
  for (const side of [-1, 1]) {
    pushFacadeVerticalReveal(
      solid,
      edge,
      along + side * openingWidth / 2,
      openingBase,
      headY,
      wallOut,
      jambBackOut,
      BRICK_DARK,
      side as -1 | 1,
    );
  }
  pushFacadeHorizontalReveal(solid, edge, along, openingWidth, openingBase, wallOut, thresholdBackOut, BRICK_DARK, true, 0.7);
  pushFacadeHorizontalReveal(solid, edge, along, openingWidth, headY, wallOut, headBackOut, BRICK_DARK, false, 0.72);

  // Six lower lights plus six transom lights are separate panes. The central
  // meeting stile reads as paired doors, flanked by sidelights and a continuous
  // transom; exact leaf sizing remains bounded inference rather than survey.
  const portalGlazing = pushSubdividedPortalGlazing(
    solid,
    glazing,
    edge,
    along,
    openingBase + 0.08,
    openingWidth - 0.22,
    openingHeight - 0.18,
    6,
    0.74,
    depth.glazingOutwardMeters,
    STONE,
    COMMERCE_GLASS,
  );

  // Deep masonry jambs/head begin just outside the recessed lining and continue
  // 0.44 m to their front plane. Their box side/underside faces are therefore
  // real continuous returns rather than parallel decorative strips.
  const masonryDepth = depth.masonryFaceOutwardMeters - jambBackOut;
  for (const side of [-1, 1]) {
    const jambAlong = along + side * (openingWidth / 2 + 0.31);
    pushFacadeBox(solid, edge, jambAlong, jambBackOut, 0.62, masonryDepth, entranceBase + 0.16, headY + 0.18, BRICK);
    pushPanel(
      solid,
      edge,
      along + side * (openingWidth / 2 + 0.045),
      centerY,
      0.13,
      openingHeight + 0.1,
      depth.casingFaceOutwardMeters,
      PRECAST_PALE,
      0.98,
    );
  }
  pushFacadeBox(solid, edge, along, headBackOut, openingWidth + 1.24, depth.masonryFaceOutwardMeters - headBackOut, headY, headY + 0.42, BRICK);
  pushPanel(solid, edge, along, headY + 0.045, openingWidth + 0.2, 0.13, depth.casingFaceOutwardMeters, PRECAST_PALE, 0.98);

  // A pale entablature/cap projects beyond the casing and exposes a shaded
  // underside. Layer gaps are all greater than the 35 mm coplanar-sticker band.
  pushFacadeBox(solid, edge, along, depth.masonryFaceOutwardMeters, openingWidth + 1.46, depth.capFaceOutwardMeters - depth.masonryFaceOutwardMeters, headY + 0.42, headY + 0.62, PRECAST_PALE);
  pushFacadeHorizontalReveal(solid, edge, along, openingWidth + 1.46, headY + 0.418, depth.masonryFaceOutwardMeters, depth.capFaceOutwardMeters, PRECAST_PALE, false, 0.76);

  // Threshold construction is continuous with the portal depth and tied into
  // the existing stair flight, making a legible loggia-like threshold rather
  // than a thin sill line.
  pushFacadeBox(solid, edge, along, thresholdBackOut, openingWidth + 0.86, depth.masonryFaceOutwardMeters - thresholdBackOut, entranceBase + 0.02, entranceBase + 0.22, STONE);
  return portalGlazing;
}

function decorateRobertson(building: WorldBuilding, solid: Sink, glazing: Sink, baseY: number, terrain?: TerrainSampler): { edges: number; archedOpenings: number; continuousChains: number; continuousFragments: number; upperOrderPilasters: number; longestContinuousSpanMeters: number; entrancePortalPaneCount: number; entrancePortalVerticalDivisions: number; entrancePortalHorizontalDivisions: number } {
  const edges = facadeEdges(building.footprint);
  const targets: readonly Vec2[] = [
    [-31.9, 267.6],
    [-12.8, 276.1],
    [-3.5, 282.1],
    [7.2, 284.4],
    [10.1, 292.9],
    [4.3, 303.2],
    [-4.0, 323.1],
    [-7.0, 334.7],
  ];
  const selected: FacadeEdge[] = [];
  for (const [x, z] of targets) {
    const edge = nearestLongEdge(edges, x, z, 8);
    if (edge && !selected.some((candidate) => candidate.index === edge.index)) selected.push(edge);
  }
  let archedOpenings = 0;
  let upperOrderPilasters = 0;
  let continuousFragments = 0;
  let longestContinuousSpanMeters = 0;
  let entrancePortalPaneCount = 0;
  let entrancePortalVerticalDivisions = 0;
  let entrancePortalHorizontalDivisions = 0;
  const chains = groupCollinearFacadeEdges(selected);
  for (const chain of chains) {
    const plans = continuousOrderPlan(chain, 3.35, 0.96);
    continuousFragments += plans.length;
    if (plans.length > 0) {
      const span = Math.max(...plans.map((plan) => plan.centerAlongChain + plan.edge.length / 2))
        - Math.min(...plans.map((plan) => plan.centerAlongChain - plan.edge.length / 2));
      longestContinuousSpanMeters = Math.max(longestContinuousSpanMeters, Number(span.toFixed(2)));
    }
    for (const plan of plans) {
      const counts = decorateRobertsonEdge(solid, glazing, plan.edge, plan.bayAlongs, baseY, wallHeightFor(building), terrain);
      archedOpenings += counts.archedOpenings;
      upperOrderPilasters += counts.upperOrderPilasters;
    }
  }

  const entrance = nearestLongEdge(edges, 1.4, 313.6, 4);
  if (entrance) {
    const entranceBase = terrain ? terrain.sampleHeight(1.4, 313.6) : baseY;
    const along = projectAlong(entrance, 1.4, 313.6);
    pushMasonryRowMask(solid, entrance, along, 5.45, entranceBase + 1.72, 3.35, CONFLICT_MASK_BRICK);
    // The entrance edge is not one of the eight outer-chain edges, so its
    // upper ordinary punched rows need their own masks. Two restrained sash
    // bays keep the wall inhabited while the center remains reserved for the
    // documented entrance below; exact upper muntin proportions are inferred.
    for (const floorY of [baseY + 5.47, baseY + 9.02]) {
      pushMasonryRowMask(solid, entrance, along, Math.min(5.45, entrance.length * 0.9), floorY, 2.55, CONFLICT_MASK_BRICK);
      for (const bayOffset of [-1.75, 1.75]) {
        pushSashWindow(solid, glazing, entrance, along + bayOffset, floorY, 1.05, floorY === baseY + 9.02 ? 1.7 : 1.95, COLUMN_WHITE, COMMERCE_GLASS);
      }
    }
    // The documented entrance target is a corner endpoint shared by two short
    // edges. Mask the adjoining upper row as well, but do not invent extra
    // windows around the corner.
    const adjoiningEntranceEdge = edges.find((candidate) => candidate.index === entrance.index + 1);
    if (adjoiningEntranceEdge) {
      for (const floorY of [baseY + 1.92, baseY + 5.47, baseY + 9.02]) {
        pushMasonryRowMask(solid, adjoiningEntranceEdge, 0, adjoiningEntranceEdge.length * 0.88, floorY, floorY === baseY + 1.92 ? 2.75 : 2.55, CONFLICT_MASK_BRICK);
      }
    }
    const portalGlazing = pushRobertsonConstructedEntrancePortal(solid, glazing, entrance, along, entranceBase);
    entrancePortalPaneCount = portalGlazing.paneCount;
    entrancePortalVerticalDivisions = portalGlazing.verticalDivisions;
    entrancePortalHorizontalDivisions = portalGlazing.horizontalDivisions;
    pushTerrainMediatedEntranceSteps(solid, entrance, along, 5.6, 1.8, entranceBase + 0.34, CONCRETE, terrain);
  }
  return {
    edges: selected.length,
    archedOpenings,
    continuousChains: chains.length,
    continuousFragments,
    upperOrderPilasters,
    longestContinuousSpanMeters,
    entrancePortalPaneCount,
    entrancePortalVerticalDivisions,
    entrancePortalHorizontalDivisions,
  };
}

function decorateCobb(building: WorldBuilding, solid: Sink, glazing: Sink, baseY: number, terrain?: TerrainSampler): { courtyardBays: number; courtyardBayPitchDerived: boolean } {
  const edges = facadeEdges(building.footprint);
  const wallHeight = wallHeightFor(building);
  const wallTop = baseY + wallHeight;
  let courtyardBays = 0;
  const front = nearestLongEdge(edges, 45.3, 328.8, 8);
  if (front) {
    const usable = Math.min(front.length * 0.86, 15.2);
    const gradeY = edgeGradeY(front, baseY, terrain);
    pushFacadeBox(solid, front, 0, 0, usable, 0.17, Math.min(gradeY, baseY) - 0.06, gradeY + 0.46, STONE);
    pushLayeredCornice(solid, front, 0, usable + 0.3, wallTop - 0.5, COLUMN_WHITE, true);

    const colonnadeWidth = 8.4;
    const columnTop = gradeY + 9.25;
    pushPanel(solid, front, 0, gradeY + 1.88, 3.78, 2.78, MASKED_OPENING_BACKING_OUT, OPENING_SHADOW, 0.64);
    pushGlassGrid(solid, glazing, front, 0, gradeY + 0.55, 3.6, 2.65, 2, 1, COLUMN_WHITE, COMMERCE_GLASS, 0.24);
    pushFacadeBox(solid, front, 0, 0.02, colonnadeWidth + 0.55, 1.55, columnTop, columnTop + 0.42, COLUMN_WHITE);
    for (let column = 0; column < 4; column += 1) {
      const along = -colonnadeWidth * 0.36 + (colonnadeWidth * 0.72 / 3) * column;
      const [x, z] = facadePoint(front, along, 1.08);
      pushCommerceColumn(solid, x, z, gradeY + 0.34, columnTop - 0.16, 0.19, COLUMN_WHITE);
    }
    // Cobb's preserved classical front reads as a pedimented temple center in
    // the historic photographs. A brick inset keeps the white pediment as a
    // border rather than a flat pasted triangle.
    pushOrientedPedimentFace(solid, front, 0, colonnadeWidth + 0.55, columnTop + 0.42, columnTop + 1.9, 1.58, COLUMN_WHITE);
    pushOrientedPedimentFace(solid, front, 0, colonnadeWidth - 0.78, columnTop + 0.59, columnTop + 1.64, 1.605, BRICK);
    // Cobb's cross-sloped front pocket transfers continuous terrain ownership
    // to the mineral stair. The solid tread-box side faces already form the
    // stepped cheek; do not paste the legacy paper-thin triangular skin over
    // them, which read as a black fin
    // and hid the walking-scale mineral side construction at the fixed view.
    pushTerrainMediatedEntranceSteps(solid, front, 0, 5.4, 1.75, gradeY + 0.42, CONCRETE, terrain, { planarCheekSkin: false });
    for (const along of [-usable / 2 + 0.42, usable / 2 - 0.42]) {
      pushFacadeBox(solid, front, along, 0.018, 0.56, 0.24, gradeY + 0.35, wallTop - 0.58, COLUMN_WHITE);
    }

    // Reconcile Cobb's front rhythm with the committed 3.25 m bay pitch and
    // remove the prior overlapping low/high window pairs. The center ground
    // cell belongs to the entrance/portico. Row masks cover conflicting
    // ordinary applied rectangles before the aligned sash family is rebuilt.
    const cobbFrontCenters = [-6.5, -3.25, 0, 3.25, 6.5] as const;
    for (let floor = 0; floor < 3; floor += 1) {
      const centerY = baseY + 1.92 + floor * 3.55;
      pushMasonryRowMask(solid, front, 0, usable - 0.12, centerY, 3.05, CONFLICT_MASK_BRICK);
      for (const along of cobbFrontCenters) {
        if (floor === 0 && along === 0) continue;
        pushSashWindow(solid, glazing, front, along, centerY, 1.08, floor === 0 ? 2.08 : 2.0, COLUMN_WHITE, COMMERCE_GLASS);
      }
    }

    // RAMSA documents the Solarium laylight, but its exterior size/location is
    // unknown and the prior boxes were hidden inside the ordinary hip roof.
    // Hidden floating geometry is worse evidence than omission, so COMM3 does
    // not fake a roof monitor here.
  }

  const gableEnd = nearestLongEdge(edges, 63.7, 347.6, 8);
  if (gableEnd) {
    const width = Math.min(gableEnd.length * 0.72, 10.4);
    pushLayeredCornice(solid, gableEnd, 0, width, wallTop - 0.5, COLUMN_WHITE);
    pushOrientedPedimentFace(solid, gableEnd, 0, width, wallTop - 0.06, wallTop + 2.12, 0.1, COLUMN_WHITE);
    pushDetailedArchedWindow(solid, glazing, proudEdge(gableEnd, 0.13), 0, wallTop + 0.2, 1.12, 0.3, COLUMN_WHITE, COMMERCE_GLASS);
  }

  for (const target of [[29.0, 325.8], [59.4, 338.0]] as const) {
    const edge = nearestLongEdge(edges, target[0], target[1], 8);
    if (!edge) continue;
    const usable = Math.min(edge.length * 0.76, 11.5);
    const gradeY = edgeGradeY(edge, baseY, terrain);
    pushLayeredCornice(solid, edge, 0, usable, wallTop - 0.5, COLUMN_WHITE);
    for (const floorY of [baseY + 1.92, baseY + 5.47, baseY + 9.02]) {
      pushMasonryRowMask(solid, edge, 0, usable - 0.3, floorY, floorY === baseY + 9.02 ? 2.2 : 2.55, CONFLICT_MASK_BRICK);
      for (const along of [-3.2, 3.2]) {
        pushSashWindow(solid, glazing, edge, along, floorY, 1.0, floorY === baseY + 9.02 ? 1.55 : 1.95, COLUMN_WHITE, COMMERCE_GLASS);
      }
    }
  }

  const courtyard = nearestLongEdge(edges, 38.8, 345.0, 20);
  if (courtyard) {
    const usable = courtyard.length - 0.08;
    const gradeY = edgeGradeY(courtyard, baseY, terrain);
    pushFacadeBox(solid, courtyard, 0, 0.02, usable, 0.58, Math.min(gradeY, baseY) - 0.12, gradeY + 0.42, STONE);
    pushLayeredCornice(solid, courtyard, 0, usable, wallTop - 0.5, COLUMN_WHITE);
    // The many windows into student spaces along the back of Cobb follow the
    // committed 3.25 m bay pitch rather than the prior arbitrary eight-bay
    // spacing. Count is derived construction, not a surveyed fenestration census.
    const cobbCourtyardBayCount = Math.max(8, Math.min(12, Math.floor((usable - 1.2) / 3.25) + 1));
    courtyardBays = cobbCourtyardBayCount;
    const courtyardStart = -((cobbCourtyardBayCount - 1) * 3.25) / 2;
    for (const rowY of [baseY + 1.92, baseY + 5.47, baseY + 9.02]) {
      pushMasonryRowMask(solid, courtyard, 0, usable - 0.3, rowY, rowY === baseY + 9.02 ? 2.72 : 3.08, CONFLICT_MASK_BRICK);
    }
    for (let bay = 0; bay < cobbCourtyardBayCount; bay += 1) {
      const along = courtyardStart + bay * 3.25;
      pushSashWindow(solid, glazing, courtyard, along, baseY + 1.92, 1.1, 2.05, COLUMN_WHITE, COMMERCE_GLASS);
      pushSashWindow(solid, glazing, courtyard, along, baseY + 5.47, 1.1, 2.0, COLUMN_WHITE, COMMERCE_GLASS);
      // Cobb is a three-level measured volume. Omitting the uppermost row
      // left the ordinary shell barcode exposed in the courtyard priority
      // view; rebuild it in the same restrained 3.25 m bay rhythm.
      pushSashWindow(solid, glazing, courtyard, along, baseY + 9.02, 1.1, 1.72, COLUMN_WHITE, COMMERCE_GLASS);
    }
  }
  return { courtyardBays, courtyardBayPitchDerived: courtyardBays > 0 };
}


function pushTriFacingLocal(
  sink: Sink,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  c: readonly [number, number, number],
  nx: number,
  ny: number,
  nz: number,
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
  const flip = crossX * nx + crossY * ny + crossZ * nz < 0;
  const [r, g, bl] = colorRGB(hex);
  if (flip) pushTri(sink, a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2], nx, ny, nz, r * tint, g * tint, bl * tint);
  else pushTri(sink, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], nx, ny, nz, r * tint, g * tint, bl * tint);
}

function pushTerrainMediatedEntranceSteps(
  solid: Sink,
  edge: FacadeEdge,
  along: number,
  width: number,
  depth: number,
  upperY: number,
  hex: number,
  terrain: TerrainSampler | undefined,
  options: { planarCheekSkin?: boolean } = {},
): void {
  // Cross-slope-aware support: the finished stair is a solid stepped mineral
  // core, not a horizontal shelf cantilevered over the measured grade. The
  // outer walking grade is sampled side-specifically at both bottom corners
  // and the center; the bottom landing terminates at the lowest outer grade
  // while the uphill side of the core embeds into the slope.
  const sample = (alongOffset: number, outward: number): number => {
    if (!terrain) return upperY - 0.6;
    const [x, z] = facadePoint(edge, along + alongOffset, outward);
    return terrain.sampleHeight(x, z);
  };
  // The finished flight is horizontal construction, so a single outer walking
  // grade fixes the first riser and preserves the positive tread/riser rhythm.
  // The cross-slope is then mediated physically: the solid stepped core and
  // side-specific cheek profiles carry every side and bottom corner down into
  // the measured terrain rather than letting the outer shelf float over it.
  const outerCenterY = sample(0, depth + 0.05);
  const lowerY = terrain ? outerCenterY : upperY - 0.6;
  const rise = Math.max(0.24, upperY - lowerY);
  const steps = Math.max(3, Math.ceil(rise / 0.18));
  // Tall raised-datum flights need occasional landing depth; otherwise a
  // mathematically correct riser count compresses into a corrugated ramp.
  // Reserve half a metre at every sixth riser on long flights and a shallow
  // outer landing/plinth at grade while keeping the overall footprint bounded
  // by the caller's explicit terrace depth.
  const landingCount = steps > 8 ? Math.floor((steps - 1) / 6) : 0;
  const outerLandingDepth = Math.min(0.36, Math.max(0.18, depth * 0.12));
  const treadDepth = (depth - outerLandingDepth - landingCount * 0.5) / steps;
  const treadHex = PRECAST_PALE;
  const riserHex = 0x7d766b;
  let cursor = 0;

  commerceStairConstructionTally.flights += 1;
  commerceStairConstructionTally.treads += steps;
  commerceStairConstructionTally.risers += steps;
  commerceStairConstructionTally.intermediateLandings += landingCount;
  commerceStairConstructionTally.bottomLandings += 1;
  commerceStairConstructionTally.minimumTreadDepthMeters = Math.min(
    commerceStairConstructionTally.minimumTreadDepthMeters,
    treadDepth,
  );

  for (let step = 0; step < steps; step += 1) {
    const landing = landingCount > 0 && (step + 1) % 6 === 0 && step < steps - 1;
    const runDepth = treadDepth + (landing ? 0.5 : 0);
    const progress = 1 - (step + 0.5) / steps;
    const topY = lowerY + rise * progress + 0.035;
    const nextProgress = step === steps - 1 ? 0 : 1 - (step + 1.5) / steps;
    const nextTopY = step === steps - 1 ? lowerY + 0.018 : lowerY + rise * nextProgress + 0.035;
    const innerOut = cursor;
    const outerOut = cursor + runDepth;
    const riserHeight = Math.max(0.025, topY - nextTopY);
    commerceStairConstructionTally.maximumRiserMeters = Math.max(
      commerceStairConstructionTally.maximumRiserMeters,
      riserHeight,
    );

    // Each tread is a solid mineral box whose vertical side faces form
    // continuous stepped cheek construction. The box bottom is carried down
    // to the lowest terrain sampled beneath its own footprint (never above
    // the structural tread thickness), so the whole flight is one continuous
    // stepped core bearing into the cross-sloped grade rather than a row of
    // floating horizontal shelves with grass visible beneath them.
    const treadThickness = Math.max(0.2, riserHeight + 0.08);
    const rearOverlap = step === 0 ? 0 : Math.min(0.028, runDepth * 0.18);
    let bottomY = topY - treadThickness;
    if (terrain) {
      const midOut = innerOut + (runDepth + rearOverlap) * 0.5;
      const underSamples = [
        sample(-width / 2 + 0.05, midOut),
        sample(width / 2 - 0.05, midOut),
        sample(0, midOut),
        sample(-width / 2 + 0.05, outerOut),
        sample(width / 2 - 0.05, outerOut),
      ];
      bottomY = Math.min(bottomY, Math.min(...underSamples) - 0.05);
    }
    pushFacadeBox(solid, edge, along, innerOut - rearOverlap, width, runDepth + rearOverlap, bottomY, topY, treadHex);
    // Split the face into a pale structural nosing fascia and a recessed
    // darker riser below it. This is physical walking-scale construction, not
    // a color texture: even on the steep raised-datum flight the step rhythm
    // remains legible instead of merging into a flat gray wall.
    const nosingHeight = Math.min(0.048, riserHeight * 0.34);
    // Carry the riser face down to the bottom of the visible tread zone. The
    // lower overlap is hidden behind the next tread in elevation but closes
    // the shallow see-through seam that otherwise appears at oblique grazing
    // angles.
    const riserFaceBottom = topY - treadThickness;
    const lowerRiserHeight = Math.max(0.018, topY - nosingHeight - riserFaceBottom);
    pushPanel(
      solid,
      edge,
      along,
      riserFaceBottom + lowerRiserHeight / 2,
      width - 0.035,
      lowerRiserHeight,
      outerOut + 0.004,
      riserHex,
      0.96,
    );
    pushPanel(
      solid,
      edge,
      along,
      topY - nosingHeight / 2,
      width - 0.018,
      nosingHeight,
      outerOut + 0.008,
      treadHex,
      0.94,
    );
    // The box's two side walls are counted as cheek construction even though
    // they are emitted as integral faces of the tread solid rather than as
    // separate paper-thin fins.
    commerceStairConstructionTally.sideCheekPlanes += 2;
    cursor += runDepth;
  }

  // Closed side cheek walls bind the outermost side edges of the treads.
  // Each bottom edge follows a side-specific terrain profile: it is carried
  // below the lowest grade sampled along that side of the flight, so no
  // triangular grass read or see-through seam survives at grazing angles on
  // the cross-slope, while the visible upper edge keeps the stepped rhythm.
  for (const side of [-1, 1]) {
    if (options.planarCheekSkin === false) continue;
    const cheekAlong = along + side * (width / 2 + 0.014);
    const normalX = edge.tx * side;
    const normalZ = edge.tz * side;
    const [aix, aiz] = facadePoint(edge, cheekAlong, 0.0);
    const [box, boz] = facadePoint(edge, cheekAlong, depth);
    let cheekBottomOuter = lowerY - 0.16;
    let cheekBottomInner = upperY - 0.34;
    if (terrain) {
      const sideSamples: number[] = [];
      for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
        const [sx, sz] = facadePoint(edge, cheekAlong, depth * fraction);
        sideSamples.push(terrain.sampleHeight(sx, sz));
      }
      const sideMin = Math.min(...sideSamples);
      cheekBottomOuter = Math.min(cheekBottomOuter, sideMin - 0.08);
      cheekBottomInner = Math.min(cheekBottomInner, sideMin - 0.08);
    }
    const a: [number, number, number] = [aix, upperY + 0.01, aiz];
    const b: [number, number, number] = [box, lowerY + 0.02, boz];
    const c: [number, number, number] = [box, cheekBottomOuter, boz];
    const d: [number, number, number] = [aix, cheekBottomInner, aiz];
    pushTriFacingLocal(solid, a, b, c, normalX, 0, normalZ, riserHex, 0.92);
    pushTriFacingLocal(solid, a, c, d, normalX, 0, normalZ, riserHex, 0.92);
  }

  // A shallow outer landing and low grounded plinth terminate the bottom riser
  // at grade. The plinth is deliberately only the outer landing depth: it is a
  // bearing/contact course, not another broad slab projecting into the lawn.
  const landingTop = lowerY + 0.018;
  // The grounded bottom plinth contributes the final pair of cheek side walls.
  commerceStairConstructionTally.sideCheekPlanes += 2;
  pushTerrainGroundedFacadeBox(
    solid,
    edge,
    along,
    cursor,
    width + 0.08,
    Math.max(0.05, depth - cursor),
    landingTop,
    hex,
    terrain,
    lowerY - 0.16,
  );
}

const SHUMWAY_ENTRY_PORTAL_DEPTH_CONSTRUCTION = {
  backingOutwardMeters: 0.218,
  glazingOutwardMeters: 0.255,
  masonryFaceOutwardMeters: 0.62,
  casingFaceOutwardMeters: 0.665,
  capFaceOutwardMeters: 0.72,
  minimumContinuousReturnDepthMeters: 0.34,
} as const;

function decorateShumway(building: WorldBuilding, solid: Sink, glazing: Sink, baseY: number, terrain?: TerrainSampler): {
  jpaBays: number;
  rectangularWindows: number;
  entryPortalPaneCount: number;
  entryPortalVerticalDivisions: number;
  entryPortalHorizontalDivisions: number;
  crescentSegments: number;
  crescentRows: number;
  crescentMaximumGlassHeight: number;
  conflictMasks: number;
} {
  const edges = facadeEdges(building.footprint);
  const wallHeight = wallHeightFor(building);
  let jpaBays = 0;
  let rectangularWindows = 0;
  let entryPortalPaneCount = 0;
  let entryPortalVerticalDivisions = 0;
  let entryPortalHorizontalDivisions = 0;
  let conflictMasks = 0;
  const front = nearestLongEdge(edges, 28.4, 386.9, 12);
  if (front) {
    // Evidence correction: the measured five-bay/four-story organization uses
    // the committed 5.2 m bay pitch on the 25 m JPA edge. The upper facade is
    // organized from the architectural finished-floor datum (the measured pad
    // base), not by dragging the composition down the steep raw front grade.
    const bayCenters = [-10.4, -5.2, 0, 5.2, 10.4] as const;
    const facadeWidth = 24.7;
    const gradeY = edgeGradeY(front, baseY, terrain);
    jpaBays = 5;

    // A continuous plinth/terrace makes the inferred finished-floor datum
    // explicit and mediates the measured roughly-three-metre drop toward JPA.
    // Its exact height is construction inference bounded by the committed
    // terrain sampler; footprint, massing, and collision are unchanged.
    pushFacadeBox(solid, front, 0, 0.0, facadeWidth, 0.72, Math.min(gradeY, baseY) - 0.18, baseY + 0.28, BRICK);
    pushFacadeBox(solid, front, 0, 0.18, facadeWidth + 0.34, 0.96, baseY + 0.24, baseY + 0.43, PRECAST_PALE);
    pushLayeredCornice(solid, front, 0, facadeWidth + 0.15, baseY + wallHeight - 0.55, COLUMN_WHITE);

    // Commerce-local ordinary-shell conflict masks: one thin horizontal brick
    // masonry band per floor row. They sit just beyond the ordinary applied
    // rectangular trim family, while evidence-correct rectilinear glazing and
    // casing rebuild the openings proud of the veneer. These are row bands, not
    // a whole-wall brick skin, and their dimensions are inference bounded by
    // the measured 4.1 m floor pitch.
    for (let floor = 0; floor < 4; floor += 1) {
      const rowCenter = baseY + 1.76 + floor * 4.1;
      pushMasonryRowMask(solid, front, 0, facadeWidth - 0.28, rowCenter, 3.05, CONFLICT_MASK_BRICK);
      conflictMasks += 1;
    }

    // Shallow vertical pier edges and floor-line spandrel strips reinforce the
    // measured five-bay/four-level rhythm visible in the RAMSA street facade.
    // Exact precast panel dimensions are bounded inference, not a surveyed
    // fenestration schedule.
    for (const boundary of [-7.8, -2.6, 2.6, 7.8]) {
      pushFacadeBox(solid, front, boundary, 0.14, 0.24, 0.2, Math.min(gradeY, baseY) - 0.08, baseY + wallHeight - 0.72, PRECAST_PALE);
    }
    for (let floor = 0; floor < 3; floor += 1) {
      pushPanel(solid, front, 0, baseY + 3.62 + floor * 4.1, facadeWidth - 0.34, 0.17, 0.325, PRECAST_PALE, 0.96);
    }

    for (const [bayIndex, along] of bayCenters.entries()) {
      for (let floor = 0; floor < 4; floor += 1) {
        if (bayIndex === 2 && floor === 0) continue;
        const centerY = baseY + 1.76 + floor * 4.1;
        let width = 1.82;
        let height = 2.46;
        if (bayIndex === 2) {
          width = floor === 3 ? 3.15 : 2.7;
          height = floor === 3 ? 3.0 : 2.72;
        }
        // RAMSA/UVA qualitative evidence shows rectilinear multi-light windows
        // in the new hall, not the former generic semicircular collegiate
        // arcade. Five-bay/four-level organization is derived from the measured
        // front; exact light subdivision remains bounded inference.
        pushPrecastGridWindow(solid, glazing, front, along, centerY, width, height, width > 2.4 ? 4 : 3, 3);
        rectangularWindows += 1;
      }
    }

    // Rectilinear classical entrance surround: opaque masonry jambs/head,
    // continuous returns, separate door/sidelight/transom panes, and a shallow
    // entablature. The documented arcade is interior sequence evidence, so no
    // exterior arched portal or colonnade is invented here.
    const portalBase = baseY + 0.2;
    const portalWidth = 3.5;
    const portalHeight = 2.66;
    const portalHead = portalBase + portalHeight;
    const portalCenter = portalBase + portalHeight / 2;
    const portalBackingOut = SHUMWAY_ENTRY_PORTAL_DEPTH_CONSTRUCTION.backingOutwardMeters;
    const portalGlassOut = SHUMWAY_ENTRY_PORTAL_DEPTH_CONSTRUCTION.glazingOutwardMeters;
    const portalMasonryFaceOut = SHUMWAY_ENTRY_PORTAL_DEPTH_CONSTRUCTION.masonryFaceOutwardMeters;
    const portalCasingFaceOut = SHUMWAY_ENTRY_PORTAL_DEPTH_CONSTRUCTION.casingFaceOutwardMeters;
    const portalCapFaceOut = SHUMWAY_ENTRY_PORTAL_DEPTH_CONSTRUCTION.capFaceOutwardMeters;
    const wallOut = 0.026;
    pushPanel(solid, front, 0, portalCenter, portalWidth + 0.3, portalHeight + 0.16, portalBackingOut, OPENING_SHADOW, 0.62);
    for (const side of [-1, 1]) {
      pushFacadeVerticalReveal(solid, front, side * portalWidth / 2, portalBase, portalHead, wallOut, 0.28, BRICK_DARK, side as -1 | 1);
    }
    pushFacadeHorizontalReveal(solid, front, 0, portalWidth, portalBase, wallOut, 0.18, BRICK_DARK, true, 0.7);
    pushFacadeHorizontalReveal(solid, front, 0, portalWidth, portalHead, wallOut, 0.25, BRICK_DARK, false, 0.72);
    const shumwayPortalGlazing = pushSubdividedPortalGlazing(
      solid,
      glazing,
      front,
      0,
      portalBase + 0.06,
      portalWidth - 0.18,
      portalHeight - 0.14,
      5,
      0.72,
      portalGlassOut,
      PRECAST_PALE,
      COMMERCE_GLASS,
    );
    entryPortalPaneCount = shumwayPortalGlazing.paneCount;
    entryPortalVerticalDivisions = shumwayPortalGlazing.verticalDivisions;
    entryPortalHorizontalDivisions = shumwayPortalGlazing.horizontalDivisions;
    for (const side of [-1, 1]) {
      pushFacadeBox(solid, front, side * (portalWidth / 2 + 0.29), 0.28, 0.58, portalMasonryFaceOut - 0.28, portalBase - 0.04, portalHead + 0.18, BRICK);
      pushPanel(solid, front, side * (portalWidth / 2 + 0.04), portalCenter, 0.13, portalHeight + 0.08, portalCasingFaceOut, PRECAST_PALE, 0.98);
    }
    pushFacadeBox(solid, front, 0, 0.25, portalWidth + 1.16, portalMasonryFaceOut - 0.25, portalHead, portalHead + 0.34, BRICK);
    pushPanel(solid, front, 0, portalHead + 0.04, portalWidth + 0.18, 0.13, portalCasingFaceOut, PRECAST_PALE, 0.98);
    pushFacadeBox(solid, front, 0, portalMasonryFaceOut, portalWidth + 1.34, portalCapFaceOut - portalMasonryFaceOut, portalHead + 0.34, portalHead + 0.55, PRECAST_PALE);
    pushFacadeHorizontalReveal(solid, front, 0, portalWidth + 1.34, portalHead + 0.338, portalMasonryFaceOut, portalCapFaceOut, PRECAST_PALE, false, 0.76);
    pushFacadeBox(solid, front, 0, 0.18, portalWidth + 0.8, portalMasonryFaceOut - 0.18, baseY + 0.04, baseY + 0.2, STONE);
    pushTerrainMediatedEntranceSteps(solid, front, 0, 4.9, 4.7, baseY + 0.13, CONCRETE, terrain);
  }

  const crescentEdges = edges
    .filter((edge) => edge.length >= 2.5 && edge.length <= 8.5 && edge.x > 24 && edge.x < 45 && edge.z > 355 && edge.z < 367)
    .sort((a, b) => a.index - b.index);
  const crescentRows = 2;
  const crescentMaximumGlassHeight = 8.2;
  for (const edge of crescentEdges) {
    const width = edge.length * 0.94;
    const gradeY = edgeGradeY(edge, baseY, terrain);
    const baseOfGlass = gradeY + 0.28;
    // Public evidence consistently describes a two-story atrium/wall of
    // windows. Two committed 4.1 m floor pitches cap the curved glazing at
    // 8.2 m; masonry/precast above that line remains wall rather than a third
    // black glass story. Exact mullion sizing remains inferred.
    const atriumHeight = Math.min(crescentMaximumGlassHeight, Math.max(6.8, baseY + wallHeight - gradeY - 0.7));
    pushMasonryRowMask(solid, edge, 0, width + 0.18, baseOfGlass + atriumHeight / 2, atriumHeight + 0.34, CONFLICT_MASK_BRICK);
    conflictMasks += 1;
    // A shallow grounded plinth closes the terrain/paver line below the wall
    // of glass. Above the capped two-row glazing, one masonry row suppresses
    // conflicting ordinary shell rectangles while leaving the upper wall
    // truthfully masonry rather than inventing a third glazed story.
    pushFacadeBox(solid, edge, 0, 0.04, width + 0.2, 0.28, gradeY - 0.1, baseOfGlass + 0.08, BRICK);
    pushFacadeBox(solid, edge, 0, 0.1, width + 0.24, 0.18, baseOfGlass - 0.02, baseOfGlass + 0.14, PRECAST_PALE);
    pushMasonryRowMask(solid, edge, 0, width + 0.18, baseOfGlass + atriumHeight + 1.45, 2.55, CONFLICT_MASK_BRICK);
    conflictMasks += 1;
    pushGlassGrid(solid, glazing, edge, 0, baseOfGlass, width, atriumHeight, Math.max(1, Math.round(width / 2.1)), crescentRows, TRIM_WHITE, COMMERCE_GLASS, 0.24);
    pushFacadeBox(solid, edge, 0, 0.18, width + 0.12, 0.18, baseOfGlass + atriumHeight * 0.5 - 0.08, baseOfGlass + atriumHeight * 0.5 + 0.08, TRIM_WHITE);
    pushFacadeBox(solid, edge, 0, 0.18, width + 0.12, 0.16, baseOfGlass + atriumHeight - 0.04, baseOfGlass + atriumHeight + 0.22, TRIM_WHITE);
  }

  const westEdge = nearestLongEdge(edges, 4.5, 361.1, 20);
  if (westEdge) {
    const usable = Math.min(westEdge.length * 0.72, 27);
    pushLayeredCornice(solid, westEdge, 0, usable, baseY + wallHeight - 0.55, COLUMN_WHITE);
    for (let bay = 0; bay < 6; bay += 1) {
      const along = -usable / 2 + ((bay + 0.5) / 6) * usable;
      const centerY = baseY + 11.0;
      pushMasonryRowMask(solid, westEdge, along, 1.78, centerY, 2.75, CONFLICT_MASK_BRICK);
      conflictMasks += 1;
      pushSashWindow(solid, glazing, westEdge, along, centerY, 1.2, 2.15, COLUMN_WHITE, COMMERCE_GLASS);
    }
  }
  return {
    jpaBays,
    rectangularWindows,
    entryPortalPaneCount,
    entryPortalVerticalDivisions,
    entryPortalHorizontalDivisions,
    crescentSegments: crescentEdges.length,
    crescentRows,
    crescentMaximumGlassHeight,
    conflictMasks,
  };
}

export function buildCommercePrecinctLandmark(
  group: THREE.Group,
  world: WorldSnapshot,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const solid = createSink();
  const glazing = createSink();
  ordinaryShellConflictMaskCount = 0;
  commerceStairConstructionTally = emptyCommerceStairConstructionTally();
  commerceArchEmitters = [];
  const byId = new Map(world.buildings.map((building) => [building.id, building]));
  const rouss = byId.get(COMMERCE_PRECINCT_BUILDING_IDS.rouss);
  const robertson = byId.get(COMMERCE_PRECINCT_BUILDING_IDS.robertson);
  const cobb = byId.get(COMMERCE_PRECINCT_BUILDING_IDS.cobb);
  const shumway = byId.get(COMMERCE_PRECINCT_BUILDING_IDS.shumway);

  const roussCounts = rouss
    ? decorateRouss(rouss, solid, glazing, baseYFor(rouss, terrain), terrain)
    : { courtOrderFragments: 0, archedOpenings: 0, upperOrderPilasters: 0, upperWindows: 0, chainSpanMeters: 0 };
  const robertsonCounts = robertson
    ? decorateRobertson(robertson, solid, glazing, baseYFor(robertson, terrain), terrain)
    : { edges: 0, archedOpenings: 0, continuousChains: 0, continuousFragments: 0, upperOrderPilasters: 0, longestContinuousSpanMeters: 0, entrancePortalPaneCount: 0, entrancePortalVerticalDivisions: 0, entrancePortalHorizontalDivisions: 0 };
  const cobbCounts = cobb
    ? decorateCobb(cobb, solid, glazing, baseYFor(cobb, terrain), terrain)
    : { courtyardBays: 0, courtyardBayPitchDerived: false };
  const shumwayCounts = shumway
    ? decorateShumway(shumway, solid, glazing, baseYFor(shumway, terrain), terrain)
    : {
      jpaBays: 0,
      rectangularWindows: 0,
      entryPortalPaneCount: 0,
      entryPortalVerticalDivisions: 0,
      entryPortalHorizontalDivisions: 0,
      crescentSegments: 0,
      crescentRows: 0,
      crescentMaximumGlassHeight: 0,
      conflictMasks: 0,
    };
  const publicRealm = buildCommercePublicRealm(world, solid, glazing, terrain, cobb, shumway);
  if (solid.triangleCount === 0 && glazing.triangleCount === 0) return;
  const roussArchEmitters = archEmitterCountsFor(rouss);
  const robertsonArchEmitters = archEmitterCountsFor(robertson);
  const cobbArchEmitters = archEmitterCountsFor(cobb);
  const shumwayArchEmitters = archEmitterCountsFor(shumway);

  finishFabricLandmark(group, "landmark-commerce-precinct", [0, 0], solid, glazing, materials, {
    roussTempleFrontPortico: true,
    roussTetrastylePorticoColumnCount: 4,
    commerceDarkRecessedWindowConstruction: true,
    commerceFineSashGridHierarchy: true,
    roussMeasuredWallHeightMeters: MEASURED_BUILDING_HEIGHT_BY_ID.get(COMMERCE_PRECINCT_BUILDING_IDS.rouss)?.heightMeters ?? 0,
    roussContinuousCourtOrderFragments: roussCounts.courtOrderFragments,
    roussContinuousCourtOrderSpanMeters: roussCounts.chainSpanMeters,
    roussCourtArchedOpenings: roussCounts.archedOpenings,
    roussUpperOrderPilasters: roussCounts.upperOrderPilasters,
    roussContinuousUpperWindowCount: roussCounts.upperWindows,
    robertsonArcadedLoggiaEdges: robertsonCounts.edges,
    robertsonArchedOpenings: robertsonCounts.archedOpenings,
    robertsonArcadeRevealDepthMeters: 0.45,
    robertsonArchedLoggiaDepthConstruction: "dark-recessed-backing-semicircular-arch-ring-jamb-returns-and-curved-intrados-depth",
    commerceDetailedArchBackingFanSegments: COMMERCE_ARCH_CONSTRUCTION_SEGMENTS.backingFan,
    commerceDetailedArchGlazingFanSegments: COMMERCE_ARCH_CONSTRUCTION_SEGMENTS.glazingFan,
    commerceDetailedArchRingSegments: COMMERCE_ARCH_CONSTRUCTION_SEGMENTS.ring,
    commerceDetailedArchIntradosSegments: COMMERCE_ARCH_CONSTRUCTION_SEGMENTS.intrados,
    commerceDetailedArchMaximumRingChordDegrees: Number((180 / COMMERCE_ARCH_CONSTRUCTION_SEGMENTS.ring).toFixed(2)),
    commerceDetailedArchContinuityConstruction: "thirteen-segment-visible-semicircular-ring-and-glass-perimeter-with-seven-part-perpendicular-intrados-depth-preserved-across-continuous-bay-order",
    roussArchEmitterFanCount: roussArchEmitters.fan,
    robertsonArchEmitterFanCount: robertsonArchEmitters.fan,
    cobbArchEmitterFanCount: cobbArchEmitters.fan,
    shumwayArchEmitterFanCount: shumwayArchEmitters.fan,
    roussArchEmitterRingCount: roussArchEmitters.ring,
    robertsonArchEmitterRingCount: robertsonArchEmitters.ring,
    cobbArchEmitterRingCount: cobbArchEmitters.ring,
    shumwayArchEmitterRingCount: shumwayArchEmitters.ring,
    robertsonContinuousCourtOrderChains: robertsonCounts.continuousChains,
    robertsonContinuousCourtOrderFragments: robertsonCounts.continuousFragments,
    robertsonLongestContinuousCourtOrderSpanMeters: robertsonCounts.longestContinuousSpanMeters,
    robertsonUpperOrderPilasters: robertsonCounts.upperOrderPilasters,
    robertsonContinuousBayPitchMeters: 3.35,
    robertsonEntrancePortalBackingOutwardMeters: ROBERTSON_PORTAL_DEPTH_CONSTRUCTION.backingOutwardMeters,
    robertsonEntrancePortalGlazingOutwardMeters: ROBERTSON_PORTAL_DEPTH_CONSTRUCTION.glazingOutwardMeters,
    robertsonEntrancePortalMasonryFaceOutwardMeters: ROBERTSON_PORTAL_DEPTH_CONSTRUCTION.masonryFaceOutwardMeters,
    robertsonEntrancePortalCasingFaceOutwardMeters: ROBERTSON_PORTAL_DEPTH_CONSTRUCTION.casingFaceOutwardMeters,
    robertsonEntrancePortalCapFaceOutwardMeters: ROBERTSON_PORTAL_DEPTH_CONSTRUCTION.capFaceOutwardMeters,
    robertsonEntrancePortalMinimumGlazingToMasonrySeparationMeters: ROBERTSON_PORTAL_DEPTH_CONSTRUCTION.minimumGlazingToMasonrySeparationMeters,
    robertsonEntrancePortalNoCoplanarStickerEpsilonMeters: ROBERTSON_PORTAL_DEPTH_CONSTRUCTION.minimumCasingProudSeparationMeters,
    robertsonEntrancePortalMinimumContinuousReturnDepthMeters: ROBERTSON_PORTAL_DEPTH_CONSTRUCTION.minimumContinuousReturnDepthMeters,
    robertsonEntrancePortalPaneCount: robertsonCounts.entrancePortalPaneCount,
    robertsonEntrancePortalVerticalDivisions: robertsonCounts.entrancePortalVerticalDivisions,
    robertsonEntrancePortalHorizontalDivisions: robertsonCounts.entrancePortalHorizontalDivisions,
    robertsonEntrancePortalConstruction: "recessed-dark-backing-separate-door-sidelight-transom-panes-behind-deep-projected-masonry-precast-frame-continuous-jamb-head-threshold-returns-layered-casing-and-cap-no-coplanar-sticker",
    commerceCourtOrderFacadeTreatment: "continuous-collinear-chain-grid-full-measured-fragment-spans-no-12-meter-truncation",
    roussRobertsonCourtOrderProvenance: "measured:OSM-footprint-fragments-and-wall-heights;derived:continuous-3.35m-bay-phase-across-collinear-fragments;evidence-bounded-inference:lower-arch-order-upper-pilaster-rhythm-and-intrados-depth-from-registered-RoussHall03-reference-no-vendored-image",
    robertsonSingleScalarMeasuredHeightExempt: true,
    cobbPreservedHospitalDriveBar: true,
    cobbSolariumLaylight: false,
    cobbMeasuredWallHeightMeters: MEASURED_BUILDING_HEIGHT_BY_ID.get(COMMERCE_PRECINCT_BUILDING_IDS.cobb)?.heightMeters ?? 0,
    commerceEntranceStairFlights: commerceStairConstructionTally.flights,
    commerceEntranceStairTreads: commerceStairConstructionTally.treads,
    commerceEntranceStairRisers: commerceStairConstructionTally.risers,
    commerceEntranceStairSideCheekPlanes: commerceStairConstructionTally.sideCheekPlanes,
    commerceEntranceStairBottomLandings: commerceStairConstructionTally.bottomLandings,
    commerceEntranceStairIntermediateLandings: commerceStairConstructionTally.intermediateLandings,
    commerceEntranceStairMaximumRiserMeters: Number(commerceStairConstructionTally.maximumRiserMeters.toFixed(3)),
    commerceEntranceStairMinimumTreadDepthMeters: Number(commerceStairConstructionTally.minimumTreadDepthMeters.toFixed(3)),
    commerceEntranceStairConstruction: "separate-mineral-tread-planes-full-height-risers-stepped-side-cheeks-bottom-landing-plinths-and-terrain-contact",
    commerceEntranceStairEvidence: "measured:terrain-height-difference-and-authored-threshold-footprint;derived:riser-count-and-landing-spacing;evidence-bounded-inference:mineral-tread-riser-cheek-and-plinth-proportions",
    cobbCourtyardBayPitchDerived: cobbCounts.courtyardBayPitchDerived,
    cobbCourtyardBayCount: cobbCounts.courtyardBays,
    shumwayJpaBayCount: shumwayCounts.jpaBays,
    shumwayJpaRectangularMultilightWindowCount: shumwayCounts.rectangularWindows,
    shumwayJpaArchedWindowCount: shumwayArchEmitters.ring,
    shumwaySemicircularArchEmitterCount: shumwayArchEmitters.fan + shumwayArchEmitters.ring,
    shumwayRectilinearPrecastPierSpandrelFrameHierarchy: true,
    shumwayEntryPortalBackingOutwardMeters: SHUMWAY_ENTRY_PORTAL_DEPTH_CONSTRUCTION.backingOutwardMeters,
    shumwayEntryPortalGlazingOutwardMeters: SHUMWAY_ENTRY_PORTAL_DEPTH_CONSTRUCTION.glazingOutwardMeters,
    shumwayEntryPortalMasonryFaceOutwardMeters: SHUMWAY_ENTRY_PORTAL_DEPTH_CONSTRUCTION.masonryFaceOutwardMeters,
    shumwayEntryPortalCasingFaceOutwardMeters: SHUMWAY_ENTRY_PORTAL_DEPTH_CONSTRUCTION.casingFaceOutwardMeters,
    shumwayEntryPortalCapFaceOutwardMeters: SHUMWAY_ENTRY_PORTAL_DEPTH_CONSTRUCTION.capFaceOutwardMeters,
    shumwayEntryPortalMinimumContinuousReturnDepthMeters: SHUMWAY_ENTRY_PORTAL_DEPTH_CONSTRUCTION.minimumContinuousReturnDepthMeters,
    shumwayEntryPortalPaneCount: shumwayCounts.entryPortalPaneCount,
    shumwayEntryPortalVerticalDivisions: shumwayCounts.entryPortalVerticalDivisions,
    shumwayEntryPortalHorizontalDivisions: shumwayCounts.entryPortalHorizontalDivisions,
    shumwayEntryPortalConstruction: "rectilinear-classical-opaque-masonry-precast-frame-continuous-jamb-head-threshold-returns-separate-door-sidelight-transom-panes-ordered-noncoplanar-depth-layers",
    shumwayOpeningEvidenceClassification: "measured:OSM-footprint-wall-height-and-entry-anchor;derived:five-bay-four-level-opening-grid;qualitative-reference:RAMSA-UVA-rectangular-multilight-precast-and-classical-entry-photographs;bounded-inference:muntin-spacing-casing-size-portal-projection-no-surveyed-fenestration-count",
    shumwayCrescentAtriumGlassSegments: shumwayCounts.crescentSegments,
    shumwayCrescentAtriumGlassRows: shumwayCounts.crescentRows,
    shumwayCrescentAtriumMaximumGlassHeightMeters: shumwayCounts.crescentMaximumGlassHeight,
    commerceOrdinaryShellConflictMasks: ordinaryShellConflictMaskCount,
    shumwayMeasuredWallHeightMeters: MEASURED_BUILDING_HEIGHT_BY_ID.get(COMMERCE_PRECINCT_BUILDING_IDS.shumway)?.heightMeters ?? 0,
    accessibleGradeTerraceEdges: publicRealm.terraceEdgeSegments,
    commercePublicRealm: true,
    ruppelDrivePedestrianPrecinctWayId: "w19779353",
    ruppelDriveSurfaceReplacement: "measured-centerline-retained-asphalt-road-material-replaced-by-inferred-unit-paver-precinct",
    measuredConnectorWalkOverlayWayId: "w273581525",
    cobbShumwaySharedCourtyardContinuousSurfaceTriangles: publicRealm.courtyardSurfaceTriangles,
    cobbShumwaySharedCourtyardArrisEdges: publicRealm.courtyardArrisEdges,
    cobbShumwaySharedCourtyardCopingSegments: publicRealm.courtyardCopingSegments,
    cobbShumwaySharedCourtyardRetainingWallHeightMax: publicRealm.courtyardRetainingWallHeightMax,
    cobbShumwaySharedCourtyardTerraceDatum: publicRealm.courtyardTerraceDatum,
    cobbShumwaySharedCourtyardMaxWalkableSurfaceGradient: publicRealm.courtyardMaxWalkableSurfaceGradient,
    cobbShumwayCourtSurfaceEvidence: "dominant-variegated-small-unit-brick-herringbone-fields-inferred-0.1x0.2m-domino-units-shader-owned;pale-large-format-slab-bands-crossbands-aprons-inferred-not-measured;continuous-level-mineral-terrace-plate-and-macroscopic-material-edges-geometric-shared-terrace-model;no-raw-steepness-deletion-or-conversion-anywhere;severe-outer-margins-retained-by-owned-vertical-arrises-with-coping-not-paved;exact-brick-slab-joint-width-depth-fill-drainage-and-utility-layout-unresolved",
    cobbShumwayCourtyardThresholds: publicRealm.courtyardThresholds,
    shumwayCourtyardTwoStoryAtriumEdges: publicRealm.shumwayAtriumEdges,
    accessibleStepFreeRouteProbePoints: 10,
    accessibleRouteUsesMeasuredStairs: false,
    accessibleRouteLengthMeters: publicRealm.routeLengthMeters,
    accessibleRouteElevationDropMeters: publicRealm.routeElevationDropMeters,
    commerceTerraceLevelCount: publicRealm.terraceLevelCount,
    commerceGardenRoomCount: publicRealm.gardenRoomCount,
    commerceTerraceEdgeSegments: publicRealm.terraceEdgeSegments,
    commerceInferredMulchedPlantingBedCount: publicRealm.gardenRoomCount,
    commerceSparseGroundedInferredShrubCount: publicRealm.shrubCount,
    commerceSparseInferredCourtyardPergolaCue: false,
    publicRealmDimensionalEvidence: "paving-unit-size-terrace-curb-height-planting-bed-size-and-mulch-form-are-inferred;OSM/building-footprints/USGS-terrain-are-measured",
    consumesBuildingFootprint: false,
  }, COMMERCE_EVIDENCE_SOURCES);
}
