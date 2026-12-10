import type { Vec2, WorldSnapshot } from "@/types/world";
import { pointInPolygon } from "./geo";
import { facadeEdges, facadePoint } from "./landmarks/fabric";

/**
 * Shared deterministic Commerce mineral terrace model.
 *
 * This module is the single source of truth for the Cobb/Shumway court
 * terrace construction: walkable plate polygons and their finished height
 * planes, planted-bed ownership, intentional vertical arris/retaining/bed /
 * facade-contact edges, the bounded terrain-grading footprint, and the exact
 * collision walking surfaces. Visual geometry (`commerce-public-realm.ts`),
 * terrain grading (`terrain-sampler.ts`), and collision (`collision.ts`) all
 * consume this model rather than hand-duplicating plate ownership or
 * elevations. The module is pure deterministic geometry/data: it never
 * imports terrain, collision, or render modules, so no module cycle exists.
 *
 * Evidence classification:
 * - measured: the Cobb/Shumway OSM building footprints and their facade-edge
 *   contact constraints; the authored courtyard negative-space masks retained
 *   from the prior public-realm lane.
 * - derived: the court terrace datum is seeded from robust central raw-terrain
 *   samples in the walking core (median plus a thin mineral lift). Raw court
 *   lattice medians are clustered tightly around -13.9 to -14.0, so a level
 *   terrace plate system is construction-honest; severe outer slopes become
 *   retaining/planted edge construction rather than draped paving.
 * - inferred: pale band/brick-carpet macro layout, planting-bed dimensions,
 *   coping widths, and control-joint spacing. Exact real-world dimensions are
 *   unresolved in the reference evidence and are not claimed as measured.
 */

// ---------------------------------------------------------------------------
// Convex arrangement machinery (salvaged from COMMHYBRID1, unchanged logic).
// ---------------------------------------------------------------------------

export type ConvexPolygon = Vec2[];

export function signedPolygonArea(points: readonly Vec2[]): number {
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

/** Ear-clipping triangulation for simple concave polygons. */
export function triangulateSimplePolygon(points: readonly Vec2[]): [number, number, number][] {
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

export function normalizeConvexCCW(points: readonly Vec2[]): ConvexPolygon {
  const cleaned: Vec2[] = [];
  for (const point of points) {
    const previous = cleaned[cleaned.length - 1];
    if (!previous || Math.hypot(point[0] - previous[0], point[1] - previous[1]) > 1e-7) cleaned.push([point[0], point[1]]);
  }
  while (cleaned.length > 1) {
    const first = cleaned[0]!;
    const last = cleaned[cleaned.length - 1]!;
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) > 1e-7) break;
    cleaned.pop();
  }
  if (cleaned.length < 3) return [];
  return signedPolygonArea(cleaned) >= 0 ? cleaned : cleaned.reverse();
}

export function convexTrianglesFromPolygon(ring: readonly Vec2[]): ConvexPolygon[] {
  const oriented = signedPolygonArea(ring) >= 0 ? [...ring] : [...ring].reverse();
  return triangulateSimplePolygon(oriented).map(([ia, ib, ic]) => normalizeConvexCCW([
    oriented[ia]!,
    oriented[ib]!,
    oriented[ic]!,
  ])).filter((triangle) => triangle.length >= 3 && Math.abs(signedPolygonArea(triangle)) > 1e-7);
}

export function polygonBounds(points: readonly Vec2[]): { minX: number; maxX: number; minZ: number; maxZ: number } {
  return {
    minX: Math.min(...points.map((point) => point[0])),
    maxX: Math.max(...points.map((point) => point[0])),
    minZ: Math.min(...points.map((point) => point[1])),
    maxZ: Math.max(...points.map((point) => point[1])),
  };
}

function boundsOverlap(a: ReturnType<typeof polygonBounds>, b: ReturnType<typeof polygonBounds>, margin = 1e-7): boolean {
  return a.minX <= b.maxX + margin && a.maxX >= b.minX - margin && a.minZ <= b.maxZ + margin && a.maxZ >= b.minZ - margin;
}

