import earcut from "earcut";
import { colorRGB, pushTri, type GeometrySink } from "../render/merge";
import { BRICK, ROOF_SLATE } from "../materials/palette";
import {
  GRADUATE_COURT_MAIN_PLANES,
  GRADUATE_COURT_MEASURED_ROOF_POLYGONS,
  GRADUATE_COURT_WALL_CLOSURE_STRIPS,
  GRADUATE_COURT_WALLPLATE_OCCLUSION_CAP,
  GRADUATE_COURT_WALLPLATE_ABSOLUTE_Z_NAVD88,
} from "./graduatecourt-roof-data";

/**
 * Evidence-labelled partial measured roof replacement for Graduate Court
 * relation r5956383 (lane R5GRADUATEROOF1P).
 *
 * [M] The LAZ evidence package measured 15 roof-plane components in USGS
 * VA_Central_D24 tile USGS_LPC_VA_Central_D24_17SQC190120.laz (NAD83(2011)
 * UTM 17N horizontal, NAVD88 Geoid18 vertical). Plane equations, concise
 * point-support ownership, seam lines, perturbation stability, and vertical
 * registration are preserved in `.artifacts/orchestrate/uva/r5lazexpand0/`.
 * Primary ridge seams are seam IDs 0, 1, and 5 for plane pairs (0,1), (2,5),
 * and (3,4); their registered line positions are perturbation-stable.
 *
 * [M] Plane pairs (7,11), (11,12), and (13,14) have no useful measured seam.
 * Those sparse/occluded northwestern/western plane families are therefore not
 * emitted as invented architecture in this lane.
 *
 * [D] Production measured ownership is limited to main/eastern plane IDs
 * 0,1,2,3,4,5,6,8,9,10. Arrangement cells are cut only by the packed shell,
 * courtyard hole, and registered useful seam-line positions among those IDs.
 * A cell is expanded to a plane only when original assigned LAZ labels give a
 * majority with at least five points and >=90 percent purity. In mixed cells
 * the derivation emits only concise measured point-support hull coverage and
 * conservatively leaves overlapping ownership unresolved. The derivation
 * artifact is `.artifacts/orchestrate/uva/r5graduateroof1p/
 * graduatecourt-partial-roof-derivation.json`: measured ownership covers
 * 1164.349 m² (73.128 percent of shell-minus-courtyard), with 97.65 percent
 * original-label accuracy in strict expansion cells before the wallplate
 * contour constraint below.
 *
 * [D] Vertical registration is authored in pre-pad parent-massing local Y as
 * lazAbsoluteZ - outerOriginElevationMetersNavd88 - parentTerrainPadRendererY.
 * The pad base is recomputed by the production caller with measureTerrainPad;
 * only the measured outer-origin elevation and measured wallplate absolute
 * datum are evidence constants. The wallplate contour is the q10 measured
 * plane/shell boundary intersection, 152.477056434001 m NAVD88. Measured
 * planes are clipped at their own intersection with that datum: a measured
 * plane cannot continue inside the shell below the wall-to-roof contact, and
 * this prevents registered ridge lines from extrapolating into unmeasured
 * western hip/end ownership. This contour is derived geometry, not an invented
 * seam. The raw sample median remains 152.658535876124 m NAVD88.
 *
 * [D] Where those measured polygons intersect the packed shell/courtyard
 * boundary above wallplate, plain vertical brick closure strips are emitted
 * between wallplate and the measured plane. These are wall/gable infill surfaces
 * already fixed by the shell wall and measured roof plane; they carry no invented
 * openings, trim, fascia, gutters, or rooftop detail.
 *
 * [U] The unresolved remainder is not expanded into invention and the prior
 * generic skeleton roof is not emitted anywhere in this shell. Because bare
 * suppression leaves zero-thickness open-wall holes and see-through vertical
 * discontinuities in oblique views, the exact packed shell/courtyard footprint
 * is closed at the measured wallplate datum as non-architectural occlusion
 * geometry. That flat wallplate cap is not roof ownership, not a roof-form
 * claim, and not measured evidence; it is the minimum watertight closure needed
 * while northwest/west and mixed connector ownership remain unresolved.
 *
 * [U] Exact wall-to-roof variation around every facade segment, eave/fascia
 * construction, gutters, roof membrane thickness, connector/terrace vertical
 * risers, rooftop equipment, tree-occluded western ownership, and planes
 * 7/11/12/13/14 remain unresolved. No seam positions are invented.
 */
