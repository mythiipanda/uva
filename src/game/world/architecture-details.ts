import earcut from "earcut";
import type { Vec2, WorldBuilding } from "@/types/world";
import { ARCHITECTURE_FEATURE_AWNING, ARCHITECTURE_FEATURE_CHIMNEY, ARCHITECTURE_FEATURE_ROOF_SCREEN } from "@/types/world";
import { BRICK, BRICK_DARK, COLUMN_WHITE, CONCRETE, GLASS, ROOF_DARK, ROOF_SLATE, STONE, TRIM_WHITE, WOOD_AREA } from "../materials/palette";
import { colorRGB, pushQuad, pushTri, type GeometrySink } from "../render/merge";
import { resolveFacade, type ResolvedFacade } from "./architecture/profiles";
import { ensureCCW, hashString, majorAxis, mulberry32, pointInPolygon, signedArea } from "./geo";
import { isMccormickGeorgianDorm, MCCORMICK_GEORGIAN_DORM_ENTRANCES } from "./mccormick-georgian-dorm";

export type ArchitectureDetailStyle = "classical" | "residential" | "ribbon" | "sparse";

export interface ArchitectureDetailOptions {
  skipEntrance?: boolean;
  skipRoofline?: boolean;
  forceStyle?: ArchitectureDetailStyle;
  frontEdgeIndex?: number;
  entranceAlongMeters?: number;
  holes?: readonly Vec2[][];
  openingPlan?: FacadeOpeningPlan | null;
  /** Exact edges whose opening cells are already owned by a custom architectural
   * assembly. Wall masonry still emits; only duplicate opening placement is
   * suppressed. */
  suppressedOpeningEdgeIndices?: readonly number[];
  /** Exact ownership override for low one-story wallplates whose ground-floor
   * aperture head does not need the taller-building entablature reserve. */
  openingTopReserveMeters?: number;
}

export interface ArchitectureDetailSummary {
  style: ArchitectureDetailStyle | null;
  windows: number;
  entrances: number;
  secondaryEntrances: number;
  chimneys: number;
  roofVents: number;
  rooftopMassing: number;
  roofEquipment: number;
  frontEdgeIndex: number | null;
  primaryEntranceAlongMeters: number | null;
  primaryEntranceEvidence: "mapped-osm" | "typology-inferred" | null;
  baseCourses: number;
  floorCourses: number;
  courtyardWindows: number;
  wallPilasters: number;
  bayPilasters: number;
  cornerStorefrontPiers: number;
  cornerStorefrontAwningBays: number;
  cornerRoofAccents: number;
  cornerStoops: number;
  selectiveDepth?: SelectiveDepthPlan;
}

export type SelectiveDepthOpeningKind = "punched" | "storefront" | "entrance";
export type SelectiveDepthMode = "storefront" | "punched-masonry";
export type SelectiveDepthWallSubdivisionMode = "earcut-conforming-pier-spandrel-triangulation";
export type SelectiveDepthFinishFrameMode = "restrained-projecting-trim";
export type SelectiveDepthShaderReconciliationMode = "geometric-holes-over-continuous-procedural-rhythm";

const SELECTIVE_DEPTH_WALL_SUBDIVISION_MODE: SelectiveDepthWallSubdivisionMode = "earcut-conforming-pier-spandrel-triangulation";
const SELECTIVE_DEPTH_FINISH_FRAME_MODE: SelectiveDepthFinishFrameMode = "restrained-projecting-trim";
const SELECTIVE_DEPTH_SHADER_RECONCILIATION_MODE: SelectiveDepthShaderReconciliationMode = "geometric-holes-over-continuous-procedural-rhythm";

export interface SelectiveDepthOpeningMetadata {
  buildingId: string;
  edgeIndex: number;
  key: string;
  kind: SelectiveDepthOpeningKind;
  confidence: ResolvedFacade["confidence"];
  alongMeters: number;
  widthMeters: number;
  y0Meters: number;
  y1Meters: number;
  exteriorFinishPlaneMeters: number;
  glassPlaneMeters: number;
  signedRevealDepthMeters: number;
  jambTriangles: number;
  headTriangles: number;
  sillTriangles: number;
  frameTriangles: number;
  solidTriangles: number;
  glassTriangles: number;
  wallSubdivisionMode: SelectiveDepthWallSubdivisionMode;
  finishFrameMode: SelectiveDepthFinishFrameMode;
  shaderReconciliationMode: SelectiveDepthShaderReconciliationMode;
  /** Bounded Hotels E/F repetitive-sash dimensional pilot ownership. This is
   * metadata only; it never changes massing, collision, or facade ownership. */
  repetitiveBayDepthPilot?: "hotels-e-f-terrace-range-v1";
}

export interface SelectiveDepthPlan {
  contractVersion: "ordinary-fabric-selective-depth-v2";
  buildingId: string;
  edgeIndex: number;
  edgeEndpoints: readonly [Vec2, Vec2];
  edgeLengthMeters: number;
  confidence: ResolvedFacade["confidence"];
  mode: SelectiveDepthMode;
  wallSubdivisionMode: SelectiveDepthWallSubdivisionMode;
  finishFrameMode: SelectiveDepthFinishFrameMode;
  shaderReconciliationMode: SelectiveDepthShaderReconciliationMode;
  openings: SelectiveDepthOpeningMetadata[];
  baselineWallTriangles: number;
  wallTriangles: number;
  wallTriangleDelta: number;
  openingSolidTriangles: number;
  openingGlazingTriangles: number;
  frameTriangles: number;
  addedTriangles: number;
  entranceKey: string | null;
}

export interface SelectiveDepthWallTriangulation {
  vertices: Array<{ u: number; y: number }>;
  indices: number[];
  triangleCount: number;
  holeCount: number;
}

export type OrdinaryFabricDepthCohortRole = "existing-control" | "storefront-expansion" | "manual-storefront-anchor" | "punched-masonry-control" | "punched-masonry-expansion";

export interface OrdinaryFabricDepthCohortEntry {
  buildingId: string;
  role: OrdinaryFabricDepthCohortRole;
  evidenceBasis: string;
}

export const ORDINARY_FABRIC_DEPTH_COHORT_ENTRIES: readonly OrdinaryFabricDepthCohortEntry[] = Object.freeze([
  { buildingId: "w254297284", role: "existing-control", evidenceBasis: "existing selective-depth control; active Corner row evidence pack and historic-district storefront documentation" },
  { buildingId: "w254297282", role: "existing-control", evidenceBasis: "existing selective-depth control; active Corner row evidence pack and historic-district storefront documentation" },
  { buildingId: "w254297283", role: "existing-control", evidenceBasis: "existing selective-depth control in the contiguous University Avenue storefront row" },
  { buildingId: "w254297285", role: "existing-control", evidenceBasis: "existing selective-depth control in the contiguous University Avenue storefront row" },
  { buildingId: "w676432332", role: "storefront-expansion", evidenceBasis: "inferred storefront classification in the same bounded University Avenue row, with a simple straight measured-height frontage" },
  { buildingId: "w264230384", role: "storefront-expansion", evidenceBasis: "inferred storefront classification in the same bounded University Avenue row, with a simple straight measured-height frontage" },
  { buildingId: "w264230379", role: "storefront-expansion", evidenceBasis: "inferred storefront classification in the contiguous University Avenue row; merged measured OSM footprint with one straight street-facing edge, activated with narrow-lot bay variation rather than invented lot splits" },
  { buildingId: "w264230380", role: "storefront-expansion", evidenceBasis: "inferred storefront classification in the contiguous University Avenue row; merged measured OSM footprint with one straight street-facing edge, activated with narrow-lot bay variation rather than invented lot splits" },
  { buildingId: "w253736694", role: "storefront-expansion", evidenceBasis: "inferred storefront classification at the northern Corner threshold with measured-height evidence and a straight street-facing edge" },
  { buildingId: "w396640876", role: "manual-storefront-anchor", evidenceBasis: "manual brick corner-storefront classification and measured massing; restrained visual anchor outside the uniform row" },
  { buildingId: "w396641010", role: "manual-storefront-anchor", evidenceBasis: "manual brick corner-storefront classification and measured massing; restrained visual anchor outside the uniform row" },
  { buildingId: "w304724615", role: "punched-masonry-expansion", evidenceBasis: "inferred Wertland small-house punched/recessed-entry classification with measured massing and a straight street-facing edge" },
  { buildingId: "w396640962", role: "punched-masonry-expansion", evidenceBasis: "explicit Wertland small-house punched/recessed-entry classification with measured massing and a straight street-facing edge" },
  { buildingId: "w396640963", role: "punched-masonry-expansion", evidenceBasis: "explicit Wertland small-house punched/recessed-entry classification with measured massing and a straight street-facing edge" },
  { buildingId: "w396640965", role: "punched-masonry-expansion", evidenceBasis: "explicit Wertland small-house punched/recessed-entry classification with measured massing and a straight street-facing edge" },
  { buildingId: "w396640967", role: "punched-masonry-expansion", evidenceBasis: "explicit Wertland small-house punched/recessed-entry classification with measured massing and a straight street-facing edge" },
  { buildingId: "w396641012", role: "punched-masonry-expansion", evidenceBasis: "inferred Wertland small-house punched/recessed-entry classification with measured massing and a straight street-facing edge" },
  { buildingId: "w44528648", role: "punched-masonry-control", evidenceBasis: "manual Central terrace-range punched masonry classification, measured massing, and documented bay rhythm fields" },
  { buildingId: "w44528089", role: "punched-masonry-control", evidenceBasis: "manual Central terrace-range punched masonry classification, measured massing, and documented bay rhythm fields" },
]);

export const ORDINARY_FABRIC_DEPTH_COHORT_BUILDING_IDS: readonly string[] = Object.freeze(
  ORDINARY_FABRIC_DEPTH_COHORT_ENTRIES.map((entry) => entry.buildingId),
);

export interface OrdinaryFabricDepthRejectedCandidate {
  buildingId: string;
  reasonCode: "complex-merged-row" | "unsupported-primary-entrance-evidence" | "front-edge-too-short" | "insufficient-height" | "insufficient-independent-evidence";
  rationale: string;
}

export const ORDINARY_FABRIC_DEPTH_REJECTED_CANDIDATES: readonly OrdinaryFabricDepthRejectedCandidate[] = Object.freeze([
  { buildingId: "w44528258", reasonCode: "unsupported-primary-entrance-evidence", rationale: "manual punched/arcade/portico evidence does not align with the exact preserved OSM entrance facade; deferred rather than inventing a portico recess" },
  { buildingId: "w396641003", reasonCode: "front-edge-too-short", rationale: "explicit punched small-house candidate, but the selected front edge is only about 5.3m and the footprint is too irregular for the bounded straight-edge control" },
  { buildingId: "w44528358", reasonCode: "insufficient-height", rationale: "manual terrace-range candidate below the selective-depth height floor" },
  { buildingId: "w44528592", reasonCode: "insufficient-independent-evidence", rationale: "inferred Central punched-masonry candidate without independently curated bay or entrance evidence in the active evidence pack" },
  { buildingId: "w44528691", reasonCode: "insufficient-independent-evidence", rationale: "inferred Central punched-masonry candidate without independently curated bay or entrance evidence in the active evidence pack" },
]);

const ORDINARY_FABRIC_DEPTH_COHORT = new Set<string>(ORDINARY_FABRIC_DEPTH_COHORT_BUILDING_IDS);

/** Bounded repetitive-facade dimensional pilot: the two tall Hotels E/F
 * terrace-range members around the academical core. The family rhythm is not
 * invented here: scripts/lib/architecture-infer.ts manually classifies Hotels
 * A-F as terrace-range punched masonry with 2.90 m floor pitch, 2.45 m bay
 * pitch, and 0.78 x 1.34 m sash openings; Hotel E also has measured lidar
 * height evidence in measured-building-evidence.ts. Only these two tall,
 * active cohort members receive full front-edge sash-depth conversion. The
 * low Hotels A-D remain explicitly out of scope rather than extrapolating a
 * two-row rhythm into one-story massing. */
export const REPETITIVE_TERRACE_BAY_DEPTH_PILOT = Object.freeze({
  id: "hotels-e-f-terrace-range-v1",
  buildingIds: Object.freeze(["w44528089", "w44528648"] as const),
  evidenceBasis: "manual Hotels A-F terrace-range typology and exact in-repo floor/bay/sash rhythm fields; measured Hotel E roof/height evidence; bounded 160 mm masonry sash reveal already used by the ordinary-fabric depth contract",
  bounds: "front facade only; valid repetitive sash rows/columns from the existing opening census; entrance bay excluded; no fallback or low-rise hotel activation",
} as const);

function usesRepetitiveTerraceBayDepthPilot(building: WorldBuilding, facade: ResolvedFacade): boolean {
  return (REPETITIVE_TERRACE_BAY_DEPTH_PILOT.buildingIds as readonly string[]).includes(building.id)
    && facade.typology === "terrace-range"
    && facade.opening === "punched"
    && facade.groundFloor === "punched"
    && facade.confidence === "manual";
}

export const CORNER_URBAN_FABRIC_BOUNDS = Object.freeze({
  minX: 210,
  maxX: 470,
  minZ: -225,
  maxZ: 210,
} as const);

export function isCornerUrbanFabricRing(ring: readonly Vec2[]): boolean {
  if (ring.length === 0) return false;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of ring) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  return cx >= CORNER_URBAN_FABRIC_BOUNDS.minX &&
    cx <= CORNER_URBAN_FABRIC_BOUNDS.maxX &&
    cz >= CORNER_URBAN_FABRIC_BOUNDS.minZ &&
    cz <= CORNER_URBAN_FABRIC_BOUNDS.maxZ;
}

export function usesEvidenceBackedGeometricOpenings(building: WorldBuilding): boolean {
  if (!building.architecture || !isMccormickGeorgianDorm(building.id)) return false;
  const facade = resolveFacade(building);
  return facade.typology === "georgian-revival" &&
    facade.opening === "punched" &&
    (facade.confidence === "explicit" || facade.confidence === "manual");
}

export interface MccormickEntrancePlacement {
  osmNodeId: string;
  edgeIndex: number;
  along: number;
  width: number;
  distanceMeters: number;
  anchorOffsetMeters: number;
}

function resolveMccormickEntrancePlacements(building: WorldBuilding, edges: readonly FacadeEdge[]): MccormickEntrancePlacement[] {
  const anchors = MCCORMICK_GEORGIAN_DORM_ENTRANCES[building.id.split(":")[0] ?? building.id];
  if (!anchors) return [];
  const placements: MccormickEntrancePlacement[] = [];
  for (const anchor of anchors) {
    let best: { edge: FacadeEdge; along: number; distance: number } | undefined;
    for (const edge of edges) {
      const rawAlong = (anchor.position[0] - edge.mx) * edge.ux + (anchor.position[1] - edge.mz) * edge.uz;
      const along = Math.max(-edge.length / 2, Math.min(edge.length / 2, rawAlong));
      const px = edge.mx + edge.ux * along;
      const pz = edge.mz + edge.uz * along;
      const distance = Math.hypot(anchor.position[0] - px, anchor.position[1] - pz);
      if (
        !best ||
        distance < best.distance - 1e-9 ||
        (Math.abs(distance - best.distance) <= 1e-9 && (edge.length > best.edge.length + 1e-9 || (Math.abs(edge.length - best.edge.length) <= 1e-9 && edge.index < best.edge.index)))
      ) {
        best = { edge, along, distance };
      }
    }
    if (best && best.distance <= 1.2 && best.edge.length >= 1.7) {
      const minimumClearance = 0.66;
      const halfLength = best.edge.length / 2;
      const clearance = halfLength - Math.abs(best.along);
      let along = best.along;
      if (clearance < minimumClearance) {
        const direction = best.along < 0 ? -1 : 1;
        along = direction * Math.max(0, halfLength - minimumClearance);
      }
      placements.push({
        osmNodeId: anchor.osmNodeId,
        edgeIndex: best.edge.index,
        along,
        width: 1.08,
        distanceMeters: Number(best.distance.toFixed(4)),
        anchorOffsetMeters: Number(Math.abs(along - best.along).toFixed(4)),
      });
    }
  }
  return placements.sort((a, b) => a.edgeIndex - b.edgeIndex || a.along - b.along || a.osmNodeId.localeCompare(b.osmNodeId));
}

function selectiveDepthWallHole(
  edgeLength: number,
  wallY0: number,
  wallY1: number,
  opening: Pick<SelectiveDepthOpeningMetadata, "alongMeters" | "widthMeters" | "y0Meters" | "y1Meters">,
): { x0: number; x1: number; y0: number; y1: number } | null {
  const half = edgeLength / 2;
  const hole = {
    x0: Math.max(-half, opening.alongMeters - opening.widthMeters / 2),
    x1: Math.min(half, opening.alongMeters + opening.widthMeters / 2),
    y0: Math.max(wallY0, opening.y0Meters),
    y1: Math.min(wallY1, opening.y1Meters),
  };
  return hole.x1 - hole.x0 > 1e-5 && hole.y1 - hole.y0 > 1e-5 ? hole : null;
}

export function selectiveDepthOpeningsOverlap(
  edgeLength: number,
  wallY0: number,
  wallY1: number,
  openings: readonly Pick<SelectiveDepthOpeningMetadata, "alongMeters" | "widthMeters" | "y0Meters" | "y1Meters">[],
): boolean {
  const holes = openings
    .map((opening) => selectiveDepthWallHole(edgeLength, wallY0, wallY1, opening))
    .filter((hole): hole is NonNullable<typeof hole> => hole !== null)
    .sort((a, b) => a.x0 - b.x0 || a.y0 - b.y0 || a.x1 - b.x1 || a.y1 - b.y1);
  for (let a = 0; a < holes.length; a += 1) {
    for (let b = a + 1; b < holes.length; b += 1) {
      const first = holes[a]!;
      const second = holes[b]!;
      const overlapX = Math.min(first.x1, second.x1) - Math.max(first.x0, second.x0);
      const overlapY = Math.min(first.y1, second.y1) - Math.max(first.y0, second.y0);
      if (overlapX > 1e-5 && overlapY > 1e-5) return true;
    }
  }
  return false;
}

interface SelectiveDepthWallRectangle {
  u0: number;
  u1: number;
  y0: number;
  y1: number;
}

function scanlineSelectiveDepthWallRectangles(
  edgeLength: number,
  wallY0: number,
  wallY1: number,
  holes: readonly { x0: number; x1: number; y0: number; y1: number }[],
): SelectiveDepthWallRectangle[] {
  const half = edgeLength / 2;
  const yCuts = [...new Set([wallY0, wallY1, ...holes.flatMap((hole) => [hole.y0, hole.y1])])]
    .filter((y) => y >= wallY0 - 1e-6 && y <= wallY1 + 1e-6)
    .sort((a, b) => a - b);
  const rectangles: SelectiveDepthWallRectangle[] = [];
  for (let bandIndex = 0; bandIndex + 1 < yCuts.length; bandIndex += 1) {
    const bandY0 = yCuts[bandIndex]!;
    const bandY1 = yCuts[bandIndex + 1]!;
    if (bandY1 - bandY0 < 1e-5) continue;
    const midY = (bandY0 + bandY1) / 2;
    const active = holes
      .filter((hole) => hole.y0 < midY && hole.y1 > midY)
      .map((hole) => ({ x0: hole.x0, x1: hole.x1 }))
      .sort((a, b) => a.x0 - b.x0 || a.x1 - b.x1);
    let cursor = -half;
    for (const interval of active) {
      if (interval.x0 - cursor > 1e-5) rectangles.push({ u0: cursor, u1: interval.x0, y0: bandY0, y1: bandY1 });
      cursor = Math.max(cursor, interval.x1);
    }
    if (half - cursor > 1e-5) rectangles.push({ u0: cursor, u1: half, y0: bandY0, y1: bandY1 });
  }
  return rectangles;
}

export function computeSelectiveDepthWallTriangulation(
  edgeLength: number,
  wallY0: number,
  wallY1: number,
  openings: readonly Pick<SelectiveDepthOpeningMetadata, "alongMeters" | "widthMeters" | "y0Meters" | "y1Meters">[],
): SelectiveDepthWallTriangulation {
  const holes = openings
    .map((opening) => selectiveDepthWallHole(edgeLength, wallY0, wallY1, opening))
    .filter((hole): hole is NonNullable<typeof hole> => hole !== null)
    .sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0 || a.y1 - b.y1 || a.x1 - b.x1);
  if (selectiveDepthOpeningsOverlap(edgeLength, wallY0, wallY1, openings)) {
    throw new Error("selective-depth openings overlap; conforming wall triangulation requires disjoint rectangular holes");
  }

  const vertices: Array<{ u: number; y: number }> = [];
  const vertexIndices = new Map<string, number>();
  const vertexIndex = (u: number, y: number) => {
    const key = `${u.toFixed(8)}:${y.toFixed(8)}`;
    let index = vertexIndices.get(key);
    if (index === undefined) {
      index = vertices.length;
      vertices.push({ u, y });
      vertexIndices.set(key, index);
    }
    return index;
  };
  const indices: number[] = [];
  const pushTriangle = (
    a: { u: number; y: number },
    b: { u: number; y: number },
    c: { u: number; y: number },
  ) => {
    indices.push(vertexIndex(a.u, a.y), vertexIndex(b.u, b.y), vertexIndex(c.u, c.y));
  };
  // Generated openings are kept strictly inside the wall rectangle. Earcut
  // then emits one conforming pier/spandrel mesh without the scanline splitter's
  // seam-sensitive microstrips or quadratic triangle growth. Boundary-touching
  // defensive inputs keep the older scanline fallback rather than producing
  // invalid nested geometry.
  const half = edgeLength / 2;
  const strictlyInterior = holes.every((hole) =>
    hole.x0 > -half + 1e-7 &&
    hole.x1 < half - 1e-7 &&
    hole.y0 > wallY0 + 1e-7 &&
    hole.y1 < wallY1 - 1e-7
  );

  if (strictlyInterior) {
    const flat: number[] = [
      -half, wallY0,
      -half, wallY1,
      half, wallY1,
      half, wallY0,
    ];
    const holeIndices: number[] = [];
    for (const hole of holes) {
      holeIndices.push(flat.length / 2);
      flat.push(
        hole.x0, hole.y0,
        hole.x1, hole.y0,
        hole.x1, hole.y1,
        hole.x0, hole.y1,
      );
    }
    const triangles = earcut(flat, holeIndices.length > 0 ? holeIndices : undefined);
    for (let triangle = 0; triangle + 2 < triangles.length; triangle += 3) {
      const read = (index: number) => ({ u: flat[index * 2]!, y: flat[index * 2 + 1]! });
      const a = read(triangles[triangle]!);
      const b = read(triangles[triangle + 1]!);
      const c = read(triangles[triangle + 2]!);
      const signed = (b.u - a.u) * (c.y - a.y) - (b.y - a.y) * (c.u - a.u);
      if (Math.abs(signed) < 1e-9) continue;
      // The wall writer expects clockwise facade-local winding; earcut emits
      // the opposite orientation for this coordinate order.
      if (signed > 0) pushTriangle(a, c, b);
      else pushTriangle(a, b, c);
    }
  } else {
    const boundaryXs = (rect: SelectiveDepthWallRectangle) => {
      const xs = [rect.u0, rect.u1];
      for (const hole of holes) {
        if (hole.x0 > rect.u0 + 1e-7 && hole.x0 < rect.u1 - 1e-7) xs.push(hole.x0);
        if (hole.x1 > rect.u0 + 1e-7 && hole.x1 < rect.u1 - 1e-7) xs.push(hole.x1);
      }
      return [...new Set(xs.map((x) => Number(x.toFixed(9))))].sort((a, b) => a - b);
    };

    for (const rect of scanlineSelectiveDepthWallRectangles(edgeLength, wallY0, wallY1, holes)) {
      const xs = boundaryXs(rect);
      for (let xIndex = 0; xIndex + 1 < xs.length; xIndex += 1) {
        const x0 = xs[xIndex]!;
        const x1 = xs[xIndex + 1]!;
        if (x1 - x0 < 1e-7) continue;
        const bottomLeft = { u: x0, y: rect.y0 };
        const bottomRight = { u: x1, y: rect.y0 };
        const topLeft = { u: x0, y: rect.y1 };
        const topRight = { u: x1, y: rect.y1 };
        pushTriangle(bottomLeft, topLeft, bottomRight);
        pushTriangle(bottomRight, topLeft, topRight);
      }
    }
  }
  return {
    vertices,
    indices,
    triangleCount: indices.length / 3,
    holeCount: holes.length,
  };
}

