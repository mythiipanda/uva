import earcut from "earcut";
import { colorRGB, pushQuad, pushTri, type GeometrySink } from "../render/merge";
import type { TerrainSampler } from "./terrain-sampler";
import { MCCORMICK_COMPLETE_ROOF_DATA } from "./mccormickroof-complete-data";

/**
 * Complete measured roofscape replacement for the merged McCormick residential
 * shell w378065494 (lane R5MCCORMICKROOF2).
 *
 * [M] USGS LAZ tile USGS_LPC_VA_Central_D24_17SQC180120.laz (SHA256
 * 3716a8892596000786318e64718cc520a0853f40f6f968a674fb92f0abfe4752, LAS 1.4,
 * NAD83(2011)/UTM zone 17N EPSG:6346 horizontal and NAVD88 Geoid18 EPSG:5703
 * vertical) supports exactly 20 stable roof-plane components: fourteen sloped
 * plates, the connector network/panels/spine strips, and two recessed south
 * pads. The same evidence chain measures eight open light wells and piecewise
 * facade termination heights.
 *
 * [D] Production polygons in mccormickroof-complete-data.ts are derived by the
 * deterministic artifact script
 * .artifacts/orchestrate/uva/r5mccormickroof2/derive_mccormick_complete_roof.py:
 * measured support hulls seed a 0.25m ownership raster, unowned fringe cells are
 * nearest-measured-point filled, coverage cleaning/simplification at 0.75m removes
 * quantization teeth, residual numerical connector hairlines close into measured
 * plane 14, the unchanged packed shell clips the result, and the measured
 * open-well ownership is subtracted as holes. The resolved outerShell:21 mixed
 * row is assigned to connector ownership rather than rejected plate projection. Recessed pad margins are not plate
 * extrapolation: planes 18/19 are split into measured cores plus bespoke steep
 * transition meshes controlled by measured south termination fragments.
 *
 * [D] Heights are stored as NAVD88 evidence coordinates but vertical registration
 * is not frozen: every emission subtracts live terrain provenance outer-origin
 * elevation plus the just-recomputed parent terrain pad. Final world height is
 * therefore evidenceZ - outerOriginElevation after the ordinary pad translation.
 *
 * [I] Internal vertical drops are placed at higher-surface ownership boundaries
 * and face the lower measured surface. Light-well shaft walls likewise drop from
 * adjacent measured roof ownership to each well's measured ground-core median.
 * Exact wall membrane thickness, curb cap construction, drainage hardware, and
 * shaft interior finish remain unknown and are not invented.
 *
 * [U] Raster-derived well polygons are uncertain at sub-cell scale; the contract
 * permits the cell raster or a slight inset. The production rings are the exact
 * measured cell ownership simplified at 0.4m without moving their measured
 * component ownership or ground-core heights.
 */
export const MCCORMICK_MEASURED_ROOF_BUILDING_ID = "w378065494";
export const MCCORMICK_PACKED_WALLPLATE_HEIGHT_METERS = 13.5;
/** Immutable snapshot used only by terrainless structural construction probes.
 * Production emission reads the live terrain provenance instead. */
export const MCCORMICK_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS = 174.90011596679688;

type Vec2 = readonly [number, number];

export interface McCormickFacadeTopNode {
  readonly s: number;
  readonly y: number;
}

export interface McCormickRoofscapeEmission {
  readonly triangles: number;
  readonly surfaceTriangles: number;
  readonly transitionWallTriangles: number;
  readonly wellWallTriangles: number;
}

export function isMcCormickMeasuredRoofBuilding(buildingId: string): boolean {
  return buildingId === MCCORMICK_MEASURED_ROOF_BUILDING_ID;
}

/** Reads the live packed terrain provenance rather than freezing the current
 * vertical datum. The constant fallback exists only when a terrainless
 * structural probe has no sampler/provenance object at all. */
export function mccormickOuterOriginElevationMeters(terrain?: TerrainSampler): number {
  const outer = terrain?.terrain?.provenance?.verticalAlignment?.outerOriginElevationMeters;
  return typeof outer === "number" && Number.isFinite(outer) ? outer : MCCORMICK_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS;
}

function verticalDatum(parentPadBaseY: number, terrain?: TerrainSampler): number {
  return mccormickOuterOriginElevationMeters(terrain) + parentPadBaseY;
}

/** Piecewise measured facade top ownership in production pre-pad local Y.
 * Profiles are indexed exactly like the unchanged CCW production shell ring.
 * The local x/z transform already makes the packed ring positive-area/CCW, so
 * derivation preserves the original edge indices and along directions. */
export function mccormickFacadeTopProfiles(parentPadBaseY: number, terrain?: TerrainSampler): readonly (readonly McCormickFacadeTopNode[])[] {
  const datum = verticalDatum(parentPadBaseY, terrain);
  return MCCORMICK_COMPLETE_ROOF_DATA.edgeProfiles.map((edge) =>
    edge.profile.map((node) => ({ s: node.s, y: node.z - datum })),
  );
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
    throw new Error("McCormick measured roof polygon is missing per-vertex NAVD88 heights");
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

/** Emits the complete measured roofscape exactly once into the existing merged
 * solid sink: all 20 measured surface ownership families, the two authored
 * recessed transition margins, higher-boundary vertical drops, and open light-
 * well shaft walls. This introduces no mesh, material, texture, shader/program,
 * light, network resource, collision surface, worker payload, or draw call. */
export function pushMcCormickMeasuredRoofscape(
  sink: GeometrySink,
  parentPadBaseY: number,
  terrain: TerrainSampler | undefined,
  roofHex: number,
  verticalHex: number,
): McCormickRoofscapeEmission {
  const datum = verticalDatum(parentPadBaseY, terrain);
  const roofRgb = colorRGB(roofHex);
  const verticalRgb = colorRGB(verticalHex);
  const start = sink.triangleCount;

  for (const plane of MCCORMICK_COMPLETE_ROOF_DATA.roofPolygons) {
    for (const polygon of plane.polygons) pushMeasuredSurfacePolygon(sink, polygon, datum, roofRgb);
  }
  for (const margin of MCCORMICK_COMPLETE_ROOF_DATA.recessedTransitionMargins) {
    for (const polygon of margin.polygons) pushMeasuredSurfacePolygon(sink, polygon, datum, roofRgb);
  }
  const surfaceTriangles = sink.triangleCount - start;

  const beforeWalls = sink.triangleCount;
  for (const wall of MCCORMICK_COMPLETE_ROOF_DATA.wallSegments) {
    pushVerticalSegment(
      sink,
      wall.x1z1Local[0], wall.x1z1Local[1],
      wall.x2z2Local[0], wall.x2z2Local[1],
      wall.bottomZ1 - datum,
      wall.bottomZ2 - datum,
      wall.topZ1 - datum,
      wall.topZ2 - datum,
      wall.normalLocalXZ,
      verticalRgb,
    );
  }
  const transitionWallTriangles = sink.triangleCount - beforeWalls;

  const beforeWellWalls = sink.triangleCount;
  for (const wall of MCCORMICK_COMPLETE_ROOF_DATA.wellWallSegments) {
    pushVerticalSegment(
      sink,
      wall.x1z1Local[0], wall.x1z1Local[1],
      wall.x2z2Local[0], wall.x2z2Local[1],
      wall.bottomZ - datum,
      wall.bottomZ - datum,
      wall.topZ1 - datum,
      wall.topZ2 - datum,
      wall.normalLocalXZ,
      verticalRgb,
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
