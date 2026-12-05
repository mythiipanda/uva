import type { WorldOrigin } from "../../src/types/world";
import { BUILDING_KINDS, ROOF_KINDS } from "../../src/game/world/pack-format";
import { CENTRAL_LIDAR_TILES, parseLidarTileId, type LidarProductProvenance } from "./lidar-cache";
import {
  LIDAR_ATTRIBUTION,
  LIDAR_EXTRACTOR_VERSION,
  utmToLocalPoint,
  type BuildingMeasurementRecord,
  type ExtractionValidation,
  type TreeCanopyCandidate,
  type UtmBounds,
} from "./lidar-objects";

export interface LidarObjectArtifactSourceDataset {
  dataset: "VA_Central_D24";
  workUnit: "VA_Central_1_D24";
  acquisitionStart: "2025-03-04";
  acquisitionEnd: "2025-05-11";
  horizontalCrs: "EPSG:6346";
  verticalCrs: "EPSG:5703";
}

export interface LidarObjectArtifactInputWorld {
  schemaVersion: 1 | 2 | 3;
  sha256: string;
  buildingCount: number;
  osmTreeCount: number;
  origin: WorldOrigin;
}

export interface LidarObjectArtifactExtraction {
  method: "mshr-minus-mean2x2-opr-dtm";
  buildingFootprintErosionMeters: number;
  buildingMaskBufferMeters: number;
  treeWindow: {
    centerLocal: readonly [number, number];
    radiusMeters: number;
    utmBounds: UtmBounds;
  };
  treeCandidateSemantics: string;
}

export interface LidarObjectArtifactRaster {
  cellSizeMeters: number;
  width: number;
  height: number;
  originEasting: number;
  originNorthing: number;
  rowOrder: "north-to-south";
  tiles: Array<{
    tile: string;
    validCellCount: number;
    invalidCellCount: number;
    negativeCellCount: number;
    minHeightAboveGround: number;
    maxHeightAboveGround: number;
    medianHeightAboveGround: number;
  }>;
  placements: Array<{
    tile: string;
    colOffset: number;
    rowOffset: number;
    width: number;
    height: number;
  }>;
  overlappingCellCount: number;
  unoccupiedCellCount: number;
}

export interface LidarObjectMeasurementArtifact {
  artifactVersion: 1;
  generator: typeof LIDAR_EXTRACTOR_VERSION;
  deterministic: true;
  sourceDataset: LidarObjectArtifactSourceDataset;
  inputWorld: LidarObjectArtifactInputWorld;
  extraction: LidarObjectArtifactExtraction;
  raster: LidarObjectArtifactRaster;
  provenance: {
    products: LidarProductProvenance[];
    attribution: string;
    modifications: string[];
  };
  buildings: BuildingMeasurementRecord[];
  treeCanopyCandidates: TreeCanopyCandidate[];
  osmMatching: {
    maximumDistanceMeters: number;
    inputOsmTreesInExpandedWindow: number;
    matchedOsmTreeCount: number;
    matchedOsmTreeIds: string[];
    meanMatchDistanceMeters: number | null;
  };
  validation: ExtractionValidation;
}

const ARTIFACT_KEYS = new Set([
  "artifactVersion",
  "generator",
  "deterministic",
  "sourceDataset",
  "inputWorld",
  "extraction",
  "raster",
  "provenance",
  "buildings",
  "treeCanopyCandidates",
  "osmMatching",
  "validation",
]);
const SOURCE_DATASET_KEYS = new Set(["dataset", "workUnit", "acquisitionStart", "acquisitionEnd", "horizontalCrs", "verticalCrs"]);
const INPUT_WORLD_KEYS = new Set(["schemaVersion", "sha256", "buildingCount", "osmTreeCount", "origin"]);
const ORIGIN_KEYS = new Set(["lat", "lon", "label"]);
const EXTRACTION_KEYS = new Set(["method", "buildingFootprintErosionMeters", "buildingMaskBufferMeters", "treeWindow", "treeCandidateSemantics"]);
const TREE_WINDOW_KEYS = new Set(["centerLocal", "radiusMeters", "utmBounds"]);
const RASTER_KEYS = new Set([
  "cellSizeMeters",
  "width",
  "height",
  "originEasting",
  "originNorthing",
  "rowOrder",
  "tiles",
  "placements",
  "overlappingCellCount",
  "unoccupiedCellCount",
]);
const RASTER_TILE_KEYS = new Set([
  "tile",
  "validCellCount",
  "invalidCellCount",
  "negativeCellCount",
  "minHeightAboveGround",
  "maxHeightAboveGround",
  "medianHeightAboveGround",
]);
const PLACEMENT_KEYS = new Set(["tile", "colOffset", "rowOffset", "width", "height"]);
const PROVENANCE_KEYS = new Set(["products", "attribution", "modifications"]);
const PRODUCT_KEYS = new Set(["kind", "tile", "url", "relativePath", "bytes", "sha256", "etag", "lastModified"]);
const BUILDING_COMMON_KEYS = new Set([
  "id",
  "name",
  "landmarkId",
  "kind",
  "roof",
  "packedHeightMeters",
  "levels",
  "footprintAreaM2",
  "confidence",
  "confidenceClass",
  "flags",
  "recommendation",
]);
const MEASURED_BUILDING_KEYS = new Set([
  ...BUILDING_COMMON_KEYS,
  "status",
  "sampleCount",
  "candidateCellCount",
  "invalidCellCount",
  "validFraction",
  "negativeFraction",
  "erosionAppliedMeters",
  "quantiles",
  "estimatedHeights",
]);
const FALLBACK_BUILDING_KEYS = new Set([
  ...BUILDING_COMMON_KEYS,
  "status",
  "sampleCount",
  "candidateCellCount",
  "invalidCellCount",
  "validFraction",
  "negativeFraction",
  "reason",
]);
const QUANTILE_KEYS = new Set(["q10", "q50", "q80", "q90", "q95", "q98", "max"]);
const ESTIMATED_HEIGHT_KEYS = new Set(["eaveMeters", "roofMeters", "peakMeters"]);
const TREE_KEYS = new Set([
  "id",
  "positionUtm",
  "positionLocal",
  "heightMeters",
  "smoothedHeightMeters",
  "crownRadiusMeters",
  "crownAreaM2",
  "confidence",
  "confidenceClass",
  "flags",
  "source",
  "matchedOsm",
]);
const OSM_MATCHING_KEYS = new Set(["maximumDistanceMeters", "inputOsmTreesInExpandedWindow", "matchedOsmTreeCount", "matchedOsmTreeIds", "meanMatchDistanceMeters"]);
const VALIDATION_KEYS = new Set(["buildingCounts", "confidenceCounts", "treeConfidenceCounts", "rotunda", "mosaic", "matchedOsmTreeCount", "errors", "warnings"]);
const BUILDING_CONFIDENCE_CLASSES = new Set(["high", "medium", "low", "complex", "insufficient-data"]);
const TREE_CONFIDENCE_CLASSES = new Set(["high", "medium", "low"]);
const CENTRAL_TILE_SET = new Set<string>(CENTRAL_LIDAR_TILES);
const ROTUNDA_UTM_EASTING = 719106.4165287134;
const ROTUNDA_UTM_NORTHING = 4212711.725046361;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function nonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function checkKeys(record: Record<string, unknown>, allowed: ReadonlySet<string>, label: string, errors: string[]): void {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) errors.push(`${label} has unknown field ${key}`);
  }
}

