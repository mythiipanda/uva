import type { Vec2 } from "@/types/world";
import type { GeometrySink } from "../render/merge";
import { ROOF_SLATE } from "../materials/palette";
import { pushPolygonCap } from "./extrude";
import { ensureCCW } from "./geo";

/**
 * Measured Wilsdorf Hall massing override (lane R3WILSDORFMASSING1).
 *
 * Evidence chain:
 * - measured: OSM footprint w44528451 remains the lower-envelope owner. The
 *   emission-time reclassification affects only this building's false continuous
 *   hip; the input world record, collision footprint, neighboring buildings,
 *   vegetation, terrain, paths, and walking routes are unchanged.
 * - measured: USDA NAIP tile m_3807860_se_17_060_20231023 (2023-10-23, 0.6 m,
 *   public domain) shows a long narrow flat/low-slope roofscape rather than a
 *   continuous slate hip. The overlay is preserved at
 *   .artifacts/orchestrate/uva/r3nexttier0/naip/wilsdorf-overlay.png.
 * - measured: USGS VA_Central_D24 MSHR-minus-OPR-DEM nDSM (2025-03-04..2025-05-11,
 *   EPSG:6346/EPSG:5703) was sampled on the exact 1 m grid inside the 0.8 m-eroded
 *   footprint. The audit height-above-ground quantiles are q10/q50/q80/q98 =
 *   12.470/15.892/20.197/24.166 m, with dominant contiguous >=18 m and >=20 m
 *   components. Wilsdorf sits on steep long-axis terrain, so the lane derivation
 *   retains both surface and bare-earth elevations instead of treating raw
 *   height-above-ground location alone as roofplane plan evidence.
 * - derived: the median OSM-perimeter bare-earth raster elevation is the vertical
 *   reference analogous to the runtime median-perimeter terrain pad. Each local
 *   massing datum below is the median horizontal absolute surface elevation of a
 *   spatially bounded nDSM population minus that perimeter ground median. The
 *   resulting datums are 12.875 m (low east plane), 14.910 m (lower transition),
 *   16.775 m (middle roofscape), and 19.385 m (high central plane).
 * - derived: the two broad upper rings are deterministic PCA-frame halfplane
 *   intersections with the exact OSM footprint. The high ring is the core
 *   u -34..29 m / v -8.5..-2.5 m rectangle of the single contiguous 188.2-190 m
 *   surface component, likewise clipped to the exact OSM footprint. The serialized
 *   vertices below are derivation-output clip vertices, not hand-drawn rooflines.
 *   The derivation artifact records 100% core containment and 89.879% whole-family
 *   containment for the high shell.
 * - inferred: the lateral nDSM surface profile is not categorical like Graduate's
 *   empty-band tower/podium split. These three nested flat upper planes are the
 *   contract-limited conservative planar approximation of broad coherent roof-height
 *   families and transition zones; they are not a claim that every membrane edge is
 *   exactly vertical or that the real roofscape has no shallow slope transitions.
 * - unknown: the 190-196 m isolated residual peaks are parapet/equipment/vegetation/
 *   unknown surface-raster maxima and are not represented. No LAZ plane extraction,
 *   semantic membrane classification, mechanical-equipment census, railing census,
 *   or upper-opening census is claimed. No mechanical boxes, vents, pipes, railings,
 *   signage, or facade redesign are represented.
 */
export const WILSDORF_BUILDING_ID = "w44528451";

