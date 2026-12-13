import * as THREE from "three";
import type { WorldRenderSystem, WorldViewContext } from "@/game/core/systems";
import type { QualityLevel, Season } from "@/types/game";
import type { WorldSnapshot } from "@/types/world";
import { applyStylizedLightingToObject, ATMOSPHERE_UNIFORMS, createWorldMaterials, type WorldMaterials } from "../render/materials";
import { QUALITY_PROFILES } from "../render/quality";
import { pushBuilding } from "./buildings";
import { ChunkBuilder, type BuiltChunkCell } from "./chunks";
import { type CollisionOptions } from "./collision";
import { buildWorldEdge } from "./edge";
import { buildLandmarks } from "./landmarks";
import { atmosphereFogDistances, SkyRig } from "./sky";
import { createFrontageIndex } from "./frontage";
import { buildColonnadeColumns, buildTerrain, createCachedTerrainSampler, heightfieldTilePlanKey, planInitialHeightfieldTiles, type HeightfieldTileGeometryPayload } from "./terrain";
import { createTerrainSampler } from "./terrain-sampler";
import { buildVegetation } from "./vegetation";
import { buildGroundObjects, type GroundObjectsStats } from "./ground-objects";
import { buildLotlInstallationLayout } from "./lotl-installation-layout";
import { createLotlInstallation, type LotlQualityStats } from "./lotl-installation";
import type { WorldConstructionObserver } from "./construction/observer";
import { WorldConstructionWorkerPool } from "./construction/orchestrator";
import { fingerprintWorldPackBytes } from "./construction/input";
import { OrderedChunkBuilder, serializeChunks } from "./construction/chunk-recording";
import { assembleCanonicalChunks, firstUseOrderEventsFromFragments } from "./construction/assemble";
import { fragmentTransferables, type ChunkGenerationResult, type HeightfieldTileJob, type ReduceChunkJob, type SerializedGeometrySinkFragment } from "./construction/protocol";
import { applyOHillMassingOverride, pushOHillDistrictDetail } from "./districts/ohill";
import {
  applyOHillObservatoryMassingOverride,
  pushOHillObservatory,
  shouldUseAuthoredOHillObservatory,
  worldContainsOHillObservatorySite,
} from "./districts/ohill-observatory";

export interface WorldRendererOptions extends CollisionOptions {
  scene?: THREE.Scene;
  shadows?: boolean;
  timeOfDay?: number;
  season?: Season;
  quality?: QualityLevel;
  chunkSize?: number;
  measuredCanopyPilot?: boolean;
  constructionObserver?: WorldConstructionObserver | undefined;
}

export interface WorldRendererStats {
  chunks: number;
  triangles: number;
  landmarkGroups: number;
  groundObjects: GroundObjectsStats;
  lotl?: {
    active: LotlQualityStats;
    byTier: Record<QualityLevel, LotlQualityStats>;
  };
}

const yieldToMainThread = (): Promise<void> => new Promise((resolve) => {
  if (typeof MessageChannel === "undefined") {
    setTimeout(resolve, 0);
    return;
  }
  const channel = new MessageChannel();
  channel.port1.onmessage = () => {
    channel.port1.close();
    channel.port2.close();
    resolve();
  };
  channel.port2.postMessage(null);
});

const WINDOW_CULL_DISTANCE = 520;
const WINDOW_CULL_HYSTERESIS = 72;

export interface WorldRenderer extends WorldRenderSystem {
  readonly stats: WorldRendererStats;
  readonly materials: WorldMaterials;
  setTimeOfDay(hours: number): void;
  setSeason(season: Season): void;
  consumeShadowRefresh(): boolean;
}