function requireFinite(record: Record<string, unknown>, key: string, label: string, errors: string[]): number | undefined {
  const value = record[key];
  if (!finiteNumber(value)) {
    errors.push(`${label}.${key} must be a finite number`);
    return undefined;
  }
  return value;
}

function requireNonNegativeInteger(record: Record<string, unknown>, key: string, label: string, errors: string[]): number | undefined {
  const value = record[key];
  if (!nonNegativeInteger(value)) {
    errors.push(`${label}.${key} must be a non-negative integer`);
    return undefined;
  }
  return value;
}

function requireString(record: Record<string, unknown>, key: string, label: string, errors: string[]): string | undefined {
  const value = record[key];
  if (!nonEmptyString(value)) {
    errors.push(`${label}.${key} must be a non-empty string`);
    return undefined;
  }
  return value;
}

function requireStringArray(value: unknown, label: string, errors: string[], options: { sorted?: boolean; allowEmpty?: boolean } = {}): string[] {
  if (!Array.isArray(value) || (!options.allowEmpty && value.length === 0)) {
    errors.push(`${label} must be a ${options.allowEmpty ? "" : "non-empty "}string array`);
    return [];
  }
  const strings: string[] = [];
  for (const [index, item] of value.entries()) {
    if (!nonEmptyString(item)) errors.push(`${label}[${index}] must be a non-empty string`);
    else strings.push(item);
  }
  if (new Set(strings).size !== strings.length) errors.push(`${label} contains duplicate values`);
  if (options.sorted && strings.some((item, index) => index > 0 && strings[index - 1]! > item)) errors.push(`${label} must be sorted`);
  return strings;
}

function validateSha256(value: unknown, label: string, errors: string[]): void {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) errors.push(`${label} must be a lowercase SHA-256 hex digest`);
}

function validateDate(value: unknown, label: string, expected: string, errors: string[]): void {
  if (value !== expected) errors.push(`${label} must be ${expected}`);
}

function validateSourceDataset(value: unknown, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push("sourceDataset must be an object");
    return;
  }
  checkKeys(value, SOURCE_DATASET_KEYS, "sourceDataset", errors);
  if (value.dataset !== "VA_Central_D24") errors.push("sourceDataset.dataset must be VA_Central_D24");
  if (value.workUnit !== "VA_Central_1_D24") errors.push("sourceDataset.workUnit must be VA_Central_1_D24");
  validateDate(value.acquisitionStart, "sourceDataset.acquisitionStart", "2025-03-04", errors);
  validateDate(value.acquisitionEnd, "sourceDataset.acquisitionEnd", "2025-05-11", errors);
  if (value.horizontalCrs !== "EPSG:6346") errors.push("sourceDataset.horizontalCrs must be EPSG:6346");
  if (value.verticalCrs !== "EPSG:5703") errors.push("sourceDataset.verticalCrs must be EPSG:5703");
}

function validateInputWorld(value: unknown, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push("inputWorld must be an object");
    return;
  }
  checkKeys(value, INPUT_WORLD_KEYS, "inputWorld", errors);
  if (value.schemaVersion !== 1 && value.schemaVersion !== 2) errors.push("inputWorld.schemaVersion must be the recorded world schema version 1 or 2");
  validateSha256(value.sha256, "inputWorld.sha256", errors);
  requireNonNegativeInteger(value, "buildingCount", "inputWorld", errors);
  requireNonNegativeInteger(value, "osmTreeCount", "inputWorld", errors);
  if (!isRecord(value.origin)) {
    errors.push("inputWorld.origin must be an object");
  } else {
    checkKeys(value.origin, ORIGIN_KEYS, "inputWorld.origin", errors);
    if (value.origin.lat !== 38.03564) errors.push("inputWorld.origin.lat must be the Rotunda latitude 38.03564");
    if (value.origin.lon !== -78.50339) errors.push("inputWorld.origin.lon must be the Rotunda longitude -78.50339");
    if (value.origin.label !== "rotunda") errors.push("inputWorld.origin.label must be rotunda");
  }
}

