import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json" with { type: "json" };
import { createFrontageIndex } from "../src/game/world/frontage";
import type { Vec2, WorldSnapshot } from "../src/types/world";
import { productionFrontageRing } from "../scripts/analyze-frontage-evidence";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";

const world = worldJson as unknown as WorldSnapshot;

function productionRing(buildingId: string): Vec2[] {
  const building = world.buildings.find((candidate) => candidate.id === buildingId);
  if (!building) throw new Error(`missing building ${buildingId}`);
  return productionFrontageRing(building.footprint);
}

describe("frontage compatibility fast path", () => {
  it.each([
    "w44528258",
    "w44528132",
    "w44528295",
    "w44528451",
    "w44528406",
  ] as const)("matches detailed-analyzer selection for production fixture %s", (buildingId) => {
    const index = createFrontageIndex(world);
    const ring = productionRing(buildingId);
    expect(index.chooseEdgeIndex(ring)).toBe(index.analyzeBuilding({ ring }).chosenEdgeIndex ?? undefined);
  });

  it("matches detailed-analyzer selection across the complete production building corpus", () => {
    const index = createFrontageIndex(world);
    let comparedCount = 0;
    let selectedCount = 0;
    const differingBuildingIds: string[] = [];
    for (const building of world.buildings) {
      if (building.footprint.length < 3) continue;
      const ring = productionFrontageRing(building.footprint);
      if (ring.length < 3) continue;
      comparedCount += 1;
      const selected = index.chooseEdgeIndex(ring);
      if (selected !== undefined) selectedCount += 1;
      if (selected !== (index.analyzeBuilding({ ring }).chosenEdgeIndex ?? undefined)) differingBuildingIds.push(building.id);
    }
    expect(comparedCount).toBe(5003);
    expect(selectedCount).toBe(4426);
    expect(differingBuildingIds).toEqual([]);
  });

  it("matches detailed-analyzer selection across deterministic synthetic access and entrance arrangements", () => {
    const synthetic = emptyWorldSnapshot();
    synthetic.lines.push(
      { id: "east-path", points: [[32, -8], [32, 18]], kind: "path", width: 2 },
      { id: "south-road", points: [[-8, -3], [42, -3]], kind: "road", width: 7 },
      { id: "diagonal-path", points: [[-4, 14], [36, 20]], kind: "path", width: 3 },
    );
    synthetic.points.push(
      { id: "door-east", position: [30.3, 5], kind: "entrance", tags: { entrance: "main" } },
      { id: "door-south", position: [12, 0.3], kind: "entrance", tags: { entrance: "secondary" } },
    );
    const index = createFrontageIndex(synthetic);
    const rings: Vec2[][] = [
      [[0, 0], [30, 0], [30, 10], [0, 10]],
      [[0, 0], [24, 0], [30, 5], [24, 10], [0, 10]],
      [[0, 0], [12, -1], [30, 0], [31, 9], [18, 11], [0, 10]],
      [[4, 1], [28, 0], [30, 8], [16, 10], [2, 7]],
    ];
    for (const ring of rings) {
      expect(index.chooseEdgeIndex(ring)).toBe(index.analyzeBuilding({ ring }).chosenEdgeIndex ?? undefined);
    }
  });

  it("does not memoize compatibility results by mutable ring object identity", () => {
    const synthetic = emptyWorldSnapshot();
    synthetic.lines.push({ id: "east-walk", points: [[32, -5], [32, 15]], kind: "path", width: 2 });
    const index = createFrontageIndex(synthetic);
    const ring: Vec2[] = [[0, 0], [30, 0], [30, 10], [0, 10]];
    expect(index.chooseEdgeIndex(ring)).toBe(1);
    for (const point of ring) (point as unknown as [number, number])[0] += 1000;
    expect(index.chooseEdgeIndex(ring)).toBeUndefined();
    expect(index.analyzeBuilding({ ring }).chosenEdgeIndex).toBeNull();
  });

  it("is deterministic for repeated calls with unchanged input", () => {
    const index = createFrontageIndex(world);
    const ring = productionRing("w44528258");
    const first = index.chooseEdgeIndex(ring);
    const second = index.chooseEdgeIndex(ring);
    expect(second).toBe(first);
  });
});
