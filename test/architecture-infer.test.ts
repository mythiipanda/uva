import { describe, expect, it } from "vitest";
import type { Vec2 } from "../src/types/world";
import { ARCHITECTURE_FEATURE_AWNING, ARCHITECTURE_SOURCE_CONTEXT, ARCHITECTURE_SOURCE_LEVELS, ARCHITECTURE_SOURCE_MANUAL } from "../src/types/world";
import { inferBuildingArchitecture, type ArchitectureInferenceInput } from "../scripts/lib/architecture-infer";

function rect(cx: number, cz: number, width: number, depth: number): Vec2[] {
  const x0 = cx - width / 2;
  const x1 = cx + width / 2;
  const z0 = cz - depth / 2;
  const z1 = cz + depth / 2;
  return [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
}

function input(overrides: Partial<ArchitectureInferenceInput>): ArchitectureInferenceInput {
  return {
    id: "w1",
    tags: { building: "yes" },
    kind: "other",
    roof: "flat",
    material: "unknown",
    footprint: rect(0, 0, 12, 9),
    height: 8,
    ...overrides,
  };
}

describe("ordinary building architecture inference", () => {
  it("lets parking amenity evidence override a misleading academic building tag", () => {
    const result = inferBuildingArchitecture(input({
      tags: { building: "university", amenity: "parking", "building:levels": "5", name: "Central Grounds Parking Garage" },
      kind: "academic",
      material: "brick",
      footprint: rect(-359, 83, 62, 42),
      height: 16,
      levels: 5,
    }));

    expect(result.typology).toBe("parking");
    expect(result.opening).toBe("garage");
    expect(result.groundFloor).toBe("garage-open");
    expect(result.roofline).toBe("deck-edge");
    expect(result.confidence).toBe("explicit");
    expect(result.floorPitch).toBeCloseTo(3.2);
    expect(result.sourceFlags & ARCHITECTURE_SOURCE_LEVELS).not.toBe(0);
  });

  it("keeps service plants utilitarian and sparse", () => {
    const result = inferBuildingArchitecture(input({
      tags: { building: "service", name: "Newcomb Road Chiller Plant" },
      kind: "service",
      material: "concrete",
      footprint: rect(-280, 40, 24, 16),
      height: 5,
    }));

    expect(result.typology).toBe("utilitarian");
    expect(result.opening).toBe("sparse");
    expect(result.groundFloor).toBe("service");
    expect(result.trim).toBe("none");
    expect(result.entrance).toBe("service");
    expect(result.confidence).toBe("explicit");
  });

  it("infers narrow Corner-row storefronts from context without inventing awnings", () => {
    const result = inferBuildingArchitecture(input({
      tags: { building: "yes" },
      kind: "other",
      material: "brick",
      footprint: rect(318, -142, 13, 10),
      height: 8.5,
    }));

    expect(result.typology).toBe("corner-storefront");
    expect(result.opening).toBe("storefront");
    expect(result.groundFloor).toBe("storefront");
    expect(result.entrance).toBe("storefront");
    expect(result.confidence).toBe("inferred");
    expect(result.sourceFlags & ARCHITECTURE_SOURCE_CONTEXT).not.toBe(0);
    expect(result.featureFlags & ARCHITECTURE_FEATURE_AWNING).toBe(0);
  });

  it("uses contained retail POI evidence for larger Corner row blocks", () => {
    const withoutEvidence = inferBuildingArchitecture(input({
      tags: { building: "yes" },
      kind: "other",
      material: "brick",
      footprint: rect(271, -74, 38, 42),
      height: 11,
    }));
    const withEvidence = inferBuildingArchitecture(input({
      tags: { building: "yes" },
      kind: "other",
      material: "brick",
      footprint: rect(271, -74, 38, 42),
      height: 11,
      retailEvidence: true,
    }));

    expect(withoutEvidence.typology).toBe("generic");
    expect(withEvidence.typology).toBe("corner-storefront");
    expect(withEvidence.confidence).toBe("inferred");
    expect(withEvidence.featureFlags & ARCHITECTURE_FEATURE_AWNING).toBe(0);
  });

  it("uses compact manual overrides for high-value ordinary UVA fabric", () => {
    const campbell = inferBuildingArchitecture(input({
      id: "w44528176",
      tags: { building: "university", name: "Campbell Hall" },
      kind: "academic",
      material: "brick",
      footprint: rect(-51, 354, 54, 35),
      height: 13,
    }));

    expect(campbell.typology).toBe("postwar-modern");
    expect(campbell.opening).toBe("ribbon");
    expect(campbell.confidence).toBe("manual");
    expect(campbell.sourceFlags & ARCHITECTURE_SOURCE_MANUAL).not.toBe(0);
  });

  it("uses Central Grounds context cautiously for ordinary academic fabric", () => {
    const result = inferBuildingArchitecture(input({
      tags: { building: "university" },
      kind: "academic",
      roof: "hipped",
      material: "brick",
      footprint: rect(-35, -150, 55, 14),
      height: 8.6,
    }));

    expect(["terrace-range", "jeffersonian", "classical-academic"]).toContain(result.typology);
    expect(result.confidence).toBe("inferred");
    expect(result.trim).toBe("painted-white");
    expect(result.sourceFlags & ARCHITECTURE_SOURCE_CONTEXT).not.toBe(0);
  });

  it("curates Central Grounds landmark facade grammar without inventing amphitheatre fenestration", () => {
    const cases = [
      ["w339366929", "classical-academic", "punched", "recessed"],
      ["w44528133", "classical-academic", "punched", "portico"],
      ["w44528512", "classical-academic", "punched-large", "recessed"],
      ["w44528583", "classical-academic", "blank", "none"],
    ] as const;
    for (const [id, typology, opening, entrance] of cases) {
      const result = inferBuildingArchitecture(input({
        id,
        tags: { building: "university" },
        kind: "academic",
        roof: "hipped",
        material: "brick",
        footprint: rect(-140, 335, 50, 35),
      }));
      expect(result.typology).toBe(typology);
      expect(result.opening).toBe(opening);
      expect(result.entrance).toBe(entrance);
      expect(result.confidence).toBe("manual");
      expect(result.sourceFlags & ARCHITECTURE_SOURCE_MANUAL).not.toBe(0);
    }
  });

  it("treats Hotels A-F as low-scale terrace-range fabric", () => {
    for (const id of ["w44528211", "w44528561", "w44528636", "w44528358", "w44528089", "w44528648"]) {
      const result = inferBuildingArchitecture(input({
        id,
        tags: { building: "university" },
        kind: "academic",
        roof: "hipped",
        material: "brick",
        footprint: rect(-100, 80, 22, 13),
        height: 6.5,
      }));
      expect(result.typology).toBe("terrace-range");
      expect(result.opening).toBe("punched");
      expect(result.roofline).toBe("eave");
      expect(result.confidence).toBe("manual");
    }
  });

  it("keeps South Lawn brick academic fabric classical instead of mislocating the Campbell arts precinct", () => {
    const southLawn = inferBuildingArchitecture(input({
      tags: { building: "university" },
      kind: "academic",
      roof: "hipped",
      material: "brick",
      footprint: rect(-35, 350, 34, 24),
      height: 13,
    }));
    const nearButOutsideCampbellArts = inferBuildingArchitecture(input({
      tags: { building: "university" },
      kind: "academic",
      roof: "hipped",
      material: "brick",
      footprint: rect(-44, -250, 30, 18),
      height: 9,
    }));

    expect(southLawn.typology).toBe("classical-academic");
    expect(southLawn.confidence).toBe("inferred");
    expect(nearButOutsideCampbellArts.typology).not.toBe("postwar-modern");
  });

  it("curates all-Grounds engineering, residential, and athletic target fabric", () => {
    const cases = [
      ["r330904", "georgian-revival", "punched", "recessed", "eave"],
      ["w44528325", "georgian-revival", "punched", "portico", "eave"],
      ["w44528451", "contemporary", "punched", "canopy", "modern-band"],
      ["w210899372", "residential-college", "punched", "none", "eave"],
      ["w339417462", "residential-college", "punched", "none", "eave"],
      ["w44528309", "athletic", "blank", "athletic-gate", "none"],
      ["w44528462", "athletic", "storefront", "canopy", "modern-band"],
    ] as const;
    for (const [id, typology, opening, entrance, roofline] of cases) {
      const result = inferBuildingArchitecture(input({
        id,
        tags: { building: "yes" },
        kind: id === "w210899372" || id === "w339417462" ? "residential" : id === "w44528309" || id === "w44528462" ? "athletics" : "academic",
        roof: "hipped",
        material: "brick",
        footprint: rect(-600, 300, 42, 28),
        height: 12,
      }));
      expect(result.typology).toBe(typology);
      expect(result.opening).toBe(opening);
      expect(result.entrance).toBe(entrance);
      expect(result.roofline).toBe(roofline);
      expect(result.confidence).toBe("manual");
      expect(result.sourceFlags & ARCHITECTURE_SOURCE_MANUAL).not.toBe(0);
    }
  });

  it("curates Commerce precinct facade grammar while leaving custom massing to the landmark overlay", () => {
    const cases = [
      ["w44528563", "classical-academic", "punched", "punched", "portico", "cornice", 3.45],
      ["w341343965", "classical-academic", "punched", "arcade", "recessed", "cornice", 3.55],
      ["w1290085119", "classical-academic", "punched", "punched", "portico", "cornice", 3.55],
      ["w1290085120", "classical-academic", "punched-large", "punched", "recessed", "cornice", 4.1],
    ] as const;
    for (const [id, typology, opening, groundFloor, entrance, roofline, floorPitch] of cases) {
      const result = inferBuildingArchitecture(input({
        id,
        tags: { building: "university" },
        kind: "academic",
        roof: "hipped",
        material: "brick",
        footprint: rect(-30, 320, 42, 30),
        height: 12,
      }));
      expect(result.typology).toBe(typology);
      expect(result.opening).toBe(opening);
      expect(result.groundFloor).toBe(groundFloor);
      expect(result.entrance).toBe(entrance);
      expect(result.roofline).toBe(roofline);
      expect(result.floorPitch).toBeCloseTo(floorPitch);
      expect(result.confidence).toBe("manual");
      expect(result.sourceFlags & ARCHITECTURE_SOURCE_MANUAL).not.toBe(0);
    }
  });

  it("falls back conservatively for weakly tagged ordinary buildings", () => {
    const result = inferBuildingArchitecture(input({
      tags: { building: "yes" },
      kind: "other",
      footprint: rect(650, 420, 14, 10),
      height: 7.4,
    }));

    expect(result.typology).toBe("generic");
    expect(result.opening).toBe("sparse");
    expect(result.trim).toBe("none");
    expect(result.roofline).toBe("none");
    expect(result.confidence).toBe("fallback");
  });

  it("is deterministic for identical OSM evidence", () => {
    const sample = input({
      id: "w44528258",
      tags: { building: "commercial", shop: "yes", name: "Corner Building" },
      kind: "commercial",
      material: "brick",
      footprint: rect(312, -126, 28, 14),
      height: 9.6,
    });
    expect(inferBuildingArchitecture(sample)).toEqual(inferBuildingArchitecture(sample));
  });
});
