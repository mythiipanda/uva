import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createCameraRig } from "../src/game/camera/CameraRig";
import { createInputFrame } from "../src/game/input/types";
import { createPlayerController } from "../src/game/player/PlayerController";
import { createCollisionSystem } from "../src/game/world/collision";
import type { PlayerTransform } from "../src/types/game";
import type { WorldLine, WorldSnapshot } from "../src/types/world";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";

function baseWorld(): WorldSnapshot {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: -200, minZ: -200, maxX: 200, maxZ: 200 };
  return world;
}

function worldWithLine(line: WorldLine): WorldSnapshot {
  const world = baseWorld();
  world.lines.push(line);
  return world;
}

describe("wall and barrier collision alignment", () => {
  it.each([
    ["wall", 1.05],
    ["barrier", 0.85],
  ] as const)("matches the rendered %s height and width", (kind, height) => {
    const collision = createCollisionSystem(worldWithLine({
      id: `${kind}-line`,
      points: [[0, -10], [0, 10]],
      kind,
      width: 0.4,
    }));

    expect(collision.raycastDown(0, 0, 5)).toBe(height);
    expect(collision.resolveCircle(0, 0, 0.36, height)).toEqual([]);
    expect(collision.resolveCircle(0.57, 0, 0.36)).toEqual([]);
    expect(collision.resolveCircle(0.55, 0, 0.36).length).toBeGreaterThan(0);
    collision.dispose();
  });

  it("keeps long wall segments collidable along their full length", () => {
    const collision = createCollisionSystem(worldWithLine({
      id: "long-wall",
      points: [[-90, -90], [90, 90]],
      kind: "wall",
      width: 0.4,
    }), { cellSize: 16 });

    for (const t of [0.08, 0.23, 0.41, 0.59, 0.77, 0.92]) {
      const x = -90 + 180 * t + 0.15;
      const z = -90 + 180 * t - 0.15;
      const hits = collision.resolveCircle(x, z, 0.36);
      expect(hits.length, `t=${t}`).toBeGreaterThan(0);
      expect(new Set(hits.map((hit) => hit.id)).size).toBe(hits.length);
    }
    collision.dispose();
  });
});

