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
  pushBalustrade,
  pushCorniceBand,
  pushFacadeBox,
  pushGlassGrid,
  pushOrientedPedimentFace,
  pushOrientedSteps,
  pushPanel,
  pushSimpleColumn,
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

  // Dark backing and shallow masonry returns make the aperture read as a
  // recessed hole in the wall even though the collision-safe ordinary mass is
  // not cut. The perpendicular returns—not a thicker white sticker—carry the
  // close-range depth cue.
  pushPanel(solid, edge, along, centerY, width + 0.1, height + 0.1, MASKED_OPENING_BACKING_OUT, OPENING_SHADOW, 0.66);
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
  pushPanel(solid, edge, along, centerY, width + 0.1, height + 0.1, MASKED_OPENING_BACKING_OUT, OPENING_SHADOW, 0.64);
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
  const glassOut = 0.24 + Math.max(0, revealDepth - 0.32) * 0.25;
  const trimOut = wallOut + revealDepth;
  const centerY = baseY + rectangularHeight / 2;

  // Recessed dark rectangular and semicircular backing, then real perimeter
  // depth. The semicircular fan follows the arch instead of squaring off the
  // loggia opening with a white pasted rectangle.
  pushPanel(solid, edge, along, centerY, width + 0.08, rectangularHeight + 0.06, MASKED_OPENING_BACKING_OUT, OPENING_SHADOW, 0.64);
  pushArchFan(solid, edge, along, springY, radius, MASKED_OPENING_BACKING_OUT, OPENING_SHADOW, 5, 0.6);
  for (const side of [-1, 1]) {
    pushFacadeVerticalReveal(solid, edge, along + side * radius, baseY, springY, wallOut, trimOut, BRICK_DARK, side as -1 | 1);
  }
  pushFacadeHorizontalReveal(solid, edge, along, width, baseY, wallOut, trimOut, BRICK_DARK, true, 0.72);

  pushPanel(glazing, edge, along, centerY, width, rectangularHeight, glassOut, glassHex, 0.84);
  pushArchFan(glazing, edge, along, springY, radius * 0.96, glassOut, glassHex, 5, 0.84);

  for (const side of [-1, 1]) {
    pushPanel(solid, edge, along + side * (radius + 0.055), baseY + rectangularHeight / 2, 0.11, rectangularHeight + 0.08, trimOut, trimHex, 0.97);
  }
  pushArchRing(solid, edge, along, springY, radius * 0.98, radius + 0.16, trimOut + 0.004, trimHex, 7);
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

