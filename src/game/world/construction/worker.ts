import type { WorldSnapshot } from "@/types/world";
import type { ChunkSlot } from "../chunks";
import { decodeWorldPack } from "../pack";
import { gradeTerrainForMeasuredStairs } from "../steps";
import { buildGeometryPayloadFromFragments } from "../../render/merge";
import { createWorldMaterials } from "../../render/materials";
import { OrderedChunkBuilder, serializeChunks } from "./chunk-recording";
import { buildSampledGridTileGeometry, buildTerrain, clipHeightfieldGeometryOutsideRectangle, createCachedTerrainSampler, createHeightfieldBuildContext } from "../terrain";
import { createTerrainSampler } from "../terrain-sampler";
import { createGroundDetailLookup, type GroundDetailLookup } from "../ground-detail";
import { createFrontageIndex } from "../frontage";
import { pushBuilding } from "../buildings";
import { applyOHillMassingOverride } from "../districts/ohill";
import { applyOHillObservatoryMassingOverride, shouldUseAuthoredOHillObservatory } from "../districts/ohill-observatory";
import {
  fragmentTransferables,
  generationTransferables,
  heightfieldTransferables,
  reducedChunkTransferables,
  reducedChunksTransferables,
  type ConstructionWorkerRequest,
  type ConstructionWorkerResponse,
  type HeightfieldTilePayload,
  type TerrainHardscapeResult,
  type WorldInputFingerprint,
} from "./protocol";

interface WorkerContext {
  world: WorldSnapshot | null;
  input: WorldInputFingerprint | null;
}

const context: WorkerContext = { world: null, input: null };

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes.slice(0));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function requireWorld(): { world: WorldSnapshot; input: WorldInputFingerprint } {
  if (!context.world || !context.input) throw new Error("construction worker used before prepare completed");
  return { world: context.world, input: context.input };
}

let cachedHeightfieldWorld: WorldSnapshot | null = null;
let cachedHeightfieldContext: ReturnType<typeof createHeightfieldBuildContext> | null = null;
let cachedGroundDetail: GroundDetailLookup | null = null;

function heightfieldContextFor(world: WorldSnapshot): ReturnType<typeof createHeightfieldBuildContext> {
  if (cachedHeightfieldWorld === world) return cachedHeightfieldContext;
  const sampler = createCachedTerrainSampler(createTerrainSampler(world.terrain));
  const innerGrid = sampler.terrain?.inner;
  const detailBounds = innerGrid
    ? {
        minX: innerGrid.originX,
        minZ: innerGrid.originZ,
        maxX: innerGrid.originX + (innerGrid.cols - 1) * innerGrid.cellSize,
        maxZ: innerGrid.originZ + (innerGrid.rows - 1) * innerGrid.cellSize,
      }
    : undefined;
  cachedGroundDetail = createGroundDetailLookup(world.areas, world.lines, world.points, detailBounds);
  cachedHeightfieldContext = createHeightfieldBuildContext(world, sampler, cachedGroundDetail);
  cachedHeightfieldWorld = world;
  return cachedHeightfieldContext;
}

function geometryToHeightfieldPayload(job: import("./protocol").HeightfieldTileJob, geometry: import("three").BufferGeometry): HeightfieldTilePayload {
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const color = geometry.getAttribute("color");
  const index = geometry.getIndex();
  const sphere = geometry.boundingSphere;
  if (!position || !normal || !color || !index || !sphere) throw new Error("heightfield geometry missing required attribute");
  return {
    job,
    positions: position.array as Float32Array,
    normals: normal.array as Float32Array,
    colors: color.array as Float32Array,
    indices: index.array as Uint16Array | Uint32Array,
    boundingSphere: {
      center: [sphere.center.x, sphere.center.y, sphere.center.z],
      radius: sphere.radius,
    },
  };
}

function postResponse(response: ConstructionWorkerResponse, transferables: Transferable[] = []): void {
  (self as unknown as { postMessage(message: ConstructionWorkerResponse, transfer: Transferable[]): void }).postMessage(response, transferables);
}

function reduceChunkFragments(key: string, slot: ChunkSlot, fragments: import("./protocol").SerializedGeometrySinkFragment[]): import("./protocol").ReducedChunkResult {
  const sorted = [...fragments].sort((a, b) => a.stage - b.stage || a.inputOrder - b.inputOrder || a.shard - b.shard || a.order - b.order);
  const payload = sorted.reduce((sum, fragment) => sum + fragment.triangleCount, 0) === 0
    ? {
        positions: new Float32Array(0),
        normals: new Float32Array(0),
        colors: new Float32Array(0),
        indices: null,
        boundingSphere: { center: [0, 0, 0] as [number, number, number], radius: 0 },
        vertexCount: 0,
        triangleCount: 0,
        uniqueVertexCount: 0,
      }
    : buildGeometryPayloadFromFragments(sorted);
  return { key, slot, payload };
}

