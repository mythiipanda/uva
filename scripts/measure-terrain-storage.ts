import { readFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import process from "node:process";
import { decodeWorldPack } from "../src/game/world/pack";
import { PackReader } from "../src/game/world/pack-format";
import { markQuantizedHeightStorage } from "../src/game/world/terrain-height-storage";
import { createTerrainSampler, type TerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot, WorldTerrain } from "../src/types/world";
import { encodeWorldPack } from "./lib/world-pack";

type Representation = "plain" | "float32" | "float64";
type ProbeHeights = number[] | Float32Array | Float64Array;

interface ProbeGrid {
  cellSize: number;
  originX: number;
  originZ: number;
  cols: number;
  rows: number;
  heights: ProbeHeights;
}

interface ProbeTerrain {
  outer: ProbeGrid;
  inner?: ProbeGrid & { blendMeters: number };
}

interface MemoryUsage {
  heapUsed: number;
  arrayBuffers: number;
  external: number;
  rss: number;
  managedBytes: number;
}

const representations = ["plain", "float32", "float64"] as const;
const retain: { value?: unknown } = {};

function memoryUsage(): MemoryUsage {
  const memory = process.memoryUsage();
  return {
    heapUsed: memory.heapUsed,
    arrayBuffers: memory.arrayBuffers,
    external: memory.external,
    rss: memory.rss,
    managedBytes: memory.heapUsed + memory.arrayBuffers,
  };
}

function memoryDelta(before: MemoryUsage, after: MemoryUsage): MemoryUsage {
  return {
    heapUsed: after.heapUsed - before.heapUsed,
    arrayBuffers: after.arrayBuffers - before.arrayBuffers,
    external: after.external - before.external,
    rss: after.rss - before.rss,
    managedBytes: after.managedBytes - before.managedBytes,
  };
}

function collectGarbage(): void {
  const gc = (globalThis as { gc?: () => void }).gc;
  if (!gc) throw new Error("run with node --expose-gc --import tsx scripts/measure-terrain-storage.ts");
  for (let index = 0; index < 3; index += 1) gc();
}

function median(values: readonly number[]): number {
  const ordered = [...values].sort((a, b) => a - b);
  return ordered[Math.floor((ordered.length - 1) / 2)] ?? 0;
}

function medianMemory(values: readonly MemoryUsage[]): MemoryUsage {
  return {
    heapUsed: median(values.map((value) => value.heapUsed)),
    arrayBuffers: median(values.map((value) => value.arrayBuffers)),
    external: median(values.map((value) => value.external)),
    rss: median(values.map((value) => value.rss)),
    managedBytes: median(values.map((value) => value.managedBytes)),
  };
}

function timingSummary(values: readonly number[]): { median: number; min: number; max: number } {
  return { median: median(values), min: Math.min(...values), max: Math.max(...values) };
}

function createHeights(nodeCount: number, representation: Representation): ProbeHeights {
  if (representation === "plain") return new Array<number>(nodeCount);
  if (representation === "float32") return new Float32Array(nodeCount);
  return new Float64Array(nodeCount);
}

function readGrid(reader: PackReader, unitsPerMeter: number, label: string, representation: Representation): ProbeGrid {
  const cellSizeDm = reader.readVarint();
  const originXDm = reader.readSignedVarint();
  const originZDm = reader.readSignedVarint();
  const cols = reader.readVarint();
  const rows = reader.readVarint();
  if (!Number.isInteger(cols) || cols <= 0 || !Number.isInteger(rows) || rows <= 0) throw new Error(`invalid ${label} dimensions`);
  const nodeCount = cols * rows;
  const byteLength = reader.readVarint();
  if (byteLength < nodeCount) throw new Error(`${label} height payload is too short`);
  const payload = new PackReader(reader.readBytes(byteLength));
  const heights = createHeights(nodeCount, representation);
  if (heights instanceof Float32Array) markQuantizedHeightStorage(heights, unitsPerMeter);
  for (let row = 0; row < rows; row += 1) {
    const rowOffset = row * cols;
    let heightUnits = payload.readSignedVarint();
    heights[rowOffset] = heightUnits / unitsPerMeter;
    for (let col = 1; col < cols; col += 1) {
      heightUnits += payload.readSignedVarint();
      heights[rowOffset + col] = heightUnits / unitsPerMeter;
    }
  }
  payload.expectEnd();
  return { cellSize: cellSizeDm / 10, originX: originXDm / 10, originZ: originZDm / 10, cols, rows, heights };
}

function decodeTerrain(bytes: Uint8Array, offset: number, representation: Representation): ProbeTerrain {
  const reader = new PackReader(bytes, offset);
  if (reader.readU8() !== 1) throw new Error("terrain is absent");
  const outer = readGrid(reader, 10, "terrain", representation);
  if (reader.readU8() === 0) return { outer };
  const inner = readGrid(reader, 100, "inner terrain", representation);
  return { outer, inner: { ...inner, blendMeters: reader.readVarint() / 10 } };
}

function commonPrefixLength(a: Uint8Array, b: Uint8Array): number {
  const length = Math.min(a.byteLength, b.byteLength);
  for (let index = 0; index < length; index += 1) if (a[index] !== b[index]) return index;
  return length;
}

function measureTerrainOnce(bytes: Uint8Array, offset: number, representation: Representation): { decodeMs: number; memory: MemoryUsage } {
  collectGarbage();
  const before = memoryUsage();
  const start = performance.now();
  const decoded = decodeTerrain(bytes, offset, representation);
  const decodeMs = performance.now() - start;
  retain.value = decoded;
  if (!Number.isFinite((decoded.outer.heights[0] ?? 0) + (decoded.inner?.heights[0] ?? 0))) throw new Error("non-finite decoded height");
  collectGarbage();
  const after = memoryUsage();
  retain.value = undefined;
  return { decodeMs, memory: memoryDelta(before, after) };
}

function measureConstructionOnce(nodeCount: number, representation: Representation): number {
  collectGarbage();
  const start = performance.now();
  retain.value = createHeights(nodeCount, representation);
  const elapsed = performance.now() - start;
  retain.value = undefined;
  return elapsed;
}

function measureFullDecodeOnce(bytes: Uint8Array): { decodeMs: number; memory: MemoryUsage } {
  collectGarbage();
  const before = memoryUsage();
  const start = performance.now();
  retain.value = decodeWorldPack(bytes);
  const decodeMs = performance.now() - start;
  collectGarbage();
  const after = memoryUsage();
  retain.value = undefined;
  return { decodeMs, memory: memoryDelta(before, after) };
}

function valueComparison(reference: ProbeHeights, candidate: ProbeHeights, quantum: number): {
  changedValues: number;
  maxAbsErrorMeters: number;
  meanAbsErrorMeters: number;
  maxAbsErrorPercentOfQuantum: number;
} {
  let changedValues = 0;
  let maxAbsErrorMeters = 0;
  let totalAbsErrorMeters = 0;
  for (let index = 0; index < reference.length; index += 1) {
    const error = Math.abs((candidate[index] ?? 0) - (reference[index] ?? 0));
    if (error !== 0) changedValues += 1;
    maxAbsErrorMeters = Math.max(maxAbsErrorMeters, error);
    totalAbsErrorMeters += error;
  }
  return {
    changedValues,
    maxAbsErrorMeters,
    meanAbsErrorMeters: totalAbsErrorMeters / reference.length,
    maxAbsErrorPercentOfQuantum: (maxAbsErrorMeters / quantum) * 100,
  };
}

function samplerTerrain(base: WorldTerrain, decoded: ProbeTerrain): WorldTerrain {
  return {
    ...base,
    heights: decoded.outer.heights as WorldTerrain["heights"],
    ...(base.inner && decoded.inner ? { inner: { ...base.inner, heights: decoded.inner.heights as WorldTerrain["heights"] } } : {}),
  };
}

function compareSamplers(base: WorldTerrain, plain: ProbeTerrain, float32: ProbeTerrain, sampleCount: number): {
  sampleCount: number;
  mismatchedSamples: number;
  maxAbsDifferenceMeters: number;
} {
  const reference = createTerrainSampler(samplerTerrain(base, plain));
  const candidate = createTerrainSampler(samplerTerrain(base, float32));
  const width = (base.cols - 1) * base.cellSize;
  const depth = (base.rows - 1) * base.cellSize;
  const steps = Math.max(1, Math.floor(Math.sqrt(sampleCount)));
  let mismatchedSamples = 0;
  let maxAbsDifferenceMeters = 0;
  let actualCount = 0;
  for (let zIndex = 0; zIndex < steps; zIndex += 1) {
    const z = base.originZ + ((zIndex + 0.5) / steps) * depth;
    for (let xIndex = 0; xIndex < steps; xIndex += 1) {
      const x = base.originX + ((xIndex + 0.5) / steps) * width;
      const difference = Math.abs(candidate.sampleHeight(x, z) - reference.sampleHeight(x, z));
      if (difference !== 0) mismatchedSamples += 1;
      maxAbsDifferenceMeters = Math.max(maxAbsDifferenceMeters, difference);
      actualCount += 1;
    }
  }
  return { sampleCount: actualCount, mismatchedSamples, maxAbsDifferenceMeters };
}

function measureSamplerThroughput(sampler: TerrainSampler, points: readonly (readonly [number, number])[]): number {
  for (let index = 0; index < 1000; index += 1) {
    const [x, z] = points[index % points.length]!;
    retain.value = sampler.sampleHeight(x, z);
  }
  const start = performance.now();
  let sum = 0;
  for (const [x, z] of points) sum += sampler.sampleHeight(x, z);
  const elapsed = performance.now() - start;
  if (!Number.isFinite(sum)) throw new Error("non-finite sampler throughput result");
  retain.value = undefined;
  return elapsed;
}

function samplePoints(base: WorldTerrain, sampleCount: number): Array<readonly [number, number]> {
  const width = (base.cols - 1) * base.cellSize;
  const depth = (base.rows - 1) * base.cellSize;
  return Array.from({ length: sampleCount }, (_, index) => [
    base.originX + (((index * 37) % sampleCount) + 0.5) / sampleCount * width,
    base.originZ + (((index * 53) % sampleCount) + 0.5) / sampleCount * depth,
  ]);
}

function integerOption(name: string, fallback: number): number {
  const prefix = `--${name}=`;
  const argument = process.argv.find((value) => value.startsWith(prefix));
  const value = argument ? Number.parseInt(argument.slice(prefix.length), 10) : fallback;
  if (!Number.isInteger(value) || value <= 0) throw new Error(`invalid ${name} option`);
  return value;
}

async function main(): Promise<void> {
  const rounds = integerOption("rounds", 7);
  const sampleCount = integerOption("samples", 16384);
  const speedSampleCount = integerOption("speedSamples", 250000);
  const sourceBytes = await readFile("public/data/world.bin");
  const world = decodeWorldPack(sourceBytes);
  const terrain = world.terrain;
  if (!terrain) throw new Error("production terrain is missing");
  if (!terrain.inner) throw new Error("production measured inner terrain is missing");

  const canonical = encodeWorldPack(world);
  const shiftedCellSize: WorldSnapshot = { ...world, terrain: { ...terrain, cellSize: terrain.cellSize + 1 } };
  const shifted = encodeWorldPack(shiftedCellSize);
  const terrainOffset = commonPrefixLength(canonical, shifted) - 1;
  if (terrainOffset < 0 || canonical[terrainOffset] !== 1) throw new Error("could not isolate terrain payload");

  const innerTerrain = terrain.inner;
  const totalNodes = terrain.cols * terrain.rows + innerTerrain.cols * innerTerrain.rows;
  const timings: Record<Representation, number[]> = { plain: [], float32: [], float64: [] };
  const memories: Record<Representation, MemoryUsage[]> = { plain: [], float32: [], float64: [] };
  for (const representation of representations) measureTerrainOnce(canonical, terrainOffset, representation);
  for (let round = 0; round < rounds; round += 1) {
    for (const representation of representations) {
      const measured = measureTerrainOnce(canonical, terrainOffset, representation);
      timings[representation].push(measured.decodeMs);
      memories[representation].push(measured.memory);
    }
  }

  const construction: Record<Representation, number[]> = { plain: [], float32: [], float64: [] };
  for (const representation of representations) measureConstructionOnce(totalNodes, representation);
  for (let round = 0; round < rounds; round += 1) {
    for (const representation of representations) construction[representation].push(measureConstructionOnce(totalNodes, representation));
  }

  const fullTimings: number[] = [];
  const fullMemories: MemoryUsage[] = [];
  measureFullDecodeOnce(sourceBytes);
  for (let round = 0; round < rounds; round += 1) {
    const measured = measureFullDecodeOnce(sourceBytes);
    fullTimings.push(measured.decodeMs);
    fullMemories.push(measured.memory);
  }

  const plain = decodeTerrain(canonical, terrainOffset, "plain");
  const float32 = decodeTerrain(canonical, terrainOffset, "float32");
  const float64 = decodeTerrain(canonical, terrainOffset, "float64");
  if (!plain.inner || !float32.inner || !float64.inner) throw new Error("probe inner terrain is missing");
  const decode: Record<Representation, { decodeMs: ReturnType<typeof timingSummary>; memory: MemoryUsage }> = {
    plain: { decodeMs: timingSummary(timings.plain), memory: medianMemory(memories.plain) },
    float32: { decodeMs: timingSummary(timings.float32), memory: medianMemory(memories.float32) },
    float64: { decodeMs: timingSummary(timings.float64), memory: medianMemory(memories.float64) },
  };
  const throughputPoints = samplePoints(terrain, speedSampleCount);
  const plainSampler = createTerrainSampler(samplerTerrain(terrain, plain));
  const float32Sampler = createTerrainSampler(samplerTerrain(terrain, float32));
  measureSamplerThroughput(plainSampler, throughputPoints);
  measureSamplerThroughput(float32Sampler, throughputPoints);
  const samplerThroughputMs: Record<"plain" | "float32", number[]> = { plain: [], float32: [] };
  for (let round = 0; round < rounds; round += 1) {
    samplerThroughputMs.plain.push(measureSamplerThroughput(plainSampler, throughputPoints));
    samplerThroughputMs.float32.push(measureSamplerThroughput(float32Sampler, throughputPoints));
  }

  const report = {
    methodology: {
      terrainPayload: "production world.bin is canonically re-encoded; a one-byte cell-size variant isolates the real terrain section, then representation-specific copies of the production varint decode loop are measured",
      memory: "median retained process.memoryUsage delta after three global.gc passes while strongly retaining decoded terrain; managedBytes = heapUsed + arrayBuffers; Node/V8 is a browser-memory proxy, not an exact browser measurement",
      timing: "median wall milliseconds; terrain decode includes storage construction, while constructionMs isolates allocation/zeroing for the production node count",
      samplerComparison: `${sampleCount} stratified samples compare plain-array sampling with quantized float32 storage using the production recovery path`,
    },
    production: {
      packBytes: sourceBytes.byteLength,
      canonicalRoundTripExact: sourceBytes.byteLength === canonical.byteLength && commonPrefixLength(sourceBytes, canonical) === sourceBytes.byteLength,
      outer: { cols: terrain.cols, rows: terrain.rows, nodes: terrain.cols * terrain.rows, cellSize: terrain.cellSize },
      inner: { cols: innerTerrain.cols, rows: innerTerrain.rows, nodes: innerTerrain.cols * innerTerrain.rows, cellSize: innerTerrain.cellSize, blendMeters: innerTerrain.blendMeters },
      totalNodes,
    },
    fullDecodeCurrentImplementation: {
      decodeMs: timingSummary(fullTimings),
      memory: medianMemory(fullMemories),
    },
    constructionMs: Object.fromEntries(representations.map((representation) => [representation, timingSummary(construction[representation])])),
    samplerThroughputMs: {
      sampleCount: speedSampleCount,
      plain: timingSummary(samplerThroughputMs.plain),
      float32WithQuantizedRecovery: timingSummary(samplerThroughputMs.float32),
    },
    terrainSectionDecode: decode,
    memorySavingsVsPlainBytes: {
      float32Managed: decode.plain.memory.managedBytes - decode.float32.memory.managedBytes,
      float64Managed: decode.plain.memory.managedBytes - decode.float64.memory.managedBytes,
    },
    numericComparison: {
      float32: {
        outerValues: valueComparison(plain.outer.heights, float32.outer.heights, 0.1),
        innerValues: valueComparison(plain.inner.heights, float32.inner.heights, 0.01),
        samplerWithQuantizedRecovery: compareSamplers(terrain, plain, float32, sampleCount),
      },
      float64: {
        outerValues: valueComparison(plain.outer.heights, float64.outer.heights, 0.1),
        innerValues: valueComparison(plain.inner.heights, float64.inner.heights, 0.01),
      },
    },
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
