import type { Vec2 } from "@/types/world";
import type { GeometrySink } from "../render/merge";
import { ROOF_SLATE } from "../materials/palette";
import { pushPolygonCap } from "./extrude";
import { ensureCCW } from "./geo";
import { colorRGB, pushQuad, pushTri } from "../render/merge";

/**
 * Measured Clark Hall massing/roofscape override (lane R3CLARKMASSING1).
 *
 * Evidence chain:
 * - measured: OSM footprint w44528589 remains the lower-envelope owner.
 * - measured: USDA NAIP tile m_3807860_se_17_060_20231023 (2023-10-23, 0.6 m,
 *   public domain) shows several pitched/hipped roof masses rather than one
 *   uniform continuous hip. Neighboring small hip-roofed objects outside the
 *   red OSM outline are not part of this override.
 * - measured: USGS VA_Central_D24 MSHR-minus-OPR-DEM nDSM (2025-03-04..2025-05-11,
 *   EPSG:6346/EPSG:5703) was spatially sampled on the 1 m grid inside the eroded
 *   footprint. Footprint quantiles reproduce q10/q50/q80/q98 =
 *   12.199/16.650/18.840/21.006 m. The lane artifact
 *   .artifacts/orchestrate/uva/r3clarkmassing1/ndsm-spatial-partition.json
 *   records the spatial bins and shell-region statistics used here.
 * - derived: the u/v plan frame is the dominant orthogonal OSM/roof-edge frame
 *   (u along the long southeast transverse wings, v perpendicular toward the
 *   southwest). It is used only to express the measured spatial partition, not
 *   to alter the OSM outer envelope.
 * - derived: the 12.1 m lower roof/eave datum is the conservative lower plane
 *   supported by footprint q10 12.199 m and repeated 11.8-12.4 m perimeter/eave
 *   nDSM samples. The blank upper wall band is therefore evidence-bounded but
 *   its lack of windows is deliberate: upper-floor opening census is unknown.
 * - derived: hip peak heights use spatially coherent ridge maxima or dominant
 *   ridge modes, not whole-footprint scalar quantiles. The southern volume uses
 *   the dominant 21.1 m ridge family; sparse 22.9-24.6 m cells concentrated in
 *   small rooftop-object-like clusters are disclosed as unknown rooftop equipment
 *   and are not represented because equipment census is outside the contract.
 * - inferred: rectilinear evidence-partition boundaries are conservative
 *   simplifications of intersecting irregular roof planes in a merged OSM outer
 *   footprint. They abut in the u/v frame rather than claiming exact hidden
 *   valley geometry.
 * - unknown: no fresh LAZ plane extraction, facade-level upper-window census,
 *   exact valley/rafter geometry, rooftop equipment census, or membrane color
 *   measurement is claimed.
 */
export const CLARK_BUILDING_ID = "w44528589";

export const CLARK_MASSING_EVIDENCE = Object.freeze({
  footprint: {
    label: "measured",
    source: "OSM way w44528589 baked in public/data/world.json; outer footprint remains the lower-envelope owner",
  },
  naip: {
    label: "measured",
    source: "USDA NAIP m_3807860_se_17_060_20231023, acquisition 2023-10-23, 0.6 m/pixel, public domain",
    artifact: ".artifacts/orchestrate/uva/r3fidelitygap0/naip/clark-overlay.png",
  },
  ndsm: {
    label: "measured",
    source: "USGS VA_Central_D24 contractor maximum surface height raster minus aggregated OPR bare-earth DEM",
    acquisitionStart: "2025-03-04",
    acquisitionEnd: "2025-05-11",
    horizontalCrs: "EPSG:6346",
    verticalCrs: "EPSG:5703",
    cellSizeMeters: 1,
    footprintQuantilesMeters: Object.freeze({ q10: 12.199, q50: 16.650, q80: 18.840, q98: 21.006 }),
    spatialArtifact: ".artifacts/orchestrate/uva/r3clarkmassing1/ndsm-spatial-partition.json",
  },
  laz: {
    label: "unknown",
    source: "not freshly acquired within the lane; no LAZ plane claim is made",
  },
  frame: {
    label: "derived",
    derivation: "dominant orthogonal long-edge frame of the OSM footprint and NAIP roof edges; u axis angle 23.2 degrees in local x/z",
  },
  simplification: {
    label: "inferred",
    disclosure: "rectilinear u/v partition boundaries approximate intersecting measured hip planes inside the irregular outer footprint",
  },
} as const);

