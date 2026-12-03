import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

export type LidarProductKind = "opr-dem" | "mshr" | "laz";
export type LidarTileId = string & { readonly __lidarTileId: unique symbol };

export interface LidarProductDescriptor {
  kind: LidarProductKind;
  tile: LidarTileId;
  url: string;
  relativePath: string;
}

export interface LidarProductProvenance {
  kind: LidarProductKind;
  tile: LidarTileId;
  url: string;
  relativePath: string;
  bytes: number;
  sha256: string;
  etag?: string;
  lastModified?: string;
}

export interface LidarCacheManifest {
  manifestVersion: 1;
  dataset: "VA_Central_D24";
  workUnit: "VA_Central_1_D24";
  products: LidarProductProvenance[];
}

export interface LidarCacheEntry {
  provenance: LidarProductProvenance;
  absolutePath: string;
  acquiredFrom: "cache" | "fetch";
}

export interface LidarCacheAcquisition {
  cacheDir: string;
  manifestPath: string;
  manifest: LidarCacheManifest;
  entries: LidarCacheEntry[];
  totalBytes: number;
  downloadedBytes: number;
  reusedBytes: number;
}

export interface EnsureLidarCacheOptions {
  cacheDir: string;
  tiles: readonly LidarTileId[];
  forceFetch?: boolean;
  fetchImpl?: typeof fetch;
  productDescriptors?: readonly LidarProductDescriptor[];
}

export function parseLidarTileId(value: string): LidarTileId | undefined {
  if (!/^17SQC\d{6}$/.test(value)) return undefined;
  return value as LidarTileId;
}

export function requireLidarTileId(value: string): LidarTileId {
  const parsed = parseLidarTileId(value);
  if (!parsed) throw new Error(`invalid VA_Central_D24 tile id: ${value}`);
  return parsed;
}

export const CENTRAL_LIDAR_TILES: readonly LidarTileId[] = [
  "17SQC180110",
  "17SQC180120",
  "17SQC180130",
  "17SQC190110",
  "17SQC190120",
  "17SQC190130",
  "17SQC200110",
  "17SQC200120",
  "17SQC200130",
].map(requireLidarTileId);

export function compareLidarTileIds(a: LidarTileId, b: LidarTileId): number {
  return a.localeCompare(b);
}

export function lidarProductDescriptors(tiles: readonly LidarTileId[]): LidarProductDescriptor[] {
  const uniqueTiles = [...new Set(tiles)].sort(compareLidarTileIds);
  const descriptors: LidarProductDescriptor[] = [];
  for (const tile of uniqueTiles) {
    descriptors.push({
      kind: "opr-dem",
      tile,
      url: `https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/OPR/Projects/VA_Central_D24/VA_Central_1_D24/TIFF/USGS_OPR_VA_Central_D24_${tile}.tif`,
      relativePath: path.posix.join("opr", `USGS_OPR_VA_Central_D24_${tile}.tif`),
    });
    descriptors.push({
      kind: "mshr",
      tile,
      url: `https://rockyweb.usgs.gov/vdelivery/Datasets/Staged/Elevation/metadata/VA_Central_D24/VA_Central_1_D24/spatial_metadata/contractor_provided/maximum_surface_height_rasters/${tile}.tif`,
      relativePath: path.posix.join("mshr", `${tile}.tif`),
    });
  }
  return descriptors;
}

