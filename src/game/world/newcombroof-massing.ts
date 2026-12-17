import earcut from "earcut";
import { colorRGB, pushQuad, pushTri, type GeometrySink } from "../render/merge";
import type { TerrainSampler } from "./terrain-sampler";
import { NEWCOMB_COMPLETE_ROOF_DATA } from "./newcombroof-complete-data";

/**
 * Measured Newcomb Hall roofscape replacement for w44528295 (lane R5NEWCOMBROOF1).
 *
 * [M] USGS LAZ tile USGS_LPC_VA_Central_D24_17SQC180120.laz supports the binding
 * multi-level roofscape: a 24.4-25.3deg pitched slate system in four orthogonal
 * aspect families, broad flat/low-slope fields at z169.44/z174.94/z179.2/z181.6m,
 * lower z170.9/z176.2 connectors, a z185.32 high flat field, compact measured caps,
 * and an unroofed interior courtyard low surface at z167.27m.
 *
 * [D] Production polygons in newcombroof-complete-data.ts derive deterministically
 * from exact 0.5m occupied-cell ownership and artifact script
 * .artifacts/orchestrate/uva/r5newcombroof1/derive_newcomb_roof.py. Thirty measured
 * production plane families are retained with exact reference equations. Small
 * steep fragments and narrow coping strips are conservatively consolidated under
 * the triangle ceiling rather than invented as equipment microgeometry. The
 * measured courtyard void is cut from all roof ownership.
 *
 * [D] Heights are NAVD88 evidence coordinates but vertical registration is live:
 * emission subtracts terrain provenance outer-origin elevation plus the freshly
 * recomputed parent pad. Final world height is evidenceZ - outerOriginElevation.
 *
 * [I] Internal vertical drops are placed at higher-surface ownership boundaries
 * and face lower measured surfaces. Void shaft walls drop from adjacent measured
 * roof planes toward the measured z167.27m low surface. Exact wall thickness,
 * curb construction, drainage hardware, and architectural use of the opening are
 * occlusion-limited and are not invented.
 *
 * [U] outerShell:1/3/8/15 are raw-only or unmeasured and use adjacent measured
 * production surfaces as less-certain terminations. z188 ridge-cap and z191.9m
 * raised-element clusters are measured but unsegmented as planes and are omitted
 * conservatively. Production coverage is intentionally simplified at 3.5m after
 * exact measured seeding.
 */
export const NEWCOMB_MEASURED_ROOF_BUILDING_ID = "w44528295";
export const NEWCOMB_PACKED_WALLPLATE_HEIGHT_METERS = 10.2;
/** Immutable snapshot used only by terrainless structural construction probes.
 * Production emission reads the live terrain provenance instead. */
export const NEWCOMB_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS = 174.90011596679688;

type Vec2 = readonly [number, number];

export interface NewcombFacadeTopNode {
  readonly s: number;
  readonly y: number;
}

export interface NewcombRoofscapeEmission {
  readonly triangles: number;
  readonly surfaceTriangles: number;
  readonly transitionWallTriangles: number;
  readonly wellWallTriangles: number;
}

export function isNewcombMeasuredRoofBuilding(buildingId: string): boolean {
  return buildingId === NEWCOMB_MEASURED_ROOF_BUILDING_ID;
}

/** Reads the live packed terrain provenance rather than freezing the current
 * vertical datum. The constant fallback exists only when a terrainless
 * structural probe has no sampler/provenance object at all. */
export function newcombOuterOriginElevationMeters(terrain?: TerrainSampler): number {
  const outer = terrain?.terrain?.provenance?.verticalAlignment?.outerOriginElevationMeters;
  return typeof outer === "number" && Number.isFinite(outer) ? outer : NEWCOMB_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS;
}

function verticalDatum(parentPadBaseY: number, terrain?: TerrainSampler): number {
  return newcombOuterOriginElevationMeters(terrain) + parentPadBaseY;
}