/** Derived plan-frame constants. x/z are UVA local meters; u/v are meters in
 * the dominant roof-edge frame. The inverse transform is
 * x = cx + u*axisX - v*axisZ; z = cz + u*axisZ + v*axisX. */
export const CLARK_ROOF_FRAME = Object.freeze({
  centerX: -390.0016393442623,
  centerZ: 286.2327868852459,
  axisX: 0.91913534,
  axisZ: 0.39394191,
} as const);

/** Conservative measured lower roof/eave datum. This is not a scalar retune:
 * it is the shared support plane for the spatially separate measured hips. */
export const CLARK_LOWER_ROOF_DATUM_METERS = 12.1;

export type ClarkEvidenceLabel = "measured" | "derived" | "inferred" | "unknown";

export interface ClarkRoofVolume {
  readonly id: string;
  readonly evidenceLabel: ClarkEvidenceLabel;
  /** Maximum ridge height above the same local massing datum as resolveBuildingHeight. */
  readonly peakHeightMeters: number;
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

/**
 * Four measured hipped roof volumes. With the shared lower roof datum they are
 * exactly five represented massing/roof layers, within the five-volume ceiling.
 * They are roof/upper-building masses, not rooftop equipment or ornament.
 */
export const CLARK_HIP_ROOF_VOLUMES: readonly ClarkRoofVolume[] = Object.freeze([
  {
    id: "north-crosswing-hip",
    evidenceLabel: "measured",
    peakHeightMeters: 19.8,
    uvRing: uvRect(-15.5, 16.75, -35.375, 0.5),
    derivation: "contiguous northern crosswing support bounded by u -15.5..16.75 and v -35.375..0.5; spatial ridge-line maximum 19.781 m with broad 17-19 m pitched planes",
    residualDisclosure: "the narrow ridge crest is underrepresented by quantiles because most samples are sloped planes; exact hip-end/valley intersections are simplified to the rectilinear measured support",
  },
  {
    id: "central-transverse-hip",
    evidenceLabel: "measured",
    peakHeightMeters: 20.2,
    uvRing: uvRect(-37.5, 35.5, 0.5, 16),
    derivation: "long central transverse wing bounded by u -37.5..35.5 and v 0.5..16; ridge core mode/maximum cluster is 20.1-20.33 m",
    residualDisclosure: "small irregular outer edge indentations are conservatively omitted; the shared 12.1 m lower roof plane remains beneath those perimeter strips",
  },
  {
    id: "central-lower-connector-hip",
    evidenceLabel: "derived",
    peakHeightMeters: 16.9,
    uvRing: uvRect(-19.5, 21.75, 16, 24),
    derivation: "lower connecting roof band bounded by u -19.5..21.75 and v 16..24; q80 16.275 m, q98 16.761 m, spatial maximum 16.963 m",
    residualDisclosure: "NAIP/nDSM show a heterogeneous central connection with small unidentified rooftop objects; one contract-limited lower hip represents the dominant building-scale surface and omits equipment",
  },
  {
    id: "south-transverse-hip",
    evidenceLabel: "measured",
    peakHeightMeters: 21.1,
    uvRing: uvRect(-19.5, 21.75, 24, 43.875),
    derivation: "southern transverse pavilion bounded by u -19.5..21.75 and v 24..43.875; dominant spatial ridge mode is 21.1 m and overall-footprint q98 is 21.006 m",
    residualDisclosure: "sparse 22.9-24.6 m cells form small localized clusters consistent with unknown rooftop equipment/overruns and are deliberately not invented as architecture",
  },
]);

export function isClarkMassingBuilding(buildingId: string): boolean {
  return buildingId === CLARK_BUILDING_ID;
}

export function clarkUvToLocal(u: number, v: number): Vec2 {
  return [
    CLARK_ROOF_FRAME.centerX + u * CLARK_ROOF_FRAME.axisX - v * CLARK_ROOF_FRAME.axisZ,
    CLARK_ROOF_FRAME.centerZ + u * CLARK_ROOF_FRAME.axisZ + v * CLARK_ROOF_FRAME.axisX,
  ];
}

export function clarkVolumeLocalRing(volume: ClarkRoofVolume): Vec2[] {
  return ensureCCW(volume.uvRing.map(([u, v]) => clarkUvToLocal(u, v))) as Vec2[];
}

export type ClarkEncodedWallEmitter = (ring: readonly Vec2[], y0: number, y1: number) => void;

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

/**
 * Rectangular measured hip with the ridge inset by half the narrow plan width.
 * The stock ordinary-building hip uses a facade-typology 30%-of-length inset;
 * that is a shallow-roof convention and would turn Clark's narrow measured
 * transverse wings into exaggerated triangular sails. Here the inset is the
 * geometric hip-run consequence of the measured rectangle itself, so side and
 * end planes meet along a coherent ridge while the measured peak height stays
 * fixed. Exact valley intersections between separate volumes remain unknown.
 */
function pushMeasuredRectangularHipRoof(
  sink: GeometrySink,
  outline: readonly Vec2[],
  baseY: number,
  rise: number,
  hex: number,
): void {
  const ring = ensureCCW(outline);
  if (ring.length !== 4) throw new Error("Clark measured hip volume is not rectangular");
  const [r, g, b] = colorRGB(hex);
  const { index: longI, length: longLen } = longestEdgeIndex(ring);
  const e0 = ring[longI]!;
  const e1 = ring[(longI + 1) % 4]!;
  const e2 = ring[(longI + 2) % 4]!;
  const e3 = ring[(longI + 3) % 4]!;
  const narrowWidth = Math.hypot(e2[0] - e1[0], e2[1] - e1[1]);
  const inset = Math.min(narrowWidth / 2, longLen * 0.5 - 0.05);
  if (!(inset > 0.05)) throw new Error("Clark measured hip rectangle is too narrow for a coherent ridge");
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
 * Raises only the evidence-supported lower roof/eave datum over the existing
 * OSM envelope, then emits the spatially separate measured hips into the same
 * solid chunk sink. The wall emitter is supplied by buildings.ts so the upper
 * band uses the ordinary encoded-facade chunk path with procedural openings
 * suppressed; no mesh, material, texture, program, or draw call is added.
 */
export function pushClarkMeasuredMassing(
  solid: GeometrySink,
  lowerEnvelopeRing: readonly Vec2[],
  lowerEnvelopeHeightMeters: number,
  pushEncodedWall: ClarkEncodedWallEmitter,
): number {
  const startTriangles = solid.triangleCount;
  if (!(CLARK_LOWER_ROOF_DATUM_METERS > lowerEnvelopeHeightMeters + 0.05)) {
    throw new Error("Clark lower roof datum does not rise above the packed lower envelope");
  }
  const ring = ensureCCW(lowerEnvelopeRing) as Vec2[];
  pushEncodedWall(ring, lowerEnvelopeHeightMeters, CLARK_LOWER_ROOF_DATUM_METERS);
  pushPolygonCap(solid, ring, undefined, CLARK_LOWER_ROOF_DATUM_METERS, ROOF_SLATE);
  for (const volume of CLARK_HIP_ROOF_VOLUMES) {
    if (!(volume.peakHeightMeters > CLARK_LOWER_ROOF_DATUM_METERS + 0.05)) {
      throw new Error(`Clark roof volume ${volume.id} does not rise above the lower roof datum`);
    }
    pushMeasuredRectangularHipRoof(
      solid,
      clarkVolumeLocalRing(volume),
      CLARK_LOWER_ROOF_DATUM_METERS,
      volume.peakHeightMeters - CLARK_LOWER_ROOF_DATUM_METERS,
      ROOF_SLATE,
    );
  }
  return solid.triangleCount - startTriangles;
}