function clipConvexHalfplane(points: readonly Vec2[], a: Vec2, b: Vec2, keepLeft: boolean): ConvexPolygon {
  const signed = (point: Vec2) => cross2D(a, b, point);
  const inside = (point: Vec2) => keepLeft ? signed(point) >= -1e-8 : signed(point) <= 1e-8;
  const output: Vec2[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index]!;
    const previous = points[(index + points.length - 1) % points.length]!;
    const currentInside = inside(current);
    const previousInside = inside(previous);
    if (currentInside !== previousInside) {
      const previousCross = signed(previous);
      const currentCross = signed(current);
      const denominator = previousCross - currentCross;
      if (Math.abs(denominator) > 1e-12) {
        const t = Math.max(0, Math.min(1, previousCross / denominator));
        output.push([
          previous[0] + (current[0] - previous[0]) * t,
          previous[1] + (current[1] - previous[1]) * t,
        ]);
      }
    }
    if (currentInside) output.push([current[0], current[1]]);
  }
  return normalizeConvexCCW(output);
}

export function intersectConvexPolygons(subject: readonly Vec2[], clip: readonly Vec2[]): ConvexPolygon {
  let output = normalizeConvexCCW(subject);
  const clipping = normalizeConvexCCW(clip);
  if (output.length < 3 || clipping.length < 3) return [];
  if (!boundsOverlap(polygonBounds(output), polygonBounds(clipping))) return [];
  for (let index = 0; index < clipping.length; index += 1) {
    output = clipConvexHalfplane(output, clipping[index]!, clipping[(index + 1) % clipping.length]!, true);
    if (output.length < 3) return [];
  }
  return output;
}

export function subtractConvexPolygon(subject: readonly Vec2[], hole: readonly Vec2[]): ConvexPolygon[] {
  const source = normalizeConvexCCW(subject);
  const cutter = normalizeConvexCCW(hole);
  if (source.length < 3) return [];
  if (cutter.length < 3 || !boundsOverlap(polygonBounds(source), polygonBounds(cutter))) return [source];
  const pieces: ConvexPolygon[] = [];
  for (let edgeIndex = 0; edgeIndex < cutter.length; edgeIndex += 1) {
    let piece: ConvexPolygon = source;
    for (let previous = 0; previous < edgeIndex && piece.length >= 3; previous += 1) {
      piece = clipConvexHalfplane(piece, cutter[previous]!, cutter[(previous + 1) % cutter.length]!, true);
    }
    if (piece.length >= 3) {
      piece = clipConvexHalfplane(piece, cutter[edgeIndex]!, cutter[(edgeIndex + 1) % cutter.length]!, false);
    }
    if (piece.length >= 3 && Math.abs(signedPolygonArea(piece)) > 1e-6) pieces.push(piece);
  }
  return pieces;
}

export function subtractConvexSet(pieces: readonly ConvexPolygon[], holes: readonly ConvexPolygon[]): ConvexPolygon[] {
  let output = pieces.map((piece) => normalizeConvexCCW(piece)).filter((piece) => piece.length >= 3);
  for (const hole of holes) {
    const next: ConvexPolygon[] = [];
    for (const piece of output) {
      next.push(...subtractConvexPolygon(piece, hole));
    }
    output = next;
  }
  return output;
}

export function unionConvexComponents(components: readonly ConvexPolygon[]): ConvexPolygon[] {
  const pieces: ConvexPolygon[] = [];
  for (const componentInput of components) {
    const component = normalizeConvexCCW(componentInput);
    if (component.length < 3) continue;
    let candidates: ConvexPolygon[] = [component];
    for (const existing of pieces) {
      const next: ConvexPolygon[] = [];
      for (const candidate of candidates) {
        next.push(...subtractConvexPolygon(candidate, existing));
      }
      candidates = next;
    }
    pieces.push(...candidates);
  }
  return pieces;
}

export function orientedRectangle(ax: number, az: number, bx: number, bz: number, width: number): ConvexPolygon {
  const dx = bx - ax;
  const dz = bz - az;
  const length = Math.hypot(dx, dz) || 1;
  const nx = (dz / length) * width * 0.5;
  const nz = (-dx / length) * width * 0.5;
  return normalizeConvexCCW([
    [ax + nx, az + nz],
    [bx + nx, bz + nz],
    [bx - nx, bz - nz],
    [ax - nx, az - nz],
  ]);
}

