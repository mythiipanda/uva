import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const materialsSource = readFileSync("src/game/render/materials.ts", "utf8");
const proofSource = readFileSync("scripts/proof-walking-surface-materials.mjs", "utf8");

describe("walking-scale hardscape material finish mechanism", () => {
  it("uses finite jittered aggregate grains instead of continuous diamond-lattice noise for walking surfaces", () => {
    expect(materialsSource).toContain("float uvaAggregateSpeckle(vec2 worldUv, float cellsPerMeter");
    expect(materialsSource).toContain("vec2 jitter = (uvaHash22(cell + salt) - 0.5) * 0.52");
    expect(materialsSource).toContain("float uvaAggregateFineFade");
    expect(materialsSource).toContain("float uvaAggregateMediumFade");
    expect(materialsSource).toContain("float uvaAggregateCoarseFade");
    expect(materialsSource).toContain("float uvaWalkingGrain");
    expect(materialsSource).toContain("uvaAggregateSpeckle(uvaDetailUv, 49.0");
    expect(materialsSource).toContain("uvaAggregateSpeckle(uvaDetailUv, 23.0");
    expect(materialsSource).toContain("uvaAggregateSpeckle(uvaDetailUv, 9.5");
  });

  it("keeps hardscape grain amplitude restrained and asphalt/paver responses inside the shared material pathway", () => {
    expect(materialsSource).toContain("uvaHardscapeAggregate * uvaHardscapeUpFacing * 0.2");
    expect(materialsSource).toContain("uvaAsphaltGrain * 0.24");
    expect(materialsSource).toContain("uvaWalkingGrain * 0.105");
    expect(materialsSource).not.toContain("uvaHardscapeAggregate * uvaHardscapeUpFacing * 0.42");
    expect(materialsSource).not.toContain("uvaAsphaltGrain * 0.13");
    expect(materialsSource).toContain("uva-stylized-lambert-v15-");
  });

  it("suppresses contour-like turf blotch amplitude while preserving finite fiber detail", () => {
    expect(materialsSource).toContain("turfCompressionOffLawn");
    expect(materialsSource).toContain("turfCompressionLawn");
    expect(materialsSource).toContain("uvaVegetationMask * uvaGroundFacing");
    expect(materialsSource).toContain("smoothstep(0.12, 0.32, uvaMacroCentered + uvaMiddleCentered * 0.28)");
    expect(materialsSource).toContain("uvaDryPatch * mix(0.18, 0.055, uvaLawnMask)");
    expect(materialsSource).toContain("uvaTurfCellJitter");
    expect(materialsSource).toContain("uvaTurfFiberCentered");
  });

  it("captures the required matched walking-surface proof views with serialized Vulkan browser ownership", () => {
    for (const id of [
      "central-lawn-colonnade-paving",
      "central-crosswalk-brick-pavers",
      "corner-west-main-concrete-asphalt",
      "newcomb-central-plaza-concrete",
      "outer-scott-athletics-route",
      "close-turf-path-edge",
    ]) {
      expect(proofSource).toContain(`\"${id}\"`);
    }
    expect(proofSource).toContain('LANE_ID = "walking-surface-material-finish-v1"');
    expect(proofSource).toContain('LOCK_DIR = "/tmp/uva-browser-proof.lock"');
    expect(proofSource).toContain('writeFileSync(path.join(LOCK_DIR, "owner"), `${LANE_ID}\\n`, "utf8")');
    expect(proofSource).toContain('"--use-angle=vulkan"');
    expect(proofSource).toContain('"--enable-features=Vulkan"');
    expect(proofSource).toContain('"--ignore-gpu-blocklist"');
    expect(proofSource).toContain('"--enable-gpu"');
    expect(proofSource).toContain("UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM");
    expect(proofSource).toContain("discoveredLandmarks: landmarkIds");
    expect(proofSource).toContain("--compare");
    expect(proofSource).toContain("broadPatchRangeReduction");
    expect(proofSource).toContain("meanBroadPatchReductionAbove: 0.02");
    expect(proofSource).toContain("meanLocalContrastReductionAbove: 0.03");
    expect(proofSource).toContain("broadPatchReductionOverFourPercentInAtLeastViews: 2");
  });
});
