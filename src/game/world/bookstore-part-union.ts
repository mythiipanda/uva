import type { Vec2 } from "@/types/world";
import { colorRGB, pushTri, type GeometrySink } from "../render/merge";
import { ensureCCW } from "./geo";
import { measureTerrainPad, type TerrainSampler } from "./terrain-sampler";

/**
 * Evidence-labelled ownership model for the University Bookstore measured
 * building-part cluster (lane R3BOOKSTOREPARTS1).
 *
 * measured: OSM way w44528552 is the outer University Bookstore footprint and
 * is tagged building=yes, building:levels=4, roof:shape=flat. OSM ways
 * w342870525, w342870522, w342870529, and w342870527 are building:part=yes
 * ways completely inside that footprint. The first three are tagged
 * building:levels=5, roof:levels=1, roof:shape=pyramidal; the eastern part
 * w342870527 is tagged building:levels=5 with no roof-shape tag. The blocking
 * lane artifact r3bookstoremassing1/nested-part-containment.json records 100%
 * containment for all four parts.
 *
 * measured: USDA NAIP tile m_3807860_se_17_060_20231023 shows three repeated
 * triangular bright/shaded pyramidal roof planes over the first three nested
 * parts and a flatter eastern upper roof over w342870527. See
 * r3bookstoremassing1/bookstore-naip-nested-building-parts.png.
 *
 * measured: the blocking lane's fresh USGS VA_Central_D24 MSHR-minus-OPR nDSM
 * samples are retained in ndsm-samples.json and the absolute-surface/ground
 * enrichment is retained in ndsm-samples-enriched-absolute.json. Outside the
 * nested parts, the lower roof/terrace surface has a tight absolute q25/q50/q75
 * family around 172.17/172.21/172.31 m. The eastern flat upper part has q80
 * absolute surface 176.624 m. The highest coherent 2 m apex-cell mean surfaces
 * for the three pyramidal parts are 183.3375/183.3900/183.2800 m: a common
 * 183.3358 m apex family with only 0.11 m spread.
 *
 * derived: the represented upper wallplate is 176.624 - 172.210 = 4.414 m
 * above the outer lower-envelope roof plane. The represented pyramidal apex is
 * 183.335833 - 172.210 = 11.125833 m above that same plane, making the
 * pyramidal roof rise 6.711833 m above the upper wallplate. These vertical
 * offsets are applied relative to the existing renderer lower-envelope cap;
 * this narrow lane does not retune the parent shell's OSM-level-derived 12.4 m
 * exterior wall height or its terrain/foundation ownership.
 *
 * derived: direct nDSM height-above-ground increases strongly toward the east
 * because the Grounds surface falls across the Bookstore footprint. The
 * absolute-surface enrichment is therefore the correct evidence for repeated
 * pavilion height: the three apex families are level within 0.11 m even though
 * their direct height-above-ground means differ. This is a sloping-grade
 * residual disclosure, not a claim that every sub-meter roof edge is known.
 *
 * derived: apex plan positions are the centroids of the highest coherent 2 m
 * nDSM cell in each pyramidal part. They are close to the visual centers of
 * the repeated NAIP triangular roof planes. A pyramid here means every eave
 * edge converges to one measured apex point; it is not the stock rectangular
 * straight-skeleton hip with a ridge segment.
 *
 * inferred: the three pyramidal parts and eastern flat part share the same
 * upper five-level wallplate family because all four OSM parts carry
 * building:levels=5 and their absolute upper-surface evidence is consistent
 * with that family. Exact hidden eave/parapet edges and any small rooftop
 * objects remain unknown and are not represented.
 *
 * inferred: this is a renderer ownership union, not a claim about unavailable
 * OSM building:part/min_level semantics. The nested parts are not deleted.
 * Because they are entirely interior to the outer shell, they are emitted in
 * the outer shell's massing datum: w44528552 owns the lower exterior envelope,
 * entrances, openings, foundation, and lower flat cap; nested parts contribute
 * only upper massing above that cap.
 *
 * derived: the exact shared nested-part boundary segments below are interior
 * partition planes, not exterior upper massing. They are measured OSM polygon
 * edges with identical endpoints in adjoining parts. Since all four parts
 * share the represented upper wallplate family, neither side of those interior
 * planes is renderable exterior surface; emitting both would create duplicate
 * near-coplanar ownership at the part boundaries. The small nested polygons
 * therefore retain their exact measured vertices instead of the ordinary
 * half-meter simplification so those seams remain exact.
 *
 * unknown: exact sub-meter fascia, membrane material/color, roof drainage,
 * upper-floor opening census, rooftop equipment census, original construction
 * split, and any stepped terrace intersection hidden below the preserved outer
 * shell. No stair tower, vent, pipe, mechanical unit, window count, or
 * ornament is invented here.
 */
