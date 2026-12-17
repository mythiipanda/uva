import earcut from "earcut";
import { colorRGB, pushQuad, pushTri, type GeometrySink } from "../render/merge";
import type { TerrainSampler } from "./terrain-sampler";
import { PHYSICS_COMPLETE_ROOF_DATA } from "./physicsroof-complete-data";

/**
 * Measured Physics Building / Jesse Beams Laboratory roofscape replacement for
 * w44528404 (lane R5PHYSICSROOF1).
 *
 * [M] USGS LAZ tile USGS_LPC_VA_Central_D24_17SQC180120.laz supports the binding
 * hybrid roofscape: broad 24.7deg hip-like main-wing planes, z180.329/z181.138
 * flat fields, z176.277/z176.966 low connectors, z192.08 penthouse/stair planes,
 * and a measured 13.0m2 unroofed interior void at z171.97m.
 *
 * [D] Production polygons in physicsroof-complete-data.ts derive deterministically
 * from exact 0.5m occupied-cell ownership and the artifact script
 * .artifacts/orchestrate/uva/r5physicsroof1/derive_physics_roof.py. The contract's
 * seventeen major measured planes are retained with exact reference equations;
 * coplanar continuations 1/2 and 49/50 are merged only within 0.03m. Smaller
 * occlusion-limited cap/coping fragments are conservatively consolidated under
 * the hard triangle ceiling rather than invented as equipment microgeometry.
 * The measured void is cut from all roof ownership.
 *
 * [D] Heights are NAVD88 evidence coordinates but vertical registration is live:
 * emission subtracts terrain provenance outer-origin elevation plus the freshly
 * recomputed parent pad. Final world height is evidenceZ - outerOriginElevation.
 *
 * [I] Internal vertical drops are placed at higher-surface ownership boundaries
 * and face lower measured surfaces. Void shaft walls drop from adjacent measured
 * roof planes toward the measured z171.97m low surface. Exact wall thickness,
 * curb construction, drainage hardware, and the void's architectural purpose are
 * occlusion-limited and are not invented.
 *
 * [U] outerShell:20 uses conservative low raw treatment because the plane
 * projection is falsified; outerShell:34 is raw-only/less certain. Production
 * coverage is intentionally simplified at 3.5m after exact measured seeding.
 */
export const PHYSICS_MEASURED_ROOF_BUILDING_ID = "w44528404";
export const PHYSICS_PACKED_WALLPLATE_HEIGHT_METERS = 15.1;
/** Immutable snapshot used only by terrainless structural construction probes.
 * Production emission reads the live terrain provenance instead. */
export const PHYSICS_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS = 174.90011596679688;

type Vec2 = readonly [number, number];

export interface PhysicsFacadeTopNode {
  readonly s: number;
  readonly y: number;
}

export interface PhysicsRoofscapeEmission {
  readonly triangles: number;
  readonly surfaceTriangles: number;
  readonly transitionWallTriangles: number;
  readonly wellWallTriangles: number;
}

export function isPhysicsMeasuredRoofBuilding(buildingId: string): boolean {
  return buildingId === PHYSICS_MEASURED_ROOF_BUILDING_ID;
}

/** Reads the live packed terrain provenance rather than freezing the current
 * vertical datum. The constant fallback exists only when a terrainless
 * structural probe has no sampler/provenance object at all. */
export function physicsOuterOriginElevationMeters(terrain?: TerrainSampler): number {
  const outer = terrain?.terrain?.provenance?.verticalAlignment?.outerOriginElevationMeters;
  return typeof outer === "number" && Number.isFinite(outer) ? outer : PHYSICS_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS;
}

function verticalDatum(parentPadBaseY: number, terrain?: TerrainSampler): number {
  return physicsOuterOriginElevationMeters(terrain) + parentPadBaseY;
}

/** Piecewise measured facade top ownership in production pre-pad local Y.
 * Profiles are indexed exactly like the unchanged CCW production shell ring.
 * The local x/z transform already makes the packed ring positive-area/CCW, so
 * derivation preserves the original edge indices and along directions. */
export function physicsFacadeTopProfiles(parentPadBaseY: number, terrain?: TerrainSampler): readonly (readonly PhysicsFacadeTopNode[])[] {
  const datum = verticalDatum(parentPadBaseY, terrain);
  return PHYSICS_COMPLETE_ROOF_DATA.edgeProfiles.map((edge) =>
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
    throw new Error("Physics measured roof polygon is missing per-vertex NAVD88 heights");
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
export function pushPhysicsMeasuredRoofscape(
  sink: GeometrySink,
  parentPadBaseY: number,
  terrain: TerrainSampler | undefined,
  roofHex: number,
  verticalHex: number,
): PhysicsRoofscapeEmission {
  const datum = verticalDatum(parentPadBaseY, terrain);
  const roofRgb = colorRGB(roofHex);
  const verticalRgb = colorRGB(verticalHex);
  const start = sink.triangleCount;

  for (const plane of PHYSICS_COMPLETE_ROOF_DATA.roofPolygons) {
    for (const polygon of plane.polygons) pushMeasuredSurfacePolygon(sink, polygon, datum, roofRgb);
  }
  const surfaceTriangles = sink.triangleCount - start;

  const beforeWalls = sink.triangleCount;
  for (const wall of PHYSICS_COMPLETE_ROOF_DATA.wallSegments) {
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
  for (const wall of PHYSICS_COMPLETE_ROOF_DATA.wellWallSegments) {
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
