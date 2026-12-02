import { describe, expect, it } from "vitest";
import { requireLidarTileId } from "../scripts/lib/lidar-cache";
import {
  attachOsmTreeMatches,
  buildNdsmMosaic,
  createNdsmTile,
  extractBuildingMeasurement,
  extractTreeCanopyCandidates,
  localPointToUtm,
  quantileSorted,
  samplePolygonNdsm,
  utmToLocalPoint,
  validateExtractionResults,
  wgs84ToUtm17n,
  type LocalBuildingInput,
  type NdsmTileResult,
  type TreeCanopyCandidate,
  type UtmPolygon,
} from "../scripts/lib/lidar-objects";
import { createRasterGrid, type RasterGrid } from "../scripts/lib/lidar-raster";

const ORIGIN = { lat: 38.03564, lon: -78.50339 };
const ROTUNDA_UTM = { easting: 719106.4165287134, northing: 4212711.725046361 };

function raster(width: number, height: number, values: readonly number[], options: Partial<RasterGrid> = {}): RasterGrid {
  return createRasterGrid({
    width,
    height,
    originX: options.originX ?? 719000,
    originY: options.originY ?? 4213000,
    pixelWidth: options.pixelWidth ?? 1,
    pixelHeight: options.pixelHeight ?? 1,
    nodata: options.nodata === undefined ? -999999 : options.nodata,
    data: Float32Array.from(values),
  });
}

function ndsmResult(width: number, height: number, originX: number, originY: number, fill: number): NdsmTileResult {
  return {
    grid: raster(width, height, new Array(width * height).fill(fill), { originX, originY, nodata: null }),
    diagnostics: {
      validCellCount: width * height,
      invalidCellCount: 0,
      negativeCellCount: 0,
      minHeightAboveGround: fill,
      maxHeightAboveGround: fill,
      medianHeightAboveGround: fill,
    },
  };
}

function centralGrid(width: number, height: number, fill: number): RasterGrid {
  return raster(width, height, new Array(width * height).fill(fill), {
    originX: ROTUNDA_UTM.easting - width / 2,
    originY: ROTUNDA_UTM.northing + height / 2,
    nodata: null,
  });
}

function buildingInput(overrides: Partial<LocalBuildingInput> = {}): LocalBuildingInput {
  return {
    id: "w-test",
    footprint: [
      [-4, -4],
      [4, -4],
      [4, 4],
      [-4, 4],
    ],
    height: 8,
    kind: "academic",
    roof: "flat",
    ...overrides,
  };
}

describe("EPSG:6346 projection used by lidar extraction", () => {
  it("matches the independently probed Rotunda control coordinate", () => {
    const point = wgs84ToUtm17n(ORIGIN.lat, ORIGIN.lon);
    expect(point.easting).toBeCloseTo(ROTUNDA_UTM.easting, 8);
    expect(point.northing).toBeCloseTo(ROTUNDA_UTM.northing, 8);
  });

  it("round-trips UTM through WGS84 into UVA local coordinates", () => {
    const local = utmToLocalPoint(ROTUNDA_UTM, ORIGIN);
    expect(local[0]).toBeCloseTo(0, 3);
    expect(local[1]).toBeCloseTo(0, 3);
    const roundTrip = localPointToUtm([25, -40], ORIGIN);
    const back = utmToLocalPoint(roundTrip, ORIGIN);
    expect(back[0]).toBeCloseTo(25, 3);
    expect(back[1]).toBeCloseTo(-40, 3);
  });
});