export const BOOKSTORE_PART_UNION_CLUSTER = Object.freeze({
  parentId: "w44528552",
  partIds: Object.freeze(["w342870525", "w342870522", "w342870529", "w342870527"] as const),
  pyramidalPartIds: Object.freeze(["w342870525", "w342870522", "w342870529"] as const),
  flatPartIds: Object.freeze(["w342870527"] as const),
  evidence: Object.freeze({
    measured: Object.freeze([
      "https://www.openstreetmap.org/way/44528552",
      "https://www.openstreetmap.org/way/342870525",
      "https://www.openstreetmap.org/way/342870522",
      "https://www.openstreetmap.org/way/342870529",
      "https://www.openstreetmap.org/way/342870527",
      "OSM roof:shape=pyramidal and roof:levels=1 on w342870525/w342870522/w342870529",
      "USDA NAIP m_3807860_se_17_060_20231023 triangular bright/shaded roof planes",
      "USGS VA_Central_D24 MSHR-minus-OPR nDSM and absolute-surface enrichment in r3bookstoremassing1 artifacts",
    ]),
    derived: Object.freeze([
      "nested-part-containment-100-percent",
      "outer-shell-owns-lower-envelope-to-its-flat-wall-to-roof-intersection",
      "upper-wallplate-offset-4.414m-from-absolute-nDSM-flat-roof-families",
      "common-pyramidal-apex-offset-11.125833m-from-absolute-nDSM-surface-families",
      "apex-plan-positions-from-highest-coherent-2m-nDSM-cells",
      "exact-shared-nested-part-boundary-segments-are-interior-nonrendering-planes",
    ]),
    inferred: Object.freeze([
      "renderer-building-part-union-in-parent-massing-datum",
      "shared-five-level-upper-wallplate-family-across-nested-parts",
    ]),
    unknown: Object.freeze([
      "exact-hidden-eave-parapet-and-roof-edge-construction",
      "roof-membrane-material-color-and-drainage",
      "upper-floor-opening-census",
      "rooftop-equipment-census",
    ]),
  }),
});

interface BookstoreSharedPartBoundary {
  readonly a: string;
  readonly b: string;
  readonly endpoints: readonly [readonly [number, number], readonly [number, number]];
}

/** Exact measured OSM boundary segments shared by adjoining nested parts.
 * These are interior partition planes of the continuous upper massing, not
 * exterior facade ownership. Coordinates are evidence endpoints in UVA local
 * x/z meters; orientation is deliberately ignored when matching. */
export const BOOKSTORE_SHARED_PART_BOUNDARIES: readonly BookstoreSharedPartBoundary[] = Object.freeze([
  {
    a: "w342870525",
    b: "w342870522",
    endpoints: Object.freeze([Object.freeze([-354.5, -73.60000000000001] as const), Object.freeze([-328.40000000000003, -62.5] as const)] as const),
  },
  {
    a: "w342870522",
    b: "w342870529",
    endpoints: Object.freeze([Object.freeze([-347.1, -91] as const), Object.freeze([-321, -79.80000000000001] as const)] as const),
  },
  {
    a: "w342870529",
    b: "w342870527",
    endpoints: Object.freeze([Object.freeze([-328, -103] as const), Object.freeze([-317.90000000000003, -98.7] as const)] as const),
  },
]);

