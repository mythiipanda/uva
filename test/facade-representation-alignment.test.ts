import { describe, expect, it } from "vitest";
import type { WorldBuilding } from "../src/types/world";
import { createWorldMaterials } from "../src/game/render/materials";
import { createSink } from "../src/game/render/merge";
import {
  geometricOpeningGridPhase,
  pushBuildingArchitecture,
  usesEvidenceBackedGeometricOpenings,
} from "../src/game/world/architecture-details";
import {
  encodeFacadeShaderMeta,
  FACADE_SHADER_OPENING_GRIDS,
  facadeShaderOpeningGridIndex,
  resolveFacade,
} from "../src/game/world/architecture/profiles";

function architecture(overrides: Partial<NonNullable<WorldBuilding["architecture"]>>): NonNullable<WorldBuilding["architecture"]> {
  return {
    typology: "georgian-revival",
    opening: "punched",
    groundFloor: "punched",
    trim: "painted-white",
    roofline: "eave",
    entrance: "recessed",
    confidence: "explicit",
    sourceFlags: 0,
    featureFlags: 0,
    ...overrides,
  };
}

function dormitory(id: string, footprint: WorldBuilding["footprint"], height: number): WorldBuilding {
  return {
    id,
    footprint,
    height,
    kind: "residential",
    roof: "gabled",
    material: "brick",
    architecture: architecture({}),
  };
}

function glazingFitsFloorPitch(glazingPositions: readonly number[], floorPitch: number, centerY = 1.76, halfHeight = 0.73): boolean {
  const ys = glazingPositions.filter((_, index) => index % 3 === 1);
  return ys.every((y) => {
    for (let floor = 0; floor < 8; floor += 1) {
      if (Math.abs(Math.abs(y - (centerY + floor * floorPitch)) - halfHeight) < 1e-3) return true;
    }
    return false;
  });
}

describe("facade representation alignment", () => {
  it("encodes the measured Georgian floor and bay pitch pair exactly", () => {
    const index = facadeShaderOpeningGridIndex(3.1, 2.75, 0.84, 1.46);
    expect(FACADE_SHADER_OPENING_GRIDS[index]).toEqual({
      floorPitch: 3.1,
      bayPitch: 2.75,
      windowWidth: 0.84,
      windowHeight: 1.46,
    });

    const facade = resolveFacade(dormitory("w44528094", [[0, 0], [12, 0], [12, 9], [0, 9]], 14.1));
    const meta = encodeFacadeShaderMeta(facade, "brick", 14.1, 2);
    expect(Math.floor(meta / 131072) % 64).toBe(index);
  });

  it("uses centered-grid phase zero for an odd bay count and half pitch for an even bay count", () => {
    const evenLength = 12.82;
    const oddLength = 13.8;
    const evenRing: WorldBuilding["footprint"] = [[0, 0], [evenLength, 0], [evenLength, 9], [0, 9]];
    const oddRing: WorldBuilding["footprint"] = [[0, 0], [oddLength, 0], [oddLength, 9], [0, 9]];
    const input = dormitory("w44528094", evenRing, 14.1);

    expect(geometricOpeningGridPhase(input, evenRing, evenLength)).toBeCloseTo(1.375, 6);
    expect(geometricOpeningGridPhase(input, oddRing, oddLength)).toBeCloseTo(0, 6);
  });

  it("pins cohort and non-cohort punched geometric floors to the same exact shader pitch", () => {
    const footprint: WorldBuilding["footprint"] = [[0, 0], [12, 0], [12, 9], [0, 9]];
    const cohort = dormitory("w44528094", footprint, 14.1);
    const nonCohort = dormitory("non-cohort-same-shape", footprint, 14.1);
    expect(usesEvidenceBackedGeometricOpenings(cohort)).toBe(true);
    expect(usesEvidenceBackedGeometricOpenings(nonCohort)).toBe(false);

    for (const input of [cohort, nonCohort]) {
      const solid = createSink();
      const glazing = createSink();
      const result = pushBuildingArchitecture(solid, glazing, input, footprint, 14.1, {
        skipEntrance: true,
        skipRoofline: true,
      });
      expect(result.windows).toBeGreaterThan(0);
      expect(glazingFitsFloorPitch(glazing.positions, 3.1)).toBe(true);
    }
  });

  it("compiles the facade shader with the exact opening-grid table and unified metadata radix", () => {
    const materials = createWorldMaterials();
    const shader = {
      vertexShader: "",
      fragmentShader: [
        "#include <lights_lambert_pars_fragment>",
        "#include <color_fragment>",
        "vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;",
        "#include <fog_fragment>",
      ].join("\n"),
      uniforms: {},
    };
    materials.solid.onBeforeCompile(shader as never, null as never);

    expect(shader.fragmentShader).toContain("uvaOpeningGridIndex = uvaMetaField(uvaMeta, 64.0);");
    expect(shader.fragmentShader).toContain("return vec4(3.1, 2.75, 0.84, 1.46);");
    expect(shader.fragmentShader).toContain("uvaAlignedPunched");
    expect(shader.fragmentShader).toContain("uvaSuppressProceduralOpenings");
    expect(shader.fragmentShader).not.toContain("uvaFacadeFloorPitch");
    materials.dispose();
  });
});
