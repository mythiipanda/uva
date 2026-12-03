import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createNpcObject, npcVisualLod, syncNpcObject } from "../src/game/npc/factories";
import { sampleNpcGround, sampleVehicleGround } from "../src/game/npc/grounding";
import { createNpcSystem } from "../src/game/npc/system";
import { createSeededRng } from "../src/game/npc/schedule";
import type { NpcContext, NpcState } from "../src/game/npc/types";
import type { GameplayWorld } from "../src/game/events/types";
import { createCollisionSystem } from "../src/game/world/collision";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldArea, WorldLine, WorldSnapshot } from "../src/types/world";

function npcCtx(x: number, z: number, hour = 12.5): NpcContext {
  return { playerX: x, playerZ: z, clock: { hourOfDay: hour, season: "autumn" }, foamSaberUnlocked: false };
}

function surfacedWorld(lines: WorldLine[] = [], areas: WorldArea[] = []): GameplayWorld {
  return {
    bounds: { minX: -200, minZ: -200, maxX: 200, maxZ: 200 },
    landmarks: [
      { id: "rotunda", name: "Rotunda", position: [0, 0], radius: 45, category: "core", description: "" },
    ],
    points: [],
    areas,
    lines,
  };
}

function stepSystem(system: ReturnType<typeof createNpcSystem>, frames: number, dt: number, ctx: NpcContext): void {
  for (let i = 0; i < frames; i += 1) system.update(dt, ctx);
}

describe("NPC ground sampling", () => {
  const world = worldJson as unknown as WorldSnapshot;
  const collision = createCollisionSystem(world);
  const terrain = createTerrainSampler(world.terrain);

  it("keeps pedestrians on elevated terrain instead of snapping them to arena roofs", () => {
    const x = -288.65761059680995;
    const z = -1149.5985335451142;
    const terrainY = terrain.sampleHeight(x, z);

    expect(collision.raycastDown(x, z, 4)).toBeGreaterThan(terrainY + 10);
    expect(sampleNpcGround(collision, x, z)).toBeCloseTo(terrainY, 5);
  });

  it("keeps pedestrians off the Beta Bridge deck while allowing the shuttle-grade surface", () => {
    const x = 130.25548958498538;
    const z = -438.81230800010485;
    const terrainY = terrain.sampleHeight(x, z);

    expect(collision.raycastDown(x, z, 4)).toBeGreaterThan(terrainY + 6);
    expect(sampleNpcGround(collision, x, z)).toBeCloseTo(terrainY, 5);
    expect(sampleVehicleGround(collision, x, z)).toBeGreaterThan(terrainY + 6);
  });

  it("samples sloped and plaza terrain across the full elevation range", () => {
    const samples = [
      [-1539.9, -82.3],
      [-267.0, 24.0],
      [-279.051930844513, -1052.0704303312389],
    ] as const;

    for (const [x, z] of samples) {
      expect(sampleNpcGround(collision, x, z)).toBeCloseTo(terrain.sampleHeight(x, z), 5);
    }
  });
});

describe("pedestrian surface constraints", () => {
  it("keeps walkers on authored path corridors while they move", () => {
    const world = surfacedWorld([
      { id: "east-west-path", points: [[-50, 0], [50, 0]], kind: "path", width: 3 },
    ]);
    const npcs = createNpcSystem(world, { rng: createSeededRng(42) });
    npcs.update(0.016, npcCtx(0, 0));
    const walkers = npcs.npcs.filter((npc) => npc.kind === "walker");
    expect(walkers.length).toBeGreaterThan(0);

    stepSystem(npcs, 180, 1 / 30, npcCtx(0, 0));
    for (const walker of npcs.npcs.filter((npc) => npc.kind === "walker")) {
      expect(Math.abs(walker.z)).toBeLessThanOrEqual(1.51);
      expect(walker.x).toBeGreaterThanOrEqual(-50.01);
      expect(walker.x).toBeLessThanOrEqual(50.01);
    }
  });

  it("keeps plaza walkers inside the plaza polygon", () => {
    const world = surfacedWorld([], [
      {
        id: "test-plaza",
        outline: [[-30, -30], [30, -30], [30, 30], [-30, 30]],
        kind: "plaza",
      },
    ]);
    const npcs = createNpcSystem(world, { rng: createSeededRng(42) });
    npcs.update(0.016, npcCtx(0, 0));
    stepSystem(npcs, 180, 1 / 30, npcCtx(0, 0));

    const walkers = npcs.npcs.filter((npc) => npc.kind === "walker");
    expect(walkers.length).toBeGreaterThan(0);
    for (const walker of walkers) {
      expect(Math.abs(walker.x)).toBeLessThanOrEqual(30.01);
      expect(Math.abs(walker.z)).toBeLessThanOrEqual(30.01);
    }
  });

  it("withholds ambient walkers outside the pedestrian core when authored circulation exists", () => {
    const world = surfacedWorld([
      { id: "east-west-path", points: [[-50, 0], [50, 0]], kind: "path", width: 3 },
    ]);
    const npcs = createNpcSystem(world, { rng: createSeededRng(42) });
    npcs.update(0.016, npcCtx(1000, 1000));

    expect(npcs.npcs.some((npc) => npc.kind === "walker")).toBe(false);
  });

  it("preserves legacy schedule density in sparse test worlds without authored circulation", () => {
    const npcs = createNpcSystem(surfacedWorld(), { rng: createSeededRng(42) });
    npcs.update(0.016, npcCtx(0, 0));

    expect(npcs.npcs.filter((npc) => npc.kind === "walker")).toHaveLength(14);
  });
});

