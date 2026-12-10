import type { Vec2, WorldHeightGrid, WorldInnerTerrain, WorldMeasuredStairEndpointContact, WorldTerrain } from "@/types/world";
import { createTerrainHeightReader } from "./terrain-height-storage";
import {
  COMMERCE_COURTYARD_MASKS,
  COMMERCE_TERRACE_GRADING_BANDS,
  commerceTerraceDatum,
} from "./commerce-terrace-model";

/**
 * Runtime terrain sampler shared by rendering, placement and collision.
 *
 * The heightfield is triangulated on the same diagonal as the rendered grid:
 * each cell is `(northwest, southwest, northeast)` plus
 * `(northeast, southwest, southeast)`. Sampling inside those two triangles is
 * deliberately not bilinear: a bilinear patch disagrees with the rendered mesh
 * inside every non-planar quad, which makes objects hover or sink.
 *
 * When a measured inner grid is present, the authoritative surface inside its
 * extent is the same anti-diagonal triangulation of deterministic blended
 * lattice nodes. Blend-node weights depend only on the node position inside
 * the inner rectangle: zero at the outer edge, one at `blendMeters` inward,
 * with a smoothstep transition. Pure interior cells therefore sample exactly
 * the measured inner grid, boundary nodes exactly the outer grid, and the
 * transition ring is continuous by construction.
 */
export interface TerrainSampler {
  readonly terrain: WorldTerrain | undefined;
  readonly hasTerrain: boolean;
  sampleHeight(x: number, z: number): number;
  /** Finest authoritative lattice spacing at a position, or zero without terrain. */
  cellSizeAt(x: number, z: number): number;
}


interface PreparedStairClearanceCell {
  points: readonly Vec2[];
  maxY: number;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

function prepareStairClearanceCells(terrain: WorldTerrain | undefined): PreparedStairClearanceCell[] {
  return (terrain?.measuredStairClearanceCells ?? []).flatMap((cell) => {
    if (cell.points.length < 3 || !Number.isFinite(cell.maxY)) return [];
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (const point of cell.points) {
      minX = Math.min(minX, point[0]);
      minZ = Math.min(minZ, point[1]);
      maxX = Math.max(maxX, point[0]);
      maxZ = Math.max(maxZ, point[1]);
    }
    return [{ points: cell.points, maxY: cell.maxY, minX, minZ, maxX, maxZ }];
  });
}

function pointInConvexClearanceCell(cell: PreparedStairClearanceCell, x: number, z: number): boolean {
  if (x < cell.minX - 1e-9 || x > cell.maxX + 1e-9 || z < cell.minZ - 1e-9 || z > cell.maxZ + 1e-9) return false;
  let positive = false;
  let negative = false;
  for (let index = 0; index < cell.points.length; index += 1) {
    const a = cell.points[index]!;
    const b = cell.points[(index + 1) % cell.points.length]!;
    const cross = (b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]);
    // A zero-width boundary is not construction clearance ownership. Keeping
    // a strict centimetre-scale interior preserves the exact exterior endpoint
    // contact elevation while every sampled walking-cell interior remains cut.
    if (Math.abs(cross) <= 0.015) return false;
    if (cross > 0.015) positive = true;
    else negative = true;
    if (positive && negative) return false;
  }
  return positive || negative;
}

/** Applies exact convex stair-cell construction clearance after all ordinary
 * heightfield triangulation. Lattice cutting remains the broad terrain shaping
 * pass; this final upper bound is the narrow ownership seam that prevents a
 * coarse interpolated terrain triangle or conforming hardscape cap from
 * protruding through a canonical tread/landing plate. */
function endpointContactWeight(contact: WorldMeasuredStairEndpointContact, x: number, z: number): number {
  const dx = x - contact.x;
  const dz = z - contact.z;
  const distance = Math.hypot(dx, dz);
  if (distance >= contact.radius) return 0;
  // The pad is one-sided: it owns exterior endpoint ground, never the inside of
  // the first/last canonical stair support cell. The exact cap boundary itself
  // remains endpoint contact ground at full weight.
  const outward = dx * contact.outwardX + dz * contact.outwardZ;
  if (outward < -0.012) return 0;
  const radial = 1 - distance / Math.max(1e-6, contact.radius);
  return smoothstep01(Math.max(0, Math.min(1, radial)));
}

function withMeasuredStairClearance(terrain: WorldTerrain | undefined, sample: (x: number, z: number) => number): (x: number, z: number) => number {
  const cells = prepareStairClearanceCells(terrain);
  const contacts = terrain?.measuredStairEndpointContacts ?? [];
  if (cells.length === 0 && contacts.length === 0) return sample;
  return (x, z) => {
    let height = sample(x, z);
    for (const contact of contacts) {
      const weight = endpointContactWeight(contact, x, z);
      if (weight > 0) height = height * (1 - weight) + contact.y * weight;
    }
    for (const cell of cells) {
      if (pointInConvexClearanceCell(cell, x, z)) height = Math.min(height, cell.maxY);
    }
    return height;
  };
}

export interface TerrainPad {
  /** Deterministic level pad elevation: the median perimeter sample. */
  base: number;
  min: number;
  max: number;
  /** Depth below `base` needed for skirts to remain buried at the low edge. */
  skirtDepth: number;
}

function validGrid(terrain: WorldHeightGrid): boolean {
  return (
    Number.isFinite(terrain.cellSize) &&
    terrain.cellSize > 0 &&
    Number.isInteger(terrain.cols) &&
    terrain.cols > 0 &&
    Number.isInteger(terrain.rows) &&
    terrain.rows > 0 &&
    terrain.heights.length === terrain.cols * terrain.rows
  );
}

export interface GridDimensions {
  cellSize: number;
  originX: number;
  originZ: number;
  cols: number;
  rows: number;
}

interface CellCoordinates {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  tx: number;
  tz: number;
}

