import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fromFile } from "geotiff";
import proj4 from "proj4";
import type { TerrainSourceProvenance, WorldInnerTerrain, WorldTerrain } from "../../src/types/world";
import { sampleTerrainHeight } from "./elevation";
import { quantize, unprojectPoint, type GeoOrigin } from "./geo";

export const D24_TILE_URL_BASE =
  "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/OPR/Projects/VA_Central_D24/VA_Central_1_D24/TIFF";
export const D24_CORE_TILES = [
  "USGS_OPR_VA_Central_D24_17SQC180110.tif",
  "USGS_OPR_VA_Central_D24_17SQC180120.tif",
  "USGS_OPR_VA_Central_D24_17SQC180130.tif",
  "USGS_OPR_VA_Central_D24_17SQC190110.tif",
  "USGS_OPR_VA_Central_D24_17SQC190120.tif",
  "USGS_OPR_VA_Central_D24_17SQC190130.tif",
  "USGS_OPR_VA_Central_D24_17SQC200110.tif",
  "USGS_OPR_VA_Central_D24_17SQC200120.tif",
  "USGS_OPR_VA_Central_D24_17SQC200130.tif",
] as const;

export const INNER_TERRAIN_CELL_SIZE_METERS = 2;
export const INNER_TERRAIN_HALF_EXTENT_METERS = 1000;
export const INNER_TERRAIN_BLEND_METERS = 40;
export const INNER_TERRAIN_GENERATOR_VERSION = "uva-inner-terrain-v2-east-up-south";
export const D24_ATTRIBUTION =
  "terrain includes USGS 3DEP VA_Central_D24 lidar-derived bare-earth elevation data; map services and data available from U.S. Geological Survey, National Geospatial Program";

const D24_EPSG_6346 = "+proj=utm +zone=17 +ellps=GRS80 +units=m +no_defs +type=crs";
proj4.defs("EPSG:6346", D24_EPSG_6346);
const toUtm = proj4("EPSG:6346");

const MIN_PLAUSIBLE_D24_ELEVATION = -100;
const MAX_PLAUSIBLE_D24_ELEVATION = 2000;
const D24_NODATA = -999999;

export interface D24TileRaster {
  tile: string;
  width: number;
  height: number;
  originEasting: number;
  originNorthing: number;
  pixelSize: number;
  heights: ArrayLike<number>;
  nodata: number;
  sizeBytes?: number;
}

export interface InnerTerrainBakeReport {
  tileCount: number;
  nodataSamples: number;
  nodataPercent: number;
  coveragePercent: number;
  medianSourceBiasMeters: number;
  verticalAlignmentSampleCount: number;
  innerOriginElevationMeters: number;
  outerOriginElevationMeters: number;
  boundaryMaxAbsoluteDifferenceMeters: number;
  innerHeightSha256: string;
  minHeight: number;
  maxHeight: number;
}

export interface InnerTerrainBakeResult {
  inner: WorldInnerTerrain;
  report: InnerTerrainBakeReport;
  provenance: TerrainSourceProvenance;
}

