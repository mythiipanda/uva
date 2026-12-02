import { describe, expect, it } from "vitest";
import * as THREE from "three";
import type { CollisionHit, CollisionSystem, InputFrame } from "../src/game/core/systems";
import { createInputFrame } from "../src/game/input/types";
import { createPlayerController, type PlayerController, type PlayerEvent } from "../src/game/player/PlayerController";
import { createInteractionRegistry } from "../src/game/player/interactions";
import { createFlatCollision } from "../src/game/player/flatCollision";
import { createAvatar } from "../src/game/player/Avatar";
import { createCameraRig } from "../src/game/camera/CameraRig";
import type { PlayerTransform } from "../src/types/game";

const DT = 1 / 60;

function frame(overrides: Partial<InputFrame> = {}): InputFrame {
  return { ...createInputFrame(), ...overrides };
}

function run(controller: PlayerController, collision: CollisionSystem, input: InputFrame, seconds: number): void {
  const steps = Math.max(1, Math.round(seconds / DT));
  for (let i = 0; i < steps; i += 1) controller.update(DT, input, collision);
}

function ledgeCollision(edgeX: number, groundY = 0): CollisionSystem {
  const hits: CollisionHit[] = [];
  return {
    resolveCircle: () => hits,
    raycastDown: (x) => (x < edgeX ? groundY : null),
    dispose: () => {},
  };
}

function wallCollision(wallX: number, groundY = 0): CollisionSystem {
  const hits: CollisionHit[] = [];
  return {
    resolveCircle: (x, z, radius) => {
      hits.length = 0;
      const depth = x + radius - wallX;
      if (depth > 0) hits.push({ x, z, normalX: -1, normalZ: 0, depth, id: "wall" });
      return hits;
    },
    raycastDown: () => groundY,
    dispose: () => {},
  };
}

describe("player controller movement", () => {
  it("walks forward relative to yaw", () => {
    const collision = createFlatCollision();
    const controller = createPlayerController({ spawn: { x: 0, z: 0, yaw: 0 } });
    run(controller, collision, frame({ moveZ: 1 }), 1);
    expect(controller.transform.z).toBeLessThan(-3);
    expect(Math.abs(controller.transform.x)).toBeLessThan(0.05);
    expect(controller.transform.movementMode).toBe("grounded");
    expect(controller.transform.animation).toBe("walk");
  });

  it("moves in the direction the camera faces", () => {
    const collision = createFlatCollision();
    const controller = createPlayerController({ spawn: { x: 0, z: 0, yaw: -Math.PI / 2 } });
    run(controller, collision, frame({ moveZ: 1 }), 1);
    expect(controller.transform.x).toBeGreaterThan(3);
    expect(Math.abs(controller.transform.z)).toBeLessThan(0.05);
  });

  it("rotates the view with camera deltas", () => {
    const collision = createFlatCollision();
    const controller = createPlayerController({ spawn: { x: 0, z: 0, yaw: 0 } });
    controller.update(DT, frame({ cameraDeltaX: 100, cameraDeltaY: 50 }), collision);
    expect(controller.transform.yaw).toBeLessThan(0);
    expect(controller.transform.pitch).toBeLessThan(0);
  });

  it("sprints faster than it walks", () => {
    const collision = createFlatCollision();
    const walker = createPlayerController();
    const runner = createPlayerController();
    run(walker, collision, frame({ moveZ: 1 }), 1.5);
    run(runner, collision, frame({ moveZ: 1, sprint: true }), 1.5);
    expect(Math.abs(runner.transform.z)).toBeGreaterThan(Math.abs(walker.transform.z) * 1.4);
    expect(runner.transform.animation).toBe("run");
  });
});

