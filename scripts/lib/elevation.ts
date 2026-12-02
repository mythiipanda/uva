import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { WorldBounds, WorldTerrain } from "../../src/types/world";
import { quantize, unprojectPoint, type GeoOrigin } from "./geo";

export const USGS_3DEP_EXPORT_IMAGE =
  "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage";
export const USGS_3DEP_ATTRIBUTION = "elevation data: USGS National Geospatial Program / 3DEP";
export const TERRAIN_CELL_SIZE_METERS = 10;
export const TERRAIN_MARGIN_METERS = 30;

const MIN_PLAUSIBLE_ELEVATION_METERS = -1000;
const MAX_PLAUSIBLE_ELEVATION_METERS = 10_000;

export interface TerrainGridSpec {
  cellSize: number;
  margin: number;
  originX: number;
  originZ: number;
  cols: number;
  rows: number;
  nodeWestLon: number;
  nodeSouthLat: number;
  nodeEastLon: number;
  nodeNorthLat: number;
  bboxWest: number;
  bboxSouth: number;
  bboxEast: number;
  bboxNorth: number;
}

export interface ParsedBsqElevation {
  heights: number[];
  nodataCount: number;
}

export interface TerrainBakeReport {
  nodataCount: number;
  originElevation: number;
  sourceMinElevation: number;
  sourceMaxElevation: number;
  minHeight: number;
  maxHeight: number;
}

export interface TerrainBakeResult {
  terrain: WorldTerrain;
  report: TerrainBakeReport;
}

export interface AcquireTerrainOptions {
  bounds: WorldBounds;
  origin: GeoOrigin;
  cacheDir: string;
  forceFetch?: boolean;
  fetchImpl?: typeof fetch;
  cellSize?: number;
  margin?: number;
  timeoutMs?: number;
}

export interface AcquiredTerrain extends TerrainBakeResult {
  spec: TerrainGridSpec;
  source: "cache" | "fetch";
  cacheFile: string;
  requestUrl: string;
}

