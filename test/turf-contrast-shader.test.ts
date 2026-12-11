import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createWorldMaterials } from "../src/game/render/materials";

const materialsSource = readFileSync("src/game/render/materials.ts", "utf8");

type FakeShader = {
  uniforms: Record<string, unknown>;
  vertexShader: string;
  fragmentShader: string;
};

function makeFakeShader(): FakeShader {
  return {
    uniforms: {},
    vertexShader: "#define LAMBERT\n#include <project_vertex>",
    fragmentShader: [
      "#define LAMBERT",
      "#include <lights_lambert_pars_fragment>",
      "#include <color_fragment>",
      "#include <normal_fragment_maps>",
      "vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;",
      "#include <fog_fragment>",
    ].join("\n"),
  };
}

describe("continuous turf contrast shader ownership", () => {
  it("replaces separable value-noise turf octaves with compact simplex gradient kernels at measured cascade scales", () => {
    expect(materialsSource).toContain("float uvaTurfPatchNoise(vec2 worldUv, float cellsPerMeter, vec2 salt)");
    expect(materialsSource).toContain("vec2 middle = x0.x > x0.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0)");
    expect(materialsSource).toContain("w0 * dot(g0, x0) + w1 * dot(g1, x1) + w2 * dot(g2, x2)");
    expect(materialsSource).toContain("uvaTurfPatchNoise(uvaTurfFillUv, 6.3, vec2(4.9, 17.2))");
    expect(materialsSource).toContain("uvaTurfPatchNoise(uvaTurfSwardUv, 1.28, vec2(18.4, 6.2))");
    expect(materialsSource).toContain("uvaTurfPatchNoise(uvaTurfFillUv, 0.28, vec2(23.1, 8.8))");
    expect(materialsSource).not.toContain("uvaTurfClumpNoise = uvaValueNoise");
    expect(materialsSource).not.toContain("uvaTurfSwardNoise = uvaValueNoise");
    expect(materialsSource).not.toContain("uvaTurfMeadowNoise = uvaValueNoise");
  });

  it("keeps continuous detail active while filtering each signed octave by pixel integration rather than the across-axis alone", () => {
    expect(materialsSource).toContain("float uvaTurfPixelPitch = sqrt(max(uvaTurfPixelPitchX * uvaTurfPixelPitchY, 0.0000001))");
    expect(materialsSource).toContain("float uvaTurfPixelIntegrationFade(float cellMeters, float pixelPitchX, float pixelPitchY)");
    expect(materialsSource).toContain("float uvaTurfSincIntegration(float ratio)");
    expect(materialsSource).toContain("Eighth-order even Taylor expansion of the central sinc lobe");
    expect(materialsSource).toContain("uvaTurfPixelIntegrationFade(1.0 / 6.3, uvaTurfPixelPitchX, uvaTurfPixelPitchY)");
    expect(materialsSource).toContain("uvaTurfPixelIntegrationFade(1.0 / 1.28, uvaTurfPixelPitchX, uvaTurfPixelPitchY)");
    expect(materialsSource).toContain("uvaTurfPixelIntegrationFade(1.0 / 0.28, uvaTurfPixelPitchX, uvaTurfPixelPitchY)");
    expect(materialsSource).toContain("uvaTurfPixelIntegrationFade(1.0 / 63.0, uvaTurfPixelPitchX, uvaTurfPixelPitchY)");
    expect(materialsSource).not.toContain("uvaTurfAcrossPixelPitch");
    expect(materialsSource).toContain("uvaTurfClumpCentered = uvaTurfClumpNoise * uvaTurfClumpFade * 1.0");
    expect(materialsSource).toContain("uvaTurfSwardCentered = uvaTurfSwardNoise * uvaTurfSwardFade * 1.0");
    expect(materialsSource).toContain("uvaTurfMeadowCentered = uvaTurfMeadowNoise * uvaTurfMeadowFade * 1.2");
    expect(materialsSource).toContain("uvaTurfFiberCentered * 0.17");
    expect(materialsSource).toContain("uvaTurfClumpCentered * 0.16");
    expect(materialsSource).toContain("uvaTurfSwardCentered * 0.095");
    expect(materialsSource).toContain("uvaTurfMeadowCentered * 0.082");
    expect(materialsSource).toContain("uvaTurfGrainCentered * 0.076");
  });

  it("preserves the authored 5.4 m mowing-pass response and near-carrier division of ownership", () => {
    expect(materialsSource).toContain("/ 5.4 + mod(uvaLawnPanelIndex, 2.0) * 0.5");
    expect(materialsSource).toContain("uvaVegetationColor *= vec3(1.0 + uvaLawnMowing * 0.046, 1.0 + uvaLawnMowing * 0.04, 1.0 + uvaLawnMowing * 0.027)");
    expect(materialsSource).toContain("uvaTurfFiberDash(uvaTurfP, 27.0, vec2(4.1, 9.3))");
    expect(materialsSource).toContain("uvaTurfFiberDash(uvaTurfP, 37.5, vec2(11.7, 3.4))");
    expect(materialsSource).toContain("uvaValueNoise(uvaTurfFillUv * 48.0 + vec2(9.4, 2.2))");
  });

  it("compiles inside the shared material without disturbing exact non-turf owner branches", () => {
    const materials = createWorldMaterials();
    // NCMESH2 deliberately adds exactly one opt-in aggregate metal-mesh-fill
    // material; turf ownership remains inside the shared solid material.
    expect(materials.all).toHaveLength(7);
    const shader = makeFakeShader();
    (materials.solid.onBeforeCompile as unknown as (parameters: FakeShader, renderer: null) => void)(shader, null);
    expect(shader.fragmentShader).toContain("uvaTurfPatchNoise");
    expect(shader.fragmentShader).toContain("uvaTurfSimplexGradient");
    expect(shader.fragmentShader).toContain("uvaCentralPaverLane");
    expect(shader.fragmentShader).toContain("uvaCurvedBluestoneLane");
    expect(shader.fragmentShader).toContain("uvaCommerceBrickMask");
    expect(shader.fragmentShader).toContain("uvaCommerceSlabMask");
    expect(shader.fragmentShader).toContain("uvaCommerceRetainingMask");
    materials.dispose();
  });
});
