import type { Vec2 } from "@/types/world";
import type { GeometrySink } from "../render/merge";
import { colorRGB, pushQuad, pushTri } from "../render/merge";
import { CONCRETE, ROOF_SLATE } from "../materials/palette";
import { pushPolygonCap } from "./extrude";
import { ensureCCW } from "./geo";

/**
 * Measured Robertson Hall massing/roofscape override (lane R3ROBERTSONROOF1).
 *
 * Evidence chain:
 * - measured: OSM footprint w341343965 remains the lower-envelope owner. The
 *   Commerce landmark overlay intentionally composes additively with that shell;
 *   this module does not alter its exterior wall, opening, order, cornice,
 *   portal, stair, or conflict-mask craft.
 * - measured: USDA NAIP tile m_3807860_se_17_060_20231023 (2023-10-23, 0.6 m,
 *   public domain) shows dark pitched slate volumes at the northwest end and
 *   large pale flat/terrace roof areas around a low central court/roof system,
 *   not one continuous hip over the whole footprint.
 * - measured: USGS VA_Central_D24 MSHR-minus-OPR-DEM nDSM (2025-03-04..2025-05-11,
 *   EPSG:6346/EPSG:5703) was spatially sampled on the 1 m grid inside the eroded
 *   footprint. Footprint quantiles reproduce q10/q50/q80/q98 =
 *   4.312/8.406/11.909/15.075 m. The lane artifact
 *   .artifacts/orchestrate/uva/r3robertsonroof1/ndsm-spatial-partition.json
 *   records the spatial bins, region statistics, containment, and residuals.
 * - derived: the u/v plan frame is the dominant orthogonal OSM facade-edge frame
 *   (u southeast along the Commerce chain, v southwest). It is used only to
 *   express the measured spatial partition, not to alter the outer OSM envelope.
 * - derived: the 5.0 m lower flat deck is the dominant measured central low
 *   roof/terrace plane around a near-ground open court. The court-hole polygon
 *   has nDSM q50/q80/q98 of 0.258/1.003/2.028 m and is therefore left open.
 * - derived: hip ridge heights use spatially coherent q98/max ridge evidence in
 *   their own rectangles; flat terrace heights use q80-dominant plane evidence.
 *   The shared 8.7 m hip-eave datum is conservative q25 lower-slope evidence,
 *   not a claim that the exact exposed eave line is measured.
 * - inferred: rectilinear evidence-partition boundaries are conservative
 *   simplifications of irregular intersecting roof planes. Broad transition
 *   strips remain on the lower flat deck because the five-volume ceiling does
 *   not permit every measured step to be represented without invention.
 * - inferred: CONCRETE is only the nearest existing pale mineral vertex-color
 *   proxy for the NAIP-pale flat roofs; exact membrane material/color is unknown.
 * - unknown: no fresh LAZ plane extraction, exact valley/rafter geometry,
 *   rooftop equipment census, upper-floor opening census, or absolute parapet
 *   height relative to sloping ground at every edge is claimed. No rooftop
 *   equipment, vents, pipes, stair towers, window counts, or ornament are added.
 */
export const ROBERTSON_BUILDING_ID = "w341343965";

export const ROBERTSON_MASSING_EVIDENCE = Object.freeze({
  footprint: {
    label: "measured",
    source: "OSM way w341343965 baked in public/data/world.json; outer footprint and Commerce facade overlay remain the lower-envelope owners",
  },
  naip: {
    label: "measured",
    source: "USDA NAIP m_3807860_se_17_060_20231023, acquisition 2023-10-23, 0.6 m/pixel, public domain",
    artifact: ".artifacts/orchestrate/uva/r3fidelitygap0/naip/robertson-overlay.png",
  },
  ndsm: {
    label: "measured",
    source: "USGS VA_Central_D24 contractor maximum surface height raster minus aggregated OPR bare-earth DEM",
    acquisitionStart: "2025-03-04",
    acquisitionEnd: "2025-05-11",
    horizontalCrs: "EPSG:6346",
    verticalCrs: "EPSG:5703",
    cellSizeMeters: 1,
    footprintQuantilesMeters: Object.freeze({ q10: 4.312, q50: 8.406, q80: 11.909, q98: 15.075 }),
    spatialArtifact: ".artifacts/orchestrate/uva/r3robertsonroof1/ndsm-spatial-partition.json",
  },
  laz: {
    label: "unknown",
    source: "not freshly acquired within the lane; no LAZ plane claim is made",
  },
  frame: {
    label: "derived",
    derivation: "dominant orthogonal OSM facade-edge frame; long measured edges are +22.8/-67.2 degrees in local x/z",
  },
  simplification: {
    label: "inferred",
    disclosure: "rectilinear u/v partition boundaries approximate irregular measured roof planes; transition strips remain on the low flat deck",
  },
  flatRoofColor: {
    label: "inferred",
    disclosure: "existing pale CONCRETE vertex color approximates NAIP-pale flat/terrace planes; exact membrane color is unknown",
  },
} as const);

