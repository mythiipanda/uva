import type { Vec2 } from "@/types/world";
import type { GeometrySink } from "../render/merge";
import { ROOF_SLATE } from "../materials/palette";
import { pushPolygonCap } from "./extrude";
import { ensureCCW } from "./geo";

/**
 * Measured Draftsman Hotel massing override (lane R3DRAFTSMANMASSING1).
 *
 * Evidence chain:
 * - measured: OSM footprint w575374619 remains the sole lower-envelope owner.
 *   The building is a 1,381.6 m² simple shell with no holes, no nested
 *   building-part relation, direct walking adjacency, packed height 10.3 m,
 *   flat roof, and exact pre-lane isolated emission cost 60 triangles. The
 *   emission-time correction affects only this building's false uniform low
 *   slab; input world records, collision, neighbors, vegetation, terrain,
 *   paths, lighting, seasons, camera, and walking routes are unchanged.
 * - measured: USDA NAIP tile m_3807861_sw_17_060_20231023_20240103 (2023-10-23, 0.6 m,
 *   public domain) shows high pale roof masses inside the same footprint and
 *   falsifies the uniform low slab. Overlay:
 *   .artifacts/orchestrate/uva/r3nexttier2a0/naip/draftsman-east-overlay.png.
 * - measured: USGS VA_Central_D24 MSHR-minus-OPR-DEM nDSM plus retained
 *   absolute MSHR surface and OPR bare-earth rasters (2025-03-04..2025-05-11,
 *   EPSG:6346/EPSG:5703) were sampled on the exact 1 m grid inside the
 *   0.8 m-eroded footprint: 1,251 valid samples. Raw height-above-ground
 *   q50/q80/q98 are 31.160/35.421/36.534 m and 982 samples are at least 20 m.
 * - derived: raw nDSM is not copied as wall height. The derivation artifact
 *   .artifacts/orchestrate/uva/r3draftsmanmassing1/draftsman-massing-derivation.json
 *   retains absolute surface and bare-earth elevations, uses the median
 *   OSM-perimeter bare-earth elevation 153.110138 m as the raster counterpart
 *   of the runtime median-perimeter terrain pad, and subtracts it from the
 *   median absolute surface of each spatially masked contiguous component.
 *   The constant vertical datum shift cancels in that subtraction. Resulting
 *   local massing datums are 6.875 m (low southwest/base component),
 *   9.290 m (low northwest component), 13.140 m (southern step),
 *   30.780 m (dominant mid roof), and 35.490 m (upper roof).
 * - derived: each serialized ring is the exterior of the union of exact 1 m
 *   raster-cell squares for selected contiguous components, intersected
 *   with the exact OSM footprint and simplified at a disclosed 1 m tolerance.
 *   The 30.780 m podium ring unions the measured 29-33 m and >=33 m high-roof
 *   populations while retaining the 29-33 m population median as its datum.
 *   This is a documented evidence-mask derivation rather than hand-drawn
 *   geometry. Component coverage after simplification is 96.25% (southwest),
 *   94.44% (northwest), 90.67% (southern step), 98.42% (mid-roof cells in
 *   the continuous high-podium union), and 97.27% (upper roof). Residual
 *   low-zone overlaps are only 2.314 m² total for the podium and at most
 *   0.010 m² for the tower; they are simplification/exterior fill residuals
 *   hidden inside the taller adjacent mass, not additional pieces.
 * - inferred: the tower emerges through the continuous high podium rather
 *   than exposing a raster-resolution interlock between adjacent mid/high
 *   cells. Every bounded shell still rises from the base lower-envelope datum
 *   rather than claiming that another emitted roof cap supports it. The
 *   lowest southwest surface is represented by the exposed portion of the
 *   base cap; exactly four bounded shells plus the base cap are the five
 *   contract-limited massing pieces. Exact membrane edge thickness, parapet
 *   construction, and shallow transitions are not claimed.
 * - unknown: small isolated mid-band fragments and residual peaks above the
 *   upper-roof median are parapet/equipment/raster-maxima/unknown surface
 *   residuals and are not represented. No LAZ plane extraction, semantic
 *   membrane classification, mechanical-equipment census, railing census,
 *   signage census, or upper-floor opening census is claimed. No mechanical
 *   boxes, vents, railings, signage, hotel ornament, or facade redesign are
 *   represented.
 */