export function transverseControlJoint(ax: number, az: number, bx: number, bz: number, t: number, bandWidth: number, thickness: number): ConvexPolygon {
  const dx = bx - ax;
  const dz = bz - az;
  const length = Math.hypot(dx, dz) || 1;
  const tx = dx / length;
  const tz = dz / length;
  const nx = tz;
  const nz = -tx;
  const cx = ax + dx * t;
  const cz = az + dz * t;
  const half = bandWidth * 0.54;
  return orientedRectangle(cx - nx * half, cz - nz * half, cx + nx * half, cz + nz * half, thickness);
}

export function distanceToRingBoundary(x: number, z: number, ring: readonly Vec2[]): number {
  let best = Infinity;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index]!;
    const b = ring[(index + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const lengthSq = dx * dx + dz * dz;
    const t = lengthSq < 1e-12 ? 0 : Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / lengthSq));
    best = Math.min(best, Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t)));
  }
  return best;
}

// ---------------------------------------------------------------------------
// Authored spatial organizers (retained from the public-realm lane evidence).
// ---------------------------------------------------------------------------

export const COBB_TERRACE_WALK_MASK: readonly Vec2[] = Object.freeze([
  [18.2, 336.55],
  [55.13, 351.86],
  [53.34, 356.9],
  [16.41, 341.53],
]);

export const SHUMWAY_CRESCENT_COURT_MASK: readonly Vec2[] = Object.freeze([
  [26, 354],
  [43, 354],
  [41, 363],
  [28, 364],
  [26, 357],
]);

