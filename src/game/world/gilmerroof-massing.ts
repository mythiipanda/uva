import earcut from "earcut";
import { colorRGB, pushQuad, pushTri, type GeometrySink } from "../render/merge";
import type { TerrainSampler } from "./terrain-sampler";
import { GILMER_COMPLETE_ROOF_DATA } from "./gilmerroof-complete-data";

/**
 * Measured Gilmer Hall roofscape replacement for w44528558 (lane R5GILMERROOF1).
 *
 * [M] USGS LAZ tile USGS_LPC_VA_Central_D24_17SQC180120.laz supports 49 stable
 * measured roof planes, grouped only where the evidence lane explicitly called
 * fragments z-continuous/coplanar. Plane equations are preserved exactly through
 * per-vertex NAVD88 heights. The evidence falsifies the packed uniform hipped
 * roof and the prior flat two-level procedural roofscape.
 *
 * [D] Production ownership is raster-seeded at 0.5m from exact measured inliers;
 * roofed scan gaps inside the unchanged shell are nearest-filled, while the
 * rejected southwest/south perimeter leakage/open strips are not extrapolated.
 * Membrane coverage is intentionally simplified at 1.5m and cap/coping ownership
 * at 0.75m to satisfy the strict production triangle ceiling. Compact caps use
 * occupied-cell unions; sparse linear coping/curb strips use narrow measured-point
 * buffers, never broad concave-hull fills. Lower membrane substrate continues
 * beneath vertically separated raised caps: the higher cap is the visible owner
 * by depth, and measured wall-backed sides close the vertical separation. This
 * avoids boolean fragmentation while preserving the measured visible surface.
 *
 * [D] Heights are NAVD88 evidence coordinates but vertical registration is live:
 * emission subtracts terrain-provenance outer-origin elevation plus the freshly
 * measured terrain pad. Final world height is evidenceZ - outerOriginElevation.
 *
 * [I] Internal vertical drops are thin wall/curb planes at higher-surface support
 * boundaries. Exact wall thickness, membrane flashing, drainage hardware, and
 * small rooftop equipment remain unknown and are not invented.
 *
 * [U] outerShell:23/24/25 are explicitly rejected/unresolved. Their facade top
 * uses the inherited lower-envelope height as a conservative lower treatment;
 * no high roof termination is fabricated across that edge.
 */
export const GILMER_MEASURED_ROOF_BUILDING_ID = "w44528558";
/** Immutable snapshot used only by terrainless structural construction probes. */
export const GILMER_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS = 174.90011596679688;

export interface GilmerRoofscapeEmission {
  readonly triangles: number;
  readonly surfaceTriangles: number;
  readonly transitionWallTriangles: number;
}

export function isGilmerMeasuredRoofBuilding(buildingId: string): boolean {
  return buildingId === GILMER_MEASURED_ROOF_BUILDING_ID;
}

export function gilmerOuterOriginElevationMeters(terrain?: TerrainSampler): number {
  const outer = terrain?.terrain?.provenance?.verticalAlignment?.outerOriginElevationMeters;
  return typeof outer === "number" && Number.isFinite(outer) ? outer : GILMER_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS;
}

function verticalDatum(parentPadBaseY: number, terrain?: TerrainSampler): number {
  return gilmerOuterOriginElevationMeters(terrain) + parentPadBaseY;
}

type Vec2 = readonly [number, number];

export interface GilmerWallTopProfile {
  readonly ringKind: "outerShell";
  readonly totalLengthMeters: number;
  readonly measuredKnotCount: number;
  readonly maximumProjectionErrorMeters: number;
  readonly minimumY: number;
  readonly maximumY: number;
  heightAtEdge(edgeIndex: number, alongT: number): number;
  breakpointsForEdge(edgeIndex: number): readonly number[];
  heightAtRingDistance(ringDistanceMeters: number): number;
  projectPoint(point: readonly [number, number]): { ringDistanceMeters: number; lateralDistanceMeters: number; edgeIndex: number; edgeT: number };
}

interface RingLayout {
  readonly cumulative: readonly number[];
  readonly lengths: readonly number[];
  readonly totalLength: number;
}

function ringLayout(ring: readonly (readonly number[])[]): RingLayout {
  const cumulative: number[] = [];
  const lengths: number[] = [];
  let totalLength = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index]!;
    const b = ring[(index + 1) % ring.length]!;
    const length = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
    cumulative.push(totalLength);
    lengths.push(length);
    totalLength += length;
  }
  return { cumulative, lengths, totalLength };
}

