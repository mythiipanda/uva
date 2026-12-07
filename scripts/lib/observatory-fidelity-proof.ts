export interface ObservatoryFixedProofView {
  id: string;
  role: "acceptance" | "negative-control";
  x: number;
  z: number;
  targetX: number;
  targetZ: number;
  /** Positive first-person pitch in radians; used only where the fixed view intentionally looks up at the dome. */
  pitch?: number;
  note: string;
}

export interface ObservatoryCompositionMetrics {
  width: number;
  height: number;
  sampleCount: number;
  brickShare: number;
  metalDomeShare: number;
  subjectShare: number;
  subjectCentroidX: number | null;
  metalTopNormalized: number | null;
  brickBottomNormalized: number | null;
  subjectVerticalSpanNormalized: number | null;
  lowerMiddleSubjectShare: number;
}

export interface ObservatoryCompositionCheck {
  id: string;
  pass: boolean;
  actual: number | null;
  expected: string;
}

export const MCCORMICK_PROOF_CENTER = {
  x: -1662.65,
  z: 314.05,
  baseY: 88.758,
} as const;

/**
 * The acceptance camera stands on the northeast/east walking side, where the
 * terrain is nearly level with the observatory pad. It preserves the east
 * wing entrance relationship while keeping the drum base below the crest.
 * The negative control is the pre-v2 canonical southeast/uphill position.
 */
export const OBSERVATORY_FIXED_PROOF_VIEWS: readonly ObservatoryFixedProofView[] = [
  {
    id: "mccormick-observatory-close",
    role: "acceptance",
    x: -1641.84,
    z: 302.1,
    targetX: -1660.8,
    targetZ: 309.0,
    pitch: 0.18,
    note: "Northeast/east close walking view centered between drum and east entrance, with a slight walking-scale upward look so base contact is not lost below empty foreground",
  },
  {
    id: "mccormick-observatory-legacy-cropped-control",
    role: "negative-control",
    x: -1638.65,
    z: 344.05,
    targetX: MCCORMICK_PROOF_CENTER.x,
    targetZ: MCCORMICK_PROOF_CENTER.z,
    note: "Legacy southeast uphill composition expected to fail because steep foreground terrain crops the observatory base",
  },
] as const;

export const OBSERVATORY_COMPOSITION_THRESHOLDS = {
  minimumBrickShare: 0.018,
  minimumMetalDomeShare: 0.012,
  minimumSubjectShare: 0.038,
  minimumSubjectVerticalSpanNormalized: 0.32,
  // Base contact must fall in the lower half; a dome floating above a blank
  // foreground is the specific v1 failure this proof is meant to reject.
  minimumBrickBottomNormalized: 0.58,
  minimumLowerMiddleSubjectShare: 0.012,
  minimumMetalTopNormalized: 0.015,
  centroidMinimumX: 0.35,
  centroidMaximumX: 0.65,
} as const;

function check(id: string, pass: boolean, actual: number | null, expected: string): ObservatoryCompositionCheck {
  return { id, pass, actual, expected };
}

function rounded(value: number | null): number | null {
  return value === null ? null : Math.round(value * 10000) / 10000;
}

export function evaluateObservatoryComposition(metrics: ObservatoryCompositionMetrics): {
  pass: boolean;
  checks: ObservatoryCompositionCheck[];
} {
  const t = OBSERVATORY_COMPOSITION_THRESHOLDS;
  const checks = [
    check(
      "brick-subject-share",
      metrics.brickShare >= t.minimumBrickShare,
      rounded(metrics.brickShare),
      `>=${t.minimumBrickShare}`,
    ),
    check(
      "metal-dome-share",
      metrics.metalDomeShare >= t.minimumMetalDomeShare,
      rounded(metrics.metalDomeShare),
      `>=${t.minimumMetalDomeShare}`,
    ),
    check(
      "target-subject-share",
      metrics.subjectShare >= t.minimumSubjectShare,
      rounded(metrics.subjectShare),
      `>=${t.minimumSubjectShare}`,
    ),
    check(
      "target-centered",
      metrics.subjectCentroidX !== null && metrics.subjectCentroidX >= t.centroidMinimumX && metrics.subjectCentroidX <= t.centroidMaximumX,
      rounded(metrics.subjectCentroidX),
      `${t.centroidMinimumX}..${t.centroidMaximumX}`,
    ),
    check(
      "dome-not-top-cropped",
      metrics.metalTopNormalized !== null && metrics.metalTopNormalized >= t.minimumMetalTopNormalized,
      rounded(metrics.metalTopNormalized),
      `>=${t.minimumMetalTopNormalized}`,
    ),
    check(
      "drum-base-not-crest-cropped",
      metrics.brickBottomNormalized !== null && metrics.brickBottomNormalized >= t.minimumBrickBottomNormalized,
      rounded(metrics.brickBottomNormalized),
      `>=${t.minimumBrickBottomNormalized}`,
    ),
    check(
      "dome-to-drum-vertical-span",
      metrics.subjectVerticalSpanNormalized !== null && metrics.subjectVerticalSpanNormalized >= t.minimumSubjectVerticalSpanNormalized,
      rounded(metrics.subjectVerticalSpanNormalized),
      `>=${t.minimumSubjectVerticalSpanNormalized}`,
    ),
    check(
      "lower-middle-not-empty-foreground",
      metrics.lowerMiddleSubjectShare >= t.minimumLowerMiddleSubjectShare,
      rounded(metrics.lowerMiddleSubjectShare),
      `>=${t.minimumLowerMiddleSubjectShare}`,
    ),
  ];
  return { pass: checks.every((item) => item.pass), checks };
}
