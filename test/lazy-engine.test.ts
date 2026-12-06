import { afterEach, describe, expect, it, vi } from "vitest";
import type { GameEvent, GameSnapshot } from "../src/types/game";

interface FakeEngine {
  container: unknown;
  emit: (event: GameEvent) => void;
  options: unknown;
  commands: unknown[];
  started: number;
  disposed: number;
}

const instances = vi.hoisted(() => ({ list: [] as FakeEngine[] }));

vi.mock("@/game/core/GameEngine", () => ({
  GameEngine: class {
    commands: unknown[] = [];
    started = 0;
    disposed = 0;
    constructor(
      public container: unknown,
      public emit: (event: GameEvent) => void,
      public options: unknown,
    ) {
      instances.list.push(this as FakeEngine);
    }
    start() {
      this.started += 1;
    }
    dispose() {
      this.disposed += 1;
    }
    snapshot(): GameSnapshot {
      return {
        mode: "menu",
        movementMode: "grounded",
        player: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, movementMode: "grounded", animation: "idle" },
        settings: {
          qualityPreference: "auto",
          season: "autumn",
          timeOfDay: "day",
          sound: true,
          reducedMotion: false,
          firstPerson: false,
        },
        progress: {
          discoveredLandmarks: [],          betaBridgePaintIndex: 0,
        },
        onlineCount: 0,
        networkStatus: "offline",
      };
    }
    dispatch(command: unknown) {
      this.commands.push(command);
    }
  },
}));

import { defaultEngineFactory } from "../src/lib/interface";

const container = {} as HTMLElement;
const emit = () => undefined;

function nextEngine(): { before: number } {
  return { before: instances.list.length };
}

async function waitForEngine(marker: { before: number }): Promise<FakeEngine> {
  await vi.waitFor(() => {
    expect(instances.list.length).toBeGreaterThan(marker.before);
  });
  return instances.list[instances.list.length - 1]!;
}

describe("defaultEngineFactory lazy engine mount", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("serves a placeholder snapshot while the engine chunk loads", () => {
    const runtime = defaultEngineFactory(container, emit);
    const snapshot = runtime.snapshot();
    expect(snapshot.mode).toBe("menu");
    expect(snapshot.networkStatus).toBe("offline");
    expect(snapshot.onlineCount).toBe(0);
    expect(snapshot.progress.discoveredLandmarks).toEqual([]);
    runtime.dispose();
  });

  it("queues commands sent before the engine mounts and replays them in order", async () => {
    const marker = nextEngine();
    const runtime = defaultEngineFactory(container, emit);
    runtime.dispatch?.({ type: "apply-settings", settings: { sound: false } });
    runtime.dispatch?.({ type: "enter-grounds" });
    const engine = await waitForEngine(marker);
    expect(engine.commands).toEqual([
      { type: "apply-settings", settings: { sound: false } },
      { type: "enter-grounds" },
    ]);
    runtime.dispose();
  });

  it("starts the engine once both start() and the module load have completed", async () => {
    const marker = nextEngine();
    const runtime = defaultEngineFactory(container, emit);
    runtime.start();
    const engine = await waitForEngine(marker);
    await vi.waitFor(() => {
      expect(engine.started).toBe(1);
    });
    runtime.dispatch?.({ type: "resume" });
    expect(engine.commands).toEqual([{ type: "resume" }]);
    runtime.dispose();
    expect(engine.disposed).toBe(1);
  });

  it("never mounts an engine that is disposed before the chunk resolves", async () => {
    const marker = nextEngine();
    const runtime = defaultEngineFactory(container, emit);
    runtime.start();
    runtime.dispose();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(instances.list.length).toBe(marker.before);
  });

  it("passes the explicit proof avatar query parameter into the mounted engine", async () => {
    vi.stubGlobal("window", { location: { search: "?uvaProofHideLocalAvatar=1" } });
    const marker = nextEngine();
    const runtime = defaultEngineFactory(container, emit);
    const engine = await waitForEngine(marker);
    expect(engine.options).toEqual({ virtualJoystick: false, proofHideLocalAvatar: true });
    runtime.dispose();
  });

  it("leaves proof avatar hiding absent in normal mode", async () => {
    vi.stubGlobal("window", { location: { search: "" } });
    const marker = nextEngine();
    const runtime = defaultEngineFactory(container, emit);
    const engine = await waitForEngine(marker);
    expect(engine.options).toEqual({ virtualJoystick: false });
    runtime.dispose();
  });
});