interface FacadeEdge {
  index: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  mx: number;
  mz: number;
  ux: number;
  uz: number;
  nx: number;
  nz: number;
  length: number;
}

const GLASS_PALETTE = [0x2a4654, 0x315165, 0x274050, 0x3a5662] as const;
const DOOR_DARK = 0x252a30;
const CORNICE_SHADOW = 0x6f3e31;
const JEFFERSON_TRIM = TRIM_WHITE;
const JEFFERSON_SLATE = ROOF_SLATE;
const MASONRY_SHADOW = 0x593026;
const WINDOW_REVEAL = 0x20282c;
const APPLIED_WINDOW_REVEAL_DEPTH_RICH = 0.104;
const APPLIED_WINDOW_REVEAL_DEPTH_MEDIUM = 0.072;
const APPLIED_ENTRANCE_REVEAL_DEPTH_RICH = 0.136;
const APPLIED_ENTRANCE_REVEAL_DEPTH_MEDIUM = 0.092;
const FLUE_DARK = 0x171b1f;
const STOREFRONT_BULKHEAD = 0x553126;
const STOREFRONT_SIGN = 0x2c3335;
const STOREFRONT_METAL = 0x1d2528;
const STOREFRONT_SIGN_PALETTE = [0x2c3335, 0x29463a, 0x50332d, 0x273944] as const;
const AWNING_GREEN = 0x29463a;
const AWNING_RUST = 0x743f32;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

type DetailTier = "legacy" | "high" | "medium" | "low";

function detailTier(facade?: ResolvedFacade): DetailTier {
  if (!facade) return "legacy";
  if (facade.confidence === "explicit" || facade.confidence === "manual") return "high";
  if (facade.confidence === "inferred") return "medium";
  return "low";
}

function richDetail(tier: DetailTier): boolean {
  return tier === "legacy" || tier === "high";
}

function collectFacadeEdges(ring: readonly Vec2[], facing = 1): FacadeEdge[] {
  const edges: FacadeEdge[] = [];
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length < 1e-5) continue;
    const ux = dx / length;
    const uz = dz / length;
    edges.push({
      index: i,
      ax: a[0],
      az: a[1],
      bx: b[0],
      bz: b[1],
      mx: (a[0] + b[0]) / 2,
      mz: (a[1] + b[1]) / 2,
      ux,
      uz,
      nx: uz * facing,
      nz: -ux * facing,
      length,
    });
  }
  return edges;
}

function pushQuadFacing(
  sink: GeometrySink,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  dx: number, dy: number, dz: number,
  nx: number, ny: number, nz: number,
  hex: number,
  tint = 1,
): void {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const acx = cx - ax;
  const acy = cy - ay;
  const acz = cz - az;
  const crossX = aby * acz - abz * acy;
  const crossY = abz * acx - abx * acz;
  const crossZ = abx * acy - aby * acx;
  const flip = crossX * nx + crossY * ny + crossZ * nz < 0;
  const [r, g, b] = colorRGB(hex);
  if (flip) {
    pushQuad(sink, ax, ay, az, dx, dy, dz, cx, cy, cz, bx, by, bz, nx, ny, nz, r * tint, g * tint, b * tint);
  } else {
    pushQuad(sink, ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, nx, ny, nz, r * tint, g * tint, b * tint);
  }
}

type QuadPoint = readonly [number, number, number];
type RgbColor = readonly [number, number, number];

function pushTriVertexColors(
  sink: GeometrySink,
  a: QuadPoint,
  b: QuadPoint,
  c: QuadPoint,
  nx: number,
  ny: number,
  nz: number,
  ca: RgbColor,
  cb: RgbColor,
  cc: RgbColor,
): void {
  sink.positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  sink.normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  sink.colors.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]);
  sink.triangleCount += 1;
}

function pushQuadVertexColors(
  sink: GeometrySink,
  a: QuadPoint,
  b: QuadPoint,
  c: QuadPoint,
  d: QuadPoint,
  nx: number,
  ny: number,
  nz: number,
  ca: RgbColor,
  cb: RgbColor,
  cc: RgbColor,
  cd: RgbColor,
): void {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acy = c[1] - a[1];
  const acz = c[2] - a[2];
  const geometricX = aby * acz - abz * acy;
  const geometricY = abz * acx - abx * acz;
  const geometricZ = abx * acy - aby * acx;
  const facesNormal = geometricX * nx + geometricY * ny + geometricZ * nz >= 0;
  if (facesNormal) {
    pushTriVertexColors(sink, a, b, c, nx, ny, nz, ca, cb, cc);
    pushTriVertexColors(sink, a, c, d, nx, ny, nz, ca, cc, cd);
  } else {
    pushTriVertexColors(sink, a, d, c, nx, ny, nz, ca, cd, cc);
    pushTriVertexColors(sink, a, c, b, nx, ny, nz, ca, cc, cb);
  }
}

/**
 * Vertex-color variant of pushQuadFacing used only where a planar reveal needs
 * an affine inner-to-outer occlusion gradient. The winding correction exactly
 * mirrors pushQuadFacing, while matching vertex colors across the shared
 * diagonal makes both triangles sample the same affine depth field.
 */
function pushQuadFacingVertexTints(
  sink: GeometrySink,
  a: QuadPoint,
  b: QuadPoint,
  c: QuadPoint,
  d: QuadPoint,
  nx: number,
  ny: number,
  nz: number,
  hex: number,
  tintA: number,
  tintB: number,
  tintC: number,
  tintD: number,
): void {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acy = c[1] - a[1];
  const acz = c[2] - a[2];
  const crossX = aby * acz - abz * acy;
  const crossY = abz * acx - abx * acz;
  const crossZ = abx * acy - aby * acx;
  const flip = crossX * nx + crossY * ny + crossZ * nz < 0;
  const [r, g, blue] = colorRGB(hex);
  const ca: RgbColor = [r * tintA, g * tintA, blue * tintA];
  const cb: RgbColor = [r * tintB, g * tintB, blue * tintB];
  const cc: RgbColor = [r * tintC, g * tintC, blue * tintC];
  const cd: RgbColor = [r * tintD, g * tintD, blue * tintD];
  if (flip) {
    pushQuadVertexColors(sink, a, d, c, b, nx, ny, nz, ca, cd, cc, cb);
  } else {
    pushQuadVertexColors(sink, a, b, c, d, nx, ny, nz, ca, cb, cc, cd);
  }
}

function pushTriFacing(
  sink: GeometrySink,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  nx: number, ny: number, nz: number,
  hex: number,
  tint = 1,
): void {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const acx = cx - ax;
  const acy = cy - ay;
  const acz = cz - az;
  const crossX = aby * acz - abz * acy;
  const crossY = abz * acx - abx * acz;
  const crossZ = abx * acy - aby * acx;
  const flip = crossX * nx + crossY * ny + crossZ * nz < 0;
  const [r, g, b] = colorRGB(hex);
  if (flip) {
    pushTri(sink, ax, ay, az, cx, cy, cz, bx, by, bz, nx, ny, nz, r * tint, g * tint, b * tint);
  } else {
    pushTri(sink, ax, ay, az, bx, by, bz, cx, cy, cz, nx, ny, nz, r * tint, g * tint, b * tint);
  }
}

function facadePoint(edge: FacadeEdge, along: number, outward: number): [number, number] {
  return [edge.mx + edge.ux * along + edge.nx * outward, edge.mz + edge.uz * along + edge.nz * outward];
}

function facadePoint3(edge: FacadeEdge, along: number, outward: number, y: number): [number, number, number] {
  const [x, z] = facadePoint(edge, along, outward);
  return [x, y, z];
}

function pushFacadePanel(
  sink: GeometrySink,
  edge: FacadeEdge,
  along: number,
  centerY: number,
  width: number,
  height: number,
  outward: number,
  hex: number,
  tint = 1,
): void {
  const [cx, cz] = facadePoint(edge, along, outward);
  const halfW = width / 2;
  const lx = cx - edge.ux * halfW;
  const lz = cz - edge.uz * halfW;
  const rx = cx + edge.ux * halfW;
  const rz = cz + edge.uz * halfW;
  const y0 = centerY - height / 2;
  const y1 = centerY + height / 2;
  pushQuadFacing(sink, lx, y0, lz, rx, y0, rz, rx, y1, rz, lx, y1, lz, edge.nx, 0, edge.nz, hex, tint);
}

function pushWindowReveals(
  sink: GeometrySink,
  edge: FacadeEdge,
  along: number,
  centerY: number,
  width: number,
  height: number,
  innerOutward: number,
  outerOutward: number,
  hex: number,
  tint = 1,
): void {
  const y0 = centerY - height / 2;
  const y1 = centerY + height / 2;
  const left = along - width / 2;
  const right = along + width / 2;

  const li0 = facadePoint3(edge, left, innerOutward, y0);
  const lo0 = facadePoint3(edge, left, outerOutward, y0);
  const lo1 = facadePoint3(edge, left, outerOutward, y1);
  const li1 = facadePoint3(edge, left, innerOutward, y1);
  pushQuadFacing(
    sink,
    li0[0], li0[1], li0[2],
    lo0[0], lo0[1], lo0[2],
    lo1[0], lo1[1], lo1[2],
    li1[0], li1[1], li1[2],
    edge.ux, 0, edge.uz,
    hex,
    tint,
  );

  const ri0 = facadePoint3(edge, right, innerOutward, y0);
  const ro0 = facadePoint3(edge, right, outerOutward, y0);
  const ro1 = facadePoint3(edge, right, outerOutward, y1);
  const ri1 = facadePoint3(edge, right, innerOutward, y1);
  pushQuadFacing(
    sink,
    ri0[0], ri0[1], ri0[2],
    ri1[0], ri1[1], ri1[2],
    ro1[0], ro1[1], ro1[2],
    ro0[0], ro0[1], ro0[2],
    -edge.ux, 0, -edge.uz,
    hex,
    tint,
  );

  const tli = facadePoint3(edge, left, innerOutward, y1);
  const tri = facadePoint3(edge, right, innerOutward, y1);
  const tro = facadePoint3(edge, right, outerOutward, y1);
  const tlo = facadePoint3(edge, left, outerOutward, y1);
  pushQuadFacing(
    sink,
    tli[0], tli[1], tli[2],
    tri[0], tri[1], tri[2],
    tro[0], tro[1], tro[2],
    tlo[0], tlo[1], tlo[2],
    0, -1, 0,
    hex,
    tint * 0.86,
  );
}

function pushOrientedBox(
  sink: GeometrySink,
  cx: number,
  cz: number,
  ux: number,
  uz: number,
  nx: number,
  nz: number,
  width: number,
  depth: number,
  y0: number,
  y1: number,
  hex: number,
  tint = 1,
): void {
  const uxh = (ux * width) / 2;
  const uzh = (uz * width) / 2;
  const nxh = (nx * depth) / 2;
  const nzh = (nz * depth) / 2;
  const p = (su: number, sn: number, y: number): [number, number, number] => [
    cx + uxh * su + nxh * sn,
    y,
    cz + uzh * su + nzh * sn,
  ];
  const face = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
    ox: number,
    oy: number,
    oz: number,
  ) => pushQuadFacing(sink, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2], ox, oy, oz, hex, tint);

  face(p(-1, 1, y0), p(1, 1, y0), p(1, 1, y1), p(-1, 1, y1), nx, 0, nz);
  face(p(1, -1, y0), p(-1, -1, y0), p(-1, -1, y1), p(1, -1, y1), -nx, 0, -nz);
  face(p(1, 1, y0), p(1, -1, y0), p(1, -1, y1), p(1, 1, y1), ux, 0, uz);
  face(p(-1, -1, y0), p(-1, 1, y0), p(-1, 1, y1), p(-1, -1, y1), -ux, 0, -uz);
  face(p(-1, -1, y1), p(1, -1, y1), p(1, 1, y1), p(-1, 1, y1), 0, 1, 0);
}

function pushFacadeBox(
  sink: GeometrySink,
  edge: FacadeEdge,
  along: number,
  y0: number,
  y1: number,
  width: number,
  depth: number,
  outward: number,
  hex: number,
  tint = 1,
): void {
  const [cx, cz] = facadePoint(edge, along, outward + depth / 2);
  pushOrientedBox(sink, cx, cz, edge.ux, edge.uz, edge.nx, edge.nz, width, depth, y0, y1, hex, tint);
}

function pushFacadeSlopedAwning(
  sink: GeometrySink,
  edge: FacadeEdge,
  along: number,
  width: number,
  yHigh: number,
  yLow: number,
  depth: number,
  hex: number,
  tint = 1,
): void {
  const wallOutward = 0.055;
  const outerOutward = wallOutward + depth;
  const left = along - width / 2;
  const right = along + width / 2;
  const il = facadePoint3(edge, left, wallOutward, yHigh);
  const ir = facadePoint3(edge, right, wallOutward, yHigh);
  const outerRight = facadePoint3(edge, right, outerOutward, yLow);
  const outerLeft = facadePoint3(edge, left, outerOutward, yLow);
  const drop = Math.max(0.01, yHigh - yLow);
  const normalLength = Math.hypot(depth, drop);
  const normalOut = drop / normalLength;
  const normalY = depth / normalLength;
  pushQuadFacing(
    sink,
    il[0], il[1], il[2],
    ir[0], ir[1], ir[2],
    outerRight[0], outerRight[1], outerRight[2],
    outerLeft[0], outerLeft[1], outerLeft[2],
    edge.nx * normalOut,
    normalY,
    edge.nz * normalOut,
    hex,
    tint,
  );
  pushFacadeBox(sink, edge, along, yLow - 0.11, yLow + 0.015, width, 0.095, outerOutward - 0.02, hex, tint * 0.82);
}

function pushFacadePilaster(
  sink: GeometrySink,
  edge: FacadeEdge,
  along: number,
  y0: number,
  y1: number,
  width: number,
  depth: number,
  hex: number,
  tint: number,
): void {
  const innerOutward = 0.018;
  const outerOutward = innerOutward + depth;
  pushFacadePanel(sink, edge, along, (y0 + y1) / 2, width, y1 - y0, outerOutward, hex, tint);

  const left = along - width / 2;
  const right = along + width / 2;
  const li0 = facadePoint3(edge, left, innerOutward, y0);
  const lo0 = facadePoint3(edge, left, outerOutward, y0);
  const lo1 = facadePoint3(edge, left, outerOutward, y1);
  const li1 = facadePoint3(edge, left, innerOutward, y1);
  pushQuadFacing(
    sink,
    li0[0], li0[1], li0[2],
    lo0[0], lo0[1], lo0[2],
    lo1[0], lo1[1], lo1[2],
    li1[0], li1[1], li1[2],
    -edge.ux, 0, -edge.uz,
    hex,
    tint * 0.88,
  );

  const ri0 = facadePoint3(edge, right, innerOutward, y0);
  const ro0 = facadePoint3(edge, right, outerOutward, y0);
  const ro1 = facadePoint3(edge, right, outerOutward, y1);
  const ri1 = facadePoint3(edge, right, innerOutward, y1);
  pushQuadFacing(
    sink,
    ri0[0], ri0[1], ri0[2],
    ri1[0], ri1[1], ri1[2],
    ro1[0], ro1[1], ro1[2],
    ro0[0], ro0[1], ro0[2],
    edge.ux, 0, edge.uz,
    hex,
    tint * 0.82,
  );
}

function pushHorizontalOrientedQuad(
  sink: GeometrySink,
  cx: number,
  cz: number,
  ux: number,
  uz: number,
  nx: number,
  nz: number,
  width: number,
  depth: number,
  y: number,
  hex: number,
  tint = 1,
  normalSign = 1,
): void {
  const uxh = (ux * width) / 2;
  const uzh = (uz * width) / 2;
  const nxh = (nx * depth) / 2;
  const nzh = (nz * depth) / 2;
  pushQuadFacing(
    sink,
    cx - uxh - nxh, y, cz - uzh - nzh,
    cx + uxh - nxh, y, cz + uzh - nzh,
    cx + uxh + nxh, y, cz + uzh + nzh,
    cx - uxh + nxh, y, cz - uzh + nzh,
    0, normalSign, 0,
    hex,
    tint,
  );
}

function pushFacadeSteps(
  sink: GeometrySink,
  edge: FacadeEdge,
  along: number,
  width: number,
  steps: number,
  hex: number,
): void {
  const rise = 0.15;
  const treadDepth = 0.42;
  for (let layer = 1; layer <= steps; layer += 1) {
    const inner = (steps - layer) * treadDepth;
    const outer = inner + treadDepth;
    const y = layer * rise;
    const stepWidth = width + (steps - layer) * 0.14;
    const [cx, cz] = facadePoint(edge, along, (inner + outer) / 2);
    pushHorizontalOrientedQuad(sink, cx, cz, edge.ux, edge.uz, edge.nx, edge.nz, stepWidth, outer - inner, y, hex, 1.02 - layer * 0.025);
    const [rx, rz] = facadePoint(edge, along, outer);
    const halfW = stepWidth / 2;
    const lx = rx - edge.ux * halfW;
    const lz = rz - edge.uz * halfW;
    const rrX = rx + edge.ux * halfW;
    const rrZ = rz + edge.uz * halfW;
    pushQuadFacing(sink, lx, (layer - 1) * rise, lz, rrX, (layer - 1) * rise, rrZ, rrX, y, rrZ, lx, y, lz, edge.nx, 0, edge.nz, hex, 0.94);
  }
}

function pushFacadeSill(
  sink: GeometrySink,
  edge: FacadeEdge,
  along: number,
  y0: number,
  width: number,
  hex: number,
): void {
  const height = 0.1;
  const depth = 0.16;
  const [cx, cz] = facadePoint(edge, along, depth / 2);
  pushHorizontalOrientedQuad(sink, cx, cz, edge.ux, edge.uz, edge.nx, edge.nz, width, depth, y0 + height, hex, 1.04);
  pushFacadePanel(sink, edge, along, y0 + height / 2, width, height, depth, hex, 0.95);
}

function pushPerimeterBand(
  sink: GeometrySink,
  ring: readonly Vec2[],
  y0: number,
  y1: number,
  hex: number,
  outset: number,
  tint = 1,
  facing = 1,
): void {
  for (const edge of collectFacadeEdges(ring, facing)) {
    if (edge.length < 1.4) continue;
    const ax = edge.ax + edge.nx * outset;
    const az = edge.az + edge.nz * outset;
    const bx = edge.bx + edge.nx * outset;
    const bz = edge.bz + edge.nz * outset;
    pushQuadFacing(sink, ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y1, az, edge.nx, 0, edge.nz, hex, tint);
  }
}

function pushPerimeterCoping(
  sink: GeometrySink,
  ring: readonly Vec2[],
  y: number,
  hex: number,
  outset: number,
  depth: number,
  tint = 1,
  facing = 1,
): void {
  for (const edge of collectFacadeEdges(ring, facing)) {
    if (edge.length < 1.4) continue;
    const [cx, cz] = facadePoint(edge, 0, outset);
    pushHorizontalOrientedQuad(sink, cx, cz, edge.ux, edge.uz, edge.nx, edge.nz, edge.length + 0.1, depth, y, hex, tint);
  }
}

function pushHorizontalEdgeStrip(
  sink: GeometrySink,
  edge: FacadeEdge,
  y: number,
  width: number,
  outward: number,
  depth: number,
  hex: number,
  tint = 1,
  normalSign = 1,
): void {
  const [cx, cz] = facadePoint(edge, 0, outward);
  pushHorizontalOrientedQuad(sink, cx, cz, edge.ux, edge.uz, edge.nx, edge.nz, width, depth, y, hex, tint, normalSign);
}

function pushPerimeterHorizontalStrip(
  sink: GeometrySink,
  ring: readonly Vec2[],
  y: number,
  outward: number,
  depth: number,
  hex: number,
  tint = 1,
  facing = 1,
  normalSign = 1,
): void {
  for (const edge of collectFacadeEdges(ring, facing)) {
    if (edge.length < 1.4) continue;
    pushHorizontalEdgeStrip(sink, edge, y, edge.length + 0.08, outward, depth, hex, tint, normalSign);
  }
}

function pushDetailHorizontalStrip(
  sink: GeometrySink,
  edges: readonly FacadeEdge[],
  style: ArchitectureDetailStyle,
  primary: FacadeEdge | undefined,
  y: number,
  outward: number,
  depth: number,
  hex: number,
  tint = 1,
  normalSign = 1,
): void {
  for (const edge of orderedDetailEdges(edges, style, primary)) {
    const inset = Math.min(0.32, edge.length * 0.06);
    const width = edge.length - inset * 2;
    if (width < 1.2) continue;
    pushHorizontalEdgeStrip(sink, edge, y, width, outward, depth, hex, tint, normalSign);
  }
}

function trimColor(facade: ResolvedFacade, building: WorldBuilding, style: ArchitectureDetailStyle): number {
  switch (facade.trim) {
    case "painted-white":
      return style === "classical" ? COLUMN_WHITE : JEFFERSON_TRIM;
    case "stone":
      return STONE;
    case "concrete":
      return CONCRETE;
    case "metal":
      return 0x56616a;
    case "brick":
      return building.material === "brick" ? BRICK_DARK : CONCRETE;
    case "none":
      return building.material === "brick" ? BRICK_DARK : CONCRETE;
  }
}

