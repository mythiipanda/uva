import type { Vec2 } from "@/types/world";
import { polygonDistance } from "./geo";

export interface FramingMassingVolume {
  id: string;
  points: readonly Vec2[];
  holes: readonly Vec2[][];
  cx: number;
  cz: number;
  topY: number;
}

export interface ArrivalFramingMetrics {
  nearestClearance: number;
  horizontalSpreadDegrees: number;
  centralFrameOverlapDegrees: number;
  centralFrameFillRatio: number;
  topElevationDegrees: number;
  viewDistance: number;
  widthShapeId: string;
  heightShapeId: string;
}

const FIRST_PERSON_VERTICAL_FOV_DEGREES = 55;
const REFERENCE_COMPOSITION_ASPECT = 1.6;
const ROOFLINE_CONTEXT_MARGIN_DEGREES = 3.5;
const EXTENDED_FACADE_HORIZONTAL_MARGIN_DEGREES = 12;
const REFERENCE_HORIZONTAL_FOV_DEGREES = degrees(
  2 * Math.atan(Math.tan(FIRST_PERSON_VERTICAL_FOV_DEGREES * Math.PI / 360) * REFERENCE_COMPOSITION_ASPECT),
);

export const ARRIVAL_COMPOSITION_TOP_ELEVATION_DEGREES = FIRST_PERSON_VERTICAL_FOV_DEGREES / 2 - ROOFLINE_CONTEXT_MARGIN_DEGREES;
export const ARRIVAL_COMPOSITION_HORIZONTAL_SPREAD_DEGREES = REFERENCE_HORIZONTAL_FOV_DEGREES + EXTENDED_FACADE_HORIZONTAL_MARGIN_DEGREES;
export const ARRIVAL_COMPOSITION_CENTRAL_FRAME_HALF_ANGLE_DEGREES = REFERENCE_HORIZONTAL_FOV_DEGREES / 4;

export const ARRIVAL_FIRST_PERSON_EYE_HEIGHT = 1.55;
const MINIMUM_SHAPE_DISTANCE = 1;
const MINIMUM_ALONG_DISTANCE = 0.5;
const HORIZONTAL_PENALTY_MARGIN_DEGREES = 6;
const VERTICAL_PENALTY_PER_DEGREE = 3;
const HORIZONTAL_PENALTY_PER_DEGREE = 3;

function degrees(radians: number): number {
  return radians * 180 / Math.PI;
}

function forwardAngularRange(x: number, z: number, ux: number, uz: number, points: readonly Vec2[]): [number, number] | null {
  let minimumAngle = Infinity;
  let maximumAngle = -Infinity;
  const projected = points.map((point) => {
    const dx = point[0] - x;
    const dz = point[1] - z;
    return { along: dx * ux + dz * uz, lateral: dx * uz - dz * ux };
  });
  const include = (along: number, lateral: number): void => {
    const angle = Math.atan2(lateral, along);
    minimumAngle = Math.min(minimumAngle, angle);
    maximumAngle = Math.max(maximumAngle, angle);
  };
  for (const point of projected) {
    if (point.along >= MINIMUM_ALONG_DISTANCE) include(point.along, point.lateral);
  }
  for (let index = 0; index < projected.length; index += 1) {
    const a = projected[index]!;
    const b = projected[(index + 1) % projected.length]!;
    if ((a.along >= MINIMUM_ALONG_DISTANCE) === (b.along >= MINIMUM_ALONG_DISTANCE)) continue;
    const t = (MINIMUM_ALONG_DISTANCE - a.along) / (b.along - a.along);
    include(MINIMUM_ALONG_DISTANCE, a.lateral + (b.lateral - a.lateral) * t);
  }
  if (!Number.isFinite(minimumAngle) || !Number.isFinite(maximumAngle)) return null;
  return [minimumAngle, maximumAngle];
}

export function measureArrivalFraming(
  x: number,
  z: number,
  groundY: number,
  aimX: number,
  aimZ: number,
  shapes: readonly FramingMassingVolume[],
): ArrivalFramingMetrics | null {
  if (shapes.length === 0) return null;
  const viewX = aimX - x;
  const viewZ = aimZ - z;
  const viewDistance = Math.hypot(viewX, viewZ);
  if (viewDistance < 1) return null;
  const ux = viewX / viewDistance;
  const uz = viewZ / viewDistance;
  const eyeY = groundY + ARRIVAL_FIRST_PERSON_EYE_HEIGHT;

  let nearestClearance = Infinity;
  let horizontalSpreadDegrees = 0;
  let centralFrameOverlapDegrees = 0;
  let topElevationDegrees = 0;
  let widthShapeId = "";
  let heightShapeId = "";
  const centralFrameHalfAngle = ARRIVAL_COMPOSITION_CENTRAL_FRAME_HALF_ANGLE_DEGREES * Math.PI / 180;

  for (const shape of shapes) {
    const clearance = polygonDistance(x, z, shape.points, shape.holes);
    nearestClearance = Math.min(nearestClearance, clearance);

    const elevation = degrees(Math.atan((shape.topY - eyeY) / Math.max(MINIMUM_SHAPE_DISTANCE, clearance)));
    if (elevation > topElevationDegrees) {
      topElevationDegrees = elevation;
      heightShapeId = shape.id;
    }

    const range = forwardAngularRange(x, z, ux, uz, shape.points);
    if (!range) continue;
    const spread = degrees(range[1] - range[0]);
    if (spread > horizontalSpreadDegrees) {
      horizontalSpreadDegrees = spread;
      widthShapeId = shape.id;
    }
    const centralOverlap = Math.max(0, Math.min(range[1], centralFrameHalfAngle) - Math.max(range[0], -centralFrameHalfAngle));
    centralFrameOverlapDegrees = Math.max(centralFrameOverlapDegrees, degrees(centralOverlap));
  }

  return {
    nearestClearance,
    horizontalSpreadDegrees,
    centralFrameOverlapDegrees,
    centralFrameFillRatio: centralFrameOverlapDegrees / (ARRIVAL_COMPOSITION_CENTRAL_FRAME_HALF_ANGLE_DEGREES * 2),
    topElevationDegrees,
    viewDistance,
    widthShapeId,
    heightShapeId,
  };
}

export function arrivalFramingPenalty(metrics: ArrivalFramingMetrics): number {
  const verticalExcess = Math.max(0, metrics.topElevationDegrees - ARRIVAL_COMPOSITION_TOP_ELEVATION_DEGREES);
  const horizontalExcess = Math.max(
    0,
    metrics.horizontalSpreadDegrees - (ARRIVAL_COMPOSITION_HORIZONTAL_SPREAD_DEGREES - HORIZONTAL_PENALTY_MARGIN_DEGREES),
  );
  return verticalExcess * VERTICAL_PENALTY_PER_DEGREE + horizontalExcess * HORIZONTAL_PENALTY_PER_DEGREE;
}
