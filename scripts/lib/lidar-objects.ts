import type { Vec2 } from "../../src/types/world";
import { projectPoint, signedRingArea, unprojectPoint } from "./geo";
import { compareLidarTileIds, requireLidarTileId, type LidarProductProvenance, type LidarTileId } from "./lidar-cache";
import { createRasterGrid, rasterXAt, rasterYAt, type RasterGrid } from "./lidar-raster";

export const LIDAR_EXTRACTOR_VERSION = "uva-lidar-extract/0.1.0";
export const LIDAR_ATTRIBUTION =
  "Measured object-height candidates derived from U.S. Geological Survey 3DEP VA_Central_D24 lidar products " +
  "(acquired March-May 2025), including OPR bare-earth DEM and maximum-surface-height raster products. " +
  "Modified by raster alignment, raster differencing, object extraction, quantization, and compression. Not endorsed by USGS.";

export interface GeoOriginInput {
  lat: number;
  lon: number;
}

export interface UtmPoint {
  easting: number;
  northing: number;
}

export interface UtmBounds {
  minEasting: number;
  maxEasting: number;
  minNorthing: number;
  maxNorthing: number;
}

export interface UtmPolygon {
  shell: UtmPoint[];
  holes: UtmPoint[][];
}

export interface LidarTileLayout {
  tile: LidarTileId;
  originX: number;
  originY: number;
}

export const CENTRAL_TILE_LAYOUT: readonly LidarTileLayout[] = [
  { tile: requireLidarTileId("17SQC180110"), originX: 718000, originY: 4212000 },
  { tile: requireLidarTileId("17SQC180120"), originX: 718000, originY: 4213000 },
  { tile: requireLidarTileId("17SQC180130"), originX: 718000, originY: 4214000 },
  { tile: requireLidarTileId("17SQC190110"), originX: 719000, originY: 4212000 },
  { tile: requireLidarTileId("17SQC190120"), originX: 719000, originY: 4213000 },
  { tile: requireLidarTileId("17SQC190130"), originX: 719000, originY: 4214000 },
  { tile: requireLidarTileId("17SQC200110"), originX: 720000, originY: 4212000 },
  { tile: requireLidarTileId("17SQC200120"), originX: 720000, originY: 4213000 },
  { tile: requireLidarTileId("17SQC200130"), originX: 720000, originY: 4214000 },
];

export function layoutForTiles(tiles: readonly LidarTileId[]): LidarTileLayout[] {
  const byId = new Map(CENTRAL_TILE_LAYOUT.map((layout) => [layout.tile as string, layout]));
  return [...tiles].sort(compareLidarTileIds).map((tile) => {
    const layout = byId.get(tile as string);
    if (!layout) throw new Error(`tile ${tile} is outside the supported central VA_Central_D24 layout`);
    return layout;
  });
}

export function wgs84ToUtm17n(latDegrees: number, lonDegrees: number): UtmPoint {
  const a = 6378137;
  const f = 1 / 298.257222101;
  const e2 = f * (2 - f);
  const ep2 = e2 / (1 - e2);
  const k0 = 0.9996;
  const lat = (latDegrees * Math.PI) / 180;
  const lon = (lonDegrees * Math.PI) / 180;
  const lon0 = (-81 * Math.PI) / 180;
  const sin = Math.sin(lat);
  const cos = Math.cos(lat);
  const tan = Math.tan(lat);
  const n = a / Math.sqrt(1 - e2 * sin * sin);
  const t = tan * tan;
  const c = ep2 * cos * cos;
  const aa = cos * (lon - lon0);
  const m =
    a *
    ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * lat -
      ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * lat) +
      ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * lat) -
      ((35 * e2 ** 3) / 3072) * Math.sin(6 * lat));
  const easting =
    500000 +
    k0 * n * (aa + ((1 - t + c) * aa ** 3) / 6 + ((5 - 18 * t + t * t + 72 * c - 58 * ep2) * aa ** 5) / 120);
  const northing =
    k0 *
    (m +
      n *
        tan *
        (aa ** 2 / 2 + ((5 - t + 9 * c + 4 * c * c) * aa ** 4) / 24 + ((61 - 58 * t + t * t + 600 * c - 330 * ep2) * aa ** 6) / 720));
  return { easting, northing };
}

export function utm17nToWgs84(point: UtmPoint): GeoOriginInput {
  const a = 6378137;
  const f = 1 / 298.257222101;
  const e2 = f * (2 - f);
  const ep2 = e2 / (1 - e2);
  const k0 = 0.9996;
  const lon0 = (-81 * Math.PI) / 180;
  const m = point.northing / k0;
  const mu = m / (a * (1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256));
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) +
    ((21 * e1 ** 2) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu) +
    ((151 * e1 ** 3) / 96) * Math.sin(6 * mu) +
    ((1097 * e1 ** 4) / 512) * Math.sin(8 * mu);
  const sin1 = Math.sin(phi1);
  const cos1 = Math.cos(phi1);
  const tan1 = Math.tan(phi1);
  const n1 = a / Math.sqrt(1 - e2 * sin1 * sin1);
  const r1 = (a * (1 - e2)) / (1 - e2 * sin1 * sin1) ** 1.5;
  const t1 = tan1 * tan1;
  const c1 = ep2 * cos1 * cos1;
  const d = (point.easting - 500000) / (n1 * k0);
  const lat =
    phi1 -
    ((n1 * tan1) / r1) *
      (d ** 2 / 2 -
        ((5 + 3 * t1 + 10 * c1 - 4 * c1 * c1 - 9 * ep2) * d ** 4) / 24 +
        ((61 + 90 * t1 + 298 * c1 + 45 * t1 * t1 - 252 * ep2 - 3 * c1 * c1) * d ** 6) / 720);
  const lon =
    lon0 +
    (d - ((1 + 2 * t1 + c1) * d ** 3) / 6 + ((5 - 2 * c1 + 28 * t1 - 3 * c1 * c1 + 8 * ep2 + 24 * t1 * t1) * d ** 5) / 120) /
      cos1;
  return { lat: (lat * 180) / Math.PI, lon: (lon * 180) / Math.PI };
}

export function localPointToUtm(point: Vec2, origin: GeoOriginInput): UtmPoint {
  const geo = unprojectPoint(point[0], point[1], origin);
  return wgs84ToUtm17n(geo.lat, geo.lon);
}

export function utmToLocalPoint(point: UtmPoint, origin: GeoOriginInput): Vec2 {
  const geo = utm17nToWgs84(point);
  return projectPoint(geo.lat, geo.lon, origin);
}

