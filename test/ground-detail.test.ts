import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GRASS } from "../src/game/materials/palette";
import { colorRGB } from "../src/game/render/merge";
import { composeTurfDetailTint, createGroundDetailLookup } from "../src/game/world/ground-detail";
import type { WorldArea, WorldLine, WorldPoint, WorldSnapshot } from "../src/types/world";

function syntheticTurfFixture(): { areas: WorldArea[]; lines: WorldLine[]; points: WorldPoint[] } {
  return {
    areas: [
      {
        id: "lawn",
        kind: "grass",
        outline: [
          [0, 0],
          [80, 0],
          [80, 24],
          [0, 24],
        ],
      },
    ],
    lines: [
      {
        id: "path",
        kind: "path",
        points: [
          [-5, -1],
          [85, -1],
        ],
        width: 2,
        circulation: { feature: "footway", surface: "concrete" },
      },
    ],
    points: [{ id: "door", position: [8, 0], kind: "entrance", tags: { entrance: "main" } }],
  };
}

describe("systemic ground detail", () => {
  it("samples bounded mowing, edge, path-wear, and entrance-wear turf variation", () => {
    const { areas, lines, points } = syntheticTurfFixture();
    const detail = createGroundDetailLookup(areas, lines, points);

    const center = detail.sampleTurf(40, 12);
    expect(center.regionId).toBe("lawn");
    expect(center.regionKind).toBe("grass");
    expect(center.wear).toBe(0);
    expect(center.edge).toBe(0);
    for (const channel of center.fine) {
      expect(channel).toBeGreaterThan(0.9);
      expect(channel).toBeLessThan(1.1);
    }

    const mowing = Array.from({ length: 21 }, (_, index) => detail.sampleTurf(40, index + 2).mowing);
    expect(mowing.some((value) => value > 0.005)).toBe(true);
    expect(mowing.some((value) => value < -0.005)).toBe(true);

    const nearPath = detail.sampleTurf(40, 1);
    expect(nearPath.wear).toBeGreaterThan(0.2);
    expect(nearPath.edge).toBeGreaterThan(0.4);

    const nearEntrance = detail.sampleTurf(8, 1);
    expect(nearEntrance.wear).toBeGreaterThan(0.6);

    expect(detail.stats.turfRegions).toBe(1);
    expect(detail.stats.trafficSegments).toBe(1);
    expect(detail.stats.entrancePoints).toBe(1);
    expect(detail.stats.estimatedBytes).toBeLessThan(4096);
  });

  it("composes wear as restrained color ratios rather than geometry or material state", () => {
    const { areas, lines, points } = syntheticTurfFixture();
    const detail = createGroundDetailLookup(areas, lines, points);
    const base = colorRGB(GRASS);
    const centerTint = composeTurfDetailTint(detail.sampleTurf(40, 12), base);
    const wornTint = composeTurfDetailTint(detail.sampleTurf(40, 0.45), base);
    const wornWithoutWear = composeTurfDetailTint(detail.sampleTurf(40, 0.45), base, { wear: false, edge: false });

    for (const tint of [centerTint, wornTint, wornWithoutWear]) {
      for (const channel of tint) {
        expect(channel).toBeGreaterThan(0.72);
        expect(channel).toBeLessThan(1.22);
      }
    }
    expect(wornTint[0]).toBeLessThan(centerTint[0]);
    expect(wornTint[1]).toBeLessThan(centerTint[1]);
    expect(wornWithoutWear[1]).toBeGreaterThan(wornTint[1]);
  });

  it("keeps the production detail index spatially bounded and deterministic", () => {
    const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
    const inner = world.terrain?.inner;
    const bounds = inner
      ? {
          minX: inner.originX,
          minZ: inner.originZ,
          maxX: inner.originX + (inner.cols - 1) * inner.cellSize,
          maxZ: inner.originZ + (inner.rows - 1) * inner.cellSize,
        }
      : undefined;
    const detail = createGroundDetailLookup(world.areas, world.lines, world.points, bounds);

    expect(detail.stats.turfRegions).toBeGreaterThan(400);
    expect(detail.stats.trafficSegments).toBeGreaterThan(4000);
    expect(detail.stats.trafficSegments).toBeLessThan(9000);
    expect(detail.stats.entrancePoints).toBeGreaterThan(100);
    expect(detail.stats.estimatedBytes).toBeGreaterThan(100_000);
    expect(detail.stats.estimatedBytes).toBeLessThan(1_100_000);

    const first = detail.sampleTurf(-66, 150);
    const second = detail.sampleTurf(-66, 150);
    expect(second).toEqual(first);
    expect(first.regionId).toBe("w339379987");
    expect(first.fine.every((channel) => channel > 0.88 && channel < 1.12)).toBe(true);
  });
});
