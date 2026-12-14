import type { Vec2 } from "@/types/world";
import type { GeometrySink } from "../render/merge";
import { colorRGB, pushTri } from "../render/merge";
import { ROOF_SLATE } from "../materials/palette";
import { ensureCCW } from "./geo";

/**
 * Measured Saint Paul Memorial Episcopal Church massing override
 * (lane R3SAINTPAULMASSING1).
 *
 * Evidence chain:
 * - measured: OSM footprint w264230381 remains the lower-envelope owner. The
 *   emission-time correction affects only this building's false uniform-height
 *   cross-gable body and completely missing tower/steeple; the input world
 *   record, collision footprint, neighboring buildings, vegetation, terrain,
 *   paths, and walking routes are unchanged.
 * - measured: USDA NAIP tile m_3807860_se_17_060_20231023 (2023-10-23, 0.6 m,
 *   public domain) shows a cross-shaped intersecting gable roofscape with one
 *   compact light tower patch at the northwest end, not a uniform body with no
 *   steeple. The overlay is preserved at
 *   .artifacts/orchestrate/uva/r3nexttier0/naip/saint-paul-overlay.png and
 *   saint-paul-tower-bbox.png. The packed gabled straight-skeleton roof family
 *   is therefore plausible for the body and is preserved.
 * - measured: USGS VA_Central_D24 MSHR-minus-OPR-DEM nDSM (2025-03-04..2025-05-11,
 *   EPSG:6346/EPSG:5703) was spatially sampled on the exact 1 m grid inside the
 *   0.8 m-eroded footprint by
 *   .artifacts/orchestrate/uva/r3saintpaulmassing1/derive-saint-paul-massing.py.
 *   Excluding a generous 5 m half-width tower-support region, the
 *   terrain-corrected body surface population is q10/q50/q80/q98/max =
 *   8.478/10.168/11.368/12.978/13.018 m, with the >=13 m cells forming two
 *   coherent ridge-line runs on the nave and southeast arm. The tower-region
 *   population is compact and contiguous: 44 cells >=15 m in one component,
 *   max surface 26.548 m at local [157.211,-85.809], with a quantized radial
 *   shell structure (center 26.5, middle ring 21-23.8, outer shoulder ring
 *   14.96-16.44) that is positive evidence of a steep pointed spire surface
 *   rather than a flat-topped shaft (which would read as a uniform plateau).
 * - derived: the median OSM-perimeter bare-earth raster elevation 170.932 m is
 *   the vertical reference analogous to the runtime median-perimeter terrain
 *   pad (perimeter ground q10/q90 spread 2.30 m makes raw height-above-ground
 *   unsuitable as a direct massing datum). Every local massing datum below is
 *   an absolute surface elevation minus that perimeter ground median.
 * - derived: the body wallplate datum 8.978 m is the measured ridge peak
 *   13.018 m divided by the runtime gable pitch invariant (1 + 0.45), so the
 *   preserved straight-skeleton cross-gable emits its ridge exactly at the
 *   measured terrain-corrected ridge peak. The nDSM lower-slope population
 *   (body q10 8.478 m) independently corroborates an eave below 9 m. The eave
 *   split itself cannot be raster-measured because the wall top is not a
 *   separate surface in the nDSM.
 * - derived: the tower springing datum 16.320 m is the median of the
 *   sub-18 m tower-shoulder surface population (17 cells, 14.96-16.44 m). The
 *   spire apex datum 26.548 m is the measured maximum tower-component surface
 *   cell. The tower ring below is the minimum-area rotated rectangle of the
 *   contiguous >=15 m component cell centers intersected with the exact OSM
 *   outer footprint; the derivation artifact records the rectangle already lay
 *   wholly inside the footprint (42.0 m² of 42.0 m²) while covering only 1 of
 *   1,201 lower-body samples. Its long axis is near-parallel to the adjacent
 *   OSM footprint edge frame; it is derivation output, not hand-drawn.
 * - inferred: the real steeple surface is not an exact plane pyramid (the
 *   measured shells show a shoulder/curvature break between 16.4 m and 21 m).
 *   The single pyramid cap is the contract-limited conservative simple mass
 *   for the pointed spire family; no claim is made that every membrane is
 *   planar. The 0-9 m low body band (~26% of samples) includes lower
 *   aisle/porch sub-roofs that the single cross-gable skeleton family cannot
 *   represent within the three-piece contract.
 * - unknown: no LAZ plane extraction, semantic membrane classification,
 *   belfry/opening census, or ornament census is claimed. No spire pinnacles,
 *   clocks, louvers, crosses, parapet finials, mechanical boxes, vents, or
 *   facade redesign are represented.
 */
