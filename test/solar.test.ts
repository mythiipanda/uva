import { describe, expect, it } from "vitest";
import type { Season } from "../src/types/game";
import {
  CHARLOTTESVILLE_LATITUDE_DEG,
  SEASONAL_SOLAR_DECLINATION_DEG,
  hourAtSolarElevation,
  semanticSolarHour,
  solarPosition,
} from "../src/game/world/solar";

const SEASONS: Season[] = ["spring", "summer", "autumn", "winter"];

describe("stylized Charlottesville solar model", () => {
  it("uses the Rotunda latitude and required seasonal declinations", () => {
    expect(CHARLOTTESVILLE_LATITUDE_DEG).toBe(38.03564);
    expect(SEASONAL_SOLAR_DECLINATION_DEG).toEqual({
      spring: 8,
      summer: 20,
      autumn: -3,
      winter: -18,
    });
  });

  it("is deterministic and returns unit direction vectors", () => {
    for (const season of SEASONS) {
      const a = solarPosition(15.375, season);
      const b = solarPosition(15.375, season);
      expect(a).toEqual(b);
      expect(Math.hypot(a.east, a.up, a.south)).toBeCloseTo(1, 8);
    }
  });

  it("maps morning eastward, afternoon westward, and noon toward the south", () => {
    for (const season of SEASONS) {
      const morning = solarPosition(9, season);
      const afternoon = solarPosition(15, season);
      const noon = solarPosition(12, season);
      expect(morning.east).toBeGreaterThan(0.25);
      expect(morning.south).toBeGreaterThan(0);
      expect(afternoon.east).toBeLessThan(-0.25);
      expect(afternoon.south).toBeGreaterThan(0);
      expect(Math.abs(noon.east)).toBeLessThan(1e-8);
      expect(noon.south).toBeGreaterThan(0.25);
    }
  });

  it("keeps semantic dawn, day, sunset, and night in their required elevation bands", () => {
    for (const season of SEASONS) {
      const dawn = solarPosition(semanticSolarHour("dawn", season), season);
      const day = solarPosition(semanticSolarHour("day", season), season);
      const sunset = solarPosition(semanticSolarHour("sunset", season), season);
      const night = solarPosition(semanticSolarHour("night", season), season);
      expect(dawn.elevationDeg).toBeGreaterThanOrEqual(2);
      expect(dawn.elevationDeg).toBeLessThanOrEqual(10);
      expect(day.elevationDeg).toBeGreaterThan(30);
      expect(sunset.elevationDeg).toBeGreaterThanOrEqual(6);
      expect(sunset.elevationDeg).toBeLessThanOrEqual(15);
      expect(night.elevationDeg).toBeLessThan(0);
    }
  });

  it("solves dawn and sunset on opposite sides of solar noon", () => {
    for (const season of SEASONS) {
      const dawn = hourAtSolarElevation(season, 8, "dawn");
      const sunset = hourAtSolarElevation(season, 8, "sunset");
      expect(dawn).toBeLessThan(12);
      expect(sunset).toBeGreaterThan(12);
      expect(solarPosition(dawn, season).elevationDeg).toBeCloseTo(8, 5);
      expect(solarPosition(sunset, season).elevationDeg).toBeCloseTo(8, 5);
    }
  });

  it("captures the seasonal spread of golden-hour clock time", () => {
    const summerSunset = semanticSolarHour("sunset", "summer");
    const winterSunset = semanticSolarHour("sunset", "winter");
    const summerDawn = semanticSolarHour("dawn", "summer");
    const winterDawn = semanticSolarHour("dawn", "winter");
    expect(summerSunset - winterSunset).toBeGreaterThan(1.5);
    expect(winterDawn - summerDawn).toBeGreaterThan(1.5);
  });
});
