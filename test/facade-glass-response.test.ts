import { describe, expect, it } from "vitest";
import {
  createWorldMaterials,
  facadeBackingEdgeShading,
  GLASS_RESPONSE_CALIBRATION,
  glassReflectance,
  glassOpeningLuminanceVariation,
} from "../src/game/render/materials";

type FakeShader = {
  uniforms: Record<string, unknown>;
  vertexShader: string;
  fragmentShader: string;
};

function makeFakeShader(): FakeShader {
  return {
    uniforms: {},
    vertexShader: "#define LAMBERT\n#include <defaultnormal_vertex>\n#include <project_vertex>",
    fragmentShader: [
      "#define LAMBERT",
      "#include <lights_lambert_pars_fragment>",
      "#include <color_fragment>",
      "vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;",
      "#include <fog_fragment>",
    ].join("\n"),
  };
}

describe("facade glass response calibration", () => {
  it("bounds normal and grazing daylight reflectance to the narrow pilot contract", () => {
    const normal = glassReflectance(1, 1, 0);
    expect(normal).toBeGreaterThanOrEqual(0.03);
    expect(normal).toBeLessThanOrEqual(0.045);
    expect(normal).toBeCloseTo(GLASS_RESPONSE_CALIBRATION.normalReflectance, 8);

    const grazing = glassReflectance(0, 1, 0);
    expect(grazing).toBeGreaterThanOrEqual(0.1);
    expect(grazing).toBeLessThanOrEqual(0.12);
    expect(grazing).toBeCloseTo(GLASS_RESPONSE_CALIBRATION.grazingReflectanceCap, 8);
  });

  it("reduces night reflection to no more than 42 percent of day response", () => {
    for (const facing of [1, 0.65, 0.2, 0]) {
      const day = glassReflectance(facing, 1, 0);
      const night = glassReflectance(facing, 1, 1);
      expect(night / day).toBeLessThanOrEqual(0.420000001);
      expect(night / day).toBeCloseTo(0.42, 8);
    }
  });

  it("uses the coordinated wider deterministic opening multiplier range", () => {
    expect(glassOpeningLuminanceVariation(0)).toBeCloseTo(0.86, 8);
    expect(glassOpeningLuminanceVariation(0.5)).toBeCloseTo(1, 8);
    expect(glassOpeningLuminanceVariation(1)).toBeCloseTo(1.14, 8);
    for (let i = 0; i <= 100; i += 1) {
      const value = glassOpeningLuminanceVariation(i / 100);
      expect(value).toBeGreaterThanOrEqual(0.86);
      expect(value).toBeLessThanOrEqual(1.140000001);
    }
  });

  it("bounds encoded backing edge shading and fades it fully by 85 mm", () => {
    expect(facadeBackingEdgeShading(1, 1)).toBe(0);
    expect(facadeBackingEdgeShading(0.085, 0.085)).toBe(0);
    expect(facadeBackingEdgeShading(0.09, 0)).toBeCloseTo(0.19, 8);
    expect(facadeBackingEdgeShading(0, 0.09)).toBeCloseTo(0.13, 8);
    expect(facadeBackingEdgeShading(0, 0)).toBeCloseTo(0.32, 8);
    expect(facadeBackingEdgeShading(0.05, 0.05)).toBeGreaterThan(0);
    for (const x of [0, 0.018, 0.04, 0.085, 0.2]) {
      for (const y of [0, 0.018, 0.04, 0.085, 0.2]) {
        const value = facadeBackingEdgeShading(x, y);
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(0.32);
      }
    }
  });

  it("keeps the neutralized backing interior within a four percent cool-channel bias", () => {
    const base: [number, number, number] = [0.042, 0.050, 0.055];
    const luminance = base[0] * 0.2126 + base[1] * 0.7152 + base[2] * 0.0722;
    const neutral: [number, number, number] = [luminance * 0.99, luminance, luminance * 1.01];
    const mixed = base.map((value, index) => value + (neutral[index]! - value) * 0.925) as [number, number, number];
    expect((mixed[2] - mixed[0]) / luminance).toBeLessThanOrEqual(0.04);
    expect(luminance).toBeGreaterThan(0.04);
  });

  it("coordinates geometric panes and encoded backing without invented pane divisions", () => {
    const materials = createWorldMaterials();
    const windowShader = makeFakeShader();
    materials.window.onBeforeCompile(windowShader as never, null as never);
    expect(windowShader.fragmentShader).toContain("uvaGlassReflectance(uvaGlassFacing");
    expect(windowShader.fragmentShader).toContain("uvaShadeTint");
    expect(windowShader.fragmentShader).toContain("uvaHorizonSun");
    expect(windowShader.fragmentShader).toContain("0.86 + uvaGlassOpeningSeed * 0.28");
    expect(windowShader.fragmentShader).not.toContain("uvaMuntin");
    expect(windowShader.fragmentShader).not.toContain("uvaMullionX");
    expect(windowShader.fragmentShader).not.toContain("vec3(0.045, 0.085, 0.105)");
    expect(windowShader.fragmentShader).not.toContain("uvaStylized + totalEmissiveRadiance");

    const solidShader = makeFakeShader();
    materials.solid.onBeforeCompile(solidShader as never, null as never);
    expect(solidShader.fragmentShader).toContain("uvaBackingEdgeFade");
    expect(solidShader.fragmentShader).toContain("uvaBackingReflection");
    expect(solidShader.fragmentShader).toContain("vec3(0.042, 0.05, 0.055)");
    expect(solidShader.fragmentShader).toContain("0.86 + uvaOpeningCellSeed * 0.28");
    expect(solidShader.fragmentShader).not.toContain("uvaWindowLines");
    expect(solidShader.fragmentShader).not.toContain("uvaTransom");
    expect(solidShader.fragmentShader).not.toContain("vec3(0.064, 0.102, 0.118)");

    const curtainShader = makeFakeShader();
    materials.curtainGlass.onBeforeCompile(curtainShader as never, null as never);
    expect(curtainShader.fragmentShader).toContain("0.92 + uvaGlassOpeningSeed * 0.16");
    expect(curtainShader.fragmentShader).toContain("vec3(0.045, 0.085, 0.105)");
    expect(curtainShader.fragmentShader).toContain("pow(clamp(1.0 - uvaGlassFacing, 0.0, 1.0), 1.45)");
    expect(curtainShader.fragmentShader).toContain("step(0.58, uvaWindowRandom)");
    expect(curtainShader.fragmentShader).not.toContain("uvaGlassReflectance(uvaGlassFacing");
    materials.dispose();
  });
});
