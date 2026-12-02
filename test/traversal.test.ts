import { describe, expect, it } from "vitest";
import type { CollisionHit, CollisionSystem, InputFrame } from "../src/game/core/systems";
import { createInputFrame } from "../src/game/input/types";
import { createPlayerController, type PlayerController, type PlayerEvent } from "../src/game/player/PlayerController";
import { createFlatCollision } from "../src/game/player/flatCollision";
import { buildSkylineHitches } from "../src/game/player/skyline";
import { createCollisionSystem } from "../src/game/world/collision";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import type { WorldSnapshot } from "../src/types/world";

const DT = 1 / 60;
/** Mirror of world/collision.ts SURFACE_CLEARANCE — kept explicit so the test
 * pins the feetY contract rather than importing an internal constant. */
const CLEARANCE = 0.12;

function frame(overrides: Partial<InputFrame> = {}): InputFrame {
  return { ...createInputFrame(), ...overrides };
}

function run(controller: PlayerController, collision: CollisionSystem, input: InputFrame, seconds: number): void {
  const steps = Math.max(1, Math.round(seconds / DT));
  for (let i = 0; i < steps; i += 1) controller.update(DT, input, collision);
}

/** One hop of a sprint chain: jump, then hold forward until grounded again. */
function hop(controller: PlayerController, collision: CollisionSystem): void {
  controller.update(DT, frame({ moveZ: 1, sprint: true, jumpPressed: true, jumpHeld: true }), collision);
  for (let i = 0; i < 120 && controller.mode !== "grounded"; i += 1) {
    controller.update(DT, frame({ moveZ: 1, sprint: true, jumpHeld: true }), collision);
  }
}

/** A serpentine-style wall: crown at `topY` for x >= wallX up to `endX`,
 * ground elsewhere. Honors the feetY contract so movers at crown height are
 * not shoved off the top they just climbed. */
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
  world.lines.push({
    id: "garden-wall",
    points: [[-60, 0], [-60, 40]],
    kind: "wall",
    width: 0.6,
  });
  world.landmarks.push(
    { id: "rotunda", name: "Rotunda", position: [0, 52], radius: 34, category: "core", description: "test" },
    { id: "pavilion-v", name: "Pavilion V", position: [-30, -95], radius: 12, category: "core", description: "test" },
  );
  world.buildings.push({
    id: "pavilion-v-hall",
    footprint: [[-34, -99], [-26, -99], [-26, -91], [-34, -91]],
    height: 6.2,
    kind: "landmark",
    roof: "hipped",
    material: "brick",
    nameIndex: 0,
    landmarkId: "pavilion-v",
  });
  return world;
}

describe("height-aware collision", () => {
  it("stops blocking a mover already at or above the collider crown", () => {
    const collision = createCollisionSystem(wallWorld());
    // Inside the rotunda footprint at ground level: pushed out.
    expect(collision.resolveCircle(0, 52, 0.6).length).toBeGreaterThan(0);
    // Same spot standing on the 20 m roof: free to walk.
    expect(collision.resolveCircle(0, 52, 0.6, 20)).toEqual([]);
    // Garden wall crown (~1.6 m): blocked at ground, clear at crown height.
    expect(collision.resolveCircle(-59.5, 20, 0.5).length).toBeGreaterThan(0);
    expect(collision.resolveCircle(-59.5, 20, 0.5, 1.6)).toEqual([]);
    collision.dispose();
  });
});

