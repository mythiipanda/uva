import * as THREE from "three";
import earcut from "earcut";
import type { Vec2, WorldSnapshot, WorldArea, WorldHeightStorage, WorldLine } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  CONCRETE,
  CONSTRUCTION,
  GRASS,
  GRASS_DARK,
  LAMP_DARK,
  PARKING,
  PATH,
  PATH_BLEND,
  PATH_EDGE,
  PLAZA,
  ROAD,
  ROAD_EDGE,
  ROOF_SLATE,
  SPORTS,
  STONE,
  TRIM_WHITE,
  WATER,
  WATER_SHORE,
  WOOD_AREA,
} from "../materials/palette";
import type { WorldMaterials } from "../render/materials";
import { colorRGB, pushQuad, type GeometrySink, type SinkResolver } from "../render/merge";
import type { ChunkBuilder } from "./chunks";
import { appendRingCrossings, ensureCCW, hashString, pointInPolygon, polygonCentroid, simplifyPolyline, simplifyRing, valueNoise2 } from "./geo";
import {
  NEW_CABELL_WALKWAY_SURFACE_LIFT,
  NEW_CABELL_WEST_STAIR_BARRIER_ID,
  PLAZA_PAVING_JOINT_LIFT,
  isNewCabellBluestoneTerraceWalkway,
  isNewCabellMeasuredWalkway,
  lineInCampusRouteContinuityCorridor,
  pathEdgeColor,
  pathSurfaceColor,
  pathSurfaceJointSpec,
  pushPathSurfaceJointsTo,
  buildCarriagewayIndex,
  pushPedestrianCrossingTo,
  pushPlazaPavingJointsTo,
  pushRoadSurfaceConstructionTo,
  ringInCampusRouteContinuityBounds,
  roadSurfaceColor,
  usesConstructedPathEdge,
  usesConstructedRoadEdge,
  usesConstructedRoadSurface,
} from "./hardscape";
import { axisCoords, axisPoint, lawnAxis, type LawnAxis } from "./lawn";
import { buildLawnSection, colonnadeStripPositionAt, sampleLongitudinalCenterline, type LawnSection } from "./lawn-section";
import { composeTurfDetailTint, createGroundDetailLookup, type GroundDetailLookup, type TurfDetailSample } from "./ground-detail";
import { newCabellBluestoneVertexColor, pushClosedPerimeterBandTo, pushDashedRibbonTo, pushFlatRibbonSideBandsTo, pushFlatRibbonTo, pushWallStripTo } from "./ribbons";
import { measuredRibbonFootprint, polygonDifferenceByVerticalDecomposition } from "./landmarks/new-cabell";
import { collectMeasuredStairRuns, isNewCabellAuthoredStairId, pushMeasuredStairRun } from "./steps";
import { collectStructuredCrossings, pushStructuredCrossing } from "./structured-crossings";
import { createBlendedInnerGrid, createTerrainSampler, gradeAuthoredTerrainHeight, scottTerrainGradingDatum, type TerrainSampler } from "./terrain-sampler";
import { createTerrainHeightReader } from "./terrain-height-storage";
import { createTerrainConformance, pushTerrainConformingHorizontalTriangle, type TerrainConformance } from "./terrain-conformance";
import { clipPolylineOutsideChainage, collectCirculationCrossSections, type CirculationSliceModel } from "./circulation-cross-section";
import { pushCirculationCrossSectionTo } from "./circulation-cross-section-render";
import { circulationRejectedCorridorDiagnostics, inactiveCirculationAssemblyDiagnostics } from "./circulation-runtime-activation";
import { perfAttribution } from "@/game/perf/attribution";
import type { WorldConstructionObserver } from "./construction/observer";

const AREA_COLORS: Record<WorldArea["kind"], number> = {
  grass: GRASS,
  plaza: PLAZA,
  water: WATER,
  wood: WOOD_AREA,
  parking: PARKING,
  sports: SPORTS,
  construction: CONSTRUCTION,
};

const AREA_HEIGHTS: Record<WorldArea["kind"], number> = {
  grass: 0.0,
  plaza: 0.042,
  water: 0.018,
  wood: 0.026,
  parking: 0.052,
  sports: 0.034,
  construction: 0.048,
};

const SURFACE_Y = {
  roadShoulder: 0.031,
  roadBed: 0.048,
  pathBlend: 0.041,
  pathBed: 0.063,
  path: 0.078,
  road: 0.093,
  roadPaint: 0.108,
  shore: 0.038,
} as const;

const ROAD_MARKING = 0xc7b66a;

const LINE_COLORS: Record<WorldLine["kind"], number> = {
  road: ROAD,
  path: PATH,
  wall: BRICK_DARK,
  barrier: STONE,
  water: WATER,
};

export interface TerrainHeightfieldSummary {
  tileCells: number;
  tileCount: number;
  lodSteps: readonly number[];
  trianglesByStep: readonly number[];
}

export interface TerrainViewOptions {
  distanceScale?: number;
}

export interface TerrainResult {
  group: THREE.Group;
  updateView(cameraX: number, cameraZ: number, options?: TerrainViewOptions): void;
  heightfield: TerrainHeightfieldSummary | null;
  groundDetail: GroundDetailLookup | null;
  colonnadeSpots: readonly (readonly [number, number])[];
}

export interface TerrainBuildOptions {
  initialDistanceScale?: number;
  plazaPaving?: boolean;
  groundDetail?: boolean;
  campusRouteContinuity?: boolean;
  constructionObserver?: WorldConstructionObserver | undefined;
  /** Construction-extraction plumbing only. Defaults preserve the synchronous
   * monolith exactly; parallel orchestration supplies these switches so the
   * same semantic stages can execute in separate workers without duplicating
   * unrelated object assembly. */
  heightfield?: boolean;
  hardscape?: boolean;
  colonnadeSpots?: readonly (readonly [number, number])[];
  initialHeightfieldTiles?: Map<string, HeightfieldTileGeometryPayload> | undefined;
}

type CapTint = readonly [red: number, green: number, blue: number];
type CapVertex = readonly [x: number, z: number];

const UNIT_TINT: CapTint = [1, 1, 1];
const GRASS_RGB = colorRGB(GRASS);

function naturalGroundTint(x: number, z: number): CapTint {
  const macro = valueNoise2(x * 0.006 + 3.1, z * 0.006 - 8.2);
  const middle = valueNoise2(x * 0.017 - 5.4, z * 0.017 + 2.6);
  const clump = valueNoise2(x * 0.047 - 2.9, z * 0.047 + 7.6);
  const dry = Math.max(0, valueNoise2(x * 0.009 + 14.8, z * 0.009 - 4.4) - 0.58) * 1.5;
  const shared = (macro - 0.5) * 0.11 + (middle - 0.5) * 0.055 + (clump - 0.5) * 0.018;
  return [
    0.975 + shared + dry * 0.095,
    0.99 + shared * 0.82 + dry * 0.025,
    0.945 + shared * 0.65 - dry * 0.06,
  ];
}

function pushCapTriangle(
  sink: GeometrySink,
  a: CapVertex,
  b: CapVertex,
  c: CapVertex,
  y: number,
  r: number,
  g: number,
  bl: number,
  tint: ((x: number, z: number) => CapTint) | undefined,
  terrainConformance?: TerrainConformance,
  vertexColor?: (x: number, z: number) => CapTint,
): void {
  const abx = b[0] - a[0];
  const abz = b[1] - a[1];
  const acx = c[0] - a[0];
  const acz = c[1] - a[1];
  const crossY = abz * acx - abx * acz;
  if (Math.abs(crossY) < 1e-8) return;
  const p1 = crossY >= 0 ? b : c;
  const p2 = crossY >= 0 ? c : b;
  const ta = tint ? tint(a[0], a[1]) : UNIT_TINT;
  const t1 = tint ? tint(p1[0], p1[1]) : UNIT_TINT;
  const t2 = tint ? tint(p2[0], p2[1]) : UNIT_TINT;
  const ca = vertexColor?.(a[0], a[1]) ?? [r * ta[0], g * ta[1], bl * ta[2]] as const;
  const c1 = vertexColor?.(p1[0], p1[1]) ?? [r * t1[0], g * t1[1], bl * t1[2]] as const;
  const c2 = vertexColor?.(p2[0], p2[1]) ?? [r * t2[0], g * t2[1], bl * t2[2]] as const;
  if (terrainConformance) {
    pushTerrainConformingHorizontalTriangle(
      sink,
      { x: a[0], z: a[1], r: ca[0], g: ca[1], b: ca[2] },
      { x: p1[0], z: p1[1], r: c1[0], g: c1[1], b: c1[2] },
      { x: p2[0], z: p2[1], r: c2[0], g: c2[1], b: c2[2] },
      y,
      terrainConformance,
    );
    return;
  }
  sink.positions.push(a[0], y, a[1], p1[0], y, p1[1], p2[0], y, p2[1]);
  sink.normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
  sink.colors.push(
    ca[0], ca[1], ca[2],
    c1[0], c1[1], c1[2],
    c2[0], c2[1], c2[2],
  );
  sink.triangleCount += 1;
}

function subdivideCapTriangle(
  sink: GeometrySink,
  a: CapVertex,
  b: CapVertex,
  c: CapVertex,
  y: number,
  r: number,
  g: number,
  bl: number,
  tint: ((x: number, z: number) => CapTint) | undefined,
  maxEdge: number,
  maxDepth: number,
  depth: number,
  terrainConformance?: TerrainConformance,
  vertexColor?: (x: number, z: number) => CapTint,
): void {
  const ab = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const bc = Math.hypot(c[0] - b[0], c[1] - b[1]);
  const ca = Math.hypot(a[0] - c[0], a[1] - c[1]);
  const longest = Math.max(ab, bc, ca);
  if (longest <= maxEdge || depth >= maxDepth) {
    pushCapTriangle(sink, a, b, c, y, r, g, bl, tint, terrainConformance, vertexColor);
    return;
  }
  if (ab >= bc && ab >= ca) {
    const mid: CapVertex = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    subdivideCapTriangle(sink, a, mid, c, y, r, g, bl, tint, maxEdge, maxDepth, depth + 1, terrainConformance, vertexColor);
    subdivideCapTriangle(sink, mid, b, c, y, r, g, bl, tint, maxEdge, maxDepth, depth + 1, terrainConformance, vertexColor);
  } else if (bc >= ca) {
    const mid: CapVertex = [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2];
    subdivideCapTriangle(sink, a, b, mid, y, r, g, bl, tint, maxEdge, maxDepth, depth + 1, terrainConformance, vertexColor);
    subdivideCapTriangle(sink, a, mid, c, y, r, g, bl, tint, maxEdge, maxDepth, depth + 1, terrainConformance, vertexColor);
  } else {
    const mid: CapVertex = [(c[0] + a[0]) / 2, (c[1] + a[1]) / 2];
    subdivideCapTriangle(sink, a, b, mid, y, r, g, bl, tint, maxEdge, maxDepth, depth + 1, terrainConformance, vertexColor);
    subdivideCapTriangle(sink, mid, b, c, y, r, g, bl, tint, maxEdge, maxDepth, depth + 1, terrainConformance, vertexColor);
  }
}

function capDetailSize(kind: WorldArea["kind"]): number {
  if (kind === "grass" || kind === "sports") return 13;
  if (kind === "plaza" || kind === "parking") return 12;
  if (kind === "water") return 18;
  return 14;
}

function ringArea(ring: readonly Vec2[]): number {
  let area = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(area) / 2;
}

function insideHighResolutionTerrain(area: WorldArea, terrain: TerrainSampler): boolean {
  const inner = terrain.terrain?.inner;
  if (!inner || inner.cellSize <= 0) return false;
  const maximumCell = inner.cellSize * 1.01;
  const rings = [area.outline, ...(area.holes ?? [])];
  return rings.every((ring) => ring.every((point) => terrain.cellSizeAt(point[0], point[1]) <= maximumCell));
}

function usesHeightfieldCoverColor(area: WorldArea, enabled: boolean, designedAreaId: string | null, terrain: TerrainSampler): boolean {
  if (!enabled || area.id === designedAreaId || (area.kind !== "grass" && area.kind !== "wood")) return false;
  return ringArea(area.outline) >= 500 || insideHighResolutionTerrain(area, terrain);
}

function pushShadedPolygonCapTo(
  outline: readonly Vec2[],
  holes: readonly Vec2[][] | undefined,
  y: number,
  hex: number,
  sinkFor: SinkResolver,
  tint?: (cx: number, cz: number) => CapTint,
  maxEdge = 24,
  maxDepth = 7,
  terrainConformance?: TerrainConformance,
  vertexColor?: (x: number, z: number) => CapTint,
): void {
  const outer = ensureCCW(outline);
  const flat: number[] = [];
  const holeIndices: number[] = [];
  for (const p of outer) flat.push(p[0], p[1]);
  if (holes) {
    for (const hole of holes) {
      holeIndices.push(flat.length / 2);
      const inner = ensureCCW(hole).reverse();
      for (const p of inner) flat.push(p[0], p[1]);
    }
  }
  const indices = earcut(flat, holeIndices.length > 0 ? holeIndices : undefined, 2);
  const [r, g, bl] = colorRGB(hex);
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const ia = indices[i]! * 2;
    const ib = indices[i + 1]! * 2;
    const ic = indices[i + 2]! * 2;
    const a: CapVertex = [flat[ia]!, flat[ia + 1]!];
    const b: CapVertex = [flat[ib]!, flat[ib + 1]!];
    const c: CapVertex = [flat[ic]!, flat[ic + 1]!];
    const cx = (a[0] + b[0] + c[0]) / 3;
    const cz = (a[1] + b[1] + c[1]) / 3;
    subdivideCapTriangle(sinkFor(cx, cz), a, b, c, y, r, g, bl, tint, maxEdge, maxDepth, 0, terrainConformance, vertexColor);
  }
}

interface CacheableGridDimensions {
  cellSize: number;
  originX: number;
  originZ: number;
  cols: number;
  rows: number;
}

function validCacheableGrid(grid: CacheableGridDimensions): boolean {
  return Number.isFinite(grid.cellSize) && grid.cellSize > 0 && Number.isInteger(grid.cols) && grid.cols > 0 && Number.isInteger(grid.rows) && grid.rows > 0;
}

function sampleCachedTriangulatedGrid(
  grid: CacheableGridDimensions,
  heightAt: (gx: number, gz: number) => number,
  x: number,
  z: number,
): number {
  if (grid.cols === 1 && grid.rows === 1) return heightAt(0, 0);
  const fx = (x - grid.originX) / grid.cellSize;
  const fz = (z - grid.originZ) / grid.cellSize;
  const gx = Math.min(Math.max(fx, 0), grid.cols - 1);
  const gz = Math.min(Math.max(fz, 0), grid.rows - 1);
  const x0 = grid.cols === 1 ? 0 : Math.min(Math.floor(gx), grid.cols - 2);
  const z0 = grid.rows === 1 ? 0 : Math.min(Math.floor(gz), grid.rows - 2);
  const x1 = Math.min(x0 + 1, grid.cols - 1);
  const z1 = Math.min(z0 + 1, grid.rows - 1);
  const tx = grid.cols === 1 ? 0 : gx - x0;
  const tz = grid.rows === 1 ? 0 : gz - z0;
  const h00 = heightAt(x0, z0);
  const h10 = heightAt(x1, z0);
  const h01 = heightAt(x0, z1);
  const h11 = heightAt(x1, z1);
  if (x1 === x0) return h00 + (h01 - h00) * tz;
  if (z1 === z0) return h00 + (h10 - h00) * tx;
  if (tx + tz <= 1) return h00 + (h10 - h00) * tx + (h01 - h00) * tz;
  const u = 1 - tx;
  const v = 1 - tz;
  return h11 + (h01 - h11) * u + (h10 - h11) * v;
}

function memoizedGridHeightAt(
  cols: number,
  rows: number,
  heightAt: (gx: number, gz: number) => number,
): (gx: number, gz: number) => number {
  const cachedHeights = new Float64Array(cols * rows);
  cachedHeights.fill(Number.NaN);
  return (gx, gz) => {
    const index = gz * cols + gx;
    const cached = cachedHeights[index]!;
    if (!Number.isNaN(cached)) return cached;
    const height = heightAt(gx, gz);
    cachedHeights[index] = height;
    return height;
  };
}

type MemoizedHeightAtGrid = CacheableGridDimensions & { heightAt(gx: number, gz: number): number };

const memoizedHeightAtGridCache = new WeakMap<MemoizedHeightAtGrid, (gx: number, gz: number) => number>();

function sharedMemoizedGridHeightAt(grid: MemoizedHeightAtGrid): (gx: number, gz: number) => number {
  const cached = memoizedHeightAtGridCache.get(grid);
  if (cached) return cached;
  const memoized = memoizedGridHeightAt(grid.cols, grid.rows, (gx, gz) => grid.heightAt(gx, gz));
  memoizedHeightAtGridCache.set(grid, memoized);
  return memoized;
}

const cachedTerrainSamplers = new WeakSet<TerrainSampler>();

/**
 * Terrain samples repeatedly interpolate the same lattice nodes while seam
 * conformance, hardscape displacement, heightfield construction, normals, and
 * landmark placement are built. The authoritative sampler deliberately keeps
 * its blending logic simple, which means every inner-grid node sample can
 * otherwise re-run smoothstep blending and coarse-grid interpolation dozens
 * of times. This wrapper preserves the exact triangulated sampling equations
 * and node-height calculation, but memoizes pure lattice-node heights once.
 */
export function createCachedTerrainSampler(sampler: TerrainSampler): TerrainSampler {
  if (cachedTerrainSamplers.has(sampler)) return sampler;
  const terrain = sampler.terrain;
  if (!terrain || !validCacheableGrid(terrain)) return sampler;

  const readOuterHeight = createTerrainHeightReader(terrain.heights);
  const gradingDatum = scottTerrainGradingDatum(terrain);
  const outerHeightAt = memoizedGridHeightAt(terrain.cols, terrain.rows, (gx, gz) => {
    const rawHeight = readOuterHeight(gz * terrain.cols + gx) ?? 0;
    return gradeAuthoredTerrainHeight(
      terrain.originX + gx * terrain.cellSize,
      terrain.originZ + gz * terrain.cellSize,
      rawHeight,
      gradingDatum,
    );
  });
  const sampleOuter = (x: number, z: number): number => sampleCachedTriangulatedGrid(terrain, outerHeightAt, x, z);

  const blendedInner = createBlendedInnerGrid(terrain, terrain.inner);
  if (!blendedInner) {
    const cached: TerrainSampler = {
      terrain,
      hasTerrain: sampler.hasTerrain,
      sampleHeight: sampleOuter,
      cellSizeAt: sampler.cellSizeAt,
    };
    cachedTerrainSamplers.add(cached);
    return cached;
  }

  const innerHeightAt = sharedMemoizedGridHeightAt(blendedInner);
  const sampleInner = (x: number, z: number): number => sampleCachedTriangulatedGrid(blendedInner, innerHeightAt, x, z);
  const minX = blendedInner.originX;
  const minZ = blendedInner.originZ;
  const maxX = blendedInner.originX + (blendedInner.cols - 1) * blendedInner.cellSize;
  const maxZ = blendedInner.originZ + (blendedInner.rows - 1) * blendedInner.cellSize;
  const cached: TerrainSampler = {
    terrain,
    hasTerrain: sampler.hasTerrain,
    sampleHeight: (x, z) => (x >= minX && x <= maxX && z >= minZ && z <= maxZ ? sampleInner(x, z) : sampleOuter(x, z)),
    cellSizeAt: sampler.cellSizeAt,
  };
  cachedTerrainSamplers.add(cached);
  return cached;
}

