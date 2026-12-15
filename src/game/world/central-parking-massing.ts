import type { Vec2 } from "@/types/world";
import type { GeometrySink } from "../render/merge";
import { ROOF_SLATE } from "../materials/palette";
import { pushPolygonCap } from "./extrude";
import { ensureCCW } from "./geo";

/**
 * Measured Central Grounds Parking massing override
 * (lane R3CENTRALPARKINGMASSING1).
 *
 * Evidence chain:
 * - measured: OSM footprint w342870532 remains the lower-envelope owner. The
 *   input world record, collision footprint, neighboring Bookstore shell,
 *   vegetation, terrain, paths, and walking routes are unchanged.
 * - measured: the packed OSM record is `building:levels=2` / 6.4 m with parking
 *   garage facade semantics. USDA NAIP tile m_3807860_se_17_060_20231023
 *   (2023-10-23, 0.6 m, public domain) shows a long narrow roofed/open-deck
 *   parking strip directly west of the University Bookstore mass, with a much
 *   lower small southeast appendage inside the same OSM outer footprint. The
 *   audit overlay is preserved at
 *   .artifacts/orchestrate/uva/r3nexttier0/naip/central-parking-overlay.png.
 * - measured: USGS VA_Central_D24 MSHR-minus-OPR-DEM nDSM (2025-03-04..2025-05-11,
 *   EPSG:6346/EPSG:5703) was spatially sampled on the exact 1 m grid inside the
 *   0.8 m-eroded footprint by
 *   .artifacts/orchestrate/uva/r3centralparkingmassing1/derive-central-parking-massing.py.
 *   Raw height-above-local-ground q10/q50/q80/q98 is 10.752/13.322/13.926/15.141 m,
 *   but the OSM perimeter bare-earth q10/q90 spread is 3.245 m; terrain correction
 *   is therefore mandatory rather than optional.
 * - derived: the median OSM-perimeter bare-earth raster elevation is 158.407867 m.
 *   Absolute MSHR surface minus that reference gives the interior terrain-corrected
 *   surface population q10/q50/q80/q98 = 13.822128/13.942139/13.992126/15.085936 m.
 *   Excluding the low southeast appendage, the >=12 m population is one contiguous
 *   1,381-cell component with q10/q50/q80 = 13.872131/13.942139/14.002136 m. The
 *   101-cell southeast appendage is a separate low surface family with q50 6.162140 m,
 *   corroborating the packed two-level lower-envelope datum rather than a uniformly
 *   14 m OSM footprint.
 * - derived: the canopy/deck upper surface datum 13.942139 m is the median of the
 *   contiguous high-component population (and identically the median inside the
 *   derived ring). The ring below is the minimum-area rotated rectangle of that
 *   component's raster cell centers, intersected with the exact OSM footprint. The
 *   derivation artifact records that the unclipped rectangle already lies wholly
 *   inside the footprint (1,376.627392 m² of 1,376.627392 m²), covers zero of the
 *   101 low-appendage samples, and leaves only three boundary-quantized high cell
 *   centers outside by raster-center coverage accounting.
 * - inferred: NAIP/nDSM support a roofed open-deck/canopy visual envelope, not a
 *   solid masonry parapet construction claim. This single bounded upper piece is
 *   the contract-limited massing proxy for that envelope: its footprint and top
 *   datum are measured/derived, while its vertical underside/void distribution,
 *   support posts, panel thickness, and porous facade composition are not measured
 *   and are not separately represented. The ordinary lower shell and its garage
 *   opening behavior remain owned by the existing OSM footprint emission.
 * - unknown: no LAZ plane extraction, semantic canopy/panel classification,
 *   underside census, support-post census, vehicle census, signage census, or
 *   exact membrane construction is claimed. No mechanical boxes, vents, railings,
 *   vehicles, signage, or facade redesign are represented. Residual 15-15.952 m
 *   raster maxima are edge/equipment/canopy-surface maxima and are not extruded as
 *   additional geometry.
 */
export const CENTRAL_PARKING_BUILDING_ID = "w342870532";

