import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REQUIRED_LANDMARK_IDS } from "../scripts/lib/landmarks";
import { validateWorldSnapshot } from "../scripts/lib/world-schema";
import type { WorldSnapshot } from "../src/types/world";

function productionWorld(): WorldSnapshot {
  return JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
}

const productionOptions = {
  requiredLandmarks: REQUIRED_LANDMARK_IDS,
  minBuildings: 1500,
  minTrees: 1000,
  requireMeasuredInnerTerrain: true,
  requireProductionD24Terrain: true,
  requireCirculationSemantics: true,
  requireCirculationSchema: true,
} as const;

describe("production world schema contract", () => {
  it("validates the shipped schema-v3 world and exact D24 measured-inner terrain contract", () => {
    expect(validateWorldSnapshot(productionWorld(), productionOptions)).toEqual([]);
  });

  it("detects D24 grid, acquisition provenance, and artifact freshness drift", () => {
    const world = productionWorld();
    world.terrain!.inner!.blendMeters = 20;
    world.terrain!.provenance!.inner!.acquisitionEnd = "2025-05-12";
    world.terrain!.provenance!.generatedAt = "2026-01-01T00:00:00.000Z";
    const errors = validateWorldSnapshot(world, productionOptions);
    expect(errors.some((error) => error.includes("1001×1001"))).toBe(true);
    expect(errors.some((error) => error.includes("acquisition or publication dates"))).toBe(true);
    expect(errors.some((error) => error.includes("generatedAt does not match"))).toBe(true);
  });
});
