import { describe, expect, it } from "vitest";
import { createSink } from "../src/game/render/merge";
import { pushDome, pushLatticeSpan } from "../src/game/world/landmarks/classical";

function normalLength(normals: number[], offset: number): number {
  return Math.hypot(normals[offset] ?? 0, normals[offset + 1] ?? 0, normals[offset + 2] ?? 0);
}

describe("classical landmark geometry polish", () => {
  it("emits smoothly interpolated dome normals instead of flat horizontal bands", () => {
    const sink = createSink();
    pushDome(sink, 0, 0, 4, 2, 1.6, 12, 4, 0xffffff);

    expect(sink.triangleCount).toBe(12 * (1 + 2 * 3));
    expect(sink.normals).toHaveLength(sink.positions.length);
    const firstTriangleNormals = [0, 3, 6].map((offset) => sink.normals.slice(offset, offset + 3));
    const distinct = new Set(firstTriangleNormals.map((normal) => normal.map((component) => component.toFixed(4)).join(",")));
    expect(distinct.size).toBeGreaterThan(1);
    for (let offset = 0; offset < sink.normals.length; offset += 3) {
      expect(normalLength(sink.normals, offset)).toBeCloseTo(1, 4);
    }
  });

  it("builds lattice from thin double-sided slats within a bounded triangle cost", () => {
    const sink = createSink();
    pushLatticeSpan(sink, 0, 0, 6, 0, 1, 0.8, 0xffffff, 1.2);

    expect(sink.triangleCount).toBeLessThanOrEqual(80);
    expect(sink.positions.length).toBe(sink.triangleCount * 9);
    for (let offset = 0; offset < sink.normals.length; offset += 3) {
      expect(normalLength(sink.normals, offset)).toBeCloseTo(1, 4);
    }
  });
});
