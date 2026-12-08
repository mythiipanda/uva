import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import { decodeWorldPack } from "../src/game/world/pack.ts";
import { gradeTerrainForMeasuredStairs } from "../src/game/world/steps.ts";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import {
  buildSampledGridTileGeometry,
  buildTerrain,
  clipHeightfieldGeometryOutsideRectangle,
  createCachedTerrainSampler,
  createHeightfieldBuildContext,
  heightfieldTilePlanKey,
  planInitialHeightfieldTiles,
} from "../src/game/world/terrain.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { createGroundDetailLookup } from "../src/game/world/ground-detail.ts";
import { ChunkBuilder } from "../src/game/world/chunks.ts";
import { OrderedChunkBuilder, serializeChunks } from "../src/game/world/construction/chunk-recording.ts";
import { buildGeometryPayloadFromFragments } from "../src/game/render/merge.ts";
import { assembleCanonicalChunks, firstUseOrderEventsFromFragments } from "../src/game/world/construction/assemble.ts";
import { createFrontageIndex } from "../src/game/world/frontage.ts";
import { pushBuilding } from "../src/game/world/buildings.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { applyOHillMassingOverride, pushOHillDistrictDetail } from "../src/game/world/districts/ohill.ts";
import { applyOHillObservatoryMassingOverride, pushOHillObservatory, shouldUseAuthoredOHillObservatory, worldContainsOHillObservatorySite } from "../src/game/world/districts/ohill-observatory.ts";
import { fingerprintObject } from "../src/game/world/construction/fingerprint.ts";

function argValue(name, fallback = null) {
  const prefix = `--${name}=`;
  const found = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}
function gitValue(args) {
  try { return execFileSync("git", args, { cwd: process.cwd(), encoding: "utf8" }).trim(); } catch { return "unknown"; }
}
function canonical(value) {
  return JSON.stringify(value);
}
function hashConcatenated(fragments, attribute) {
  const hash = createHash("sha256");
  for (const fragment of fragments) hash.update(Buffer.from(fragment[attribute].buffer, fragment[attribute].byteOffset, fragment[attribute].byteLength));
  return hash.digest("hex");
}
function hashNumericArray(values) {
  const copy = Float64Array.from(values);
  return createHash("sha256").update(Buffer.from(copy.buffer)).digest("hex");
}
function sortFragments(fragments) {
  return [...fragments].sort((a, b) => a.stage - b.stage || a.inputOrder - b.inputOrder || a.shard - b.shard || a.order - b.order);
}

const output = argValue("output", ".artifacts/verify-uva/perf2-world-startup/parallel-construction-validation.json");
const packBytes = readFileSync("public/data/world.bin");
const inputSha256 = createHash("sha256").update(packBytes).digest("hex");
const world = gradeTerrainForMeasuredStairs(decodeWorldPack(packBytes));
const materials = createWorldMaterials();
const chunkSize = 128;
const initialDistanceScale = 1;

// Reference chunk generation exactly follows the synchronous input order.
const syncSampler = createCachedTerrainSampler(createTerrainSampler(world.terrain));
const syncChunks = new ChunkBuilder(chunkSize);
buildTerrain(world, syncChunks, materials, syncSampler, { initialDistanceScale });
const syncLandmarks = buildLandmarks(world, materials, syncSampler);
const syncFrontage = createFrontageIndex(world);
const useAuthoredOHillObservatory = worldContainsOHillObservatorySite(world.bounds);
for (const building of world.buildings) {
  if (syncLandmarks.consumedBuildingIds.has(building.id)) continue;
  if (useAuthoredOHillObservatory && shouldUseAuthoredOHillObservatory(building, world.bounds)) continue;
  pushBuilding(syncChunks, applyOHillObservatoryMassingOverride(applyOHillMassingOverride(building)), syncFrontage, syncSampler);
}
pushOHillDistrictDetail(syncChunks, world, syncSampler);
if (useAuthoredOHillObservatory) pushOHillObservatory(syncChunks, syncSampler);
const syncBuilt = syncChunks.build({ solid: materials.solid, water: materials.water, window: materials.window });