export function localPolygonToUtm(shell: readonly Vec2[], holes: readonly (readonly Vec2[])[], origin: GeoOriginInput): UtmPolygon {
  return {
    shell: shell.map((point) => localPointToUtm(point, origin)),
    holes: holes.map((hole) => hole.map((point) => localPointToUtm(point, origin))),
  };
}

function isValidRasterValue(value: number, nodata: number | null): boolean {
  return Number.isFinite(value) && (nodata === null || value !== nodata);
}

export interface NdsmTileDiagnostics {
  validCellCount: number;
  invalidCellCount: number;
  negativeCellCount: number;
  minHeightAboveGround: number;
  maxHeightAboveGround: number;
  medianHeightAboveGround: number;
}

export interface NdsmTileResult {
  grid: RasterGrid;
  diagnostics: NdsmTileDiagnostics;
}

export function quantileSorted(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) throw new Error("cannot compute a quantile of an empty sample");
  if (!(q >= 0 && q <= 1)) throw new Error(`quantile ${q} is outside 0..1`);
  const position = (sorted.length - 1) * q;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const lowerValue = sorted[lower];
  const upperValue = sorted[upper];
  if (lowerValue === undefined || upperValue === undefined) throw new Error("quantile index outside sample");
  if (lower === upper) return lowerValue;
  return lowerValue + (upperValue - lowerValue) * (position - lower);
}

export function createNdsmTile(dtm: RasterGrid, mshr: RasterGrid, label: string): NdsmTileResult {
  if (dtm.width !== mshr.width * 2 || dtm.height !== mshr.height * 2) {
    throw new Error(`${label}: DTM dimensions ${dtm.width} × ${dtm.height} are not exactly twice MSHR ${mshr.width} × ${mshr.height}`);
  }
  const tolerance = 1e-6;
  if (Math.abs(dtm.originX - mshr.originX) > tolerance || Math.abs(dtm.originY - mshr.originY) > tolerance) {
    throw new Error(`${label}: DTM and MSHR tiepoints do not align`);
  }
  if (Math.abs(dtm.pixelWidth * 2 - mshr.pixelWidth) > tolerance || Math.abs(dtm.pixelHeight * 2 - mshr.pixelHeight) > tolerance) {
    throw new Error(`${label}: DTM resolution is not exactly half the MSHR resolution`);
  }

  const data = new Float32Array(mshr.width * mshr.height);
  const differences: number[] = [];
  let invalidCellCount = 0;
  let negativeCellCount = 0;
  let minHeightAboveGround = Infinity;
  let maxHeightAboveGround = -Infinity;

  for (let row = 0; row < mshr.height; row += 1) {
    for (let col = 0; col < mshr.width; col += 1) {
      const outIndex = row * mshr.width + col;
      const dtmRow = row * 2;
      const dtmCol = col * 2;
      const ground00 = dtm.data[dtmRow * dtm.width + dtmCol];
      const ground01 = dtm.data[dtmRow * dtm.width + dtmCol + 1];
      const ground10 = dtm.data[(dtmRow + 1) * dtm.width + dtmCol];
      const ground11 = dtm.data[(dtmRow + 1) * dtm.width + dtmCol + 1];
      const surface = mshr.data[outIndex];
      if (
        surface === undefined ||
        !isValidRasterValue(surface, mshr.nodata) ||
        ground00 === undefined ||
        !isValidRasterValue(ground00, dtm.nodata) ||
        ground01 === undefined ||
        !isValidRasterValue(ground01, dtm.nodata) ||
        ground10 === undefined ||
        !isValidRasterValue(ground10, dtm.nodata) ||
        ground11 === undefined ||
        !isValidRasterValue(ground11, dtm.nodata)
      ) {
        data[outIndex] = Number.NaN;
        invalidCellCount += 1;
        continue;
      }
      const ground = (ground00 + ground01 + ground10 + ground11) / 4;
      const difference = surface - ground;
      data[outIndex] = difference;
      differences.push(difference);
      if (difference < 0) negativeCellCount += 1;
      minHeightAboveGround = Math.min(minHeightAboveGround, difference);
      maxHeightAboveGround = Math.max(maxHeightAboveGround, difference);
    }
  }

  differences.sort((a, b) => a - b);
  const validCellCount = differences.length;
  return {
    grid: createRasterGrid({
      width: mshr.width,
      height: mshr.height,
      originX: mshr.originX,
      originY: mshr.originY,
      pixelWidth: mshr.pixelWidth,
      pixelHeight: mshr.pixelHeight,
      nodata: null,
      data,
    }),
    diagnostics: {
      validCellCount,
      invalidCellCount,
      negativeCellCount,
      minHeightAboveGround: validCellCount === 0 ? Number.NaN : minHeightAboveGround,
      maxHeightAboveGround: validCellCount === 0 ? Number.NaN : maxHeightAboveGround,
      medianHeightAboveGround: validCellCount === 0 ? Number.NaN : quantileSorted(differences, 0.5),
    },
  };
}

export interface NdsmMosaicPlacement {
  tile: LidarTileId;
  colOffset: number;
  rowOffset: number;
  width: number;
  height: number;
}

export interface NdsmMosaicResult {
  grid: RasterGrid;
  placements: NdsmMosaicPlacement[];
  overlappingCellCount: number;
  unoccupiedCellCount: number;
}

