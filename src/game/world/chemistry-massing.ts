import type { Vec2 } from "@/types/world";
import type { GeometrySink } from "../render/merge";
import { ROOF_SLATE } from "../materials/palette";
import { pushPolygonCap } from "./extrude";
import { ensureCCW } from "./geo";

/**
 * Measured Chemistry Building massing override (lane R3ENGCHEMMASSING1).
 *
 * Evidence chain:
 * - measured: OSM footprint w44528749 remains the lower-envelope owner.
 * - measured: USDA NAIP tile m_3807860_se_17_060_20231023 (2023-10-23, 0.6 m,
 *   public domain) shows flat/terraced roof planes rather than the baked continuous hip.
 * - measured: USGS VA_Central_D24 MSHR-minus-OPR-DEM nDSM (2025-03-04..2025-05-11,
 *   EPSG:6346/EPSG:5703) was spatially sampled on the 1 m grid inside the eroded
 *   footprint. The audit artifact reproduces q10/q50/q80/q98 =
 *   11.572/19.199/22.574/27.853 m. The lane artifact
 *   .artifacts/orchestrate/uva/r3engchemmassing1/ndsm-spatial-partition.json
 *   records the spatial bins and shell-region statistics used here.
 * - derived: the u/v plan frame below is the deterministic PCA long-axis frame of
 *   the OSM footprint vertices. u increases along the long building chain toward
 *   the southern wing; v is the perpendicular axis. It is used only to express
 *   rectilinear evidence partitions, not to alter the OSM outer envelope.
 * - derived: shell heights are nDSM plane modes/medians in the spatially bounded
 *   regions listed on each shell. They are heights above the same local ground
 *   reference frame used by ordinary building massing.
 * - inferred: exact roof-plane edges are approximated by conservative rectilinear/
 *   stepped polygons inset inside the OSM footprint because 1 m nDSM is not a
 *   semantic roofplate classifier. Disclosed residual: the southern L shell mixes
 *   measured 18.1 m and 21.5 m plane families and uses its measured-region median
 *   19.9 m rather than inventing an extra shell beyond the four-shell contract.
 * - unknown: no fresh LAZ plane extraction was available inside this lane; LAZ is
 *   therefore not claimed as evidence. Interior parapet thickness, exact membrane
 *   color, rooftop equipment census, and upper-floor window census are unknown and
 *   are intentionally not represented.
 */
export const CHEMISTRY_BUILDING_ID = "w44528749";

export const CHEMISTRY_MASSING_EVIDENCE = Object.freeze({
  footprint: {
    label: "measured",
    source: "OSM way w44528749 baked in public/data/world.json; outer footprint remains the lower-envelope owner",
  },
  naip: {
    label: "measured",
    source: "USDA NAIP m_3807860_se_17_060_20231023, acquisition 2023-10-23, 0.6 m/pixel, public domain",
    artifact: ".artifacts/orchestrate/uva/r3fidelitygap0/naip/chemistry-overlay.png",
  },
  ndsm: {
    label: "measured",
    source: "USGS VA_Central_D24 contractor maximum surface height raster minus aggregated OPR bare-earth DEM",
    acquisitionStart: "2025-03-04",
    acquisitionEnd: "2025-05-11",
    horizontalCrs: "EPSG:6346",
    verticalCrs: "EPSG:5703",
    cellSizeMeters: 1,
    footprintQuantilesMeters: Object.freeze({ q10: 11.572, q50: 19.199, q80: 22.574, q98: 27.853 }),
    spatialArtifact: ".artifacts/orchestrate/uva/r3engchemmassing1/ndsm-spatial-partition.json",
  },
  laz: {
    label: "unknown",
    source: "not freshly acquired within the lane; no LAZ plane claim is made",
  },
  frame: {
    label: "derived",
    derivation: "PCA major-axis rotation of the deterministic OSM footprint vertex coordinates",
  },
  simplification: {
    label: "inferred",
    disclosure: "conservative rectilinear/stepped roof-volume bounds approximate irregular measured planes inside the outer footprint",
  },
} as const);

/** Derived plan-frame constants. x/z are UVA local meters; u/v are meters in the
 * deterministic PCA frame described above. The inverse transform is
 * x = cx + u*axisX - v*axisZ; z = cz + u*axisZ + v*axisX. */
export const CHEMISTRY_PCA_FRAME = Object.freeze({
  centerX: -737.64,
  centerZ: 258.66545454545457,
  axisX: -0.2680342690597128,
  axisZ: 0.9634093785144638,
} as const);

export type ChemistryEvidenceLabel = "measured" | "derived" | "inferred" | "unknown";

export interface ChemistryMassingShell {
  readonly id: string;
  readonly evidenceLabel: ChemistryEvidenceLabel;
  /** Height above the same local massing datum as resolveBuildingHeight. */
  readonly topHeightMeters: number;
  /** Shell whose flat cap supports this upper volume, or null for the lower envelope. */
  readonly supportShellId: string | null;
  /** Rectilinear/stepped evidence partition in the derived u/v frame. */
  readonly uvRing: readonly (readonly [number, number])[];
  readonly derivation: string;
  readonly residualDisclosure: string;
}

/**
 * Exactly four upper measured massing shells. None is a rooftop vent, pipe,
 * mechanical box, stair tower, or decorative object; each is a building-scale
 * roof/upper-volume plane supported by spatially contiguous nDSM evidence and
 * the NAIP roof plan.
 */