describe("nDSM alignment and mosaicking", () => {
  it("computes height above ground from MSHR and exact 2x2 DTM block means", () => {
    const dtm = raster(
      4,
      4,
      [
        100, 100, 102, 102,
        100, 100, 102, 102,
        104, 104, 106, 106,
        104, 104, 106, 106,
      ],
      { pixelWidth: 0.5, pixelHeight: 0.5 },
    );
    const mshr = raster(2, 2, [112, 112, 112, 112]);
    const result = createNdsmTile(dtm, mshr, "test-tile");
    expect([...result.grid.data]).toEqual([12, 10, 8, 6]);
    expect(result.diagnostics.validCellCount).toBe(4);
    expect(result.diagnostics.invalidCellCount).toBe(0);
    expect(result.diagnostics.medianHeightAboveGround).toBe(9);
  });

  it("marks cells invalid when either input raster is nodata and preserves negative diagnostics", () => {
    const dtm = raster(2, 2, [100, 100, 100, -999999], { pixelWidth: 0.5, pixelHeight: 0.5 });
    const mshr = raster(1, 1, [94]);
    const result = createNdsmTile(dtm, mshr, "test-tile");
    expect(result.grid.data[0]).toBeNaN();
    expect(result.diagnostics.invalidCellCount).toBe(1);

    const validDtm = raster(2, 2, [100, 100, 100, 100], { pixelWidth: 0.5, pixelHeight: 0.5 });
    const negative = createNdsmTile(validDtm, raster(1, 1, [94]), "test-tile");
    expect(negative.grid.data[0]).toBe(-6);
    expect(negative.diagnostics.negativeCellCount).toBe(1);
  });

  it("rejects rasters whose dimensions or tiepoints do not align exactly", () => {
    const dtm = raster(4, 4, new Array(16).fill(100), { pixelWidth: 0.5, pixelHeight: 0.5 });
    const shifted = raster(2, 2, new Array(4).fill(110), { originX: 719001 });
    expect(() => createNdsmTile(dtm, shifted, "shifted")).toThrow(/tiepoints/);
    const wrongSize = raster(3, 3, new Array(9).fill(110));
    expect(() => createNdsmTile(dtm, wrongSize, "wrong-size")).toThrow(/dimensions/);
  });

  it("places adjacent tiles without duplicate or missing seam cells", () => {
    const left = { tile: requireLidarTileId("17SQC180110"), result: ndsmResult(2, 2, 718000, 4212000, 3) };
    const right = { tile: requireLidarTileId("17SQC190110"), result: ndsmResult(2, 2, 718002, 4212000, 5) };
    const mosaic = buildNdsmMosaic([right, left]);
    expect(mosaic.grid.width).toBe(4);
    expect(mosaic.grid.height).toBe(2);
    expect([...mosaic.grid.data]).toEqual([3, 3, 5, 5, 3, 3, 5, 5]);
    expect(mosaic.overlappingCellCount).toBe(0);
    expect(mosaic.unoccupiedCellCount).toBe(0);
    expect(mosaic.placements.find((placement) => placement.tile === "17SQC190110")?.colOffset).toBe(2);
  });
});

