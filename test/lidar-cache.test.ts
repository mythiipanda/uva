import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CENTRAL_LIDAR_TILES,
  ensureLazCache,
  ensureLidarCache,
  lazProductDescriptors,
  lidarProductDescriptors,
  parseLidarTileId,
  requireLidarTileId,
  sha256Hex,
} from "../scripts/lib/lidar-cache";

function testPayload(label: string): Uint8Array {
  return new TextEncoder().encode(`lidar-test:${label}`);
}

function fetchForPayloads(payloads: Map<string, Uint8Array>, calls: string[]): typeof fetch {
  return async (input, init) => {
    const url = String(input);
    calls.push(`${init?.method ?? "GET"} ${url}`);
    const payload = payloads.get(url);
    if (!payload) return new Response(null, { status: 404 });
    if (init?.method === "HEAD") {
      return new Response(null, {
        status: 200,
        headers: {
          "content-length": String(payload.byteLength),
          etag: `"test-${payload.byteLength}"`,
          "last-modified": "Tue, 27 Jan 2026 13:40:38 GMT",
        },
      });
    }
    const body = new ArrayBuffer(payload.byteLength);
    new Uint8Array(body).set(payload);
    return new Response(body, { status: 200 });
  };
}

describe("VA_Central_D24 lidar cache acquisition", () => {
  it("defines deterministic central tile descriptors with bounded raster products only", () => {
    const descriptors = lidarProductDescriptors(CENTRAL_LIDAR_TILES);
    expect(descriptors).toHaveLength(18);
    expect(new Set(descriptors.map((descriptor) => descriptor.tile)).size).toBe(9);
    expect(descriptors.every((descriptor) => descriptor.kind === "opr-dem" || descriptor.kind === "mshr")).toBe(true);
    expect(descriptors.some((descriptor) => descriptor.url.toLowerCase().includes(".laz"))).toBe(false);
    expect(descriptors.map((descriptor) => descriptor.tile)).toEqual([...descriptors.map((descriptor) => descriptor.tile)].sort());
    expect(descriptors.filter((descriptor) => descriptor.tile === "17SQC180110").map((descriptor) => descriptor.kind)).toEqual(["opr-dem", "mshr"]);
    expect(descriptors[0]?.url).toBe(
      "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/OPR/Projects/VA_Central_D24/VA_Central_1_D24/TIFF/USGS_OPR_VA_Central_D24_17SQC180110.tif",
    );
  });

  it("defines selective LAZ descriptors separately from the raster cache products", () => {
    const descriptors = lazProductDescriptors([requireLidarTileId("17SQC190120"), requireLidarTileId("17SQC180120")]);
    expect(descriptors).toHaveLength(2);
    expect(descriptors.map((descriptor) => descriptor.tile)).toEqual(["17SQC180120", "17SQC190120"]);
    expect(descriptors.every((descriptor) => descriptor.kind === "laz")).toBe(true);
    expect(descriptors[0]?.url).toBe(
      "https://rockyweb.usgs.gov/vdelivery/Datasets/Staged/Elevation/LPC/Projects/VA_Central_D24/VA_Central_1_D24/LAZ/USGS_LPC_VA_Central_D24_17SQC180120.laz",
    );
    expect(descriptors[0]?.relativePath).toBe("laz/USGS_LPC_VA_Central_D24_17SQC180120.laz");
  });

  it("validates tile id syntax at the boundary", () => {
    expect(parseLidarTileId("17SQC190120")).toBe("17SQC190120");
    expect(parseLidarTileId("17sqc190120")).toBeUndefined();
    expect(parseLidarTileId("17SQC19012")).toBeUndefined();
    expect(() => requireLidarTileId("not-a-tile")).toThrow(/invalid/);
  });

  it("downloads atomically, records provenance, and reuses byte-identical cache entries without network", async () => {
    const cacheDir = await mkdtemp(path.join(os.tmpdir(), "uva-lidar-cache-test-"));
    try {
      const tile = requireLidarTileId("17SQC190120");
      const descriptors = lidarProductDescriptors([tile]);
      const payloads = new Map(descriptors.map((descriptor) => [descriptor.url, testPayload(descriptor.kind)]));
      const calls: string[] = [];
      const fetchImpl = fetchForPayloads(payloads, calls);

      const first = await ensureLidarCache({ cacheDir, tiles: [tile], fetchImpl });
      expect(first.entries.every((entry) => entry.acquiredFrom === "fetch")).toBe(true);
      expect(first.downloadedBytes).toBe(first.totalBytes);
      expect(calls.filter((call) => call.startsWith("GET"))).toHaveLength(2);
      const firstManifest = await readFile(first.manifestPath, "utf8");
      const firstParsed = JSON.parse(firstManifest) as { products: Array<{ sha256: string; etag?: string }> };
      expect(firstParsed.products).toHaveLength(2);
      expect(firstParsed.products.every((product) => /^[a-f0-9]{64}$/.test(product.sha256) && product.etag !== undefined)).toBe(true);

      const second = await ensureLidarCache({ cacheDir, tiles: [tile], fetchImpl });
      expect(second.entries.every((entry) => entry.acquiredFrom === "cache")).toBe(true);
      expect(second.downloadedBytes).toBe(0);
      expect(second.reusedBytes).toBe(second.totalBytes);
      expect(calls.filter((call) => call.startsWith("GET"))).toHaveLength(2);
      expect(await readFile(second.manifestPath, "utf8")).toBe(firstManifest);
      for (const entry of second.entries) {
        expect(entry.provenance.sha256).toBe(sha256Hex(await readFile(entry.absolutePath)));
      }

      const corrupted = second.entries[0];
      if (!corrupted) throw new Error("missing first cache entry");
      await writeFile(corrupted.absolutePath, new TextEncoder().encode("corrupt"));
      const third = await ensureLidarCache({ cacheDir, tiles: [tile], fetchImpl });
      expect(third.entries.find((entry) => entry.provenance.kind === corrupted.provenance.kind)?.acquiredFrom).toBe("fetch");
      expect(calls.filter((call) => call.startsWith("GET"))).toHaveLength(3);
      expect(third.manifest).toEqual(first.manifest);
    } finally {
      await rm(cacheDir, { recursive: true, force: true });
    }
  });

  it("downloads and reuses LAZ products without raster fan-out", async () => {
    const cacheDir = await mkdtemp(path.join(os.tmpdir(), "uva-laz-cache-test-"));
    try {
      const tile = requireLidarTileId("17SQC180120");
      const descriptors = lazProductDescriptors([tile]);
      const payloads = new Map(descriptors.map((descriptor) => [descriptor.url, testPayload(descriptor.kind)]));
      const calls: string[] = [];
      const fetchImpl = fetchForPayloads(payloads, calls);

      const first = await ensureLazCache({ cacheDir, tiles: [tile], fetchImpl });
      expect(first.entries).toHaveLength(1);
      expect(first.entries[0]?.provenance.kind).toBe("laz");
      expect(first.entries[0]?.acquiredFrom).toBe("fetch");
      expect(calls.filter((call) => call.startsWith("GET"))).toHaveLength(1);

      const second = await ensureLazCache({ cacheDir, tiles: [tile], fetchImpl });
      expect(second.entries[0]?.acquiredFrom).toBe("cache");
      expect(second.reusedBytes).toBe(testPayload("laz").byteLength);
      expect(calls.filter((call) => call.startsWith("GET"))).toHaveLength(1);
    } finally {
      await rm(cacheDir, { recursive: true, force: true });
    }
  });

  it("ignores stale partial files and replaces empty or incomplete cache entries", async () => {
    const cacheDir = await mkdtemp(path.join(os.tmpdir(), "uva-lidar-cache-resume-test-"));
    try {
      const tile = requireLidarTileId("17SQC190120");
      const descriptors = lidarProductDescriptors([tile]);
      const opr = descriptors.find((descriptor) => descriptor.kind === "opr-dem");
      if (!opr) throw new Error("missing OPR descriptor");
      const target = path.join(cacheDir, ...opr.relativePath.split("/"));
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(`${target}.part`, new TextEncoder().encode("partial"));
      const payloads = new Map(descriptors.map((descriptor) => [descriptor.url, testPayload(descriptor.kind)]));
      const calls: string[] = [];
      const result = await ensureLidarCache({ cacheDir, tiles: [tile], fetchImpl: fetchForPayloads(payloads, calls) });
      const oprEntry = result.entries.find((entry) => entry.provenance.kind === "opr-dem");
      expect(oprEntry).toBeDefined();
      expect([...(await readFile(target))]).toEqual([...testPayload("opr-dem")]);
      const cacheFiles = await readdir(path.dirname(target));
      expect(cacheFiles.some((file) => file.endsWith(".part"))).toBe(false);
      expect(calls.filter((call) => call.startsWith("GET"))).toHaveLength(2);
    } finally {
      await rm(cacheDir, { recursive: true, force: true });
    }
  });
});