function validateUtmBounds(value: unknown, label: string, errors: string[]): UtmBounds | undefined {
  if (!isRecord(value)) {
    errors.push(`${label} must be an object`);
    return undefined;
  }
  const minEasting = requireFinite(value, "minEasting", label, errors);
  const maxEasting = requireFinite(value, "maxEasting", label, errors);
  const minNorthing = requireFinite(value, "minNorthing", label, errors);
  const maxNorthing = requireFinite(value, "maxNorthing", label, errors);
  if (minEasting !== undefined && maxEasting !== undefined && minEasting >= maxEasting) errors.push(`${label} easting bounds are inverted`);
  if (minNorthing !== undefined && maxNorthing !== undefined && minNorthing >= maxNorthing) errors.push(`${label} northing bounds are inverted`);
  if (minEasting === undefined || maxEasting === undefined || minNorthing === undefined || maxNorthing === undefined) return undefined;
  return { minEasting, maxEasting, minNorthing, maxNorthing };
}

function validateExtraction(value: unknown, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push("extraction must be an object");
    return;
  }
  checkKeys(value, EXTRACTION_KEYS, "extraction", errors);
  if (value.method !== "mshr-minus-mean2x2-opr-dtm") errors.push("extraction.method must be mshr-minus-mean2x2-opr-dtm");
  if (value.buildingFootprintErosionMeters !== 0.8) errors.push("extraction.buildingFootprintErosionMeters must be 0.8");
  if (value.buildingMaskBufferMeters !== 1) errors.push("extraction.buildingMaskBufferMeters must be 1");
  requireString(value, "treeCandidateSemantics", "extraction", errors);
  if (!isRecord(value.treeWindow)) {
    errors.push("extraction.treeWindow must be an object");
    return;
  }
  const window = value.treeWindow;
  checkKeys(window, TREE_WINDOW_KEYS, "extraction.treeWindow", errors);
  if (!Array.isArray(window.centerLocal) || window.centerLocal.length !== 2 || window.centerLocal[0] !== 0 || window.centerLocal[1] !== 0) {
    errors.push("extraction.treeWindow.centerLocal must be the Rotunda local origin [0, 0]");
  }
  const radius = requireFinite(window, "radiusMeters", "extraction.treeWindow", errors);
  if (radius !== undefined && (radius < 100 || radius > 1500)) errors.push("extraction.treeWindow.radiusMeters must be within 100..1500");
  const bounds = validateUtmBounds(window.utmBounds, "extraction.treeWindow.utmBounds", errors);
  if (radius !== undefined && bounds) {
    const centerEasting = (bounds.minEasting + bounds.maxEasting) / 2;
    const centerNorthing = (bounds.minNorthing + bounds.maxNorthing) / 2;
    if (Math.abs(centerEasting - ROTUNDA_UTM_EASTING) > 0.05 || Math.abs(centerNorthing - ROTUNDA_UTM_NORTHING) > 0.05) {
      errors.push("extraction.treeWindow.utmBounds is not centered on the Rotunda EPSG:6346 control coordinate");
    }
    if (Math.abs(bounds.maxEasting - bounds.minEasting - radius * 2) > 0.001 || Math.abs(bounds.maxNorthing - bounds.minNorthing - radius * 2) > 0.001) {
      errors.push("extraction.treeWindow.utmBounds must form a square with side length twice radiusMeters");
    }
  }
}

function validateRaster(value: unknown, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push("raster must be an object");
    return;
  }
  checkKeys(value, RASTER_KEYS, "raster", errors);
  if (value.cellSizeMeters !== 1) errors.push("raster.cellSizeMeters must be the 1m MSHR/nDSM cell size");
  requireNonNegativeInteger(value, "width", "raster", errors);
  requireNonNegativeInteger(value, "height", "raster", errors);
  requireFinite(value, "originEasting", "raster", errors);
  requireFinite(value, "originNorthing", "raster", errors);
  if (value.rowOrder !== "north-to-south") errors.push("raster.rowOrder must be north-to-south");
  for (const key of ["overlappingCellCount", "unoccupiedCellCount"] as const) {
    const count = requireNonNegativeInteger(value, key, "raster", errors);
    if (count !== 0) errors.push(`raster.${key} must be zero for a valid seamless mosaic`);
  }
  if (!Array.isArray(value.tiles) || value.tiles.length === 0) {
    errors.push("raster.tiles must be a non-empty array");
  } else {
    for (const [index, tileInput] of value.tiles.entries()) {
      const label = `raster.tiles[${index}]`;
      if (!isRecord(tileInput)) {
        errors.push(`${label} must be an object`);
        continue;
      }
      checkKeys(tileInput, RASTER_TILE_KEYS, label, errors);
      const tile = requireString(tileInput, "tile", label, errors);
      if (tile !== undefined && !CENTRAL_TILE_SET.has(tile)) errors.push(`${label}.tile is outside the supported central tile set`);
      for (const key of ["validCellCount", "invalidCellCount", "negativeCellCount"] as const) requireNonNegativeInteger(tileInput, key, label, errors);
      for (const key of ["minHeightAboveGround", "maxHeightAboveGround", "medianHeightAboveGround"] as const) {
        const height = requireFinite(tileInput, key, label, errors);
        if (height !== undefined && (height < -30 || height > 120)) errors.push(`${label}.${key} is outside plausible raster height bounds`);
      }
    }
  }
  if (!Array.isArray(value.placements) || value.placements.length === 0) {
    errors.push("raster.placements must be a non-empty array");
  } else {
    for (const [index, placement] of value.placements.entries()) {
      const label = `raster.placements[${index}]`;
      if (!isRecord(placement)) {
        errors.push(`${label} must be an object`);
        continue;
      }
      checkKeys(placement, PLACEMENT_KEYS, label, errors);
      requireString(placement, "tile", label, errors);
      for (const key of ["colOffset", "rowOffset", "width", "height"] as const) requireNonNegativeInteger(placement, key, label, errors);
    }
  }
}

