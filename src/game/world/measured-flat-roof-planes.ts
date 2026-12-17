import earcut from "earcut";
import type { Vec2 } from "@/types/world";
import { colorRGB, pushTri, type GeometrySink } from "../render/merge";

/**
 * R5FLATPAIR1 measured simple flat-roof corrections.
 *
 * [M] The two contracted primary roof planes are dense single-return LAZ
 * measurements from the r5nexttierev0 binding contracts:
 * - Claude Moore Health Sciences Library `w344842944`:
 *   `.artifacts/orchestrate/uva/r5nexttierev0/r5claudelibraryroof1-contract.json`
 * - unnamed building `w1290085121`:
 *   `.artifacts/orchestrate/uva/r5nexttierev0/r5w1290085121roof1-contract.json`
 * Horizontal coordinates are NAD83(2011)/UTM 17N metres and vertical values are
 * NAVD88 metres. The contract's local height model is consumed directly:
 * `z = z0 + dz/dE*(E-E0) + dz/dN*(N-N0)`.
 *
 * [D] Production plan coordinates are converted back through the same
 * equirectangular world-origin plus spherical WGS84-to-UTM chain used by the
 * evidence lane. Renderer Y is `NAVD88 - outerOriginElevation`; emission then
 * subtracts the live measured terrain pad, so terrain registration remains a
 * production input rather than a frozen artifact constant.
 *
 * [U] Low perimeter/parapet-like positive residuals and sparse rooftop elements
 * documented in the contracts are deliberately not represented here. No seams,
 * equipment, vents, railings, skylights, or exact parapet widths are invented.
 */
export const MEASURED_FLAT_ROOF_PLANE_BUILDING_IDS = ["w344842944", "w1290085121"] as const;
export const MEASURED_FLAT_ROOF_OUTER_ORIGIN_ELEVATION_NAVD88 = 174.90011596679688;
const WORLD_ORIGIN = Object.freeze({ lat: 38.03564, lon: -78.50339 });
const METERS_PER_DEGREE_LAT = 111_320;

export interface MeasuredFlatRoofPlaneEvidence {
  readonly buildingId: string;
  readonly contractId: string;
  readonly centroidEasting: number;
  readonly centroidNorthing: number;
  readonly z0AtMeasuredCentroidNavd88: number;
  readonly dzPerUtmEasting: number;
  readonly dzPerUtmNorthing: number;
  readonly tiltDegrees: number;
  readonly rmseMeters: number;
  readonly interiorCoverageWithin05m: number;
  readonly boundedMinorElements: string;
}

const PLANE_EVIDENCE: readonly MeasuredFlatRoofPlaneEvidence[] = [
  {
    buildingId: "w344842944",
    contractId: "r5claudelibraryroof1",
    centroidEasting: 719309.4554,
    centroidNorthing: 4212327.35819,
    z0AtMeasuredCentroidNavd88: 156.407123,
    dzPerUtmEasting: 0.00029325,
    dzPerUtmNorthing: 0.0000009,
    tiltDegrees: 0.0168,
    rmseMeters: 0.06733,
    interiorCoverageWithin05m: 0.9969,
    boundedMinorElements: "decimeter-scale unvalidated striping plus sparse unresolved positive rooftop/parapet residuals omitted",
  },
  {
    buildingId: "w1290085121",
    contractId: "r5w1290085121roof1",
    centroidEasting: 718579.46287,
    centroidNorthing: 4212019.67673,
    z0AtMeasuredCentroidNavd88: 173.618089,
    dzPerUtmEasting: -0.00090965,
    dzPerUtmNorthing: -0.00126393,
    tiltDegrees: 0.0892,
    rmseMeters: 0.04919,
    interiorCoverageWithin05m: 0.9832,
    boundedMinorElements: "low positive perimeter band and sparse central unresolved parapet/equipment residuals omitted",
  },
] as const;

const PLANE_EVIDENCE_BY_ID: ReadonlyMap<string, MeasuredFlatRoofPlaneEvidence> = new Map(
  PLANE_EVIDENCE.map((evidence) => [evidence.buildingId, evidence]),
);

export function measuredFlatRoofPlaneFor(buildingId: string): MeasuredFlatRoofPlaneEvidence | undefined {
  return PLANE_EVIDENCE_BY_ID.get(buildingId);
}

function metersPerDegreeLon(originLat: number): number {
  return METERS_PER_DEGREE_LAT * Math.cos((originLat * Math.PI) / 180);
}

function unprojectPoint(x: number, z: number): { lat: number; lon: number } {
  return {
    lat: WORLD_ORIGIN.lat - z / METERS_PER_DEGREE_LAT,
    lon: WORLD_ORIGIN.lon + x / metersPerDegreeLon(WORLD_ORIGIN.lat),
  };
}

