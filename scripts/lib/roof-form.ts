import type { WorldSnapshot } from "../../src/types/world";
import type { LazPoint, LazScanSummary } from "./laz-points";
import { requireLidarTileId, type LidarProductProvenance, type LidarTileId } from "./lidar-cache";
import {
  distanceToUtmRing,
  localPolygonToUtm,
  pointInUtmPolygon,
  pointInUtmRing,
  quantileSorted,
  utmRingBounds,
  type UtmBounds,
  type UtmPoint,
  type UtmPolygon,
} from "./lidar-objects";

export const ROOF_FORM_EXTRACTOR_VERSION = "uva-roof-form-extract/0.1.0";
export const ROOF_FORM_ATTRIBUTION =
  "Roof-form evidence derived from U.S. Geological Survey 3DEP VA_Central_D24 lidar point-cloud products " +
  "(acquired March-May 2025). Modified by coordinate selection, ground referencing, surface aggregation, " +
  "deterministic plane segmentation, quantization, and compression. Not endorsed by USGS.";

export const DEFAULT_ROOF_COHORT_BUILDING_IDS = [
  "r4809573",
  "w339366928",
  "r4866579",
  "w44528406",
  "w44528462",
] as const;

export interface RoofExtractionTuning {
  erosionMeters: number;
  groundBufferMeters: number;
  minimumRoofHeightMeters: number;
  maximumRoofHeightMeters: number;
  surfaceCellSizeMeters: number;
  planeResidualMeters: number;
  maximumPlaneCount: number;
  ransacIterations: number;
}

export const DEFAULT_ROOF_EXTRACTION_TUNING: RoofExtractionTuning = {
  erosionMeters: 0.65,
  groundBufferMeters: 12,
  minimumRoofHeightMeters: 2,
  maximumRoofHeightMeters: 70,
  surfaceCellSizeMeters: 0.75,
  planeResidualMeters: 0.24,
  maximumPlaneCount: 6,
  ransacIterations: 220,
};

export interface RoofBuildingTarget {
  id: string;
  name?: string;
  landmarkId?: string;
  kind: string;
  roof: string;
  packedHeightMeters: number;
  polygon: UtmPolygon;
  bounds: UtmBounds;
  centroidUtm: UtmPoint;
  footprintAreaM2: number;
  perimeterMeters: number;
  intersectingTileIds: LidarTileId[];
  acquisitionTileIds: LidarTileId[];
}

export interface CollectedLidarPoint {
  easting: number;
  northing: number;
  elevation: number;
  classification: number;
}

export interface RoofPointCollection {
  insidePoints: CollectedLidarPoint[];
  groundClass2Points: CollectedLidarPoint[];
  annulusElevations: number[];
}

export interface SurfaceCell {
  easting: number;
  northing: number;
  elevation: number;
  pointCount: number;
}

export interface SurfaceCellBuildResult {
  cells: SurfaceCell[];
  acceptedPointCount: number;
  noisePointCount: number;
  rejectedLowPointCount: number;
  rejectedHighPointCount: number;
}

export interface PlaneZ {
  a: number;
  b: number;
  c: number;
}

export interface SegmentedRoofPlane {
  planeIndex: number;
  cellIndices: number[];
  pointCount: number;
  areaM2: number;
  plane: PlaneZ;
  rmseMeters: number;
  slopeDegrees: number;
  azimuthDegrees: number | null;
  normal: {
    east: number;
    north: number;
    up: number;
  };
}

export interface RoofPlaneSegmentationResult {
  planes: SegmentedRoofPlane[];
  assignedCellCount: number;
  coverageFraction: number;
  unassignedFraction: number;
  weightedRmseMeters: number | null;
}

export interface GroundPlane {
  a: number;
  b: number;
  c: number;
  centerEasting: number;
  centerNorthing: number;
}

export interface GroundReference {
  method: "class2-plane" | "low-quantile-fallback";
  plane: GroundPlane;
  referenceMeters: number;
  sampleCount: number;
  rmseMeters: number | null;
  slopeDegrees: number;
}

export interface RoofHeightQuantiles {
  q10: number;
  q50: number;
  q80: number;
  q90: number;
  q95: number;
  q98: number;
  max: number;
}

export type RoofEvidenceConfidenceClass = "high" | "medium" | "low";
export type RoofFormHint = "flat-like" | "single-pitched" | "multi-plane" | "low-planarity" | "insufficient-evidence";

interface RoofRecordCommon {
  id: string;
  name?: string;
  landmarkId?: string;
  kind: string;
  roof: string;
  packedHeightMeters: number;
  footprintAreaM2: number;
  intersectingTileIds: LidarTileId[];
  acquisitionTileIds: LidarTileId[];
  confidence: number;
  confidenceClass: RoofEvidenceConfidenceClass;
  flags: string[];
}

export interface MeasuredRoofFormRecord extends RoofRecordCommon {
  status: "measured";
  ground: {
    method: GroundReference["method"];
    referenceMeters: number;
    sampleCount: number;
    rmseMeters: number | null;
    slopeDegrees: number;
  };
  pointEvidence: {
    insidePointCount: number;
    acceptedRoofPointCount: number;
    pointDensityPerM2: number;
    noisePointCount: number;
    noiseFraction: number;
    rejectedLowPointCount: number;
    rejectedHighPointCount: number;
    surfaceCellCount: number;
    surfaceCellSizeMeters: number;
  };
  heights: {
    quantiles: RoofHeightQuantiles;
    eaveMeters: number;
    ridgeMeters: number;
    peakMeters: number;
    roofRiseMeters: number;
  };
  planeSummary: {
    extractedPlaneCount: number;
    coverageFraction: number;
    unassignedFraction: number;
    weightedRmseMeters: number | null;
    spatialRoughnessFraction: number;
    formHint: RoofFormHint;
  };
  planes: Array<{
    planeIndex: number;
    supportCellCount: number;
    pointCount: number;
    areaM2: number;
    slopeDegrees: number;
    azimuthDegrees: number | null;
    normal: { east: number; north: number; up: number };
    centroidUtm: { easting: number; northing: number };
    heightQ10Meters: number;
    heightQ90Meters: number;
    rmseMeters: number;
  }>;
}

