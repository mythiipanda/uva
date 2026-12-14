import type { Vec2 } from "@/types/world";
import type { GeometrySink } from "../render/merge";
import { ROOF_SLATE } from "../materials/palette";
import { pushPolygonCap } from "./extrude";
import { ensureCCW } from "./geo";

/**
 * Measured Graduate by Hilton Charlottesville massing override
 * (lane R3GRADUATEMASSING1).
 *
 * Evidence chain:
 * - measured: OSM footprint w396640941 remains the lower-envelope owner. No
 *   nested building:part footprint was found in the audit's containment scan.
 * - measured: USDA NAIP tile m_3807860_se_17_060_20231023 (2023-10-23, 0.6 m,
 *   public domain) shows one pale southern/central rectangular tower roof and
 *   lower broad northern/perimeter roof masses, not one uniform nine-story slab.
 * - measured: USGS VA_Central_D24 MSHR-minus-OPR-DEM nDSM (2025-03-04..2025-05-11,
 *   EPSG:6346/EPSG:5703) was spatially sampled on the 1 m grid inside the
 *   0.8 m-eroded footprint. The exact recreation in
 *   .artifacts/orchestrate/uva/r3graduatemassing1/derive-graduate-massing.py
 *   reproduces 2,417 valid interior samples with a categorical empty 15-20 m
 *   band: 1,390 samples below 15 m and 1,027 samples at or above 20 m.
 * - derived: the low podium datum 8.470 m is the median of the valid <15 m
 *   interior nDSM population. The population also contains a real secondary
 *   9.3-9.8 m family; the single contract-limited lower plane deliberately does
 *   not claim every membrane/terrace height is identical.
 * - derived: the tower roof datum 29.280 m is the median of the single
 *   contiguous >=20 m nDSM component. Measured q80/q98/max are 29.951/30.731/
 *   32.751 m in that component; the 30.4-32.8 m residual peaks are disclosed as
 *   parapet/equipment/unknown surface-raster maxima and are not represented as
 *   a second tower or as rooftop objects.
 * - derived: the tower ring below is the minimum-area rotated rectangle of the
 *   contiguous high-component cell centers, intersected with the exact OSM
 *   outer footprint. It is not the audit's axis-aligned UTM bbox and is not
 *   hand-drawn. The derivation artifact records that this ring covers 1024 of
 *   1027 high samples (99.708%) while covering only 6 of 1390 low samples
 *   (0.432%). Its rotation also matches the pale rectangular tower roof in the
 *   NAIP overlay; rotation explains the larger axis-aligned UTM bbox.
 * - inferred: boundary-coincident pieces of the clipped ring follow the OSM
 *   outer footprint because the tower cannot extend outside its legal lower
 *   envelope. Exact roofplane edge thickness and parapet construction are not
 *   claimed.
 * - unknown: no fresh LAZ plane extraction, semantic membrane classification,
 *   exact mechanical-equipment census, hotel signage census, or upper-floor
 *   opening census is claimed. No mechanical boxes, vents, railings, signage,
 *   balconies, or ornamental facade features are represented.
 */
export const GRADUATE_HOTEL_BUILDING_ID = "w396640941";

