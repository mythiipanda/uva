import { describe, expect, it } from "vitest";
import { compilePinnedCirculation } from "../scripts/lib/circulation-construction";
import {
  CIRCULATION_EVIDENCE_SHA256,
  CIRCULATION_FIRST_ASSEMBLY_ID,
  CIRCULATION_VALIDATION_REPORT_SHA256,
  semanticCirculationHash,
} from "../scripts/lib/circulation-schema";

describe("CIRC-SC pinned circulation compiler", () => {
  it("replays deterministically to the same semantic payload hash", async () => {
    const first = await compilePinnedCirculation(process.cwd());
    const second = await compilePinnedCirculation(process.cwd());
    expect(semanticCirculationHash(first)).toBe(semanticCirculationHash(second));
    expect(first).toEqual(second);
  });

  it("compiles exactly the admitted Newcomb midblock assembly with pinned evidence provenance", async () => {
    const circulation = await compilePinnedCirculation(process.cwd());
    expect(circulation.schemaVersion).toBe(1);
    expect(circulation.evidencePackSha256).toBe(CIRCULATION_EVIDENCE_SHA256);
    expect(circulation.validationReportSha256).toBe(CIRCULATION_VALIDATION_REPORT_SHA256);
    expect(circulation.assemblies).toHaveLength(1);

    const assembly = circulation.assemblies[0]!;
    expect(assembly.id).toBe(CIRCULATION_FIRST_ASSEMBLY_ID);
    expect(assembly.roadLineId).toBe("w19779492");
    expect(assembly.chainageStartMeters).toBe(45);
    expect(assembly.chainageEndMeters).toBe(115);
    expect(assembly.status).toBe("constructible");
    expect(assembly.intersectionReturns).toEqual([]);
    expect(assembly.insufficientReasons).toEqual(
      expect.arrayContaining(["vertical-profile-unmeasured", "corner-radius-unmeasured", "sidewalk-position-unvalidated"]),
    );

    expect(assembly.stations.map((station) => [station.chainageMeters, station.stationKind])).toEqual([
      [45, "assembly-endpoint"],
      [50, "evidence"],
      [54.656, "crossing-feature"],
      [60, "evidence"],
      [70, "evidence"],
      [80, "evidence"],
      [90, "evidence"],
      [100, "evidence"],
      [109.254, "crossing-feature"],
      [110, "evidence"],
      [115, "assembly-endpoint"],
    ]);
    const evidenceWidths = new Map(
      assembly.stations.filter((station) => station.stationKind === "evidence").map((station) => [station.chainageMeters, station.carriageway.widthMeters.valueMeters]),
    );
    expect(evidenceWidths.get(50)).toBeCloseTo(6.95, 2);
    expect(evidenceWidths.get(60)).toBeCloseTo(6.66, 2);
    expect(evidenceWidths.get(70)).toBeCloseTo(6.46, 2);
    expect(evidenceWidths.get(80)).toBeCloseTo(6.5, 2);
    expect(evidenceWidths.get(90)).toBeCloseTo(6.6, 2);
    expect(evidenceWidths.get(100)).toBeCloseTo(6.27, 2);
    expect(evidenceWidths.get(110)).toBeCloseTo(7.23, 2);

    for (const station of assembly.stations) {
      expect(station.carriageway.profile).toEqual({ kind: "flat", basis: "solver-constraint", evidenceStatus: "insufficient-evidence" });
      expect(station.carriageway.intersectionContext).toBe(false);
      const left = station.sides.left?.sidewalk;
      expect(left?.regularization).toBe("omitted-insufficient-evidence");
      expect(left?.widthMeters).toBeUndefined();
      expect(left?.solvedNearEdgeOffsetMeters).toBeUndefined();
      const right = station.sides.right?.sidewalk;
      expect(right?.regularization).toBe("curb-aligned-solver-constraint");
      expect(right?.solvedNearEdgeOffsetMeters?.use).toBe("geometry");
    }

    for (const station of assembly.stations.filter((station) => station.stationKind === "evidence")) {
      const width = station.carriageway.widthMeters;
      expect(width.basis).toBe("measured-evidence");
      expect(width.use).toBe("geometry");
      const provenance = assembly.provenance[width.provenanceRef!];
      expect(provenance?.confidence).toBe("measured");
      expect(provenance?.level).toBe("high");
      expect(station.carriageway.widthStatus).toBe("authoritative-polygon");
    }
  });

  it("represents both crossings with honest kerb treatments and diagnostic-only width mismatches", async () => {
    const circulation = await compilePinnedCirculation(process.cwd());
    const assembly = circulation.assemblies[0]!;
    expect(assembly.crossings.map((crossing) => crossing.lineId)).toEqual(["w932009535", "w932009532"]);

    const first = assembly.crossings[0]!;
    expect(first.roadChainageMeters).toBe(54.656);
    expect(first.centerline).toEqual([
      [-271.25, -106.97],
      [-272.68, -109.16],
      [-274.57, -112.75],
    ]);
    expect(first.endpoints.map((endpoint) => [endpoint.side, endpoint.kerbType, endpoint.curbRampObservation, endpoint.treatment])).toEqual([
      ["right", "unknown", "unknown", "paint-only-unknown"],
      ["left", "unknown", "unknown", "paint-only-unknown"],
    ]);
    expect(first.visualWidthMeters.use).toBe("styling");
    expect(first.visualWidthMeters.valueMeters).toBe(2);

    const second = assembly.crossings[1]!;
    expect(second.roadChainageMeters).toBe(109.254);
    expect(second.centerline).toEqual([
      [-227, -137.84],
      [-227.97, -140.49],
      [-230.17, -144.89],
    ]);
    expect(second.endpoints.map((endpoint) => [endpoint.side, endpoint.kerbType, endpoint.curbRampObservation, endpoint.treatment])).toEqual([
      ["right", "lowered", "supported", "geometric-lowered-or-flush-ramp"],
      ["left", "raised", "not-indicated", "no-ramp-raised-or-not-indicated"],
    ]);
    expect(second.visualWidthMeters.use).toBe("styling");

    expect(assembly.diagnostics.crossingWidthChecks).toEqual([
      {
        crossingLineId: "w932009535",
        roadChainageMeters: 54.656,
        polygonWidthMeters: 6.814,
        observedSpanMeters: 6.622,
        signedErrorMeters: -0.192,
      },
      {
        crossingLineId: "w932009532",
        roadChainageMeters: 109.254,
        polygonWidthMeters: 7.155,
        observedSpanMeters: 7.731,
        signedErrorMeters: 0.576,
      },
    ]);
    expect(assembly.replacement.crossings).toEqual([
      { lineId: "w932009535", mode: "full-line" },
      { lineId: "w932009532", mode: "full-line" },
    ]);
  });
});