function decorateRouss(building: WorldBuilding, solid: Sink, glazing: Sink, baseY: number, terrain?: TerrainSampler): void {
  const edges = facadeEdges(building.footprint);
  const front = nearestLongEdge(edges, -76.9, 300.8, 8);
  if (!front) return;
  const wallHeight = wallHeightFor(building);
  const usable = Math.min(front.length * 0.88, 22.5);

  pushFacadeBox(solid, front, 0, 0.0, usable, 0.16, baseY - 0.06, baseY + 0.48, STONE);
  pushLayeredCornice(solid, front, 0, usable + 0.4, baseY + wallHeight - 0.48, COLUMN_WHITE);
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
  const entryThresholdGrade = edgeGradeY(front, baseY, terrain, 0, 0.35);
  pushTerrainMediatedEntranceSteps(solid, front, 0, 8.6, 2.4, porticoBase, CONCRETE, terrain);

  // Flanking windows snap to the committed 3.35 m Rouss bay grid family;
  // the center lower bay remains reserved for the recessed portico door.
  // Continuous row masks are limited to composed rows and suppress ordinary
  // shell striping before the deeper sash construction is rebuilt.
  for (const floorY of [baseY + 1.92, baseY + 5.37]) {
    pushMasonryRowMask(solid, front, 0, usable - 0.25, floorY, 2.28, CONFLICT_MASK_BRICK);
    for (const along of [-6.7, -3.35, 3.35, 6.7]) {
      pushSashWindow(solid, glazing, front, along, floorY, 1.08, 1.72, COLUMN_WHITE, COMMERCE_GLASS);
    }
  }
  pushSashWindow(solid, glazing, front, 0, baseY + 5.37, 1.08, 1.72, COLUMN_WHITE, COMMERCE_GLASS);
  // The measured 9.7 m wall and committed 3.45 m floor pitch support a third,
  // smaller upper row. Masking this row also suppresses the otherwise exposed
  // ordinary rectangular/striped family in the close portico view.
  pushMasonryRowMask(solid, front, 0, usable - 0.25, baseY + 8.82, 2.2, CONFLICT_MASK_BRICK);
  for (const along of [-6.7, -3.35, 0, 3.35, 6.7]) {
    pushSashWindow(solid, glazing, front, along, baseY + 8.82, 0.98, 1.45, COLUMN_WHITE, COMMERCE_GLASS);
  }
  for (const along of [-usable / 2 + 0.35, usable / 2 - 0.35]) {
    pushFacadeBox(solid, front, along, 0.03, 0.34, 0.18, baseY + 0.48, baseY + wallHeight - 0.5, COLUMN_WHITE);
  }

  const northRange = nearestLongEdge(edges, -62.2, 265.6, 8);
  if (northRange) {
    const rangeWidth = Math.min(northRange.length * 0.78, 13.5);
    pushFacadeBox(solid, northRange, 0, 0, rangeWidth, 0.14, baseY - 0.05, baseY + 0.42, STONE);
    pushLayeredCornice(solid, northRange, 0, rangeWidth, baseY + wallHeight - 0.48, COLUMN_WHITE);
    for (const floorY of [baseY + 1.92, baseY + 5.37]) {
      pushMasonryRowMask(solid, northRange, 0, rangeWidth - 0.25, floorY, 2.24, CONFLICT_MASK_BRICK);
      for (const along of [-3.35, 0, 3.35]) {
        pushSashWindow(solid, glazing, northRange, along, floorY, 1.02, 1.66, COLUMN_WHITE, COMMERCE_GLASS);
      }
    }
    pushMasonryRowMask(solid, northRange, 0, rangeWidth - 0.25, baseY + 8.82, 2.2, CONFLICT_MASK_BRICK);
    for (const along of [-3.35, 0, 3.35]) {
      pushSashWindow(solid, glazing, northRange, along, baseY + 8.82, 0.96, 1.42, COLUMN_WHITE, COMMERCE_GLASS);
    }
  }
}

function decorateRobertsonEdge(
  solid: Sink,
  glazing: Sink,
  edge: FacadeEdge,
  baseY: number,
  wallHeight: number,
  terrain?: TerrainSampler,
): number {
  const usable = Math.min(edge.length * 0.9, 12.0);
  const bays = Math.max(2, Math.floor(usable / 3.35));
  const [outsideX, outsideZ] = facadePoint(edge, 0, 0.65);
  const gradeY = terrain ? terrain.sampleHeight(outsideX, outsideZ) : baseY;
  const lowerY = Math.min(gradeY, baseY);
  const downhillFacade = proudEdge(edge, 0.18);
  // Row-scale masonry masks suppress the ordinary shell's rectangular
  // backing/applied-frame family before the reconstructed arcade and sash
  // openings are layered proud of them.
  pushMasonryRowMask(solid, edge, 0, usable, gradeY + 1.95, 3.34, CONFLICT_MASK_BRICK);
  pushMasonryRowMask(solid, edge, 0, usable, baseY + 5.47, 2.55, CONFLICT_MASK_BRICK);
  pushMasonryRowMask(solid, edge, 0, usable, baseY + 9.02, 2.55, CONFLICT_MASK_BRICK);
  for (let bay = 0; bay < bays; bay += 1) {
    const along = -usable / 2 + ((bay + 0.5) / bays) * usable;
    pushDetailedArchedWindow(solid, glazing, downhillFacade, along, gradeY + 0.52, 1.52, 2.08, TRIM_WHITE, COMMERCE_GLASS);
    pushSashWindow(solid, glazing, edge, along, baseY + 5.47, 1.08, 2.05, COLUMN_WHITE, COMMERCE_GLASS);
    pushSashWindow(solid, glazing, edge, along, baseY + 9.02, 1.08, 1.7, COLUMN_WHITE, COMMERCE_GLASS);
  }

  const loggiaWidth = usable * 0.88;
  pushFacadeBox(solid, edge, 0, 0.02, loggiaWidth + 0.35, 0.52, baseY + 3.78, baseY + 4.02, COLUMN_WHITE);
  for (let column = 0; column <= bays; column += 1) {
    const along = -loggiaWidth / 2 + (loggiaWidth / bays) * column;
    const [x, z] = facadePoint(edge, along, 0.18);
    pushSimpleColumn(solid, x, z, baseY + 4.0, baseY + 6.85, 0.13, COLUMN_WHITE);
  }
  pushBalustrade(solid, edge, 0, loggiaWidth + 0.3, baseY + 6.95, 0.72, COLUMN_WHITE);
  pushLayeredCornice(solid, edge, 0, usable + 0.25, baseY + wallHeight - 0.5, COLUMN_WHITE);
  pushFacadeBox(solid, edge, 0, 0.0, usable, 0.18, lowerY - 0.08, baseY + 0.42, BRICK);
  pushFacadeBox(solid, edge, 0, 0.0, usable + 0.16, 0.24, baseY + 0.38, baseY + 0.56, STONE);
  return bays;
}