function chooseStyle(building: WorldBuilding, area: number, facade?: ResolvedFacade): ArchitectureDetailStyle | null {
  if (building.kind === "athletics" && building.roof === "custom") return null;
  if (facade && building.architecture) {
    if (facade.typology === "georgian-revival" && isMccormickGeorgianDorm(building.id)) return "residential";
    switch (facade.typology) {
      case "jeffersonian":
      case "classical-academic":
      case "georgian-revival":
      case "corner-storefront":
        return "classical";
      case "terrace-range":
      case "residential-college":
      case "small-house":
        return "residential";
      case "postwar-modern":
      case "contemporary":
      case "medical-campus":
        return "ribbon";
      case "parking":
      case "athletic":
      case "utilitarian":
      case "generic":
        return "sparse";
    }
  }
  if (building.kind === "parking") return "sparse";
  if (building.material === "glass" || building.kind === "commercial") return "ribbon";
  if (
    building.kind === "academic" ||
    building.kind === "religious" ||
    building.kind === "landmark" ||
    building.material === "white"
  ) {
    return "classical";
  }
  if (building.kind === "medical" || building.kind === "athletics") return building.material === "concrete" ? "ribbon" : "sparse";
  if (building.kind === "residential" || building.material === "brick") return "residential";
  if (building.material === "concrete") return area > 80 ? "ribbon" : "sparse";
  if (area >= 42 && building.height >= 5.2) return "sparse";
  return null;
}

function windowSpec(style: ArchitectureDetailStyle, facade?: ResolvedFacade, mccormickDormitory = false): {
  spacing: number;
  width: number;
  height: number;
  minEdge: number;
  edgeLimit: number;
  maxPerEdge: number;
  skipChance: number;
} {
  const base = (() => {
    switch (style) {
      case "classical":
        return { spacing: 2.65, width: 1.02, height: 1.66, minEdge: 4.2, edgeLimit: 99, maxPerEdge: 12, skipChance: 0 };
      case "residential":
        return { spacing: 3.05, width: 0.86, height: 1.24, minEdge: 4.4, edgeLimit: 3, maxPerEdge: 4, skipChance: 0.06 };
      case "ribbon":
        return { spacing: 2.85, width: 2.12, height: 1.34, minEdge: 5, edgeLimit: 4, maxPerEdge: 10, skipChance: 0 };
      case "sparse":
        return { spacing: 3.8, width: 0.78, height: 1.08, minEdge: 4.8, edgeLimit: 2, maxPerEdge: 3, skipChance: 0.16 };
    }
  })();
  if (!facade) return base;
  const opening = facade.opening;
  const sparse = opening === "sparse" || opening === "blank" || facade.typology === "utilitarian" || facade.typology === "athletic";
  return {
    spacing: clamp(facade.bayPitch, 2.1, 6.4),
    width: clamp(facade.windowWidth, 0.55, opening === "curtain" || opening === "ribbon" ? 3.4 : 1.7),
    height: clamp(facade.windowHeight, 0.72, opening === "curtain" ? 2.7 : 2.1),
    minEdge: sparse ? 5.0 : base.minEdge,
    edgeLimit: sparse ? Math.min(base.edgeLimit, 2) : mccormickDormitory && style === "residential" ? 4 : base.edgeLimit,
    maxPerEdge: sparse ? Math.min(base.maxPerEdge, 3) : mccormickDormitory && style === "residential" ? 7 : base.maxPerEdge,
    skipChance: opening === "blank" ? 0.9 : sparse ? Math.max(base.skipChance, 0.2) : mccormickDormitory && style === "residential" ? 0 : base.skipChance,
  };
}

export function geometricOpeningGridPhase(
  building: WorldBuilding,
  ring: readonly Vec2[],
  edgeLength: number,
): number {
  const facade = resolveFacade(building);
  const style = chooseStyle(building, Math.abs(signedArea(ring)), facade);
  if (!style) return 0;
  const mccormickDormitory = facade.typology === "georgian-revival" && isMccormickGeorgianDorm(building.id);
  const spec = windowSpec(style, facade, mccormickDormitory);
  if (edgeLength < spec.minEdge) return 0;
  const endInset = Math.min(style === "classical" ? 1.25 : 0.9, edgeLength * 0.17);
  const usable = edgeLength - endInset * 2;
  if (usable < spec.width + 0.35) return 0;
  const bays = clamp(Math.floor((usable - spec.width) / spec.spacing) + 1, 1, spec.maxPerEdge);
  return bays % 2 === 0 ? spec.spacing / 2 : 0;
}

export function proceduralOpeningEdgeEligible(
  building: WorldBuilding,
  ring: readonly Vec2[],
  edgeLength: number,
): boolean {
  if (!usesEvidenceBackedGeometricOpenings(building)) return true;
  const facade = resolveFacade(building);
  const style = chooseStyle(building, Math.abs(signedArea(ring)), facade);
  if (!style) return false;
  const spec = windowSpec(style, facade, true);
  if (edgeLength < spec.minEdge) return false;
  const endInset = Math.min(style === "classical" ? 1.25 : 0.9, edgeLength * 0.17);
  const usable = edgeLength - endInset * 2;
  return usable >= spec.width + 0.35;
}

function orderedDetailEdges(
  edges: readonly FacadeEdge[],
  style: ArchitectureDetailStyle,
  primary: FacadeEdge | undefined,
): FacadeEdge[] {
  const limit = style === "classical" ? 4 : style === "ribbon" ? 3 : style === "residential" ? 2 : 1;
  const minLength = style === "sparse" ? 3.6 : 4.1;
  return [...edges]
    .filter((edge) => edge.length >= minLength)
    .sort((a, b) => {
      const aPrimary = primary && a.index === primary.index ? 0 : 1;
      const bPrimary = primary && b.index === primary.index ? 0 : 1;
      if (aPrimary !== bPrimary) return aPrimary - bPrimary;
      return b.length - a.length;
    })
    .slice(0, limit);
}

function pushBaseAndFloorCourses(
  solid: GeometrySink,
  building: WorldBuilding,
  edges: readonly FacadeEdge[],
  height: number,
  style: ArchitectureDetailStyle,
  primary: FacadeEdge | undefined,
  facade?: ResolvedFacade,
  omitEdgeIndex?: number,
  openingPlan?: FacadeOpeningPlan | null,
): { baseCourses: number; floorCourses: number } {
  const detailEdges = orderedDetailEdges(edges, style, primary).filter((edge) => edge.index !== omitEdgeIndex);
  if (detailEdges.length === 0) return { baseCourses: 0, floorCourses: 0 };

  const masonry = building.material === "brick" || building.kind === "landmark";
  const utilitarian = facade?.typology === "utilitarian" || facade?.typology === "generic" || facade?.typology === "athletic";
  const plinthHeight = facade?.typology === "corner-storefront" ? 0.68 : style === "classical" ? 0.82 : style === "ribbon" ? 0.58 : style === "residential" ? 0.56 : utilitarian ? 0.34 : 0.42;
  const baseHex = masonry ? BRICK_DARK : building.material === "white" ? STONE : CONCRETE;
  const capHex = facade ? trimColor(facade, building, style) : masonry || building.material === "white" ? STONE : CONCRETE;
  const courseHex = masonry ? MASONRY_SHADOW : facade?.trim === "metal" ? 0x4f575e : baseHex;
  const floors = floorCountFor(building, height, style, facade);
  const floorPitch = floorPitchFor(building, height, style, facade);
  const firstCenter = 1.76;
  const tier = detailTier(facade);
  const rich = richDetail(tier);
  let baseCourses = 0;
  let floorCourses = 0;

  const pushCoursePanelAvoidingMeasuredOwners = (
    edge: FacadeEdge,
    centerY: number,
    width: number,
    stripHeight: number,
    outward: number,
    hex: number,
    tint: number,
  ): void => {
    const measuredOwners = (openingPlan?.edges.find((candidate) => candidate.edgeIndex === edge.index)?.openings ?? [])
      .filter((opening) => opening.key.includes(":measured-engineering-way:") && (opening.representation === "deep-geometric" || opening.representation === "applied-geometric"))
      .map((opening) => ({
        alongMeters: opening.alongMeters,
        widthMeters: opening.ownershipWidthMeters,
        y0Meters: opening.centerYMeters - opening.ownershipHeightMeters / 2,
        y1Meters: opening.centerYMeters + opening.ownershipHeightMeters / 2,
      }));
    if (measuredOwners.length === 0) {
      pushFacadePanel(solid, edge, 0, centerY, width, stripHeight, outward, hex, tint);
      return;
    }
    const halfWidth = width / 2;
    for (const interval of facadeWallIntervalsAtY(edge.length, measuredOwners, centerY, 0.055)) {
      const u0 = Math.max(interval.u0, -halfWidth);
      const u1 = Math.min(interval.u1, halfWidth);
      if (u1 - u0 < 0.24) continue;
      pushFacadePanel(solid, edge, (u0 + u1) / 2, centerY, u1 - u0, stripHeight, outward, hex, tint);
    }
  };

  for (const edge of detailEdges) {
    const endInset = Math.min(style === "classical" ? 1.05 : 0.72, edge.length * 0.16);
    const width = edge.length - endInset * 2;
    if (width < 1.8) continue;
    pushCoursePanelAvoidingMeasuredOwners(edge, plinthHeight / 2 + 0.012, width, plinthHeight, 0.024, baseHex, masonry ? 0.82 : 0.88);
    pushCoursePanelAvoidingMeasuredOwners(edge, plinthHeight + 0.052, width + 0.08, 0.105, 0.052, capHex, 0.94);
    if (rich) {
      const hasMeasuredOwner = (openingPlan?.edges.find((candidate) => candidate.edgeIndex === edge.index)?.openings ?? [])
        .some((opening) => opening.key.includes(":measured-engineering-way:") && opening.representation === "deep-geometric");
      if (!hasMeasuredOwner) pushHorizontalEdgeStrip(solid, edge, plinthHeight + 0.106, width + 0.12, 0.066, 0.14, capHex, 1.02);
    }
    baseCourses += 1;

    for (let floor = 1; floor < floors; floor += 1) {
      if (tier === "low" || (tier === "medium" && floor % 2 === 0)) continue;
      const y = firstCenter + (floor - 0.5) * floorPitch;
      if (y < plinthHeight + 0.34 || y > height - 0.82) continue;
      const lineHeight = style === "classical" ? 0.068 : style === "ribbon" ? 0.075 : 0.056;
      pushCoursePanelAvoidingMeasuredOwners(edge, y, width, lineHeight, 0.034, courseHex, masonry ? 0.78 : 0.84);
      floorCourses += 1;
    }
  }
  return { baseCourses, floorCourses };
}

function pushDetailBand(
  solid: GeometrySink,
  edges: readonly FacadeEdge[],
  style: ArchitectureDetailStyle,
  primary: FacadeEdge | undefined,
  y0: number,
  y1: number,
  hex: number,
  outset: number,
  tint = 1,
): void {
  for (const edge of orderedDetailEdges(edges, style, primary)) {
    const inset = Math.min(0.32, edge.length * 0.06);
    const width = edge.length - inset * 2;
    if (width < 1.2) continue;
    pushFacadePanel(solid, edge, 0, (y0 + y1) / 2, width, y1 - y0, outset, hex, tint);
  }
}

function windowBudget(style: ArchitectureDetailStyle, area: number, facade?: ResolvedFacade, mccormickDormitory = false): number {
  const base = (() => {
    switch (style) {
      case "classical":
        return clamp(Math.round(area / 42), 8, 36);
      case "residential":
        return clamp(Math.round(area / 30), 3, 7);
      case "ribbon":
        return clamp(Math.round(area / 55), 6, 28);
      case "sparse":
        return clamp(Math.round(area / 70), 2, 5);
    }
  })();
  if (!facade) return base;
  if (mccormickDormitory && facade.typology === "georgian-revival") return clamp(Math.round(area / 28), 14, 28);
  if (facade.opening === "blank") return 0;
  if (facade.opening === "sparse") return clamp(Math.round(area / 105), 1, 4);
  if (facade.typology === "corner-storefront") return clamp(Math.round(area / 48), 4, 18);
  if (facade.typology === "jeffersonian" || facade.typology === "classical-academic") return clamp(Math.round(area / 34), 8, 42);
  if (facade.typology === "postwar-modern" || facade.typology === "medical-campus") return clamp(Math.round(area / 48), 6, 34);
  if (facade.typology === "contemporary") return clamp(Math.round(area / 60), 5, 26);
  return base;
}

function glassHex(rng: () => number): { hex: number; tint: number } {
  const hex = GLASS_PALETTE[Math.floor(rng() * GLASS_PALETTE.length)]!;
  return { hex, tint: 0.9 + rng() * 0.22 };
}

interface StorefrontLotBay {
  centerMeters: number;
  lotWidthMeters: number;
  openingWidthMeters: number;
}

/**
 * Derived narrow-lot rhythm for Corner storefront rows. The lot count comes
 * from the measured street-edge length and evidenced bay pitch; only the
 * bounded width variation is deterministic inference, avoiding invented party
 * walls or copied tenant dimensions while keeping merged OSM rows from reading
 * as one uniform extrusion.
 */
function storefrontLotBays(edgeLength: number, bayPitch: number, seedKey: string): StorefrontLotBay[] {
  const endInset = Math.min(0.62, edgeLength * 0.08);
  const usable = edgeLength - endInset * 2;
  const count = clamp(Math.floor(usable / Math.max(2.7, bayPitch)), 1, 8);
  if (!Number.isFinite(usable) || usable < 1.8 || count < 1) return [];
  const rng = mulberry32(hashString(`${seedKey}:narrow-lots`));
  const weights = Array.from({ length: count }, () => 0.86 + rng() * 0.28);
  const weightTotal = weights.reduce((sum, weight) => sum + weight, 0);
  const bays: StorefrontLotBay[] = [];
  let cursor = -usable / 2;
  for (let index = 0; index < count; index += 1) {
    const lotWidth = (usable * weights[index]!) / weightTotal;
    const center = cursor + lotWidth / 2;
    const widthFactor = 0.7 + rng() * 0.08;
    bays.push({
      centerMeters: Number(center.toFixed(5)),
      lotWidthMeters: Number(lotWidth.toFixed(5)),
      openingWidthMeters: Number(clamp(lotWidth * widthFactor, 1.65, 2.92).toFixed(5)),
    });
    cursor += lotWidth;
  }
  return bays;
}

function selectiveDepthTargets(facade: ResolvedFacade): { punched: number; storefront: number; entrance: number } {
  if (facade.confidence === "explicit" || facade.confidence === "manual") {
    return { punched: 0.16, storefront: 0.34, entrance: 0.56 };
  }
  if (facade.confidence === "inferred") {
    return { punched: 0.12, storefront: 0.28, entrance: 0.44 };
  }
  return { punched: 0.12, storefront: 0.2, entrance: 0.25 };
}

function selectivePunchedFrameSpec(facade: ResolvedFacade, width: number): {
  sideArchitrave: boolean;
  meetingRail: boolean;
  verticalMullion: boolean;
  triangles: number;
} {
  // Ordinary houses and terrace ranges read as masonry jambs with a lintel,
  // sill, and double-hung meeting rail. Reserve projecting side architraves for
  // collegiate/classical fabric; wide apertures receive a slim center mullion.
  const sideArchitrave = facade.typology === "jeffersonian" ||
    facade.typology === "classical-academic" ||
    facade.typology === "residential-college";
  const meetingRail = true;
  const verticalMullion = width >= 1.05;
  return {
    sideArchitrave,
    meetingRail,
    verticalMullion,
    triangles: 4 + (sideArchitrave ? 4 : 0) + (meetingRail ? 2 : 0) + (verticalMullion ? 2 : 0),
  };
}

function selectiveOpeningMetadata(
  building: WorldBuilding,
  edge: FacadeEdge,
  facade: ResolvedFacade,
  key: string,
  kind: SelectiveDepthOpeningKind,
  along: number,
  width: number,
  y0: number,
  y1: number,
  depth: number,
  framed = false,
): SelectiveDepthOpeningMetadata {
  const frameTriangles = kind === "punched" ? selectivePunchedFrameSpec(facade, width).triangles : framed ? 6 : 0;
  return {
    buildingId: building.id,
    edgeIndex: edge.index,
    key,
    kind,
    confidence: facade.confidence,
    alongMeters: Number(along.toFixed(5)),
    widthMeters: Number(width.toFixed(5)),
    y0Meters: Number(y0.toFixed(5)),
    y1Meters: Number(y1.toFixed(5)),
    exteriorFinishPlaneMeters: 0,
    glassPlaneMeters: Number((-depth).toFixed(5)),
    signedRevealDepthMeters: Number(depth.toFixed(5)),
    jambTriangles: 4,
    headTriangles: 2,
    sillTriangles: 2,
    frameTriangles,
    solidTriangles: 8 + frameTriangles,
    glassTriangles: 2,
    wallSubdivisionMode: SELECTIVE_DEPTH_WALL_SUBDIVISION_MODE,
    finishFrameMode: SELECTIVE_DEPTH_FINISH_FRAME_MODE,
    shaderReconciliationMode: SELECTIVE_DEPTH_SHADER_RECONCILIATION_MODE,
  };
}

export type SelectiveDepthEligibilityCode =
  | "active"
  | "not-in-cohort"
  | "missing-architecture"
  | "courtyard-or-holed-footprint"
  | "missing-front-edge"
  | "fallback-evidence"
  | "unsupported-typology-opening"
  | "unsupported-entrance-treatment"
  | "insufficient-height"
  | "front-edge-too-short";

export interface SelectiveDepthEligibility {
  code: SelectiveDepthEligibilityCode;
  active: boolean;
  mode: SelectiveDepthMode | null;
  reason: string | null;
}

const SELECTIVE_DEPTH_MIN_HEIGHT = 5;
const SELECTIVE_DEPTH_MIN_EDGE_LENGTH = 10;
const SELECTIVE_DEPTH_ANCHOR_MIN_EDGE_LENGTH = 8;
const SELECTIVE_DEPTH_PUNCHED_TYPOLOGIES = new Set<ResolvedFacade["typology"]>([
  "jeffersonian",
  "classical-academic",
  "terrace-range",
  "georgian-revival",
  "residential-college",
  "small-house",
]);

function selectiveDepthModeFor(facade: ResolvedFacade): SelectiveDepthMode | null {
  if (facade.typology === "corner-storefront" && facade.opening === "storefront" && facade.groundFloor === "storefront") return "storefront";
  if (SELECTIVE_DEPTH_PUNCHED_TYPOLOGIES.has(facade.typology) && facade.opening === "punched" && facade.groundFloor === "punched") return "punched-masonry";
  return null;
}

function selectiveDepthEligibility(code: SelectiveDepthEligibilityCode, mode: SelectiveDepthMode | null, reason: string | null): SelectiveDepthEligibility {
  return { code, active: code === "active", mode, reason };
}

export function evaluateSelectiveDepthEligibility(
  building: WorldBuilding,
  ring: readonly Vec2[],
  height: number,
  frontEdgeIndex?: number,
): SelectiveDepthEligibility {
  if (building.kind === "landmark" || building.landmarkId) {
    return selectiveDepthEligibility("not-in-cohort", null, "custom landmark reconstruction owns its facade depth outside the ordinary-fabric system");
  }
  if (!building.architecture) {
    return selectiveDepthEligibility("missing-architecture", null, "building has no non-fallback architecture classification");
  }
  if ((building.holes?.length ?? 0) > 0) {
    return selectiveDepthEligibility("courtyard-or-holed-footprint", null, "courtyard and holed footprints are out of scope for v2");
  }
  if (frontEdgeIndex === undefined) {
    return selectiveDepthEligibility("missing-front-edge", null, "no deterministic street-front edge was selected");
  }
  const facade = resolveFacade(building);
  const mode = selectiveDepthModeFor(facade);
  if (facade.confidence === "fallback") {
    return selectiveDepthEligibility("fallback-evidence", null, "fallback architecture evidence is never deepened");
  }
  if (!mode) {
    return selectiveDepthEligibility("unsupported-typology-opening", null, `unsupported ${facade.typology}/${facade.opening}/${facade.groundFloor} opening contract`);
  }
  if (mode === "punched-masonry" && facade.entrance !== "recessed" && facade.entrance !== "none") {
    return selectiveDepthEligibility("unsupported-entrance-treatment", mode, `unsupported punched-masonry entrance treatment ${facade.entrance}`);
  }
  if (mode === "storefront" && facade.entrance !== "storefront" && facade.entrance !== "recessed" && facade.entrance !== "none") {
    return selectiveDepthEligibility("unsupported-entrance-treatment", mode, `unsupported storefront entrance treatment ${facade.entrance}`);
  }
  if (height < SELECTIVE_DEPTH_MIN_HEIGHT) {
    return selectiveDepthEligibility("insufficient-height", mode, `height ${height.toFixed(2)}m is below ${SELECTIVE_DEPTH_MIN_HEIGHT}m`);
  }
  const edges = collectFacadeEdges(ring);
  const edge = edges.find((candidate) => candidate.index === frontEdgeIndex);
  if (!edge) {
    return selectiveDepthEligibility("missing-front-edge", mode, `front edge index ${frontEdgeIndex} is absent from the simplified ring`);
  }
  const minimumEdgeLength = ORDINARY_FABRIC_DEPTH_COHORT_ENTRIES.some((entry) => entry.buildingId === building.id)
    ? SELECTIVE_DEPTH_ANCHOR_MIN_EDGE_LENGTH
    : SELECTIVE_DEPTH_MIN_EDGE_LENGTH;
  if (edge.length < minimumEdgeLength) {
    return selectiveDepthEligibility("front-edge-too-short", mode, `front edge ${edge.length.toFixed(2)}m is below ${minimumEdgeLength}m`);
  }
  return selectiveDepthEligibility("active", mode, null);
}

