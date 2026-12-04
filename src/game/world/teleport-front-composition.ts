import type { Vec2 } from "@/types/world";

export interface CuratedFrontComposition {
  anchorOffset: Vec2;
  normal: Vec2;
  standoff: number;
  width: number;
}

export interface FrontCompositionMetrics {
  anchorX: number;
  anchorZ: number;
  normalDistance: number;
  lateralOffset: number;
  centeringRatio: number;
  normalAlignmentDegrees: number;
  standoffError: number;
  inFront: boolean;
}

export const CURATED_FRONT_COMPOSITIONS: Record<string, CuratedFrontComposition> = {
  "new-cabell-hall": {
    anchorOffset: [41.6617580684982, 24.8310109932046],
    normal: [0.922188, 0.386731],
    standoff: 32,
    width: 22,
  },
  "fralin-museum": {
    anchorOffset: [13.20760621, -0.378647],
    normal: [0.900469, 0.434920],
    standoff: 25,
    width: 22,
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
    inFront: normalDistance > 0,
  };
}