function assertPositiveInteger(value: number, label: string): void {
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${label} must be a positive integer`);
}

function nodeCount(cols: number, rows: number): number {
  assertPositiveInteger(cols, "terrain column count");
  assertPositiveInteger(rows, "terrain row count");
  if (cols > Math.floor(Number.MAX_SAFE_INTEGER / rows)) throw new Error("terrain dimensions exceed the safe integer range");
  return cols * rows;
}

export function expectedBsqByteLength(cols: number, rows: number): number {
  const count = nodeCount(cols, rows);
  return count * 4 + Math.ceil(count / 8);
}

export function planTerrainGrid(
  bounds: WorldBounds,
  origin: GeoOrigin,
  cellSize = TERRAIN_CELL_SIZE_METERS,
  margin = TERRAIN_MARGIN_METERS,
): TerrainGridSpec {
  if (!Number.isFinite(cellSize) || cellSize <= 0) throw new Error("terrain cell size must be positive");
  if (!Number.isFinite(margin) || margin < 0) throw new Error("terrain margin must be non-negative");
  if (![bounds.minX, bounds.minZ, bounds.maxX, bounds.maxZ].every(Number.isFinite)) throw new Error("world bounds must be finite");
  if (bounds.minX >= bounds.maxX || bounds.minZ >= bounds.maxZ) throw new Error("world bounds are invalid");

  const originX = Math.floor((bounds.minX - margin) / cellSize) * cellSize;
  const originZ = Math.floor((bounds.minZ - margin) / cellSize) * cellSize;
  const eastX = Math.ceil((bounds.maxX + margin) / cellSize) * cellSize;
  const northZ = Math.ceil((bounds.maxZ + margin) / cellSize) * cellSize;
  const cols = Math.round((eastX - originX) / cellSize) + 1;
  const rows = Math.round((northZ - originZ) / cellSize) + 1;
  nodeCount(cols, rows);

  const southWest = unprojectPoint(originX, originZ, origin);
  const northEast = unprojectPoint(eastX, northZ, origin);
  const zero = unprojectPoint(0, 0, origin);
  const eastCell = unprojectPoint(cellSize, 0, origin);
  const northCell = unprojectPoint(0, cellSize, origin);
  const lonStep = eastCell.lon - zero.lon;
  const latStep = northCell.lat - zero.lat;

  return {
    cellSize,
    margin,
    originX,
    originZ,
    cols,
    rows,
    nodeWestLon: southWest.lon,
    nodeSouthLat: southWest.lat,
    nodeEastLon: northEast.lon,
    nodeNorthLat: northEast.lat,
    bboxWest: southWest.lon - lonStep / 2,
    bboxSouth: southWest.lat - latStep / 2,
    bboxEast: northEast.lon + lonStep / 2,
    bboxNorth: northEast.lat + latStep / 2,
  };
}

function coordinate(value: number): string {
  return value.toFixed(9);
}

export function elevationRequestUrl(spec: TerrainGridSpec, endpoint = USGS_3DEP_EXPORT_IMAGE): string {
  const params = new URLSearchParams({
    bbox: [coordinate(spec.bboxWest), coordinate(spec.bboxSouth), coordinate(spec.bboxEast), coordinate(spec.bboxNorth)].join(","),
    bboxSR: "4326",
    imageSR: "4326",
    size: `${spec.cols},${spec.rows}`,
    format: "bsq",
    pixelType: "F32",
    interpolation: "RSP_BilinearInterpolation",
    adjustAspectRatio: "false",
    f: "image",
  });
  return `${endpoint}?${params.toString()}`;
}

function bytesOf(input: ArrayBuffer | Uint8Array): Uint8Array {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

function plausibleElevation(value: number): boolean {
  return (
    Number.isFinite(value) &&
    value > MIN_PLAUSIBLE_ELEVATION_METERS &&
    value < MAX_PLAUSIBLE_ELEVATION_METERS
  );
}

export function parseBsqFloat32(input: ArrayBuffer | Uint8Array, cols: number, rows: number): ParsedBsqElevation {
  const count = nodeCount(cols, rows);
  const dataByteLength = count * 4;
  const expectedLength = dataByteLength + Math.ceil(count / 8);
  const bytes = bytesOf(input);
  if (bytes.byteLength !== expectedLength) {
    throw new Error(`BSQ elevation payload has ${bytes.byteLength} bytes; expected ${expectedLength} for ${cols} × ${rows}`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const heights: number[] = new Array(count);
  let nodataCount = 0;
  for (let index = 0; index < count; index += 1) {
    const maskByte = bytes[dataByteLength + Math.floor(index / 8)]!;
    const maskBit = 7 - (index % 8);
    const maskValid = (maskByte & (1 << maskBit)) !== 0;
    const value = view.getFloat32(index * 4, true);
    if (maskValid && plausibleElevation(value)) {
      heights[index] = value;
    } else {
      heights[index] = Number.NaN;
      nodataCount += 1;
    }
  }
  return { heights, nodataCount };
}

export function fillNodata(heights: readonly number[], cols: number, rows: number): { heights: number[]; filledCount: number } {
  const count = nodeCount(cols, rows);
  if (heights.length !== count) throw new Error(`terrain height count ${heights.length} does not match ${cols} × ${rows} nodes`);

  const filled = [...heights];
  const queue = new Int32Array(count);
  let head = 0;
  let tail = 0;
  let validCount = 0;
  for (let index = 0; index < count; index += 1) {
    if (!Number.isFinite(filled[index])) continue;
    queue[tail] = index;
    tail += 1;
    validCount += 1;
  }
  if (validCount === 0) throw new Error("elevation raster contains no valid samples");

  const visit = (current: number, next: number): void => {
    if (Number.isFinite(filled[next])) return;
    filled[next] = filled[current]!;
    queue[tail] = next;
    tail += 1;
  };

  while (head < tail) {
    const current = queue[head]!;
    head += 1;
    const col = current % cols;
    const row = Math.floor(current / cols);
    if (col > 0) visit(current, current - 1);
    if (col < cols - 1) visit(current, current + 1);
    if (row > 0) visit(current, current - cols);
    if (row < rows - 1) visit(current, current + cols);
  }

  return { heights: filled, filledCount: count - validCount };
}

export function reorderNorthToSouthRows(heights: readonly number[], cols: number, rows: number): number[] {
  const count = nodeCount(cols, rows);
  if (heights.length !== count) throw new Error(`terrain height count ${heights.length} does not match ${cols} × ${rows} nodes`);
  const reordered: number[] = new Array(count);
  for (let row = 0; row < rows; row += 1) {
    const sourceRow = rows - 1 - row;
    for (let col = 0; col < cols; col += 1) {
      reordered[row * cols + col] = heights[sourceRow * cols + col]!;
    }
  }
  return reordered;
}

export function sampleTerrainHeight(terrain: WorldTerrain, x: number, z: number): number {
  const fx = (x - terrain.originX) / terrain.cellSize;
  const fz = (z - terrain.originZ) / terrain.cellSize;
  const gx = Math.min(Math.max(fx, 0), terrain.cols - 1);
  const gz = Math.min(Math.max(fz, 0), terrain.rows - 1);
  const x0 = Math.floor(gx);
  const z0 = Math.floor(gz);
  const x1 = Math.min(x0 + 1, terrain.cols - 1);
  const z1 = Math.min(z0 + 1, terrain.rows - 1);
  const tx = gx - x0;
  const tz = gz - z0;
  const row0 = z0 * terrain.cols;
  const row1 = z1 * terrain.cols;
  const h00 = terrain.heights[row0 + x0]!;
  const h10 = terrain.heights[row0 + x1]!;
  const h01 = terrain.heights[row1 + x0]!;
  const h11 = terrain.heights[row1 + x1]!;
  const south = h00 + (h10 - h00) * tx;
  const north = h01 + (h11 - h01) * tx;
  return south + (north - south) * tz;
}

function elevationRange(heights: readonly number[]): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const height of heights) {
    if (!Number.isFinite(height)) continue;
    min = Math.min(min, height);
    max = Math.max(max, height);
  }
  return { min, max };
}

export function bakeTerrainFromBsq(input: ArrayBuffer | Uint8Array, spec: TerrainGridSpec): TerrainBakeResult {
  const parsed = parseBsqFloat32(input, spec.cols, spec.rows);
  const filled = fillNodata(parsed.heights, spec.cols, spec.rows);
  const ordered = reorderNorthToSouthRows(filled.heights, spec.cols, spec.rows);
  const sourceRange = elevationRange(ordered);
  const probe: WorldTerrain = {
    cellSize: spec.cellSize,
    originX: spec.originX,
    originZ: spec.originZ,
    cols: spec.cols,
    rows: spec.rows,
    heights: ordered,
  };
  const originElevation = sampleTerrainHeight(probe, 0, 0);
  if (!Number.isFinite(originElevation)) throw new Error("cannot sample elevation at the world origin");

  const heights = ordered.map((height) => {
    const quantized = quantize(height - originElevation, 0.1);
    return Object.is(quantized, -0) ? 0 : quantized;
  });
  const relativeRange = elevationRange(heights);
  return {
    terrain: { ...probe, heights },
    report: {
      nodataCount: parsed.nodataCount,
      originElevation,
      sourceMinElevation: sourceRange.min,
      sourceMaxElevation: sourceRange.max,
      minHeight: relativeRange.min,
      maxHeight: relativeRange.max,
    },
  };
}

function cacheFileName(cacheDir: string, spec: TerrainGridSpec, requestUrl: string): string {
  const hash = createHash("sha256").update(requestUrl).digest("hex").slice(0, 16);
  return path.join(cacheDir, `usgs-3dep-elevation-${spec.cols}x${spec.rows}-${hash}.bsq`);
}

async function fetchElevationBytes(
  requestUrl: string,
  expectedLength: number,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<Uint8Array> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetchImpl(requestUrl, { signal: AbortSignal.timeout(timeoutMs) });
      if (!response.ok) throw new Error(`USGS 3DEP exportImage -> HTTP ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength !== expectedLength) {
        throw new Error(`USGS 3DEP exportImage returned ${bytes.byteLength} bytes; expected ${expectedLength}`);
      }
      return bytes;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function acquireUsgsTerrain(options: AcquireTerrainOptions): Promise<AcquiredTerrain> {
  const spec = planTerrainGrid(options.bounds, options.origin, options.cellSize, options.margin);
  const requestUrl = elevationRequestUrl(spec);
  const cacheFile = cacheFileName(options.cacheDir, spec, requestUrl);
  const expectedLength = expectedBsqByteLength(spec.cols, spec.rows);
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 120_000;

  let bytes: Uint8Array | undefined;
  let source: "cache" | "fetch" = "cache";
  if (!options.forceFetch) {
    try {
      const cached = await readFile(cacheFile);
      if (cached.byteLength === expectedLength) bytes = cached;
    } catch {
      // Missing or unreadable cache entries are refetched below.
    }
  }

  if (!bytes) {
    source = "fetch";
    bytes = await fetchElevationBytes(requestUrl, expectedLength, fetchImpl, timeoutMs);
    await mkdir(options.cacheDir, { recursive: true });
    await writeFile(cacheFile, bytes);
  }

  const baked = bakeTerrainFromBsq(bytes, spec);
  return { ...baked, spec, source, cacheFile, requestUrl };
}