export function planSelectiveDepthFacade(
  building: WorldBuilding,
  ring: readonly Vec2[],
  height: number,
  frontEdgeIndex?: number,
  entranceAlongMeters?: number,
): SelectiveDepthPlan | null {
  const eligibility = evaluateSelectiveDepthEligibility(building, ring, height, frontEdgeIndex);
  if (!eligibility.active || !eligibility.mode || frontEdgeIndex === undefined) return null;
  const facade = resolveFacade(building);
  const edges = collectFacadeEdges(ring);
  const edge = edges.find((candidate) => candidate.index === frontEdgeIndex);
  if (!edge) return null;

  const style = chooseStyle(building, Math.abs(signedArea(ring)), facade) ?? "classical";
  const depths = selectiveDepthTargets(facade);
  const openings: SelectiveDepthOpeningMetadata[] = [];
  const keyPrefix = `${building.id}:e${edge.index}`;
  const cohortRole = ORDINARY_FABRIC_DEPTH_COHORT_ENTRIES.find((entry) => entry.buildingId === building.id)?.role ?? "existing-control";
  let entranceKey: string | null = null;

  if (eligibility.mode === "storefront") {
    const groundBays = storefrontLotBays(edge.length, facade.bayPitch, building.id);
    const groundTop = clamp(Math.min(3.28, facade.floorPitch, height * 0.54), 2.65, 3.35);
    const scaleY = groundTop / 3.28;
    const entryBay = entranceAlongMeters === undefined
      ? Math.floor(groundBays.length / 2)
      : groundBays.reduce((best, bay, index) => (
        Math.abs(bay.centerMeters - entranceAlongMeters) < Math.abs((groundBays[best]?.centerMeters ?? 0) - entranceAlongMeters) ? index : best
      ), 0);
    const entranceSupported = facade.entrance === "storefront" || facade.entrance === "recessed";

    for (let bay = 0; bay < groundBays.length; bay += 1) {
      const lot = groundBays[bay]!;
      const along = lot.centerMeters;
      const width = lot.openingWidthMeters;
      const isEntry = entranceSupported && bay === entryBay;
      const key = `${keyPrefix}:${isEntry ? "entrance" : "storefront"}-bay-${bay}`;
      openings.push(selectiveOpeningMetadata(
        building,
        edge,
        facade,
        key,
        isEntry ? "entrance" : "storefront",
        along,
        width,
        isEntry ? 0.07 : 0.66 * scaleY,
        2.7 * scaleY,
        isEntry ? depths.entrance : depths.storefront,
      ));
      if (isEntry) entranceKey = key;
    }

    const spec = windowSpec(style, facade);
    const floors = floorCountFor(building, height, style, facade);
    const floorPitch = floorPitchFor(building, height, style, facade);
    const upperInset = Math.min(1.25, edge.length * 0.17);
    const upperUsable = edge.length - upperInset * 2;
    const upperBays = clamp(Math.floor((upperUsable - spec.width) / spec.spacing) + 1, 1, spec.maxPerEdge);
    const upperFirst = -((upperBays - 1) * spec.spacing) / 2;
    const area = Math.abs(signedArea(ring));
    const upperCostCap = cohortRole === "manual-storefront-anchor" ? 6 : 4;
    const upperAllowanceFactor = cohortRole === "manual-storefront-anchor" ? 0.55 : 0.35;
    const upperAllowance = clamp(Math.ceil(windowBudget(style, area, facade) * upperAllowanceFactor), 2, upperCostCap);
    const upperFloorCount = Math.max(1, floors - 1);
    const upperColumnCount = clamp(Math.ceil(upperAllowance / upperFloorCount), 1, upperBays);
    const upperColumns = evenlyDistributedBayIndices(upperBays, upperColumnCount);
    let upperPlaced = 0;
    for (let floor = 1; floor < floors && upperPlaced < upperAllowance; floor += 1) {
      for (const bay of upperColumns) {
        if (upperPlaced >= upperAllowance) break;
        let centerY = 1.76 + floor * floorPitch + 0.16;
        centerY = Math.min(centerY, height - 0.76 - spec.height / 2);
        if (centerY - spec.height / 2 < 0.82) continue;
        const along = upperFirst + bay * spec.spacing;
        openings.push(selectiveOpeningMetadata(
          building,
          edge,
          facade,
          `${keyPrefix}:punched-f${floor}-bay-${bay}`,
          "punched",
          along,
          spec.width,
          centerY - spec.height / 2,
          centerY + spec.height / 2,
          depths.punched,
        ));
        upperPlaced += 1;
      }
    }
  } else {
    const spec = windowSpec(style, facade);
    const floors = floorCountFor(building, height, style, facade);
    const floorPitch = floorPitchFor(building, height, style, facade);
    const endInset = Math.min(1.25, edge.length * 0.17);
    const usable = edge.length - endInset * 2;
    const bays = clamp(Math.floor((usable - spec.width) / spec.spacing) + 1, 1, spec.maxPerEdge);
    const first = -((bays - 1) * spec.spacing) / 2;
    const area = Math.abs(signedArea(ring));
    const baseWindowBudget = windowBudget(style, area, facade);
    // Mirror the derived Corner small-house rhythm used by the surface-detail
    // path. The count is still bounded by facade area/typology; selective depth
    // only decides which of those evidenced windows become true reveals.
    const effectiveWindowBudget = isCornerUrbanFabricRing(ring) && facade.typology === "small-house"
      ? Math.max(baseWindowBudget, clamp(Math.round(area / 24), 4, 9))
      : baseWindowBudget;
    const windowAllowance = isCornerUrbanFabricRing(ring) && facade.typology === "small-house"
      ? clamp(Math.ceil(effectiveWindowBudget * 0.42), 3, 4)
      : clamp(Math.ceil(effectiveWindowBudget * 0.28), 2, 3);
    const includeEntrance = facade.entrance === "recessed";
    const entryBay = entranceAlongMeters === undefined
      ? Math.floor(bays / 2)
      : clamp(Math.round((entranceAlongMeters - first) / spec.spacing), 0, bays - 1);
    let entryAlong = first + entryBay * spec.spacing;
    let entryWidth = 0;

    if (includeEntrance) {
      const entrance = entranceSpec(style, facade);
      entryWidth = Math.min(entrance.width, spec.spacing * 0.66);
      if (entranceAlongMeters !== undefined) {
        const entryLimit = Math.max(0, edge.length / 2 - entryWidth / 2 - 0.42);
        entryAlong = clamp(entranceAlongMeters, -entryLimit, entryLimit);
      }
      const key = `${keyPrefix}:entrance-bay-${entryBay}`;
      openings.push(selectiveOpeningMetadata(
        building,
        edge,
        facade,
        key,
        "entrance",
        entryAlong,
        entryWidth,
        0.07,
        Math.min(entrance.height, height - 0.72),
        depths.entrance,
        true,
      ));
      entranceKey = key;
    }

    if (usesRepetitiveTerraceBayDepthPilot(building, facade)) {
      // Hotels E/F pilot: convert the complete valid repetitive sash lattice
      // on the street/Lawn-facing edge, excluding only the evidenced entrance
      // bay. This deliberately uses the same firstCenterY and validity test as
      // the facade ownership census below. The previous +0.16 m exemplar offset made
      // upper rows fail reconciliation back onto that census, so the deep sash
      // openings were discarded before rendering even though their metadata
      // existed. Rows that cannot fit inside the measured wall height are
      // omitted instead of clamped onto a neighboring floor.
      for (let floor = 0; floor < floors; floor += 1) {
        const centerY = 1.76 + floor * floorPitch;
        if (centerY - spec.height / 2 < 0.82 || centerY + spec.height / 2 > height - 0.76) continue;
        for (let bay = 0; bay < bays; bay += 1) {
          const along = first + bay * spec.spacing;
          if (
            floor === 0 &&
            includeEntrance &&
            Math.abs(along - entryAlong) < entryWidth / 2 + spec.width / 2 + 0.34
          ) {
            continue;
          }
          const opening = selectiveOpeningMetadata(
            building,
            edge,
            facade,
            `${keyPrefix}:punched-f${floor}-bay-${bay}`,
            "punched",
            along,
            spec.width,
            centerY - spec.height / 2,
            centerY + spec.height / 2,
            depths.punched,
          );
          opening.repetitiveBayDepthPilot = REPETITIVE_TERRACE_BAY_DEPTH_PILOT.id;
          openings.push(opening);
        }
      }
    } else {
      // Distribute the bounded geometric allowance across the measured height.
      // The procedural/applied rhythm remains continuous behind it; these are
      // depth exemplars, not a replacement census of every opening.
      const baseRowAllowance = Math.floor(windowAllowance / floors);
      const extraRowAllowance = windowAllowance % floors;
      const maxRowAllowance = clamp(baseRowAllowance + (extraRowAllowance > 0 ? 1 : 0), 1, bays);
      const masterColumns = evenlyDistributedBayIndices(bays, maxRowAllowance);
      const selectMasterColumns = (count: number) => {
        if (count >= masterColumns.length) return masterColumns;
        if (count === 1) return [masterColumns[Math.floor((masterColumns.length - 1) / 2)]!];
        return Array.from({ length: count }, (_, index) => masterColumns[Math.round(index * (masterColumns.length - 1) / Math.max(1, count - 1))]!)
          .filter((bay, index, selected) => selected.indexOf(bay) === index);
      };
      let windowsPlaced = 0;
      for (let floor = 0; floor < floors && windowsPlaced < windowAllowance; floor += 1) {
        const rowAllowance = clamp(baseRowAllowance + (floor < extraRowAllowance ? 1 : 0), 1, maxRowAllowance);
        const columns = selectMasterColumns(rowAllowance);
        for (const bay of columns) {
          if (windowsPlaced >= windowAllowance) break;
          let centerY = 1.76 + floor * floorPitch + 0.16;
          centerY = Math.min(centerY, height - 0.76 - spec.height / 2);
          if (centerY - spec.height / 2 < 0.82) continue;
          const along = first + bay * spec.spacing;
          if (
            floor === 0 &&
            includeEntrance &&
            Math.abs(along - entryAlong) < entryWidth / 2 + spec.width / 2 + 0.34
          ) {
            continue;
          }
          openings.push(selectiveOpeningMetadata(
            building,
            edge,
            facade,
            `${keyPrefix}:punched-f${floor}-bay-${bay}`,
            "punched",
            along,
            spec.width,
            centerY - spec.height / 2,
            centerY + spec.height / 2,
            depths.punched,
          ));
          windowsPlaced += 1;
        }
      }
    }
  }

  openings.sort((a, b) => a.y0Meters - b.y0Meters || a.alongMeters - b.alongMeters || a.key.localeCompare(b.key));
  if (selectiveDepthOpeningsOverlap(edge.length, 0, height, openings)) return null;
  const triangulation = computeSelectiveDepthWallTriangulation(edge.length, 0, height, openings);
  const wallTriangles = triangulation.triangleCount;
  const wallTriangleDelta = wallTriangles - 2;
  const openingSolidTriangles = openings.reduce((sum, opening) => sum + opening.solidTriangles, 0);
  const openingGlazingTriangles = openings.reduce((sum, opening) => sum + opening.glassTriangles, 0);
  const frameTriangles = openings.reduce((sum, opening) => sum + opening.frameTriangles, 0);
  return {
    contractVersion: "ordinary-fabric-selective-depth-v2",
    buildingId: building.id,
    edgeIndex: edge.index,
    edgeEndpoints: [[edge.ax, edge.az], [edge.bx, edge.bz]],
    edgeLengthMeters: Number(edge.length.toFixed(5)),
    confidence: facade.confidence,
    mode: eligibility.mode,
    wallSubdivisionMode: SELECTIVE_DEPTH_WALL_SUBDIVISION_MODE,
    finishFrameMode: SELECTIVE_DEPTH_FINISH_FRAME_MODE,
    shaderReconciliationMode: SELECTIVE_DEPTH_SHADER_RECONCILIATION_MODE,
    openings,
    baselineWallTriangles: 2,
    wallTriangles,
    wallTriangleDelta,
    openingSolidTriangles,
    openingGlazingTriangles,
    frameTriangles,
    addedTriangles: wallTriangleDelta + openingSolidTriangles + openingGlazingTriangles,
    entranceKey,
  };
}

export function pushSelectiveDepthOpening(
  solid: GeometrySink,
  glazing: GeometrySink,
  edge: FacadeEdge,
  opening: SelectiveDepthOpeningMetadata,
  trimHex: number,
  glassOverride?: { hex: number; tint: number },
): void {
  const width = opening.widthMeters;
  const left = opening.alongMeters - width / 2;
  const right = opening.alongMeters + width / 2;
  const y0 = opening.y0Meters;
  const y1 = opening.y1Meters;
  const outer = opening.exteriorFinishPlaneMeters;
  const inner = opening.glassPlaneMeters;
  const depthTint = opening.kind === "punched" ? 0.78 : opening.kind === "entrance" ? 0.68 : 0.72;
  const returnHex = opening.kind === "punched" ? WINDOW_REVEAL : 0x252d31;
  // Continuous contact/occlusion cueing inside the true reveal depth.
  // Heads/jambs receive a deeper inner-to-outer gradient than sky-facing
  // sills. Because inner/outer values are constant along each planar quad,
  // the interpolation is affine and the shared triangle diagonal is seamless.
  const gradient = opening.kind === "punched"
    ? { jamb: 0.18, head: 0.19, sill: 0.1 }
    : opening.kind === "entrance"
      ? { jamb: 0.2, head: 0.22, sill: 0.11 }
      : { jamb: 0.17, head: 0.18, sill: 0.09 };
  // The former flat reveal tint is so dark that a restrained inner/outer
  // ratio quantizes away entirely on shaded masonry. Lift the whole reveal
  // response while preserving that modest ratio: the recess remains dark
  // masonry shadow, but its exterior arris is legible instead of merging
  // with the pane as one flat black rectangle.
  const revealLift = 2;
  const edgeTints = (base: number, strength: number): readonly [number, number] => [
    base * revealLift * (1 - strength / 2),
    base * revealLift * (1 + strength / 2),
  ];
  const leftTints = edgeTints(depthTint, gradient.jamb);
  const rightTints = edgeTints(depthTint * 0.94, gradient.jamb);
  const headTints = edgeTints(depthTint * 0.82, gradient.head);
  const sillTints = edgeTints(depthTint * 0.9, gradient.sill);

  const li0 = facadePoint3(edge, left, inner, y0);
  const lo0 = facadePoint3(edge, left, outer, y0);
  const lo1 = facadePoint3(edge, left, outer, y1);
  const li1 = facadePoint3(edge, left, inner, y1);
  pushQuadFacingVertexTints(
    solid,
    li0,
    lo0,
    lo1,
    li1,
    edge.ux, 0, edge.uz,
    returnHex,
    leftTints[0],
    leftTints[1],
    leftTints[1],
    leftTints[0],
  );

  const ri0 = facadePoint3(edge, right, inner, y0);
  const ro0 = facadePoint3(edge, right, outer, y0);
  const ro1 = facadePoint3(edge, right, outer, y1);
  const ri1 = facadePoint3(edge, right, inner, y1);
  pushQuadFacingVertexTints(
    solid,
    ri0,
    ri1,
    ro1,
    ro0,
    -edge.ux, 0, -edge.uz,
    returnHex,
    rightTints[0],
    rightTints[0],
    rightTints[1],
    rightTints[1],
  );

  const hli = facadePoint3(edge, left, inner, y1);
  const hri = facadePoint3(edge, right, inner, y1);
  const hro = facadePoint3(edge, right, outer, y1);
  const hlo = facadePoint3(edge, left, outer, y1);
  pushQuadFacingVertexTints(
    solid,
    hli,
    hri,
    hro,
    hlo,
    0, -1, 0,
    returnHex,
    headTints[0],
    headTints[0],
    headTints[1],
    headTints[1],
  );

  const sli = facadePoint3(edge, left, inner, y0);
  const slo = facadePoint3(edge, left, outer, y0);
  const sro = facadePoint3(edge, right, outer, y0);
  const sri = facadePoint3(edge, right, inner, y0);
  pushQuadFacingVertexTints(
    solid,
    sli,
    slo,
    sro,
    sri,
    0, 1, 0,
    returnHex,
    sillTints[0],
    sillTints[1],
    sillTints[1],
    sillTints[0],
  );

  if (opening.frameTriangles > 0) {
    const trimWidth = opening.kind === "entrance" ? 0.11 : 0.085;
    const trimOutward = outer + 0.018;
    const centerY = (y0 + y1) / 2;
    // Metadata owns the exact triangle contract. Six triangles on a punched
    // opening means lintel+sill+meeting rail without side architraves; ten or
    // more includes classical side architraves, and twelve adds a center
    // mullion on wide apertures.
    const sideArchitraves = opening.kind === "entrance" || opening.frameTriangles >= 10;
    if (sideArchitraves) {
      pushFacadePanel(solid, edge, left - trimWidth / 2, centerY, trimWidth, y1 - y0, trimOutward, trimHex, 0.96);
      pushFacadePanel(solid, edge, right + trimWidth / 2, centerY, trimWidth, y1 - y0, trimOutward, trimHex, 0.96);
    }
    pushFacadePanel(solid, edge, opening.alongMeters, y1 + trimWidth / 2, width + trimWidth * 2, trimWidth, trimOutward, trimHex, 0.98);
    if (opening.kind === "punched") {
      pushFacadePanel(solid, edge, opening.alongMeters, y0 - trimWidth / 2, width + trimWidth * 2.35, trimWidth * 1.05, trimOutward + 0.004, STONE, 0.98);
      const railWidth = 0.042;
      const railY = y0 + (y1 - y0) * 0.54;
      pushFacadePanel(solid, edge, opening.alongMeters, railY, width, railWidth, inner + 0.012, trimHex, 0.9);
      if (width >= 1.05) {
        pushFacadePanel(solid, edge, opening.alongMeters, centerY, railWidth * 0.86, y1 - y0, inner + 0.012, trimHex, 0.88);
      }
    }
  }

  const rng = mulberry32(hashString(`${opening.key}:glass`));
  const glass = glassOverride ?? glassHex(rng);
  pushFacadePanel(
    glazing,
    edge,
    opening.alongMeters,
    (y0 + y1) / 2,
    width,
    y1 - y0,
    inner,
    glass.hex,
    glass.tint * (opening.kind === "punched" ? 0.92 : opening.kind === "entrance" ? 0.48 : 0.58),
  );
}

function pushSelectiveDepthOpenings(
  solid: GeometrySink,
  glazing: GeometrySink,
  edges: readonly FacadeEdge[],
  plan: SelectiveDepthPlan,
  trimHex: number,
): void {
  const edge = edges.find((candidate) => candidate.index === plan.edgeIndex);
  if (!edge) return;
  for (const opening of plan.openings) {
    pushSelectiveDepthOpening(solid, glazing, edge, opening, trimHex);
  }
}

function pushWindow(
  solid: GeometrySink,
  glazing: GeometrySink,
  edge: FacadeEdge,
  along: number,
  centerY: number,
  width: number,
  height: number,
  style: ArchitectureDetailStyle,
  rng: () => number,
  detailed = true,
  facade?: ResolvedFacade,
  building?: WorldBuilding,
  reallocateSideTrim = false,
): void {
  const glass = glassHex(rng);
  const ribbonTrim = facade && building ? trimColor(facade, building, style) : CONCRETE;
  const tier = detailTier(facade);
  const rich = richDetail(tier);
  const evidenceAlignedPunched = building !== undefined && usesEvidenceBackedGeometricOpenings(building);
  if (style === "sparse" || style === "ribbon") {
    if (style === "ribbon") {
      const glassOutward = 0.026;
      const outer = glassOutward + (rich ? APPLIED_WINDOW_REVEAL_DEPTH_RICH * 0.9 : APPLIED_WINDOW_REVEAL_DEPTH_MEDIUM * 0.9);
      pushWindowReveals(solid, edge, along, centerY, width, height, glassOutward, outer, ribbonTrim, rich ? 0.84 : 0.88);
      pushFacadePanel(glazing, edge, along, centerY, width, height, glassOutward, glass.hex, glass.tint);
      pushFacadePanel(solid, edge, along, centerY + height / 2 + 0.08, width + 0.2, 0.08, outer + 0.012, ribbonTrim, 0.86);
      return;
    }
    pushFacadePanel(solid, edge, along, centerY, width + 0.12, height + 0.12, 0.026, WINDOW_REVEAL, 0.72);
    pushFacadePanel(glazing, edge, along, centerY, width, height, 0.044, glass.hex, glass.tint);
    return;
  }

  if (tier === "low") {
    pushFacadePanel(solid, edge, along, centerY, width + 0.1, height + 0.1, 0.024, WINDOW_REVEAL, 0.7);
    pushFacadePanel(glazing, edge, along, centerY, width, height, 0.04, glass.hex, glass.tint * 0.9);
    return;
  }

  const trimTint = 0.94 + rng() * 0.08;
  const trim = facade && building ? trimColor(facade, building, style) : style === "classical" ? COLUMN_WHITE : JEFFERSON_TRIM;
  if (!detailed) {
    const glassOutward = 0.026;
    const outer = glassOutward + (evidenceAlignedPunched ? 0.012 : rich ? APPLIED_WINDOW_REVEAL_DEPTH_RICH * 0.75 : APPLIED_WINDOW_REVEAL_DEPTH_MEDIUM * 0.75);
    if (!evidenceAlignedPunched) pushWindowReveals(solid, edge, along, centerY, width, height, glassOutward, outer, trim, style === "classical" ? 0.86 : 0.88);
    pushFacadePanel(glazing, edge, along, centerY, width, height, glassOutward, glass.hex, glass.tint);
    pushFacadePanel(solid, edge, along, centerY + height / 2 + 0.07, width + 0.2, 0.09, outer + 0.008, trim, trimTint);
    if (style === "classical") {
      pushFacadeSill(solid, edge, along, centerY - height / 2 - 0.14, width + 0.34, STONE);
    } else {
      pushFacadePanel(solid, edge, along, centerY - height / 2 - 0.065, width + 0.25, 0.09, outer + 0.006, trim, 0.95);
    }
    return;
  }

  const trimWidth = style === "classical" ? 0.105 : 0.082;
  const glassOutward = 0.026;
  const outer = glassOutward + (evidenceAlignedPunched ? 0.012 : rich ? APPLIED_WINDOW_REVEAL_DEPTH_RICH : APPLIED_WINDOW_REVEAL_DEPTH_MEDIUM);

  if (!evidenceAlignedPunched) pushWindowReveals(solid, edge, along, centerY, width, height, glassOutward, outer, trim, style === "classical" ? 0.86 : 0.88);
  if (!evidenceAlignedPunched && !reallocateSideTrim) {
  pushFacadePanel(solid, edge, along - width / 2 - trimWidth / 2, centerY, trimWidth, height + trimWidth * 1.3, outer + 0.012, trim, trimTint);
  pushFacadePanel(solid, edge, along + width / 2 + trimWidth / 2, centerY, trimWidth, height + trimWidth * 1.3, outer + 0.012, trim, trimTint);
  }
  pushFacadePanel(solid, edge, along, centerY + height / 2 + trimWidth / 2, width + trimWidth * 2, trimWidth, outer + 0.012, trim, trimTint);
  pushFacadePanel(glazing, edge, along, centerY, width, height, glassOutward, glass.hex, glass.tint);

  if (style === "classical") {
    pushFacadeSill(solid, edge, along, centerY - height / 2 - 0.14, width + 0.34, STONE);
  } else {
    pushFacadePanel(solid, edge, along, centerY - height / 2 - 0.065, width + 0.25, 0.09, outer + 0.006, trim, 0.95);
  }
}

function entranceSpec(style: ArchitectureDetailStyle, facade?: ResolvedFacade): { width: number; height: number; steps: number } {
  if (facade?.entrance === "service") return { width: 1.05, height: 2.08, steps: 1 };
  if (facade?.entrance === "canopy") return { width: 1.9, height: 2.35, steps: 2 };
  if (facade?.entrance === "storefront") return { width: 1.18, height: 2.22, steps: 1 };
  if (style === "classical") return { width: 1.58, height: 2.42, steps: 3 };
  if (style === "ribbon") return { width: 1.9, height: 2.35, steps: 2 };
  return { width: 1.08, height: 2.08, steps: 2 };
}