export const CENTRAL_PARKING_MASSING_EVIDENCE = Object.freeze({
  footprint: {
    label: "measured",
    source: "OSM way w342870532 baked in public/data/world.json; outer footprint remains the lower-envelope owner",
  },
  naip: {
    label: "measured",
    source: "USDA NAIP m_3807860_se_17_060_20231023, acquisition 2023-10-23, 0.6 m/pixel, public domain",
    artifact: ".artifacts/orchestrate/uva/r3nexttier0/naip/central-parking-overlay.png",
  },
  ndsm: {
    label: "measured",
    source: "USGS VA_Central_D24 contractor maximum surface height raster minus aggregated OPR bare-earth DEM",
    acquisitionStart: "2025-03-04",
    acquisitionEnd: "2025-05-11",
    horizontalCrs: "EPSG:6346",
    verticalCrs: "EPSG:5703",
    cellSizeMeters: 1,
    sampleCount: 1482,
    rawQuantilesMeters: Object.freeze({ q10: 10.752, q50: 13.322, q80: 13.926, q98: 15.141 }),
    terrainCorrectedQuantilesMeters: Object.freeze({ q10: 13.822128, q50: 13.942139, q80: 13.992126, q98: 15.085936 }),
  },
  derivation: {
    label: "derived",
    artifact: ".artifacts/orchestrate/uva/r3centralparkingmassing1/derive-output.json",
    script: ".artifacts/orchestrate/uva/r3centralparkingmassing1/derive-central-parking-massing.py",
    method: "absolute surface minus median OSM-perimeter bare-earth elevation; contiguous >=12m component; minimum-area rotated rectangle of component cell centers intersected with exact OSM footprint; upper datum is the high-component median",
  },
  simplification: {
    label: "inferred",
    disclosure: "one bounded upper envelope represents the roofed open-deck/canopy visual mass; it is not a claim of solid parapet construction, exact underside height, posts, panel thickness, or porous facade composition",
  },
  residualDetail: {
    label: "unknown",
    disclosure: "15-15.952m residual raster maxima, support posts, panel thickness, underside voids, vehicles, railings, signage, and mechanical objects are unknown/unrepresented",
  },
  laz: {
    label: "unknown",
    source: "not freshly acquired within the lane; no LAZ plane claim is made",
  },
} as const);

/** Derived terrain-corrected upper canopy/deck surface datum in the same local
 * massing height reference frame used by resolveBuildingHeight. */
export const CENTRAL_PARKING_CANOPY_ROOF_HEIGHT_METERS = 13.942139;

/** Footprint-clipped derivative of the contiguous >=12 m component minimum-area
 * rotated rectangle. Coordinates are UVA local x/z meters, serialized to sub-mm
 * in the derivation artifact. The derivation records the unclipped rectangle as
 * wholly inside the OSM outer footprint. */
export const CENTRAL_PARKING_CANOPY_RING: readonly Vec2[] = Object.freeze([
  Object.freeze([-357.181754, -125.958014] as const),
  Object.freeze([-342.026425, -119.456808] as const),
  Object.freeze([-374.74689, -42.542802] as const),
  Object.freeze([-389.902108, -49.043942] as const),
]) as readonly Vec2[];

export function isCentralParkingMassingBuilding(buildingId: string): boolean {
  return buildingId === CENTRAL_PARKING_BUILDING_ID;
}

export function centralParkingCanopyLocalRing(): Vec2[] {
  return ensureCCW(CENTRAL_PARKING_CANOPY_RING) as Vec2[];
}

export type CentralParkingEncodedWallEmitter = (ring: readonly Vec2[], y0: number, y1: number) => void;

/**
 * Emits exactly one bounded upper canopy/deck envelope into the existing solid
 * chunk sink. The wall emitter is supplied by buildings.ts so vertical envelope
 * walls reuse the ordinary encoded-facade/chunk path with procedural opening
 * cells suppressed. The low southeast appendage remains at the measured OSM
 * two-level lower-envelope datum; no separate second upper piece is emitted.
 * No mesh, material, texture, program, light, network resource, or draw call is
 * introduced.
 */
export function pushCentralParkingMeasuredMassing(
  solid: GeometrySink,
  lowerEnvelopeHeightMeters: number,
  pushEncodedWall: CentralParkingEncodedWallEmitter,
): number {
  const startTriangles = solid.triangleCount;
  if (!(CENTRAL_PARKING_CANOPY_ROOF_HEIGHT_METERS > lowerEnvelopeHeightMeters + 0.05)) {
    throw new Error("Central Parking canopy datum does not rise above the lower envelope");
  }
  const canopyRing = centralParkingCanopyLocalRing();
  pushEncodedWall(canopyRing, lowerEnvelopeHeightMeters, CENTRAL_PARKING_CANOPY_ROOF_HEIGHT_METERS);
  pushPolygonCap(solid, canopyRing, undefined, CENTRAL_PARKING_CANOPY_ROOF_HEIGHT_METERS, ROOF_SLATE);
  return solid.triangleCount - startTriangles;
}