describe("jumping and landing", () => {
  it("jumps, rises, and lands back on the ground", () => {
    const collision = createFlatCollision();
    const events: PlayerEvent[] = [];
    const controller = createPlayerController({ onEvent: (event) => events.push(event) });
    controller.update(DT, frame({ jumpPressed: true, jumpHeld: true }), collision);
    expect(controller.mode).toBe("jumping");
    run(controller, collision, frame({ jumpHeld: true }), 0.35);
    expect(controller.transform.y).toBeGreaterThan(0.3);
    run(controller, collision, frame(), 1.2);
    expect(controller.mode).toBe("grounded");
    expect(controller.transform.y).toBeCloseTo(0, 2);
    expect(events.some((event) => event.type === "jumped")).toBe(true);
    expect(events.some((event) => event.type === "landed")).toBe(true);
  });

  it("applies coyote time after leaving a ledge", () => {
    const collision = ledgeCollision(0.8);
    const events: PlayerEvent[] = [];
    const controller = createPlayerController({ onEvent: (event) => events.push(event) });
    controller.teleport(0, 0, -Math.PI / 2);
    for (let i = 0; i < 240 && controller.mode !== "jumping"; i += 1) {
      controller.update(DT, frame({ moveZ: 1 }), collision);
    }
    expect(controller.mode).toBe("jumping");
    controller.update(DT, frame({ jumpPressed: true, jumpHeld: true }), collision);
    expect(events.some((event) => event.type === "jumped")).toBe(true);
    expect(controller.state.vy).toBeGreaterThan(4);
  });

  it("denies a jump once coyote time expires", () => {
    const collision = ledgeCollision(0.8);
    const events: PlayerEvent[] = [];
    const controller = createPlayerController({ onEvent: (event) => events.push(event) });
    controller.teleport(0, 0, -Math.PI / 2);
    for (let i = 0; i < 240 && controller.mode !== "jumping"; i += 1) {
      controller.update(DT, frame({ moveZ: 1 }), collision);
    }
    run(controller, collision, frame(), 0.3);
    events.length = 0;
    controller.update(DT, frame({ jumpPressed: true, jumpHeld: true }), collision);
    expect(events.some((event) => event.type === "jumped")).toBe(false);
    expect(controller.mode).toBe("jumping");
  });

  it("buffers a jump pressed just before landing", () => {
    const collision = createFlatCollision();
    const events: PlayerEvent[] = [];
    const controller = createPlayerController({ spawn: { x: 0, z: 0, y: 4 }, onEvent: (event) => events.push(event) });
    run(controller, collision, frame(), 0.5);
    expect(controller.mode).toBe("jumping");
    expect(controller.transform.y).toBeLessThan(4);
    controller.update(DT, frame({ jumpPressed: true, jumpHeld: true }), collision);
    run(controller, collision, frame({ jumpHeld: true }), 0.5);
    expect(events.some((event) => event.type === "jumped")).toBe(true);
  });
});

describe("gliding", () => {
  it("toggles glide while falling when unlocked", () => {
    const collision = createFlatCollision();
    const controller = createPlayerController({ glideUnlocked: true });
    controller.update(DT, frame({ jumpPressed: true, jumpHeld: true }), collision);
    run(controller, collision, frame({ jumpHeld: true }), 0.32);
    expect(controller.mode).toBe("jumping");
    controller.update(DT, frame({ jumpPressed: true }), collision);
    expect(controller.mode).toBe("gliding");
    run(controller, collision, frame(), 0.35);
    expect(controller.mode).toBe("gliding");
    expect(controller.state.vy).toBeGreaterThan(-3.6);
    expect(controller.state.vy).toBeLessThan(-2.4);
    expect(Math.hypot(controller.state.vx, controller.state.vz)).toBeGreaterThan(4);
    controller.update(DT, frame({ jumpPressed: true }), collision);
    expect(controller.mode).toBe("jumping");
    run(controller, collision, frame(), 1.5);
    expect(controller.mode).toBe("grounded");
  });

  it("stays falling when glide is locked", () => {
    const collision = createFlatCollision();
    const controller = createPlayerController({ glideUnlocked: false });
    controller.update(DT, frame({ jumpPressed: true, jumpHeld: true }), collision);
    run(controller, collision, frame({ jumpHeld: true }), 0.6);
    controller.update(DT, frame({ jumpPressed: true }), collision);
    expect(controller.mode).toBe("jumping");
  });
});

describe("collision response", () => {
  it("blocks movement into a wall and preserves tangential slide", () => {
    const collision = wallCollision(2);
    const controller = createPlayerController({ spawn: { x: 0, z: 0, yaw: -Math.PI / 2 } });
    run(controller, collision, frame({ moveZ: 1, moveX: 1 }), 1.2);
    expect(controller.transform.x).toBeLessThanOrEqual(2 - 0.36 + 0.05);
    expect(controller.transform.z).toBeGreaterThan(0.5);
    expect(controller.transform.y).toBeCloseTo(0, 2);
  });
});

describe("teleport", () => {
  it("repositions, resets velocity, and snaps to ground", () => {
    const collision = createFlatCollision();
    const controller = createPlayerController();
    run(controller, collision, frame({ moveZ: 1, sprint: true }), 0.5);
    controller.teleport(12, -8, Math.PI / 2);
    expect(controller.transform.x).toBe(12);
    expect(controller.transform.z).toBe(-8);
    expect(controller.transform.yaw).toBeCloseTo(Math.PI / 2, 5);
    expect(controller.state.vx).toBe(0);
    expect(controller.state.vy).toBe(0);
    expect(controller.mode).toBe("grounded");
    run(controller, collision, frame(), 0.1);
    expect(controller.transform.y).toBeCloseTo(0, 3);
  });

  it("uses a validated arrival ground height immediately", () => {
    const controller = createPlayerController();
    controller.teleport(4, 6, 0, 2.5);
    expect(controller.transform.y).toBe(2.5);
    expect(controller.state.groundY).toBe(2.5);
  });
});

