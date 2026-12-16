import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  composeLawnNaipResidualTexture,
  LAWN_NAIP_RESIDUAL_HEIGHT,
  LAWN_NAIP_RESIDUAL_L_MAX,
  LAWN_NAIP_RESIDUAL_L_MIN,
  LAWN_NAIP_RESIDUAL_T_MAX,
  LAWN_NAIP_RESIDUAL_T_MIN,
  LAWN_NAIP_RESIDUAL_WIDTH,
} from "../scripts/build-lawn-naip-residual";
import {
  LAWN_NAIP_RESIDUAL_BYTES,
  LAWN_NAIP_RESIDUAL_GPU_BYTES_WITH_MIPS,
  LAWN_NAIP_RESIDUAL_GREENNESS_ENVELOPE,
  LAWN_NAIP_RESIDUAL_SHA256,
  LAWN_NAIP_RESIDUAL_VEGETATEDNESS_ENVELOPE,
  LAWN_NAIP_RESIDUAL_VEGETATEDNESS_REFERENCE_MEDIAN,
  lawnNaipResidualTexture,
} from "../src/game/render/lawn-naip-residual";
import { createWorldMaterials } from "../src/game/render/materials";

const domain = {
  tMin: LAWN_NAIP_RESIDUAL_T_MIN,
  tMax: LAWN_NAIP_RESIDUAL_T_MAX,
  lMin: LAWN_NAIP_RESIDUAL_L_MIN,
  lMax: LAWN_NAIP_RESIDUAL_L_MAX,
};

function syntheticResidualInput() {
  const width = LAWN_NAIP_RESIDUAL_WIDTH;
  const height = LAWN_NAIP_RESIDUAL_HEIGHT;
  const count = width * height;
  const greenness = new Float64Array(count);
  const vegetatedness = new Float64Array(count);
  const luminance = new Float64Array(count);
  const measuredMask = new Uint8Array(count);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      const t = (x / width) * (domain.tMax - domain.tMin);
      const l = domain.lMin + (y / height) * (domain.lMax - domain.lMin);
      greenness[index] = 0.012 * Math.sin((t * Math.PI * 2) / 8.5) + 0.004 * Math.cos((l * Math.PI * 2) / 5.5) + t * 0.0004;
      vegetatedness[index] = 0.01 * Math.cos((t * Math.PI * 2) / 11) - 0.006 * Math.sin((l * Math.PI * 2) / 7) - t * 0.0002;
      luminance[index] = 130 + 8 * Math.sin((t * Math.PI * 2) / 15);
      const centralPath = Math.abs(l) < 1.2 && t > 15 && t < 24;
      const canopyHole = Math.hypot(t - 31, l - 7) < 4.2;
      measuredMask[index] = centralPath || canopyHole ? 0 : 1;
    }
  }
  return { width, height, domain, greenness, vegetatedness, luminance, measuredMask };
}

