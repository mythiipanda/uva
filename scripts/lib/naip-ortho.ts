import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fromUrl, type GeoTIFFImage } from "geotiff";
import type { Vec2 } from "../../src/types/world";
import { sha256Hex } from "./lidar-cache";
import { localPointToUtm, type UtmPoint } from "./lidar-objects";

export const NAIP_ORTHO_SOURCE_ID = "USDA_NAIP_2023_VA_TILE_M_3807860_SE";
export const NAIP_ORTHO_EVIDENCE_SOURCE_ID = "UVA_NAIP_ROTUNDA_ORTHO_EVIDENCE_V1";
export const NAIP_SERVICE_ENDPOINT = "https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer";
export const NAIP_SERVICE_EXPORT_ENDPOINT = `${NAIP_SERVICE_ENDPOINT}/exportImage`;
export const NAIP_STAC_ITEM_ID = "va_m_3807860_se_17_060_20231023_20240103";
export const NAIP_STAC_ITEM_URL = `https://planetarycomputer.microsoft.com/api/stac/v1/collections/naip/items/${NAIP_STAC_ITEM_ID}`;
export const NAIP_TILE_BASE_NAME = "m_3807860_se_17_060_20231023";
export const NAIP_TILE_IMAGE_URL =
  "https://naipeuwest.blob.core.windows.net/naip/v002/va/2023/va_060cm_2023/38078/m_3807860_se_17_060_20231023_20240103.tif";
export const NAIP_SERVICE_MOSAIC_OBJECT_ID = 202828;
export const NAIP_ACQUISITION_DATE = "2023-10-23";
export const NAIP_PRODUCT_CREATION_DATE = "2024-01-03";
export const NAIP_LICENSE_NAME = "US Government public domain";
export const NAIP_ATTRIBUTION =
  "orthoimagery: USDA National Agriculture Imagery Program (NAIP), distributed by USGS The National Map; public domain, credit requested";
export const NAIP_ORTHO_EVIDENCE_ATTRIBUTION =
  "NAIP ortho alignment evidence derived from USDA National Agriculture Imagery Program imagery distributed by USGS The National Map, OpenStreetMap building footprints, and USGS 3DEP terrain evidence; OpenStreetMap data © OpenStreetMap contributors under ODbL. Not endorsed by USDA, USGS, or OpenStreetMap contributors.";
export const NAIP_BANDS = ["red", "green", "blue", "near-infrared"] as const;
export const NAIP_SAMPLE_RADIUS_METERS = 320;
export const NAIP_SAMPLE_PIXEL_SIZE_METERS = 0.6;
export const NAIP_CACHE_SAMPLE_ENCODING = "uint8-interleaved-rgb-nir";
export const NAIP_GENERATOR_VERSION = "uva-naip-ortho/0.1.0";

const EXPECTED_TILE_WIDTH = 10120;
const EXPECTED_TILE_HEIGHT = 12470;
const EXPECTED_ORIGIN_EASTING = 713640;
const EXPECTED_ORIGIN_NORTHING = 4215900;
const EXPECTED_EPSG = 26917;

export interface NaipTileVerification {
  width: number;
  height: number;
  samplesPerPixel: number;
  pixelSizeMeters: number;
  originEasting: number;
  originNorthing: number;
  epsg: number;
  citation?: string;
  bbox: number[];
}

export interface NaipSamplePlan {
  centerLocal: Vec2;
  centerUtm: UtmPoint;
  radiusMeters: number;
  width: number;
  height: number;
  startCol: number;
  startRow: number;
  endColExclusive: number;
  endRowExclusive: number;
  centerCol: number;
  centerRow: number;
  pixelSizeMeters: number;
  sourceOriginEasting: number;
  sourceOriginNorthing: number;
  westEasting: number;
  eastEasting: number;
  southNorthing: number;
  northNorthing: number;
}

export interface NaipSampleGrid {
  plan: NaipSamplePlan;
  data: Uint8Array;
}

