import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  applyStylizedLighting,
  brickMidBandWeight,
  brickMidToneAt,
  createWorldMaterials,
  estimateNoonShadeDiffuseRatio,
  glassOpeningLuminanceVariation,
  MATERIAL_RESPONSE_CALIBRATION,
  turfCompressionAmount,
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
      "#include <normal_fragment_maps>",
      "vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;",
      "#include <fog_fragment>",
    ].join("\n"),
  };
}

function compileForTest(material: THREE.MeshLambertMaterial, shader: FakeShader): void {
  (material.onBeforeCompile as unknown as (parameters: FakeShader, renderer: null) => void)(shader, null);
}

describe("MATSH1 physical material light response", () => {
  it("keeps the noon shaded-to-sunlit diffuse ratio in a bounded outdoor physical band", () => {
    const ratio = estimateNoonShadeDiffuseRatio();
    expect(ratio).toBeGreaterThanOrEqual(0.2);
    expect(ratio).toBeLessThanOrEqual(0.35);
    expect(ratio).toBeCloseTo(0.2585, 3);
    expect(MATERIAL_RESPONSE_CALIBRATION.shadeIndirectBoost).toBeLessThan(0.3);
    expect(MATERIAL_RESPONSE_CALIBRATION.shadeIndirectBoost).toBeGreaterThan(0.15);

    const material = new THREE.MeshLambertMaterial();
    applyStylizedLighting(material, "none");
    const shader = makeFakeShader();
    compileForTest(material, shader);
    expect(shader.fragmentShader).toContain("* (0.24 + uvaGoldenAmount * 0.05)");
    expect(shader.fragmentShader).toContain("uvaGoldenAmount");
    expect(shader.fragmentShader).toContain("uvaShadeDaylight");
    expect(shader.fragmentShader).toContain("uvaIndirect *= 1.0 - uvaSkyOcclusion");
    material.dispose();
  });

  it("uses a clamped, depth- and distance-faded analytic sky-visibility term rather than uniform AO", () => {
    const material = new THREE.MeshLambertMaterial();
    applyStylizedLighting(material, "full");
    const shader = makeFakeShader();
    compileForTest(material, shader);

    expect(shader.fragmentShader).toContain("uvaColonnadeDepthOcclusion");
    expect(shader.fragmentShader).toContain("uvaDownFacingSurface");
    expect(shader.fragmentShader).toContain("uvaBaseContact");
    expect(shader.fragmentShader).toContain("uvaCapitalContact");
    expect(shader.fragmentShader).toContain("uvaFacadeBaseContact");
    expect(shader.fragmentShader).toContain("uvaContactDistanceFade");
    expect(shader.fragmentShader).toContain("uvaSkyOcclusion = clamp");
    expect(shader.fragmentShader).toContain("1.0 - smoothstep(45.0, 120.0, uvaDetailDistance)");
    expect(shader.fragmentShader).not.toContain("uniformAoBand");
    expect(shader.fragmentShader).not.toContain("aoMap");
    material.dispose();
  });

  it("exactly clamps the brick mid-band octave outside its pixel-pitch enclosure", () => {
    expect(brickMidBandWeight(0)).toBe(0);
    expect(brickMidBandWeight(0.019999)).toBe(0);
    expect(brickMidBandWeight(0.02)).toBe(0);
    expect(brickMidBandWeight(0.065)).toBeCloseTo(1, 8);
    expect(brickMidBandWeight(0.3)).toBeCloseTo(1, 8);
    expect(brickMidBandWeight(0.6)).toBe(0);
    expect(brickMidBandWeight(0.9)).toBe(0);
    expect(brickMidBandWeight(0.1)).toBeGreaterThan(0);
    expect(brickMidBandWeight(0.45)).toBeGreaterThan(0);
    expect(brickMidBandWeight(0.45)).toBeLessThan(1);
  });

  it("keeps the brick mid-range tone carrier zero-mean within albedo drift tolerance", () => {
    let sum = 0;
    let samples = 0;
    let minimum = Infinity;
    let maximum = -Infinity;
    // Exact whole numbers of both cluster/wave periods: 7.2 m is ten 0.72 m
    // unit-cluster periods and 2.46 m is ten 0.246 m three-course periods.
    for (let ix = 0; ix < 240; ix += 1) {
      for (let iy = 0; iy < 240; iy += 1) {
        const value = brickMidToneAt((ix / 240) * 7.2, (iy / 240) * 2.46);
        sum += value;
        samples += 1;
        minimum = Math.min(minimum, value);
        maximum = Math.max(maximum, value);
      }
    }
    const mean = sum / samples;
    expect(Math.abs(mean)).toBeLessThan(0.004);
    expect(maximum - minimum).toBeGreaterThan(0.06);
    expect(maximum - minimum).toBeLessThan(0.16);
  });

  it("compresses triangle-interpolated turf color outside the Lawn corridor while preserving stronger Lawn compression", () => {
    expect(turfCompressionAmount(1, 1, 0)).toBeCloseTo(MATERIAL_RESPONSE_CALIBRATION.turfCompressionOffLawn, 8);
    expect(turfCompressionAmount(1, 1, 0)).toBeGreaterThan(0.6);
    expect(turfCompressionAmount(1, 1, 1)).toBeCloseTo(MATERIAL_RESPONSE_CALIBRATION.turfCompressionLawn, 8);
    expect(turfCompressionAmount(1, 1, 1)).toBeGreaterThan(turfCompressionAmount(1, 1, 0));
    expect(turfCompressionAmount(0.5, 1, 0)).toBeCloseTo(MATERIAL_RESPONSE_CALIBRATION.turfCompressionOffLawn * 0.5, 8);
    expect(turfCompressionAmount(1, 0, 0)).toBe(0);
  });

  it("uses deterministic restrained per-opening glass luminance and reflectance variation", () => {
    expect(glassOpeningLuminanceVariation(0)).toBeCloseTo(0.92, 8);
    expect(glassOpeningLuminanceVariation(0.5)).toBeCloseTo(1, 8);
    expect(glassOpeningLuminanceVariation(1)).toBeCloseTo(1.08, 8);
    expect(glassOpeningLuminanceVariation(0.37)).toBe(glassOpeningLuminanceVariation(0.37));
    expect(glassOpeningLuminanceVariation(0.37)).not.toBe(glassOpeningLuminanceVariation(0.38));
    let mean = 0;
    for (let i = 0; i <= 1000; i += 1) mean += glassOpeningLuminanceVariation(i / 1000);
    expect(mean / 1001).toBeCloseTo(1, 3);

    const materials = createWorldMaterials();
    const shader = makeFakeShader();
    compileForTest(materials.window, shader);
    expect(shader.fragmentShader).toContain("uvaGlassOpeningSeed");
    expect(shader.fragmentShader).toContain("uvaGlassOpeningReflectance");
    expect(shader.fragmentShader).toContain("uvaGlassOpeningLuminance");
    expect(shader.fragmentShader).toContain("uvaWindowCell");
    expect(shader.fragmentShader).toContain("uvaGlassOrientationSalt");
    materials.dispose();
  });
});