describe("building collision alignment", () => {
  function courtyardWorld(): WorldSnapshot {
    const world = baseWorld();
    world.buildings.push({
      id: "courtyard-hall",
      footprint: [[0, 0], [20, 0], [20, 20], [0, 20]],
      holes: [[[6, 6], [6, 14], [14, 14], [14, 6]]],
      height: 8,
      kind: "academic",
      roof: "flat",
      material: "brick",
    });
    return world;
  }

  it("keeps solid building mass collidable instead of noclippable", () => {
    const collision = createCollisionSystem(courtyardWorld());

    for (const [x, z] of [[2, 10], [10, 2], [18, 10], [10, 18]] as const) {
      expect(collision.resolveCircle(x, z, 0.36), `${x},${z}`).not.toEqual([]);
    }
    expect(collision.raycastDown(2, 10, 20)).toBe(8);
    collision.dispose();
  });

  it("treats courtyard holes as open ground rather than invisible building mass", () => {
    const collision = createCollisionSystem(courtyardWorld());

    expect(collision.resolveCircle(10, 10, 0.36)).toEqual([]);
    expect(collision.raycastDown(10, 10, 20)).toBe(0);
    expect(collision.resolveCircle(6.2, 10, 0.36).length).toBeGreaterThan(0);
    collision.dispose();
  });

  it("distinguishes vertical body overlap from standing on a building crown", () => {
    const collision = createCollisionSystem(courtyardWorld());

    expect(collision.resolveCircle(2, 10, 0.36, 7.9)).toEqual([]);
    expect(collision.resolveCapsule(2, 10, 0.36, 7.93, 9.63).length).toBeGreaterThan(0);
    expect(collision.resolveCapsule(2, 10, 0.36, 8.03, 9.73)).toEqual([]);
    collision.dispose();
  });

  it("keeps complex pitched roof collision at the massing crown rather than the skeleton ridge", () => {
    const world = baseWorld();
    world.buildings.push({
      id: "complex-pitched-collision-hall",
      footprint: [[0, 0], [12, 0], [12, 5], [5, 5], [5, 10], [0, 10]],
      height: 8,
      kind: "academic",
      roof: "gabled",
      material: "brick",
    });
    const collision = createCollisionSystem(world);

    expect(collision.raycastDown(2, 2, 20)).toBe(8);
    collision.dispose();
  });

  it("uses the same simplified exterior footprint as the rendered mesh", () => {
    const world = baseWorld();
    world.buildings.push({
      id: "simplified-hall",
      footprint: [[0, 0], [10, 0], [10.1, 5], [10, 10], [0, 10]],
      height: 8,
      kind: "academic",
      roof: "flat",
      material: "brick",
    });
    const collision = createCollisionSystem(world);

    expect(collision.resolveCircle(10.21, 5, 0.2)).toEqual([]);
    expect(collision.resolveCircle(9.8, 5, 0.2).length).toBeGreaterThan(0);
    collision.dispose();
  });

  it("does not let players noclip through a rendered wall that simplification straightened", () => {
    const world = baseWorld();
    world.buildings.push({
      id: "straightened-hall",
      footprint: [[0, 0], [40, 0], [39.55, 20], [40, 40], [0, 40]],
      height: 8,
      kind: "academic",
      roof: "flat",
      material: "brick",
    });
    const collision = createCollisionSystem(world);

    expect(collision.resolveCircle(40.2, 20, 0.36).length).toBeGreaterThan(0);
    collision.dispose();
  });

  it("stops a sprinting player at a building wall instead of noclipping through it", () => {
    const world = baseWorld();
    world.buildings.push({
      id: "movement-blocker",
      footprint: [[2, -5], [8, -5], [8, 5], [2, 5]],
      height: 8,
      kind: "academic",
      roof: "flat",
      material: "brick",
    });
    const collision = createCollisionSystem(world, { cellSize: 8 });
    const controller = createPlayerController({ spawn: { x: 0, z: 0, yaw: -Math.PI / 2 } });
    const input = createInputFrame();
    input.moveZ = 1;
    input.sprint = true;

    for (let i = 0; i < 180; i += 1) controller.update(1 / 60, input, collision);
    expect(controller.transform.x).toBeLessThan(2 - 0.36 + 0.05);
    expect(controller.transform.x).toBeGreaterThan(0.8);
    collision.dispose();
  });

  it("keeps large buildings collidable in every overlapped spatial cell", () => {
    const world = baseWorld();
    world.buildings.push({
      id: "large-hall",
      footprint: [[-50, -30], [30, -30], [30, 20], [-50, 20]],
      height: 8,
      kind: "academic",
      roof: "flat",
      material: "brick",
    });
    const collision = createCollisionSystem(world, { cellSize: 16 });

    for (const [x, z] of [[-49.5, -29.5], [29.5, -29.5], [29.5, 19.5], [-49.5, 19.5], [0, 0]] as const) {
      const hits = collision.resolveCircle(x, z, 0.36);
      expect(hits.length, `${x},${z}`).toBeGreaterThan(0);
      expect(new Set(hits.map((hit) => hit.id)).size).toBe(hits.length);
    }
    collision.dispose();
  });

  it("limits Rotunda collision to the visible drum instead of its source courtyard relation", () => {
    const world = baseWorld();
    world.buildings.push({
      id: "rotunda-relation",
      footprint: [[-40, -32], [40, -32], [40, 32], [-40, 32]],
      holes: [[[14, -20], [14, 20], [34, 20], [34, -20]]],
      height: 4.6,
      kind: "landmark",
      roof: "dome",
      material: "brick",
      landmarkId: "rotunda",
    });
    const collision = createCollisionSystem(world);

    expect(collision.resolveCircle(0, 0, 0.36).length).toBeGreaterThan(0);
    expect(collision.resolveCircle(0, 10.9, 0.36).length).toBeGreaterThan(0);
    expect(collision.resolveCircle(0, 14, 0.36)).toEqual([]);
    expect(collision.resolveCircle(20, 0, 0.36)).toEqual([]);
    collision.dispose();
  });

  it("uses Shannon Library's irregular courtyard footprint instead of a rectangular proxy", () => {
    const world = baseWorld();
    world.buildings.push({
      id: "shannon-relation",
      footprint: [[-40, -48], [40, -48], [40, 48], [20, 48], [20, 20], [-20, 20], [-20, 48], [-40, 48]],
      holes: [[[-10, -10], [-10, 10], [10, 10], [10, -10]]],
      height: 12.4,
      kind: "landmark",
      roof: "flat",
      material: "brick",
      landmarkId: "shannon-library",
    });
    const collision = createCollisionSystem(world);

    expect(collision.resolveCircle(30, 0, 0.36).length).toBeGreaterThan(0);
    expect(collision.resolveCircle(30, 35, 0.36).length).toBeGreaterThan(0);
    expect(collision.resolveCircle(0, 0, 0.36)).toEqual([]);
    expect(collision.resolveCircle(0, 35, 0.36)).toEqual([]);
    collision.dispose();
  });
});

describe("spatial index invariants", () => {
  it("returns identical collision hits independent of cell size", () => {
    const world = baseWorld();
    world.buildings.push({
      id: "indexed-hall",
      footprint: [[-50, -30], [30, -30], [30, 20], [-50, 20]],
      height: 8,
      kind: "academic",
      roof: "flat",
      material: "brick",
    });
    world.lines.push({
      id: "indexed-wall",
      points: [[-90, -90], [90, 90]],
      kind: "wall",
      width: 0.4,
    });
    const systems = [8, 17, 32].map((cellSize) => createCollisionSystem(world, { cellSize }));
    const signature = (index: number, x: number, z: number) => systems[index]!
      .resolveCircle(x, z, 0.36)
      .map((hit) => `${hit.id}:${hit.depth.toFixed(5)}:${hit.normalX.toFixed(5)}:${hit.normalZ.toFixed(5)}`)
      .sort();

    for (const [x, z] of [[0, 0], [29.5, 19.5], [-49.5, -29.5], [45.1, 45], [-30.1, -30], [80, 80]] as const) {
      expect(signature(1, x, z), `${x},${z}`).toEqual(signature(0, x, z));
      expect(signature(2, x, z), `${x},${z}`).toEqual(signature(0, x, z));
    }
    for (const collision of systems) collision.dispose();
  });
});

describe("camera collision alignment", () => {
  it("does not pull in the boom for a low wall below the camera", () => {
    const collision = createCollisionSystem(worldWithLine({
      id: "low-garden-wall",
      points: [[-5, 2], [5, 2]],
      kind: "wall",
      width: 0.4,
    }));
    const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 100);
    const rig = createCameraRig(camera);
    const target: PlayerTransform = {
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      pitch: 0,
      movementMode: "grounded",
      animation: "idle",
    };

    for (let i = 0; i < 120; i += 1) rig.update(1 / 60, target, collision);
    const distance = camera.position.distanceTo(new THREE.Vector3(0, 1.55, 0));
    expect(distance).toBeGreaterThan(4);
    rig.dispose();
    collision.dispose();
  });
});
