import { describe, expect, it } from "vitest";
import type { WorldBuilding } from "../src/types/world";
import { ARCHITECTURE_FEATURE_AWNING, ARCHITECTURE_SOURCE_MANUAL } from "../src/types/world";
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

function architecture(overrides: Partial<NonNullable<WorldBuilding["architecture"]>>): NonNullable<WorldBuilding["architecture"]> {
  return {
    typology: "generic",
    opening: "sparse",
    groundFloor: "punched",
    trim: "none",
    roofline: "none",
    entrance: "recessed",
    confidence: "fallback",
    sourceFlags: 0,
    featureFlags: 0,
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
    expect(result.baseCourses).toBeGreaterThan(0);
    expect(result.floorCourses).toBeGreaterThan(0);
    expect(solid.triangleCount).toBeGreaterThan(glazing.triangleCount);
    expect(solid.triangleCount).toBeLessThan(140);
    expect(glazing.triangleCount).toBe(result.windows * 2);
    const maxGlassY = Math.max(...glazing.positions.filter((_, index) => index % 3 === 1));
    expect(maxGlassY).toBeGreaterThan(4);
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

  it("models brick window openings with reveal geometry perpendicular to the facade", () => {
    const input = building({ id: "recessed-window-test" });
    const solid = createSink();
    const glazing = createSink();
    const result = pushBuildingArchitecture(solid, glazing, input, input.footprint, 9, {
      skipEntrance: true,
      skipRoofline: true,
    });
    expect(result.windows).toBeGreaterThan(0);
    const hasRevealNormal = solid.normals.some((value, index) => (
      index % 3 === 0 && Math.abs(value) > 0.95 && Math.abs(solid.normals[index + 2]!) < 0.1
    ));
    expect(hasRevealNormal).toBe(true);
  });

  it("details courtyard interiors without exceeding the large-building detail budget", () => {
    const hallInput = building({
      id: "courtyard-hall",
      footprint: [[0, 0], [48, 0], [48, 24], [0, 24]],
      height: 14,
      kind: "academic",
      roof: "hipped",
      material: "brick",
    });
    const holes: NonNullable<WorldBuilding["holes"]> = [[[16, 8], [16, 16], [32, 16], [32, 8]]];
    const hall = building({ ...hallInput, holes });
    const solid = createSink();
    const glazing = createSink();
    const result = pushBuildingArchitecture(solid, glazing, hall, hall.footprint, 14, { holes });
    expect(result.courtyardWindows).toBeGreaterThan(0);
    expect(result.baseCourses).toBeGreaterThan(4);
    expect(result.floorCourses).toBeGreaterThan(12);
    expect(result.windows + result.courtyardWindows).toBeLessThanOrEqual(50);
    expect(solid.triangleCount).toBeLessThan(700);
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

  it("builds a three-part Corner storefront with ground glass and bounded upper punched windows", () => {
    const input = building({
      id: "corner-storefront-test",
      footprint: [[0, 0], [24, 0], [24, 12], [0, 12]],
      height: 9.2,
      levels: 3,
      kind: "commercial",
      roof: "flat",
      material: "brick",
      architecture: architecture({
        typology: "corner-storefront",
        opening: "storefront",
        groundFloor: "storefront",
        trim: "painted-white",
        roofline: "cornice",
        entrance: "storefront",
        floorPitch: 3.2,
        bayPitch: 3.35,
        windowWidth: 0.95,
        windowHeight: 1.55,
        confidence: "manual",
        sourceFlags: ARCHITECTURE_SOURCE_MANUAL,
        featureFlags: ARCHITECTURE_FEATURE_AWNING,
      }),
    });
    const solid = createSink();
    const glazing = createSink();
    const result = pushBuildingArchitecture(solid, glazing, input, input.footprint, 9.2);
    const glassYs = glazing.positions.filter((_, index) => index % 3 === 1);

    expect(result.style).toBe("classical");
    expect(result.entrances).toBe(1);
    expect(result.windows).toBeGreaterThan(0);
    expect(result.windows).toBeLessThanOrEqual(18);
    expect(glassYs.some((y) => y < 3.2)).toBe(true);
    expect(glassYs.some((y) => y > 4.2)).toBe(true);
    expect(solid.triangleCount).toBeLessThan(280);
  });

  it("renders parking decks as open slab-and-fin edges rather than ordinary windows", () => {
    const input = building({
      id: "parking-deck-test",
      footprint: [[0, 0], [34, 0], [34, 24], [0, 24]],
      height: 12.8,
      levels: 4,
      kind: "parking",
      roof: "flat",
      material: "concrete",
      architecture: architecture({
        typology: "parking",
        opening: "garage",
        groundFloor: "garage-open",
        trim: "concrete",
        roofline: "deck-edge",
        entrance: "service",
        floorPitch: 3.2,
        bayPitch: 4.8,
        confidence: "explicit",
      }),
    });
    const solid = createSink();
    const glazing = createSink();
    const result = pushBuildingArchitecture(solid, glazing, input, input.footprint, 12.8);

    expect(result.style).toBe("sparse");
    expect(result.windows).toBeGreaterThan(4);
    expect(result.entrances).toBe(0);
    expect(glazing.triangleCount).toBe(0);
    expect(solid.triangleCount).toBeLessThan(430);
  });

  it("keeps fallback low-evidence buildings quiet and free of invented roof or entrance clutter", () => {
    const input = building({
      id: "weak-evidence-test",
      kind: "other",
      roof: "flat",
      material: "unknown",
      architecture: architecture({}),
    });
    const solid = createSink();
    const glazing = createSink();
    const result = pushBuildingArchitecture(solid, glazing, input, input.footprint, 9);

    expect(result.style).toBe("sparse");
    expect(result.entrances).toBe(0);
    expect(result.chimneys).toBe(0);
    expect(result.rooftopMassing).toBe(0);
    expect(result.roofEquipment).toBe(0);
    expect(result.roofVents).toBe(0);
    expect(result.windows).toBeLessThanOrEqual(4);
  });

  it("reserves portico geometry for explicit portico evidence", () => {
    const base = building({
      id: "classical-entrance-test",
      footprint: [[0, 0], [24, 0], [24, 14], [0, 14]],
      height: 10.5,
      kind: "academic",
      roof: "hipped",
      material: "brick",
      architecture: architecture({
        typology: "classical-academic",
        opening: "punched",
        groundFloor: "punched",
        trim: "painted-white",
        roofline: "cornice",
        entrance: "recessed",
        confidence: "manual",
        sourceFlags: ARCHITECTURE_SOURCE_MANUAL,
      }),
    });
    const recessedSolid = createSink();
    const recessedGlass = createSink();
    pushBuildingArchitecture(recessedSolid, recessedGlass, base, base.footprint, 10.5);

    const portico = {
      ...base,
      architecture: architecture({ ...base.architecture, entrance: "portico" }),
    };
    const porticoSolid = createSink();
    const porticoGlass = createSink();
    pushBuildingArchitecture(porticoSolid, porticoGlass, portico, portico.footprint, 10.5);

    expect(porticoSolid.triangleCount).toBeGreaterThan(recessedSolid.triangleCount);
  });
});
