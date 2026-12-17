import earcut from "earcut";
import { colorRGB, pushQuad, pushTri, type GeometrySink } from "../render/merge";
import type { TerrainSampler } from "./terrain-sampler";
import { ELSON_COMPLETE_ROOF_DATA } from "./elsonroof-complete-data";

/**
 * Measured Elson Building hybrid roofscape replacement for w44528527
 * (lane R5ELSONROOF1).
 *
 * [M] USGS LAZ tile USGS_LPC_VA_Central_D24_17SQC190120.laz (SHA256
 * ff9d0877cddca2c40da446a354d17156891e998712e81a0a18488f5997097974) supports
 * the binding hybrid roofscape: dominant low flat field z156.744m (0.16deg),
 * low z157.1 perimeter parapet/edge strips, upper flat fields/fragments
 * z159.86-160.39m, architectural steep planes at 24.7-35.7deg with centroid
 * z159.33-163.21m, and the compact dense nonplanar raised central cap
 * z166.24-168.32m documented in r5nexttierev0. The packed uniform hipped
 * massing at scalar 15.5m is categorically false spatially.
 *
 * [D] Production polygons in elsonroof-complete-data.ts derive deterministically
 * from exact 0.5m occupied-cell ownership and the artifact script
 * .artifacts/orchestrate/uva/r5elsonroof1/derive_elson_roof.py. The nineteen
 * perturbation-stable measured planes retain exact reference equations; the
 * contract's named small fragments (9-11, 14-15, 20, 25-27; all under 300
 * points) use the contract-permitted documented support-inset treatment.
 * z-continuous measured contact pairs direct-seam; persistent vertical
 * separations are wall/curb-backed at higher-surface ownership boundaries.
 * The measured nonplanar cap is emitted as a grid-interpolated mesh inside
 * its exact measured occupied-cell support. No courtyard holes are cut (the
 * evidence measures none); no equipment or seam microgeometry is invented.
 *
 * [D] Heights are NAVD88 evidence coordinates but vertical registration is live:
 * emission subtracts terrain provenance outer-origin elevation plus the freshly
 * recomputed parent pad. Final world height is evidenceZ - outerOriginElevation.
 *
 * [I] Internal vertical drops are placed at higher-surface ownership boundaries
 * and face lower measured surfaces. Exact wall/curb XY is lidar-occluded, so
 * this is the contract's measured-placement rule rather than surveyed wall
 * lines. Wall thickness, cap construction, and drainage hardware are unknown
 * and are not invented.
 *
 * [U] Short boundary teeth rows are not independent termination evidence; the
 * measured adjacent surface continues there. Production coverage is simplified
 * at 1.5m after exact measured seeding for the production triangle ceiling.
 */

export const ELSON_MEASURED_ROOF_BUILDING_ID = "w44528527";
export const ELSON_PACKED_WALLPLATE_HEIGHT_METERS = 15.5;
/** Immutable snapshot used only by terrainless structural construction probes.
 * Production emission reads the live terrain provenance instead. */
export const ELSON_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS = 174.90011596679688;

type Vec2 = readonly [number, number];

export interface ElsonFacadeTopNode {
  readonly s: number;
  readonly y: number;
}

export interface ElsonRoofscapeEmission {
  readonly triangles: number;
  readonly surfaceTriangles: number;
  readonly transitionWallTriangles: number;
  readonly capTriangles: number;
}

export function isElsonMeasuredRoofBuilding(buildingId: string): boolean {
  return buildingId === ELSON_MEASURED_ROOF_BUILDING_ID;
}

/** Reads the live packed terrain provenance rather than freezing the current
 * vertical datum. The constant fallback exists only when a terrainless
 * structural probe has no sampler/provenance object at all. */
export function elsonOuterOriginElevationMeters(terrain?: TerrainSampler): number {
  const outer = terrain?.terrain?.provenance?.verticalAlignment?.outerOriginElevationMeters;
  return typeof outer === "number" && Number.isFinite(outer) ? outer : ELSON_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS;
}

function verticalDatum(parentPadBaseY: number, terrain?: TerrainSampler): number {
  return elsonOuterOriginElevationMeters(terrain) + parentPadBaseY;
}

/** Piecewise measured facade top ownership in production pre-pad local Y.
 * Profiles are indexed exactly like the unchanged CCW production shell ring.
 * The local x/z transform already makes the packed ring positive-area/CCW, so
 * derivation preserves the original edge indices and along directions. */
export function elsonFacadeTopProfiles(parentPadBaseY: number, terrain?: TerrainSampler): readonly (readonly ElsonFacadeTopNode[])[] {
  const datum = verticalDatum(parentPadBaseY, terrain);
  return ELSON_COMPLETE_ROOF_DATA.edgeProfiles.map((edge) =>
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
    throw new Error("Elson measured roof polygon is missing per-vertex NAVD88 heights");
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
export function pushElsonMeasuredRoofscape(
  sink: GeometrySink,
  parentPadBaseY: number,
  terrain: TerrainSampler | undefined,
  roofHex: number,
  verticalHex: number,
): ElsonRoofscapeEmission {
  const datum = verticalDatum(parentPadBaseY, terrain);
  const roofRgb = colorRGB(roofHex);
  const verticalRgb = colorRGB(verticalHex);
  const start = sink.triangleCount;

  for (const plane of ELSON_COMPLETE_ROOF_DATA.roofPolygons) {
    for (const polygon of plane.polygons) pushMeasuredSurfacePolygon(sink, polygon, datum, roofRgb);
  }
  const surfaceTriangles = sink.triangleCount - start;

  const beforeWalls = sink.triangleCount;
  for (const wall of ELSON_COMPLETE_ROOF_DATA.wallSegments) {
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

  // The measured dense nonplanar raised central cap: a grid-interpolated mesh
  // constrained to the exact measured occupied-cell support. Vertical drops at
  // its support boundary are ordinary transition wall segments above.
  const beforeCap = sink.triangleCount;
  const capVertices = ELSON_COMPLETE_ROOF_DATA.cap.vertices;
  for (const triangle of ELSON_COMPLETE_ROOF_DATA.cap.triangles) {
    const a = capVertices[triangle[0]!]!;
    const b = capVertices[triangle[1]!]!;
    const c = capVertices[triangle[2]!]!;
    pushUpwardTriangle(
      sink,
      a.xLocal, a.zNavd88 - datum, a.zLocal,
      b.xLocal, b.zNavd88 - datum, b.zLocal,
      c.xLocal, c.zNavd88 - datum, c.zLocal,
      roofRgb,
    );
  }
  const capTriangles = sink.triangleCount - beforeCap;
  return {
    triangles: sink.triangleCount - start,
    surfaceTriangles,
    transitionWallTriangles,
    capTriangles,
  };
}
