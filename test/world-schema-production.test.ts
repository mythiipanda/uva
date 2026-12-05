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



  it("pins the bounded central ground-object slice and Beta Bridge negative control", () => {
    const world = productionWorld();
    const counts = new Map<string, number>();
    for (const point of world.points) counts.set(point.kind, (counts.get(point.kind) ?? 0) + 1);
    expect(counts.get("bicycle-rack")).toBe(13);
    expect(counts.get("bollard")).toBe(8);
    expect(counts.get("waste-bin")).toBe(2);
    expect(counts.get("drinking-water")).toBe(2);
    expect(counts.get("bench")).toBe(134);

    for (const [id, kind, positionEvidence] of [
      ["n3455073552", "bicycle-rack", "measured"],
      ["n3455078047", "bicycle-rack", "measured"],
      ["n9038847203", "bicycle-rack", "measured"],
      ["w1383744615", "bicycle-rack", "derived"],
      ["n3455064363", "bollard", "measured"],
      ["n3455073470", "drinking-water", "measured"],
      ["n3169796688", "waste-bin", "measured"],
    ] as const) {
      const point = world.points.find((candidate) => candidate.id === id);
      expect(point?.kind).toBe(kind);
      expect(point?.tags?.["evidence:position"]).toBe(positionEvidence);
    }

    const betaBridgeObjects = world.points.filter((point) =>
      ["bench", "bicycle-rack", "bollard", "waste-bin", "drinking-water"].includes(point.kind) &&
      Math.hypot(point.position[0] - 128, point.position[1] + 437) <= 40
    );
    expect(betaBridgeObjects).toEqual([]);
    expect(world.points.filter((point) => point.kind === "bench" && !point.tags?.["evidence:position"])).toEqual([]);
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
