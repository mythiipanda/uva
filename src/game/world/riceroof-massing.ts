import earcut from "earcut";
import { colorRGB, pushQuad, pushTri, type GeometrySink } from "../render/merge";
import type { TerrainSampler } from "./terrain-sampler";
import { RICE_MEASURED_ROOF_DATA } from "./riceroof-data";

/**
 * Measured Rice Hall roofscape replacement for w44528406 (lane R5RICEROOF1).
 *
 * [M] USGS LAZ evidence supports a multi-system roof: lower z189m horizontal
 * membrane ownership, four coordinated 22.5-23.8deg tilted panel/canopy fields,
 * a z194.058m upper deck, a z192.018m small cap, and a z194.792m raised cap.
 * The measured northeast court/open end is unroofed and is never capped here.
 *
 * [D] Production ownership derives from exact 0.5m occupied-cell raster ownership,
 * then applies a disclosed 1.0m simplification. Sub-1m² raster pinholes are filled;
 * the large measured plane4 underslots remain encoded in the exterior support
 * boundary. The lower z189 membrane is a continuous substrate beneath/around the
 * canopy system, while vertically separated higher surfaces own the visible top.
 *
 * [D] Heights remain NAVD88 evidence coordinates. Emission subtracts live terrain
 * provenance outer-origin elevation plus the freshly measured parent pad, so the
 * final world height is evidenceZ minus outer-origin elevation after pad translation.
 *
 * [I]/[U] Persistent vertical separations are closed with conservative wall/curb
 * planes at measured higher-surface support boundaries. Exact rack/curb XY and the
 * court facade occlusion line are not surveyed; the court closure therefore uses
 * the measured open-boundary support line and measured z172.05m court median without
 * invented windows, equipment, panel cells, rails, fans, or facade ornament.
 */
export const RICE_MEASURED_ROOF_BUILDING_ID = "w44528406";
export const RICE_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS = 174.90011596679688;
export const RICE_OPEN_SHELL_EDGE_INDICES = Object.freeze([12, 13, 14, 15] as const);

type Vec2 = readonly [number, number];
type RiceData = typeof RICE_MEASURED_ROOF_DATA;

export interface RiceRoofscapeEmission {
  readonly triangles: number;
  readonly surfaceTriangles: number;
  readonly transitionWallTriangles: number;
  readonly courtClosureTriangles: number;
}

export function isRiceMeasuredRoofBuilding(buildingId: string): boolean {
  return buildingId === RICE_MEASURED_ROOF_BUILDING_ID;
}

export function riceOuterOriginElevationMeters(terrain?: TerrainSampler): number {
  const outer = terrain?.terrain?.provenance?.verticalAlignment?.outerOriginElevationMeters;
  return typeof outer === "number" && Number.isFinite(outer) ? outer : RICE_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS;
}

function verticalDatum(parentPadBaseY: number, terrain?: TerrainSampler): number {
  return riceOuterOriginElevationMeters(terrain) + parentPadBaseY;
}

function pushOrientedTriangle(
  sink: GeometrySink,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  rgb: readonly [number, number, number],
  upward: boolean,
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
  if ((ny >= 0) === upward) pushTri(sink, ax, ay, az, bx, by, bz, cx, cy, cz, nx, ny, nz, rgb[0], rgb[1], rgb[2]);
  else pushTri(sink, ax, ay, az, cx, cy, cz, bx, by, bz, -nx, -ny, -nz, rgb[0], rgb[1], rgb[2]);
}

interface MeasuredPolygonLike {
  readonly shell: readonly Vec2[];
  readonly holes: readonly (readonly Vec2[])[];
  readonly shellZNavd88: readonly number[];
  readonly holeZNavd88: readonly (readonly number[])[];
}

