import { describe, expect, it } from "vitest";
import {
  bootLoadingSteps,
  enterButtonLabel,
  entryWorldNotice,
  formatByteCount,
  hudWorldNotice,
  worldLoadingCopy,
} from "../src/ui/boot";
import type { WorldLoadingState } from "../src/types/game";

describe("honest world loading copy", () => {
  it("marks only the measured phase active", () => {
    expect(bootLoadingSteps("fetching").map((step) => step.state)).toEqual(["active", "pending", "pending", "pending"]);
    expect(bootLoadingSteps("parsing").map((step) => step.state)).toEqual(["complete", "active", "pending", "pending"]);
    expect(bootLoadingSteps("data-ready").map((step) => step.state)).toEqual(["complete", "complete", "pending", "pending"]);
    expect(bootLoadingSteps("building").map((step) => step.state)).toEqual(["complete", "complete", "active", "pending"]);
    expect(bootLoadingSteps("ready").map((step) => step.state)).toEqual(["complete", "complete", "complete", "complete"]);
  });

  it("uses exact decoded-byte facts and never invents a percentage", () => {
    const state: WorldLoadingState = { phase: "fetching", bytesReceived: 1_250_000 };
    const copy = worldLoadingCopy(state);
    expect(copy.label).toBe("Fetching Grounds data");
    expect(copy.detail).toBe("1,250,000 bytes received");
    expect(copy.detail).not.toContain("%");
    expect(formatByteCount(1)).toBe("1 byte");
  });

  it("keeps parse timing and world counts factual when they are known", () => {
    const copy = worldLoadingCopy({
      phase: "ready",
      bytesReceived: 1_250_000,
      parseMs: 12.4,
      buildings: 134,
      landmarks: 42,
    });
    expect(copy.label).toBe("The Grounds are ready");
    expect(copy.detail).toBe("1,250,000 bytes of world data · parsed in 12 ms · 134 buildings · 42 landmarks");
  });

  it("labels degraded entry honestly and persistently", () => {
    const loading: WorldLoadingState = { phase: "building", bytesReceived: 1_250_000 };
    expect(enterButtonLabel(loading)).toBe("Enter the Grounds when ready");
    expect(entryWorldNotice(loading)).toBe(
      "The world is still loading. Entry unlocks when the complete world and collision are ready.",
    );
    expect(hudWorldNotice(loading)).toBe("World loading — navigation may not be ready");

    const failed: WorldLoadingState = { phase: "error", errorSource: "data", errorMessage: "missing" };
    expect(enterButtonLabel(failed)).toBe("Enter the Grounds without the world");
    expect(entryWorldNotice(failed)).toBe(
      "World loading failed. Entry is degraded and navigation may be unavailable.",
    );
    expect(hudWorldNotice(failed)).toBe("World unavailable — navigation limited");
  });

  it("distinguishes runtime preparation failure from data failure", () => {
    expect(worldLoadingCopy({ phase: "error", errorSource: "data" }).label).toBe("The Grounds would not load");
    expect(worldLoadingCopy({ phase: "error", errorSource: "runtime" }).label).toBe(
      "The world could not be prepared",
    );
  });
});
