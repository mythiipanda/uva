import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  applyStylizedLighting,
  ATMOSPHERE_UNIFORMS,
  MATERIAL_RESPONSE_CALIBRATION,
} from "../src/game/render/materials";
import { herringbonePaverPixel, LAWN_COLONNADE_HERRINGBONE_MODEL } from "../src/game/world/landmarks/lawn";
import { lotlIllumination } from "../src/game/world/lotl-installation";
import { SkyRig } from "../src/game/world/sky";

type FakeShader = {
  uniforms: Record<string, unknown>;
  vertexShader: string;
  fragmentShader: string;
};

function compileForTest(material: THREE.MeshLambertMaterial, shader: FakeShader): void {
  (material.onBeforeCompile as unknown as (parameters: FakeShader, renderer: null) => void)(shader, null);
}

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

function linearChannel(byteValue: number): number {
  const c = byteValue / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linearLuminance(rgb: readonly [number, number, number]): number {
  return linearChannel(rgb[0]) * 0.2126 + linearChannel(rgb[1]) * 0.7152 + linearChannel(rgb[2]) * 0.0722;
}

describe("shared material-response calibration", () => {
  it("keeps shade fill and LOTL wash inside the existing stylized Lambert pathway", () => {
    const material = new THREE.MeshLambertMaterial();
    applyStylizedLighting(material, "none");
    const shader = makeFakeShader();
    compileForTest(material, shader);

    expect(shader.uniforms.uvaLotlWashAmount).toBe(ATMOSPHERE_UNIFORMS.lotlWashAmount);
    expect(shader.uniforms.uvaWarmLightAmount).toBe(ATMOSPHERE_UNIFORMS.warmLightAmount);
    expect(shader.fragmentShader).toContain("uniform float uvaLotlWashAmount");
    expect(shader.fragmentShader).toContain("uvaFullyShaded");
    expect(shader.fragmentShader).toContain("uvaShadeResponse");
    expect(shader.fragmentShader).toContain("uvaBrickResponse");
    expect(shader.fragmentShader).toContain("uvaGrassResponse");
    expect(shader.fragmentShader).toContain("uvaAsphaltResponse");
    expect(shader.fragmentShader).toContain("uvaSlateResponse");
    expect(shader.fragmentShader).toContain("uvaTrimResponse");
    expect(shader.fragmentShader).toContain("uvaLotlMaterialResponse");
    expect(shader.fragmentShader).toContain("uvaSurfaceBumpHeight");
    expect(shader.fragmentShader).toContain("uvaSurfaceBumpStrength");
    expect(shader.fragmentShader).toContain("uvaProceduralBumpDerivative");
    expect(shader.fragmentShader).toContain("uvaPerturbNormalArb");
    expect(shader.fragmentShader).toContain(`* ${MATERIAL_RESPONSE_CALIBRATION.shadeFloor} * uvaShadeDaylight`);
    expect(shader.fragmentShader).toContain(`* ${MATERIAL_RESPONSE_CALIBRATION.lotlWashStrength}`);
    expect(MATERIAL_RESPONSE_CALIBRATION.shadeIndirectBoost).toBeGreaterThan(0.1);
    expect(MATERIAL_RESPONSE_CALIBRATION.shadeIndirectBoost).toBeLessThan(0.52);
    expect(MATERIAL_RESPONSE_CALIBRATION.shadeFloor).toBeGreaterThan(0.008);
    expect(MATERIAL_RESPONSE_CALIBRATION.shadeFloor).toBeLessThan(0.038);
    expect(MATERIAL_RESPONSE_CALIBRATION.lotlWashStrength).toBeGreaterThan(0.18);
    expect(MATERIAL_RESPONSE_CALIBRATION.lotlWashStrength).toBeLessThan(0.36);
    expect(MATERIAL_RESPONSE_CALIBRATION.textureBumpScale).toBeGreaterThan(0.004);
    expect(MATERIAL_RESPONSE_CALIBRATION.textureBumpScale).toBeLessThan(0.04);
    expect(MATERIAL_RESPONSE_CALIBRATION.proceduralBumpStrength).toBeGreaterThan(1.2);
    expect(MATERIAL_RESPONSE_CALIBRATION.proceduralBumpStrength).toBeLessThan(4.2);
    expect(MATERIAL_RESPONSE_CALIBRATION.proceduralBumpMaxDerivative).toBeGreaterThan(0.025);
    expect(MATERIAL_RESPONSE_CALIBRATION.proceduralBumpMaxDerivative).toBeLessThan(0.09);
    material.dispose();
  });

  it("uses a texture-backed paving albedo map as a restrained bump source", () => {
    const texture = new THREE.DataTexture(new Uint8Array([
      128, 128, 128, 255,
      128, 128, 128, 255,
      128, 128, 128, 255,
      128, 128, 128, 255,
    ]), 2, 2, THREE.RGBAFormat);
    texture.needsUpdate = true;
    const material = new THREE.MeshLambertMaterial({ map: texture });
    applyStylizedLighting(material, "none");

    expect(material.bumpMap).toBe(texture);
    expect(material.bumpScale).toBe(MATERIAL_RESPONSE_CALIBRATION.textureBumpScale);

    material.dispose();
    texture.dispose();
  });

  it("drives the wash through the existing LOTL seasonal/night ramp", () => {
    const rig = new SkyRig({ shadows: false });
    try {
      rig.setTimeOfDay(22);
      rig.setSeason("winter");
      expect(ATMOSPHERE_UNIFORMS.lotlWashAmount.value).toBeCloseTo(lotlIllumination("winter", rig.nightAmount), 5);
      expect(ATMOSPHERE_UNIFORMS.lotlWashAmount.value).toBeGreaterThan(0.95);

      rig.setSeason("summer");
      expect(ATMOSPHERE_UNIFORMS.lotlWashAmount.value).toBe(0);

      rig.setSeason("autumn");
      expect(ATMOSPHERE_UNIFORMS.lotlWashAmount.value).toBeCloseTo(0.45, 5);

      rig.setTimeOfDay(12);
      expect(ATMOSPHERE_UNIFORMS.lotlWashAmount.value).toBe(0);
    } finally {
      rig.dispose();
      ATMOSPHERE_UNIFORMS.lotlWashAmount.value = 0;
    }
  });

  it("keeps herringbone joints darker than pavers while lifting both out of near-black shade", () => {
    let minimum = Number.POSITIVE_INFINITY;
    let maximum = 0;
    const model = LAWN_COLONNADE_HERRINGBONE_MODEL;
    for (let xStep = 1; xStep < 31; xStep += 1) {
      for (let yStep = 0; yStep < 72; yStep += 1) {
        const x = (xStep / 32) * model.floorWidthMeters;
        const y = (yStep / 72) * model.tileLengthMeters;
        const luminance = linearLuminance(herringbonePaverPixel(x, y));
        minimum = Math.min(minimum, luminance);
        maximum = Math.max(maximum, luminance);
      }
    }
    // The physical-paver calibration deliberately lifts narrow mineral joints
    // out of the prior near-black contour range while keeping them materially
    // darker than the varied paver field; the ratio gates below preserve that contrast.
    expect(minimum).toBeGreaterThan(0.075);
    expect(minimum).toBeLessThan(0.115);
    expect(maximum).toBeGreaterThan(0.145);
    expect(maximum / minimum).toBeGreaterThan(2.6);
    expect(maximum / minimum).toBeLessThan(4.6);
  });
});