describe("cavalier roll", () => {
  it("converts a hard landing into a momentum roll", () => {
    const collision = createFlatCollision();
    const events: PlayerEvent[] = [];
    const controller = createPlayerController({ spawn: { x: 0, z: 0, y: 8 }, onEvent: (e) => events.push(e) });
    run(controller, collision, frame({ moveZ: 1, sprint: true }), 0.9);
    expect(events.some((e) => e.type === "rolled")).toBe(true);
    expect(controller.mode).toBe("grounded");
    expect(controller.transform.animation).toBe("roll");
    // The roll keeps forward momentum instead of a planted stop.
    run(controller, collision, frame({ moveZ: 1, sprint: true }), 0.5);
    expect(Math.abs(controller.transform.z)).toBeGreaterThan(6);
    // Roll ends and normal locomotion resumes.
    run(controller, collision, frame({ moveZ: 1, sprint: true }), 0.6);
    expect(controller.transform.animation).toBe("run");
    expect(controller.state.rollTime).toBe(0);
  });

  it("does not roll off gentle drops", () => {
    const collision = createFlatCollision();
    const events: PlayerEvent[] = [];
    const controller = createPlayerController({ spawn: { x: 0, z: 0, y: 2 }, onEvent: (e) => events.push(e) });
    run(controller, collision, frame({ moveZ: 1 }), 0.8);
    expect(controller.mode).toBe("grounded");
    expect(events.some((e) => e.type === "rolled")).toBe(false);
  });

  it("freezes mid-roll while paused (zero dt)", () => {
    const collision = createFlatCollision();
    const controller = createPlayerController({ spawn: { x: 0, z: 0, y: 8 } });
    run(controller, collision, frame({ moveZ: 1, sprint: true }), 0.9);
    expect(controller.state.rollTime).toBeGreaterThan(0);
    const rollTime = controller.state.rollTime;
    const x = controller.transform.x;
    const z = controller.transform.z;
    for (let i = 0; i < 30; i += 1) controller.update(0, frame({ moveZ: 1, sprint: true }), collision);
    expect(controller.state.rollTime).toBe(rollTime);
    expect(controller.transform.x).toBe(x);
    expect(controller.transform.z).toBe(z);
  });
});

describe("garden wall vault (auto-mantle)", () => {
  it("climbs onto the wall crown when airborne and pushing toward it", () => {
    const collision = wallCollision(2, 8, 1.6);
    const events: PlayerEvent[] = [];
    const controller = createPlayerController({ spawn: { x: 0, z: 0, yaw: -Math.PI / 2 }, onEvent: (e) => events.push(e) });
    run(controller, collision, frame({ moveZ: 1, sprint: true }), 0.6);
    expect(controller.transform.x).toBeLessThan(2);
    controller.update(DT, frame({ moveZ: 1, sprint: true, jumpPressed: true, jumpHeld: true }), collision);
    for (let i = 0; i < 120 && controller.mode !== "grounded"; i += 1) {
      controller.update(DT, frame({ moveZ: 1, sprint: true, jumpHeld: true }), collision);
    }
    expect(events.some((e) => e.type === "mode-changed" && e.mode === "mantling")).toBe(true);
    expect(controller.mode).toBe("grounded");
    expect(controller.transform.y).toBeCloseTo(1.6, 1);
    expect(controller.transform.x).toBeGreaterThan(2);
  });

  it("keeps walking along the crown and drops off the far end", () => {
    const collision = wallCollision(2, 8, 1.6);
    const controller = createPlayerController({ spawn: { x: 0, z: 0, yaw: -Math.PI / 2 } });
    run(controller, collision, frame({ moveZ: 1, sprint: true }), 0.6);
    controller.update(DT, frame({ moveZ: 1, sprint: true, jumpPressed: true, jumpHeld: true }), collision);
    for (let i = 0; i < 120 && controller.mode !== "grounded"; i += 1) {
      controller.update(DT, frame({ moveZ: 1, sprint: true, jumpHeld: true }), collision);
    }
    expect(controller.transform.y).toBeCloseTo(1.6, 1);
    // The crown is walkable: no shove-back, movement continues.
    run(controller, collision, frame({ moveZ: 1 }), 0.4);
    expect(controller.transform.y).toBeCloseTo(1.6, 1);
    expect(controller.transform.x).toBeGreaterThan(3);
    // Past the crown edge it falls back to ground (soft drop, no roll).
    run(controller, collision, frame({ moveZ: 1 }), 1.2);
    expect(controller.transform.y).toBeCloseTo(0, 1);
    expect(controller.mode).toBe("grounded");
  });

  it("does not grab the ledge without a committed push", () => {
    const collision = wallCollision(2, 8, 1.6);
    const events: PlayerEvent[] = [];
    const controller = createPlayerController({ spawn: { x: 1.5, z: 0, y: 1.2 }, onEvent: (e) => events.push(e) });
    run(controller, collision, frame(), 1);
    expect(events.some((e) => e.type === "mode-changed" && e.mode === "mantling")).toBe(false);
    expect(controller.transform.y).toBeCloseTo(0, 1);
  });
});