/** Derived plan-frame constants. x/z are UVA local meters; u/v are meters in
 * the dominant facade-edge frame. The inverse transform is
 * x = cx + u*axisX - v*axisZ; z = cz + u*axisZ + v*axisX. */
export const ROBERTSON_ROOF_FRAME = Object.freeze({
  centerX: -33.37636363636363,
  centerZ: 301.81272727272733,
  axisX: 0.92186315,
  axisZ: 0.38751559,
} as const);

/** Conservative derived central low flat roof/terrace datum. The existing
 * Commerce exterior wall/parapet craft remains at its separate 11.7 m height. */
export const ROBERTSON_LOWER_FLAT_DECK_METERS = 5.0;
/** Conservative derived lower-slope/eave datum shared by the two measured
 * slate hips. The exact exposed eave line is unknown because the preserved
 * Commerce parapet occludes it at walking scale. */
export const ROBERTSON_MEASURED_EAVE_METERS = 8.7;

export type RobertsonEvidenceLabel = "measured" | "derived" | "inferred" | "unknown";
export type RobertsonRoofKind = "hip" | "flat";

export interface RobertsonRoofVolume {
  readonly id: string;
  readonly evidenceLabel: RobertsonEvidenceLabel;
  readonly kind: RobertsonRoofKind;
  /** Maximum ridge/top height above the same local massing datum as resolveBuildingHeight. */
  readonly topHeightMeters: number;
  /** Rectilinear evidence partition in the derived u/v frame. */
  readonly uvRing: readonly (readonly [number, number])[];
  readonly derivation: string;
  readonly residualDisclosure: string;
}

function uvRect(u0: number, u1: number, v0: number, v1: number): readonly (readonly [number, number])[] {
  return Object.freeze([
    Object.freeze([u0, v0] as const),
    Object.freeze([u1, v0] as const),
    Object.freeze([u1, v1] as const),
    Object.freeze([u0, v1] as const),
  ]);
}

/** Open courtyard evidence hole in the low flat deck. It is not a building
 * volume and is therefore outside the five-volume census. */
export const ROBERTSON_OPEN_COURT_UV_RING = uvRect(2, 17, -9, 5);

/**
 * Four upper measured roof volumes. With the shared lower flat deck they are
 * exactly five represented massing/roof layers, within the five-volume ceiling.
 * They are roof/upper-building masses, not rooftop equipment or ornament.
 */
export const ROBERTSON_ROOF_VOLUMES: readonly RobertsonRoofVolume[] = Object.freeze([
  {
    id: "northwest-northeast-slate-hip",
    evidenceLabel: "measured",
    kind: "hip",
    topHeightMeters: 14.8,
    uvRing: uvRect(-26, -12, -29, -9.2),
    derivation: "contiguous northwest-end northeast-side support bounded by u -26..-12 and v -29..-9.2; spatial ridge q98 14.753 m and maximum 15.007 m, with q25/q50 8.740/9.809 m dominated by sloped hip planes",
    residualDisclosure: "the exact hip-end and valley intersections are simplified to the rectilinear measured support; lower sloped-plane cells are represented by the shared 8.7 m eave datum rather than separate invented planes; the notch-adjacent edge is inset to v -9.2 so added walls cannot coplanar-z-fight the preserved exterior shell",
  },
  {
    id: "northwest-southwest-slate-hip",
    evidenceLabel: "measured",
    kind: "hip",
    topHeightMeters: 12.9,
    uvRing: uvRect(-24.5, -13, 3, 24),
    derivation: "contiguous northwest-end southwest-side support bounded by u -24.5..-13 and v 3..24; spatial ridge q98 12.925 m and maximum 13.131 m, with q25/q50 8.412/8.846 m supporting the same eave family",
    residualDisclosure: "small pale connector/flat patches inside the broad northwest end remain subordinate to the measured pitched-slate read and are disclosed as unresolved mixed roofcraft",
  },
  {
    id: "southeast-northeast-flat-terrace",
    evidenceLabel: "measured",
    kind: "flat",
    topHeightMeters: 13.1,
    uvRing: uvRect(18, 35, -29, -12),
    derivation: "pale flat/terrace support bounded by u 18..35 and v -29..-12; q80 13.092 m and q90 13.587 m, with isolated higher edge cells not invented as extra volumes",
    residualDisclosure: "the western portion of the northeast terrace transitions down toward the low central deck; the single contract-limited plane uses the dominant upper-terrace height and discloses that residual",
  },
  {
    id: "southeast-southwest-flat-terrace",
    evidenceLabel: "measured",
    kind: "flat",
    topHeightMeters: 15.1,
    uvRing: uvRect(18, 32, 12, 24),
    derivation: "pale flat/terrace support bounded by u 18..32 and v 12..24; q80 14.976 m, q90 15.159 m, and q98 15.299 m support the dominant high plane",
    residualDisclosure: "small dark linear shadows/equipment-like features visible in NAIP are not represented because the rooftop equipment census is unknown and outside the contract",
  },
]);