function pushMeasuredSurfacePolygon(
  sink: GeometrySink,
  polygon: MeasuredPolygonLike,
  datum: number,
  centerX: number,
  centerZ: number,
  rgb: readonly [number, number, number],
  undersideOffsetMeters = 0,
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
  if (!absoluteHeights.every((height) => Number.isFinite(height))) throw new Error("Rice measured roof polygon is missing per-vertex NAVD88 heights");
  const indices = earcut(flat, holeIndices.length > 0 ? holeIndices : undefined, 2);
  const start = sink.triangleCount;
  for (let triangle = 0; triangle + 2 < indices.length; triangle += 3) {
    const ia = indices[triangle]!;
    const ib = indices[triangle + 1]!;
    const ic = indices[triangle + 2]!;
    pushOrientedTriangle(
      sink,
      flat[ia * 2]! - centerX, absoluteHeights[ia]! - datum, flat[ia * 2 + 1]! - centerZ,
      flat[ib * 2]! - centerX, absoluteHeights[ib]! - datum, flat[ib * 2 + 1]! - centerZ,
      flat[ic * 2]! - centerX, absoluteHeights[ic]! - datum, flat[ic * 2 + 1]! - centerZ,
      rgb,
      true,
    );
    if (undersideOffsetMeters > 0) {
      pushOrientedTriangle(
        sink,
        flat[ia * 2]! - centerX, absoluteHeights[ia]! - datum - undersideOffsetMeters, flat[ia * 2 + 1]! - centerZ,
        flat[ib * 2]! - centerX, absoluteHeights[ib]! - datum - undersideOffsetMeters, flat[ib * 2 + 1]! - centerZ,
        flat[ic * 2]! - centerX, absoluteHeights[ic]! - datum - undersideOffsetMeters, flat[ic * 2 + 1]! - centerZ,
        rgb,
        false,
      );
    }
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
  // Match triangle winding to the measured outward normal. The primary order is
  // correct for the clockwise local ownership rings, while perimeter-connected
  // court boundary segments can carry the opposite measured orientation.
  const geometricNx = -(z2 - z1);
  const geometricNz = x2 - x1;
  const flip = geometricNx * nx + geometricNz * nz < 0;
  if (flip) {
    pushQuad(
      sink,
      x1, bottom1, z1,
      x1, top1, z1,
      x2, top2, z2,
      x2, bottom2, z2,
      nx, 0, nz,
      rgb[0], rgb[1], rgb[2],
    );
  } else {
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
}

function surfaceHex(kind: string, membraneHex: number, canopyHex: number, upperHex: number): number {
  if (kind === "tilted-canopy") return canopyHex;
  if (kind === "upper-deck-cap") return upperHex;
  return membraneHex;
}

/** Emit the measured roofscape into the existing merged landmark solid sink.
 * Center offsets convert world-local evidence coordinates into the landmark's
 * centroid-local frame. No mesh, material, texture, light, or draw call is added. */
export function pushRiceMeasuredRoofscape(
  sink: GeometrySink,
  centerX: number,
  centerZ: number,
  parentPadBaseY: number,
  terrain: TerrainSampler | undefined,
  membraneHex: number,
  canopyHex: number,
  upperHex: number,
  transitionHex: number,
  courtHex: number,
): RiceRoofscapeEmission {
  const datum = verticalDatum(parentPadBaseY, terrain);
  const start = sink.triangleCount;
  for (const family of RICE_MEASURED_ROOF_DATA.surfaceFamilies) {
    const rgb = colorRGB(surfaceHex(family.kind, membraneHex, canopyHex, upperHex));
    // Tilted panels/canopies are visible from below at walking scale. Keep the measured
    // top plane exact and add only a thin 80mm downward underside skin; flat structural
    // decks and the continuous membrane remain single-sided roof construction.
    const undersideOffset = family.kind === "tilted-canopy" ? 0.08 : 0;
    for (const polygon of family.polygons) pushMeasuredSurfacePolygon(sink, polygon, datum, centerX, centerZ, rgb, undersideOffset);
  }
  const surfaceTriangles = sink.triangleCount - start;
  const transitionRgb = colorRGB(transitionHex);
  const beforeTransitions = sink.triangleCount;
  for (const wall of RICE_MEASURED_ROOF_DATA.wallSegments) {
    pushVerticalSegment(
      sink,
      wall.x1z1Local[0] - centerX, wall.x1z1Local[1] - centerZ,
      wall.x2z2Local[0] - centerX, wall.x2z2Local[1] - centerZ,
      wall.bottomZ1 - datum,
      wall.bottomZ2 - datum,
      wall.topZ1 - datum,
      wall.topZ2 - datum,
      wall.normalLocalXZ,
      transitionRgb,
    );
  }
  const transitionWallTriangles = sink.triangleCount - beforeTransitions;
  const courtRgb = colorRGB(courtHex);
  const beforeCourt = sink.triangleCount;
  for (const wall of RICE_MEASURED_ROOF_DATA.courtWallSegments) {
    pushVerticalSegment(
      sink,
      wall.x1z1Local[0] - centerX, wall.x1z1Local[1] - centerZ,
      wall.x2z2Local[0] - centerX, wall.x2z2Local[1] - centerZ,
      wall.bottomZ1 - datum,
      wall.bottomZ2 - datum,
      wall.topZ1 - datum,
      wall.topZ2 - datum,
      wall.normalLocalXZ,
      courtRgb,
    );
  }
  const courtClosureTriangles = sink.triangleCount - beforeCourt;
  return { triangles: sink.triangleCount - start, surfaceTriangles, transitionWallTriangles, courtClosureTriangles };
}

export interface RiceWallTopProfile {
  readonly ringKind: "outerShell";
  readonly totalLengthMeters: number;
  readonly measuredKnotCount: number;
  readonly minimumY: number;
  readonly maximumY: number;
  heightAtEdge(edgeIndex: number, alongT: number): number;
  breakpointsForEdge(edgeIndex: number): readonly number[];
  projectPoint(point: readonly [number, number]): { lateralDistanceMeters: number; edgeIndex: number; edgeT: number };
  heightAtPoint(point: readonly [number, number]): number;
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

function projectPointToRing(ring: readonly (readonly number[])[], point: readonly [number, number]) {
  let best = { lateralDistanceMeters: Infinity, edgeIndex: 0, edgeT: 0 };
  for (let index = 0; index < ring.length; index += 1) {
    const projected = projectPointToEdge(point, ring[index]!, ring[(index + 1) % ring.length]!);
    if (projected.lateralDistanceMeters < best.lateralDistanceMeters) {
      best = { lateralDistanceMeters: projected.lateralDistanceMeters, edgeIndex: index, edgeT: projected.t };
    }
  }
  return best;
}

const OPEN_EDGES = new Set<number>(RICE_OPEN_SHELL_EDGE_INDICES);

/** Piecewise measured Rice walltop sampler. Reliable termination knots are sampled
 * only on their measured shell edges. Open edges 12-15 and unresolved short rows use
 * the caller's conservative lower fallback rather than fabricated roof terminations. */
export function createRiceTerminationProfile(
  ring: readonly (readonly number[])[],
  centerX: number,
  centerZ: number,
  parentPadBaseY: number,
  terrain: TerrainSampler | undefined,
  unresolvedFallbackY: number,
): RiceWallTopProfile {
  const datum = verticalDatum(parentPadBaseY, terrain);
  const layout = ringLayout(ring);
  const knots = RICE_MEASURED_ROOF_DATA.terminationKnots.map((knot) => ({
    ...knot,
    sourceEdgeIndices: knot.sourceEdgeIndices as readonly number[],
    x: knot.x - centerX,
    z: knot.z - centerZ,
    y: knot.zNavd88 - datum,
  }));
  if (knots.length < 2) throw new Error("Rice termination evidence is incomplete");
  const edgeStops: Array<Array<{ t: number; y: number }>> = Array.from({ length: ring.length }, () => []);
  // Evidence edge indices are locked to the unchanged packed shell winding. Production
  // wall emission uses an ensureCCW-reversed copy of that shell, so map the evidence edge
  // onto the matching geometric edge instead of silently rotating ownership around the ring.
  let signedArea = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index]!;
    const b = ring[(index + 1) % ring.length]!;
    signedArea += a[0]! * b[1]! - b[0]! * a[1]!;
  }
  const ringIsReversedFromEvidence = signedArea > 0;
  const ringEdgeForEvidenceEdge = (evidenceEdgeIndex: number): number => {
    if (!ringIsReversedFromEvidence) return evidenceEdgeIndex;
    return (ring.length - 2 - evidenceEdgeIndex + ring.length * 2) % ring.length;
  };
  for (let evidenceEdgeIndex = 0; evidenceEdgeIndex < ring.length; evidenceEdgeIndex += 1) {
    if (OPEN_EDGES.has(evidenceEdgeIndex)) continue;
    const edgeIndex = ringEdgeForEvidenceEdge(evidenceEdgeIndex);
    const a = ring[edgeIndex]!;
    const b = ring[(edgeIndex + 1) % ring.length]!;
    for (const knot of knots) {
      if (!knot.sourceEdgeIndices.includes(evidenceEdgeIndex)) continue;
      const projected = projectPointToEdge([knot.x, knot.z], a, b);
      if (projected.rawT < -0.025 || projected.rawT > 1.025 || projected.lateralDistanceMeters > 0.75) continue;
      edgeStops[edgeIndex]!.push({ t: projected.t, y: knot.y });
    }
    edgeStops[edgeIndex]!.sort((p, q) => p.t - q.t);
    const deduped: Array<{ t: number; y: number }> = [];
    for (const stop of edgeStops[edgeIndex]!) {
      const previous = deduped[deduped.length - 1];
      if (previous && Math.abs(previous.t - stop.t) < 1e-5) previous.y = (previous.y + stop.y) / 2;
      else deduped.push({ ...stop });
    }
    edgeStops[edgeIndex] = deduped;
  }
  const heightAtEdge = (edgeIndex: number, alongT: number): number => {
    const stops = edgeStops[edgeIndex]!;
    if (stops.length === 0) return unresolvedFallbackY;
    const t = Math.max(0, Math.min(1, alongT));
    if (stops.length === 1 || t <= stops[0]!.t) return stops[0]!.y;
    if (t >= stops[stops.length - 1]!.t) return stops[stops.length - 1]!.y;
    for (let index = 0; index + 1 < stops.length; index += 1) {
      const a = stops[index]!;
      const b = stops[index + 1]!;
      if (t >= a.t && t <= b.t) {
        const f = (t - a.t) / Math.max(1e-9, b.t - a.t);
        return a.y + (b.y - a.y) * f;
      }
    }
    return stops[stops.length - 1]!.y;
  };
  const heightAtPoint = (point: readonly [number, number]): number => {
    const projected = projectPointToRing(ring, point);
    return heightAtEdge(projected.edgeIndex, projected.edgeT);
  };
  const measuredYs = knots.map((knot) => knot.y);
  return {
    ringKind: "outerShell",
    totalLengthMeters: layout.totalLength,
    measuredKnotCount: knots.length,
    minimumY: Math.min(...measuredYs),
    maximumY: Math.max(...measuredYs),
    heightAtEdge,
    breakpointsForEdge(edgeIndex) {
      return edgeStops[edgeIndex]!.map((stop) => stop.t).filter((t) => t > 1e-6 && t < 1 - 1e-6);
    },
    projectPoint(point) {
      return projectPointToRing(ring, point);
    },
    heightAtPoint,
  };
}

/** Piecewise measured vertical shell wall. Unlike ordinary uniform extrusion,
 * each accepted boundary segment reaches its measured termination profile. */
export function pushRicePiecewiseOuterWall(
  sink: GeometrySink,
  outline: readonly Vec2[],
  y0: number,
  profile: RiceWallTopProfile,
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

export function riceMeasuredPlaneById(planeId: number): RiceData["planes"][number] | undefined {
  return RICE_MEASURED_ROOF_DATA.planes.find((plane) => plane.planeId === planeId);
}