describe("riding and grappling", () => {
  it("rides faster than sprint and dismounts on jump", () => {
    const collision = createFlatCollision();
    const controller = createPlayerController();
    expect(controller.startRiding()).toBe(true);
    expect(controller.mode).toBe("riding");
    run(controller, collision, frame({ moveZ: 1, sprint: true }), 1);
    const ridden = Math.abs(controller.transform.z);
    const runner = createPlayerController();
    run(runner, collision, frame({ moveZ: 1, sprint: true }), 1);
    expect(ridden).toBeGreaterThan(Math.abs(runner.transform.z));
    controller.update(DT, frame({ jumpPressed: true, jumpHeld: true }), collision);
    expect(controller.riding).toBe(false);
    expect(controller.mode).toBe("jumping");
    expect(controller.state.vy).toBeGreaterThan(4);
  });

  it("grapples toward an anchor and releases into a jump state", () => {
    const collision = createFlatCollision();
    const controller = createPlayerController({ grapplePoints: [{ x: 0, y: 7, z: 6, id: "roof" }] });
    const nearest = controller.nearestGrapplePoint(20);
    expect(nearest?.id).toBe("roof");
    expect(controller.beginGrapple({ x: 0, y: 7, z: 6 })).toBe(true);
    expect(controller.mode).toBe("grappling");
    const startY = controller.transform.y;
    run(controller, collision, frame(), 0.3);
    expect(controller.transform.y).toBeGreaterThan(startY + 0.5);
    run(controller, collision, frame(), 2);
    expect(controller.mode).toBe("grounded");
  });
});

describe("interactions and animation state", () => {
  it("emits interaction availability and interact events", () => {
    const collision = createFlatCollision();
    const registry = createInteractionRegistry();
    registry.add({ id: "statue", label: "Touch the Jefferson statue", x: 1, z: 0, radius: 2 });
    const events: PlayerEvent[] = [];
    const controller = createPlayerController({ interactions: registry, onEvent: (event) => events.push(event) });
    controller.update(DT, frame(), collision);
    expect(controller.activeInteraction?.id).toBe("statue");
    expect(events.some((event) => event.type === "interaction-available")).toBe(true);
    controller.update(DT, frame({ interactPressed: true }), collision);
    expect(events.some((event) => event.type === "interact" && event.id === "statue")).toBe(true);
    run(controller, collision, frame({ moveX: -1 }), 1);
    expect(controller.activeInteraction).toBeNull();
    expect(events.some((event) => event.type === "interaction-cleared")).toBe(true);
  });

  it("maps movement state to animation names", () => {
    const collision = createFlatCollision();
    const controller = createPlayerController();
    controller.update(DT, frame(), collision);
    expect(controller.transform.animation).toBe("idle");
    controller.playEmote("wave");
    controller.update(DT, frame(), collision);
    expect(controller.transform.animation).toBe("wave");
  });
});

describe("camera rig", () => {
  const target: PlayerTransform = {
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    pitch: 0,
    movementMode: "grounded",
    animation: "idle",
  };

  it("places the third-person camera behind the player", () => {
    const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 100);
    const rig = createCameraRig(camera);
    run_rig(rig, target, null, 1);
    const distance = camera.position.distanceTo(new THREE.Vector3(target.x, target.y + 1.55, target.z));
    expect(distance).toBeGreaterThan(4);
    expect(camera.position.z).toBeGreaterThan(3);
  });

  it("pulls the camera in when geometry obstructs the boom", () => {
    const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 100);
    const rig = createCameraRig(camera);
    const obstructed: CollisionSystem = {
      resolveCircle: (x, z) => [{ x, z, normalX: 0, normalZ: 1, depth: 0.5, id: "wall" }],
      raycastDown: () => 0,
      dispose: () => {},
    };
    run_rig(rig, target, obstructed, 2);
    const distance = camera.position.distanceTo(new THREE.Vector3(target.x, target.y + 1.55, target.z));
    expect(distance).toBeLessThan(1.6);
  });

  it("pins the camera to the eye in first person", () => {
    const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 100);
    const rig = createCameraRig(camera);
    rig.setFirstPerson(true);
    run_rig(rig, target, null, 0.1);
    expect(camera.position.y).toBeCloseTo(1.55, 2);
    expect(camera.position.distanceTo(new THREE.Vector3(0, 1.55, 0))).toBeLessThan(0.05);
  });
});

function run_rig(
  rig: ReturnType<typeof createCameraRig>,
  target: PlayerTransform,
  collision: CollisionSystem | null,
  seconds: number,
): void {
  const steps = Math.max(1, Math.round(seconds / DT));
  for (let i = 0; i < steps; i += 1) rig.update(DT, target, collision);
}

describe("avatar factory", () => {
  it("builds a customizable group, animates, and disposes", () => {
    const avatar = createAvatar({ hat: "cavalier", shirtColor: "#e57200", skinTone: "#c98a5e", pantsColor: "#232d4b" });
    expect(avatar.group.children.length).toBeGreaterThan(0);
    const transform: PlayerTransform = {
      x: 1,
      y: 0,
      z: 2,
      yaw: 0.5,
      pitch: 0,
      movementMode: "grounded",
      animation: "walk",
    };
    avatar.update(DT, transform, 0.5);
    expect(avatar.group.position.x).toBe(1);
    expect(avatar.group.position.z).toBe(2);
    avatar.setFirstPerson(true);
    avatar.update(DT, transform, 0.5);
    expect(() => avatar.dispose()).not.toThrow();
  });
});