export function buildNdsmMosaic(tiles: readonly { tile: LidarTileId; result: NdsmTileResult }[]): NdsmMosaicResult {
  if (tiles.length === 0) throw new Error("at least one nDSM tile is required");
  const sorted = [...tiles].sort((a, b) => compareLidarTileIds(a.tile, b.tile));
  const first = sorted[0];
  if (!first) throw new Error("at least one nDSM tile is required");
  const pixelWidth = first.result.grid.pixelWidth;
  const pixelHeight = first.result.grid.pixelHeight;
  for (const tile of sorted) {
    if (Math.abs(tile.result.grid.pixelWidth - pixelWidth) > 1e-9 || Math.abs(tile.result.grid.pixelHeight - pixelHeight) > 1e-9) {
      throw new Error(`tile ${tile.tile} has a different nDSM pixel size`);
    }
  }

  const minX = Math.min(...sorted.map((tile) => tile.result.grid.originX));
  const maxY = Math.max(...sorted.map((tile) => tile.result.grid.originY));
  const maxX = Math.max(...sorted.map((tile) => tile.result.grid.originX + tile.result.grid.width * pixelWidth));
  const minY = Math.min(...sorted.map((tile) => tile.result.grid.originY - tile.result.grid.height * pixelHeight));
  const width = Math.round((maxX - minX) / pixelWidth);
  const height = Math.round((maxY - minY) / pixelHeight);
  const data = new Float32Array(width * height);
  data.fill(Number.NaN);
  const grid = createRasterGrid({
    width,
    height,
    originX: minX,
    originY: maxY,
    pixelWidth,
    pixelHeight,
    nodata: null,
    data,
  });

  const occupied = new Uint8Array(width * height);
  const placements: NdsmMosaicPlacement[] = [];
  let overlappingCellCount = 0;
  for (const tile of sorted) {
    const source = tile.result.grid;
    const colOffset = Math.round((source.originX - minX) / pixelWidth);
    const rowOffset = Math.round((maxY - source.originY) / pixelHeight);
    if (
      Math.abs(minX + colOffset * pixelWidth - source.originX) > 1e-6 ||
      Math.abs(maxY - rowOffset * pixelHeight - source.originY) > 1e-6
    ) {
      throw new Error(`tile ${tile.tile} does not align exactly to the mosaic grid`);
    }
    placements.push({ tile: tile.tile, colOffset, rowOffset, width: source.width, height: source.height });
    for (let row = 0; row < source.height; row += 1) {
      for (let col = 0; col < source.width; col += 1) {
        const targetRow = rowOffset + row;
        const targetCol = colOffset + col;
        if (targetRow < 0 || targetRow >= height || targetCol < 0 || targetCol >= width) {
          throw new Error(`tile ${tile.tile} extends outside the planned mosaic`);
        }
        const targetIndex = targetRow * width + targetCol;
        if (occupied[targetIndex]) overlappingCellCount += 1;
        occupied[targetIndex] = 1;
        const value = source.data[row * source.width + col];
        data[targetIndex] = value ?? Number.NaN;
      }
    }
  }
  const unoccupiedCellCount = occupied.reduce((count, value) => count + (value === 0 ? 1 : 0), 0);
  return { grid, placements, overlappingCellCount, unoccupiedCellCount };
}

export function pointInUtmRing(point: UtmPoint, ring: readonly UtmPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i];
    const b = ring[j];
    if (!a || !b) continue;
    if (
      a.northing > point.northing !== b.northing > point.northing &&
      point.easting < ((b.easting - a.easting) * (point.northing - a.northing)) / (b.northing - a.northing) + a.easting
    ) {
      inside = !inside;
    }
  }
  return inside;
}

function distanceToSegment(point: UtmPoint, a: UtmPoint, b: UtmPoint): number {
  const dx = b.easting - a.easting;
  const dy = b.northing - a.northing;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(point.easting - a.easting, point.northing - a.northing);
  const t = Math.max(0, Math.min(1, ((point.easting - a.easting) * dx + (point.northing - a.northing) * dy) / lengthSquared));
  const x = a.easting + t * dx;
  const y = a.northing + t * dy;
  return Math.hypot(point.easting - x, point.northing - y);
}

export function distanceToUtmRing(point: UtmPoint, ring: readonly UtmPoint[]): number {
  let distance = Infinity;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (!a || !b) continue;
    distance = Math.min(distance, distanceToSegment(point, a, b));
  }
  return distance;
}

export function pointInUtmPolygon(point: UtmPoint, polygon: UtmPolygon): boolean {
  if (!pointInUtmRing(point, polygon.shell)) return false;
  return !polygon.holes.some((hole) => pointInUtmRing(point, hole));
}

export function utmRingBounds(ring: readonly UtmPoint[]): UtmBounds {
  return {
    minEasting: Math.min(...ring.map((point) => point.easting)),
    maxEasting: Math.max(...ring.map((point) => point.easting)),
    minNorthing: Math.min(...ring.map((point) => point.northing)),
    maxNorthing: Math.max(...ring.map((point) => point.northing)),
  };
}

function expandBounds(bounds: UtmBounds, amount: number): UtmBounds {
  return {
    minEasting: bounds.minEasting - amount,
    maxEasting: bounds.maxEasting + amount,
    minNorthing: bounds.minNorthing - amount,
    maxNorthing: bounds.maxNorthing + amount,
  };
}

function gridBounds(grid: RasterGrid): UtmBounds {
  return {
    minEasting: grid.originX,
    maxEasting: grid.originX + grid.width * grid.pixelWidth,
    minNorthing: grid.originY - grid.height * grid.pixelHeight,
    maxNorthing: grid.originY,
  };
}

function intersects(a: UtmBounds, b: UtmBounds): boolean {
  return a.minEasting < b.maxEasting && a.maxEasting > b.minEasting && a.minNorthing < b.maxNorthing && a.maxNorthing > b.minNorthing;
}

export interface PolygonNdsmSample {
  candidateCellCount: number;
  validCellCount: number;
  invalidCellCount: number;
  negativeCellCount: number;
  heights: number[];
}

export function samplePolygonNdsm(grid: RasterGrid, polygon: UtmPolygon, erosionMeters: number): PolygonNdsmSample {
  const bounds = expandBounds(utmRingBounds(polygon.shell), Math.max(0, erosionMeters) + grid.pixelWidth);
  const colStart = Math.max(0, Math.floor((bounds.minEasting - grid.originX) / grid.pixelWidth));
  const colEnd = Math.min(grid.width - 1, Math.ceil((bounds.maxEasting - grid.originX) / grid.pixelWidth));
  const rowStart = Math.max(0, Math.floor((grid.originY - bounds.maxNorthing) / grid.pixelHeight));
  const rowEnd = Math.min(grid.height - 1, Math.ceil((grid.originY - bounds.minNorthing) / grid.pixelHeight));
  const heights: number[] = [];
  let candidateCellCount = 0;
  let invalidCellCount = 0;
  let negativeCellCount = 0;

  for (let row = rowStart; row <= rowEnd; row += 1) {
    const y = rasterYAt(grid, row);
    for (let col = colStart; col <= colEnd; col += 1) {
      const point = { easting: rasterXAt(grid, col), northing: y };
      if (!pointInUtmPolygon(point, polygon)) continue;
      if (erosionMeters > 0) {
        if (distanceToUtmRing(point, polygon.shell) < erosionMeters) continue;
        if (polygon.holes.some((hole) => distanceToUtmRing(point, hole) < erosionMeters)) continue;
      }
      candidateCellCount += 1;
      const value = grid.data[row * grid.width + col];
      if (value === undefined || !Number.isFinite(value)) {
        invalidCellCount += 1;
        continue;
      }
      if (value < 0) negativeCellCount += 1;
      heights.push(value);
    }
  }

  return {
    candidateCellCount,
    validCellCount: heights.length,
    invalidCellCount,
    negativeCellCount,
    heights,
  };
}