export interface NaipSampleManifestRecord {
  relativePath: string;
  encoding: typeof NAIP_CACHE_SAMPLE_ENCODING;
  bytes: number;
  sha256: string;
  width: number;
  height: number;
  pixelSizeMeters: number;
  startCol: number;
  startRow: number;
  westEasting: number;
  eastEasting: number;
  southNorthing: number;
  northNorthing: number;
}

export interface NaipCacheManifest {
  manifestVersion: 1;
  sourceId: typeof NAIP_ORTHO_SOURCE_ID;
  tile: {
    stacItemId: string;
    baseTileName: string;
    acquisitionDate: string;
    sourceProductCreationDate: string;
    imageUrl: string;
    stacItemUrl: string;
    serviceEndpoint: string;
    serviceExportEndpoint: string;
    serviceMosaicObjectId: number;
    crs: "EPSG:26917";
    license: string;
    raster: NaipTileVerification;
    bytes?: number;
    etag?: string;
    lastModified?: string;
  };
  sample: NaipSampleManifestRecord;
  notes: string[];
}

export interface NaipCacheAcquisition {
  cacheDir: string;
  manifestPath: string;
  manifest: NaipCacheManifest;
  samplePath: string;
  acquiredFrom: "cache" | "fetch";
  totalBytes: number;
}

export interface AcquireNaipSampleOptions {
  cacheDir: string;
  worldOrigin: { lat: number; lon: number };
  forceFetch?: boolean;
  fetchImpl?: typeof fetch;
  openImage?: (url: string) => Promise<GeoTIFFImage>;
}

