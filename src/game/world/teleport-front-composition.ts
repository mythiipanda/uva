import type { Vec2 } from "@/types/world";

export interface CuratedFrontComposition {
  anchorOffset: Vec2;
  normal: Vec2;
  standoff: number;
  width: number;
  preferredLateralOffset: number;
  minimumLateralOffset: number;
  maximumLateralOffset: number;
  maximumNormalAlignmentDegrees: number;
  visualClearance?: number;
}

export interface FrontCompositionMetrics {
  anchorX: number;
  anchorZ: number;
  normalDistance: number;
  lateralOffset: number;
  centeringRatio: number;
  normalAlignmentDegrees: number;
  standoffError: number;
  radialDistance: number;
  detailAngularWidthDegrees: number;
  inFront: boolean;
}

export const CURATED_FRONT_COMPOSITIONS: Record<string, CuratedFrontComposition> = {
  "new-cabell-hall": {
    anchorOffset: [-23.838241931501827, 4.281010993204603],
    normal: [-0.38659889169119954, 0.922247958492257],
    standoff: 49,
    width: 21.46928037918364,
    preferredLateralOffset: 36,
    minimumLateralOffset: 33,
    maximumLateralOffset: 39,
    maximumNormalAlignmentDegrees: 42,
  },
  "shannon-library": {
    anchorOffset: [16.49738017625637, -39.058968838328894],
    normal: [0.3936127928592533, -0.919276329129353],
    standoff: 27.5,
    width: 28,
    preferredLateralOffset: 40,
    minimumLateralOffset: 37,
    maximumLateralOffset: 43,
    maximumNormalAlignmentDegrees: 58,
  },
  "fralin-museum": {
    anchorOffset: [3.633510064901124, 12.632204864051857],
    normal: [0.901666581518659, 0.4324319319528285],
    standoff: 22,
    width: 10.86876257906111,
    preferredLateralOffset: 8,
    minimumLateralOffset: 5,
    maximumLateralOffset: 11,
    maximumNormalAlignmentDegrees: 28,
    visualClearance: 16,
  },
};

function angularDifferenceDegrees(a: number, b: number): number {
  return Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) * 180 / Math.PI;
}

export function curatedFrontAnchor(targetX: number, targetZ: number, composition: CuratedFrontComposition): Vec2 {
  return [targetX + composition.anchorOffset[0], targetZ + composition.anchorOffset[1]];
}

export function measureCuratedFrontComposition(
  x: number,
  z: number,
  targetX: number,
  targetZ: number,
  composition: CuratedFrontComposition,
): FrontCompositionMetrics {
  const [anchorX, anchorZ] = curatedFrontAnchor(targetX, targetZ, composition);
  const [nx, nz] = composition.normal;
  const tx = -nz;
  const tz = nx;
  const rx = x - anchorX;
  const rz = z - anchorZ;
  const normalDistance = rx * nx + rz * nz;
  const lateralOffset = rx * tx + rz * tz;
  const radialDistance = Math.hypot(rx, rz);
  const arrivalAngle = Math.atan2(rz, rx);
  const normalAngle = Math.atan2(nz, nx);
  return {
    anchorX,
    anchorZ,
    normalDistance,
    lateralOffset,
    centeringRatio: Math.abs(lateralOffset) / Math.max(1, composition.width / 2),
    normalAlignmentDegrees: radialDistance < 1 ? 180 : angularDifferenceDegrees(arrivalAngle, normalAngle),
    standoffError: normalDistance - composition.standoff,
    radialDistance,
    detailAngularWidthDegrees: radialDistance < 1 ? 180 : 2 * Math.atan((composition.width / 2) / radialDistance) * 180 / Math.PI,
    inFront: normalDistance > 0,
  };
}
