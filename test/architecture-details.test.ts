import { describe, expect, it } from "vitest";
import type { WorldBuilding } from "../src/types/world";
import { ARCHITECTURE_FEATURE_AWNING, ARCHITECTURE_SOURCE_MANUAL } from "../src/types/world";
import { buildGeometry, createSink } from "../src/game/render/merge";
import { isCornerUrbanFabricRing, pushBuildingArchitecture } from "../src/game/world/architecture-details";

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

  it("deepens bounded Corner storefronts without leaking the treatment outside the district", () => {
    const storefrontArchitecture = architecture({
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
    });
    const makeInput = (x: number, id: string) => building({
      id,
      footprint: [[x, 150], [x + 24, 150], [x + 24, 162], [x, 162]],
      height: 9.2,
      levels: 3,
      kind: "commercial",
      roof: "flat",
      material: "brick",
      architecture: storefrontArchitecture,
    });
    const inside = makeInput(300, "corner-bounded-storefront");
    const outside = makeInput(0, "outside-corner-storefront-control");
    const insideSolid = createSink();
    const insideGlass = createSink();
    const outsideSolid = createSink();
    const outsideGlass = createSink();
    const insideResult = pushBuildingArchitecture(insideSolid, insideGlass, inside, inside.footprint, 9.2);
    const outsideResult = pushBuildingArchitecture(outsideSolid, outsideGlass, outside, outside.footprint, 9.2);

    expect(isCornerUrbanFabricRing(inside.footprint)).toBe(true);
    expect(isCornerUrbanFabricRing(outside.footprint)).toBe(false);
    expect(insideResult.cornerStorefrontPiers).toBeGreaterThan(0);
    expect(insideResult.cornerStorefrontAwningBays).toBeGreaterThan(0);
    expect(insideResult.cornerRoofAccents).toBe(3);
    expect(insideResult.windows).toBeGreaterThan(0);
    expect(outsideResult.cornerStorefrontPiers).toBe(0);
    expect(outsideResult.cornerStorefrontAwningBays).toBe(0);
    expect(outsideResult.cornerRoofAccents).toBe(0);
    expect(insideSolid.triangleCount - outsideSolid.triangleCount).toBeLessThan(220);
    expect(insideGlass.triangleCount).toBe(outsideGlass.triangleCount);

    const repeatSolid = createSink();
    const repeatGlass = createSink();
    const repeatResult = pushBuildingArchitecture(repeatSolid, repeatGlass, inside, inside.footprint, 9.2);
    expect(repeatResult).toEqual(insideResult);
    expect(repeatSolid.triangleCount).toBe(insideSolid.triangleCount);
    expect(repeatGlass.triangleCount).toBe(insideGlass.triangleCount);
  });

  it("keeps Corner small houses domestic with punched glass and a stoop rather than storefront glazing", () => {
    const smallHouseArchitecture = architecture({
      typology: "small-house",
      opening: "punched",
      groundFloor: "punched",
      trim: "painted-white",
      roofline: "eave",
      entrance: "recessed",
      floorPitch: 3,
      bayPitch: 3,
      windowWidth: 0.9,
      windowHeight: 1.5,
      confidence: "explicit",
    });
    const input = building({
      id: "corner-small-house-control",
      footprint: [[350, 80], [362, 80], [362, 91], [350, 91]],
      height: 7.5,
      kind: "residential",
      roof: "gabled",
      material: "brick",
      architecture: smallHouseArchitecture,
    });
    const solid = createSink();
    const glazing = createSink();
    const result = pushBuildingArchitecture(solid, glazing, input, input.footprint, 7.5);
    const glassYs = glazing.positions.filter((_, index) => index % 3 === 1);

    expect(result.style).toBe("residential");
    expect(result.cornerStoops).toBe(1);
    expect(result.cornerStorefrontPiers).toBe(0);
    expect(result.cornerStorefrontAwningBays).toBe(0);
    expect(result.windows).toBeGreaterThanOrEqual(4);
    expect(result.windows).toBeLessThanOrEqual(9);
    expect(Math.min(...glassYs)).toBeGreaterThan(0.85);
    expect(glazing.triangleCount).toBe(result.windows * 2);
  });

  it("does not add Corner small-house stoops or denser windows outside the bounded district", () => {
    const smallHouseArchitecture = architecture({
      typology: "small-house",
      opening: "punched",
      groundFloor: "punched",
      trim: "painted-white",
      roofline: "eave",
      entrance: "recessed",
      floorPitch: 3,
      bayPitch: 3,
      windowWidth: 0.9,
      windowHeight: 1.5,
      confidence: "explicit",
    });
    const inside = building({
      id: "inside-corner-small-house",
      footprint: [[350, 80], [362, 80], [362, 91], [350, 91]],
      height: 7.5,
      kind: "residential",
      roof: "gabled",
      material: "brick",
      architecture: smallHouseArchitecture,
    });
    const outside = building({
      ...inside,
      id: "outside-corner-small-house",
      footprint: [[0, 80], [12, 80], [12, 91], [0, 91]],
    });
    const insideResult = pushBuildingArchitecture(createSink(), createSink(), inside, inside.footprint, 7.5);
    const outsideResult = pushBuildingArchitecture(createSink(), createSink(), outside, outside.footprint, 7.5);

    expect(insideResult.cornerStoops).toBe(1);
    expect(outsideResult.cornerStoops).toBe(0);
    expect(insideResult.windows).toBeGreaterThan(outsideResult.windows);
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

  it("articulates documented large blank wall planes with shallow structural pilasters", () => {
    const input = building({
      id: "blank-wall-pilaster-test",
      footprint: [[0, 0], [64, 0], [64, 18], [0, 18]],
      height: 11,
      kind: "academic",
      roof: "flat",
      material: "brick",
      architecture: architecture({
        typology: "generic",
        opening: "blank",
        groundFloor: "blank",
        trim: "brick",
        roofline: "parapet",
        entrance: "none",
        confidence: "manual",
        sourceFlags: ARCHITECTURE_SOURCE_MANUAL,
        floorPitch: 3.1,
        bayPitch: 5.8,
      }),
    });
    const solid = createSink();
    const glazing = createSink();
    const result = pushBuildingArchitecture(solid, glazing, input, input.footprint, 11);
    const zs = solid.positions.filter((_, index) => index % 3 === 2);

    expect(result.style).toBe("sparse");
    expect(result.windows).toBe(0);
    expect(result.wallPilasters).toBe(20);
    expect(Math.min(...zs)).toBeLessThan(-0.15);
    expect(Math.max(...zs)).toBeGreaterThan(18.15);
    expect(solid.normals.some((value, index) => index % 3 === 0 && Math.abs(value) > 0.95)).toBe(true);
    expect(glazing.triangleCount).toBe(0);
    expect(solid.triangleCount).toBeLessThan(260);
  });

  it("keeps blank-wall pilasters off small spans and fenestrated facades", () => {
    const smallBlank = building({
      id: "small-blank-wall-test",
      footprint: [[0, 0], [20, 0], [20, 12], [0, 12]],
      height: 9,
      roof: "flat",
      architecture: architecture({
        opening: "blank",
        groundFloor: "blank",
        entrance: "none",
        confidence: "manual",
        sourceFlags: ARCHITECTURE_SOURCE_MANUAL,
      }),
    });
    const smallSolid = createSink();
    const smallGlazing = createSink();
    const smallResult = pushBuildingArchitecture(smallSolid, smallGlazing, smallBlank, smallBlank.footprint, 9);
    expect(smallResult.wallPilasters).toBe(0);

    const fenestrated = building({
      id: "fenestrated-large-wall-test",
      footprint: [[0, 0], [64, 0], [64, 18], [0, 18]],
      height: 11,
      roof: "flat",
      architecture: architecture({
        opening: "punched",
        groundFloor: "punched",
        entrance: "none",
        confidence: "manual",
        sourceFlags: ARCHITECTURE_SOURCE_MANUAL,
      }),
    });
    const fenestratedSolid = createSink();
    const fenestratedGlazing = createSink();
    const fenestratedResult = pushBuildingArchitecture(fenestratedSolid, fenestratedGlazing, fenestrated, fenestrated.footprint, 11);
    expect(fenestratedResult.wallPilasters).toBe(0);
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

  it("uses shallow real facade-normal depth for high-confidence punched and ribbon windows", () => {
    const punchedInput = building({
      id: "deep-punched-test",
      footprint: [[0, 0], [14, 0], [14, 10], [0, 10]],
      height: 7.2,
      kind: "residential",
      roof: "gabled",
      material: "brick",
      architecture: architecture({
        typology: "small-house",
        opening: "punched",
        groundFloor: "punched",
        trim: "painted-white",
        roofline: "eave",
        entrance: "recessed",
        confidence: "explicit",
      }),
    });
    const punchedSolid = createSink();
    const punchedGlazing = createSink();
    const punched = pushBuildingArchitecture(punchedSolid, punchedGlazing, punchedInput, punchedInput.footprint, 7.2, {
      skipEntrance: true,
      skipRoofline: true,
    });
    const punchedMinZ = Math.min(...punchedSolid.positions.filter((_, index) => index % 3 === 2));

    expect(punched.windows).toBeGreaterThan(0);
    expect(punchedMinZ).toBeLessThan(-0.1);
    expect(punchedSolid.normals.some((value, index) => index % 3 === 0 && Math.abs(value) > 0.9)).toBe(true);
    expect(punchedGlazing.triangleCount).toBe(punched.windows * 2);

    const ribbonInput = building({
      id: "deep-ribbon-test",
      footprint: [[0, 0], [30, 0], [30, 18], [0, 18]],
      height: 12.2,
      levels: 4,
      kind: "academic",
      roof: "flat",
      material: "brick",
      architecture: architecture({
        typology: "postwar-modern",
        opening: "ribbon",
        groundFloor: "punched",
        trim: "concrete",
        roofline: "modern-band",
        entrance: "canopy",
        confidence: "manual",
        sourceFlags: ARCHITECTURE_SOURCE_MANUAL,
      }),
    });
    const ribbonSolid = createSink();
    const ribbonGlazing = createSink();
    const ribbon = pushBuildingArchitecture(ribbonSolid, ribbonGlazing, ribbonInput, ribbonInput.footprint, 12.2, {
      skipEntrance: true,
      skipRoofline: true,
    });
    const ribbonMinZ = Math.min(...ribbonSolid.positions.filter((_, index) => index % 3 === 2));

    expect(ribbon.windows).toBeGreaterThan(8);
    expect(ribbonMinZ).toBeLessThan(-0.1);
    expect(ribbonGlazing.triangleCount).toBe(ribbon.windows * 2);
  });

  it("scales courses, ornament, entrances, and geometric depth by evidence confidence", () => {
    const classicalInput = (id: string, confidence: "manual" | "inferred" | "fallback") => building({
      id,
      footprint: [[0, 0], [48, 0], [48, 24], [0, 24]],
      height: 11.5,
      levels: 3,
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
        confidence,
        sourceFlags: confidence === "manual" ? ARCHITECTURE_SOURCE_MANUAL : 0,
      }),
    });
    const run = (input: WorldBuilding) => {
      const solid = createSink();
      const glazing = createSink();
      const result = pushBuildingArchitecture(solid, glazing, input, input.footprint, input.height);
      return { solid, glazing, result };
    };
    const high = run(classicalInput("confidence-high", "manual"));
    const medium = run(classicalInput("confidence-medium", "inferred"));
    const low = run(classicalInput("confidence-low", "fallback"));

    expect(high.result.entrances).toBe(2);
    expect(high.result.secondaryEntrances).toBe(1);
    expect(medium.result.entrances).toBe(1);
    expect(medium.result.secondaryEntrances).toBe(0);
    expect(low.result.entrances).toBe(0);
    expect(high.result.floorCourses).toBeGreaterThan(medium.result.floorCourses);
    expect(medium.result.floorCourses).toBeGreaterThan(0);
    expect(low.result.floorCourses).toBe(0);
    expect(high.solid.triangleCount).toBeGreaterThan(medium.solid.triangleCount);
    expect(medium.solid.triangleCount).toBeGreaterThan(low.solid.triangleCount);
    expect(medium.result.windows).toBeGreaterThan(0);
  });

  it("adds rear entrance articulation only where a high-confidence footprint supports it", () => {
    const input = building({
      id: "rear-articulation-test",
      footprint: [[0, 0], [48, 0], [48, 24], [0, 24]],
      height: 11.5,
      levels: 3,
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
    const solid = createSink();
    const glazing = createSink();
    const result = pushBuildingArchitecture(solid, glazing, input, input.footprint, 11.5);
    const zs = solid.positions.filter((_, index) => index % 3 === 2);

    expect(result.secondaryEntrances).toBe(1);
    expect(Math.max(...zs)).toBeGreaterThan(24.2);
    expect(Math.min(...zs)).toBeLessThan(-0.35);
    expect(zs.filter((z) => z > 24.025).length).toBeGreaterThanOrEqual(6);

    const small = building({
      ...input,
      id: "rear-articulation-small-test",
      footprint: [[0, 0], [10, 0], [10, 9], [0, 9]],
    });
    const smallSolid = createSink();
    const smallGlazing = createSink();
    const smallResult = pushBuildingArchitecture(smallSolid, smallGlazing, small, small.footprint, 11.5);
    expect(smallResult.secondaryEntrances).toBe(0);
  });

  it("keeps merged detail geometry finite and tightly bounded around the footprint", () => {
    const input = building({
      id: "merged-bounds-test",
      footprint: [[0, 0], [48, 0], [48, 24], [0, 24]],
      height: 11.5,
      levels: 3,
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
    const solid = createSink();
    const glazing = createSink();
    pushBuildingArchitecture(solid, glazing, input, input.footprint, 11.5);
    const geometry = buildGeometry(solid);

    expect(geometry.index ? geometry.index.count : geometry.getAttribute("position").count).toBe(solid.triangleCount * 3);
    expect(geometry.boundingSphere).not.toBeNull();
    expect(Number.isFinite(geometry.boundingSphere?.radius ?? NaN)).toBe(true);
    expect(geometry.boundingSphere?.radius ?? Infinity).toBeLessThan(32);
    expect(geometry.boundingSphere?.center.x ?? NaN).toBeGreaterThan(20);
    expect(geometry.boundingSphere?.center.x ?? NaN).toBeLessThan(28);
    expect(geometry.boundingSphere?.center.z ?? NaN).toBeGreaterThan(8);
    expect(geometry.boundingSphere?.center.z ?? NaN).toBeLessThan(16);
    geometry.dispose();
  });
});