export interface MeasurementQuantiles {
  q10: number;
  q50: number;
  q80: number;
  q90: number;
  q95: number;
  q98: number;
  max: number;
}

export interface EstimatedBuildingHeights {
  eaveMeters: number;
  roofMeters: number;
  peakMeters: number;
}

export type BuildingConfidenceClass = "high" | "medium" | "low" | "complex" | "insufficient-data";

export type BuildingHeightRecommendation =
  | { kind: "use-measured"; heightMeters: number }
  | { kind: "merge-cautiously"; measuredHeightMeters: number }
  | { kind: "retain-existing"; reason: "low-confidence" | "complex-footprint" | "insufficient-data" | "out-of-coverage" };

interface BuildingRecordCommon {
  id: string;
  name?: string;
  landmarkId?: string;
  kind: string;
  roof: string;
  packedHeightMeters: number;
  levels?: number;
  footprintAreaM2: number;
  confidence: number;
  confidenceClass: BuildingConfidenceClass;
  flags: string[];
  recommendation: BuildingHeightRecommendation;
}

export interface MeasuredBuildingRecord extends BuildingRecordCommon {
  status: "measured";
  sampleCount: number;
  candidateCellCount: number;
  invalidCellCount: number;
  validFraction: number;
  negativeFraction: number;
  erosionAppliedMeters: number;
  quantiles: MeasurementQuantiles;
  estimatedHeights: EstimatedBuildingHeights;
}

export interface FallbackBuildingRecord extends BuildingRecordCommon {
  status: "insufficient-data" | "out-of-coverage";
  sampleCount: number;
  candidateCellCount: number;
  invalidCellCount: number;
  validFraction: number;
  negativeFraction: number;
  reason: "too-few-samples" | "outside-raster-coverage";
}

export type BuildingMeasurementRecord = MeasuredBuildingRecord | FallbackBuildingRecord;

export interface LocalBuildingInput {
  id: string;
  footprint: readonly Vec2[];
  holes?: readonly (readonly Vec2[])[];
  height: number;
  levels?: number;
  kind: string;
  roof: string;
  landmarkId?: string;
  name?: string;
}

