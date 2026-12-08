import type * as THREE from "three";
import type { Vec2, WorldBuilding, WorldSnapshot } from "@/types/world";
import { BRICK, BRICK_DARK, COLUMN_WHITE, CONCRETE, STONE, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { colorRGB, createSink, pushQuad, pushTri } from "../../render/merge";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import { MEASURED_BUILDING_HEIGHT_BY_ID } from "../measured-building-evidence";
import { pushOrientedBox } from "./classical";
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
const PRECAST_PALE = 0xcfc6b5;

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
  const glassOut = 0.058;
  const trimOut = 0.112;

  // Dark backing and shallow masonry returns make the aperture read as a
  // recessed hole in the wall even though the collision-safe ordinary mass is
  // not cut. The perpendicular returns—not a thicker white sticker—carry the
  // close-range depth cue.
  pushPanel(solid, edge, along, centerY, width + 0.1, height + 0.1, wallOut, OPENING_SHADOW, 0.66);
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
  const glassOut = 0.058;
  const trimOut = 0.106;
  pushPanel(solid, edge, along, centerY, width + 0.1, height + 0.1, wallOut, OPENING_SHADOW, 0.64);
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
): void {
  const springY = baseY + rectangularHeight;
  const radius = width / 2;
  const wallOut = 0.026;
  const glassOut = 0.06;
  const trimOut = 0.112;
  const centerY = baseY + rectangularHeight / 2;

  // Recessed dark rectangular and semicircular backing, then real perimeter
  // depth. The semicircular fan follows the arch instead of squaring off the
  // loggia opening with a white pasted rectangle.
  pushPanel(solid, edge, along, centerY, width + 0.08, rectangularHeight + 0.06, wallOut, OPENING_SHADOW, 0.64);
  pushArchFan(solid, edge, along, springY, radius, wallOut, OPENING_SHADOW, 5, 0.6);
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
    pushFacadeBox(solid, edge, dentilAlong, 0.035, 0.2, 0.18, baseY, baseY + 0.18, hex, false);
  }
}

function pushLayeredCornice(
  solid: Sink,
  edge: FacadeEdge,
  along: number,
  width: number,
  baseY: number,
  hex: number,
): void {
  pushFacadeBox(solid, edge, along, 0.0, width, 0.15, baseY - 0.56, baseY - 0.1, hex);
  pushDentilCourse(solid, edge, along, Math.max(1.5, width - 0.3), baseY - 0.34, hex);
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
    pushSimpleColumn(solid, x, z, baseY + 0.22, columnTop - 0.18, 0.18, COLUMN_WHITE);
    pushColumnBaseAndCapital(solid, edge, along, depth * 0.78, baseY + 0.22, columnTop - 0.18, COLUMN_WHITE);
  }

  // Layered architrave/frieze/cornice. Shallow attached dentil blocks
  // provide scale without the cost of a full-height portico lattice.
  pushFacadeBox(solid, edge, 0, 0.04, width, depth, entablatureY, entablatureY + 0.24, COLUMN_WHITE);
  pushFacadeBox(solid, edge, 0, 0.055, width + 0.22, depth + 0.08, entablatureY + 0.22, entablatureY + 0.43, COLUMN_WHITE);
  pushFacadeBox(solid, edge, 0, 0.08, width + 0.42, depth + 0.18, entablatureY + 0.4, entablatureY + 0.57, COLUMN_WHITE);
  const dentils = 13;
  for (let index = 0; index < dentils; index += 1) {
    const along = -width * 0.43 + (width * 0.86 / (dentils - 1)) * index;
    // Dentils are attached shallow blocks at the outer cornice face, not
    // floating parallel stickers in front of the portico.
    pushFacadeBox(solid, edge, along, depth + 0.025, 0.09, 0.11, entablatureY + 0.25, entablatureY + 0.38, COLUMN_WHITE, false);
  }

  // A smaller inset triangle leaves a legible pediment border instead of the
  // former single flat white triangle. The brick inset belongs to the masonry
  // wall behind; exact carved ornament is not supported by close evidence.
  pushOrientedPedimentFace(solid, edge, 0, width + 0.42, entablatureY + 0.56, entablatureY + 1.7, depth + 0.09, COLUMN_WHITE);
  pushOrientedPedimentFace(solid, edge, 0, width - 0.92, entablatureY + 0.73, entablatureY + 1.47, depth + 0.125, BRICK);
  pushPanel(solid, edge, 0, entablatureY + 0.79, width * 0.44, 0.055, depth + 0.132, COLUMN_WHITE, 0.94);

  // Restrained dark double door with side lights deep in the portico shadow.
  pushGlassGrid(solid, glazing, edge, 0, baseY + 0.12, 2.35, 2.48, 2, 1, COLUMN_WHITE, COMMERCE_GLASS, 0.085);
}