function pushEntrance(
  solid: GeometrySink,
  glazing: GeometrySink,
  edge: FacadeEdge,
  style: ArchitectureDetailStyle,
  rng: () => number,
  facade?: ResolvedFacade,
  building?: WorldBuilding,
  alongOverride?: number,
  restrained = false,
): { along: number; width: number } {
  const spec = entranceSpec(style, facade);
  const requestedAlong = alongOverride ?? (style === "classical" || style === "ribbon" ? 0 : (rng() - 0.5) * Math.min(1.8, edge.length * 0.2));
  const alongLimit = Math.max(0, edge.length / 2 - spec.width / 2 - 0.72);
  const along = clamp(requestedAlong, -alongLimit, alongLimit);
  const centerY = spec.height / 2 + 0.03;
  const trim = facade && building ? trimColor(facade, building, style) : style === "sparse" ? CONCRETE : style === "residential" ? JEFFERSON_TRIM : COLUMN_WHITE;
  const doorHex = facade?.entrance === "storefront" || facade?.entrance === "canopy" ? GLASS : style === "residential" ? WOOD_AREA : DOOR_DARK;
  const tier = detailTier(facade);
  const rich = richDetail(tier);

  if (style === "sparse") {
    pushFacadePanel(solid, edge, along, centerY, spec.width + 0.16, spec.height + 0.12, 0.028, WINDOW_REVEAL, 0.72);
    pushFacadePanel(solid, edge, along, centerY, spec.width, spec.height, 0.046, doorHex, 0.88);
  } else {
    const outer = 0.028 + (rich ? APPLIED_ENTRANCE_REVEAL_DEPTH_RICH : APPLIED_ENTRANCE_REVEAL_DEPTH_MEDIUM);
    const trimWidth = style === "classical" ? 0.13 : 0.095;
    pushWindowReveals(solid, edge, along, centerY, spec.width, spec.height, 0.028, outer, trim, 0.86);
    pushFacadePanel(solid, edge, along - spec.width / 2 - trimWidth / 2, centerY, trimWidth, spec.height + trimWidth, outer + 0.012, trim, 0.98);
    pushFacadePanel(solid, edge, along + spec.width / 2 + trimWidth / 2, centerY, trimWidth, spec.height + trimWidth, outer + 0.012, trim, 0.98);
    pushFacadePanel(solid, edge, along, spec.height + trimWidth / 2 + 0.03, spec.width + trimWidth * 2, trimWidth, outer + 0.012, trim, 0.98);
    pushFacadePanel(solid, edge, along, centerY, spec.width, spec.height, 0.032, doorHex, 0.88);
    if (rich) pushFacadePanel(solid, edge, along, centerY, 0.026, spec.height * 0.88, 0.04, DOOR_DARK, 0.62);
  }

  if (style === "classical") {
    if (rich) {
      pushFacadePanel(glazing, edge, along, spec.height + 0.35, spec.width * 0.74, 0.42, 0.062, GLASS, 0.62);
      pushFacadePanel(solid, edge, along, spec.height + 0.35, 0.04, 0.42, 0.07, trim, 0.96);
      pushFacadeBox(solid, edge, along, spec.height + 0.18, spec.height + 0.43, spec.width + 0.78, 0.48, 0.018, trim, 0.98);
    }
    if (rich && facade?.entrance === "portico") {
      pushFacadeBox(solid, edge, along - spec.width / 2 - 0.28, 0.02, spec.height + 0.18, 0.18, 0.2, 0.018, trim, 0.98);
      pushFacadeBox(solid, edge, along + spec.width / 2 + 0.28, 0.02, spec.height + 0.18, 0.18, 0.2, 0.018, trim, 0.98);
      const pedimentWidth = spec.width + 1.02;
      const pedimentBase = spec.height + 0.43;
      const pedimentOut = 0.455;
      const pl = facadePoint3(edge, along - pedimentWidth / 2, pedimentOut, pedimentBase);
      const pr = facadePoint3(edge, along + pedimentWidth / 2, pedimentOut, pedimentBase);
      const pa = facadePoint3(edge, along, pedimentOut, pedimentBase + 0.42);
      pushTriFacing(solid, pl[0], pl[1], pl[2], pr[0], pr[1], pr[2], pa[0], pa[1], pa[2], edge.nx, 0, edge.nz, trim, 0.99);
    }
  } else if (style === "residential" && !restrained) {
    const hoodDepth = rich ? 0.46 : 0.3;
    const hoodWidth = spec.width + 0.5;
    const [hx, hz] = facadePoint(edge, along, 0.018 + hoodDepth / 2);
    pushHorizontalOrientedQuad(solid, hx, hz, edge.ux, edge.uz, edge.nx, edge.nz, hoodWidth, hoodDepth, spec.height + 0.22, JEFFERSON_TRIM, 0.97);
    if (rich) pushFacadePanel(solid, edge, along, spec.height + 0.13, hoodWidth, 0.18, 0.018 + hoodDepth, JEFFERSON_TRIM, 0.93);
  } else if (style === "ribbon") {
    if (rich) pushFacadePanel(glazing, edge, along, spec.height + 0.32, spec.width + 0.5, 0.44, 0.052, GLASS, 0.72);
    pushFacadeBox(solid, edge, along, spec.height + 0.12, spec.height + 0.28, spec.width + (rich ? 0.9 : 0.74), rich ? 0.58 : 0.36, 0.018, trim, 0.86);
  }

  pushFacadeSteps(solid, edge, along, spec.width + (style === "classical" ? 1.15 : 0.72), spec.steps, STONE);
  return { along, width: spec.width };
}

const SECONDARY_ENTRANCE_TYPOLOGIES = new Set([
  "jeffersonian",
  "classical-academic",
  "georgian-revival",
  "postwar-modern",
  "contemporary",
  "residential-college",
  "medical-campus",
  "utilitarian",
]);

function chooseRearFacadeEdge(edges: readonly FacadeEdge[], primary: FacadeEdge): FacadeEdge | undefined {
  let best: FacadeEdge | undefined;
  let bestDot = Infinity;
  for (const edge of edges) {
    if (edge.index === primary.index || edge.length < 4.8) continue;
    const dot = primary.nx * edge.nx + primary.nz * edge.nz;
    if (dot < bestDot) {
      bestDot = dot;
      best = edge;
    }
  }
  return best && bestDot < -0.35 ? best : undefined;
}

function allowsSecondaryEntrance(
  facade: ResolvedFacade | undefined,
  building: WorldBuilding,
  area: number,
  height: number,
): boolean {
  if (!facade || detailTier(facade) !== "high" || facade.entrance === "none") return false;
  if (area < 140 || height < 5.2) return false;
  if (building.kind === "parking" || building.kind === "athletics" || building.kind === "landmark") return false;
  return SECONDARY_ENTRANCE_TYPOLOGIES.has(facade.typology);
}

function pushSecondaryEntrance(
  solid: GeometrySink,
  edge: FacadeEdge,
  facade: ResolvedFacade,
  building: WorldBuilding,
): { along: number; width: number } {
  const width = facade.typology === "utilitarian" ? 1.16 : 0.98;
  const height = facade.typology === "utilitarian" ? 2.12 : 2.02;
  const centerY = height / 2 + 0.025;
  const trim = trimColor(facade, building, facade.typology === "utilitarian" ? "sparse" : "classical");
  const revealOuter = 0.026 + APPLIED_ENTRANCE_REVEAL_DEPTH_MEDIUM;
  pushWindowReveals(solid, edge, 0, centerY, width, height, 0.026, revealOuter, trim, 0.86);
  pushFacadePanel(solid, edge, 0, centerY, width, height, 0.03, facade.typology === "utilitarian" ? DOOR_DARK : WOOD_AREA, 0.86);
  pushFacadePanel(solid, edge, 0, height + 0.07, width + 0.24, 0.11, revealOuter + 0.008, trim, 0.9);
  pushFacadeSteps(solid, edge, 0, width + 0.46, 1, STONE);
  return { along: 0, width };
}

const BLANK_WALL_PILASTER_TYPOLOGIES = new Set([
  "generic",
  "utilitarian",
  "athletic",
  "postwar-modern",
  "contemporary",
]);

function blankWallPilasterColor(building: WorldBuilding): number {
  if (building.material === "brick" || building.kind === "landmark") return BRICK;
  if (building.material === "white") return TRIM_WHITE;
  return CONCRETE;
}

function blankWallSpanThreshold(facade: ResolvedFacade): number {
  const tier = detailTier(facade);
  if (tier === "high") return 24;
  if (tier === "medium") return 28;
  return 34;
}

function pushLargeBlankWallPilasters(
  solid: GeometrySink,
  building: WorldBuilding,
  edges: readonly FacadeEdge[],
  height: number,
  primary: FacadeEdge | undefined,
  facade: ResolvedFacade | undefined,
  entrance: { along: number; width: number } | null,
  secondaryEntrance: { edgeIndex: number; along: number; width: number } | null,
): number {
  if (!facade || facade.opening !== "blank" || height < 6.4) return 0;
  if (!BLANK_WALL_PILASTER_TYPOLOGIES.has(facade.typology)) return 0;
  const minSpan = blankWallSpanThreshold(facade);
  const largeEdges = [...edges]
    .filter((edge) => edge.length >= minSpan)
    .sort((a, b) => b.length - a.length)
    .slice(0, 2);
  if (largeEdges.length === 0) return 0;

  const tier = detailTier(facade);
  const depth = tier === "high" ? 0.17 : tier === "medium" ? 0.13 : 0.1;
  const hex = blankWallPilasterColor(building);
  const tint = building.material === "brick" || building.kind === "landmark" ? 0.93 : 0.9;
  const y0 = 0.08;
  const y1 = height - 0.16;
  if (y1 - y0 < 3.8) return 0;

  let placed = 0;
  for (const edge of largeEdges) {
    const endInset = clamp(edge.length * 0.025, 0.7, 1.2);
    const usable = edge.length - endInset * 2;
    if (usable < 16) continue;
    const pitch = clamp(facade.bayPitch, 5.2, 8.5);
    const panelCount = clamp(Math.round(usable / pitch), 3, 12);
    const panelWidth = usable / panelCount;
    const width = clamp(edge.length * 0.007, 0.32, 0.46);
    for (let panel = 1; panel < panelCount; panel += 1) {
      const along = -usable / 2 + panel * panelWidth;
      const conflictsWithEntrance = entrance !== null &&
        primary?.index === edge.index &&
        Math.abs(along - entrance.along) < entrance.width / 2 + width / 2 + 0.44;
      const conflictsWithSecondary = secondaryEntrance !== null &&
        secondaryEntrance.edgeIndex === edge.index &&
        Math.abs(along - secondaryEntrance.along) < secondaryEntrance.width / 2 + width / 2 + 0.44;
      if (conflictsWithEntrance || conflictsWithSecondary) continue;
      pushFacadePilaster(solid, edge, along, y0, y1, width, depth, hex, tint);
      placed += 1;
    }
  }
  return placed;
}

function facadeWallIntervalsAtY(
  edgeLength: number,
  openings: readonly Pick<SelectiveDepthOpeningMetadata, "alongMeters" | "widthMeters" | "y0Meters" | "y1Meters">[],
  y: number,
  clearance = 0.035,
): Array<{ u0: number; u1: number }> {
  const half = edgeLength / 2;
  const active = openings
    .filter((opening) => opening.y0Meters < y && opening.y1Meters > y)
    .map((opening) => ({
      x0: Math.max(-half, opening.alongMeters - opening.widthMeters / 2 - clearance),
      x1: Math.min(half, opening.alongMeters + opening.widthMeters / 2 + clearance),
    }))
    .filter((opening) => opening.x1 - opening.x0 > 1e-5)
    .sort((a, b) => a.x0 - b.x0 || a.x1 - b.x1);
  const merged: Array<{ x0: number; x1: number }> = [];
  for (const interval of active) {
    const last = merged[merged.length - 1];
    if (last && interval.x0 <= last.x1 + 1e-5) last.x1 = Math.max(last.x1, interval.x1);
    else merged.push({ ...interval });
  }
  const free: Array<{ u0: number; u1: number }> = [];
  let cursor = -half;
  for (const interval of merged) {
    if (interval.x0 - cursor > 1e-5) free.push({ u0: cursor, u1: interval.x0 });
    cursor = Math.max(cursor, interval.x1);
  }
  if (half - cursor > 1e-5) free.push({ u0: cursor, u1: half });
  return free;
}

function pushSelectiveStorefrontStreetwall(
  solid: GeometrySink,
  edge: FacadeEdge,
  plan: SelectiveDepthPlan,
  facade: ResolvedFacade,
  building: WorldBuilding,
  height: number,
  rng: () => number,
): { piers: number; awningBays: number } {
  const groundTop = clamp(Math.min(3.28, facade.floorPitch, height * 0.54), 2.65, 3.35);
  const scaleY = groundTop / 3.28;
  const y = (value: number) => value * scaleY;
  const trim = trimColor(facade, building, "classical");
  const masonry = building.material === "brick" ? BRICK_DARK : STOREFRONT_BULKHEAD;
  const groundOpenings = plan.openings
    .filter((opening) => opening.kind !== "punched")
    .sort((a, b) => a.alongMeters - b.alongMeters || a.key.localeCompare(b.key));
  const endInset = Math.min(0.62, edge.length * 0.08);
  const usable = edge.length - endInset * 2;
  let piers = 0;
  let awningBays = 0;

  for (const interval of facadeWallIntervalsAtY(edge.length, groundOpenings, y(0.34))) {
    const width = interval.u1 - interval.u0;
    if (width < 0.28) continue;
    pushFacadePanel(solid, edge, (interval.u0 + interval.u1) / 2, y(0.33), width, y(0.62), 0.035, masonry, 0.82);
  }
  pushFacadePanel(solid, edge, 0, y(2.86), usable + 0.08, y(0.1), 0.06, trim, 0.92);
  pushFacadePanel(solid, edge, 0, y(2.94), usable + 0.12, y(0.38), 0.052, STOREFRONT_SIGN, 0.86);
  pushFacadePanel(solid, edge, 0, y(3.18), usable + 0.18, y(0.12), 0.078, trim, 0.94);

  for (const opening of groundOpenings) {
    const frameOutward = opening.glassPlaneMeters + 0.018;
    const left = opening.alongMeters - opening.widthMeters / 2;
    const right = opening.alongMeters + opening.widthMeters / 2;
    const openingY0 = y(opening.kind === "entrance" ? 0.04 : 0.68);
    const openingY1 = y(2.68);
    const frameWidth = opening.kind === "entrance" ? y(0.078) : y(0.058);
    const frameCenterY = (openingY0 + openingY1) / 2;
    const frameHeight = openingY1 - openingY0;
    // Restrained metal perimeter and transom bars sit just proud of the
    // recessed glass plane. They make the measured reveal legible at walking
    // scale without introducing tenant branding or copied storefront imagery.
    pushFacadePanel(solid, edge, left + frameWidth / 2, frameCenterY, frameWidth, frameHeight, frameOutward, STOREFRONT_METAL, 0.86);
    pushFacadePanel(solid, edge, right - frameWidth / 2, frameCenterY, frameWidth, frameHeight, frameOutward, STOREFRONT_METAL, 0.86);
    pushFacadePanel(solid, edge, opening.alongMeters, openingY1 - frameWidth / 2, opening.widthMeters, frameWidth, frameOutward, STOREFRONT_METAL, 0.84);
    if (opening.kind !== "entrance") {
      pushFacadePanel(solid, edge, opening.alongMeters, openingY0 + frameWidth / 2, opening.widthMeters, frameWidth, frameOutward, STOREFRONT_METAL, 0.82);
    }
    pushFacadePanel(solid, edge, opening.alongMeters, y(2.08), opening.widthMeters * 0.94, y(0.075), frameOutward, STOREFRONT_METAL, 0.82);
    const widePair = opening.widthMeters > 2.42 && hashString(`${opening.key}:mullions`) % 3 !== 0;
    const mullionCenters = opening.kind === "entrance"
      ? [0]
      : widePair
        ? [-opening.widthMeters / 6, opening.widthMeters / 6]
        : [0];
    for (const offset of mullionCenters) {
      pushFacadePanel(solid, edge, opening.alongMeters + offset, y(opening.kind === "entrance" ? 1.34 : 1.48), y(opening.kind === "entrance" ? 0.062 : 0.052), y(opening.kind === "entrance" ? 1.95 : 1.72), frameOutward, STOREFRONT_METAL, 0.78);
    }
    if (opening.kind === "entrance") {
      const cheekWidth = Math.min(0.13, opening.widthMeters * 0.08);
      pushFacadePilaster(solid, edge, left - cheekWidth * 0.34, y(0.02), y(2.66), cheekWidth, 0.11, masonry, 0.88);
      pushFacadePilaster(solid, edge, right + cheekWidth * 0.34, y(0.02), y(2.66), cheekWidth, 0.11, masonry, 0.88);
      pushFacadePanel(solid, edge, opening.alongMeters, y(2.65), opening.widthMeters + cheekWidth * 1.6, y(0.14), 0.13, masonry, 0.9);
    }
    const signHash = hashString(`${opening.key}:sign`);
    const signHex = STOREFRONT_SIGN_PALETTE[signHash % STOREFRONT_SIGN_PALETTE.length]!;
    const signWidth = opening.widthMeters * (0.72 + (signHash % 5) * 0.035);
    pushFacadePanel(solid, edge, opening.alongMeters, y(2.94), signWidth, y(0.26), 0.074, signHex, 0.9);
    if ((facade.featureFlags & ARCHITECTURE_FEATURE_AWNING) !== 0 && opening.kind === "storefront") {
      const awningHex = rng() < 0.5 ? AWNING_GREEN : AWNING_RUST;
      pushFacadeSlopedAwning(solid, edge, opening.alongMeters, opening.widthMeters * 0.98, y(2.5), y(2.27), 0.58, awningHex, 0.9);
      awningBays += 1;
    }
  }

  for (const interval of facadeWallIntervalsAtY(edge.length, groundOpenings, y(1.56), 0.055)) {
    const width = interval.u1 - interval.u0;
    if (width < 0.22) continue;
    const pierWidth = clamp(width * 0.42, 0.1, 0.2);
    if (pierWidth < 0.08) continue;
    pushFacadePilaster(solid, edge, (interval.u0 + interval.u1) / 2, y(0.66), y(2.72), pierWidth, 0.105, masonry, 0.9);
    piers += 1;
  }

  const entrance = plan.openings.find((opening) => opening.kind === "entrance");
  if (entrance) pushFacadeSteps(solid, edge, entrance.alongMeters, entrance.widthMeters + 0.48, 1, STONE);
  return { piers, awningBays };
}

function pushStorefrontGroundFloor(
  solid: GeometrySink,
  glazing: GeometrySink,
  edge: FacadeEdge,
  facade: ResolvedFacade,
  building: WorldBuilding,
  height: number,
  rng: () => number,
  cornerStreetwall = false,
  preferredEntryAlong?: number,
): { along: number; width: number; piers: number; awningBays: number } {
  const endInset = Math.min(0.62, edge.length * 0.08);
  const usable = edge.length - endInset * 2;
  const lotBays = storefrontLotBays(edge.length, facade.bayPitch, building.id);
  const bays = lotBays.length;
  const groundTop = clamp(Math.min(3.28, facade.floorPitch, height * 0.54), 2.65, 3.35);
  const scaleY = groundTop / 3.28;
  const entryBay = preferredEntryAlong === undefined
    ? Math.floor(bays / 2)
    : lotBays.reduce((best, bay, index) => (
      Math.abs(bay.centerMeters - preferredEntryAlong) < Math.abs((lotBays[best]?.centerMeters ?? 0) - preferredEntryAlong) ? index : best
    ), 0);
  const entryAlong = lotBays[entryBay]?.centerMeters ?? 0;
  const trim = trimColor(facade, building, "classical");
  const masonry = building.material === "brick" ? BRICK_DARK : STOREFRONT_BULKHEAD;
  const awningHex = rng() < 0.5 ? AWNING_GREEN : AWNING_RUST;
  const y = (value: number) => value * scaleY;

  pushFacadePanel(solid, edge, 0, y(0.33), usable, y(0.66), 0.035, masonry, 0.82);
  pushFacadePanel(solid, edge, 0, y(1.48), usable + 0.08, y(1.68), 0.018, WINDOW_REVEAL, 0.68);
  if (!cornerStreetwall) pushFacadePanel(solid, edge, 0, y(2.24), usable + 0.1, y(0.1), 0.06, trim, 0.92);
  pushFacadePanel(solid, edge, 0, y(2.92), usable + 0.12, y(0.42), 0.052, STOREFRONT_SIGN, 0.86);
  pushFacadePanel(solid, edge, 0, y(3.18), usable + 0.18, y(0.12), 0.078, trim, 0.94);
  let awningBays = 0;
  if ((facade.featureFlags & ARCHITECTURE_FEATURE_AWNING) !== 0 && !cornerStreetwall) {
    pushFacadeBox(solid, edge, 0, y(2.42), y(2.68), usable * 0.94, 0.52, 0.02, awningHex, 0.9);
  }

  for (let bay = 0; bay < bays; bay += 1) {
    const lot = lotBays[bay]!;
    const along = lot.centerMeters;
    const bayWidth = clamp(lot.openingWidthMeters / 0.9, 1.85, 3.05);
    pushFacadePanel(glazing, edge, along, y(1.5), bayWidth * 0.9, y(1.48), 0.046, GLASS, 0.68);
    pushFacadePanel(glazing, edge, along, y(2.5), bayWidth * 0.88, y(0.46), 0.044, GLASS, 0.56);
    if (cornerStreetwall) {
      const frameWidth = y(0.058);
      const glassWidth = bayWidth * 0.9;
      pushFacadePanel(solid, edge, along - glassWidth / 2 + frameWidth / 2, y(1.5), frameWidth, y(1.5), 0.066, STOREFRONT_METAL, 0.84);
      pushFacadePanel(solid, edge, along + glassWidth / 2 - frameWidth / 2, y(1.5), frameWidth, y(1.5), 0.066, STOREFRONT_METAL, 0.84);
      pushFacadePanel(solid, edge, along, y(2.2), glassWidth, frameWidth, 0.066, STOREFRONT_METAL, 0.84);
      const paired = bayWidth > 2.35 && hashString(`${building.id}:fallback-mullion-${bay}`) % 3 !== 0;
      for (const offset of paired ? [-bayWidth / 6, bayWidth / 6] : [0]) {
        pushFacadePanel(solid, edge, along + offset, y(1.52), 0.055, y(1.92), 0.064, STOREFRONT_METAL, 0.82);
      }
    } else {
      pushFacadePanel(solid, edge, along, y(1.52), 0.055, y(1.92), 0.064, trim, 0.9);
    }

    if (cornerStreetwall) {
      const signHex = STOREFRONT_SIGN_PALETTE[hashString(`${building.id}:sign-bay-${bay}`) % STOREFRONT_SIGN_PALETTE.length]!;
      pushFacadePanel(solid, edge, along, y(2.92), bayWidth * 0.82, y(0.28), 0.074, signHex, 0.9);
      pushFacadePanel(solid, edge, along, y(0.94), bayWidth * 0.88, y(0.07), 0.066, STOREFRONT_METAL, 0.82);
      pushFacadePanel(solid, edge, along, y(2.08), bayWidth * 0.88, y(0.075), 0.066, STOREFRONT_METAL, 0.82);
      if ((facade.featureFlags & ARCHITECTURE_FEATURE_AWNING) !== 0) {
        const bayAwningHex = rng() < 0.5 ? AWNING_GREEN : AWNING_RUST;
        pushFacadeSlopedAwning(solid, edge, along, bayWidth * 0.94, y(2.48), y(2.27), 0.52, bayAwningHex, 0.9);
        awningBays += 1;
      }
    }

    if (bay === entryBay) {
      const doorWidth = Math.min(1.08, bayWidth * 0.46);
      pushWindowReveals(solid, edge, along, y(1.14), doorWidth, y(2.08), 0.028, 0.028 + (richDetail(detailTier(facade)) ? APPLIED_ENTRANCE_REVEAL_DEPTH_RICH : APPLIED_ENTRANCE_REVEAL_DEPTH_MEDIUM), trim, 0.86);
      pushFacadePanel(glazing, edge, along, y(1.14), doorWidth * 0.86, y(1.94), 0.038, GLASS, 0.5);
      pushFacadePanel(solid, edge, along, y(1.14), 0.04, y(1.86), 0.052, DOOR_DARK, 0.7);
      if (cornerStreetwall) {
        pushFacadePanel(solid, edge, along - doorWidth * 0.66, y(1.13), 0.052, y(1.96), 0.07, trim, 0.92);
        pushFacadePanel(solid, edge, along + doorWidth * 0.66, y(1.13), 0.052, y(1.96), 0.07, trim, 0.92);
        pushFacadePilaster(solid, edge, along - doorWidth * 0.72, y(0.04), y(2.22), 0.11, 0.1, masonry, 0.88);
        pushFacadePilaster(solid, edge, along + doorWidth * 0.72, y(0.04), y(2.22), 0.11, 0.1, masonry, 0.88);
        pushFacadeSteps(solid, edge, along, doorWidth + 0.48, 1, STONE);
      }
    }
  }

  for (let pier = 0; pier <= bays; pier += 1) {
    const leftLot = lotBays[pier - 1];
    const rightLot = lotBays[pier];
    const along = pier === 0
      ? -usable / 2
      : pier === bays
        ? usable / 2
        : ((leftLot?.centerMeters ?? 0) + (leftLot?.lotWidthMeters ?? 0) / 2 + (rightLot?.centerMeters ?? 0) - (rightLot?.lotWidthMeters ?? 0) / 2) / 2;
    if (cornerStreetwall) pushFacadePilaster(solid, edge, along, y(0.64), y(2.74), 0.18, 0.105, masonry, 0.9);
    else pushFacadePanel(solid, edge, along, y(1.55), 0.12, y(2.1), 0.068, masonry, 0.9);
  }
  return { along: entryAlong, width: 1.35, piers: cornerStreetwall ? bays + 1 : 0, awningBays };
}