export const DRAFTSMAN_BUILDING_ID = "w575374619";

export const DRAFTSMAN_MASSING_EVIDENCE = Object.freeze({
  footprint: {
    label: "measured",
    source: "OSM way w575374619 baked in public/data/world.json; outer footprint remains the sole lower-envelope owner",
  },
  naip: {
    label: "measured",
    source: "USDA NAIP m_3807861_sw_17_060_20231023_20240103, acquisition 2023-10-23, 0.6 m/pixel, public domain",
    artifact: ".artifacts/orchestrate/uva/r3nexttier2a0/naip/draftsman-east-overlay.png",
  },
  ndsm: {
    label: "measured",
    source: "USGS VA_Central_D24 contractor maximum surface height raster minus aggregated OPR bare-earth DEM, with retained absolute MSHR surface and OPR ground rasters",
    acquisitionStart: "2025-03-04",
    acquisitionEnd: "2025-05-11",
    horizontalCrs: "EPSG:6346",
    verticalCrs: "EPSG:5703",
    cellSizeMeters: 1,
    sampleCount: 1251,
    heightAboveGroundQuantilesMeters: Object.freeze({ q50: 31.16, q80: 35.421, q98: 36.534 }),
    highCellsAtLeast20Meters: 982,
    componentArtifact: ".artifacts/orchestrate/uva/r3nexttier2a0/key-candidate-component-plateaus.json",
  },
  derivation: {
    label: "derived",
    artifact: ".artifacts/orchestrate/uva/r3draftsmanmassing1/draftsman-massing-derivation.json",
    script: ".artifacts/orchestrate/uva/r3draftsmanmassing1/derive-draftsman-massing.py",
    method: "terrain-corrected absolute surface populations; exact 1m raster-cell unions of selected contiguous components clipped to the OSM footprint and simplified at disclosed 1m tolerance; the mid-podium ring unions the 29-33m and >=33m high-roof populations while retaining the 29-33m population median as its datum; datums are spatial population medians minus median perimeter ground",
  },
  simplification: {
    label: "inferred",
    disclosure: "five bounded horizontal flat planes approximate connected raster components as tower-through-podium and lower-step massing pieces; membrane/parapet thickness and small transition residuals are not represented",
  },
  residualPeaks: {
    label: "unknown",
    disclosure: "small isolated mid-band fragments and peaks above the upper median are parapet/equipment/raster-maxima/unknown and are not represented as geometry",
  },
  laz: {
    label: "unknown",
    source: "not freshly acquired within the lane; no LAZ plane claim is made",
  },
} as const);

/** Derived base low-southwest roof datum in the same local massing-height
 * reference frame used by resolveBuildingHeight after terrain-pad translation. */
export const DRAFTSMAN_LOWER_ENVELOPE_HEIGHT_METERS = 6.875;
export const DRAFTSMAN_LOW_NORTHWEST_HEIGHT_METERS = 9.29;
export const DRAFTSMAN_SOUTH_STEP_HEIGHT_METERS = 13.14;
export const DRAFTSMAN_MID_ROOF_HEIGHT_METERS = 30.78;
export const DRAFTSMAN_UPPER_ROOF_HEIGHT_METERS = 35.49;

export type DraftsmanEvidenceLabel = "measured" | "derived" | "inferred" | "unknown";

export interface DraftsmanMassingShell {
  readonly id: string;
  readonly evidenceLabel: DraftsmanEvidenceLabel;
  readonly topHeightMeters: number;
  readonly ring: readonly Vec2[];
  readonly derivation: string;
  readonly residualDisclosure: string;
}

