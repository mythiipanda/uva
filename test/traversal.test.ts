import { describe, expect, it } from "vitest";
import type { CollisionHit, CollisionSystem, InputFrame } from "../src/game/core/systems";
import { createInputFrame } from "../src/game/input/types";
import { createPlayerController, type PlayerController, type PlayerEvent } from "../src/game/player/PlayerController";
import { createFlatCollision } from "../src/game/player/flatCollision";
import * as playerExports from "../src/game/player/index";
import { createCollisionSystem } from "../src/game/world/collision";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import type { WorldSnapshot } from "../src/types/world";

const DT = 1 / 60;
const CLEARANCE = 0.12;

function frame(overrides: Partial<InputFrame> = {}): InputFrame {
  return { ...createInputFrame(), ...overrides };
}

function run(controller: PlayerController, collision: CollisionSystem, input: InputFrame, seconds: number): void {
  const steps = Math.max(1, Math.round(seconds / DT));
  for (let i = 0; i < steps; i += 1) controller.update(DT, input, collision);
}

function wallCollision(wallX: number, endX: number, topY: number): CollisionSystem {
  const hits: CollisionHit[] = [];
  return {
    resolveCircle: (x, z, radius, feetY = 0) => {
      hits.length = 0;
      if (feetY + CLEARANCE >= topY) return hits;
      const depth = x + radius - wallX;
      if (depth > 0 && x - radius < wallX + 0.4) hits.push({ x, z, normalX: -1, normalZ: 0, depth, id: "wall" });
      return hits;
    },
    raycastDown: (x) => (x >= wallX && x <= endX ? topY : 0),
    dispose: () => {},
  };
}

function wallWorld(): WorldSnapshot {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: -400, minZ: -400, maxX: 400, maxZ: 400 };
  world.buildings.push({
    id: "rotunda",
    footprint: [[-12, 40], [12, 40], [12, 64], [-12, 64]],
    height: 20,
    kind: "landmark",
    roof: "dome",
    material: "brick",
    nameIndex: 0,
    landmarkId: "rotunda",
  });
  world.lines.push({ id: "garden-wall", points: [[-60, 0], [-60, 40]], kind: "wall", width: 0.6 });
  return world;
}

describe("height-aware collision", () => {
  it("stops blocking a mover already at or above the collider crown", () => {
    const collision = createCollisionSystem(wallWorld());
    expect(collision.resolveCircle(0, 52, 0.6).length).toBeGreaterThan(0);
    expect(collision.resolveCircle(0, 52, 0.6, 20)).toEqual([]);
    expect(collision.resolveCircle(-59.5, 20, 0.5).length).toBeGreaterThan(0);
    expect(collision.resolveCircle(-59.5, 20, 0.5, 1.6)).toEqual([]);
    collision.dispose();
  });
});

describe("ordinary landing traversal", () => {
  it("lands hard drops with recovery instead of a momentum roll", () => {
    const collision = createFlatCollision();
    const events: PlayerEvent[] = [];
    const controller = createPlayerController({ spawn: { x: 0, z: 0, y: 8 }, onEvent: (event) => events.push(event) });
    run(controller, collision, frame({ moveZ: 1, sprint: true }), 1.2);
    expect(controller.mode).toBe("grounded");
    expect(events.some((event) => event.type === "landed")).toBe(true);
    expect(events.some((event) => event.type === "mode-changed" && !["grounded", "jumping"].includes(event.mode))).toBe(false);
    expect(controller.transform.animation).not.toBe("roll");
  });

  it("freezes mid-recovery while paused with zero dt", () => {
    const collision = createFlatCollision();
    const controller = createPlayerController({ spawn: { x: 0, z: 0, y: 8 } });
    run(controller, collision, frame({ moveZ: 1, sprint: true }), 1.1);
    const recovery = controller.state.landingRecovery;
    const x = controller.transform.x;
    const z = controller.transform.z;
    for (let i = 0; i < 30; i += 1) controller.update(0, frame({ moveZ: 1, sprint: true }), collision);
    expect(controller.state.landingRecovery).toBe(recovery);
    expect(controller.transform.x).toBe(x);
    expect(controller.transform.z).toBe(z);
  });

  it("does not auto-mantle a garden wall crown while airborne", () => {
    const collision = wallCollision(2, 8, 1.6);
    const events: PlayerEvent[] = [];
    const controller = createPlayerController({ spawn: { x: 0, z: 0, yaw: -Math.PI / 2 }, onEvent: (event) => events.push(event) });
    run(controller, collision, frame({ moveZ: 1, sprint: true }), 0.6);
    controller.update(DT, frame({ moveZ: 1, sprint: true, jumpPressed: true, jumpHeld: true }), collision);
    for (let i = 0; i < 120 && controller.mode !== "grounded"; i += 1) {
      controller.update(DT, frame({ moveZ: 1, sprint: true, jumpHeld: true }), collision);
    }
    expect(events.some((event) => event.type === "mode-changed" && (event.mode as string) === "mantling")).toBe(false);
    expect(controller.transform.y).toBeCloseTo(0, 1);
  });

  it("does not chain hops into a hidden flow speed bonus", () => {
    const collision = createFlatCollision();
    const controller = createPlayerController();
    run(controller, collision, frame({ moveZ: 1, sprint: true }), 0.4);
    for (let hop = 0; hop < 4; hop += 1) {
      controller.update(DT, frame({ moveZ: 1, sprint: true, jumpPressed: true, jumpHeld: true }), collision);
      for (let i = 0; i < 120 && controller.mode !== "grounded"; i += 1) {
        controller.update(DT, frame({ moveZ: 1, sprint: true, jumpHeld: true }), collision);
      }
    }
    run(controller, collision, frame({ moveZ: 1, sprint: true }), 0.3);
    expect(Math.hypot(controller.state.vx, controller.state.vz)).toBeLessThanOrEqual(7.45);
    expect((controller.state as unknown as Record<string, unknown>).flow).toBeUndefined();
  });
});

describe("skyline removal boundary", () => {
  it("exports no skyline hitch or grapple API", () => {
    const exportsRecord = playerExports as Record<string, unknown>;
    expect(exportsRecord.buildSkylineHitches).toBeUndefined();
    expect(exportsRecord.skylineInteractId).toBeUndefined();
    const controller = createPlayerController() as unknown as Record<string, unknown>;
    expect(controller.beginGrapple).toBeUndefined();
    expect(controller.nearestGrapplePoint).toBeUndefined();
  });
});
