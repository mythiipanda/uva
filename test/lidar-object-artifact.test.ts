import { describe, expect, it } from "vitest";
import {
  parseLidarObjectMeasurementArtifact,
  validateLidarObjectMeasurementArtifact,
  type LidarObjectMeasurementArtifact,
} from "../scripts/lib/lidar-object-artifact";
import { LIDAR_ATTRIBUTION, LIDAR_EXTRACTOR_VERSION, utmBoundsAroundLocalPoint, utmToLocalPoint } from "../scripts/lib/lidar-objects";
import { requireLidarTileId } from "../scripts/lib/lidar-cache";

const ORIGIN = { lat: 38.03564, lon: -78.50339, label: "rotunda" as const };
const TILE = requireLidarTileId("17SQC190120");
const TREE_UTM = { easting: 719106.42, northing: 4212711.73 };

function treeId(position: { easting: number; northing: number }): string {
  return `lidar-canopy-e${Math.round(position.easting * 10)}-n${Math.round(position.northing * 10)}`;
}

function validArtifact(): LidarObjectMeasurementArtifact {
  const digest = "a".repeat(64);
  const treeWindow = utmBoundsAroundLocalPoint([0, 0], 100, ORIGIN);
  return {
    artifactVersion: 1,
    generator: LIDAR_EXTRACTOR_VERSION,
    deterministic: true,
    sourceDataset: {
      dataset: "VA_Central_D24",
      workUnit: "VA_Central_1_D24",
      acquisitionStart: "2025-03-04",
      acquisitionEnd: "2025-05-11",
      horizontalCrs: "EPSG:6346",
      verticalCrs: "EPSG:5703",
    },
    inputWorld: {
      schemaVersion: 2,
      sha256: "b".repeat(64),
      buildingCount: 1,
      osmTreeCount: 1,
      origin: ORIGIN,
    },
    extraction: {
      method: "mshr-minus-mean2x2-opr-dtm",
      buildingFootprintErosionMeters: 0.8,
      buildingMaskBufferMeters: 1,
      treeWindow: {
        centerLocal: [0, 0],
        radiusMeters: 100,
        utmBounds: treeWindow,
      },
      treeCandidateSemantics: "unclassified canopy maxima outside masked OSM building footprints; candidates are not semantic tree classifications",
    },
    raster: {
      cellSizeMeters: 1,
      width: 1000,
      height: 1000,
      originEasting: 718600,
      originNorthing: 4213200,
      rowOrder: "north-to-south",
      tiles: [
        {
          tile: TILE,
          validCellCount: 1000000,
          invalidCellCount: 0,
          negativeCellCount: 100,
          minHeightAboveGround: -1,
          maxHeightAboveGround: 30,
          medianHeightAboveGround: 0.2,
        },
      ],
      placements: [{ tile: TILE, colOffset: 0, rowOffset: 0, width: 1000, height: 1000 }],
      overlappingCellCount: 0,
      unoccupiedCellCount: 0,
    },
    provenance: {
      products: [
        {
          kind: "opr-dem",
          tile: TILE,
          url: "https://example.test/opr.tif",
          relativePath: "opr/17SQC190120.tif",
          bytes: 100,
          sha256: digest,
        },
        {
          kind: "mshr",
          tile: TILE,
          url: "https://example.test/mshr.tif",
          relativePath: "mshr/17SQC190120.tif",
          bytes: 100,
          sha256: digest,
        },
      ],
      attribution: LIDAR_ATTRIBUTION,
      modifications: [
        "OPR bare-earth DEM values were aggregated by exact 2x2 block means to the 1m MSHR grid",
        "height above ground was computed as MSHR minus aggregated OPR DEM",
      ],
    },
    buildings: [
      {
        id: "w1",
        name: "Rotunda",
        landmarkId: "rotunda",
        kind: "landmark",
        roof: "dome",
        packedHeightMeters: 20,
        levels: 3,
        footprintAreaM2: 1000,
        confidence: 90,
        confidenceClass: "high",
        flags: [],
        recommendation: { kind: "use-measured", heightMeters: 24 },
        status: "measured",
        sampleCount: 100,
        candidateCellCount: 110,
        invalidCellCount: 10,
        validFraction: 0.91,
        negativeFraction: 0.02,
        erosionAppliedMeters: 0.8,
        quantiles: { q10: 20, q50: 22, q80: 24, q90: 24, q95: 24, q98: 24, max: 24 },
        estimatedHeights: { eaveMeters: 20, roofMeters: 24, peakMeters: 24 },
      },
    ],
    treeCanopyCandidates: [
      {
        id: treeId(TREE_UTM),
        positionUtm: TREE_UTM,
        positionLocal: [utmToLocalPoint(TREE_UTM, ORIGIN)[0], utmToLocalPoint(TREE_UTM, ORIGIN)[1]],
        heightMeters: 18,
        smoothedHeightMeters: 17,
        crownRadiusMeters: 5,
        crownAreaM2: 78.5,
        confidence: 80,
        confidenceClass: "high",
        flags: [],
        source: "unclassified-canopy-maximum",
        matchedOsm: { id: "n1", distanceMeters: 1.5 },
      },
    ],
    osmMatching: {
      maximumDistanceMeters: 8,
      inputOsmTreesInExpandedWindow: 1,
      matchedOsmTreeCount: 1,
      matchedOsmTreeIds: ["n1"],
      meanMatchDistanceMeters: 1.5,
    },
    validation: {
      buildingCounts: { measured: 1, "insufficient-data": 0, "out-of-coverage": 0 },
      confidenceCounts: { high: 1, medium: 0, low: 0, complex: 0, "insufficient-data": 0 },
      treeConfidenceCounts: { high: 1, medium: 0, low: 0 },
      rotunda: { status: "plausible", peakHeightMeters: 24, expectedBandMeters: [22, 26] },
      mosaic: { overlappingCellCount: 0, unoccupiedCellCount: 0 },
      matchedOsmTreeCount: 1,
      errors: [],
      warnings: [],
    },
  };
}