function decorateRobertson(building: WorldBuilding, solid: Sink, glazing: Sink, baseY: number, terrain?: TerrainSampler): { edges: number; archedOpenings: number } {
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
  for (const edge of selected) archedOpenings += decorateRobertsonEdge(solid, glazing, edge, baseY, wallHeightFor(building), terrain);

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
    pushPanel(solid, entrance, along, entranceBase + 1.72, 4.75, 2.92, MASKED_OPENING_BACKING_OUT, OPENING_SHADOW, 0.64);
    for (const side of [-1, 1]) {
      pushFacadeVerticalReveal(solid, entrance, along + side * 2.22, entranceBase + 0.32, entranceBase + 3.02, 0.2, 0.38, BRICK_DARK, side as -1 | 1);
    }
    pushFacadeHorizontalReveal(solid, entrance, along, 4.42, entranceBase + 0.32, 0.2, 0.38, BRICK_DARK, true, 0.74);
    pushFacadeHorizontalReveal(solid, entrance, along, 4.42, entranceBase + 3.02, 0.2, 0.38, BRICK_DARK, false, 0.78);
    pushGlassGrid(solid, glazing, entrance, along, entranceBase + 0.35, 4.4, 2.65, 2, 1, STONE, COMMERCE_GLASS, 0.24);
    for (const side of [-1, 1]) {
      pushFacadeBox(solid, entrance, along + side * 2.42, 0.13, 0.38, 0.42, entranceBase + 0.18, entranceBase + 3.12, STONE);
    }
    pushFacadeBox(solid, entrance, along, 0.15, 5.18, 0.46, entranceBase + 3.0, entranceBase + 3.34, STONE);
    pushFacadeBox(solid, entrance, along, 0.18, 4.9, 0.58, entranceBase + 0.02, entranceBase + 0.18, STONE);
    pushTerrainMediatedEntranceSteps(solid, entrance, along, 5.6, 1.8, entranceBase + 0.34, CONCRETE, terrain);
  }
  return { edges: selected.length, archedOpenings };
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
    pushTerrainMediatedEntranceSteps(solid, front, 0, 5.4, 1.75, gradeY + 0.42, CONCRETE, terrain);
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

function pushTerrainMediatedEntranceSteps(
  solid: Sink,
  edge: FacadeEdge,
  along: number,
  width: number,
  depth: number,
  upperY: number,
  hex: number,
  terrain: TerrainSampler | undefined,
): void {
  const [outerX, outerZ] = facadePoint(edge, along, depth + 0.05);
  const lowerY = terrain ? terrain.sampleHeight(outerX, outerZ) : upperY - 0.6;
  // Cross-slopes are common at Commerce thresholds, but the finished stair is
  // not a terrain-following retaining fin. Use the outer walking grade for the
  // first riser and let the overlapping masonry treads mediate the rest.
  const rise = Math.max(0.24, upperY - lowerY);
  const steps = Math.max(3, Math.ceil(rise / 0.18));
  const riserHex = 0x777268;
  // Tall raised-datum flights need occasional landing depth; otherwise a
  // mathematically correct riser count compresses into a corrugated ramp.
  // Reserve half a metre at every sixth riser on long flights while keeping
  // the overall footprint bounded by the caller's explicit terrace depth.
  const landingCount = steps > 8 ? Math.floor((steps - 1) / 6) : 0;
  const treadDepth = (depth - landingCount * 0.5) / steps;
  let cursor = 0;
  for (let step = 0; step < steps; step += 1) {
    const landing = landingCount > 0 && (step + 1) % 6 === 0 && step < steps - 1;
    const runDepth = treadDepth + (landing ? 0.5 : 0);
    const progress = 1 - (step + 0.5) / steps;
    const topY = lowerY + rise * progress + 0.035;
    const innerOut = cursor;
    const outerOut = cursor + runDepth + 0.035;
    // Each masonry tread is thick enough to overlap the next riser vertically,
    // producing one stepped solid flight rather than floating ribbons. A pale
    // cap and narrow shadowed riser line keep the walking surface legible;
    // the lowest tread embeds slightly into the sampled outer grade instead of
    // extending triangular retaining fins down the cross-slope.
    pushFacadeBox(solid, edge, along, innerOut, width, runDepth + 0.06, topY - 0.32, topY, hex);
    pushFacadeHorizontalReveal(solid, edge, along, width, topY + 0.004, innerOut, outerOut, PRECAST_PALE, true, 0.98);
    pushPanel(solid, edge, along, topY - 0.045, width - 0.04, 0.045, outerOut + 0.006, riserHex, 0.9);
    cursor += runDepth;
  }
}