function applyInitialWorldEnvironment(
  materials: WorldMaterials,
  sky: SkyRig,
  vegetation: ReturnType<typeof buildVegetation>,
  initialQuality: QualityLevel,
  initialSeason: Season,
  qualityWasSpecified: boolean,
  timeOfDay?: number | undefined,
): void {
  if (timeOfDay !== undefined) sky.setTimeOfDay(timeOfDay);
  ATMOSPHERE_UNIFORMS.surfaceDetail.value = QUALITY_PROFILES[initialQuality].surfaceDetail;
  vegetation.setSeason(initialSeason);
  sky.setSeason(initialSeason);
  if (qualityWasSpecified) {
    sky.setQuality(initialQuality);
    vegetation.setQuality(initialQuality);
  }
  vegetation.setNight(sky.nightAmount > 0.5);
  materials.window.emissiveIntensity = sky.nightAmount;
}

interface WorldRendererCompositionInput {
  group: THREE.Group;
  materials: WorldMaterials;
  sky: SkyRig;
  terrain: ReturnType<typeof buildTerrain>;
  edge: THREE.Object3D;
  landmarks: ReturnType<typeof buildLandmarks>;
  built: { group: THREE.Group; triangles: number; cells: BuiltChunkCell[] };
  chunkCount: number;
  cellSize: number;
  vegetation: ReturnType<typeof buildVegetation>;
  groundObjects: ReturnType<typeof buildGroundObjects>;
  lotl: ReturnType<typeof createLotlInstallation> | null;
  initialQuality: QualityLevel;
  initialSeason: Season;
  qualityWasSpecified: boolean;
  timeOfDay?: number | undefined;
  constructionObserver?: WorldConstructionObserver | undefined;
}

function composeWorldRenderer(composition: WorldRendererCompositionInput): WorldRenderer {
  const {
    group,
    materials,
    sky,
    terrain,
    edge,
    landmarks,
    built,
    chunkCount,
    cellSize,
    vegetation,
    groundObjects,
    lotl,
    initialQuality,
    initialSeason,
    constructionObserver,
  } = composition;

  // Window bands are sub-pixel past a few hundred meters; drop them at
  // distance (with hysteresis) while the wall shell stays for the skyline.
  const windowCells: { x: number; z: number; mesh: THREE.Mesh; near: boolean }[] = [];
  const cellRadius = Math.SQRT1_2 * cellSize;
  for (const cell of built.cells) {
    const mesh = cell.meshes.window;
    if (mesh) windowCells.push({ x: cell.x, z: cell.z, mesh, near: true });
  }

  // Bake matrices once, then freeze the static subtrees (chunks, terrain,
  // landmarks, vegetation, installation) so per-frame matrix updates skip
  // thousands of never-moving objects. The sky rig stays live: the sun moves
  // with time-of-day and clouds animate.
  constructionObserver?.begin?.("world.matrix-freeze");
  try {
    group.updateMatrixWorld(true);
    for (const root of [built.group, terrain.group, edge, landmarks.group, vegetation.group, groundObjects.group, ...(lotl ? [lotl.group] : [])]) {
      root.traverse((object) => {
        object.matrixAutoUpdate = false;
      });
    }
  } finally {
    constructionObserver?.end?.("world.matrix-freeze");
  }

  let season = initialSeason;
  let quality: QualityLevel = initialQuality;
  let disposed = false;

  const stats: WorldRendererStats = {
    chunks: chunkCount,
    triangles: built.triangles,
    landmarkGroups: landmarks.group.children.length,
    groundObjects: groundObjects.stats,
    ...(lotl
      ? {
        lotl: {
          active: lotl.activeStats,
          byTier: lotl.statsByTier,
        },
      }
      : {}),
  };

  return {
    group,
    stats,
    materials,

    update(elapsedSeconds: number, nextQuality: QualityLevel, nextSeason: Season, view: WorldViewContext = {}): void {
      if (disposed) return;
      if (view.cameraX !== undefined && view.cameraZ !== undefined) {
        const cameraX = view.cameraX;
        const cameraZ = view.cameraZ;
        terrain.updateView(cameraX, cameraZ, {
          distanceScale: QUALITY_PROFILES[nextQuality].terrainDistanceScale * (view.resolutionScale ?? 1),
        });
        if (vegetation.updateView(cameraX, cameraZ)) sky.refreshShadows();
        sky.setShadowFocus(cameraX, cameraZ);
        for (const cell of windowCells) {
          const d = Math.max(0, Math.hypot(cell.x - cameraX, cell.z - cameraZ) - cellRadius);
          const near = cell.near ? d < WINDOW_CULL_DISTANCE + WINDOW_CULL_HYSTERESIS : d < WINDOW_CULL_DISTANCE;
          if (near !== cell.near) {
            cell.near = near;
            cell.mesh.visible = near;
          }
        }
      }
      if (nextQuality !== quality) {
        quality = nextQuality;
        sky.setQuality(quality);
        vegetation.setQuality(quality);
        lotl?.setQuality(quality);
        if (stats.lotl && lotl) stats.lotl.active = lotl.activeStats;
        ATMOSPHERE_UNIFORMS.surfaceDetail.value = QUALITY_PROFILES[quality].surfaceDetail;
        sky.refreshShadows();
      }
      if (nextSeason !== season) {
        season = nextSeason;
        sky.setSeason(season);
        vegetation.setSeason(season);
        lotl?.setSeason(season);
        sky.refreshShadows();
      }
      sky.update(elapsedSeconds);
      materials.waterTime.value = elapsedSeconds;
      vegetation.updateTime(elapsedSeconds);
      const night = sky.nightAmount > 0.55;
      vegetation.setNight(night);
      if (view.cameraFocalPixels !== undefined) lotl?.setCameraFocalPixels(view.cameraFocalPixels);
      lotl?.setNightAmount(sky.nightAmount);
      materials.window.emissiveIntensity = sky.nightAmount * 0.95;
      materials.water.opacity = 0.82 - sky.nightAmount * 0.12;
    },

    consumeShadowRefresh(): boolean {
      return sky.consumeShadowRefresh();
    },

    setTimeOfDay(hours: number): void {
      sky.setTimeOfDay(hours);
    },

    setSeason(next: Season): void {
      season = next;
      sky.setSeason(next);
      vegetation.setSeason(next);
      lotl?.setSeason(next);
      sky.refreshShadows();
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      sky.dispose();
      vegetation.dispose();
      groundObjects.dispose();
      lotl?.dispose();
      materials.dispose();
      group.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.Points || object instanceof THREE.InstancedMesh) {
          object.geometry.dispose();
          const material = object.material;
          if (Array.isArray(material)) material.forEach((m) => m.dispose());
          else material.dispose();
        }
      });
      group.clear();
    },
  };
}