function roundTo(value: number, places: number): number {
  const scale = 10 ** places;
  const rounded = Math.round(value * scale) / scale;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function measurementQuantiles(heights: readonly number[]): MeasurementQuantiles {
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

function estimatedHeights(heights: readonly number[]): EstimatedBuildingHeights {
  const clamped = heights.map((height) => Math.max(0, height)).sort((a, b) => a - b);
  return {
    eaveMeters: roundTo(quantileSorted(clamped, 0.2), 2),
    roofMeters: roundTo(quantileSorted(clamped, 0.8), 2),
    peakMeters: roundTo(quantileSorted(clamped, 0.98), 2),
  };
}

function appendFlag(flags: Set<string>, condition: boolean, flag: string): void {
  if (condition) flags.add(flag);
}

function scoreBuildingMeasurement(input: {
  area: number;
  sample: PolygonNdsmSample;
  quantiles: MeasurementQuantiles;
  erosionFallback: boolean;
  tileBoundary: boolean;
  holeCount: number;
}): { confidence: number; confidenceClass: Exclude<BuildingConfidenceClass, "insufficient-data">; flags: string[] } {
  const validFraction = input.sample.candidateCellCount === 0 ? 0 : input.sample.validCellCount / input.sample.candidateCellCount;
  const negativeFraction = input.sample.validCellCount === 0 ? 0 : input.sample.negativeCellCount / input.sample.validCellCount;
  const dispersion = input.quantiles.q98 - input.quantiles.q50;
  const roofplateSpread = input.quantiles.q90 - input.quantiles.q50;
  const flags = new Set<string>();
  appendFlag(flags, input.sample.validCellCount < 30, "low-sample-count");
  appendFlag(flags, validFraction < 0.7, "low-valid-fraction");
  appendFlag(flags, negativeFraction >= 0.02, "negative-height-artifacts");
  appendFlag(flags, input.area < 80, "small-footprint");
  appendFlag(flags, input.area > 2000, "large-or-merged-footprint");
  appendFlag(flags, dispersion > 12 || roofplateSpread > 8, "high-height-dispersion");
  appendFlag(flags, input.erosionFallback, "erosion-fallback");
  appendFlag(flags, input.tileBoundary, "tile-or-mosaic-boundary");
  appendFlag(flags, input.holeCount > 0, "holes-or-courtyard");
  appendFlag(flags, input.quantiles.q98 > 80 || input.quantiles.q80 < 2, "implausible-height-range");

  let confidence = 100;
  if (input.sample.validCellCount < 30) confidence -= 25;
  if (validFraction < 0.7) confidence -= Math.min(35, Math.round((0.7 - validFraction) * 70));
  if (negativeFraction >= 0.02) confidence -= Math.min(20, Math.round(negativeFraction * 300));
  if (input.area < 80) confidence -= 15;
  if (input.area > 2000) confidence -= 25;
  if (dispersion > 12 || roofplateSpread > 8) confidence -= Math.min(25, Math.round(Math.max(dispersion - 12, roofplateSpread - 8, 0) * 2) + 10);
  if (input.erosionFallback) confidence -= 10;
  if (input.tileBoundary) confidence -= 20;
  if (input.holeCount > 0) confidence -= 5;
  if (flags.has("implausible-height-range")) confidence -= 30;
  confidence = Math.max(0, Math.min(100, Math.round(confidence)));

  const complex = input.area > 2000 || dispersion > 14;
  const confidenceClass = complex ? "complex" : confidence >= 75 ? "high" : confidence >= 45 ? "medium" : "low";
  return { confidence, confidenceClass, flags: [...flags].sort() };
}

function buildingRecommendation(
  confidenceClass: Exclude<BuildingConfidenceClass, "insufficient-data">,
  roofMeters: number,
): BuildingHeightRecommendation {
  if (confidenceClass === "high") return { kind: "use-measured", heightMeters: roofMeters };
  if (confidenceClass === "medium") return { kind: "merge-cautiously", measuredHeightMeters: roofMeters };
  if (confidenceClass === "complex") return { kind: "retain-existing", reason: "complex-footprint" };
  return { kind: "retain-existing", reason: "low-confidence" };
}

function commonBuildingFields(building: LocalBuildingInput): Omit<BuildingRecordCommon, "confidence" | "confidenceClass" | "flags" | "recommendation"> {
  return {
    id: building.id,
    ...(building.name ? { name: building.name } : {}),
    ...(building.landmarkId ? { landmarkId: building.landmarkId } : {}),
    kind: building.kind,
    roof: building.roof,
    packedHeightMeters: roundTo(building.height, 3),
    ...(building.levels !== undefined ? { levels: building.levels } : {}),
    footprintAreaM2: roundTo(
      Math.max(
        0,
        Math.abs(signedRingArea([...building.footprint])) -
          (building.holes ?? []).reduce((sum, hole) => sum + Math.abs(signedRingArea([...hole])), 0),
      ),
      2,
    ),
  };
}

export function extractBuildingMeasurement(
  grid: RasterGrid,
  building: LocalBuildingInput,
  origin: GeoOriginInput,
  erosionMeters = 0.8,
): BuildingMeasurementRecord {
  const polygon = localPolygonToUtm(building.footprint, building.holes ?? [], origin);
  const polygonBounds = utmRingBounds(polygon.shell);
  const common = commonBuildingFields(building);
  if (!intersects(polygonBounds, gridBounds(grid))) {
    return {
      ...common,
      status: "out-of-coverage",
      sampleCount: 0,
      candidateCellCount: 0,
      invalidCellCount: 0,
      validFraction: 0,
      negativeFraction: 0,
      confidence: 0,
      confidenceClass: "insufficient-data",
      flags: ["outside-raster-coverage"],
      reason: "outside-raster-coverage",
      recommendation: { kind: "retain-existing", reason: "out-of-coverage" },
    };
  }

  const eroded = samplePolygonNdsm(grid, polygon, erosionMeters);
  const useEroded = eroded.candidateCellCount >= 8;
  const sample = useEroded ? eroded : samplePolygonNdsm(grid, polygon, 0);
  const validFraction = sample.candidateCellCount === 0 ? 0 : sample.validCellCount / sample.candidateCellCount;
  const negativeFraction = sample.validCellCount === 0 ? 0 : sample.negativeCellCount / sample.validCellCount;
  const sampleStats = {
    sampleCount: sample.validCellCount,
    candidateCellCount: sample.candidateCellCount,
    invalidCellCount: sample.invalidCellCount,
    validFraction: roundTo(validFraction, 4),
    negativeFraction: roundTo(negativeFraction, 4),
  };

  if (sample.validCellCount < 10 || validFraction < 0.2) {
    return {
      ...common,
      status: "insufficient-data",
      ...sampleStats,
      confidence: 0,
      confidenceClass: "insufficient-data",
      flags: ["insufficient-valid-samples"],
      reason: "too-few-samples",
      recommendation: { kind: "retain-existing", reason: "insufficient-data" },
    };
  }

  const quantiles = measurementQuantiles(sample.heights);
  const heights = estimatedHeights(sample.heights);
  const bounds = gridBounds(grid);
  const tileBoundary =
    polygonBounds.minEasting - bounds.minEasting < 1 ||
    bounds.maxEasting - polygonBounds.maxEasting < 1 ||
    polygonBounds.minNorthing - bounds.minNorthing < 1 ||
    bounds.maxNorthing - polygonBounds.maxNorthing < 1;
  const scored = scoreBuildingMeasurement({
    area: common.footprintAreaM2,
    sample,
    quantiles,
    erosionFallback: !useEroded,
    tileBoundary,
    holeCount: polygon.holes.length,
  });
  return {
    ...common,
    status: "measured",
    ...sampleStats,
    erosionAppliedMeters: useEroded ? erosionMeters : 0,
    quantiles,
    estimatedHeights: heights,
    confidence: scored.confidence,
    confidenceClass: scored.confidenceClass,
    flags: scored.flags,
    recommendation: buildingRecommendation(scored.confidenceClass, heights.roofMeters),
  };
}

export function extractBuildingMeasurements(
  grid: RasterGrid,
  buildings: readonly LocalBuildingInput[],
  origin: GeoOriginInput,
  erosionMeters = 0.8,
): BuildingMeasurementRecord[] {
  return buildings
    .map((building) => extractBuildingMeasurement(grid, building, origin, erosionMeters))
    .sort((a, b) => a.id.localeCompare(b.id));
}

export interface BuildingMaskResult {
  mask: Uint8Array;
  rasterizedPolygonCount: number;
}

export function createBuildingMask(grid: RasterGrid, polygons: readonly UtmPolygon[], bufferMeters: number): BuildingMaskResult {
  const mask = new Uint8Array(grid.width * grid.height);
  let rasterizedPolygonCount = 0;
  const boundsGrid = gridBounds(grid);
  for (const polygon of polygons) {
    const shellBounds = utmRingBounds(polygon.shell);
    if (!intersects(expandBounds(shellBounds, bufferMeters), boundsGrid)) continue;
    rasterizedPolygonCount += 1;
    const bounds = expandBounds(shellBounds, bufferMeters + grid.pixelWidth);
    const colStart = Math.max(0, Math.floor((bounds.minEasting - grid.originX) / grid.pixelWidth));
    const colEnd = Math.min(grid.width - 1, Math.ceil((bounds.maxEasting - grid.originX) / grid.pixelWidth));
    const rowStart = Math.max(0, Math.floor((grid.originY - bounds.maxNorthing) / grid.pixelHeight));
    const rowEnd = Math.min(grid.height - 1, Math.ceil((grid.originY - bounds.minNorthing) / grid.pixelHeight));
    for (let row = rowStart; row <= rowEnd; row += 1) {
      const y = rasterYAt(grid, row);
      for (let col = colStart; col <= colEnd; col += 1) {
        const point = { easting: rasterXAt(grid, col), northing: y };
        const insideShell = pointInUtmRing(point, polygon.shell);
        const insideHole = polygon.holes.some((hole) => pointInUtmRing(point, hole));
        const insideFootprint = insideShell && !insideHole;
        const nearBoundary =
          distanceToUtmRing(point, polygon.shell) <= bufferMeters ||
          polygon.holes.some((hole) => distanceToUtmRing(point, hole) <= bufferMeters);
        if (insideFootprint || nearBoundary) mask[row * grid.width + col] = 1;
      }
    }
  }
  return { mask, rasterizedPolygonCount };
}

export type TreeConfidenceClass = "high" | "medium" | "low";

export interface TreeCanopyCandidate {
  id: string;
  positionUtm: { easting: number; northing: number };
  positionLocal: [number, number];
  heightMeters: number;
  smoothedHeightMeters: number;
  crownRadiusMeters: number;
  crownAreaM2: number;
  confidence: number;
  confidenceClass: TreeConfidenceClass;
  flags: string[];
  source: "unclassified-canopy-maximum";
  matchedOsm?: { id: string; distanceMeters: number };
}

export interface TreeExtractionOptions {
  window: UtmBounds;
  minHeightMeters?: number;
  minSpacingMeters?: number;
  maxCrownRadiusMeters?: number;
}

interface SeedCandidate {
  row: number;
  col: number;
  globalRow: number;
  globalCol: number;
  smoothedHeight: number;
  measuredHeight: number;
}

function finiteNonnegative(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  return Math.max(0, value);
}

const CANOPY_SMOOTH_KERNEL = (() => {
  const weights: number[][] = [];
  for (let dy = -2; dy <= 2; dy += 1) {
    const row: number[] = [];
    for (let dx = -2; dx <= 2; dx += 1) row.push(Math.exp(-(dx * dx + dy * dy) / 2));
    weights.push(row);
  }
  return weights;
})();

function smoothWindow(grid: RasterGrid, rowStart: number, colStart: number, height: number, width: number): Float32Array {
  const smoothed = new Float32Array(width * height);
  smoothed.fill(Number.NaN);
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      let weightedSum = 0;
      let weightTotal = 0;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          const sourceRow = rowStart + row + dy;
          const sourceCol = colStart + col + dx;
          if (sourceRow < 0 || sourceRow >= grid.height || sourceCol < 0 || sourceCol >= grid.width) continue;
          const value = finiteNonnegative(grid.data[sourceRow * grid.width + sourceCol]);
          if (value === undefined) continue;
          const weight = CANOPY_SMOOTH_KERNEL[dy + 2]?.[dx + 2] ?? 0;
          weightedSum += value * weight;
          weightTotal += weight;
        }
      }
      if (weightTotal > 0) smoothed[row * width + col] = weightedSum / weightTotal;
    }
  }
  return smoothed;
}