function productRank(kind: unknown): number {
  return kind === "opr-dem" ? 0 : kind === "mshr" ? 1 : 99;
}

function validateProducts(value: unknown, errors: string[]): void {
  if (!Array.isArray(value) || value.length < 2) {
    errors.push("provenance.products must contain at least one OPR/MSHR product pair");
    return;
  }
  const seen = new Set<string>();
  let previousKey = "";
  for (const [index, product] of value.entries()) {
    const label = `provenance.products[${index}]`;
    if (!isRecord(product)) {
      errors.push(`${label} must be an object`);
      continue;
    }
    checkKeys(product, PRODUCT_KEYS, label, errors);
    const tile = requireString(product, "tile", label, errors);
    if (tile !== undefined && (!parseLidarTileId(tile) || !CENTRAL_TILE_SET.has(tile))) errors.push(`${label}.tile is outside the supported central tile set`);
    if (product.kind !== "opr-dem" && product.kind !== "mshr") errors.push(`${label}.kind must be opr-dem or mshr for the raster extractor`);
    const key = `${String(tile)}:${String(product.kind)}`;
    if (seen.has(key)) errors.push(`${label} duplicates a tile/product pair`);
    seen.add(key);
    const orderingKey = `${String(tile)}:${productRank(product.kind)}`;
    if (index > 0 && orderingKey < previousKey) errors.push("provenance.products must follow sorted tile then product order");
    previousKey = orderingKey;
    if (!nonEmptyString(product.url) || !product.url.startsWith("https://")) errors.push(`${label}.url must be an https URL`);
    if (!nonEmptyString(product.relativePath) || product.relativePath.includes("\\") || product.relativePath.startsWith("/")) {
      errors.push(`${label}.relativePath must be a cache-relative POSIX path`);
    }
    if (product.kind === "opr-dem" && nonEmptyString(product.relativePath) && !product.relativePath.startsWith("opr/")) errors.push(`${label}.relativePath must be under opr/`);
    if (product.kind === "mshr" && nonEmptyString(product.relativePath) && !product.relativePath.startsWith("mshr/")) errors.push(`${label}.relativePath must be under mshr/`);
    if (!Number.isInteger(product.bytes) || !(product.bytes as number > 0)) errors.push(`${label}.bytes must be a positive integer`);
    validateSha256(product.sha256, `${label}.sha256`, errors);
    if (product.etag !== undefined && !nonEmptyString(product.etag)) errors.push(`${label}.etag must be a non-empty string when present`);
    if (product.lastModified !== undefined && !nonEmptyString(product.lastModified)) errors.push(`${label}.lastModified must be a non-empty string when present`);
  }
  const kindsByTile = new Map<string, Set<unknown>>();
  for (const product of value) {
    if (!isRecord(product) || !nonEmptyString(product.tile)) continue;
    const kinds = kindsByTile.get(product.tile) ?? new Set<unknown>();
    kinds.add(product.kind);
    kindsByTile.set(product.tile, kinds);
  }
  for (const [tile, kinds] of kindsByTile) {
    if (!kinds.has("opr-dem") || !kinds.has("mshr")) errors.push(`provenance.products is incomplete for tile ${tile}`);
  }
}

function validateQuantiles(value: unknown, label: string, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(`${label} must be an object`);
    return;
  }
  checkKeys(value, QUANTILE_KEYS, label, errors);
  const values: number[] = [];
  for (const key of ["q10", "q50", "q80", "q90", "q95", "q98", "max"] as const) {
    const quantile = requireFinite(value, key, label, errors);
    if (quantile !== undefined) {
      if (quantile < -30 || quantile > 120) errors.push(`${label}.${key} is outside plausible nDSM bounds`);
      values.push(quantile);
    }
  }
  for (let index = 1; index < values.length; index += 1) {
    if (values[index]! < values[index - 1]!) errors.push(`${label} quantiles must be nondecreasing`);
  }
}

function validateEstimatedHeights(value: unknown, label: string, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(`${label} must be an object`);
    return;
  }
  checkKeys(value, ESTIMATED_HEIGHT_KEYS, label, errors);
  const eave = requireFinite(value, "eaveMeters", label, errors);
  const roof = requireFinite(value, "roofMeters", label, errors);
  const peak = requireFinite(value, "peakMeters", label, errors);
  for (const [name, height] of [
    ["eaveMeters", eave],
    ["roofMeters", roof],
    ["peakMeters", peak],
  ] as const) {
    if (height !== undefined && (height < 0 || height > 80)) errors.push(`${label}.${name} must be within 0..80m`);
  }
  if (eave !== undefined && roof !== undefined && eave > roof) errors.push(`${label}.eaveMeters must not exceed roofMeters`);
  if (roof !== undefined && peak !== undefined && roof > peak) errors.push(`${label}.roofMeters must not exceed peakMeters`);
}

