import * as THREE from "three";
import type { WorldRenderSystem } from "@/game/core/systems";
import type { QualityLevel, Season } from "@/types/game";
import type { WorldSnapshot } from "@/types/world";
import { createWorldMaterials, type WorldMaterials } from "../render/materials";
import { pushBuilding } from "./buildings";
import { ChunkBuilder } from "./chunks";
import { type CollisionOptions } from "./collision";
import { buildLandmarks } from "./landmarks";
import { SkyRig } from "./sky";
import { buildTerrain } from "./terrain";
import { buildVegetation } from "./vegetation";

export interface WorldRendererOptions extends CollisionOptions {
  scene?: THREE.Scene;
  shadows?: boolean;
  timeOfDay?: number;
  season?: Season;
  quality?: QualityLevel;
  chunkSize?: number;
}

export interface WorldRendererStats {
  chunks: number;
  triangles: number;
  landmarkGroups: number;
}

export interface WorldRenderer extends WorldRenderSystem {
  readonly stats: WorldRendererStats;
  readonly materials: WorldMaterials;
  setTimeOfDay(hours: number): void;
  setSeason(season: Season): void;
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
    fogNear: Math.max(60, span * 0.1),
    fogFar: Math.max(400, span * 0.55),
    center,
  };
  if (options.scene) skyOptions.scene = options.scene;
  const sky = new SkyRig(skyOptions);
  group.add(sky.group);

  const chunks = new ChunkBuilder(options.chunkSize ?? 256);
  const terrain = buildTerrain(world, chunks, materials);
  group.add(terrain.group);

  const landmarks = buildLandmarks(world, materials);
  group.add(landmarks.group);

  for (const building of world.buildings) {
    if (landmarks.consumedBuildingIds.has(building.id)) continue;
    pushBuilding(chunks, building);
  }

  const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });
  group.add(built.group);

  const vegetation = buildVegetation(world);
  group.add(vegetation.group);

  if (options.timeOfDay !== undefined) sky.setTimeOfDay(options.timeOfDay);
  const initialSeason = options.season ?? "summer";
  vegetation.setSeason(initialSeason);
  sky.setSeason(initialSeason);
  if (options.quality) sky.setQuality(options.quality);
  vegetation.setNight(sky.nightAmount > 0.5);
  materials.window.emissiveIntensity = sky.nightAmount;

  let season = initialSeason;
  let quality: QualityLevel = options.quality ?? "high";
  let disposed = false;

  const stats: WorldRendererStats = {
    chunks: chunks.chunkCount,
    triangles: built.triangles,
    landmarkGroups: landmarks.group.children.length,
  };

  return {
    group,
    stats,
    materials,

    update(elapsedSeconds: number, nextQuality: QualityLevel, nextSeason: Season): void {
      if (disposed) return;
      if (nextQuality !== quality) {
        quality = nextQuality;
        sky.setQuality(quality);
      }
      if (nextSeason !== season) {
        season = nextSeason;
        sky.setSeason(season);
        vegetation.setSeason(season);
      }
      sky.update(elapsedSeconds);
      const night = sky.nightAmount > 0.55;
      vegetation.setNight(night);
      materials.window.emissiveIntensity = sky.nightAmount * 0.95;
      materials.water.opacity = 0.82 - sky.nightAmount * 0.12;
    },

    setTimeOfDay(hours: number): void {
      sky.setTimeOfDay(hours);
    },

    setSeason(next: Season): void {
      season = next;
      sky.setSeason(next);
      vegetation.setSeason(next);
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      sky.dispose();
      vegetation.dispose();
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
