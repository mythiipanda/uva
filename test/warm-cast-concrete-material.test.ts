import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const materialsSource = readFileSync("src/game/render/materials.ts", "utf8");
const proofSource = readFileSync("scripts/proof-ncmat-pavement-material.mjs", "utf8");

function linearChannel(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function linearMetrics(hex: number): { luma: number; redEdge: number; chroma: number; redGreenRatio: number; redBlueRatio: number } {
  const r = linearChannel(((hex >> 16) & 255) / 255);
  const g = linearChannel(((hex >> 8) & 255) / 255);
  const b = linearChannel((hex & 255) / 255);
  const maximum = Math.max(r, g, b);
  const minimum = Math.min(r, g, b);
  return {
    luma: r * 0.2126 + g * 0.7152 + b * 0.0722,
    redEdge: r - Math.max(g, b),
    chroma: maximum - minimum,
    redGreenRatio: r / g,
    redBlueRatio: r / b,
  };
}

describe("warm cast-concrete pavement material response", () => {
  it("deterministically confirms the legacy high-luma warm-concrete mask gap", () => {
    const paleConcrete = linearMetrics(0xf0e4c8);
    expect(paleConcrete.luma).toBeCloseTo(0.7818, 3);
    expect(paleConcrete.redEdge).toBeCloseTo(0.0955, 3);
    expect(paleConcrete.redGreenRatio).toBeCloseTo(1.123, 3);
    // Legacy gates copied as numeric assertions from the pre-lane shader:
    // neutral mineral detail ended at luma 0.76, while clay/brick hue required
    // a red/green ratio of at least 2.5. The pale concrete therefore owned no
    // aggregate, pore, binder, microrelief, or grazing response.
    expect(paleConcrete.luma).toBeGreaterThan(0.76);
    expect(paleConcrete.redGreenRatio).toBeLessThan(2.5);
    expect(paleConcrete.redEdge).toBeLessThan(0.1);
    expect(paleConcrete.redBlueRatio).toBeCloseTo(1.509, 3);
    expect(linearMetrics(0xe4dccf).redBlueRatio).toBeLessThan(1.25);
    expect(linearMetrics(0xebe3d4).redBlueRatio).toBeLessThan(1.27);
  });

  it("uses a general warm cement mask rather than a New Cabell coordinate or color hack", () => {
    expect(materialsSource).toContain("float uvaWarmCastConcreteMask");
    expect(materialsSource).toContain("uvaWarmCastConcreteRedEdge");
    expect(materialsSource).toContain("uvaWarmCastConcreteLuma");
    expect(materialsSource).toContain("uvaWarmCastConcreteChroma");
    expect(materialsSource).toContain("uvaWarmCastConcreteRatio");
    expect(materialsSource).toContain("uvaWarmCastConcreteBlueSuppression");
    expect(materialsSource).toContain("uvaHardscapeUpFacing");
    expect(materialsSource).toContain("(1.0 - max(max(uvaBrickMask, uvaVegetationMask), uvaGlassMask))");
    expect(materialsSource).toContain("(1.0 - uvaAsphaltMask) * (1.0 - uvaSoilMask)");
    expect(materialsSource).not.toContain("-136.1");
    expect(materialsSource).not.toContain("333.1");
    // The anti-hack boundary belongs to the warm-cast mask computation itself:
    // exact-owner concealed bench lighting elsewhere in the shared shader is
    // intentional NCBENCHLIGHT1 scope, while this generalized pavement response
    // must remain coordinate/ownership agnostic.
    const warmCastMaskRegion = materialsSource.slice(
      materialsSource.indexOf("float uvaWarmCastConcreteRedEdge"),
      materialsSource.indexOf("float uvaEncodedPaintedTrimMask"),
    );
    expect(warmCastMaskRegion).toContain("float uvaWarmCastConcreteMask");
    expect(warmCastMaskRegion).not.toContain("-136.1");
    expect(warmCastMaskRegion).not.toContain("333.1");
    expect(warmCastMaskRegion).not.toContain("NEW_CABELL");
  });

  it("keeps aggregate, sparse pores, binder tonal response, microrelief, and grazing restrained and faded", () => {
    expect(materialsSource).toContain("uvaWarmCastConcreteBinderFade");
    expect(materialsSource).toContain("1.0 - smoothstep(18.0, 72.0, uvaDetailDistance)");
    expect(materialsSource).toContain("1.0 - smoothstep(0.04, 0.14, uvaDetailPixelPitch)");
    expect(materialsSource).toContain("uvaWalkingGrain * 0.068");
    expect(materialsSource).toContain("uvaWarmCastConcreteBinderCentered * 0.038");
    expect(materialsSource).toContain("uvaHardscapePore * 0.046");
    expect(materialsSource).toContain("uvaWarmCastConcreteMask * 0.68");
    expect(materialsSource).toContain("uvaWarmCastConcreteMask * 0.014");
    expect(materialsSource).not.toContain("uvaWarmCastConcreteBinderCentered * 0.12");
    expect(materialsSource).toContain("uva-stylized-lambert-v15-material-response-");
  });

  it("captures the required New Cabell, concrete-control, and negative-control proof views with quantitative gates", () => {
    for (const id of [
      "new-cabell-curved-walkway-eye-level",
      "new-cabell-inner-court",
      "new-cabell-west-barrier-close",
      "newcomb-concrete-control",
      "mccormick-white-trim-brick-negative-control",
    ]) {
      expect(proofSource).toContain(`\"${id}\"`);
    }
    for (const coordinate of ["-136.1", "333.1", "-159.4", "316.2", "-145.7", "329.0", "-132.5", "337.0", "-162.0", "320.0", "-160.1", "314.6"]) {
      expect(proofSource).toContain(coordinate);
    }
    expect(proofSource).toContain('LANE_ID = "ncmat-pavement-material"');
    expect(proofSource).toContain('LOCK_DIR = "/tmp/uva-browser-proof.lock"');
    expect(proofSource).toContain('"--use-angle=vulkan"');
    expect(proofSource).toContain('"--enable-features=Vulkan"');
    expect(proofSource).toContain('window.localStorage.setItem("uva-simulator:save"');
    expect(proofSource).toContain("surfaceResidualIncrease");
    expect(proofSource).toContain("surfaceChromaResidualIncrease");
    expect(proofSource).toContain("periodicityMaxAbs");
    expect(proofSource).toContain("edgeDensityIncrease");
    expect(proofSource).toContain("maxBrickResidualChange");
    expect(proofSource).toContain("meanNewCabellSurfaceResidualIncreaseAtLeast: 0.08");
    expect(proofSource).toContain("surfaceResidualAfterAtMost: 0.03");
    expect(proofSource).toContain("beforeAfterPlayerPositionDeltaAtMostMeters: 0.001");
  });
});