describe("Lawn NAIP residual composition", () => {
  it("is deterministic, quantile-bounded, zero-mean over accepted samples, and neutral in unsupported holes", () => {
    const first = composeLawnNaipResidualTexture(syntheticResidualInput());
    const second = composeLawnNaipResidualTexture(syntheticResidualInput());
    expect(first.sha256).toBe(second.sha256);
    expect(Array.from(first.bytes)).toEqual(Array.from(second.bytes));

    for (const channelOffset of [0, 1]) {
      const accepted: number[] = [];
      for (let index = 0; index < first.width * first.height; index += 1) {
        const decoded = (first.bytes[index * 2 + channelOffset]! - 128) / 127;
        if (first.acceptedMask[index]) accepted.push(decoded);
        else expect(first.bytes[index * 2 + channelOffset]).toBe(128);
      }
      expect(accepted.length).toBeGreaterThan(first.width * first.height * 0.75);
      expect(Math.abs(accepted.reduce((sum, value) => sum + value, 0) / accepted.length)).toBeLessThan(0.002);
      expect(Math.min(...accepted)).toBeGreaterThanOrEqual(-1);
      expect(Math.max(...accepted)).toBeLessThanOrEqual(1);
    }
  });

  it("keeps the embedded production resource inside the lane resource budget", () => {
    expect(LAWN_NAIP_RESIDUAL_BYTES.byteLength).toBe(128 * 64 * 2);
    expect(LAWN_NAIP_RESIDUAL_GPU_BYTES_WITH_MIPS).toBeLessThanOrEqual(50_000);
    expect(LAWN_NAIP_RESIDUAL_GPU_BYTES_WITH_MIPS).toBe(21_846);
    expect(LAWN_NAIP_RESIDUAL_SHA256).toMatch(/^[0-9a-f]{64}$/);
    expect(createHash("sha256").update(LAWN_NAIP_RESIDUAL_BYTES).digest("hex")).toBe(LAWN_NAIP_RESIDUAL_SHA256);
    expect(LAWN_NAIP_RESIDUAL_GREENNESS_ENVELOPE).toBeGreaterThan(0.01);
    expect(LAWN_NAIP_RESIDUAL_GREENNESS_ENVELOPE).toBeLessThan(0.05);
    expect(LAWN_NAIP_RESIDUAL_VEGETATEDNESS_ENVELOPE).toBeGreaterThan(0.01);
    expect(LAWN_NAIP_RESIDUAL_VEGETATEDNESS_ENVELOPE).toBeLessThan(0.07);
    expect(LAWN_NAIP_RESIDUAL_VEGETATEDNESS_REFERENCE_MEDIAN).toBeGreaterThan(0.15);
    expect(LAWN_NAIP_RESIDUAL_VEGETATEDNESS_REFERENCE_MEDIAN).toBeLessThan(0.3);

    const texture = lawnNaipResidualTexture();
    expect(texture).toBe(lawnNaipResidualTexture());
    expect(texture.image.width).toBe(128);
    expect(texture.image.height).toBe(64);
    expect(texture.format).toBe(THREE.RGFormat);
    expect(texture.type).toBe(THREE.UnsignedByteType);
    expect(texture.generateMipmaps).toBe(true);
    expect(texture.minFilter).toBe(THREE.LinearMipmapLinearFilter);
    expect(texture.wrapS).toBe(THREE.ClampToEdgeWrapping);
    expect(texture.wrapT).toBe(THREE.ClampToEdgeWrapping);
  });


  it("compiles as exactly one Lawn-mask-owned sampler read in the shared material", () => {
    const materials = createWorldMaterials();
    const shader = {
      uniforms: {} as Record<string, unknown>,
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
    (materials.solid.onBeforeCompile as unknown as (parameters: typeof shader, renderer: null) => void)(shader, null);
    expect((shader.uniforms.uvaLawnNaipResidual as { value: THREE.DataTexture }).value).toBe(lawnNaipResidualTexture());
    expect(shader.fragmentShader.match(/uniform sampler2D uvaLawnNaipResidual/g)).toHaveLength(1);
    expect(shader.fragmentShader.match(/texture2D\(uvaLawnNaipResidual,/g)).toHaveLength(1);
    expect(shader.fragmentShader).toContain("if (uvaLawnMask > 0.001");
    expect(shader.fragmentShader).toContain("uvaLawnT >= 112");
    expect(shader.fragmentShader).toContain("uvaLawnT < 170");
    expect(shader.fragmentShader).toContain("uvaLawnL >= -12");
    expect(shader.fragmentShader).toContain("uvaLawnL < 12");
    expect(shader.fragmentShader.indexOf("if (uvaLawnMask > 0.001")).toBeLessThan(shader.fragmentShader.indexOf("texture2D(uvaLawnNaipResidual,"));
    expect(shader.fragmentShader).toContain("uvaLawnNaipBoundaryFade");
    expect(shader.fragmentShader).toContain("smoothstep(112.0, 117.0, uvaLawnT)");
    expect(shader.fragmentShader).toContain("exp(-uvaLawnNaipGreenness * 0.5)");
    expect(shader.fragmentShader).toContain("mix(vec3(uvaLawnNaipLuma), uvaVegetationColor, exp(uvaLawnNaipVegetatedness))");
    materials.dispose();
  });

  it("reuses the verified unshifted NAIP registration control within one source pixel", () => {
    const evidence = JSON.parse(readFileSync("data/reports/naip-ortho-evidence.v1.json", "utf8")) as {
      projectionValidation: {
        inverseRoundtripMaxErrorMeters: number;
        tiepointResidualMeters: { easting: number; northing: number };
        pixelSizeResidualMeters: { eastWest: number; northSouth: number };
      };
      alignment: {
        coarse: { rgb: { best: { shiftX: number; shiftZ: number } } };
        fineBestOffsets: { mean: [number, number] };
      };
    };
    expect(evidence.projectionValidation.inverseRoundtripMaxErrorMeters).toBeLessThan(0.001);
    expect(evidence.projectionValidation.tiepointResidualMeters).toEqual({ easting: 0, northing: 0 });
    expect(evidence.projectionValidation.pixelSizeResidualMeters).toEqual({ eastWest: 0, northSouth: 0 });
    expect(evidence.alignment.coarse.rgb.best).toMatchObject({ shiftX: 0, shiftZ: 0 });
    expect(Math.hypot(...evidence.alignment.fineBestOffsets.mean)).toBeLessThan(0.6);
  });
});
