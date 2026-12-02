import { describe, expect, it } from "vitest";
import { createTerrainSampler, measureTerrainPad } from "../src/game/world/terrain-sampler";
import type { WorldTerrain } from "../src/types/world";

function terrain(heights: number[], cols = 2, rows = 2): WorldTerrain {
  return { cellSize: 10, originX: 0, originZ: 0, cols, rows, heights };
}

describe("triangulated terrain sampler", () => {
  it("returns exact node heights and interpolates along grid edges", () => {
    const sampler = createTerrainSampler(terrain([0, 10, 20, 30]));
    expect(sampler.sampleHeight(0, 0)).toBe(0);
    expect(sampler.sampleHeight(10, 0)).toBe(10);
    expect(sampler.sampleHeight(0, 10)).toBe(20);
    expect(sampler.sampleHeight(5, 0)).toBe(5);
    expect(sampler.sampleHeight(0, 5)).toBe(10);
  });

  it("uses the rendered anti-diagonal triangles rather than a bilinear patch", () => {
    const sampler = createTerrainSampler(terrain([0, 10, 20, 100]));
    // First triangle: (0,0), (0,1), (1,0).
    expect(sampler.sampleHeight(2.5, 2.5)).toBeCloseTo(7.5);
    // Second triangle: (1,0), (0,1), (1,1). Independent bilinear interpolation
    // would return 32.5 at both probes and disagree with the rendered mesh.
    expect(sampler.sampleHeight(7.5, 7.5)).toBeCloseTo(57.5);
  });

  it("is continuous across the shared diagonal and cell boundaries", () => {
    const sampler = createTerrainSampler(terrain([0, 10, 20, 100]));
    const eps = 1e-6;
    expect(sampler.sampleHeight(5 - eps, 5 + eps)).toBeCloseTo(sampler.sampleHeight(5 + eps, 5 - eps), 5);
    expect(sampler.sampleHeight(10 - eps, 4)).toBeCloseTo(sampler.sampleHeight(10 + eps, 4), 4);
  });

  it("clamps gracefully outside coverage", () => {
    const sampler = createTerrainSampler(terrain([0, 10, 20, 30]));
    expect(sampler.sampleHeight(-100, 0)).toBe(0);
    expect(sampler.sampleHeight(100, 0)).toBe(10);
    expect(sampler.sampleHeight(0, -100)).toBe(0);
    expect(sampler.sampleHeight(0, 100)).toBe(20);
    expect(sampler.sampleHeight(100, 100)).toBe(30);
  });

  it("remains flat and compatible when a v1 world has no terrain", () => {
    const sampler = createTerrainSampler(undefined);
    expect(sampler.hasTerrain).toBe(false);
    expect(sampler.sampleHeight(123, -456)).toBe(0);
  });

  it("derives deterministic median pads and sufficient skirt depth", () => {
    const sampler = createTerrainSampler(terrain([0, 10, 20, 100]));
    const pad = measureTerrainPad(sampler, [[0, 0], [10, 0], [10, 10], [0, 10]]);
    expect(pad.base).toBeGreaterThanOrEqual(pad.min);
    expect(pad.base).toBeLessThanOrEqual(pad.max);
    expect(pad.skirtDepth).toBeGreaterThanOrEqual(1.6);
    expect(pad.base - pad.skirtDepth).toBeLessThanOrEqual(pad.min);
  });
});
