import type { Vec2 } from "@/types/world";
import type { GeometrySink } from "../render/merge";
import { ROOF_SLATE } from "../materials/palette";
import { buildStraightSkeletonRoof, pushStraightSkeletonRoof } from "./roof-skeleton";

/**
 * Measured north Corner pair massing override (lane R3CORNERPAIRMASSING1).
 *
 * Evidence chain:
 * - measured: OSM footprints w676185250 and w676185270 remain the sole
 *   lower-envelope owners. Both are simple shells with no holes and no nested
 *   building-part relation in the r3nexttier2a0 scan. The emission-time
 *   correction affects only these two buildings' false flat-roof/low-height
 *   emissions; input world records, collision footprints, neighboring
 *   buildings, vegetation, terrain, paths, and walking routes are unchanged.
 * - measured: the packed emissions were flat wallplates at 10 m (w676185250)
 *   and 11 m (w676185270), exact isolated costs 162 and 114 triangles.
 * - measured: USDA NAIP tile m_3807860_se_17_060_20231023 (2023-10-23, 0.6 m,
 *   public domain) shows red pitched roof planes on both buildings, not flat
 *   roofs. Overlay: .artifacts/orchestrate/uva/r3nexttier2a0/naip/
 *   corner-north-scan-overlay.png; lane enlargements are in
 *   .artifacts/orchestrate/uva/r3cornerpairmassing1/.
 * - measured: USGS VA_Central_D24 MSHR-minus-OPR-DEM nDSM plus retained
 *   absolute MSHR surface and OPR bare-earth rasters (2025-03-04..2025-05-11,
 *   EPSG:6346/EPSG:5703) were sampled on the exact 1 m grid inside the
 *   0.8 m-eroded footprints. Raw nDSM q80 values are 16.404 m and 16.085 m,
 *   but those are height-above-local-ground values and are not used directly
 *   as wallplates. Median OSM-perimeter bare-earth references are 149.918 m
 *   (w676185250) and 152.408 m (w676185270); all lane datums are absolute
 *   MSHR surface elevations minus the corresponding perimeter median, the
 *   same terrain-correction discipline as the saint-paul/stacey lanes.
 * - measured: local roof-plane gradients inside w676185250 have median
 *   magnitude about 0.39-0.41 and cluster in the footprint-aligned opposing
 *   hip-plane directions. Height also correlates strongly with straight-
 *   skeleton inward distance. This positively bounds the roof as the existing
 *   packed straight-skeleton pitched family rather than a flat slab.
 * - derived: w676185250 wallplate 14.426 m and effective skeleton pitch
 *   0.348 are the least-squares intercept/slope of measured surface height
 *   against exact production straight-skeleton face distance. The direct
 *   outer-slope gradient is steeper (about 0.40); the lower effective pitch is
 *   the honest single-piece compromise forced by the measured ridge/plateau
 *   population. It reproduces the measured surface population with RMSE
 *   0.180 m and predicted q10/q50/q90/q98 of 14.925/15.886/17.155/17.817 m
 *   versus measured 14.822/15.942/17.072/17.367 m. The modeled maximum is
 *   18.332 m versus measured raster maximum 17.952 m; that bounded upper-ridge
 *   residual is disclosed rather than hidden by adding unmeasured roof pieces.
 * - measured: w676185270 is a 31.271 x 16.063 m rectangle. Surface height is
 *   greatest on a long coherent central ridge and falls monotonically toward
 *   all four eaves; local roof-plane gradients have median magnitude about
 *   0.40 in footprint-aligned opposing directions. NAIP likewise shows hip-end
 *   planes rather than gable-end vertical triangles. Height collapse near both
 *   short ends positively bounds the existing straight-skeleton hip family
 *   rather than a rectangular gable for this shell.
 * - derived: w676185270 wallplate 13.270 m and effective skeleton pitch
 *   0.405 are the least-squares intercept/slope of measured surface height
 *   against exact production straight-skeleton face distance. The fit has
 *   RMSE 0.112 m and correlation 0.9905; predicted q10/q50/q90/q98 are
 *   13.810/14.724/16.037/16.402 m versus measured 13.802/14.742/16.062/
 *   16.362 m. Modeled maximum is 16.523 m versus measured raster maximum
 *   16.382 m; that bounded upper-ridge residual is disclosed rather than
 *   hidden by adding unmeasured roof pieces.
 * - inferred: the exact small eave overhangs, membrane thickness, gutter/fascia
 *   construction, and possible rooftop shadows/vegetation occlusion in NAIP
 *   are not represented. Each straight skeleton is a single-piece
 *   contract-limited approximation of the measured hip roofscape; no internal
 *   small service volumes or roof clutter are represented.
 * - unknown: no LAZ plane extraction, semantic membrane classification,
 *   chimney/vent census, opening census, or exact internal roof-valley
 *   construction is claimed. No mechanical boxes, vents, railings, signage,
 *   dormers, or ornamental roof detail are represented.
 */
export const CORNER_PAIR_NORTH_BUILDING_ID = "w676185250";
export const CORNER_PAIR_SOUTH_BUILDING_ID = "w676185270";