export interface RejectedRoofFormRecord extends RoofRecordCommon {
  status: "rejected";
  rejectionReasons: string[];
  pointEvidence: {
    insidePointCount: number;
    pointDensityPerM2: number;
    surfaceCellCount: number;
  };
}

export type RoofFormRecord = MeasuredRoofFormRecord | RejectedRoofFormRecord;

export interface RoofValidationCheck {
  name: string;
  status: "pass" | "warning" | "fail";
  detail: string;
}

export interface RoofValidationResult {
  status: "pass" | "warning" | "fail";
  errors: string[];
  warnings: string[];
  checks: RoofValidationCheck[];
  summary: {
    cohortBuildingCount: number;
    measuredCount: number;
    rejectedCount: number;
    highConfidenceCount: number;
    mediumConfidenceCount: number;
    lowConfidenceCount: number;
    extractedPlaneCount: number;
    meanPlaneCoverageFraction: number | null;
  };
}

export interface RoofFormEvidenceArtifact {
  artifactVersion: 1;
  generator: typeof ROOF_FORM_EXTRACTOR_VERSION;
  deterministic: true;
  sourceDataset: {
    dataset: "VA_Central_D24";
    workUnit: "VA_Central_1_D24";
    acquisitionStart: string;
    acquisitionEnd: string;
    horizontalCrs: string;
    verticalCrs: string;
  };
  inputWorld: {
    schemaVersion: number;
    sha256: string;
    buildingCount: number;
    origin: WorldSnapshot["origin"];
  };
  cohort: {
    buildingIds: string[];
    selection: string;
  };
  extraction: {
    method: string;
    coordinateTransform: string;
    tuning: RoofExtractionTuning;
    semantics: string;
  };
  cache: {
    manifestPath: string;
    totalBytes: number;
    downloadedBytes: number;
    reusedBytes: number;
  };
  tiles: Array<{
    tile: LidarTileId;
    provenance: LidarProductProvenance;
    scan: LazScanSummary;
  }>;
  provenance: {
    products: LidarProductProvenance[];
    attribution: typeof ROOF_FORM_ATTRIBUTION;
    modifications: string[];
  };
  buildings: RoofFormRecord[];
  validation: RoofValidationResult;
}

function artifactRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function validateRoofFormEvidenceArtifact(input: unknown): string[] {
  const errors: string[] = [];
  if (!artifactRecord(input)) return ["roof-form evidence artifact must be an object"];
  if (input["artifactVersion"] !== 1) errors.push("artifactVersion must be 1");
  if (input["generator"] !== ROOF_FORM_EXTRACTOR_VERSION) errors.push("generator does not match the roof-form extractor version");
  if (input["deterministic"] !== true) errors.push("deterministic must be true");
  for (const key of ["sourceDataset", "inputWorld", "cohort", "extraction", "cache", "provenance", "validation"]) {
    if (!artifactRecord(input[key])) errors.push(`${key} must be an object`);
  }
  if (!Array.isArray(input["tiles"]) || input["tiles"].length === 0) errors.push("tiles must be a non-empty array");
  if (!Array.isArray(input["buildings"]) || input["buildings"].length === 0) errors.push("buildings must be a non-empty array");
  if (errors.length > 0) return errors;

  const sourceDataset = input["sourceDataset"] as Record<string, unknown>;
  if (sourceDataset["dataset"] !== "VA_Central_D24" || sourceDataset["workUnit"] !== "VA_Central_1_D24") {
    errors.push("sourceDataset must identify VA_Central_D24 / VA_Central_1_D24");
  }
  const inputWorld = input["inputWorld"] as Record<string, unknown>;
  if (typeof inputWorld["sha256"] !== "string" || !/^[a-f0-9]{64}$/.test(inputWorld["sha256"])) errors.push("inputWorld.sha256 must be a lowercase SHA-256 digest");
  if (!finiteNumber(inputWorld["buildingCount"]) || inputWorld["buildingCount"] <= 0) errors.push("inputWorld.buildingCount must be positive");
  const cache = input["cache"] as Record<string, unknown>;
  for (const key of ["totalBytes", "downloadedBytes", "reusedBytes"]) {
    if (!finiteNumber(cache[key]) || (cache[key] as number) < 0) errors.push(`cache.${key} must be a nonnegative finite number`);
  }

  const tiles = input["tiles"] as unknown[];
  const tileIds = new Set<string>();
  for (const [index, tile] of tiles.entries()) {
    const label = `tiles[${index}]`;
    if (!artifactRecord(tile) || !artifactRecord(tile["provenance"]) || !artifactRecord(tile["scan"]) || !artifactRecord(tile.scan["header"])) {
      errors.push(`${label} must contain tile provenance and scan header objects`);
      continue;
    }
    if (typeof tile["tile"] !== "string" || !/^17SQC\d{6}$/.test(tile["tile"])) errors.push(`${label}.tile is invalid`);
    else tileIds.add(tile["tile"]);
    const provenance = tile["provenance"] as Record<string, unknown>;
    const scan = tile["scan"] as Record<string, unknown>;
    const header = scan["header"] as Record<string, unknown>;
    if (provenance["tile"] !== tile["tile"]) errors.push(`${label}.provenance.tile does not match tile`);
    if (typeof provenance["sha256"] !== "string" || !/^[a-f0-9]{64}$/.test(provenance["sha256"])) errors.push(`${label}.provenance.sha256 is invalid`);
    if (!finiteNumber(provenance["bytes"]) || provenance["bytes"] <= 0) errors.push(`${label}.provenance.bytes must be positive`);
    if (scan["decodedPointCount"] !== header["pointCount"]) errors.push(`${label} decoded point count does not match its LAS header`);
  }

  const buildings = input["buildings"] as unknown[];
  let measuredCount = 0;
  let rejectedCount = 0;
  let planeCount = 0;
  for (const [index, building] of buildings.entries()) {
    const label = `buildings[${index}]`;
    if (!artifactRecord(building)) {
      errors.push(`${label} must be an object`);
      continue;
    }
    if (typeof building["id"] !== "string" || building["id"].length === 0) errors.push(`${label}.id must be non-empty`);
    if (!finiteNumber(building["confidence"]) || building["confidence"] < 0 || building["confidence"] > 100) errors.push(`${label}.confidence must be in 0..100`);
    const acquisitionTileIds = building["acquisitionTileIds"];
    if (!Array.isArray(acquisitionTileIds) || acquisitionTileIds.length === 0) errors.push(`${label}.acquisitionTileIds must be non-empty`);
    else for (const tileId of acquisitionTileIds) if (typeof tileId === "string" && !tileIds.has(tileId)) errors.push(`${label} references unacquired tile ${tileId}`);
    if (building["status"] === "measured") {
      measuredCount += 1;
      if (!artifactRecord(building["heights"]) || !artifactRecord(building["planeSummary"]) || !Array.isArray(building["planes"])) {
        errors.push(`${label} measured record is incomplete`);
        continue;
      }
      const heights = building["heights"] as Record<string, unknown>;
      const quantiles = heights["quantiles"];
      if (!artifactRecord(quantiles)) {
        errors.push(`${label}.heights.quantiles must be an object`);
      } else {
        const q10 = quantiles["q10"];
        const q50 = quantiles["q50"];
        const q90 = quantiles["q90"];
        const q98 = quantiles["q98"];
        const max = quantiles["max"];
        if (
          ![q10, q50, q90, q98, max].every(finiteNumber) ||
          !((q10 as number) <= (q50 as number) && (q50 as number) <= (q90 as number) && (q90 as number) <= (q98 as number) && (q98 as number) <= (max as number))
        ) {
          errors.push(`${label}.heights.quantiles must be finite and monotonic`);
        }
      }
      planeCount += (building["planes"] as unknown[]).length;
    } else if (building["status"] === "rejected") {
      rejectedCount += 1;
      if (!Array.isArray(building["rejectionReasons"]) || building["rejectionReasons"].length === 0) errors.push(`${label}.rejectionReasons must be non-empty`);
    } else {
      errors.push(`${label}.status must be measured or rejected`);
    }
  }

  const validation = input["validation"] as Record<string, unknown>;
  const summary = validation["summary"];
  if (!artifactRecord(summary)) {
    errors.push("validation.summary must be an object");
  } else {
    if (summary["measuredCount"] !== measuredCount) errors.push("validation.summary.measuredCount does not match building records");
    if (summary["rejectedCount"] !== rejectedCount) errors.push("validation.summary.rejectedCount does not match building records");
    if (summary["extractedPlaneCount"] !== planeCount) errors.push("validation.summary.extractedPlaneCount does not match building records");
  }
  return errors;
}

function roundTo(value: number, places: number): number {
  const scale = 10 ** places;
  const rounded = Math.round(value * scale) / scale;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function utmRingArea(ring: readonly UtmPoint[]): number {
  let area = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    if (!a || !b) continue;
    area += a.easting * b.northing - b.easting * a.northing;
  }
  return area / 2;
}

function utmRingPerimeter(ring: readonly UtmPoint[]): number {
  let perimeter = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    if (!a || !b) continue;
    perimeter += Math.hypot(b.easting - a.easting, b.northing - a.northing);
  }
  return perimeter;
}

function utmRingCentroid(ring: readonly UtmPoint[]): UtmPoint {
  let twiceArea = 0;
  let easting = 0;
  let northing = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    if (!a || !b) continue;
    const cross = a.easting * b.northing - b.easting * a.northing;
    twiceArea += cross;
    easting += (a.easting + b.easting) * cross;
    northing += (a.northing + b.northing) * cross;
  }
  if (Math.abs(twiceArea) < 1e-8) {
    return {
      easting: ring.reduce((sum, point) => sum + point.easting, 0) / Math.max(1, ring.length),
      northing: ring.reduce((sum, point) => sum + point.northing, 0) / Math.max(1, ring.length),
    };
  }
  return { easting: easting / (3 * twiceArea), northing: northing / (3 * twiceArea) };
}

function boundsIntersect(a: UtmBounds, minEasting: number, maxEasting: number, minNorthing: number, maxNorthing: number): boolean {
  return a.minEasting < maxEasting && a.maxEasting > minEasting && a.minNorthing < maxNorthing && a.maxNorthing > minNorthing;
}

const ROOF_LAZ_TILE_LAYOUT = [
  { tile: requireLidarTileId("17SQC180110"), originX: 718000, originY: 4211000 },
  { tile: requireLidarTileId("17SQC180120"), originX: 718000, originY: 4212000 },
  { tile: requireLidarTileId("17SQC180130"), originX: 718000, originY: 4213000 },
  { tile: requireLidarTileId("17SQC190110"), originX: 719000, originY: 4211000 },
  { tile: requireLidarTileId("17SQC190120"), originX: 719000, originY: 4212000 },
  { tile: requireLidarTileId("17SQC190130"), originX: 719000, originY: 4213000 },
  { tile: requireLidarTileId("17SQC200110"), originX: 720000, originY: 4211000 },
  { tile: requireLidarTileId("17SQC200120"), originX: 720000, originY: 4212000 },
  { tile: requireLidarTileId("17SQC200130"), originX: 720000, originY: 4213000 },
] as const satisfies readonly { tile: LidarTileId; originX: number; originY: number }[];