export function createWorldRenderer(world: WorldSnapshot, options: WorldRendererOptions = {}): WorldRenderer {
  const constructionObserver = options.constructionObserver;
  const group = new THREE.Group();
  group.name = "world";

  const materials = createWorldMaterials();
  const center = {
    x: (world.bounds.minX + world.bounds.maxX) / 2,
    z: (world.bounds.minZ + world.bounds.maxZ) / 2,
  };
  const span = Math.max(world.bounds.maxX - world.bounds.minX, world.bounds.maxZ - world.bounds.minZ);

  const skyOptions: ConstructorParameters<typeof SkyRig>[0] = {
    shadows: options.shadows ?? true,
    ...atmosphereFogDistances(span),
    center,
  };
  if (options.scene) skyOptions.scene = options.scene;
  const sky = new SkyRig(skyOptions);
  group.add(sky.group);

  const initialQuality = options.quality ?? "high";
  const terrainSampler = createCachedTerrainSampler(createTerrainSampler(world.terrain));
  const chunks = new ChunkBuilder(options.chunkSize ?? 128);
  const terrain = buildTerrain(world, chunks, materials, terrainSampler, {
    initialDistanceScale: QUALITY_PROFILES[initialQuality].terrainDistanceScale,
    constructionObserver,
  });
  group.add(terrain.group);

  const edge = buildWorldEdge(world);
  group.add(edge);

  constructionObserver?.begin?.("landmarks.build");
  let landmarks: ReturnType<typeof buildLandmarks>;
  try {
    landmarks = buildLandmarks(world, materials, terrainSampler);
  } finally {
    constructionObserver?.end?.("landmarks.build");
  }
  group.add(landmarks.group);

  constructionObserver?.begin?.("buildings.ordinary-and-districts");
  const frontage = createFrontageIndex(world);
  const useAuthoredOHillObservatory = worldContainsOHillObservatorySite(world.bounds);
  for (const building of world.buildings) {
    if (landmarks.consumedBuildingIds.has(building.id)) continue;
    if (useAuthoredOHillObservatory && shouldUseAuthoredOHillObservatory(building, world.bounds)) continue;
    pushBuilding(chunks, applyOHillObservatoryMassingOverride(applyOHillMassingOverride(building)), frontage, terrainSampler);
  }
  pushOHillDistrictDetail(chunks, world, terrainSampler);
  if (useAuthoredOHillObservatory) pushOHillObservatory(chunks, terrainSampler);
  constructionObserver?.end?.("buildings.ordinary-and-districts");

  constructionObserver?.begin?.("chunks.weld-build");
  let built: ReturnType<ChunkBuilder["build"]>;
  try {
    built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });
  } finally {
    constructionObserver?.end?.("chunks.weld-build");
  }
  group.add(built.group);

  constructionObserver?.begin?.("vegetation.build");
  let vegetation: ReturnType<typeof buildVegetation>;
  try {
    vegetation = buildVegetation(world, terrainSampler, {
      measuredCanopyPilot: options.measuredCanopyPilot ?? false,
      groundDetail: terrain.groundDetail,
    });
  } finally {
    constructionObserver?.end?.("vegetation.build");
  }
  group.add(vegetation.group);
  constructionObserver?.begin?.("ground-objects.build");
  let groundObjects: ReturnType<typeof buildGroundObjects>;
  try {
    groundObjects = buildGroundObjects(world, terrainSampler);
  } finally {
    constructionObserver?.end?.("ground-objects.build");
  }
  group.add(groundObjects.group);
  applyStylizedLightingToObject(group);

  const initialSeason = options.season ?? "summer";
  applyInitialWorldEnvironment(materials, sky, vegetation, initialQuality, initialSeason, options.quality !== undefined, options.timeOfDay);
  constructionObserver?.begin?.("lotl.build");
  let lotlLayout: ReturnType<typeof buildLotlInstallationLayout>;
  let lotl: ReturnType<typeof createLotlInstallation> | null = null;
  try {
    lotlLayout = buildLotlInstallationLayout(world, terrainSampler);
    lotl = lotlLayout
      ? createLotlInstallation(lotlLayout, { quality: initialQuality, season: initialSeason, nightAmount: sky.nightAmount })
      : null;
  } finally {
    constructionObserver?.end?.("lotl.build");
  }
  if (lotl) group.add(lotl.group);

  return composeWorldRenderer({
    group,
    materials,
    sky,
    terrain,
    edge,
    landmarks,
    built,
    chunkCount: chunks.chunkCount,
    cellSize: chunks.cellSize,
    vegetation,
    groundObjects,
    lotl,
    initialQuality,
    initialSeason,
    qualityWasSpecified: options.quality !== undefined,
    timeOfDay: options.timeOfDay,
    constructionObserver,
  });

}


