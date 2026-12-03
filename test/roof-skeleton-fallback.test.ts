import { describe, expect, it, vi } from "vitest";
import type { WorldBuilding } from "../src/types/world";
import { ChunkBuilder } from "../src/game/world/chunks";
import { pushBuilding } from "../src/game/world/buildings";
import type { BuildingRoofOutcome } from "../src/game/world/roof-skeleton";

vi.mock("straight-skeleton", () => ({
  SkeletonBuilder: {
    BuildFromGeoJSON: () => {
      throw new Error("forced degenerate skeleton");
    },
  },
}));

describe("straight-skeleton legacy fallback", () => {
  it("falls back to the legacy roof exactly once when skeleton construction fails", () => {
    const input: WorldBuilding = {
      id: "roof-test-forced-fallback",
      footprint: [[0, 0], [12, 0], [12, 5], [5, 5], [5, 10], [0, 10]],
      height: 7,
      kind: "residential",
      roof: "gabled",
      material: "brick",
    };
    const outcomes: BuildingRoofOutcome[] = [];
    const chunks = new ChunkBuilder();
    pushBuilding(chunks, input, undefined, undefined, (outcome) => outcomes.push(outcome));

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]!.method).toBe("legacy-fallback");
    expect(outcomes[0]!.skeletonAttempts).toBeGreaterThanOrEqual(1);
    expect(outcomes[0]!.triangles).toBeGreaterThan(0);
    expect(chunks.sinkFor(6, 5, "solid").triangleCount).toBeGreaterThan(0);
  });
});
