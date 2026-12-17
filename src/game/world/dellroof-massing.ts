import earcut from "earcut";
import { colorRGB, pushTri, type GeometrySink } from "../render/merge";
import type { TerrainSampler } from "./terrain-sampler";
import { DELL_TWO_PLANE_ROOF_DATA, type DellMeasuredRoofBuildingId } from "./dellroof-data";

/**
 * Measured Dell Building 1+2 shallow longitudinal two-plane roof replacement
 * (lane R5DELLROOF1).
 *
 * [M] USGS LAZ evidence in r5nexttierev0/r5delloof1-contract.json establishes
 * exactly two ~18.4deg planes per shell, >99.8% dense-candidate two-plane
 * ownership, centimeter-scale plane RMSE, and a longitudinal ridge extending
 * nearly end-to-end. The production hipped straight-skeleton family is falsified.
 *
 * [D] Each infinite measured plane is clipped to the unchanged OSM shell. The
 * interior split is the exact intersection of the two local plane images, so the
 * planes meet with zero vertical step. The split endpoints are then clipped by
 * the unchanged shell rather than moving the shell to the evidence line.
 *
 * [D] Heights remain NAVD88 evidence coordinates until emission. Emission
 * subtracts live terrain-provenance outer-origin elevation plus the freshly
 * recomputed terrain pad; after the ordinary pad translation final world height
 * is evidenceZ - outerOriginElevation.
 *
 * [I] No overhang, fascia thickness, gutter, dormer, skylight, vent, equipment,
 * or extra end/hip plane is represented because the binding evidence explicitly
 * does not resolve or authorize those features.
 */
/** Immutable snapshot used only by terrainless structural construction probes.
 * Production emission reads the live terrain provenance instead. */
export const DELL_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS = 174.90011596679688;

type Vec2 = readonly [number, number];

type DellEvidence = (typeof DELL_TWO_PLANE_ROOF_DATA)[DellMeasuredRoofBuildingId];

export interface DellFacadeTopNode {
  readonly s: number;
  readonly y: number;
}

export interface DellRoofPolygon {
  readonly planeId: 0 | 1;
  readonly shell: readonly Vec2[];
  readonly shellZNavd88: readonly number[];
}

export interface DellRoofEmission {
  readonly triangles: number;
  readonly plane0Triangles: number;
  readonly plane1Triangles: number;
  readonly polygons: readonly DellRoofPolygon[];
}

export function isDellMeasuredRoofBuilding(buildingId: string): buildingId is DellMeasuredRoofBuildingId {
  return Object.prototype.hasOwnProperty.call(DELL_TWO_PLANE_ROOF_DATA, buildingId);
}

function evidenceFor(buildingId: string): DellEvidence {
  if (!isDellMeasuredRoofBuilding(buildingId)) throw new Error(`No measured Dell two-plane roof evidence for ${buildingId}`);
  return DELL_TWO_PLANE_ROOF_DATA[buildingId];
}

export function dellOuterOriginElevationMeters(terrain?: TerrainSampler): number {
  const outer = terrain?.terrain?.provenance?.verticalAlignment?.outerOriginElevationMeters;
  return typeof outer === "number" && Number.isFinite(outer) ? outer : DELL_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS;
}

function verticalDatum(parentPadBaseY: number, terrain?: TerrainSampler): number {
  return dellOuterOriginElevationMeters(terrain) + parentPadBaseY;
}

function planeZNavd88(evidence: DellEvidence, planeId: 0 | 1, x: number, z: number): number {
  const plane = evidence.planes[planeId]!;
  const [referenceX, referenceZ] = evidence.referenceLocalXZ;
  return plane.z0AtReferenceNavd88 + plane.dzPerLocalX * (x - referenceX) + plane.dzPerLocalZ * (z - referenceZ);
}

/** Signed local plane-height difference z(plane0)-z(plane1). The dense point
 * ownership and long-eave assignments put plane 0 on the negative side and
 * plane 1 on the positive side for both Dell shells. */
function planeSplitValue(evidence: DellEvidence, x: number, z: number): number {
  return planeZNavd88(evidence, 0, x, z) - planeZNavd88(evidence, 1, x, z);
}

function removeClosingAndDuplicateVertices(ring: readonly Vec2[]): [number, number][] {
  const out: [number, number][] = [];
  for (const point of ring) {
    const previous = out[out.length - 1];
    if (!previous || Math.hypot(point[0] - previous[0], point[1] - previous[1]) > 1e-8) out.push([point[0], point[1]]);
  }
  if (out.length > 1) {
    const first = out[0]!;
    const last = out[out.length - 1]!;
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-8) out.pop();
  }
  return out;
}

