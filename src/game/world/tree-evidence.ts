import type { WorldPoint } from "@/types/world";
import { axisCoords, type LawnAxis } from "./lawn";
import { MEASURED_CANOPY_BY_OSM_ID, type MeasuredCanopyEvidence } from "./measured-canopy-evidence";
import { MEASURED_CANOPY_PILOT_BY_TREE_ID } from "./measured-canopy-pilot";

export type MeasuredCanopyDimensions = Pick<
  MeasuredCanopyEvidence,
  "position" | "heightMeters" | "crownRadiusMeters" | "confidence"
>;

export const MEASURED_POSITION_CORRECTION_LIMIT_METERS = 2.5;
export const MEASURED_TREE_HEIGHT_MIN_METERS = 5;
export const MEASURED_TREE_HEIGHT_MAX_METERS = 35;
export const MEASURED_CROWN_RADIUS_MIN_METERS = 1.5;
export const MEASURED_CROWN_RADIUS_MAX_METERS = 14;
export const UPPER_LAWN_CLEAR_T_MIN_METERS = 0;
export const UPPER_LAWN_CLEAR_T_MAX_METERS = 22;
export const UPPER_LAWN_CLEAR_HALF_WIDTH_METERS = 52;

export interface TreePlacement {
  x: number;
  z: number;
  measured: MeasuredCanopyDimensions | null;
  positionCorrected: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function treeTrunkWidthScale(crownRadiusMeters: number, heightMeters: number): number {
  const crownRadius = clamp(crownRadiusMeters, MEASURED_CROWN_RADIUS_MIN_METERS, MEASURED_CROWN_RADIUS_MAX_METERS);
  const height = clamp(heightMeters, MEASURED_TREE_HEIGHT_MIN_METERS, MEASURED_TREE_HEIGHT_MAX_METERS);
  return clamp(0.72 + crownRadius * 0.085 + height * 0.012, 0.86, 1.72);
}

export function treePlacement(tree: Pick<WorldPoint, "id" | "position">): TreePlacement {
  const measured = MEASURED_CANOPY_BY_OSM_ID.get(tree.id) ?? null;
  if (measured) {
    const positionCorrected = measured.matchDistanceMeters <= MEASURED_POSITION_CORRECTION_LIMIT_METERS;
    return {
      x: positionCorrected ? measured.position[0] : tree.position[0],
      z: positionCorrected ? measured.position[1] : tree.position[1],
      measured,
      positionCorrected,
    };
  }
  const pilotMeasured = MEASURED_CANOPY_PILOT_BY_TREE_ID.get(tree.id) ?? null;
  if (pilotMeasured) {
    return { x: pilotMeasured.position[0], z: pilotMeasured.position[1], measured: pilotMeasured, positionCorrected: true };
  }
  return { x: tree.position[0], z: tree.position[1], measured: null, positionCorrected: false };
}

export function isUpperLawnClearZone(axis: LawnAxis | null, x: number, z: number): boolean {
  if (!axis) return false;
  const c = axisCoords(axis, x, z);
  return (
    c.t >= UPPER_LAWN_CLEAR_T_MIN_METERS &&
    c.t <= UPPER_LAWN_CLEAR_T_MAX_METERS &&
    Math.abs(c.l) <= UPPER_LAWN_CLEAR_HALF_WIDTH_METERS
  );
}
