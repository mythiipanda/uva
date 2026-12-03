import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  acquireUsgsTerrain,
  bakeTerrainFromBsq,
  elevationRequestUrl,
  expectedBsqByteLength,
  fillNodata,
  parseBsqFloat32,
  planTerrainGrid,
  USGS_3DEP_ATTRIBUTION,
  type TerrainGridSpec,
} from "../scripts/lib/elevation";
import { emptyWorldSnapshot, validateWorldSnapshot } from "../scripts/lib/world-schema";
import { markQuantizedHeightStorage } from "../src/game/world/terrain-height-storage";

const ORIGIN = { lat: 38.03564, lon: -78.50339 };

function encodeBsq(cols: number, rows: number, values: readonly number[], invalidIndexes: ReadonlySet<number> = new Set()): Uint8Array {
  const count = cols * rows;
  const dataBytes = count * 4;
  const out = new Uint8Array(expectedBsqByteLength(cols, rows));
  const view = new DataView(out.buffer);
  for (let index = 0; index < count; index += 1) {
    view.setFloat32(index * 4, values[index] ?? Number.NaN, true);
    if (!invalidIndexes.has(index)) {
      out[dataBytes + Math.floor(index / 8)]! |= 1 << (7 - (index % 8));
    }
  }
  return out;
}

function specFor(cols: number, rows: number, originX: number, originZ: number, cellSize = 10): TerrainGridSpec {
  return {
    cellSize,
    margin: 0,
    originX,
    originZ,
    cols,
    rows,
    nodeWestLon: 0,
    nodeSouthLat: 0,
    nodeEastLon: 0,
    nodeNorthLat: 0,
    bboxWest: 0,
    bboxSouth: 0,
    bboxEast: 0,
    bboxNorth: 0,
  };
}

describe("USGS 3DEP elevation acquisition helpers", () => {
  it("parses little-endian float32 BSQ in north-to-south row order", () => {
    const northRow = [30, 20, 10];
    const southRow = [3, 2, 1];
    const rasterOrder = [...northRow, ...southRow];
    const bytes = encodeBsq(3, 2, rasterOrder);

    const parsed = parseBsqFloat32(bytes, 3, 2);
    expect(parsed.nodataCount).toBe(0);
    expect(parsed.heights).toEqual(rasterOrder);
    expect(parsed.heights).toEqual([...northRow, ...southRow]);
  });

  it("uses the most-significant mask bit first and nearest-valid filling for nodata", () => {
    const bytes = encodeBsq(2, 1, [100, 110], new Set([0]));
    const parsed = parseBsqFloat32(bytes, 2, 1);
    expect(parsed.nodataCount).toBe(1);
    expect(parsed.heights[0]).toBeNaN();
    expect(parsed.heights[1]).toBeCloseTo(110);

    const filled = fillNodata(parsed.heights, 2, 1);
    expect(filled.filledCount).toBe(1);
    expect(filled.heights).toEqual([110, 110]);
  });

  it("treats implausible sentinel values as nodata even when the mask marks them valid", () => {
    const bytes = encodeBsq(2, 1, [-99999, 110]);
    const parsed = parseBsqFloat32(bytes, 2, 1);
    expect(parsed.nodataCount).toBe(1);
    expect(fillNodata(parsed.heights, 2, 1).heights).toEqual([110, 110]);
  });

  it("rejects malformed payloads and rasters with no valid samples", () => {
    expect(() => parseBsqFloat32(new Uint8Array(3), 2, 2)).toThrow(/expected/);
    const allInvalid = encodeBsq(2, 2, [100, 100, 100, 100], new Set([0, 1, 2, 3]));
    expect(() => bakeTerrainFromBsq(allInvalid, specFor(2, 2, 0, 0))).toThrow(/no valid samples/);
  });

  it("bakes origin-relative decimeter heights while proving raster row orientation", () => {
    // North-to-south source rows for elevation = 150 + 0.2x + 0.5z on a 3×3,
    // 10m lattice centered on the Rotunda local origin.
    const rasterOrder = [
      143, 145, 147,
      148, 150, 152,
      153, 155, 157,
    ];
    const result = bakeTerrainFromBsq(encodeBsq(3, 3, rasterOrder), specFor(3, 3, -10, -10));

    expect(result.report.originElevation).toBeCloseTo(150, 4);
    expect(result.terrain.heights).toEqual([
      -7, -5, -3,
      -2, 0, 2,
      3, 5, 7,
    ]);
    expect(result.report.minHeight).toBe(-7);
    expect(result.report.maxHeight).toBe(7);
  });

  it("plans node-centered export requests covering padded world bounds", () => {
    const spec = planTerrainGrid({ minX: -15, minZ: -25, maxX: 15, maxZ: 25 }, ORIGIN, 10, 10);
    expect(spec.originX).toBe(-30);
    expect(spec.originZ).toBe(-40);
    expect(spec.cols).toBe(7);
    expect(spec.rows).toBe(9);

    const lonStep = (spec.nodeEastLon - spec.nodeWestLon) / (spec.cols - 1);
    const latStep = (spec.nodeNorthLat - spec.nodeSouthLat) / (spec.rows - 1);
    expect(spec.nodeWestLon - spec.bboxWest).toBeCloseTo(lonStep / 2, 12);
    expect(spec.bboxEast - spec.nodeEastLon).toBeCloseTo(lonStep / 2, 12);
    expect(spec.nodeSouthLat - spec.bboxSouth).toBeCloseTo(latStep / 2, 12);
    expect(spec.bboxNorth - spec.nodeNorthLat).toBeCloseTo(latStep / 2, 12);

    const url = new URL(elevationRequestUrl(spec));
    expect(url.searchParams.get("bboxSR")).toBe("4326");
    expect(url.searchParams.get("imageSR")).toBe("4326");
    expect(url.searchParams.get("size")).toBe("7,9");
    expect(url.searchParams.get("format")).toBe("bsq");
    expect(url.searchParams.get("pixelType")).toBe("F32");
    expect(url.searchParams.get("interpolation")).toBe("RSP_BilinearInterpolation");
    expect(url.searchParams.get("adjustAspectRatio")).toBe("false");
    expect(url.searchParams.get("bbox")).toBe(
      [spec.bboxWest, spec.bboxSouth, spec.bboxEast, spec.bboxNorth].map((value) => value.toFixed(9)).join(","),
    );
  });

  it("caches raw BSQ responses and reuses them without another network request", async () => {
    const cacheDir = await mkdtemp(path.join(os.tmpdir(), "uva-elevation-test-"));
    try {
      const bytes = encodeBsq(3, 3, new Array(9).fill(100));
      let calls = 0;
      const fetchImpl: typeof fetch = async () => {
        calls += 1;
        return new Response(new Uint8Array(bytes).buffer, { status: 200 });
      };
      const options = {
        bounds: { minX: 0, minZ: 0, maxX: 20, maxZ: 20 },
        origin: ORIGIN,
        cacheDir,
        cellSize: 10,
        margin: 0,
        fetchImpl,
      };

      const first = await acquireUsgsTerrain(options);
      expect(first.source).toBe("fetch");
      expect(calls).toBe(1);
      expect(first.terrain.heights).toEqual(new Array(9).fill(0));
      const cachedFiles = await readdir(cacheDir);
      expect(cachedFiles.filter((file) => file.endsWith(".bsq"))).toHaveLength(1);

      const second = await acquireUsgsTerrain(options);
      expect(second.source).toBe("cache");
      expect(calls).toBe(1);
      expect(second.terrain).toEqual(first.terrain);
    } finally {
      await rm(cacheDir, { recursive: true, force: true });
    }
  });
});

