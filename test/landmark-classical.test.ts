import { describe, expect, it } from "vitest";
import { createSink, type GeometrySink } from "../src/game/render/merge";
import { pushDentilCourse, pushDome, pushLatticeSpan, pushOrientedVerticalPanel, pushPrism, pushRecessedPediment } from "../src/game/world/landmarks/classical";

function normalLength(normals: number[], offset: number): number {
  return Math.hypot(normals[offset] ?? 0, normals[offset + 1] ?? 0, normals[offset + 2] ?? 0);
}

function windingAlignment(sink: GeometrySink, triangle: number): number {
  const p = triangle * 9;
  const ax = sink.positions[p]!;
  const ay = sink.positions[p + 1]!;
  const az = sink.positions[p + 2]!;
  const ux = sink.positions[p + 3]! - ax;
  const uy = sink.positions[p + 4]! - ay;
  const uz = sink.positions[p + 5]! - az;
  const vx = sink.positions[p + 6]! - ax;
  const vy = sink.positions[p + 7]! - ay;
  const vz = sink.positions[p + 8]! - az;
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const length = Math.hypot(nx, ny, nz) || 1;
  return (nx * sink.normals[p]! + ny * sink.normals[p + 1]! + nz * sink.normals[p + 2]!) / length;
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

  it("uses smooth tapered normals on round column casings", () => {
    const sink = createSink();
    pushPrism(sink, 0, 0, 1, 0.8, 0, 4, 8, 0xffffff, false, true);

    expect(sink.triangleCount).toBe(16);
    expect(sink.normals[1]).toBeGreaterThan(0);
    const firstRingNormals = [0, 3].map((offset) => sink.normals.slice(offset, offset + 3).map((component) => component.toFixed(4)).join(","));
    expect(new Set(firstRingNormals).size).toBe(2);
    for (let offset = 0; offset < sink.normals.length; offset += 3) {
      expect(normalLength(sink.normals, offset)).toBeCloseTo(1, 4);
    }
    for (let triangle = 0; triangle < sink.triangleCount; triangle += 1) {
      expect(windingAlignment(sink, triangle)).toBeGreaterThan(0.7);
    }
  });

  it("keeps continuous planar-rail lattice cheaper without duplicating interior end posts", () => {
    const solid = createSink();
    const planar = createSink();
    pushLatticeSpan(solid, 0, 0, 6, 0, 1, 0.8, 0xffffff, 1.55);
    pushLatticeSpan(planar, 0, 0, 6, 0, 1, 0.8, 0xffffff, 1.55, true, false);

    expect(solid.triangleCount).toBe(64);
    expect(planar.triangleCount).toBe(44);
    for (let triangle = 0; triangle < planar.triangleCount; triangle += 1) {
      expect(windingAlignment(planar, triangle)).toBeGreaterThan(0.99);
    }
    for (let offset = 0; offset < planar.normals.length; offset += 3) {
      expect(normalLength(planar.normals, offset)).toBeCloseTo(1, 4);
    }
  });

  it("emits thin oriented panels with correctly wound opposite faces", () => {
    const sink = createSink();
    pushOrientedVerticalPanel(sink, 2, 3, 1, 0, 1.4, 0.5, 2.4, 0xffffff);

    expect(sink.triangleCount).toBe(4);
    expect(Math.min(...sink.positions.filter((_, index) => index % 3 === 0))).toBeCloseTo(1.3, 5);
    expect(Math.max(...sink.positions.filter((_, index) => index % 3 === 0))).toBeCloseTo(2.7, 5);
    for (const offset of [0, 3, 6]) {
      expect(Math.abs(sink.normals[offset]!)).toBe(0);
      expect(sink.normals[offset + 1]).toBe(0);
      expect(sink.normals[offset + 2]).toBe(1);
    }
    for (const offset of [18, 21, 24]) {
      expect(Math.abs(sink.normals[offset]!)).toBe(0);
      expect(sink.normals[offset + 1]).toBe(0);
      expect(sink.normals[offset + 2]).toBe(-1);
    }
    for (let triangle = 0; triangle < sink.triangleCount; triangle += 1) {
      expect(windingAlignment(sink, triangle)).toBeGreaterThan(0.99);
    }
  });

  it("builds a recessed tympanum with forward frame surfaces and bounded added cost", () => {
    const sink = createSink();
    pushRecessedPediment(sink, 0, 10, 10, 4, 2, 5, 0xffffff, {
      recessDepth: 0.3,
      reveal: 0.4,
      tympanumHex: 0x8d887d,
    });

    expect(sink.triangleCount).toBe(12);
    const vertices = sink.positions;
    const hasVertex = (x: number, y: number, z: number) => {
      for (let i = 0; i < vertices.length; i += 3) {
        if (Math.abs(vertices[i]! - x) < 1e-5 && Math.abs(vertices[i + 1]! - y) < 1e-5 && Math.abs(vertices[i + 2]! - z) < 1e-5) return true;
      }
      return false;
    };
    expect(hasVertex(0, 5, 12)).toBe(true);
    expect(hasVertex(0, 5 - 0.4 * 1.18, 11.7)).toBe(true);
    for (let triangle = 0; triangle < sink.triangleCount; triangle += 1) {
      expect(windingAlignment(sink, triangle)).toBeGreaterThan(0.7);
    }
    for (let offset = 0; offset < sink.normals.length; offset += 3) {
      expect(normalLength(sink.normals, offset)).toBeCloseTo(1, 4);
    }
  });

  it("emits dentils as a bounded repeated course rather than a solid strip", () => {
    const sink = createSink();
    pushDentilCourse(sink, 0, 4, 6, 2, 2.3, 0.3, 0xffffff, 0.78);

    expect(sink.triangleCount).toBe(70);
    const xs = sink.positions.filter((_, index) => index % 3 === 0);
    expect(Math.min(...xs)).toBeLessThan(-2.65);
    expect(Math.max(...xs)).toBeGreaterThan(2.65);
    for (let triangle = 0; triangle < sink.triangleCount; triangle += 1) {
      expect(windingAlignment(sink, triangle)).toBeGreaterThan(0.99);
    }
  });
});
