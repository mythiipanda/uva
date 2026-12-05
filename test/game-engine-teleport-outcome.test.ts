import { describe, expect, it, vi } from "vitest";
import { GameEngine } from "../src/game/core/GameEngine";
import type { GameEvent } from "../src/types/game";

interface ControllerDouble {
  transform: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    pitch: number;
    movementMode: "grounded";
    animation: "idle";
  };
  teleport: ReturnType<typeof vi.fn>;
}

interface EngineInternals {
  controller: ControllerDouble | null;
  systems: {
    world: {
      landmarks: Array<{ id: string; name: string }>;
    };
    teleport: {
      destinationFor: ReturnType<typeof vi.fn>;
    };
  } | null;
}

function controllerDouble(): ControllerDouble {
  const transform = {
    x: 4,
    y: 2,
    z: -8,
    yaw: 0.75,
    pitch: 0,
    movementMode: "grounded" as const,
    animation: "idle" as const,
  };
  return {
    transform,
    teleport: vi.fn((x: number, z: number, yaw?: number, groundY?: number) => {
      transform.x = x;
      transform.z = z;
      if (yaw !== undefined) transform.yaw = yaw;
      if (groundY !== undefined) transform.y = groundY;
    }),
  };
}

function engineWithEvents() {
  const events: GameEvent[] = [];
  const engine = new GameEngine({} as HTMLElement, (event) => events.push(event));
  return { engine, events, internals: engine as unknown as EngineInternals };
}

function teleportOutcomes(events: GameEvent[]) {
  return events.filter((event) => event.type === "navigation-teleport-result");
}

describe("GameEngine navigation teleport outcomes", () => {
  it.each([
    { arrivalOffset: 0, arrival: "exact" },
    { arrivalOffset: 17.5, arrival: "outdoor-approach" },
  ] as const)("emits one arrived outcome with $arrival arrival metadata", ({ arrivalOffset, arrival }) => {
    const { engine, events, internals } = engineWithEvents();
    const controller = controllerDouble();
    const destinationFor = vi.fn(() => ({
      x: 10,
      z: 20,
      yaw: -0.25,
      targetX: 0,
      targetZ: 0,
      aimX: 0,
      aimZ: 0,
      arrivalOffset,
      groundY: 3.5,
    }));
    internals.controller = controller;
    internals.systems = {
      world: { landmarks: [{ id: "the-lawn", name: "The Lawn" }] },
      teleport: { destinationFor },
    };

    engine.dispatch({ type: "teleport", landmarkId: "the-lawn" });

    expect(destinationFor).toHaveBeenCalledWith("the-lawn", 0.75);
    expect(controller.teleport).toHaveBeenCalledWith(10, 20, -0.25, 3.5);
    const outcomes = teleportOutcomes(events);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toEqual({
      type: "navigation-teleport-result",
      status: "arrived",
      landmarkId: "the-lawn",
      landmarkName: "The Lawn",
      arrival,
      arrivalOffset,
      x: 10,
      z: 20,
      groundY: 3.5,
    });
  });

  it("emits no-safe-destination and leaves player position and yaw unchanged when the planner returns null", () => {
    const { engine, events, internals } = engineWithEvents();
    const controller = controllerDouble();
    const before = { ...controller.transform };
    internals.controller = controller;
    internals.systems = {
      world: { landmarks: [{ id: "rotunda", name: "Rotunda" }] },
      teleport: { destinationFor: vi.fn(() => null) },
    };

    engine.dispatch({ type: "teleport", landmarkId: "rotunda" });

    expect(controller.teleport).not.toHaveBeenCalled();
    expect(controller.transform).toEqual(before);
    const outcomes = teleportOutcomes(events);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toEqual({
      type: "navigation-teleport-result",
      status: "no-safe-destination",
      landmarkId: "rotunda",
      landmarkName: "Rotunda",
    });
  });

  it("emits world-not-ready and leaves player position and yaw unchanged before systems mount", () => {
    const { engine, events, internals } = engineWithEvents();
    const controller = controllerDouble();
    const before = { ...controller.transform };
    internals.controller = controller;
    internals.systems = null;

    engine.dispatch({ type: "teleport", landmarkId: "rotunda" });

    expect(controller.teleport).not.toHaveBeenCalled();
    expect(controller.transform).toEqual(before);
    const outcomes = teleportOutcomes(events);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toEqual({
      type: "navigation-teleport-result",
      status: "world-not-ready",
      landmarkId: "rotunda",
    });
  });

  it("emits world-not-ready when the controller is missing even if systems mounted", () => {
    const { engine, events, internals } = engineWithEvents();
    internals.controller = null;
    internals.systems = {
      world: { landmarks: [{ id: "rotunda", name: "Rotunda" }] },
      teleport: { destinationFor: vi.fn() },
    };

    engine.dispatch({ type: "teleport", landmarkId: "rotunda" });

    expect(teleportOutcomes(events)).toEqual([
      {
        type: "navigation-teleport-result",
        status: "world-not-ready",
        landmarkId: "rotunda",
        landmarkName: "Rotunda",
      },
    ]);
  });
});