describe("terrain snapshot validation", () => {
  function validTerrainWorld() {
    const world = emptyWorldSnapshot();
    world.bounds = { minX: -15, minZ: -15, maxX: 15, maxZ: 15 };
    world.attribution = `${world.attribution}; ${USGS_3DEP_ATTRIBUTION}`;
    world.terrain = {
      cellSize: 10,
      originX: -20,
      originZ: -20,
      cols: 5,
      rows: 5,
      heights: new Array(25).fill(0),
    };
    return world;
  }

  it("accepts a finite origin-relative terrain grid that covers the world", () => {
    expect(validateWorldSnapshot(validTerrainWorld())).toEqual([]);
  });

  it("flags inconsistent dimensions, non-finite heights, missing coverage, and non-zero origins", () => {
    const wrongCount = validTerrainWorld();
    wrongCount.terrain!.heights = wrongCount.terrain!.heights.slice(0, -1);
    expect(validateWorldSnapshot(wrongCount).some((error) => error.includes("height count"))).toBe(true);

    const nonFinite = validTerrainWorld();
    nonFinite.terrain!.heights[0] = Number.NaN;
    expect(validateWorldSnapshot(nonFinite).some((error) => error.includes("non-finite"))).toBe(true);

    const missingCoverage = validTerrainWorld();
    missingCoverage.bounds.maxX = 30;
    expect(validateWorldSnapshot(missingCoverage).some((error) => error.includes("coverage"))).toBe(true);

    const nonZeroOrigin = validTerrainWorld();
    nonZeroOrigin.terrain!.heights = new Array(25).fill(5);
    expect(validateWorldSnapshot(nonZeroOrigin).some((error) => error.includes("approximately zero"))).toBe(true);

    const missingAttribution = validTerrainWorld();
    missingAttribution.attribution = "© OpenStreetMap contributors";
    expect(validateWorldSnapshot(missingAttribution).some((error) => error.includes("3DEP attribution"))).toBe(true);

    const badRelief = validTerrainWorld();
    badRelief.landmarks.push({
      id: "old-cabell-hall",
      name: "Old Cabell Hall",
      position: [0, -10],
      radius: 10,
      category: "academic",
      description: "spot check fixture",
    });
    expect(validateWorldSnapshot(badRelief).some((error) => error.includes("relief spot check old-cabell-hall"))).toBe(true);
  });

  it("flags implausible origin-relative elevation ranges and non-decimeter heights", () => {
    const outOfRange = validTerrainWorld();
    outOfRange.terrain!.heights[0] = -120;
    expect(validateWorldSnapshot(outOfRange).some((error) => error.includes("elevation range"))).toBe(true);

    const unquantized = validTerrainWorld();
    unquantized.terrain!.heights[1] = 0.123;
    expect(validateWorldSnapshot(unquantized).some((error) => error.includes("decimeters"))).toBe(true);
  });

  it("validates quantized float32 storage using authoritative recovered heights", () => {
    const world = validTerrainWorld();
    const heights = Float32Array.from(world.terrain!.heights);
    heights[1] = 80.1;
    markQuantizedHeightStorage(heights, 10);
    world.terrain!.heights = heights;
    expect(Math.abs(Math.fround(80.1) * 10 - Math.round(Math.fround(80.1) * 10))).toBeGreaterThan(1e-5);
    expect(validateWorldSnapshot(world).some((error) => error.includes("decimeters"))).toBe(false);
  });
});
