import { describe, expect, it } from "vitest";
import { USGS_3DEP_ATTRIBUTION } from "../scripts/lib/elevation";
import { encodeWorldPack } from "../scripts/lib/world-pack";
import { emptyWorldSnapshot, validateWorldSnapshot } from "../scripts/lib/world-schema";
import { decodeWorldPack } from "../src/game/world/pack";
import { createTerrainHeightReader } from "../src/game/world/terrain-height-storage";
import type { WorldHeightStorage, WorldTerrain } from "../src/types/world";

function expectDecodedHeightStorage(actual: WorldHeightStorage | undefined, expected: WorldHeightStorage): void {
  if (!actual) throw new Error("expected decoded height storage");
  expect(actual).toBeInstanceOf(Float32Array);
  expect(actual).toHaveLength(expected.length);
  const readHeight = createTerrainHeightReader(actual);
  for (let index = 0; index < expected.length; index += 1) {
    expect(readHeight(index)).toBe(expected[index]);
  }
}

function expectTerrainRoundTrip(actual: WorldTerrain | undefined, expected: WorldTerrain): void {
  if (!actual) throw new Error("expected decoded terrain");
  const { heights: actualHeights, inner: actualInner, ...actualMetadata } = actual;
  const { heights: expectedHeights, inner: expectedInner, ...expectedMetadata } = expected;
  expect(actualMetadata).toEqual(expectedMetadata);
  expectDecodedHeightStorage(actualHeights, expectedHeights);
  if (!actualInner || !expectedInner) {
    expect(actualInner).toBe(expectedInner);
    return;
  }
  const { heights: actualInnerHeights, ...actualInnerMetadata } = actualInner;
  const { heights: expectedInnerHeights, ...expectedInnerMetadata } = expectedInner;
  expect(actualInnerMetadata).toEqual(expectedInnerMetadata);
  expectDecodedHeightStorage(actualInnerHeights, expectedInnerHeights);
}

function fixtureWorld() {
  const world = emptyWorldSnapshot();
  world.source = "openstreetmap";
  world.generatedAt = "2026-01-02T03:04:05.000Z";
  world.bounds = { minX: -20, minZ: -20, maxX: 30, maxZ: 40 };
  world.names.push("Test Hall", "Test Path");
  world.buildings.push({
    id: "w1560597527",
    footprint: [
      [0, 0],
      [10.5, 0],
      [10.5, 8.4],
      [0, 8.4],
    ],
    holes: [
      [
        [2.1, 2.1],
        [4.2, 2.1],
        [4.2, 4.2],
      ],
    ],
    height: 12.3,
    levels: 3,
    kind: "academic",
    roof: "hipped",
    material: "brick",
    nameIndex: 0,
    landmarkId: "rotunda",
    architecture: {
      typology: "classical-academic",
      opening: "punched",
      groundFloor: "punched",
      trim: "painted-white",
      roofline: "cornice",
      entrance: "recessed",
      floorPitch: 3.4,
      bayPitch: 2.9,
      windowWidth: 1,
      windowHeight: 1.7,
      confidence: "manual",
      sourceFlags: 0b11000000,
      featureFlags: 0b00100001,
    },
  });
  world.buildings.push({
    id: "r4811100:1",
    footprint: [
      [20.1, 20.2],
      [25.6, 20.2],
      [25.6, 25.7],
    ],
    height: 7,
    kind: "other",
    roof: "flat",
    material: "unknown",
  });
  world.lines.push({
    id: "w19754730",
    points: [
      [-5.5, -4.4],
      [0, 0],
      [8.8, 9.9],
    ],
    kind: "road",
    width: 4.5,
    nameIndex: 1,
    circulation: {
      feature: "road",
      surface: "asphalt",
      structure: "bridge",
      layer: 1,
      explicitWidth: true,
    },
  });
  world.lines.push({
    id: "w19754731",
    points: [
      [1.2, 3.4],
      [2.3, 4.5],
    ],
    kind: "path",
    width: 2.5,
    circulation: {
      feature: "steps",
      surface: "concrete",
      structure: "building-passage",
      covered: true,
      layer: -1,
      stairs: { incline: "up", stepCount: 18, handrail: true, ramp: "separate" },
    },
  });
  world.areas.push({
    id: "r4785298:1",
    outline: [
      [-10, -10],
      [-5, -10],
      [-5, -5],
    ],
    kind: "grass",
  });
  world.points.push({
    id: "n14430630951",
    position: [3.3, -4.4],
    kind: "tree",
    tags: { species: "oak" },
  });
  world.landmarks.push({
    id: "rotunda",
    name: "Rotunda",
    position: [-8.725284064095623, 0.244373904077122],
    radius: 45,
    category: "core",
    description: "Test landmark",
    hidden: true,
  });
  world.stats = {
    buildingCount: world.buildings.length,
    lineCount: world.lines.length,
    areaCount: world.areas.length,
    pointCount: world.points.length,
    treeCount: 1,
  };
  return world;
}

