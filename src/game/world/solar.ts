import type { Season } from "@/types/game";

export type SemanticSolarTime = "dawn" | "day" | "sunset" | "night";

export const CHARLOTTESVILLE_LATITUDE_DEG = 38.03564;
export const SEASONAL_SOLAR_DECLINATION_DEG: Record<Season, number> = {
  spring: 8,
  summer: 20,
  autumn: -3,
  winter: -18,
};

const SEMANTIC_DAWN_ELEVATION_DEG = 6;
const SEMANTIC_SUNSET_ELEVATION_DEG = 9;
const SEMANTIC_NIGHT_HOUR = 22;

export interface SolarPosition {
  hour: number;
  season: Season;
  declinationDeg: number;
  hourAngleDeg: number;
  elevationDeg: number;
  azimuthDeg: number;
  east: number;
  up: number;
  south: number;
}

function radians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function degrees(rad: number): number {
  return (rad * 180) / Math.PI;
}

function normalizeHour(hour: number): number {
  return ((hour % 24) + 24) % 24;
}

function clampUnit(value: number): number {
  return Math.max(-1, Math.min(1, value));
}

export function solarPosition(hour: number, season: Season): SolarPosition {
  const normalizedHour = normalizeHour(hour);
  const latitude = radians(CHARLOTTESVILLE_LATITUDE_DEG);
  const declinationDeg = SEASONAL_SOLAR_DECLINATION_DEG[season];
  const declination = radians(declinationDeg);
  const hourAngleDeg = (normalizedHour - 12) * 15;
  const hourAngle = radians(hourAngleDeg);
  const sinElevation = clampUnit(
    Math.sin(latitude) * Math.sin(declination) + Math.cos(latitude) * Math.cos(declination) * Math.cos(hourAngle),
  );
  const elevationDeg = degrees(Math.asin(sinElevation));
  const east = -Math.cos(declination) * Math.sin(hourAngle);
  const north = (Math.sin(declination) - sinElevation * Math.sin(latitude)) / Math.cos(latitude);
  const south = -north;
  const azimuthDeg = (degrees(Math.atan2(east, north)) + 360) % 360;
  return {
    hour: normalizedHour,
    season,
    declinationDeg,
    hourAngleDeg,
    elevationDeg,
    azimuthDeg,
    east,
    up: sinElevation,
    south,
  };
}

export function hourAtSolarElevation(season: Season, elevationDeg: number, side: "dawn" | "sunset"): number {
  const latitude = radians(CHARLOTTESVILLE_LATITUDE_DEG);
  const declination = radians(SEASONAL_SOLAR_DECLINATION_DEG[season]);
  const elevation = radians(elevationDeg);
  const cosineHourAngle = clampUnit(
    (Math.sin(elevation) - Math.sin(latitude) * Math.sin(declination)) / (Math.cos(latitude) * Math.cos(declination)),
  );
  const hourAngleDeg = degrees(Math.acos(cosineHourAngle));
  return side === "dawn" ? 12 - hourAngleDeg / 15 : 12 + hourAngleDeg / 15;
}

export function semanticSolarHour(time: SemanticSolarTime, season: Season): number {
  if (time === "dawn") return hourAtSolarElevation(season, SEMANTIC_DAWN_ELEVATION_DEG, "dawn");
  if (time === "day") return 12;
  if (time === "sunset") return hourAtSolarElevation(season, SEMANTIC_SUNSET_ELEVATION_DEG, "sunset");
  return SEMANTIC_NIGHT_HOUR;
}