/** Exactly four bounded upper massing shells; with the lower envelope cap this
 * is the maximum five evidence-derived massing pieces allowed by the lane. All
 * shells rise from the lower-envelope datum; the mid-podium footprint
 * deliberately continues beneath the tower so the upper mass emerges through
 * a coherent measured high roof rather than a raster-cell interlock. */
export const DRAFTSMAN_UPPER_MASSING_SHELLS: readonly DraftsmanMassingShell[] = Object.freeze([
  {
    id: "low-northwest-roof-plane",
    evidenceLabel: "derived",
    topHeightMeters: DRAFTSMAN_LOW_NORTHWEST_HEIGHT_METERS,
    ring: Object.freeze([
      Object.freeze([605.352794, 356.122109] as const),
      Object.freeze([603.598567, 347.044948] as const),
      Object.freeze([608.858119, 337.156451] as const),
      Object.freeze([608.938784, 334.1494] as const),
      Object.freeze([610.937052, 334.203458] as const),
      Object.freeze([613.90457, 335.286815] as const),
      Object.freeze([613.796962, 339.298221] as const),
      Object.freeze([610.668114, 344.228966] as const),
      Object.freeze([607.377944, 355.173815] as const),
    ]) as readonly Vec2[],
    derivation: "108-cell contiguous 0-12m height-above-ground northwest component; exact raster-cell union clipped to the OSM footprint and simplified at 1m; datum median absolute surface 162.399994m minus median perimeter ground 153.110138m",
    residualDisclosure: "the simplified exterior covers 94.444% of component samples and excludes small raster-edge residuals; exact membrane thickness is unknown",
  },
  {
    id: "southern-step-roof-plane",
    evidenceLabel: "derived",
    topHeightMeters: DRAFTSMAN_SOUTH_STEP_HEIGHT_METERS,
    ring: Object.freeze([
      Object.freeze([639.23439, 321.931015] as const),
      Object.freeze([610.474634, 314.131401] as const),
      Object.freeze([610.555354, 311.122345] as const),
      Object.freeze([639.288228, 319.92431] as const),
    ]) as readonly Vec2[],
    derivation: "75-cell contiguous 12-15m height-above-ground southern component; exact raster-cell union clipped to the OSM footprint and simplified at 1m; datum median absolute surface 166.250000m minus median perimeter ground 153.110138m",
    residualDisclosure: "the simplified long narrow exterior covers 90.667% of component samples; end-edge raster stair residuals are conservative evidence approximation",
  },
  {
    id: "mid-roof-mass",
    evidenceLabel: "derived",
    topHeightMeters: DRAFTSMAN_MID_ROOF_HEIGHT_METERS,
    ring: Object.freeze([
      Object.freeze([608.454799, 352.191707] as const),
      Object.freeze([614.820043, 338.320814] as const),
      Object.freeze([613.90252, 335.288765] as const),
      Object.freeze([609.936866, 334.178407] as const),
      Object.freeze([611.069444, 329.193657] as const),
      Object.freeze([605.134401, 327.026947] as const),
      Object.freeze([609.47655, 314.102394] as const),
      Object.freeze([638.236307, 321.902004] as const),
      Object.freeze([624.131089, 363.651658] as const),
      Object.freeze([617.195946, 361.457883] as const),
      Object.freeze([617.330391, 356.446131] as const),
      Object.freeze([611.368481, 355.281767] as const),
    ]) as readonly Vec2[],
    derivation: "568-cell dominant contiguous 29-33m height-above-ground population supplies the datum; the podium footprint is the exact raster-cell union of that population plus the 366-cell >=33m tower population, clipped to the OSM footprint and simplified at 1m; datum median absolute surface 183.889999m minus median perimeter ground 153.110138m",
    residualDisclosure: "45 smaller fragmented mid-band cells are outside the dominant contiguous component and are not separate geometry; the union intentionally continues beneath the upper tower as hidden podium mass",
  },
  {
    id: "upper-roof-mass",
    evidenceLabel: "derived",
    topHeightMeters: DRAFTSMAN_UPPER_ROOF_HEIGHT_METERS,
    ring: Object.freeze([
      Object.freeze([611.368481, 355.281767] as const),
      Object.freeze([608.481687, 351.189356] as const),
      Object.freeze([610.531731, 349.238659] as const),
      Object.freeze([617.031373, 330.358022] as const),
      Object.freeze([612.040692, 330.223009] as const),
      Object.freeze([612.094469, 328.218309] as const),
      Object.freeze([608.128811, 327.107951] as const),
      Object.freeze([608.209529, 324.098895] as const),
      Object.freeze([614.171462, 325.263258] as const),
      Object.freeze([614.22524, 323.258557] as const),
      Object.freeze([617.221648, 323.339619] as const),
      Object.freeze([618.112227, 327.376023] as const),
      Object.freeze([628.01292, 330.653108] as const),
      Object.freeze([623.670753, 343.57765] as const),
      Object.freeze([618.411188, 353.466137] as const),
      Object.freeze([619.328707, 356.498186] as const),
      Object.freeze([622.323106, 356.579195] as const),
      Object.freeze([623.267459, 358.610899] as const),
      Object.freeze([622.161715, 362.595301] as const),
      Object.freeze([616.224702, 360.42853] as const),
      Object.freeze([617.330391, 356.446131] as const),
    ]) as readonly Vec2[],
    derivation: "366-cell contiguous >=33m height-above-ground component; exact raster-cell union clipped to the OSM footprint and simplified at 1m; datum median absolute surface 188.600006m minus median perimeter ground 153.110138m",
    residualDisclosure: "residual peaks to 190.110m absolute surface are small unknown/equipment-scale maxima and are not represented; a 1m² raster pinhole is filled",
  },
]);