export const CORNER_PAIR_MASSING_EVIDENCE = Object.freeze({
  footprint: {
    label: "measured",
    source: "OSM ways w676185250 and w676185270 baked in public/data/world.json; outer footprints remain the sole lower-envelope owners",
  },
  naip: {
    label: "measured",
    source: "USDA NAIP m_3807860_se_17_060_20231023, acquisition 2023-10-23, 0.6 m/pixel, public domain",
    artifact: ".artifacts/orchestrate/uva/r3nexttier2a0/naip/corner-north-scan-overlay.png",
  },
  ndsm: {
    label: "measured",
    source: "USGS VA_Central_D24 contractor maximum surface height raster minus aggregated OPR bare-earth DEM, with retained absolute MSHR surface and OPR ground rasters",
    acquisitionStart: "2025-03-04",
    acquisitionEnd: "2025-05-11",
    horizontalCrs: "EPSG:6346",
    verticalCrs: "EPSG:5703",
    cellSizeMeters: 1,
    sampleCounts: Object.freeze({ w676185250: 947, w676185270: 426 }),
  },
  derivation: {
    label: "derived",
    artifact: ".artifacts/orchestrate/uva/r3cornerpairmassing1/corner-pair-massing-derivation.json",
    script: ".artifacts/orchestrate/uva/r3cornerpairmassing1/derive-corner-pair-massing.py",
    method: "terrain-corrected absolute surface populations; w676185250 least-squares against exact production straight-skeleton face distance, w676185270 least-squares against exact production straight-skeleton face distance",
  },
  simplification: {
    label: "inferred",
    disclosure: "one existing-family pitched roof piece per building; small eave/membrane construction, internal hip-roof irregularities, shadows, and rooftop residuals are not separately represented",
  },
  residualDetail: {
    label: "unknown",
    disclosure: "chimneys, vents, service volumes, exact internal valleys, dormers, gutters, and roof membrane thickness are unknown and are not represented as geometry",
  },
  laz: {
    label: "unknown",
    source: "not freshly acquired within the lane; no LAZ plane claim is made",
  },
} as const);

export const CORNER_PAIR_NORTH_WALLPLATE_HEIGHT_METERS = 14.426;
export const CORNER_PAIR_NORTH_EFFECTIVE_SKELETON_PITCH = 0.348;
export const CORNER_PAIR_NORTH_MEASURED_RIDGE_MAX_METERS = 17.952;

export const CORNER_PAIR_SOUTH_WALLPLATE_HEIGHT_METERS = 13.27;
export const CORNER_PAIR_SOUTH_EFFECTIVE_SKELETON_PITCH = 0.405;
export const CORNER_PAIR_SOUTH_MEASURED_RIDGE_HEIGHT_METERS = 16.382;
export const CORNER_PAIR_SOUTH_MEASURED_HALF_WIDTH_METERS = 8.031;

export function isCornerPairMassingBuilding(buildingId: string): boolean {
  return buildingId === CORNER_PAIR_NORTH_BUILDING_ID || buildingId === CORNER_PAIR_SOUTH_BUILDING_ID;
}

export function cornerPairWallplateHeightMeters(buildingId: string): number {
  if (buildingId === CORNER_PAIR_NORTH_BUILDING_ID) return CORNER_PAIR_NORTH_WALLPLATE_HEIGHT_METERS;
  if (buildingId === CORNER_PAIR_SOUTH_BUILDING_ID) return CORNER_PAIR_SOUTH_WALLPLATE_HEIGHT_METERS;
  throw new Error(`No measured Corner pair wallplate for ${buildingId}`);
}

/**
 * Emits exactly one measured existing-family pitched roof piece per building
 * into the existing solid chunk sink. The north shell reuses the production
 * straight-skeleton hip family with only its derived effective pitch/rise
 * overridden; the south shell reuses the same production straight-skeleton hip family
 * with only its derived effective pitch/rise overridden. No mesh, material, texture, program,
 * light, network resource, or draw call is introduced.
 */
export function pushCornerPairMeasuredMassing(
  solid: GeometrySink,
  buildingId: string,
  ring: readonly Vec2[],
  wallplateHeightMeters: number,
  eaveOverhang: number,
): number {
  const startTriangles = solid.triangleCount;
  if (buildingId === CORNER_PAIR_NORTH_BUILDING_ID) {
    const built = buildStraightSkeletonRoof({
      buildingId,
      outline: ring,
      wallHeight: wallplateHeightMeters,
      overhang: eaveOverhang,
    });
    if (!built.model) throw new Error("north Corner measured straight-skeleton roof could not be constructed");
    built.model.pitch = CORNER_PAIR_NORTH_EFFECTIVE_SKELETON_PITCH;
    built.model.rise = CORNER_PAIR_NORTH_EFFECTIVE_SKELETON_PITCH * built.model.horizontalRun;
    built.model.eaveDrop = eaveOverhang > 0 ? Math.min(0.24, CORNER_PAIR_NORTH_EFFECTIVE_SKELETON_PITCH * eaveOverhang) : 0;
    pushStraightSkeletonRoof(solid, built.model, wallplateHeightMeters, ROOF_SLATE);
    return solid.triangleCount - startTriangles;
  }
  if (buildingId === CORNER_PAIR_SOUTH_BUILDING_ID) {
    const built = buildStraightSkeletonRoof({
      buildingId,
      outline: ring,
      wallHeight: wallplateHeightMeters,
      overhang: eaveOverhang,
    });
    if (!built.model) throw new Error("south Corner measured straight-skeleton roof could not be constructed");
    built.model.pitch = CORNER_PAIR_SOUTH_EFFECTIVE_SKELETON_PITCH;
    built.model.rise = CORNER_PAIR_SOUTH_EFFECTIVE_SKELETON_PITCH * built.model.horizontalRun;
    built.model.eaveDrop = eaveOverhang > 0 ? Math.min(0.24, CORNER_PAIR_SOUTH_EFFECTIVE_SKELETON_PITCH * eaveOverhang) : 0;
    pushStraightSkeletonRoof(solid, built.model, wallplateHeightMeters, ROOF_SLATE);
    return solid.triangleCount - startTriangles;
  }
  throw new Error(`No measured Corner pair massing for ${buildingId}`);
}