export interface AcquireInnerTerrainOptions {
  origin: GeoOrigin;
  outerTerrain: WorldTerrain;
  outerOriginElevation: number;
  cacheDir: string;
  forceFetch?: boolean;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

interface TargetNode {
  index: number;
  easting: number;
  northing: number;
}

function nodeCount(cols: number, rows: number): number {
  if (!Number.isInteger(cols) || cols <= 0 || !Number.isInteger(rows) || rows <= 0) {
    throw new Error("inner terrain dimensions must be positive integers");
  }
  return cols * rows;
}

export function planInnerTerrainGrid(): Omit<WorldInnerTerrain, "heights"> {
  const half = INNER_TERRAIN_HALF_EXTENT_METERS;
  const cellSize = INNER_TERRAIN_CELL_SIZE_METERS;
  const nodesPerAxis = Math.round((half * 2) / cellSize) + 1;
  return {
    cellSize,
    originX: -half,
    originZ: -half,
    cols: nodesPerAxis,
    rows: nodesPerAxis,
    blendMeters: INNER_TERRAIN_BLEND_METERS,
  };
}

function tileKey(easting: number, northing: number): string {
  return `${Math.floor(easting / 1000)}:${Math.floor(northing / 1000)}`;
}

function rasterTileKey(tile: Pick<D24TileRaster, "originEasting" | "originNorthing" | "width" | "height" | "pixelSize">): string {
  const west = tile.originEasting;
  const north = tile.originNorthing;
  return tileKey(west + 1, north - 1);
}

function validD24Height(value: number, nodata: number): boolean {
  return (
    Number.isFinite(value) &&
    value !== nodata &&
    value > MIN_PLAUSIBLE_D24_ELEVATION &&
    value < MAX_PLAUSIBLE_D24_ELEVATION
  );
}

function bilinearTileHeight(tile: D24TileRaster, easting: number, northing: number): number {
  const px = (easting - tile.originEasting) / tile.pixelSize - 0.5;
  const py = (tile.originNorthing - northing) / tile.pixelSize - 0.5;
  const cx = Math.min(Math.max(px, 0), tile.width - 1);
  const cy = Math.min(Math.max(py, 0), tile.height - 1);
  const x0 = Math.min(Math.floor(cx), tile.width - 2);
  const y0 = Math.min(Math.floor(cy), tile.height - 2);
  const x1 = x0 + 1;
  const y1 = y0 + 1;
  const tx = cx - x0;
  const ty = cy - y0;
  const at = (x: number, y: number): number => tile.heights[y * tile.width + x] ?? Number.NaN;
  const h00 = at(x0, y0);
  const h10 = at(x1, y0);
  const h01 = at(x0, y1);
  const h11 = at(x1, y1);
  if (![h00, h10, h01, h11].every((value) => validD24Height(value, tile.nodata))) return Number.NaN;
  const south = h00 + (h10 - h00) * tx;
  const north = h01 + (h11 - h01) * tx;
  return south + (north - south) * ty;
}

export function sampleD24TileHeight(tile: D24TileRaster, easting: number, northing: number): number {
  const interpolated = bilinearTileHeight(tile, easting, northing);
  return Number.isFinite(interpolated) ? interpolated : nearestValidTileHeight(tile, easting, northing);
}

export interface D24MosaicSampler {
  sample(easting: number, northing: number): number;
  sampleInterpolated(easting: number, northing: number): number;
  sampleNearestValid(easting: number, northing: number): number;
  covers(easting: number, northing: number): boolean;
}

export function createD24MosaicSampler(tiles: readonly D24TileRaster[]): D24MosaicSampler {
  if (tiles.length === 0) throw new Error("D24 mosaic requires at least one tile");
  const pixelSize = tiles[0]!.pixelSize;
  if (!Number.isFinite(pixelSize) || pixelSize <= 0) throw new Error("D24 mosaic pixel size must be positive and finite");
  const tilesByKey = new Map<string, D24TileRaster>();
  let minXIndex = Infinity;
  let maxXIndex = -Infinity;
  let minYIndex = Infinity;
  let maxYIndex = -Infinity;
  for (const tile of tiles) {
    if (Math.abs(tile.pixelSize - pixelSize) > 1e-9) throw new Error(`${tile.tile}: inconsistent D24 mosaic pixel size`);
    tilesByKey.set(rasterTileKey(tile), tile);
    minXIndex = Math.min(minXIndex, tile.originEasting / pixelSize);
    maxXIndex = Math.max(maxXIndex, tile.originEasting / pixelSize + tile.width - 1);
    minYIndex = Math.min(minYIndex, (tile.originNorthing - tile.height * pixelSize) / pixelSize);
    maxYIndex = Math.max(maxYIndex, tile.originNorthing / pixelSize - 1);
  }

  const pixelHeight = (pixelX: number, pixelY: number): number => {
    const centerEasting = (pixelX + 0.5) * pixelSize;
    const centerNorthing = (pixelY + 0.5) * pixelSize;
    const tile = tilesByKey.get(tileKey(centerEasting, centerNorthing));
    if (!tile) return Number.NaN;
    const localX = Math.round((centerEasting - tile.originEasting) / tile.pixelSize - 0.5);
    const localY = Math.round((tile.originNorthing - centerNorthing) / tile.pixelSize - 0.5);
    if (localX < 0 || localY < 0 || localX >= tile.width || localY >= tile.height) return Number.NaN;
    const value = tile.heights[localY * tile.width + localX] ?? Number.NaN;
    return validD24Height(value, tile.nodata) ? value : Number.NaN;
  };

  const interpolated = (easting: number, northing: number): number => {
    const px = easting / pixelSize - 0.5;
    const py = northing / pixelSize - 0.5;
    const cx = Math.min(Math.max(px, minXIndex), maxXIndex);
    const cy = Math.min(Math.max(py, minYIndex), maxYIndex);
    const x0 = Math.min(Math.floor(cx), maxXIndex - 1);
    const y0 = Math.min(Math.floor(cy), maxYIndex - 1);
    const x1 = x0 + 1;
    const y1 = y0 + 1;
    const tx = cx - x0;
    const ty = cy - y0;
    const h00 = pixelHeight(x0, y0);
    const h10 = pixelHeight(x1, y0);
    const h01 = pixelHeight(x0, y1);
    const h11 = pixelHeight(x1, y1);
    if (![h00, h10, h01, h11].every(Number.isFinite)) return Number.NaN;
    const south = h00 + (h10 - h00) * tx;
    const north = h01 + (h11 - h01) * tx;
    return south + (north - south) * ty;
  };

  const nearestValid = (easting: number, northing: number, maxRadiusPixels = 12): number => {
    const baseX = Math.round(easting / pixelSize - 0.5);
    const baseY = Math.round(northing / pixelSize - 0.5);
    for (let radius = 0; radius <= maxRadiusPixels; radius += 1) {
      let bestDistance = Infinity;
      let best = Number.NaN;
      for (let dy = -radius; dy <= radius; dy += 1) {
        for (let dx = -radius; dx <= radius; dx += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
          const value = pixelHeight(baseX + dx, baseY + dy);
          if (!Number.isFinite(value)) continue;
          const distance = dx * dx + dy * dy;
          if (distance < bestDistance) {
            bestDistance = distance;
            best = value;
          }
        }
      }
      if (Number.isFinite(best)) return best;
    }
    return Number.NaN;
  };

  return {
    sample: (easting, northing) => {
      const value = interpolated(easting, northing);
      return Number.isFinite(value) ? value : nearestValid(easting, northing);
    },
    sampleInterpolated: interpolated,
    sampleNearestValid: nearestValid,
    covers: (easting, northing) => tilesByKey.has(tileKey(easting, northing)),
  };
}

function nearestValidTileHeight(tile: D24TileRaster, easting: number, northing: number, maxRadiusPixels = 12): number {
  const baseX = Math.round((easting - tile.originEasting) / tile.pixelSize - 0.5);
  const baseY = Math.round((tile.originNorthing - northing) / tile.pixelSize - 0.5);
  for (let radius = 0; radius <= maxRadiusPixels; radius += 1) {
    let bestDistance = Infinity;
    let best = Number.NaN;
    for (let dy = -radius; dy <= radius; dy += 1) {
      for (let dx = -radius; dx <= radius; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const x = baseX + dx;
        const y = baseY + dy;
        if (x < 0 || y < 0 || x >= tile.width || y >= tile.height) continue;
        const value = tile.heights[y * tile.width + x] ?? Number.NaN;
        if (!validD24Height(value, tile.nodata)) continue;
        const distance = dx * dx + dy * dy;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = value;
        }
      }
    }
    if (Number.isFinite(best)) return best;
  }
  return Number.NaN;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

export function hashHeightArray(heights: readonly number[]): string {
  const hash = createHash("sha256");
  const buffer = Buffer.alloc(4);
  for (const height of heights) {
    buffer.writeFloatLE(height, 0);
    hash.update(buffer);
  }
  return hash.digest("hex");
}

export function targetInnerTerrainNodes(origin: GeoOrigin, grid: Omit<WorldInnerTerrain, "heights">): TargetNode[] {
  const nodes: TargetNode[] = [];
  for (let row = 0; row < grid.rows; row += 1) {
    const z = grid.originZ + row * grid.cellSize;
    for (let col = 0; col < grid.cols; col += 1) {
      const x = grid.originX + col * grid.cellSize;
      const geographic = unprojectPoint(x, z, origin);
      const [easting, northing] = toUtm.forward([geographic.lon, geographic.lat]);
      nodes.push({
        index: row * grid.cols + col,
        easting,
        northing,
      });
    }
  }
  return nodes;
}

export function resampleD24InnerTerrain(options: {
  origin: GeoOrigin;
  outerTerrain: WorldTerrain;
  outerOriginElevation: number;
  tiles: readonly D24TileRaster[];
}): InnerTerrainBakeResult {
  const gridSpec = planInnerTerrainGrid();
  const count = nodeCount(gridSpec.cols, gridSpec.rows);
  const nodes = targetInnerTerrainNodes(options.origin, gridSpec);
  if (nodes.length !== count) throw new Error("inner terrain target-node count mismatch");
  const mosaic = createD24MosaicSampler(options.tiles);
  const raw = new Array<number>(count).fill(Number.NaN);
  let missingCoverage = 0;
  let nodataSamples = 0;

  for (const node of nodes) {
    if (!mosaic.covers(node.easting, node.northing)) {
      missingCoverage += 1;
      continue;
    }
    let value = mosaic.sampleInterpolated(node.easting, node.northing);
    if (!Number.isFinite(value)) {
      nodataSamples += 1;
      value = mosaic.sampleNearestValid(node.easting, node.northing);
    }
    if (Number.isFinite(value)) raw[node.index] = value;
  }

  const validCount = raw.filter(Number.isFinite).length;
  if (validCount !== count) {
    throw new Error(`D24 inner terrain coverage is incomplete: ${validCount}/${count} nodes valid, ${missingCoverage} outside cached tiles`);
  }

  const biasSamples: number[] = [];
  const sampleStepNodes = 5;
  for (let row = sampleStepNodes; row < gridSpec.rows - sampleStepNodes; row += sampleStepNodes) {
    for (let col = sampleStepNodes; col < gridSpec.cols - sampleStepNodes; col += sampleStepNodes) {
      const index = row * gridSpec.cols + col;
      const x = gridSpec.originX + col * gridSpec.cellSize;
      const z = gridSpec.originZ + row * gridSpec.cellSize;
      const outerAbsolute = sampleTerrainHeight(options.outerTerrain, x, z) + options.outerOriginElevation;
      const innerAbsolute = raw[index]!;
      if (Number.isFinite(outerAbsolute) && Number.isFinite(innerAbsolute)) biasSamples.push(innerAbsolute - outerAbsolute);
    }
  }
  const medianSourceBias = median(biasSamples);

  const originGeographic = unprojectPoint(0, 0, options.origin);
  const [originEasting, originNorthing] = toUtm.forward([originGeographic.lon, originGeographic.lat]);
  if (!mosaic.covers(originEasting, originNorthing)) throw new Error("D24 mosaic does not include the Rotunda origin tile");
  const rawInnerOrigin = mosaic.sample(originEasting, originNorthing);
  if (!Number.isFinite(rawInnerOrigin)) throw new Error("D24 elevation at the Rotunda origin is nodata");

  const heights = raw.map((height) => {
    const alignedAbsolute = height - medianSourceBias;
    const quantized = quantize(alignedAbsolute - options.outerOriginElevation, 0.01);
    return Object.is(quantized, -0) ? 0 : quantized;
  });
  let minHeight = Infinity;
  let maxHeight = -Infinity;
  for (const height of heights) {
    minHeight = Math.min(minHeight, height);
    maxHeight = Math.max(maxHeight, height);
  }

  const inner: WorldInnerTerrain = { ...gridSpec, heights };
  let boundaryMaxDifference = 0;
  for (let col = 0; col < gridSpec.cols; col += 1) {
    for (const row of [0, gridSpec.rows - 1]) {
      const index = row * gridSpec.cols + col;
      const x = gridSpec.originX + col * gridSpec.cellSize;
      const z = gridSpec.originZ + row * gridSpec.cellSize;
      boundaryMaxDifference = Math.max(boundaryMaxDifference, Math.abs(heights[index]! - sampleTerrainHeight(options.outerTerrain, x, z)));
    }
  }
  for (let row = 1; row < gridSpec.rows - 1; row += 1) {
    for (const col of [0, gridSpec.cols - 1]) {
      const index = row * gridSpec.cols + col;
      const x = gridSpec.originX + col * gridSpec.cellSize;
      const z = gridSpec.originZ + row * gridSpec.cellSize;
      boundaryMaxDifference = Math.max(boundaryMaxDifference, Math.abs(heights[index]! - sampleTerrainHeight(options.outerTerrain, x, z)));
    }
  }

  const report: InnerTerrainBakeReport = {
    tileCount: options.tiles.length,
    nodataSamples,
    nodataPercent: (nodataSamples / count) * 100,
    coveragePercent: (validCount / count) * 100,
    medianSourceBiasMeters: medianSourceBias,
    verticalAlignmentSampleCount: biasSamples.length,
    innerOriginElevationMeters: rawInnerOrigin,
    outerOriginElevationMeters: options.outerOriginElevation,
    boundaryMaxAbsoluteDifferenceMeters: boundaryMaxDifference,
    innerHeightSha256: hashHeightArray(heights),
    minHeight,
    maxHeight,
  };

  const provenance: TerrainSourceProvenance = {
    sourceId: "USGS_VA_Central_D24_OPR_DEM",
    dataset: "VA_Central_1_D24",
    project: "VA_Central_D24",
    workUnit: "301145",
    qualityLevel: "QL1",
    acquisitionStart: "2025-03-04",
    acquisitionEnd: "2025-05-11",
    publicationDate: "2026-08-12",
    horizontalCrs: "EPSG:6346",
    verticalCrs: "EPSG:5703",
    sourceCellSizeMeters: 0.5,
    processing:
      "0.5m hydro-flattened bare-earth OPR DEM seamlessly bilinearly resampled across tile boundaries at pixel-center coordinates to the aligned 2m local lattice; nodata samples filled by deterministic nearest-valid search; constant median inner/outer overlap bias removed before centimeter quantization",
    license: "US Government public domain",
    attribution: D24_ATTRIBUTION,
    tiles: options.tiles.map((tile) => ({
      tile: tile.tile,
      downloadUrl: `${D24_TILE_URL_BASE}/${tile.tile}`,
      ...(tile.sizeBytes !== undefined ? { sizeBytes: tile.sizeBytes } : {}),
      publicationDate: "2026-08-12",
    })),
  };
  return { inner, report, provenance };
}

async function fetchTile(url: string, fetchImpl: typeof fetch, timeoutMs: number): Promise<Uint8Array> {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`USGS D24 tile -> HTTP ${response.status} for ${url}`);
  return new Uint8Array(await response.arrayBuffer());
}