function samePoint(a: readonly number[], b: readonly number[]): boolean {
  return Math.abs((a[0] ?? 0) - (b[0] ?? 0)) < 1e-7 && Math.abs((a[1] ?? 0) - (b[1] ?? 0)) < 1e-7;
}

/** Per-edge exterior ownership mask for one exact nested-part ring. False is
 * ownership suppression only for the measured interior shared boundary; every
 * other edge remains exterior upper massing. */
export function bookstoreNestedPartUpperExteriorEdgeMask(buildingId: string, ring: readonly Vec2[]): readonly boolean[] {
  const shared = BOOKSTORE_SHARED_PART_BOUNDARIES.filter((boundary) => boundary.a === buildingId || boundary.b === buildingId);
  return ring.map((a, index) => {
    const b = ring[(index + 1) % ring.length]!;
    return !shared.some(({ endpoints: [sa, sb] }) =>
      (samePoint(a, sa) && samePoint(b, sb)) || (samePoint(a, sb) && samePoint(b, sa)),
    );
  });
}

/** Measured outer-shell footprint copied as evidence so nested parts can use
 * exactly the same terrain-pad datum as the production parent shell. A
 * regression test compares this copy with the immutable shipped world record. */
export const BOOKSTORE_PARENT_MEASURED_FOOTPRINT: readonly Vec2[] = Object.freeze([
  [-374.3, -41.5],
  [-341.1, -119.60000000000001],
  [-324, -112.4],
  [-321.1, -119.30000000000001],
  [-318.1, -118.10000000000001],
  [-311, -115],
  [-303.1, -111.7],
  [-316.90000000000003, -79.30000000000001],
  [-314.90000000000003, -78.4],
  [-326.5, -51],
  [-328.70000000000005, -51.900000000000006],
  [-334.20000000000005, -39],
  [-339.6, -26.200000000000003],
  [-341.70000000000005, -21.3],
  [-342.5, -19.5],
  [-343.1, -19.8],
  [-362.70000000000005, -28.1],
  [-371.6, -31.900000000000002],
  [-372.8, -32.4],
  [-369.70000000000005, -39.6],
] as const);

/** Existing measured OSM-level-derived lower-envelope wall/flat-cap height in
 * the parent massing datum. This lane preserves that lower shell exactly. */
export const BOOKSTORE_OUTER_LOWER_ENVELOPE_HEIGHT_METERS = 12.4;
/** nDSM-absolute-derived upper five-level wallplate/flat-cap offset above the
 * preserved outer lower-envelope roof plane. */
export const BOOKSTORE_UPPER_WALLPLATE_ABOVE_OUTER_METERS = 4.414;
/** nDSM-absolute-derived common pyramidal apex offset above the preserved
 * outer lower-envelope roof plane. */
export const BOOKSTORE_PYRAMID_APEX_ABOVE_OUTER_METERS = 11.125833333333304;

export const BOOKSTORE_NESTED_UPPER_WALLPLATE_LOCAL_Y =
  BOOKSTORE_OUTER_LOWER_ENVELOPE_HEIGHT_METERS + BOOKSTORE_UPPER_WALLPLATE_ABOVE_OUTER_METERS;
export const BOOKSTORE_PYRAMID_APEX_LOCAL_Y =
  BOOKSTORE_OUTER_LOWER_ENVELOPE_HEIGHT_METERS + BOOKSTORE_PYRAMID_APEX_ABOVE_OUTER_METERS;

export interface BookstorePyramidalRoofEvidence {
  readonly buildingId: string;
  /** Derived nDSM apex-cell centroid in UVA local x/z meters. */
  readonly apex: readonly [number, number];
  readonly ndsmCell: string;
  readonly meanDirectHeightMeters: number;
  readonly meanAbsoluteSurfaceMeters: number;
}

