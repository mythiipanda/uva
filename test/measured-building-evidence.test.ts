import { describe, expect, it } from "vitest";
import type { WorldBuilding, WorldSnapshot } from "../src/types/world";
import {
  MEASURED_BUILDING_EVIDENCE_PROVENANCE,
  MEASURED_BUILDING_HEIGHT_BY_ID,
  MEASURED_BUILDING_HEIGHT_EVIDENCE,
  MEASURED_BUILDING_HEIGHT_IDS,
} from "../src/game/world/measured-building-evidence";
import {
  BRANDON_COMPLEX_MASSING_BUILDING_IDS,
  BRANDON_MEASURED_HEIGHT_BUILDING_IDS,
  COMMERCE_COMPLEX_MASSING_BUILDING_IDS,
  COMMERCE_MEASURED_HEIGHT_BUILDING_IDS,
  COMMERCE_MEASURED_HEIGHT_COMPACTNESS_LIMIT_M,
  CENTRAL_ACADEMIC_COHORT_BOUNDS,
  CENTRAL_MEASURED_HEIGHT_COMPACTNESS_LIMIT_M,
  CORNER_ORDINARY_FABRIC_COHORT_BOUNDS,
  ENGINEERING_COHORT_BOUNDS,
  MCCORMICK_MEASURED_HEIGHT_BUILDING_IDS,
  MEASURED_HEIGHT_COMPACTNESS_LIMIT_M,
  R5_SCALAR_EXACT_IMPLEMENTATION_ROWS,
  R5_SCALAR_MEASURED_HEIGHT_BUILDING_IDS,
  MONROE_HILL_COHORT_BOUNDS,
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
      building("outside", 850, 650),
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

  it("regenerates the two direct-LAZ R5 flat rows exactly even when canonical tile rows are boundary-degraded", () => {
    expect(R5_SCALAR_MEASURED_HEIGHT_BUILDING_IDS).toEqual([
      "w44528364", "w44528229", "w338429292", "w44528738", "w44528657", "w338429291", "w44528235", "w44528308", "w44528604", "w153041024", "w44528746",
    ]);
    const world: WorldSnapshot = emptyWorldSnapshot();
    world.buildings.push(building("w44528308", -1120, -50), building("w44528604", -1050, 0));
    const selection = selectMeasuredBuildingEvidence({
      artifactVersion: 1,
      deterministic: true,
      buildings: [
        record("w44528308", { confidence: 97, quantiles: { q10: 4, q50: 6, q98: 7.5 }, estimatedHeights: { roofMeters: 6.6, peakMeters: 6.7 } }),
        record("w44528604", { confidence: 98, quantiles: { q10: 5, q50: 7, q98: 8.2 }, estimatedHeights: { roofMeters: 7.3, peakMeters: 7.7 } }),
      ],
    } as never, world);
    expect(selection.entries).toEqual([R5_SCALAR_EXACT_IMPLEMENTATION_ROWS.w44528308, R5_SCALAR_EXACT_IMPLEMENTATION_ROWS.w44528604]);
    expect(selection.entries.every((entry) => entry.confidence === 100 && entry.target === "roofplate" && entry.proceduralRiseMeters === 0)).toBe(true);
  });

  it("uses the committed bounded cohort registry with deterministic unique heights", () => {
    expect(MEASURED_BUILDING_HEIGHT_EVIDENCE.length).toBe(124);
    expect(new Set(MEASURED_BUILDING_HEIGHT_EVIDENCE.map((entry) => entry.buildingId)).size).toBe(124);
    const centralIds = new Set<string>(MEASURED_BUILDING_EVIDENCE_PROVENANCE.centralCampusCohort.integratedBuildingIds);
    for (const entry of MEASURED_BUILDING_HEIGHT_EVIDENCE) {
      expect(MEASURED_BUILDING_HEIGHT_IDS.has(entry.buildingId)).toBe(true);
      expect(MEASURED_BUILDING_HEIGHT_BY_ID.get(entry.buildingId)).toEqual(entry);
      expect(entry.confidence).toBe(100);
      const compactnessLimit = (COMMERCE_MEASURED_HEIGHT_BUILDING_IDS as readonly string[]).includes(entry.buildingId)
        ? COMMERCE_MEASURED_HEIGHT_COMPACTNESS_LIMIT_M
        : centralIds.has(entry.buildingId)
        ? CENTRAL_MEASURED_HEIGHT_COMPACTNESS_LIMIT_M
        : MEASURED_HEIGHT_COMPACTNESS_LIMIT_M;
      expect(entry.compactnessMeters).toBeLessThanOrEqual(compactnessLimit);
    }
    expect(ENGINEERING_COHORT_BOUNDS).toEqual({ minX: -780, maxX: -330, minZ: 230, maxZ: 445 });
    expect(CENTRAL_ACADEMIC_COHORT_BOUNDS).toEqual({ minX: -285, maxX: 145, minZ: -410, maxZ: 475 });
    expect(MONROE_HILL_COHORT_BOUNDS).toEqual({ minX: -406, maxX: -330, minZ: -20, maxZ: 225 });
    expect(CORNER_ORDINARY_FABRIC_COHORT_BOUNDS).toEqual({ minX: 210, maxX: 470, minZ: -225, maxZ: 210 });
    expect(COMMERCE_MEASURED_HEIGHT_BUILDING_IDS).toEqual(["w44528563", "w1290085119", "w1290085120"]);
    expect(COMMERCE_COMPLEX_MASSING_BUILDING_IDS).toEqual(["w341343965"]);
    expect(BRANDON_MEASURED_HEIGHT_BUILDING_IDS).toEqual(["w44528357"]);
    expect(BRANDON_COMPLEX_MASSING_BUILDING_IDS).toEqual(["w1316238491", "w1316238492", "w856078339"]);
    expect(MCCORMICK_MEASURED_HEIGHT_BUILDING_IDS).toEqual(["w338429403", "w44528132", "w44528094"]);

    expect(MEASURED_BUILDING_HEIGHT_BY_ID.get("w44528563")).toMatchObject({
      heightMeters: 9.7,
      target: "peak",
      measuredRoofMeters: 13.23,
      measuredPeakMeters: 14.11,
    });
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.get("w1290085119")).toMatchObject({
      heightMeters: 12.1,
      target: "peak",
      measuredRoofMeters: 16.48,
      measuredPeakMeters: 17.6,
    });
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.get("w1290085120")).toMatchObject({
      heightMeters: 17.6,
      target: "peak",
      measuredRoofMeters: 19.47,
      measuredPeakMeters: 23.13,
    });
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.get("w44528357")).toMatchObject({
      heightMeters: 24.3,
      target: "roofplate",
      confidence: 100,
      measuredRoofMeters: 24.34,
      measuredPeakMeters: 28.41,
      proceduralRiseMeters: 0,
      compactnessMeters: 6.75,
    });
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.get("w338429403")).toMatchObject({
      heightMeters: 10.8,
      target: "peak",
      measuredRoofMeters: 13.6,
      measuredPeakMeters: 15.61,
    });
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.get("w44528132")).toMatchObject({
      heightMeters: 11.2,
      target: "peak",
      measuredRoofMeters: 13.96,
      measuredPeakMeters: 16.22,
    });
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.get("w44528094")).toMatchObject({
      heightMeters: 14.1,
      target: "peak",
      measuredRoofMeters: 14.08,
      measuredPeakMeters: 19.62,
    });
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.get("w240441117")).toMatchObject({
      heightMeters: 17.2,
      target: "peak",
      confidence: 100,
      measuredRoofMeters: 21.73,
      measuredPeakMeters: 22.72,
      proceduralRiseMeters: 5.5,
      compactnessMeters: 4.5,
    });
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.get("w153041025")).toMatchObject({
      heightMeters: 15.5,
      target: "peak",
      measuredRoofMeters: 20.16,
      measuredPeakMeters: 20.98,
    });
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.get("w339366927")).toMatchObject({
      heightMeters: 10.3,
      target: "peak",
      measuredRoofMeters: 13.8,
      measuredPeakMeters: 14.87,
    });
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.get("w338430120")).toMatchObject({
      heightMeters: 10.9,
      target: "peak",
      measuredRoofMeters: 12.75,
      measuredPeakMeters: 14.22,
    });
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.get("w396641010")).toMatchObject({
      heightMeters: 11.6,
      target: "peak",
      measuredRoofMeters: 15.34,
      measuredPeakMeters: 16.37,
    });
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.get("w253736694")).toMatchObject({
      heightMeters: 5.3,
      target: "roofplate",
      measuredRoofMeters: 5.35,
      measuredPeakMeters: 7.04,
      proceduralRiseMeters: 0,
    });
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.has("w44528211")).toBe(false);
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.has("w44528653")).toBe(false);
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.has("w44528735")).toBe(false);
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.has("w153041027")).toBe(false);
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.has("w44528133")).toBe(false);
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.has("w341343965")).toBe(false);
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.has("w1316238491")).toBe(false);
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.has("w1316238492")).toBe(false);
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.has("w856078339")).toBe(false);
    expect(MEASURED_BUILDING_EVIDENCE_PROVENANCE.commerceCohort).toMatchObject({
      localValidationArtifactSha256: "7c4b4041bc4b7940b0a896d5e1e994c24571a2448caa124e1356baa48e8e895d",
      localValidationArtifactInputWorldSha256: "290918b61e81b8bb0f17c84ca8ffcf8dd691c1af2fafc652825da44d986f1f7f",
      localValidationTileIds: ["17SQC180120", "17SQC190120"],
    });
    expect(MEASURED_BUILDING_EVIDENCE_PROVENANCE.brandonCohort).toMatchObject({
      localValidationArtifactSha256: "b1577069feb217f8a5b00929322aca10210f1d7728a19e00ec1523827dc219b8",
      localValidationArtifactInputWorldSha256: "290918b61e81b8bb0f17c84ca8ffcf8dd691c1af2fafc652825da44d986f1f7f",
      localValidationTileIds: ["17SQC180120", "17SQC190120"],
    });
    expect(MEASURED_BUILDING_EVIDENCE_PROVENANCE.mccormickGeorgianDormCohort.artifactConsumptionNote).toContain("narrow building-row parser");
    expect(MEASURED_BUILDING_EVIDENCE_PROVENANCE.r5BavaroGableCohort).toMatchObject({
      lane: "r5bavaroroof1-v1-20261217a",
      measuredBuildingIds: ["w240441117"],
      bindingContract: ".artifacts/orchestrate/uva/r5batchev0/r5bavaroroof1-contract.json",
    });
    expect(MEASURED_BUILDING_EVIDENCE_PROVENANCE.r5BavaroGableCohort.datumRule).toContain("live recomputed production pad");
    expect(MEASURED_BUILDING_EVIDENCE_PROVENANCE.r5BavaroGableCohort.roofFormRule).toContain("adjacent w341556544 remain unchanged");
    expect(MEASURED_BUILDING_EVIDENCE_PROVENANCE.centralCampusCohort).toMatchObject({
      lane: "central-measured-building-massing-expansion-v1-20261206a",
      boundedCandidateCount: 170,
      integratedBuildingCount: 84,
      rejectionSummary: {
        confidenceBelow100: 11,
        landmark: 12,
        unsupportedKind: 21,
        compactness: 42,
        complexMassing: 0,
      },
      errorMetrics: {
        count: 84,
        beforeMedianAbsMeters: 1.82,
        beforeP90AbsMeters: 5.11,
        afterMedianAbsMeters: 0.03,
        afterP90AbsMeters: 0.05,
        maxAfterAbsMeters: 0.07,
      },
    });
    expect(MEASURED_BUILDING_EVIDENCE_PROVENANCE.centralCampusCohort.integratedBuildingIds).toContain("w153041025");
    expect(MEASURED_BUILDING_EVIDENCE_PROVENANCE.centralCampusCohort.integratedBuildingIds).toContain("w339366927");
    expect(MEASURED_BUILDING_EVIDENCE_PROVENANCE.centralCampusCohort.integratedBuildingIds).toContain("w396641010");
    expect(Object.fromEntries(Object.entries(MEASURED_BUILDING_EVIDENCE_PROVENANCE.centralCampusCohort.integratedCohorts).map(([key, ids]) => [key, ids.length]))).toEqual({
      "central-academic": 22,
      "monroe-hill": 11,
      "corner-ordinary-fabric": 51,
    });
    expect(MEASURED_BUILDING_EVIDENCE_PROVENANCE.qualityGates.kinds).toContain("residential/commercial/other (bounded Corner ordinary-fabric cohort only)");
    expect(MEASURED_BUILDING_EVIDENCE_PROVENANCE.qualityGates.centralCohortCompactnessQ98MinusQ10MaxMeters).toBe(6);
  });

  it("admits explicit Commerce measured IDs while excluding Robertson complex massing", () => {
    const world: WorldSnapshot = emptyWorldSnapshot();
    world.buildings.push(
      building("w44528563", 0, 0),
      building("w341343965", 40, 0),
    );
    const selection = selectMeasuredBuildingEvidence({
      artifactVersion: 1,
      deterministic: true,
      buildings: [
        record("w44528563"),
        record("w341343965"),
      ],
    } as never, world);

    expect(selection.entries.map((entry) => entry.buildingId)).toEqual(["w44528563"]);
    expect(selection.rejectionSummary.complexMassing).toBe(1);
    expect(selection.rejectionSummary.outsideCohort).toBe(0);
    expect(selection.boundedCandidateCount).toBe(2);
  });

  it("admits Bice as a measured residential roofplate while excluding dispersed Brandon complex massing", () => {
    const world: WorldSnapshot = emptyWorldSnapshot();
    world.buildings.push(
      building("w44528357", -150, 670, { kind: "residential", roof: "gabled" }),
      building("w1316238491", -130, 580, { kind: "residential", roof: "gabled" }),
    );
    const selection = selectMeasuredBuildingEvidence({
      artifactVersion: 1,
      deterministic: true,
      buildings: [
        record("w44528357", {
          kind: "residential",
          roof: "gabled",
          quantiles: { q10: 21.5, q50: 23.9, q98: 28.2 },
          estimatedHeights: { roofMeters: 24.34, peakMeters: 28.41 },
        }),
        record("w1316238491", {
          kind: "residential",
          roof: "gabled",
          quantiles: { q10: 18.5, q50: 20.1, q98: 31.4 },
          estimatedHeights: { roofMeters: 22.4, peakMeters: 31.4 },
        }),
      ],
    } as never, world);

    expect(selection.entries).toHaveLength(1);
    expect(selection.entries[0]).toMatchObject({
      buildingId: "w44528357",
      target: "roofplate",
      heightMeters: 24.3,
      proceduralRiseMeters: 0,
    });
    expect(selection.rejectionSummary.complexMassing).toBe(1);
    expect(selection.rejectionSummary.unsupportedKind).toBe(0);
    expect(selection.rejectionSummary.outsideCohort).toBe(0);
    expect(selection.boundedCandidateCount).toBe(2);
  });

  it("admits Corner ordinary residential fabric while keeping central non-academic kinds conservative", () => {
    const world: WorldSnapshot = emptyWorldSnapshot();
    world.buildings.push(
      building("corner-residential", 300, 0, { kind: "residential", roof: "gabled" }),
      building("central-other", 0, 0, { kind: "other", roof: "flat" }),
    );
    const measurement = {
      quantiles: { q10: 10, q50: 12, q98: 15 },
      estimatedHeights: { roofMeters: 13.5, peakMeters: 15 },
    };
    const selection = selectMeasuredBuildingEvidence({
      artifactVersion: 1,
      deterministic: true,
      buildings: [
        record("corner-residential", { kind: "residential", roof: "gabled", ...measurement }),
        record("central-other", { kind: "other", roof: "flat", ...measurement }),
      ],
    } as never, world);

    expect(selection.entries.map((entry) => entry.buildingId)).toEqual(["corner-residential"]);
    expect(selection.centralExpansion.integratedBuildingCount).toBe(1);
    expect(selection.centralExpansion.rejectionSummary.unsupportedKind).toBe(1);
    expect(selection.centralExpansion.integratedCohorts["corner-ordinary-fabric"]).toEqual(["corner-residential"]);
  });

  it("tightens central compactness while preserving the existing general cohort limit", () => {
    const world: WorldSnapshot = emptyWorldSnapshot();
    world.buildings.push(
      building("central-compact", 0, 0),
      building("engineering-compact", -650, 300),
    );
    const measurement = {
      quantiles: { q10: 10, q50: 12, q98: 16.5 },
      estimatedHeights: { roofMeters: 13.2, peakMeters: 16.5 },
    };
    const selection = selectMeasuredBuildingEvidence({
      artifactVersion: 1,
      deterministic: true,
      buildings: [
        record("central-compact", measurement),
        record("engineering-compact", measurement),
      ],
    } as never, world);

    expect(selection.entries.map((entry) => entry.buildingId)).toEqual(["engineering-compact"]);
    expect(selection.centralExpansion.rejectionSummary.compactness).toBe(1);
    expect(selection.rejectionSummary.compactness).toBe(1);
  });

  it("rejects central courtyard holes and large-or-merged footprints as complex massing", () => {
    const world: WorldSnapshot = emptyWorldSnapshot();
    const courtyard = building("central-courtyard", 0, 0);
    courtyard.holes = [[
      [-2, -2],
      [2, -2],
      [2, 2],
      [-2, 2],
    ]];
    world.buildings.push(courtyard, building("central-merged", 20, 0));
    const selection = selectMeasuredBuildingEvidence({
      artifactVersion: 1,
      deterministic: true,
      buildings: [
        record("central-courtyard"),
        record("central-merged", { flags: ["large-or-merged-footprint"] }),
      ],
    } as never, world);

    expect(selection.entries).toHaveLength(0);
    expect(selection.centralExpansion.rejectionSummary.complexMassing).toBe(2);
    expect(selection.rejectionSummary.complexMassing).toBe(2);
  });
});
