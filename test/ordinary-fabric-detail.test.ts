import { describe, expect, it } from "vitest";
import type { WorldBuilding } from "../src/types/world";
import { createSink } from "../src/game/render/merge";
import { pushBuildingArchitecture } from "../src/game/world/architecture-details";
import { pushBuilding } from "../src/game/world/buildings";
import { ChunkBuilder } from "../src/game/world/chunks";
import { createFrontageIndex } from "../src/game/world/frontage";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";

function architecture(confidence: "explicit" | "inferred" | "fallback" = "explicit"): NonNullable<WorldBuilding["architecture"]> {
  return {
    typology: "small-house",
    opening: "punched",
    groundFloor: "punched",
    trim: "painted-white",
    roofline: "eave",
    entrance: "recessed",
    confidence,
    sourceFlags: 0,
    featureFlags: 0,
  };
}

function building(overrides: Partial<WorldBuilding> = {}): WorldBuilding {
  return {
    id: "ordinary-fabric-fixture",
    footprint: [[0, 0], [12, 0], [12, 9], [0, 9]],
    height: 7.5,
    kind: "residential",
    roof: "gabled",
    material: "brick",
    architecture: architecture(),
    ...overrides,
  };
}

describe("ordinary punched-masonry fabric detail", () => {
  it("anchors the primary entrance to a supplied along-facade position and marks it as mapped OSM evidence", () => {
    const input = building();
    const solid = createSink();
    const glazing = createSink();
    const result = pushBuildingArchitecture(solid, glazing, input, input.footprint, input.height, {
      frontEdgeIndex: 0,
      entranceAlongMeters: -3.2,
    });

    expect(result.entrances).toBe(1);
    expect(result.primaryEntranceAlongMeters).toBeCloseTo(-3.2, 5);
    expect(result.primaryEntranceEvidence).toBe("mapped-osm");
    expect(result.bayPilasters).toBe(0);
    expect(result.windows).toBeGreaterThanOrEqual(3);
    expect(glazing.triangleCount).toBeGreaterThan(0);
  });

  it("clamps an off-corner mapped entrance inside the usable entrance bay instead of producing degenerate trim", () => {
    const input = building();
    const solid = createSink();
    const glazing = createSink();
    const result = pushBuildingArchitecture(solid, glazing, input, input.footprint, input.height, {
      frontEdgeIndex: 0,
      entranceAlongMeters: -100,
    });

    expect(result.primaryEntranceAlongMeters).not.toBeNull();
    expect(Math.abs(result.primaryEntranceAlongMeters!)).toBeLessThan(input.footprint[1]![0] / 2);
    expect(result.primaryEntranceEvidence).toBe("mapped-osm");
    for (let i = 0; i < solid.positions.length; i += 3) {
      expect(Number.isFinite(solid.positions[i]!)).toBe(true);
      expect(Number.isFinite(solid.positions[i + 1]!)).toBe(true);
      expect(Number.isFinite(solid.positions[i + 2]!)).toBe(true);
    }
  });

  it("uses selective recess geometry instead of shallow pilasters for evidence-supported punched fabric and keeps it triangle bounded", () => {
    const supported = building();
    const solid = createSink();
    const glazing = createSink();
    const result = pushBuildingArchitecture(solid, glazing, supported, supported.footprint, supported.height, { frontEdgeIndex: 0 });
    expect(result.bayPilasters).toBe(0);
    expect(result.windows).toBeGreaterThanOrEqual(4);
    expect(solid.triangleCount).toBeLessThanOrEqual(190);
    const selectiveUpper = result.selectiveDepth?.openings.filter((opening) => opening.kind === "punched").length ?? 0;
    expect(glazing.triangleCount).toBe((result.windows - selectiveUpper + (result.selectiveDepth?.openings.length ?? 0)) * 2);

    // Recessed selective jambs/sills produce negative facade-local offsets,
    // while their restrained headers and entry steps still project outward.
    const projected = solid.positions.filter((_, index) => index % 3 === 2 && solid.positions[index - 1]! > 1.5 && solid.positions[index - 1]! < 6.5);
    expect(Math.max(...projected) - Math.min(...projected)).toBeGreaterThan(0.12);

    const fallbackInput = building({ architecture: architecture("fallback") });
    const fallbackSolid = createSink();
    const fallbackGlazing = createSink();
    const fallback = pushBuildingArchitecture(fallbackSolid, fallbackGlazing, fallbackInput, fallbackInput.footprint, fallbackInput.height, { frontEdgeIndex: 0 });
    expect(fallback.bayPilasters).toBe(0);
    expect(fallback.entrances).toBe(0);

    const storefrontInput = building({
      architecture: { ...architecture(), typology: "corner-storefront", groundFloor: "storefront" },
    });
    const storefrontSolid = createSink();
    const storefrontGlazing = createSink();
    const storefront = pushBuildingArchitecture(storefrontSolid, storefrontGlazing, storefrontInput, storefrontInput.footprint, storefrontInput.height, { frontEdgeIndex: 0 });
    expect(storefront.bayPilasters).toBe(0);
  });

  it("preserves the measured input footprint object exactly while compiling frontage-aware building detail", () => {
    const input = building();
    const before = JSON.parse(JSON.stringify(input.footprint)) as unknown;
    const synthetic = emptyWorldSnapshot();
    synthetic.lines.push({ id: "front-walk", points: [[-2, -2], [14, -2]], kind: "path", width: 2 });
    synthetic.points.push({ id: "n12345", position: [3, -0.2], kind: "entrance", tags: { entrance: "main" } });
    const frontage = createFrontageIndex(synthetic);
    const chunks = new ChunkBuilder(128);
    pushBuilding(chunks, input, frontage);
    expect(input.footprint).toEqual(before);
  });
});

describe("frontage entrance anchors", () => {
  it("projects the best mapped entrance onto the chosen edge as a deterministic centered coordinate", () => {
    const synthetic = emptyWorldSnapshot();
    synthetic.lines.push({ id: "south-walk", points: [[-2, -2], [32, -2]], kind: "path", width: 2 });
    synthetic.points.push({ id: "n12345", position: [8, -0.2], kind: "entrance", tags: { entrance: "main" } });
    const index = createFrontageIndex(synthetic);
    const ring: [number, number][] = [[0, 0], [30, 0], [30, 10], [0, 10]];
    const edgeIndex = index.chooseEdgeIndex(ring);
    expect(edgeIndex).toBe(0);
    const anchor = index.chooseEntranceAnchor(ring, edgeIndex!);
    expect(anchor).toBeDefined();
    expect(anchor!.pointId).toBe("n12345");
    expect(anchor!.osmElementId).toBe("n12345");
    expect(anchor!.kind).toBe("main");
    expect(anchor!.alongMeters).toBeCloseTo(8, 5);
    expect(anchor!.centeredAlongMeters).toBeCloseTo(-7, 5);
    expect(index.chooseEntranceAnchor(ring, edgeIndex!)).toEqual(anchor);
  });
});
