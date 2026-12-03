import type { WorldSnapshot } from "@/types/world";
import { lawnAxis } from "./lawn";
import { isUpperLawnClearZone, treePlacement } from "./tree-evidence";

export interface CentralViewOccluder {
  id: string;
  kind: "tree" | "lamp";
  distance: number;
  alongDistance: number;
  lateralOffset: number;
  angularWidthDegrees: number;
  angularOffsetDegrees: number;
  visualWidthDegrees: number;
  severity: number;
}

export interface SightlineAssessment {
  occluders: CentralViewOccluder[];
  maxSeverity: number;
  totalSeverity: number;
}

export interface CanopyCompositionOccluder {
  id: string;
  distance: number;
  alongDistance: number;
  lateralOffset: number;
  crownRadiusMeters: number;
  angularWidthDegrees: number;
  angularOffsetDegrees: number;
  visualWidthDegrees: number;
  severity: number;
}

export interface CanopyCompositionAssessment {
  occluders: CanopyCompositionOccluder[];
  maxSeverity: number;
  totalSeverity: number;
}

export interface ViewOccluderIndex {
  assessSightline(fromX: number, fromZ: number, aimX: number, aimZ: number): SightlineAssessment;
  assessCanopyComposition(fromX: number, fromZ: number, aimX: number, aimZ: number): CanopyCompositionAssessment;
}

interface ViewOccluder {
  id: string;
  kind: "tree" | "lamp";
  x: number;
  z: number;
  radius: number;
  crownRadius: number;
}

export const MATERIAL_CENTRAL_VIEW_SEVERITY = 0.65;

const OCCLUDER_CELL_SIZE = 48;
const CENTRAL_VIEW_HALF_ANGLE = 7 * Math.PI / 180;
const FORWARD_COMPOSITION_HALF_ANGLE = 30 * Math.PI / 180;
const WIDTH_REFERENCE_ANGLE = 6 * Math.PI / 180;
const EDGE_INTRUSION_MINIMUM_WIDTH = 8 * Math.PI / 180;
const NEAR_FIELD_OCCLUDER_DISTANCE = 40;
const MINIMUM_ALONG_DISTANCE = 0.15;
const MAXIMUM_TOTAL_SEVERITY = 1.4;
const MAXIMUM_WIDTH_FACTOR = 1.5;
const TREE_TRUNK_BASE_RADIUS = 0.32;
const TREE_TRUNK_COMPOSITION_PADDING = 0.08;
const FALLBACK_TREE_TRUNK_WIDTH_SCALE = 1.2;
const LAMP_OCCLUDER_RADIUS = 0.14;
const FALLBACK_TREE_CROWN_RADIUS = 3;
const CANOPY_WIDTH_REFERENCE_ANGLE = 12 * Math.PI / 180;
const CANOPY_NEAR_FIELD_DISTANCE = 38;
const CANOPY_MAXIMUM_WIDTH_FACTOR = 1.4;
const CANOPY_MAXIMUM_TOTAL_SEVERITY = 1.6;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function treeOccluderRadius(crownRadiusMeters: number | null, heightMeters: number | null): number {
  const widthScale = crownRadiusMeters === null || heightMeters === null
    ? FALLBACK_TREE_TRUNK_WIDTH_SCALE
    : clamp(0.72 + clamp(crownRadiusMeters, 2.2, 9.5) * 0.085 + clamp(heightMeters, 7, 24) * 0.012, 0.86, 1.72);
  return TREE_TRUNK_BASE_RADIUS * widthScale + TREE_TRUNK_COMPOSITION_PADDING;
}

function emptyAssessment(): SightlineAssessment {
  return { occluders: [], maxSeverity: 0, totalSeverity: 0 };
}

function forwardCompositionWeightAntiderivative(angle: number): number {
  if (angle < 0) return angle + angle * angle / (2 * FORWARD_COMPOSITION_HALF_ANGLE);
  return angle - angle * angle / (2 * FORWARD_COMPOSITION_HALF_ANGLE);
}