export function tileCoverageForBounds(bounds: UtmBounds, marginMeters: number): LidarTileId[] {
  return ROOF_LAZ_TILE_LAYOUT.filter((layout) =>
    boundsIntersect(
      bounds,
      layout.originX - marginMeters,
      layout.originX + 1000 + marginMeters,
      layout.originY - marginMeters,
      layout.originY + 1000 + marginMeters,
    ),
  ).map((layout) => layout.tile);
}

export function createRoofBuildingTargets(
  world: WorldSnapshot,
  buildingIds: readonly string[],
  marginMeters: number,
): RoofBuildingTarget[] {
  const byId = new Map(world.buildings.map((building) => [building.id, building]));
  return buildingIds.map((id) => {
    const building = byId.get(id);
    if (!building) throw new Error(`roof cohort building ${id} is not present in the input world`);
    const polygon = localPolygonToUtm(building.footprint, building.holes ?? [], world.origin);
    const bounds = utmRingBounds(polygon.shell);
    const area = Math.abs(utmRingArea(polygon.shell));
    const target: RoofBuildingTarget = {
      id: building.id,
      ...(building.nameIndex !== undefined && world.names[building.nameIndex] ? { name: world.names[building.nameIndex] } : {}),
      ...(building.landmarkId ? { landmarkId: building.landmarkId } : {}),
      kind: building.kind,
      roof: building.roof,
      packedHeightMeters: roundTo(building.height, 3),
      polygon,
      bounds,
      centroidUtm: utmRingCentroid(polygon.shell),
      footprintAreaM2: roundTo(area, 2),
      perimeterMeters: roundTo(utmRingPerimeter(polygon.shell), 2),
      intersectingTileIds: tileCoverageForBounds(bounds, 0),
      acquisitionTileIds: tileCoverageForBounds(bounds, marginMeters),
    };
    if (target.intersectingTileIds.length === 0) throw new Error(`roof cohort building ${id} is outside the supported central tile layout`);
    return target;
  });
}

export function createEmptyRoofPointCollection(): RoofPointCollection {
  return { insidePoints: [], groundClass2Points: [], annulusElevations: [] };
}

function distanceToUtmPolygonBoundary(point: UtmPoint, polygon: UtmPolygon): number {
  let distance = distanceToUtmRing(point, polygon.shell);
  for (const hole of polygon.holes) distance = Math.min(distance, distanceToUtmRing(point, hole));
  return distance;
}

export function collectRoofPoint(
  point: LazPoint,
  targets: readonly RoofBuildingTarget[],
  collections: Map<string, RoofPointCollection>,
  tuning: RoofExtractionTuning,
): void {
  const utm = { easting: point.easting, northing: point.northing };
  for (const target of targets) {
    if (
      point.easting < target.bounds.minEasting - tuning.groundBufferMeters ||
      point.easting > target.bounds.maxEasting + tuning.groundBufferMeters ||
      point.northing < target.bounds.minNorthing - tuning.groundBufferMeters ||
      point.northing > target.bounds.maxNorthing + tuning.groundBufferMeters
    ) {
      continue;
    }
    const collection = collections.get(target.id);
    if (!collection) throw new Error(`missing point collection for roof cohort building ${target.id}`);
    const inside = pointInUtmPolygon(utm, target.polygon);
    const boundaryDistance = distanceToUtmPolygonBoundary(utm, target.polygon);
    const collected: CollectedLidarPoint = {
      easting: point.easting,
      northing: point.northing,
      elevation: point.elevation,
      classification: point.classification,
    };
    if (inside && boundaryDistance >= tuning.erosionMeters) collection.insidePoints.push(collected);
    if (!inside && boundaryDistance <= tuning.groundBufferMeters) {
      collection.annulusElevations.push(point.elevation);
      if (point.classification === 2) collection.groundClass2Points.push(collected);
    } else if (!inside && polygonHoleContains(utm, target.polygon) && boundaryDistance <= tuning.groundBufferMeters + 2) {
      collection.annulusElevations.push(point.elevation);
      if (point.classification === 2) collection.groundClass2Points.push(collected);
    }
  }
}

function polygonHoleContains(point: UtmPoint, polygon: UtmPolygon): boolean {
  return polygon.holes.some((hole) => pointInUtmRing(point, hole));
}

function solve3x3(matrix: readonly (readonly [number, number, number])[], vector: readonly [number, number, number]): [number, number, number] | undefined {
  const a: number[][] = matrix.map((row, index) => [row[0], row[1], row[2], vector[index] ?? 0]);
  for (let column = 0; column < 3; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < 3; row += 1) {
      if (Math.abs(a[row]?.[column] ?? 0) > Math.abs(a[pivot]?.[column] ?? 0)) pivot = row;
    }
    if (Math.abs(a[pivot]?.[column] ?? 0) < 1e-10) return undefined;
    if (pivot !== column) {
      const tmp = a[column];
      a[column] = a[pivot] ?? [];
      a[pivot] = tmp ?? [];
    }
    const pivotValue = a[column]?.[column] ?? 0;
    for (let row = 0; row < 3; row += 1) {
      if (row === column) continue;
      const factor = (a[row]?.[column] ?? 0) / pivotValue;
      for (let col = column; col < 4; col += 1) {
        a[row]![col] = (a[row]?.[col] ?? 0) - factor * (a[column]?.[col] ?? 0);
      }
    }
  }
  const x = (a[0]?.[3] ?? 0) / (a[0]?.[0] ?? 1);
  const y = (a[1]?.[3] ?? 0) / (a[1]?.[1] ?? 1);
  const z = (a[2]?.[3] ?? 0) / (a[2]?.[2] ?? 1);
  return [x, y, z].every(Number.isFinite) ? [x, y, z] : undefined;
}