function decorateShumway(building: WorldBuilding, solid: Sink, glazing: Sink, baseY: number, terrain?: TerrainSampler): {
  jpaBays: number;
  archedWindows: number;
  grandClassroomCentralArch: boolean;
  crescentSegments: number;
  crescentRows: number;
  crescentMaximumGlassHeight: number;
  conflictMasks: number;
} {
  const edges = facadeEdges(building.footprint);
  const wallHeight = wallHeightFor(building);
  let jpaBays = 0;
  let archedWindows = 0;
  let conflictMasks = 0;
  let grandClassroomCentralArch = false;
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
    // rectangular trim family, while correct arched glazing and casing rebuild
    // the openings proud of the veneer. These are row bands, not a whole-wall
    // brick skin, and their dimensions are inference bounded by the measured
    // 4.1 m floor pitch.
    for (let floor = 0; floor < 4; floor += 1) {
      const rowCenter = baseY + 1.76 + floor * 4.1;
      pushMasonryRowMask(solid, front, 0, facadeWidth - 0.28, rowCenter, 3.05, CONFLICT_MASK_BRICK);
      conflictMasks += 1;
    }

    // Shallow vertical pier edges reinforce the measured five-bay rhythm and
    // terminate the veneer rows without inventing ornamental voussoirs.
    for (const boundary of [-7.8, -2.6, 2.6, 7.8]) {
      pushFacadeBox(solid, front, boundary, 0.14, 0.24, 0.2, Math.min(gradeY, baseY) - 0.08, baseY + wallHeight - 0.72, PRECAST_PALE);
    }

    for (const [bayIndex, along] of bayCenters.entries()) {
      for (let floor = 0; floor < 4; floor += 1) {
        if (bayIndex === 2 && floor === 0) continue;
        const centerY = baseY + 1.76 + floor * 4.1;
        let width = 1.82;
        let totalHeight = 2.46;
        if (bayIndex === 2) {
          width = floor === 3 ? 3.15 : 2.7;
          totalHeight = floor === 3 ? 3.0 : 2.72;
        }
        const radius = width / 2;
        const rectangularHeight = totalHeight - radius;
        const openingBase = centerY - totalHeight / 2;
        pushDetailedArchedWindow(solid, glazing, front, along, openingBase, width, rectangularHeight, PRECAST_PALE, COMMERCE_GLASS_LIT, 0.32);
        archedWindows += 1;
        if (bayIndex === 2 && floor === 3) grandClassroomCentralArch = true;
      }
    }

    // Restrained recessed glazed portal. The documented "arcade" is interior
    // sequence evidence, so no invented exterior colonnade is added; the entry
    // remains subordinate to the 19-window arched facade hierarchy. A modest
    // arched transom is construction inference and is deliberately excluded
    // from the deterministic window census.
    const portalBase = baseY + 0.2;
    pushPanel(solid, front, 0, portalBase + 1.42, 3.85, 2.95, MASKED_OPENING_BACKING_OUT, OPENING_SHADOW, 0.64);
    pushGlassGrid(solid, glazing, front, 0, portalBase, 3.35, 2.55, 3, 1, PRECAST_PALE, COMMERCE_GLASS, 0.24);
    pushArchFan(glazing, front, 0, portalBase + 2.55, 1.42, 0.205, COMMERCE_GLASS, 7, 0.84);
    pushArchRing(solid, front, 0, portalBase + 2.55, 1.39, 1.62, 0.31, PRECAST_PALE, 7);
    for (const side of [-1, 1]) {
      pushFacadeBox(solid, front, side * 1.98, 0.16, 0.34, 0.34, portalBase - 0.04, portalBase + 2.78, PRECAST_PALE);
      pushFacadeVerticalReveal(solid, front, side * 1.68, portalBase, portalBase + 2.58, 0.16, 0.34, BRICK_DARK, side as -1 | 1);
    }
    pushFacadeBox(solid, front, 0, 0.18, 4.36, 0.38, portalBase + 2.82, portalBase + 3.12, PRECAST_PALE);
    pushFacadeBox(solid, front, 0, 0.22, 4.0, 0.72, baseY + 0.04, baseY + 0.18, STONE);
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
    archedWindows,
    grandClassroomCentralArch,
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
  const byId = new Map(world.buildings.map((building) => [building.id, building]));
  const rouss = byId.get(COMMERCE_PRECINCT_BUILDING_IDS.rouss);
  const robertson = byId.get(COMMERCE_PRECINCT_BUILDING_IDS.robertson);
  const cobb = byId.get(COMMERCE_PRECINCT_BUILDING_IDS.cobb);
  const shumway = byId.get(COMMERCE_PRECINCT_BUILDING_IDS.shumway);

  if (rouss) decorateRouss(rouss, solid, glazing, baseYFor(rouss, terrain), terrain);
  const robertsonCounts = robertson
    ? decorateRobertson(robertson, solid, glazing, baseYFor(robertson, terrain), terrain)
    : { edges: 0, archedOpenings: 0 };
  const cobbCounts = cobb
    ? decorateCobb(cobb, solid, glazing, baseYFor(cobb, terrain), terrain)
    : { courtyardBays: 0, courtyardBayPitchDerived: false };
  const shumwayCounts = shumway
    ? decorateShumway(shumway, solid, glazing, baseYFor(shumway, terrain), terrain)
    : {
      jpaBays: 0,
      archedWindows: 0,
      grandClassroomCentralArch: false,
      crescentSegments: 0,
      crescentRows: 0,
      crescentMaximumGlassHeight: 0,
      conflictMasks: 0,
    };
  const publicRealm = buildCommercePublicRealm(world, solid, glazing, terrain, cobb, shumway);
  if (solid.triangleCount === 0 && glazing.triangleCount === 0) return;

  finishFabricLandmark(group, "landmark-commerce-precinct", [0, 0], solid, glazing, materials, {
    roussTempleFrontPortico: true,
    roussTetrastylePorticoColumnCount: 4,
    commerceDarkRecessedWindowConstruction: true,
    commerceFineSashGridHierarchy: true,
    roussMeasuredWallHeightMeters: MEASURED_BUILDING_HEIGHT_BY_ID.get(COMMERCE_PRECINCT_BUILDING_IDS.rouss)?.heightMeters ?? 0,
    robertsonArcadedLoggiaEdges: robertsonCounts.edges,
    robertsonArchedOpenings: robertsonCounts.archedOpenings,
    robertsonArcadeRevealDepthMeters: 0.32,
    robertsonArchedLoggiaDepthConstruction: "dark-recessed-backing-semicircular-arch-ring-and-jamb-returns",
    robertsonSingleScalarMeasuredHeightExempt: true,
    cobbPreservedHospitalDriveBar: true,
    cobbSolariumLaylight: false,
    cobbMeasuredWallHeightMeters: MEASURED_BUILDING_HEIGHT_BY_ID.get(COMMERCE_PRECINCT_BUILDING_IDS.cobb)?.heightMeters ?? 0,
    cobbCourtyardBayPitchDerived: cobbCounts.courtyardBayPitchDerived,
    cobbCourtyardBayCount: cobbCounts.courtyardBays,
    shumwayJpaBayCount: shumwayCounts.jpaBays,
    shumwayJpaArchedWindowCount: shumwayCounts.archedWindows,
    shumwayGrandClassroomCentralArch: shumwayCounts.grandClassroomCentralArch,
    shumwayLargeArchedWindowHierarchy: true,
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
    cobbShumwaySharedCourtyardPaverCells: publicRealm.courtyardPaverCells,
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
