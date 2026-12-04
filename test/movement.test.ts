import { describe, expect, it } from "vitest";
import * as THREE from "three";
import type { CollisionHit, CollisionSystem, InputFrame } from "../src/game/core/systems";
import { createInputFrame } from "../src/game/input/types";
import { createPlayerController, type PlayerController, type PlayerEvent } from "../src/game/player/PlayerController";
import { createInteractionRegistry } from "../src/game/player/interactions";
import { createFlatCollision } from "../src/game/player/flatCollision";
import { createAvatar, strideAngularRate } from "../src/game/player/Avatar";
import { DEFAULT_TUNING, slopeSpeedFactor } from "../src/game/player/movement";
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

function slopedCollision(grade: number): CollisionSystem {
  const hits: CollisionHit[] = [];
  return {
    resolveCircle: () => hits,
    raycastDown: (x) => x * grade,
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

  it("accelerates responsively without snapping and stops crisply", () => {
    const collision = createFlatCollision();
    const controller = createPlayerController();
    run(controller, collision, frame({ moveZ: 1 }), 0.05);
    expect(controller.state.speed).toBeGreaterThan(0.8);
    expect(controller.state.speed).toBeLessThan(2.4);
    run(controller, collision, frame({ moveZ: 1 }), 0.3);
    expect(controller.state.speed).toBeGreaterThan(4.2);
    run(controller, collision, frame(), 0.2);
    expect(controller.state.speed).toBeLessThan(0.05);
  });

  it("uses slope feedback to slow uphill movement without adding downhill slide", () => {
    const flat = createPlayerController({ spawn: { x: 0, z: 0, yaw: -Math.PI / 2 } });
    const uphill = createPlayerController({ spawn: { x: 0, z: 0, yaw: -Math.PI / 2 } });
    const downhill = createPlayerController({ spawn: { x: 0, z: 0, yaw: -Math.PI / 2 } });
    run(flat, slopedCollision(0), frame({ moveZ: 1 }), 1.2);
    run(uphill, slopedCollision(0.24), frame({ moveZ: 1 }), 1.2);
    run(downhill, slopedCollision(-0.24), frame({ moveZ: 1 }), 1.2);
    expect(uphill.transform.x).toBeLessThan(flat.transform.x * 0.9);
    expect(downhill.transform.x).toBeGreaterThan(flat.transform.x * 1.02);
    expect(downhill.transform.x).toBeLessThan(flat.transform.x * 1.18);
    expect(uphill.state.slopeGrade).toBeGreaterThan(0.15);
    expect(downhill.state.slopeGrade).toBeLessThan(-0.15);
  });

  it("keeps the avatar facing the camera during a deliberate backpedal", () => {
    const collision = createFlatCollision();
    const yaw = Math.PI / 2;
    const controller = createPlayerController({ spawn: { x: 0, z: 0, yaw } });
    run(controller, collision, frame({ moveZ: -1 }), 0.5);
    expect(controller.state.speed).toBeGreaterThan(2);
    expect(Math.abs(controller.state.facingYaw - yaw)).toBeLessThan(0.2);
  });

  it("keeps slope speed factors bounded", () => {
    expect(slopeSpeedFactor(0.3, DEFAULT_TUNING)).toBeGreaterThanOrEqual(0.48);
    expect(slopeSpeedFactor(-0.5, DEFAULT_TUNING)).toBeLessThanOrEqual(1.1);
  });

  it("caps sprint at the ordinary human sprint speed with no hidden unlocks", () => {
    const collision = createFlatCollision();
    const controller = createPlayerController();
    run(controller, collision, frame({ moveZ: 1, sprint: true }), 1.5);
    expect(controller.state.speed).toBeLessThanOrEqual(DEFAULT_TUNING.sprintSpeed + 0.05);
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

  it("uses a weighted human-scale jump arc", () => {
    const collision = createFlatCollision();
    const controller = createPlayerController();
    controller.update(DT, frame({ jumpPressed: true, jumpHeld: true }), collision);
    run(controller, collision, frame({ jumpHeld: true }), 0.25);
    expect(controller.transform.y).toBeGreaterThan(0.6);
    expect(controller.transform.y).toBeLessThan(1.2);
  });

  it("adds a brief recovery dip after a moderate landing without a roll state", () => {
    const collision = createFlatCollision();
    const events: PlayerEvent[] = [];
    const controller = createPlayerController({ spawn: { x: 0, z: 0, y: 2.2 }, onEvent: (event) => events.push(event) });
    controller.update(DT, frame(), collision);
    for (let i = 0; i < 120 && controller.mode !== "grounded"; i += 1) controller.update(DT, frame(), collision);
    expect(controller.mode).toBe("grounded");
    expect(controller.state.landingRecovery).toBeGreaterThan(0.03);
    expect(events.some((event) => event.type === "landed")).toBe(true);
    expect(events.some((event) => event.type === "mode-changed" && !["grounded", "jumping"].includes(event.mode))).toBe(false);
  });

  it("applies coyote time after leaving a ledge and expires it honestly", () => {
    const collision = ledgeCollision(0.8);
    const events: PlayerEvent[] = [];
    const controller = createPlayerController({ onEvent: (event) => events.push(event) });
    controller.teleport(0, 0, -Math.PI / 2);
    controller.update(DT, frame({ moveZ: 1 }), collision);
    for (let i = 0; i < 240 && controller.mode !== "jumping"; i += 1) controller.update(DT, frame({ moveZ: 1 }), collision);
    expect(controller.mode).toBe("jumping");
    controller.update(DT, frame({ jumpPressed: true, jumpHeld: true }), collision);
    expect(events.some((event) => event.type === "jumped")).toBe(true);

    const expired = createPlayerController({ onEvent: (event) => events.push(event) });
    expired.teleport(0, 0, -Math.PI / 2);
    expired.update(DT, frame({ moveZ: 1 }), collision);
    for (let i = 0; i < 240 && expired.mode !== "jumping"; i += 1) expired.update(DT, frame({ moveZ: 1 }), collision);
    run(expired, collision, frame(), 0.3);
    const before = events.length;
    expired.update(DT, frame({ jumpPressed: true, jumpHeld: true }), collision);
    expect(events.length).toBe(before);
  });

  it("buffers a jump pressed just before landing", () => {
    const collision = createFlatCollision();
    const events: PlayerEvent[] = [];
    const controller = createPlayerController({ spawn: { x: 0, z: 0, y: 3.2 }, onEvent: (event) => events.push(event) });
    run(controller, collision, frame(), 0.5);
    expect(controller.mode).toBe("jumping");
    controller.update(DT, frame({ jumpPressed: true, jumpHeld: true }), collision);
    run(controller, collision, frame({ jumpHeld: true }), 0.5);
    expect(events.some((event) => event.type === "jumped")).toBe(true);
  });
});

describe("collision response and teleport", () => {
  it("blocks movement into a wall and preserves tangential slide", () => {
    const collision = wallCollision(2);
    const controller = createPlayerController({ spawn: { x: 0, z: 0, yaw: -Math.PI / 2 } });
    run(controller, collision, frame({ moveZ: 1, moveX: 1 }), 1.2);
    expect(controller.transform.x).toBeLessThanOrEqual(2 - 0.36 + 0.05);
    expect(controller.transform.z).toBeGreaterThan(0.5);
    expect(controller.transform.y).toBeCloseTo(0, 2);
  });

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

describe("retired traversal production surface", () => {
  it("exposes no glide, stride, riding, or grappling controls", () => {
    const controller = createPlayerController() as unknown as Record<string, unknown>;
    for (const key of [
      "setGlideUnlocked",
      "setStrideUnlocked",
      "startRiding",
      "stopRiding",
      "beginGrapple",
      "cancelGrapple",
      "nearestGrapplePoint",
      "setGrapplePoints",
    ]) {
      expect(controller[key]).toBeUndefined();
    }
  });

  it("keeps repeated jump input grounded in ordinary falling instead of glide", () => {
    const collision = createFlatCollision();
    const controller = createPlayerController();
    controller.update(DT, frame({ jumpPressed: true, jumpHeld: true }), collision);
    run(controller, collision, frame({ jumpHeld: true }), 0.6);
    controller.update(DT, frame({ jumpPressed: true }), collision);
    expect(controller.mode).toBe("jumping");
    expect(controller.transform.movementMode).not.toBe("gliding");
  });
});

describe("interactions and animation state", () => {
  it("emits interaction availability and interact events", () => {
    const collision = createFlatCollision();
    const registry = createInteractionRegistry();
    registry.add({ id: "statue", label: "Read the plaque", x: 1, z: 0, radius: 2 });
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

  function runRig(
    rig: ReturnType<typeof createCameraRig>,
    collision: CollisionSystem | null,
    seconds: number,
    kinematics?: { speed?: number; sprinting?: boolean; grounded?: boolean },
  ): void {
    const steps = Math.max(1, Math.round(seconds / DT));
    for (let i = 0; i < steps; i += 1) rig.update(DT, target, collision, kinematics);
  }

  it("places the third-person camera behind the player", () => {
    const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 100);
    const rig = createCameraRig(camera);
    runRig(rig, null, 1);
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
    runRig(rig, obstructed, 2);
    const distance = camera.position.distanceTo(new THREE.Vector3(target.x, target.y + 1.55, target.z));
    expect(distance).toBeLessThan(1.6);
  });

  it("pins the camera to the eye in first person", () => {
    const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 100);
    const rig = createCameraRig(camera);
    rig.setFirstPerson(true);
    runRig(rig, null, 0.1);
    expect(camera.position.y).toBeCloseTo(1.55, 2);
    expect(camera.position.distanceTo(new THREE.Vector3(0, 1.55, 0))).toBeLessThan(0.05);
  });

  it("adds subtle speed-sensitive FOV and boom without changing idle framing", () => {
    const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 100);
    const rig = createCameraRig(camera);
    runRig(rig, null, 1, { speed: 0, sprinting: false, grounded: true });
    const idleFov = camera.fov;
    const eyePoint = new THREE.Vector3(target.x, target.y + 1.55, target.z);
    const idleDistance = camera.position.distanceTo(eyePoint);
    runRig(rig, null, 1.5, { speed: 8.4, sprinting: true, grounded: true });
    expect(camera.fov).toBeGreaterThan(idleFov + 2);
    expect(camera.fov).toBeLessThan(idleFov + 5);
    expect(camera.position.distanceTo(eyePoint)).toBeGreaterThan(idleDistance + 0.1);
  });

  it("keeps speed FOV nearly flat in reduced motion", () => {
    const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 100);
    const rig = createCameraRig(camera, { reducedMotion: true });
    runRig(rig, null, 1.5, { speed: 8.4, sprinting: true, grounded: true });
    expect(camera.fov).toBeLessThan(56.2);
  });
});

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

  it("derives gait cadence from travel speed", () => {
    expect(strideAngularRate(0)).toBe(0);
    expect(strideAngularRate(8.4)).toBeGreaterThan(strideAngularRate(4.6));
    expect(strideAngularRate(4.6)).toBeGreaterThan(10);
    expect(strideAngularRate(4.6)).toBeLessThan(14);
  });

  it("crouches the procedural pose during landing recovery", () => {
    const avatar = createAvatar();
    const transform: PlayerTransform = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, movementMode: "grounded", animation: "idle" };
    avatar.update(DT, transform, 0, { speed: 0, landingRecovery: 0.3 });
    expect(avatar.group.children.length).toBeGreaterThan(0);
    avatar.dispose();
  });
});