function validateRecommendation(record: Record<string, unknown>, label: string, measured: boolean, errors: string[]): void {
  if (!isRecord(record.recommendation)) {
    errors.push(`${label}.recommendation must be a typed object`);
    return;
  }
  const recommendation = record.recommendation;
  const kind = recommendation.kind;
  if (measured) {
    if (record.confidenceClass === "high") {
      if (kind !== "use-measured" || recommendation.heightMeters !== (isRecord(record.estimatedHeights) ? record.estimatedHeights.roofMeters : undefined)) {
        errors.push(`${label}.recommendation must use the measured roof height for high-confidence records`);
      }
    } else if (record.confidenceClass === "medium") {
      if (kind !== "merge-cautiously" || recommendation.measuredHeightMeters !== (isRecord(record.estimatedHeights) ? record.estimatedHeights.roofMeters : undefined)) {
        errors.push(`${label}.recommendation must merge cautiously with the measured roof height for medium-confidence records`);
      }
    } else if (record.confidenceClass === "complex") {
      if (kind !== "retain-existing" || recommendation.reason !== "complex-footprint") errors.push(`${label}.recommendation must retain existing massing for complex footprints`);
    } else if (kind !== "retain-existing" || recommendation.reason !== "low-confidence") {
      errors.push(`${label}.recommendation must retain existing massing for low-confidence records`);
    }
    return;
  }
  const expectedReason = record.status === "out-of-coverage" ? "out-of-coverage" : "insufficient-data";
  if (kind !== "retain-existing" || recommendation.reason !== expectedReason) {
    errors.push(`${label}.recommendation must be retain-existing/${expectedReason}`);
  }
}

function validateBuilding(value: unknown, index: number, inputWorldBuildingCount: number | undefined, errors: string[]): void {
  const label = `buildings[${index}]`;
  if (!isRecord(value)) {
    errors.push(`${label} must be an object`);
    return;
  }
  const measured = value.status === "measured";
  const fallback = value.status === "insufficient-data" || value.status === "out-of-coverage";
  if (!measured && !fallback) errors.push(`${label}.status must be measured, insufficient-data, or out-of-coverage`);
  checkKeys(value, measured ? MEASURED_BUILDING_KEYS : FALLBACK_BUILDING_KEYS, label, errors);
  requireString(value, "id", label, errors);
  if (value.name !== undefined && !nonEmptyString(value.name)) errors.push(`${label}.name must be a non-empty string when present`);
  if (value.landmarkId !== undefined && !nonEmptyString(value.landmarkId)) errors.push(`${label}.landmarkId must be a non-empty string when present`);
  if (!nonEmptyString(value.kind) || !BUILDING_KINDS.includes(value.kind as never)) errors.push(`${label}.kind is not a world building kind`);
  if (!nonEmptyString(value.roof) || !ROOF_KINDS.includes(value.roof as never)) errors.push(`${label}.roof is not a world roof kind`);
  const packedHeight = requireFinite(value, "packedHeightMeters", label, errors);
  if (packedHeight !== undefined && (packedHeight <= 0 || packedHeight > 120)) errors.push(`${label}.packedHeightMeters must be positive and plausible`);
  if (value.levels !== undefined && (!Number.isInteger(value.levels) || (value.levels as number) <= 0)) errors.push(`${label}.levels must be a positive integer when present`);
  const area = requireFinite(value, "footprintAreaM2", label, errors);
  if (area !== undefined && area <= 0) errors.push(`${label}.footprintAreaM2 must be positive`);
  const confidence = requireFinite(value, "confidence", label, errors);
  if (confidence !== undefined && (!Number.isInteger(confidence) || confidence < 0 || confidence > 100)) errors.push(`${label}.confidence must be an integer in 0..100`);
  if (!nonEmptyString(value.confidenceClass) || !BUILDING_CONFIDENCE_CLASSES.has(value.confidenceClass)) errors.push(`${label}.confidenceClass is invalid`);
  requireStringArray(value.flags, `${label}.flags`, errors, { sorted: true, allowEmpty: true });
  for (const key of ["sampleCount", "candidateCellCount", "invalidCellCount"] as const) requireNonNegativeInteger(value, key, label, errors);
  const validFraction = requireFinite(value, "validFraction", label, errors);
  const negativeFraction = requireFinite(value, "negativeFraction", label, errors);
  if (validFraction !== undefined && (validFraction < 0 || validFraction > 1)) errors.push(`${label}.validFraction must be within 0..1`);
  if (negativeFraction !== undefined && (negativeFraction < 0 || negativeFraction > 1)) errors.push(`${label}.negativeFraction must be within 0..1`);
  if (finiteNumber(value.sampleCount) && finiteNumber(value.candidateCellCount) && value.sampleCount > value.candidateCellCount) {
    errors.push(`${label}.sampleCount must not exceed candidateCellCount`);
  }
  if (measured) {
    if (value.confidenceClass === "insufficient-data") errors.push(`${label}.confidenceClass must not be insufficient-data for a measured record`);
    const erosion = requireFinite(value, "erosionAppliedMeters", label, errors);
    if (erosion !== undefined && erosion !== 0 && erosion !== 0.8) errors.push(`${label}.erosionAppliedMeters must be 0 or the contracted 0.8m erosion`);
    validateQuantiles(value.quantiles, `${label}.quantiles`, errors);
    validateEstimatedHeights(value.estimatedHeights, `${label}.estimatedHeights`, errors);
    validateRecommendation(value, label, true, errors);
  } else if (fallback) {
    if (value.confidence !== 0) errors.push(`${label}.confidence must be zero for explicit fallback records`);
    if (value.confidenceClass !== "insufficient-data") errors.push(`${label}.confidenceClass must be insufficient-data for fallback records`);
    const expectedReason = value.status === "out-of-coverage" ? "outside-raster-coverage" : "too-few-samples";
    if (value.reason !== expectedReason) errors.push(`${label}.reason must be ${expectedReason}`);
    if (value.status === "out-of-coverage" && (value.sampleCount !== 0 || value.candidateCellCount !== 0 || value.validFraction !== 0)) {
      errors.push(`${label} out-of-coverage fallback must not imply measured support`);
    }
    validateRecommendation(value, label, false, errors);
  }
  if (inputWorldBuildingCount !== undefined && index >= inputWorldBuildingCount) errors.push(`${label} exceeds inputWorld.buildingCount`);
}

