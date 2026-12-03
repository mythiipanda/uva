import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createInputFrame } from "../src/game/input/types";
import { createPlayerController } from "../src/game/player/PlayerController";
import { createCollisionSystem } from "../src/game/world/collision";
import { createTerrainSampler, measureTerrainPad } from "../src/game/world/terrain-sampler";
import { createWorldRenderer } from "../src/game/world";
import { markQuantizedHeightStorage } from "../src/game/world/terrain-height-storage";
import { buildVegetation } from "../src/game/world/vegetation";
import type { WorldSnapshot } from "../src/types/world";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";

function slopedWorld(): WorldSnapshot {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: 0, minZ: 0, maxX: 10, maxZ: 10 };
  world.terrain = {
    cellSize: 10,
    originX: 0,
    originZ: 0,
    cols: 2,
    rows: 2,
    heights: [0, 10, 20, 100],
  };
  return world;
}

describe("runtime terrain integration", () => {
  it("uses the same triangulated height for collision grounding and vegetation placement", () => {
    const world = slopedWorld();
    const sampler = createTerrainSampler(world.terrain);
    const x = 7.5;
    const z = 7.5;
    const expected = sampler.sampleHeight(x, z);
    expect(expected).toBeCloseTo(57.5);

    const collision = createCollisionSystem(world);
    expect(collision.raycastDown(x, z, 20)).toBeCloseTo(expected);
    collision.dispose();

    world.points.push({ id: "slope-tree", position: [x, z], kind: "tree" });
    const vegetation = buildVegetation(world, sampler);
    let trunks: THREE.InstancedMesh | undefined;
    vegetation.group.traverse((object) => {
      if (object instanceof THREE.InstancedMesh && object.name.startsWith("tree-trunks")) trunks = object;
    });
    expect(trunks).toBeDefined();
    const matrix = new THREE.Matrix4();
    trunks!.getMatrixAt(0, matrix);
    expect(matrix.elements[13]).toBeCloseTo(expected);
    vegetation.dispose();
  });

  it("uses quantized typed storage as authoritative collision terrain without numeric drift", () => {
    const plainWorld = slopedWorld();
    plainWorld.terrain!.heights = [0, 0.1, 0.2, 1.3];
    const typedWorld = slopedWorld();
    const typedHeights = Float32Array.from(plainWorld.terrain!.heights);
    markQuantizedHeightStorage(typedHeights, 10);
    typedWorld.terrain!.heights = typedHeights;

    const plainCollision = createCollisionSystem(plainWorld);
    const typedCollision = createCollisionSystem(typedWorld);
    expect(typedCollision.colliderCount).toBe(plainCollision.colliderCount);
    for (const [x, z] of [[0, 0], [2.5, 2.5], [7.5, 7.5], [10, 10], [5, 7.5]] as const) {
      expect(typedCollision.raycastDown(x, z, 20)).toBe(plainCollision.raycastDown(x, z, 20));
    }
    plainCollision.dispose();
    typedCollision.dispose();
  });

  it("grounds a spawned player on sloped terrain instead of plane zero", () => {
    const world = slopedWorld();
    const collision = createCollisionSystem(world);
    const controller = createPlayerController({ spawn: { x: 7.5, z: 7.5, yaw: 0 } });
    controller.teleport(7.5, 7.5, 0);
    const input = createInputFrame();
    for (let i = 0; i < 20; i += 1) controller.update(1 / 60, input, collision);
    expect(controller.transform.y).toBeCloseTo(57.5, 4);
    expect(controller.transform.movementMode).toBe("grounded");
    collision.dispose();
  });

  it("keeps courtyard holes on terrain while solid building mass uses its pad elevation", () => {
    const world = slopedWorld();
    world.buildings.push({
      id: "slope-courtyard",
      footprint: [[2, 2], [8, 2], [8, 8], [2, 8]],
      holes: [[[4, 4], [4, 6], [6, 6], [6, 4]]],
      height: 8,
      kind: "academic",
      roof: "flat",
      material: "brick",
    });
    const collision = createCollisionSystem(world);
    const sampler = createTerrainSampler(world.terrain);
    expect(collision.raycastDown(5, 5, 30)).toBeCloseTo(sampler.sampleHeight(5, 5));
    const pad = measureTerrainPad(sampler, world.buildings[0]!.footprint);
    expect(collision.raycastDown(3, 5, 30)).toBeCloseTo(pad.base + 8);
    collision.dispose();
  });

  it("keeps the sky dome camera-centric so off-center views cannot open polygonal background voids", () => {
    const world = slopedWorld();
    const renderer = createWorldRenderer(world, { quality: "high", shadows: false });
    const cameraX = 500;
    const cameraY = 1.55;
    const cameraZ = 500;
    renderer.update(0, "high", "autumn", { cameraX, cameraZ, resolutionScale: 1 });

    let dome: THREE.Mesh | undefined;
    renderer.group.traverse((object) => {
      if (object instanceof THREE.Mesh && object.name === "sky-dome") dome = object;
    });
    expect(dome).toBeDefined();
    expect(dome!.position.x).toBeCloseTo(cameraX, 5);
    expect(dome!.position.z).toBeCloseTo(cameraZ, 5);

    const positions = dome!.geometry.getAttribute("position") as THREE.BufferAttribute;
    let farthest = 0;
    const vertex = new THREE.Vector3();
    for (let i = 0; i < positions.count; i += 1) {
      vertex.fromBufferAttribute(positions, i).add(dome!.position);
      farthest = Math.max(farthest, vertex.distanceTo(new THREE.Vector3(cameraX, cameraY, cameraZ)));
    }
    expect(farthest).toBeLessThan(900);
    renderer.dispose();
  });

  it("preserves v1 no-terrain worlds as flat plane-zero worlds", () => {
    const world = emptyWorldSnapshot();
    delete world.terrain;
    const collision = createCollisionSystem(world);
    expect(collision.raycastDown(12, -8, 5)).toBe(0);
    collision.dispose();
  });
});