export interface RemoteNaipProperties {
  bytes?: number;
  etag?: string;
  lastModified?: string;
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function closeTo(actual: number, expected: number, tolerance: number): boolean {
  return Math.abs(actual - expected) <= tolerance;
}

export function planNaipRotundaSample(
  worldOrigin: { lat: number; lon: number },
  radiusMeters = NAIP_SAMPLE_RADIUS_METERS,
  pixelSizeMeters = NAIP_SAMPLE_PIXEL_SIZE_METERS,
): NaipSamplePlan {
  if (!(radiusMeters > 0) || !Number.isFinite(radiusMeters)) throw new Error("NAIP sample radius must be positive");
  if (!(pixelSizeMeters > 0) || !Number.isFinite(pixelSizeMeters)) throw new Error("NAIP pixel size must be positive");
  const centerLocal: Vec2 = [0, 0];
  const centerUtm = localPointToUtm(centerLocal, worldOrigin);
  const centerCol = (centerUtm.easting - EXPECTED_ORIGIN_EASTING) / pixelSizeMeters - 0.5;
  const centerRow = (EXPECTED_ORIGIN_NORTHING - centerUtm.northing) / pixelSizeMeters - 0.5;
  const width = Math.ceil((radiusMeters * 2) / pixelSizeMeters / 2) * 2;
  const height = width;
  const startCol = Math.round(centerCol - width / 2);
  const startRow = Math.round(centerRow - height / 2);
  const endColExclusive = startCol + width;
  const endRowExclusive = startRow + height;
  if (startCol < 0 || startRow < 0 || endColExclusive > EXPECTED_TILE_WIDTH || endRowExclusive > EXPECTED_TILE_HEIGHT) {
    throw new Error("planned NAIP sample window falls outside the exact Rotunda tile");
  }
  const westEasting = EXPECTED_ORIGIN_EASTING + startCol * pixelSizeMeters;
  const eastEasting = EXPECTED_ORIGIN_EASTING + endColExclusive * pixelSizeMeters;
  const northNorthing = EXPECTED_ORIGIN_NORTHING - startRow * pixelSizeMeters;
  const southNorthing = EXPECTED_ORIGIN_NORTHING - endRowExclusive * pixelSizeMeters;
  return {
    centerLocal,
    centerUtm,
    radiusMeters,
    width,
    height,
    startCol,
    startRow,
    endColExclusive,
    endRowExclusive,
    centerCol,
    centerRow,
    pixelSizeMeters,
    sourceOriginEasting: EXPECTED_ORIGIN_EASTING,
    sourceOriginNorthing: EXPECTED_ORIGIN_NORTHING,
    westEasting,
    eastEasting,
    southNorthing,
    northNorthing,
  };
}

export function inspectNaipTileImage(image: GeoTIFFImage): NaipTileVerification {
  const width = image.getWidth();
  const height = image.getHeight();
  const samplesPerPixel = image.getSamplesPerPixel();
  const [originEasting, originNorthing] = image.getOrigin();
  const [resolutionX, resolutionY] = image.getResolution();
  const geoKeys = image.getGeoKeys() ?? {};
  const epsg = geoKeys["ProjectedCSTypeGeoKey"];
  const bbox = image.getBoundingBox();
  const errors: string[] = [];
  if (width !== EXPECTED_TILE_WIDTH) errors.push(`width ${width}, expected ${EXPECTED_TILE_WIDTH}`);
  if (height !== EXPECTED_TILE_HEIGHT) errors.push(`height ${height}, expected ${EXPECTED_TILE_HEIGHT}`);
  if (samplesPerPixel !== 4) errors.push(`band count ${samplesPerPixel}, expected 4`);
  if (!finiteNumber(originEasting) || !closeTo(originEasting, EXPECTED_ORIGIN_EASTING, 1e-6)) {
    errors.push(`origin easting ${String(originEasting)}, expected ${EXPECTED_ORIGIN_EASTING}`);
  }
  if (!finiteNumber(originNorthing) || !closeTo(originNorthing, EXPECTED_ORIGIN_NORTHING, 1e-6)) {
    errors.push(`origin northing ${String(originNorthing)}, expected ${EXPECTED_ORIGIN_NORTHING}`);
  }
  if (!finiteNumber(resolutionX) || !closeTo(resolutionX, NAIP_SAMPLE_PIXEL_SIZE_METERS, 1e-9)) {
    errors.push(`east-west resolution ${String(resolutionX)}, expected ${NAIP_SAMPLE_PIXEL_SIZE_METERS}`);
  }
  if (!finiteNumber(resolutionY) || !closeTo(resolutionY, -NAIP_SAMPLE_PIXEL_SIZE_METERS, 1e-9)) {
    errors.push(`north-south resolution ${String(resolutionY)}, expected ${-NAIP_SAMPLE_PIXEL_SIZE_METERS}`);
  }
  if (epsg !== EXPECTED_EPSG) errors.push(`projected CRS ${String(epsg)}, expected EPSG:${EXPECTED_EPSG}`);
  if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(finiteNumber)) errors.push("missing finite tile bounding box");
  if (errors.length > 0) throw new Error(`NAIP tile metadata mismatch: ${errors.join("; ")}`);
  const citation = geoKeys["GTCitationGeoKey"];
  return {
    width,
    height,
    samplesPerPixel,
    pixelSizeMeters: NAIP_SAMPLE_PIXEL_SIZE_METERS,
    originEasting: originEasting as number,
    originNorthing: originNorthing as number,
    epsg: EXPECTED_EPSG,
    ...(typeof citation === "string" ? { citation } : {}),
    bbox: bbox as number[],
  };
}

export async function extractNaipSampleFromImage(image: GeoTIFFImage, plan: NaipSamplePlan): Promise<NaipSampleGrid> {
  const raster = await image.readRasters({
    window: [plan.startCol, plan.startRow, plan.endColExclusive, plan.endRowExclusive],
    interleave: true,
  });
  if (!(raster instanceof Uint8Array)) throw new Error("NAIP sample decode did not return interleaved uint8 pixels");
  if (raster.width !== plan.width || raster.height !== plan.height) {
    throw new Error(`NAIP sample dimensions ${raster.width} × ${raster.height} did not match plan ${plan.width} × ${plan.height}`);
  }
  const expectedBytes = plan.width * plan.height * 4;
  if (raster.byteLength !== expectedBytes) {
    throw new Error(`NAIP sample byte length ${raster.byteLength} did not match expected ${expectedBytes}`);
  }
  const data = new Uint8Array(raster.byteLength);
  data.set(raster);
  return { plan, data };
}