export const WILSDORF_MASSING_EVIDENCE = Object.freeze({
  footprint: {
    label: "measured",
    source: "OSM way w44528451 baked in public/data/world.json; outer footprint remains the lower-envelope owner",
  },
  naip: {
    label: "measured",
    source: "USDA NAIP m_3807860_se_17_060_20231023, acquisition 2023-10-23, 0.6 m/pixel, public domain",
    artifact: ".artifacts/orchestrate/uva/r3nexttier0/naip/wilsdorf-overlay.png",
  },
  ndsm: {
    label: "measured",
    source: "USGS VA_Central_D24 contractor maximum surface height raster minus aggregated OPR bare-earth DEM",
    acquisitionStart: "2025-03-04",
    acquisitionEnd: "2025-05-11",
    horizontalCrs: "EPSG:6346",
    verticalCrs: "EPSG:5703",
    cellSizeMeters: 1,
    sampleCount: 1488,
    heightAboveGroundQuantilesMeters: Object.freeze({ q10: 12.47, q50: 15.892, q80: 20.197, q98: 24.166 }),
  },
  derivation: {
    label: "derived",
    artifact: ".artifacts/orchestrate/uva/r3wilsdorfmassing1/wilsdorf-massing-derivation.json",
    script: ".artifacts/orchestrate/uva/r3wilsdorfmassing1/derive-wilsdorf-massing.py",
    method: "terrain-corrected absolute surface populations; PCA-frame halfplanes and contiguous high-core rectangle clipped to the exact OSM footprint; datums are spatial population medians",
  },
  simplification: {
    label: "inferred",
    disclosure: "three nested flat upper planes conservatively approximate non-binary lateral transition/roofscape populations within the four-piece contract",
  },
  residualPeaks: {
    label: "unknown",
    disclosure: "190-196m isolated residual peaks are parapet/equipment/vegetation/unknown and are not represented as geometry",
  },
  laz: {
    label: "unknown",
    source: "not freshly acquired within the lane; no LAZ plane claim is made",
  },
} as const);

/** Derived lower broad roof datum in the same local massing-height reference
 * frame used by resolveBuildingHeight after the terrain-pad translation. */
export const WILSDORF_LOWER_ENVELOPE_HEIGHT_METERS = 12.875;
export const WILSDORF_LOWER_TRANSITION_HEIGHT_METERS = 14.91;
export const WILSDORF_MIDDLE_TERRACE_HEIGHT_METERS = 16.775;
export const WILSDORF_HIGH_CENTRAL_HEIGHT_METERS = 19.385;

export type WilsdorfEvidenceLabel = "measured" | "derived" | "inferred" | "unknown";

export interface WilsdorfMassingShell {
  readonly id: string;
  readonly evidenceLabel: WilsdorfEvidenceLabel;
  readonly topHeightMeters: number;
  readonly supportShellId: string | null;
  readonly ring: readonly Vec2[];
  readonly derivation: string;
  readonly residualDisclosure: string;
}

/** Exactly three bounded upper massing shells; with the lower envelope cap this
 * is the maximum four evidence-derived massing pieces allowed by the lane. */
