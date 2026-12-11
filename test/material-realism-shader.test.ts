import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const materialsSource = readFileSync("src/game/render/materials.ts", "utf8");
const proofSource = readFileSync("scripts/proof-material-realism.mjs", "utf8");

describe("material realism shader mechanism", () => {
  it("uses measured-scale brick units with bonded jittered unit tone and pixel-coverage mortar instead of flat albedo", () => {
    expect(materialsSource).toContain("uvaBrickCourseHeight");
    expect(materialsSource).toContain("uvaBrickUnitLength");
    expect(materialsSource).toContain("uvaBrickUnitTone");
    expect(materialsSource).toContain("uvaBrickMortarCoverage");
    expect(materialsSource).toContain("uvaBrickMortarVerticalCoverage");
    expect(materialsSource).toContain("uvaBrickCourseDetailFade");
    expect(materialsSource).toContain("uvaBrickCourseDetailFade = uvaBrickMask * uvaMicroDetailFade");
    expect(materialsSource).toContain("uvaBrickPaletteKey");
    expect(materialsSource).toContain("normalize(${FACADE_BRICK_ALBEDO})");
    expect(materialsSource).toContain("uvaBrickDetailAreaPitch");
    expect(materialsSource).toContain("uvaBrickMidCourseWeight");
    expect(materialsSource).toContain("uvaBrickMidClusterWeight");
    expect(materialsSource).toContain("uvaBrickUnitWarmth");
    expect(materialsSource).toContain("uva-stylized-lambert-v15-");
  });

  it("keeps mineral pores, pavement aggregate, turf sward, and fiber detail restrained in the shared material pathway", () => {
    expect(materialsSource).toContain("uvaMineralPore");
    expect(materialsSource).toContain("uvaVerticalMineralPoreFade");
    expect(materialsSource).toContain("uvaHardscapePore");
    expect(materialsSource).toContain("uvaPavementBinderCentered");
    expect(materialsSource).toContain("uvaBrickMortarHorizontal");
    expect(materialsSource).toContain("uvaBrickMortarVertical");
    expect(materialsSource).toContain("uvaTurfSwardNoise");
    expect(materialsSource).toContain("uvaTurfSwardCentered");
    expect(materialsSource).toContain("uvaSheenTextureGate");
    expect(materialsSource).toContain("uvaPaintedTrimMask");
    expect(materialsSource).toContain("uvaProceduralSurfaceHeight");
    expect(materialsSource).toContain("uvaSurfaceBumpStrength");
    expect(materialsSource).toContain("uvaPerturbNormalArb");
    expect(materialsSource).not.toContain("uvaMineralPore * 0.12");
    expect(materialsSource).not.toContain("uvaTurfSwardCentered * 0.12");
  });

  it("captures the material-realism acceptance views with lock serialization and Vulkan browser flags", () => {
    for (const id of [
      "new-cabell-arrival-walkway",
      "central-lawn-walking",
      "mccormick-close-facade",
      "commerce-engineering-context",
      "glancing-pavement-material",
    ]) {
      expect(proofSource).toContain(`\"${id}\"`);
    }
    expect(proofSource).toContain('LANE_ID = "material-realism-v1"');
    expect(proofSource).toContain('LOCK_DIR = "/tmp/uva-browser-proof.lock"');
    expect(proofSource).toContain('"--use-angle=vulkan"');
    expect(proofSource).toContain('"--enable-features=Vulkan"');
    expect(proofSource).toContain('"--ignore-gpu-blocklist"');
    expect(proofSource).toContain('"--enable-gpu"');
    expect(proofSource).toContain("materialResidualHighFrequencyIncrease");
    expect(proofSource).toContain("hardscapeResidualHighFrequencyIncrease");
    expect(proofSource).toContain("maxMeanRgbShift");
    expect(proofSource).toContain("paleTrimShareLossAtMost");
    expect(proofSource).toContain("rendererTriangleDeltaByView");
    expect(proofSource).toContain("Math.abs(value) <= 256");
    expect(proofSource).toContain("UVA_PROOF_HIDE_NPCS_QUERY_PARAM");
    expect(proofSource).toContain("await enter.click");
    expect(proofSource).toContain("meanWebglP50Increase");
  });
});
