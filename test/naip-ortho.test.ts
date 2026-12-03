import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { GeoTIFFImage } from "geotiff";
import type { WorldBuilding } from "../src/types/world";
import { footprintEdgeSamples, scanAlignmentShifts } from "../scripts/lib/naip-alignment";
import {
  acquireNaipRotundaSample,
  NAIP_ACQUISITION_DATE,
  NAIP_CACHE_SAMPLE_ENCODING,
  NAIP_SERVICE_EXPORT_ENDPOINT,
  NAIP_SERVICE_MOSAIC_OBJECT_ID,
  NAIP_TILE_BASE_NAME,
  NAIP_TILE_IMAGE_URL,
  planNaipRotundaSample,
  sampleNaipGridUtm,
  type NaipSampleGrid,
} from "../scripts/lib/naip-ortho";
import { encodeIndexedPng } from "../scripts/lib/naip-overlay";

const ROTUNDA_ORIGIN = { lat: 38.03564, lon: -78.50339 };

function fakeTileImage(): GeoTIFFImage {
  const image = {
    getWidth: () => 10120,
    getHeight: () => 12470,
    getSamplesPerPixel: () => 4,
    getOrigin: () => [713640, 4215900, 0],
    getResolution: () => [0.6, -0.6, 0],
    getGeoKeys: () => ({ ProjectedCSTypeGeoKey: 26917, GTCitationGeoKey: "NAD83 / UTM zone 17N" }),
    getBoundingBox: () => [713640, 4208418, 719712, 4215900],
    readRasters: async ({ window }: { window: [number, number, number, number] }) => {
      const width = window[2] - window[0];
      const height = window[3] - window[1];
      const raster = new Uint8Array(width * height * 4) as Uint8Array & { width: number; height: number };
      for (let index = 0; index < raster.length; index += 1) raster[index] = (index * 31 + 17) % 251;
      raster.width = width;
      raster.height = height;
      return raster;
    },
  };
  return image as unknown as GeoTIFFImage;
}

function fakeFetch(calls: string[]): typeof fetch {
  return async (input, init) => {
    const url = String(input);
    calls.push(`${init?.method ?? "GET"} ${url}`);
    if (init?.method === "HEAD" && url === NAIP_TILE_IMAGE_URL) {
      return new Response(null, {
        status: 200,
        headers: {
          "content-length": "480809930",
          etag: "0xTEST",
          "last-modified": "Sun, 12 Jan 2025 17:02:08 GMT",
        },
      });
    }
    return new Response(null, { status: 404 });
  };
}

