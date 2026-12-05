import { describe, expect, it, vi } from "vitest";
import { GameEngine } from "../src/game/core/GameEngine";

const runtimeMocks = vi.hoisted(() => ({
  mounts: [] as Array<ReturnType<typeof vi.fn>>,
}));

vi.mock("@/game/world/runtime", () => ({
  createWorldRuntime: vi.fn(() => {
    const mount = vi.fn(async () => null);
    runtimeMocks.mounts.push(mount);
    return { mount, dispose: vi.fn() };
  }),
}));

interface EngineInternals {
  scene: object | null;
  systems: object | null;
  worldLoadFailed: boolean;
  worldLoadInFlight: boolean;
}

function engineInternals(engine: GameEngine): EngineInternals {
  return engine as unknown as EngineInternals;
}

describe("GameEngine world retry command", () => {
  it("starts a new runtime mount after a failed world load", async () => {
    runtimeMocks.mounts.length = 0;
    const engine = new GameEngine({} as HTMLElement, () => undefined);
    const internals = engineInternals(engine);
    internals.scene = {};
    internals.worldLoadFailed = true;

    engine.dispatch({ type: "retry-world" });

    await vi.waitFor(() => {
      expect(runtimeMocks.mounts).toHaveLength(1);
    });
    expect(runtimeMocks.mounts[0]).toHaveBeenCalledOnce();
  });

  it("does not duplicate a load when the world is healthy or already loading", () => {
    runtimeMocks.mounts.length = 0;
    const engine = new GameEngine({} as HTMLElement, () => undefined);
    const internals = engineInternals(engine);
    internals.scene = {};
    internals.worldLoadFailed = false;

    engine.dispatch({ type: "retry-world" });
    expect(runtimeMocks.mounts).toHaveLength(0);

    internals.worldLoadFailed = true;
    internals.systems = {};
    engine.dispatch({ type: "retry-world" });
    expect(runtimeMocks.mounts).toHaveLength(0);
  });
});