export function fitPlaneZ(points: readonly { x: number; y: number; z: number }[]): PlaneZ | undefined {
  if (points.length < 3) return undefined;
  let xx = 0;
  let xy = 0;
  let xsum = 0;
  let yy = 0;
  let ysum = 0;
  let xz = 0;
  let yz = 0;
  let zsum = 0;
  for (const point of points) {
    xx += point.x * point.x;
    xy += point.x * point.y;
    xsum += point.x;
    yy += point.y * point.y;
    ysum += point.y;
    xz += point.x * point.z;
    yz += point.y * point.z;
    zsum += point.z;
  }
  const solved = solve3x3(
    [
      [xx, xy, xsum],
      [xy, yy, ysum],
      [xsum, ysum, points.length],
    ],
    [xz, yz, zsum],
  );
  if (!solved) return undefined;
  return { a: solved[0], b: solved[1], c: solved[2] };
}

function evaluatePlane(plane: PlaneZ, x: number, y: number): number {
  return plane.a * x + plane.b * y + plane.c;
}

function planeRmse(plane: PlaneZ, points: readonly { x: number; y: number; z: number }[]): number {
  if (points.length === 0) return Number.NaN;
  const meanSquare = points.reduce((sum, point) => sum + (point.z - evaluatePlane(plane, point.x, point.y)) ** 2, 0) / points.length;
  return Math.sqrt(meanSquare);
}

export function estimateGroundReference(target: RoofBuildingTarget, collection: RoofPointCollection): GroundReference | undefined {
  const centerX = target.centroidUtm.easting;
  const centerY = target.centroidUtm.northing;
  const groundPoints = collection.groundClass2Points.map((point) => ({
    x: point.easting - centerX,
    y: point.northing - centerY,
    z: point.elevation,
  }));
  if (groundPoints.length >= 20) {
    const initial = fitPlaneZ(groundPoints);
    if (initial) {
      const residuals = groundPoints.map((point) => Math.abs(point.z - evaluatePlane(initial, point.x, point.y))).sort((a, b) => a - b);
      const residualCutoff = Math.max(0.55, quantileSorted(residuals, 0.8) * 1.5);
      const inliers = groundPoints.filter((point) => Math.abs(point.z - evaluatePlane(initial, point.x, point.y)) <= residualCutoff);
      const refined = fitPlaneZ(inliers.length >= 12 ? inliers : groundPoints) ?? initial;
      const rmse = planeRmse(refined, inliers.length >= 12 ? inliers : groundPoints);
      const reference = evaluatePlane(refined, 0, 0);
      return {
        method: "class2-plane",
        plane: { ...refined, centerEasting: centerX, centerNorthing: centerY },
        referenceMeters: roundTo(reference, 3),
        sampleCount: groundPoints.length,
        rmseMeters: roundTo(rmse, 3),
        slopeDegrees: roundTo((Math.atan(Math.hypot(refined.a, refined.b)) * 180) / Math.PI, 2),
      };
    }
  }

  if (collection.annulusElevations.length < 12) return undefined;
  const sorted = [...collection.annulusElevations].sort((a, b) => a - b);
  const reference = quantileSorted(sorted, 0.1);
  return {
    method: "low-quantile-fallback",
    plane: { a: 0, b: 0, c: reference, centerEasting: centerX, centerNorthing: centerY },
    referenceMeters: roundTo(reference, 3),
    sampleCount: collection.annulusElevations.length,
    rmseMeters: null,
    slopeDegrees: 0,
  };
}

export function evaluateGroundReference(ground: GroundReference, easting: number, northing: number): number {
  return (
    ground.plane.a * (easting - ground.plane.centerEasting) +
    ground.plane.b * (northing - ground.plane.centerNorthing) +
    ground.plane.c
  );
}

const NOISE_CLASSIFICATIONS = new Set([7, 18]);