function pushCornerStorefrontRoofAccents(
  solid: GeometrySink,
  edge: FacadeEdge,
  building: WorldBuilding,
  height: number,
): number {
  if (building.roof !== "flat" || edge.length < 8) return 0;
  const masonry = building.material === "brick" ? BRICK_DARK : CONCRETE;
  const tabletWidth = clamp(edge.length * 0.24, 2.3, 4.8);
  pushFacadeBox(solid, edge, 0, height + 0.02, height + 0.58, tabletWidth, 0.14, 0.018, masonry, 0.9);
  const endInset = Math.min(0.82, edge.length * 0.09);
  for (const side of [-1, 1]) {
    pushFacadeBox(solid, edge, side * (edge.length / 2 - endInset), height - 0.04, height + 0.48, 0.2, 0.13, 0.018, masonry, 0.88);
  }
  return 3;
}

function pushCornerSmallHouseStoop(
  solid: GeometrySink,
  edge: FacadeEdge,
  entrance: { along: number; width: number },
): number {
  const slabWidth = entrance.width + 0.78;
  pushFacadeBox(solid, edge, entrance.along, 0.025, 0.3, slabWidth, 0.62, 0.43, STONE, 0.94);
  for (const side of [-1, 1]) {
    pushFacadeBox(solid, edge, entrance.along + side * (slabWidth / 2 + 0.1), 0.025, 0.44, 0.18, 0.62, 0.43, STONE, 0.9);
  }
  return 1;
}

function pushParkingDeckOpenings(
  solid: GeometrySink,
  building: WorldBuilding,
  edges: readonly FacadeEdge[],
  height: number,
  style: ArchitectureDetailStyle,
  facade: ResolvedFacade,
  primary: FacadeEdge | undefined,
): number {
  const ranked = [...edges]
    .filter((edge) => edge.length > 7)
    .sort((a, b) => {
      const aPrimary = primary && a.index === primary.index ? 0 : 1;
      const bPrimary = primary && b.index === primary.index ? 0 : 1;
      if (aPrimary !== bPrimary) return aPrimary - bPrimary;
      return b.length - a.length;
    })
    .slice(0, 3);
  if (ranked.length === 0) return 0;
  const floors = floorCountFor(building, height, style, facade);
  const floorPitch = floorPitchFor(building, height, style, facade);
  let openings = 0;

  for (const edge of ranked) {
    const endInset = Math.min(1.15, edge.length * 0.1);
    const width = edge.length - endInset * 2;
    if (width < 5) continue;
    for (let floor = 0; floor < floors; floor += 1) {
      const y0 = 0.52 + floor * floorPitch;
      const y1 = Math.min(y0 + floorPitch - 0.64, height - 0.48);
      if (y1 - y0 < 1.05 || y1 > height - 0.28) continue;
      const centerY = (y0 + y1) / 2;
      const openingHeight = y1 - y0;
      pushFacadePanel(solid, edge, 0, centerY, width, openingHeight, 0.014, WINDOW_REVEAL, 0.62);
      pushFacadePanel(solid, edge, 0, y0 + 0.09, width + 0.08, 0.18, 0.045, CONCRETE, 0.82);
      pushFacadePanel(solid, edge, 0, y1 - 0.09, width + 0.08, 0.18, 0.045, CONCRETE, 0.86);
      const fins = clamp(Math.floor(width / facade.bayPitch), 2, 10);
      for (let fin = 0; fin <= fins; fin += 1) {
        const along = -width / 2 + (width * fin) / fins;
        pushFacadePanel(solid, edge, along, centerY, 0.17, openingHeight, 0.04, CONCRETE, 0.82);
      }
      openings += 1;
    }
  }
  return openings;
}

function floorCountFor(building: WorldBuilding, height: number, style: ArchitectureDetailStyle, facade?: ResolvedFacade): number {
  const pitch = facade?.floorPitch ?? 3.3;
  const mccormickDormitory = facade?.typology === "georgian-revival" && isMccormickGeorgianDorm(building.id);
  const inferred = mccormickDormitory ? Math.round((height - 0.8) / pitch) : building.levels ?? Math.round((height - 0.8) / pitch);
  const cap = style === "ribbon" ? 8 : style === "classical" ? 5 : facade?.typology === "parking" ? 7 : mccormickDormitory ? 4 : 3;
  return clamp(inferred, 1, cap);
}

function floorPitchFor(building: WorldBuilding, height: number, style: ArchitectureDetailStyle, facade?: ResolvedFacade): number {
  const floors = floorCountFor(building, height, style, facade);
  const preferred = facade?.floorPitch ?? 3.3;
  // The facade metadata table is centimeter-exact. Geometric windows, floor
  // courses, deep openings, and shader backing all register to that same pitch
  // instead of maintaining a second derived rhythm that drifts by decimeters.
  if (facade) return preferred;
  const derived = (height - 1.1) / floors;
  return clamp(derived, preferred - 0.55, preferred + 0.55);
}

function centeredBayOrder(count: number): number[] {
  const center = (count - 1) / 2;
  return Array.from({ length: count }, (_, index) => index).sort((a, b) => {
    const da = Math.abs(a - center);
    const db = Math.abs(b - center);
    if (da !== db) return da - db;
    return a - b;
  });
}

function evenlyDistributedBayIndices(count: number, selected: number): number[] {
  if (selected >= count) return Array.from({ length: count }, (_, index) => index);
  const center = (count - 1) / 2;
  const step = count / selected;
  const indices: number[] = [];
  for (let index = 0; index < selected; index += 1) {
    const candidate = clamp(Math.round(center + (index - (selected - 1) / 2) * step), 0, count - 1);
    if (!indices.includes(candidate)) indices.push(candidate);
  }
  for (let index = 0; indices.length < selected && index < count; index += 1) {
    if (!indices.includes(index)) indices.push(index);
  }
  return indices;
}


export type FacadeOpeningRepresentation = "applied-geometric" | "deep-geometric" | "shader-backing" | "omitted";
export type FacadeOpeningCasingKind = "punched" | "entrance" | "storefront";

export interface PlannedFacadeOpening {
  key: string;
  edgeIndex: number;
  bay: number;
  floor: number;
  alongMeters: number;
  centerYMeters: number;
  widthMeters: number;
  heightMeters: number;
  ownershipWidthMeters: number;
  ownershipHeightMeters: number;
  representation: FacadeOpeningRepresentation;
  glassSeed: number;
  casingKind: FacadeOpeningCasingKind;
}

export interface FacadeOpeningPlanEdge {
  edgeIndex: number;
  edgeLength: number;
  xPhase: number;
  openings: PlannedFacadeOpening[];
}

export interface FacadeOpeningPlan {
  contractVersion: "facade-opening-ownership-v1";
  buildingId: string;
  floorPitch: number;
  bayPitch: number;
  openingWidth: number;
  openingHeight: number;
  xPhaseByEdge: readonly number[];
  edges: FacadeOpeningPlanEdge[];
  selectiveDepth: SelectiveDepthPlan | null;
  /** Ownership-only measured entrance reconciliation for manually classified
   * contemporary fabric whose bounded legacy detail census predates the
   * punched-masonry ownership planner. Shader-backing cells preserve the
   * existing facade rhythm; no applied-window census is invented. */
  legacyDetailPreserved?: boolean;
}

export interface FacadeOpeningPlanOptions {
  frontEdgeIndex?: number;
  entranceAlongMeters?: number;
  /** Exact edges whose logical opening cells are owned by a custom assembly;
   * filtering happens before representation assignment so no upper or duplicate
   * cell can reactivate on those edges. */
  suppressedOpeningEdgeIndices?: readonly number[];
  /** Exact ownership override for low one-story wallplates whose ground-floor
   * aperture head does not need the taller-building entablature reserve. */
  openingTopReserveMeters?: number;
}

function deterministicUnitInterval(key: string): number {
  return mulberry32(hashString(key))();
}

function plannedOpeningRect(opening: PlannedFacadeOpening): { alongMeters: number; widthMeters: number; y0Meters: number; y1Meters: number } {
  return {
    alongMeters: opening.alongMeters,
    widthMeters: opening.ownershipWidthMeters,
    y0Meters: opening.centerYMeters - opening.ownershipHeightMeters / 2,
    y1Meters: opening.centerYMeters + opening.ownershipHeightMeters / 2,
  };
}

function shrinkOwnershipMarginsTowardApertures(openings: PlannedFacadeOpening[]): void {
  for (let pass = 0; pass < 16; pass += 1) {
    let changed = false;
    for (let aIndex = 0; aIndex < openings.length; aIndex += 1) {
      for (let bIndex = aIndex + 1; bIndex < openings.length; bIndex += 1) {
        const a = openings[aIndex]!;
        const b = openings[bIndex]!;
        const overlapX = Math.min(
          a.alongMeters + a.ownershipWidthMeters / 2,
          b.alongMeters + b.ownershipWidthMeters / 2,
        ) - Math.max(
          a.alongMeters - a.ownershipWidthMeters / 2,
          b.alongMeters - b.ownershipWidthMeters / 2,
        );
        const overlapY = Math.min(
          a.centerYMeters + a.ownershipHeightMeters / 2,
          b.centerYMeters + b.ownershipHeightMeters / 2,
        ) - Math.max(
          a.centerYMeters - a.ownershipHeightMeters / 2,
          b.centerYMeters - b.ownershipHeightMeters / 2,
        );
        if (overlapX <= 1e-5 || overlapY <= 1e-5) continue;
        const shrinkWidth = (opening: PlannedFacadeOpening, amount: number) => {
          const excess = Math.max(0, opening.ownershipWidthMeters - opening.widthMeters);
          const delta = Math.min(excess, amount);
          if (delta > 1e-6) {
            opening.ownershipWidthMeters = Number((opening.ownershipWidthMeters - delta).toFixed(6));
            changed = true;
          }
        };
        const shrinkHeight = (opening: PlannedFacadeOpening, amount: number) => {
          const excess = Math.max(0, opening.ownershipHeightMeters - opening.heightMeters);
          const delta = Math.min(excess, amount);
          if (delta > 1e-6) {
            opening.ownershipHeightMeters = Number((opening.ownershipHeightMeters - delta).toFixed(6));
            changed = true;
          }
        };
        // Prefer shrinking the horizontal casing margin because bay pitch is
        // normally the tighter adjacency. Once margins reach zero the original
        // apertures are known non-overlapping, so iteration terminates.
        shrinkWidth(a, overlapX / 2 + 0.0002);
        shrinkWidth(b, overlapX / 2 + 0.0002);
        shrinkHeight(a, overlapY / 2 + 0.0002);
        shrinkHeight(b, overlapY / 2 + 0.0002);
      }
    }
    if (!changed) return;
  }
}

export function facadeOpeningOwnershipRectanglesOverlap(openings: readonly PlannedFacadeOpening[]): boolean {
  const rects = openings
    .filter((opening) => opening.representation === "applied-geometric" || opening.representation === "deep-geometric")
    .map((opening) => plannedOpeningRect(opening));
  for (let a = 0; a < rects.length; a += 1) {
    for (let b = a + 1; b < rects.length; b += 1) {
      const first = rects[a]!;
      const second = rects[b]!;
      const overlapX = Math.min(
        first.alongMeters + first.widthMeters / 2,
        second.alongMeters + second.widthMeters / 2,
      ) - Math.max(
        first.alongMeters - first.widthMeters / 2,
        second.alongMeters - second.widthMeters / 2,
      );
      const overlapY = Math.min(first.y1Meters, second.y1Meters) - Math.max(first.y0Meters, second.y0Meters);
      if (overlapX > 1e-5 && overlapY > 1e-5) return true;
    }
  }
  return false;
}

function refreshSelectiveDepthPlanMetrics(plan: SelectiveDepthPlan, height: number): void {
  plan.openings.sort((a, b) => a.y0Meters - b.y0Meters || a.alongMeters - b.alongMeters || a.key.localeCompare(b.key));
  const triangulation = computeSelectiveDepthWallTriangulation(plan.edgeLengthMeters, 0, height, plan.openings);
  plan.wallTriangles = triangulation.triangleCount;
  plan.wallTriangleDelta = triangulation.triangleCount - plan.baselineWallTriangles;
  plan.openingSolidTriangles = plan.openings.reduce((sum, opening) => sum + opening.solidTriangles, 0);
  plan.openingGlazingTriangles = plan.openings.reduce((sum, opening) => sum + opening.glassTriangles, 0);
  plan.frameTriangles = plan.openings.reduce((sum, opening) => sum + opening.frameTriangles, 0);
  plan.addedTriangles = plan.wallTriangleDelta + plan.openingSolidTriangles + plan.openingGlazingTriangles;
}

/**
 * Builds the single deterministic punched-opening census for an exterior masonry
 * building. The census first enumerates every valid bay/floor cell, then assigns
 * exactly one representation to each cell. The applied budget and bounded deep
 * exemplars select cells from that census; unselected valid cells remain
 * shader-backing fenestration rather than becoming an independent second census.
 */
