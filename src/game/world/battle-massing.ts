import type { Vec2 } from "@/types/world";
import type { GeometrySink } from "../render/merge";
import { ROOF_SLATE } from "../materials/palette";
import { pushPolygonCap } from "./extrude";
import { ensureCCW } from "./geo";

/**
 * Measured Battle Building massing override (lane R3BATTLEMASSING1).
 *
 * Evidence chain:
 * - measured: OSM footprint w254297278 remains the sole lower-envelope owner.
 *   The building is a 3,065.8 m² simple shell with 13 footprint vertices, no
 *   holes, no nested building-part relation, packed height 22.2 m, flat roof,
 *   six levels, and exact pre-lane isolated emission cost 672 triangles. The
 *   emission-time correction affects only this building's false uniform height
 *   datum; input world records, collision, neighbors, vegetation, terrain,
 *   paths, lighting, seasons, camera, and walking routes are unchanged.
 * - measured: USDA NAIP tile m_3807861_sw_17_060_20231023_20240103
 *   (2023-10-23, 0.6 m, public domain) shows the large pale flat roof complex
 *   registering inside the preserved footprint. Overlay:
 *   .artifacts/orchestrate/uva/r3nexttier2a0/naip/battle-building-east-overlay.png.
 * - measured: USGS VA_Central_D24 MSHR-minus-OPR-DEM nDSM plus retained
 *   absolute MSHR surface and OPR bare-earth rasters (2025-03-04..2025-05-11,
 *   EPSG:6346/EPSG:5703) were sampled on the exact 1 m grid inside the
 *   0.8 m-eroded footprint: 2,868 valid samples. Raw height-above-ground
 *   q10/q50/q80/q98 are 8.365/30.401/31.534/32.548 m, and 2,469 samples are at
 *   least 20 m. The audit's >=20 m population is one 2,468-cell contiguous
 *   component. Artifact: r3nexttier2a0/candidate-spatial-components.json.
 * - derived: raw nDSM is not copied as wall height. The derivation artifact
 *   .artifacts/orchestrate/uva/r3battlemassing1/battle-massing-derivation.json
 *   retains absolute surface and bare-earth elevations, uses the median
 *   OSM-perimeter bare-earth elevation 154.365906 m as the raster counterpart
 *   of the runtime median-perimeter terrain pad, and subtracts it from median
 *   absolute component surfaces. The constant vertical datum shift cancels in
 *   that subtraction. Resulting local massing datums are 6.889 m (exposed low
 *   minority plane), 26.314 m (eastern/southern middle roof plane), and
 *   32.024 m (dominant central/west high roof plane).
 * - derived: terrain-corrected absolute surfaces separate three coherent
 *   populations. The low <170 m surface population is exactly 398 cells in two
 *   contiguous components (347 eastern/perimeter cells plus 51 west-appendage
 *   cells) with median absolute surfaces 161.070/161.290 m. The dominant
 *   middle-roof component is 942 cells at median 180.680 m; the dominant high
 *   central component is 1,438 cells at median 186.390 m. The high component
 *   is the large majority mass, but the measured eastern/southern middle plane
 *   is not uniformly raised to the high datum.
 * - derived: each serialized ring is the exterior of the union of exact 1 m
 *   raster-cell squares for its selected contiguous absolute-surface component,
 *   intersected with the exact OSM footprint and simplified at a disclosed 1 m
 *   tolerance. This is a documented evidence-mask derivation rather than
 *   hand-drawn geometry. Component coverage after simplification is 97.665%
 *   for the middle roof and 99.235% for the high roof. Their mutual overlap is
 *   12.108 m² of raster-cell exterior/simplification residual hidden inside
 *   the taller adjacent mass.
 * - inferred: the base cap plus exactly two bounded upper shells are the three
 *   contract-limited massing pieces. Low areas not covered by either upper
 *   shell remain exposed at the lower datum; this includes the west appendage
 *   and narrow perimeter/low strips. Small west-edge mid-height samples are
 *   boundary/wall residuals rather than a separate represented roof plane.
 *   Exact membrane edge thickness, parapet construction, and shallow
 *   transitions are not claimed.
 * - unknown: the 39 cells at or above 188 m absolute surface, isolated
 *   mid/high fragments, and peaks to 189.750 m are parapet/equipment/wall-
 *   boundary/raster-maxima/unknown residuals and are not represented. No LAZ
 *   plane extraction, semantic membrane classification, mechanical-equipment
 *   census, railing census, signage census, or upper-floor opening census is
 *   claimed. No mechanical boxes, vents, railings, signage, hotel ornament, or
 *   facade redesign are represented.
 */