function projectPointToRing(ring: readonly (readonly number[])[], layout: RingLayout, point: readonly [number, number]) {
  let best = { ringDistanceMeters: 0, lateralDistanceMeters: Infinity, edgeIndex: 0, edgeT: 0 };
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index]!;
    const b = ring[(index + 1) % ring.length]!;
    const dx = b[0]! - a[0]!;
    const dz = b[1]! - a[1]!;
    const lengthSquared = dx * dx + dz * dz;
    if (lengthSquared < 1e-9) continue;
    const edgeT = Math.max(0, Math.min(1, ((point[0] - a[0]!) * dx + (point[1] - a[1]!) * dz) / lengthSquared));
    const x = a[0]! + dx * edgeT;
    const z = a[1]! + dz * edgeT;
    const lateralDistanceMeters = Math.hypot(point[0] - x, point[1] - z);
    if (lateralDistanceMeters < best.lateralDistanceMeters) {
      best = { ringDistanceMeters: layout.cumulative[index]! + layout.lengths[index]! * edgeT, lateralDistanceMeters, edgeIndex: index, edgeT };
    }
  }
  return best;
}

function pointAtRingDistance(ring: readonly (readonly number[])[], layout: RingLayout, inputDistance: number): [number, number] {
  const distance = ((inputDistance % layout.totalLength) + layout.totalLength) % layout.totalLength;
  for (let index = 0; index < ring.length; index += 1) {
    const start = layout.cumulative[index]!;
    const length = layout.lengths[index]!;
    if (distance <= start + length || index === ring.length - 1) {
      const a = ring[index]!;
      const b = ring[(index + 1) % ring.length]!;
      const t = length < 1e-9 ? 0 : Math.max(0, Math.min(1, (distance - start) / length));
      return [a[0]! + (b[0]! - a[0]!) * t, a[1]! + (b[1]! - a[1]!) * t];
    }
  }
  return [ring[0]![0]!, ring[0]![1]!];
}

function projectPointToEdge(point: readonly [number, number], a: readonly number[], b: readonly number[]) {
  const dx = b[0]! - a[0]!;
  const dz = b[1]! - a[1]!;
  const lengthSquared = dx * dx + dz * dz;
  const rawT = lengthSquared < 1e-9 ? 0 : ((point[0] - a[0]!) * dx + (point[1] - a[1]!) * dz) / lengthSquared;
  const t = Math.max(0, Math.min(1, rawT));
  const x = a[0]! + dx * t;
  const z = a[1]! + dz * t;
  return { t, rawT, lateralDistanceMeters: Math.hypot(point[0] - x, point[1] - z) };
}

function distanceToRejectedGilmerRun(x: number, z: number, centerX: number, centerZ: number): number {
  let best = Infinity;
  for (const segment of Object.values(GILMER_COMPLETE_ROOF_DATA.rejectedTerminationSegments)) {
    const ax = segment.startLocalXZ[0] - centerX;
    const az = segment.startLocalXZ[1] - centerZ;
    const bx = segment.endLocalXZ[0] - centerX;
    const bz = segment.endLocalXZ[1] - centerZ;
    const dx = bx - ax;
    const dz = bz - az;
    const lengthSquared = dx * dx + dz * dz;
    if (lengthSquared < 1e-9) continue;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lengthSquared));
    best = Math.min(best, Math.hypot(x - (ax + dx * t), z - (az + dz * t)));
  }
  return best;
}