function validateTree(value: unknown, index: number, raster: Record<string, unknown> | undefined, errors: string[]): void {
  const label = `treeCanopyCandidates[${index}]`;
  if (!isRecord(value)) {
    errors.push(`${label} must be an object`);
    return;
  }
  checkKeys(value, TREE_KEYS, label, errors);
  const id = requireString(value, "id", label, errors);
  if (!isRecord(value.positionUtm)) {
    errors.push(`${label}.positionUtm must be an object`);
    return;
  }
  const easting = requireFinite(value.positionUtm, "easting", `${label}.positionUtm`, errors);
  const northing = requireFinite(value.positionUtm, "northing", `${label}.positionUtm`, errors);
  if (id && easting !== undefined && northing !== undefined) {
    const expectedId = `lidar-canopy-e${Math.round(easting * 10)}-n${Math.round(northing * 10)}`;
    if (id !== expectedId) errors.push(`${label}.id must be the stable quantized-position id ${expectedId}`);
  }
  if (!Array.isArray(value.positionLocal) || value.positionLocal.length !== 2 || !finiteNumber(value.positionLocal[0]) || !finiteNumber(value.positionLocal[1])) {
    errors.push(`${label}.positionLocal must be a finite two-element UVA-local position`);
  } else if (easting !== undefined && northing !== undefined) {
    const roundTrip = utmToLocalPoint({ easting, northing }, { lat: 38.03564, lon: -78.50339 });
    if (Math.abs(roundTrip[0] - value.positionLocal[0]) > 0.03 || Math.abs(roundTrip[1] - value.positionLocal[1]) > 0.03) {
      errors.push(`${label}.positionLocal does not match positionUtm through the contracted WGS84/UVA-local transform`);
    }
  }
  const height = requireFinite(value, "heightMeters", label, errors);
  const smoothed = requireFinite(value, "smoothedHeightMeters", label, errors);
  const radius = requireFinite(value, "crownRadiusMeters", label, errors);
  const area = requireFinite(value, "crownAreaM2", label, errors);
  if (height !== undefined && (height < 0 || height > 80)) errors.push(`${label}.heightMeters must be within 0..80m`);
  if (smoothed !== undefined && (smoothed < 0 || smoothed > 80)) errors.push(`${label}.smoothedHeightMeters must be within 0..80m`);
  if (radius !== undefined && (radius <= 0 || radius > 20)) errors.push(`${label}.crownRadiusMeters must be positive and bounded`);
  if (area !== undefined && (area <= 0 || area > Math.PI * 20 * 20 + 1)) errors.push(`${label}.crownAreaM2 must be positive and bounded`);
  const confidence = requireFinite(value, "confidence", label, errors);
  if (confidence !== undefined && (!Number.isInteger(confidence) || confidence < 0 || confidence > 100)) errors.push(`${label}.confidence must be an integer in 0..100`);
  if (!nonEmptyString(value.confidenceClass) || !TREE_CONFIDENCE_CLASSES.has(value.confidenceClass)) {
    errors.push(`${label}.confidenceClass must be high, medium, or low`);
  } else if (confidence !== undefined) {
    const expected = confidence >= 75 ? "high" : confidence >= 50 ? "medium" : "low";
    if (value.confidenceClass !== expected) errors.push(`${label}.confidenceClass must be ${expected} for confidence ${confidence}`);
  }
  requireStringArray(value.flags, `${label}.flags`, errors, { sorted: true, allowEmpty: true });
  if (value.source !== "unclassified-canopy-maximum") errors.push(`${label}.source must be unclassified-canopy-maximum`);
  if (value.matchedOsm !== undefined) {
    if (!isRecord(value.matchedOsm)) {
      errors.push(`${label}.matchedOsm must be an object when present`);
    } else {
      requireString(value.matchedOsm, "id", `${label}.matchedOsm`, errors);
      const distance = requireFinite(value.matchedOsm, "distanceMeters", `${label}.matchedOsm`, errors);
      if (distance !== undefined && (distance < 0 || distance > 8)) errors.push(`${label}.matchedOsm.distanceMeters must be within 0..8m`);
    }
  }
  if (raster && easting !== undefined && northing !== undefined && finiteNumber(raster.originEasting) && finiteNumber(raster.originNorthing) && finiteNumber(raster.width) && finiteNumber(raster.height) && finiteNumber(raster.cellSizeMeters)) {
    const minEasting = raster.originEasting;
    const maxEasting = raster.originEasting + raster.width * raster.cellSizeMeters;
    const maxNorthing = raster.originNorthing;
    const minNorthing = raster.originNorthing - raster.height * raster.cellSizeMeters;
    if (easting < minEasting || easting > maxEasting || northing < minNorthing || northing > maxNorthing) {
      errors.push(`${label}.positionUtm is outside the raster mosaic`);
    }
  }
}

