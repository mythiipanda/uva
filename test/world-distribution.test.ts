import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WorldSnapshot } from "../src/types/world";

function percentile(sorted: readonly number[], p: number): number {
  const index = Math.floor((sorted.length - 1) * p);
  return sorted[index] ?? 0;
}

describe("generated world height distribution", () => {
  it("is varied rather than a monoculture while remaining plausible for UVA and Charlottesville", () => {
    const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
    const heights = world.buildings.map((building) => building.height).sort((a, b) => a - b);
    expect(heights.length).toBeGreaterThan(4000);

    const p10 = percentile(heights, 0.1);
    const p50 = percentile(heights, 0.5);
    const p90 = percentile(heights, 0.9);
    const min = heights[0] ?? 0;
    const max = heights[heights.length - 1] ?? 0;
    const distinct = new Set(heights.map((height) => height.toFixed(1))).size;

    expect(p90 - p10).toBeGreaterThan(4);
    expect(distinct).toBeGreaterThan(60);
    expect(p10).toBeGreaterThanOrEqual(2);
    expect(p10).toBeLessThan(7);
    expect(p50).toBeGreaterThanOrEqual(5);
    expect(p50).toBeLessThan(9);
    expect(p90).toBeGreaterThan(9.5);
    expect(p90).toBeLessThan(14);
    expect(min).toBeGreaterThanOrEqual(1.8);
    expect(max).toBeLessThanOrEqual(45);
    expect(heights.filter((height) => height < 1.8 || height > 45)).toEqual([]);
    expect(heights.filter((height) => height > 30).length / heights.length).toBeLessThan(0.01);
  });
});
