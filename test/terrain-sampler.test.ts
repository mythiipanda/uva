import { describe, expect, it } from "vitest";
import { createCachedTerrainSampler } from "../src/game/world/terrain";
import { createBlendedInnerGrid, createTerrainSampler, measureTerrainPad } from "../src/game/world/terrain-sampler";
import { markQuantizedHeightStorage } from "../src/game/world/terrain-height-storage";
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

  it("blends an aligned inner grid smoothly into exact outer boundary nodes", () => {
    const outer = terrain(new Array(21 * 21).fill(0), 21, 21);
    outer.originX = -100;
    outer.originZ = -100;
    outer.inner = {
      cellSize: 5,
      originX: -50,
      originZ: -50,
      cols: 21,
      rows: 21,
      heights: new Array(21 * 21).fill(10),
      blendMeters: 20,
    };
    const sampler = createTerrainSampler(outer);

    expect(sampler.cellSizeAt(0, 0)).toBe(5);
    expect(sampler.cellSizeAt(-51, 0)).toBe(10);
    expect(sampler.sampleHeight(-50, 0)).toBe(0);
    expect(sampler.sampleHeight(0, -50)).toBe(0);
    expect(sampler.sampleHeight(-40, 0)).toBeCloseTo(5, 6);
    expect(sampler.sampleHeight(0, 0)).toBe(10);
    expect(sampler.sampleHeight(-50 - 1e-6, 0)).toBeCloseTo(sampler.sampleHeight(-50 + 1e-6, 0), 5);
  });

  it("keeps anti-diagonal triangle semantics inside the measured inner core", () => {
    const outer = terrain(new Array(21 * 21).fill(0), 21, 21);
    outer.originX = -100;
    outer.originZ = -100;
    const heights = new Array(21 * 21).fill(0);
    const setNode = (gx: number, gz: number, height: number): void => {
      heights[gz * 21 + gx] = height;
    };
    setNode(10, 10, 0);
    setNode(11, 10, 10);
    setNode(10, 11, 20);
    setNode(11, 11, 100);
    outer.inner = {
      cellSize: 5,
      originX: -50,
      originZ: -50,
      cols: 21,
      rows: 21,
      heights,
      blendMeters: 20,
    };
    const sampler = createTerrainSampler(outer);

    expect(sampler.sampleHeight(1.25, 1.25)).toBeCloseTo(7.5);
    expect(sampler.sampleHeight(3.75, 3.75)).toBeCloseTo(57.5);
  });

  it("matches an independent dense blend reference without materializing inner heights", () => {
    const outerHeights = new Array(31 * 31);
    for (let gz = 0; gz < 31; gz += 1) {
      for (let gx = 0; gx < 31; gx += 1) outerHeights[gz * 31 + gx] = Math.sin(gx * 0.31) * 4 + Math.cos(gz * 0.23) * 3;
    }
    const outer = terrain(outerHeights, 31, 31);
    outer.originX = -150;
    outer.originZ = -150;
    const innerHeights = new Array(41 * 41);
    for (let gz = 0; gz < 41; gz += 1) {
      for (let gx = 0; gx < 41; gx += 1) innerHeights[gz * 41 + gx] = 8 + Math.sin(gx * 0.17) * 2 + Math.cos(gz * 0.19) * 1.5;
    }
    outer.inner = {
      cellSize: 5,
      originX: -100,
      originZ: -100,
      cols: 41,
      rows: 41,
      heights: innerHeights,
      blendMeters: 35,
    };
    const blended = createBlendedInnerGrid(outer, outer.inner)!;
    expect("heights" in blended).toBe(false);
    const outerSampler = createTerrainSampler({
      cellSize: outer.cellSize,
      originX: outer.originX,
      originZ: outer.originZ,
      cols: outer.cols,
      rows: outer.rows,
      heights: outer.heights,
    });
    const minX = outer.inner.originX;
    const minZ = outer.inner.originZ;
    const maxX = minX + (outer.inner.cols - 1) * outer.inner.cellSize;
    const maxZ = minZ + (outer.inner.rows - 1) * outer.inner.cellSize;
    for (let gz = 0; gz < outer.inner.rows; gz += 1) {
      for (let gx = 0; gx < outer.inner.cols; gx += 1) {
        const x = minX + gx * outer.inner.cellSize;
        const z = minZ + gz * outer.inner.cellSize;
        const distanceInside = Math.min(x - minX, maxX - x, z - minZ, maxZ - z);
        const t = Math.min(Math.max(distanceInside / outer.inner.blendMeters, 0), 1);
        const weight = t * t * (3 - 2 * t);
        const innerHeight = innerHeights[gz * outer.inner.cols + gx]!;
        const outerHeight = outerSampler.sampleHeight(x, z);
        const expected = weight >= 1 ? innerHeight : weight <= 0 ? outerHeight : outerHeight + (innerHeight - outerHeight) * weight;
        expect(blended.heightAt(gx, gz)).toBeCloseTo(expected, 8);
      }
    }
  });

  it("preserves bitwise sampler behavior over quantized float32 storage", () => {
    const outerPlain: number[] = [];
    const innerPlain: number[] = [];
    for (let gz = 0; gz < 21; gz += 1) {
      for (let gx = 0; gx < 21; gx += 1) {
        outerPlain.push(((gx * 7 + gz * 11) % 23 - 11) / 10);
        innerPlain.push(((gx * 5 + gz * 3) % 41 - 20) / 100);
      }
    }
    const outerTyped = Float32Array.from(outerPlain);
    const innerTyped = Float32Array.from(innerPlain);
    markQuantizedHeightStorage(outerTyped, 10);
    markQuantizedHeightStorage(innerTyped, 100);
    const makeTerrain = (outerHeights: number[] | Float32Array, innerHeights: number[] | Float32Array): WorldTerrain => ({
      cellSize: 10,
      originX: -100,
      originZ: -100,
      cols: 21,
      rows: 21,
      heights: outerHeights,
      inner: {
        cellSize: 5,
        originX: -50,
        originZ: -50,
        cols: 21,
        rows: 21,
        heights: innerHeights,
        blendMeters: 20,
      },
    });
    const plainTerrain = makeTerrain(outerPlain, innerPlain);
    const typedTerrain = makeTerrain(outerTyped, innerTyped);
    const plainSampler = createTerrainSampler(plainTerrain);
    const typedSampler = createTerrainSampler(typedTerrain);

    for (let index = 0; index < 240; index += 1) {
      const x = -100 + ((index * 37) % 200) + 0.375;
      const z = -100 + ((index * 53) % 200) + 0.625;
      expect(typedSampler.sampleHeight(x, z)).toBe(plainSampler.sampleHeight(x, z));
    }
    for (const [x, z] of [[-50, 0], [0, -50], [50, 0], [0, 50], [-50 - 1e-6, 0], [-50 + 1e-6, 0], [0, 0]] as const) {
      expect(typedSampler.sampleHeight(x, z)).toBe(plainSampler.sampleHeight(x, z));
    }

    const plainBlend = createBlendedInnerGrid(plainTerrain, plainTerrain.inner)!;
    const typedBlend = createBlendedInnerGrid(typedTerrain, typedTerrain.inner)!;
    for (let gz = 0; gz < 21; gz += 1) {
      for (let gx = 0; gx < 21; gx += 1) expect(typedBlend.heightAt(gx, gz)).toBe(plainBlend.heightAt(gx, gz));
    }
  });


  it("cached lattice-node sampling is bit-exact across inner cores, blend edges, and outer terrain", () => {
    const outerHeights = new Array(31 * 31);
    for (let gz = 0; gz < 31; gz += 1) {
      for (let gx = 0; gx < 31; gx += 1) outerHeights[gz * 31 + gx] = Math.sin(gx * 0.37 + gz * 0.11) * 3 + Math.cos(gz * 0.29) * 2;
    }
    const outer = terrain(outerHeights, 31, 31);
    outer.originX = -150;
    outer.originZ = -150;
    const innerHeights = new Array(61 * 61);
    for (let gz = 0; gz < 61; gz += 1) {
      for (let gx = 0; gx < 61; gx += 1) innerHeights[gz * 61 + gx] = 5 + Math.sin(gx * 0.19) * 2 + Math.cos(gz * 0.23) * 1.25;
    }
    outer.inner = {
      cellSize: 2,
      originX: -60,
      originZ: -60,
      cols: 61,
      rows: 61,
      heights: innerHeights,
      blendMeters: 18,
    };
    const authoritative = createTerrainSampler(outer);
    const cached = createCachedTerrainSampler(createTerrainSampler(outer));
    const probes: Array<[number, number]> = [];
    for (let i = 0; i < 97; i += 1) {
      probes.push([-60 + i * 1.25, -60 + ((i * 37) % 121)]);
      probes.push([-150 + ((i * 41) % 300), -150 + ((i * 67) % 300)]);
    }
    for (const edge of [-60, -42, 60] as const) {
      for (let i = 0; i <= 24; i += 1) {
        probes.push([edge + i * 0.013, -55 + i * 4.5]);
        probes.push([-55 + i * 4.5, edge - i * 0.011]);
      }
    }
    for (const [x, z] of probes) expect(cached.sampleHeight(x, z)).toBe(authoritative.sampleHeight(x, z));
    expect(createCachedTerrainSampler(cached)).toBe(cached);
  });

  it("falls back to the outer grid when inner lattice alignment is invalid", () => {
    const outer = terrain(new Array(21 * 21).fill(0), 21, 21);
    outer.originX = -100;
    outer.originZ = -100;
    outer.inner = {
      cellSize: 5,
      originX: -48,
      originZ: -50,
      cols: 21,
      rows: 21,
      heights: new Array(21 * 21).fill(10),
      blendMeters: 20,
    };
    const sampler = createTerrainSampler(outer);
    expect(sampler.cellSizeAt(0, 0)).toBe(10);
    expect(sampler.sampleHeight(0, 0)).toBe(0);
  });
});