function fixtureTerrain() {
  const cols = 6;
  const rows = 7;
  const heights: number[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      heights.push(((row - 2) * 10 + (col - 2)) / 10);
    }
  }
  return {
    cellSize: 10,
    originX: -20,
    originZ: -20,
    cols,
    rows,
    heights,
  };
}

function fixtureTerrainWorld() {
  const world = fixtureWorld();
  world.terrain = fixtureTerrain();
  world.attribution = `${world.attribution}; ${USGS_3DEP_ATTRIBUTION}`;
  return world;
}

function fixtureInnerTerrainWorld() {
  const world = fixtureTerrainWorld();
  world.schemaVersion = 2;
  const heights: number[] = [];
  for (let row = 0; row < 6; row += 1) {
    for (let col = 0; col < 6; col += 1) heights.push((row * 6 + col) / 100);
  }
  world.terrain!.inner = {
    cellSize: 2,
    originX: 0,
    originZ: 0,
    cols: 6,
    rows: 6,
    heights,
    blendMeters: 2,
  };
  const innerSource = {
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
    processing: "test resampling",
    license: "US Government public domain",
    attribution: "USGS test attribution",
    tiles: [
      {
        tile: "USGS_OPR_VA_Central_D24_17SQC190120.tif",
        downloadUrl: "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/OPR/Projects/VA_Central_D24/VA_Central_1_D24/TIFF/USGS_OPR_VA_Central_D24_17SQC190120.tif",
        sizeBytes: 12328840,
        publicationDate: "2026-08-12",
      },
    ],
  };
  world.terrain!.provenance = {
    generatedAt: world.generatedAt,
    generatorVersion: "test-generator",
    outer: {
      ...innerSource,
      sourceId: "outer-test",
      tiles: [],
    },
    inner: innerSource,
    innerGrid: {
      cellSizeMeters: 2,
      extent: [0, 0, 10, 10],
      blendMeters: 2,
      quantizationMeters: 0.01,
      resampling: "test bilinear",
    },
    verticalAlignment: {
      method: "test median bias",
      sampleCount: 4,
      medianSourceBiasMeters: -0.01,
      outerShiftMeters: 0,
      innerOriginElevationMeters: 175.1,
      outerOriginElevationMeters: 174.9,
    },
    validation: {
      innerNodataSamples: 0,
      innerNodataPercent: 0,
      innerCoveragePercent: 100,
      boundaryMaxSourceDifferenceMeters: 1.2,
      boundaryMaxBlendedDifferenceMeters: 0,
      innerHeightSha256: "abc",
      outerHeightSha256: "def",
    },
  };
  return world;
}

function fixtureLargeTerrainWorld() {
  const world = fixtureWorld();
  const cols = 32;
  const rows = 24;
  const heights: number[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) heights.push((row * 2 + col) / 10);
  }
  world.terrain = {
    cellSize: 10,
    originX: -500,
    originZ: -600,
    cols,
    rows,
    heights,
  };
  world.attribution = `${world.attribution}; ${USGS_3DEP_ATTRIBUTION}`;
  return world;
}