export const CHEMISTRY_UPPER_MASSING_SHELLS: readonly ChemistryMassingShell[] = Object.freeze([
  {
    id: "north-central-lower-terrace",
    evidenceLabel: "measured",
    topHeightMeters: 20.3,
    supportShellId: null,
    uvRing: Object.freeze([
      Object.freeze([-28, -16] as const),
      Object.freeze([20, -16] as const),
      Object.freeze([20, 16] as const),
      Object.freeze([-28, 16] as const),
    ]),
    derivation: "0.2 m nDSM histogram mode 20.3 m across the broad northern/main roof edge zones; u -28..20 and v +/-16 are the conservative inset of the contiguous plane support",
    residualDisclosure: "the nested 24.2 m and 28.3 m upper planes occupy the middle of this shell; perimeter transition cells below 20.3 m are approximated by the vertical terrace wall",
  },
  {
    id: "central-upper-terrace",
    evidenceLabel: "measured",
    topHeightMeters: 24.2,
    supportShellId: "north-central-lower-terrace",
    uvRing: Object.freeze([
      Object.freeze([0, -11] as const),
      Object.freeze([-25, -11] as const),
      Object.freeze([-25, 7] as const),
      Object.freeze([0, 7] as const),
      Object.freeze([0, 16] as const),
      Object.freeze([20, 16] as const),
      Object.freeze([20, -5] as const),
      Object.freeze([0, -5] as const),
    ]),
    derivation: "nDSM plane cluster centered at 24.14-24.24 m; stepped u/v boundary follows the observed southward/eastward shift of the contiguous 24 m support",
    residualDisclosure: "transition-edge cells and the higher central penthouse are included in region statistics but represented by their own nested shell where appropriate",
  },
  {
    id: "central-high-penthouse-volume",
    evidenceLabel: "measured",
    topHeightMeters: 28.3,
    supportShellId: "central-upper-terrace",
    uvRing: Object.freeze([
      Object.freeze([-23, -4] as const),
      Object.freeze([-2, -4] as const),
      Object.freeze([-2, 3] as const),
      Object.freeze([-23, 3] as const),
    ]),
    derivation: "contiguous nDSM core bounded by u -23..-2 and v -4..3 has median 28.31 m; overall-footprint q98 is 27.853 m and maximum is 29.655 m",
    residualDisclosure: "edge cells step down over roughly one raster cell; the conservative rectangle omits the outermost transition band",
  },
  {
    id: "southern-wing-terrace",
    evidenceLabel: "derived",
    topHeightMeters: 19.9,
    supportShellId: null,
    uvRing: Object.freeze([
      Object.freeze([65, -22] as const),
      Object.freeze([36, -22] as const),
      Object.freeze([36, -8] as const),
      Object.freeze([66, -8] as const),
      Object.freeze([66, 8] as const),
      Object.freeze([76, 8] as const),
      Object.freeze([76, -9] as const),
      Object.freeze([65, -9] as const),
    ]),
    derivation: "median 19.867 m over the contiguous southern narrow-leg/crosswing support; NAIP shows the corresponding southern flat-roof wing rather than pitched slate",
    residualDisclosure: "this single contract-limited shell reconciles measured 18.1 m and 21.5 m plane families; worst horizontal-plane height residual is about +/-1.8 m and is deliberately disclosed",
  },
]);

export function isChemistryMassingBuilding(buildingId: string): boolean {
  return buildingId === CHEMISTRY_BUILDING_ID;
}

export function chemistryUvToLocal(u: number, v: number): Vec2 {
  return [
    CHEMISTRY_PCA_FRAME.centerX + u * CHEMISTRY_PCA_FRAME.axisX - v * CHEMISTRY_PCA_FRAME.axisZ,
    CHEMISTRY_PCA_FRAME.centerZ + u * CHEMISTRY_PCA_FRAME.axisZ + v * CHEMISTRY_PCA_FRAME.axisX,
  ];
}

export function chemistryShellLocalRing(shell: ChemistryMassingShell): Vec2[] {
  return ensureCCW(shell.uvRing.map(([u, v]) => chemistryUvToLocal(u, v))) as Vec2[];
}

export type ChemistryEncodedWallEmitter = (ring: readonly Vec2[], y0: number, y1: number) => void;

/**
 * Emits only measured upper building volumes into the existing solid chunk sink.
 * The wall emitter is supplied by buildings.ts so these shells reuse the exact
 * ordinary encoded-facade/chunk-welding path with procedural opening cells
 * suppressed; no additional mesh, material, texture, program, or draw call is
 * introduced. Flat caps use the existing solid-sink polygon path and palette.
 */
export function pushChemistryUpperMassing(
  solid: GeometrySink,
  lowerEnvelopeHeightMeters: number,
  pushEncodedWall: ChemistryEncodedWallEmitter,
): number {
  const startTriangles = solid.triangleCount;
  const heightById = new Map<string, number>();
  for (const shell of CHEMISTRY_UPPER_MASSING_SHELLS) {
    const ring = chemistryShellLocalRing(shell);
    const baseY = shell.supportShellId === null
      ? lowerEnvelopeHeightMeters
      : heightById.get(shell.supportShellId);
    if (baseY === undefined) throw new Error(`Chemistry massing shell ${shell.id} references an unknown support shell`);
    if (!(shell.topHeightMeters > baseY + 0.05)) throw new Error(`Chemistry massing shell ${shell.id} does not rise above its support plane`);
    pushEncodedWall(ring, baseY, shell.topHeightMeters);
    pushPolygonCap(solid, ring, undefined, shell.topHeightMeters, ROOF_SLATE);
    heightById.set(shell.id, shell.topHeightMeters);
  }
  return solid.triangleCount - startTriangles;
}