function sampleMeasuredGilmerTermination(
  x: number,
  z: number,
  centerX: number,
  centerZ: number,
  datum: number,
  unresolvedFallbackY: number,
): number {
  // Rejected mixed/leakage boundary ownership is deliberately lower-treated.
  // The 0.25m corridor covers the evidence projection offset without leaking
  // the conservative fallback into measured adjacent facade runs.
  if (distanceToRejectedGilmerRun(x, z, centerX, centerZ) <= 0.25) return unresolvedFallbackY;
  let bestY = Number.NaN;
  let bestDistance = Infinity;
  const consider = (zNavd88: number, lateralDistanceMeters: number) => {
    if (lateralDistanceMeters < bestDistance - 1e-9) {
      bestDistance = lateralDistanceMeters;
      bestY = zNavd88 - datum;
    }
  };
  const knots = GILMER_COMPLETE_ROOF_DATA.terminationKnots;
  for (let index = 0; index < knots.length; index += 1) {
    const a = knots[index]!;
    const ax = a.x - centerX;
    const az = a.z - centerZ;
    consider(a.zNavd88, Math.hypot(x - ax, z - az));
    const b = knots[index + 1];
    if (!b || b.segmentId !== a.segmentId || b.pieceIndex !== a.pieceIndex) continue;
    const bx = b.x - centerX;
    const bz = b.z - centerZ;
    const dx = bx - ax;
    const dz = bz - az;
    const lengthSquared = dx * dx + dz * dz;
    if (lengthSquared < 1e-9) continue;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lengthSquared));
    const px = ax + dx * t;
    const pz = az + dz * t;
    consider(a.zNavd88 + (b.zNavd88 - a.zNavd88) * t, Math.hypot(x - px, z - pz));
  }
  if (!Number.isFinite(bestY)) throw new Error("Gilmer termination evidence is incomplete");
  return bestY;
}

/** Build a measured spatial termination sampler for one unchanged Gilmer shell
 * ring. The production ring supplies only edge parameterization; heights come
 * from the nearest measured piecewise termination polyline in plan. The rejected
 * southwest/south run uses the caller-supplied inherited lower-envelope height. */
export function createGilmerTerminationProfile(
  ring: readonly (readonly number[])[],
  centerX: number,
  centerZ: number,
  parentPadBaseY: number,
  terrain: TerrainSampler | undefined,
  unresolvedFallbackY: number,
): GilmerWallTopProfile {
  const datum = verticalDatum(parentPadBaseY, terrain);
  const layout = ringLayout(ring);
  const knots = GILMER_COMPLETE_ROOF_DATA.terminationKnots;
  if (knots.length < 2) throw new Error("Gilmer termination evidence is incomplete");
  const projections = knots.map((knot) => projectPointToRing(ring, layout, [knot.x - centerX, knot.z - centerZ]));
  const edgeBreakpoints: number[][] = Array.from({ length: ring.length }, () => []);
  for (const knot of knots) {
    const point: [number, number] = [knot.x - centerX, knot.z - centerZ];
    for (let edgeIndex = 0; edgeIndex < ring.length; edgeIndex += 1) {
      const a = ring[edgeIndex]!;
      const b = ring[(edgeIndex + 1) % ring.length]!;
      const projected = projectPointToEdge(point, a, b);
      if (projected.rawT > 1e-6 && projected.rawT < 1 - 1e-6 && projected.lateralDistanceMeters <= 0.3) edgeBreakpoints[edgeIndex]!.push(projected.t);
    }
  }
  for (const breakpoints of edgeBreakpoints) {
    breakpoints.sort((a, b) => a - b);
    for (let index = breakpoints.length - 1; index > 0; index -= 1) {
      if (breakpoints[index]! - breakpoints[index - 1]! < 1e-5) breakpoints.splice(index, 1);
    }
  }
  const sampleAt = (x: number, z: number) => sampleMeasuredGilmerTermination(x, z, centerX, centerZ, datum, unresolvedFallbackY);
  const heightAtEdge = (edgeIndex: number, alongT: number): number => {
    const a = ring[edgeIndex]!;
    const b = ring[(edgeIndex + 1) % ring.length]!;
    const t = Math.max(0, Math.min(1, alongT));
    return sampleAt(a[0]! + (b[0]! - a[0]!) * t, a[1]! + (b[1]! - a[1]!) * t);
  };
  const heights = knots.map((knot) => knot.zNavd88 - datum);
  return {
    ringKind: "outerShell",
    totalLengthMeters: layout.totalLength,
    measuredKnotCount: knots.length,
    maximumProjectionErrorMeters: Math.max(...projections.map((projection) => projection.lateralDistanceMeters)),
    minimumY: Math.min(...heights),
    maximumY: Math.max(...heights),
    heightAtEdge,
    breakpointsForEdge(edgeIndex) {
      return edgeBreakpoints[edgeIndex] ?? [];
    },
    heightAtRingDistance(ringDistanceMeters) {
      const [x, z] = pointAtRingDistance(ring, layout, ringDistanceMeters);
      return sampleAt(x, z);
    },
    projectPoint(point) {
      return projectPointToRing(ring, layout, point);
    },
  };
}