export function lazProductDescriptors(tiles: readonly LidarTileId[]): LidarProductDescriptor[] {
  return [...new Set(tiles)].sort(compareLidarTileIds).map((tile) => ({
    kind: "laz",
    tile,
    url: `https://rockyweb.usgs.gov/vdelivery/Datasets/Staged/Elevation/LPC/Projects/VA_Central_D24/VA_Central_1_D24/LAZ/USGS_LPC_VA_Central_D24_${tile}.laz`,
    relativePath: path.posix.join("laz", `USGS_LPC_VA_Central_D24_${tile}.laz`),
  }));
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function remoteMetadata(url: string, fetchImpl: typeof fetch): Promise<{ bytes?: number; etag?: string; lastModified?: string }> {
  try {
    const response = await fetchImpl(url, { method: "HEAD" });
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

async function atomicWriteFile(targetPath: string, bytes: Uint8Array): Promise<void> {
  const partPath = `${targetPath}.part`;
  await mkdir(path.dirname(targetPath), { recursive: true });
  await rm(partPath, { force: true });
  await writeFile(partPath, bytes);
  await rm(targetPath, { force: true });
  await rename(partPath, targetPath);
}

async function writeManifest(manifestPath: string, manifest: LidarCacheManifest): Promise<void> {
  const partPath = `${manifestPath}.part`;
  await mkdir(path.dirname(manifestPath), { recursive: true });
  await rm(partPath, { force: true });
  await writeFile(partPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  await rm(manifestPath, { force: true });
  await rename(partPath, manifestPath);
}

function isLidarProductProvenance(value: unknown): value is LidarProductProvenance {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    (record["kind"] === "opr-dem" || record["kind"] === "mshr" || record["kind"] === "laz") &&
    typeof record["tile"] === "string" &&
    typeof record["url"] === "string" &&
    typeof record["relativePath"] === "string" &&
    typeof record["bytes"] === "number" &&
    Number.isFinite(record["bytes"]) &&
    typeof record["sha256"] === "string" &&
    /^[a-f0-9]{64}$/.test(record["sha256"])
  );
}

async function readPriorProvenance(manifestPath: string): Promise<Map<string, LidarProductProvenance>> {
  try {
    const parsed: unknown = JSON.parse(await readFile(manifestPath, "utf8"));
    if (typeof parsed !== "object" || parsed === null || !("products" in parsed) || !Array.isArray(parsed.products)) return new Map();
    const provenance = new Map<string, LidarProductProvenance>();
    for (const product of parsed.products) {
      if (!isLidarProductProvenance(product)) continue;
      provenance.set(`${product.tile}:${product.kind}`, product);
    }
    return provenance;
  } catch {
    return new Map();
  }
}

export async function ensureLidarCache(options: EnsureLidarCacheOptions): Promise<LidarCacheAcquisition> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const manifestPath = path.join(options.cacheDir, "manifest.v1.json");
  const priorProvenance = await readPriorProvenance(manifestPath);
  const entries: LidarCacheEntry[] = [];
  let downloadedBytes = 0;
  let reusedBytes = 0;

  const descriptors = options.productDescriptors ?? lidarProductDescriptors(options.tiles);
  for (const descriptor of descriptors) {
    const absolutePath = path.join(options.cacheDir, ...descriptor.relativePath.split("/"));
    let bytes: Uint8Array;
    let acquiredFrom: LidarCacheEntry["acquiredFrom"];
    let remote: { bytes?: number; etag?: string; lastModified?: string } = {};

    if (!options.forceFetch) {
      try {
        const info = await stat(absolutePath);
        if (info.isFile() && info.size > 0) {
          bytes = await readFile(absolutePath);
          const prior = priorProvenance.get(`${descriptor.tile}:${descriptor.kind}`);
          if (prior && (prior.bytes !== bytes.byteLength || prior.sha256 !== sha256Hex(bytes))) {
            throw new Error("cache entry digest does not match the prior manifest");
          }
          acquiredFrom = "cache";
          reusedBytes += bytes.byteLength;
        } else {
          throw new Error("cache entry is not a non-empty file");
        }
      } catch {
        remote = await remoteMetadata(descriptor.url, fetchImpl);
        const response = await fetchImpl(descriptor.url);
        if (!response.ok) throw new Error(`failed to download ${descriptor.url}: HTTP ${response.status}`);
        bytes = new Uint8Array(await response.arrayBuffer());
        if (remote.bytes !== undefined && bytes.byteLength !== remote.bytes) {
          throw new Error(`downloaded ${descriptor.relativePath} byte count ${bytes.byteLength} did not match HEAD ${remote.bytes}`);
        }
        await atomicWriteFile(absolutePath, bytes);
        acquiredFrom = "fetch";
        downloadedBytes += bytes.byteLength;
      }
    } else {
      remote = await remoteMetadata(descriptor.url, fetchImpl);
      const response = await fetchImpl(descriptor.url);
      if (!response.ok) throw new Error(`failed to download ${descriptor.url}: HTTP ${response.status}`);
      bytes = new Uint8Array(await response.arrayBuffer());
      if (remote.bytes !== undefined && bytes.byteLength !== remote.bytes) {
        throw new Error(`downloaded ${descriptor.relativePath} byte count ${bytes.byteLength} did not match HEAD ${remote.bytes}`);
      }
      await atomicWriteFile(absolutePath, bytes);
      acquiredFrom = "fetch";
      downloadedBytes += bytes.byteLength;
    }

    const prior = priorProvenance.get(`${descriptor.tile}:${descriptor.kind}`);
    const etag = remote.etag ?? prior?.etag;
    const lastModified = remote.lastModified ?? prior?.lastModified;
    entries.push({
      provenance: {
        kind: descriptor.kind,
        tile: descriptor.tile,
        url: descriptor.url,
        relativePath: descriptor.relativePath,
        bytes: bytes.byteLength,
        sha256: sha256Hex(bytes),
        ...(etag ? { etag } : {}),
        ...(lastModified ? { lastModified } : {}),
      },
      absolutePath,
      acquiredFrom,
    });
  }

  const manifest: LidarCacheManifest = {
    manifestVersion: 1,
    dataset: "VA_Central_D24",
    workUnit: "VA_Central_1_D24",
    products: entries.map((entry) => entry.provenance),
  };
  await writeManifest(manifestPath, manifest);

  return {
    cacheDir: options.cacheDir,
    manifestPath,
    manifest,
    entries,
    totalBytes: entries.reduce((sum, entry) => sum + entry.provenance.bytes, 0),
    downloadedBytes,
    reusedBytes,
  };
}

export async function ensureLazCache(options: EnsureLidarCacheOptions): Promise<LidarCacheAcquisition> {
  return ensureLidarCache({
    ...options,
    productDescriptors: lazProductDescriptors(options.tiles),
  });
}