export const GRADUATE_COURT_BUILDING_ID = "r5956383";
export const GRADUATE_COURT_OUTER_ORIGIN_ELEVATION_NAVD88 = 174.90011596679688;
export const GRADUATE_COURT_WORLD_ORIGIN = Object.freeze({ lat: 38.03564, lon: -78.50339 });
export const GRADUATE_COURT_UNRESOLVED_WEST_PLANE_IDS = Object.freeze([7, 11, 12, 13, 14] as const);

export function isGraduateCourtMassingBuilding(buildingId: string): boolean {
  return buildingId === GRADUATE_COURT_BUILDING_ID;
}

/** Measured absolute wallplate datum converted into the current pre-pad
 * parent massing datum. The pad is deliberately recomputed by production. */
export function graduateCourtWallplateLocalY(parentTerrainPadRendererY: number): number {
  return GRADUATE_COURT_WALLPLATE_ABSOLUTE_Z_NAVD88 - GRADUATE_COURT_OUTER_ORIGIN_ELEVATION_NAVD88 - parentTerrainPadRendererY;
}

const METERS_PER_DEGREE_LAT = 111_320;
type Vec2Like = readonly [number, number];

function metersPerDegreeLon(originLat: number): number {
  return METERS_PER_DEGREE_LAT * Math.cos((originLat * Math.PI) / 180);
}

function unprojectPoint(x: number, z: number): { lat: number; lon: number } {
  return {
    lat: GRADUATE_COURT_WORLD_ORIGIN.lat - z / METERS_PER_DEGREE_LAT,
    lon: GRADUATE_COURT_WORLD_ORIGIN.lon + x / metersPerDegreeLon(GRADUATE_COURT_WORLD_ORIGIN.lat),
  };
}

/** Exact copy of the repo evidence chain's WGS84-to-UTM zone 17N conversion.
 * The LAZ chain uses numerically equivalent EPSG:6346/EPSG:26917 horizontal
 * coordinates with no datum-shift correction. */
function wgs84ToUtm17n(latDegrees: number, lonDegrees: number): { easting: number; northing: number } {
  const a = 6378137;
  const f = 1 / 298.257222101;
  const e2 = f * (2 - f);
  const ep2 = e2 / (1 - e2);
  const k0 = 0.9996;
  const lat = (latDegrees * Math.PI) / 180;
  const lon = (lonDegrees * Math.PI) / 180;
  const lon0 = (-81 * Math.PI) / 180;
  const sin = Math.sin(lat);
  const cos = Math.cos(lat);
  const tan = Math.tan(lat);
  const n = a / Math.sqrt(1 - e2 * sin * sin);
  const t = tan * tan;
  const c = ep2 * cos * cos;
  const aa = cos * (lon - lon0);
  const m =
    a *
    ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * lat -
      ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * lat) +
      ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * lat) -
      ((35 * e2 ** 3) / 3072) * Math.sin(6 * lat));
  const easting =
    500000 +
    k0 * n * (aa + ((1 - t + c) * aa ** 3) / 6 + ((5 - 18 * t + t * t + 72 * c - 58 * ep2) * aa ** 5) / 120);
  const northing =
    k0 *
    (m +
      n *
        tan *
        (aa ** 2 / 2 + ((5 - t + 9 * c + 4 * c * c) * aa ** 4) / 24 + ((61 - 58 * t + t * t + 600 * c - 330 * ep2) * aa ** 6) / 720));
  return { easting, northing };
}

function localPointToUtm(x: number, z: number): { easting: number; northing: number } {
  const geo = unprojectPoint(x, z);
  return wgs84ToUtm17n(geo.lat, geo.lon);
}

interface PlaneRecord {
  readonly id: number;
  readonly normal: readonly [number, number, number];
  readonly offset: number;
}

function measuredPlaneAbsoluteZ(plane: PlaneRecord, x: number, z: number): number {
  const utm = localPointToUtm(x, z);
  const [nx, ny, nz] = plane.normal;
  return (plane.offset - nx * utm.easting - ny * utm.northing) / nz;
}

/** Exact measured absolute plane height exposed for deterministic provenance
 * tests. Production emission uses the same function; this helper performs no
 * independent fitting or approximation. */
export function graduateCourtMeasuredPlaneAbsoluteZ(planeId: number, x: number, z: number): number {
  const plane = GRADUATE_COURT_MAIN_PLANES.find((candidate) => candidate.id === planeId);
  if (!plane) throw new Error(`unknown Graduate Court measured plane ${planeId}`);
  return measuredPlaneAbsoluteZ(plane, x, z);
}