// Logical parallel map/reduce: identical stage code and input order, sharded only
// at deterministic building boundaries. This validates the exact arithmetic and
// canonical reduction contract independent of worker completion timing.
const terrainChunks = new OrderedChunkBuilder(chunkSize, 0, 0);
buildTerrain(world, terrainChunks, materials, createCachedTerrainSampler(createTerrainSampler(world.terrain)), { initialDistanceScale, heightfield: false });
const terrainResult = serializeChunks(terrainChunks, 0, 0, terrainChunks.orderEvents);
const frontage = createFrontageIndex(world);
const shardCount = 6;
const shardSize = Math.ceil(world.buildings.length / shardCount);
const unfilteredBuildingResults = [];
for (let shard = 0; shard < shardCount; shard += 1) {
  const chunks = new OrderedChunkBuilder(chunkSize, 1, shard);
  const sampler = createCachedTerrainSampler(createTerrainSampler(world.terrain));
  for (let index = shard * shardSize; index < Math.min(world.buildings.length, (shard + 1) * shardSize); index += 1) {
    const building = world.buildings[index];
    chunks.setInputOrder(index);
    if (useAuthoredOHillObservatory && shouldUseAuthoredOHillObservatory(building, world.bounds)) continue;
    pushBuilding(chunks, applyOHillObservatoryMassingOverride(applyOHillMassingOverride(building)), frontage, sampler);
  }
  unfilteredBuildingResults.push(serializeChunks(chunks, 1, shard, chunks.orderEvents));
}
const conservativeBuildingResults = [];
for (let shard = 0; shard < shardCount; shard += 1) {
  const chunks = new OrderedChunkBuilder(chunkSize, 1, shard);
  const sampler = createCachedTerrainSampler(createTerrainSampler(world.terrain));
  for (let index = shard * shardSize; index < Math.min(world.buildings.length, (shard + 1) * shardSize); index += 1) {
    const building = world.buildings[index];
    chunks.setInputOrder(index);
    if (syncLandmarks.consumedBuildingIds.has(building.id)) continue;
    if (useAuthoredOHillObservatory && shouldUseAuthoredOHillObservatory(building, world.bounds)) continue;
    pushBuilding(chunks, applyOHillObservatoryMassingOverride(applyOHillMassingOverride(building)), frontage, sampler);
  }
  conservativeBuildingResults.push(serializeChunks(chunks, 1, shard, chunks.orderEvents));
}
function fragmentTotalsByInput(results) {
  const totals = new Map();
  for (const result of results) for (const fragment of result.fragments) {
    const current = totals.get(fragment.inputOrder) ?? { triangles: 0, positions: 0, fragments: 0 };
    current.triangles += fragment.triangleCount;
    current.positions += fragment.positions.length;
    current.fragments += 1;
    totals.set(fragment.inputOrder, current);
  }
  return totals;
}
const consumedBuildingInputOrders = new Set();
for (let index = 0; index < world.buildings.length; index += 1) {
  if (syncLandmarks.consumedBuildingIds.has(world.buildings[index].id)) consumedBuildingInputOrders.add(index);
}
let discardedOptimisticFragments = 0;
const buildingResults = unfilteredBuildingResults.map((result) => {
  const fragments = result.fragments.filter((fragment) => {
    const discard = consumedBuildingInputOrders.has(fragment.inputOrder);
    if (discard) discardedOptimisticFragments += 1;
    return !discard;
  });
  return {
    ...result,
    fragments,
    orderEvents: firstUseOrderEventsFromFragments(fragments),
  };
});
const optimisticTotals = fragmentTotalsByInput(buildingResults);
const conservativeTotals = fragmentTotalsByInput(conservativeBuildingResults);
const optimisticInputMismatches = [];
for (const key of new Set([...optimisticTotals.keys(), ...conservativeTotals.keys()])) {
  const a = optimisticTotals.get(key) ?? { triangles: 0, positions: 0, fragments: 0 };
  const b = conservativeTotals.get(key) ?? { triangles: 0, positions: 0, fragments: 0 };
  if (a.triangles !== b.triangles || a.positions !== b.positions) optimisticInputMismatches.push({ inputOrder: key, buildingId: world.buildings[key]?.id, optimistic: a, conservative: b });
}
const districtChunks = new OrderedChunkBuilder(chunkSize, 2, 0);
districtChunks.setInputOrder(world.buildings.length);
pushOHillDistrictDetail(districtChunks, world, syncSampler);
if (useAuthoredOHillObservatory) pushOHillObservatory(districtChunks, syncSampler);
const districtResult = serializeChunks(districtChunks, 2, 0, districtChunks.orderEvents);
const fragmentsBySink = new Map();
const orderEvents = [...terrainResult.orderEvents];
for (const result of buildingResults) orderEvents.push(...result.orderEvents);
orderEvents.push(...districtResult.orderEvents);
for (const result of [terrainResult, ...buildingResults, districtResult]) {
  for (const fragment of result.fragments) {
    const id = `${fragment.key}|${fragment.slot}`;
    if (!fragmentsBySink.has(id)) fragmentsBySink.set(id, []);
    fragmentsBySink.get(id).push(fragment);
  }
}
const rawInputMismatches = [];
for (const snapshot of syncChunks.snapshotSinks()) {
  const fragments = sortFragments(fragmentsBySink.get(`${snapshot.key}|${snapshot.slot}`) ?? []);
  const actual = hashConcatenated(fragments, "positions");
  const expected = hashNumericArray(snapshot.sink.positions);
  if (actual !== expected) rawInputMismatches.push({ key: snapshot.key, slot: snapshot.slot, expected, actual });
}
const reducedPayloads = new Map();
for (const [id, fragments] of fragmentsBySink) {
  const sorted = sortFragments(fragments);
  reducedPayloads.set(id, sorted.reduce((sum, fragment) => sum + fragment.triangleCount, 0) === 0
    ? { positions: new Float32Array(0), normals: new Float32Array(0), colors: new Float32Array(0), indices: null, boundingSphere: { center: [0, 0, 0], radius: 0 }, vertexCount: 0, triangleCount: 0, uniqueVertexCount: 0 }
    : buildGeometryPayloadFromFragments(sorted));
}
const parallelBuilt = await assembleCanonicalChunks(orderEvents, reducedPayloads, { solid: materials.solid, water: materials.water, window: materials.window }, chunkSize);
const chunkFingerprintEqual = canonical(fingerprintObject(syncBuilt.group)) === canonical(fingerprintObject(parallelBuilt.group));

