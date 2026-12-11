import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createWorldMaterials } from "../src/game/render/materials";
import { FACADE_SHADER_OPENING_GRIDS } from "../src/game/world/architecture/profiles";

const materialsSource = readFileSync("src/game/render/materials.ts", "utf8");
const proofSource = readFileSync("scripts/proof-facade-opening-ownership.mjs", "utf8");

describe("facade opening ownership shader contract", () => {
  it("decodes exact 64-entry opening metadata and a two-state variant seed", () => {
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
    expect(shader.fragmentShader).toContain("uvaSeedUnit = clamp(uvaMeta, 0.0, 1.0);");
    expect(shader.fragmentShader).toContain("return vec4(3.55, 3.25, 1.05, 1.8);");
    expect(shader.fragmentShader).toContain("return vec4(3.55, 3.5, 1.15, 2.0);");
    expect(FACADE_SHADER_OPENING_GRIDS.length).toBeLessThanOrEqual(64);
    materials.dispose();
  });

  it("uses one exact aperture center and subdued backing/casing rather than saturated cyan slits", () => {
    expect(materialsSource).toContain("float uvaCenterY = 1.76;");
    expect(materialsSource).toContain("uvaBackingInteriorBase = vec3(");
    expect(materialsSource).toContain("GLASS_RESPONSE_CALIBRATION.backingInteriorRed");
    expect(materialsSource).toContain("uvaBackingEdgeFade");
    expect(materialsSource).toContain("uvaCasingColor");
    expect(materialsSource).toContain("(1.0 - uvaGeometricOpeningOwner)");
    expect(materialsSource).not.toContain("vec3(0.018, 0.05, 0.072)");
    expect(materialsSource).toContain("uvaOpeningFill * uvaShaderOpeningScale");
    expect(materialsSource).not.toContain("uvaWindowLines * 0.065 * uvaOpeningActive * uvaShaderOpeningScale");
  });

  it("captures the fixed MAT6 acceptance coordinates, crop metrics, Vulkan lane, and ownership cost gates", () => {
    for (const text of [
      '"close-new-cabell-brick"',
      '"mid-cobb-commerce-brick"',
      '"distant-central-lawn-commerce"',
      "-135.0",
      "370.0",
      "-130.9",
      "360.1",
      "29.0",
      "306.0",
      "38.0",
      "328.0",
      "-66.0",
      "156.0",
      "-55.0",
      "285.0",
      "verticalLineStripeEnergyMean",
      "midVerticalLineStripeMeanReductionAtLeast",
      "midVerticalJointRunMeanReductionAtLeast",
      "closeBrickDetailRetentionRatioAtLeast",
      "rendererTriangleDeltaByView",
      "consoleErrors",
      "pageErrors",
      "collisionViolations",
    ]) {
      expect(proofSource).toContain(text);
    }
    expect(proofSource).toContain('LOCK_DIR = "/tmp/uva-browser-proof.lock"');
    expect(proofSource).toContain('LANE_ID = "mat7-opening-ownership"');
    expect(proofSource).toContain('"--use-angle=vulkan"');
    expect(proofSource).toContain("triangle increase at most 2%");
  });
});
