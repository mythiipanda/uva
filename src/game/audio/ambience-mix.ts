import { pointInPolygon } from "@/game/world/geo";
import type { Season } from "@/types/game";
import type { Vec2, WorldArea, WorldSnapshot } from "@/types/world";

export type AmbienceSurfaceKind = WorldArea["kind"] | "unknown";

export interface AmbienceMix {
  air: number;
  leaves: number;
  grass: number;
  insects: number;
}

export interface AmbienceMixInput {
  hourOfDay: number;
  season: Season;
  surface: AmbienceSurfaceKind;
  playerSpeed: number;
}

export const AMBIENCE_LAYER_MAX = {
  air: 0.03,
  leaves: 0.011,
  grass: 0.007,
  insects: 0.0055,
} as const;

const OPENNESS: Record<AmbienceSurfaceKind, number> = {
  grass: 1,
  sports: 0.86,
  water: 0.9,
  plaza: 0.76,
  wood: 0.44,
  parking: 0.7,
  construction: 0.66,
  unknown: 0.7,
};

const FOLIAGE: Record<AmbienceSurfaceKind, number> = {
  wood: 1,
  grass: 0.58,
  sports: 0.4,
  unknown: 0.45,
  plaza: 0.24,
  water: 0.16,
  parking: 0.18,
  construction: 0.12,
};

const TURF: Record<AmbienceSurfaceKind, number> = {
  grass: 1,
  sports: 0.82,
  wood: 0.56,
  unknown: 0.42,
  plaza: 0.08,
  water: 0,
  parking: 0.05,
  construction: 0.1,
};

const FOLIAGE_SEASON: Record<Season, number> = {
  spring: 0.62,
  summer: 0.78,
  autumn: 1,
  winter: 0.2,
};

const INSECT_SEASON: Record<Season, number> = {
  spring: 0.65,
  summer: 1,
  autumn: 0.48,
  winter: 0,
};

const TURF_SEASON: Record<Season, number> = {
  spring: 0.82,
  summer: 1,
  autumn: 0.74,
  winter: 0.34,
};

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function nightFactor(hourOfDay: number): number {
  const hour = ((hourOfDay % 24) + 24) % 24;
  if (hour >= 19 || hour < 4) return 1;
  if (hour >= 17) return smoothstep(17, 19, hour);
  if (hour < 6) return 1 - smoothstep(4, 6, hour);
  return 0;
}

export function mixEnvironmentalAmbience({ hourOfDay, season, surface, playerSpeed }: AmbienceMixInput): AmbienceMix {
  const night = nightFactor(hourOfDay);
  const openness = OPENNESS[surface];
  const foliage = FOLIAGE[surface];
  const turf = TURF[surface];
  const speedFactor = clamp01(playerSpeed / 4.6);

  return {
    air: clamp01((0.58 + 0.42 * openness) * (0.86 + 0.14 * night)),
    leaves: clamp01(FOLIAGE_SEASON[season] * foliage),
    grass: clamp01(TURF_SEASON[season] * turf * (0.12 + 0.88 * speedFactor)),
    insects: clamp01(INSECT_SEASON[season] * Math.pow(night, 1.35) * (0.78 + 0.22 * foliage)),
  };
}

interface SampledArea {
  kind: AmbienceSurfaceKind;
  outline: readonly Vec2[];
  holes: readonly (readonly Vec2[])[];
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  extent: number;
}

function insideArea(area: SampledArea, x: number, z: number): boolean {
  if (x < area.minX || x > area.maxX || z < area.minZ || z > area.maxZ) return false;
  if (!pointInPolygon(x, z, area.outline)) return false;
  for (const hole of area.holes) {
    if (pointInPolygon(x, z, hole)) return false;
  }
  return true;
}

export type AmbienceSurfaceSampler = (x: number, z: number) => AmbienceSurfaceKind;

export function createAmbienceSurfaceSampler(world: WorldSnapshot): AmbienceSurfaceSampler {
  const areas: SampledArea[] = world.areas.map((area) => {
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (const [x, z] of area.outline) {
      minX = Math.min(minX, x);
      minZ = Math.min(minZ, z);
      maxX = Math.max(maxX, x);
      maxZ = Math.max(maxZ, z);
    }
    return {
      kind: area.kind,
      outline: area.outline,
      holes: area.holes ?? [],
      minX,
      minZ,
      maxX,
      maxZ,
      extent: Math.max(1, (maxX - minX) * (maxZ - minZ)),
    };
  });
  areas.sort((a, b) => a.extent - b.extent);

  return (x, z) => {
    for (const area of areas) {
      if (insideArea(area, x, z)) return area.kind;
    }
    return "unknown";
  };
}