const NEW_CABELL_CURVED_EAST_WALKWAY_ID = "w879956819";
const NEW_CABELL_CURVED_WEST_WALKWAY_ID = "w879956821";
export const LAWN_COLONNADE_HERRINGBONE_FOOTWAY_IDS = Object.freeze(["w267801594", "w267801599"]);

export function hardscapeEmissionLines(lines: readonly WorldLine[]): readonly WorldLine[] {
  const east = lines.find((line) => line.id === NEW_CABELL_CURVED_EAST_WALKWAY_ID);
  const west = lines.find((line) => line.id === NEW_CABELL_CURVED_WEST_WALKWAY_ID);
  if (!east || !west || east.points.length < 2 || west.points.length < 2) return lines;
  const sharedEastStart = east.points[0]!;
  const sharedWestStart = west.points[0]!;
  if (Math.hypot(sharedEastStart[0] - sharedWestStart[0], sharedEastStart[1] - sharedWestStart[1]) > 1e-7) return lines;
  // OSM splits the curved court footway at the north-connector junction, but
  // the measured ownership footprint used by the courtyard is one continuous
  // two-metre ribbon. Emit that continuous ribbon once: independent butt-ended
  // ribbons both overlap and leave arris gaps at the curved junction. This is
  // a replacement of the two measured centerlines, not an additional overlay.
  const combined: WorldLine = {
    ...east,
    points: [
      ...[...west.points].reverse().map((point) => [point[0], point[1]] as Vec2),
      ...east.points.slice(1).map((point) => [point[0], point[1]] as Vec2),
    ],
  };
  return lines.flatMap((line) => {
    if (line.id === NEW_CABELL_CURVED_WEST_WALKWAY_ID) return [];
    if (line.id === NEW_CABELL_CURVED_EAST_WALKWAY_ID) return [combined];
    return [line];
  });
}

export function hardscapeEmissionCenterline(line: WorldLine, sourcePoints: readonly Vec2[] = line.points): readonly Vec2[] {
  // Measured hardscape normally uses a small plan simplification before
  // ribbon construction. New Cabell's narrow measured walkway family is the
  // ownership boundary subtracted from the courtyard mineral, so simplifying
  // these few vertices makes the emitted walking surface narrower in plan
  // than its measured footprint. Preserve exactly this family; every other
  // measured/unmeasured hardscape centerline keeps the existing cost control.
  if (isNewCabellMeasuredWalkway(line)) return sourcePoints;
  const epsilon = Math.min(0.75, Math.max(0.3, line.width * 0.12));
  return simplifyPolyline(sourcePoints, epsilon);
}

function densifyPolyline(
  points: readonly (readonly [number, number])[],
  terrain: TerrainSampler,
  maxStep?: number,
  tolerance = 0.08,
  minStep?: number,
): [number, number][] {
  if (points.length < 2) return points.map((p) => [p[0], p[1]]);
  const dense: [number, number][] = [[points[0]![0], points[0]![1]]];
  const emit = (a: readonly [number, number], b: readonly [number, number], ha: number, hb: number): void => {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const mx = (a[0] + b[0]) / 2;
    const mz = (a[1] + b[1]) / 2;
    const localCell = terrain.cellSizeAt(mx, mz) || 10;
    const effectiveMaxStep = maxStep ?? Math.min(32, Math.max(4, localCell * 2));
    const effectiveMinStep = minStep ?? Math.min(8, Math.max(1.5, localCell));
    const hm = terrain.sampleHeight(mx, mz);
    const error = Math.abs(hm - (ha + hb) / 2);
    if (length <= effectiveMaxStep && (error <= tolerance || length <= effectiveMinStep)) {
      dense.push([b[0], b[1]]);
      return;
    }
    const mid: [number, number] = [mx, mz];
    emit(a, mid, ha, hm);
    emit(mid, b, hm, hb);
  };
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]!;
    const b = points[i + 1]!;
    emit(a, b, terrain.sampleHeight(a[0], a[1]), terrain.sampleHeight(b[0], b[1]));
  }
  return dense;
}

function createSmoothTerrainNormalSampler(terrain: TerrainSampler): (x: number, z: number, out: [number, number, number]) => void {
  const grid = terrain.terrain;
  if (!grid || grid.cols < 2 || grid.rows < 2) {
    return (_x, _z, out) => {
      out[0] = 0;
      out[1] = 1;
      out[2] = 0;
    };
  }

  interface NormalLattice {
    cellSize: number;
    originX: number;
    originZ: number;
    cols: number;
    rows: number;
    heightAt(gx: number, gz: number): number;
  }

  const createLatticeSampler = (lattice: NormalLattice, precomputeNormals = false): ((x: number, z: number, out: [number, number, number]) => void) => {
    const { cellSize, originX, originZ, cols, rows } = lattice;
    const stride = cols;
    const normalCache: Array<readonly [number, number, number] | undefined> = new Array(cols * rows);
    const precomputed = precomputeNormals ? new Float32Array(cols * rows * 3) : null;
    const computeNormalAt = (gx: number, gz: number): readonly [number, number, number] => {
      const west = lattice.heightAt(Math.max(0, gx - 1), gz);
      const east = lattice.heightAt(Math.min(cols - 1, gx + 1), gz);
      const north = lattice.heightAt(gx, Math.max(0, gz - 1));
      const south = lattice.heightAt(gx, Math.min(rows - 1, gz + 1));
      const dhdx = (east - west) / (cellSize * (gx === 0 || gx === cols - 1 ? 1 : 2));
      const dhdz = (south - north) / (cellSize * (gz === 0 || gz === rows - 1 ? 1 : 2));
      const invLength = 1 / Math.hypot(dhdx, 1, dhdz);
      return [-dhdx * invLength, invLength, -dhdz * invLength] as const;
    };
    if (precomputed) {
      for (let gz = 0; gz < rows; gz += 1) {
        for (let gx = 0; gx < cols; gx += 1) {
          const normal = computeNormalAt(gx, gz);
          const offset = (gz * stride + gx) * 3;
          precomputed[offset] = normal[0];
          precomputed[offset + 1] = normal[1];
          precomputed[offset + 2] = normal[2];
        }
      }
    }
    const normalAt = (gx: number, gz: number): readonly [number, number, number] => {
      const key = gz * stride + gx;
      if (precomputed) {
        const offset = key * 3;
        return [precomputed[offset]!, precomputed[offset + 1]!, precomputed[offset + 2]!];
      }
      const cached = normalCache[key];
      if (cached) return cached;
      const normal = computeNormalAt(gx, gz);
      normalCache[key] = normal;
      return normal;
    };

    // Rounded x/z pairs are usually representable as one exact numeric key:
    // production terrain spans millions of quantized units per axis, but the
    // row-strided product remains below 2^53. Outside the lattice margin (or
    // for a hypothetically huge future grid) fall back to nested pair maps so
    // the cache remains collision-free rather than merely probabilistic.
    const quantization = 10000;
    const minQuantizedX = Math.floor((originX - cellSize) * quantization);
    const minQuantizedZ = Math.floor((originZ - cellSize) * quantization);
    const maxQuantizedX = Math.ceil((originX + cols * cellSize) * quantization);
    const maxQuantizedZ = Math.ceil((originZ + rows * cellSize) * quantization);
    const quantizedWidth = maxQuantizedX - minQuantizedX + 1;
    const quantizedDepth = maxQuantizedZ - minQuantizedZ + 1;
    const useFlatKeys = quantizedWidth * quantizedDepth < Number.MAX_SAFE_INTEGER;
    const flatSampleCache = new Map<number, readonly [number, number, number]>();
    const overflowSampleCache = new Map<number, Map<number, readonly [number, number, number]>>();
    return (x, z, out) => {
      const quantizedX = Math.round(x * quantization);
      const quantizedZ = Math.round(z * quantization);
      const flatX = quantizedX - minQuantizedX;
      const flatZ = quantizedZ - minQuantizedZ;
      const flat = useFlatKeys && quantizedX >= minQuantizedX && quantizedX <= maxQuantizedX && quantizedZ >= minQuantizedZ && quantizedZ <= maxQuantizedZ;
      const flatKey = flatX * quantizedDepth + flatZ;
      let xBucket: Map<number, readonly [number, number, number]> | undefined;
      const cachedSample = flat
        ? flatSampleCache.get(flatKey)
        : (xBucket = overflowSampleCache.get(quantizedX))?.get(quantizedZ);
      if (cachedSample) {
        out[0] = cachedSample[0];
        out[1] = cachedSample[1];
        out[2] = cachedSample[2];
        return;
      }
      const fx = Math.min(Math.max((x - originX) / cellSize, 0), cols - 1);
      const fz = Math.min(Math.max((z - originZ) / cellSize, 0), rows - 1);
      const x0 = Math.min(Math.floor(fx), cols - 2);
      const z0 = Math.min(Math.floor(fz), rows - 2);
      const x1 = x0 + 1;
      const z1 = z0 + 1;
      const tx = fx - x0;
      const tz = fz - z0;

      let w00 = 0;
      let w10: number;
      let w01: number;
      let w11 = 0;
      if (tx + tz <= 1) {
        w00 = 1 - tx - tz;
        w10 = tx;
        w01 = tz;
      } else {
        const u = 1 - tx;
        const v = 1 - tz;
        w11 = 1 - u - v;
        w01 = u;
        w10 = v;
      }

      const n00 = normalAt(x0, z0);
      const n10 = normalAt(x1, z0);
      const n01 = normalAt(x0, z1);
      const n11 = normalAt(x1, z1);
      const nx = n00[0] * w00 + n10[0] * w10 + n01[0] * w01 + n11[0] * w11;
      const ny = n00[1] * w00 + n10[1] * w10 + n01[1] * w01 + n11[1] * w11;
      const nz = n00[2] * w00 + n10[2] * w10 + n01[2] * w01 + n11[2] * w11;
      const invLength = 1 / Math.max(1e-8, Math.hypot(nx, ny, nz));
      const sampled = [nx * invLength, ny * invLength, nz * invLength] as const;
      if (flat) {
        flatSampleCache.set(flatKey, sampled);
      } else {
        let bucket = xBucket;
        if (!bucket) {
          bucket = new Map();
          overflowSampleCache.set(quantizedX, bucket);
        }
        bucket.set(quantizedZ, sampled);
      }
      out[0] = sampled[0];
      out[1] = sampled[1];
      out[2] = sampled[2];
    };
  };

  const sampleOuter = createLatticeSampler({
    cellSize: grid.cellSize,
    originX: grid.originX,
    originZ: grid.originZ,
    cols: grid.cols,
    rows: grid.rows,
    heightAt: (gx, gz) => terrain.sampleHeight(grid.originX + gx * grid.cellSize, grid.originZ + gz * grid.cellSize),
  }, true);
  const rawBlendedInner = createBlendedInnerGrid(grid, grid.inner);
  if (!rawBlendedInner) return sampleOuter;
  const blendedInner = { ...rawBlendedInner, heightAt: sharedMemoizedGridHeightAt(rawBlendedInner) };
  const sampleInner = createLatticeSampler(blendedInner);
  const minX = blendedInner.originX;
  const minZ = blendedInner.originZ;
  const maxX = blendedInner.originX + (blendedInner.cols - 1) * blendedInner.cellSize;
  const maxZ = blendedInner.originZ + (blendedInner.rows - 1) * blendedInner.cellSize;
  return (x, z, out) => {
    if (x >= minX && x <= maxX && z >= minZ && z <= maxZ) sampleInner(x, z, out);
    else sampleOuter(x, z, out);
  };
}

const NEW_CABELL_GUARDRAIL_POST_SIZE = 0.055;
const NEW_CABELL_GUARDRAIL_RAIL_SIZE = 0.045;
const NEW_CABELL_GUARDRAIL_MAX_SPAN = 2.2;
const NEW_CABELL_GUARDRAIL_TOP_HEIGHT = 0.88;
const NEW_CABELL_GUARDRAIL_MID_HEIGHT = 0.48;

type BarrierVector = readonly [number, number, number];

