import * as THREE from "three";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { DEFAULT_GAME_SETTINGS } from "../src/types/game";

const mocks = vi.hoisted(() => ({
  loadWorldData: vi.fn(),
  createWorldRenderer: vi.fn(),
  createWorldRendererParallel: vi.fn(),
  createCollisionSystem: vi.fn(),
  createTeleportPlanner: vi.fn(),
  createGameplayRuntime: vi.fn(),
  createEnvironmentalAmbience: vi.fn(),
  ambience: {
    setWorld: vi.fn(),
    setPlaying: vi.fn(),
    setSoundEnabled: vi.fn(),
    setHidden: vi.fn(),
    update: vi.fn(),
    dispose: vi.fn(),
  },
}));

vi.mock("@/lib/world-data", () => ({
  loadWorldData: mocks.loadWorldData,
}));

vi.mock("@/game/world", () => ({
  createWorldRenderer: mocks.createWorldRenderer,
  createWorldRendererParallel: mocks.createWorldRendererParallel,
  createCollisionSystem: mocks.createCollisionSystem,
}));

vi.mock("@/game/world/teleport", () => ({
  createTeleportPlanner: mocks.createTeleportPlanner,
}));

vi.mock("@/game/core/gameplay", () => ({
  createGameplayRuntime: mocks.createGameplayRuntime,
}));

vi.mock("@/game/audio/environmental-ambience", () => ({
  createEnvironmentalAmbience: mocks.createEnvironmentalAmbience,
}));

import { GameEngine } from "../src/game/core/GameEngine";

interface EngineInternals {
  scene: { add(object: unknown): void; traverse?(callback: (object: unknown) => void): void } | null;
  renderer: {
    setPixelRatio(value: number): void;
    toneMapping: THREE.ToneMapping;
    toneMappingExposure: number;
    shadowMap: { enabled: boolean; needsUpdate: boolean };
  } | null;
  frameCount: number;
  controller: {
    teleport(x: number, z: number, yaw?: number): void;
  } | null;
  gameplay: Record<string, unknown> | null;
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
  it("boots with the shared winter sunset first-run atmosphere", () => {
    const engine = new GameEngine({} as HTMLElement, vi.fn());
    expect(DEFAULT_GAME_SETTINGS.season).toBe("winter");
    expect(DEFAULT_GAME_SETTINGS.timeOfDay).toBe("sunset");
    expect(engine.snapshot().settings).toEqual(DEFAULT_GAME_SETTINGS);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.loadWorldData.mockResolvedValue({
      world: emptyWorldSnapshot(),
      parseMs: 0,
      loadMs: 0,
      bytes: 0,
      packBytes: new ArrayBuffer(0),
    });
    mocks.createCollisionSystem.mockReturnValue({ dispose: vi.fn() });
    mocks.createTeleportPlanner.mockReturnValue({});
    mocks.createGameplayRuntime.mockReturnValue({
      load: () => ({ source: "default", view: { paintIndex: 0 } }),
    });
    mocks.createEnvironmentalAmbience.mockReturnValue(mocks.ambience);
  });

  it("reapplies the complete settings object when world systems finish creating", async () => {
    const render = {
      group: { getObjectByName: vi.fn(() => undefined) },
      setSeason: vi.fn(),
      setTimeOfDay: vi.fn(),
      update: vi.fn(),
      dispose: vi.fn(),
    };
    mocks.createWorldRendererParallel.mockResolvedValue(render);

    const engine = new GameEngine({} as HTMLElement, vi.fn());
    const internals = engine as unknown as EngineInternals;
    const controller = {
      teleport: vi.fn(),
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

    expect(mocks.createWorldRendererParallel).toHaveBeenCalledTimes(1);
    expect(mocks.createWorldRendererParallel.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({ quality: "low", season: "winter", timeOfDay: 22 }),
    );
    expect(render.setSeason).toHaveBeenCalledWith("winter");
    expect(render.setTimeOfDay).toHaveBeenCalledWith(22);
    expect(rig.setFirstPerson).toHaveBeenCalledWith(true);
    expect(rig.setReducedMotion).toHaveBeenCalledWith(true);
    expect(avatar.setFirstPerson).toHaveBeenCalledWith(true);
  });

  it("does not route chat into gameplay progression", () => {
    const engine = new GameEngine({} as HTMLElement, vi.fn());
    const internals = engine as unknown as EngineInternals;
    const submitChat = vi.fn(() => []);
    internals.gameplay = { submitChat };

    engine.submitChat("wahoowa");

    expect(submitChat).not.toHaveBeenCalled();
  });

  it("routes playing state, sound settings, and disposal to environmental ambience", () => {
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    vi.stubGlobal("window", { removeEventListener: vi.fn() });
    const engine = new GameEngine({} as HTMLElement, vi.fn());

    expect(mocks.createEnvironmentalAmbience).toHaveBeenCalledTimes(1);
    engine.dispatch({ type: "enter-grounds" });
    expect(mocks.ambience.setPlaying).toHaveBeenLastCalledWith(true);
    engine.updateSettings({ sound: false });
    expect(mocks.ambience.setSoundEnabled).toHaveBeenLastCalledWith(false);
    engine.dispatch({ type: "pause" });
    expect(mocks.ambience.setPlaying).toHaveBeenLastCalledWith(false);

    engine.dispose();
    expect(mocks.ambience.dispose).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it("bounds renderer shadow and tone state to the active quality fallback", () => {
    vi.stubGlobal("window", { devicePixelRatio: 2 });
    const engine = new GameEngine({} as HTMLElement, vi.fn());
    const internals = engine as unknown as EngineInternals;
    const renderer = {
      setPixelRatio: vi.fn(),
      toneMapping: THREE.NoToneMapping as THREE.ToneMapping,
      toneMappingExposure: 1,
      shadowMap: { enabled: true, needsUpdate: false },
    };
    internals.renderer = renderer;
    const applyQuality = () => (engine as unknown as { applyQualityToRenderer(): void }).applyQualityToRenderer();

    engine.updateSettings({ qualityPreference: "low" });
    applyQuality();
    expect(renderer.toneMapping).toBe(THREE.NoToneMapping);
    expect(renderer.toneMappingExposure).toBe(1);
    expect(renderer.shadowMap.enabled).toBe(false);
    expect(renderer.shadowMap.needsUpdate).toBe(false);
    expect(renderer.setPixelRatio).toHaveBeenLastCalledWith(1);

    engine.updateSettings({ qualityPreference: "medium" });
    applyQuality();
    expect(renderer.toneMapping).toBe(THREE.NeutralToneMapping);
    expect(renderer.toneMappingExposure).toBe(1);
    expect(renderer.shadowMap.enabled).toBe(true);
    expect(renderer.shadowMap.needsUpdate).toBe(true);
    expect(renderer.setPixelRatio).toHaveBeenLastCalledWith(1.5);

    engine.updateSettings({ qualityPreference: "high" });
    applyQuality();
    expect(renderer.toneMapping).toBe(THREE.NeutralToneMapping);
    expect(renderer.shadowMap.enabled).toBe(true);
    expect(renderer.setPixelRatio).toHaveBeenLastCalledWith(2);
    vi.unstubAllGlobals();
  });
});