describe("NPC visual distance treatment", () => {
  it("uses detail nearby, one contiguous silhouette in the middle distance, and hides distant pedestrians", () => {
    expect(npcVisualLod("walker", 20)).toBe("detail");
    expect(npcVisualLod("walker", 60)).toBe("silhouette");
    expect(npcVisualLod("walker", 150)).toBe("hidden");

    const npc: NpcState = {
      id: "npc-visual-test",
      kind: "walker",
      x: 0,
      z: 0,
      heading: 0,
      speed: 1.5,
      activity: "walking",
      phase: 0,
    };
    const object = createNpcObject(npc);
    const detail = object.getObjectByName("npc-detail");
    const silhouette = object.getObjectByName("npc-silhouette");
    expect(detail).toBeDefined();
    expect(silhouette).toBeDefined();

    syncNpcObject(object, npc, 0, 0, 20);
    expect(detail?.visible).toBe(true);
    expect(silhouette?.visible).toBe(false);

    syncNpcObject(object, npc, 0, 0, 60);
    expect(detail?.visible).toBe(false);
    expect(silhouette?.visible).toBe(true);

    syncNpcObject(object, npc, 0, 0, 150);
    expect(object.visible).toBe(false);
  });

  it("holds the current pedestrian LOD through a narrow hysteresis band instead of flickering", () => {
    const npc: NpcState = {
      id: "npc-lod-hysteresis-test",
      kind: "walker",
      x: 0,
      z: 0,
      heading: 0,
      speed: 1.5,
      activity: "walking",
      phase: 0,
    };
    const object = createNpcObject(npc);
    const detail = object.getObjectByName("npc-detail");
    const silhouette = object.getObjectByName("npc-silhouette");

    syncNpcObject(object, npc, 0, 0, 44);
    expect(detail?.visible).toBe(true);
    expect(silhouette?.visible).toBe(false);

    syncNpcObject(object, npc, 1 / 60, 0, 46);
    expect(detail?.visible).toBe(true);
    expect(silhouette?.visible).toBe(false);

    syncNpcObject(object, npc, 2 / 60, 0, 47);
    expect(detail?.visible).toBe(false);
    expect(silhouette?.visible).toBe(true);

    syncNpcObject(object, npc, 3 / 60, 0, 43);
    expect(detail?.visible).toBe(false);
    expect(silhouette?.visible).toBe(true);

    syncNpcObject(object, npc, 4 / 60, 0, 42);
    expect(detail?.visible).toBe(true);
    expect(silhouette?.visible).toBe(false);
  });

  it("builds nearby pedestrians as color-blocked humanoid assemblies inside the triangle budget", () => {
    const npc: NpcState = {
      id: "npc-humanoid-test",
      kind: "walker",
      x: 0,
      z: 0,
      heading: 0,
      speed: 1.5,
      activity: "walking",
      phase: 0,
    };
    const object = createNpcObject(npc);
    const detail = object.getObjectByName("npc-detail");
    const silhouette = object.getObjectByName("npc-silhouette");
    const detailMeshes = detail?.children.filter((child): child is THREE.Mesh => child instanceof THREE.Mesh) ?? [];
    expect(detailMeshes).toHaveLength(1);
    expect(silhouette).toBeInstanceOf(THREE.Mesh);

    const detailGeometry = detailMeshes[0]!.geometry;
    const silhouetteGeometry = (silhouette as THREE.Mesh).geometry;
    expect(detailGeometry.getAttribute("color")).toBeDefined();
    expect(silhouetteGeometry.getAttribute("color")).toBeDefined();
    const colors = detailGeometry.getAttribute("color");
    const distinctColors = new Set<string>();
    for (let i = 0; i < colors.count; i += 1) {
      distinctColors.add(`${colors.getX(i).toFixed(3)},${colors.getY(i).toFixed(3)},${colors.getZ(i).toFixed(3)}`);
    }
    expect(distinctColors.size).toBeGreaterThanOrEqual(5);
    expect(detailGeometry.index ? detailGeometry.index.count / 3 : detailGeometry.getAttribute("position").count / 3).toBeLessThanOrEqual(260);
    expect(
      silhouetteGeometry.index ? silhouetteGeometry.index.count / 3 : silhouetteGeometry.getAttribute("position").count / 3,
    ).toBeLessThanOrEqual(120);

    const bounds = new THREE.Box3().setFromObject(detailMeshes[0]!);
    expect(bounds.min.y).toBeGreaterThanOrEqual(-0.001);
    expect(bounds.min.y).toBeLessThan(0.02);
    expect(bounds.max.y).toBeGreaterThan(1.8);
    expect(bounds.max.x).toBeGreaterThan(0.35);
    expect(bounds.max.z).toBeGreaterThan(0.15);
  });
});
