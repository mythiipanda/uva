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

export const ARRIVAL_FIRST_PERSON_EYE_HEIGHT = 1.55;
const MINIMUM_SHAPE_DISTANCE = 1;
const MINIMUM_ALONG_DISTANCE = 0.5;
const HORIZONTAL_PENALTY_MARGIN_DEGREES = 6;
const VERTICAL_PENALTY_PER_DEGREE = 3;
const HORIZONTAL_PENALTY_PER_DEGREE = 3;

function degrees(radians: number): number {
  return radians * 180 / Math.PI;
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
  let topElevationDegrees = 0;
  let widthShapeId = "";
  let heightShapeId = "";

  for (const shape of shapes) {
    const clearance = polygonDistance(x, z, shape.points, shape.holes);
    nearestClearance = Math.min(nearestClearance, clearance);

    const elevation = degrees(Math.atan((shape.topY - eyeY) / Math.max(MINIMUM_SHAPE_DISTANCE, clearance)));
    if (elevation > topElevationDegrees) {
      topElevationDegrees = elevation;
      heightShapeId = shape.id;
    }

    let minimumAngle = Infinity;
    let maximumAngle = -Infinity;
    for (const point of shape.points) {
      const dx = point[0] - x;
      const dz = point[1] - z;
      const along = dx * ux + dz * uz;
      if (along < MINIMUM_ALONG_DISTANCE) continue;
      const lateral = dx * uz - dz * ux;
      const angle = Math.atan2(lateral, along);
      minimumAngle = Math.min(minimumAngle, angle);
      maximumAngle = Math.max(maximumAngle, angle);
    }
    if (!Number.isFinite(minimumAngle) || !Number.isFinite(maximumAngle)) continue;
    const spread = degrees(maximumAngle - minimumAngle);
    if (spread > horizontalSpreadDegrees) {
      horizontalSpreadDegrees = spread;
      widthShapeId = shape.id;
    }
  }

  return {
    nearestClearance,
    horizontalSpreadDegrees,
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