export const BATTLE_BUILDING_ID = "w254297278";

export const BATTLE_MASSING_EVIDENCE = Object.freeze({
  footprint: {
    label: "measured",
    source: "OSM way w254297278 baked in public/data/world.json; outer footprint remains the sole lower-envelope owner",
  },
  naip: {
    label: "measured",
    source: "USDA NAIP m_3807861_sw_17_060_20231023_20240103, acquisition 2023-10-23, 0.6 m/pixel, public domain",
    artifact: ".artifacts/orchestrate/uva/r3nexttier2a0/naip/battle-building-east-overlay.png",
  },
  ndsm: {
    label: "measured",
    source: "USGS VA_Central_D24 contractor maximum surface height raster minus aggregated OPR bare-earth DEM, with retained absolute MSHR surface and OPR ground rasters",
    acquisitionStart: "2025-03-04",
    acquisitionEnd: "2025-05-11",
    horizontalCrs: "EPSG:6346",
    verticalCrs: "EPSG:5703",
    cellSizeMeters: 1,
    sampleCount: 2868,
    heightAboveGroundQuantilesMeters: Object.freeze({ q10: 8.365, q50: 30.401, q80: 31.534, q98: 32.548 }),
    highCellsAtLeast20Meters: 2469,
    componentArtifact: ".artifacts/orchestrate/uva/r3nexttier2a0/candidate-spatial-components.json",
  },
  derivation: {
    label: "derived",
    artifact: ".artifacts/orchestrate/uva/r3battlemassing1/battle-massing-derivation.json",
    script: ".artifacts/orchestrate/uva/r3battlemassing1/derive-battle-massing.py",
    method: "terrain-corrected absolute surface populations; exact 1m raster-cell unions of selected contiguous components clipped to the OSM footprint and simplified at disclosed 1m tolerance; datums are spatial population medians minus median perimeter ground",
  },
  simplification: {
    label: "inferred",
    disclosure: "three bounded horizontal flat planes approximate connected raster components; the low minority zone is represented by exposed base-cap areas rather than extra pieces, and membrane/parapet thickness is not represented",
  },
  residualPeaks: {
    label: "unknown",
    disclosure: "39 cells at or above 188m absolute surface, isolated mid/high fragments, west-edge mid-height boundary samples, and peaks to 189.750m are unknown/equipment/parapet/wall-boundary residuals and are not represented as geometry",
  },
  laz: {
    label: "unknown",
    source: "not freshly acquired within the lane; no LAZ plane claim is made",
  },
} as const);

/** Derived exposed low-minority roof datum in the same local massing-height
 * reference frame used by resolveBuildingHeight after terrain-pad translation. */
export const BATTLE_LOWER_ENVELOPE_HEIGHT_METERS = 6.889;
/** Derived eastern/southern middle flat-roof datum. */
export const BATTLE_MID_ROOF_HEIGHT_METERS = 26.314;
/** Derived dominant central/west high flat-roof datum. */
export const BATTLE_HIGH_ROOF_HEIGHT_METERS = 32.024;

export type BattleEvidenceLabel = "measured" | "derived" | "inferred" | "unknown";

export interface BattleMassingShell {
  readonly id: string;
  readonly evidenceLabel: BattleEvidenceLabel;
  readonly topHeightMeters: number;
  readonly ring: readonly Vec2[];
  readonly derivation: string;
  readonly residualDisclosure: string;
}

/** Exactly two bounded upper massing shells; with the lower envelope cap this
 * is three evidence-derived massing pieces, below the five-piece ceiling. Both
 * shells rise from the lower-envelope datum so neither depends on another
 * emitted roof cap for support. */