async function atomicWriteFile(targetPath: string, bytes: Uint8Array | string): Promise<void> {
  const partPath = `${targetPath}.part`;
  await mkdir(path.dirname(targetPath), { recursive: true });
  await rm(partPath, { force: true });
  await writeFile(partPath, bytes);
  await rm(targetPath, { force: true });
  await rename(partPath, targetPath);
}

async function writeManifest(manifestPath: string, manifest: NaipCacheManifest): Promise<void> {
  await atomicWriteFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

function cacheFilePath(cacheDir: string, relativePath: string): string {
  return path.join(cacheDir, ...relativePath.split("/"));
}

function isSha256(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

function isNaipCacheManifest(value: unknown): value is NaipCacheManifest {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  const sample = record["sample"];
  const tile = record["tile"];
  if (record["manifestVersion"] !== 1 || record["sourceId"] !== NAIP_ORTHO_SOURCE_ID) return false;
  if (typeof sample !== "object" || sample === null || typeof tile !== "object" || tile === null) return false;
  const sampleRecord = sample as Record<string, unknown>;
  const tileRecord = tile as Record<string, unknown>;
  const raster = tileRecord["raster"];
  if (typeof raster !== "object" || raster === null) return false;
  const rasterRecord = raster as Record<string, unknown>;
  return (
    tileRecord["stacItemId"] === NAIP_STAC_ITEM_ID &&
    tileRecord["baseTileName"] === NAIP_TILE_BASE_NAME &&
    tileRecord["acquisitionDate"] === NAIP_ACQUISITION_DATE &&
    tileRecord["sourceProductCreationDate"] === NAIP_PRODUCT_CREATION_DATE &&
    tileRecord["imageUrl"] === NAIP_TILE_IMAGE_URL &&
    tileRecord["stacItemUrl"] === NAIP_STAC_ITEM_URL &&
    tileRecord["serviceEndpoint"] === NAIP_SERVICE_ENDPOINT &&
    tileRecord["serviceExportEndpoint"] === NAIP_SERVICE_EXPORT_ENDPOINT &&
    tileRecord["serviceMosaicObjectId"] === NAIP_SERVICE_MOSAIC_OBJECT_ID &&
    tileRecord["crs"] === "EPSG:26917" &&
    tileRecord["license"] === NAIP_LICENSE_NAME &&
    rasterRecord["width"] === EXPECTED_TILE_WIDTH &&
    rasterRecord["height"] === EXPECTED_TILE_HEIGHT &&
    rasterRecord["samplesPerPixel"] === 4 &&
    rasterRecord["pixelSizeMeters"] === NAIP_SAMPLE_PIXEL_SIZE_METERS &&
    rasterRecord["originEasting"] === EXPECTED_ORIGIN_EASTING &&
    rasterRecord["originNorthing"] === EXPECTED_ORIGIN_NORTHING &&
    rasterRecord["epsg"] === EXPECTED_EPSG &&
    sampleRecord["encoding"] === NAIP_CACHE_SAMPLE_ENCODING &&
    typeof sampleRecord["relativePath"] === "string" &&
    /^m_3807860_se_17_060_20231023\.rotunda-\d+x\d+\.rgbnir\.bin$/.test(sampleRecord["relativePath"]) &&
    typeof sampleRecord["bytes"] === "number" &&
    Number.isFinite(sampleRecord["bytes"]) &&
    sampleRecord["bytes"] > 0 &&
    isSha256(sampleRecord["sha256"]) &&
    Number.isInteger(sampleRecord["width"]) &&
    Number.isInteger(sampleRecord["height"])
  );
}

async function readPriorManifest(manifestPath: string): Promise<NaipCacheManifest | undefined> {
  try {
    const parsed: unknown = JSON.parse(await readFile(manifestPath, "utf8"));
    return isNaipCacheManifest(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export async function remoteNaipTileProperties(fetchImpl: typeof fetch = fetch): Promise<RemoteNaipProperties> {
  try {
    const response = await fetchImpl(NAIP_TILE_IMAGE_URL, { method: "HEAD" });
    if (!response.ok) return {};
    const contentLength = response.headers.get("content-length");
    const bytes = contentLength === null ? undefined : Number.parseInt(contentLength, 10);
    const etag = response.headers.get("etag") ?? undefined;
    const lastModified = response.headers.get("last-modified") ?? undefined;
    return {
      ...(bytes !== undefined && Number.isFinite(bytes) ? { bytes } : {}),
      ...(etag ? { etag } : {}),
      ...(lastModified ? { lastModified } : {}),
    };
  } catch {
    return {};
  }
}

function expectedSampleRelativePath(plan: NaipSamplePlan): string {
  return `m_3807860_se_17_060_20231023.rotunda-${plan.width}x${plan.height}.rgbnir.bin`;
}

function makeManifest(plan: NaipSamplePlan, bytes: number, sha256: string, remote: RemoteNaipProperties, raster: NaipTileVerification): NaipCacheManifest {
  return {
    manifestVersion: 1,
    sourceId: NAIP_ORTHO_SOURCE_ID,
    tile: {
      stacItemId: NAIP_STAC_ITEM_ID,
      baseTileName: NAIP_TILE_BASE_NAME,
      acquisitionDate: NAIP_ACQUISITION_DATE,
      sourceProductCreationDate: NAIP_PRODUCT_CREATION_DATE,
      imageUrl: NAIP_TILE_IMAGE_URL,
      stacItemUrl: NAIP_STAC_ITEM_URL,
      serviceEndpoint: NAIP_SERVICE_ENDPOINT,
      serviceExportEndpoint: NAIP_SERVICE_EXPORT_ENDPOINT,
      serviceMosaicObjectId: NAIP_SERVICE_MOSAIC_OBJECT_ID,
      crs: "EPSG:26917",
      license: NAIP_LICENSE_NAME,
      raster,
      ...(remote.bytes !== undefined ? { bytes: remote.bytes } : {}),
      ...(remote.etag ? { etag: remote.etag } : {}),
      ...(remote.lastModified ? { lastModified: remote.lastModified } : {}),
    },
    sample: {
      relativePath: expectedSampleRelativePath(plan),
      encoding: NAIP_CACHE_SAMPLE_ENCODING,
      bytes,
      sha256,
      width: plan.width,
      height: plan.height,
      pixelSizeMeters: plan.pixelSizeMeters,
      startCol: plan.startCol,
      startRow: plan.startRow,
      westEasting: plan.westEasting,
      eastEasting: plan.eastEasting,
      southNorthing: plan.southNorthing,
      northNorthing: plan.northNorthing,
    },
    notes: [
      "The sample payload is an exact lossless pixel-window copy from the source RGBNIR COG; it is not a recompressed image.",
      "The full source tile hash is not recorded because the 480 MB COG is accessed by HTTP range requests; source byte count/ETag plus extracted-window SHA-256 are recorded instead.",
      "The cache is regenerable and intentionally excluded from git.",
    ],
  };
}

async function readAndValidateCachedSample(cacheDir: string, manifest: NaipCacheManifest, plan: NaipSamplePlan): Promise<NaipSampleGrid | undefined> {
  const samplePath = cacheFilePath(cacheDir, manifest.sample.relativePath);
  try {
    const info = await stat(samplePath);
    if (!info.isFile() || info.size !== manifest.sample.bytes) return undefined;
    if (
      manifest.sample.relativePath !== expectedSampleRelativePath(plan) ||
      manifest.sample.width !== plan.width ||
      manifest.sample.height !== plan.height ||
      manifest.sample.startCol !== plan.startCol ||
      manifest.sample.startRow !== plan.startRow ||
      manifest.sample.pixelSizeMeters !== plan.pixelSizeMeters ||
      manifest.sample.westEasting !== plan.westEasting ||
      manifest.sample.eastEasting !== plan.eastEasting ||
      manifest.sample.southNorthing !== plan.southNorthing ||
      manifest.sample.northNorthing !== plan.northNorthing
    ) {
      return undefined;
    }
    const bytes = await readFile(samplePath);
    if (sha256Hex(bytes) !== manifest.sample.sha256) return undefined;
    return { plan, data: bytes };
  } catch {
    return undefined;
  }
}

export async function acquireNaipRotundaSample(options: AcquireNaipSampleOptions): Promise<NaipCacheAcquisition> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const openImage = options.openImage ?? (async (url: string) => (await fromUrl(url)).getImage());
  const plan = planNaipRotundaSample(options.worldOrigin);
  const manifestPath = path.join(options.cacheDir, "manifest.v1.json");
  const priorManifest = await readPriorManifest(manifestPath);
  if (!options.forceFetch && priorManifest) {
    const cached = await readAndValidateCachedSample(options.cacheDir, priorManifest, plan);
    if (cached) {
      return {
        cacheDir: options.cacheDir,
        manifestPath,
        manifest: priorManifest,
        samplePath: cacheFilePath(options.cacheDir, priorManifest.sample.relativePath),
        acquiredFrom: "cache",
        totalBytes: priorManifest.sample.bytes,
      };
    }
  }

  const remote = await remoteNaipTileProperties(fetchImpl);
  const image = await openImage(NAIP_TILE_IMAGE_URL);
  const rasterVerification = inspectNaipTileImage(image);
  const extracted = await extractNaipSampleFromImage(image, plan);
  const sha256 = sha256Hex(extracted.data);
  const manifest = makeManifest(plan, extracted.data.byteLength, sha256, remote, rasterVerification);
  const samplePath = cacheFilePath(options.cacheDir, manifest.sample.relativePath);
  await atomicWriteFile(samplePath, extracted.data);
  await writeManifest(manifestPath, manifest);
  return {
    cacheDir: options.cacheDir,
    manifestPath,
    manifest,
    samplePath,
    acquiredFrom: "fetch",
    totalBytes: extracted.data.byteLength,
  };
}

export async function loadNaipSampleFromCache(
  cacheDir: string,
  worldOrigin: { lat: number; lon: number },
): Promise<{ manifest: NaipCacheManifest; sample: NaipSampleGrid; manifestPath: string; samplePath: string }> {
  const manifestPath = path.join(cacheDir, "manifest.v1.json");
  const parsed: unknown = JSON.parse(await readFile(manifestPath, "utf8"));
  if (!isNaipCacheManifest(parsed)) throw new Error(`NAIP cache manifest ${manifestPath} is missing or invalid`);
  const sample = await readAndValidateCachedSample(cacheDir, parsed, planNaipRotundaSample(worldOrigin));
  if (!sample) throw new Error(`NAIP sample cache entry is missing or does not match ${manifestPath}`);
  return {
    manifest: parsed,
    sample,
    manifestPath,
    samplePath: cacheFilePath(cacheDir, parsed.sample.relativePath),
  };
}

export function sampleNaipGridUtm(grid: NaipSampleGrid, easting: number, northing: number, band: number): number | undefined {
  if (!Number.isInteger(band) || band < 0 || band > 3) throw new Error("NAIP band must be an integer in [0,3]");
  const { width, height, pixelSizeMeters, startCol, startRow, sourceOriginEasting, sourceOriginNorthing } = grid.plan;
  const col = (easting - sourceOriginEasting) / pixelSizeMeters - 0.5 - startCol;
  const row = (sourceOriginNorthing - northing) / pixelSizeMeters - 0.5 - startRow;
  if (col < 0 || row < 0 || col > width - 1 || row > height - 1) return undefined;
  const x0 = Math.floor(col);
  const y0 = Math.floor(row);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const tx = col - x0;
  const ty = row - y0;
  const at = (x: number, y: number): number => grid.data[(y * width + x) * 4 + band] ?? 0;
  const north = at(x0, y0) * (1 - tx) + at(x1, y0) * tx;
  const south = at(x0, y1) * (1 - tx) + at(x1, y1) * tx;
  return north * (1 - ty) + south * ty;
}

export function sampleNaipGridLocal(grid: NaipSampleGrid, x: number, z: number, band: number, worldOrigin: { lat: number; lon: number }): number | undefined {
  const utm = localPointToUtm([x, z], worldOrigin);
  return sampleNaipGridUtm(grid, utm.easting, utm.northing, band);
}