// Heightfield ordered map output must byte-match direct construction for every
// initial tile, including dense inner-boundary clipping and edge LOD keys.
const directSampler = createCachedTerrainSampler(createTerrainSampler(world.terrain));
const directTerrain = buildTerrain(world, new ChunkBuilder(chunkSize), materials, directSampler, {
  initialDistanceScale,
  hardscape: false,
  colonnadeSpots: [],
});
const planSampler = createCachedTerrainSampler(createTerrainSampler(world.terrain));
const plans = planInitialHeightfieldTiles(world, planSampler, initialDistanceScale);
const innerGrid = planSampler.terrain?.inner;
const detailBounds = innerGrid
  ? { minX: innerGrid.originX, minZ: innerGrid.originZ, maxX: innerGrid.originX + (innerGrid.cols - 1) * innerGrid.cellSize, maxZ: innerGrid.originZ + (innerGrid.rows - 1) * innerGrid.cellSize }
  : undefined;
const groundDetail = createGroundDetailLookup(world.areas, world.lines, world.points, detailBounds);
const context = createHeightfieldBuildContext(world, createCachedTerrainSampler(createTerrainSampler(world.terrain)), groundDetail);
const prebuilt = new Map();
for (const plan of plans) {
  let geometry;
  if (plan.grid === "outer") {
    geometry = buildSampledGridTileGeometry(context.renderOuterGrid, plan.tx, plan.tz, plan.widthCells, plan.depthCells, plan.requestedStep, context.writeOuterColor, plan.edgeSteps);
    if (context.innerRect && plan.forceDense) {
      const clipped = clipHeightfieldGeometryOutsideRectangle(geometry, context.innerRect);
      geometry.dispose();
      geometry = clipped;
    }
  } else {
    geometry = buildSampledGridTileGeometry(context.blendedInner, plan.tx, plan.tz, plan.widthCells, plan.depthCells, plan.requestedStep, context.writeInnerColor, plan.edgeSteps);
  }
  prebuilt.set(heightfieldTilePlanKey(plan), {
    positions: geometry.attributes.position.array,
    normals: geometry.attributes.normal.array,
    colors: geometry.attributes.color.array,
    indices: geometry.index.array,
    boundingSphere: { center: geometry.boundingSphere.center.toArray(), radius: geometry.boundingSphere.radius },
  });
}
const hybridSampler = createCachedTerrainSampler(createTerrainSampler(world.terrain));
const hybridTerrain = buildTerrain(world, new ChunkBuilder(chunkSize), materials, hybridSampler, {
  initialDistanceScale,
  hardscape: false,
  colonnadeSpots: [],
  initialHeightfieldTiles: prebuilt,
});
const heightfieldFingerprintEqual = prebuilt.size === 0 && canonical(fingerprintObject(directTerrain.group)) === canonical(fingerprintObject(hybridTerrain.group));

const result = {
  schemaVersion: 1,
  createdAt: new Date().toISOString(),
  provenance: {
    lane: "perf2-world-startup",
    mode: "logical-parallel-map-reduce",
    worktree: process.cwd(),
    commit: gitValue(["rev-parse", "HEAD"]),
    dirty: gitValue(["status", "--porcelain"]).length > 0,
    baseCommit: "bd094a26720e3fa63813396a685c7fdd83cf2fab",
  },
  input: { byteLength: packBytes.byteLength, sha256: inputSha256 },
  chunks: {
    cells: syncBuilt.cells.length,
    parallelCells: parallelBuilt.cells.length,
    triangles: syncBuilt.triangles,
    parallelTriangles: parallelBuilt.triangles,
    fragmentCount: [...fragmentsBySink.values()].reduce((sum, fragments) => sum + fragments.length, 0),
    sinkCount: fragmentsBySink.size,
    rawInputMismatches,
    discardedOptimisticFragments,
    optimisticInputMismatchCount: optimisticInputMismatches.length,
    optimisticInputMismatches: optimisticInputMismatches.slice(0, 20),
    canonicalFingerprintEqual: chunkFingerprintEqual,
  },
  heightfield: {
    initialTileCount: plans.length,
    canonicalFingerprintEqual: heightfieldFingerprintEqual,
  },
  ok: rawInputMismatches.length === 0 && chunkFingerprintEqual && heightfieldFingerprintEqual && syncBuilt.triangles === parallelBuilt.triangles,
};
await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify({ output, ok: result.ok, chunks: { ...result.chunks, rawInputMismatches: result.chunks.rawInputMismatches.length }, heightfield: result.heightfield }, null, 2));
if (!result.ok) process.exit(1);