export const BATTLE_UPPER_MASSING_SHELLS: readonly BattleMassingShell[] = Object.freeze([
  {
    id: "mid-east-south-roof-plane",
    evidenceLabel: "derived",
    topHeightMeters: BATTLE_MID_ROOF_HEIGHT_METERS,
    ring: Object.freeze([
      Object.freeze([536.908047, 301.107728] as const),
      Object.freeze([513.087056, 295.448175] as const),
      Object.freeze([515.271532, 288.483693] as const),
      Object.freeze([559.894207, 300.724299] as const),
      Object.freeze([548.756868, 343.557437] as const),
      Object.freeze([537.856022, 340.253401] as const),
      Object.freeze([542.305525, 323.321408] as const),
      Object.freeze([532.377905, 321.046776] as const),
    ]) as readonly Vec2[],
    derivation: "942-cell dominant contiguous 175-184m absolute-surface component; exact raster-cell union clipped to the OSM footprint and simplified at 1m; datum median absolute surface 180.679993m minus median perimeter ground 154.365906m",
    residualDisclosure: "36 mid-band cells outside the dominant contiguous component, mostly west-edge boundary/wall residuals, are not separate geometry; the simplified exterior covers 97.665% of component samples",
  },
  {
    id: "high-central-roof-plane",
    evidenceLabel: "derived",
    topHeightMeters: BATTLE_HIGH_ROOF_HEIGHT_METERS,
    ring: Object.freeze([
      Object.freeze([499.038216, 335.191418] as const),
      Object.freeze([498.091886, 333.157669] as const),
      Object.freeze([500.22248, 328.201893] as const),
      Object.freeze([498.226205, 328.147917] as const),
      Object.freeze([498.333758, 324.136507] as const),
      Object.freeze([501.435672, 320.208067] as const),
      Object.freeze([501.543173, 316.198662] as const),
      Object.freeze([505.723859, 309.290159] as const),
      Object.freeze([509.013916, 298.345264] as const),
      Object.freeze([512.008339, 298.426234] as const),
      Object.freeze([513.08711, 295.44617] as const),
      Object.freeze([517.081672, 295.554186] as const),
      Object.freeze([536.910097, 301.105777] as const),
      Object.freeze([532.379955, 321.044825] as const),
      Object.freeze([539.340041, 322.236126] as const),
      Object.freeze([542.280641, 324.323813] as const),
      Object.freeze([539.07119, 332.26164] as const),
      Object.freeze([538.936792, 337.273395] as const),
      Object.freeze([533.919233, 338.140782] as const),
      Object.freeze([532.732946, 345.130246] as const),
    ]) as readonly Vec2[],
    derivation: "1438-cell dominant contiguous 184-188m absolute-surface component; exact raster-cell union clipped to the OSM footprint and simplified at 1m; datum median absolute surface 186.389999m minus median perimeter ground 154.365906m",
    residualDisclosure: "14 high-band cells in a small eastern fragment and 39 residual >=188m peak cells are unknown/equipment/parapet-scale residuals and are not represented; the simplified exterior covers 99.235% of component samples",
  },
]);

export function isBattleMassingBuilding(buildingId: string): boolean {
  return buildingId === BATTLE_BUILDING_ID;
}

export function battleShellLocalRing(shell: BattleMassingShell): Vec2[] {
  return ensureCCW(shell.ring) as Vec2[];
}

export type BattleEncodedWallEmitter = (ring: readonly Vec2[], y0: number, y1: number) => void;

/**
 * Emits the measured low roofplane and exactly two bounded upper flat masses
 * into the existing solid chunk sink. The wall emitter is supplied by
 * buildings.ts so vertical shell walls reuse the ordinary encoded-facade/chunk
 * path with procedural opening cells suppressed. No mesh, material, texture,
 * program, light, network resource, or draw call is introduced.
 */
export function pushBattleMeasuredMassing(
  solid: GeometrySink,
  lowerEnvelopeRing: readonly Vec2[],
  pushEncodedWall: BattleEncodedWallEmitter,
): number {
  const startTriangles = solid.triangleCount;
  const lowerRing = ensureCCW(lowerEnvelopeRing) as Vec2[];
  pushPolygonCap(solid, lowerRing, undefined, BATTLE_LOWER_ENVELOPE_HEIGHT_METERS, ROOF_SLATE);
  for (const shell of BATTLE_UPPER_MASSING_SHELLS) {
    const ring = battleShellLocalRing(shell);
    if (!(shell.topHeightMeters > BATTLE_LOWER_ENVELOPE_HEIGHT_METERS + 0.05)) {
      throw new Error(`Battle massing shell ${shell.id} does not rise above the base plane`);
    }
    pushEncodedWall(ring, BATTLE_LOWER_ENVELOPE_HEIGHT_METERS, shell.topHeightMeters);
    pushPolygonCap(solid, ring, undefined, shell.topHeightMeters, ROOF_SLATE);
  }
  return solid.triangleCount - startTriangles;
}