function validateOsmMatching(value: unknown, candidates: readonly unknown[], errors: string[]): void {
  if (!isRecord(value)) {
    errors.push("osmMatching must be an object");
    return;
  }
  checkKeys(value, OSM_MATCHING_KEYS, "osmMatching", errors);
  if (value.maximumDistanceMeters !== 8) errors.push("osmMatching.maximumDistanceMeters must be 8");
  requireNonNegativeInteger(value, "inputOsmTreesInExpandedWindow", "osmMatching", errors);
  requireNonNegativeInteger(value, "matchedOsmTreeCount", "osmMatching", errors);
  const ids = requireStringArray(value.matchedOsmTreeIds, "osmMatching.matchedOsmTreeIds", errors, { sorted: true, allowEmpty: true });
  if (finiteNumber(value.matchedOsmTreeCount) && value.matchedOsmTreeCount !== ids.length) errors.push("osmMatching.matchedOsmTreeCount does not match matchedOsmTreeIds");
  if (value.meanMatchDistanceMeters !== null && !finiteNumber(value.meanMatchDistanceMeters)) errors.push("osmMatching.meanMatchDistanceMeters must be finite or null");
  const matchedIds = new Set<string>();
  const matchedDistances: number[] = [];
  for (const candidate of candidates) {
    if (!isRecord(candidate) || !isRecord(candidate.matchedOsm) || !nonEmptyString(candidate.matchedOsm.id)) continue;
    if (matchedIds.has(candidate.matchedOsm.id)) errors.push(`OSM tree ${candidate.matchedOsm.id} has duplicate one-to-one canopy matches`);
    matchedIds.add(candidate.matchedOsm.id);
    if (finiteNumber(candidate.matchedOsm.distanceMeters)) matchedDistances.push(candidate.matchedOsm.distanceMeters);
  }
  if (![...matchedIds].every((id) => ids.includes(id)) || matchedIds.size !== ids.length) {
    errors.push("osmMatching.matchedOsmTreeIds does not exactly match the candidate one-to-one matches");
  }
  if (matchedDistances.length === 0) {
    if (value.meanMatchDistanceMeters !== null) errors.push("osmMatching.meanMatchDistanceMeters must be null when there are no matches");
  } else if (finiteNumber(value.meanMatchDistanceMeters)) {
    const mean = matchedDistances.reduce((sum, distance) => sum + distance, 0) / matchedDistances.length;
    if (Math.abs(value.meanMatchDistanceMeters - mean) > 0.011) errors.push("osmMatching.meanMatchDistanceMeters does not match candidate match distances");
  }
}

function validateEmbeddedValidation(value: unknown, artifact: Record<string, unknown>, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push("validation must be an object");
    return;
  }
  checkKeys(value, VALIDATION_KEYS, "validation", errors);
  if (!isRecord(value.buildingCounts) || !isRecord(value.confidenceCounts) || !isRecord(value.treeConfidenceCounts) || !isRecord(value.rotunda) || !isRecord(value.mosaic)) {
    errors.push("validation summary objects are incomplete");
    return;
  }
  const buildings = Array.isArray(artifact.buildings) ? artifact.buildings : [];
  const trees = Array.isArray(artifact.treeCanopyCandidates) ? artifact.treeCanopyCandidates : [];
  const buildingCounts = { measured: 0, "insufficient-data": 0, "out-of-coverage": 0 };
  const confidenceCounts = { high: 0, medium: 0, low: 0, complex: 0, "insufficient-data": 0 };
  for (const building of buildings) {
    if (!isRecord(building)) continue;
    if (building.status === "measured" || building.status === "insufficient-data" || building.status === "out-of-coverage") buildingCounts[building.status] += 1;
    if (nonEmptyString(building.confidenceClass) && building.confidenceClass in confidenceCounts) confidenceCounts[building.confidenceClass as keyof typeof confidenceCounts] += 1;
  }
  for (const [key, expected] of Object.entries(buildingCounts)) {
    if (value.buildingCounts[key] !== expected) errors.push(`validation.buildingCounts.${key} does not match the building records`);
  }
  for (const [key, expected] of Object.entries(confidenceCounts)) {
    if (value.confidenceCounts[key] !== expected) errors.push(`validation.confidenceCounts.${key} does not match the building records`);
  }
  const treeCounts = { high: 0, medium: 0, low: 0 };
  for (const tree of trees) {
    if (isRecord(tree) && nonEmptyString(tree.confidenceClass) && tree.confidenceClass in treeCounts) treeCounts[tree.confidenceClass as keyof typeof treeCounts] += 1;
  }
  for (const [key, expected] of Object.entries(treeCounts)) {
    if (value.treeConfidenceCounts[key] !== expected) errors.push(`validation.treeConfidenceCounts.${key} does not match the tree records`);
  }
  if (!Array.isArray(value.errors) || value.errors.some((error) => typeof error !== "string")) errors.push("validation.errors must be a string array");
  else if (value.errors.length > 0) errors.push(`validation.errors must be empty for a valid artifact: ${value.errors.join("; ")}`);
  if (!Array.isArray(value.warnings) || value.warnings.some((warning) => typeof warning !== "string")) errors.push("validation.warnings must be a string array");
  if (!["missing", "not-measured", "plausible", "outside-expected-band"].includes(String(value.rotunda.status))) errors.push("validation.rotunda.status is invalid");
  if (value.rotunda.status !== "plausible") errors.push("validation.rotunda.status must be plausible for a valid extraction artifact");
  const rotunda = buildings.find((building) => isRecord(building) && (building.landmarkId === "rotunda" || building.name === "Rotunda"));
  if (!isRecord(rotunda) || rotunda.status !== "measured" || !isRecord(rotunda.estimatedHeights)) {
    errors.push("validation.rotunda does not correspond to a measured Rotunda building record");
  } else if (value.rotunda.peakHeightMeters !== rotunda.estimatedHeights.peakMeters) {
    errors.push("validation.rotunda.peakHeightMeters does not match the Rotunda measured peak");
  }
  if (isRecord(artifact.osmMatching) && value.matchedOsmTreeCount !== artifact.osmMatching.matchedOsmTreeCount) {
    errors.push("validation.matchedOsmTreeCount does not match osmMatching.matchedOsmTreeCount");
  }
  const raster = isRecord(artifact.raster) ? artifact.raster : undefined;
  if (raster && value.mosaic.overlappingCellCount !== raster.overlappingCellCount) errors.push("validation.mosaic.overlappingCellCount does not match raster diagnostics");
  if (raster && value.mosaic.unoccupiedCellCount !== raster.unoccupiedCellCount) errors.push("validation.mosaic.unoccupiedCellCount does not match raster diagnostics");
}