export function isDraftsmanMassingBuilding(buildingId: string): boolean {
  return buildingId === DRAFTSMAN_BUILDING_ID;
}

export function draftsmanShellLocalRing(shell: DraftsmanMassingShell): Vec2[] {
  return ensureCCW(shell.ring) as Vec2[];
}

export type DraftsmanEncodedWallEmitter = (ring: readonly Vec2[], y0: number, y1: number) => void;

/**
 * Emits the measured base roofplane and exactly four bounded tower/podium/step
 * massing shells into the existing solid chunk sink. The wall emitter is supplied by
 * buildings.ts so vertical shell walls reuse the ordinary encoded-facade/chunk
 * path with procedural opening cells suppressed. No mesh, material, texture,
 * program, light, network resource, or draw call is introduced.
 */
export function pushDraftsmanMeasuredMassing(
  solid: GeometrySink,
  lowerEnvelopeRing: readonly Vec2[],
  pushEncodedWall: DraftsmanEncodedWallEmitter,
): number {
  const startTriangles = solid.triangleCount;
  const lowerRing = ensureCCW(lowerEnvelopeRing) as Vec2[];
  pushPolygonCap(solid, lowerRing, undefined, DRAFTSMAN_LOWER_ENVELOPE_HEIGHT_METERS, ROOF_SLATE);
  for (const shell of DRAFTSMAN_UPPER_MASSING_SHELLS) {
    const ring = draftsmanShellLocalRing(shell);
    if (!(shell.topHeightMeters > DRAFTSMAN_LOWER_ENVELOPE_HEIGHT_METERS + 0.05)) {
      throw new Error(`Draftsman massing shell ${shell.id} does not rise above the base plane`);
    }
    pushEncodedWall(ring, DRAFTSMAN_LOWER_ENVELOPE_HEIGHT_METERS, shell.topHeightMeters);
    pushPolygonCap(solid, ring, undefined, shell.topHeightMeters, ROOF_SLATE);
  }
  return solid.triangleCount - startTriangles;
}
