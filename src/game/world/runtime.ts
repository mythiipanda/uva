import type * as THREE from "three";
import type { WorldSystems } from "@/game/core/systems";
import { createCollisionSystem, createWorldRenderer, type WorldCollisionSystem, type WorldRenderer } from "@/game/world";
import { measuredCanopyPilotEnabled } from "@/game/world/measured-canopy-pilot-toggle";
import { gradeTerrainForMeasuredStairs } from "@/game/world/steps";
import { loadWorldData } from "@/lib/world-data";
import { reportWorldRuntimeBuilding } from "@/lib/world-loading";
import type { QualityLevel, Season } from "@/types/game";

export interface WorldRuntimeLoadInfo {
  parseMs: number;
  loadMs: number;
  bytes: number;
  buildings: number;
  landmarks: number;
}

export interface WorldRuntimeEnvironment {
  quality: QualityLevel;
  season: Season;
  timeOfDay: number;
}

export interface WorldRuntimeMount extends WorldSystems {
  render: WorldRenderer;
  collision: WorldCollisionSystem;
}

export interface WorldRuntimeMountOptions {
  scene: THREE.Scene;
  environment(): WorldRuntimeEnvironment;
  waitForPresentedFrames(frames: number, capMs: number): Promise<void>;
  onDataLoaded?(info: WorldRuntimeLoadInfo): void;
}

export interface WorldRuntime {
  mount(options: WorldRuntimeMountOptions): Promise<WorldRuntimeMount | null>;
  dispose(): void;
}

const BOOT_PRESENTED_FRAMES = 3;
const BOOT_SCHEDULE_CAP_MS = 800;

export function createWorldRuntime(): WorldRuntime {
  let disposed = false;
  let mounted: WorldRuntimeMount | null = null;

  return {
    async mount(options) {
      if (disposed) return null;
      const loadStart = performance.now();
      const data = await loadWorldData();
      if (disposed) return null;
      const world = gradeTerrainForMeasuredStairs(data.world);
      const info: WorldRuntimeLoadInfo = {
        parseMs: data.parseMs,
        loadMs: performance.now() - loadStart,
        bytes: data.bytes,
        buildings: world.buildings.length,
        landmarks: world.landmarks.length,
      };
      options.onDataLoaded?.(info);
      reportWorldRuntimeBuilding();

      // The build is a multi-hundred-ms monolith. Wait for the first frames
      // to present so the canvas paints promptly, then build behind the boot
      // veil; the cap keeps hidden tabs (no rAF) from stalling the load.
      await options.waitForPresentedFrames(BOOT_PRESENTED_FRAMES, BOOT_SCHEDULE_CAP_MS);
      if (disposed) return null;

      const environment = options.environment();
      const render = createWorldRenderer(world, {
        scene: options.scene,
        shadows: true,
        quality: environment.quality,
        season: environment.season,
        timeOfDay: environment.timeOfDay,
        chunkSize: 128,
        measuredCanopyPilot: typeof window !== "undefined" && measuredCanopyPilotEnabled(window.location.search),
      });
      const collision = createCollisionSystem(world);
      options.scene.add(render.group);
      mounted = { world, render, collision };
      return mounted;
    },

    dispose(): void {
      disposed = true;
      if (!mounted) return;
      mounted.render.dispose();
      mounted.collision.dispose();
      mounted = null;
    },
  };
}