export const SAINT_PAUL_BUILDING_ID = "w264230381";

export const SAINT_PAUL_MASSING_EVIDENCE = Object.freeze({
  footprint: {
    label: "measured",
    source: "OSM way w264230381 baked in public/data/world.json; outer footprint remains the lower-envelope owner",
  },
  naip: {
    label: "measured",
    source: "USDA NAIP m_3807860_se_17_060_20231023, acquisition 2023-10-23, 0.6 m/pixel, public domain",
    artifact: ".artifacts/orchestrate/uva/r3nexttier0/naip/saint-paul-overlay.png",
  },
  ndsm: {
    label: "measured",
    source: "USGS VA_Central_D24 contractor maximum surface height raster minus aggregated OPR bare-earth DEM",
    acquisitionStart: "2025-03-04",
    acquisitionEnd: "2025-05-11",
    horizontalCrs: "EPSG:6346",
    verticalCrs: "EPSG:5703",
    cellSizeMeters: 1,
    bodySampleCount: 1201,
    towerComponent15mCellCount: 44,
    towerComponent18mCellCount: 27,
  },
  derivation: {
    label: "derived",
    artifact: ".artifacts/orchestrate/uva/r3saintpaulmassing1/derive-output.json",
    script: ".artifacts/orchestrate/uva/r3saintpaulmassing1/derive-saint-paul-massing.py",
    method: "terrain-corrected absolute surface populations vs median OSM-perimeter bare-earth reference; body ridge anchored at measured coherent ridge-line maximum with wallplate derived through the runtime gable pitch invariant; tower ring is the minimum-area rotated rectangle of contiguous >=15m nDSM cell centers clipped to the exact OSM footprint; springing datum is the median of the sub-18m tower-shoulder population; apex is the measured maximum surface cell",
  },
  simplification: {
    label: "inferred",
    disclosure: "single plane pyramid cap conservatively approximates a non-planar spire surface with a measured shoulder break; lower aisle/porch sub-roofs in the 0-9m band are not separately represented within the three-piece contract",
  },
  residualDetail: {
    label: "unknown",
    disclosure: "belfry openings, pinnacles, crosses, clocks, louvers, exact spire membrane curvature, and parapet ornament are unknown and are not represented as geometry",
  },
  laz: {
    label: "unknown",
    source: "not freshly acquired within the lane; no LAZ plane claim is made",
  },
} as const);

/** Derived body wallplate datum in the same local massing height reference
 * frame used by resolveBuildingHeight. The preserved straight-skeleton gable
 * rise invariant (wallHeight * 0.45 binding in this regime) makes the emitted
 * cross-gable ridge exactly the measured 13.018 m terrain-corrected peak. */
export const SAINT_PAUL_WALLPLATE_HEIGHT_METERS = 8.978;
/** Measured terrain-corrected body ridge peak the emitted gable must match. */
export const SAINT_PAUL_MEASURED_RIDGE_PEAK_METERS = 13.018;
/** Derived tower springing datum: median of the sub-18m tower-shoulder
 * surface population. */
