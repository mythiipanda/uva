import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const script = readFileSync("scripts/atmosphere-proof-matrix.mjs", "utf8");

describe("canonical atmosphere proof matrix", () => {
  it("keeps first-load, seasonal, raking-light, and LOTL scenarios first-class", () => {
    for (const id of [
      "first-load-default-high",
      "autumn-day-high",
      "autumn-sunset-high",
      "winter-sunset-high",
      "winter-sunset-sunward-high",
      "winter-night-lotl-high",
      "summer-night-lotl-negative-high",
      "summer-dawn-high",
    ]) {
      expect(script).toContain(`id: \"${id}\"`);
    }
    expect(script).toContain("role: \"first-load-register\"");
    expect(script).toContain("role: \"lotl-special-installation\"");
    expect(script).toContain("fresh profile using DEFAULT_GAME_SETTINGS");
  });

  it("emits machine-readable pixel distributions, hashes, canonical invariants, and cost comparisons", () => {
    expect(script).toContain("schemaVersion: 2");
    expect(script).toContain("canonicalContract: CANONICAL_CONTRACT");
    expect(script).toContain("sha256");
    expect(script).toContain("luminanceP10");
    expect(script).toContain("luminanceP90");
    expect(script).toContain("luminanceContrast");
    expect(script).toContain("evaluateCanonicalAtmosphere");
    expect(script).toContain("winter-vs-summer night LOTL warm-bright horizon pixel control failed");
    expect(script).toContain("warmBrightCount");
    expect(script).toContain("warmBrightPixel");
    expect(script).toContain("low-sun near-field luminance");
    expect(script).toContain("inspectionCaptures");
    expect(script).toContain("pixelDelta: pixelDelta(candidate, baselineResult)");
    expect(script).toContain("costBudget: { calls: 8, triangles: 1200, programs: 1, textures: 0 }");
    expect(script).toContain("costAttribution");
    expect(script).toContain("delta.calls <= costBudget.calls");
    expect(script).toContain("delta.programs <= costBudget.programs");
    expect(script).toContain("delta.textures <= costBudget.textures");
    expect(script).toContain("architecture: measure");
    expect(script).toContain("winter-vs-summer rotunda-close architecture warmth control failed");
    expect(script).toContain("winter-vs-summer rotunda-close architecture luminance control failed");
  });
  it("freezes surface-targeted directional acceptance views, custom regions, grounding, and interleaved frame-cost evidence", () => {
    expect(script).toContain("uvaPerfAttrib");
    expect(script).toContain("resetPerfAttribution");
    expect(script).toContain("summarizeFrameCost");
    expect(script).toContain("frameCostDelta");
    expect(script).toContain("frameCostMatrixSummary");
    expect(script).toContain("sceneLinearAddedScalarInstructionSlotsPerFoggedFragmentEstimate: 29");
    expect(script).toContain("evaluateDirectionalAtmosphere");
    expect(script).toContain("winterEveningTowardMinusAwayDistanceLuminanceDelta");
    expect(script).toContain("winterEveningOHillTowardMinusAwayFarTerrainLuminanceDelta");
    expect(script).toContain("midLawnDistanceArchitectureLuminanceDelta");
    expect(script).toContain("closeMaterialNearFieldContrastRatio");
    expect(script).toContain("inspectionPixelComparisons");
    expect(script).toContain("distanceSurfaces: [0.02, 0.35, 0.48, 0.57]");
    expect(script).toContain("distanceSurfaces: [0.0, 0.27, 0.32, 0.54]");
    expect(script).toContain("distanceSurfaces: [0.45, 0.27, 0.98, 0.52]");
    expect(script).toContain("farTerrainHorizon: [0.16, 0.57, 0.98, 0.69]");
    expect(script).toContain("farTerrainHorizon: [0.62, 0.53, 1.0, 0.67]");
    expect(script).toContain("closeArchitecture: [0.25, 0.03, 0.75, 0.62]");
    expect(script).toContain("midDistanceLawn: [0.20, 0.50, 0.80, 0.67]");
    expect(script).toContain("Object.entries(regions).map");
    expect(script).toContain("grounding failed planar");
    expect(script).toContain("PROOF_WORLD_LANDMARK_IDS");
    expect(script).toContain("discoveredLandmarks: PROOF_WORLD_LANDMARK_IDS");
    expect(script).toContain("heavy-validation and browser-proof locks held");
    expect(script).toContain("openSky: [0.38, 0.03, 0.62, 0.23]");
    expect(script).toContain("toward-sun mid-distance Lawn aerial-depth response");
    expect(script).toContain("openSkyCrushedShareDelta");
  });

});