function cellCoordinates(grid: GridDimensions, x: number, z: number): CellCoordinates {
  const fx = (x - grid.originX) / grid.cellSize;
  const fz = (z - grid.originZ) / grid.cellSize;
  const gx = Math.min(Math.max(fx, 0), grid.cols - 1);
  const gz = Math.min(Math.max(fz, 0), grid.rows - 1);
  const x0 = grid.cols === 1 ? 0 : Math.min(Math.floor(gx), grid.cols - 2);
  const z0 = grid.rows === 1 ? 0 : Math.min(Math.floor(gz), grid.rows - 2);
  const x1 = Math.min(x0 + 1, grid.cols - 1);
  const z1 = Math.min(z0 + 1, grid.rows - 1);
  return {
    x0,
    z0,
    x1,
    z1,
    tx: grid.cols === 1 ? 0 : gx - x0,
    tz: grid.rows === 1 ? 0 : gz - z0,
  };
}

function triangulateCell(
  h00: number,
  h10: number,
  h01: number,
  h11: number,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  tx: number,
  tz: number,
): number {
  if (x1 === x0) return h00 + (h01 - h00) * tz;
  if (z1 === z0) return h00 + (h10 - h00) * tx;
  if (tx + tz <= 1) {
    return h00 + (h10 - h00) * tx + (h01 - h00) * tz;
  }
  const u = 1 - tx;
  const v = 1 - tz;
  return h11 + (h01 - h11) * u + (h10 - h11) * v;
}

function sampleGridTriangulated(grid: WorldHeightGrid, x: number, z: number, heightAtIndex: (index: number) => number | undefined): number {
  if (grid.cols === 1 && grid.rows === 1) return heightAtIndex(0) ?? 0;
  const cell = cellCoordinates(grid, x, z);
  const row0 = cell.z0 * grid.cols;
  const row1 = cell.z1 * grid.cols;
  const h00 = heightAtIndex(row0 + cell.x0) ?? 0;
  const h10 = heightAtIndex(row0 + cell.x1) ?? h00;
  const h01 = heightAtIndex(row1 + cell.x0) ?? h00;
  const h11 = heightAtIndex(row1 + cell.x1) ?? h01;
  return triangulateCell(h00, h10, h01, h11, cell.x0, cell.z0, cell.x1, cell.z1, cell.tx, cell.tz);
}

function smoothstep01(value: number): number {
  const t = Math.min(Math.max(value, 0), 1);
  return t * t * (3 - 2 * t);
}

/**
 * Bounded construction grading for Scott Stadium.
 *
 * Evidence/contract classification:
 * - measured: the stadium center and plan frame mirror the production landmark
 *   metadata and SCOTT_STADIUM_FRAME; the raw heightfield is preserved outside
 *   the transition footprint and below the cut cap where it is already low.
 * - derived: the bowl interior is a cut/retained excavation at the playing-field
 *   datum because the measured hillside otherwise passes through the authored
 *   seating shell; the transition is applied at lattice nodes so rendering,
 *   collision, terrain conformance, and normals all share one surface.
 * - inferred: the north Hill/Brickyard pad follows the authored hill profile
 *   and pergola/brickyard extents. Its exact cross-slope and edge width are not
 *   surveyed, so the pad stays tightly bounded to the built north landscape.
 *
 * This is intentionally a grading operator, not a visual mesh hack: lattice node
 * heights are changed before triangulation, so every consumer samples the same
 * piecewise-linear terrain.
 */
export const SCOTT_TERRAIN_GRADING = {
  centerX: -894.7587712428652,
  centerZ: 514.7921566801053,
  ux: 0.9541,
  uz: -0.2994,
  vx: -0.2994,
  vz: -0.9541,
  transitionMeters: 10,
  bowlCenterV: -8,
  bowlRadiusU: 85.5,
  bowlRadiusV: 115.5,
  southPadHalfU: 58,
  southPadCenterV: -121,
  southPadHalfV: 13,
  angularFeatherDegrees: 5,
  brickyardElevation: 6.1,
  padEdgeClearance: 0.08,
} as const;

const SCOTT_NORTH_PAD_POLYGON: readonly (readonly [number, number])[] = [
  [-23, 49],
  [23, 49],
  [36, 96],
  [42, 98],
  [42, 120],
  [-42, 120],
  [-42, 98],
  [-36, 96],
];

export interface ScottTerrainGradingEvaluation {
  readonly u: number;
  readonly v: number;
  readonly rawHeight: number;
  readonly gradedHeight: number;
  readonly capWeight: number;
  readonly padWeight: number;
  readonly cutDepth: number;
  readonly fillDepth: number;
}

function scottPlanCoordinates(x: number, z: number): [u: number, v: number] {
  const dx = x - SCOTT_TERRAIN_GRADING.centerX;
  const dz = z - SCOTT_TERRAIN_GRADING.centerZ;
  return [
    dx * SCOTT_TERRAIN_GRADING.ux + dz * SCOTT_TERRAIN_GRADING.uz,
    dx * SCOTT_TERRAIN_GRADING.vx + dz * SCOTT_TERRAIN_GRADING.vz,
  ];
}