function estimateCrown(
  grid: RasterGrid,
  mask: Uint8Array,
  smoothed: Float32Array,
  windowRowStart: number,
  windowColStart: number,
  windowHeight: number,
  windowWidth: number,
  seed: SeedCandidate,
  maxRadiusMeters: number,
): { crownAreaM2: number; crownRadiusMeters: number; edgeTruncated: boolean; aspectRatio: number; compactness: number; nodataInCrown: boolean } {
  const threshold = Math.max(2.5, seed.smoothedHeight * 0.45);
  const visited = new Set<number>();
  const queue: Array<[number, number]> = [[seed.row, seed.col]];
  visited.add(seed.row * windowWidth + seed.col);
  let count = 0;
  let minRow = seed.row;
  let maxRow = seed.row;
  let minCol = seed.col;
  let maxCol = seed.col;
  let maxDistance = 0;
  let edgeTruncated = false;
  let nodataInCrown = false;

  while (queue.length > 0) {
    const next = queue.pop();
    if (!next) break;
    const [row, col] = next;
    const value = smoothed[row * windowWidth + col];
    if (value === undefined || !Number.isFinite(value) || value < threshold) continue;
    const globalRow = windowRowStart + row;
    const globalCol = windowColStart + col;
    if (mask[globalRow * grid.width + globalCol]) continue;
    count += 1;
    minRow = Math.min(minRow, row);
    maxRow = Math.max(maxRow, row);
    minCol = Math.min(minCol, col);
    maxCol = Math.max(maxCol, col);
    const distance = Math.hypot(row - seed.row, col - seed.col) * grid.pixelWidth;
    maxDistance = Math.max(maxDistance, distance);
    if (distance >= maxRadiusMeters - grid.pixelWidth * 0.51) edgeTruncated = true;
    const raw = grid.data[globalRow * grid.width + globalCol];
    if (raw === undefined || !Number.isFinite(raw)) nodataInCrown = true;

    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dy === 0) continue;
        const nextRow = row + dy;
        const nextCol = col + dx;
        if (nextRow < 0 || nextRow >= windowHeight || nextCol < 0 || nextCol >= windowWidth) continue;
        if (Math.hypot(nextRow - seed.row, nextCol - seed.col) * grid.pixelWidth > maxRadiusMeters) continue;
        const key = nextRow * windowWidth + nextCol;
        if (visited.has(key)) continue;
        const nextValue = smoothed[key];
        if (nextValue === undefined || !Number.isFinite(nextValue) || nextValue < threshold) continue;
        visited.add(key);
        queue.push([nextRow, nextCol]);
      }
    }
  }

  const rowSpan = Math.max(1, maxRow - minRow + 1);
  const colSpan = Math.max(1, maxCol - minCol + 1);
  const aspectRatio = Math.max(rowSpan, colSpan) / Math.min(rowSpan, colSpan);
  const crownRadiusMeters = Math.sqrt(count / Math.PI) * grid.pixelWidth;
  const compactRadius = Math.max(crownRadiusMeters, maxDistance, grid.pixelWidth);
  const compactness = count / (Math.PI * (compactRadius / grid.pixelWidth) ** 2);
  return {
    crownAreaM2: count * grid.pixelWidth * grid.pixelHeight,
    crownRadiusMeters,
    edgeTruncated,
    aspectRatio,
    compactness,
    nodataInCrown,
  };
}

function nearMaskedCell(grid: RasterGrid, mask: Uint8Array, row: number, col: number, radiusCells: number): boolean {
  for (let dy = -radiusCells; dy <= radiusCells; dy += 1) {
    for (let dx = -radiusCells; dx <= radiusCells; dx += 1) {
      const nextRow = row + dy;
      const nextCol = col + dx;
      if (nextRow < 0 || nextRow >= grid.height || nextCol < 0 || nextCol >= grid.width) continue;
      if (mask[nextRow * grid.width + nextCol]) return true;
    }
  }
  return false;
}