export const GRADUATE_HOTEL_MASSING_EVIDENCE = Object.freeze({
  footprint: {
    label: "measured",
    source: "OSM way w396640941 baked in public/data/world.json; outer footprint remains the lower-envelope owner",
  },
  naip: {
    label: "measured",
    source: "USDA NAIP m_3807860_se_17_060_20231023, acquisition 2023-10-23, 0.6 m/pixel, public domain",
    artifact: ".artifacts/orchestrate/uva/r3nexttier0/naip/graduate-hotel-highbbox.png",
  },
  ndsm: {
    label: "measured",
    source: "USGS VA_Central_D24 contractor maximum surface height raster minus aggregated OPR bare-earth DEM",
    acquisitionStart: "2025-03-04",
    acquisitionEnd: "2025-05-11",
    horizontalCrs: "EPSG:6346",
    verticalCrs: "EPSG:5703",
    cellSizeMeters: 1,
    sampleCount: 2417,
    lowCount: 1390,
    highCount: 1027,
    emptyBand15to20Count: 0,
  },
  derivation: {
    label: "derived",
    artifact: ".artifacts/orchestrate/uva/r3graduatemassing1/graduate-massing-derivation.json",
    script: ".artifacts/orchestrate/uva/r3graduatemassing1/derive-graduate-massing.py",
    method: "minimum-area rotated rectangle of contiguous >=20m nDSM cell centers clipped to the exact OSM footprint; low and tower roof datums are spatial population medians",
  },
  simplification: {
    label: "inferred",
    disclosure: "one broad lower roof datum and one rotated tower shell approximate irregular membrane/parapet transitions; no second lower-step zone is represented",
  },
  residualPeaks: {
    label: "unknown",
    disclosure: "30.4-32.8m high-component residual peaks are parapet/equipment/unknown and are not represented as geometry",
  },
  laz: {
    label: "unknown",
    source: "not freshly acquired within the lane; no LAZ plane claim is made",
  },
} as const);

/** Derived lower broad-podium roof datum in the same local massing height
 * reference frame used by resolveBuildingHeight. */
export const GRADUATE_HOTEL_LOWER_ENVELOPE_HEIGHT_METERS = 8.47;
/** Derived single-tower roof datum. */
export const GRADUATE_HOTEL_TOWER_ROOF_HEIGHT_METERS = 29.28;

/** Footprint-clipped derivative of the high-component minimum-area rotated
 * rectangle. Coordinates are UVA local x/z meters, serialized to 1 mm in the
 * derivation artifact. */
export const GRADUATE_HOTEL_TOWER_RING: readonly Vec2[] = Object.freeze([
  Object.freeze([447.173326, 225.588756] as const),
  Object.freeze([452.525418, 205.750279] as const),
  Object.freeze([403.192449, 192.441063] as const),
  Object.freeze([398.635987, 202.679378] as const),
  Object.freeze([396.573115, 210.325778] as const),
  Object.freeze([398.9, 210.2] as const),
  Object.freeze([398.4, 211.8] as const),
  Object.freeze([411.1, 215.2] as const),
  Object.freeze([414.9, 216.3] as const),
  Object.freeze([414.758169, 216.843684] as const),
]) as readonly Vec2[];

export function isGraduateHotelMassingBuilding(buildingId: string): boolean {
  return buildingId === GRADUATE_HOTEL_BUILDING_ID;
}

export function graduateHotelTowerLocalRing(): Vec2[] {
  return ensureCCW(GRADUATE_HOTEL_TOWER_RING) as Vec2[];
}

export type GraduateHotelEncodedWallEmitter = (ring: readonly Vec2[], y0: number, y1: number) => void;

/**
 * Emits the measured lower roofplane and exactly one upper tower shell into
 * the existing solid chunk sink. The wall emitter is supplied by buildings.ts
 * so vertical tower walls reuse the ordinary encoded-facade/chunk path with
 * procedural opening cells suppressed. No mesh, material, texture, program,
 * light, network resource, or draw call is introduced.
 */
export function pushGraduateHotelMeasuredMassing(
  solid: GeometrySink,
  lowerEnvelopeRing: readonly Vec2[],
  pushEncodedWall: GraduateHotelEncodedWallEmitter,
): number {
  const startTriangles = solid.triangleCount;
  const lowerRing = ensureCCW(lowerEnvelopeRing) as Vec2[];
  pushPolygonCap(solid, lowerRing, undefined, GRADUATE_HOTEL_LOWER_ENVELOPE_HEIGHT_METERS, ROOF_SLATE);
  const towerRing = graduateHotelTowerLocalRing();
  pushEncodedWall(towerRing, GRADUATE_HOTEL_LOWER_ENVELOPE_HEIGHT_METERS, GRADUATE_HOTEL_TOWER_ROOF_HEIGHT_METERS);
  pushPolygonCap(solid, towerRing, undefined, GRADUATE_HOTEL_TOWER_ROOF_HEIGHT_METERS, ROOF_SLATE);
  return solid.triangleCount - startTriangles;
}