/** Piecewise measured facade top ownership in production pre-pad local Y.
 * Profiles are indexed exactly like the unchanged CCW production shell ring.
 * The local x/z transform already makes the packed ring positive-area/CCW, so
 * derivation preserves the original edge indices and along directions. */
export function newcombFacadeTopProfiles(parentPadBaseY: number, terrain?: TerrainSampler): readonly (readonly NewcombFacadeTopNode[])[] {
  const datum = verticalDatum(parentPadBaseY, terrain);
  return NEWCOMB_COMPLETE_ROOF_DATA.edgeProfiles.map((edge) =>
    edge.profile.map((node) => ({ s: node.s, y: node.z - datum })),
  );
}


function projectPointToSegment(point: readonly [number, number], a: Vec2, b: Vec2) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const lengthSquared = dx * dx + dz * dz;
  const t = lengthSquared < 1e-12 ? 0 : Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / lengthSquared));
  const x = a[0] + dx * t;
  const z = a[1] + dz * t;
  return { x, z, t, distance: Math.hypot(point[0] - x, point[1] - z) };
}

function profileYAt(profile: readonly NewcombFacadeTopNode[], edgeLength: number, along: number): number {
  const clamped = Math.max(0, Math.min(edgeLength, along));
  if (clamped <= profile[0]!.s) return profile[0]!.y;
  for (let index = 0; index + 1 < profile.length; index += 1) {
    const a = profile[index]!;
    const b = profile[index + 1]!;
    if (clamped <= b.s + 1e-8) {
      const span = b.s - a.s;
      if (span <= 1e-8) return b.y;
      const t = Math.max(0, Math.min(1, (clamped - a.s) / span));
      return a.y * (1 - t) + b.y * t;
    }
  }
  return profile[profile.length - 1]!.y;
}

/** Measured termination height at the nearest unchanged shell-boundary projection.
 * Used only to keep or drop complete additive detail triangles; it never clips
 * those triangles into invented partial fragments. */
