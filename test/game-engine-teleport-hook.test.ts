import { afterEach, describe, expect, it, vi } from "vitest";
import { GameEngine } from "../src/game/core/GameEngine";

interface EngineInternals {
  controller: {
    teleport(x: number, z: number, yaw?: number, groundY?: number): void;
  } | null;
  installPerfHooks(): void;
}

interface PerfHookWindow {
  __UVA_PERF__?: {
    teleport(x: number, z: number, yaw?: number, groundY?: number): boolean;
  };
}

describe("GameEngine perf teleport grounding hook", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("passes explicit groundY through the engine and perf teleport paths", () => {
    const engine = new GameEngine({} as HTMLElement, vi.fn());
    const internals = engine as unknown as EngineInternals;
    const teleport = vi.fn();
    internals.controller = { teleport };

    engine.teleport(10, 20, 0.25, 7.5);
    expect(teleport).toHaveBeenNthCalledWith(1, 10, 20, 0.25, 7.5);

    vi.stubGlobal("window", {});
    internals.installPerfHooks();
    const perf = (window as unknown as PerfHookWindow).__UVA_PERF__;
    expect(perf).toBeDefined();
    expect(perf?.teleport(30, 40, -0.5, 2.5)).toBe(true);
    expect(teleport).toHaveBeenNthCalledWith(2, 30, 40, -0.5, 2.5);
  });

  it("keeps the legacy three-argument teleport path backward compatible", () => {
    const engine = new GameEngine({} as HTMLElement, vi.fn());
    const internals = engine as unknown as EngineInternals;
    const teleport = vi.fn();
    internals.controller = { teleport };

    engine.teleport(1, 2, 0.5);
    expect(teleport).toHaveBeenNthCalledWith(1, 1, 2, 0.5);

    vi.stubGlobal("window", {});
    internals.installPerfHooks();
    const perf = (window as unknown as PerfHookWindow).__UVA_PERF__;
    expect(perf?.teleport(3, 4)).toBe(true);
    expect(teleport).toHaveBeenNthCalledWith(2, 3, 4, undefined);
  });
});