export function isRobertsonMassingBuilding(buildingId: string): boolean {
  return buildingId === ROBERTSON_BUILDING_ID;
}

export function robertsonUvToLocal(u: number, v: number): Vec2 {
  return [
    ROBERTSON_ROOF_FRAME.centerX + u * ROBERTSON_ROOF_FRAME.axisX - v * ROBERTSON_ROOF_FRAME.axisZ,
    ROBERTSON_ROOF_FRAME.centerZ + u * ROBERTSON_ROOF_FRAME.axisZ + v * ROBERTSON_ROOF_FRAME.axisX,
  ];
}

export function robertsonVolumeLocalRing(volume: RobertsonRoofVolume): Vec2[] {
  return ensureCCW(volume.uvRing.map(([u, v]) => robertsonUvToLocal(u, v))) as Vec2[];
}

export function robertsonOpenCourtLocalRing(): Vec2[] {
  return ensureCCW(ROBERTSON_OPEN_COURT_UV_RING.map(([u, v]) => robertsonUvToLocal(u, v))) as Vec2[];
}

export type RobertsonEncodedWallEmitter = (ring: readonly Vec2[], y0: number, y1: number) => void;

function slopeNormal(
  e0: Vec2,
  e1: Vec2,
  baseY: number,
  rx: number,
  rz: number,
  ry: number,
): [number, number, number] {
  const ux = e1[0] - e0[0];
  const uz = e1[1] - e0[1];
  const vx = rx - e0[0];
  const vy = ry - baseY;
  const vz = rz - e0[1];
  let nx = uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = -ux * vy;
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl;
  ny /= nl;
  nz /= nl;
  if (ny < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  return [nx, ny, nz];
}

function longestEdgeIndex(ring: readonly Vec2[]): { index: number; length: number } {
  let index = 0;
  let length = -1;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d > length) {
      length = d;
      index = i;
    }
  }
  return { index, length };
}

/** Rectangular measured hip with ridge inset by half the narrow plan width.
 * Exact hidden valley intersections between separate evidence regions remain
 * unknown; this geometry only claims the measured rectangular hip family. */