function decorateRouss(building: WorldBuilding, solid: Sink, glazing: Sink, baseY: number, terrain?: TerrainSampler): void {
  const edges = facadeEdges(building.footprint);
  const front = nearestLongEdge(edges, -76.9, 300.8, 8);
  if (!front) return;
  const wallHeight = wallHeightFor(building);
  const usable = Math.min(front.length * 0.86, 15.5);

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
  pushTerrainContactSteps(solid, front, 0, 8.6, 2.4, 5, baseY, Math.max(0.12, porticoBase - entryThresholdGrade), STONE, terrain);

  for (const floorY of [baseY + 2.15, baseY + 5.45]) {
    for (const along of [-6.15, 6.15]) {
      pushSashWindow(solid, glazing, front, along, floorY, 1.08, 1.72, COLUMN_WHITE, COMMERCE_GLASS);
    }
  }
  // Recessed rear-wall windows remain legible between the four portico
  // columns instead of leaving the fallback wall's flat procedural stickers
  // exposed in the closest walking view. The center lower bay stays a door.
  for (const along of [-2.2, 2.2]) {
    for (const floorY of [baseY + 2.15, baseY + 5.45]) {
      pushSashWindow(solid, glazing, front, along, floorY, 1.04, 1.68, COLUMN_WHITE, COMMERCE_GLASS);
    }
  }
  pushSashWindow(solid, glazing, front, 0, baseY + 5.45, 1.08, 1.72, COLUMN_WHITE, COMMERCE_GLASS);
  for (const along of [-usable / 2 + 0.35, usable / 2 - 0.35]) {
    pushFacadeBox(solid, front, along, 0.03, 0.34, 0.18, baseY + 0.48, baseY + wallHeight - 0.5, COLUMN_WHITE);
  }

  const northRange = nearestLongEdge(edges, -62.2, 265.6, 8);
  if (northRange) {
    const rangeWidth = Math.min(northRange.length * 0.78, 13.5);
    pushFacadeBox(solid, northRange, 0, 0, rangeWidth, 0.14, baseY - 0.05, baseY + 0.42, STONE);
    pushLayeredCornice(solid, northRange, 0, rangeWidth, baseY + wallHeight - 0.48, COLUMN_WHITE);
    for (const floorY of [baseY + 2.05, baseY + 5.35]) {
      for (const along of [-4.1, 0, 4.1]) {
        pushSashWindow(solid, glazing, northRange, along, floorY, 1.02, 1.66, COLUMN_WHITE, COMMERCE_GLASS);
      }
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
): void {
  const usable = Math.min(edge.length * 0.78, 10.8);
  const bays = Math.max(2, Math.floor(usable / 3.35));
  const [outsideX, outsideZ] = facadePoint(edge, 0, 0.65);
  const gradeY = terrain ? terrain.sampleHeight(outsideX, outsideZ) : baseY;
  const lowerY = Math.min(gradeY, baseY);
  const downhillFacade = proudEdge(edge, 0.18);
  for (let bay = 0; bay < bays; bay += 1) {
    const along = -usable / 2 + ((bay + 0.5) / bays) * usable;
    pushDetailedArchedWindow(solid, glazing, downhillFacade, along, gradeY + 0.52, 1.52, 2.08, TRIM_WHITE, COMMERCE_GLASS);
    pushSashWindow(solid, glazing, edge, along, baseY + 5.28, 1.08, 2.05, COLUMN_WHITE, COMMERCE_GLASS);
    pushSashWindow(solid, glazing, edge, along, baseY + 8.15, 1.08, 1.7, COLUMN_WHITE, COMMERCE_GLASS);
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
}

function decorateRobertson(building: WorldBuilding, solid: Sink, glazing: Sink, baseY: number, terrain?: TerrainSampler): number {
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
  for (const edge of selected) decorateRobertsonEdge(solid, glazing, edge, baseY, wallHeightFor(building), terrain);

  const entrance = nearestLongEdge(edges, 1.4, 313.6, 4);
  if (entrance) {
    const entranceBase = terrain ? terrain.sampleHeight(1.4, 313.6) : baseY;
    const along = projectAlong(entrance, 1.4, 313.6);
    pushGlassGrid(solid, glazing, entrance, along, entranceBase + 0.35, 4.4, 2.65, 2, 1, STONE, COMMERCE_GLASS, 0.07);
    pushFacadeBox(solid, entrance, along, 0.02, 5.1, 0.32, entranceBase + 3.0, entranceBase + 3.32, STONE);
    pushTerrainContactSteps(solid, entrance, along, 5.6, 1.8, 4, entranceBase, 0.34, CONCRETE, terrain);
  }
  return selected.length;
}

function decorateCobb(building: WorldBuilding, solid: Sink, glazing: Sink, baseY: number, terrain?: TerrainSampler): void {
  const edges = facadeEdges(building.footprint);
  const wallHeight = wallHeightFor(building);
  const wallTop = baseY + wallHeight;
  const front = nearestLongEdge(edges, 45.3, 328.8, 8);
  if (front) {
    const usable = Math.min(front.length * 0.86, 15.2);
    const gradeY = edgeGradeY(front, baseY, terrain);
    pushFacadeBox(solid, front, 0, 0, usable, 0.17, Math.min(gradeY, baseY) - 0.06, gradeY + 0.46, STONE);
    pushLayeredCornice(solid, front, 0, usable + 0.3, wallTop - 0.5, COLUMN_WHITE);

    const colonnadeWidth = 8.4;
    const columnTop = gradeY + 9.25;
    pushGlassGrid(solid, glazing, front, 0, gradeY + 0.55, 3.6, 2.65, 2, 1, COLUMN_WHITE, COMMERCE_GLASS, 0.065);
    pushFacadeBox(solid, front, 0, 0.02, colonnadeWidth + 0.55, 1.55, columnTop, columnTop + 0.42, COLUMN_WHITE);
    for (let column = 0; column < 4; column += 1) {
      const along = -colonnadeWidth * 0.36 + (colonnadeWidth * 0.72 / 3) * column;
      const [x, z] = facadePoint(front, along, 1.08);
      pushSimpleColumn(solid, x, z, gradeY + 0.34, columnTop - 0.16, 0.19, COLUMN_WHITE);
      pushColumnBaseAndCapital(solid, front, along, 1.08, gradeY + 0.34, columnTop - 0.16, COLUMN_WHITE);
    }
    // Cobb's preserved classical front reads as a pedimented temple center in
    // the historic photographs. A brick inset keeps the white pediment as a
    // border rather than a flat pasted triangle.
    pushOrientedPedimentFace(solid, front, 0, colonnadeWidth + 0.55, columnTop + 0.42, columnTop + 1.9, 1.58, COLUMN_WHITE);
    pushOrientedPedimentFace(solid, front, 0, colonnadeWidth - 0.78, columnTop + 0.59, columnTop + 1.64, 1.605, BRICK);
    pushTerrainContactSteps(solid, front, 0, 6.6, 1.9, 4, gradeY, 0.42, STONE, terrain);
    for (const along of [-usable / 2 + 0.42, usable / 2 - 0.42]) {
      pushFacadeBox(solid, front, along, 0.018, 0.56, 0.24, gradeY + 0.35, wallTop - 0.58, COLUMN_WHITE);
    }

    for (const along of [-6.55, -4.35, -2.15, 2.15, 4.35, 6.55]) {
      pushSashWindow(solid, glazing, front, along, gradeY + 0.28, 0.95, 0.78, COLUMN_WHITE, COMMERCE_GLASS);
      pushSashWindow(solid, glazing, front, along, gradeY + 1.55, 1.12, 2.25, COLUMN_WHITE, COMMERCE_GLASS);
      pushSashWindow(solid, glazing, front, along, gradeY + 5.1, 1.12, 2.18, COLUMN_WHITE, COMMERCE_GLASS);
    }

    const [laylightX, laylightZ] = facadePoint(front, 0, -5.35);
    pushOrientedBox(solid, laylightX, laylightZ, front.tx, front.tz, 8.2, 4.3, wallTop + 1.58, wallTop + 1.78, COLUMN_WHITE);
    pushOrientedBox(glazing, laylightX, laylightZ, front.tx, front.tz, 7.5, 3.55, wallTop + 1.78, wallTop + 2.12, COMMERCE_GLASS);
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
    for (const floorY of [gradeY + 1.5, gradeY + 5.05, baseY + 9.2]) {
      for (const along of [-3.2, 3.2]) {
        pushSashWindow(solid, glazing, edge, along, floorY, 1.0, floorY === baseY + 9.2 ? 1.55 : 1.95, COLUMN_WHITE, COMMERCE_GLASS);
      }
    }
  }

  const courtyard = nearestLongEdge(edges, 38.8, 345.0, 20);
  if (courtyard) {
    const usable = Math.min(courtyard.length * 0.82, 38);
    const gradeY = edgeGradeY(courtyard, baseY, terrain);
    pushFacadeBox(solid, courtyard, 0, 0, usable, 0.15, Math.min(gradeY, baseY) - 0.06, gradeY + 0.44, STONE);
    pushLayeredCornice(solid, courtyard, 0, usable, wallTop - 0.5, COLUMN_WHITE);
    for (let bay = 0; bay < 8; bay += 1) {
      const along = -usable / 2 + ((bay + 0.5) / 8) * usable;
      pushSashWindow(solid, glazing, courtyard, along, gradeY + 1.45, 1.1, 2.05, COLUMN_WHITE, COMMERCE_GLASS);
      pushSashWindow(solid, glazing, courtyard, along, gradeY + 4.95, 1.1, 2.0, COLUMN_WHITE, COMMERCE_GLASS);
    }
  }
}

function decorateShumway(building: WorldBuilding, solid: Sink, glazing: Sink, baseY: number, terrain?: TerrainSampler): { jpaBays: number; crescentSegments: number } {
  const edges = facadeEdges(building.footprint);
  const wallHeight = wallHeightFor(building);
  let jpaBays = 0;
  const front = nearestLongEdge(edges, 28.4, 386.9, 12);
  if (front) {
    const usable = Math.min(front.length * 0.78, 19.5);
    const gradeY = edgeGradeY(front, baseY, terrain);
    jpaBays = 5;
    pushFacadeBox(solid, front, 0, 0, usable + 0.6, 0.18, Math.min(gradeY, baseY) - 0.06, gradeY + 0.58, STONE);
    pushLayeredCornice(solid, front, 0, usable + 0.7, baseY + wallHeight - 0.55, COLUMN_WHITE);
    for (let bay = 0; bay < jpaBays; bay += 1) {
      const along = -usable / 2 + ((bay + 0.5) / jpaBays) * usable;
      for (let floor = 0; floor < 4; floor += 1) {
        if (bay === 2 && floor < 3) continue;
        const centerY = gradeY + 1.78 + floor * 4.1;
        const height = floor === 3 ? 1.78 : 2.28;
        pushPrecastGridWindow(solid, glazing, front, along, centerY, 1.62, height + 0.28, 3, 4);
      }
    }
    pushPrecastGridWindow(solid, glazing, front, 0, gradeY + 5.12, 4.15, 3.35, 4, 3);
    pushGlassGrid(solid, glazing, front, 0, gradeY + 0.28, 3.55, 2.72, 3, 1, PRECAST_PALE, COMMERCE_GLASS, 0.075);
    for (const side of [-1, 1]) {
      pushFacadeBox(solid, front, side * 2.66, 0.02, 0.58, 0.56, gradeY + 0.16, gradeY + 6.62, STONE);
      pushFacadeBox(solid, front, side * 1.82, 0.01, 0.24, 0.34, gradeY + 0.18, gradeY + 3.08, STONE);
    }
    pushFacadeBox(solid, front, 0, 0.04, 6.35, 0.68, gradeY + 6.42, gradeY + 7.02, STONE);
    pushFacadeBox(solid, front, 0, 0.07, 6.72, 0.82, gradeY + 6.96, gradeY + 7.18, COLUMN_WHITE);
    pushFacadeBox(solid, front, 0, 0.03, 5.25, 0.46, gradeY + 3.12, gradeY + 3.48, STONE);
  }

  const crescentEdges = edges
    .filter((edge) => edge.length >= 2.5 && edge.length <= 8.5 && edge.x > 24 && edge.x < 45 && edge.z > 355 && edge.z < 367)
    .sort((a, b) => a.index - b.index);
  for (const edge of crescentEdges) {
    const width = edge.length * 0.94;
    const gradeY = edgeGradeY(edge, baseY, terrain);
    const baseOfGlass = gradeY + 0.28;
    const atriumHeight = Math.min(12.2, Math.max(6.8, baseY + wallHeight - gradeY - 0.7));
    pushGlassGrid(solid, glazing, edge, 0, baseOfGlass, width, atriumHeight, Math.max(1, Math.round(width / 2.1)), 3, TRIM_WHITE, COMMERCE_GLASS, 0.065);
    pushFacadeBox(solid, edge, 0, 0.0, width + 0.12, 0.13, baseOfGlass + atriumHeight - 0.04, baseOfGlass + atriumHeight + 0.22, TRIM_WHITE);
  }

  const westEdge = nearestLongEdge(edges, 4.5, 361.1, 20);
  if (westEdge) {
    const usable = Math.min(westEdge.length * 0.72, 27);
    pushLayeredCornice(solid, westEdge, 0, usable, baseY + wallHeight - 0.55, COLUMN_WHITE);
    for (let bay = 0; bay < 6; bay += 1) {
      const along = -usable / 2 + ((bay + 0.5) / 6) * usable;
      pushSashWindow(solid, glazing, westEdge, along, baseY + 11.0, 1.2, 2.15, COLUMN_WHITE, COMMERCE_GLASS);
    }
  }
  return { jpaBays, crescentSegments: crescentEdges.length };
}

export function buildCommercePrecinctLandmark(
  group: THREE.Group,
  world: WorldSnapshot,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const solid = createSink();
  const glazing = createSink();
  const byId = new Map(world.buildings.map((building) => [building.id, building]));
  const rouss = byId.get(COMMERCE_PRECINCT_BUILDING_IDS.rouss);
  const robertson = byId.get(COMMERCE_PRECINCT_BUILDING_IDS.robertson);
  const cobb = byId.get(COMMERCE_PRECINCT_BUILDING_IDS.cobb);
  const shumway = byId.get(COMMERCE_PRECINCT_BUILDING_IDS.shumway);

  if (rouss) decorateRouss(rouss, solid, glazing, baseYFor(rouss, terrain), terrain);
  const robertsonEdges = robertson ? decorateRobertson(robertson, solid, glazing, baseYFor(robertson, terrain), terrain) : 0;
  if (cobb) decorateCobb(cobb, solid, glazing, baseYFor(cobb, terrain), terrain);
  const shumwayCounts = shumway
    ? decorateShumway(shumway, solid, glazing, baseYFor(shumway, terrain), terrain)
    : { jpaBays: 0, crescentSegments: 0 };
  const publicRealm = buildCommercePublicRealm(world, solid, glazing, terrain, cobb, shumway);
  if (solid.triangleCount === 0 && glazing.triangleCount === 0) return;

  finishFabricLandmark(group, "landmark-commerce-precinct", [0, 0], solid, glazing, materials, {
    roussTempleFrontPortico: true,
    roussTetrastylePorticoColumnCount: 4,
    commerceDarkRecessedWindowConstruction: true,
    commerceFineSashGridHierarchy: true,
    roussMeasuredWallHeightMeters: MEASURED_BUILDING_HEIGHT_BY_ID.get(COMMERCE_PRECINCT_BUILDING_IDS.rouss)?.heightMeters ?? 0,
    robertsonArcadedLoggiaEdges: robertsonEdges,
    robertsonArchedLoggiaDepthConstruction: "dark-recessed-backing-semicircular-arch-ring-and-jamb-returns",
    robertsonSingleScalarMeasuredHeightExempt: true,
    cobbPreservedHospitalDriveBar: true,
    cobbSolariumLaylight: true,
    cobbMeasuredWallHeightMeters: MEASURED_BUILDING_HEIGHT_BY_ID.get(COMMERCE_PRECINCT_BUILDING_IDS.cobb)?.heightMeters ?? 0,
    shumwayRectangularJpaBays: shumwayCounts.jpaBays,
    shumwayLargePrecastGridWindowHierarchy: true,
    shumwayCrescentAtriumGlassSegments: shumwayCounts.crescentSegments,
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
    commerceSparseInferredCourtyardPergolaCue: true,
    publicRealmDimensionalEvidence: "paving-unit-size-terrace-curb-height-planting-bed-size-and-mulch-form-are-inferred;OSM/building-footprints/USGS-terrain-are-measured",
    consumesBuildingFootprint: false,
  }, COMMERCE_EVIDENCE_SOURCES);
}