export const WILSDORF_UPPER_MASSING_SHELLS: readonly WilsdorfMassingShell[] = Object.freeze([
  {
    id: "lower-transition-terrace",
    evidenceLabel: "derived",
    topHeightMeters: WILSDORF_LOWER_TRANSITION_HEIGHT_METERS,
    supportShellId: null,
    ring: Object.freeze([
      Object.freeze([-680.5, 208.9] as const),
      Object.freeze([-681.6, 211.7] as const),
      Object.freeze([-692, 236.3] as const),
      Object.freeze([-694.5, 242.2] as const),
      Object.freeze([-713.7, 288.6] as const),
      Object.freeze([-702.5, 293.2] as const),
      Object.freeze([-701, 290.1] as const),
      Object.freeze([-699.3, 290.7] as const),
      Object.freeze([-702.5, 298.4] as const),
      Object.freeze([-702.00042, 298.609501] as const),
      Object.freeze([-669.48727, 213.551929] as const),
    ]) as readonly Vec2[],
    derivation: "OSM footprint intersected with the derived PCA halfplane v<=1.5m; datum is median 184.465m absolute surface of the bounded 184-184.8m transition population minus median perimeter ground",
    residualDisclosure: "the lateral surface transition is continuous/non-binary in places; this first nested plane is a conservative contract-limited step rather than a claimed exact membrane edge",
  },
  {
    id: "middle-roofscape-terrace",
    evidenceLabel: "derived",
    topHeightMeters: WILSDORF_MIDDLE_TERRACE_HEIGHT_METERS,
    supportShellId: "lower-transition-terrace",
    ring: Object.freeze([
      Object.freeze([-680.5, 208.9] as const),
      Object.freeze([-681.6, 211.7] as const),
      Object.freeze([-692, 236.3] as const),
      Object.freeze([-694.5, 242.2] as const),
      Object.freeze([-713.7, 288.6] as const),
      Object.freeze([-702.5, 293.2] as const),
      Object.freeze([-701, 290.1] as const),
      Object.freeze([-700.902026, 290.134579] as const),
      Object.freeze([-671.330744, 212.77322] as const),
    ]) as readonly Vec2[],
    derivation: "OSM footprint intersected with the derived PCA halfplane v<=-0.5m; datum is median 186.330m absolute surface of the spatially coherent middle population minus median perimeter ground",
    residualDisclosure: "the 185.4-187.2m population includes shallow transition residuals of roughly +/-0.8m around the median plane",
  },
  {
    id: "high-central-roof-plane",
    evidenceLabel: "measured",
    topHeightMeters: WILSDORF_HIGH_CENTRAL_HEIGHT_METERS,
    supportShellId: "middle-roofscape-terrace",
    ring: Object.freeze([
      Object.freeze([-699.932892, 281.997814] as const),
      Object.freeze([-677.438581, 223.150503] as const),
      Object.freeze([-683.043087, 221.008188] as const),
      Object.freeze([-705.537398, 279.855498] as const),
    ]) as readonly Vec2[],
    derivation: "core u -34..29m, v -8.5..-2.5m rectangle of the single contiguous 188.2-190m absolute-surface component, clipped to the OSM footprint; datum median 188.940m minus median perimeter ground",
    residualDisclosure: "terrain correction extends this plane through the central body; raw height-above-ground >=20m cells concentrate northwest because ground falls there. 190-196m residual peaks are excluded as unknown/equipment-scale maxima",
  },
]);

export function isWilsdorfMassingBuilding(buildingId: string): boolean {
  return buildingId === WILSDORF_BUILDING_ID;
}

export function wilsdorfShellLocalRing(shell: WilsdorfMassingShell): Vec2[] {
  return ensureCCW(shell.ring) as Vec2[];
}

export type WilsdorfEncodedWallEmitter = (ring: readonly Vec2[], y0: number, y1: number) => void;

/**
 * Emits the measured lower roofplane and exactly three nested upper shells into
 * the existing solid chunk sink. The wall emitter is supplied by buildings.ts so
 * vertical upper walls reuse the ordinary encoded-facade/chunk path with
 * procedural opening cells suppressed. No mesh, material, texture, program,
 * light, network resource, or draw call is introduced.
 */
export function pushWilsdorfMeasuredMassing(
  solid: GeometrySink,
  lowerEnvelopeRing: readonly Vec2[],
  pushEncodedWall: WilsdorfEncodedWallEmitter,
): number {
  const startTriangles = solid.triangleCount;
  const lowerRing = ensureCCW(lowerEnvelopeRing) as Vec2[];
  pushPolygonCap(solid, lowerRing, undefined, WILSDORF_LOWER_ENVELOPE_HEIGHT_METERS, ROOF_SLATE);
  const heightById = new Map<string, number>();
  for (const shell of WILSDORF_UPPER_MASSING_SHELLS) {
    const ring = wilsdorfShellLocalRing(shell);
    const baseY = shell.supportShellId === null
      ? WILSDORF_LOWER_ENVELOPE_HEIGHT_METERS
      : heightById.get(shell.supportShellId);
    if (baseY === undefined) throw new Error(`Wilsdorf massing shell ${shell.id} references an unknown support shell`);
    if (!(shell.topHeightMeters > baseY + 0.05)) throw new Error(`Wilsdorf massing shell ${shell.id} does not rise above its support plane`);
    pushEncodedWall(ring, baseY, shell.topHeightMeters);
    pushPolygonCap(solid, ring, undefined, shell.topHeightMeters, ROOF_SLATE);
    heightById.set(shell.id, shell.topHeightMeters);
  }
  return solid.triangleCount - startTriangles;
}