export function extractTreeCanopyCandidates(
  grid: RasterGrid,
  buildingMask: Uint8Array,
  origin: GeoOriginInput,
  options: TreeExtractionOptions,
): TreeCanopyCandidate[] {
  if (buildingMask.length !== grid.width * grid.height) throw new Error("building mask dimensions do not match the nDSM grid");
  const minHeight = options.minHeightMeters ?? 7;
  const minSpacing = options.minSpacingMeters ?? 5;
  const maxCrownRadius = options.maxCrownRadiusMeters ?? 12;
  const colStart = Math.max(0, Math.floor((options.window.minEasting - grid.originX) / grid.pixelWidth));
  const colEnd = Math.min(grid.width - 1, Math.ceil((options.window.maxEasting - grid.originX) / grid.pixelWidth));
  const rowStart = Math.max(0, Math.floor((grid.originY - options.window.maxNorthing) / grid.pixelHeight));
  const rowEnd = Math.min(grid.height - 1, Math.ceil((grid.originY - options.window.minNorthing) / grid.pixelHeight));
  if (colEnd <= colStart || rowEnd <= rowStart) return [];
  const width = colEnd - colStart + 1;
  const height = rowEnd - rowStart + 1;
  const smoothed = smoothWindow(grid, rowStart, colStart, height, width);
  const maxima: SeedCandidate[] = [];

  for (let row = 1; row < height - 1; row += 1) {
    for (let col = 1; col < width - 1; col += 1) {
      const globalRow = rowStart + row;
      const globalCol = colStart + col;
      if (buildingMask[globalRow * grid.width + globalCol]) continue;
      const value = smoothed[row * width + col];
      if (value === undefined || !Number.isFinite(value) || value < minHeight) continue;
      let isMaximum = true;
      for (let dy = -1; dy <= 1 && isMaximum; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const neighbor = smoothed[(row + dy) * width + col + dx];
          if (neighbor !== undefined && Number.isFinite(neighbor) && neighbor >= value) {
            isMaximum = false;
            break;
          }
        }
      }
      if (!isMaximum) continue;
      const raw = finiteNonnegative(grid.data[globalRow * grid.width + globalCol]);
      maxima.push({
        row,
        col,
        globalRow,
        globalCol,
        smoothedHeight: value,
        measuredHeight: raw ?? value,
      });
    }
  }

  maxima.sort((a, b) => b.smoothedHeight - a.smoothedHeight || a.globalRow - b.globalRow || a.globalCol - b.globalCol);
  const selected: SeedCandidate[] = [];
  for (const candidate of maxima) {
    const tooClose = selected.some(
      (other) => Math.hypot((other.globalRow - candidate.globalRow) * grid.pixelHeight, (other.globalCol - candidate.globalCol) * grid.pixelWidth) < minSpacing,
    );
    if (!tooClose) selected.push(candidate);
  }

  const candidates = selected.map((seed, index) => {
    const crown = estimateCrown(grid, buildingMask, smoothed, rowStart, colStart, height, width, seed, maxCrownRadius);
    const easting = rasterXAt(grid, seed.globalCol);
    const northing = rasterYAt(grid, seed.globalRow);
    const local = utmToLocalPoint({ easting, northing }, origin);
    const nearest = selected.reduce((distance, other, otherIndex) => {
      if (otherIndex === index) return distance;
      return Math.min(
        distance,
        Math.hypot((other.globalRow - seed.globalRow) * grid.pixelHeight, (other.globalCol - seed.globalCol) * grid.pixelWidth),
      );
    }, Infinity);
    const flags = new Set<string>();
    appendFlag(flags, crown.edgeTruncated, "merged-or-truncated-crown");
    appendFlag(flags, crown.crownRadiusMeters > 10, "large-crown-radius");
    appendFlag(flags, crown.aspectRatio > 2.5, "elongated-crown");
    appendFlag(flags, crown.compactness < 0.25, "irregular-crown");
    appendFlag(flags, seed.measuredHeight > 40, "implausibly-tall-candidate");
    appendFlag(flags, seed.measuredHeight < 9, "small-or-occluded-candidate");
    appendFlag(flags, crown.nodataInCrown, "nodata-in-crown");
    appendFlag(flags, nearest < minSpacing * 1.4, "close-neighboring-maximum");
    appendFlag(
      flags,
      seed.globalRow < 5 || seed.globalCol < 5 || seed.globalRow >= grid.height - 5 || seed.globalCol >= grid.width - 5,
      "tile-or-window-edge",
    );
    appendFlag(flags, nearMaskedCell(grid, buildingMask, seed.globalRow, seed.globalCol, 2), "near-building-mask");

    let confidence = 100;
    if (seed.measuredHeight < 9) confidence -= 10;
    if (seed.measuredHeight > 40) confidence -= 35;
    if (crown.crownRadiusMeters > 10) confidence -= 15;
    if (crown.edgeTruncated) confidence -= 30;
    if (crown.aspectRatio > 2.5) confidence -= 15;
    if (crown.compactness < 0.25) confidence -= 10;
    if (crown.nodataInCrown) confidence -= 15;
    if (nearest < minSpacing * 1.4) confidence -= 10;
    if (flags.has("tile-or-window-edge")) confidence -= 20;
    if (flags.has("near-building-mask")) confidence -= 20;
    confidence = Math.max(0, Math.min(100, Math.round(confidence)));
    const confidenceClass: TreeConfidenceClass = confidence >= 75 ? "high" : confidence >= 50 ? "medium" : "low";
    return {
      id: `lidar-canopy-e${Math.round(easting * 10)}-n${Math.round(northing * 10)}`,
      positionUtm: { easting: roundTo(easting, 2), northing: roundTo(northing, 2) },
      positionLocal: [roundTo(local[0], 2), roundTo(local[1], 2)] as [number, number],
      heightMeters: roundTo(seed.measuredHeight, 2),
      smoothedHeightMeters: roundTo(seed.smoothedHeight, 2),
      crownRadiusMeters: roundTo(crown.crownRadiusMeters, 2),
      crownAreaM2: roundTo(crown.crownAreaM2, 1),
      confidence,
      confidenceClass,
      flags: [...flags].sort(),
      source: "unclassified-canopy-maximum" as const,
    };
  });

  return candidates.sort((a, b) => a.id.localeCompare(b.id));
}

export interface OsmTreeInput {
  id: string;
  positionUtm: UtmPoint;
}

