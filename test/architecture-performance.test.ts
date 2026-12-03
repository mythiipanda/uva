import { readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createWorldRenderer } from "../src/game/world";
import { decodeWorldPack } from "../src/game/world/pack";
import { encodeWorldPack } from "../scripts/lib/world-pack";

describe("ordinary facade architecture budgets", () => {
  it("keeps packed v5 architecture metadata compact within the measured-terrain artifact", () => {
    const bytes = statSync("public/data/world.bin").size;
    const world = decodeWorldPack(readFileSync("public/data/world.bin"));
    const plainWorld = JSON.parse(readFileSync("public/data/world.json", "utf8")) as ReturnType<typeof decodeWorldPack>;
    const withoutArchitecture = {
      ...plainWorld,
      buildings: plainWorld.buildings.map((building) => {
        const copy = { ...building };
        delete copy.architecture;
        return copy;
      }),
    };
    const architectureBytes = encodeWorldPack(plainWorld).byteLength - encodeWorldPack(withoutArchitecture).byteLength;

    expect(bytes).toBeLessThanOrEqual(1_750_000);
    expect(architectureBytes).toBeLessThanOrEqual(26_000);
    expect(world.buildings).toHaveLength(5_002);
    expect(world.buildings.every((building) => building.architecture !== undefined)).toBe(true);
  });

  it("keeps merged facade geometry below the fallback geometry cost despite measured terrain", () => {
    const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as ReturnType<typeof decodeWorldPack>;
    const withoutArchitecture = {
      ...world,
      buildings: world.buildings.map((building) => {
        const copy = { ...building };
        delete copy.architecture;
        return copy;
      }),
    };
    const renderer = createWorldRenderer(world);
    const fallbackRenderer = createWorldRenderer(withoutArchitecture);
    expect(renderer.stats.triangles).toBeLessThan(1_000_000);
    expect(renderer.stats.triangles).toBeLessThan(fallbackRenderer.stats.triangles);
    renderer.dispose();
    fallbackRenderer.dispose();
  }, 30_000);
});
