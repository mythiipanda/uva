import type * as THREE from "three";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import type { LoadedWorldData } from "../src/lib/world-data";
import { createWorldRuntime, type WorldRuntimeLoadInfo } from "../src/game/world/runtime";

const mocks = vi.hoisted(() => ({
  loadWorldData: vi.fn(),
  createWorldRendererParallel: vi.fn(),
  createCollisionSystem: vi.fn(),
}));

vi.mock("@/lib/world-data", () => ({
  loadWorldData: mocks.loadWorldData,
}));

vi.mock("@/game/world", () => ({
  createWorldRendererParallel: mocks.createWorldRendererParallel,
  createCollisionSystem: mocks.createCollisionSystem,
}));

function loadedData(): LoadedWorldData {
  return { world: emptyWorldSnapshot(), bytes: 128, parseMs: 2.5, packBytes: new ArrayBuffer(128) };
}

function sceneWithAdd() {
  const add = vi.fn();
  return { add, scene: { add } as unknown as THREE.Scene };
}

describe("createWorldRuntime", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("composes resident world systems and centralizes disposal", async () => {
    const data = loadedData();
    mocks.loadWorldData.mockResolvedValue(data);
    const group = { name: "world" };
    const disposeRender = vi.fn();
    const disposeCollision = vi.fn();
    const render = { group, dispose: disposeRender };
    const collision = { dispose: disposeCollision };
    mocks.createWorldRendererParallel.mockResolvedValue(render);
    mocks.createCollisionSystem.mockReturnValue(collision);
    const { add, scene } = sceneWithAdd();
    const events: string[] = [];
    const infos: WorldRuntimeLoadInfo[] = [];

    const runtime = createWorldRuntime();
    const mounted = await runtime.mount({
      scene,
      environment: () => {
        events.push("environment");
        return { quality: "medium", season: "winter", timeOfDay: 22 };
      },
      waitForPresentedFrames: async (frames, capMs) => {
        events.push(`schedule:${frames}:${capMs}`);
      },
      onDataLoaded: (info) => {
        events.push("data");
        infos.push(info);
      },
    });

    expect(mounted?.world).toBe(data.world);
    expect(mounted?.render).toBe(render);
    expect(mounted?.collision).toBe(collision);
    expect(events).toEqual(["data", "environment", "schedule:3:800"]);
    expect(infos).toHaveLength(1);
    expect(infos[0]).toMatchObject({ parseMs: 2.5, bytes: 128, buildings: 0, landmarks: 0 });
    expect(infos[0]?.loadMs).toBeGreaterThanOrEqual(0);
    expect(mocks.createWorldRendererParallel).toHaveBeenCalledWith(data.world, {
      scene,
      shadows: true,
      quality: "medium",
      season: "winter",
      timeOfDay: 22,
      chunkSize: 128,
      measuredCanopyPilot: false,
    }, { packBytes: data.packBytes, mainThreadWorkReady: expect.any(Promise) });
    expect(mocks.createCollisionSystem.mock.calls[0]).toEqual([data.world]);
    expect(add).toHaveBeenCalledWith(group);

    runtime.dispose();
    runtime.dispose();
    expect(disposeRender).toHaveBeenCalledTimes(1);
    expect(disposeCollision).toHaveBeenCalledTimes(1);
  });

  it("does not report or schedule world data after disposal during fetch", async () => {
    let resolveData: (value: LoadedWorldData) => void = () => undefined;
    mocks.loadWorldData.mockReturnValue(new Promise<LoadedWorldData>((resolve) => {
      resolveData = resolve;
    }));
    const { scene } = sceneWithAdd();
    const onDataLoaded = vi.fn();
    const waitForPresentedFrames = vi.fn(async () => undefined);
    const runtime = createWorldRuntime();

    const pending = runtime.mount({
      scene,
      environment: () => ({ quality: "high", season: "summer", timeOfDay: 13 }),
      waitForPresentedFrames,
      onDataLoaded,
    });
    runtime.dispose();
    resolveData(loadedData());

    await expect(pending).resolves.toBeNull();
    expect(onDataLoaded).not.toHaveBeenCalled();
    expect(waitForPresentedFrames).not.toHaveBeenCalled();
    expect(mocks.createWorldRendererParallel).not.toHaveBeenCalled();
    expect(mocks.createCollisionSystem).not.toHaveBeenCalled();
  });

  it("does not construct world systems after disposal during scheduling", async () => {
    mocks.loadWorldData.mockResolvedValue(loadedData());
    const disposeRender = vi.fn();
    mocks.createWorldRendererParallel.mockResolvedValue({ group: { name: "world" }, dispose: disposeRender });
    let finishSchedule: () => void = () => undefined;
    const waitForPresentedFrames = vi.fn(() => new Promise<void>((resolve) => {
      finishSchedule = resolve;
    }));
    const { scene } = sceneWithAdd();
    const runtime = createWorldRuntime();

    const pending = runtime.mount({
      scene,
      environment: () => ({ quality: "high", season: "summer", timeOfDay: 13 }),
      waitForPresentedFrames,
    });
    await vi.waitFor(() => {
      expect(waitForPresentedFrames).toHaveBeenCalledWith(3, 800);
    });
    runtime.dispose();
    finishSchedule();

    await expect(pending).resolves.toBeNull();
    expect(mocks.createWorldRendererParallel).toHaveBeenCalledTimes(1);
    expect(mocks.createCollisionSystem).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(disposeRender).toHaveBeenCalledTimes(1));
  });
});