async function handleMessage(message: ConstructionWorkerRequest): Promise<void> {
  if (message.type === "prepare") {
    const sha256 = await sha256Hex(message.bytes);
    const world = gradeTerrainForMeasuredStairs(decodeWorldPack(message.bytes));
    context.world = world;
    context.input = { byteLength: message.bytes.byteLength, sha256 };
    postResponse({
      type: "ready",
      jobId: message.jobId,
      input: context.input,
      counts: {
        buildings: world.buildings.length,
        areas: world.areas.length,
        lines: world.lines.length,
        points: world.points.length,
      },
    });
    return;
  }

  const { world, input } = requireWorld();

  if (message.type === "terrain-hardscape") {
    const materials = createWorldMaterials();
    const chunks = new OrderedChunkBuilder(128, 0, 0);
    const sampler = createCachedTerrainSampler(createTerrainSampler(world.terrain));
    const terrain = buildTerrain(world, chunks, materials, sampler, {
      initialDistanceScale: message.initialDistanceScale,
      heightfield: false,
    });
    const result: TerrainHardscapeResult = {
      ...serializeChunks(chunks, 0, 0, chunks.orderEvents),
      colonnadeSpots: terrain.colonnadeSpots.map((spot) => [spot[0], spot[1]]),
      userData: { ...terrain.group.userData },
    };
    materials.dispose();
    postResponse({ type: "terrain-hardscape", jobId: message.jobId, input, result }, generationTransferables(result));
    return;
  }

  if (message.type === "buildings") {
    const chunks = new OrderedChunkBuilder(128, 1, message.shard);
    const sampler = createCachedTerrainSampler(createTerrainSampler(world.terrain));
    const frontage = createFrontageIndex(world);
    const consumed = new Set(message.consumedBuildingIds);
    for (let index = message.startIndex; index < message.endIndex; index += 1) {
      const building = world.buildings[index]!;
      chunks.setInputOrder(index);
      if (consumed.has(building.id)) continue;
      if (message.useAuthoredOHillObservatory && shouldUseAuthoredOHillObservatory(building, world.bounds)) continue;
      pushBuilding(chunks, applyOHillObservatoryMassingOverride(applyOHillMassingOverride(building)), frontage, sampler);
    }
    const result = serializeChunks(chunks, 1, message.shard, chunks.orderEvents);
    postResponse({ type: "buildings", jobId: message.jobId, input, shard: message.shard, result }, generationTransferables(result));
    return;
  }

  if (message.type === "reduce-chunk") {
    const result = reduceChunkFragments(message.key, message.slot, message.fragments);
    postResponse({ type: "reduce-chunk", jobId: message.jobId, input, result }, reducedChunkTransferables(result));
    return;
  }

  if (message.type === "reduce-chunks") {
    const results = message.jobs.map((job) => reduceChunkFragments(job.key, job.slot, job.fragments));
    postResponse({ type: "reduce-chunks", jobId: message.jobId, input, results }, reducedChunksTransferables(results));
    return;
  }

  if (message.type === "heightfield-tiles") {
    const context = heightfieldContextFor(world);
    if (!context) {
      postResponse({ type: "heightfield-tiles", jobId: message.jobId, input, tiles: [] }, heightfieldTransferables([]));
      return;
    }
    const tiles: HeightfieldTilePayload[] = [];
    for (const job of message.jobs) {
      if (job.grid === "outer") {
        let geometry = buildSampledGridTileGeometry(
          context.renderOuterGrid,
          job.tx,
          job.tz,
          job.widthCells,
          job.depthCells,
          job.requestedStep,
          context.writeOuterColor,
          job.edgeSteps,
        );
        if (context.innerRect && job.forceDense) {
          const clipped = clipHeightfieldGeometryOutsideRectangle(geometry, context.innerRect);
          geometry.dispose();
          geometry = clipped;
        }
        tiles.push(geometryToHeightfieldPayload(job, geometry));
      } else {
        if (!context.blendedInner || !context.writeInnerColor) throw new Error("inner heightfield job without inner grid");
        const geometry = buildSampledGridTileGeometry(
          context.blendedInner,
          job.tx,
          job.tz,
          job.widthCells,
          job.depthCells,
          job.requestedStep,
          context.writeInnerColor,
          job.edgeSteps,
        );
        tiles.push(geometryToHeightfieldPayload(job, geometry));
      }
    }
    postResponse({ type: "heightfield-tiles", jobId: message.jobId, input, tiles }, heightfieldTransferables(tiles));
    return;
  }
}

self.addEventListener("message", (event: MessageEvent<ConstructionWorkerRequest>) => {
  const message = event.data;
  handleMessage(message).catch((error) => {
    postResponse({
      type: "error",
      jobId: message.jobId,
      message: error instanceof Error ? error.message : String(error),
      ...(error instanceof Error && error.stack ? { stack: error.stack } : {}),
    });
  });
});