function pushMeasuredRectangularHipRoof(
  sink: GeometrySink,
  outline: readonly Vec2[],
  baseY: number,
  rise: number,
  hex: number,
): void {
  const ring = ensureCCW(outline);
  if (ring.length !== 4) throw new Error("Robertson measured hip volume is not rectangular");
  const [r, g, b] = colorRGB(hex);
  const { index: longI, length: longLen } = longestEdgeIndex(ring);
  const e0 = ring[longI]!;
  const e1 = ring[(longI + 1) % 4]!;
  const e2 = ring[(longI + 2) % 4]!;
  const e3 = ring[(longI + 3) % 4]!;
  const narrowWidth = Math.hypot(e2[0] - e1[0], e2[1] - e1[1]);
  const inset = Math.min(narrowWidth / 2, longLen * 0.5 - 0.05);
  if (!(inset > 0.05)) throw new Error("Robertson measured hip rectangle is too narrow for a coherent ridge");
  const dx = (e1[0] - e0[0]) / longLen;
  const dz = (e1[1] - e0[1]) / longLen;
  const r0x = e0[0] + dx * inset;
  const r0z = e0[1] + dz * inset;
  const r1x = e1[0] - dx * inset;
  const r1z = e1[1] - dz * inset;
  const ry = baseY + rise;
  const nA = slopeNormal(e0, e1, baseY, r0x, r0z, ry);
  pushQuad(sink, e0[0], baseY, e0[1], e1[0], baseY, e1[1], r1x, ry, r1z, r0x, ry, r0z, nA[0], nA[1], nA[2], r, g, b);
  const nB = slopeNormal(e2, e3, baseY, r1x, r1z, ry);
  pushQuad(sink, e2[0], baseY, e2[1], e3[0], baseY, e3[1], r0x, ry, r0z, r1x, ry, r1z, nB[0], nB[1], nB[2], r, g, b);
  const nC = slopeNormal(e1, e2, baseY, r1x, r1z, ry);
  pushTri(sink, e1[0], baseY, e1[1], e2[0], baseY, e2[1], r1x, ry, r1z, nC[0], nC[1], nC[2], r, g, b);
  const nD = slopeNormal(e3, e0, baseY, r0x, r0z, ry);
  pushTri(sink, e3[0], baseY, e3[1], e0[0], baseY, e0[1], r0x, ry, r0z, nD[0], nD[1], nD[2], r, g, b);
}

/**
 * Emits the measured low courtyard deck and spatially separate roof volumes
 * into the existing solid chunk sink. The wall emitter is supplied by
 * buildings.ts so vertical roofscape transitions reuse the ordinary encoded
 * facade/chunk path with procedural openings suppressed. No mesh, material,
 * texture, program, or draw call is introduced. Exterior Commerce overlay
 * craft is untouched; these planes are inset inside the OSM envelope and meet
 * the existing shell as occluded massing rather than coplanar facade veneer.
 */
export function pushRobertsonMeasuredMassing(
  solid: GeometrySink,
  lowerEnvelopeRing: readonly Vec2[],
  pushEncodedWall: RobertsonEncodedWallEmitter,
): number {
  const startTriangles = solid.triangleCount;
  const ring = ensureCCW(lowerEnvelopeRing) as Vec2[];
  const courtHole = robertsonOpenCourtLocalRing();
  pushPolygonCap(solid, ring, [courtHole], ROBERTSON_LOWER_FLAT_DECK_METERS, CONCRETE);
  // The open court is real near-ground space in the nDSM. Enclosing low walls
  // support the surrounding flat roof/terrace ring without inventing openings.
  // Cap triangulation consumes the hole in the same winding family as ordinary
  // OSM holes, but vertical wall emission uses outward normals for a CCW ring.
  // Reverse that ring here so the visible face normal points into the court,
  // matching the normalSign=-1 ownership of ordinary building holes.
  pushEncodedWall([...courtHole].reverse(), 0, ROBERTSON_LOWER_FLAT_DECK_METERS);
  for (const volume of ROBERTSON_ROOF_VOLUMES) {
    if (!(volume.topHeightMeters > ROBERTSON_LOWER_FLAT_DECK_METERS + 0.05)) {
      throw new Error(`Robertson roof volume ${volume.id} does not rise above the lower flat deck`);
    }
    const volumeRing = robertsonVolumeLocalRing(volume);
    if (volume.kind === "flat") {
      pushEncodedWall(volumeRing, ROBERTSON_LOWER_FLAT_DECK_METERS, volume.topHeightMeters);
      pushPolygonCap(solid, volumeRing, undefined, volume.topHeightMeters, CONCRETE);
    } else {
      if (!(volume.topHeightMeters > ROBERTSON_MEASURED_EAVE_METERS + 0.05)) {
        throw new Error(`Robertson hip volume ${volume.id} does not rise above the measured eave`);
      }
      pushEncodedWall(volumeRing, ROBERTSON_LOWER_FLAT_DECK_METERS, ROBERTSON_MEASURED_EAVE_METERS);
      pushMeasuredRectangularHipRoof(
        solid,
        volumeRing,
        ROBERTSON_MEASURED_EAVE_METERS,
        volume.topHeightMeters - ROBERTSON_MEASURED_EAVE_METERS,
        ROOF_SLATE,
      );
    }
  }
  return solid.triangleCount - startTriangles;
}