describe("NAIP Rotunda ortho pipeline foundation", () => {
  it("plans the exact fixed tile window in source pixel coordinates", () => {
    const plan = planNaipRotundaSample(ROTUNDA_ORIGIN);
    expect(NAIP_TILE_BASE_NAME).toBe("m_3807860_se_17_060_20231023");
    expect(NAIP_ACQUISITION_DATE).toBe("2023-10-23");
    expect(NAIP_SERVICE_MOSAIC_OBJECT_ID).toBe(202828);
    expect(plan.width).toBe(1068);
    expect(plan.height).toBe(1068);
    expect(plan.startCol).toBe(8576);
    expect(plan.startRow).toBe(4779);
    expect(plan.pixelSizeMeters).toBe(0.6);
    expect(plan.westEasting).toBeCloseTo(718785.6, 6);
    expect(plan.eastEasting).toBeCloseTo(719426.4, 6);
    expect(plan.southNorthing).toBeCloseTo(4212391.8, 6);
    expect(plan.northNorthing).toBeCloseTo(4213032.6, 6);
    expect(plan.endColExclusive).toBeLessThanOrEqual(10120);
    expect(plan.endRowExclusive).toBeLessThanOrEqual(12470);
  });

  it("samples interleaved RGBNIR source pixels bilinearly in north-to-south row order", () => {
    const grid: NaipSampleGrid = {
      plan: {
        centerLocal: [0, 0],
        centerUtm: { easting: 1001, northing: 1999 },
        radiusMeters: 1,
        width: 2,
        height: 2,
        startCol: 10,
        startRow: 20,
        endColExclusive: 12,
        endRowExclusive: 22,
        centerCol: 10.5,
        centerRow: 20.5,
        pixelSizeMeters: 1,
        sourceOriginEasting: 1000,
        sourceOriginNorthing: 2000,
        westEasting: 1010,
        eastEasting: 1012,
        southNorthing: 1978,
        northNorthing: 1980,
      },
      data: new Uint8Array([
        10, 20, 30, 40,
        20, 30, 40, 50,
        30, 40, 50, 60,
        40, 50, 60, 70,
      ]),
    };
    expect(sampleNaipGridUtm(grid, 1010.5, 1979.5, 0)).toBe(10);
    expect(sampleNaipGridUtm(grid, 1011.5, 1979.5, 0)).toBe(20);
    expect(sampleNaipGridUtm(grid, 1010.5, 1978.5, 0)).toBe(30);
    expect(sampleNaipGridUtm(grid, 1011, 1979, 0)).toBe(25);
    expect(sampleNaipGridUtm(grid, 1011, 1979, 3)).toBe(55);
    expect(sampleNaipGridUtm(grid, 1000, 1979, 0)).toBeUndefined();
  });

  it("acquires atomically, records source and payload hashes, reuses valid cache, and refetches corruption", async () => {
    const cacheDir = await mkdtemp(path.join(os.tmpdir(), "uva-naip-cache-test-"));
    try {
      const calls: string[] = [];
      let opens = 0;
      const openImage = async (url: string) => {
        opens += 1;
        expect(url).toBe(NAIP_TILE_IMAGE_URL);
        return fakeTileImage();
      };
      const first = await acquireNaipRotundaSample({ cacheDir, worldOrigin: ROTUNDA_ORIGIN, fetchImpl: fakeFetch(calls), openImage });
      expect(first.acquiredFrom).toBe("fetch");
      expect(first.manifest.sample.encoding).toBe(NAIP_CACHE_SAMPLE_ENCODING);
      expect(first.manifest.sample.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(first.manifest.tile.bytes).toBe(480809930);
      expect(first.manifest.tile.etag).toBe("0xTEST");
      expect(first.manifest.tile.raster.epsg).toBe(26917);
      expect(opens).toBe(1);

      const second = await acquireNaipRotundaSample({ cacheDir, worldOrigin: ROTUNDA_ORIGIN, fetchImpl: fakeFetch(calls), openImage });
      expect(second.acquiredFrom).toBe("cache");
      expect(opens).toBe(1);
      expect(second.manifest).toEqual(first.manifest);

      await writeFile(second.samplePath, new Uint8Array([1, 2, 3]));
      const third = await acquireNaipRotundaSample({ cacheDir, worldOrigin: ROTUNDA_ORIGIN, fetchImpl: fakeFetch(calls), openImage });
      expect(third.acquiredFrom).toBe("fetch");
      expect(opens).toBe(2);
      expect(third.manifest.sample.sha256).toBe(first.manifest.sample.sha256);

      const tampered = structuredClone(third.manifest) as typeof third.manifest;
      tampered.tile.baseTileName = "tampered-tile-name";
      await writeFile(third.manifestPath, `${JSON.stringify(tampered, null, 2)}\n`);
      const fourth = await acquireNaipRotundaSample({ cacheDir, worldOrigin: ROTUNDA_ORIGIN, fetchImpl: fakeFetch(calls), openImage });
      expect(fourth.acquiredFrom).toBe("fetch");
      expect(opens).toBe(3);
      expect(fourth.manifest.tile.baseTileName).toBe(NAIP_TILE_BASE_NAME);
      expect(fourth.manifest.sample.sha256).toBe(first.manifest.sample.sha256);
    } finally {
      await rm(cacheDir, { recursive: true, force: true });
    }
  }, 30_000);

  it("evaluates footprint edge contrast and scans the complete deterministic shift grid", () => {
    const building: WorldBuilding = {
      id: "test-building",
      footprint: [
        [-10, -10],
        [10, -10],
        [10, 10],
        [-10, 10],
      ],
      height: 8,
      kind: "academic",
      roof: "flat",
      material: "brick",
    };
    const samples = footprintEdgeSamples(building);
    expect(samples.length).toBeGreaterThan(20);
    const sampler = (x: number, z: number): number => (z > -10 ? 220 : 30);
    const scan = scanAlignmentShifts(samples, sampler, "rgb", { min: -1.5, max: 1.5, step: 0.3 });
    expect(scan.evaluatedShiftCount).toBe(121);
    expect(scan.zero.shiftX).toBe(0);
    expect(scan.zero.shiftZ).toBe(0);
    expect(scan.best.score).toBeGreaterThanOrEqual(scan.zero.score);
    expect(scan.zero.score).toBeGreaterThan(0);
    expect(scan.medianScore).toBeGreaterThanOrEqual(0);
    expect(scan.peakToMedianRatio).toBeGreaterThanOrEqual(1);
  });

  it("keeps the committed evidence compact, licensed, georeferenced, and within one-pixel alignment residuals", async () => {
    const report = JSON.parse(await readFile("data/reports/naip-ortho-evidence.v1.json", "utf8")) as {
      source: {
        license: { name: string; terms: string };
        exactTile: { baseTileName: string; acquisitionDate: string; imageUrl: string };
        service: { exportEndpoint: string };
      };
      derivedEvidenceUse: { attributionText: string; redistributionConstraints: string[] };
      cache: { rawImageryCommitted: boolean; sampleSha256: string; canonicalCacheBytesNotCommitted: number };
      tileVerification: { crs: string; pixelSizeMeters: number; samplesPerPixel: number };
      terrainCrossCheck: {
        probeCount: number;
        probesInsideLattice: number;
        finiteProbeHeightCount: number;
        alignmentCandidateCount: number;
        approximateFootprintToSampleEdgeMarginMeters: number;
      };
      alignment: {
        coarse: { rgb: { zeroRank: number; zeroScoreToMedianRatio: number } };
        fineBestOffsets: { rgb: [number, number]; ndvi: [number, number] };
      };
      derivedArtifacts: Array<{ path: string; bytes?: number; sha256?: string }>;
    };
    expect(report.source.license.name).toBe("US Government public domain");
    expect(report.source.license.terms).toContain("public domain");
    expect(report.derivedEvidenceUse.attributionText).toContain("OpenStreetMap data © OpenStreetMap contributors under ODbL");
    expect(report.derivedEvidenceUse.attributionText).toContain("USGS 3DEP terrain evidence");
    expect(report.derivedEvidenceUse.redistributionConstraints.length).toBeGreaterThanOrEqual(3);
    expect(report.source.exactTile.baseTileName).toBe(NAIP_TILE_BASE_NAME);
    expect(report.source.exactTile.acquisitionDate).toBe("2023-10-23");
    expect(report.source.exactTile.imageUrl).toBe(NAIP_TILE_IMAGE_URL);
    expect(report.source.service.exportEndpoint).toBe(NAIP_SERVICE_EXPORT_ENDPOINT);
    expect(report.cache.rawImageryCommitted).toBe(false);
    expect(report.cache.sampleSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(report.cache.canonicalCacheBytesNotCommitted).toBeLessThan(5_000_000);
    expect(report.tileVerification.crs).toBe("EPSG:26917");
    expect(report.tileVerification.pixelSizeMeters).toBe(0.6);
    expect(report.tileVerification.samplesPerPixel).toBe(4);
    expect(report.terrainCrossCheck.probeCount).toBe(25);
    expect(report.terrainCrossCheck.probesInsideLattice).toBe(25);
    expect(report.terrainCrossCheck.finiteProbeHeightCount).toBe(25);
    expect(report.terrainCrossCheck.alignmentCandidateCount).toBe(76);
    expect(report.terrainCrossCheck.approximateFootprintToSampleEdgeMarginMeters).toBeGreaterThan(30);
    expect(report.alignment.coarse.rgb.zeroRank).toBe(1);
    expect(report.alignment.coarse.rgb.zeroScoreToMedianRatio).toBeGreaterThan(1.5);
    for (const offset of [...report.alignment.fineBestOffsets.rgb, ...report.alignment.fineBestOffsets.ndvi]) {
      expect(Math.abs(offset)).toBeLessThanOrEqual(0.6);
    }

    const overlayArtifact = report.derivedArtifacts.find((artifact) => artifact.path === "data/reports/naip-ortho-alignment-v1.png");
    expect(overlayArtifact?.bytes).toBeLessThan(100_000);
    expect(overlayArtifact?.sha256).toMatch(/^[a-f0-9]{64}$/);
    const overlay = await readFile("data/reports/naip-ortho-alignment-v1.png");
    expect([...overlay.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(overlay.byteLength).toBe(overlayArtifact?.bytes);
  });

  it("encodes valid indexed PNG evidence without external dependencies", () => {
    const png = encodeIndexedPng(1, 1, [{ r: 0, g: 0, b: 0 }], new Uint8Array([0]));
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(png.byteLength).toBeGreaterThan(50);
  });
});
