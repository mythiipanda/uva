import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  applyStylizedLighting,
  LAWN_COVERED_WALK_LIGHTING,
  lawnCoveredWalkAxisCoords,
  lawnCoveredWalkFillWeights,
  lawnCoveredWalkStripMask,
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

function fillInput(overrides: Partial<Parameters<typeof lawnCoveredWalkFillWeights>[0]> = {}) {
  return {
    t: 100,
    l: 29.6,
    normalX: 0,
    normalY: 1,
    normalZ: 0,
    directDiffuseLuminance: 0,
    albedoLuminance: 0.32,
    cameraDistance: 12,
    nightAmount: 0,
    ...overrides,
  };
}

describe("CENTLIGHT1 covered-walk interreflection", () => {
  it("uses only the measured longitudinal/lateral colonnade strip enclosure", () => {
    expect(lawnCoveredWalkStripMask(100, 0)).toBe(0);
    expect(lawnCoveredWalkStripMask(100, 10)).toBe(0);
    expect(lawnCoveredWalkStripMask(100, 27.1)).toBe(0);
    expect(lawnCoveredWalkStripMask(100, 36.1)).toBe(0);
    expect(lawnCoveredWalkStripMask(5.9, 31)).toBe(0);
    expect(lawnCoveredWalkStripMask(206.1, 31)).toBe(0);
    expect(lawnCoveredWalkStripMask(100, 31)).toBeGreaterThan(0.99);
    expect(lawnCoveredWalkStripMask(100, -31)).toBeGreaterThan(0.99);

    expect(lawnCoveredWalkFillWeights(fillInput({ l: 0 })).total).toBe(0);
    expect(lawnCoveredWalkFillWeights(fillInput({ t: 300 })).total).toBe(0);
    expect(lawnCoveredWalkFillWeights(fillInput({ t: -20, l: 31 })).total).toBe(0);
  });

  it("is exactly zero in direct sun and exactly clamped in deep shade", () => {
    const direct = lawnCoveredWalkFillWeights(fillInput({ directDiffuseLuminance: LAWN_COVERED_WALK_LIGHTING.directShadeEnd }));
    expect(direct.shadeWeight).toBe(0);
    expect(direct.total).toBe(0);

    const deepCeiling = lawnCoveredWalkFillWeights(fillInput({ l: 32.35, normalY: -1 }));
    expect(deepCeiling.openEdgeWeight).toBe(0);
    expect(deepCeiling.ceiling).toBeGreaterThan(0);
    expect(deepCeiling.total).toBeLessThanOrEqual(LAWN_COVERED_WALK_LIGHTING.maxTotalStrength);

    const edgeCeiling = lawnCoveredWalkFillWeights(fillInput({ l: 29.45, normalY: -1 }));
    expect(edgeCeiling.openEdgeWeight).toBe(1);
    expect(edgeCeiling.ceiling).toBeGreaterThan(deepCeiling.ceiling);
    expect(edgeCeiling.total).toBeLessThanOrEqual(LAWN_COVERED_WALK_LIGHTING.maxTotalStrength);
  });

  it("is normal-aware with warm ceiling bounce, restrained floor fill, and smaller vertical fill", () => {
    const ceiling = lawnCoveredWalkFillWeights(fillInput({ normalY: -1 }));
    const floor = lawnCoveredWalkFillWeights(fillInput({ normalY: 1 }));
    const verticalTowardOpening = lawnCoveredWalkFillWeights(fillInput({
      normalY: 0,
      normalX: 0.9201207293,
      normalZ: 0.3916348344,
    }));
    const verticalAwayFromOpening = lawnCoveredWalkFillWeights(fillInput({
      normalY: 0,
      normalX: -0.9201207293,
      normalZ: -0.3916348344,
    }));

    expect(ceiling.ceiling).toBeGreaterThan(0.15);
    expect(floor.floor).toBeGreaterThan(ceiling.ceiling);
    expect(verticalTowardOpening.vertical).toBeGreaterThan(verticalAwayFromOpening.vertical);
    expect(verticalTowardOpening.vertical).toBeLessThan(floor.floor);
    expect(verticalAwayFromOpening.vertical).toBeGreaterThan(0);
  });

  it("does not exclude high-albedo plaster and suppresses the local fill at night", () => {
    const input = fillInput({ normalY: -1, albedoLuminance: 0.82 });
    const plasterFill = lawnCoveredWalkFillWeights(input);
    expect(plasterFill.ceiling).toBeGreaterThan(0.1);

    const night = lawnCoveredWalkFillWeights(fillInput({ normalY: -1, nightAmount: 1 }));
    expect(night.ceiling).toBeLessThan(plasterFill.ceiling * 0.1);
    expect(night.ceiling).toBeGreaterThan(0);
  });

  it("reaches texture-backed none-mode herringbone without enabling procedural detail noise", () => {
    const material = new THREE.MeshLambertMaterial();
    applyStylizedLighting(material, "none");
    const shader = makeFakeShader();
    compileForTest(material, shader);

    expect(shader.fragmentShader).toContain("uvaCoveredWalkStripMask");
    expect(shader.fragmentShader).toContain("uvaCoveredWalkIrradiance");
    expect(shader.fragmentShader).toContain("uvaCoveredWalkCeilingTint");
    expect(shader.fragmentShader).toContain("uvaCoveredWalkOpenEdge");
    expect(shader.fragmentShader).toContain("uvaCoveredWalkShade * uvaCoveredWalkDistanceFade");
    expect(shader.fragmentShader).not.toContain("uvaDetailNoise =");
    expect(shader.fragmentShader).not.toContain("uvaAggregateSpeckle(uvaDetailUv");
    // Version 20 intentionally invalidates v19 programs because the shared Lambert shader now includes the central-paver atlas response.
    expect(material.userData.uvaStylizedLightingVersion).toBe(20);
    material.dispose();
  });

  it("keeps non-Lawn facade and central terrain response unchanged by construction", () => {
    const origin = lawnCoveredWalkAxisCoords(LAWN_COVERED_WALK_LIGHTING.axisOriginX, LAWN_COVERED_WALK_LIGHTING.axisOriginZ);
    expect(origin.t).toBeCloseTo(0, 8);
    expect(origin.l).toBeCloseTo(0, 8);

    const centralLawn = lawnCoveredWalkFillWeights(fillInput({ t: 100, l: 8 }));
    const farTerrain = lawnCoveredWalkFillWeights(fillInput({ t: 320, l: 31 }));
    const outsideLongitudinalFacade = lawnCoveredWalkFillWeights(fillInput({ t: 220, l: 31, normalY: 0 }));
    expect(centralLawn.total).toBe(0);
    expect(farTerrain.total).toBe(0);
    expect(outsideLongitudinalFacade.total).toBe(0);

    const material = new THREE.MeshLambertMaterial();
    applyStylizedLighting(material, "simple");
    const shader = makeFakeShader();
    compileForTest(material, shader);
    expect(shader.fragmentShader).toContain("* uvaCoveredWalkStripMask * uvaCoveredWalkShade");
    expect(shader.fragmentShader).toContain("uvaIndirect *= 1.0 - uvaSkyOcclusion");
    material.dispose();
  });
});
