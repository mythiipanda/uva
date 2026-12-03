import { describe, expect, it } from "vitest";
import type { WorldBuilding, WorldSnapshot } from "../src/types/world";
import {
  MEASURED_BUILDING_HEIGHT_BY_ID,
  MEASURED_BUILDING_HEIGHT_EVIDENCE,
  MEASURED_BUILDING_HEIGHT_IDS,
} from "../src/game/world/measured-building-evidence";
import {
  ENGINEERING_COHORT_BOUNDS,
  proceduralRoofRise,
  selectMeasuredBuildingEvidence,
  solveMeasuredWallHeight,
} from "../scripts/lib/measured-building-evidence";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";

function building(id: string, x: number, z: number, overrides: Partial<WorldBuilding> = {}): WorldBuilding {
  return {
    id,
    footprint: [[x, z], [x + 20, z], [x + 20, z + 10], [x, z + 10]],
    height: 11,
    kind: "academic",
    roof: "hipped",
    material: "brick",
    ...overrides,
  };
}

function record(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    kind: "academic",
    roof: "hipped",
    landmarkId: undefined,
    packedHeightMeters: 11,
    status: "measured",
    sampleCount: 200,
    validFraction: 1,
    negativeFraction: 0,
    confidence: 100,
    quantiles: { q10: 10, q50: 12, q98: 15 },
    estimatedHeights: { roofMeters: 13, peakMeters: 15 },
    recommendation: { kind: "use-measured" },
    ...overrides,
  };
}

describe("measured building evidence selection", () => {
  it("solves flat roofplate heights directly", () => {
    expect(solveMeasuredWallHeight({ roof: "flat", roofMeters: 14.74, peakMeters: 15.4, halfWidthMeters: 8 })).toEqual({
      heightMeters: 14.7,
      target: "roofplate",
      proceduralRiseMeters: 0,
    });
  });

  it("solves pitched wall heights so wall plus procedural rise matches the measured peak", () => {
    const solved = solveMeasuredWallHeight({ roof: "hipped", roofMeters: 13, peakMeters: 15, halfWidthMeters: 8 });
    expect(solved.target).toBe("peak");
    expect(Math.abs(solved.heightMeters + proceduralRoofRise(solved.heightMeters, 8) - 15)).toBeLessThanOrEqual(0.051);
    expect(solved.heightMeters).toBeLessThan(15);
  });

  it("selects only bounded gated use-measured records", () => {
    const world: WorldSnapshot = emptyWorldSnapshot();
    world.buildings.push(
      building("accepted", -650, 250),
      building("wide-dispersion", -650, 300),
      building("outside", 0, 0),
    );
    const selection = selectMeasuredBuildingEvidence({
      artifactVersion: 1,
      deterministic: true,
      buildings: [
        record("accepted"),
        record("wide-dispersion", { quantiles: { q10: 4, q50: 12, q98: 13 } }),
        record("outside"),
      ],
    } as never, world);

    expect(selection.entries.map((entry) => entry.buildingId)).toEqual(["accepted"]);
    expect(selection.rejectionSummary.compactness).toBe(1);
    expect(selection.rejectionSummary.outsideCohort).toBe(1);
    expect(selection.errorMetrics.count).toBe(1);
  });

  it("uses the committed bounded cohort registry with deterministic unique heights", () => {
    expect(MEASURED_BUILDING_HEIGHT_EVIDENCE.length).toBe(20);
    expect(new Set(MEASURED_BUILDING_HEIGHT_EVIDENCE.map((entry) => entry.buildingId)).size).toBe(20);
    for (const entry of MEASURED_BUILDING_HEIGHT_EVIDENCE) {
      expect(MEASURED_BUILDING_HEIGHT_IDS.has(entry.buildingId)).toBe(true);
      expect(MEASURED_BUILDING_HEIGHT_BY_ID.get(entry.buildingId)).toEqual(entry);
      expect(entry.confidence).toBe(100);
      expect(entry.compactnessMeters).toBeLessThanOrEqual(8);
    }
    expect(ENGINEERING_COHORT_BOUNDS).toEqual({ minX: -780, maxX: -330, minZ: 230, maxZ: 445 });
  });
});