export function buildSurfaceCells(
  points: readonly CollectedLidarPoint[],
  ground: GroundReference,
  tuning: RoofExtractionTuning,
): SurfaceCellBuildResult {
  const buckets = new Map<string, { eastingSum: number; northingSum: number; elevations: number[] }>();
  let acceptedPointCount = 0;
  let noisePointCount = 0;
  let rejectedLowPointCount = 0;
  let rejectedHighPointCount = 0;
  for (const point of points) {
    if (NOISE_CLASSIFICATIONS.has(point.classification)) {
      noisePointCount += 1;
      continue;
    }
    const height = point.elevation - evaluateGroundReference(ground, point.easting, point.northing);
    if (height < tuning.minimumRoofHeightMeters) {
      rejectedLowPointCount += 1;
      continue;
    }
    if (height > tuning.maximumRoofHeightMeters) {
      rejectedHighPointCount += 1;
      continue;
    }
    acceptedPointCount += 1;
    const col = Math.floor(point.easting / tuning.surfaceCellSizeMeters);
    const row = Math.floor(point.northing / tuning.surfaceCellSizeMeters);
    const key = `${col}:${row}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { eastingSum: 0, northingSum: 0, elevations: [] };
      buckets.set(key, bucket);
    }
    bucket.eastingSum += point.easting;
    bucket.northingSum += point.northing;
    bucket.elevations.push(point.elevation);
  }

  const cells = [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, bucket]) => {
    const elevations = [...bucket.elevations].sort((a, b) => a - b);
    return {
      easting: bucket.eastingSum / bucket.elevations.length,
      northing: bucket.northingSum / bucket.elevations.length,
      elevation: quantileSorted(elevations, 0.75),
      pointCount: bucket.elevations.length,
    };
  });
  return { cells, acceptedPointCount, noisePointCount, rejectedLowPointCount, rejectedHighPointCount };
}

function hashSeed(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function makeRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function planeOrientation(plane: PlaneZ): { slopeDegrees: number; azimuthDegrees: number | null; normal: { east: number; north: number; up: number } } {
  const length = Math.hypot(plane.a, plane.b, 1);
  const normal = { east: -plane.a / length, north: -plane.b / length, up: 1 / length };
  const slopeDegrees = (Math.atan(Math.hypot(plane.a, plane.b)) * 180) / Math.PI;
  if (Math.hypot(plane.a, plane.b) < Math.tan(Math.PI / 180)) return { slopeDegrees: roundTo(slopeDegrees, 2), azimuthDegrees: null, normal };
  const azimuth = (Math.atan2(-plane.a, -plane.b) * 180) / Math.PI;
  return { slopeDegrees: roundTo(slopeDegrees, 2), azimuthDegrees: roundTo((azimuth + 360) % 360, 2), normal };
}

export function segmentRoofPlanes(
  cells: readonly SurfaceCell[],
  tuning: RoofExtractionTuning,
  seedText: string,
): RoofPlaneSegmentationResult {
  if (cells.length === 0) return { planes: [], assignedCellCount: 0, coverageFraction: 0, unassignedFraction: 1, weightedRmseMeters: null };
  const centerEasting = cells.reduce((sum, cell) => sum + cell.easting, 0) / cells.length;
  const centerNorthing = cells.reduce((sum, cell) => sum + cell.northing, 0) / cells.length;
  const centered = cells.map((cell, index) => ({
    index,
    source: cell,
    x: cell.easting - centerEasting,
    y: cell.northing - centerNorthing,
    z: cell.elevation,
  }));
  let remaining = centered.map((_, index) => index);
  const random = makeRandom(hashSeed(seedText));
  const planes: SegmentedRoofPlane[] = [];
  const minimumSupport = Math.min(60, Math.max(18, Math.ceil(cells.length * 0.03)));

  for (let planeIndex = 0; planeIndex < tuning.maximumPlaneCount; planeIndex += 1) {
    if (remaining.length < minimumSupport) break;
    let best: { plane: PlaneZ; inliers: number[]; residualSum: number } | undefined;
    for (let iteration = 0; iteration < tuning.ransacIterations; iteration += 1) {
      const first = remaining[Math.floor(random() * remaining.length)];
      const second = remaining[Math.floor(random() * remaining.length)];
      const third = remaining[Math.floor(random() * remaining.length)];
      if (first === undefined || second === undefined || third === undefined || first === second || first === third || second === third) continue;
      const sample = [centered[first], centered[second], centered[third]].filter((point) => point !== undefined);
      if (sample.length !== 3) continue;
      const candidate = fitPlaneZ(sample);
      if (!candidate) continue;
      const inliers: number[] = [];
      let residualSum = 0;
      for (const cellIndex of remaining) {
        const point = centered[cellIndex];
        if (!point) continue;
        const residual = Math.abs(point.z - evaluatePlane(candidate, point.x, point.y));
        if (residual <= tuning.planeResidualMeters) {
          inliers.push(cellIndex);
          residualSum += residual;
        }
      }
      if (
        !best ||
        inliers.length > best.inliers.length ||
        (inliers.length === best.inliers.length && residualSum < best.residualSum)
      ) {
        best = { plane: candidate, inliers, residualSum };
      }
    }
    if (!best || best.inliers.length < minimumSupport) break;

    const inlierPoints = best.inliers.map((index) => centered[index]).filter((point) => point !== undefined);
    const refined = fitPlaneZ(inlierPoints) ?? best.plane;
    const finalInliers = remaining.filter((cellIndex) => {
      const point = centered[cellIndex];
      return point !== undefined && Math.abs(point.z - evaluatePlane(refined, point.x, point.y)) <= tuning.planeResidualMeters;
    });
    if (finalInliers.length < minimumSupport) break;
    const finalPoints = finalInliers.map((index) => centered[index]).filter((point) => point !== undefined);
    const finalPlane = fitPlaneZ(finalPoints) ?? refined;
    const orientation = planeOrientation(finalPlane);
    const pointCount = finalInliers.reduce((sum, index) => sum + (cells[index]?.pointCount ?? 0), 0);
    planes.push({
      planeIndex,
      cellIndices: finalInliers,
      pointCount,
      areaM2: roundTo(finalInliers.length * tuning.surfaceCellSizeMeters * tuning.surfaceCellSizeMeters, 2),
      plane: finalPlane,
      rmseMeters: roundTo(planeRmse(finalPlane, finalPoints), 3),
      slopeDegrees: orientation.slopeDegrees,
      azimuthDegrees: orientation.azimuthDegrees,
      normal: orientation.normal,
    });
    const assigned = new Set(finalInliers);
    remaining = remaining.filter((index) => !assigned.has(index));
  }

  const assignedCellCount = planes.reduce((sum, plane) => sum + plane.cellIndices.length, 0);
  const coverageFraction = assignedCellCount / cells.length;
  const weightedRmseMeters =
    assignedCellCount === 0
      ? null
      : roundTo(
          Math.sqrt(planes.reduce((sum, plane) => sum + plane.rmseMeters * plane.rmseMeters * plane.cellIndices.length, 0) / assignedCellCount),
          3,
        );
  return {
    planes,
    assignedCellCount,
    coverageFraction: roundTo(coverageFraction, 4),
    unassignedFraction: roundTo(1 - coverageFraction, 4),
    weightedRmseMeters,
  };
}

export function spatialRoughnessFraction(cells: readonly SurfaceCell[], cellSizeMeters: number): number {
  const byKey = new Map<string, SurfaceCell>();
  for (const cell of cells) {
    const col = Math.floor(cell.easting / cellSizeMeters);
    const row = Math.floor(cell.northing / cellSizeMeters);
    byKey.set(`${col}:${row}`, cell);
  }
  let evaluated = 0;
  let rough = 0;
  for (const cell of cells) {
    const col = Math.floor(cell.easting / cellSizeMeters);
    const row = Math.floor(cell.northing / cellSizeMeters);
    const neighbors: number[] = [];
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dy === 0) continue;
        const neighbor = byKey.get(`${col + dx}:${row + dy}`);
        if (neighbor) neighbors.push(neighbor.elevation);
      }
    }
    if (neighbors.length < 3) continue;
    neighbors.sort((a, b) => a - b);
    const median = quantileSorted(neighbors, 0.5);
    evaluated += 1;
    if (Math.abs(cell.elevation - median) > 0.8) rough += 1;
  }
  return evaluated === 0 ? 0 : roundTo(rough / evaluated, 4);
}

function heightQuantiles(heights: readonly number[]): RoofHeightQuantiles {
  const sorted = [...heights].sort((a, b) => a - b);
  return {
    q10: roundTo(quantileSorted(sorted, 0.1), 3),
    q50: roundTo(quantileSorted(sorted, 0.5), 3),
    q80: roundTo(quantileSorted(sorted, 0.8), 3),
    q90: roundTo(quantileSorted(sorted, 0.9), 3),
    q95: roundTo(quantileSorted(sorted, 0.95), 3),
    q98: roundTo(quantileSorted(sorted, 0.98), 3),
    max: roundTo(sorted[sorted.length - 1] ?? Number.NaN, 3),
  };
}

function formHint(planes: readonly SegmentedRoofPlane[], coverageFraction: number): RoofFormHint {
  if (planes.length === 0) return coverageFraction < 0.2 ? "low-planarity" : "insufficient-evidence";
  if (planes.length === 1 && (planes[0]?.slopeDegrees ?? 0) < 5) return "flat-like";
  if (planes.length === 1) return "single-pitched";
  if (coverageFraction < 0.35) return "low-planarity";
  return "multi-plane";
}

function scoreRoofEvidence(input: {
  areaM2: number;
  density: number;
  coverageFraction: number;
  roughnessFraction: number;
  noiseFraction: number;
  ground: GroundReference;
  planeCount: number;
  tileCount: number;
}): { confidence: number; confidenceClass: RoofEvidenceConfidenceClass; flags: string[] } {
  const flags = new Set<string>();
  if (input.density < 4) flags.add("low-point-density");
  if (input.coverageFraction < 0.55) flags.add("sparse-plane-coverage");
  if (input.coverageFraction < 0.3) flags.add("non-planar-or-irregular-surface");
  if (input.roughnessFraction >= 0.28) flags.add("possible-vegetation-contamination");
  if (input.noiseFraction >= 0.01) flags.add("noise-class-contamination");
  if (input.ground.method === "low-quantile-fallback") flags.add("ground-reference-fallback");
  if (input.ground.sampleCount < 50) flags.add("sparse-ground-reference");
  if (input.tileCount > 1) flags.add("tile-boundary-straddle");
  if (input.areaM2 > 2000) flags.add("large-or-complex-footprint");
  if (input.planeCount === 0) flags.add("insufficient-plane-support");

  let confidence = 100;
  if (input.density < 8) confidence -= Math.min(30, Math.round((8 - input.density) * 5));
  if (input.coverageFraction < 0.8) confidence -= Math.min(45, Math.round((0.8 - input.coverageFraction) * 70));
  confidence -= Math.min(30, Math.round(input.roughnessFraction * 70));
  if (input.noiseFraction >= 0.01) confidence -= Math.min(20, Math.round(input.noiseFraction * 400));
  if (input.ground.method === "low-quantile-fallback") confidence -= 20;
  if (input.ground.sampleCount < 50) confidence -= 12;
  if (input.tileCount > 1) confidence -= 8;
  if (input.areaM2 > 2000) confidence -= 5;
  if (input.planeCount === 0) confidence -= 15;
  confidence = Math.max(0, Math.min(100, Math.round(confidence)));
  return { confidence, confidenceClass: confidence >= 75 ? "high" : confidence >= 45 ? "medium" : "low", flags: [...flags].sort() };
}

function commonRecordFields(target: RoofBuildingTarget): Omit<RoofRecordCommon, "confidence" | "confidenceClass" | "flags"> {
  return {
    id: target.id,
    ...(target.name ? { name: target.name } : {}),
    ...(target.landmarkId ? { landmarkId: target.landmarkId } : {}),
    kind: target.kind,
    roof: target.roof,
    packedHeightMeters: target.packedHeightMeters,
    footprintAreaM2: target.footprintAreaM2,
    intersectingTileIds: target.intersectingTileIds,
    acquisitionTileIds: target.acquisitionTileIds,
  };
}

function rejectedRecord(
  target: RoofBuildingTarget,
  rejectionReasons: string[],
  insidePointCount: number,
  surfaceCellCount: number,
): RejectedRoofFormRecord {
  return {
    ...commonRecordFields(target),
    status: "rejected",
    confidence: 0,
    confidenceClass: "low",
    flags: [...rejectionReasons].sort(),
    rejectionReasons: [...rejectionReasons].sort(),
    pointEvidence: {
      insidePointCount,
      pointDensityPerM2: roundTo(insidePointCount / target.footprintAreaM2, 3),
      surfaceCellCount,
    },
  };
}

export function extractRoofFormForTarget(
  target: RoofBuildingTarget,
  collection: RoofPointCollection,
  tuning: RoofExtractionTuning = DEFAULT_ROOF_EXTRACTION_TUNING,
): RoofFormRecord {
  const insidePointCount = collection.insidePoints.length;
  const density = insidePointCount / target.footprintAreaM2;
  if (insidePointCount === 0) return rejectedRecord(target, ["no-interior-points"], 0, 0);
  if (density < 1 || insidePointCount < 80) return rejectedRecord(target, ["insufficient-point-density"], insidePointCount, 0);

  const ground = estimateGroundReference(target, collection);
  if (!ground) return rejectedRecord(target, ["missing-ground-reference"], insidePointCount, 0);
  const surface = buildSurfaceCells(collection.insidePoints, ground, tuning);
  if (surface.cells.length < 30) return rejectedRecord(target, ["insufficient-roof-surface-cells"], insidePointCount, surface.cells.length);

  const cellHeights = surface.cells.map((cell) => cell.elevation - evaluateGroundReference(ground, cell.easting, cell.northing));
  const sortedCellHeights = [...cellHeights].sort((a, b) => a - b);
  const quantiles = heightQuantiles(cellHeights);
  const segmentation = segmentRoofPlanes(surface.cells, tuning, target.id);
  const roughness = spatialRoughnessFraction(surface.cells, tuning.surfaceCellSizeMeters);
  const noiseFraction = insidePointCount === 0 ? 0 : surface.noisePointCount / insidePointCount;
  const quality = scoreRoofEvidence({
    areaM2: target.footprintAreaM2,
    density,
    coverageFraction: segmentation.coverageFraction,
    roughnessFraction: roughness,
    noiseFraction,
    ground,
    planeCount: segmentation.planes.length,
    tileCount: target.intersectingTileIds.length,
  });
  if (quantiles.q98 - quantiles.q95 > 1.5) quality.flags.push("possible-roof-equipment-or-superstructure");
  quality.flags.sort();

  const planes = segmentation.planes.map((plane) => {
    const planeHeights = plane.cellIndices
      .map((index) => surface.cells[index])
      .filter((cell) => cell !== undefined)
      .map((cell) => cell.elevation - evaluateGroundReference(ground, cell.easting, cell.northing))
      .sort((a, b) => a - b);
    const centroidWeight = plane.cellIndices.reduce((sum, index) => sum + (surface.cells[index]?.pointCount ?? 0), 0);
    const centroidEasting = plane.cellIndices.reduce((sum, index) => {
      const cell = surface.cells[index];
      return sum + (cell ? cell.easting * cell.pointCount : 0);
    }, 0) / Math.max(1, centroidWeight);
    const centroidNorthing = plane.cellIndices.reduce((sum, index) => {
      const cell = surface.cells[index];
      return sum + (cell ? cell.northing * cell.pointCount : 0);
    }, 0) / Math.max(1, centroidWeight);
    return {
      planeIndex: plane.planeIndex,
      supportCellCount: plane.cellIndices.length,
      pointCount: plane.pointCount,
      areaM2: plane.areaM2,
      slopeDegrees: plane.slopeDegrees,
      azimuthDegrees: plane.azimuthDegrees,
      normal: {
        east: roundTo(plane.normal.east, 4),
        north: roundTo(plane.normal.north, 4),
        up: roundTo(plane.normal.up, 4),
      },
      centroidUtm: { easting: roundTo(centroidEasting, 2), northing: roundTo(centroidNorthing, 2) },
      heightQ10Meters: roundTo(quantileSorted(planeHeights, 0.1), 2),
      heightQ90Meters: roundTo(quantileSorted(planeHeights, 0.9), 2),
      rmseMeters: plane.rmseMeters,
    };
  });

  return {
    ...commonRecordFields(target),
    status: "measured",
    confidence: quality.confidence,
    confidenceClass: quality.confidenceClass,
    flags: quality.flags,
    ground: {
      method: ground.method,
      referenceMeters: ground.referenceMeters,
      sampleCount: ground.sampleCount,
      rmseMeters: ground.rmseMeters,
      slopeDegrees: ground.slopeDegrees,
    },
    pointEvidence: {
      insidePointCount,
      acceptedRoofPointCount: surface.acceptedPointCount,
      pointDensityPerM2: roundTo(density, 3),
      noisePointCount: surface.noisePointCount,
      noiseFraction: roundTo(noiseFraction, 5),
      rejectedLowPointCount: surface.rejectedLowPointCount,
      rejectedHighPointCount: surface.rejectedHighPointCount,
      surfaceCellCount: surface.cells.length,
      surfaceCellSizeMeters: tuning.surfaceCellSizeMeters,
    },
    heights: {
      quantiles,
      eaveMeters: roundTo(quantileSorted(sortedCellHeights, 0.2), 2),
      ridgeMeters: roundTo(quantileSorted(sortedCellHeights, 0.95), 2),
      peakMeters: roundTo(quantileSorted(sortedCellHeights, 0.98), 2),
      roofRiseMeters: roundTo(quantileSorted(sortedCellHeights, 0.95) - quantileSorted(sortedCellHeights, 0.2), 2),
    },
    planeSummary: {
      extractedPlaneCount: planes.length,
      coverageFraction: segmentation.coverageFraction,
      unassignedFraction: segmentation.unassignedFraction,
      weightedRmseMeters: segmentation.weightedRmseMeters,
      spatialRoughnessFraction: roughness,
      formHint: formHint(segmentation.planes, segmentation.coverageFraction),
    },
    planes,
  };
}