function forwardCompositionVisualWidth(centerAngle: number, angularRadius: number): number {
  const minimum = Math.max(centerAngle - angularRadius, -FORWARD_COMPOSITION_HALF_ANGLE);
  const maximum = Math.min(centerAngle + angularRadius, FORWARD_COMPOSITION_HALF_ANGLE);
  if (maximum <= minimum) return 0;
  return forwardCompositionWeightAntiderivative(maximum) - forwardCompositionWeightAntiderivative(minimum);
}

export function createViewOccluderIndex(world: WorldSnapshot): ViewOccluderIndex {
  const grid = new Map<string, ViewOccluder[]>();
  const axis = lawnAxis(world);

  const insert = (occluder: ViewOccluder): void => {
    const key = `${Math.floor(occluder.x / OCCLUDER_CELL_SIZE)},${Math.floor(occluder.z / OCCLUDER_CELL_SIZE)}`;
    let bucket = grid.get(key);
    if (!bucket) {
      bucket = [];
      grid.set(key, bucket);
    }
    bucket.push(occluder);
  };

  for (const point of world.points) {
    if (point.kind === "tree") {
      const placement = treePlacement(point);
      if (isUpperLawnClearZone(axis, placement.x, placement.z)) continue;
      insert({
        id: point.id,
        kind: "tree",
        x: placement.x,
        z: placement.z,
        radius: treeOccluderRadius(placement.measured?.crownRadiusMeters ?? null, placement.measured?.heightMeters ?? null),
        crownRadius: placement.measured?.crownRadiusMeters ?? FALLBACK_TREE_CROWN_RADIUS,
      });
    } else if (point.kind === "lamp") {
      insert({ id: point.id, kind: "lamp", x: point.position[0], z: point.position[1], radius: LAMP_OCCLUDER_RADIUS, crownRadius: 0 });
    }
  }

  const near = (x: number, z: number, range: number): ViewOccluder[] => {
    const result: ViewOccluder[] = [];
    const minCX = Math.floor((x - range) / OCCLUDER_CELL_SIZE);
    const maxCX = Math.floor((x + range) / OCCLUDER_CELL_SIZE);
    const minCZ = Math.floor((z - range) / OCCLUDER_CELL_SIZE);
    const maxCZ = Math.floor((z + range) / OCCLUDER_CELL_SIZE);
    for (let cx = minCX; cx <= maxCX; cx += 1) {
      for (let cz = minCZ; cz <= maxCZ; cz += 1) {
        const bucket = grid.get(`${cx},${cz}`);
        if (bucket) result.push(...bucket);
      }
    }
    return result;
  };

  return {
    assessSightline(fromX, fromZ, aimX, aimZ) {
      const viewX = aimX - fromX;
      const viewZ = aimZ - fromZ;
      const viewDistance = Math.hypot(viewX, viewZ);
      if (viewDistance < 1) return emptyAssessment();
      const ux = viewX / viewDistance;
      const uz = viewZ / viewDistance;
      const alongLimit = Math.min(viewDistance + 0.75, NEAR_FIELD_OCCLUDER_DISTANCE);
      const occluders: CentralViewOccluder[] = [];
      let totalSeverity = 0;
      let maxSeverity = 0;

      for (const occluder of near(fromX, fromZ, NEAR_FIELD_OCCLUDER_DISTANCE + 2)) {
        const dx = occluder.x - fromX;
        const dz = occluder.z - fromZ;
        const along = dx * ux + dz * uz;
        if (along < MINIMUM_ALONG_DISTANCE || along > alongLimit) continue;
        const lateral = Math.abs(dx * uz - dz * ux);
        const distance = Math.hypot(dx, dz);
        const angularOffset = Math.atan2(lateral, along);
        const angularRadius = Math.atan(occluder.radius / Math.max(distance, 0.001));
        const angularWidth = 2 * angularRadius;
        const centralUnobstructedAngle = Math.max(0, angularOffset - angularRadius);
        const intersectsCentralView = centralUnobstructedAngle < CENTRAL_VIEW_HALF_ANGLE;
        const proximityFactor = clamp(1.15 - along / 35, 0.35, 1);
        let centralSeverity = 0;
        if (intersectsCentralView) {
          const centrality = 1 - centralUnobstructedAngle / CENTRAL_VIEW_HALF_ANGLE;
          const widthFactor = clamp(angularWidth / WIDTH_REFERENCE_ANGLE, 0.2, MAXIMUM_WIDTH_FACTOR);
          centralSeverity = centrality * widthFactor * proximityFactor;
        }
        let edgeSeverity = 0;
        let visualWidth = 0;
        if (angularWidth >= EDGE_INTRUSION_MINIMUM_WIDTH) {
          visualWidth = forwardCompositionVisualWidth(angularOffset, angularRadius);
          edgeSeverity = clamp(visualWidth / WIDTH_REFERENCE_ANGLE, 0, MAXIMUM_WIDTH_FACTOR) * proximityFactor;
        }
        const severity = Math.max(centralSeverity, edgeSeverity);
        if (severity <= 0) continue;
        totalSeverity += severity;
        maxSeverity = Math.max(maxSeverity, severity);
        occluders.push({
          id: occluder.id,
          kind: occluder.kind,
          distance,
          alongDistance: along,
          lateralOffset: lateral,
          angularWidthDegrees: angularWidth * 180 / Math.PI,
          angularOffsetDegrees: angularOffset * 180 / Math.PI,
          visualWidthDegrees: visualWidth * 180 / Math.PI,
          severity,
        });
      }

      occluders.sort((a, b) => b.severity - a.severity);
      return {
        occluders,
        maxSeverity,
        totalSeverity: Math.min(MAXIMUM_TOTAL_SEVERITY, totalSeverity),
      };
    },

    assessCanopyComposition(fromX, fromZ, aimX, aimZ) {
      const viewX = aimX - fromX;
      const viewZ = aimZ - fromZ;
      const viewDistance = Math.hypot(viewX, viewZ);
      if (viewDistance < 1) return { occluders: [], maxSeverity: 0, totalSeverity: 0 };
      const ux = viewX / viewDistance;
      const uz = viewZ / viewDistance;
      const alongLimit = Math.min(viewDistance + 1, CANOPY_NEAR_FIELD_DISTANCE);
      const occluders: CanopyCompositionOccluder[] = [];
      let totalSeverity = 0;
      let maxSeverity = 0;

      for (const occluder of near(fromX, fromZ, CANOPY_NEAR_FIELD_DISTANCE + 2)) {
        if (occluder.kind !== "tree") continue;
        const dx = occluder.x - fromX;
        const dz = occluder.z - fromZ;
        const along = dx * ux + dz * uz;
        if (along < MINIMUM_ALONG_DISTANCE || along > alongLimit) continue;
        const lateral = Math.abs(dx * uz - dz * ux);
        const distance = Math.hypot(dx, dz);
        const angularOffset = Math.atan2(lateral, along);
        const angularRadius = Math.atan(occluder.crownRadius / Math.max(distance, 0.001));
        const visualWidth = forwardCompositionVisualWidth(angularOffset, angularRadius);
        if (visualWidth <= 0) continue;
        const proximityFactor = clamp(1.12 - along / 36, 0.25, 1);
        const severity = clamp(visualWidth / CANOPY_WIDTH_REFERENCE_ANGLE, 0, CANOPY_MAXIMUM_WIDTH_FACTOR) * proximityFactor;
        if (severity <= 0) continue;
        totalSeverity += severity;
        maxSeverity = Math.max(maxSeverity, severity);
        occluders.push({
          id: occluder.id,
          distance,
          alongDistance: along,
          lateralOffset: lateral,
          crownRadiusMeters: occluder.crownRadius,
          angularWidthDegrees: 2 * angularRadius * 180 / Math.PI,
          angularOffsetDegrees: angularOffset * 180 / Math.PI,
          visualWidthDegrees: visualWidth * 180 / Math.PI,
          severity,
        });
      }

      occluders.sort((a, b) => b.severity - a.severity);
      return {
        occluders,
        maxSeverity,
        totalSeverity: Math.min(CANOPY_MAXIMUM_TOTAL_SEVERITY, totalSeverity),
      };
    },
  };
}