/** Exact copy of the evidence chain's WGS84-to-UTM zone 17N conversion. The
 * lane uses numerically equivalent EPSG:6346/EPSG:26917 horizontal coordinates
 * with no datum-shift correction. */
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

export function measuredFlatRoofLocalPointToUtm(x: number, z: number): { easting: number; northing: number } {
  const geo = unprojectPoint(x, z);
  return wgs84ToUtm17n(geo.lat, geo.lon);
}

/** Measured NAVD88 plane height at a production local XZ point. This performs
 * no fitting or approximation beyond the evidence chain coordinate transform. */
export function measuredFlatRoofPlaneAbsoluteZNavd88(buildingId: string, x: number, z: number): number {
  const evidence = measuredFlatRoofPlaneFor(buildingId);
  if (!evidence) throw new Error(`unknown measured flat-roof plane building ${buildingId}`);
  const utm = measuredFlatRoofLocalPointToUtm(x, z);
  return evidence.z0AtMeasuredCentroidNavd88 +
    evidence.dzPerUtmEasting * (utm.easting - evidence.centroidEasting) +
    evidence.dzPerUtmNorthing * (utm.northing - evidence.centroidNorthing);
}

/** Plane height in the caller's pre-pad building-local datum. */
export function measuredFlatRoofPlanePrepadY(buildingId: string, x: number, z: number, terrainPadRendererY: number): number {
  return measuredFlatRoofPlaneAbsoluteZNavd88(buildingId, x, z) - MEASURED_FLAT_ROOF_OUTER_ORIGIN_ELEVATION_NAVD88 - terrainPadRendererY;
}

export interface MeasuredWallTopNode {
  readonly s: number;
  readonly y: number;
}

/** Exact two-node linear walltop profile for every shell edge. Because the
 * measured surface is planar, endpoint knots reproduce it along the whole edge;
 * no resampling or horizontal footprint edit is introduced. */
export function measuredFlatRoofWallTopProfiles(
  buildingId: string,
  ring: readonly (readonly number[])[],
  terrainPadRendererY: number,
): readonly (readonly MeasuredWallTopNode[])[] {
  return ring.map((a, index) => {
    const b = ring[(index + 1) % ring.length]!;
    const length = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
    return [
      { s: 0, y: measuredFlatRoofPlanePrepadY(buildingId, a[0]!, a[1]!, terrainPadRendererY) },
      { s: length, y: measuredFlatRoofPlanePrepadY(buildingId, b[0]!, b[1]!, terrainPadRendererY) },
    ];
  });
}

function measuredPlaneNormal(buildingId: string, x: number, z: number, terrainPadRendererY: number): [number, number, number] {
  const step = 0.25;
  const at = (px: number, pz: number) => measuredFlatRoofPlanePrepadY(buildingId, px, pz, terrainPadRendererY);
  const dydx = (at(x + step, z) - at(x - step, z)) / (2 * step);
  const dydz = (at(x, z + step) - at(x, z - step)) / (2 * step);
  const length = Math.hypot(dydx, 1, dydz) || 1;
  return [-dydx / length, 1 / length, -dydz / length];
}

function crossY(ax: number, az: number, bx: number, bz: number, cx: number, cz: number): number {
  return (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
}

/** Clips the measured plane exactly to the unchanged shell triangulation and
 * emits it into the already merged solid sink. This adds no mesh, material,
 * texture, program, light, network payload, collision surface, or draw call. */
export function pushMeasuredFlatRoofPlaneCap(
  sink: GeometrySink,
  buildingId: string,
  outline: readonly Vec2[],
  holes: readonly Vec2[][] | undefined,
  terrainPadRendererY: number,
  hex: number,
): number {
  const flat: number[] = [];
  const holeIndices: number[] = [];
  for (const point of outline) flat.push(point[0], point[1]);
  let vertexCount = outline.length;
  for (const hole of holes ?? []) {
    holeIndices.push(vertexCount);
    for (const point of hole) flat.push(point[0], point[1]);
    vertexCount += hole.length;
  }
  const indices = earcut(flat, holeIndices.length > 0 ? holeIndices : undefined, 2);
  if (indices.length < 3) return 0;
  const y = new Array<number>(flat.length / 2);
  for (let vertex = 0; vertex < y.length; vertex += 1) {
    y[vertex] = measuredFlatRoofPlanePrepadY(buildingId, flat[vertex * 2]!, flat[vertex * 2 + 1]!, terrainPadRendererY);
  }
  let centroidX = 0;
  let centroidZ = 0;
  for (const point of outline) {
    centroidX += point[0];
    centroidZ += point[1];
  }
  centroidX /= outline.length;
  centroidZ /= outline.length;
  const normal = measuredPlaneNormal(buildingId, centroidX, centroidZ, terrainPadRendererY);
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
