import * as THREE from "three";
import type { WorldRenderSystem, WorldViewContext } from "@/game/core/systems";
import type { QualityLevel, Season } from "@/types/game";
import type { WorldSnapshot } from "@/types/world";
import { applyStylizedLightingToObject, ATMOSPHERE_UNIFORMS, createWorldMaterials, type WorldMaterials } from "../render/materials";
import { QUALITY_PROFILES } from "../render/quality";
import { pushBuilding } from "./buildings";
import { ChunkBuilder } from "./chunks";
import { type CollisionOptions } from "./collision";
import { buildWorldEdge } from "./edge";
import { buildLandmarks } from "./landmarks";
import { atmosphereFogDistances, SkyRig } from "./sky";
import { createFrontageIndex } from "./frontage";
import { buildTerrain, createCachedTerrainSampler } from "./terrain";
import { createTerrainSampler } from "./terrain-sampler";
import { buildVegetation } from "./vegetation";
import { buildGroundObjects, type GroundObjectsStats } from "./ground-objects";
import { buildLotlInstallationLayout } from "./lotl-installation-layout";
import { createLotlInstallation, type LotlQualityStats } from "./lotl-installation";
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

const WINDOW_CULL_DISTANCE = 520;
const WINDOW_CULL_HYSTERESIS = 72;

export interface WorldRenderer extends WorldRenderSystem {
  readonly stats: WorldRendererStats;
  readonly materials: WorldMaterials;
  setTimeOfDay(hours: number): void;
  setSeason(season: Season): void;
  consumeShadowRefresh(): boolean;
}

export function createWorldRenderer(world: WorldSnapshot, options: WorldRendererOptions = {}): WorldRenderer {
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
  });
  group.add(terrain.group);

  const edge = buildWorldEdge(world);
  group.add(edge);

  const landmarks = buildLandmarks(world, materials, terrainSampler);
  group.add(landmarks.group);

  const frontage = createFrontageIndex(world);
  const useAuthoredOHillObservatory = worldContainsOHillObservatorySite(world.bounds);
  for (const building of world.buildings) {
    if (landmarks.consumedBuildingIds.has(building.id)) continue;
    if (useAuthoredOHillObservatory && shouldUseAuthoredOHillObservatory(building, world.bounds)) continue;
    pushBuilding(chunks, applyOHillObservatoryMassingOverride(applyOHillMassingOverride(building)), frontage, terrainSampler);
  }
  pushOHillDistrictDetail(chunks, world, terrainSampler);
  if (useAuthoredOHillObservatory) pushOHillObservatory(chunks, terrainSampler);

  const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });
  group.add(built.group);

  // Window bands are sub-pixel past a few hundred meters; drop them at
  // distance (with hysteresis) while the wall shell stays for the skyline.
  const windowCells: { x: number; z: number; mesh: THREE.Mesh; near: boolean }[] = [];
  const cellRadius = Math.SQRT1_2 * chunks.cellSize;
  for (const cell of built.cells) {
    const mesh = cell.meshes.window;
    if (mesh) windowCells.push({ x: cell.x, z: cell.z, mesh, near: true });
  }

  const vegetation = buildVegetation(world, terrainSampler, {
    measuredCanopyPilot: options.measuredCanopyPilot ?? false,
    groundDetail: terrain.groundDetail,
  });
  group.add(vegetation.group);
  const groundObjects = buildGroundObjects(world, terrainSampler);
  group.add(groundObjects.group);
  applyStylizedLightingToObject(group);

  if (options.timeOfDay !== undefined) sky.setTimeOfDay(options.timeOfDay);
  ATMOSPHERE_UNIFORMS.surfaceDetail.value = QUALITY_PROFILES[initialQuality].surfaceDetail;
  const initialSeason = options.season ?? "summer";
  vegetation.setSeason(initialSeason);
  sky.setSeason(initialSeason);
  if (options.quality) {
    sky.setQuality(options.quality);
    vegetation.setQuality(options.quality);
  }
  vegetation.setNight(sky.nightAmount > 0.5);
  materials.window.emissiveIntensity = sky.nightAmount;

  const lotlLayout = buildLotlInstallationLayout(world, terrainSampler);
  const lotl = lotlLayout
    ? createLotlInstallation(lotlLayout, { quality: initialQuality, season: initialSeason, nightAmount: sky.nightAmount })
    : null;
  if (lotl) group.add(lotl.group);

  // Bake matrices once, then freeze the static subtrees (chunks, terrain,
  // landmarks, vegetation, installation) so per-frame matrix updates skip
  // thousands of never-moving objects. The sky rig stays live: the sun moves
  // with time-of-day and clouds animate.
  group.updateMatrixWorld(true);
  for (const root of [built.group, terrain.group, edge, landmarks.group, vegetation.group, groundObjects.group, ...(lotl ? [lotl.group] : [])]) {
    root.traverse((object) => {
      object.matrixAutoUpdate = false;
    });
  }

  let season = initialSeason;
  let quality: QualityLevel = initialQuality;
  let disposed = false;

  const stats: WorldRendererStats = {
    chunks: chunks.chunkCount,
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

export { createCollisionSystem } from "./collision";
export type { WorldCollisionSystem } from "./collision";
export { LANDMARK_OVERRIDE_IDS } from "./landmarks";
