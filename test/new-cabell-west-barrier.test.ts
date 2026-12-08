import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { LAMP_DARK, STONE } from "../src/game/materials/palette";
import { colorRGB, createSink } from "../src/game/render/merge";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import { pushNewCabellGuardrailBarrier } from "../src/game/world/terrain";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const line = world.lines.find((candidate) => candidate.id === "w879956823")!;

function horizontalDistanceToMeasuredCenterline(x: number, z: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (let index = 0; index < line.points.length - 1; index += 1) {
    const a = line.points[index]!;
    const b = line.points[index + 1]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const lengthSquared = dx * dx + dz * dz;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / lengthSquared));
    best = Math.min(best, Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t)));
  }
  return best;
}

function emittedBarrier() {
  const sampler = createTerrainSampler(world.terrain);
  const sink = createSink();
  pushNewCabellGuardrailBarrier(line, sampler, () => sink);
  return { sampler, sink };
}

describe("New Cabell west measured barrier", () => {
  it("keeps the OSM centerline unchanged and uses only the generic non-masonry barrier evidence", () => {
    expect(line.kind).toBe("barrier");
    expect(line.width).toBe(0.4);
    expect(line.points).toEqual([
      [-155.3, 303.3],
      [-160.10000000000002, 314.6],
      [-169.9, 310.40000000000003],
    ]);

    const { sink } = emittedBarrier();
    const [stoneR, stoneG, stoneB] = colorRGB(STONE);
    const [railR, railG, railB] = colorRGB(LAMP_DARK);
    for (let index = 0; index < sink.colors.length; index += 3) {
      expect(sink.colors[index]).toBeCloseTo(railR, 8);
      expect(sink.colors[index + 1]).toBeCloseTo(railG, 8);
      expect(sink.colors[index + 2]).toBeCloseTo(railB, 8);
      expect(Math.hypot(sink.colors[index]! - stoneR, sink.colors[index + 1]! - stoneG, sink.colors[index + 2]! - stoneB)).toBeGreaterThan(0.1);
    }
  });

  it("constrains all guardrail geometry to a thin envelope around the measured centerline", () => {
    const { sink } = emittedBarrier();
    expect(sink.triangleCount).toBeGreaterThan(0);
    for (let index = 0; index < sink.positions.length; index += 3) {
      expect(horizontalDistanceToMeasuredCenterline(sink.positions[index]!, sink.positions[index + 2]!)).toBeLessThanOrEqual(0.065);
    }
    for (const point of line.points) {
      let nearest = Number.POSITIVE_INFINITY;
      for (let index = 0; index < sink.positions.length; index += 3) {
        nearest = Math.min(nearest, Math.hypot(sink.positions[index]! - point[0], sink.positions[index + 2]! - point[1]));
      }
      expect(nearest, `${point[0]},${point[1]}`).toBeLessThanOrEqual(0.04);
    }
  });

  it("posts every walking-scale rail span into terrain at the measured vertices and intermediate supports", () => {
    const { sampler, sink } = emittedBarrier();
    const maximumSpan = 2.2;
    const supports: Array<[number, number]> = [];
    const seen = new Set<string>();
    for (let index = 0; index < line.points.length - 1; index += 1) {
      const a = line.points[index]!;
      const b = line.points[index + 1]!;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const divisions = Math.ceil(length / maximumSpan);
      for (let division = 0; division <= divisions; division += 1) {
        const t = division / divisions;
        const x = division === 0 ? a[0] : division === divisions ? b[0] : a[0] + (b[0] - a[0]) * t;
        const z = division === 0 ? a[1] : division === divisions ? b[1] : a[1] + (b[1] - a[1]) * t;
        const key = `${x}:${z}`;
        if (!seen.has(key)) {
          seen.add(key);
          supports.push([x, z]);
        }
      }
    }
    expect(supports.length).toBeGreaterThanOrEqual(10);
    for (const [x, z] of supports) {
      const ground = sampler.sampleHeight(x, z);
      let minimumY = Number.POSITIVE_INFINITY;
      let maximumY = Number.NEGATIVE_INFINITY;
      for (let index = 0; index < sink.positions.length; index += 3) {
        if (Math.hypot(sink.positions[index]! - x, sink.positions[index + 2]! - z) <= 0.04) {
          minimumY = Math.min(minimumY, sink.positions[index + 1]!);
          maximumY = Math.max(maximumY, sink.positions[index + 1]!);
        }
      }
      expect(minimumY, `${x},${z} bottom`).toBeLessThanOrEqual(ground - 0.02);
      expect(maximumY, `${x},${z} top`).toBeGreaterThanOrEqual(ground + 0.85);
    }
  });

  it("keeps the segmented thin-metal construction inside a tight triangle budget", () => {
    const { sink } = emittedBarrier();
    expect(sink.triangleCount).toBeLessThanOrEqual(320);
    expect(sink.triangleCount).toBe(296);
  });
});