export function newcombMeasuredTerminationYAtPoint(
  ring: readonly Vec2[],
  profiles: readonly (readonly NewcombFacadeTopNode[])[],
  point: readonly [number, number],
): number {
  let best = { distance: Infinity, y: profiles[0]?.[0]?.y ?? 0 };
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index]!;
    const b = ring[(index + 1) % ring.length]!;
    const projection = projectPointToSegment(point, a, b);
    if (projection.distance < best.distance) {
      const edgeLength = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const profile = profiles[index];
      best = {
        distance: projection.distance,
        y: profile && profile.length >= 2 ? profileYAt(profile, edgeLength, projection.t * edgeLength) : best.y,
      };
    }
  }
  return best.y;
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
  if (ny >= 0) {
    pushTri(sink, ax, ay, az, bx, by, bz, cx, cy, cz, nx, ny, nz, rgb[0], rgb[1], rgb[2]);
  } else {
    pushTri(sink, ax, ay, az, cx, cy, cz, bx, by, bz, -nx, -ny, -nz, rgb[0], rgb[1], rgb[2]);
  }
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
  for (const hole of polygon.holes) {
    holeIndices.push(flat.length / 2);
    appendRing(hole, polygon.holeZNavd88?.[polygon.holes.indexOf(hole)]);
  }
  if (!absoluteHeights.every((height) => Number.isFinite(height))) {
    throw new Error("Newcomb measured roof polygon is missing per-vertex NAVD88 heights");
  }
  const indices = earcut(flat, holeIndices.length > 0 ? holeIndices : undefined, 2);
  const start = sink.triangleCount;
  for (let triangle = 0; triangle + 2 < indices.length; triangle += 3) {
    const ia = indices[triangle]!;
    const ib = indices[triangle + 1]!;
    const ic = indices[triangle + 2]!;
    pushUpwardTriangle(
      sink,
      flat[ia * 2]!, absoluteHeights[ia]! - datum, flat[ia * 2 + 1]!,
      flat[ib * 2]!, absoluteHeights[ib]! - datum, flat[ib * 2 + 1]!,
      flat[ic * 2]!, absoluteHeights[ic]! - datum, flat[ic * 2 + 1]!,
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

/** Emits the measured roofscape exactly once into the existing merged solid
 * sink: production surface ownership families, higher-boundary vertical drops,
 * and the open interior-void shaft walls. This introduces no mesh, material,
 * texture, shader/program, light, network resource, collision surface, worker
 * payload, or draw call. */
export function pushNewcombMeasuredRoofscape(
  sink: GeometrySink,
  parentPadBaseY: number,
  terrain: TerrainSampler | undefined,
  roofHex: number,
  verticalHex: number,
): NewcombRoofscapeEmission {
  const datum = verticalDatum(parentPadBaseY, terrain);
  const roofRgb = colorRGB(roofHex);
  const verticalRgb = colorRGB(verticalHex);
  const start = sink.triangleCount;

  for (const plane of NEWCOMB_COMPLETE_ROOF_DATA.roofPolygons) {
    for (const polygon of plane.polygons) pushMeasuredSurfacePolygon(sink, polygon, datum, roofRgb);
  }
  const surfaceTriangles = sink.triangleCount - start;

  // Measured vertical closures are visible from both roof levels in this
  // complex nonconvex roofscape. The evidence owns the separation plane but not
  // architectural thickness, so the reverse face uses a minimal 3.5cm renderer
  // backing offset rather than claiming a measured wall thickness. Each segment
  // is also continued 0.6m past its endpoints with linearly extrapolated endpoint
  // heights. That small overlap is occlusion closure within the production
  // simplification tolerance, not an inventoried architectural return: without
  // it, zero-thickness mitered closure lines leave sky-visible wedges at concave
  // roofscape corners even though both measured sides are present.
  const backingThicknessM = 0.035;
  const closureEndpointOverlapM = 0.6;
  const pushBackedVerticalSegment = (
    x1: number,
    z1: number,
    x2: number,
    z2: number,
    bottom1: number,
    bottom2: number,
    top1: number,
    top2: number,
    normalLocalXZ: readonly [number, number],
    extendStart = true,
    extendEnd = true,
  ) => {
    const segmentDx = x2 - x1;
    const segmentDz = z2 - z1;
    const segmentLength = Math.hypot(segmentDx, segmentDz);
    let ex1 = x1;
    let ez1 = z1;
    let ex2 = x2;
    let ez2 = z2;
    let eBottom1 = bottom1;
    let eBottom2 = bottom2;
    let eTop1 = top1;
    let eTop2 = top2;
    if (segmentLength > 1e-8) {
      const ux = segmentDx / segmentLength;
      const uz = segmentDz / segmentLength;
      const startOverlap = extendStart ? closureEndpointOverlapM : 0;
      const endOverlap = extendEnd ? closureEndpointOverlapM : 0;
      ex1 -= ux * startOverlap;
      ez1 -= uz * startOverlap;
      ex2 += ux * endOverlap;
      ez2 += uz * endOverlap;
      // Keep the measured endpoint heights unchanged through the small overlap.
      // This is deliberately a closure flap, not an extrapolated precise walltop;
      // it also cannot invert a near-zero-height measured transition.
    }
    pushVerticalSegment(sink, ex1, ez1, ex2, ez2, eBottom1, eBottom2, eTop1, eTop2, normalLocalXZ, verticalRgb);
    const normalLength = Math.hypot(normalLocalXZ[0], normalLocalXZ[1]);
    if (normalLength <= 1e-8) return;
    const nx = normalLocalXZ[0] / normalLength;
    const nz = normalLocalXZ[1] / normalLength;
    const offsetX = -nx * backingThicknessM;
    const offsetZ = -nz * backingThicknessM;
    pushVerticalSegment(
      sink,
      ex1 + offsetX,
      ez1 + offsetZ,
      ex2 + offsetX,
      ez2 + offsetZ,
      eBottom1,
      eBottom2,
      eTop1,
      eTop2,
      [-nx, -nz],
      verticalRgb,
    );
  };

  const closureExtensionFlags = (segments: readonly { readonly x1z1Local: readonly number[]; readonly x2z2Local: readonly number[] }[]) => {
    const key = (x: number, z: number) => `${x.toFixed(2)},${z.toFixed(2)}`;
    const incidents = new Map<string, { index: number; end: 0 | 1; ux: number; uz: number }[]>();
    segments.forEach((segment, index) => {
      const x1 = segment.x1z1Local[0]!;
      const z1 = segment.x1z1Local[1]!;
      const x2 = segment.x2z2Local[0]!;
      const z2 = segment.x2z2Local[1]!;
      const length = Math.hypot(x2 - x1, z2 - z1);
      if (length <= 1e-8) return;
      const ux = (x2 - x1) / length;
      const uz = (z2 - z1) / length;
      for (const end of [0, 1] as const) {
        const pointKey = end === 0 ? key(x1, z1) : key(x2, z2);
        const row = incidents.get(pointKey) ?? [];
        // The vector points away from the shared endpoint into this segment.
        row.push({ index, end, ux: end === 0 ? ux : -ux, uz: end === 0 ? uz : -uz });
        incidents.set(pointKey, row);
      }
    });
    const shouldExtend = (segment: (typeof segments)[number], index: number, end: 0 | 1) => {
      const point = end === 0 ? segment.x1z1Local : segment.x2z2Local;
      const rows = incidents.get(key(point[0]!, point[1]!)) ?? [];
      const self = rows.find((row) => row.index === index && row.end === end);
      if (!self) return true;
      let hasStraightContinuation = false;
      let hasCorner = false;
      for (const other of rows) {
        if (other.index === index && other.end === end) continue;
        const dot = self.ux * other.ux + self.uz * other.uz;
        if (dot < -0.995) hasStraightContinuation = true;
        else hasCorner = true;
      }
      return hasCorner || !hasStraightContinuation;
    };
    return segments.map((segment, index) => [shouldExtend(segment, index, 0), shouldExtend(segment, index, 1)] as const);
  };

  const beforeWalls = sink.triangleCount;
  const transitionFlags = closureExtensionFlags(NEWCOMB_COMPLETE_ROOF_DATA.wallSegments);
  for (const [wallIndex, wall] of NEWCOMB_COMPLETE_ROOF_DATA.wallSegments.entries()) {
    pushBackedVerticalSegment(
      wall.x1z1Local[0], wall.x1z1Local[1],
      wall.x2z2Local[0], wall.x2z2Local[1],
      wall.bottomZ1 - datum,
      wall.bottomZ2 - datum,
      wall.topZ1 - datum,
      wall.topZ2 - datum,
      wall.normalLocalXZ,
      transitionFlags[wallIndex]?.[0] ?? true,
      transitionFlags[wallIndex]?.[1] ?? true,
    );
  }
  const transitionWallTriangles = sink.triangleCount - beforeWalls;

  const beforeWellWalls = sink.triangleCount;
  const wellFlags = closureExtensionFlags(NEWCOMB_COMPLETE_ROOF_DATA.wellWallSegments);
  for (const [wallIndex, wall] of NEWCOMB_COMPLETE_ROOF_DATA.wellWallSegments.entries()) {
    pushBackedVerticalSegment(
      wall.x1z1Local[0], wall.x1z1Local[1],
      wall.x2z2Local[0], wall.x2z2Local[1],
      wall.bottomZ - datum,
      wall.bottomZ - datum,
      wall.topZ1 - datum,
      wall.topZ2 - datum,
      wall.normalLocalXZ,
      wellFlags[wallIndex]?.[0] ?? true,
      wellFlags[wallIndex]?.[1] ?? true,
    );
  }
  const wellWallTriangles = sink.triangleCount - beforeWellWalls;
  return {
    triangles: sink.triangleCount - start,
    surfaceTriangles,
    transitionWallTriangles,
    wellWallTriangles,
  };
}