function pointInPlanPolygon(u: number, v: number, polygon: readonly (readonly [number, number])[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    if ((a[1] > v) !== (b[1] > v) && u < ((b[0] - a[0]) * (v - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function distanceToPlanPolygon(u: number, v: number, polygon: readonly (readonly [number, number])[]): number {
  let minimum = Infinity;
  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    const abu = b[0] - a[0];
    const abv = b[1] - a[1];
    const lengthSquared = abu * abu + abv * abv;
    const t = lengthSquared <= 1e-10 ? 0 : Math.min(Math.max(((u - a[0]) * abu + (v - a[1]) * abv) / lengthSquared, 0), 1);
    minimum = Math.min(minimum, Math.hypot(u - (a[0] + abu * t), v - (a[1] + abv * t)));
  }
  return minimum;
}

function transitionWeight(distanceOutside: number, transitionMeters: number = SCOTT_TERRAIN_GRADING.transitionMeters): number {
  if (distanceOutside <= 0) return 1;
  if (distanceOutside >= transitionMeters) return 0;
  return 1 - smoothstep01(distanceOutside / transitionMeters);
}

function roundedRectangleDistance(u: number, v: number, centerU: number, centerV: number, halfU: number, halfV: number): number {
  const du = Math.abs(u - centerU) - halfU;
  const dv = Math.abs(v - centerV) - halfV;
  const outside = Math.hypot(Math.max(du, 0), Math.max(dv, 0));
  const inside = Math.min(Math.max(du, dv), 0);
  return outside + inside;
}

function horseshoeAngularWeight(degrees: number): number {
  // The authored seating arc is 142°..398°. A five-degree feather into the
  // open north gap avoids a knife-edge terrain seam beside the tapered end caps.
  const openBoundaryA = 46;
  const openBoundaryB = 134;
  if (degrees <= openBoundaryA || degrees >= openBoundaryB) return 1;
  const distanceIntoOpening = Math.min(degrees - openBoundaryA, openBoundaryB - degrees);
  if (distanceIntoOpening >= SCOTT_TERRAIN_GRADING.angularFeatherDegrees) return 0;
  return 1 - smoothstep01(distanceIntoOpening / SCOTT_TERRAIN_GRADING.angularFeatherDegrees);
}

function northPadProfile(v: number): number {
  const t = Math.min(Math.max((v - 49) / 47, 0), 1);
  const hillSurface = 0.28 + (6.0 - 0.28) * Math.pow(t, 1.12);
  const hillSupport = hillSurface - SCOTT_TERRAIN_GRADING.padEdgeClearance;
  const terraceBlend = smoothstep01((v - 96) / 4);
  return hillSupport + (SCOTT_TERRAIN_GRADING.brickyardElevation - hillSupport) * terraceBlend;
}

/** Evaluates the bounded Scott grading operation for one lattice-node/world position. */
export function evaluateScottTerrainGrading(x: number, z: number, rawHeight: number, datum: number): ScottTerrainGradingEvaluation {
  const [u, v] = scottPlanCoordinates(x, z);
  if (Math.abs(u) > 104 || v < -145 || v > 132) {
    return { u, v, rawHeight, gradedHeight: rawHeight, capWeight: 0, padWeight: 0, cutDepth: 0, fillDepth: 0 };
  }

  const normalizedBowlRadius = Math.hypot(
    u / SCOTT_TERRAIN_GRADING.bowlRadiusU,
    (v - SCOTT_TERRAIN_GRADING.bowlCenterV) / SCOTT_TERRAIN_GRADING.bowlRadiusV,
  );
  const bowlDistanceOutside = Math.max(0, normalizedBowlRadius - 1) * Math.min(SCOTT_TERRAIN_GRADING.bowlRadiusU, SCOTT_TERRAIN_GRADING.bowlRadiusV);
  const thetaDegrees = ((Math.atan2((v - SCOTT_TERRAIN_GRADING.bowlCenterV) / SCOTT_TERRAIN_GRADING.bowlRadiusV, u / SCOTT_TERRAIN_GRADING.bowlRadiusU) * 180) / Math.PI + 360) % 360;
  const bowlCapWeight = transitionWeight(bowlDistanceOutside) * horseshoeAngularWeight(thetaDegrees);
  const southDistance = roundedRectangleDistance(u, v, 0, SCOTT_TERRAIN_GRADING.southPadCenterV, SCOTT_TERRAIN_GRADING.southPadHalfU, SCOTT_TERRAIN_GRADING.southPadHalfV);
  const capWeight = Math.max(bowlCapWeight, transitionWeight(Math.max(0, southDistance)));

  let graded = rawHeight;
  if (capWeight > 0) {
    // Cut-only inside the structural horseshoe: lower measured terrain is
    // preserved, while hillside terrain that would pierce the excavated bowl is
    // capped at the field datum. The weight produces the bounded cut transition.
    const cutDesired = Math.min(rawHeight, datum);
    graded = rawHeight + (cutDesired - rawHeight) * capWeight;
  }

  const padSignedDistance = pointInPlanPolygon(u, v, SCOTT_NORTH_PAD_POLYGON)
    ? -distanceToPlanPolygon(u, v, SCOTT_NORTH_PAD_POLYGON)
    : distanceToPlanPolygon(u, v, SCOTT_NORTH_PAD_POLYGON);
  const padWeight = transitionWeight(Math.max(0, padSignedDistance));
  if (padWeight > 0) {
    // Cut-and-fill construction pad: the Hill and Brickyard are authored walking
    // surfaces, so the terrain must support them rather than merely avoid them.
    graded += (datum + northPadProfile(v) - graded) * padWeight;
  }

  return {
    u,
    v,
    rawHeight,
    gradedHeight: graded,
    capWeight,
    padWeight,
    cutDepth: Math.max(0, rawHeight - graded),
    fillDepth: Math.max(0, graded - rawHeight),
  };
}

export function gradeScottTerrainHeight(x: number, z: number, rawHeight: number, datum: number): number {
  const dx = x - SCOTT_TERRAIN_GRADING.centerX;
  const dz = z - SCOTT_TERRAIN_GRADING.centerZ;
  const u = dx * SCOTT_TERRAIN_GRADING.ux + dz * SCOTT_TERRAIN_GRADING.uz;
  const v = dx * SCOTT_TERRAIN_GRADING.vx + dz * SCOTT_TERRAIN_GRADING.vz;
  // Most heightfield lattice nodes are far from Scott; avoid allocating an
  // evidence object for them in geometry construction hot paths.
  if (Math.abs(u) > 104 || v < -145 || v > 132) return rawHeight;
  return evaluateScottTerrainGrading(x, z, rawHeight, datum).gradedHeight;
}


/**
 * Narrow measured-circulation grading for the New Cabell courtyard.
 *
 * Unlike a courtyard-wide landform cap, this operator is confined to the two
 * measured footway/connector corridors and the two measured stair corridors. Its
 * lateral footprint is deliberately close to the measured two-metre walking
 * construction; outside that narrow cut/fill corridor the planted or natural
 * grade remains authoritative. The footway
 * is a cut-and-fill support surface because its visible paving is the terrain-
 * conforming collision surface. The stairs are cut-only clearance/support
 * corridors: their open industrial treads and stringers are structural, while
 * natural terrain is preserved wherever it already lies below the flight.
 */
export const NEW_CABELL_WALKWAY_TERRAIN_GRADING = {
  footwayHalfWidthMeters: 1.04,
  footwayTransitionMeters: 1.8,
  stairHalfWidthMeters: 1.28,
  stairTransitionMeters: 0.9,
  stairOpenStructureGapMeters: 0.12,
  stairEndContactMeters: 1.8,
  courtyardFloorElevation: -14.62,
  courtyardTransitionMeters: 2.65,
} as const;

/**
 * Inferred lower-court regrade boundary, tightly inside the Old/New Cabell U.
 * The curved footway and stair centerlines remain measured; only the enclosed
 * court floor inside this polygon is smoothed to the walking surface datum.
 * The outer south slope is far outside the bounded transition.
 */
export const NEW_CABELL_COURTYARD_POLYGON: readonly (readonly [number, number])[] = Object.freeze([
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
]);

interface NewCabellProfileNode {
  readonly x: number;
  readonly z: number;
  readonly elevation: number;
}

const ncNode = (x: number, z: number, elevation: number): NewCabellProfileNode => ({ x, z, elevation });

// Exact measured OSM vertices from w879956821 followed by w879956819. The
// absolute elevations are a smoothed construction profile derived from the
// measured terrain contact, not a courtyard-wide pad datum.
export const NEW_CABELL_CURVED_WALKWAY_PROFILE: readonly NewCabellProfileNode[] = Object.freeze([
  ncNode(-159.4, 316.2, -14.602),
  ncNode(-158.9, 317.4, -14.612),
  ncNode(-155.3, 321.8, -14.625),
  ncNode(-150.9, 325.5, -14.63),
  ncNode(-145.7, 329.0, -14.625),
  ncNode(-140.8, 331.9, -14.62),
  ncNode(-136.1, 333.1, -14.62),
  ncNode(-130.9, 334.2, -14.62),
  ncNode(-123.6, 334.9, -14.615),
  ncNode(-118.4, 334.3, -14.59),
  ncNode(-116.4, 332.1, -14.3295),
]);

// Exact measured straight-stair endpoints from w879956822. The east measured
// switchback is intentionally absent here: its walking support is the shared
// analytic measured-stair partition/runtime clearance contract, not a second
// linear-chainage stair engine embedded in terrain grading.

// w879956818 is short but important: it is the measured connector from the
// upper north edge into the curved court walkway. Its centerline is preserved
// exactly. The upper contact is a retained construction elevation rather than
// the raw one-metre terrain pit; this keeps the short connector walkable while
// the edge closure remains narrow and no broad terrace is implied.
export const NEW_CABELL_NORTH_CONNECTOR_PROFILE: readonly NewCabellProfileNode[] = Object.freeze([
  ncNode(-141.5, 333.7, -14.95),
  ncNode(-140.8, 331.9, -14.62),
]);

// Short measured upper-landing connectors for the west stair. They are not a
// courtyard plaza: the first is a level landing link and the second follows the
// measured footway down the natural slope at a gentle walking grade.
export const NEW_CABELL_WEST_UPPER_CONNECTOR_PROFILE: readonly NewCabellProfileNode[] = Object.freeze([
  ncNode(-153.5, 302.5, -12.0275),
  ncNode(-154.7, 301.8, -12.0275),
]);
export const NEW_CABELL_WEST_UPPER_FOOTWAY_PROFILE: readonly NewCabellProfileNode[] = Object.freeze([
  ncNode(-154.7, 301.8, -12.0275),
  ncNode(-155.7, 301.4, -11.94),
  ncNode(-160, 311.5, -11.5),
  ncNode(-160.9, 311.2, -11.49),
]);

export const NEW_CABELL_WEST_STAIR_PROFILE: readonly NewCabellProfileNode[] = Object.freeze([
  ncNode(-159.4, 316.2, -14.602),
  ncNode(-153.5, 302.5, -12.0275),
]);



const NEW_CABELL_STAIR_LANDING_PADS = Object.freeze([
  { x: -159.4, z: 316.2, radius: 1.55, elevation: -14.602 },
  { x: -153.5, z: 302.5, radius: 1.7, elevation: -12.0275 },
  { x: -116.4, z: 332.1, radius: 0.18, transitionMeters: 0.32, elevation: -14.3295 },
  { x: -98.9, z: 325.5, radius: 0.18, transitionMeters: 0.32, elevation: -8.161 },
]);

interface ProfileSample {
  readonly distance: number;
  readonly elevation: number;
  readonly chainage: number;
  readonly length: number;
}

function sampleProfileCorridor(x: number, z: number, profile: readonly NewCabellProfileNode[]): ProfileSample | null {
  if (profile.length < 2) return null;
  let best: ProfileSample | null = null;
  let chainageBefore = 0;
  let totalLength = 0;
  for (let index = 0; index < profile.length - 1; index += 1) {
    totalLength += Math.hypot(profile[index + 1]!.x - profile[index]!.x, profile[index + 1]!.z - profile[index]!.z);
  }
  for (let index = 0; index < profile.length - 1; index += 1) {
    const a = profile[index]!;
    const b = profile[index + 1]!;
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const lengthSquared = abx * abx + abz * abz;
    const segmentLength = Math.sqrt(lengthSquared);
    const t = lengthSquared <= 1e-10 ? 0 : Math.min(Math.max(((x - a.x) * abx + (z - a.z) * abz) / lengthSquared, 0), 1);
    const px = a.x + abx * t;
    const pz = a.z + abz * t;
    const distance = Math.hypot(x - px, z - pz);
    const chainage = chainageBefore + segmentLength * t;
    const elevation = a.elevation + (b.elevation - a.elevation) * t;
    if (!best || distance < best.distance) best = { distance, elevation, chainage, length: totalLength };
    chainageBefore += segmentLength;
  }
  return best;
}

export interface NewCabellWalkwayTerrainGradingEvaluation {
  readonly rawHeight: number;
  readonly gradedHeight: number;
  readonly courtyardWeight: number;
  readonly footwayWeight: number;
  readonly stairWeight: number;
  readonly cutDepth: number;
  readonly fillDepth: number;
}

/** Evaluates the narrow New Cabell measured-circulation grading operator. */
export function evaluateNewCabellWalkwayTerrainGrading(x: number, z: number, rawHeight: number): NewCabellWalkwayTerrainGradingEvaluation {
  let graded = rawHeight;
  let courtyardWeight = 0;
  let footwayWeight = 0;
  let stairWeight = 0;

  // First establish the coherent enclosed lower-court landform. This is a
  // bounded cut/fill floor, not a landscape-scale terrace: the measured
  // footway and stair corridor operators below still run afterward and exact
  // measured circulation support therefore wins wherever they overlap.
  const insideCourtyard = pointInPlanPolygon(x, z, NEW_CABELL_COURTYARD_POLYGON);
  const courtyardDistance = distanceToPlanPolygon(x, z, NEW_CABELL_COURTYARD_POLYGON);
  courtyardWeight = transitionWeight(insideCourtyard ? 0 : courtyardDistance, NEW_CABELL_WALKWAY_TERRAIN_GRADING.courtyardTransitionMeters);
  if (courtyardWeight > 0) {
    graded += (NEW_CABELL_WALKWAY_TERRAIN_GRADING.courtyardFloorElevation - graded) * courtyardWeight;
  }

  let footwayTarget: { weight: number; elevation: number } | null = null;
  for (const profile of [NEW_CABELL_CURVED_WALKWAY_PROFILE, NEW_CABELL_NORTH_CONNECTOR_PROFILE, NEW_CABELL_WEST_UPPER_CONNECTOR_PROFILE, NEW_CABELL_WEST_UPPER_FOOTWAY_PROFILE] as const) {
    const footway = sampleProfileCorridor(x, z, profile);
    if (!footway) continue;
    const weight = transitionWeight(
      Math.max(0, footway.distance - NEW_CABELL_WALKWAY_TERRAIN_GRADING.footwayHalfWidthMeters),
      NEW_CABELL_WALKWAY_TERRAIN_GRADING.footwayTransitionMeters,
    );
    if (weight > 0 && (!footwayTarget || weight > footwayTarget.weight)) {
      footwayTarget = { weight, elevation: footway.elevation };
    }
  }
  if (footwayTarget) {
    footwayWeight = footwayTarget.weight;
    graded += (footwayTarget.elevation - graded) * footwayWeight;
  }

  for (const profile of [NEW_CABELL_WEST_STAIR_PROFILE] as const) {
    const stair = sampleProfileCorridor(x, z, profile);
    if (!stair) continue;
    const weight = transitionWeight(
      Math.max(0, stair.distance - NEW_CABELL_WALKWAY_TERRAIN_GRADING.stairHalfWidthMeters),
      NEW_CABELL_WALKWAY_TERRAIN_GRADING.stairTransitionMeters,
    );
    if (weight <= 0) continue;
    // The straight west open stair needs continuous clearance below its chord,
    // not a solid fill ribbon. Near both ends the cap returns to exact contact
    // so the flight lands cleanly; away from the ends a shallow construction gap
    // preserves the open industrial section. Existing lower natural terrain is retained.
    const endDistance = Math.min(stair.chainage, stair.length - stair.chainage);
    const endContact = 1 - smoothstep01(endDistance / NEW_CABELL_WALKWAY_TERRAIN_GRADING.stairEndContactMeters);
    const gap = NEW_CABELL_WALKWAY_TERRAIN_GRADING.stairOpenStructureGapMeters * (1 - endContact);
    const clearanceHeight = stair.elevation - gap;
    const desired = Math.min(graded, clearanceHeight);
    graded += (desired - graded) * weight;
    stairWeight = Math.max(stairWeight, weight);
  }

  // Small exact-contact landing discs close the bottom/top of each measured
  // flight. They are construction landings, not terraces or a second stair
  // engine: outside these radii the stair operator is cut-only and the
  // surrounding natural slope is preserved.
  for (const pad of NEW_CABELL_STAIR_LANDING_PADS) {
    const distance = Math.hypot(x - pad.x, z - pad.z);
    const weight = transitionWeight(Math.max(0, distance - pad.radius), "transitionMeters" in pad ? pad.transitionMeters : 1.15);
    if (weight > 0) {
      graded += (pad.elevation - graded) * weight;
      stairWeight = Math.max(stairWeight, weight);
    }
  }

  return {
    rawHeight,
    gradedHeight: graded,
    courtyardWeight,
    footwayWeight,
    stairWeight,
    cutDepth: Math.max(0, rawHeight - graded),
    fillDepth: Math.max(0, graded - rawHeight),
  };
}

/**
 * Exact construction-contact controls shared with the measured-stair compiler.
 * They are endpoint elevations only, not a chainage walking engine: interior
 * support and clearance remain owned by the analytic partition/runtime cut.
 */
export function newCabellMeasuredStairEndpointControlHeight(x: number, z: number): number | null {
  if (Math.hypot(x + 116.4, z - 332.1) <= 0.03) return -14.3295;
  if (Math.hypot(x + 98.9, z - 325.5) <= 0.03) return -8.161;
  return null;
}

export function gradeNewCabellWalkwayTerrainHeight(x: number, z: number, rawHeight: number): number {
  // Conservative world-space bounds cover only the U-shaped court, measured
  // stair corridors, and their narrow transitions. The outer south slope is
  // deliberately outside this operator and remains natural terrain.
  if (x < -164 || x > -94 || z < 297 || z > 340) return rawHeight;
  return evaluateNewCabellWalkwayTerrainGrading(x, z, rawHeight).gradedHeight;
}

/**
 * Bounded Commerce court terrace construction grading.
 *
 * Evidence/contract classification:
 * - derived: inside the shared terrace-model construction footprint (the
 *   authored court masks plus the frozen measured-contact band zones), the
 *   finished mineral plate is a level planar terrace at the shared datum.
 *   Raw terrain is cut-only down to the construction subgrade so the lattice
 *   can never pierce the plate; lower natural terrain is preserved exactly.
 * - inferred: a narrow 1.2 m transition feather outside the footprint blends
 *   the cut back to natural grade. This is not a broad landform rewrite: the
 *   operator is bounded to the court construction locality and is cut-only.
 *
 * The datum is seeded deterministically from raw lattice probes by the shared
 * terrace model, so there is no circular dependency on graded heights.
 */
export const COMMERCE_TERRACE_GRADING = {
  subgradeDropMeters: 0.1,
  transitionMeters: 1.2,
  minX: 6,
  maxX: 64,
  minZ: 330,
  maxZ: 372,
} as const;

interface CommerceGradingRingPrepared {
  ring: readonly (readonly number[] | Vec2)[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function prepareCommerceGradingRing(ring: readonly (readonly number[] | Vec2)[]): CommerceGradingRingPrepared {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const point of ring) {
    minX = Math.min(minX, point[0]!);
    maxX = Math.max(maxX, point[0]!);
    minZ = Math.min(minZ, point[1]!);
    maxZ = Math.max(maxZ, point[1]!);
  }
  return { ring, minX, maxX, minZ, maxZ };
}

const COMMERCE_GRADING_RINGS_PREPARED: readonly CommerceGradingRingPrepared[] = [
  ...COMMERCE_COURTYARD_MASKS,
  ...COMMERCE_TERRACE_GRADING_BANDS,
].map((ring) => prepareCommerceGradingRing(ring as readonly (readonly number[] | Vec2)[]));

function commerceTerraceFootprintWeight(x: number, z: number): number {
  if (x < COMMERCE_TERRACE_GRADING.minX || x > COMMERCE_TERRACE_GRADING.maxX || z < COMMERCE_TERRACE_GRADING.minZ || z > COMMERCE_TERRACE_GRADING.maxZ) {
    return 0;
  }
  let best = Infinity;
  // Per-ring bounds reject nearly every ring before edge iteration; dilation
  // and the transition feather never exceed 1.8 m.
  const reach = COMMERCE_TERRACE_GRADING.transitionMeters + 0.6;
  for (const prepared of COMMERCE_GRADING_RINGS_PREPARED) {
    if (x < prepared.minX - reach || x > prepared.maxX + reach || z < prepared.minZ - reach || z > prepared.maxZ + reach) continue;
    if (pointInCommerceGradingPolygon(x, z, prepared.ring)) return 1;
    best = Math.min(best, distanceToCommerceGradingRing(x, z, prepared.ring));
  }
  if (!Number.isFinite(best)) return 0;
  // Dilated ownership: lattice nodes within 0.6 m of the footprint are cut as
  // interior nodes so narrow measured contact bands always contain cut nodes
  // and triangulated interpolation cannot pull uncut high terrain under the
  // plate. The outer transition feather still bounds grading to the footprint
  // plus a narrow margin; the operator stays cut-only.
  if (best < 0.6) return 1;
  if (best >= COMMERCE_TERRACE_GRADING.transitionMeters + 0.6) return 0;
  return 1 - smoothstep01((best - 0.6) / COMMERCE_TERRACE_GRADING.transitionMeters);
}

function pointInCommerceGradingPolygon(x: number, z: number, ring: readonly (readonly number[] | Vec2)[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i]!;
    const b = ring[j]!;
    if ((a[1]! > z) !== (b[1]! > z) && x < ((b[0]! - a[0]!) * (z - a[1]!)) / (b[1]! - a[1]!) + a[0]!) inside = !inside;
  }
  return inside;
}

function distanceToCommerceGradingRing(x: number, z: number, ring: readonly (readonly number[] | Vec2)[]): number {
  let best = Infinity;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index]!;
    const b = ring[(index + 1) % ring.length]!;
    const dx = b[0]! - a[0]!;
    const dz = b[1]! - a[1]!;
    const lengthSq = dx * dx + dz * dz;
    const t = lengthSq < 1e-12 ? 0 : Math.max(0, Math.min(1, ((x - a[0]!) * dx + (z - a[1]!) * dz) / lengthSq));
    best = Math.min(best, Math.hypot(x - (a[0]! + dx * t), z - (a[1]! + dz * t)));
  }
  return best;
}

export function gradeCommerceTerraceTerrainHeight(x: number, z: number, rawHeight: number, commerceDatum: number): number {
  if (x < COMMERCE_TERRACE_GRADING.minX || x > COMMERCE_TERRACE_GRADING.maxX || z < COMMERCE_TERRACE_GRADING.minZ || z > COMMERCE_TERRACE_GRADING.maxZ) {
    return rawHeight;
  }
  const weight = commerceTerraceFootprintWeight(x, z);
  if (weight <= 0) return rawHeight;
  // Cut-only construction grading: natural terrain already below the mineral
  // subgrade is preserved exactly, including the severe outer slopes.
  const subgrade = commerceDatum - COMMERCE_TERRACE_GRADING.subgradeDropMeters;
  const desired = Math.min(rawHeight, subgrade);
  return rawHeight + (desired - rawHeight) * weight;
}

/** Compose all bounded authored construction grading operators in one canonical order. */
export function gradeAuthoredTerrainHeight(x: number, z: number, rawHeight: number, scottDatum: number, commerceDatum: number = Number.NaN): number {
  const base = gradeNewCabellWalkwayTerrainHeight(x, z, gradeScottTerrainHeight(x, z, rawHeight, scottDatum));
  if (!Number.isFinite(commerceDatum)) return base;
  return gradeCommerceTerraceTerrainHeight(x, z, base, commerceDatum);
}

/**
 * Deterministic Commerce court terrace datum seeded from the raw ungraded
 * lattice. Every consumer (terrain grading, landmark emission, collision)
 * derives the same value, so the shared terrace model stays consistent.
 */
export function commerceTerraceDatumFromRawTerrain(terrain: WorldTerrain | undefined): number {
  if (!terrain || !validGrid(terrain)) return commerceTerraceDatum(() => 0);
  return commerceTerraceDatum((x, z) => sampleRawTerrainHeight(terrain, x, z));
}

/**
 * Raw ungraded triangulated lattice sampling. This mirrors the authoritative
 * anti-diagonal triangulation exactly but deliberately skips every authored
 * grading operator and measured-stair clearance; it exists so deterministic
 * construction models can seed themselves from raw terrain without a circular
 * dependency on the graded surface they help define.
 */
export function sampleRawTerrainHeight(terrain: WorldTerrain, x: number, z: number): number {
  if (!validGrid(terrain)) return 0;
  const inner = usableInnerGrid(terrain, terrain.inner) ? terrain.inner : undefined;
  if (inner) {
    const minX = inner.originX;
    const minZ = inner.originZ;
    const maxX = inner.originX + (inner.cols - 1) * inner.cellSize;
    const maxZ = inner.originZ + (inner.rows - 1) * inner.cellSize;
    if (x >= minX && x <= maxX && z >= minZ && z <= maxZ) {
      return sampleGridTriangulated(inner, x, z, createTerrainHeightReader(inner.heights));
    }
  }
  return sampleGridTriangulated(terrain, x, z, createTerrainHeightReader(terrain.heights));
}

/** Raw datum at the stadium center, before applying the bounded grading operator. */
export function scottTerrainGradingDatum(terrain: WorldTerrain): number {
  if (!validGrid(terrain)) return 0;
  const inner = usableInnerGrid(terrain, terrain.inner) ? terrain.inner : undefined;
  if (inner) {
    const innerMaxX = inner.originX + (inner.cols - 1) * inner.cellSize;
    const innerMaxZ = inner.originZ + (inner.rows - 1) * inner.cellSize;
    if (
      SCOTT_TERRAIN_GRADING.centerX >= inner.originX &&
      SCOTT_TERRAIN_GRADING.centerX <= innerMaxX &&
      SCOTT_TERRAIN_GRADING.centerZ >= inner.originZ &&
      SCOTT_TERRAIN_GRADING.centerZ <= innerMaxZ
    ) {
      return sampleGridTriangulated(inner, SCOTT_TERRAIN_GRADING.centerX, SCOTT_TERRAIN_GRADING.centerZ, createTerrainHeightReader(inner.heights));
    }
  }
  return sampleGridTriangulated(terrain, SCOTT_TERRAIN_GRADING.centerX, SCOTT_TERRAIN_GRADING.centerZ, createTerrainHeightReader(terrain.heights));
}

function usableInnerGrid(outer: WorldHeightGrid, inner: WorldInnerTerrain | undefined): inner is WorldInnerTerrain {
  if (!inner || !validGrid(inner) || inner.cols < 2 || inner.rows < 2) return false;
  if (!Number.isFinite(inner.blendMeters) || inner.blendMeters < 0) return false;
  if (inner.cellSize <= 0 || outer.cellSize / inner.cellSize !== Math.round(outer.cellSize / inner.cellSize)) return false;
  const tolerance = 1e-7;
  const aligned = (value: number, origin: number, cell: number): boolean => Math.abs((value - origin) / cell - Math.round((value - origin) / cell)) < tolerance;
  return aligned(inner.originX, outer.originX, outer.cellSize) && aligned(inner.originZ, outer.originZ, outer.cellSize);
}

export interface BlendedInnerGrid extends GridDimensions {
  heightAt(gx: number, gz: number): number;
}

const blendedInnerGridCache = new WeakMap<WorldHeightGrid, WeakMap<WorldInnerTerrain, BlendedInnerGrid>>();

export function createBlendedInnerGrid(outer: WorldHeightGrid, inner: WorldInnerTerrain | undefined): BlendedInnerGrid | undefined {
  if (!usableInnerGrid(outer, inner)) return undefined;
  let outerCache = blendedInnerGridCache.get(outer);
  const cached = outerCache?.get(inner);
  if (cached) return cached;
  const minX = inner.originX;
  const minZ = inner.originZ;
  const maxX = inner.originX + (inner.cols - 1) * inner.cellSize;
  const maxZ = inner.originZ + (inner.rows - 1) * inner.cellSize;
  const blend = Math.min(inner.blendMeters, Math.min(maxX - minX, maxZ - minZ) / 2);
  const xs = new Array<number>(inner.cols);
  const zs = new Array<number>(inner.rows);
  const xDistances = new Array<number>(inner.cols);
  const zDistances = new Array<number>(inner.rows);
  for (let gx = 0; gx < inner.cols; gx += 1) {
    const x = minX + gx * inner.cellSize;
    xs[gx] = x;
    xDistances[gx] = Math.min(x - minX, maxX - x);
  }
  for (let gz = 0; gz < inner.rows; gz += 1) {
    const z = minZ + gz * inner.cellSize;
    zs[gz] = z;
    zDistances[gz] = Math.min(z - minZ, maxZ - z);
  }
  const readInnerHeight = createTerrainHeightReader(inner.heights);
  const readOuterHeight = createTerrainHeightReader(outer.heights);
  const commerceDatum = commerceTerraceDatumFromRawTerrain(outer as unknown as WorldTerrain);
  // Use the raw fine-grid node at Scott's center when available. This is the
  // same pre-grading datum used to vertically anchor the landmark; sampling the
  // coarse outer fallback here would introduce a small cross-surface mismatch.
  const innerMaxX = inner.originX + (inner.cols - 1) * inner.cellSize;
  const innerMaxZ = inner.originZ + (inner.rows - 1) * inner.cellSize;
  const gradingDatum =
    SCOTT_TERRAIN_GRADING.centerX >= inner.originX &&
    SCOTT_TERRAIN_GRADING.centerX <= innerMaxX &&
    SCOTT_TERRAIN_GRADING.centerZ >= inner.originZ &&
    SCOTT_TERRAIN_GRADING.centerZ <= innerMaxZ
      ? sampleGridTriangulated(inner, SCOTT_TERRAIN_GRADING.centerX, SCOTT_TERRAIN_GRADING.centerZ, readInnerHeight)
      : scottTerrainGradingDatum(outer);
  const blended: BlendedInnerGrid = {
    cellSize: inner.cellSize,
    originX: inner.originX,
    originZ: inner.originZ,
    cols: inner.cols,
    rows: inner.rows,
    heightAt(gx: number, gz: number): number {
      const innerHeight = readInnerHeight(gz * inner.cols + gx) ?? 0;
      let weight = 1;
      if (blend > 0) {
        const distanceInside = Math.min(xDistances[gx]!, zDistances[gz]!);
        weight = smoothstep01(distanceInside / blend);
      }
      let ungradedHeight = innerHeight;
      if (weight < 1) {
        const outerHeight = sampleGridTriangulated(outer, xs[gx]!, zs[gz]!, readOuterHeight);
        ungradedHeight = weight <= 0 ? outerHeight : outerHeight + (innerHeight - outerHeight) * weight;
      }
      return gradeAuthoredTerrainHeight(xs[gx]!, zs[gz]!, ungradedHeight, gradingDatum, commerceDatum);
    },
  };
  if (!outerCache) {
    outerCache = new WeakMap();
    blendedInnerGridCache.set(outer, outerCache);
  }
  outerCache.set(inner, blended);
  return blended;
}

function sampleBlendedInnerTriangulated(grid: BlendedInnerGrid, x: number, z: number): number {
  if (grid.cols === 1 && grid.rows === 1) return grid.heightAt(0, 0);
  const cell = cellCoordinates(grid, x, z);
  const h00 = grid.heightAt(cell.x0, cell.z0);
  const h10 = grid.heightAt(cell.x1, cell.z0);
  const h01 = grid.heightAt(cell.x0, cell.z1);
  const h11 = grid.heightAt(cell.x1, cell.z1);
  return triangulateCell(h00, h10, h01, h11, cell.x0, cell.z0, cell.x1, cell.z1, cell.tx, cell.tz);
}

export function createTerrainSampler(terrain: WorldTerrain | undefined): TerrainSampler {
  if (!terrain || !validGrid(terrain)) {
    return {
      terrain: undefined,
      hasTerrain: false,
      sampleHeight: withMeasuredStairClearance(terrain, () => 0),
      cellSizeAt: () => 0,
    };
  }

  const readOuterHeight = createTerrainHeightReader(terrain.heights);
  const gradingDatum = scottTerrainGradingDatum(terrain);
  const commerceDatum = commerceTerraceDatumFromRawTerrain(terrain);
  const readGradedOuterHeight = (index: number): number | undefined => {
    const rawHeight = readOuterHeight(index);
    if (rawHeight === undefined) return undefined;
    const gx = index % terrain.cols;
    const gz = Math.floor(index / terrain.cols);
    return gradeAuthoredTerrainHeight(
      terrain.originX + gx * terrain.cellSize,
      terrain.originZ + gz * terrain.cellSize,
      rawHeight,
      gradingDatum,
      commerceDatum,
    );
  };
  const sampleOuter = (x: number, z: number): number => sampleGridTriangulated(terrain, x, z, readGradedOuterHeight);
  const inner = usableInnerGrid(terrain, terrain.inner) ? terrain.inner : undefined;
  if (!inner) {
    return {
      terrain,
      hasTerrain: true,
      sampleHeight: withMeasuredStairClearance(terrain, sampleOuter),
      cellSizeAt: () => terrain.cellSize,
    };
  }

  const blendedInner = createBlendedInnerGrid(terrain, inner)!;
  const minX = inner.originX;
  const minZ = inner.originZ;
  const maxX = inner.originX + (inner.cols - 1) * inner.cellSize;
  const maxZ = inner.originZ + (inner.rows - 1) * inner.cellSize;
  const insideInner = (x: number, z: number): boolean => x >= minX && x <= maxX && z >= minZ && z <= maxZ;
  const sampleHeight = (x: number, z: number): number => (insideInner(x, z) ? sampleBlendedInnerTriangulated(blendedInner, x, z) : sampleOuter(x, z));

  return {
    terrain,
    hasTerrain: true,
    sampleHeight: withMeasuredStairClearance(terrain, sampleHeight),
    cellSizeAt: (x, z) => (insideInner(x, z) ? inner.cellSize : terrain.cellSize),
  };
}

/** Samples ring vertices and edges at the local terrain resolution so long edges contribute meaningful relief. */
export function measureTerrainPad(sampler: TerrainSampler, ring: readonly Vec2[]): TerrainPad {
  if (ring.length === 0) {
    return { base: 0, min: 0, max: 0, skirtDepth: 1.6 };
  }
  const samples: number[] = [];
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    samples.push(sampler.sampleHeight(a[0], a[1]));
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const midpointSpacing = sampler.cellSizeAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    const spacing = Math.min(12, Math.max(1.5, midpointSpacing || 10));
    const divisions = Math.max(1, Math.ceil(length / spacing));
    for (let division = 1; division < divisions; division += 1) {
      const t = division / divisions;
      samples.push(sampler.sampleHeight(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t));
    }
  }
  samples.sort((a, b) => a - b);
  const middle = Math.floor((samples.length - 1) / 2);
  const base = samples[middle] ?? 0;
  const min = samples[0] ?? base;
  const max = samples[samples.length - 1] ?? base;
  return {
    base,
    min,
    max,
    skirtDepth: Math.max(1.6, base - min + 0.45),
  };
}

/** Test/debug helper documenting the rendered grid triangulation for one cell. */
export function terrainCellTriangleIndices(a: number, rowStride: number): readonly [number, number, number, number, number, number] {
  const b = a + 1;
  const c = a + rowStride;
  const d = c + 1;
  return [a, c, b, b, c, d];
}