export function planFacadeOpenings(
  building: WorldBuilding,
  ring: readonly Vec2[],
  height: number,
  options: FacadeOpeningPlanOptions = {},
): FacadeOpeningPlan | null {
  if (building.kind === "landmark" || building.landmarkId) return null;
  // The ownership census is evidence-backed architecture machinery. Fully
  // fallback synthetic/no-architecture inputs keep the legacy detail path;
  // shipped world buildings all carry an architecture record.
  if (!building.architecture) return null;
  if ((building.holes?.length ?? 0) > 0) return null;
  const facade = resolveFacade(building);
  if (facade.opening !== "punched" && facade.opening !== "punched-large") return null;
  if (building.material !== "brick" && building.material !== "white" && building.material !== "concrete") return null;
  const area = Math.abs(signedArea(ring));
  const style = chooseStyle(building, area, facade);
  if (style !== "classical" && style !== "residential") return null;
  const edges = collectFacadeEdges(ring);
  if (edges.length === 0) return null;

  const mccormickDormitory = facade.typology === "georgian-revival" && isMccormickGeorgianDorm(building.id);
  const spec = windowSpec(style, facade, mccormickDormitory);
  const floors = floorCountFor(building, height, style, facade);
  const floorPitch = floorPitchFor(building, height, style, facade);
  const bayPitch = spec.spacing;
  const openingWidth = spec.width;
  const openingHeight = spec.height;
  const ownershipWidth = Math.min(openingWidth + Math.max(0, Math.min(0.28, bayPitch - openingWidth - 0.04)), Math.max(openingWidth, bayPitch - 0.025));
  const ownershipHeight = Math.min(openingHeight + Math.max(0, Math.min(0.28, floorPitch - openingHeight - 0.04)), Math.max(openingHeight, floorPitch - 0.025));
  // The shader aperture phase has one shared first-center constant. Classical
  // and residential punched censuses both register to it exactly; style-specific
  // detail may project outward, but the logical aperture center cannot drift.
  const firstCenterY = 1.76;
  const openingTopReserve = options.openingTopReserveMeters ?? 0.76;

  interface LogicalCell {
    opening: PlannedFacadeOpening;
    edge: FacadeEdge;
    valid: boolean;
  }
  const cells: LogicalCell[] = [];
  const cellsByEdge = new Map<number, LogicalCell[]>();
  const layoutByEdge = new Map<number, { bays: number; first: number; bayOrder: number[]; xPhase: number }>();
  const ranked = new Map<number, number>();
  [...edges].sort((a, b) => b.length - a.length).forEach((edge, rank) => ranked.set(edge.index, rank));

  const suppressedOpeningEdges = new Set(options.suppressedOpeningEdgeIndices ?? []);
  for (const edge of edges) {
    const edgeCells: LogicalCell[] = [];
    cellsByEdge.set(edge.index, edgeCells);
    if (edge.length < spec.minEdge || suppressedOpeningEdges.has(edge.index)) continue;
    const endInset = Math.min(style === "classical" ? 1.25 : 0.9, edge.length * 0.17);
    const usable = edge.length - endInset * 2;
    if (usable < openingWidth + 0.35) continue;
    const bays = clamp(Math.floor((usable - openingWidth) / bayPitch) + 1, 1, spec.maxPerEdge);
    const first = -((bays - 1) * bayPitch) / 2;
    layoutByEdge.set(edge.index, {
      bays,
      first,
      bayOrder: centeredBayOrder(bays),
      xPhase: bays % 2 === 0 ? bayPitch / 2 : 0,
    });
    for (let bay = 0; bay < bays; bay += 1) {
      const along = first + bay * bayPitch;
      for (let floor = 0; floor < floors; floor += 1) {
        const centerY = firstCenterY + floor * floorPitch;
        const valid = centerY - openingHeight / 2 >= 0.82 && centerY + openingHeight / 2 <= height - openingTopReserve;
        if (!valid) continue;
        const key = `${building.id}:e${edge.index}:f${floor}:b${bay}`;
        const opening: PlannedFacadeOpening = {
          key,
          edgeIndex: edge.index,
          bay,
          floor,
          alongMeters: Number(along.toFixed(5)),
          centerYMeters: Number(centerY.toFixed(5)),
          widthMeters: openingWidth,
          heightMeters: openingHeight,
          ownershipWidthMeters: Number(ownershipWidth.toFixed(5)),
          ownershipHeightMeters: Number(ownershipHeight.toFixed(5)),
          representation: "shader-backing",
          glassSeed: deterministicUnitInterval(`${key}:glass`),
          casingKind: "punched",
        };
        const cell = { opening, edge, valid };
        cells.push(cell);
        edgeCells.push(cell);
      }
    }
  }

  const selectiveDepth = options.frontEdgeIndex === undefined
    ? null
    : planSelectiveDepthFacade(building, ring, height, options.frontEdgeIndex, options.entranceAlongMeters);

  const overlapsRectangle = (cell: LogicalCell, along: number, width: number, y0: number, y1: number, padding: number) => {
    const opening = cell.opening;
    const centerY = (y0 + y1) / 2;
    return Math.abs(opening.alongMeters - along) < (opening.widthMeters + width) / 2 + padding
      && Math.abs(opening.centerYMeters - centerY) < (opening.heightMeters + y1 - y0) / 2 + padding;
  };

  // Entrances and storefront recesses have priority over the punched census.
  // Drop any legacy punched exemplar that still intersects one of those
  // higher-priority openings before it can upgrade a logical cell.
  if (selectiveDepth) {
    const priorityOpenings = selectiveDepth.openings.filter((opening) => opening.kind !== "punched");
    selectiveDepth.openings = selectiveDepth.openings.filter((opening) => {
      if (opening.kind === "punched") return true;
      return true;
    }).filter((opening) => {
      if (opening.kind !== "punched") return true;
      return !priorityOpenings.some((priority) => {
        const overlapX = Math.abs(opening.alongMeters - priority.alongMeters) < (opening.widthMeters + priority.widthMeters) / 2 - 1e-5;
        const overlapY = Math.abs(
          (opening.y0Meters + opening.y1Meters) / 2 - (priority.y0Meters + priority.y1Meters) / 2,
        ) < ((opening.y1Meters - opening.y0Meters) + (priority.y1Meters - priority.y0Meters)) / 2 - 1e-5;
        return overlapX && overlapY;
      });
    });
    for (const deep of selectiveDepth.openings) {
      // Pilot punched openings are representation upgrades of exact logical
      // census cells. Do not self-conflict those cells into the omitted state
      // before the upgrade pass below. All non-pilot behavior is deliberately
      // left unchanged: expanding true depth beyond the bounded Hotels E/F
      // family requires separate cost and visual evidence.
      if (deep.repetitiveBayDepthPilot === REPETITIVE_TERRACE_BAY_DEPTH_PILOT.id) continue;
      for (const cell of cellsByEdge.get(deep.edgeIndex) ?? []) {
        if (overlapsRectangle(cell, deep.alongMeters, deep.widthMeters, deep.y0Meters, deep.y1Meters, deep.kind === "punched" ? 0.02 : 0.34)) {
          cell.opening.representation = "omitted";
        }
      }
    }
  }

  if (options.entranceAlongMeters !== undefined || style === "classical") {
    const entranceAlong = options.entranceAlongMeters ?? 0;
    const entranceWidth = entranceSpec(style, facade).width;
    for (const cell of cellsByEdge.get(options.frontEdgeIndex ?? -1) ?? []) {
      if (cell.opening.floor === 0 && Math.abs(cell.opening.alongMeters - entranceAlong) < entranceWidth / 2 + cell.opening.widthMeters / 2 + 0.46) {
        cell.opening.representation = "omitted";
      }
    }
  }

  const primaryIndex = options.frontEdgeIndex ?? edges.reduce((best, edge) => (edge.length > (edges[best]?.length ?? -1) ? edge.index : best), 0);
  const orderedEdges = edges
    .filter((edge) => layoutByEdge.has(edge.index) && (ranked.get(edge.index) ?? 99) < spec.edgeLimit)
    .sort((a, b) => {
      const aPrimary = a.index === primaryIndex ? 0 : 1;
      const bPrimary = b.index === primaryIndex ? 0 : 1;
      if (aPrimary !== bPrimary) return aPrimary - bPrimary;
      return b.length - a.length;
    });

  let remaining = windowBudget(style, area, facade, mccormickDormitory);
  if (isCornerUrbanFabricRing(ring) && facade.typology === "small-house") {
    remaining = Math.max(remaining, clamp(Math.round(area / 24), 4, 9));
  }
  // Applied geometry is the highest-cost representation. Keep the full budget
  // only for explicit evidence; even manual rhythm uses a small shader-backing
  // minority, and weaker evidence uses backing for most of its census instead
  // of copying speculative casing geometry across every ordinary facade.
  const appliedEvidenceScale = facade.confidence === "explicit"
    ? 1
    : facade.confidence === "manual"
      ? 0.88
    : facade.confidence === "inferred"
      ? 0.1
      : 0.02;
  if (remaining > 0 && appliedEvidenceScale < 1) {
    remaining = Math.max(1, Math.ceil(remaining * appliedEvidenceScale));
  }
  for (let edgePos = 0; edgePos < orderedEdges.length && remaining > 0; edgePos += 1) {
    const edge = orderedEdges[edgePos]!;
    const layout = layoutByEdge.get(edge.index)!;
    const edgeShare = edgePos === 0
      ? Math.max(1, Math.ceil(remaining * 0.55))
      : Math.ceil(remaining / (orderedEdges.length - edgePos));
    const distributedBays = mccormickDormitory
      ? evenlyDistributedBayIndices(layout.bays, clamp(Math.ceil(edgeShare / floors), 1, layout.bays))
      : [];
    const bayOrder = mccormickDormitory
      ? [...distributedBays, ...layout.bayOrder.filter((bay) => !distributedBays.includes(bay))]
      : layout.bayOrder;
    let placedOnEdge = 0;
    for (const bay of bayOrder) {
      for (let floor = 0; floor < floors && placedOnEdge < edgeShare && remaining > 0; floor += 1) {
        const cell = (cellsByEdge.get(edge.index) ?? []).find((candidate) => candidate.opening.bay === bay && candidate.opening.floor === floor);
        if (!cell || cell.opening.representation !== "shader-backing") continue;
        if (spec.skipChance > 0 && deterministicUnitInterval(`${cell.opening.key}:skip`) < spec.skipChance) continue;
        cell.opening.representation = "applied-geometric";
        placedOnEdge += 1;
        remaining -= 1;
      }
      if (placedOnEdge >= edgeShare || remaining <= 0) break;
    }
  }

  if (selectiveDepth) {
    for (const deep of selectiveDepth.openings.filter((opening) => opening.kind === "punched")) {
      let best: LogicalCell | undefined;
      let bestScore = Infinity;
      const deepCenterY = (deep.y0Meters + deep.y1Meters) / 2;
      for (const cell of cellsByEdge.get(deep.edgeIndex) ?? []) {
        const score = Math.abs(cell.opening.alongMeters - deep.alongMeters) / Math.max(0.1, bayPitch)
          + Math.abs(cell.opening.centerYMeters - deepCenterY) / Math.max(0.1, floorPitch);
        if (score < bestScore) {
          bestScore = score;
          best = cell;
        }
      }
      if (!best || best.opening.representation === "omitted") {
        deep.widthMeters = 0;
        deep.y1Meters = deep.y0Meters;
        continue;
      }
      // Selective depth is a representation upgrade, not a parallel census:
      // once the nearest logical cell is chosen, the metadata/geometry adopt
      // that cell's exact center and aperture dimensions.
      best.opening.representation = "deep-geometric";
      deep.alongMeters = best.opening.alongMeters;
      deep.widthMeters = best.opening.widthMeters;
      deep.y0Meters = best.opening.centerYMeters - best.opening.heightMeters / 2;
      deep.y1Meters = best.opening.centerYMeters + best.opening.heightMeters / 2;
    }
    selectiveDepth.openings = selectiveDepth.openings.filter((opening) => opening.widthMeters > 1e-5 && opening.y1Meters - opening.y0Meters > 1e-5);
    try {
      refreshSelectiveDepthPlanMetrics(selectiveDepth, height);
    } catch {
      // A legacy defensive overlap in a selective entrance/storefront row must
      // not poison the ordinary punched census; deep geometry is simply not
      // activated for that unsafe input.
      for (const cell of cells) {
        if (cell.opening.representation === "deep-geometric") cell.opening.representation = "shader-backing";
      }
    }
  }

  const edgePlans: FacadeOpeningPlanEdge[] = [];
  const xPhaseByEdge: number[] = Array.from({ length: ring.length }, () => 0);
  for (const edge of edges) {
    const layout = layoutByEdge.get(edge.index);
    if (layout) xPhaseByEdge[edge.index] = layout.xPhase;
    const edgeOpenings = (cellsByEdge.get(edge.index) ?? []).map((cell) => cell.opening);
    if (selectiveDepth && selectiveDepth.edgeIndex === edge.index) {
      for (const deep of selectiveDepth.openings) {
        const alreadyRepresented = deep.kind === "punched" && edgeOpenings.some((opening) =>
          opening.representation === "deep-geometric"
          && Math.abs(opening.alongMeters - deep.alongMeters) < 0.001
          && Math.abs(opening.centerYMeters - (deep.y0Meters + deep.y1Meters) / 2) < 0.001
        );
        if (alreadyRepresented) continue;
        edgeOpenings.push({
          key: deep.key,
          edgeIndex: edge.index,
          bay: -1,
          floor: deep.y0Meters < 1 ? 0 : -1,
          alongMeters: deep.alongMeters,
          centerYMeters: (deep.y0Meters + deep.y1Meters) / 2,
          widthMeters: deep.widthMeters,
          heightMeters: deep.y1Meters - deep.y0Meters,
          ownershipWidthMeters: deep.widthMeters + 0.07,
          ownershipHeightMeters: deep.y1Meters - deep.y0Meters + 0.07,
          representation: "deep-geometric",
          glassSeed: deterministicUnitInterval(`${deep.key}:glass`),
          casingKind: deep.kind === "entrance" ? "entrance" : deep.kind === "storefront" ? "storefront" : "punched",
        });
      }
    }
    shrinkOwnershipMarginsTowardApertures(edgeOpenings);
    edgeOpenings.sort((a, b) => a.edgeIndex - b.edgeIndex || a.floor - b.floor || a.bay - b.bay || a.alongMeters - b.alongMeters || a.key.localeCompare(b.key));
    edgePlans.push({ edgeIndex: edge.index, edgeLength: edge.length, xPhase: layout?.xPhase ?? 0, openings: edgeOpenings });
  }

  return {
    contractVersion: "facade-opening-ownership-v1",
    buildingId: building.id,
    floorPitch,
    bayPitch,
    openingWidth,
    openingHeight,
    xPhaseByEdge,
    edges: edgePlans,
    selectiveDepth,
  };
}


const BAY_RHYTHM_TYPOLOGIES = new Set<ResolvedFacade["typology"]>([
  "jeffersonian",
  "classical-academic",
  "georgian-revival",
  "residential-college",
  "terrace-range",
  "small-house",
]);

function usesPunchedBayRhythm(facade: ResolvedFacade | undefined, style: ArchitectureDetailStyle): boolean {
  return facade !== undefined &&
    (style === "classical" || style === "residential") &&
    facade.opening === "punched" &&
    facade.groundFloor === "punched" &&
    facade.confidence !== "fallback" &&
    BAY_RHYTHM_TYPOLOGIES.has(facade.typology);
}

function pushPrimaryBayRhythmPilasters(
  solid: GeometrySink,
  building: WorldBuilding,
  edge: FacadeEdge,
  height: number,
  style: ArchitectureDetailStyle,
  facade: ResolvedFacade | undefined,
  entrance: { along: number; width: number } | null,
  openingPlan?: FacadeOpeningPlan | null,
): number {
  if (!usesPunchedBayRhythm(facade, style)) return 0;
  const endInset = Math.min(style === "classical" ? 1.25 : 0.9, edge.length * 0.17);
  const usable = edge.length - endInset * 2;
  const spec = windowSpec(style, facade);
  if (usable < spec.width + spec.spacing * 1.5) return 0;
  const bays = clamp(Math.floor((usable - spec.width) / spec.spacing) + 1, 2, spec.maxPerEdge);
  const first = -((bays - 1) * spec.spacing) / 2;
  const tier = detailTier(facade);
  const depth = tier === "high" ? 0.082 : 0.058;
  const width = style === "classical" ? 0.16 : 0.125;
  const y0 = 0.58;
  const y1 = height - (facade?.roofline === "cornice" ? 0.72 : 0.34);
  if (y1 - y0 < 2.4) return 0;
  const hex = building.material === "brick" ? BRICK : trimColor(facade!, building, style);
  const maxPilasters = style === "classical" ? 8 : 4;
  let placed = 0;
  for (let boundary = 1; boundary < bays && placed < maxPilasters; boundary += 1) {
    const along = first + (boundary - 0.5) * spec.spacing;
    if (Math.abs(along) > edge.length / 2 - endInset * 0.55) continue;
    if (entrance && Math.abs(along - entrance.along) < entrance.width / 2 + width / 2 + 0.56) continue;
    const conflictsMeasuredOwner = (openingPlan?.edges.find((candidate) => candidate.edgeIndex === edge.index)?.openings ?? [])
      .filter((opening) => opening.key.includes(":measured-engineering-way:") && opening.representation === "deep-geometric")
      .some((opening) => Math.abs(along - opening.alongMeters) < opening.ownershipWidthMeters / 2 + width / 2 + 0.08
        && y0 < opening.centerYMeters + opening.ownershipHeightMeters / 2
        && y1 > opening.centerYMeters - opening.ownershipHeightMeters / 2);
    if (conflictsMeasuredOwner) continue;
    pushFacadePilaster(solid, edge, along, y0, y1, width, depth, hex, building.material === "brick" ? 0.96 : 0.92);
    placed += 1;
  }
  return placed;
}

function pushWindows(
  solid: GeometrySink,
  glazing: GeometrySink,
  building: WorldBuilding,
  edges: readonly FacadeEdge[],
  height: number,
  style: ArchitectureDetailStyle,
  area: number,
  primary: FacadeEdge | undefined,
  entrance: { along: number; width: number } | null,
  rng: () => number,
  budgetOverride?: number,
  facade?: ResolvedFacade,
  secondaryEntrance?: { edgeIndex: number; along: number; width: number } | null,
  selectiveDepthPlan?: SelectiveDepthPlan | null,
  exactEntrances?: readonly MccormickEntrancePlacement[],
  openingPlan?: FacadeOpeningPlan | null,
  suppressedOpeningEdgeIndices?: readonly number[],
): number {
  const mccormickDormitory = facade?.typology === "georgian-revival" && isMccormickGeorgianDorm(building.id);
  const spec = windowSpec(style, facade, mccormickDormitory);
  const floors = floorCountFor(building, height, style, facade);
  const floorPitch = floorPitchFor(building, height, style, facade);
  const tier = detailTier(facade);
  if (openingPlan && !openingPlan.legacyDetailPreserved) {
    let plannedCount = 0;
    const edgeByIndex = new Map(edges.map((edge) => [edge.index, edge]));
    for (const edgePlan of openingPlan.edges) {
      const edge = edgeByIndex.get(edgePlan.edgeIndex);
      if (!edge) continue;
      for (const opening of edgePlan.openings) {
        if (opening.representation !== "applied-geometric") continue;
        const openingRng = mulberry32(hashString(`${opening.key}:applied-detail`));
        const detailed = opening.floor === 0 || (richDetail(tier) && style === "classical" && opening.floor === 1 && primary?.index === edge.index);
        pushWindow(
          solid,
          glazing,
          edge,
          opening.alongMeters,
          opening.centerYMeters,
          opening.widthMeters,
          opening.heightMeters,
          style,
          openingRng,
          detailed,
          facade,
          building,
          usesPunchedBayRhythm(facade, style),
        );
        plannedCount += 1;
      }
    }
    return plannedCount;
  }
  const ranked = new Map<number, number>();
  [...edges].sort((a, b) => b.length - a.length).forEach((edge, rank) => ranked.set(edge.index, rank));
  const layouts = new Map<number, { bays: number; first: number; bayOrder: number[] }>();
  const suppressedOpeningEdges = new Set(suppressedOpeningEdgeIndices ?? []);
  for (const edge of edges) {
    if (edge.length < spec.minEdge || (ranked.get(edge.index) ?? 99) >= spec.edgeLimit || suppressedOpeningEdges.has(edge.index)) continue;
    const endInset = Math.min(style === "classical" ? 1.25 : 0.9, edge.length * 0.17);
    const usable = edge.length - endInset * 2;
    if (usable < spec.width + 0.35) continue;
    const bays = clamp(Math.floor((usable - spec.width) / spec.spacing) + 1, 1, spec.maxPerEdge);
    layouts.set(edge.index, { bays, first: -((bays - 1) * spec.spacing) / 2, bayOrder: centeredBayOrder(bays) });
  }

  const orderedEdges = edges
    .filter((edge) => layouts.has(edge.index))
    .sort((a, b) => {
      const aPrimary = primary && a.index === primary.index ? 0 : 1;
      const bPrimary = primary && b.index === primary.index ? 0 : 1;
      if (aPrimary !== bPrimary) return aPrimary - bPrimary;
      return b.length - a.length;
    });
  if (orderedEdges.length === 0) return 0;

  let remaining = budgetOverride ?? windowBudget(style, area, facade, mccormickDormitory);
  let count = 0;
  for (let edgePos = 0; edgePos < orderedEdges.length && remaining > 0; edgePos += 1) {
    const edge = orderedEdges[edgePos]!;
    const layout = layouts.get(edge.index)!;
    const edgeShare = !mccormickDormitory && primary && edgePos === 0
      ? Math.max(1, Math.ceil(remaining * 0.55))
      : Math.ceil(remaining / (orderedEdges.length - edgePos));
    const distributedBays = mccormickDormitory
      ? evenlyDistributedBayIndices(layout.bays, clamp(Math.ceil(edgeShare / floors), 1, layout.bays))
      : [];
    const bayOrder = mccormickDormitory
      ? [...distributedBays, ...layout.bayOrder.filter((bay) => !distributedBays.includes(bay))]
      : layout.bayOrder;
    let placedOnEdge = 0;
    for (const bay of bayOrder) {
      for (let floor = 0; floor < floors && placedOnEdge < edgeShare; floor += 1) {
        let centerY = 1.76 + floor * floorPitch + (style === "classical" ? 0.16 : 0);
        centerY = Math.min(centerY, height - 0.76 - spec.height / 2);
        if (centerY - spec.height / 2 < 0.82) continue;
        const along = layout.first + bay * spec.spacing;
        if (selectiveDepthPlan?.edgeIndex === edge.index) {
          const overlapsSelectiveOpening = selectiveDepthPlan.openings.some((opening) => {
            const openingCenterY = (opening.y0Meters + opening.y1Meters) / 2;
            const overlapX = Math.abs(along - opening.alongMeters) < (spec.width + opening.widthMeters) / 2 + 0.04;
            const overlapY = Math.abs(centerY - openingCenterY) < (spec.height + opening.y1Meters - opening.y0Meters) / 2 + 0.04;
            return overlapX && overlapY;
          });
          if (overlapsSelectiveOpening) continue;
        }
        if (rng() < spec.skipChance) continue;
        if (
          floor === 0 &&
          primary &&
          entrance &&
          edge.index === primary.index &&
          Math.abs(along - entrance.along) < entrance.width / 2 + spec.width / 2 + 0.46
        ) {
          continue;
        }
        if (
          floor === 0 &&
          secondaryEntrance &&
          edge.index === secondaryEntrance.edgeIndex &&
          Math.abs(along - secondaryEntrance.along) < secondaryEntrance.width / 2 + spec.width / 2 + 0.42
        ) {
          continue;
        }
        if (
          floor === 0 &&
          exactEntrances?.some((placed) => placed.edgeIndex === edge.index && Math.abs(along - placed.along) < placed.width / 2 + spec.width / 2 + 0.42)
        ) {
          continue;
        }
        if (floor === 0 && openingPlan?.legacyDetailPreserved) {
          const overlapsOwnedEntrance = openingPlan.edges
            .find((candidate) => candidate.edgeIndex === edge.index)
            ?.openings.some((opening) => {
              if (opening.casingKind !== "entrance") return false;
              const openingCenterY = opening.centerYMeters;
              const overlapX = Math.abs(along - opening.alongMeters) < (spec.width + opening.widthMeters) / 2 + 0.04;
              const overlapY = Math.abs(centerY - openingCenterY) < (spec.height + opening.heightMeters) / 2 + 0.04;
              return overlapX && overlapY;
            });
          if (overlapsOwnedEntrance) continue;
        }
        if (floor === 0 && facade?.opening === "storefront" && primary?.index === edge.index) continue;
        const detailed = floor === 0 || (richDetail(tier) && style === "classical" && floor === 1 && primary?.index === edge.index);
        pushWindow(solid, glazing, edge, along, centerY, spec.width, spec.height, style, rng, detailed, facade, building, usesPunchedBayRhythm(facade, style));
        count += 1;
        placedOnEdge += 1;
        remaining -= 1;
      }
      if (placedOnEdge >= edgeShare) break;
    }
  }
  return count;
}

function pushRoofline(
  solid: GeometrySink,
  ring: readonly Vec2[],
  building: WorldBuilding,
  height: number,
  style: ArchitectureDetailStyle,
  facing = 1,
  primary?: FacadeEdge,
  facade?: ResolvedFacade,
): void {
  const pitched = building.roof === "hipped" || building.roof === "gabled" || building.roof === "custom" || building.roof === "dome";
  const facadeEdges = collectFacadeEdges(ring, facing);
  const trim = facade ? trimColor(facade, building, style) : JEFFERSON_TRIM;
  const tier = detailTier(facade);
  const rich = richDetail(tier);
  const lowConfidence = tier === "low";
  const decorative = (style === "classical" || style === "residential") && facade?.roofline !== "none" && facade?.trim !== "none" && !lowConfidence;
  if (decorative && height > 3.4) {
    if (style === "classical") {
      if (rich) pushPerimeterBand(solid, ring, height - 0.6, height - 0.47, building.material === "white" ? STONE : CORNICE_SHADOW, 0.048, 0.9, facing);
      pushPerimeterBand(solid, ring, height - 0.31, height - 0.045, trim, 0.102, 0.98, facing);
      pushPerimeterBand(solid, ring, height - 0.045, height + 0.052, JEFFERSON_SLATE, 0.128, 0.84, facing);
      if (rich) pushPerimeterHorizontalStrip(solid, ring, height - 0.314, 0.064, 0.18, CORNICE_SHADOW, 0.64, facing, -1);
    } else {
      pushDetailBand(solid, facadeEdges, style, primary, height - 0.19, height + 0.005, trim, 0.092, 0.96);
      pushPerimeterBand(solid, ring, height + 0.005, height + 0.062, JEFFERSON_SLATE, 0.12, 0.84, facing);
      if (rich) pushDetailHorizontalStrip(solid, facadeEdges, style, primary, height - 0.194, 0.058, 0.15, ROOF_DARK, 0.66, -1);
    }
  } else if (pitched && height > 3.2 && facade?.roofline !== "none") {
    pushDetailBand(solid, facadeEdges, style, primary, height - 0.075, height + 0.028, JEFFERSON_SLATE, 0.082, 0.82);
  } else if (facade?.roofline === "modern-band" && height > 3.4) {
    pushPerimeterBand(solid, ring, height - 0.34, height - 0.08, trim, 0.052, 0.88, facing);
    pushPerimeterBand(solid, ring, height - 0.08, height + 0.025, ROOF_DARK, 0.08, 0.82, facing);
  }

  if (building.roof === "flat" && height > 3.2 && facade?.roofline !== "none") {
    const deckEdge = facade?.roofline === "deck-edge";
    const parapet = deckEdge || building.material === "brick" || building.kind === "landmark" ? building.material === "brick" && !deckEdge ? BRICK_DARK : CONCRETE : CONCRETE;
    const parapetTop = height + (deckEdge ? 0.58 : 0.42);
    pushPerimeterBand(solid, ring, height + 0.01, parapetTop, parapet, 0.025, deckEdge ? 0.84 : 0.9, facing);
    if (decorative) {
      pushDetailBand(solid, facadeEdges, style, primary, parapetTop, parapetTop + 0.13, trim, 0.095, 0.96);
    }
    const coping = decorative ? trim : building.material === "brick" && !deckEdge ? BRICK_DARK : STONE;
    pushPerimeterCoping(solid, ring, decorative ? parapetTop + 0.145 : parapetTop + 0.015, coping, 0.045, deckEdge ? 0.36 : 0.28, decorative ? 0.98 : 0.9, facing);
  }
}

function pushRooftopMassing(
  solid: GeometrySink,
  ring: readonly Vec2[],
  building: WorldBuilding,
  height: number,
  area: number,
  rng: () => number,
): number {
  if (building.roof !== "flat" || area < 320 || height < 5.4) return 0;
  if (
    building.kind === "parking" ||
    building.kind === "athletics" ||
    building.kind === "service" ||
    building.kind === "landmark"
  ) {
    return 0;
  }
  if (area < 800 && rng() < 0.65) return 0;

  const axis = majorAxis(ring);
  const width = clamp(axis.halfLength * (0.15 + rng() * 0.07), 2.2, 4.8);
  const depth = clamp(axis.halfWidth * (0.34 + rng() * 0.12), 1.7, 3.8);
  const massHeight = clamp(height * (0.15 + rng() * 0.06), 1.45, 2.45);
  const hex = building.material === "brick" ? BRICK_DARK : building.material === "white" ? TRIM_WHITE : CONCRETE;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const alongRange = axis.halfLength * (attempt === 0 ? 0.24 : 0.52);
    const sideRange = axis.halfWidth * (attempt === 0 ? 0.18 : 0.36);
    const along = (rng() - 0.5) * alongRange;
    const side = (rng() - 0.5) * sideRange;
    const px = axis.center[0] + axis.dirX * along + -axis.dirZ * side;
    const pz = axis.center[1] + axis.dirZ * along + axis.dirX * side;
    if (!pointInPolygon(px, pz, ring)) continue;
    const y0 = height + 0.035;
    const y1 = y0 + massHeight;
    pushOrientedBox(solid, px, pz, axis.dirX, axis.dirZ, -axis.dirZ, axis.dirX, width, depth, y0, y1, hex, 0.9);
    pushOrientedBox(solid, px, pz, axis.dirX, axis.dirZ, -axis.dirZ, axis.dirX, width + 0.18, depth + 0.18, y1, y1 + 0.09, ROOF_DARK, 0.86);
    return 1;
  }
  return 0;
}