function pushUpwardTriangle(
  sink: GeometrySink,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  rgb: readonly [number, number, number],
): void {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const acx = cx - ax;
  const acy = cy - ay;
  const acz = cz - az;
  let nx = aby * acz - abz * acy;
  let ny = abz * acx - abx * acz;
  let nz = abx * acy - aby * acx;
  const length = Math.hypot(nx, ny, nz);
  if (!(length > 1e-9)) return;
  nx /= length;
  ny /= length;
  nz /= length;
  if (ny >= 0) pushTri(sink, ax, ay, az, bx, by, bz, cx, cy, cz, nx, ny, nz, rgb[0], rgb[1], rgb[2]);
  else pushTri(sink, ax, ay, az, cx, cy, cz, bx, by, bz, -nx, -ny, -nz, rgb[0], rgb[1], rgb[2]);
}

interface MeasuredPolygonLike {
  readonly shell: readonly Vec2[];
  readonly holes: readonly (readonly Vec2[])[];
  readonly shellZNavd88?: readonly number[];
  readonly holeZNavd88?: readonly (readonly number[])[];
}

function pushMeasuredSurfacePolygon(
  sink: GeometrySink,
  polygon: MeasuredPolygonLike,
  datum: number,
  centerX: number,
  centerZ: number,
  rgb: readonly [number, number, number],
): number {
  const flat: number[] = [];
  const absoluteHeights: number[] = [];
  const holeIndices: number[] = [];
  const appendRing = (ring: readonly Vec2[], heights: readonly number[] | undefined) => {
    for (let index = 0; index < ring.length; index += 1) {
      const point = ring[index]!;
      flat.push(point[0], point[1]);
      absoluteHeights.push(heights?.[index] ?? Number.NaN);
    }
  };
  appendRing(polygon.shell, polygon.shellZNavd88);
  for (let holeIndex = 0; holeIndex < polygon.holes.length; holeIndex += 1) {
    holeIndices.push(flat.length / 2);
    appendRing(polygon.holes[holeIndex]!, polygon.holeZNavd88?.[holeIndex]);
  }
  if (!absoluteHeights.every((height) => Number.isFinite(height))) throw new Error("Gilmer measured roof polygon is missing per-vertex NAVD88 heights");
  const indices = earcut(flat, holeIndices.length > 0 ? holeIndices : undefined, 2);
  const start = sink.triangleCount;
  for (let triangle = 0; triangle + 2 < indices.length; triangle += 3) {
    const ia = indices[triangle]!;
    const ib = indices[triangle + 1]!;
    const ic = indices[triangle + 2]!;
    pushUpwardTriangle(
      sink,
      flat[ia * 2]! - centerX, absoluteHeights[ia]! - datum, flat[ia * 2 + 1]! - centerZ,
      flat[ib * 2]! - centerX, absoluteHeights[ib]! - datum, flat[ib * 2 + 1]! - centerZ,
      flat[ic * 2]! - centerX, absoluteHeights[ic]! - datum, flat[ic * 2 + 1]! - centerZ,
      rgb,
    );
  }
  return sink.triangleCount - start;
}

function pushVerticalSegment(
  sink: GeometrySink,
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  bottom1: number,
  bottom2: number,
  top1: number,
  top2: number,
  normalLocalXZ: readonly [number, number],
  rgb: readonly [number, number, number],
): void {
  if (Math.min(top1, top2) - Math.max(bottom1, bottom2) <= 0.01) return;
  const length = Math.hypot(normalLocalXZ[0], normalLocalXZ[1]);
  const nx = length > 1e-8 ? normalLocalXZ[0] / length : 0;
  const nz = length > 1e-8 ? normalLocalXZ[1] / length : 0;
  pushQuad(
    sink,
    x1, bottom1, z1,
    x2, bottom2, z2,
    x2, top2, z2,
    x1, top1, z1,
    nx, 0, nz,
    rgb[0], rgb[1], rgb[2],
  );
}

/** Emit the measured roofscape into an already-existing merged solid sink. The
 * center offset converts packed simulator-local evidence coordinates into the
 * landmark group's centroid-local frame; pass zero for a world-local sink. */