describe("building height extraction", () => {
  it("extracts robust quantiles and a high-confidence measured flat-roof height", () => {
    const grid = centralGrid(21, 21, 12);
    const result = extractBuildingMeasurement(grid, buildingInput(), ORIGIN, 0.5);
    expect(result.status).toBe("measured");
    if (result.status !== "measured") return;
    expect(result.quantiles.q80).toBeCloseTo(12, 3);
    expect(result.estimatedHeights.roofMeters).toBe(12);
    expect(result.estimatedHeights.peakMeters).toBe(12);
    expect(result.validFraction).toBe(1);
    expect(result.confidenceClass).toBe("high");
    expect(result.recommendation).toEqual({ kind: "use-measured", heightMeters: 12 });
  });

  it("excludes holes and counts nodata cells explicitly", () => {
    const values = new Array(36).fill(5);
    values[3 * 6 + 2] = Number.NaN;
    const grid = raster(6, 6, values, { originX: 0, originY: 6, nodata: null });
    const polygon: UtmPolygon = {
      shell: [
        { easting: 1, northing: 1 },
        { easting: 5, northing: 1 },
        { easting: 5, northing: 5 },
        { easting: 1, northing: 5 },
      ],
      holes: [
        [
          { easting: 2, northing: 2 },
          { easting: 3, northing: 2 },
          { easting: 3, northing: 3 },
          { easting: 2, northing: 3 },
        ],
      ],
    };
    const sample = samplePolygonNdsm(grid, polygon, 0);
    expect(sample.candidateCellCount).toBe(15);
    expect(sample.validCellCount).toBe(15);
    expect(sample.invalidCellCount).toBe(0);
    expect(sample.heights.every((height) => height === 5)).toBe(true);

    const noHole = samplePolygonNdsm(grid, { ...polygon, holes: [] }, 0);
    expect(noHole.candidateCellCount).toBe(16);
    expect(noHole.validCellCount).toBe(15);
    expect(noHole.invalidCellCount).toBe(1);
  });

  it("returns a typed fallback state when valid measured samples are insufficient", () => {
    const grid = centralGrid(21, 21, Number.NaN);
    const result = extractBuildingMeasurement(grid, buildingInput(), ORIGIN, 0.5);
    expect(result.status).toBe("insufficient-data");
    expect(result.confidenceClass).toBe("insufficient-data");
    expect(result.recommendation).toEqual({ kind: "retain-existing", reason: "insufficient-data" });
  });

  it("computes deterministic quantile interpolation", () => {
    expect(quantileSorted([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(quantileSorted([1, 2, 3, 4], 0.9)).toBeCloseTo(3.7);
  });
});

describe("tree canopy candidate extraction", () => {
  function syntheticCanopyGrid(): RasterGrid {
    const width = 31;
    const height = 31;
    const values = new Array(width * height).fill(0);
    for (let row = 0; row < height; row += 1) {
      for (let col = 0; col < width; col += 1) {
        const distance = Math.hypot(row - 15, col - 15);
        if (distance <= 4) values[row * width + col] = distance === 0 ? 12 : 10 - distance * 0.5;
      }
    }
    return raster(width, height, values, {
      originX: ROTUNDA_UTM.easting - width / 2,
      originY: ROTUNDA_UTM.northing + height / 2,
      nodata: null,
    });
  }

  it("recovers one confidence-scored synthetic canopy maximum with position and crown size", () => {
    const grid = syntheticCanopyGrid();
    const bounds = {
      minEasting: grid.originX,
      maxEasting: grid.originX + grid.width,
      minNorthing: grid.originY - grid.height,
      maxNorthing: grid.originY,
    };
    const candidates = extractTreeCanopyCandidates(grid, new Uint8Array(grid.width * grid.height), ORIGIN, { window: bounds });
    expect(candidates).toHaveLength(1);
    const candidate = candidates[0];
    expect(candidate).toBeDefined();
    if (!candidate) return;
    expect(Math.hypot(candidate.positionUtm.easting - ROTUNDA_UTM.easting, candidate.positionUtm.northing - ROTUNDA_UTM.northing)).toBeLessThan(1.1);
    expect(candidate.heightMeters).toBeCloseTo(12, 2);
    expect(candidate.crownRadiusMeters).toBeGreaterThan(2);
    expect(candidate.confidence).toBeGreaterThanOrEqual(0);
    expect(candidate.confidence).toBeLessThanOrEqual(100);
    expect(candidate.source).toBe("unclassified-canopy-maximum");
  });

  it("suppresses maxima inside the building mask", () => {
    const grid = syntheticCanopyGrid();
    const bounds = {
      minEasting: grid.originX,
      maxEasting: grid.originX + grid.width,
      minNorthing: grid.originY - grid.height,
      maxNorthing: grid.originY,
    };
    const candidates = extractTreeCanopyCandidates(grid, new Uint8Array(grid.width * grid.height).fill(1), ORIGIN, { window: bounds });
    expect(candidates).toEqual([]);
  });

  it("matches OSM trees one-to-one deterministically", () => {
    const candidate: TreeCanopyCandidate = {
      id: "candidate-a",
      positionUtm: { easting: 100, northing: 100 },
      positionLocal: [0, 0],
      heightMeters: 12,
      smoothedHeightMeters: 12,
      crownRadiusMeters: 4,
      crownAreaM2: 50,
      confidence: 90,
      confidenceClass: "high",
      flags: [],
      source: "unclassified-canopy-maximum",
    };
    const match = attachOsmTreeMatches(
      [candidate],
      [
        { id: "n-far", positionUtm: { easting: 104, northing: 100 } },
        { id: "n-near", positionUtm: { easting: 101, northing: 100 } },
      ],
      8,
    );
    expect(match.candidates[0]?.matchedOsm).toEqual({ id: "n-near", distanceMeters: 1 });
    expect(match.matchedOsmTreeIds).toEqual(["n-near"]);
  });
});

describe("extraction validation", () => {
  it("accepts a plausible Rotunda measured peak and reports deterministic summary counts", () => {
    const grid = centralGrid(21, 21, 24);
    const measured = extractBuildingMeasurement(grid, buildingInput({ landmarkId: "rotunda", name: "Rotunda" }), ORIGIN, 0.5);
    const validation = validateExtractionResults({
      buildings: [measured],
      treeCandidates: [],
      products: [],
      mosaic: { overlappingCellCount: 0, unoccupiedCellCount: 0 },
      expectedProductCount: 0,
    });
    expect(validation.rotunda.status).toBe("plausible");
    expect(validation.errors).toEqual([]);
    expect(validation.buildingCounts.measured).toBe(1);
  });

  it("fails closed when the Rotunda is missing or the mosaic has seam defects", () => {
    const validation = validateExtractionResults({
      buildings: [],
      treeCandidates: [],
      products: [],
      mosaic: { overlappingCellCount: 1, unoccupiedCellCount: 2 },
      expectedProductCount: 0,
    });
    expect(validation.errors.some((error) => error.includes("Rotunda"))).toBe(true);
    expect(validation.errors.some((error) => error.includes("overlapping"))).toBe(true);
    expect(validation.errors.some((error) => error.includes("unoccupied"))).toBe(true);
  });
});
