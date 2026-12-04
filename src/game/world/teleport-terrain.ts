import type { TerrainSampler } from "./terrain-sampler";

export interface ArrivalTerrainStability {
  maxSlope: number;
  meanSlope: number;
  relief: number;
}

export const ARRIVAL_TERRAIN_PROBE_RADIUS = 0.8;
export const MAXIMUM_SAFE_ARRIVAL_TERRAIN_SLOPE = 0.35;
export const STEEPEST_REASONABLE_ARRIVAL_SLOPE = 0.24;
export const STEEPEST_REASONABLE_ARRIVAL_RELIEF = 0.4;

const STEEP_SLOPE_SCORE_PENALTY = 140;
const TERRAIN_SAMPLE_DIRECTIONS = 8;

export function measureArrivalTerrainStability(terrain: TerrainSampler, x: number, z: number): ArrivalTerrainStability {
  if (!terrain.hasTerrain) return { maxSlope: 0, meanSlope: 0, relief: 0 };
  const centerY = terrain.sampleHeight(x, z);
  let maxSlope = 0;
  let meanSlope = 0;
  let lowest = centerY;
  let highest = centerY;
  for (let index = 0; index < TERRAIN_SAMPLE_DIRECTIONS; index += 1) {
    const angle = (index / TERRAIN_SAMPLE_DIRECTIONS) * Math.PI * 2;
    const sampleY = terrain.sampleHeight(
      x + Math.cos(angle) * ARRIVAL_TERRAIN_PROBE_RADIUS,
      z + Math.sin(angle) * ARRIVAL_TERRAIN_PROBE_RADIUS,
    );
    const slope = Math.abs(sampleY - centerY) / ARRIVAL_TERRAIN_PROBE_RADIUS;
    maxSlope = Math.max(maxSlope, slope);
    meanSlope += slope / TERRAIN_SAMPLE_DIRECTIONS;
    lowest = Math.min(lowest, sampleY);
    highest = Math.max(highest, sampleY);
  }
  return { maxSlope, meanSlope, relief: highest - lowest };
}

export function arrivalTerrainScorePenalty(stability: ArrivalTerrainStability): number {
  return Math.max(0, stability.maxSlope - STEEPEST_REASONABLE_ARRIVAL_SLOPE) * STEEP_SLOPE_SCORE_PENALTY;
}