function subtractBarrierVector(a: BarrierVector, b: BarrierVector): [number, number, number] {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function crossBarrierVector(a: BarrierVector, b: BarrierVector): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function normalizeBarrierVector(v: BarrierVector): [number, number, number] {
  const length = Math.hypot(v[0], v[1], v[2]);
  return length < 1e-8 ? [0, 0, 0] : [v[0] / length, v[1] / length, v[2] / length];
}

function barrierCorner(center: BarrierVector, side: BarrierVector, up: BarrierVector, sideSign: number, upSign: number, halfSize: number): [number, number, number] {
  return [
    center[0] + side[0] * sideSign * halfSize + up[0] * upSign * halfSize,
    center[1] + side[1] * sideSign * halfSize + up[1] * upSign * halfSize,
    center[2] + side[2] * sideSign * halfSize + up[2] * upSign * halfSize,
  ];
}

function pushGuardrailBeam(
  sink: GeometrySink,
  start: BarrierVector,
  end: BarrierVector,
  halfSize: number,
  color: readonly [number, number, number],
): void {
  const axis = normalizeBarrierVector(subtractBarrierVector(end, start));
  if (axis[0] === 0 && axis[1] === 0 && axis[2] === 0) return;
  let side = normalizeBarrierVector([-axis[2], 0, axis[0]]);
  if (side[0] === 0 && side[1] === 0 && side[2] === 0) side = [1, 0, 0];
  const up = normalizeBarrierVector(crossBarrierVector(side, axis));
  const s00 = barrierCorner(start, side, up, -1, -1, halfSize);
  const s01 = barrierCorner(start, side, up, 1, -1, halfSize);
  const s11 = barrierCorner(start, side, up, 1, 1, halfSize);
  const s10 = barrierCorner(start, side, up, -1, 1, halfSize);
  const e00 = barrierCorner(end, side, up, -1, -1, halfSize);
  const e01 = barrierCorner(end, side, up, 1, -1, halfSize);
  const e11 = barrierCorner(end, side, up, 1, 1, halfSize);
  const e10 = barrierCorner(end, side, up, -1, 1, halfSize);
  const [r, g, b] = color;
  pushQuad(sink, ...s00, ...e00, ...e10, ...s10, -side[0], -side[1], -side[2], r, g, b);
  pushQuad(sink, ...s01, ...s11, ...e11, ...e01, side[0], side[1], side[2], r, g, b);
  pushQuad(sink, ...s00, ...s01, ...e01, ...e00, -up[0], -up[1], -up[2], r, g, b);
  pushQuad(sink, ...s10, ...e10, ...e11, ...s11, up[0], up[1], up[2], r, g, b);
}

function pushGuardrailPost(
  sink: GeometrySink,
  x: number,
  z: number,
  bottomY: number,
  topY: number,
  tangentX: number,
  tangentZ: number,
  color: readonly [number, number, number],
): void {
  const half = NEW_CABELL_GUARDRAIL_POST_SIZE / 2;
  const length = Math.hypot(tangentX, tangentZ) || 1;
  const ux = tangentX / length;
  const uz = tangentZ / length;
  const vx = -uz;
  const vz = ux;
  const corner = (bottom: boolean, su: number, sv: number): [number, number, number] => [
    x + ux * su * half + vx * sv * half,
    bottom ? bottomY : topY,
    z + uz * su * half + vz * sv * half,
  ];
  const b00 = corner(true, -1, -1);
  const b01 = corner(true, 1, -1);
  const b11 = corner(true, 1, 1);
  const b10 = corner(true, -1, 1);
  const t00 = corner(false, -1, -1);
  const t01 = corner(false, 1, -1);
  const t11 = corner(false, 1, 1);
  const t10 = corner(false, -1, 1);
  const [r, g, b] = color;
  pushQuad(sink, ...b00, ...b01, ...t01, ...t00, -vx, 0, -vz, r, g, b);
  pushQuad(sink, ...b01, ...b11, ...t11, ...t01, ux, 0, uz, r, g, b);
  pushQuad(sink, ...b11, ...b10, ...t10, ...t11, vx, 0, vz, r, g, b);
  pushQuad(sink, ...b10, ...b00, ...t00, ...t10, -ux, 0, -uz, r, g, b);
  pushQuad(sink, ...t00, ...t01, ...t11, ...t10, 0, 1, 0, r, g, b);
}

/**
 * Emits the measured New Cabell west-stair barrier as the most conservative
 * object supported by its normalized OSM kind: a thin dark guardrail rather
 * than unsupported masonry. Supports stay on the exact measured centerline,
 * including both original vertices at every bend/end, while rails are broken
 * into walking-scale spans and terrain-following posts.
 */
export function pushNewCabellGuardrailBarrier(
  line: WorldLine,
  terrain: TerrainSampler,
  sinkFor: (x: number, z: number) => GeometrySink,
): void {
  const color = colorRGB(LAMP_DARK);
  const emittedPosts = new Set<string>();
  for (let index = 0; index < line.points.length - 1; index += 1) {
    const a = line.points[index]!;
    const c = line.points[index + 1]!;
    const dx = c[0] - a[0];
    const dz = c[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length < 1e-6) continue;
    const divisions = Math.max(1, Math.ceil(length / NEW_CABELL_GUARDRAIL_MAX_SPAN));
    const supports: Array<{ x: number; z: number; ground: number }> = [];
    for (let division = 0; division <= divisions; division += 1) {
      const t = division / divisions;
      const x = division === 0 ? a[0] : division === divisions ? c[0] : a[0] + dx * t;
      const z = division === 0 ? a[1] : division === divisions ? c[1] : a[1] + dz * t;
      supports.push({ x, z, ground: terrain.sampleHeight(x, z) });
    }
    for (const support of supports) {
      const postKey = `${support.x}:${support.z}`;
      if (emittedPosts.has(postKey)) continue;
      emittedPosts.add(postKey);
      const sink = sinkFor(support.x, support.z);
      pushGuardrailPost(
        sink,
        support.x,
        support.z,
        support.ground - 0.08,
        support.ground + NEW_CABELL_GUARDRAIL_TOP_HEIGHT + 0.03,
        dx,
        dz,
        color,
      );
    }
    for (let supportIndex = 0; supportIndex < supports.length - 1; supportIndex += 1) {
      const start = supports[supportIndex]!;
      const end = supports[supportIndex + 1]!;
      const sink = sinkFor((start.x + end.x) / 2, (start.z + end.z) / 2);
      for (const height of [NEW_CABELL_GUARDRAIL_MID_HEIGHT, NEW_CABELL_GUARDRAIL_TOP_HEIGHT]) {
        pushGuardrailBeam(
          sink,
          [start.x, start.ground + height, start.z],
          [end.x, end.ground + height, end.z],
          NEW_CABELL_GUARDRAIL_RAIL_SIZE / 2,
          color,
        );
      }
    }
  }
}

export function buildTerrain(world: WorldSnapshot, chunks: ChunkBuilder, materials: WorldMaterials, sampler?: TerrainSampler, options: TerrainBuildOptions = {}): TerrainResult {
  const group = new THREE.Group();
  group.name = "terrain";
  const terrain = createCachedTerrainSampler(sampler ?? createTerrainSampler(world.terrain));
  const terrainConformance = createTerrainConformance(terrain);
  const measuredPathConformance = createTerrainConformance(terrain, { maximumLiftDeviation: 0.012 });
  // Outer-grid hardscape still needs positive terrain contact (no poke-through
  // shards at JPJ or along peripheral corridors), but unlike the measured central
  // corridors its edge bands may sit closer to the ground plane: an 8 mm clearance
  // floor keeps surfaces visibly above terrain while roughly halving refinement
  // cost on rolling 10 m-cell terrain compared with the central 18 mm standard.
  const outerHardscapeConformance = createTerrainConformance(terrain, { minimumClearance: 0.008, minimumTolerance: 0.02 });

  const constructionObserver = options.constructionObserver;
  constructionObserver?.begin?.("terrain.base-ground");
  try {
    buildBaseGround(world, group, materials, terrain);
  } finally {
    constructionObserver?.end?.("terrain.base-ground");
  }
  const innerGrid = terrain.terrain?.inner;
  const detailBounds = innerGrid
    ? {
        minX: innerGrid.originX,
        minZ: innerGrid.originZ,
        maxX: innerGrid.originX + (innerGrid.cols - 1) * innerGrid.cellSize,
        maxZ: innerGrid.originZ + (innerGrid.rows - 1) * innerGrid.cellSize,
      }
    : undefined;
  constructionObserver?.begin?.("terrain.ground-detail");
  let groundDetail: GroundDetailLookup | null = null;
  try {
    groundDetail = options.groundDetail === false
      ? null
      : createGroundDetailLookup(world.areas, world.lines, world.points, detailBounds);
  } finally {
    constructionObserver?.end?.("terrain.ground-detail");
  }
  constructionObserver?.begin?.("terrain.heightfield-initial");
  let heightfield: HeightfieldBuildResult | null = null;
  try {
    heightfield = options.heightfield === false
      ? null
      : buildHeightfieldTerrain(world, group, materials, terrain, options.initialDistanceScale ?? 1, groundDetail, options.initialHeightfieldTiles);
  } finally {
    constructionObserver?.end?.("terrain.heightfield-initial");
  }
  const heightfieldCoverEnabled = heightfield !== null || (
    options.heightfield === false &&
    terrain.terrain !== undefined &&
    terrain.terrain.cols >= 2 &&
    terrain.terrain.rows >= 2
  );

  const tracked = new Map<GeometrySink, number>();
  const trackSink = (x: number, z: number, slot: "solid" | "water"): GeometrySink => {
    const sink = chunks.sinkFor(x, z, slot);
    if (!tracked.has(sink)) tracked.set(sink, sink.positions.length);
    return sink;
  };
  const displaceTrackedSinks = (): void => {
    const sampleSmoothNormal = createSmoothTerrainNormalSampler(terrain);
    const smoothNormal: [number, number, number] = [0, 1, 0];

    for (const [sink, start] of tracked) {
      const positions = sink.positions;
      const normals = sink.normals;
      const vertexCount = Math.floor((positions.length - start) / 3);
      const terrainFollowing = new Uint8Array(vertexCount);
      const sampleHeight = terrain.sampleHeight;
      let vertexIndex = 0;
      for (let i = start; i < positions.length; i += 3) {
        const nx = normals[i] ?? 0;
        const ny = normals[i + 1] ?? 0;
        const nz = normals[i + 2] ?? 0;
        // Squared-horizontal comparison is exact for this strict 0.05 radius
        // test in normal floating-point use and avoids millions of hypot calls.
        terrainFollowing[vertexIndex] = ny > 0.9 && nx * nx + nz * nz < 0.0025 ? 1 : 0;
        positions[i + 1] = (positions[i + 1] ?? 0) + sampleHeight(positions[i] ?? 0, positions[i + 2] ?? 0);
        vertexIndex += 1;
      }
      for (let tri = start; tri + 8 < positions.length; tri += 9) {
        const firstVertex = Math.floor((tri - start) / 3);
        const smooth = terrainFollowing[firstVertex] === 1 && terrainFollowing[firstVertex + 1] === 1 && terrainFollowing[firstVertex + 2] === 1;
        if (smooth) {
          for (let v = 0; v < 3; v += 1) {
            const n = tri + v * 3;
            sampleSmoothNormal(positions[n] ?? 0, positions[n + 2] ?? 0, smoothNormal);
            normals[n] = smoothNormal[0];
            normals[n + 1] = smoothNormal[1];
            normals[n + 2] = smoothNormal[2];
          }
          continue;
        }

        const ax = positions[tri]!;
        const ay = positions[tri + 1]!;
        const az = positions[tri + 2]!;
        const bx = positions[tri + 3]!;
        const by = positions[tri + 4]!;
        const bz = positions[tri + 5]!;
        const cx = positions[tri + 6]!;
        const cy = positions[tri + 7]!;
        const cz = positions[tri + 8]!;
        const ux = bx - ax;
        const uy = by - ay;
        const uz = bz - az;
        const vx = cx - ax;
        const vy = cy - ay;
        const vz = cz - az;
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz);
        if (len < 1e-8) continue;
        nx /= len;
        ny /= len;
        nz /= len;
        for (let v = 0; v < 3; v += 1) {
          const n = tri + v * 3;
          normals[n] = nx;
          normals[n + 1] = ny;
          normals[n + 2] = nz;
        }
      }
    }
  };

  const axis = lawnAxis(world);
  const centralGroundsLine = (line: WorldLine): boolean => {
    if (!axis) return false;
    return line.points.some((point) => {
      const c = axisCoords(axis, point[0], point[1]);
      return c.t > -85 && c.t < axis.length + 145 && Math.abs(c.l) < 142;
    });
  };
  const centralGroundsArea = (area: WorldArea): boolean => {
    if (!axis) return false;
    const [cx, cz] = polygonCentroid(area.outline);
    const c = axisCoords(axis, cx, cz);
    return c.t > -85 && c.t < axis.length + 145 && Math.abs(c.l) < 142;
  };
  const highResolutionCell = terrain.terrain?.inner?.cellSize ?? 0;
  const measuredCellCutoff = highResolutionCell > 0 ? highResolutionCell * 1.01 : 0;
  const measuredHardscapeArea = (area: WorldArea): boolean => {
    if (measuredCellCutoff <= 0) return false;
    const [cx, cz] = polygonCentroid(area.outline);
    return terrain.cellSizeAt(cx, cz) <= measuredCellCutoff;
  };
  const measuredHardscapeLine = (line: WorldLine): boolean =>
    measuredCellCutoff > 0 && line.points.some((point) => terrain.cellSizeAt(point[0], point[1]) <= measuredCellCutoff);
  // Cost-bounded contact correctness: hardscape near the measured terrain grid
  // (the walkable campus fabric, including the JPJ approach just south of
  // the grid edge) receives conforming surface refinement. Far-flung exurban
  // network fragments keep cheaper centerline-densified ribbons, where remaining
  // error is small because outer USGS relief is gentle away from the core hills.
  // When no high-resolution grid exists at all, correctness wins by default.
  const MEASURED_CONTACT_MARGIN = 180;
  const measuredContactBounds = detailBounds
    ? {
        minX: detailBounds.minX - MEASURED_CONTACT_MARGIN,
        minZ: detailBounds.minZ - MEASURED_CONTACT_MARGIN,
        maxX: detailBounds.maxX + MEASURED_CONTACT_MARGIN,
        maxZ: detailBounds.maxZ + MEASURED_CONTACT_MARGIN,
      }
    : undefined;
  const pointInMeasuredContact = (x: number, z: number): boolean =>
    measuredContactBounds === undefined ||
    (x >= measuredContactBounds.minX && x <= measuredContactBounds.maxX && z >= measuredContactBounds.minZ && z <= measuredContactBounds.maxZ);
  const measuredContactLine = (line: WorldLine): boolean => line.points.some((point) => pointInMeasuredContact(point[0], point[1]));
  const measuredContactArea = (area: WorldArea): boolean => {
    const [cx, cz] = polygonCentroid(area.outline);
    return pointInMeasuredContact(cx, cz);
  };
  const campusRouteContinuityEnabled = options.campusRouteContinuity !== false;
  const campusRouteLine = (line: WorldLine): boolean => campusRouteContinuityEnabled && lineInCampusRouteContinuityCorridor(line);
  const campusRouteArea = (area: WorldArea): boolean => campusRouteContinuityEnabled && ringInCampusRouteContinuityBounds(area.outline);
  const lawnPanels = axis ? findLawnPanelLayout(world, axis) : null;
  const plazaMasks = collectSurfaceMasks(world.areas, "plaza");
  const colonnadeSpots: [number, number][] = [];
  const solidSink = (x: number, z: number) => trackSink(x, z, "solid");
  const waterSink = (x: number, z: number) => trackSink(x, z, "water");
  const measuredStairs = collectMeasuredStairRuns(world, terrain);
  // Canonical measured-stair cells own their horizontal walking surface. Other
  // footway/crossing ribbons must not be draped through those cells merely
  // because their OSM centerline touches or crosses the stair corridor; clip
  // them analytically at the same ownership boundaries instead of painting a
  // thicker stair slab over a competing surface.
  const measuredStairSupportMasks: SurfaceMask[] = measuredStairs.runs.flatMap((stairRun) => stairRun.partition
    ? stairRun.supportCells.flatMap((cell) => {
        if (cell.points.length < 3) return [];
        let minX = Infinity;
        let minZ = Infinity;
        let maxX = -Infinity;
        let maxZ = -Infinity;
        for (const point of cell.points) {
          minX = Math.min(minX, point[0]);
          minZ = Math.min(minZ, point[1]);
          maxX = Math.max(maxX, point[0]);
          maxZ = Math.max(maxZ, point[1]);
        }
        // Grow the ownership mask by the maximum adjoining footway half-width.
          // Centerline clipping against the bare cell cannot represent the
          // ribbon's perpendicular reach: a footway ending beside a landing can
          // otherwise leave a gray strip physically inside the stair cell even
          // when its centerline stops outside. This conservative convex offset
          // makes the footway end at the construction boundary instead.
          const outline = offsetConvexRingOutward(cell.points, 1.05);
          for (const point of outline) {
            minX = Math.min(minX, point[0]);
            minZ = Math.min(minZ, point[1]);
            maxX = Math.max(maxX, point[0]);
            maxZ = Math.max(maxZ, point[1]);
          }
          return [{ outline, holes: [], minX, minZ, maxX, maxZ }];
      })
    : []);
  const hardscapeExclusionMasks = [...plazaMasks, ...measuredStairSupportMasks];
  const lawnSection = axis ? buildLawnSection(world) : null;
  const colonnadeOwnershipMasksByLineId = lawnSection ? colonnadeHerringboneOwnershipMasks(lawnSection) : new Map<string, SurfaceMask[]>();
  const structuredCrossings = collectStructuredCrossings(world, terrain);
  const circulationSlices = collectCirculationCrossSections(world);
  const circulationSliceByRoadId = new Map(circulationSlices.map((slice) => [slice.line.id, slice]));
  const circulationReplacedCrossingIds = new Set(
    circulationSlices.flatMap((slice) => slice.crossings.map((crossing) => crossing.lineId)),
  );

  const hardscapeEnabled = options.hardscape !== false;
  if (hardscapeEnabled) {
  constructionObserver?.begin?.("terrain.hardscape-emit");
  for (const area of world.areas) {
    if (area.outline.length < 3) continue;
    const color = AREA_COLORS[area.kind] ?? PLAZA;
    const y = AREA_HEIGHTS[area.kind] ?? 0.04;
    const slot = area.kind === "water" ? "water" : "solid";
    const outline = simplifyRing(area.outline, 0.4);
    const holes = area.holes?.map((hole) => simplifyRing(hole, 0.4));
    const designedLawn = lawnPanels?.areaId === area.id;
    const centralArea = centralGroundsArea(area);
    const measuredArea = measuredHardscapeArea(area);
    if (!usesHeightfieldCoverColor(area, heightfieldCoverEnabled, lawnPanels?.areaId ?? null, terrain)) {
      pushShadedPolygonCapTo(
        outline,
        holes,
        y,
        color,
        (x, z) => trackSink(x, z, slot),
        areaTint(area, designedLawn ? lawnPanels : null, outline, holes, groundDetail),
        designedLawn ? 3.8 : capDetailSize(area.kind),
        designedLawn ? 9 : 7,
        area.kind === "plaza"
          ? centralArea || measuredArea
            ? terrainConformance
            : measuredContactArea(area)
              ? outerHardscapeConformance
              : undefined
          : (area.kind === "parking" || area.kind === "construction") && centralArea
            ? terrainConformance
            : undefined,
      );
    }
    if (area.kind === "water") {
      const shoreline = densifyPolyline([...outline, outline[0]!], terrain);
      pushFlatRibbonTo(shoreline, 0.34, SURFACE_Y.shore, WATER_SHORE, solidSink, (hashString(area.id) % 389) + 1);
    } else if (area.kind === "plaza") {
      const perimeter = measuredArea
        ? [...outline, outline[0]!].map((point) => [point[0], point[1]] as [number, number])
        : densifyPolyline([...outline, outline[0]!], terrain);
      pushClosedPerimeterBandTo(perimeter, 0.24, y + 0.018, PATH_EDGE, solidSink, (hashString(area.id) % 457) + 1, 1, measuredArea || centralArea ? terrainConformance : measuredContactArea(area) ? outerHardscapeConformance : undefined);
      if (options.plazaPaving !== false && (centralArea || campusRouteArea(area)) && ringArea(outline) >= 24) {
        pushPlazaPavingJointsTo(outline, holes ?? [], y + PLAZA_PAVING_JOINT_LIFT, solidSink, measuredArea || centralArea ? terrainConformance : measuredContactArea(area) ? outerHardscapeConformance : undefined);
      }
    }
  }

  let explicitColonnades = false;
  const crossingCarriagewayIndex = buildCarriagewayIndex(world.lines);
  const hardscapeLines = hardscapeEmissionLines(world.lines);
  const curvedNewCabellEmission = hardscapeLines.find((line) => line.id === NEW_CABELL_CURVED_EAST_WALKWAY_ID);
  const curvedNewCabellFootprint = curvedNewCabellEmission ? measuredRibbonFootprint(curvedNewCabellEmission.points, curvedNewCabellEmission.width) : [];
  for (const line of hardscapeLines) {
    if (line.points.length < 2) continue;
    // w879956824 is measured layer=-1 stair evidence inside the west underpass.
    // It is rejected by the layer-zero measured-stair support model, so drawing
    // it again as an ordinary terrain-draped surface creates the broad zigzag
    // plate that used to obscure the open west courtyard stair. Keep the OSM
    // evidence in world data but do not fabricate an unsupported surface at
    // courtyard grade.
    if (line.id === "w879956824") continue;
    if (circulationSliceByRoadId.has(line.id) || circulationReplacedCrossingIds.has(line.id)) continue;
    if (line.id.startsWith("colonnade")) {
      explicitColonnades = true;
      const colonnadePoints = densifyPolyline(line.points, terrain);
      pushFlatRibbonTo(colonnadePoints, line.width, SURFACE_Y.path + 0.004, PATH, solidSink);
      pushFlatRibbonTo(colonnadePoints, line.width + 1.2, 3.05, TRIM_WHITE, solidSink);
      pushWallStripTo(colonnadePoints, line.width + 1.2, 0.3, TRIM_WHITE, 3.05, solidSink);
      collectColonnadeColumns(line, colonnadeSpots);
      continue;
    }
    if (line.kind === "wall" || line.kind === "barrier") {
      // The measured west-stair barrier is emitted after terrain displacement
      // as a thin segmented guardrail. Drawing it here as a densely draped
      // strip would turn the generic barrier evidence into a stone ribbon.
      if (line.id !== NEW_CABELL_WEST_STAIR_BARRIER_ID) {
        const height = line.kind === "wall" ? 1.05 : 0.85;
        pushWallStripTo(densifyPolyline(line.points, terrain), line.width, height, LINE_COLORS[line.kind], 0, solidSink);
      }
      continue;
    }
    if (structuredCrossings.byLineId.has(line.id)) continue;
    const simplified = hardscapeEmissionCenterline(line);
    const newCabellWalkway = isNewCabellMeasuredWalkway(line);
    const newCabellBluestoneTerrace = isNewCabellBluestoneTerraceWalkway(line);
    // Exact measured ownership must not acquire planimetric noise from
    // elevation-driven midpoint densification. Terrain conformance already
    // subdivides these flush ribbons vertically along the authoritative
    // lattice, so the New Cabell family keeps the measured plan vertices exact.
    const points = newCabellWalkway ? simplified.map((point) => [point[0], point[1]] as Vec2) : densifyPolyline(simplified, terrain);
    const tintSeed = (hashString(line.id) % 977) + 1;
    if (line.kind === "water") {
      pushFlatRibbonTo(points, line.width + 1.35, 0.012, GRASS_DARK, solidSink, (hashString(line.id) % 733) + 1);
      pushFlatRibbonTo(points, line.width, 0.03, LINE_COLORS.water, waterSink, tintSeed);
      continue;
    }
    const centralEdge = centralGroundsLine(line);
    const measuredLine = measuredHardscapeLine(line);
    const campusRouteEdge = campusRouteLine(line);
    const detailedRouteEdge = centralEdge || campusRouteEdge;
    const flushConcreteFootway = newCabellWalkway || (centralEdge && line.circulation?.feature === "footway" && line.circulation.surface === "concrete");
    const edgePoints = measuredLine
      ? newCabellWalkway
        ? simplified.map((point) => [point[0], point[1]] as [number, number])
        : flushConcreteFootway
          ? densifyPolyline(simplified, terrain)
          : simplified.map((point) => [point[0], point[1]] as [number, number])
      : detailedRouteEdge
        ? densifyPolyline(simplified, terrain, 20, 0.14)
        : [];
    if (line.kind === "road") {
      const named = line.nameIndex !== undefined;
      const curb = named && line.width >= 8;
      const constructedEdge = usesConstructedRoadEdge(line);
      if (detailedRouteEdge && (centralEdge || usesConstructedRoadSurface(line))) {
        if (constructedEdge) {
          pushFlatRibbonTo(edgePoints, line.width + 0.56, SURFACE_Y.roadBed, CONCRETE, solidSink, tintSeed + 7, 0.9, terrainConformance);
        } else {
          pushFlatRibbonTo(edgePoints, line.width + 0.92, SURFACE_Y.roadShoulder, ROAD_EDGE, solidSink, tintSeed + 7, 0.9, terrainConformance);
        }
      } else if (curb && constructedEdge) {
        pushFlatRibbonTo(points, line.width + 0.56, SURFACE_Y.roadBed, CONCRETE, solidSink, tintSeed + 11, 1, measuredContactLine(line) ? outerHardscapeConformance : undefined);
      }
      if (detailedRouteEdge && usesConstructedRoadSurface(line)) {
        pushRoadSurfaceConstructionTo(points, line.width, line.circulation?.surface, SURFACE_Y.road, roadSurfaceColor(line), solidSink, tintSeed, terrainConformance);
      } else {
        pushFlatRibbonTo(points, line.width, SURFACE_Y.road, roadSurfaceColor(line), solidSink, tintSeed, 1, usesConstructedRoadSurface(line) ? (centralEdge || measuredLine ? terrainConformance : measuredContactLine(line) ? outerHardscapeConformance : undefined) : centralEdge ? terrainConformance : undefined);
      }
      if (named && line.width >= 8) {
        pushDashedRibbonTo(points, 0.14, SURFACE_Y.roadPaint, ROAD_MARKING, solidSink, 3, 9, 0, 2.2, usesConstructedRoadSurface(line) ? (detailedRouteEdge || measuredLine ? terrainConformance : measuredContactLine(line) ? outerHardscapeConformance : undefined) : detailedRouteEdge ? terrainConformance : undefined);
      }
      continue;
    }
    if (measuredStairs.byLineId.has(line.id)) continue;
    const colonnadeOwnershipMasks = colonnadeOwnershipMasksByLineId.get(line.id) ?? [];
    const lineExclusionMasks = colonnadeOwnershipMasks.length > 0
      ? [...hardscapeExclusionMasks, ...colonnadeOwnershipMasks]
      : hardscapeExclusionMasks;
    const runs = clipPolylineOutsideMasks(points, lineExclusionMasks);
    const edgeRuns = clipPolylineOutsideMasks(edgePoints, lineExclusionMasks);
    const centralLawn = axis && isCentralLawnPath(line, axis);
    if (line.circulation?.feature === "crossing") {
      for (const run of runs) {
        pushPedestrianCrossingTo(run, line.width, line.circulation.surface, detailedRouteEdge, solidSink, tintSeed, detailedRouteEdge ? terrainConformance : measuredContactLine(line) ? outerHardscapeConformance : undefined, crossingCarriagewayIndex);
      }
      continue;
    }
    const surfaceColor = pathSurfaceColor(line);
    const edgeColor = pathEdgeColor(line, centralLawn === true);
    const constructedPath = usesConstructedPathEdge(line);
    const jointSpec = detailedRouteEdge ? pathSurfaceJointSpec(line) : null;
    const bedWidth = line.width + (centralLawn ? 0.3 : 0.34);
    const edgeConformance = measuredLine
      ? flushConcreteFootway
        ? measuredPathConformance
        : terrainConformance
      : usesConstructedPathEdge(line) && measuredContactLine(line)
        ? outerHardscapeConformance
        : undefined;
    if (centralEdge && !constructedPath) {
      for (const run of edgeRuns) {
        const innerHalfWidth = line.width >= 1.8 ? bedWidth / 2 : line.width / 2;
        pushFlatRibbonSideBandsTo(run, innerHalfWidth, (line.width + 0.56) / 2, SURFACE_Y.pathBlend, PATH_BLEND, solidSink, tintSeed + 13, 0.85, edgeConformance);
      }
    }
    const surfaceRuns = measuredLine ? edgeRuns : runs;
    for (const run of surfaceRuns) {
      if (line.width >= 1.8 && !newCabellWalkway) {
        if (measuredLine) {
          pushFlatRibbonSideBandsTo(run, line.width / 2, bedWidth / 2, SURFACE_Y.pathBed, edgeColor, solidSink, tintSeed + 17, 1, edgeConformance);
        } else {
          pushFlatRibbonTo(run, bedWidth, SURFACE_Y.pathBed, edgeColor, solidSink, tintSeed + 17, 1, edgeConformance);
        }
      }
      // New Cabell's measured footway finish is a thin walking-scale concrete
      // surface, not a broad dark bed plus floating ribbon. Its visible top is
      // only 28 mm above the authoritative terrain/collision support.
      if (line.id === "w879956818" && curvedNewCabellFootprint.length >= 3) {
        // The short north connector joins the continuous curved ribbon in a Y.
        // A second butt-ended ribbon would overlap almost a square metre of
        // coplanar walking surface at that junction. Emit only the connector's
        // exact measured remainder; the curved ribbon already owns the overlap.
        // Joints/arris below remain separate raised construction systems.
        const connectorFootprint = measuredRibbonFootprint(run, line.width);
        const remainderFragments = polygonDifferenceByVerticalDecomposition(connectorFootprint, [curvedNewCabellFootprint]);
        for (const fragment of remainderFragments) {
          pushShadedPolygonCapTo(fragment, undefined, NEW_CABELL_WALKWAY_SURFACE_LIFT, surfaceColor, solidSink, undefined, 3, 7, edgeConformance, newCabellBluestoneTerrace ? newCabellBluestoneVertexColor : undefined);
        }
      } else {
        pushFlatRibbonTo(run, line.width, newCabellWalkway ? NEW_CABELL_WALKWAY_SURFACE_LIFT : SURFACE_Y.path, surfaceColor, solidSink, tintSeed, 1, edgeConformance, newCabellBluestoneTerrace);
      }
      if (jointSpec) {
        pushPathSurfaceJointsTo(run, line.width, jointSpec, solidSink, flushConcreteFootway ? measuredPathConformance : terrainConformance);
      }
    }
  }

  const emitLegacyCirculationRoadRun = (slice: CirculationSliceModel, sourcePoints: readonly Vec2[]): void => {
    const line = slice.line;
    const simplified = hardscapeEmissionCenterline(line, sourcePoints);
    const points = densifyPolyline(simplified, terrain);
    if (points.length < 2) return;
    const tintSeed = (hashString(line.id) % 977) + 1;
    const centralEdge = centralGroundsLine(line);
    const measuredLine = measuredHardscapeLine(line);
    const detailedRouteEdge = centralEdge || campusRouteLine(line);
    const edgePoints = measuredLine
      ? simplified.map((point) => [point[0], point[1]] as [number, number])
      : detailedRouteEdge
        ? densifyPolyline(simplified, terrain, 20, 0.14)
        : [];
    const named = line.nameIndex !== undefined;
    const curb = named && line.width >= 8;
    const constructedEdge = usesConstructedRoadEdge(line);
    if (detailedRouteEdge) {
      if (constructedEdge && (centralEdge || usesConstructedRoadSurface(line))) {
        pushFlatRibbonTo(edgePoints, line.width + 0.56, SURFACE_Y.roadBed, CONCRETE, solidSink, tintSeed + 7, 0.9, terrainConformance);
      } else {
        pushFlatRibbonTo(edgePoints, line.width + 0.92, SURFACE_Y.roadShoulder, ROAD_EDGE, solidSink, tintSeed + 7, 0.9, terrainConformance);
      }
    } else if (curb && constructedEdge) {
      pushFlatRibbonTo(points, line.width + 0.56, SURFACE_Y.roadBed, CONCRETE, solidSink, tintSeed + 11, 1, measuredContactLine(line) ? outerHardscapeConformance : undefined);
    }
    if (detailedRouteEdge && usesConstructedRoadSurface(line)) {
      pushRoadSurfaceConstructionTo(points, line.width, line.circulation?.surface, SURFACE_Y.road, roadSurfaceColor(line), solidSink, tintSeed, terrainConformance);
    } else {
      pushFlatRibbonTo(points, line.width, SURFACE_Y.road, roadSurfaceColor(line), solidSink, tintSeed, 1, usesConstructedRoadSurface(line) ? (centralEdge || measuredLine ? terrainConformance : measuredContactLine(line) ? outerHardscapeConformance : undefined) : centralEdge ? terrainConformance : undefined);
    }
    if (named && line.width >= 8) {
      pushDashedRibbonTo(points, 0.14, SURFACE_Y.roadPaint, ROAD_MARKING, solidSink, 3, 9, 0, 2.2, usesConstructedRoadSurface(line) ? (detailedRouteEdge || measuredLine ? terrainConformance : measuredContactLine(line) ? outerHardscapeConformance : undefined) : detailedRouteEdge ? terrainConformance : undefined);
    }
  };

  const circulationRenderDiagnostics: Array<Record<string, unknown>> = [];
  for (const slice of circulationSlices) {
    for (const run of clipPolylineOutsideChainage(slice.line.points, slice.startChainage, slice.endChainage)) {
      emitLegacyCirculationRoadRun(slice, run);
    }
    const cost = pushCirculationCrossSectionTo(slice, solidSink);
    circulationRenderDiagnostics.push({
      id: slice.activationId,
      assemblyId: slice.assembly.id,
      activationRole: slice.activation.role,
      activationNote: slice.activation.note,
      chainageStartMeters: slice.startChainage,
      chainageEndMeters: slice.endChainage,
      compiledChainageStartMeters: slice.assembly.chainageStartMeters,
      compiledChainageEndMeters: slice.assembly.chainageEndMeters,
      curbConstruction: "authored-template",
      positionConflictStatus: "sidewalk-position-unvalidated",
      verticalStatus: "vertical-profile-unmeasured",
      status: slice.assembly.status,
      insufficientReasons: slice.assembly.insufficientReasons ?? [],
      crossingWidthChecks: slice.assembly.diagnostics.crossingWidthChecks,
      sidewalkOverlapOrGapDiagnostics: slice.assembly.diagnostics.sidewalkOverlapOrGapDiagnostics,
      triangles: cost.triangles,
      drawCalls: cost.drawCalls,
    });
  }
  if (circulationRenderDiagnostics.length > 0) group.userData.circulationCrossSections = circulationRenderDiagnostics;
  group.userData.circulationRejectedCorridors = circulationRejectedCorridorDiagnostics(world.circulation);
  group.userData.circulationInactiveAssemblies = inactiveCirculationAssemblyDiagnostics(
    world.circulation,
    circulationSlices.map((slice) => slice.assembly.id),
  );

  if (!explicitColonnades && axis) {
    emitLawnColonnades(world, axis, solidSink, colonnadeSpots);
  }

  if (colonnadeSpots.length > 0) {
    group.add(buildColonnadeColumns(colonnadeSpots, materials, terrain));
  }

  constructionObserver?.end?.("terrain.hardscape-emit");
  constructionObserver?.begin?.("terrain.displace-tracked-sinks");
  try {
    displaceTrackedSinks();
  } finally {
    constructionObserver?.end?.("terrain.displace-tracked-sinks");
  }

  constructionObserver?.begin?.("terrain.stairs-crossings");
  const westStairBarrier = world.lines.find((line) => line.id === NEW_CABELL_WEST_STAIR_BARRIER_ID);
  if (westStairBarrier) {
    // Follow the measured barrier centerline with a thin terrain-supported
    // guardrail. Normalization only proves a generic barrier here, not masonry.
    pushNewCabellGuardrailBarrier(westStairBarrier, terrain, (x, z) => chunks.sinkFor(x, z, "solid"));
  }

  for (const stairRun of measuredStairs.runs) {
    // New Cabell's two measured flights remain active in the shared collision
    // model, but their visible construction is the landmark-authored open
    // stair assemblies (west open metal; east closed analytic stone partition).
    // Drawing the generic solid assembly here as well would create duplicate
    // construction and z-fighting treads.
    if (isNewCabellAuthoredStairId(stairRun.lineId)) continue;
    pushMeasuredStairRun(stairRun, (x, z) => chunks.sinkFor(x, z, "solid"));
  }
  for (const crossing of structuredCrossings.crossings) {
    pushStructuredCrossing(crossing, (x, z) => chunks.sinkFor(x, z, "solid"));
  }
  constructionObserver?.end?.("terrain.stairs-crossings");
  }
  if (!hardscapeEnabled && options.colonnadeSpots && options.colonnadeSpots.length > 0) {
    group.add(buildColonnadeColumns(options.colonnadeSpots.map((spot) => [spot[0], spot[1]]), materials, terrain));
  }
  return {
    group,
    updateView: heightfield?.updateView ?? (() => {}),
    heightfield: heightfield?.summary ?? null,
    groundDetail,
    colonnadeSpots: hardscapeEnabled ? colonnadeSpots : (options.colonnadeSpots ?? []),
  };
}