function measuredPlaneNormal(plane: PlaneRecord, x: number, z: number): [number, number, number] {
  const step = 0.25;
  const dzdx = (measuredPlaneAbsoluteZ(plane, x + step, z) - measuredPlaneAbsoluteZ(plane, x - step, z)) / (2 * step);
  const dzdz = (measuredPlaneAbsoluteZ(plane, x, z + step) - measuredPlaneAbsoluteZ(plane, x, z - step)) / (2 * step);
  const length = Math.hypot(dzdx, 1, dzdz) || 1;
  return [-dzdx / length, 1 / length, -dzdz / length];
}

function crossY(ax: number, az: number, bx: number, bz: number, cx: number, cz: number): number {
  return (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
}

function triangulatePolygon(polygon: { readonly shell: readonly Vec2Like[]; readonly holes?: readonly (readonly Vec2Like[])[] }): {
  flat: number[];
  indices: number[];
  vertexCount: number;
} {
  const flat: number[] = [];
  const holeIndices: number[] = [];
  for (const point of polygon.shell) flat.push(point[0], point[1]);
  let vertexCount = polygon.shell.length;
  for (const hole of polygon.holes ?? []) {
    holeIndices.push(vertexCount);
    for (const point of hole) flat.push(point[0], point[1]);
    vertexCount += hole.length;
  }
  const indices = earcut(flat, holeIndices.length > 0 ? holeIndices : undefined, 2);
  return { flat, indices, vertexCount };
}

function pushPlanarPolygon(
  sink: GeometrySink,
  polygon: { readonly shell: readonly Vec2Like[]; readonly holes?: readonly (readonly Vec2Like[])[] },
  heightAt: (x: number, z: number) => number,
  normal: readonly [number, number, number],
  hex: number,
): number {
  const { flat, indices } = triangulatePolygon(polygon);
  if (indices.length < 3) return 0;
  const y = new Array<number>(flat.length / 2);
  for (let vertex = 0; vertex < y.length; vertex += 1) y[vertex] = heightAt(flat[vertex * 2]!, flat[vertex * 2 + 1]!);
  const [r, g, b] = colorRGB(hex);
  const start = sink.triangleCount;
  for (let index = 0; index + 2 < indices.length; index += 3) {
    const ia = indices[index]!;
    const ib = indices[index + 1]!;
    const ic = indices[index + 2]!;
    const ax = flat[ia * 2]!;
    const az = flat[ia * 2 + 1]!;
    const bx = flat[ib * 2]!;
    const bz = flat[ib * 2 + 1]!;
    const cx = flat[ic * 2]!;
    const cz = flat[ic * 2 + 1]!;
    if (crossY(ax, az, bx, bz, cx, cz) >= 0) {
      pushTri(sink, ax, y[ia]!, az, bx, y[ib]!, bz, cx, y[ic]!, cz, normal[0], normal[1], normal[2], r, g, b);
    } else {
      pushTri(sink, ax, y[ia]!, az, cx, y[ic]!, cz, bx, y[ib]!, bz, normal[0], normal[1], normal[2], r, g, b);
    }
  }
  return sink.triangleCount - start;
}

interface ClosureStripRecord {
  readonly planeId: number;
  readonly x1: number;
  readonly z1: number;
  readonly x2: number;
  readonly z2: number;
  readonly normalX: number;
  readonly normalZ: number;
}

/** Emits the derived vertical wall/gable infill between the measured wallplate
 * and the measured plane along one packed shell/courtyard boundary segment. The
 * strip is plain brick only: no unmeasured openings, trim, fascia, or gutter are
 * invented. Winding is chosen to face the baked exterior normal. */
function pushWallClosureStrip(
  sink: GeometrySink,
  strip: ClosureStripRecord,
  plane: PlaneRecord,
  parentTerrainPadRendererY: number,
): number {
  const bottomY = graduateCourtWallplateLocalY(parentTerrainPadRendererY);
  const topY1 = Math.max(bottomY, measuredPlaneAbsoluteZ(plane, strip.x1, strip.z1) - GRADUATE_COURT_OUTER_ORIGIN_ELEVATION_NAVD88 - parentTerrainPadRendererY);
  const topY2 = Math.max(bottomY, measuredPlaneAbsoluteZ(plane, strip.x2, strip.z2) - GRADUATE_COURT_OUTER_ORIGIN_ELEVATION_NAVD88 - parentTerrainPadRendererY);
  if (Math.max(topY1, topY2) <= bottomY + 0.005) return 0;
  const length = Math.hypot(strip.x2 - strip.x1, strip.z2 - strip.z1);
  if (length < 0.02) return 0;
  const edgeX = (strip.x2 - strip.x1) / length;
  const edgeZ = (strip.z2 - strip.z1) / length;
  const windingNormalX = -edgeZ;
  const windingNormalZ = edgeX;
  const desiredLength = Math.hypot(strip.normalX, strip.normalZ) || 1;
  const desiredX = strip.normalX / desiredLength;
  const desiredZ = strip.normalZ / desiredLength;
  const forward = windingNormalX * desiredX + windingNormalZ * desiredZ >= 0;
  const [r, g, b] = colorRGB(BRICK);
  const start = sink.triangleCount;
  const nx = desiredX;
  const nz = desiredZ;
  if (forward) {
    pushTri(sink, strip.x1, bottomY, strip.z1, strip.x2, bottomY, strip.z2, strip.x2, topY2, strip.z2, nx, 0, nz, r, g, b);
    pushTri(sink, strip.x1, bottomY, strip.z1, strip.x2, topY2, strip.z2, strip.x1, topY1, strip.z1, nx, 0, nz, r, g, b);
  } else {
    pushTri(sink, strip.x1, bottomY, strip.z1, strip.x2, topY2, strip.z2, strip.x2, bottomY, strip.z2, nx, 0, nz, r, g, b);
    pushTri(sink, strip.x1, bottomY, strip.z1, strip.x1, topY1, strip.z1, strip.x2, topY2, strip.z2, nx, 0, nz, r, g, b);
  }
  return sink.triangleCount - start;
}

function polygonCentroidXZ(polygon: { readonly shell: readonly Vec2Like[] }): Vec2Like {
  let x = 0;
  let z = 0;
  for (const point of polygon.shell) {
    x += point[0];
    z += point[1];
  }
  return [x / polygon.shell.length, z / polygon.shell.length];
}

export interface GraduateCourtMassingEmission {
  readonly measuredTriangles: number;
  readonly derivedClosureTriangles: number;
  readonly unresolvedWallplateCapTriangles: number;
  readonly measuredPlaneIds: readonly number[];
}

/**
 * Emits the measured partial roofscape plus the disclosed clipped unresolved
 * residual into the caller's existing merged solid sink. This introduces no
 * mesh, material, texture, shader program, light, network payload, collision
 * surface, worker payload, or draw-call ownership.
 */
export function pushGraduateCourtMeasuredMassing(sink: GeometrySink, parentTerrainPadRendererY: number): GraduateCourtMassingEmission {
  const start = sink.triangleCount;
  let measuredTriangles = 0;
  const emittedPlaneIds: number[] = [];
  for (const planeGroup of GRADUATE_COURT_MEASURED_ROOF_POLYGONS) {
    const plane = GRADUATE_COURT_MAIN_PLANES.find((candidate) => candidate.id === planeGroup.planeId);
    if (!plane) throw new Error(`Graduate Court measured polygon references missing plane ${planeGroup.planeId}`);
    emittedPlaneIds.push(plane.id);
    for (const polygon of planeGroup.polygons) {
      const centroid = polygonCentroidXZ(polygon);
      const normal = measuredPlaneNormal(plane, centroid[0], centroid[1]);
      measuredTriangles += pushPlanarPolygon(
        sink,
        polygon,
        (x, z) => measuredPlaneAbsoluteZ(plane, x, z) - GRADUATE_COURT_OUTER_ORIGIN_ELEVATION_NAVD88 - parentTerrainPadRendererY,
        normal,
        ROOF_SLATE,
      );
    }
  }

  const wallplateY = graduateCourtWallplateLocalY(parentTerrainPadRendererY);
  let derivedClosureTriangles = 0;
  for (const strip of GRADUATE_COURT_WALL_CLOSURE_STRIPS) {
    const plane = GRADUATE_COURT_MAIN_PLANES.find((candidate) => candidate.id === strip.planeId);
    if (!plane) throw new Error(`Graduate Court closure strip references missing plane ${strip.planeId}`);
    derivedClosureTriangles += pushWallClosureStrip(sink, strip, plane, parentTerrainPadRendererY);
  }
  const unresolvedWallplateCapTriangles = pushPlanarPolygon(
    sink,
    GRADUATE_COURT_WALLPLATE_OCCLUSION_CAP,
    () => wallplateY,
    [0, 1, 0],
    ROOF_SLATE,
  );
  if (sink.triangleCount - start !== measuredTriangles + derivedClosureTriangles + unresolvedWallplateCapTriangles) {
    throw new Error("Graduate Court massing triangle accounting mismatch");
  }
  return {
    measuredTriangles,
    derivedClosureTriangles,
    unresolvedWallplateCapTriangles,
    measuredPlaneIds: Object.freeze([...emittedPlaneIds]),
  };
}