function pushRoofVents(
  solid: GeometrySink,
  ring: readonly Vec2[],
  building: WorldBuilding,
  height: number,
  halfWidth: number,
  area: number,
  hasChimney: boolean,
  rng: () => number,
): number {
  if (area < 38 || height < 3.4) return 0;
  if (building.kind === "parking" || building.kind === "athletics" || building.kind === "landmark") return 0;
  const pitched = building.roof === "hipped" || building.roof === "gabled" || building.roof === "custom";
  if (!pitched && building.roof !== "flat") return 0;

  let target = 0;
  if (building.roof === "flat") {
    if (rng() < (area > 180 ? 0.28 : 0.18)) target = 1;
    if (area > 320 && rng() < 0.12) target += 1;
  } else if (!hasChimney && area > 48 && rng() < 0.12) {
    target = 1;
  }
  if (target === 0) return 0;

  const axis = majorAxis(ring);
  const rise = Math.min(halfWidth * 0.42, height * 0.45, 5.5);
  if (pitched && ring.length === 4) {
    const ridgeY = height + rise + 0.025;
    const ventLength = clamp(axis.halfLength * 0.32, 1.35, 4.4);
    pushOrientedBox(solid, axis.center[0], axis.center[1], axis.dirX, axis.dirZ, -axis.dirZ, axis.dirX, ventLength, 0.18, ridgeY, ridgeY + 0.12, ROOF_DARK, 0.82);
    return 1;
  }

  let placed = 0;
  for (let i = 0; i < target; i += 1) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const along = (rng() - 0.5) * axis.halfLength * (attempt === 0 ? 0.38 : 0.62);
      const size = 0.24 + rng() * 0.14;
      let px: number;
      let pz: number;
      let y0: number;
      let y1: number;
      if (building.roof === "flat") {
        const side = (rng() - 0.5) * axis.halfWidth * (attempt === 0 ? 0.32 : 0.52);
        px = axis.center[0] + axis.dirX * along + -axis.dirZ * side;
        pz = axis.center[1] + axis.dirZ * along + axis.dirX * side;
        y0 = height + 0.04;
        y1 = height + 0.48 + rng() * 0.22;
      } else {
        const sideMagnitude = axis.halfWidth * (0.12 + rng() * 0.14);
        const side = (rng() < 0.5 ? -1 : 1) * sideMagnitude;
        px = axis.center[0] + axis.dirX * along + -axis.dirZ * side;
        pz = axis.center[1] + axis.dirZ * along + axis.dirX * side;
        const slopeFraction = clamp(1 - Math.abs(side) / Math.max(axis.halfWidth, 0.1), 0.35, 0.92);
        const roofY = height + rise * slopeFraction;
        y0 = roofY - 0.03;
        y1 = roofY + 0.36 + rng() * 0.18;
      }
      if (!pointInPolygon(px, pz, ring)) continue;
      pushOrientedBox(solid, px, pz, axis.dirX, axis.dirZ, -axis.dirZ, axis.dirX, size, size, y0, y1, ROOF_DARK, 0.82);
      pushHorizontalOrientedQuad(solid, px, pz, axis.dirX, axis.dirZ, -axis.dirZ, axis.dirX, size * 1.45, size * 1.45, y1 + 0.025, STONE, 0.88);
      placed += 1;
      break;
    }
  }
  return placed;
}

function pushRoofEquipment(
  solid: GeometrySink,
  ring: readonly Vec2[],
  building: WorldBuilding,
  height: number,
  area: number,
  rng: () => number,
): number {
  const eligible =
    building.material === "concrete" ||
    building.material === "glass" ||
    building.kind === "commercial" ||
    building.kind === "parking" ||
    building.kind === "academic" ||
    building.kind === "medical" ||
    building.kind === "service";
  if (!eligible || building.roof !== "flat" || area < 180 || height < 5) return 0;
  const axis = majorAxis(ring);
  const count = area > 700 ? 2 : 1;
  let placed = 0;
  for (let i = 0; i < count; i += 1) {
    const along = (rng() - 0.5) * axis.halfLength * 0.58;
    const side = (rng() - 0.5) * axis.halfWidth * 0.42;
    const px = axis.center[0] + axis.dirX * along + -axis.dirZ * side;
    const pz = axis.center[1] + axis.dirZ * along + axis.dirX * side;
    if (!pointInPolygon(px, pz, ring)) continue;
    const width = 1.55 + rng() * 1.25;
    const depth = 1.15 + rng() * 0.9;
    const unitH = 0.75 + rng() * 0.65;
    pushOrientedBox(solid, px, pz, axis.dirX, axis.dirZ, -axis.dirZ, axis.dirX, width, depth, height + 0.04, height + 0.04 + unitH, CONCRETE, 0.72);
    pushHorizontalOrientedQuad(solid, px, pz, axis.dirX, axis.dirZ, -axis.dirZ, axis.dirX, width * 0.72, depth * 0.72, height + 0.08 + unitH, ROOF_DARK, 0.9);
    placed += 1;
  }
  return placed;
}

function pushChimney(
  solid: GeometrySink,
  ring: readonly Vec2[],
  building: WorldBuilding,
  height: number,
  halfWidth: number,
  area: number,
  rng: () => number,
): number {
  const pitched = building.roof === "hipped" || building.roof === "gabled" || building.roof === "custom";
  if (!pitched || building.material !== "brick" || area < 55 || height < 4.2) return 0;
  const likelihood = building.kind === "residential" ? 0.38 : building.kind === "academic" || building.kind === "religious" ? 0.24 : 0.16;
  if (rng() > likelihood) return 0;

  const axis = majorAxis(ring);
  const rise = Math.min(halfWidth * 0.42, height * 0.45, 5.5);
  const sign = rng() < 0.5 ? -1 : 1;
  const target = axis.halfLength > 10.5 && area > 125 && rng() < 0.32 ? 2 : 1;
  const factors = target === 2 ? [-0.38, 0.38] : [0.38 * sign, -0.38 * sign, 0];
  let placed = 0;

  for (const factor of factors) {
    if (placed >= target) break;
    for (const sideFactor of [0, 0.12, -0.12]) {
      const px = axis.center[0] + axis.dirX * axis.halfLength * factor + -axis.dirZ * axis.halfWidth * sideFactor;
      const pz = axis.center[1] + axis.dirZ * axis.halfLength * factor + axis.dirX * axis.halfWidth * sideFactor;
      if (!pointInPolygon(px, pz, ring)) continue;
      const shaftWidth = building.kind === "residential" ? 0.58 : 0.68;
      const y0 = height + rise * 0.18;
      const y1 = height + rise + 0.78;
      pushOrientedBox(solid, px, pz, axis.dirX, axis.dirZ, -axis.dirZ, axis.dirX, shaftWidth, shaftWidth, y0, y1, BRICK_DARK, 0.94);
      pushOrientedBox(solid, px, pz, axis.dirX, axis.dirZ, -axis.dirZ, axis.dirX, shaftWidth + 0.24, shaftWidth + 0.24, y1, y1 + 0.12, STONE, 0.95);
      pushHorizontalOrientedQuad(solid, px, pz, axis.dirX, axis.dirZ, -axis.dirZ, axis.dirX, shaftWidth * 0.58, shaftWidth * 0.58, y1 + 0.126, FLUE_DARK, 0.9);
      placed += 1;
      break;
    }
  }
  return placed;
}

function pushCourtyardArchitecture(
  solid: GeometrySink,
  glazing: GeometrySink,
  building: WorldBuilding,
  holes: readonly Vec2[][],
  height: number,
  style: ArchitectureDetailStyle,
  skipRoofline: boolean,
  rng: () => number,
  facade?: ResolvedFacade,
): { windows: number; baseCourses: number; floorCourses: number } {
  let windows = 0;
  let baseCourses = 0;
  let floorCourses = 0;
  for (const rawHole of holes) {
    if (rawHole.length < 3) continue;
    const hole = ensureCCW(rawHole);
    const edges = collectFacadeEdges(hole, -1);
    const perimeter = edges.reduce((sum, edge) => sum + edge.length, 0);
    if (perimeter < 12) continue;

    const courses = pushBaseAndFloorCourses(solid, building, edges, height, style, undefined, facade);
    baseCourses += courses.baseCourses;
    floorCourses += courses.floorCourses;

    const budget = clamp(Math.round(perimeter / 18), 3, style === "classical" ? 18 : style === "ribbon" ? 14 : 10);
    windows += pushWindows(
      solid,
      glazing,
      building,
      edges,
      height,
      style,
      Math.abs(signedArea(hole)),
      undefined,
      null,
      rng,
      budget,
      facade,
    );
    if (!skipRoofline) pushRoofline(solid, hole, building, height, style, -1, undefined, facade);
  }
  return { windows, baseCourses, floorCourses };
}

function approximateHalfWidth(ring: readonly Vec2[]): number {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of ring) {
    minX = Math.min(minX, p[0]);
    maxX = Math.max(maxX, p[0]);
    minZ = Math.min(minZ, p[1]);
    maxZ = Math.max(maxZ, p[1]);
  }
  return Math.min(maxX - minX, maxZ - minZ) / 2;
}

export function pushBuildingArchitecture(
  solid: GeometrySink,
  glazing: GeometrySink,
  building: WorldBuilding,
  ring: readonly Vec2[],
  height: number,
  options: ArchitectureDetailOptions = {},
): ArchitectureDetailSummary {
  const summary: ArchitectureDetailSummary = {
    style: null,
    windows: 0,
    entrances: 0,
    secondaryEntrances: 0,
    chimneys: 0,
    roofVents: 0,
    rooftopMassing: 0,
    roofEquipment: 0,
    frontEdgeIndex: null,
    primaryEntranceAlongMeters: null,
    primaryEntranceEvidence: null,
    baseCourses: 0,
    floorCourses: 0,
    courtyardWindows: 0,
    wallPilasters: 0,
    bayPilasters: 0,
    cornerStorefrontPiers: 0,
    cornerStorefrontAwningBays: 0,
    cornerRoofAccents: 0,
    cornerStoops: 0,
  };
  if (ring.length < 3 || height < 2.7) return summary;
  const area = Math.abs(signedArea(ring));
  const halfWidth = approximateHalfWidth(ring);
  if (area < 24 || halfWidth < 2.1) return summary;

  const facade = resolveFacade(building);
  const detailFacade = building.architecture ? facade : undefined;
  const cornerUrbanFabric = isCornerUrbanFabricRing(ring);
  const style = options.forceStyle ?? chooseStyle(building, area, facade);
  if (!style) return summary;
  summary.style = style;

  const rng = mulberry32(hashString(`${building.id}:architecture`));
  const edges = collectFacadeEdges(ring);
  if (edges.length === 0) return summary;
  const longest = edges.reduce((best, edge) => (edge.length > (best?.length ?? -1) ? edge : best), undefined as FacadeEdge | undefined);
  const preferred = options.frontEdgeIndex === undefined ? undefined : edges.find((edge) => edge.index === options.frontEdgeIndex);
  const primary = preferred ?? longest;
  const customOwnedOpeningEdges = new Set(options.suppressedOpeningEdgeIndices ?? []);
  summary.frontEdgeIndex = primary?.index ?? null;

  const openingPlan = options.openingPlan !== undefined
    ? options.openingPlan
    : planFacadeOpenings(building, ring, height, {
      ...(options.frontEdgeIndex === undefined ? {} : { frontEdgeIndex: options.frontEdgeIndex }),
      ...(options.entranceAlongMeters === undefined ? {} : { entranceAlongMeters: options.entranceAlongMeters }),
      ...(options.suppressedOpeningEdgeIndices === undefined ? {} : { suppressedOpeningEdgeIndices: options.suppressedOpeningEdgeIndices }),
      ...(options.openingTopReserveMeters === undefined ? {} : { openingTopReserveMeters: options.openingTopReserveMeters }),
    });
  // Storefront and other deliberately out-of-scope opening systems retain the
  // legacy bounded selective-depth path. Punched masonry uses the selective
  // plan already reconciled into the shared opening census.
  const selectiveDepthPlan = openingPlan?.selectiveDepth ?? (options.frontEdgeIndex === undefined
    ? null
    : planSelectiveDepthFacade(building, ring, height, options.frontEdgeIndex, options.entranceAlongMeters));
  if (selectiveDepthPlan) summary.selectiveDepth = selectiveDepthPlan;
  const selectiveEdgeIndex = selectiveDepthPlan && selectiveDepthPlan.openings.length > 0 ? selectiveDepthPlan.edgeIndex : undefined;

  const courses = pushBaseAndFloorCourses(solid, building, edges, height, style, primary, detailFacade, selectiveEdgeIndex, openingPlan);
  summary.baseCourses += courses.baseCourses;
  summary.floorCourses += courses.floorCourses;
  if (selectiveDepthPlan && selectiveDepthPlan.edgeIndex === primary?.index) {
    pushSelectiveDepthOpenings(solid, glazing, edges, selectiveDepthPlan, trimColor(facade, building, style));
    const entrySpec = entranceSpec(style, facade);
    for (const entryOpening of selectiveDepthPlan.openings.filter((opening) => opening.kind === "entrance")) {
      // True entry reveals start at a raised masonry threshold; compact treads
      // and risers make that constructed transition legible at walking scale.
      pushFacadeSteps(solid, primary, entryOpening.alongMeters, entryOpening.widthMeters + (style === "classical" ? 0.92 : 0.58), entrySpec.steps, STONE);
    }
    if (cornerUrbanFabric && selectiveDepthPlan.mode === "storefront") {
      const selectiveStreetwall = pushSelectiveStorefrontStreetwall(solid, primary, selectiveDepthPlan, facade, building, height, rng);
      summary.cornerStorefrontPiers += selectiveStreetwall.piers;
      summary.cornerStorefrontAwningBays += selectiveStreetwall.awningBays;
    }
  }

  let entrance: { along: number; width: number } | null = null;
  const mccormickDormitory = detailFacade?.typology === "georgian-revival" && isMccormickGeorgianDorm(building.id);
  const mccormickEntrances = mccormickDormitory && !options.skipEntrance ? resolveMccormickEntrancePlacements(building, edges) : [];
  if (mccormickEntrances.length > 0) {
    for (const placed of mccormickEntrances) {
      const edge = edges.find((candidate) => candidate.index === placed.edgeIndex);
      if (!edge) continue;
      pushEntrance(solid, glazing, edge, style, rng, detailFacade, building, placed.along, true);
    }
    summary.entrances = mccormickEntrances.length;
    summary.primaryEntranceEvidence = "mapped-osm";
    summary.primaryEntranceAlongMeters = mccormickEntrances.find((placed) => placed.edgeIndex === primary?.index)?.along ?? mccormickEntrances[0]?.along ?? null;
  }
  const isStorefront = detailFacade?.typology === "corner-storefront";
  const isParking = detailFacade?.typology === "parking";
  if (!options.skipEntrance && primary && selectiveDepthPlan?.edgeIndex === primary.index) {
    const entryOpening = selectiveDepthPlan.openings.find((opening) => opening.kind === "entrance");
    entrance = entryOpening ? { along: entryOpening.alongMeters, width: entryOpening.widthMeters } : null;
    summary.entrances = entryOpening ? 1 : 0;
    if (entryOpening) summary.primaryEntranceEvidence = options.entranceAlongMeters === undefined ? "typology-inferred" : "mapped-osm";
  } else if (!options.skipEntrance && primary && primary.length > 5.2 && isStorefront) {
    const storefront = pushStorefrontGroundFloor(solid, glazing, primary, facade, building, height, rng, cornerUrbanFabric, options.entranceAlongMeters);
    entrance = { along: storefront.along, width: storefront.width };
    summary.cornerStorefrontPiers += storefront.piers;
    summary.cornerStorefrontAwningBays += storefront.awningBays;
    summary.entrances = 1;
    summary.primaryEntranceEvidence = options.entranceAlongMeters === undefined ? "typology-inferred" : "mapped-osm";
  } else if (!options.skipEntrance && primary && !customOwnedOpeningEdges.has(primary.index) && primary.length > 5.2 && !isParking && building.kind !== "parking" && mccormickEntrances.length === 0) {
    const serviceDoor = detailFacade?.entrance === "service";
    const entranceAllowed = detailFacade === undefined || detailFacade.confidence !== "fallback" || serviceDoor;
    if ((style !== "sparse" || serviceDoor) && detailFacade?.entrance !== "none" && entranceAllowed) {
      entrance = pushEntrance(solid, glazing, primary, style, rng, detailFacade, building, options.entranceAlongMeters);
      summary.entrances = 1;
      summary.primaryEntranceEvidence = options.entranceAlongMeters === undefined ? "typology-inferred" : "mapped-osm";
    }
  }

  if (entrance) summary.primaryEntranceAlongMeters = entrance.along;

  if (
    cornerUrbanFabric &&
    primary &&
    entrance &&
    detailFacade?.typology === "small-house" &&
    detailFacade.confidence !== "fallback"
  ) {
    summary.cornerStoops += pushCornerSmallHouseStoop(solid, primary, entrance);
  }

  let secondaryEntrance: { edgeIndex: number; along: number; width: number } | null = null;
  if (!options.skipEntrance && primary && mccormickEntrances.length === 0 && allowsSecondaryEntrance(detailFacade, building, area, height)) {
    const rear = chooseRearFacadeEdge(edges, primary);
    if (rear) {
      const placed = pushSecondaryEntrance(solid, rear, facade, building);
      secondaryEntrance = { edgeIndex: rear.index, along: placed.along, width: placed.width };
      summary.secondaryEntrances = 1;
      summary.entrances += 1;
    }
  }

  summary.wallPilasters = pushLargeBlankWallPilasters(
    solid,
    building,
    edges,
    height,
    primary,
    detailFacade,
    entrance,
    secondaryEntrance,
  );

  const bayRhythmPrimary = primary !== undefined &&
    selectiveDepthPlan?.edgeIndex !== primary.index &&
    usesPunchedBayRhythm(detailFacade, style);
  if (bayRhythmPrimary && primary) {
    summary.bayPilasters = pushPrimaryBayRhythmPilasters(solid, building, primary, height, style, detailFacade, entrance, openingPlan);
  }

  const selectiveUpperWindows = selectiveDepthPlan && selectiveDepthPlan.edgeIndex === primary?.index
    ? selectiveDepthPlan.openings.filter((opening) => opening.kind === "punched").length
    : 0;
  const standardWindowBudget = detailFacade
    ? windowBudget(style, area, detailFacade, detailFacade.typology === "georgian-revival" && isMccormickGeorgianDorm(building.id))
    : undefined;
  const cornerWindowBudget = cornerUrbanFabric && detailFacade?.typology === "small-house" && standardWindowBudget !== undefined
    ? Math.max(standardWindowBudget, clamp(Math.round(area / 24), 4, 9))
    : standardWindowBudget;
  // Deep openings are depth exemplars layered over the continuing facade
  // rhythm, not a one-for-one replacement census. Keep the applied-window
  // budget intact and let overlap rejection remove only exact conflicts;
  // subtracting every selective opening here is what collapsed strong punched
  // rhythm in the rejected corrective lane.
  const remainingWindowBudget = cornerWindowBudget;
  summary.windows = isParking
    ? pushParkingDeckOpenings(solid, building, edges, height, style, facade, primary)
    : selectiveUpperWindows + pushWindows(
      solid,
      glazing,
      building,
      edges,
      height,
      style,
      area,
      primary,
      entrance,
      rng,
      remainingWindowBudget,
      detailFacade,
      secondaryEntrance,
      selectiveDepthPlan,
      mccormickEntrances,
      openingPlan,
      options.suppressedOpeningEdgeIndices,
    );
  if (!isParking && options.holes && options.holes.length > 0) {
    const courtyard = pushCourtyardArchitecture(solid, glazing, building, options.holes, height, style, options.skipRoofline ?? false, rng, detailFacade);
    summary.courtyardWindows = courtyard.windows;
    summary.baseCourses += courtyard.baseCourses;
    summary.floorCourses += courtyard.floorCourses;
  }
  if (!options.skipRoofline) {
    pushRoofline(solid, ring, building, height, style, 1, primary, detailFacade);
    if (cornerUrbanFabric && primary && detailFacade?.typology === "corner-storefront") {
      summary.cornerRoofAccents += pushCornerStorefrontRoofAccents(solid, primary, building, height);
    }
    const roofEvidence = detailFacade === undefined || detailFacade.confidence !== "fallback";
    const massingTypology = detailFacade === undefined || ["postwar-modern", "contemporary", "medical-campus"].includes(facade.typology);
    summary.rooftopMassing = roofEvidence && massingTypology ? pushRooftopMassing(solid, ring, building, height, area, rng) : 0;
    const equipmentTypology = detailFacade === undefined || ["postwar-modern", "contemporary", "medical-campus", "utilitarian"].includes(facade.typology) || (facade.featureFlags & ARCHITECTURE_FEATURE_ROOF_SCREEN) !== 0;
    summary.roofEquipment = roofEvidence && equipmentTypology ? pushRoofEquipment(solid, ring, building, height, area, rng) : 0;
    const chimneyEvidence = detailFacade === undefined || (facade.featureFlags & ARCHITECTURE_FEATURE_CHIMNEY) !== 0;
    summary.chimneys = chimneyEvidence ? pushChimney(solid, ring, building, height, halfWidth, area, rng) : 0;
    summary.roofVents = roofEvidence ? pushRoofVents(solid, ring, building, height, halfWidth, area, summary.chimneys > 0, rng) : 0;
  }
  return summary;
}

export function pushLocalClassicalWindow(
  sink: GeometrySink,
  cx: number,
  cz: number,
  ux: number,
  uz: number,
  nx: number,
  nz: number,
  centerY: number,
  width: number,
  height: number,
  seed: number,
): void {
  const edge: FacadeEdge = {
    index: 0,
    ax: cx - ux,
    az: cz - uz,
    bx: cx + ux,
    bz: cz + uz,
    mx: cx,
    mz: cz,
    ux,
    uz,
    nx,
    nz,
    length: 2,
  };
  const rng = mulberry32(seed);
  pushWindow(sink, sink, edge, 0, centerY, width, height, "classical", rng);
}