function clipToPlaneSide(ring: readonly Vec2[], evidence: DellEvidence, planeId: 0 | 1): [number, number][] {
  const clean = removeClosingAndDuplicateVertices(ring);
  const output: [number, number][] = [];
  const negativeSide = planeId === 0;
  const epsilon = 1e-9;
  const inside = (value: number) => negativeSide ? value <= epsilon : value >= -epsilon;
  for (let index = 0; index < clean.length; index += 1) {
    const a = clean[index]!;
    const b = clean[(index + 1) % clean.length]!;
    const fa = planeSplitValue(evidence, a[0], a[1]);
    const fb = planeSplitValue(evidence, b[0], b[1]);
    const aInside = inside(fa);
    const bInside = inside(fb);
    if (aInside) output.push([a[0], a[1]]);
    if (aInside !== bInside) {
      const t = fa / (fa - fb);
      if (Number.isFinite(t) && t > 1e-10 && t < 1 - 1e-10) {
        output.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
  }
  return removeClosingAndDuplicateVertices(output);
}

/** Derives the two exact clipped measured roof ownership polygons from the
 * live unchanged production ring. No simplified or replacement rectangle is
 * involved; taper/chamfer vertices are preserved by the caller. */
export function dellMeasuredRoofPolygons(buildingId: string, ring: readonly Vec2[]): readonly DellRoofPolygon[] {
  const evidence = evidenceFor(buildingId);
  const polygons: DellRoofPolygon[] = [];
  for (const planeId of [0, 1] as const) {
    const shell = clipToPlaneSide(ring, evidence, planeId);
    if (shell.length < 3) throw new Error(`${evidence.buildingName} measured plane ${planeId} clips to fewer than three vertices`);
    polygons.push({
      planeId,
      shell,
      shellZNavd88: shell.map(([x, z]) => planeZNavd88(evidence, planeId, x, z)),
    });
  }
  return polygons;
}

function boundaryPlaneAndHeight(evidence: DellEvidence, x: number, z: number): { planeId: 0 | 1; zNavd88: number } {
  const split = planeSplitValue(evidence, x, z);
  if (Math.abs(split) <= 1e-8) {
    return { planeId: 0, zNavd88: (planeZNavd88(evidence, 0, x, z) + planeZNavd88(evidence, 1, x, z)) / 2 };
  }
  const planeId = split < 0 ? 0 : 1;
  return { planeId, zNavd88: planeZNavd88(evidence, planeId, x, z) };
}

function dedupeProfile(nodes: readonly DellFacadeTopNode[]): DellFacadeTopNode[] {
  const sorted = [...nodes].sort((a, b) => a.s - b.s);
  const out: DellFacadeTopNode[] = [];
  for (const node of sorted) {
    const previous = out[out.length - 1];
    if (!previous || Math.abs(previous.s - node.s) > 1e-7) out.push(node);
    else out[out.length - 1] = { s: (previous.s + node.s) / 2, y: (previous.y + node.y) / 2 };
  }
  return out;
}

/** Piecewise exact measured exterior wall termination in production pre-pad
 * local Y. Profiles follow the unchanged shell edge order supplied by the live
 * ring. Long eaves are single-plane linear rows; end edges gain exactly one
 * ridge knot, producing triangular/gable-end vertical infill rather than a
 * uniform-height stop or a transition strip. */
export function dellFacadeTopProfiles(
  buildingId: string,
  ring: readonly Vec2[],
  parentPadBaseY: number,
  terrain?: TerrainSampler,
): readonly (readonly DellFacadeTopNode[])[] {
  const evidence = evidenceFor(buildingId);
  const datum = verticalDatum(parentPadBaseY, terrain);
  const clean = removeClosingAndDuplicateVertices(ring);
  return clean.map((a, edgeIndex) => {
    const b = clean[(edgeIndex + 1) % clean.length]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const fa = planeSplitValue(evidence, a[0], a[1]);
    const fb = planeSplitValue(evidence, b[0], b[1]);
    const heightAt = (x: number, z: number) => boundaryPlaneAndHeight(evidence, x, z).zNavd88 - datum;
    const nodes: DellFacadeTopNode[] = [{ s: 0, y: heightAt(a[0], a[1]) }];
    if ((fa < -1e-8 && fb > 1e-8) || (fa > 1e-8 && fb < -1e-8)) {
      const t = fa / (fa - fb);
      if (t > 1e-8 && t < 1 - 1e-8) {
        const x = a[0] + (b[0] - a[0]) * t;
        const z = a[1] + (b[1] - a[1]) * t;
        nodes.push({ s: t * length, y: heightAt(x, z) });
      }
    }
    nodes.push({ s: length, y: heightAt(b[0], b[1]) });
    const profile = dedupeProfile(nodes);
    profile[0] = { ...profile[0]!, s: 0 };
    profile[profile.length - 1] = { ...profile[profile.length - 1]!, s: length };
    return profile;
  });
}

/** Nominal low-eave facade-layout datum. This scalar is never used as the
 * wall/roof termination: exact per-edge profiles above own termination. It only
 * bounds facade opening/course layout so procedural detail is not authored for
 * the falsified packed 9.8/10.2m wallplates. */
export function dellNominalWallplateLocalY(buildingId: string, parentPadBaseY: number, terrain?: TerrainSampler): number {
  const evidence = evidenceFor(buildingId);
  return evidence.minimumEaveZNavd88 - verticalDatum(parentPadBaseY, terrain);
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

/** Measured termination height at the nearest unchanged shell-boundary
 * projection. Used only to drop complete additive detail triangles whose whole
 * ownership is above the measured wall/roof contact; it does not clip detail
 * triangles into invented partial fragments. */
export function dellMeasuredTerminationYAtPoint(
  buildingId: string,
  ring: readonly Vec2[],
  point: readonly [number, number],
  parentPadBaseY: number,
  terrain?: TerrainSampler,
): number {
  const evidence = evidenceFor(buildingId);
  const datum = verticalDatum(parentPadBaseY, terrain);
  const clean = removeClosingAndDuplicateVertices(ring);
  let best = { distance: Infinity, x: clean[0]![0], z: clean[0]![1] };
  for (let index = 0; index < clean.length; index += 1) {
    const projection = projectPointToSegment(point, clean[index]!, clean[(index + 1) % clean.length]!);
    if (projection.distance < best.distance) best = projection;
  }
  return boundaryPlaneAndHeight(evidence, best.x, best.z).zNavd88 - datum;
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

function pushMeasuredPlanePolygon(
  sink: GeometrySink,
  polygon: DellRoofPolygon,
  datum: number,
  rgb: readonly [number, number, number],
): number {
  const flat: number[] = [];
  for (const [x, z] of polygon.shell) flat.push(x, z);
  const indices = earcut(flat, undefined, 2);
  const start = sink.triangleCount;
  for (let triangle = 0; triangle + 2 < indices.length; triangle += 3) {
    const ia = indices[triangle]!;
    const ib = indices[triangle + 1]!;
    const ic = indices[triangle + 2]!;
    pushUpwardTriangle(
      sink,
      flat[ia * 2]!, polygon.shellZNavd88[ia]! - datum, flat[ia * 2 + 1]!,
      flat[ib * 2]!, polygon.shellZNavd88[ib]! - datum, flat[ib * 2 + 1]!,
      flat[ic * 2]!, polygon.shellZNavd88[ic]! - datum, flat[ic * 2 + 1]!,
      rgb,
    );
  }
  return sink.triangleCount - start;
}

/** Emits exactly the two measured clipped planes into the pre-existing merged
 * solid sink. This adds no mesh, material, texture, shader/program, light,
 * network resource, collision surface, worker payload, or draw call. */
export function pushDellMeasuredRoof(
  sink: GeometrySink,
  buildingId: string,
  ring: readonly Vec2[],
  parentPadBaseY: number,
  terrain: TerrainSampler | undefined,
  roofHex: number,
): DellRoofEmission {
  const datum = verticalDatum(parentPadBaseY, terrain);
  const roofRgb = colorRGB(roofHex);
  const polygons = dellMeasuredRoofPolygons(buildingId, ring);
  const start = sink.triangleCount;
  const plane0Triangles = pushMeasuredPlanePolygon(sink, polygons[0]!, datum, roofRgb);
  const plane1Triangles = pushMeasuredPlanePolygon(sink, polygons[1]!, datum, roofRgb);
  return {
    triangles: sink.triangleCount - start,
    plane0Triangles,
    plane1Triangles,
    polygons,
  };
}