function offsetConvexRingOutward(points: readonly Vec2[], margin: number): Vec2[] {
  const ring = ensureCCW(points);
  if (ring.length < 3 || margin <= 0) return ring.map((point) => [point[0], point[1]] as Vec2);
  const lines = ring.map((a, index) => {
    const b = ring[(index + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.max(1e-9, Math.hypot(dx, dz));
    // Positive-area rings wind counterclockwise in X/Z plan space, so this is
    // the outward edge normal. Offsetting all edges and intersecting adjacent
    // lines is exact convex ownership growth, not a centroid scale fudge.
    const nx = dz / length;
    const nz = -dx / length;
    return { nx, nz, c: nx * a[0] + nz * a[1] + margin };
  });
  const output: Vec2[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const previous = lines[(index + lines.length - 1) % lines.length]!;
    const current = lines[index]!;
    const determinant = previous.nx * current.nz - current.nx * previous.nz;
    if (Math.abs(determinant) < 1e-9) {
      const point = ring[index]!;
      output.push([point[0] + current.nx * margin, point[1] + current.nz * margin]);
    } else {
      output.push([
        (current.nz * previous.c - previous.nz * current.c) / determinant,
        (previous.nx * current.c - current.nx * previous.c) / determinant,
      ]);
    }
  }
  return output;
}

interface SurfaceMask {
  outline: readonly Vec2[];
  holes: readonly Vec2[][];
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

function collectSurfaceMasks(areas: readonly WorldArea[], kind: WorldArea["kind"]): SurfaceMask[] {
  const masks: SurfaceMask[] = [];
  for (const area of areas) {
    if (area.kind !== kind || area.outline.length < 3) continue;
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (const p of area.outline) {
      minX = Math.min(minX, p[0]);
      minZ = Math.min(minZ, p[1]);
      maxX = Math.max(maxX, p[0]);
      maxZ = Math.max(maxZ, p[1]);
    }
    masks.push({ outline: area.outline, holes: area.holes ?? [], minX, minZ, maxX, maxZ });
  }
  return masks;
}

function surfaceMaskFromOutline(outline: readonly Vec2[], holes: readonly Vec2[][] = []): SurfaceMask | null {
  if (outline.length < 3) return null;
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const point of outline) {
    minX = Math.min(minX, point[0]);
    minZ = Math.min(minZ, point[1]);
    maxX = Math.max(maxX, point[0]);
    maxZ = Math.max(maxZ, point[1]);
  }
  return { outline, holes, minX, minZ, maxX, maxZ };
}

/** Longitudinal ownership masks for the two measured covered-walk footways.
 * The evidence-specific herringbone mesh owns the walking surface between the
 * measured service-roof strip endpoints. These masks are deliberately keyed to
 * the two measured OSM footways only: they are not a general terrain-contact
 * or hardscape conformance change, and they leave the same footways intact
 * north/south of the covered strip where no custom replacement floor exists. */
function colonnadeHerringboneOwnershipMasks(section: LawnSection): Map<string, SurfaceMask[]> {
  const masksByLineId = new Map<string, SurfaceMask[]>();
  for (const side of [-1, 1] as const) {
    const line = section.colonnadePaths[side];
    const model = section.colonnadeStrips[side];
    if (!line || !model || !LAWN_COLONNADE_HERRINGBONE_FOOTWAY_IDS.includes(line.id)) continue;
    let minL = Infinity;
    let maxL = -Infinity;
    for (const point of line.points) {
      const coord = axisCoords(section.axis, point[0], point[1]);
      if (coord.t < model.minT || coord.t > model.maxT) continue;
      minL = Math.min(minL, coord.l);
      maxL = Math.max(maxL, coord.l);
    }
    if (!Number.isFinite(minL) || !Number.isFinite(maxL)) continue;
    // The mask only needs to contain the emitted centerline; ribbon breadth is
    // already produced from that centerline. Include a small interpolation and
    // construction margin without turning this into a broad lateral land grab.
    const margin = Math.max(0.35, line.width * 0.5 + 0.08);
    minL -= margin;
    maxL += margin;
    const outline = [
      axisPoint(section.axis, model.minT, minL),
      axisPoint(section.axis, model.maxT, minL),
      axisPoint(section.axis, model.maxT, maxL),
      axisPoint(section.axis, model.minT, maxL),
    ];
    const mask = surfaceMaskFromOutline(outline);
    if (mask) masksByLineId.set(line.id, [mask]);
  }
  return masksByLineId;
}

function maskContainsPoint(mask: SurfaceMask, x: number, z: number): boolean {
  if (x < mask.minX || x > mask.maxX || z < mask.minZ || z > mask.maxZ) return false;
  if (!pointInPolygon(x, z, mask.outline)) return false;
  for (const hole of mask.holes) {
    if (pointInPolygon(x, z, hole)) return false;
  }
  return true;
}

function masksContainPoint(masks: readonly SurfaceMask[], x: number, z: number): boolean {
  for (const mask of masks) {
    if (maskContainsPoint(mask, x, z)) return true;
  }
  return false;
}

function clipPolylineOutsideMasks(points: readonly Vec2[], masks: readonly SurfaceMask[]): Vec2[][] {
  if (points.length < 2) return [];
  if (masks.length === 0) return [[...points]];
  const runs: Vec2[][] = [];
  let current: Vec2[] = [];
  const flush = () => {
    if (current.length >= 2) runs.push(current);
    current = [];
  };

  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < 1e-7) continue;
    const minX = Math.min(a[0], b[0]);
    const maxX = Math.max(a[0], b[0]);
    const minZ = Math.min(a[1], b[1]);
    const maxZ = Math.max(a[1], b[1]);
    const crossings = [0, 1];
    for (const mask of masks) {
      if (maxX < mask.minX || minX > mask.maxX || maxZ < mask.minZ || minZ > mask.maxZ) continue;
      appendRingCrossings(a[0], a[1], b[0], b[1], mask.outline, crossings);
      for (const hole of mask.holes) appendRingCrossings(a[0], a[1], b[0], b[1], hole, crossings);
    }
    crossings.sort((m, n) => m - n);
    const unique: number[] = [];
    for (const t of crossings) {
      if (unique.length === 0 || t - unique[unique.length - 1]! > 1e-5) unique.push(t);
    }
    for (let j = 0; j < unique.length - 1; j += 1) {
      const t0 = unique[j]!;
      const t1 = unique[j + 1]!;
      if ((t1 - t0) * length < 0.04) continue;
      const tm = (t0 + t1) / 2;
      const mx = a[0] + (b[0] - a[0]) * tm;
      const mz = a[1] + (b[1] - a[1]) * tm;
      if (masksContainPoint(masks, mx, mz)) {
        flush();
        continue;
      }
      const p0: Vec2 = [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0];
      const p1: Vec2 = [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1];
      if (current.length === 0) current.push(p0);
      else {
        const last = current[current.length - 1]!;
        if (Math.hypot(p0[0] - last[0], p0[1] - last[1]) > 0.01) current.push(p0);
      }
      current.push(p1);
    }
  }
  flush();
  return runs;
}

interface LawnPanelLayout {
  axis: LawnAxis;
  areaId: string;
  breaks: number[];
  minT: number;
  maxT: number;
  minL: number;
  maxL: number;
}

export function findLawnPanelLayout(world: WorldSnapshot, axis: LawnAxis): LawnPanelLayout | null {
  const areaId = findLawnArea(world, axis);
  if (!areaId) return null;
  const area = world.areas.find((candidate) => candidate.id === areaId);
  if (!area) return null;
  let minT = Infinity;
  let maxT = -Infinity;
  let minL = Infinity;
  let maxL = -Infinity;
  for (const p of area.outline) {
    const c = axisCoords(axis, p[0], p[1]);
    minT = Math.min(minT, c.t);
    maxT = Math.max(maxT, c.t);
    minL = Math.min(minL, c.l);
    maxL = Math.max(maxL, c.l);
  }

  const candidates: number[] = [];
  for (const line of world.lines) {
    if (line.kind !== "path" || line.width < 1.5 || line.width > 3.2) continue;
    let lineMinT = Infinity;
    let lineMaxT = -Infinity;
    let lineMinL = Infinity;
    let lineMaxL = -Infinity;
    for (const p of line.points) {
      const c = axisCoords(axis, p[0], p[1]);
      lineMinT = Math.min(lineMinT, c.t);
      lineMaxT = Math.max(lineMaxT, c.t);
      lineMinL = Math.min(lineMinL, c.l);
      lineMaxL = Math.max(lineMaxL, c.l);
    }
    const midT = (lineMinT + lineMaxT) / 2;
    const thickness = lineMaxT - lineMinT;
    if (midT < minT + 4 || midT > maxT - 4) continue;
    if (thickness > Math.max(4, line.width * 2.4)) continue;
    if (lineMinL > minL + 3.5 || lineMaxL < maxL - 3.5) continue;
    candidates.push(midT);
  }
  candidates.sort((a, b) => a - b);
  const breaks: number[] = [];
  for (const candidate of candidates) {
    const last = breaks[breaks.length - 1];
    if (last !== undefined && candidate - last < 7) {
      breaks[breaks.length - 1] = (last + candidate) / 2;
    } else {
      breaks.push(candidate);
    }
  }
  return { axis, areaId, breaks, minT, maxT, minL, maxL };
}

