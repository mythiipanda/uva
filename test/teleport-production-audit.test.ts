import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decodeWorldPack } from "../src/game/world/pack";
import { ATHLETIC_FRONTAGE_HINTS } from "../src/game/world/landmarks/athletic";
import { auditTeleportDestinations } from "../src/game/world/teleport-audit";
import {
  ARRIVAL_COMPOSITION_HORIZONTAL_SPREAD_DEGREES,
  ARRIVAL_COMPOSITION_TOP_ELEVATION_DEGREES,
} from "../src/game/world/teleport-framing";
import { CURATED_FRONT_COMPOSITIONS } from "../src/game/world/teleport-front-composition";
import { MATERIAL_CENTRAL_VIEW_SEVERITY } from "../src/game/world/teleport-sightlines";
import {
  MAXIMUM_SAFE_ARRIVAL_TERRAIN_SLOPE,
  STEEPEST_REASONABLE_ARRIVAL_RELIEF,
  STEEPEST_REASONABLE_ARRIVAL_SLOPE,
} from "../src/game/world/teleport-terrain";

function angularDifferenceDegrees(a: number, b: number): number {
  return Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) * 180 / Math.PI;
}

describe("production teleport destination audit", () => {
  const world = decodeWorldPack(readFileSync("public/data/world.bin"));
  const report = auditTeleportDestinations(world);
  const nonhiddenLandmarks = world.landmarks.filter((landmark) => !landmark.hidden);

  it("audits every nonhidden landmark through the production world pack", () => {
    expect(nonhiddenLandmarks.length).toBe(29);
    expect(report.results.map((result) => result.landmarkId).sort()).toEqual(nonhiddenLandmarks.map((landmark) => landmark.id).sort());
  });

  it("keeps every destination supported, collision-free, and outside massing geometry", () => {
    expect(report.violations).toEqual([]);
    for (const result of report.results) {
      expect(result.rayDelta, result.landmarkId).toBeCloseTo(0, 4);
      expect(result.massingClearance, `${result.landmarkId}: ${result.nearestMassingId}`).toBeGreaterThanOrEqual(0.75);
    }
  });

  it("keeps every arrival off steep or implausibly discontinuous terrain", () => {
    const steepest = report.results.reduce((maximum, result) => Math.max(maximum, result.terrainMaxSlope), 0);
    const steepCount = report.results.filter((result) => result.terrainMaxSlope >= STEEPEST_REASONABLE_ARRIVAL_SLOPE).length;
    expect(steepest).toBeLessThanOrEqual(MAXIMUM_SAFE_ARRIVAL_TERRAIN_SLOPE);
    expect(steepCount).toBe(0);
    expect(steepest).toBeLessThan(STEEPEST_REASONABLE_ARRIVAL_SLOPE);
    for (const result of report.results) {
      expect(result.terrainMaxSlope, `${result.landmarkId}: ${(result.terrainMaxSlope * 100).toFixed(1)}%`).toBeLessThan(STEEPEST_REASONABLE_ARRIVAL_SLOPE);
      expect(result.terrainRelief, result.landmarkId).toBeLessThan(STEEPEST_REASONABLE_ARRIVAL_RELIEF);
    }
  });

  it("keeps massed-landmark arrivals outside close facade overlap and aims yaw at the computed aim point", () => {
    for (const result of report.results) {
      if (result.targetMassingIds.length > 0) {
        expect(
          result.targetMassingClearance,
          `${result.landmarkId}: ${result.targetMassingIds.join("|")}@${result.targetMassingClearance.toFixed(2)}`,
        ).toBeGreaterThanOrEqual(5);
      }
      if (result.aimDistance >= 1) {
        expect(result.yawAimErrorDegrees, result.landmarkId).toBeLessThanOrEqual(0.5);
      }
    }
  });

  it("keeps terrain-refined Lawn facade arrivals both stable and circulation-adjacent", () => {
    const result = report.results.find((item) => item.landmarkId === "pavilion-viii");
    expect(result).toBeDefined();
    if (!result) return;
    expect(result.terrainMaxSlope).toBeLessThan(STEEPEST_REASONABLE_ARRIVAL_SLOPE);
    expect(result.walkwayDistance).toBeLessThanOrEqual(1);
    expect(result.massingClearance).toBeGreaterThanOrEqual(0.75);
    expect(result.targetMassingClearance).toBeGreaterThanOrEqual(25);
  });

  it("measures central-view occluders instead of accepting them in first arrival compositions", () => {
    for (const result of report.results) {
      expect(
        result.centralViewMaxSeverity,
        `${result.landmarkId}: ${result.centralViewOccluders.map((occluder) => `${occluder.id}@${occluder.severity.toFixed(2)}`).join("|")}`,
      ).toBeLessThan(MATERIAL_CENTRAL_VIEW_SEVERITY);
    }
  });

  it("frames the visually poor landmark arrivals inside the reference first-person composition", () => {
    for (const landmarkId of ["rotunda", "shannon-library", "newcomb-hall"]) {
      const result = report.results.find((item) => item.landmarkId === landmarkId);
      expect(result, landmarkId).toBeDefined();
      expect(result?.framing, landmarkId).toBeDefined();
      if (!result?.framing) continue;
      const maximumTopElevation = landmarkId === "shannon-library" ? 30 : ARRIVAL_COMPOSITION_TOP_ELEVATION_DEGREES;
      expect(result.framing.topElevationDegrees, landmarkId).toBeLessThan(maximumTopElevation);
      expect(result.framing.horizontalSpreadDegrees, landmarkId).toBeLessThan(ARRIVAL_COMPOSITION_HORIZONTAL_SPREAD_DEGREES);
    }
  });

  it("keeps every massed-landmark arrival inside the reference horizontal composition", () => {
    for (const result of report.results) {
      if (!result.framing) continue;
      expect(
        result.framing.horizontalSpreadDegrees,
        `${result.landmarkId}: ${result.framing.horizontalSpreadDegrees.toFixed(1)}deg via ${result.framing.widthShapeId}`,
      ).toBeLessThan(ARRIVAL_COMPOSITION_HORIZONTAL_SPREAD_DEGREES);
    }
  });

  it("composes curated arrivals around detailed entrance frontages without close wall dominance", () => {
    const expectations = {
      "new-cabell-hall": {
        minimumNormalDistance: 47,
        maximumNormalDistance: 51,
        minimumAlignment: 30,
        minimumHorizontalSpread: 55,
        maximumHorizontalSpread: 68,
        maximumTopElevation: 30,
        minimumDetailAngularWidth: 19.5,
        minimumTargetClearance: 42,
        maximumWalkwayDistance: 1.5,
        maximumYawError: 10,
      },
      "shannon-library": {
        minimumNormalDistance: 26,
        maximumNormalDistance: 29,
        minimumAlignment: 45,
        minimumHorizontalSpread: 55,
        maximumHorizontalSpread: 64,
        maximumTopElevation: 30,
        minimumDetailAngularWidth: 30,
        minimumTargetClearance: 32,
        maximumWalkwayDistance: 1.5,
        maximumYawError: 30,
      },
      "fralin-museum": {
        minimumNormalDistance: 20.5,
        maximumNormalDistance: 23.5,
        minimumAlignment: 15,
        minimumHorizontalSpread: 50,
        maximumHorizontalSpread: 60,
        maximumTopElevation: 34,
        minimumDetailAngularWidth: 24,
        minimumTargetClearance: 20,
        maximumWalkwayDistance: 1,
        maximumYawError: 15,
      },
    } as const;

    for (const landmarkId of ["new-cabell-hall", "shannon-library", "fralin-museum"] as const) {
      const result = report.results.find((item) => item.landmarkId === landmarkId);
      const curated = CURATED_FRONT_COMPOSITIONS[landmarkId];
      const expectation = expectations[landmarkId];
      expect(result, landmarkId).toBeDefined();
      expect(curated, landmarkId).toBeDefined();
      expect(result?.frontComposition, landmarkId).toBeDefined();
      expect(result?.framing, landmarkId).toBeDefined();
      if (!result?.frontComposition || !result.framing || !curated) continue;
      expect(result.frontComposition.inFront, landmarkId).toBe(true);
      expect(result.frontComposition.normalDistance, landmarkId).toBeGreaterThanOrEqual(expectation.minimumNormalDistance);
      expect(result.frontComposition.normalDistance, landmarkId).toBeLessThanOrEqual(expectation.maximumNormalDistance);
      expect(result.frontComposition.lateralOffset, landmarkId).toBeGreaterThanOrEqual(curated.minimumLateralOffset);
      expect(result.frontComposition.lateralOffset, landmarkId).toBeLessThanOrEqual(curated.maximumLateralOffset);
      expect(result.frontComposition.normalAlignmentDegrees, landmarkId).toBeGreaterThanOrEqual(expectation.minimumAlignment);
      expect(result.frontComposition.normalAlignmentDegrees, landmarkId).toBeLessThanOrEqual(curated.maximumNormalAlignmentDegrees);
      expect(result.targetMassingClearance, landmarkId).toBeGreaterThanOrEqual(expectation.minimumTargetClearance);
      expect(result.framing.topElevationDegrees, landmarkId).toBeLessThanOrEqual(expectation.maximumTopElevation);
      expect(result.framing.horizontalSpreadDegrees, landmarkId).toBeGreaterThanOrEqual(expectation.minimumHorizontalSpread);
      expect(result.framing.horizontalSpreadDegrees, landmarkId).toBeLessThanOrEqual(expectation.maximumHorizontalSpread);
      expect(result.frontComposition.detailAngularWidthDegrees, landmarkId).toBeGreaterThanOrEqual(expectation.minimumDetailAngularWidth);
      expect(result.walkwayDistance, landmarkId).toBeLessThanOrEqual(expectation.maximumWalkwayDistance);
      expect(result.terrainMaxSlope, landmarkId).toBeLessThan(0.12);
      expect(result.yawErrorDegrees, landmarkId).toBeLessThanOrEqual(expectation.maximumYawError);
    }
  });

  it("preserves Memorial Gymnasium's broad detailed east-facade control composition", () => {
    const result = report.results.find((item) => item.landmarkId === "memorial-gymnasium");
    expect(result).toBeDefined();
    expect(result?.framing).toBeDefined();
    if (!result?.framing) return;
    const arrivalAngle = Math.atan2(
      result.destination.z - result.destination.targetZ,
      result.destination.x - result.destination.targetX,
    );
    expect(angularDifferenceDegrees(arrivalAngle, 0)).toBeLessThanOrEqual(10);
    expect(result.destination.arrivalOffset).toBeGreaterThanOrEqual(58);
    expect(result.destination.arrivalOffset).toBeLessThanOrEqual(72);
    expect(result.targetMassingClearance).toBeGreaterThanOrEqual(38);
    expect(result.framing.horizontalSpreadDegrees).toBeGreaterThanOrEqual(75);
    expect(result.framing.topElevationDegrees).toBeLessThan(ARRIVAL_COMPOSITION_TOP_ELEVATION_DEGREES);
  });

  it("uses the authored primary athletic frontages", () => {
    for (const landmarkId of ["scott-stadium", "john-paul-jones-arena"] as const) {
      const result = report.results.find((item) => item.landmarkId === landmarkId);
      expect(result, landmarkId).toBeDefined();
      if (!result) continue;
      const primary = ATHLETIC_FRONTAGE_HINTS[landmarkId].find((hint) => hint.kind === "primary-entrance");
      expect(primary, landmarkId).toBeDefined();
      if (!primary) continue;
      const arrivalAngle = Math.atan2(result.destination.z - result.destination.targetZ, result.destination.x - result.destination.targetX);
      const primaryAngle = Math.atan2(primary.direction[1], primary.direction[0]);
      expect(angularDifferenceDegrees(arrivalAngle, primaryAngle), landmarkId).toBeLessThanOrEqual(18);
      expect(result.yawErrorDegrees, landmarkId).toBeLessThanOrEqual(25);
    }
  });

  it("arrives beside Beta Bridge rather than beneath its deck", () => {
    const result = report.results.find((item) => item.landmarkId === "beta-bridge");
    expect(result).toBeDefined();
    if (!result) return;
    expect(result.destination.arrivalOffset).toBeGreaterThan(20);
    expect(result.destination.arrivalOffset).toBeLessThan(26);
    expect(result.walkwayDistance).toBeLessThanOrEqual(2.5);
    expect(result.massingClearance).toBeGreaterThanOrEqual(8);
    expect(result.targetMassingClearance).toBeGreaterThanOrEqual(10);
  });

  it("uses circulation-adjacent spectator and district arrivals for Davenport Field and The Corner", () => {
    const davenport = report.results.find((item) => item.landmarkId === "davenport-field");
    expect(davenport).toBeDefined();
    if (davenport) {
      expect(davenport.destination.arrivalOffset).toBeGreaterThanOrEqual(80);
      expect(davenport.destination.arrivalOffset).toBeLessThanOrEqual(100);
      expect(davenport.walkwayDistance).toBeLessThanOrEqual(5);
      expect(davenport.areaKinds).not.toContain("sports");
      expect(davenport.massingClearance).toBeGreaterThanOrEqual(8);
      expect(davenport.yawErrorDegrees).toBeLessThanOrEqual(25);
    }

    const corner = report.results.find((item) => item.landmarkId === "the-corner");
    expect(corner).toBeDefined();
    if (corner) {
      expect(corner.destination.arrivalOffset).toBeGreaterThanOrEqual(12);
      expect(corner.destination.arrivalOffset).toBeLessThanOrEqual(24);
      expect(corner.walkwayDistance).toBeLessThanOrEqual(1.5);
      expect(corner.areaKinds).not.toContain("parking");
      expect(corner.yawErrorDegrees).toBeLessThanOrEqual(25);
    }
  });
});