export interface ParallelWorldRendererConstructionOptions {
  packBytes?: ArrayBuffer | undefined;
  workerCount?: number | undefined;
  mainThreadWorkReady?: Promise<void> | undefined;
}

/**
 * Browser production construction path. The synchronous compatibility API
 * above remains authoritative for tests/non-browser tooling; this path runs
 * the same deterministic generation stages in workers, reduces canonical
 * stage/shard/input order rather than completion order, and only returns after
 * the completed renderer object graph is fully assembled.
 */
export async function createWorldRendererParallel(
  world: WorldSnapshot,
  options: WorldRendererOptions = {},
  construction: ParallelWorldRendererConstructionOptions = {},
): Promise<WorldRenderer> {
  const constructionObserver = options.constructionObserver;
  const workerCount = construction.workerCount ?? WorldConstructionWorkerPool.recommendedSize();
  if (!construction.packBytes || workerCount <= 0 || typeof Worker === "undefined") {
    return createWorldRenderer(world, options);
  }

  const packBytes = construction.packBytes;
  const pool = new WorldConstructionWorkerPool(workerCount);
  try {
    const initialQuality = options.quality ?? "high";
    const initialDistanceScale = QUALITY_PROFILES[initialQuality].terrainDistanceScale;
    const expectedInputPromise = fingerprintWorldPackBytes(packBytes);
    const preparePromise = (async () => {
      const [expectedInput, inputs] = await Promise.all([
        expectedInputPromise,
        pool.prepare(packBytes),
      ]);
      for (const input of inputs) {
        if (input.byteLength !== expectedInput.byteLength || input.sha256 !== expectedInput.sha256) {
          throw new Error("construction worker decoded input fingerprint mismatch");
        }
      }
      return inputs;
    })();
    constructionObserver?.begin?.("worker.generate");
    const terrainPromise = (async () => {
      const response = await pool.submit({
        type: "terrain-hardscape",
        jobId: 0,
        initialDistanceScale,
      });
      if (response.type !== "terrain-hardscape") throw new Error("unexpected terrain construction worker response");
      return response.result;
    })();

    const group = new THREE.Group();
    group.name = "world";
    const materials = createWorldMaterials();
    const center = {
      x: (world.bounds.minX + world.bounds.maxX) / 2,
      z: (world.bounds.minZ + world.bounds.maxZ) / 2,
    };
    const span = Math.max(world.bounds.maxX - world.bounds.minX, world.bounds.maxZ - world.bounds.minZ);
    const skyOptions: ConstructorParameters<typeof SkyRig>[0] = {
      shadows: options.shadows ?? true,
      ...atmosphereFogDistances(span),
      center,
    };
    // Keep scene-level fog/background unattached while the completed world is
    // assembled off-scene; attach atomically just before returning below.
    const sky = new SkyRig(skyOptions);
    group.add(sky.group);

    const terrainSampler = createCachedTerrainSampler(createTerrainSampler(world.terrain));
    const edge = buildWorldEdge(world);
    const initialHeightfieldPlans = planInitialHeightfieldTiles(world, terrainSampler, initialDistanceScale);

    const heightfieldBatchCount = Math.max(1, pool.size * 3);
    const heightfieldBatchSize = Math.ceil(initialHeightfieldPlans.length / heightfieldBatchCount);
    const heightfieldPromises: Array<Promise<void>> = [];
    const prebuiltHeightfieldTiles = new Map<string, HeightfieldTileGeometryPayload>();
    for (let batch = 0; batch < heightfieldBatchCount; batch += 1) {
      const jobs: HeightfieldTileJob[] = initialHeightfieldPlans.slice(batch * heightfieldBatchSize, (batch + 1) * heightfieldBatchSize).map((plan) => ({
        grid: plan.grid,
        tx: plan.tx,
        tz: plan.tz,
        widthCells: plan.widthCells,
        depthCells: plan.depthCells,
        level: plan.level,
        requestedStep: plan.requestedStep,
        edgeSteps: plan.edgeSteps,
        edgeStepKey: plan.edgeStepKey,
        forceDense: plan.forceDense,
      }));
      if (jobs.length === 0) continue;
      heightfieldPromises.push((async () => {
        const response = await pool.submit({
          type: "heightfield-tiles",
          jobId: 0,
          initialDistanceScale,
          jobs,
        });
        if (response.type !== "heightfield-tiles") throw new Error("unexpected heightfield construction worker response");
        for (const tile of response.tiles) {
          prebuiltHeightfieldTiles.set(heightfieldTilePlanKey(tile.job), tile);
        }
      })());
    }

    const useAuthoredOHillObservatory = worldContainsOHillObservatorySite(world.bounds);
    constructionObserver?.begin?.("buildings.ordinary-and-districts");

    // Start ordinary-building generation before the landmark object pass.
    // Landmark consumption is only known after that main-thread pass, so the
    // workers optimistically generate every ordinary footprint in deterministic
    // input order. Consumed landmark fragments are discarded before reduction;
    // this uses otherwise-idle worker time and never changes canonical inputs,
    // ordering, or the assembled output.
    const buildingShardCount = Math.max(1, pool.size * 2);
    const shardSize = Math.ceil(world.buildings.length / buildingShardCount);
    const buildingPromises: Array<Promise<ChunkGenerationResult>> = [];
    for (let shard = 0; shard < buildingShardCount; shard += 1) {
      const startIndex = shard * shardSize;
      const endIndex = Math.min(world.buildings.length, startIndex + shardSize);
      if (startIndex >= endIndex) continue;
      buildingPromises.push((async () => {
        const response = await pool.submit({
          type: "buildings",
          jobId: 0,
          shard,
          startIndex,
          endIndex,
          consumedBuildingIds: [],
          useAuthoredOHillObservatory,
        });
        if (response.type !== "buildings") throw new Error("unexpected building construction worker response");
        return response.result;
      })());
    }

    // Worker decode/generation is already in flight. Pause only the
    // main-thread construction stages until the runtime's original
    // presented-frame gate releases them.
    await (construction.mainThreadWorkReady ?? Promise.resolve());
    const districtChunks = new OrderedChunkBuilder(options.chunkSize ?? 128, 2, 0);
    districtChunks.setInputOrder(world.buildings.length);
    pushOHillDistrictDetail(districtChunks, world, terrainSampler);
    if (useAuthoredOHillObservatory) pushOHillObservatory(districtChunks, terrainSampler);
    const districtResult = serializeChunks(districtChunks, 2, 0, districtChunks.orderEvents);

    // Warm the deterministic main-thread stages with worker-built heightfield
    // tiles before landmark construction. This preserves the exact synchronous
    // object graph while keeping every individual main-thread construction
    // burst below the startup long-task ceiling.
    await Promise.all(heightfieldPromises);
    await yieldToMainThread();
    const terrain = buildTerrain(world, new ChunkBuilder(options.chunkSize ?? 128), materials, terrainSampler, {
      initialDistanceScale,
      hardscape: false,
      colonnadeSpots: [],
      initialHeightfieldTiles: prebuiltHeightfieldTiles,
      constructionObserver,
    });
    if (prebuiltHeightfieldTiles.size !== 0) throw new Error(`unused parallel heightfield tile payloads: ${prebuiltHeightfieldTiles.size}`);
    await yieldToMainThread();

    constructionObserver?.begin?.("vegetation.build");
    let vegetation: ReturnType<typeof buildVegetation>;
    try {
      vegetation = buildVegetation(world, terrainSampler, {
        measuredCanopyPilot: options.measuredCanopyPilot ?? false,
        groundDetail: terrain.groundDetail,
      });
    } finally {
      constructionObserver?.end?.("vegetation.build");
    }
    constructionObserver?.begin?.("ground-objects.build");
    let groundObjects: ReturnType<typeof buildGroundObjects>;
    try {
      groundObjects = buildGroundObjects(world, terrainSampler);
    } finally {
      constructionObserver?.end?.("ground-objects.build");
    }
    await yieldToMainThread();

    constructionObserver?.begin?.("landmarks.build");
    let landmarks: ReturnType<typeof buildLandmarks>;
    try {
      landmarks = buildLandmarks(world, materials, terrainSampler);
    } finally {
      constructionObserver?.end?.("landmarks.build");
    }

    await preparePromise;
    const consumedBuildingInputOrders = new Set<number>();
    for (let index = 0; index < world.buildings.length; index += 1) {
      if (landmarks.consumedBuildingIds.has(world.buildings[index]!.id)) consumedBuildingInputOrders.add(index);
    }
    const discardConsumedBuildingArtifacts = (result: ChunkGenerationResult): ChunkGenerationResult => {
      const fragments = result.fragments.filter((fragment) => !consumedBuildingInputOrders.has(fragment.inputOrder));
      return {
        ...result,
        fragments,
        orderEvents: firstUseOrderEventsFromFragments(fragments),
      };
    };

    const terrainResult = await terrainPromise;
    const buildingResults = (await Promise.all(buildingPromises)).map(discardConsumedBuildingArtifacts);
    constructionObserver?.end?.("buildings.ordinary-and-districts");
    constructionObserver?.end?.("worker.generate");

    const fragmentsBySink = new Map<string, SerializedGeometrySinkFragment[]>();
    const orderEvents = [...terrainResult.orderEvents, ...districtResult.orderEvents];
    const addGenerationResult = (result: ChunkGenerationResult): void => {
      orderEvents.push(...result.orderEvents);
      for (const fragment of result.fragments) {
        const id = `${fragment.key}|${fragment.slot}`;
        const existing = fragmentsBySink.get(id);
        if (existing) existing.push(fragment);
        else fragmentsBySink.set(id, [fragment]);
      }
    };
    addGenerationResult(terrainResult);
    for (const result of buildingResults) addGenerationResult(result);
    addGenerationResult(districtResult);
    // District events were seeded before building events above only so the
    // reducer input existed early; canonical sorting uses stage/input metadata,
    // never this concatenation order. Remove the duplicate seed ordering by
    // rebuilding the event list explicitly.
    orderEvents.length = 0;
    orderEvents.push(...terrainResult.orderEvents);
    for (const result of buildingResults) orderEvents.push(...result.orderEvents);
    orderEvents.push(...districtResult.orderEvents);

    constructionObserver?.begin?.("worker.reduce");
    const reductionPromises: Array<Promise<void>> = [];
    const reducedPayloads = new Map<string, import("./construction/protocol").ReducedChunkResult["payload"]>();
    const reducedPayloadWaiters = new Map<string, Array<{
      resolve(payload: import("./construction/protocol").ReducedChunkResult["payload"]): void;
      reject(error: unknown): void;
    }>>();
    let reductionFailure: unknown = null;
    const publishReducedPayload = (result: import("./construction/protocol").ReducedChunkResult): void => {
      const id = `${result.key}|${result.slot}`;
      reducedPayloads.set(id, result.payload);
      const waiters = reducedPayloadWaiters.get(id) ?? [];
      reducedPayloadWaiters.delete(id);
      for (const waiter of waiters) waiter.resolve(result.payload);
    };
    const failReducedPayloadWaiters = (error: unknown): void => {
      for (const waiters of reducedPayloadWaiters.values()) {
        for (const waiter of waiters) waiter.reject(error);
      }
      reducedPayloadWaiters.clear();
    };
    const waitForReducedPayload = (id: string): Promise<import("./construction/protocol").ReducedChunkResult["payload"]> => {
      const existing = reducedPayloads.get(id);
      if (existing) return Promise.resolve(existing);
      if (reductionFailure) return Promise.reject(reductionFailure);
      return new Promise((resolve, reject) => {
        const waiters = reducedPayloadWaiters.get(id) ?? [];
        waiters.push({ resolve, reject });
        reducedPayloadWaiters.set(id, waiters);
      });
    };
    const canonicalFragmentOrder = (a: SerializedGeometrySinkFragment, b: SerializedGeometrySinkFragment): number =>
      a.stage - b.stage || a.inputOrder - b.inputOrder || a.shard - b.shard || a.order - b.order;
    const reductionEntries = [...fragmentsBySink.entries()].map(([id, fragments]) => ({
      id,
      fragments,
      first: [...fragments].sort(canonicalFragmentOrder)[0]!,
      cost: fragments.reduce((sum, fragment) => sum + fragment.triangleCount, 0),
    }));
    const reductionEntryOrder = (a: typeof reductionEntries[number], b: typeof reductionEntries[number]): number =>
      b.cost - a.cost || canonicalFragmentOrder(a.first, b.first) || a.id.localeCompare(b.id);
    const batchCount = Math.min(reductionEntries.length, Math.max(1, pool.size * 6));
    const reductionBatches: Array<{ jobs: ReduceChunkJob[]; cost: number }> = [];
    for (let index = 0; index < batchCount; index += 1) reductionBatches.push({ jobs: [], cost: 0 });
    for (const entry of [...reductionEntries].sort(reductionEntryOrder)) {
      let target = reductionBatches[0]!;
      for (const batch of reductionBatches) {
        if (batch.cost < target.cost) target = batch;
      }
      target.jobs.push({ key: entry.first.key, slot: entry.first.slot, fragments: entry.fragments });
      target.cost += entry.cost;
    }
    for (const batch of reductionBatches) {
      if (batch.jobs.length === 0) continue;
      const transferables = batch.jobs.flatMap((job) => job.fragments.flatMap(fragmentTransferables));
      reductionPromises.push((async () => {
        const response = await pool.submit({
          type: "reduce-chunks",
          jobId: 0,
          jobs: batch.jobs,
        }, transferables);
        if (response.type !== "reduce-chunks") throw new Error("unexpected batched chunk reduction worker response");
        for (const result of response.results) publishReducedPayload(result);
      })().catch((error: unknown) => {
        reductionFailure = error;
        failReducedPayloadWaiters(error);
        throw error;
      }));
    }

    for (const key of Object.keys(terrain.group.userData)) delete terrain.group.userData[key];
    Object.assign(terrain.group.userData, terrainResult.userData);
    if (terrainResult.colonnadeSpots.length > 0) terrain.group.add(buildColonnadeColumns(terrainResult.colonnadeSpots.map((spot) => [spot[0], spot[1]]), materials, terrainSampler));

    constructionObserver?.begin?.("chunks.weld-build");
    constructionObserver?.begin?.("main.assemble");
    const builtPromise = assembleCanonicalChunks(
      orderEvents,
      waitForReducedPayload,
      { solid: materials.solid, water: materials.water, window: materials.window },
      options.chunkSize ?? 128,
    );
    try {
      await Promise.all(reductionPromises);
    } catch (error) {
      await builtPromise.catch(() => undefined);
      throw error;
    }
    constructionObserver?.end?.("worker.reduce");
    if (reducedPayloadWaiters.size > 0) {
      failReducedPayloadWaiters(new Error("chunk reduction completed without a required payload"));
    }
    const built = await builtPromise;
    constructionObserver?.end?.("main.assemble");
    constructionObserver?.end?.("chunks.weld-build");

    group.add(terrain.group);
    group.add(edge);
    group.add(landmarks.group);
    group.add(built.group);
    group.add(vegetation.group);
    group.add(groundObjects.group);
    applyStylizedLightingToObject(group);

    const initialSeason = options.season ?? "summer";
    applyInitialWorldEnvironment(materials, sky, vegetation, initialQuality, initialSeason, options.quality !== undefined, options.timeOfDay);
    constructionObserver?.begin?.("lotl.build");
    let lotlLayout: ReturnType<typeof buildLotlInstallationLayout>;
    let lotl: ReturnType<typeof createLotlInstallation> | null = null;
    try {
      lotlLayout = buildLotlInstallationLayout(world, terrainSampler);
      lotl = lotlLayout
        ? createLotlInstallation(lotlLayout, { quality: initialQuality, season: initialSeason, nightAmount: sky.nightAmount })
        : null;
    } finally {
      constructionObserver?.end?.("lotl.build");
    }
    if (lotl) group.add(lotl.group);

    if (options.scene) sky.attachScene(options.scene);

    const renderer = composeWorldRenderer({
      group,
      materials,
      sky,
      terrain,
      edge,
      landmarks,
      built,
      chunkCount: built.chunkCount,
      cellSize: options.chunkSize ?? 128,
      vegetation,
      groundObjects,
      lotl,
      initialQuality,
      initialSeason,
      qualityWasSpecified: options.quality !== undefined,
      timeOfDay: options.timeOfDay,
      constructionObserver,
    });
    pool.dispose();
    return renderer;
  } catch (error) {
    pool.dispose();
    throw error;
  }
}

export { createCollisionSystem } from "./collision";
export type { WorldCollisionSystem } from "./collision";
export { LANDMARK_OVERRIDE_IDS } from "./landmarks";
