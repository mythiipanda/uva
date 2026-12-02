import { readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createWorldRenderer } from "../src/game/world";
import { decodeWorldPack } from "../src/game/world/pack";

describe("ordinary facade architecture budgets", () => {
  it("keeps packed v3 architecture metadata compact", () => {
    const bytes = statSync("public/data/world.bin").size;
    const world = decodeWorldPack(readFileSync("public/data/world.bin"));
    expect(bytes).toBeLessThanOrEqual(700_000);
    expect(world.buildings).toHaveLength(4_987);
    expect(world.buildings.every((building) => building.architecture !== undefined)).toBe(true);
  });

  it("keeps merged facade geometry below the pre-grammar triangle budget", () => {
    const world = decodeWorldPack(readFileSync("public/data/world.bin"));
    const renderer = createWorldRenderer(world);
    expect(renderer.stats.triangles).toBeLessThan(850_000);
    renderer.dispose();
  }, 15_000);
});
