import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";

const mocks = vi.hoisted(() => ({
  loadWorldData: vi.fn(),
  createWorldRenderer: vi.fn(),
  createCollisionSystem: vi.fn(),
  createTeleportPlanner: vi.fn(),
  createGameplayRuntime: vi.fn(),
}));

vi.mock("@/lib/world-data", () => ({
  loadWorldData: mocks.loadWorldData,
}));

vi.mock("@/game/world", () => ({
  createWorldRenderer: mocks.createWorldRenderer,
  createCollisionSystem: mocks.createCollisionSystem,
}));

vi.mock("@/game/world/teleport", () => ({
  createTeleportPlanner: mocks.createTeleportPlanner,
}));

vi.mock("@/game/core/gameplay", () => ({
  createGameplayRuntime: mocks.createGameplayRuntime,
}));

import { GameEngine } from "../src/game/core/GameEngine";

function questView() {
  return {
    discoveredLandmarks: [],
    foundMarks: [],
    secretStage: "dormant",
    unlockedGlide: false,
    unlockedFoamSaber: false,
    bestTimesMs: {},
    paintIndex: 0,
    paintPhase: "base",
    activeRunId: null,
    bucketCompleted: [],
    paintsApplied: 0,
    saberTags: 0,
    saberCombo: 0,
    saberComboBest: 0,
    emotesUsed: [],
    runsCompleted: [],
    eventsAttended: [],
    echoesFound: [],
    traditionsHonored: [],
    unlockedStride: false,
    hecklersRepelled: 0,
    hokieFeather: false,
  };
}

interface EngineInternals {
  scene: { add(object: unknown): void } | null;
  frameCount: number;
  controller: {
    setGrapplePoints(points: unknown): void;
    teleport(x: number, z: number, yaw?: number): void;
    setGlideUnlocked(unlocked: boolean): void;
    setStrideUnlocked(unlocked: boolean): void;
  } | null;
  rig: {
    setFirstPerson(value: boolean): void;
    setReducedMotion(value: boolean): void;
  } | null;
  avatar: {
    setFirstPerson(value: boolean): void;
  } | null;
  loadWorld(): Promise<void>;
}

describe("GameEngine persisted settings lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.loadWorldData.mockResolvedValue({
      world: emptyWorldSnapshot(),
      parseMs: 0,
      loadMs: 0,
      bytes: 0,
    });
    mocks.createCollisionSystem.mockReturnValue({ dispose: vi.fn() });
    mocks.createTeleportPlanner.mockReturnValue({});
    mocks.createGameplayRuntime.mockReturnValue({
      load: () => ({ source: "default", view: questView() }),
    });
  });

  it("reapplies the complete settings object when world systems finish creating", async () => {
    const render = {
      group: { getObjectByName: vi.fn(() => undefined) },
      setSeason: vi.fn(),
      setTimeOfDay: vi.fn(),
      update: vi.fn(),
      dispose: vi.fn(),
    };
    mocks.createWorldRenderer.mockReturnValue(render);

    const engine = new GameEngine({} as HTMLElement, vi.fn());
    const internals = engine as unknown as EngineInternals;
    const controller = {
      setGrapplePoints: vi.fn(),
      teleport: vi.fn(),
      setGlideUnlocked: vi.fn(),
      setStrideUnlocked: vi.fn(),
    };
    const rig = {
      setFirstPerson: vi.fn(),
      setReducedMotion: vi.fn(),
    };
    const avatar = {
      setFirstPerson: vi.fn(),
    };
    internals.scene = { add: vi.fn() };
    internals.frameCount = 3;
    internals.controller = controller;
    internals.rig = rig;
    internals.avatar = avatar;

    engine.updateSettings({
      qualityPreference: "low",
      season: "winter",
      timeOfDay: "night",
      sound: false,
      reducedMotion: true,
      firstPerson: true,
    });
    await internals.loadWorld();

    expect(mocks.createWorldRenderer).toHaveBeenCalledTimes(1);
    expect(mocks.createWorldRenderer.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({ quality: "low", season: "winter", timeOfDay: 22 }),
    );
    expect(render.setSeason).toHaveBeenCalledWith("winter");
    expect(render.setTimeOfDay).toHaveBeenCalledWith(22);
    expect(rig.setFirstPerson).toHaveBeenCalledWith(true);
    expect(rig.setReducedMotion).toHaveBeenCalledWith(true);
    expect(avatar.setFirstPerson).toHaveBeenCalledWith(true);
  });
});