function mutateByte(bytes: Uint8Array, offsetFromEnd: number, value: number): Uint8Array {
  return mutateByteAt(bytes, bytes.byteLength - offsetFromEnd, value);
}

function mutateByteAt(bytes: Uint8Array, offset: number, value: number): Uint8Array {
  const copy = bytes.slice();
  copy[offset] = value;
  return copy;
}

function terrainControlOffsets(bytes: Uint8Array, payloadByteLength: number) {
  const trailingControlBytes = 3;
  const payloadStart = bytes.byteLength - payloadByteLength - trailingControlBytes;
  return { cols: payloadStart - 3, rows: payloadStart - 2, byteLength: payloadStart - 1 };
}

describe("world binary pack", () => {
  it("round-trips a typed world snapshot losslessly at decimeter precision", () => {
    const source = fixtureWorld();
    const encoded = encodeWorldPack(source);
    const decoded = decodeWorldPack(encoded);

    expect(encoded.byteLength).toBeLessThan(JSON.stringify(source).length);
    expect(encoded[4]).toBe(8);
    expect(decoded.schemaVersion).toBe(3);
    expect(decoded.source).toBe("openstreetmap");
    expect(decoded.generatedAt).toBe(source.generatedAt);
    expect(decoded.attribution).toBe(source.attribution);
    expect(decoded.origin).toEqual(source.origin);
    expect(decoded.bounds).toEqual(source.bounds);
    expect(decoded.names).toEqual(source.names);
    expect(decoded.stats).toEqual(source.stats);

    expect(decoded.buildings).toHaveLength(2);
    expect(decoded.buildings[0]?.id).toBe("w1560597527");
    expect(decoded.buildings[0]?.footprint).toEqual(source.buildings[0]?.footprint);
    expect(decoded.buildings[0]?.holes).toEqual(source.buildings[0]?.holes);
    expect(decoded.buildings[0]?.levels).toBe(3);
    expect(decoded.buildings[0]?.nameIndex).toBe(0);
    expect(decoded.buildings[0]?.landmarkId).toBe("rotunda");
    expect(decoded.buildings[0]?.architecture).toEqual(source.buildings[0]?.architecture);
    expect(decoded.buildings[1]?.id).toBe("r4811100:1");
    expect(decoded.buildings[1]?.holes).toBeUndefined();

    expect(decoded.lines[0]?.points).toEqual(source.lines[0]?.points);
    expect(decoded.lines[0]?.width).toBeCloseTo(4.5);
    expect(decoded.lines[0]?.circulation).toEqual(source.lines[0]?.circulation);
    expect(decoded.lines[1]?.points).toEqual(source.lines[1]?.points);
    expect(decoded.lines[1]?.circulation).toEqual(source.lines[1]?.circulation);
    expect(decoded.areas[0]?.outline).toEqual(source.areas[0]?.outline);
    expect(decoded.points[0]?.id).toBe("n14430630951");
    expect(decoded.points[0]?.position).toEqual([3.3, -4.4]);
    expect(decoded.points[0]?.tags).toEqual({ species: "oak" });
    expect(decoded.landmarks[0]?.position).toEqual(source.landmarks[0]?.position);
    expect(decoded.landmarks[0]?.hidden).toBe(true);
    expect(validateWorldSnapshot(decoded)).toEqual([]);
  });

  it("keeps circulation metadata optional for legacy-shaped snapshots", () => {
    const source = fixtureWorld();
    for (const line of source.lines) delete line.circulation;
    const decoded = decodeWorldPack(encodeWorldPack(source));
    expect(decoded.lines).toHaveLength(source.lines.length);
    expect(decoded.lines.every((line) => line.circulation === undefined)).toBe(true);
    expect(validateWorldSnapshot(decoded)).toEqual([]);
  });

  it("writes the current pack contract with an empty terrain section for terrainless snapshots", () => {
    const encoded = encodeWorldPack(fixtureWorld());
    const decoded = decodeWorldPack(encoded);

    expect(encoded[4]).toBe(8);
    expect(encoded[encoded.byteLength - 2]).toBe(0);
    expect(encoded[encoded.byteLength - 1]).toBe(0);
    expect(decoded.schemaVersion).toBe(3);
    expect(decoded.terrain).toBeUndefined();
    expect(decoded.names).toEqual(["Test Hall", "Test Path"]);
  });

  it("rejects legacy or unknown pack versions instead of maintaining migration shims", () => {
    const encoded = encodeWorldPack(fixtureWorld());
    for (const version of [1, 2, 3, 4, 5, 6, 7, 9]) {
      const foreign = mutateByteAt(encoded, 4, version);
      expect(() => decodeWorldPack(foreign)).toThrow(/unsupported world pack version/);
    }
  });

  it("round-trips terrain metadata and heights at decimeter precision", () => {
    const source = fixtureTerrainWorld();
    const encoded = encodeWorldPack(source);
    const decoded = decodeWorldPack(encoded);

    expect(encoded[4]).toBe(8);
    expect(decoded.schemaVersion).toBe(3);
    expectTerrainRoundTrip(decoded.terrain, source.terrain!);
    expect(validateWorldSnapshot(decoded)).toEqual([]);
  });

  it("preserves west-to-east rows in north-to-south order", () => {
    const decoded = decodeWorldPack(encodeWorldPack(fixtureTerrainWorld()));
    const heights = decoded.terrain?.heights;
    if (!heights) throw new Error("expected decoded terrain heights");
    const readHeight = createTerrainHeightReader(heights);
    const rowValues = (start: number): number[] => Array.from({ length: 6 }, (_, index) => readHeight(start + index) ?? 0);

    expect(rowValues(0)).toEqual([-2.2, -2.1, -2, -1.9, -1.8, -1.7]);
    expect(rowValues(6)).toEqual([-1.2, -1.1, -1, -0.9, -0.8, -0.7]);
    expect(rowValues(36)).toEqual([3.8, 3.9, 4, 4.1, 4.2, 4.3]);
  });

  it("quantizes terrain heights to decimeters", () => {
    const source = fixtureTerrainWorld();
    source.terrain!.heights[1] = -0.84;
    source.terrain!.heights[2] = -0.85;
    source.terrain!.heights[5] = 0.25;

    const decoded = decodeWorldPack(encodeWorldPack(source));
    expect(decoded.terrain?.heights[1]).toBeCloseTo(-0.8);
    expect(decoded.terrain?.heights[2]).toBeCloseTo(-0.8);
    expect(decoded.terrain?.heights[5]).toBeCloseTo(0.3);
  });

  it("keeps gentle terrain close to one encoded byte per height node", () => {
    const baseline = fixtureWorld();
    baseline.attribution = `${baseline.attribution}; ${USGS_3DEP_ATTRIBUTION}`;
    const withoutTerrain = encodeWorldPack(baseline);
    const source = fixtureLargeTerrainWorld();
    const withTerrain = encodeWorldPack(source);
    const nodeCount = source.terrain!.cols * source.terrain!.rows;
    const terrainBytes = withTerrain.byteLength - withoutTerrain.byteLength;

    expect(terrainBytes).toBeGreaterThan(nodeCount);
    expect(terrainBytes).toBeLessThan(nodeCount + 32);
  });

  it("round-trips current-pack inner terrain, centimeter heights, blend width, and provenance", () => {
    const source = fixtureInnerTerrainWorld();
    const encoded = encodeWorldPack(source);
    const decoded = decodeWorldPack(encoded);

    expect(encoded[4]).toBe(8);
    expect(decoded.schemaVersion).toBe(3);
    expect(decoded.buildings[0]?.architecture).toEqual(source.buildings[0]?.architecture);
    expectTerrainRoundTrip(decoded.terrain, source.terrain!);
    expect(validateWorldSnapshot(decoded)).toEqual([]);
  });

  it("quantizes current-pack inner heights to centimeters independently of the outer grid", () => {
    const source = fixtureInnerTerrainWorld();
    source.terrain!.inner!.heights[0] = 0.024;
    source.terrain!.inner!.heights[1] = 0.026;
    source.terrain!.heights[0] = 0.24;

    const decoded = decodeWorldPack(encodeWorldPack(source));
    expect(decoded.terrain?.inner?.heights[0]).toBeCloseTo(0.02);
    expect(decoded.terrain?.inner?.heights[1]).toBeCloseTo(0.03);
    expect(decoded.terrain?.heights[0]).toBeCloseTo(0.2);
  });

  it("rejects truncated current-pack inner terrain and provenance payloads", () => {
    const encoded = encodeWorldPack(fixtureInnerTerrainWorld());
    for (const missingBytes of [1, 2, 5, 12, 40]) {
      expect(() => decodeWorldPack(encoded.subarray(0, encoded.byteLength - missingBytes))).toThrow(/end|terrain|varint/);
    }
  });

  it("keeps a decoded ring identity while a consumer retains it", () => {
    const decoded = decodeWorldPack(encodeWorldPack(fixtureWorld()));
    const footprint = decoded.buildings[0]?.footprint;
    expect(footprint).toBeDefined();
    expect(decoded.buildings[0]?.footprint).toBe(footprint);
  });

  it("rejects truncated or foreign payloads", () => {
    const encoded = encodeWorldPack(fixtureWorld());
    expect(() => decodeWorldPack(encoded.subarray(0, encoded.byteLength - 1))).toThrow();
    expect(() => decodeWorldPack(new Uint8Array([1, 2, 3, 4]))).toThrow(/magic|end/);
  });

  it("rejects malformed terrain dimensions and height payload lengths", () => {
    const encoded = encodeWorldPack(fixtureTerrainWorld());
    const controls = terrainControlOffsets(encoded, 42);
    expect(encoded[controls.cols]).toBe(6);
    expect(encoded[controls.rows]).toBe(7);
    expect(encoded[controls.byteLength]).toBe(42);

    expect(() => decodeWorldPack(mutateByteAt(encoded, controls.rows, 0))).toThrow(/row count/);
    expect(() => decodeWorldPack(mutateByteAt(encoded, controls.cols, 20))).toThrow(/too short/);
    expect(() => decodeWorldPack(mutateByteAt(encoded, controls.byteLength, 41))).toThrow(/too short/);
    expect(() => decodeWorldPack(mutateByteAt(encoded, controls.byteLength, 43))).toThrow(/trailing/);
    expect(() => decodeWorldPack(encoded.subarray(0, encoded.byteLength - 1))).toThrow(/end/);

    const trailing = new Uint8Array(encoded.byteLength + 1);
    trailing.set(encoded);
    expect(() => decodeWorldPack(trailing)).toThrow(/trailing/);
  });

  it("rejects an invalid terrain presence flag", () => {
    const encoded = encodeWorldPack(fixtureWorld());
    expect(() => decodeWorldPack(mutateByte(encoded, 2, 2))).toThrow(/presence flag/);
  });

  it("requires the measured inner core for production artifacts while allowing synthetic terrain fixtures", () => {
    expect(validateWorldSnapshot(fixtureTerrainWorld())).toEqual([]);
    expect(validateWorldSnapshot(fixtureTerrainWorld(), { requireMeasuredInnerTerrain: true })).toEqual([
      "production world is missing the measured inner terrain core and its provenance",
    ]);
    expect(validateWorldSnapshot(fixtureInnerTerrainWorld(), { requireMeasuredInnerTerrain: true })).toEqual([]);
  });

  it("rejects invalid terrain values before encoding", () => {
    const wrongHeightCount = fixtureTerrainWorld();
    wrongHeightCount.terrain!.heights = wrongHeightCount.terrain!.heights.slice(0, -1);
    expect(() => encodeWorldPack(wrongHeightCount)).toThrow(/height count/);

    const nonFiniteHeight = fixtureTerrainWorld();
    nonFiniteHeight.terrain!.heights[0] = Number.NaN;
    expect(() => encodeWorldPack(nonFiniteHeight)).toThrow(/must be finite/);

    const invalidDimensions = fixtureTerrainWorld();
    invalidDimensions.terrain!.cols = 0;
    expect(() => encodeWorldPack(invalidDimensions)).toThrow(/column count/);
  });
});
