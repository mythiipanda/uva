import { describe, expect, it } from "vitest";
import type { WorldBuilding } from "../src/types/world";
import { createSink } from "../src/game/render/merge";
import { pushGableRoof, pushHipRoof } from "../src/game/world/extrude";
import { createCollisionSystem } from "../src/game/world/collision";
import { resolveBuildingHeight } from "../src/game/world/massing";
import { majorAxis } from "../src/game/world/geo";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";

function building(id: string, overrides: Partial<WorldBuilding> = {}): WorldBuilding {
  return {
    id,
    footprint: [[0, 0], [12, 0], [12, 9], [0, 9]],
    height: 9,
    kind: "residential",
    roof: "gabled",
    material: "brick",
    ...overrides,
  };
}

describe("deterministic building massing", () => {
  it("varies canonical default heights without changing explicit or level-derived heights", () => {
    const ids = ["massing-a", "massing-b", "massing-c", "massing-d", "massing-e", "massing-f"];
    const heights = ids.map((id) => resolveBuildingHeight(building(id)));
    expect(new Set(heights).size).toBeGreaterThan(1);
    for (const height of heights) {
      expect(height).toBeGreaterThanOrEqual(5.8);
      expect(height).toBeLessThanOrEqual(11.5);
    }
    expect(resolveBuildingHeight(building("massing-a"))).toBe(heights[0]);
    expect(resolveBuildingHeight(building("leveled", { height: 9.3, levels: 3 }))).toBe(9.3);
    expect(resolveBuildingHeight(building("explicit", { height: 10 }))).toBe(10);
    expect(resolveBuildingHeight(building("landmark", { height: 12, kind: "landmark" }))).toBe(12);
    expect(resolveBuildingHeight(building("w44528325", { height: 11, kind: "academic" }))).toBe(11.1);
    expect(resolveBuildingHeight(building("w44528563", { height: 15.1, kind: "academic" }))).toBe(9.7);
    expect(resolveBuildingHeight(building("w1290085119", { height: 11, kind: "academic" }))).toBe(12.1);
    expect(resolveBuildingHeight(building("w1290085120", { height: 15.8, kind: "academic" }))).toBe(17.6);
    expect(resolveBuildingHeight(building("w44528357", { height: 12.6 }))).toBe(24.3);
    expect(resolveBuildingHeight(building("w1316238491", { height: 16.5, levels: 5 }))).toBe(19.3);
    expect(resolveBuildingHeight(building("w1316238492", { height: 19.5, levels: 6 }))).toBe(23.2);
    expect(resolveBuildingHeight(building("w856078339", { height: 19.5, levels: 6 }))).toBe(22.7);
  });

  it("keeps collision crowns aligned with the rendered height resolver", () => {
    const home = building("collision-home");
    const world = emptyWorldSnapshot();
    world.buildings.push(home);
    const collision = createCollisionSystem(world);
    expect(collision.raycastDown(6, 4.5, 20)).toBe(resolveBuildingHeight(home));
    collision.dispose();
  });

  it("adds a low-cost ridge cap to rectangular pitched roofs", () => {
    const ring: [number, number][] = [[0, 0], [14, 0], [14, 8], [0, 8]];
    const plainGable = createSink();
    const cappedGable = createSink();
    pushGableRoof(plainGable, ring, 8, 3, 0x555b63, 0x9c4a38);
    pushGableRoof(cappedGable, ring, 8, 3, 0x555b63, 0x9c4a38, 0x3f444b);
    expect(cappedGable.triangleCount - plainGable.triangleCount).toBe(6);

    const plainHip = createSink();
    const cappedHip = createSink();
    pushHipRoof(plainHip, ring, 8, 3, 0x555b63);
    pushHipRoof(cappedHip, ring, 8, 3, 0x555b63, 0x3f444b);
    expect(cappedHip.triangleCount - plainHip.triangleCount).toBe(6);
  });

  it("aligns the roof detail axis with the long dimension of rectangular massing", () => {
    const axis = majorAxis([[0, 0], [30, 0], [30, 10], [0, 10]]);
    expect(Math.abs(axis.dirX)).toBeCloseTo(1, 5);
    expect(Math.abs(axis.dirZ)).toBeLessThan(1e-5);
    expect(axis.halfLength).toBeCloseTo(15, 5);
    expect(axis.halfWidth).toBeCloseTo(5, 5);
  });
});