export const SAINT_PAUL_TOWER_SPRINGING_HEIGHT_METERS = 16.32;
/** Measured spire apex datum: maximum tower-component surface cell. */
export const SAINT_PAUL_SPIRE_APEX_HEIGHT_METERS = 26.548;
/** Measured spire apex horizontal position: maximum surface cell center. */
export const SAINT_PAUL_SPIRE_APEX_LOCAL: Vec2 = Object.freeze([157.211, -85.809] as const) as unknown as Vec2;

/** Footprint-clipped derivative of the contiguous >=15 m high-component
 * minimum-area rotated rectangle. Coordinates are UVA local x/z meters,
 * serialized to sub-mm in the derivation artifact. The derivation records the
 * unclipped rectangle already wholly inside the OSM outer footprint. */
export const SAINT_PAUL_TOWER_RING: readonly Vec2[] = Object.freeze([
  Object.freeze([153.37451, -84.307231] as const),
  Object.freeze([156.319728, -89.844957] as const),
  Object.freeze([162.228365, -86.676204] as const),
  Object.freeze([159.283145, -81.13848] as const),
]) as readonly Vec2[];

export function isSaintPaulMassingBuilding(buildingId: string): boolean {
  return buildingId === SAINT_PAUL_BUILDING_ID;
}

export function saintPaulTowerLocalRing(): Vec2[] {
  return ensureCCW(SAINT_PAUL_TOWER_RING) as Vec2[];
}

export type SaintPaulEncodedWallEmitter = (ring: readonly Vec2[], y0: number, y1: number) => void;

/**
 * Emits exactly one bounded compact tower/steeple mass — shaft walls from the
 * derived wallplate datum to the derived springing datum plus one plane
 * pyramid cap converging to the measured apex — into the existing solid chunk
 * sink. The wall emitter is supplied by buildings.ts so vertical tower walls
 * reuse the ordinary encoded-facade/chunk path with procedural opening cells
 * suppressed. The false continuous uniform-height body is corrected by the
 * wallplate override in buildings.ts; the cross-gable skeleton family itself
 * is preserved. No mesh, material, texture, program, light, network resource,
 * or draw call is introduced.
 */
export function pushSaintPaulMeasuredMassing(
  solid: GeometrySink,
  wallplateHeightMeters: number,
  pushEncodedWall: SaintPaulEncodedWallEmitter,
): number {
  const startTriangles = solid.triangleCount;
  const ring = saintPaulTowerLocalRing();
  if (!(SAINT_PAUL_TOWER_SPRINGING_HEIGHT_METERS > wallplateHeightMeters + 0.05)) {
    throw new Error("Saint Paul tower springing does not rise above the derived wallplate");
  }
  if (!(SAINT_PAUL_SPIRE_APEX_HEIGHT_METERS > SAINT_PAUL_TOWER_SPRINGING_HEIGHT_METERS + 0.05)) {
    throw new Error("Saint Paul spire apex does not rise above the derived springing");
  }
  pushEncodedWall(ring, wallplateHeightMeters, SAINT_PAUL_TOWER_SPRINGING_HEIGHT_METERS);
  const baseY = SAINT_PAUL_TOWER_SPRINGING_HEIGHT_METERS;
  const apexY = SAINT_PAUL_SPIRE_APEX_HEIGHT_METERS;
  const [apexX, apexZ] = SAINT_PAUL_SPIRE_APEX_LOCAL;
  const [r, g, b] = colorRGB(ROOF_SLATE);
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index]!;
    const c = ring[(index + 1) % ring.length]!;
    // cross((c-a),(apex-a)) with u=(ux,0,uz), v=(vx,vy,vz)
    const ux = c[0] - a[0];
    const uz = c[1] - a[1];
    const vx = apexX - a[0];
    const vy = apexY - baseY;
    const vz = apexZ - a[1];
    let nx = -uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy;
    const length = Math.hypot(nx, ny, nz) || 1;
    nx /= length;
    ny /= length;
    nz /= length;
    if (ny < 0) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    pushTri(solid, a[0], baseY, a[1], c[0], baseY, c[1], apexX, apexY, apexZ, nx, ny, nz, r, g, b);
  }
  return solid.triangleCount - startTriangles;
}
