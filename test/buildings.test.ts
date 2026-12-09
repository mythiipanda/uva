import { describe, expect, it } from "vitest";
import type { WorldBuilding } from "../src/types/world";
import { ChunkBuilder } from "../src/game/world/chunks";
import { outsetRing } from "../src/game/world/geo";
import { pitchedRoofEaveOverhang, pushBuilding } from "../src/game/world/buildings";
import { encodeFacadeShaderColorR, encodeFacadeShaderMeta, resolveFacade } from "../src/game/world/architecture/profiles";

function building(overrides: Partial<WorldBuilding>): WorldBuilding {
  return {
    id: "eave-test-building",
    footprint: [[0, 0], [16, 0], [16, 10], [0, 10]],
    height: 7,
    kind: "residential",
    roof: "gabled",
    material: "brick",
    ...overrides,
  };
}

function architecture(confidence: NonNullable<WorldBuilding["architecture"]>["confidence"]): NonNullable<WorldBuilding["architecture"]> {
  return {
    typology: "small-house",
    opening: "punched",
    groundFloor: "punched",
    trim: "painted-white",
    roofline: "eave",
    entrance: "recessed",
    confidence,
    sourceFlags: 0,
    featureFlags: 0,
  };
}

describe("ordinary building roof massing", () => {
  it("offsets simple rings outward by the requested edge distance with bounded miters", () => {
    const ring: [number, number][] = [[0, 0], [16, 0], [16, 10], [0, 10]];
    const offset = outsetRing(ring, 0.25);

    expect(offset).toHaveLength(ring.length);
    expect(offset[0]![0]).toBeCloseTo(-0.25, 5);
    expect(offset[0]![1]).toBeCloseTo(-0.25, 5);
    expect(offset[1]![0]).toBeCloseTo(16.25, 5);
    expect(offset[1]![1]).toBeCloseTo(-0.25, 5);
    expect(offset[2]![0]).toBeCloseTo(16.25, 5);
    expect(offset[2]![1]).toBeCloseTo(10.25, 5);
    expect(outsetRing(ring, 0)).toEqual(ring);
    const inset = outsetRing(ring, -0.25);
    expect(inset[0]![0]).toBeCloseTo(0.25, 5);
    expect(inset[0]![1]).toBeCloseTo(0.25, 5);
    expect(inset[2]![0]).toBeCloseTo(15.75, 5);
    expect(inset[2]![1]).toBeCloseTo(9.75, 5);

    const concave: [number, number][] = [[0, 0], [8, 0], [8, 2], [2, 2], [2, 4], [0, 4]];
    const concaveOffset = outsetRing(concave, 0.2);
    expect(concaveOffset).toHaveLength(concave.length);
    for (let i = 0; i < concave.length; i += 1) {
      expect(Number.isFinite(concaveOffset[i]![0])).toBe(true);
      expect(Number.isFinite(concaveOffset[i]![1])).toBe(true);
      expect(Math.hypot(concaveOffset[i]![0] - concave[i]![0], concaveOffset[i]![1] - concave[i]![1])).toBeLessThanOrEqual(0.34);
    }
  });

  it("scales pitched eave projection by facade dimensions and evidence confidence", () => {
    const explicit = building({ architecture: architecture("explicit") });
    const inferred = building({ architecture: architecture("inferred") });
    const fallback = building({ architecture: architecture("fallback") });
    const flat = building({ roof: "flat", architecture: architecture("explicit") });

    const high = pitchedRoofEaveOverhang(explicit, 5);
    expect(high).toBeCloseTo(0.275, 5);
    expect(pitchedRoofEaveOverhang(inferred, 5)).toBeLessThan(high);
    expect(pitchedRoofEaveOverhang(fallback, 5)).toBeLessThan(pitchedRoofEaveOverhang(inferred, 5));
    expect(pitchedRoofEaveOverhang(flat, 5)).toBe(0);
    expect(pitchedRoofEaveOverhang(explicit, 2)).toBe(0);
    expect(pitchedRoofEaveOverhang(explicit, 20)).toBeLessThanOrEqual(0.36);
    expect(pitchedRoofEaveOverhang(explicit, 5, 0.5)).toBeCloseTo(0.15, 5);
  });

  it("extends gabled roof planes beyond the wall shell with a seated eave edge", () => {
    const input = building({ architecture: architecture("explicit") });
    const chunks = new ChunkBuilder();
    pushBuilding(chunks, input);
    const solid = chunks.sinkFor(8, 5, "solid");
    const overhang = pitchedRoofEaveOverhang(input, 5);
    const eaveXs: number[] = [];
    const eaveZs: number[] = [];
    let droppedOuterEave = false;
    for (let i = 0; i < solid.positions.length; i += 3) {
      const x = solid.positions[i]!;
      const y = solid.positions[i + 1]!;
      const z = solid.positions[i + 2]!;
      if (y > 6.8 && y < 7.05) {
        eaveXs.push(x);
        eaveZs.push(z);
      }
      if (x < -overhang + 0.025 && z < -overhang + 0.025 && y < 6.95) droppedOuterEave = true;
    }

    expect(overhang).toBeGreaterThan(0.25);
    expect(Math.min(...eaveXs)).toBeLessThan(-overhang + 0.025);
    expect(Math.min(...eaveZs)).toBeLessThan(-overhang + 0.025);
    expect(Math.max(...eaveXs)).toBeGreaterThan(16 + overhang - 0.025);
    expect(Math.max(...eaveZs)).toBeGreaterThan(10 + overhang - 0.025);
    expect(droppedOuterEave).toBe(true);

    const flatInput = building({ id: "flat-eave-control", roof: "flat", architecture: architecture("explicit") });
    const flatChunks = new ChunkBuilder();
    pushBuilding(flatChunks, flatInput);
    const flatSolid = flatChunks.sinkFor(8, 5, "solid");
    const flatEaveXs: number[] = [];
    for (let i = 0; i < flatSolid.positions.length; i += 3) {
      const y = flatSolid.positions[i + 1]!;
      if (y > 6.95 && y < 7.05) flatEaveXs.push(flatSolid.positions[i]!);
    }
    expect(Math.min(...flatEaveXs)).toBeGreaterThan(-0.25);
  });

  it("packs ordinary wall shells and opening ownership into facade-local shader data", () => {
    const input = building({ architecture: architecture("explicit") });
    const facade = resolveFacade(input);
    const meta = encodeFacadeShaderMeta(facade, input.material, input.height, 2);
    expect(meta).toBeLessThan(2 ** 24);
    expect(encodeFacadeShaderColorR(meta)).toBeLessThan(-1);
    const maximumMeta = encodeFacadeShaderMeta(
      { ...facade, opening: "punched-large", roofline: "none", confidence: "fallback", floorPitch: 4.4, bayPitch: 2.9, windowWidth: 0.98, windowHeight: 1.72 },
      "unknown",
      31.5,
      1,
    );
    expect(maximumMeta).toBeLessThan(2 ** 24);
    expect(Math.fround(encodeFacadeShaderColorR(maximumMeta))).toBe(encodeFacadeShaderColorR(maximumMeta));

    let remaining = meta;
    const field = (radix: number) => {
      const value = remaining % radix;
      remaining = (remaining - value) / radix;
      return value;
    };
    expect(field(8)).toBe(1);
    expect(field(8)).toBe(0);
    expect(field(4)).toBe(0);
    expect(field(8)).toBe(2);
    expect(field(64)).toBe(14);
    expect(field(64)).toBe(5);
    expect(field(2)).toBe(1);
    expect(remaining).toBe(0);

    const chunks = new ChunkBuilder();
    pushBuilding(chunks, input);
    const solid = chunks.sinkFor(8, 5, "solid");
    const encodedUs: number[] = [];
    const encodedVs: number[] = [];
    const encodedMeta = new Set<number>();
    for (let vertex = 0; vertex < solid.positions.length / 3; vertex += 1) {
      const offset = vertex * 3;
      const r = solid.colors[offset]!;
      if (r < -0.5) {
        encodedMeta.add(r);
        encodedUs.push(solid.colors[offset + 1]!);
        encodedVs.push(solid.colors[offset + 2]!);
      }
    }

    expect(encodedUs.length).toBeGreaterThan(24);
    expect(encodedUs.length % 3).toBe(0);
    expect(encodedMeta.size).toBe(1);
    expect(Math.min(...encodedUs)).toBeCloseTo(-6.6, 5);
    expect(Math.max(...encodedUs)).toBeCloseTo(9.4, 5);
    const normalModeVs = encodedVs.filter((value) => value < 512);
    const decodeBandedFacadeY = (value: number) => value + Math.floor((48 - value) / 64) * 64;
    const normalModeYs = normalModeVs.map(decodeBandedFacadeY);
    expect(Math.min(...normalModeYs)).toBeCloseTo(-1.6, 5);
    expect(Math.max(...normalModeYs)).toBeCloseTo(input.height, 5);
    expect(Math.min(...normalModeVs)).toBeLessThan(-1.6);
    expect(encodedVs.some((value) => value >= 1024)).toBe(true);
  });

});