function cloneArtifact(): LidarObjectMeasurementArtifact {
  return JSON.parse(JSON.stringify(validArtifact())) as LidarObjectMeasurementArtifact;
}

describe("lidar object measurement artifact contract", () => {
  it("accepts a complete deterministic raster-extraction artifact", () => {
    const artifact = validArtifact();
    expect(validateLidarObjectMeasurementArtifact(artifact)).toEqual([]);
    expect(parseLidarObjectMeasurementArtifact(artifact)).toBe(artifact);
    artifact.inputWorld.schemaVersion = 1;
    expect(validateLidarObjectMeasurementArtifact(artifact)).toEqual([]);
  });

  it("pins source dataset, coordinate reference systems, origin, and extraction method", () => {
    const artifact = cloneArtifact();
    artifact.sourceDataset.horizontalCrs = "EPSG:4326" as never;
    artifact.inputWorld.origin = { lat: 38, lon: -78.5, label: "not-rotunda" as never };
    artifact.extraction.method = "mshr-minus-dem" as never;
    const errors = validateLidarObjectMeasurementArtifact(artifact);
    expect(errors.some((error) => error.includes("EPSG:6346"))).toBe(true);
    expect(errors.some((error) => error.includes("fixed") || error.includes("Rotunda"))).toBe(true);
    expect(errors.some((error) => error.includes("mshr-minus-mean2x2-opr-dtm"))).toBe(true);
  });

  it("requires complete sorted raster product provenance without LAZ extraction inputs", () => {
    const artifact = cloneArtifact();
    artifact.provenance.products.reverse();
    artifact.provenance.products[0]!.kind = "laz" as never;
    const errors = validateLidarObjectMeasurementArtifact(artifact);
    expect(errors.some((error) => error.includes("must be opr-dem or mshr"))).toBe(true);
    expect(errors.some((error) => error.includes("sorted tile then product order"))).toBe(true);
  });

  it("enforces measured-building quantiles, height ordering, and recommendation semantics", () => {
    const artifact = cloneArtifact();
    const building = artifact.buildings[0]!;
    if (building.status !== "measured") throw new Error("fixture must be measured");
    building.quantiles.q50 = 25;
    building.estimatedHeights.roofMeters = 19;
    building.recommendation = { kind: "retain-existing", reason: "low-confidence" };
    const errors = validateLidarObjectMeasurementArtifact(artifact);
    expect(errors.some((error) => error.includes("quantiles must be nondecreasing"))).toBe(true);
    expect(errors.some((error) => error.includes("eaveMeters must not exceed roofMeters"))).toBe(true);
    expect(errors.some((error) => error.includes("use the measured roof height"))).toBe(true);
  });

  it("distinguishes explicit insufficient-data and out-of-coverage fallbacks", () => {
    const artifact = cloneArtifact();
    artifact.buildings[0] = {
      ...artifact.buildings[0]!,
      status: "out-of-coverage",
      sampleCount: 10,
      candidateCellCount: 10,
      invalidCellCount: 0,
      validFraction: 1,
      negativeFraction: 0,
      confidence: 5,
      confidenceClass: "insufficient-data",
      reason: "outside-raster-coverage",
      recommendation: { kind: "retain-existing", reason: "out-of-coverage" },
    } as never;
    delete (artifact.buildings[0] as Record<string, unknown>).quantiles;
    delete (artifact.buildings[0] as Record<string, unknown>).estimatedHeights;
    const errors = validateLidarObjectMeasurementArtifact(artifact);
    expect(errors.some((error) => error.includes("confidence must be zero"))).toBe(true);
    expect(errors.some((error) => error.includes("must not imply measured support"))).toBe(true);
  });

  it("validates stable tree ids, UTM/local consistency, confidence classes, and one-to-one OSM matches", () => {
    const artifact = cloneArtifact();
    const tree = artifact.treeCanopyCandidates[0]!;
    tree.id = "arbitrary-id";
    tree.positionLocal = [100, 100];
    tree.confidence = 40;
    artifact.treeCanopyCandidates.push({ ...tree, id: "a", matchedOsm: { id: "n1", distanceMeters: 2 } });
    const errors = validateLidarObjectMeasurementArtifact(artifact);
    expect(errors.some((error) => error.includes("stable quantized-position id"))).toBe(true);
    expect(errors.some((error) => error.includes("does not match positionUtm"))).toBe(true);
    expect(errors.some((error) => error.includes("confidenceClass must be low"))).toBe(true);
    expect(errors.some((error) => error.includes("duplicate one-to-one canopy matches"))).toBe(true);
    expect(errors.some((error) => error.includes("must be sorted by stable candidate id"))).toBe(true);
  });

  it("rejects inconsistent embedded validation summaries and nonzero mosaic seam counts", () => {
    const artifact = cloneArtifact();
    artifact.validation.confidenceCounts.high = 0;
    artifact.raster.overlappingCellCount = 4;
    artifact.validation.mosaic.overlappingCellCount = 0;
    const errors = validateLidarObjectMeasurementArtifact(artifact);
    expect(errors.some((error) => error.includes("confidenceCounts.high"))).toBe(true);
    expect(errors.some((error) => error.includes("overlappingCellCount must be zero"))).toBe(true);
    expect(errors.some((error) => error.includes("does not match raster diagnostics"))).toBe(true);
  });

  it("rejects unknown fields instead of silently widening the artifact contract", () => {
    const artifact = cloneArtifact() as unknown as Record<string, unknown>;
    artifact["experimental"] = true;
    expect(validateLidarObjectMeasurementArtifact(artifact).some((error) => error.includes("unknown field experimental"))).toBe(true);
  });
});