function lawnPanelIndex(layout: LawnPanelLayout, t: number): number {
  let index = 0;
  while (index < layout.breaks.length && t > layout.breaks[index]!) index += 1;
  return index;
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function pointSegmentDistanceSquared(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lengthSquared = dx * dx + dz * dz;
  if (lengthSquared < 1e-12) {
    const ox = x - ax;
    const oz = z - az;
    return ox * ox + oz * oz;
  }
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lengthSquared));
  const px = ax + dx * t;
  const pz = az + dz * t;
  const ox = x - px;
  const oz = z - pz;
  return ox * ox + oz * oz;
}

function createBoundaryDistanceLookup(outline: readonly Vec2[], holes: readonly Vec2[][] | undefined): (x: number, z: number) => number {
  const segments: [number, number, number, number][] = [];
  for (const ring of [outline, ...(holes ?? [])]) {
    for (let i = 0; i < ring.length; i += 1) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      segments.push([a[0], a[1], b[0], b[1]]);
    }
  }
  const cache = new Map<string, number>();
  return (x, z) => {
    const key = `${Math.round(x * 10000)},${Math.round(z * 10000)}`;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    let closestSquared = Infinity;
    for (const [ax, az, bx, bz] of segments) {
      closestSquared = Math.min(closestSquared, pointSegmentDistanceSquared(x, z, ax, az, bx, bz));
    }
    const closest = Math.sqrt(closestSquared);
    cache.set(key, closest);
    return closest;
  };
}

function landcoverEdgeColor(kind: WorldArea["kind"]): number | null {
  if (kind === "grass" || kind === "sports") return GRASS_DARK;
  if (kind === "construction") return PATH_BLEND;
  return null;
}

function landcoverEdgeWidth(kind: WorldArea["kind"], outline: readonly Vec2[]): number {
  const nominal = kind === "construction" ? 5.4 : kind === "sports" ? 4.6 : 3.8;
  let perimeter = 0;
  for (let i = 0; i < outline.length; i += 1) {
    const a = outline[i]!;
    const b = outline[(i + 1) % outline.length]!;
    perimeter += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  if (perimeter < 1e-8) return 0;
  const meanWidth = (2 * ringArea(outline)) / perimeter;
  if (meanWidth < 12) return 0;
  return Math.min(nominal, meanWidth * 0.28);
}

function withLandcoverEdgeTransition(
  kind: WorldArea["kind"],
  interiorTint: (x: number, z: number) => CapTint,
  distanceToEdge: (x: number, z: number) => number,
  nominalWidth: number,
): (x: number, z: number) => CapTint {
  const edgeColor = landcoverEdgeColor(kind);
  if (edgeColor === null || nominalWidth <= 0) return interiorTint;
  const base = colorRGB(AREA_COLORS[kind]);
  const edge = colorRGB(edgeColor);
  const ratio = [edge[0] / base[0], edge[1] / base[1], edge[2] / base[2]] as const;
  return (x, z) => {
    const interior = interiorTint(x, z);
    const widthNoise = (valueNoise2(x * 0.019 + 9.3, z * 0.019 - 6.1) - 0.5) * 1.25;
    const width = Math.max(2.8, nominalWidth + widthNoise);
    const blend = smoothstep(0, width, distanceToEdge(x, z));
    return [
      ratio[0] + (interior[0] - ratio[0]) * blend,
      ratio[1] + (interior[1] - ratio[1]) * blend,
      ratio[2] + (interior[2] - ratio[2]) * blend,
    ];
  };
}

/** Per-vertex color variation for area caps; `layout` enables Lawn panel separation. */
function areaTint(
  area: WorldArea,
  layout: LawnPanelLayout | null,
  outline: readonly Vec2[],
  holes: readonly Vec2[][] | undefined,
  groundDetail: GroundDetailLookup | null,
): ((cx: number, cz: number) => CapTint) | undefined {
  if (layout) {
    return (cx, cz) => {
      const c = axisCoords(layout.axis, cx, cz);
      const panel = lawnPanelIndex(layout, c.t);
      const laneWidth = 5.4;
      const lane = (c.l - layout.minL) / laneWidth + (panel % 2) * 0.5;
      const laneIndex = Math.floor(lane);
      const phase = lane - laneIndex;
      const centerWeight = smoothstep(0.04, 0.2, phase) * (1 - smoothstep(0.8, 0.96, phase));
      const lightPass = ((laneIndex % 2) + 2) % 2 === 0;
      const stripeTone = 1 + (lightPass ? 0.046 : -0.036) * centerWeight;
      const macro = valueNoise2(cx * 0.012 + 4.7, cz * 0.012 - 2.1);
      const clump = valueNoise2(cx * 0.041 - 3.2, cz * 0.041 + 6.8);
      const fine = valueNoise2(cx * 0.118 - 1.3, cz * 0.118 + 8.4);
      const dry = Math.max(0, valueNoise2(cx * 0.016 + 19.1, cz * 0.016 - 7.3) - 0.58) * 1.1;
      const shared = (macro - 0.5) * 0.058 + (clump - 0.5) * 0.026 + (fine - 0.5) * 0.01;
      const detailTint = groundDetail
        ? composeTurfDetailTint(groundDetail.sampleTurf(cx, cz), GRASS_RGB, { mowing: false, edge: false })
        : UNIT_TINT;
      return [
        (0.985 + shared + dry * 0.07) * stripeTone * detailTint[0],
        (0.995 + shared * 0.78 + dry * 0.018) * stripeTone * detailTint[1],
        (0.955 + shared * 0.62 - dry * 0.045) * stripeTone * detailTint[2],
      ];
    };
  }
  if (area.kind === "grass" || area.kind === "sports") {
    const baseRGB = colorRGB(AREA_COLORS[area.kind]);
    const interiorTint = (cx: number, cz: number): CapTint => {
      const macro = valueNoise2(cx * 0.014 + 4.7, cz * 0.014 - 2.1);
      const clump = valueNoise2(cx * 0.045 - 3.2, cz * 0.045 + 6.8);
      const fine = valueNoise2(cx * 0.038 - 1.3, cz * 0.038 + 8.4);
      const dry = Math.max(0, valueNoise2(cx * 0.018 + 19.1, cz * 0.018 - 7.3) - 0.57) * 1.35;
      const shared = (macro - 0.5) * 0.105 + (clump - 0.5) * 0.045 + (fine - 0.5) * 0.016;
      const existing: CapTint = [
        0.955 + shared + dry * 0.1,
        0.975 + shared * 0.8 + dry * 0.025,
        0.915 + shared * 0.65 - dry * 0.06,
      ];
      if (!groundDetail) return existing;
      const detailTint = composeTurfDetailTint(groundDetail.sampleTurf(cx, cz), baseRGB, { edge: false });
      return [existing[0] * detailTint[0], existing[1] * detailTint[1], existing[2] * detailTint[2]];
    };
    return withLandcoverEdgeTransition(
      area.kind,
      interiorTint,
      createBoundaryDistanceLookup(outline, holes),
      landcoverEdgeWidth(area.kind, outline),
    );
  }
  if (area.kind === "construction") {
    return withLandcoverEdgeTransition(
      area.kind,
      () => UNIT_TINT,
      createBoundaryDistanceLookup(outline, holes),
      landcoverEdgeWidth(area.kind, outline),
    );
  }
  if (area.kind === "plaza" || area.kind === "parking") {
    return (cx, cz) => {
      const slab = valueNoise2(cx * 0.045 + 2.4, cz * 0.045 - 5.2);
      const pores = valueNoise2(cx * 0.31 - 8.8, cz * 0.31 + 3.3);
      return [
        0.94 + slab * 0.075 + pores * 0.025,
        0.945 + slab * 0.07 + pores * 0.026,
        0.94 + slab * 0.06 + pores * 0.03,
      ];
    };
  }
  if (area.kind === "wood") {
    return (cx, cz) => {
      const leaf = valueNoise2(cx * 0.12 + 6.1, cz * 0.12 - 3.9);
      return [0.9 + leaf * 0.16, 0.91 + leaf * 0.1, 0.88 + leaf * 0.06];
    };
  }
  if (area.kind === "water") {
    return (cx, cz) => {
      const depth = valueNoise2(cx * 0.06 - 4.2, cz * 0.06 + 9.6);
      return [0.88 + depth * 0.08, 0.94 + depth * 0.08, 0.98 + depth * 0.08];
    };
  }
  return undefined;
}

function isCentralLawnPath(line: WorldLine, axis: LawnAxis): boolean {
  for (let i = 0; i < line.points.length; i += 1) {
    const p = line.points[i]!;
    const c = axisCoords(axis, p[0], p[1]);
    if (c.t > -45 && c.t < axis.length + 65 && Math.abs(c.l) < 108) return true;
  }
  return false;
}


/** The big grass cap between the colonnades gets mowing stripes along the axis. */
function findLawnArea(world: WorldSnapshot, axis: LawnAxis): string | null {
  let best: string | null = null;
  let bestSpan = 0;
  for (const area of world.areas) {
    if (area.kind !== "grass" || area.outline.length < 3) continue;
    let minT = Infinity;
    let maxT = -Infinity;
    let maxAbsL = 0;
    for (const p of area.outline) {
      const c = axisCoords(axis, p[0], p[1]);
      minT = Math.min(minT, c.t);
      maxT = Math.max(maxT, c.t);
      maxAbsL = Math.max(maxAbsL, Math.abs(c.l));
    }
    const span = maxT - minT;
    if (span > bestSpan && span > 100 && maxAbsL < 55 && minT > -30) {
      best = area.id;
      bestSpan = span;
    }
  }
  return best;
}

/**
 * The Lawn colonnades are not in OSM as roofed ways, so they are synthesized:
 * a column row facing the grass, a brick back wall, and a white beam with a
 * slate cap running between the pavilion fronts on each side.
 */
function emitLawnColonnades(
  world: WorldSnapshot,
  axis: LawnAxis,
  sinkFor: (x: number, z: number) => GeometrySink,
  columnSpots: [number, number][],
): void {
  const section = buildLawnSection(world);
  for (const side of [-1, 1] as const) {
    const line = section?.colonnadePaths[side];
    if (!line) continue;
    const path = sampleLongitudinalCenterline(line, axis, 12, 198, 6);
    if (path.length < 2) continue;

    // LAWN3 owns the walking floor in the measured herringbone strip mesh;
    // the legacy flat ribbon is deliberately not duplicated underneath it.
    pushWallStripTo(path, 2.7, 0.5, TRIM_WHITE, 2.85, sinkFor);
    pushFlatRibbonTo(path, 3.0, 3.36, ROOF_SLATE, sinkFor);
    const back: Vec2[] = path.map((p) => {
      const c = axisCoords(axis, p[0], p[1]);
      return axisPoint(axis, c.t, c.l + side * 0.95);
    });
    pushWallStripTo(back, 0.55, 2.75, BRICK, 0, sinkFor);

    for (let i = 0; i < path.length - 1; i += 1) {
      const a = path[i]!;
      const b = path[i + 1]!;
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 1e-6) continue;
      const ca = axisCoords(axis, a[0], a[1]);
      const cb = axisCoords(axis, b[0], b[1]);
      const count = Math.max(1, Math.floor(len / 4.2));
      for (let s = 0; s <= count; s += 1) {
        const f = s / count;
        const t = ca.t + (cb.t - ca.t) * f;
        const l = ca.l + (cb.l - ca.l) * f - side * 1.05;
        const p = axisPoint(axis, t, l);
        columnSpots.push([p[0], p[1]]);
      }
    }
  }
}

/**
 * Base ground uses a coarse vertex-colored grid: smooth broad and middle-scale
 * variation without textures, while the finer read stays on land-cover caps.
 */
