import type * as THREE from "three";
import type { WorldSystems } from "@/game/core/systems";
import { createCollisionSystem, createWorldRendererParallel, type WorldCollisionSystem, type WorldRenderer } from "@/game/world";
import { preloadCentralPaverTexture } from "@/game/render/central-paver-texture";
import { preloadCurvedBluestoneTexture } from "@/game/render/curved-bluestone-texture";
import { preloadFacadeBrickTexture } from "@/game/render/facade-brick-texture";
import { preloadLeafset027Texture } from "@/game/world/vegetation-leaf-photo-texture";
import { preloadTurfMicrotexture } from "@/game/render/turf-microtexture";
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

      const environment = options.environment();
      let releaseMainThreadWork: () => void = () => undefined;
      const mainThreadWorkReady = new Promise<void>((resolve) => {
        releaseMainThreadWork = resolve;
      });
      // Worker decode/generation is off-main-thread and can start immediately.
      // The runtime's original presented-frame gate still releases the heavy
      // main-thread assembly stages behind the boot veil.
      const facadeBrickTextureReady = preloadFacadeBrickTexture();
      const leafset027TextureReady = preloadLeafset027Texture();
      const centralPaverTextureReady = preloadCentralPaverTexture();
      const curvedBluestoneTextureReady = preloadCurvedBluestoneTexture();
      const turfMicrotextureReady = preloadTurfMicrotexture();
      const renderPromise = createWorldRendererParallel(world, {
        scene: options.scene,
        shadows: true,
        quality: environment.quality,
        season: environment.season,
        timeOfDay: environment.timeOfDay,
        chunkSize: 128,
        measuredCanopyPilot: typeof window !== "undefined" && measuredCanopyPilotEnabled(window.location.search),
      }, { packBytes: data.packBytes, mainThreadWorkReady });
      // Wait for the first frames to present before allowing heavy main-thread
      // assembly; the cap keeps hidden tabs (no rAF) from stalling the load.
      await options.waitForPresentedFrames(BOOT_PRESENTED_FRAMES, BOOT_SCHEDULE_CAP_MS);
      releaseMainThreadWork();
      if (disposed) {
        void renderPromise.then((render) => render.dispose(), () => undefined);
        return null;
      }
      // Collision construction is deterministic and fully synchronous at query
      // time. Instantiate it while worker generation is already in flight so
      // readiness still means collision is complete, never proxied or partial.
      const collision = createCollisionSystem(world);
      const render = await renderPromise;
      await Promise.all([facadeBrickTextureReady, leafset027TextureReady, centralPaverTextureReady, curvedBluestoneTextureReady, turfMicrotextureReady]);
      if (disposed) {
        render.dispose();
        collision.dispose();
        return null;
      }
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
