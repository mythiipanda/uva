import { describe, expect, it } from "vitest";
import type { WorldBuilding } from "../src/types/world";
import { createSink } from "../src/game/render/merge";
import { pushBuildingArchitecture } from "../src/game/world/architecture-details";

function building(overrides: Partial<WorldBuilding>): WorldBuilding {
  return {
    id: "test-building",
    footprint: [[0, 0], [12, 0], [12, 9], [0, 9]],
    height: 9,
    kind: "residential",
    roof: "gabled",
    material: "brick",
    ...overrides,
  };
}

describe("procedural architecture details", () => {
  it("adds bounded residential fenestration, an entrance, and roofline detail", () => {
    const solid = createSink();
    const glazing = createSink();
    const result = pushBuildingArchitecture(solid, glazing, building({}), building({}).footprint, 9);
    expect(result.style).toBe("residential");
    expect(result.entrances).toBe(1);
    expect(result.windows).toBeGreaterThan(0);
    expect(result.windows).toBeLessThanOrEqual(7);
    expect(result.chimneys).toBeLessThanOrEqual(1);
    expect(solid.triangleCount).toBeGreaterThan(glazing.triangleCount);
    expect(glazing.triangleCount).toBe(result.windows * 2);
    expect(Number.isFinite(solid.positions.reduce((sum, value) => sum + value, 0))).toBe(true);
  });

  it("uses a denser classical rhythm while capping large academic buildings", () => {
    const hall = building({
      id: "large-hall",
      footprint: [[0, 0], [48, 0], [48, 24], [0, 24]],
      height: 14,
      kind: "academic",
      roof: "hipped",
      material: "brick",
    });
    const solid = createSink();
    const glazing = createSink();
    const result = pushBuildingArchitecture(solid, glazing, hall, hall.footprint, 14);
    expect(result.style).toBe("classical");
    expect(result.windows).toBeGreaterThan(8);
    expect(result.windows).toBeLessThanOrEqual(42);
    expect(glazing.triangleCount).toBeGreaterThanOrEqual(result.windows * 2);
  });

  it("adds bounded rooftop massing, coping, equipment, and vents to large flat roofs", () => {
    const block = building({
      id: "flat-roof-block",
      footprint: [[0, 0], [30, 0], [30, 30], [0, 30]],
      height: 12,
      kind: "commercial",
      roof: "flat",
      material: "concrete",
    });
    const solid = createSink();
    const glazing = createSink();
    const result = pushBuildingArchitecture(solid, glazing, block, block.footprint, 12);
    expect(result.style).toBe("ribbon");
    expect(result.rooftopMassing).toBe(1);
    expect(result.roofEquipment).toBeLessThanOrEqual(2);
    expect(result.roofVents).toBeLessThanOrEqual(2);
    expect(result.roofEquipment + result.roofVents).toBeLessThanOrEqual(4);
    expect(solid.triangleCount).toBeGreaterThan(glazing.triangleCount);
  });

  it("is deterministic and skips utility-scaled footprints", () => {
    const input = building({ id: "repeatable" });
    const aSolid = createSink();
    const aGlass = createSink();
    const bSolid = createSink();
    const bGlass = createSink();
    const a = pushBuildingArchitecture(aSolid, aGlass, input, input.footprint, 9);
    const b = pushBuildingArchitecture(bSolid, bGlass, input, input.footprint, 9);
    expect(b).toEqual(a);
    expect(bSolid.triangleCount).toBe(aSolid.triangleCount);
    expect(bGlass.triangleCount).toBe(aGlass.triangleCount);

    const shed = building({ id: "shed", footprint: [[0, 0], [3, 0], [3, 2.5], [0, 2.5]], height: 2.4 });
    const solid = createSink();
    const glazing = createSink();
    expect(pushBuildingArchitecture(solid, glazing, shed, shed.footprint, 2.4).style).toBeNull();
    expect(solid.triangleCount + glazing.triangleCount).toBe(0);
  });
});