export function validateLidarObjectMeasurementArtifact(input: unknown): string[] {
  const errors: string[] = [];
  if (!isRecord(input)) return ["lidar object measurement artifact must be an object"];
  checkKeys(input, ARTIFACT_KEYS, "lidar object measurement artifact", errors);
  if (input.artifactVersion !== 1) errors.push("artifactVersion must be 1");
  if (input.generator !== LIDAR_EXTRACTOR_VERSION) errors.push(`generator must be ${LIDAR_EXTRACTOR_VERSION}`);
  if (input.deterministic !== true) errors.push("deterministic must be true");
  validateSourceDataset(input.sourceDataset, errors);
  validateInputWorld(input.inputWorld, errors);
  validateExtraction(input.extraction, errors);
  validateRaster(input.raster, errors);
  if (!isRecord(input.provenance)) {
    errors.push("provenance must be an object");
  } else {
    checkKeys(input.provenance, PROVENANCE_KEYS, "provenance", errors);
    validateProducts(input.provenance.products, errors);
    if (input.provenance.attribution !== LIDAR_ATTRIBUTION) errors.push("provenance.attribution does not match the canonical lidar attribution");
    requireStringArray(input.provenance.modifications, "provenance.modifications", errors);
  }
  const inputWorldBuildingCount = isRecord(input.inputWorld) && nonNegativeInteger(input.inputWorld.buildingCount) ? input.inputWorld.buildingCount : undefined;
  if (!Array.isArray(input.buildings)) {
    errors.push("buildings must be an array");
  } else {
    if (inputWorldBuildingCount !== undefined && input.buildings.length !== inputWorldBuildingCount) {
      errors.push(`buildings length ${input.buildings.length} does not equal inputWorld.buildingCount ${inputWorldBuildingCount}`);
    }
    const ids = new Set<string>();
    let sorted = true;
    for (const [index, building] of input.buildings.entries()) {
      validateBuilding(building, index, inputWorldBuildingCount, errors);
      if (isRecord(building) && nonEmptyString(building.id)) {
        if (ids.has(building.id)) errors.push(`duplicate building measurement id ${building.id}`);
        if (index > 0 && isRecord(input.buildings[index - 1]) && nonEmptyString((input.buildings[index - 1] as Record<string, unknown>).id) && String((input.buildings[index - 1] as Record<string, unknown>).id) > building.id) sorted = false;
        ids.add(building.id);
      }
    }
    if (!sorted) errors.push("buildings must be sorted by building id");
  }
  const raster = isRecord(input.raster) ? input.raster : undefined;
  if (!Array.isArray(input.treeCanopyCandidates)) {
    errors.push("treeCanopyCandidates must be an array");
  } else {
    const ids = new Set<string>();
    let sorted = true;
    for (const [index, candidate] of input.treeCanopyCandidates.entries()) {
      validateTree(candidate, index, raster, errors);
      if (isRecord(candidate) && nonEmptyString(candidate.id)) {
        if (ids.has(candidate.id)) errors.push(`duplicate tree canopy candidate id ${candidate.id}`);
        if (index > 0 && isRecord(input.treeCanopyCandidates[index - 1]) && nonEmptyString((input.treeCanopyCandidates[index - 1] as Record<string, unknown>).id) && String((input.treeCanopyCandidates[index - 1] as Record<string, unknown>).id) > candidate.id) sorted = false;
        ids.add(candidate.id);
      }
    }
    if (!sorted) errors.push("treeCanopyCandidates must be sorted by stable candidate id");
    validateOsmMatching(input.osmMatching, input.treeCanopyCandidates, errors);
  }
  validateEmbeddedValidation(input.validation, input, errors);
  return errors;
}

export function parseLidarObjectMeasurementArtifact(input: unknown): LidarObjectMeasurementArtifact {
  const errors = validateLidarObjectMeasurementArtifact(input);
  if (errors.length > 0) throw new Error(`invalid lidar object measurement artifact:\n${errors.join("\n")}`);
  return input as LidarObjectMeasurementArtifact;
}
