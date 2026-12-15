/**
 * Measured Stacey Hall massing override (lane R3STACEYMASSING1).
 *
 * Evidence chain:
 * - measured: OSM footprint w44528288 remains the sole lower-envelope owner.
 *   The building is a 4,784.7 m² simple shell with 24 footprint vertices, no
 *   holes, and no nested building-part relation. The emission-time correction
 *   affects only this building's false tall hipped emission; the input world
 *   record, collision footprint, neighboring buildings, vegetation, terrain,
 *   paths, and walking routes are unchanged.
 * - measured: the packed emission was height 15.8 m plus a hipped
 *   straight-skeleton roof of rise 5.5 m (maximum structural datum about
 *   21.3 m) at an exact isolated cost of 262 triangles.
 * - measured: USDA NAIP tile m_3807860_se_17_060_20231023 (2023-10-23, 0.6 m,
 *   public domain) shows one single large pale flat T-shaped roof registering
 *   tightly to the OSM footprint, with no visible hip ridge system. Overlay:
 *   .artifacts/orchestrate/uva/r3nexttier2a0/naip/stacey-east-overlay.png.
 * - measured: USGS VA_Central_D24 MSHR-minus-OPR-DEM nDSM plus retained
 *   absolute MSHR surface and OPR bare-earth rasters (2025-03-04..2025-05-11,
 *   EPSG:6346/EPSG:5703) were sampled on the exact 1 m grid inside the
 *   0.8 m-eroded footprint by the r3nexttier2a0 audit: 4,471 valid samples.
 *   Raw nDSM q10/q50/q80/q98 = 4.993/5.860/8.222/10.980 m with max 16.712 m,
 *   but the ABSOLUTE roof surface is one nearly horizontal plane with
 *   q10/q50/q90 = 157.920/157.970/158.100 m (q10-q90 spread only 0.18 m)
 *   while absolute ground falls about 4 m across the footprint. The raw nDSM
 *   5-9.4 m range is therefore terrain slope under one horizontal roof
 *   plane, not a hip. Artifacts:
 *   .artifacts/orchestrate/uva/r3nexttier2a0/stacey-absolute-surface.txt and
 *   key-candidate-component-plateaus.json.
 * - derived: the local wallplate datum 6.193 m is the measured absolute roof
 *   plane median 157.970 m minus the median OSM-perimeter OPR bare-earth
 *   raster elevation 151.777 m (209 perimeter samples, q10/q90 =
 *   148.222/152.963 m). This is the same terrain-correction discipline as
 *   the merged saint-paul/graduate lanes: the runtime median-perimeter
 *   terrain pad is vertically registered to the same bare-earth reference up
 *   to one constant datum shift, and the shift cancels in the subtraction.
 *   The derivation artifact
 *   .artifacts/orchestrate/uva/r3staceymassing1/stacey-massing-derivation.json
 *   records every perimeter sample, the implied constant shift 174.891 m,
 *   and the closure check pad.base + wallplate == roof plane in runtime Y.
 *   The raw nDSM q80 (8.222 m) is deliberately NOT used as the wall height
 *   because it is terrain-slope-dependent.
 * - derived: no upper service/penthouse volume is represented. The 12-20 m
 *   nDSM band contains only 52 of 4,471 cells in small fragmented
 *   southern-edge clusters (largest connected component 18 cells, no cells
 *   at or above 20 m). No single contiguous architecturally significant
 *   bounded NAIP+nDSM polygon is derivable, so the contract's one optional
 *   service volume is not exercised.
 * - inferred: the real membrane/parapet edge thickness and exact roof-plane
 *   boundary are approximated by the OSM footprint flat cap itself. Residual
 *   q98/max cells (10.98-16.71 m) are small localized rooftop
 *   service/stair/unknown masses and are not represented as geometry.
 * - unknown: no LAZ plane extraction, semantic membrane classification,
 *   rooftop equipment census, or upper-floor opening census is claimed. No
 *   mechanical boxes, vents, railings, signage, or invented facade features
 *   are represented.
 */
export const STACEY_HALL_BUILDING_ID = "w44528288";

export const STACEY_HALL_MASSING_EVIDENCE = Object.freeze({
  footprint: {
    label: "measured",
    source: "OSM way w44528288 baked in public/data/world.json; outer footprint remains the sole lower-envelope owner",
  },
  naip: {
    label: "measured",
    source: "USDA NAIP m_3807860_se_17_060_20231023, acquisition 2023-10-23, 0.6 m/pixel, public domain",
    artifact: ".artifacts/orchestrate/uva/r3nexttier2a0/naip/stacey-east-overlay.png",
  },
  ndsm: {
    label: "measured",
    source: "USGS VA_Central_D24 contractor maximum surface height raster minus aggregated OPR bare-earth DEM, with retained absolute MSHR surface and OPR ground rasters",
    acquisitionStart: "2025-03-04",
    acquisitionEnd: "2025-05-11",
    horizontalCrs: "EPSG:6346",
    verticalCrs: "EPSG:5703",
    cellSizeMeters: 1,
    sampleCount: 4471,
    absoluteRoofPlaneQuantilesMeters: Object.freeze({ q10: 157.92, q50: 157.97, q90: 158.1, q10q90Spread: 0.18 }),
    surfaceArtifact: ".artifacts/orchestrate/uva/r3nexttier2a0/stacey-absolute-surface.txt",
    componentArtifact: ".artifacts/orchestrate/uva/r3nexttier2a0/key-candidate-component-plateaus.json",
  },
  derivation: {
    label: "derived",
    artifact: ".artifacts/orchestrate/uva/r3staceymassing1/stacey-massing-derivation.json",
    script: ".artifacts/orchestrate/uva/r3staceymassing1/derive-stacey-massing.py",
    method: "wallplate = measured absolute MSHR roof plane median 157.970 m minus median OSM-perimeter OPR bare-earth raster elevation 151.777 m; constant vertical datum shift between raster and runtime terrain cancels; raw nDSM q80 deliberately not used because it is terrain-slope-dependent",
  },
  simplification: {
    label: "inferred",
    disclosure: "one horizontal flat deck at the OSM footprint cap approximates membrane/parapet edge detail; small fragmented 12-20 m rooftop service residuals are not represented",
  },
  serviceVolume: {
    label: "unknown",
    disclosure: "52 of 4471 cells in fragmented southern-edge clusters (largest component 18 cells) are not a derivable contiguous architecturally significant volume; the contract-optional service volume is omitted",
  },
  laz: {
    label: "unknown",
    source: "not freshly acquired within the lane; no LAZ plane claim is made",
  },
} as const);

/** Derived wallplate datum in the same local massing height reference frame
 * used by resolveBuildingHeight: measured absolute roof plane median
 * 157.970 m minus median OSM-perimeter bare-earth elevation 151.777 m. The
 * emitted flat cap is therefore one horizontal plane at the measured absolute
 * roof surface while local ground falls about 4 m across the footprint. */
export const STACEY_HALL_WALLPLATE_HEIGHT_METERS = 6.193;

/** Measured absolute flat roof plane median (EPSG:5703 meters) the emitted
 * cap reproduces after the runtime pad translation. */
export const STACEY_HALL_ABSOLUTE_ROOF_PLANE_METERS = 157.97;
/** Derived median OSM-perimeter bare-earth elevation used as the vertical
 * reference analogous to the runtime median-perimeter terrain pad. */
export const STACEY_HALL_PERIMETER_GROUND_MEDIAN_METERS = 151.777;

export function isStaceyHallMassingBuilding(buildingId: string): boolean {
  return buildingId === STACEY_HALL_BUILDING_ID;
}
