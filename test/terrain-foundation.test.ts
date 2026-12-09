import { describe, expect, it } from "vitest";
import type { WorldBuilding, WorldTerrain } from "../src/types/world";
import { ChunkBuilder } from "../src/game/world/chunks";
import { pushBuilding } from "../src/game/world/buildings";
import {
  densifyTerrainContactEdge,
  foundationColorForMaterial,
  pushTerrainConformingFoundation,
} from "../src/game/world/foundation";
import { createSink } from "../src/game/render/merge";
import { createTerrainSampler, measureTerrainPad } from "../src/game/world/terrain-sampler";
import { BRICK_DARK, CONCRETE, STONE } from "../src/game/materials/palette";

function terrain(heights: number[], cols: number, rows: number, cellSize = 1): WorldTerrain {
  return { cellSize, originX: 0, originZ: 0, cols, rows, heights };
}

function flatTerrain(): WorldTerrain {
  return terrain(new Array(21 * 21).fill(0), 21, 21);
}

function nonlinearTerrain(): WorldTerrain {
  const cols = 21;
  const rows = 21;
  const heights = new Array(cols * rows).fill(0);
  for (let gz = 0; gz < rows; gz += 1) {
    for (let gx = 0; gx < cols; gx += 1) {
      heights[gz * cols + gx] = Math.sin(gx * 0.9) * 0.34 + Math.cos((gx + gz) * 0.43) * 0.18;
    }
  }
  return terrain(heights, cols, rows);
}