function buildBaseGround(world: WorldSnapshot, group: THREE.Group, materials: WorldMaterials, terrain: TerrainSampler): void {
  const margin = 620;
  const cell = 64;
  const { minX, minZ, maxX, maxZ } = world.bounds;
  const heightfield = terrain.terrain;
  const innerMinX = heightfield ? heightfield.originX : minX;
  const innerMinZ = heightfield ? heightfield.originZ : minZ;
  const innerMaxX = heightfield ? heightfield.originX + (heightfield.cols - 1) * heightfield.cellSize : maxX;
  const innerMaxZ = heightfield ? heightfield.originZ + (heightfield.rows - 1) * heightfield.cellSize : maxZ;
  const x0 = minX - margin;
  const z0 = minZ - margin;
  const width = maxX - minX + margin * 2;
  const depth = maxZ - minZ + margin * 2;
  const xSegments = Math.max(1, Math.ceil(width / cell));
  const zSegments = Math.max(1, Math.ceil(depth / cell));
  const xStep = width / xSegments;
  const zStep = depth / zSegments;
  const vertexCount = (xSegments + 1) * (zSegments + 1);
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 3);
  const indices: number[] = [];
  const [baseR, baseG, baseB] = colorRGB(GRASS_DARK);

  let vertex = 0;
  for (let iz = 0; iz <= zSegments; iz += 1) {
    const z = z0 + iz * zStep;
    for (let ix = 0; ix <= xSegments; ix += 1, vertex += 1) {
      const x = x0 + ix * xStep;
      const offset = vertex * 3;
      positions[offset] = x;
      positions[offset + 1] = terrain.sampleHeight(x, z) - 0.55;
      positions[offset + 2] = z;
      normals[offset + 1] = 1;
      const tint = naturalGroundTint(x, z);
      colors[offset] = baseR * tint[0];
      colors[offset + 1] = baseG * tint[1];
      colors[offset + 2] = baseB * tint[2];
    }
  }

  for (let iz = 0; iz < zSegments; iz += 1) {
    for (let ix = 0; ix < xSegments; ix += 1) {
      const xa = x0 + ix * xStep;
      const xb = x0 + (ix + 1) * xStep;
      const za = z0 + iz * zStep;
      const zb = z0 + (iz + 1) * zStep;
      if (xa >= innerMinX && xb <= innerMaxX && za >= innerMinZ && zb <= innerMaxZ) continue;
      const a = iz * (xSegments + 1) + ix;
      const b = a + 1;
      const c = a + xSegments + 1;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  const mesh = new THREE.Mesh(geometry, materials.solid);
  mesh.receiveShadow = true;
  mesh.name = "ground-base";
  group.add(mesh);
}

interface NaturalCoverRegion {
  kind: "grass" | "wood";
  outline: readonly Vec2[];
  holes: readonly Vec2[][];
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

type NaturalCover = 0 | 1 | 2;

function createNaturalCoverLookup(areas: readonly WorldArea[]): (x: number, z: number) => NaturalCover {
  const binSize = 128;
  const bins = new Map<string, NaturalCoverRegion[]>();
  for (const area of areas) {
    if ((area.kind !== "grass" && area.kind !== "wood") || area.outline.length < 3) continue;
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (const p of area.outline) {
      minX = Math.min(minX, p[0]);
      minZ = Math.min(minZ, p[1]);
      maxX = Math.max(maxX, p[0]);
      maxZ = Math.max(maxZ, p[1]);
    }
    const region: NaturalCoverRegion = { kind: area.kind, outline: area.outline, holes: area.holes ?? [], minX, minZ, maxX, maxZ };
    for (let bx = Math.floor(minX / binSize); bx <= Math.floor(maxX / binSize); bx += 1) {
      for (let bz = Math.floor(minZ / binSize); bz <= Math.floor(maxZ / binSize); bz += 1) {
        const key = `${bx},${bz}`;
        const bin = bins.get(key);
        if (bin) bin.push(region);
        else bins.set(key, [region]);
      }
    }
  }
  return (x, z) => {
    const bin = bins.get(`${Math.floor(x / binSize)},${Math.floor(z / binSize)}`);
    if (!bin) return 0;
    let cover: 0 | 1 | 2 = 0;
    for (const region of bin) {
      if (x < region.minX || x > region.maxX || z < region.minZ || z > region.maxZ) continue;
      if (!pointInPolygon(x, z, region.outline)) continue;
      let inHole = false;
      for (const hole of region.holes) {
        if (pointInPolygon(x, z, hole)) {
          inHole = true;
          break;
        }
      }
      if (inHole) continue;
      if (region.kind === "wood") return 2;
      cover = 1;
    }
    return cover;
  };
}

function createColonnadeSubgradeLookup(world: WorldSnapshot): ((x: number, z: number) => boolean) | undefined {
  const section = buildLawnSection(world);
  if (!section || (!section.colonnadeStrips[-1] && !section.colonnadeStrips[1])) return undefined;
  // The inner heightfield lattice is 2 m and its color kernel is two lattice
  // cells. Own a one-cell outward apron as subgrade too; the designed Lawn cap
  // hides that apron on the grass side, while uncovered seams cannot inherit a
  // green triangle corner from the adjacent lattice cell.
  return (x, z) => colonnadeStripPositionAt(section, x, z, 2.05) !== null;
}

interface NaturalCoverColorWriterOptions {
  cols: number;
  rows: number;
  cellSize: number;
  originX: number;
  originZ: number;
  radiusCells: 1 | 2;
  coverFor: (gx: number, gz: number, x: number, z: number) => NaturalCover;
  subgradeAt?: ((x: number, z: number) => boolean) | undefined;
  grassDetailFor?: ((x: number, z: number) => TurfDetailSample) | undefined;
  baseRGB: readonly [number, number, number];
  grassRGB: readonly [number, number, number];
  woodRGB: readonly [number, number, number];
}

function createNaturalCoverColorWriter(options: NaturalCoverColorWriterOptions): (gx: number, gz: number, x: number, z: number, offset: number, colors: number[]) => void {
  const subgradeRGB = colorRGB(BRICK_DARK);
  const radius = Math.max(1, Math.round(options.radiusCells));
  const kernel = radius === 1
    ? [
        [0, 0, 0.38],
        [1, 0, 0.125],
        [-1, 0, 0.125],
        [0, 1, 0.125],
        [0, -1, 0.125],
        [1, 1, 0.03],
        [1, -1, 0.03],
        [-1, 1, 0.03],
        [-1, -1, 0.03],
      ] as const
    : [
        [0, 0, 0.38],
        [1, 0, 0.055],
        [-1, 0, 0.055],
        [0, 1, 0.055],
        [0, -1, 0.055],
        [1, 1, 0.015],
        [1, -1, 0.015],
        [-1, 1, 0.015],
        [-1, -1, 0.015],
        [2, 0, 0.065],
        [-2, 0, 0.065],
        [0, 2, 0.065],
        [0, -2, 0.065],
        [2, 2, 0.02],
        [2, -2, 0.02],
        [-2, 2, 0.02],
        [-2, -2, 0.02],
      ] as const;
  return (gx, gz, x, z, offset, colors) => {
    if (options.subgradeAt?.(x, z)) {
      // Covered colonnade ground is mineral subgrade, never a competing grass
      // cover. This ownership override is intentionally vertex-exact because
      // the nearby Lawn uses a two-cell color kernel; without it the kernel
      // bleeds turf green under the roof even when the center sample is outside
      // the measured grass polygon.
      const tint = naturalGroundTint(x, z);
      colors[offset] = subgradeRGB[0] * tint[0];
      colors[offset + 1] = subgradeRGB[1] * tint[1];
      colors[offset + 2] = subgradeRGB[2] * tint[2];
      return;
    }
    const centerCover = options.coverFor(gx, gz, x, z);
    const ringNoise = valueNoise2(x * 0.021 + 11.8, z * 0.021 - 5.6);
    const ringScale = 0.84 + ringNoise * 0.44;
    let baseWeight = 0;
    let grassWeight = 0;
    let woodWeight = 0;
    let totalWeight = 0;
    for (let sample = 0; sample < kernel.length; sample += 1) {
      const [dx, dz, nominalWeight] = kernel[sample]!;
      const sampleX = gx + dx;
      const sampleZ = gz + dz;
      if (sampleX < 0 || sampleX >= options.cols || sampleZ < 0 || sampleZ >= options.rows) continue;
      const worldX = options.originX + sampleX * options.cellSize;
      const worldZ = options.originZ + sampleZ * options.cellSize;
      const cover = sample === 0 ? centerCover : options.coverFor(sampleX, sampleZ, worldX, worldZ);
      const weight = nominalWeight * (sample === 0 ? 1 : ringScale);
      if (cover === 2) woodWeight += weight;
      else if (cover === 1) grassWeight += weight;
      else baseWeight += weight;
      totalWeight += weight;
    }

    const inverseTotal = 1 / totalWeight;
    baseWeight *= inverseTotal;
    grassWeight *= inverseTotal;
    woodWeight *= inverseTotal;
    const centerWeight = centerCover === 2 ? woodWeight : centerCover === 1 ? grassWeight : baseWeight;
    const foreignWeight = 1 - centerWeight;
    if (centerCover !== 0 && foreignWeight > 1e-9) {
      const support = smoothstep(0.48, 0.78, centerWeight);
      const foreignScale = 0.35 + support * 0.65;
      const targetForeignWeight = foreignWeight * foreignScale;
      const scaleFactor = targetForeignWeight / foreignWeight;
      baseWeight *= scaleFactor;
      grassWeight *= scaleFactor;
      woodWeight *= scaleFactor;
      if (centerCover === 2) woodWeight = 1 - targetForeignWeight;
      else grassWeight = 1 - targetForeignWeight;
    }

    const red = options.baseRGB[0] * baseWeight + options.grassRGB[0] * grassWeight + options.woodRGB[0] * woodWeight;
    const green = options.baseRGB[1] * baseWeight + options.grassRGB[1] * grassWeight + options.woodRGB[1] * woodWeight;
    const blue = options.baseRGB[2] * baseWeight + options.grassRGB[2] * grassWeight + options.woodRGB[2] * woodWeight;
    const tint = naturalGroundTint(x, z);
    let detailRed = 1;
    let detailGreen = 1;
    let detailBlue = 1;
    if (options.grassDetailFor) {
      const detailStrength = smoothstep(0.28, 0.78, grassWeight);
      if (detailStrength > 0.001) {
        const detailTint = composeTurfDetailTint(options.grassDetailFor(x, z), options.grassRGB);
        detailRed = 1 + (detailTint[0] - 1) * detailStrength;
        detailGreen = 1 + (detailTint[1] - 1) * detailStrength;
        detailBlue = 1 + (detailTint[2] - 1) * detailStrength;
      }
    }
    colors[offset] = red * tint[0] * detailRed;
    colors[offset + 1] = green * tint[1] * detailGreen;
    colors[offset + 2] = blue * tint[2] * detailBlue;
  };
}

export const HEIGHTFIELD_TILE_CELLS = 32;
export const INNER_HEIGHTFIELD_TILE_CELLS = 64;
export const HEIGHTFIELD_LOD_STEPS = [1, 2, 4, 8] as const;
export const HEIGHTFIELD_LOD_BOUNDARIES = [150, 350, 650] as const;
export const HEIGHTFIELD_LOD_HYSTERESIS = 28;
export const INNER_HEIGHTFIELD_LOD_BOUNDARIES = [60, 180, 420] as const;
export const INNER_HEIGHTFIELD_LOD_HYSTERESIS = 18;
const TERRAIN_DISTANCE_SCALE_HYSTERESIS = 0.08;

type HeightfieldEdgeSteps = readonly [north: number, east: number, south: number, west: number];

export interface LazyHeightfieldTile {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  level: number;
  mesh: THREE.Mesh | null;
  tx: number;
  tz: number;
  widthCells: number;
  depthCells: number;
  edgeSteps: HeightfieldEdgeSteps | null;
  edgeStepKey: string | null;
  forceDense?: boolean;
}

interface HeightfieldBuildResult {
  summary: TerrainHeightfieldSummary;
  updateView(cameraX: number, cameraZ: number): void;
}

export interface HeightfieldClipRect {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

interface ClipVertex {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  r: number;
  g: number;
  b: number;
}

function interpolateClipVertex(a: ClipVertex, b: ClipVertex, t: number): ClipVertex {
  const mix = (av: number, bv: number): number => av + (bv - av) * t;
  return {
    x: mix(a.x, b.x),
    y: mix(a.y, b.y),
    z: mix(a.z, b.z),
    nx: mix(a.nx, b.nx),
    ny: mix(a.ny, b.ny),
    nz: mix(a.nz, b.nz),
    r: mix(a.r, b.r),
    g: mix(a.g, b.g),
    b: mix(a.b, b.b),
  };
}

function clipPolygonHalf(vertices: readonly ClipVertex[], axis: "x" | "z", limit: number, keepGreater: boolean): ClipVertex[] {
  if (vertices.length === 0) return [];
  const out: ClipVertex[] = [];
  const inside = (vertex: ClipVertex): boolean => (keepGreater ? vertex[axis] >= limit - 1e-9 : vertex[axis] <= limit + 1e-9);
  for (let i = 0; i < vertices.length; i += 1) {
    const current = vertices[i]!;
    const previous = vertices[(i + vertices.length - 1) % vertices.length]!;
    const currentInside = inside(current);
    const previousInside = inside(previous);
    if (currentInside !== previousInside) {
      const denominator = current[axis] - previous[axis];
      const t = Math.abs(denominator) < 1e-12 ? 0 : (limit - previous[axis]) / denominator;
      out.push(interpolateClipVertex(previous, current, Math.min(Math.max(t, 0), 1)));
    }
    if (currentInside) out.push(current);
  }
  return out;
}

function polygonAreaXZ(vertices: readonly ClipVertex[]): number {
  let area = 0;
  for (let i = 0; i < vertices.length; i += 1) {
    const a = vertices[i]!;
    const b = vertices[(i + 1) % vertices.length]!;
    area += a.x * b.z - b.x * a.z;
  }
  return area / 2;
}

function outsideRectanglePieces(triangle: readonly ClipVertex[], rect: HeightfieldClipRect): ClipVertex[][] {
  const pieces: ClipVertex[][] = [];
  let inside = [...triangle];
  const emit = (polygon: ClipVertex[]): void => {
    if (polygon.length >= 3 && Math.abs(polygonAreaXZ(polygon)) > 1e-8) pieces.push(polygon);
  };
  emit(clipPolygonHalf(inside, "x", rect.minX, false));
  inside = clipPolygonHalf(inside, "x", rect.minX, true);
  emit(clipPolygonHalf(inside, "x", rect.maxX, true));
  inside = clipPolygonHalf(inside, "x", rect.maxX, false);
  emit(clipPolygonHalf(inside, "z", rect.minZ, false));
  inside = clipPolygonHalf(inside, "z", rect.minZ, true);
  emit(clipPolygonHalf(inside, "z", rect.maxZ, true));
  return pieces;
}

/**
 * Exact Cobb front-stair mineral ownership pocket in world X/Z plan. The
 * Commerce landmark owns this measured 5.4 m x 1.75 m stair/landing footprint;
 * the continuous grass heightfield must terminate at its boundary rather than
 * interpolate up through level treads on the measured cross-slope. Coordinates
 * are intentionally local to this emission guard because terrain compilation
 * cannot import the landmark overlay without creating a module cycle.
 */
function createCobbStairTerrainOwnershipPolygon(): Vec2[] {
  const centerX = 45.3;
  const centerZ = 328.8;
  const tx = 0.9237421135716324;
  const tz = 0.3830150227004336;
  const nx = 0.3830150227004336;
  const nz = -0.9237421135716324;
  const halfWidth = 5.4 / 2;
  const depth = 1.75;
  const point = (lateral: number, outward: number): Vec2 => [
    centerX + tx * lateral + nx * outward,
    centerZ + tz * lateral + nz * outward,
  ];
  return ensureCCW([
    point(-halfWidth, 0),
    point(halfWidth, 0),
    point(halfWidth, depth),
    point(-halfWidth, depth),
  ]);
}

export const COBB_STAIR_TERRAIN_OWNERSHIP_POLYGON = createCobbStairTerrainOwnershipPolygon();
const COBB_STAIR_TERRAIN_OWNERSHIP_BOUNDS = COBB_STAIR_TERRAIN_OWNERSHIP_POLYGON.reduce(
  (bounds, point) => ({
    minX: Math.min(bounds.minX, point[0]),
    minZ: Math.min(bounds.minZ, point[1]),
    maxX: Math.max(bounds.maxX, point[0]),
    maxZ: Math.max(bounds.maxZ, point[1]),
  }),
  { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity },
);

function clipPolygonHalfPlane(
  vertices: readonly ClipVertex[],
  a: Vec2,
  b: Vec2,
  keepInside: boolean,
): ClipVertex[] {
  if (vertices.length === 0) return [];
  const edgeX = b[0] - a[0];
  const edgeZ = b[1] - a[1];
  const signed = (vertex: ClipVertex): number => edgeX * (vertex.z - a[1]) - edgeZ * (vertex.x - a[0]);
  const inside = (vertex: ClipVertex): boolean => {
    const value = signed(vertex);
    return keepInside ? value >= -1e-9 : value <= 1e-9;
  };
  const out: ClipVertex[] = [];
  for (let index = 0; index < vertices.length; index += 1) {
    const current = vertices[index]!;
    const previous = vertices[(index + vertices.length - 1) % vertices.length]!;
    const currentInside = inside(current);
    const previousInside = inside(previous);
    if (currentInside !== previousInside) {
      const currentValue = signed(current);
      const previousValue = signed(previous);
      const denominator = currentValue - previousValue;
      const t = Math.abs(denominator) < 1e-12 ? 0 : -previousValue / denominator;
      out.push(interpolateClipVertex(previous, current, Math.min(Math.max(t, 0), 1)));
    }
    if (currentInside) out.push(current);
  }
  return out;
}

function outsideConvexPolygonPieces(triangle: readonly ClipVertex[], polygon: readonly Vec2[]): ClipVertex[][] {
  const pieces: ClipVertex[][] = [];
  let inside = [...triangle];
  const emit = (polygonPiece: ClipVertex[]): void => {
    if (polygonPiece.length >= 3 && Math.abs(polygonAreaXZ(polygonPiece)) > 1e-8) pieces.push(polygonPiece);
  };
  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index]!;
    const b = polygon[(index + 1) % polygon.length]!;
    emit(clipPolygonHalfPlane(inside, a, b, false));
    inside = clipPolygonHalfPlane(inside, a, b, true);
  }
  return pieces;
}

/**
 * Clip a heightfield tile outside an exact convex ownership footprint. This is
 * deliberately separate from the axis-aligned inner-grid seam clip above: the
 * Cobb stair is rotated with its facade, and using its axis-aligned bounds
 * would excavate several square metres of unsupported grass around the measured
 * stair. Only the exact mineral-owned pocket is removed; boundary vertices are
 * interpolated so no terrain triangle continues through the footprint.
 */
export function clipHeightfieldGeometryOutsideConvexPolygon(geometry: THREE.BufferGeometry, polygon: readonly Vec2[]): THREE.BufferGeometry {
  const index = geometry.getIndex();
  const position = geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
  const normal = geometry.getAttribute("normal") as THREE.BufferAttribute | undefined;
  const color = geometry.getAttribute("color") as THREE.BufferAttribute | undefined;
  if (!index || !position || !normal || !color || polygon.length < 3) return geometry;

  const positions = Array.from(position.array as ArrayLike<number>);
  const normals = Array.from(normal.array as ArrayLike<number>);
  const colors = Array.from(color.array as ArrayLike<number>);
  const indices: number[] = [];
  const vertexAt = (vertexIndex: number): ClipVertex => {
    const offset = vertexIndex * 3;
    return {
      x: positions[offset]!,
      y: positions[offset + 1]!,
      z: positions[offset + 2]!,
      nx: normals[offset]!,
      ny: normals[offset + 1]!,
      nz: normals[offset + 2]!,
      r: colors[offset]!,
      g: colors[offset + 1]!,
      b: colors[offset + 2]!,
    };
  };
  const appendVertex = (vertex: ClipVertex): number => {
    const outputIndex = positions.length / 3;
    positions.push(vertex.x, vertex.y, vertex.z);
    normals.push(vertex.nx, vertex.ny, vertex.nz);
    colors.push(vertex.r, vertex.g, vertex.b);
    return outputIndex;
  };

  for (let triangleOffset = 0; triangleOffset + 2 < index.count; triangleOffset += 3) {
    const ia = index.getX(triangleOffset);
    const ib = index.getX(triangleOffset + 1);
    const ic = index.getX(triangleOffset + 2);
    const triangle = [vertexAt(ia), vertexAt(ib), vertexAt(ic)] as const;
    const pieces = outsideConvexPolygonPieces(triangle, polygon);
    const originalArea = Math.abs(polygonAreaXZ(triangle));
    const outsideArea = pieces.reduce((sum, piece) => sum + Math.abs(polygonAreaXZ(piece)), 0);
    if (outsideArea >= originalArea - Math.max(1e-7, originalArea * 1e-7)) {
      indices.push(ia, ib, ic);
      continue;
    }
    for (const piece of pieces) {
      const remapped = piece.map(appendVertex);
      for (let vertex = 1; vertex + 1 < remapped.length; vertex += 1) {
        indices.push(remapped[0]!, remapped[vertex]!, remapped[vertex + 1]!);
      }
    }
  }

  const clipped = new THREE.BufferGeometry();
  clipped.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  clipped.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  clipped.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  clipped.setIndex(indices);
  clipped.computeBoundingSphere();
  return clipped;
}

function cobbStairOwnershipIntersectsTile(minX: number, minZ: number, maxX: number, maxZ: number): boolean {
  return minX < COBB_STAIR_TERRAIN_OWNERSHIP_BOUNDS.maxX
    && maxX > COBB_STAIR_TERRAIN_OWNERSHIP_BOUNDS.minX
    && minZ < COBB_STAIR_TERRAIN_OWNERSHIP_BOUNDS.maxZ
    && maxZ > COBB_STAIR_TERRAIN_OWNERSHIP_BOUNDS.minZ;
}

export function clipHeightfieldGeometryOutsideRectangle(geometry: THREE.BufferGeometry, rect: HeightfieldClipRect): THREE.BufferGeometry {
  const index = geometry.getIndex();
  const position = geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
  const normal = geometry.getAttribute("normal") as THREE.BufferAttribute | undefined;
  const color = geometry.getAttribute("color") as THREE.BufferAttribute | undefined;
  if (!index || !position || !normal || !color) return geometry;

  const positions = Array.from(position.array as ArrayLike<number>);
  const normals = Array.from(normal.array as ArrayLike<number>);
  const colors = Array.from(color.array as ArrayLike<number>);
  const indices: number[] = [];
  const vertexAt = (vertexIndex: number): ClipVertex => {
    const offset = vertexIndex * 3;
    return {
      x: positions[offset]!,
      y: positions[offset + 1]!,
      z: positions[offset + 2]!,
      nx: normals[offset]!,
      ny: normals[offset + 1]!,
      nz: normals[offset + 2]!,
      r: colors[offset]!,
      g: colors[offset + 1]!,
      b: colors[offset + 2]!,
    };
  };
  const appendVertex = (vertex: ClipVertex): number => {
    const outputIndex = positions.length / 3;
    positions.push(vertex.x, vertex.y, vertex.z);
    normals.push(vertex.nx, vertex.ny, vertex.nz);
    colors.push(vertex.r, vertex.g, vertex.b);
    return outputIndex;
  };

  for (let triangleOffset = 0; triangleOffset + 2 < index.count; triangleOffset += 3) {
    const ia = index.getX(triangleOffset);
    const ib = index.getX(triangleOffset + 1);
    const ic = index.getX(triangleOffset + 2);
    const triangle = [vertexAt(ia), vertexAt(ib), vertexAt(ic)] as const;
    const pieces = outsideRectanglePieces(triangle, rect);
    const originalArea = Math.abs(polygonAreaXZ(triangle));
    const outsideArea = pieces.reduce((sum, piece) => sum + Math.abs(polygonAreaXZ(piece)), 0);
    if (outsideArea >= originalArea - Math.max(1e-7, originalArea * 1e-7)) {
      indices.push(ia, ib, ic);
      continue;
    }
    for (const piece of pieces) {
      const remapped = piece.map(appendVertex);
      for (let vertex = 1; vertex + 1 < remapped.length; vertex += 1) {
        indices.push(remapped[0]!, remapped[vertex]!, remapped[vertex + 1]!);
      }
    }
  }

  const clipped = new THREE.BufferGeometry();
  clipped.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  clipped.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  clipped.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  clipped.setIndex(indices);
  clipped.computeBoundingSphere();
  return clipped;
}

function axisSamplePositions(cellCount: number, step: number): number[] {
  const out: number[] = [];
  for (let position = 0; position < cellCount; position += step) out.push(position);
  if (out[out.length - 1] !== cellCount) out.push(cellCount);
  return out;
}

function denseAxisPositions(cellCount: number): number[] {
  const out: number[] = [];
  for (let position = 0; position <= cellCount; position += 1) out.push(position);
  return out;
}

function axisValuesBetween(values: readonly number[], start: number, end: number): number[] {
  const out = values.filter((value) => (start <= end ? value >= start && value <= end : value >= end && value <= start));
  if (start > end) out.reverse();
  return out;
}

const HEIGHTFIELD_SEAM_HEIGHT_TOLERANCE = 0.4;

function heightfieldSeamHeightTolerance(cellSize: number): number {
  return Math.min(HEIGHTFIELD_SEAM_HEIGHT_TOLERANCE, Math.max(0.08, cellSize * 0.04));
}

function adaptiveEdgePositions(basePositions: readonly number[], heightAtPosition: (position: number) => number, tolerance: number): number[] {
  if (basePositions.length <= 2) return [...basePositions];
  const heightCache = new Map<number, number>();
  const heightAt = (position: number): number => {
    const cached = heightCache.get(position);
    if (cached !== undefined) return cached;
    const height = heightAtPosition(position);
    heightCache.set(position, height);
    return height;
  };
  const out = [basePositions[0]!];
  const appendSegment = (start: number, end: number): void => {
    const span = end - start;
    if (span <= 1) {
      out.push(end);
      return;
    }
    const startHeight = heightAt(start);
    const endHeight = heightAt(end);
    let worstPosition = -1;
    let worstError = 0;
    for (let position = start + 1; position < end; position += 1) {
      const linearHeight = startHeight + ((endHeight - startHeight) * (position - start)) / span;
      const error = Math.abs(heightAt(position) - linearHeight);
      if (error > worstError) {
        worstError = error;
        worstPosition = position;
      }
    }
    if (worstPosition < 0 || worstError <= tolerance) {
      out.push(end);
      return;
    }
    appendSegment(start, worstPosition);
    appendSegment(worstPosition, end);
  };
  for (let index = 0; index + 1 < basePositions.length; index += 1) appendSegment(basePositions[index]!, basePositions[index + 1]!);
  return out;
}

type LatticePoint = readonly [number, number];

interface FrameCellRing {
  points: LatticePoint[];
  subdividedNorth: boolean;
  subdividedEast: boolean;
  subdividedSouth: boolean;
  subdividedWest: boolean;
}

function frameCellRing(
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  northXs: readonly number[],
  eastZs: readonly number[],
  southXs: readonly number[],
  westZs: readonly number[],
  useNorth: boolean,
  useEast: boolean,
  useSouth: boolean,
  useWest: boolean,
): FrameCellRing {
  const north = useNorth ? axisValuesBetween(northXs, x0, x1) : [x0, x1];
  const east = useEast ? axisValuesBetween(eastZs, z0, z1) : [z0, z1];
  const south = useSouth ? axisValuesBetween(southXs, x1, x0) : [x1, x0];
  const west = useWest ? axisValuesBetween(westZs, z1, z0) : [z1, z0];
  const points: LatticePoint[] = north.map((x) => [x, z0]);
  for (const z of east.slice(1)) points.push([x1, z]);
  for (const x of south.slice(1)) points.push([x, z1]);
  for (const z of west.slice(1, -1)) points.push([x0, z]);
  return {
    points,
    subdividedNorth: north.length > 2,
    subdividedEast: east.length > 2,
    subdividedSouth: south.length > 2,
    subdividedWest: west.length > 2,
  };
}

function pushOrientedLatticeTriangle(
  indices: number[],
  vertexFor: (gx: number, gz: number) => number,
  a: LatticePoint,
  b: LatticePoint,
  c: LatticePoint,
): void {
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (Math.abs(area) <= 1e-8) return;
  const ia = vertexFor(a[0], a[1]);
  const ib = vertexFor(b[0], b[1]);
  const ic = vertexFor(c[0], c[1]);
  if (area < 0) indices.push(ia, ib, ic);
  else indices.push(ia, ic, ib);
}

function pushFrameCellTriangles(
  indices: number[],
  vertexFor: (gx: number, gz: number) => number,
  cell: FrameCellRing,
  x0: number,
  x1: number,
  z0: number,
  z1: number,
): void {
  const preference: LatticePoint[] = [[x0, z1], [x1, z0], [x1, z1], [x0, z0]];
  const center = preference.find(([x, z]) => {
    if (cell.subdividedNorth && z === z0) return false;
    if (cell.subdividedEast && x === x1) return false;
    if (cell.subdividedSouth && z === z1) return false;
    if (cell.subdividedWest && x === x0) return false;
    return true;
  }) ?? [x0, z1];
  const centerIndex = cell.points.findIndex(([x, z]) => x === center[0] && z === center[1]);
  const pivot = centerIndex >= 0 ? centerIndex : 0;
  const ring = [...cell.points.slice(pivot), ...cell.points.slice(0, pivot)];
  for (let i = 1; i < ring.length - 1; i += 1) {
    pushOrientedLatticeTriangle(indices, vertexFor, ring[0]!, ring[i]!, ring[i + 1]!);
  }
}

function effectiveTileStep(requestedStep: number, widthCells: number, depthCells: number): number {
  let step = requestedStep;
  while (step > 1 && (widthCells < step * 2 + 1 || depthCells < step * 2 + 1)) step /= 2;
  return step;
}

function desiredHeightfieldLevel(distance: number, boundaries: readonly number[] = HEIGHTFIELD_LOD_BOUNDARIES): number {
  let level = 0;
  while (level < boundaries.length && distance >= boundaries[level]!) level += 1;
  return level;
}

export function buildSampledGridTileGeometry(
  grid: {
    cellSize: number;
    originX: number;
    originZ: number;
    cols: number;
    rows: number;
    heights?: WorldHeightStorage;
    heightAt?: (gx: number, gz: number) => number;
  },
  tx: number,
  tz: number,
  widthCells: number,
  depthCells: number,
  requestedStep: number,
  writeColor: (x: number, z: number, offset: number, colors: number[]) => void,
  edgeSteps: HeightfieldEdgeSteps = [1, 1, 1, 1],
): THREE.BufferGeometry {
  const step = effectiveTileStep(requestedStep, widthCells, depthCells);
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const vertexByLatticeKey = new Map<number, number>();
  const readHeight = grid.heights ? createTerrainHeightReader(grid.heights) : undefined;
  const heightAt = grid.heightAt ?? ((gx: number, gz: number): number => readHeight?.(gz * grid.cols + gx) ?? 0);
  const pushVertex = (gx: number, gz: number): number => {
    const latticeKey = gz * (widthCells + 1) + gx;
    const cached = vertexByLatticeKey.get(latticeKey);
    if (cached !== undefined) return cached;
    const globalX = tx + gx;
    const globalZ = tz + gz;
    const x = grid.originX + globalX * grid.cellSize;
    const z = grid.originZ + globalZ * grid.cellSize;
    const height = heightAt(globalX, globalZ);
    const west = heightAt(Math.max(0, globalX - 1), globalZ);
    const east = heightAt(Math.min(grid.cols - 1, globalX + 1), globalZ);
    const north = heightAt(globalX, Math.max(0, globalZ - 1));
    const south = heightAt(globalX, Math.min(grid.rows - 1, globalZ + 1));
    const dhdx = (east - west) / (grid.cellSize * (globalX === 0 || globalX === grid.cols - 1 ? 1 : 2));
    const dhdz = (south - north) / (grid.cellSize * (globalZ === 0 || globalZ === grid.rows - 1 ? 1 : 2));
    const invNormalLength = 1 / Math.hypot(dhdx, 1, dhdz);
    const vertex = positions.length / 3;
    positions.push(x, height, z);
    normals.push(-dhdx * invNormalLength, invNormalLength, -dhdz * invNormalLength);
    const colorOffset = colors.length;
    colors.push(0, 0, 0);
    writeColor(x, z, colorOffset, colors);
    vertexByLatticeKey.set(latticeKey, vertex);
    return vertex;
  };

  if (step === 1) {
    const xs = denseAxisPositions(widthCells);
    const zs = denseAxisPositions(depthCells);
    const vertexGrid: number[][] = [];
    for (let rz = 0; rz < zs.length; rz += 1) {
      const row: number[] = [];
      for (let rx = 0; rx < xs.length; rx += 1) row.push(pushVertex(xs[rx]!, zs[rz]!));
      vertexGrid.push(row);
    }
    for (let rz = 0; rz < zs.length - 1; rz += 1) {
      for (let rx = 0; rx < xs.length - 1; rx += 1) {
        const a = vertexGrid[rz]![rx]!;
        const b = vertexGrid[rz]![rx + 1]!;
        const c = vertexGrid[rz + 1]![rx]!;
        const d = vertexGrid[rz + 1]![rx + 1]!;
        indices.push(a, c, b, b, c, d);
      }
    }
  } else {
    const coarseXs = axisSamplePositions(widthCells, step);
    const coarseZs = axisSamplePositions(depthCells, step);
    const seamTolerance = heightfieldSeamHeightTolerance(grid.cellSize);
    const northXs = adaptiveEdgePositions(axisSamplePositions(widthCells, Math.min(step, edgeSteps[0])), (gx) => heightAt(tx + gx, tz), seamTolerance);
    const eastZs = adaptiveEdgePositions(axisSamplePositions(depthCells, Math.min(step, edgeSteps[1])), (gz) => heightAt(tx + widthCells, tz + gz), seamTolerance);
    const southXs = adaptiveEdgePositions(axisSamplePositions(widthCells, Math.min(step, edgeSteps[2])), (gx) => heightAt(tx + gx, tz + depthCells), seamTolerance);
    const westZs = adaptiveEdgePositions(axisSamplePositions(depthCells, Math.min(step, edgeSteps[3])), (gz) => heightAt(tx, tz + gz), seamTolerance);
    const lastCellX = coarseXs.length - 2;
    const lastCellZ = coarseZs.length - 2;
    for (let rz = 0; rz <= lastCellZ; rz += 1) {
      for (let rx = 0; rx <= lastCellX; rx += 1) {
        const x0 = coarseXs[rx]!;
        const x1 = coarseXs[rx + 1]!;
        const z0 = coarseZs[rz]!;
        const z1 = coarseZs[rz + 1]!;
        const isFrame = rx === 0 || rz === 0 || rx === lastCellX || rz === lastCellZ;
        if (!isFrame) {
          const a = pushVertex(x0, z0);
          const b = pushVertex(x1, z0);
          const c = pushVertex(x0, z1);
          const d = pushVertex(x1, z1);
          indices.push(a, c, b, b, c, d);
          continue;
        }
        const cell = frameCellRing(
          x0,
          x1,
          z0,
          z1,
          northXs,
          eastZs,
          southXs,
          westZs,
          rz === 0,
          rx === lastCellX,
          rz === lastCellZ,
          rx === 0,
        );
        pushFrameCellTriangles(indices, pushVertex, cell, x0, x1, z0, z1);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

function normalizedTerrainDistanceScale(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 1;
  return Math.min(1, Math.max(0.35, value));
}

export interface HeightfieldTileUpdatePlan {
  tile: LazyHeightfieldTile;
  desired: number;
  step: number;
  edgeSteps: HeightfieldEdgeSteps;
  edgeStepKey: string;
}

export function planHeightfieldTileUpdates(
  tiles: readonly LazyHeightfieldTile[],
  cameraX: number,
  cameraZ: number,
  boundaries: readonly number[],
  hysteresis: number,
  distanceScale: number,
  tileCells: number,
  gridCols: number,
  gridRows: number,
  unmatchedGridBoundaryUsesOwnStep: boolean,
): HeightfieldTileUpdatePlan[] {
  const states = tiles.map((tile) => {
    const dx = Math.max(tile.minX - cameraX, 0, cameraX - tile.maxX);
    const dz = Math.max(tile.minZ - cameraZ, 0, cameraZ - tile.maxZ);
    const distance = Math.hypot(dx, dz) / distanceScale;
    let desired = tile.forceDense ? 0 : desiredHeightfieldLevel(distance, boundaries);
    if (tile.level !== -1) {
      if (desired > tile.level && distance < boundaries[tile.level]! + hysteresis) {
        desired = tile.level;
      } else if (desired < tile.level && distance > boundaries[desired]! - hysteresis) {
        desired = tile.level;
      }
    }
    return {
      tile,
      desired,
      step: effectiveTileStep(HEIGHTFIELD_LOD_STEPS[desired]!, tile.widthCells, tile.depthCells),
    };
  });
  const statesByOrigin = new Map<string, (typeof states)[number]>();
  for (const state of states) statesByOrigin.set(`${state.tile.tx},${state.tile.tz}`, state);

  return states.map((state) => {
    const { tile, desired, step } = state;
    const north = statesByOrigin.get(`${tile.tx},${tile.tz - tileCells}`);
    const east = statesByOrigin.get(`${tile.tx + tileCells},${tile.tz}`);
    const south = statesByOrigin.get(`${tile.tx},${tile.tz + tileCells}`);
    const west = statesByOrigin.get(`${tile.tx - tileCells},${tile.tz}`);
    const unmatchedStep = (atGridBoundary: boolean): number => (unmatchedGridBoundaryUsesOwnStep && atGridBoundary ? step : 1);
    const edgeSteps: HeightfieldEdgeSteps = [
      north ? Math.min(step, north.step) : unmatchedStep(tile.tz === 0),
      east ? Math.min(step, east.step) : unmatchedStep(tile.tx + tile.widthCells >= gridCols - 1),
      south ? Math.min(step, south.step) : unmatchedStep(tile.tz + tile.depthCells >= gridRows - 1),
      west ? Math.min(step, west.step) : unmatchedStep(tile.tx === 0),
    ];
    return { tile, desired, step, edgeSteps, edgeStepKey: edgeSteps.join(",") };
  });
}

function updateLazyHeightfieldTiles(
  tiles: readonly LazyHeightfieldTile[],
  cameraX: number,
  cameraZ: number,
  boundaries: readonly number[],
  hysteresis: number,
  distanceScale: number,
  tileCells: number,
  gridCols: number,
  gridRows: number,
  unmatchedGridBoundaryUsesOwnStep: boolean,
  buildMesh: (tile: LazyHeightfieldTile, level: number) => THREE.Mesh,
  group: THREE.Group,
  trianglesByStep: number[],
): void {
  const instrumented = perfAttribution.enabled;
  if (instrumented) perfAttribution.beginPhase("terrain-lod-update");
  try {
  const plans = planHeightfieldTileUpdates(
    tiles,
    cameraX,
    cameraZ,
    boundaries,
    hysteresis,
    distanceScale,
    tileCells,
    gridCols,
    gridRows,
    unmatchedGridBoundaryUsesOwnStep,
  );

  for (const plan of plans) {
    const { tile, desired, edgeSteps, edgeStepKey } = plan;
    if (instrumented) perfAttribution.count("terrainLodTilesEvaluated");
    if (desired === tile.level && edgeStepKey === tile.edgeStepKey && tile.mesh) continue;
    if (tile.mesh) {
      trianglesByStep[tile.level] = (trianglesByStep[tile.level] ?? 0) - (tile.mesh.geometry.getIndex()?.count ?? 0) / 3;
      group.remove(tile.mesh);
      tile.mesh.geometry.dispose();
      tile.mesh = null;
    }
    tile.edgeSteps = edgeSteps;
    if (instrumented) {
      perfAttribution.count("terrainTileRebuilds");
      perfAttribution.beginPhase("terrain-tile-rebuild");
    }
    try {
      tile.mesh = buildMesh(tile, desired);
    } finally {
      if (instrumented) perfAttribution.endPhase("terrain-tile-rebuild");
    }
    if (instrumented) perfAttribution.count("terrainTrianglesRebuilt", (tile.mesh.geometry.getIndex()?.count ?? 0) / 3);
    tile.level = desired;
    tile.edgeStepKey = edgeStepKey;
  }
  } finally {
    if (instrumented) perfAttribution.endPhase("terrain-lod-update");
  }
}

export interface HeightfieldTileGeometryPayload {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  indices: Uint16Array | Uint32Array;
  boundingSphere: {
    center: [number, number, number];
    radius: number;
  };
}

export function geometryFromHeightfieldTilePayload(payload: HeightfieldTileGeometryPayload): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(payload.positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(payload.normals, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(payload.colors, 3));
  geometry.setIndex(new THREE.BufferAttribute(payload.indices, 1));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(...payload.boundingSphere.center), payload.boundingSphere.radius);
  return geometry;
}

export interface HeightfieldBuildContext {
  grid: NonNullable<TerrainSampler["terrain"]>;
  blendedInner: (ReturnType<typeof createBlendedInnerGrid> & { heightAt: (gx: number, gz: number) => number }) | undefined;
  innerRect: HeightfieldClipRect | null;
  renderOuterGrid: NonNullable<TerrainSampler["terrain"]> & { heightAt: (gx: number, gz: number) => number };
  writeOuterColor(x: number, z: number, offset: number, colors: number[]): void;
  writeInnerColor: ((x: number, z: number, offset: number, colors: number[]) => void) | null;
}

/** Shared heightfield color/grid wiring used by both synchronous construction
 * and construction workers. The memoization is performance-only: every wrapped
 * lookup remains a pure deterministic function of the same world input. */
export function createHeightfieldBuildContext(
  world: WorldSnapshot,
  terrain: TerrainSampler,
  groundDetail: GroundDetailLookup | null = null,
): HeightfieldBuildContext | null {
  const grid = terrain.terrain;
  if (!grid || grid.cols < 2 || grid.rows < 2) return null;
  const rawHeightfieldInner = createBlendedInnerGrid(grid, grid.inner);
  const blendedInner = rawHeightfieldInner
    ? { ...rawHeightfieldInner, heightAt: sharedMemoizedGridHeightAt(rawHeightfieldInner) }
    : undefined;
  const innerRect = blendedInner
    ? {
        minX: blendedInner.originX,
        minZ: blendedInner.originZ,
        maxX: blendedInner.originX + (blendedInner.cols - 1) * blendedInner.cellSize,
        maxZ: blendedInner.originZ + (blendedInner.rows - 1) * blendedInner.cellSize,
      }
    : null;
  const baseRGB = colorRGB(GRASS_DARK);
  const grassRGB = colorRGB(GRASS);
  const woodRGB = colorRGB(WOOD_AREA);
  const coverAt = createNaturalCoverLookup(world.areas);
  const colonnadeSubgradeAt = createColonnadeSubgradeLookup(world);
  const coverCache = new Int8Array(grid.cols * grid.rows).fill(-1);
  const stride = grid.cols;
  const coverFor = (gx: number, gz: number, x: number, z: number): NaturalCover => {
    const index = gz * stride + gx;
    const cached = coverCache[index]!;
    if (cached !== -1) return cached as NaturalCover;
    const cover = coverAt(x, z);
    coverCache[index] = cover;
    return cover;
  };
  const writeNaturalColor = createNaturalCoverColorWriter({
    cols: grid.cols,
    rows: grid.rows,
    cellSize: grid.cellSize,
    originX: grid.originX,
    originZ: grid.originZ,
    radiusCells: 1,
    coverFor,
    subgradeAt: colonnadeSubgradeAt,
    grassDetailFor: groundDetail?.sampleTurf,
    baseRGB,
    grassRGB,
    woodRGB,
  });
  const writeOuterColor = (x: number, z: number, offset: number, colors: number[]): void => {
    const gx = Math.min(Math.max(Math.round((x - grid.originX) / grid.cellSize), 0), grid.cols - 1);
    const gz = Math.min(Math.max(Math.round((z - grid.originZ) / grid.cellSize), 0), grid.rows - 1);
    writeNaturalColor(gx, gz, x, z, offset, colors);
  };
  const renderOuterGrid = {
    ...grid,
    heightAt: (gx: number, gz: number): number => terrain.sampleHeight(grid.originX + gx * grid.cellSize, grid.originZ + gz * grid.cellSize),
  };

  let writeInnerColor: HeightfieldBuildContext["writeInnerColor"] = null;
  if (blendedInner) {
    const innerCoverCache = new Int8Array(blendedInner.cols * blendedInner.rows).fill(-1);
    const innerCoverFor = (gx: number, gz: number, x: number, z: number): NaturalCover => {
      const cacheIndex = gz * blendedInner.cols + gx;
      const cached = innerCoverCache[cacheIndex]!;
      if (cached !== -1) return cached as NaturalCover;
      const cover = coverAt(x, z);
      innerCoverCache[cacheIndex] = cover;
      return cover;
    };
    const writeInnerNaturalColor = createNaturalCoverColorWriter({
      cols: blendedInner.cols,
      rows: blendedInner.rows,
      cellSize: blendedInner.cellSize,
      originX: blendedInner.originX,
      originZ: blendedInner.originZ,
      radiusCells: 2,
      coverFor: innerCoverFor,
      subgradeAt: colonnadeSubgradeAt,
      grassDetailFor: groundDetail?.sampleTurf,
      baseRGB,
      grassRGB,
      woodRGB,
    });
    writeInnerColor = (x, z, offset, colors) => {
      const gx = Math.min(Math.max(Math.round((x - blendedInner.originX) / blendedInner.cellSize), 0), blendedInner.cols - 1);
      const gz = Math.min(Math.max(Math.round((z - blendedInner.originZ) / blendedInner.cellSize), 0), blendedInner.rows - 1);
      writeInnerNaturalColor(gx, gz, x, z, offset, colors);
    };
  }

  return { grid, blendedInner, innerRect, renderOuterGrid, writeOuterColor, writeInnerColor };
}

export interface InitialHeightfieldTilePlan {
  grid: "outer" | "inner";
  tx: number;
  tz: number;
  widthCells: number;
  depthCells: number;
  level: number;
  requestedStep: number;
  edgeSteps: HeightfieldEdgeSteps;
  edgeStepKey: string;
  forceDense: boolean;
}

export function heightfieldTilePlanKey(plan: Pick<InitialHeightfieldTilePlan, "grid" | "tx" | "tz" | "level" | "edgeStepKey">): string {
  return `${plan.grid}:${plan.tx}:${plan.tz}:${plan.level}:${plan.edgeStepKey}`;
}

export function planInitialHeightfieldTiles(
  world: WorldSnapshot,
  terrain: TerrainSampler,
  initialDistanceScale = 1,
): InitialHeightfieldTilePlan[] {
  const context = createHeightfieldBuildContext(world, terrain, null);
  if (!context) return [];
  const { grid, blendedInner, innerRect } = context;
  const plans: InitialHeightfieldTilePlan[] = [];
  const tiles: LazyHeightfieldTile[] = [];
  for (let tz = 0; tz < grid.rows - 1; tz += HEIGHTFIELD_TILE_CELLS) {
    const rows = Math.min(HEIGHTFIELD_TILE_CELLS + 1, grid.rows - tz);
    for (let tx = 0; tx < grid.cols - 1; tx += HEIGHTFIELD_TILE_CELLS) {
      const cols = Math.min(HEIGHTFIELD_TILE_CELLS + 1, grid.cols - tx);
      const widthCells = cols - 1;
      const depthCells = rows - 1;
      const tileMinX = grid.originX + tx * grid.cellSize;
      const tileMaxX = grid.originX + (tx + widthCells) * grid.cellSize;
      const tileMinZ = grid.originZ + tz * grid.cellSize;
      const tileMaxZ = grid.originZ + (tz + depthCells) * grid.cellSize;
      const intersectsInner = innerRect !== null && tileMinX < innerRect.maxX && tileMaxX > innerRect.minX && tileMinZ < innerRect.maxZ && tileMaxZ > innerRect.minZ;
      const fullyInsideInner = innerRect !== null && tileMinX >= innerRect.minX && tileMaxX <= innerRect.maxX && tileMinZ >= innerRect.minZ && tileMaxZ <= innerRect.maxZ;
      if (fullyInsideInner) continue;
      tiles.push({
        minX: tileMinX,
        maxX: tileMaxX,
        minZ: tileMinZ,
        maxZ: tileMaxZ,
        level: -1,
        mesh: null,
        tx,
        tz,
        widthCells,
        depthCells,
        edgeSteps: null,
        edgeStepKey: null,
        forceDense: intersectsInner,
      });
    }
  }
  const distanceScale = normalizedTerrainDistanceScale(initialDistanceScale);
  for (const plan of planHeightfieldTileUpdates(
    tiles,
    0,
    0,
    HEIGHTFIELD_LOD_BOUNDARIES,
    HEIGHTFIELD_LOD_HYSTERESIS,
    distanceScale,
    HEIGHTFIELD_TILE_CELLS,
    grid.cols,
    grid.rows,
    true,
  )) {
    plans.push({
      grid: "outer",
      tx: plan.tile.tx,
      tz: plan.tile.tz,
      widthCells: plan.tile.widthCells,
      depthCells: plan.tile.depthCells,
      level: plan.desired,
      requestedStep: HEIGHTFIELD_LOD_STEPS[plan.desired]!,
      edgeSteps: plan.edgeSteps,
      edgeStepKey: plan.edgeStepKey,
      forceDense: plan.tile.forceDense === true,
    });
  }

  if (blendedInner) {
    const lazyInnerTiles: LazyHeightfieldTile[] = [];
    for (let tz = 0; tz < blendedInner.rows - 1; tz += INNER_HEIGHTFIELD_TILE_CELLS) {
      const rows = Math.min(INNER_HEIGHTFIELD_TILE_CELLS + 1, blendedInner.rows - tz);
      for (let tx = 0; tx < blendedInner.cols - 1; tx += INNER_HEIGHTFIELD_TILE_CELLS) {
        const cols = Math.min(INNER_HEIGHTFIELD_TILE_CELLS + 1, blendedInner.cols - tx);
        const widthCells = cols - 1;
        const depthCells = rows - 1;
        lazyInnerTiles.push({
          minX: blendedInner.originX + tx * blendedInner.cellSize,
          maxX: blendedInner.originX + (tx + widthCells) * blendedInner.cellSize,
          minZ: blendedInner.originZ + tz * blendedInner.cellSize,
          maxZ: blendedInner.originZ + (tz + depthCells) * blendedInner.cellSize,
          level: -1,
          mesh: null,
          tx,
          tz,
          widthCells,
          depthCells,
          edgeSteps: null,
          edgeStepKey: null,
        });
      }
    }
    for (const plan of planHeightfieldTileUpdates(
      lazyInnerTiles,
      0,
      0,
      INNER_HEIGHTFIELD_LOD_BOUNDARIES,
      INNER_HEIGHTFIELD_LOD_HYSTERESIS,
      distanceScale,
      INNER_HEIGHTFIELD_TILE_CELLS,
      blendedInner.cols,
      blendedInner.rows,
      false,
    )) {
      plans.push({
        grid: "inner",
        tx: plan.tile.tx,
        tz: plan.tile.tz,
        widthCells: plan.tile.widthCells,
        depthCells: plan.tile.depthCells,
        level: plan.desired,
        requestedStep: HEIGHTFIELD_LOD_STEPS[plan.desired]!,
        edgeSteps: plan.edgeSteps,
        edgeStepKey: plan.edgeStepKey,
        forceDense: plan.tile.forceDense === true,
      });
    }
  }
  return plans;
}

function buildHeightfieldTerrain(
  world: WorldSnapshot,
  group: THREE.Group,
  materials: WorldMaterials,
  terrain: TerrainSampler,
  initialDistanceScale = 1,
  groundDetail: GroundDetailLookup | null = null,
  prebuiltTiles?: Map<string, HeightfieldTileGeometryPayload>,
): HeightfieldBuildResult | null {
  const grid = terrain.terrain;
  if (!grid || grid.cols < 2 || grid.rows < 2) return null;
  const rawHeightfieldInner = createBlendedInnerGrid(grid, grid.inner);
  const blendedInner = rawHeightfieldInner
    ? { ...rawHeightfieldInner, heightAt: sharedMemoizedGridHeightAt(rawHeightfieldInner) }
    : undefined;
  const innerRect = blendedInner
    ? {
        minX: blendedInner.originX,
        minZ: blendedInner.originZ,
        maxX: blendedInner.originX + (blendedInner.cols - 1) * blendedInner.cellSize,
        maxZ: blendedInner.originZ + (blendedInner.rows - 1) * blendedInner.cellSize,
      }
    : null;
  const baseRGB = colorRGB(GRASS_DARK);
  const grassRGB = colorRGB(GRASS);
  const woodRGB = colorRGB(WOOD_AREA);
  const coverAt = createNaturalCoverLookup(world.areas);
  const colonnadeSubgradeAt = createColonnadeSubgradeLookup(world);
  const coverCache = new Int8Array(grid.cols * grid.rows).fill(-1);
  const stride = grid.cols;
  const tiles: LazyHeightfieldTile[] = [];
  const trianglesByStep = HEIGHTFIELD_LOD_STEPS.map(() => 0);

  const coverFor = (gx: number, gz: number, x: number, z: number): NaturalCover => {
    const index = gz * stride + gx;
    const cached = coverCache[index]!;
    if (cached !== -1) return cached as NaturalCover;
    const cover = coverAt(x, z);
    coverCache[index] = cover;
    return cover;
  };
  const writeNaturalColor = createNaturalCoverColorWriter({
    cols: grid.cols,
    rows: grid.rows,
    cellSize: grid.cellSize,
    originX: grid.originX,
    originZ: grid.originZ,
    radiusCells: 1,
    coverFor,
    subgradeAt: colonnadeSubgradeAt,
    grassDetailFor: groundDetail?.sampleTurf,
    baseRGB,
    grassRGB,
    woodRGB,
  });

  for (let tz = 0; tz < grid.rows - 1; tz += HEIGHTFIELD_TILE_CELLS) {
    const rows = Math.min(HEIGHTFIELD_TILE_CELLS + 1, grid.rows - tz);
    for (let tx = 0; tx < grid.cols - 1; tx += HEIGHTFIELD_TILE_CELLS) {
      const cols = Math.min(HEIGHTFIELD_TILE_CELLS + 1, grid.cols - tx);
      const widthCells = cols - 1;
      const depthCells = rows - 1;
      const tileMinX = grid.originX + tx * grid.cellSize;
      const tileMaxX = grid.originX + (tx + widthCells) * grid.cellSize;
      const tileMinZ = grid.originZ + tz * grid.cellSize;
      const tileMaxZ = grid.originZ + (tz + depthCells) * grid.cellSize;
      const intersectsInner = innerRect !== null && tileMinX < innerRect.maxX && tileMaxX > innerRect.minX && tileMinZ < innerRect.maxZ && tileMaxZ > innerRect.minZ;
      const fullyInsideInner = innerRect !== null && tileMinX >= innerRect.minX && tileMaxX <= innerRect.maxX && tileMinZ >= innerRect.minZ && tileMaxZ <= innerRect.maxZ;
      if (fullyInsideInner) continue;
      tiles.push({
        minX: tileMinX,
        maxX: tileMaxX,
        minZ: tileMinZ,
        maxZ: tileMaxZ,
        level: -1,
        mesh: null,
        tx,
        tz,
        widthCells,
        depthCells,
        edgeSteps: null,
        edgeStepKey: null,
        forceDense: intersectsInner,
      });
    }
  }

  const writeOuterColor = (x: number, z: number, offset: number, colors: number[]): void => {
    const gx = Math.min(Math.max(Math.round((x - grid.originX) / grid.cellSize), 0), grid.cols - 1);
    const gz = Math.min(Math.max(Math.round((z - grid.originZ) / grid.cellSize), 0), grid.rows - 1);
    writeNaturalColor(gx, gz, x, z, offset, colors);
  };
  const renderOuterGrid = {
    ...grid,
    heightAt: (gx: number, gz: number): number => terrain.sampleHeight(grid.originX + gx * grid.cellSize, grid.originZ + gz * grid.cellSize),
  };
  const buildOuterMesh = (tile: LazyHeightfieldTile, level: number): THREE.Mesh => {
    const requestedStep = HEIGHTFIELD_LOD_STEPS[level]!;
    const payloadKey = heightfieldTilePlanKey({
      grid: "outer",
      tx: tile.tx,
      tz: tile.tz,
      level,
      edgeStepKey: tile.edgeStepKey ?? (tile.edgeSteps ?? [1, 1, 1, 1]).join(","),
    });
    const prebuilt = prebuiltTiles?.get(payloadKey);
    if (prebuilt) prebuiltTiles?.delete(payloadKey);
    let geometry = prebuilt
      ? geometryFromHeightfieldTilePayload(prebuilt)
      : buildSampledGridTileGeometry(
        renderOuterGrid,
        tile.tx,
        tile.tz,
        tile.widthCells,
        tile.depthCells,
        requestedStep,
        writeOuterColor,
        tile.edgeSteps ?? [1, 1, 1, 1],
      );
    if (innerRect && tile.forceDense) {
      const clipped = clipHeightfieldGeometryOutsideRectangle(geometry, innerRect);
      geometry.dispose();
      geometry = clipped;
    }
    trianglesByStep[level] = (trianglesByStep[level] ?? 0) + (geometry.getIndex()?.count ?? 0) / 3;
    const mesh = new THREE.Mesh(geometry, materials.solid);
    mesh.name = `terrain-heightfield-${tile.tx}-${tile.tz}-lod${requestedStep}`;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    return mesh;
  };

  const lazyInnerTiles: LazyHeightfieldTile[] = [];
  let buildLazyInnerMesh: ((tile: LazyHeightfieldTile, level: number) => THREE.Mesh) | null = null;
  if (blendedInner) {
    const innerCoverCache = new Int8Array(blendedInner.cols * blendedInner.rows).fill(-1);
    const innerCoverFor = (gx: number, gz: number, x: number, z: number): NaturalCover => {
      const cacheIndex = gz * blendedInner.cols + gx;
      const cached = innerCoverCache[cacheIndex]!;
      if (cached !== -1) return cached as NaturalCover;
      const cover = coverAt(x, z);
      innerCoverCache[cacheIndex] = cover;
      return cover;
    };
    const writeInnerNaturalColor = createNaturalCoverColorWriter({
      cols: blendedInner.cols,
      rows: blendedInner.rows,
      cellSize: blendedInner.cellSize,
      originX: blendedInner.originX,
      originZ: blendedInner.originZ,
      radiusCells: 2,
      coverFor: innerCoverFor,
      subgradeAt: colonnadeSubgradeAt,
      grassDetailFor: groundDetail?.sampleTurf,
      baseRGB,
      grassRGB,
      woodRGB,
    });
    const writeInnerColor = (x: number, z: number, offset: number, colors: number[]): void => {
      const gx = Math.min(Math.max(Math.round((x - blendedInner.originX) / blendedInner.cellSize), 0), blendedInner.cols - 1);
      const gz = Math.min(Math.max(Math.round((z - blendedInner.originZ) / blendedInner.cellSize), 0), blendedInner.rows - 1);
      writeInnerNaturalColor(gx, gz, x, z, offset, colors);
    };

    for (let tz = 0; tz < blendedInner.rows - 1; tz += INNER_HEIGHTFIELD_TILE_CELLS) {
      const rows = Math.min(INNER_HEIGHTFIELD_TILE_CELLS + 1, blendedInner.rows - tz);
      for (let tx = 0; tx < blendedInner.cols - 1; tx += INNER_HEIGHTFIELD_TILE_CELLS) {
        const cols = Math.min(INNER_HEIGHTFIELD_TILE_CELLS + 1, blendedInner.cols - tx);
        const widthCells = cols - 1;
        const depthCells = rows - 1;
        lazyInnerTiles.push({
          minX: blendedInner.originX + tx * blendedInner.cellSize,
          maxX: blendedInner.originX + (tx + widthCells) * blendedInner.cellSize,
          minZ: blendedInner.originZ + tz * blendedInner.cellSize,
          maxZ: blendedInner.originZ + (tz + depthCells) * blendedInner.cellSize,
          level: -1,
          mesh: null,
          tx,
          tz,
          widthCells,
          depthCells,
          edgeSteps: null,
          edgeStepKey: null,
        });
      }
    }

    buildLazyInnerMesh = (tile, level) => {
      const requestedStep = HEIGHTFIELD_LOD_STEPS[level]!;
      const payloadKey = heightfieldTilePlanKey({
        grid: "inner",
        tx: tile.tx,
        tz: tile.tz,
        level,
        edgeStepKey: tile.edgeStepKey ?? (tile.edgeSteps ?? [1, 1, 1, 1]).join(","),
      });
      const prebuilt = prebuiltTiles?.get(payloadKey);
      if (prebuilt) prebuiltTiles?.delete(payloadKey);
      let geometry = prebuilt
        ? geometryFromHeightfieldTilePayload(prebuilt)
        : buildSampledGridTileGeometry(
          blendedInner,
          tile.tx,
          tile.tz,
          tile.widthCells,
          tile.depthCells,
          requestedStep,
          writeInnerColor,
          tile.edgeSteps ?? [1, 1, 1, 1],
        );
      if (cobbStairOwnershipIntersectsTile(tile.minX, tile.minZ, tile.maxX, tile.maxZ)) {
        const clipped = clipHeightfieldGeometryOutsideConvexPolygon(geometry, COBB_STAIR_TERRAIN_OWNERSHIP_POLYGON);
        geometry.dispose();
        geometry = clipped;
      }
      trianglesByStep[level] = (trianglesByStep[level] ?? 0) + (geometry.getIndex()?.count ?? 0) / 3;
      const mesh = new THREE.Mesh(geometry, materials.solid);
      mesh.name = `terrain-inner-heightfield-${tile.tx}-${tile.tz}-lod${requestedStep}`;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
      return mesh;
    };
  }

  let appliedDistanceScale = normalizedTerrainDistanceScale(initialDistanceScale);
  const updateView = (cameraX: number, cameraZ: number, options: TerrainViewOptions = {}): void => {
    const requestedDistanceScale = normalizedTerrainDistanceScale(options.distanceScale);
    if (Math.abs(requestedDistanceScale - appliedDistanceScale) >= appliedDistanceScale * TERRAIN_DISTANCE_SCALE_HYSTERESIS) {
      appliedDistanceScale = requestedDistanceScale;
    }
    updateLazyHeightfieldTiles(
      tiles,
      cameraX,
      cameraZ,
      HEIGHTFIELD_LOD_BOUNDARIES,
      HEIGHTFIELD_LOD_HYSTERESIS,
      appliedDistanceScale,
      HEIGHTFIELD_TILE_CELLS,
      grid.cols,
      grid.rows,
      true,
      buildOuterMesh,
      group,
      trianglesByStep,
    );
    if (buildLazyInnerMesh) {
      updateLazyHeightfieldTiles(
        lazyInnerTiles,
        cameraX,
        cameraZ,
        INNER_HEIGHTFIELD_LOD_BOUNDARIES,
        INNER_HEIGHTFIELD_LOD_HYSTERESIS,
        appliedDistanceScale,
        INNER_HEIGHTFIELD_TILE_CELLS,
        blendedInner!.cols,
        blendedInner!.rows,
        false,
        buildLazyInnerMesh,
        group,
        trianglesByStep,
      );
    }
  };
  updateView(0, 0, { distanceScale: appliedDistanceScale });

  return {
    summary: {
      tileCells: HEIGHTFIELD_TILE_CELLS,
      tileCount: tiles.length + lazyInnerTiles.length,
      lodSteps: HEIGHTFIELD_LOD_STEPS,
      trianglesByStep,
    },
    updateView,
  };
}

function collectColonnadeColumns(line: WorldLine, out: [number, number][]): void {
  const spacing = 4.5;
  for (let i = 0; i < line.points.length - 1; i += 1) {
    const a = line.points[i]!;
    const b = line.points[i + 1]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    const nx = dz / len;
    const nz = -dx / len;
    const offset = line.width / 2 - 0.35;
    const count = Math.max(1, Math.floor(len / spacing));
    for (let s = 0; s <= count; s += 1) {
      const t = s / count;
      const x = a[0] + dx * t;
      const z = a[1] + dz * t;
      out.push([x + nx * offset, z + nz * offset]);
      out.push([x - nx * offset, z - nz * offset]);
    }
  }
}

let columnGeometry: THREE.CylinderGeometry | null = null;

export function buildColonnadeColumns(spots: [number, number][], materials: WorldMaterials, terrain: TerrainSampler): THREE.InstancedMesh {
  if (!columnGeometry) {
    // Square posts match the real colonnade and cost half a cylinder's tris.
    columnGeometry = new THREE.CylinderGeometry(0.17, 0.21, 3.05, 4, 1, true);
    columnGeometry.translate(0, 3.05 / 2, 0);
  }
  const white = materials.accent.clone();
  white.vertexColors = false;
  white.color.setHex(TRIM_WHITE);
  const mesh = new THREE.InstancedMesh(columnGeometry, white, spots.length);
  mesh.name = "colonnade-columns";
  const matrix = new THREE.Matrix4();
  for (let i = 0; i < spots.length; i += 1) {
    matrix.makeTranslation(spots[i]![0], terrain.sampleHeight(spots[i]![0], spots[i]![1]), spots[i]![1]);
    mesh.setMatrixAt(i, matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = true;
  return mesh;
}
