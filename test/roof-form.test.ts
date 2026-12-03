import { describe, expect, it } from "vitest";
import { requireLidarTileId } from "../scripts/lib/lidar-cache";
import {
  buildSurfaceCells,
  createEmptyRoofPointCollection,
  estimateGroundReference,
  extractRoofFormForTarget,
  segmentRoofPlanes,
  tileCoverageForBounds,
  DEFAULT_ROOF_EXTRACTION_TUNING,
  type RoofBuildingTarget,
} from "../scripts/lib/roof-form";

const TILE_180120 = requireLidarTileId("17SQC180120");
const TILE_190120 = requireLidarTileId("17SQC190120");

function squareTarget(): RoofBuildingTarget {
  const shell = [
    { easting: 719090, northing: 4212700 },
    { easting: 719110, northing: 4212700 },
    { easting: 719110, northing: 4212720 },
    { easting: 719090, northing: 4212720 },
  ];
  return {
    id: "test-building",
    name: "Synthetic Test Building",
    kind: "academic",
    roof: "flat",
    packedHeightMeters: 10,
    polygon: { shell, holes: [] },
    bounds: {
      minEasting: 719090,
      maxEasting: 719110,
      minNorthing: 4212700,
      maxNorthing: 4212720,
    },
    centroidUtm: { easting: 719100, northing: 4212710 },
    footprintAreaM2: 400,
    perimeterMeters: 80,
    intersectingTileIds: [TILE_190120],
    acquisitionTileIds: [TILE_190120],
  };
}

function groundElevation(easting: number, northing: number): number {
  return 100 + 0.02 * (easting - 719100) - 0.01 * (northing - 4212710);
}

function syntheticCollection(heightAboveGround: (easting: number, northing: number) => number) {
  const collection = createEmptyRoofPointCollection();
  for (let easting = 719086; easting <= 719114; easting += 2) {
    for (let northing = 4212696; northing <= 4212724; northing += 2) {
      const inside = easting > 719090 && easting < 719110 && northing > 4212700 && northing < 4212720;
      if (inside) continue;
      collection.groundClass2Points.push({ easting, northing, elevation: groundElevation(easting, northing), classification: 2 });
      collection.annulusElevations.push(groundElevation(easting, northing));
    }
  }
  for (let easting = 719091; easting <= 719109; easting += 0.4) {
    for (let northing = 4212701; northing <= 4212719; northing += 0.4) {
      collection.insidePoints.push({
        easting,
        northing,
        elevation: 100 + heightAboveGround(easting, northing),
        classification: 1,
      });
    }
  }
  return collection;
}

describe("roof-form tile coverage", () => {
  it("derives exact two-tile coverage for the Old Cabell boundary-crossing footprint", () => {
    const tiles = tileCoverageForBounds(
      {
        minEasting: 718949.0646679712,
        maxEasting: 719021.9869315976,
        minNorthing: 4212381.034509422,
        maxNorthing: 4212426.714726393,
      },
      0,
    );
    expect(tiles).toEqual([TILE_180120, TILE_190120]);
  });

  it("keeps the Rotunda inside the central tile", () => {
    const tiles = tileCoverageForBounds(
      {
        minEasting: 719067.5316629414,
        maxEasting: 719144.806149486,
        minNorthing: 4212680.428423924,
        maxNorthing: 4212742.811586315,
      },
      0,
    );
    expect(tiles).toEqual([TILE_190120]);
  });
});

describe("roof-form ground and plane extraction", () => {
  it("fits sloped class-2 ground and extracts a high-confidence flat plane", () => {
    const target = squareTarget();
    const collection = syntheticCollection(() => 10);
    const ground = estimateGroundReference(target, collection);
    expect(ground).toBeDefined();
    expect(ground?.method).toBe("class2-plane");
    expect(ground?.referenceMeters).toBeCloseTo(100, 2);

    const result = extractRoofFormForTarget(target, collection);
    expect(result.status).toBe("measured");
    if (result.status !== "measured") return;
    expect(result.heights.eaveMeters).toBeGreaterThan(9.5);
    expect(result.heights.eaveMeters).toBeLessThan(10.5);
    expect(result.heights.ridgeMeters).toBeGreaterThan(9.5);
    expect(result.heights.ridgeMeters).toBeLessThan(10.5);
    expect(result.heights.peakMeters).toBeGreaterThan(9.5);
    expect(result.heights.peakMeters).toBeLessThan(10.5);
    expect(result.planeSummary.extractedPlaneCount).toBe(1);
    expect(result.planeSummary.coverageFraction).toBeGreaterThan(0.95);
    expect(result.planeSummary.formHint).toBe("flat-like");
    expect(result.planes[0]?.slopeDegrees).toBeLessThan(2);
    expect(result.planes[0]?.azimuthDegrees).toBeNull();
    expect(result.confidenceClass).toBe("high");
  });

  it("recovers two opposed deterministic plane orientations on a synthetic gabled roof", () => {
    const target = squareTarget();
    const collection = syntheticCollection((easting) => 8 + 4 * (1 - Math.abs(easting - 719100) / 10));
    const result = extractRoofFormForTarget(target, collection);
    expect(result.status).toBe("measured");
    if (result.status !== "measured") return;
    expect(result.planeSummary.extractedPlaneCount).toBe(2);
    expect(result.planeSummary.formHint).toBe("multi-plane");
    expect(result.planeSummary.coverageFraction).toBeGreaterThan(0.9);
    expect(result.heights.roofRiseMeters).toBeGreaterThan(2.5);
    const azimuths = result.planes.map((plane) => plane.azimuthDegrees).sort((a, b) => (a ?? 0) - (b ?? 0));
    expect(azimuths[0]).toBeCloseTo(90, 0);
    expect(azimuths[1]).toBeCloseTo(270, 0);
    for (const plane of result.planes) expect(plane.slopeDegrees).toBeCloseTo(21.8, 0);
  });

  it("is deterministic for the same surface cells and seed", () => {
    const target = squareTarget();
    const collection = syntheticCollection((easting) => 8 + 4 * (1 - Math.abs(easting - 719100) / 10));
    const ground = estimateGroundReference(target, collection);
    expect(ground).toBeDefined();
    if (!ground) return;
    const surface = buildSurfaceCells(collection.insidePoints, ground, DEFAULT_ROOF_EXTRACTION_TUNING);
    const first = segmentRoofPlanes(surface.cells, DEFAULT_ROOF_EXTRACTION_TUNING, target.id);
    const second = segmentRoofPlanes(surface.cells, DEFAULT_ROOF_EXTRACTION_TUNING, target.id);
    expect(second).toEqual(first);
  });

  it("rejects empty coverage instead of inventing roof evidence", () => {
    const result = extractRoofFormForTarget(squareTarget(), createEmptyRoofPointCollection());
    expect(result.status).toBe("rejected");
    if (result.status !== "rejected") return;
    expect(result.rejectionReasons).toEqual(["no-interior-points"]);
    expect(result.confidence).toBe(0);
  });
});