export const BOOKSTORE_PYRAMIDAL_ROOF_EVIDENCE: readonly BookstorePyramidalRoofEvidence[] = Object.freeze([
  {
    buildingId: "w342870525",
    apex: Object.freeze([-346.4375, -59.768499999999996] as const),
    ndsmCell: "-346,-60",
    meanDirectHeightMeters: 19.439,
    meanAbsoluteSurfaceMeters: 183.3375,
  },
  {
    buildingId: "w342870522",
    apex: Object.freeze([-338.0235, -75.59125] as const),
    ndsmCell: "-338,-76",
    meanDirectHeightMeters: 18.855,
    meanAbsoluteSurfaceMeters: 183.39,
  },
  {
    buildingId: "w342870529",
    apex: Object.freeze([-331.5795, -92.46999999999998] as const),
    ndsmCell: "-332,-92",
    meanDirectHeightMeters: 22.448750000000004,
    meanAbsoluteSurfaceMeters: 183.28000000000003,
  },
]);

export function isBookstorePartUnionNestedPart(buildingId: string): boolean {
  return (BOOKSTORE_PART_UNION_CLUSTER.partIds as readonly string[]).includes(buildingId);
}

export function isBookstorePyramidalUnionPart(buildingId: string): boolean {
  return (BOOKSTORE_PART_UNION_CLUSTER.pyramidalPartIds as readonly string[]).includes(buildingId);
}

export function bookstorePyramidalRoofEvidenceFor(buildingId: string): BookstorePyramidalRoofEvidence | undefined {
  return BOOKSTORE_PYRAMIDAL_ROOF_EVIDENCE.find((evidence) => evidence.buildingId === buildingId);
}

export function bookstoreParentProductionRing(): Vec2[] {
  return ensureCCW(BOOKSTORE_PARENT_MEASURED_FOOTPRINT.map((point) => [point[0], point[1]] as Vec2)) as Vec2[];
}

/** Absolute world Y of the lower-envelope wall-to-roof intersection. Nested
 * parts are interior masses and therefore use the parent pad datum rather than
 * inventing independent ground-founded pads inside a roofed plan region. */
export function bookstoreOuterShellWallTopAbsoluteY(terrain?: TerrainSampler): number {
  const parentPadBase = terrain ? measureTerrainPad(terrain, bookstoreParentProductionRing()).base : 0;
  return parentPadBase + BOOKSTORE_OUTER_LOWER_ENVELOPE_HEIGHT_METERS;
}

export function bookstoreOuterShellPadBaseY(terrain?: TerrainSampler): number {
  return terrain ? measureTerrainPad(terrain, bookstoreParentProductionRing()).base : 0;
}

function slopeNormal(
  e0: Vec2,
  e1: Vec2,
  baseY: number,
  apexX: number,
  apexZ: number,
  apexY: number,
): [number, number, number] {
  const ux = e1[0] - e0[0];
  const uz = e1[1] - e0[1];
  const vx = apexX - e0[0];
  const vy = apexY - baseY;
  const vz = apexZ - e0[1];
  let nx = uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = -ux * vy;
  const length = Math.hypot(nx, ny, nz) || 1;
  nx /= length;
  ny /= length;
  nz /= length;
  if (ny < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  return [nx, ny, nz];
}

/** Emit the OSM-measured pyramidal roof family: every perimeter edge converges
 * to one apex point. Unlike the stock four-corner hip path, no ridge segment
 * is introduced for rectangular parts. The apex height is already expressed in
 * the parent massing datum by the caller. */
export function pushBookstorePyramidalRoof(
  sink: GeometrySink,
  outline: readonly Vec2[],
  baseY: number,
  apexY: number,
  evidence: BookstorePyramidalRoofEvidence,
  hex: number,
): number {
  const ring = ensureCCW(outline);
  if (!(apexY > baseY + 0.05)) throw new Error(`Bookstore part ${evidence.buildingId} pyramidal apex does not rise above its wallplate`);
  const [apexX, apexZ] = evidence.apex;
  const [r, g, b] = colorRGB(hex);
  const startTriangles = sink.triangleCount;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index]!;
    const c = ring[(index + 1) % ring.length]!;
    const normal = slopeNormal(a, c, baseY, apexX, apexZ, apexY);
    pushTri(sink, a[0], baseY, a[1], c[0], baseY, c[1], apexX, apexY, apexZ, normal[0], normal[1], normal[2], r, g, b);
  }
  return sink.triangleCount - startTriangles;
}