describe("terrain-conforming ordinary building foundation", () => {
  it("uses restrained material-appropriate foundation colors", () => {
    expect(foundationColorForMaterial("brick")).toBe(BRICK_DARK);
    expect(foundationColorForMaterial("white")).toBe(STONE);
    expect(foundationColorForMaterial("concrete")).toBe(CONCRETE);
    expect(foundationColorForMaterial("glass")).toBe(CONCRETE);
  });

  it("keeps flat planar contact edges compact while producing a continuous plinth", () => {
    const sampler = createTerrainSampler(flatTerrain());
    const ring: [number, number][] = [[4, 4], [14, 4], [14, 14], [4, 14]];
    const pad = measureTerrainPad(sampler, ring);
    const sink = createSink();
    const stats = pushTerrainConformingFoundation(sink, ring, sampler, pad, CONCRETE);

    expect(stats.segments).toBe(4);
    expect(stats.triangles).toBe(8);
    expect(sink.triangleCount).toBe(8);
    expect(stats.perimeterMeters).toBeGreaterThan(40);
    expect(stats.perimeterMeters).toBeLessThan(40.2);
    expect(stats.exposedLengthMeters).toBeCloseTo(stats.perimeterMeters, 5);
    expect(stats.buriedLengthMeters).toBe(0);

    const ys: number[] = [];
    for (let i = 1; i < sink.positions.length; i += 3) ys.push(sink.positions[i]!);
    expect(Math.min(...ys)).toBeCloseTo(-0.32, 5);
    expect(Math.max(...ys)).toBeCloseTo(0.46, 5);
  });


  it("preserves a generic opening-plan aperture while keeping the rest of the plinth continuous", () => {
    const sampler = createTerrainSampler(flatTerrain());
    const ring: [number, number][] = [[4, 4], [14, 4], [14, 14], [4, 14]];
    const pad = measureTerrainPad(sampler, ring);
    const baselineSink = createSink();
    const baseline = pushTerrainConformingFoundation(baselineSink, ring, sampler, pad, CONCRETE);
    const sink = createSink();
    const stats = pushTerrainConformingFoundation(sink, ring, sampler, pad, CONCRETE, {
      openingOwnership: [{ edgeIndex: 0, alongMeters: 0, widthMeters: 2, y0Meters: 0, y1Meters: 2 }],
    });

    expect(stats.perimeterMeters).toBeCloseTo(baseline.perimeterMeters - 2, 5);
    expect(stats.segments).toBe(baseline.segments + 1);
    expect(stats.triangles).toBe(baseline.triangles + 2);
    expect(sink.triangleCount).toBe(stats.triangles);
  });

  it("leaves plinth geometry identical for opening rectangles outside the plinth band", () => {
    const sampler = createTerrainSampler(flatTerrain());
    const ring: [number, number][] = [[4, 4], [14, 4], [14, 14], [4, 14]];
    const pad = measureTerrainPad(sampler, ring);
    const baselineSink = createSink();
    const baseline = pushTerrainConformingFoundation(baselineSink, ring, sampler, pad, CONCRETE);
    const sink = createSink();
    const stats = pushTerrainConformingFoundation(sink, ring, sampler, pad, CONCRETE, {
      openingOwnership: [{ edgeIndex: 0, alongMeters: 0, widthMeters: 2, y0Meters: 0.46, y1Meters: 2 }],
    });

    expect(stats).toEqual(baseline);
    expect(sink.positions).toEqual(baselineSink.positions);
  });

  it("adaptively subdivides only where measured terrain deviates from a straight contact line", () => {
    const flat = createTerrainSampler(flatTerrain());
    expect(densifyTerrainContactEdge(flat, 2, 5, 18, 5)).toHaveLength(2);

    const uneven = createTerrainSampler(nonlinearTerrain());
    const dense = densifyTerrainContactEdge(uneven, 2, 5, 18, 5, 0.025, 0.35);
    expect(dense.length).toBeGreaterThan(4);
    expect(dense[0]).toMatchObject({ x: 2, z: 5 });
    expect(dense[dense.length - 1]).toMatchObject({ x: 18, z: 5 });

    for (let i = 0; i < dense.length - 1; i += 1) {
      const a = dense[i]!;
      const b = dense[i + 1]!;
      for (const t of [0.25, 0.5, 0.75]) {
        const x = a.x + (b.x - a.x) * t;
        const z = a.z + (b.z - a.z) * t;
        const linear = a.grade + (b.grade - a.grade) * t;
        expect(Math.abs(uneven.sampleHeight(x, z) - linear)).toBeLessThanOrEqual(0.026);
      }
    }
  });

  it("tracks exposed and buried contact lengths in building-local coordinates", () => {
    const sampler = createTerrainSampler(flatTerrain());
    const ring: [number, number][] = [[4, 4], [14, 4], [14, 14], [4, 14]];
    const pad = { base: 0, min: 0, max: 0, skirtDepth: 1.6 };
    const sink = createSink();
    const stats = pushTerrainConformingFoundation(sink, ring, sampler, pad, CONCRETE);

    expect(stats.maxExposedMeters).toBeCloseTo(0.46, 5);
    expect(stats.maxBuriedMeters).toBe(0);
    expect(stats.exposedLengthMeters).toBeGreaterThan(40);
  });

  it("is added to ordinary generic buildings but withheld from landmark-tagged masses", () => {
    const base: WorldBuilding = {
      id: "foundation-scope-test",
      footprint: [[2, 2], [12, 2], [12, 10], [2, 10]],
      height: 9,
      kind: "residential",
      roof: "flat",
      material: "brick",
    };
    const sampler = createTerrainSampler(flatTerrain());
    const ordinaryChunks = new ChunkBuilder();
    pushBuilding(ordinaryChunks, base, undefined, sampler);
    const ordinaryTriangles = ordinaryChunks.sinkFor(7, 6, "solid").triangleCount;

    const landmarkChunks = new ChunkBuilder();
    pushBuilding(landmarkChunks, { ...base, landmarkId: "custom-landmark" }, undefined, sampler);
    const landmarkTriangles = landmarkChunks.sinkFor(7, 6, "solid").triangleCount;

    expect(ordinaryTriangles).toBeGreaterThan(landmarkTriangles);
    expect(ordinaryTriangles - landmarkTriangles).toBeGreaterThanOrEqual(8);
  });
});