export function attachOsmTreeMatches(
  candidates: readonly TreeCanopyCandidate[],
  osmTrees: readonly OsmTreeInput[],
  maxDistanceMeters = 8,
): { candidates: TreeCanopyCandidate[]; matchedOsmTreeIds: string[]; meanMatchDistanceMeters: number | null } {
  const pairs: Array<{ candidateId: string; osmId: string; distance: number }> = [];
  for (const candidate of candidates) {
    for (const tree of osmTrees) {
      const distance = Math.hypot(candidate.positionUtm.easting - tree.positionUtm.easting, candidate.positionUtm.northing - tree.positionUtm.northing);
      if (distance <= maxDistanceMeters) pairs.push({ candidateId: candidate.id, osmId: tree.id, distance });
    }
  }
  pairs.sort((a, b) => a.distance - b.distance || a.candidateId.localeCompare(b.candidateId) || a.osmId.localeCompare(b.osmId));
  const usedCandidates = new Set<string>();
  const usedOsm = new Set<string>();
  const matches = new Map<string, { id: string; distanceMeters: number }>();
  for (const pair of pairs) {
    if (usedCandidates.has(pair.candidateId) || usedOsm.has(pair.osmId)) continue;
    usedCandidates.add(pair.candidateId);
    usedOsm.add(pair.osmId);
    matches.set(pair.candidateId, { id: pair.osmId, distanceMeters: roundTo(pair.distance, 2) });
  }
  const matchedDistances = [...matches.values()].map((match) => match.distanceMeters);
  return {
    candidates: candidates.map((candidate) => {
      const match = matches.get(candidate.id);
      return match ? { ...candidate, matchedOsm: match } : { ...candidate };
    }),
    matchedOsmTreeIds: [...usedOsm].sort(),
    meanMatchDistanceMeters:
      matchedDistances.length === 0 ? null : roundTo(matchedDistances.reduce((sum, distance) => sum + distance, 0) / matchedDistances.length, 2),
  };
}

export interface ExtractionValidation {
  buildingCounts: Record<BuildingMeasurementRecord["status"], number>;
  confidenceCounts: Record<BuildingConfidenceClass, number>;
  treeConfidenceCounts: Record<TreeConfidenceClass, number>;
  rotunda: {
    status: "missing" | "not-measured" | "plausible" | "outside-expected-band";
    peakHeightMeters: number | null;
    expectedBandMeters: [number, number];
  };
  mosaic: {
    overlappingCellCount: number;
    unoccupiedCellCount: number;
  };
  matchedOsmTreeCount: number;
  errors: string[];
  warnings: string[];
}

export function validateExtractionResults(input: {
  buildings: readonly BuildingMeasurementRecord[];
  treeCandidates: readonly TreeCanopyCandidate[];
  products: readonly LidarProductProvenance[];
  mosaic: { overlappingCellCount: number; unoccupiedCellCount: number };
  expectedProductCount: number;
}): ExtractionValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const buildingCounts: Record<BuildingMeasurementRecord["status"], number> = { measured: 0, "insufficient-data": 0, "out-of-coverage": 0 };
  const confidenceCounts: Record<BuildingConfidenceClass, number> = { high: 0, medium: 0, low: 0, complex: 0, "insufficient-data": 0 };
  for (const building of input.buildings) {
    buildingCounts[building.status] += 1;
    confidenceCounts[building.confidenceClass] += 1;
    if (building.status === "measured") {
      if ((building.estimatedHeights.peakMeters < 2 || building.estimatedHeights.peakMeters > 80) && !building.flags.includes("implausible-height-range")) {
        errors.push(`building ${building.id} has implausible unflagged measured height ${building.estimatedHeights.peakMeters}m`);
      }
    }
  }

  const treeConfidenceCounts: Record<TreeConfidenceClass, number> = { high: 0, medium: 0, low: 0 };
  const treeIds = new Set<string>();
  for (const candidate of input.treeCandidates) {
    treeConfidenceCounts[candidate.confidenceClass] += 1;
    if (treeIds.has(candidate.id)) errors.push(`duplicate tree candidate id ${candidate.id}`);
    treeIds.add(candidate.id);
    if (candidate.heightMeters > 45 && !candidate.flags.includes("implausibly-tall-candidate")) {
      errors.push(`tree candidate ${candidate.id} is above 45m without an implausibility flag`);
    }
    if (!(candidate.crownRadiusMeters > 0)) errors.push(`tree candidate ${candidate.id} has a non-positive crown radius`);
    if (candidate.confidence < 0 || candidate.confidence > 100) errors.push(`tree candidate ${candidate.id} confidence is outside 0..100`);
  }

  const rotunda = input.buildings.find((building) => building.landmarkId === "rotunda" || building.name === "Rotunda");
  let rotundaStatus: ExtractionValidation["rotunda"]["status"] = "missing";
  let rotundaPeak: number | null = null;
  if (rotunda && rotunda.status === "measured") {
    rotundaPeak = rotunda.estimatedHeights.peakMeters;
    rotundaStatus = rotundaPeak >= 22 && rotundaPeak <= 26 ? "plausible" : "outside-expected-band";
    if (rotundaStatus !== "plausible") errors.push(`Rotunda measured peak ${rotundaPeak}m is outside the expected 22..26m plausibility band`);
  } else if (rotunda) {
    rotundaStatus = "not-measured";
    errors.push("Rotunda was present but did not produce a measured height");
  } else {
    errors.push("Rotunda measurement missing from extraction artifact");
  }

  if (input.mosaic.overlappingCellCount !== 0) errors.push(`nDSM mosaic has ${input.mosaic.overlappingCellCount} overlapping cells`);
  if (input.mosaic.unoccupiedCellCount !== 0) errors.push(`nDSM mosaic has ${input.mosaic.unoccupiedCellCount} unoccupied seam cells`);
  if (input.products.length !== input.expectedProductCount) {
    errors.push(`provenance has ${input.products.length} products; expected ${input.expectedProductCount}`);
  }
  for (const product of input.products) {
    if (!/^[a-f0-9]{64}$/.test(product.sha256)) errors.push(`product ${product.relativePath} is missing a sha256 digest`);
    if (!(product.bytes > 0)) errors.push(`product ${product.relativePath} has no byte count`);
  }
  if (confidenceCounts.high + confidenceCounts.medium === 0) warnings.push("no high- or medium-confidence building measurements were produced");
  if (input.treeCandidates.length === 0) warnings.push("bounded tree extraction produced no candidates");

  return {
    buildingCounts,
    confidenceCounts,
    treeConfidenceCounts,
    rotunda: {
      status: rotundaStatus,
      peakHeightMeters: rotundaPeak,
      expectedBandMeters: [22, 26],
    },
    mosaic: input.mosaic,
    matchedOsmTreeCount: input.treeCandidates.filter((candidate) => candidate.matchedOsm !== undefined).length,
    errors,
    warnings,
  };
}

export function utmBoundsAroundLocalPoint(center: Vec2, radiusMeters: number, origin: GeoOriginInput): UtmBounds {
  const centerUtm = localPointToUtm(center, origin);
  return {
    minEasting: centerUtm.easting - radiusMeters,
    maxEasting: centerUtm.easting + radiusMeters,
    minNorthing: centerUtm.northing - radiusMeters,
    maxNorthing: centerUtm.northing + radiusMeters,
  };
}