describe("wahoo flow", () => {
  it("chains hops into a sprint speed bonus", () => {
    const collision = createFlatCollision();
    const events: PlayerEvent[] = [];
    const controller = createPlayerController({ onEvent: (e) => events.push(e) });
    // Build base sprint speed before the first hop.
    run(controller, collision, frame({ moveZ: 1, sprint: true }), 0.4);
    for (let i = 0; i < 4; i += 1) hop(controller, collision);
    expect(events.some((e) => e.type === "flow-streak" && e.count >= 3)).toBe(true);
    expect(controller.state.flow).toBeGreaterThan(0.5);
    // Flow carries into open-field sprint speed.
    run(controller, collision, frame({ moveZ: 1, sprint: true }), 0.3);
    expect(Math.hypot(controller.state.vx, controller.state.vz)).toBeGreaterThan(8.7);
  });

  it("does not stack flow when hopping late after landing", () => {
    const collision = createFlatCollision();
    const events: PlayerEvent[] = [];
    const controller = createPlayerController({ onEvent: (e) => events.push(e) });
    run(controller, collision, frame({ moveZ: 1, sprint: true }), 0.4);
    // Land, wait out the hop window, then jump.
    controller.update(DT, frame({ moveZ: 1, sprint: true, jumpPressed: true, jumpHeld: true }), collision);
    for (let i = 0; i < 120 && controller.mode !== "grounded"; i += 1) {
      controller.update(DT, frame({ moveZ: 1, sprint: true, jumpHeld: true }), collision);
    }
    run(controller, collision, frame({ moveZ: 1, sprint: true }), 0.3);
    controller.update(DT, frame({ moveZ: 1, sprint: true, jumpPressed: true, jumpHeld: true }), collision);
    expect(events.some((e) => e.type === "flow-streak")).toBe(false);
  });
});

describe("skyline hitches", () => {
  it("builds a dome anchor and roof anchors from world data", () => {
    const hitches = buildSkylineHitches(wallWorld());
    const rotunda = hitches.find((h) => h.landmarkId === "rotunda");
    expect(rotunda).toBeTruthy();
    expect(rotunda!.id).toBe("skyline:rotunda");
    expect(rotunda!.y).toBe(19);
    expect(rotunda!.x).toBe(0);
    expect(rotunda!.z).toBe(52);
    const pavilion = hitches.find((h) => h.landmarkId === "pavilion-v");
    expect(pavilion).toBeTruthy();
    // Centroid of the pavilion footprint, just above its 6.2 m crown.
    expect(pavilion!.x).toBeCloseTo(-30, 3);
    expect(pavilion!.z).toBeCloseTo(-95, 3);
    expect(pavilion!.y).toBeCloseTo(8, 3);
    expect(pavilion!.label).toContain("Pavilion V");
  });

  it("rides a hitch up to the roof and lands on the crown", () => {
    const world = wallWorld();
    const collision = createCollisionSystem(world);
    const hitches = buildSkylineHitches(world);
    const pavilion = hitches.find((h) => h.landmarkId === "pavilion-v")!;
    const events: PlayerEvent[] = [];
    const controller = createPlayerController({ spawn: { x: -30, z: -88, yaw: 0 }, grapplePoints: hitches, onEvent: (e) => events.push(e) });
    expect(controller.nearestGrapplePoint(20)?.id).toBe(pavilion.id);
    expect(controller.beginGrapple(pavilion)).toBe(true);
    run(controller, collision, frame(), 3);
    expect(controller.mode).toBe("grounded");
    // Arrival drops the player onto the roof crown, not through it.
    expect(controller.transform.y).toBeCloseTo(6.2, 1);
    expect(controller.transform.x).toBeGreaterThan(-33);
    expect(controller.transform.x).toBeLessThan(-27);
    expect(controller.transform.z).toBeGreaterThan(-99);
    expect(controller.transform.z).toBeLessThan(-91);
    collision.dispose();
  });
});