async function ensureTileFile(cacheDir: string, tile: string, options: AcquireInnerTerrainOptions): Promise<{ file: string; sizeBytes: number; source: "cache" | "fetch" }> {
  const file = path.join(cacheDir, tile);
  if (!options.forceFetch) {
    try {
      const cached = await readFile(file);
      if (cached.byteLength > 1024) return { file, sizeBytes: cached.byteLength, source: "cache" };
    } catch {
      // Missing cache files are fetched below.
    }
  }
  const bytes = await fetchTile(`${D24_TILE_URL_BASE}/${tile}`, options.fetchImpl ?? fetch, options.timeoutMs ?? 180_000);
  await mkdir(cacheDir, { recursive: true });
  await writeFile(file, bytes);
  return { file, sizeBytes: bytes.byteLength, source: "fetch" };
}

export async function readD24TileRaster(file: string, tile: string, sizeBytes?: number): Promise<D24TileRaster> {
  const tiff = await fromFile(file);
  const image = await tiff.getImage();
  const width = image.getWidth();
  const height = image.getHeight();
  const resolution = image.getResolution();
  const origin = image.getOrigin();
  const pixelSize = resolution[0] ?? Number.NaN;
  const pixelSizeY = resolution[1] ?? Number.NaN;
  if (width !== 2000 || height !== 2000) throw new Error(`${tile}: expected 2000 × 2000 D24 raster, got ${width} × ${height}`);
  if (!Number.isFinite(pixelSize) || Math.abs(pixelSize - 0.5) > 1e-7 || Math.abs(pixelSizeY + 0.5) > 1e-7) {
    throw new Error(`${tile}: expected ±0.5m pixel resolution, got ${resolution.join(",")}`);
  }
  if (image.getSamplesPerPixel() !== 1) throw new Error(`${tile}: expected one elevation band`);
  const nodata = image.getGDALNoData() ?? D24_NODATA;
  const raster = await image.readRasters({ samples: [0] });
  const heights = raster[0] as Float32Array | undefined;
  if (!(heights instanceof Float32Array) || heights.length !== width * height) {
    throw new Error(`${tile}: expected a Float32 elevation band with ${width * height} samples`);
  }
  return {
    tile,
    width,
    height,
    originEasting: origin[0]!,
    originNorthing: origin[1]!,
    pixelSize,
    heights,
    nodata,
    ...(sizeBytes !== undefined ? { sizeBytes } : {}),
  };
}

export async function acquireUsgsD24InnerTerrain(options: AcquireInnerTerrainOptions): Promise<InnerTerrainBakeResult & { tileSources: Record<string, "cache" | "fetch"> }> {
  const rasters: D24TileRaster[] = [];
  const tileSources: Record<string, "cache" | "fetch"> = {};
  for (const tile of D24_CORE_TILES) {
    const cached = await ensureTileFile(options.cacheDir, tile, options);
    tileSources[tile] = cached.source;
    rasters.push(await readD24TileRaster(cached.file, tile, cached.sizeBytes));
  }
  const result = resampleD24InnerTerrain({
    origin: options.origin,
    outerTerrain: options.outerTerrain,
    outerOriginElevation: options.outerOriginElevation,
    tiles: rasters,
  });
  return { ...result, tileSources };
}
