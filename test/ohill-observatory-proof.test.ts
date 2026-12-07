import { describe, expect, it } from "vitest";
import {
  evaluateObservatoryComposition,
  MCCORMICK_PROOF_CENTER,
  OBSERVATORY_FIXED_PROOF_VIEWS,
  type ObservatoryCompositionMetrics,
} from "../scripts/lib/observatory-fidelity-proof";

function metrics(overrides: Partial<ObservatoryCompositionMetrics>): ObservatoryCompositionMetrics {
  return {
    width: 1280,
    height: 800,
    sampleCount: 716800,
    brickShare: 0.04,
    metalDomeShare: 0.028,
    subjectShare: 0.078,
    subjectCentroidX: 0.5,
    metalTopNormalized: 0.13,
    brickBottomNormalized: 0.62,
    subjectVerticalSpanNormalized: 0.4,
    lowerMiddleSubjectShare: 0.035,
    ...overrides,
  };
}

describe("McCormick Observatory fixed proof composition", () => {
  it("uses a level northeast/east acceptance view plus the legacy uphill negative control", () => {
    const acceptance = OBSERVATORY_FIXED_PROOF_VIEWS.find((view) => view.role === "acceptance");
    const control = OBSERVATORY_FIXED_PROOF_VIEWS.find((view) => view.role === "negative-control");
    expect(acceptance).toBeDefined();
    expect(control).toBeDefined();
    expect(acceptance?.x).toBeGreaterThan(MCCORMICK_PROOF_CENTER.x);
    expect(acceptance?.z).toBeLessThan(MCCORMICK_PROOF_CENTER.z);
    expect(control?.x).toBeGreaterThan(MCCORMICK_PROOF_CENTER.x);
    expect(control?.z).toBeGreaterThan(MCCORMICK_PROOF_CENTER.z);
    expect(Math.hypot(acceptance!.x - MCCORMICK_PROOF_CENTER.x, acceptance!.z - MCCORMICK_PROOF_CENTER.z)).toBeGreaterThan(20);
    expect(Math.hypot(acceptance!.x - MCCORMICK_PROOF_CENTER.x, acceptance!.z - MCCORMICK_PROOF_CENTER.z)).toBeLessThan(32);
    expect(acceptance?.pitch).toBeGreaterThan(0.08);
    expect(acceptance?.targetZ).toBeLessThan(MCCORMICK_PROOF_CENTER.z);
  });

  it("accepts a centered dome-to-base walking-scale composition", () => {
    const evaluation = evaluateObservatoryComposition(metrics({}));
    expect(evaluation.pass).toBe(true);
    expect(evaluation.checks.every((check) => check.pass)).toBe(true);
  });

  it("rejects the measured legacy cropped/empty-foreground signature", () => {
    // Values are the v1 canonical screenshot's measured signature rounded from
    // the same classifiers: target pixels ended at row 241/800 and the lower
    // middle band contained no observatory subject despite adequate color share.
    const evaluation = evaluateObservatoryComposition(metrics({
      brickShare: 0.0368,
      metalDomeShare: 0.0266,
      subjectShare: 0.0635,
      metalTopNormalized: 0.031,
      brickBottomNormalized: 0.301,
      subjectVerticalSpanNormalized: 0.27,
      lowerMiddleSubjectShare: 0,
    }));
    expect(evaluation.pass).toBe(false);
    const failed = evaluation.checks.filter((check) => !check.pass).map((check) => check.id);
    expect(failed).toEqual(expect.arrayContaining([
      "drum-base-not-crest-cropped",
      "dome-to-drum-vertical-span",
      "lower-middle-not-empty-foreground",
    ]));
  });

  it("rejects target-off-center and top-cropped compositions independently", () => {
    expect(evaluateObservatoryComposition(metrics({ subjectCentroidX: 0.72 })).pass).toBe(false);
    expect(evaluateObservatoryComposition(metrics({ brickBottomNormalized: 0.55 })).pass).toBe(false);
    expect(evaluateObservatoryComposition(metrics({ metalTopNormalized: 0 })).pass).toBe(false);
    expect(evaluateObservatoryComposition(metrics({ subjectVerticalSpanNormalized: null })).pass).toBe(false);
  });
});