export const COURT_CONNECTOR_MASK: readonly Vec2[] = Object.freeze([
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

function distanceToPolygonEdge(x: number, z: number, ring: readonly Vec2[]): number {
  if (pointInPolygon(x, z, ring)) return 0;
  return distanceToRingBoundary(x, z, ring);
}

export const COMMERCE_TERRACE_BUILDING_IDS = Object.freeze(["w1290085119", "w1290085120"] as const);

/**
 * Coherent evidence-shaped in-court planting beds. They are rectangular/
 * oriented beds bounded by mineral edging, consistent with the reference
 * brick planter-wall evidence. Exact dimensions remain inferred.
 */
/**
 * Frozen derived measured-contact band zones for the bounded terrain-grading
 * operator. Terrain grading runs inside the lattice pipeline without access
 * to the world building list, so these polygons are the deterministic output
 * of `commerceTerraceContactBands` against the committed measured Cobb/Shumway
 * footprints, frozen exactly like the measured New Cabell profile constants.
 * They are used only as conservative cut-only grading ownership; the exact
 * visual/collision coverage is always recomputed from the live measured
 * footprints by the shared terrace model.
 */
export const COMMERCE_TERRACE_GRADING_BANDS: readonly (readonly (readonly [number, number])[])[] = Object.freeze([[[49.0609, 349.3148], [31.7968, 342.128], [31.0243, 343.9836], [48.2884, 351.1705]], [[25.22, 339.3901], [24.3979, 339.0479], [23.6254, 340.9035], [24.4475, 341.2457]], [[16.999, 335.9678], [16.1769, 335.6256], [15.4044, 337.4812], [16.2265, 337.8234]], [[26.969, 348.2751], [24.8087, 357.1438], [26.7616, 357.6195], [28.9219, 348.7508]], [[24.94, 356.05], [24.94, 360.15], [26.95, 360.15], [26.95, 356.05]], [[24.6787, 359.0949], [27.0921, 363.6677], [28.8697, 362.7296], [26.4563, 358.1567]], [[26.3724, 362.8518], [30.2735, 365.5826], [31.4262, 363.936], [27.525, 361.2052]], [[29.2603, 365.187], [35.5504, 366.0337], [35.8186, 364.0417], [29.5284, 363.1949]], [[34.4486, 365.9914], [39.0468, 365.7287], [38.9322, 363.722], [34.3339, 363.9847]], [[38.0235, 366.0776], [42.7313, 362.8564], [41.5963, 361.1975], [36.8885, 364.4187]], [[42.0657, 363.6992], [45.2596, 355.3722], [43.3829, 354.6523], [40.189, 362.9794]], [[44.5865, 355.6989], [52.1693, 358.0505], [52.7647, 356.1307], [45.1819, 353.7791]], [[11.3992, 342.9691], [27.3289, 348.9561], [28.0361, 347.0746], [12.1064, 341.0876]]]);

// In-court raised planter-bed ownership. The west walk planting room at
// (4, 345.7) remains owned by the legacy ground-plane planting emitter outside
// the court terrace footprint and is deliberately not duplicated here.
export const COMMERCE_TERRACE_PLANTING_BEDS: readonly ConvexPolygon[] = Object.freeze([
  orientedRectangle(34.6 - 3.6 * 0.923, 355.15 - 3.6 * 0.384, 34.6 + 3.6 * 0.923, 355.15 + 3.6 * 0.384, 1.72),
]);

/**
 * Evidence-shaped planted margin ownership for the narrow unbuilt wedge
 * between the Cobb terrace walk, connector, crescent edge, and Shumway's
 * east court facade. The source polygon is intentionally broader than the
 * final ownership: `createCommerceTerraceModel` subtracts every exact mineral
 * plate and measured building footprint, so only the otherwise unowned green
 * wedge/strip fragments become planted surface. RAMSA/OLIN photographs support
 * mulched planted beds beside these walks; exact bed dimensions, species, and
 * spacing remain inferred rather than measured.
 */
export const COMMERCE_TERRACE_PLANTING_MARGIN_SOURCES: readonly { readonly id: string; readonly polygon: ConvexPolygon }[] = Object.freeze([
  Object.freeze({
    id: "cobb-crescent-east-planted-margin",
    polygon: [
      [39.5, 351.12] as Vec2,
      [46.0, 353.85] as Vec2,
      [47.24, 354.36] as Vec2,
      [45.55, 356.05] as Vec2,
      [42.55, 356.2] as Vec2,
      [41.96, 354.02] as Vec2,
    ],
  }),
]);

/**
 * Inferred macroscopic pale large-format slab bands, rebuilt as a rectilinear
 * composition tied to the court geometry rather than the prior arbitrary
 * diagonal-center crossing. Band directions are either facade-parallel
 * (tx/nx frame of the measured Cobb facade direction (0.9237, 0.3830)) or
 * rectilinear east-west/north-south court crossbands. Exact width/placement
 * remains inferred, not measured.
 */
export const COMMERCE_TERRACE_SLAB_BANDS = Object.freeze([
  // Connector spine: the pale accessible connector walk itself, aligned to
  // the connector axis from the west court mouth into the crescent court.
  Object.freeze({ id: "connector-spine", ax: 24.3, az: 343.3, bx: 34.4, bz: 353.9, width: 2.1 }),
  // Crescent court east-west crossband fronting the Shumway serpentine
  // facade, rectilinear and centred on the court rather than diagonal.
  Object.freeze({ id: "crescent-crossband", ax: 27.2, az: 358.9, bx: 41.8, bz: 358.15, width: 1.5 }),
  // Crescent court north-south crossband on the court centreline, forming
  // the rectilinear brick-carpet cross visible in the reference aerials.
  Object.freeze({ id: "crescent-centerband", ax: 34.2, az: 354.3, bx: 34.8, bz: 363.4, width: 1.45 }),
  // Cobb facade-parallel apron band along the measured court-facing facade.
  Object.freeze({ id: "cobb-apron", ax: 18.9, az: 337.05, bx: 54.4, bz: 351.75, width: 1.3 }),
] as const);

export interface CommerceTerraceSlabBand {
  readonly id: string;
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
  readonly width: number;
}

/**
 * Deterministic robust central raw-terrain probes inside the walking core of
 * the authored court. They are deliberately interior spine/court-centre
 * samples, never edge minima/maxima.
 */
export const COMMERCE_TERRACE_DATUM_PROBES: readonly Vec2[] = Object.freeze([
  [34, 359],
  [30, 348],
  [28, 346],
  [36, 352],
  [25, 344.5],
  [40, 357],
  [32, 355.5],
  [38, 348.5],
  [31, 350.5],
  [35, 360.5],
  [27, 348],
  [33, 346.8],
]);

/** Finished mineral lift above the robust raw court grade. Thin wearing construction. */
export const COMMERCE_TERRACE_SURFACE_LIFT_METERS = 0.055;

/**
 * Deterministic court terrace datum: median of the robust central raw-terrain
 * probes plus the thin mineral lift. Derived, not surveyed.
 */
export function commerceTerraceDatum(rawHeightAt: (x: number, z: number) => number): number {
  const samples = COMMERCE_TERRACE_DATUM_PROBES.map(([x, z]) => rawHeightAt(x, z)).sort((a, b) => a - b);
  const median = samples[Math.floor((samples.length - 1) / 2)] ?? -13.92;
  return median + COMMERCE_TERRACE_SURFACE_LIFT_METERS;
}

/**
 * Adaptive measured building-contact court bands. Every court-facing measured
 * facade edge is subdivided into short stations. A station is kept as mineral
 * closure only where the raw wall-base terrain is within a plausible apron
 * height of the terrace datum; where the wall base falls far below the court
 * the measured facade is foundation/retaining wall face rather than court
 * edge, and no floating court shelf is authored there. Kept stations use the
 * full inferred apron depth where the outer terrain is moderate and a narrow
 * wall-proximal closure depth where the outer slope is severe.
 */
export function commerceTerraceContactBands(
  world: WorldSnapshot,
  rawHeightAt: (x: number, z: number) => number,
  datum: number,
): Vec2[][] {
  const bands: Vec2[][] = [];
  const fullDepth = 2.05;
  const narrowDepth = 0.72;
  for (const id of COMMERCE_TERRACE_BUILDING_IDS) {
    const building = world.buildings.find((candidate) => candidate.id === id);
    if (!building) continue;
    for (const edge of facadeEdges(building.footprint)) {
      if (edge.length < 0.5) continue;
      const [mx, mz] = facadePoint(edge, 0, 1.0);
      const nearCourt = COMMERCE_COURTYARD_MASKS.some((ring) => distanceToPolygonEdge(mx, mz, ring) <= 2.8);
      if (!nearCourt) continue;
      const half = edge.length / 2 + 0.55;
      const stationCount = Math.max(1, Math.ceil((half * 2) / 0.9));
      // Merge contiguous kept stations with the same depth into single run
      // rectangles so the coverage arrangement stays a small number of exact
      // planar pieces rather than per-station fragments.
      let runStart: number | null = null;
      let runDepth = 0;
      const flush = (endAlong: number): void => {
        if (runStart === null) return;
        bands.push([
          // Embed the wall-proximal edge 3 cm into the measured facade/plinth
          // plane. COMMTERRACE1 began the apron 4 cm outside the wall, which
          // left a narrow raw-terrain raster strip at facade margins even
          // though the court construction is intended to close at the wall.
          facadePoint(edge, runStart, -0.03),
          facadePoint(edge, endAlong, -0.03),
          facadePoint(edge, endAlong, runDepth),
          facadePoint(edge, runStart, runDepth),
        ]);
        runStart = null;
      };
      for (let station = 0; station < stationCount; station += 1) {
        const a0 = -half + (station / stationCount) * half * 2;
        const a1 = -half + ((station + 1) / stationCount) * half * 2;
        const am = (a0 + a1) / 2;
        const [wallX, wallZ] = facadePoint(edge, am, 0.15);
        const wallBase = rawHeightAt(wallX, wallZ);
        const [outerX, outerZ] = facadePoint(edge, am, fullDepth);
        const outerBase = rawHeightAt(outerX, outerZ);
        const kept = wallBase >= datum - 1.6;
        const depth = outerBase < datum - 1.35 ? narrowDepth : fullDepth;
        if (kept && runStart !== null && Math.abs(depth - runDepth) < 1e-9) {
          continue;
        }
        flush(a0);
        if (kept) {
          runStart = a0;
          runDepth = depth;
        }
      }
      flush(half);
    }
  }
  return bands;
}

// ---------------------------------------------------------------------------
// Terrace model types.
// ---------------------------------------------------------------------------

export interface CommerceTerracePlate {
  readonly id: string;
  /** Exact convex CCW plan pieces owned by this plate; no overlaps. */
  readonly pieces: readonly ConvexPolygon[];
  /** Finished mineral top elevation. The court terrace system is level. */
  readonly datum: number;
  readonly walkable: true;
}

export type CommerceTerraceEdgeKind = "retaining-edge" | "facade-contact" | "bed-edge";

export interface CommerceTerraceBoundarySegment {
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
  /** Outward normal pointing away from mineral construction. */
  readonly nx: number;
  readonly nz: number;
  readonly kind: CommerceTerraceEdgeKind;
}

export interface CommerceTerracePlantedBed {
  readonly id: string;
  readonly polygon: ConvexPolygon;
}

export interface CommerceTerracePlantedMargin {
  readonly id: string;
  /** Coherent authored margin source before exact mineral/building subtraction. */
  readonly polygon: ConvexPolygon;
  /** Exact planted-soil ownership fragments: outside all walkable mineral,
   * measured building footprints, and raised bed ownership. Adjacent fragments
   * tile the coherent margin without coplanar overlap. */
  readonly pieces: readonly ConvexPolygon[];
}

export interface CommerceTerraceModel {
  /** Finished walkable mineral terrace elevation (level plate system). */
  readonly datum: number;
  readonly plates: readonly CommerceTerracePlate[];
  /** Exact mineral coverage pieces (union of plate pieces) before material split. */
  readonly mineralPieces: readonly ConvexPolygon[];
  readonly brickPieces: readonly ConvexPolygon[];
  readonly slabPieces: readonly ConvexPolygon[];
  readonly jointBottomPieces: readonly ConvexPolygon[];
  readonly controlJointRects: readonly ConvexPolygon[];
  readonly slabBands: readonly CommerceTerraceSlabBand[];
  readonly plantedBeds: readonly CommerceTerracePlantedBed[];
  readonly plantedMargins: readonly CommerceTerracePlantedMargin[];
  readonly boundarySegments: readonly CommerceTerraceBoundarySegment[];
  /** Grading footprint: exact mineral coverage plus planted-bed ownership. */
  readonly gradingPieces: readonly ConvexPolygon[];
  readonly contactBands: readonly Vec2[][];
  readonly positiveCoveragePieces: readonly ConvexPolygon[];
}

function pointInsideAnyRing(x: number, z: number, rings: readonly (readonly Vec2[])[]): boolean {
  return rings.some((ring) => pointInPolygon(x, z, ring));
}

/**
 * Builds the deterministic shared Commerce terrace model. `rawHeightAt` must
 * sample the authoritative ungraded terrain lattice; the model itself never
 * depends on graded terrain, so terrain grading can consume it without a
 * circular height dependency.
 */
export function createCommerceTerraceModel(
  world: WorldSnapshot,
  rawHeightAt: (x: number, z: number) => number,
): CommerceTerraceModel {
  const datum = commerceTerraceDatum(rawHeightAt);
  const commerceFootprints = world.buildings
    .filter((building) => (COMMERCE_TERRACE_BUILDING_IDS as readonly string[]).includes(building.id))
    .map((building) => building.footprint);
  const contactBands = commerceTerraceContactBands(world, rawHeightAt, datum);

  const positiveComponents: ConvexPolygon[] = [];
  for (const ring of COMMERCE_COURTYARD_MASKS) positiveComponents.push(...convexTrianglesFromPolygon(ring));
  for (const band of contactBands) positiveComponents.push(normalizeConvexCCW(band));
  const positiveCoverage = unionConvexComponents(positiveComponents);

  const plantedBeds = COMMERCE_TERRACE_PLANTING_BEDS.map((polygon, index) => ({
    id: `bed-${index + 1}`,
    polygon,
  }));
  const negativeComponents: ConvexPolygon[] = [...COMMERCE_TERRACE_PLANTING_BEDS];
  for (const footprint of commerceFootprints) negativeComponents.push(...convexTrianglesFromPolygon(footprint));
  const coveragePieces = subtractConvexSet(positiveCoverage, negativeComponents);

  // Planted margins own only terrain that is not already exact walkable
  // mineral, measured building, or raised-bed construction. The authored
  // source is coherent; the subtraction fragments are adjacent exact owners
  // rather than overlapping overlays, so planting can never spill onto brick
  // or slab walking pieces merely because the source polygon crosses a court
  // arris.
  const plantedMarginHoles: ConvexPolygon[] = [
    ...coveragePieces,
    ...negativeComponents,
  ];
  const plantedMargins: CommerceTerracePlantedMargin[] = COMMERCE_TERRACE_PLANTING_MARGIN_SOURCES.map((source) => ({
    id: source.id,
    polygon: source.polygon,
    pieces: subtractConvexSet(convexTrianglesFromPolygon(source.polygon), plantedMarginHoles)
      .filter((piece) => Math.abs(signedPolygonArea(piece)) > 0.0005),
  })).filter((margin) => margin.pieces.length > 0);

  // Material ownership: pale slab bands intersected with coverage; the
  // remainder of the court is brick carpet. Sparse recessed control joints
  // are exact sub-regions of the slab ownership.
  const slabBandRects = COMMERCE_TERRACE_SLAB_BANDS.map((band) => orientedRectangle(band.ax, band.az, band.bx, band.bz, band.width));
  const slabUnion = unionConvexComponents(slabBandRects);
  const brickPieces = subtractConvexSet(coveragePieces, slabUnion);
  const slabPiecesBeforeJoints: ConvexPolygon[] = [];
  for (const coverage of coveragePieces) {
    for (const slab of slabUnion) {
      const intersection = intersectConvexPolygons(coverage, slab);
      if (intersection.length >= 3 && Math.abs(signedPolygonArea(intersection)) > 1e-6) slabPiecesBeforeJoints.push(intersection);
    }
  }

  const controlJointRects: ConvexPolygon[] = [];
  for (const band of COMMERCE_TERRACE_SLAB_BANDS) {
    controlJointRects.push(transverseControlJoint(band.ax, band.az, band.bx, band.bz, 0.34, band.width, 0.045));
    controlJointRects.push(transverseControlJoint(band.ax, band.az, band.bx, band.bz, 0.68, band.width, 0.045));
  }
  const slabPieces = subtractConvexSet(slabPiecesBeforeJoints, controlJointRects);
  const jointBottomPieces: ConvexPolygon[] = [];
  for (const rect of controlJointRects) {
    for (const coverage of coveragePieces) {
      const intersection = intersectConvexPolygons(rect, coverage);
      if (intersection.length >= 3 && Math.abs(signedPolygonArea(intersection)) > 1e-6) jointBottomPieces.push(intersection);
    }
  }

  // Boundary ownership classification. Every coverage boundary segment is
  // exactly one of: facade-contact (measured wall/plinth owns closure),
  // bed-edge (planted-bed wall owns closure), or retaining-edge (the terrace
  // model owns a vertical retaining/arris face with coping). Internal seams
  // between pieces of the same level plate are height-continuous mineral and
  // emit no vertical construction.
  const insideFootprint = (x: number, z: number) => commerceFootprints.some((ring) => pointInPolygon(x, z, ring));
  const insideBed = (x: number, z: number) => COMMERCE_TERRACE_PLANTING_BEDS.some((bed) => pointInPolygon(x, z, bed));
  const insideCoverage = (x: number, z: number) => {
    if (insideFootprint(x, z) || insideBed(x, z)) return false;
    return pointInsideAnyRing(x, z, COMMERCE_COURTYARD_MASKS) || pointInsideAnyRing(x, z, contactBands);
  };
  const boundarySegments: CommerceTerraceBoundarySegment[] = [];
  const emittedKeys = new Set<string>();
  for (const piece of coveragePieces) {
    for (let edgeIndex = 0; edgeIndex < piece.length; edgeIndex += 1) {
      const a = piece[edgeIndex]!;
      const b = piece[(edgeIndex + 1) % piece.length]!;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 0.012) continue;
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const parts = Math.max(1, Math.ceil(length / 2.4));
      for (let part = 0; part < parts; part += 1) {
        const t0 = part / parts;
        const t1 = (part + 1) / parts;
        const ax = a[0] + dx * t0;
        const az = a[1] + dz * t0;
        const bx = a[0] + dx * t1;
        const bz = a[1] + dz * t1;
        const partLength = Math.hypot(bx - ax, bz - az);
        if (partLength < 0.012) continue;
        const midX = (ax + bx) * 0.5;
        const midZ = (az + bz) * 0.5;
        if (insideFootprint(midX, midZ)) continue;
        let nx = (bz - az) / partLength;
        let nz = -(bx - ax) / partLength;
        const probe = 0.048;
        let plusInside = false;
        let minusInside = false;
        let hasBoundary = false;
        let hasContinuousInterior = false;
        for (const station of [0.25, 0.5, 0.75]) {
          const sampleX = ax + (bx - ax) * station;
          const sampleZ = az + (bz - az) * station;
          const samplePlus = insideCoverage(sampleX + nx * probe, sampleZ + nz * probe);
          const sampleMinus = insideCoverage(sampleX - nx * probe, sampleZ - nz * probe);
          if (samplePlus !== sampleMinus) {
            hasBoundary = true;
            plusInside = samplePlus;
            minusInside = sampleMinus;
          } else if (samplePlus) {
            hasContinuousInterior = true;
          }
        }
        if (!hasBoundary || hasContinuousInterior) continue;
        if (!plusInside) {
          nx = -nx;
          nz = -nz;
        }
        // nx/nz now points toward the mineral/interior side; flip outward.
        nx = -nx;
        nz = -nz;
        const forwardKey = `${ax.toFixed(3)},${az.toFixed(3)}|${bx.toFixed(3)},${bz.toFixed(3)}`;
        const reverseKey = `${bx.toFixed(3)},${bz.toFixed(3)}|${ax.toFixed(3)},${az.toFixed(3)}`;
        const key = forwardKey < reverseKey ? forwardKey : reverseKey;
        if (emittedKeys.has(key)) continue;
        emittedKeys.add(key);
        let kind: CommerceTerraceEdgeKind = "retaining-edge";
        if (commerceFootprints.some((ring) => distanceToRingBoundary(midX, midZ, ring) < 0.045)) {
          kind = "facade-contact";
        } else if (insideBed(midX + nx * probe * 2, midZ + nz * probe * 2) || COMMERCE_TERRACE_PLANTING_BEDS.some((bed) => distanceToRingBoundary(midX, midZ, bed) < 0.06)) {
          kind = "bed-edge";
        }
        boundarySegments.push({ ax, az, bx, bz, nx, nz, kind });
      }
    }
  }

  const plates: CommerceTerracePlate[] = [
    {
      id: "commerce-court-terrace",
      pieces: coveragePieces,
      datum,
      walkable: true,
    },
  ];

  const gradingPieces = unionConvexComponents([
    ...coveragePieces,
    ...COMMERCE_TERRACE_PLANTING_BEDS,
  ]);

  return {
    datum,
    plates,
    mineralPieces: coveragePieces,
    brickPieces,
    slabPieces,
    jointBottomPieces,
    controlJointRects,
    slabBands: COMMERCE_TERRACE_SLAB_BANDS,
    plantedBeds,
    plantedMargins,
    boundarySegments,
    gradingPieces,
    contactBands,
    positiveCoveragePieces: positiveCoverage,
  };
}

/**
 * Signed-distance-like occupancy test for the bounded grading operator.
 * Returns true when the position is inside the terrace construction footprint
 * (mineral or planted-bed ownership).
 */
export function commerceTerraceFootprintContains(model: Pick<CommerceTerraceModel, "gradingPieces">, x: number, z: number): boolean {
  return model.gradingPieces.some((piece) => pointInPolygon(x, z, piece));
}

/** Distance outside the grading footprint, or zero inside. */
export function commerceTerraceFootprintDistance(model: Pick<CommerceTerraceModel, "gradingPieces">, x: number, z: number): number {
  let best = Infinity;
  for (const piece of model.gradingPieces) {
    if (pointInPolygon(x, z, piece)) return 0;
    best = Math.min(best, distanceToRingBoundary(x, z, piece));
  }
  return best;
}