export function pushGilmerMeasuredRoofscape(
  sink: GeometrySink,
  centerX: number,
  centerZ: number,
  parentPadBaseY: number,
  terrain: TerrainSampler | undefined,
  roofHex: number,
  verticalHex: number,
): GilmerRoofscapeEmission {
  const datum = verticalDatum(parentPadBaseY, terrain);
  const roofRgb = colorRGB(roofHex);
  const verticalRgb = colorRGB(verticalHex);
  const start = sink.triangleCount;
  for (const plane of GILMER_COMPLETE_ROOF_DATA.membranePolygons) {
    for (const polygon of plane.polygons) pushMeasuredSurfacePolygon(sink, polygon, datum, centerX, centerZ, roofRgb);
  }
  for (const plane of GILMER_COMPLETE_ROOF_DATA.capPolygons) {
    for (const polygon of plane.polygons) pushMeasuredSurfacePolygon(sink, polygon, datum, centerX, centerZ, roofRgb);
  }
  const surfaceTriangles = sink.triangleCount - start;
  const beforeWalls = sink.triangleCount;
  for (const wall of GILMER_COMPLETE_ROOF_DATA.wallSegments) {
    pushVerticalSegment(
      sink,
      wall.x1z1Local[0] - centerX, wall.x1z1Local[1] - centerZ,
      wall.x2z2Local[0] - centerX, wall.x2z2Local[1] - centerZ,
      wall.bottomZ1 - datum,
      wall.bottomZ2 - datum,
      wall.topZ1 - datum,
      wall.topZ2 - datum,
      wall.normalLocalXZ,
      verticalRgb,
    );
  }
  const transitionWallTriangles = sink.triangleCount - beforeWalls;
  return { triangles: sink.triangleCount - start, surfaceTriangles, transitionWallTriangles };
}

/** Piecewise measured vertical shell wall. Unlike ordinary uniform extrusion,
 * each boundary segment reaches the spatially nearest measured termination. */
export function pushGilmerPiecewiseOuterWall(
  sink: GeometrySink,
  outline: readonly Vec2[],
  y0: number,
  profile: GilmerWallTopProfile,
  hex: number,
  inset = 0,
): number {
  const start = sink.triangleCount;
  const [r, g, b] = colorRGB(hex);
  for (let edgeIndex = 0; edgeIndex < outline.length; edgeIndex += 1) {
    const a = outline[edgeIndex]!;
    const c = outline[(edgeIndex + 1) % outline.length]!;
    const ex = c[0] - a[0];
    const ez = c[1] - a[1];
    const length = Math.hypot(ex, ez);
    if (length < 1e-6) continue;
    const nx = ez / length;
    const nz = -ex / length;
    const stops = [0, ...profile.breakpointsForEdge(edgeIndex), 1];
    for (let stop = 0; stop + 1 < stops.length; stop += 1) {
      const ta = stops[stop]!;
      const tb = stops[stop + 1]!;
      if (tb - ta < 1e-7) continue;
      const ax = a[0] + ex * ta - nx * inset;
      const az = a[1] + ez * ta - nz * inset;
      const cx = a[0] + ex * tb - nx * inset;
      const cz = a[1] + ez * tb - nz * inset;
      const ya = profile.heightAtEdge(edgeIndex, ta);
      const yb = profile.heightAtEdge(edgeIndex, tb);
      if (Math.min(ya, yb) - y0 <= 0.01) continue;
      pushQuad(
        sink,
        ax, y0, az,
        ax, ya, az,
        cx, yb, cz,
        cx, y0, cz,
        nx, 0, nz,
        r, g, b,
      );
    }
  }
  return sink.triangleCount - start;
}

/** Append complete additive detail triangles only where every vertex is below
 * the measured Gilmer termination nearest in plan. This rejects whole invented
 * panels rather than clipping them into unmeasured partial fragments. */
export function appendSinkTrianglesBelowGilmerTermination(
  target: GeometrySink,
  source: GeometrySink,
  profile: GilmerWallTopProfile,
  toleranceMeters = 0.08,
): void {
  for (let triangle = 0; triangle < source.triangleCount; triangle += 1) {
    const offset = triangle * 9;
    const x = ((source.positions[offset] ?? 0) + (source.positions[offset + 3] ?? 0) + (source.positions[offset + 6] ?? 0)) / 3;
    const z = ((source.positions[offset + 2] ?? 0) + (source.positions[offset + 5] ?? 0) + (source.positions[offset + 8] ?? 0)) / 3;
    const projection = profile.projectPoint([x, z]);
    const maximumY = profile.heightAtRingDistance(projection.ringDistanceMeters) + toleranceMeters;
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
