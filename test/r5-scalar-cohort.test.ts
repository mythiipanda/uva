import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { ChunkBuilder } from "../src/game/world/chunks";
import { MEASURED_FLAT_ROOF_EMISSION_OVERRIDE_BUILDING_IDS, pushBuilding } from "../src/game/world/buildings";
import { resolveBuildingHeight } from "../src/game/world/massing";
import { MEASURED_BUILDING_EVIDENCE_PROVENANCE, MEASURED_BUILDING_HEIGHT_BY_ID, type MeasuredBuildingHeightEvidence } from "../src/game/world/measured-building-evidence";
import type { BuildingRoofOutcome } from "../src/game/world/roof-skeleton";
import type { WorldBuilding, WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;

const CONTRACT_ROWS: readonly MeasuredBuildingHeightEvidence[] = [
  { buildingId: "w44528364", heightMeters: 11.2, target: "peak", confidence: 100, measuredRoofMeters: 14.65, measuredPeakMeters: 16.24, proceduralRiseMeters: 5.02, compactnessMeters: 4.76 },
  { buildingId: "w44528229", heightMeters: 13.2, target: "peak", confidence: 100, measuredRoofMeters: 14.04, measuredPeakMeters: 18.7, proceduralRiseMeters: 5.5, compactnessMeters: 6.84 },
  { buildingId: "w338429292", heightMeters: 11.0, target: "peak", confidence: 100, measuredRoofMeters: 13.97, measuredPeakMeters: 15.89, proceduralRiseMeters: 4.95, compactnessMeters: 4.2 },
  { buildingId: "w44528738", heightMeters: 11.0, target: "peak", confidence: 100, measuredRoofMeters: 13.8, measuredPeakMeters: 15.95, proceduralRiseMeters: 4.95, compactnessMeters: 4.53 },
  { buildingId: "w44528657", heightMeters: 11.6, target: "peak", confidence: 100, measuredRoofMeters: 13.78, measuredPeakMeters: 16.75, proceduralRiseMeters: 5.22, compactnessMeters: 5.5 },
  { buildingId: "w338429291", heightMeters: 11.2, target: "peak", confidence: 100, measuredRoofMeters: 13.99, measuredPeakMeters: 16.3, proceduralRiseMeters: 5.04, compactnessMeters: 4.67 },
  { buildingId: "w44528235", heightMeters: 11.4, target: "peak", confidence: 100, measuredRoofMeters: 13.9, measuredPeakMeters: 16.46, proceduralRiseMeters: 5.13, compactnessMeters: 4.86 },
  { buildingId: "w44528308", heightMeters: 6.6, target: "roofplate", confidence: 100, measuredRoofMeters: 6.61, measuredPeakMeters: 6.7, proceduralRiseMeters: 0, compactnessMeters: 3.44 },
  { buildingId: "w44528604", heightMeters: 7.3, target: "roofplate", confidence: 100, measuredRoofMeters: 7.27, measuredPeakMeters: 7.67, proceduralRiseMeters: 0, compactnessMeters: 3.18 },
  { buildingId: "w153041024", heightMeters: 19.9, target: "peak", confidence: 100, measuredRoofMeters: 23.69, measuredPeakMeters: 25.42, proceduralRiseMeters: 5.5, compactnessMeters: 7.48 },
  { buildingId: "w44528746", heightMeters: 8.0, target: "peak", confidence: 100, measuredRoofMeters: 10.48, measuredPeakMeters: 11.65, proceduralRiseMeters: 3.6, compactnessMeters: 2.95 },
];

const EXCLUDED_IDS = ["w44528331", "w44528219", "w338429400", "w44528165", "w44528287"] as const;

function building(id: string): WorldBuilding {
  const value = world.buildings.find((candidate) => candidate.id === id);
  if (!value) throw new Error(`missing ${id}`);
  return value;
}

function pushOne(id: string) {
  const chunks = new ChunkBuilder();
  const outcomes: BuildingRoofOutcome[] = [];
  pushBuilding(chunks, building(id), undefined, undefined, (outcome) => outcomes.push(outcome));
  return { chunks, outcomes };
}

describe("R5 measured scalar cohort", () => {
  it("contains the eleven binding evidence rows verbatim and resolves their wall heights exactly", () => {
    expect(CONTRACT_ROWS).toHaveLength(11);
    for (const row of CONTRACT_ROWS) {
      expect(MEASURED_BUILDING_HEIGHT_BY_ID.get(row.buildingId)).toEqual(row);
      expect(resolveBuildingHeight(building(row.buildingId))).toBeCloseTo(row.heightMeters, 5);
    }
  });

  it("labels the binding contract, exact exclusions, datum split, and validation artifact in provenance", () => {
    const provenance = MEASURED_BUILDING_EVIDENCE_PROVENANCE.r5ScalarCohort;
    expect(provenance.measuredBuildingIds).toEqual(CONTRACT_ROWS.map((row) => row.buildingId));
    expect(provenance.flatRoofplateOverrideBuildingIds).toEqual(["w44528308", "w44528604"]);
    expect(provenance.excludedBuildingIds).toEqual([...EXCLUDED_IDS]);
    expect(provenance.bindingContract).toBe(".artifacts/orchestrate/uva/r5scalarev0/r5scalarcohort-contract.json");
    expect(provenance.datumRule).toContain("pipeline-native nDSM-q98");
    expect(provenance.datumRule).toContain("direct-LAZ horizontal flat-plane roofplates");
    expect(provenance.localValidationArtifactSha256).toBe("caa33c733992e51c8e0ea7f6f5554e9c34de5b03f60b7bd76b4e99681bafe5de");
  });

  it("keeps Dell 1/2, Metcalf, Shea, and French House as exact negative controls", () => {
    for (const id of EXCLUDED_IDS) expect(MEASURED_BUILDING_HEIGHT_BY_ID.has(id), id).toBe(false);
    expect(building("w44528331").roof).toBe("hipped");
    expect(building("w44528219").roof).toBe("hipped");
    expect(building("w338429400").height).toBeCloseTo(13.5, 5);
    expect(building("w44528165").height).toBeCloseTo(13.1, 5);
    expect(building("w44528287").height).toBeCloseTo(12.8, 5);
  });

  it("uses measured-evidence straight-skeleton roofs for the ordinary pitched scalar shells", () => {
    for (const id of ["w153041024", "w44528746"]) {
      const evidence = MEASURED_BUILDING_HEIGHT_BY_ID.get(id)!;
      const { outcomes } = pushOne(id);
      expect(outcomes).toHaveLength(1);
      expect(outcomes[0]).toMatchObject({
        roof: building(id).roof,
        measuredEvidence: true,
        holesPreserved: false,
      });
      expect(outcomes[0]!.method).toContain("straight-skeleton");
      expect(outcomes[0]!.rise).toBeGreaterThan(0.25);
      expect(outcomes[0]!.rise).toBeLessThanOrEqual(evidence.measuredPeakMeters - evidence.heightMeters + 1e-5);
    }
  });

  it("forces only Leake and Astronomy to flat emission and emits no pitched roof solver outcome", () => {
    expect(MEASURED_FLAT_ROOF_EMISSION_OVERRIDE_BUILDING_IDS).toEqual(["w44528308", "w44528604"]);
    for (const id of MEASURED_FLAT_ROOF_EMISSION_OVERRIDE_BUILDING_IDS) {
      const evidence = MEASURED_BUILDING_HEIGHT_BY_ID.get(id)!;
      const { chunks, outcomes } = pushOne(id);
      expect(outcomes, `${id} must not enter straight-skeleton or legacy pitched emission`).toEqual([]);
      let roofplaneVertices = 0;
      for (const snapshot of chunks.snapshotSinks()) {
        if (snapshot.slot !== "solid") continue;
        for (let vertex = 0; vertex < snapshot.sink.positions.length; vertex += 3) {
          const y = snapshot.sink.positions[vertex + 1]!;
          const upwardNormal = snapshot.sink.normals[vertex + 1]! > 0.95;
          if (upwardNormal && Math.abs(y - evidence.heightMeters) < 1e-4) roofplaneVertices += 1;
        }
      }
      expect(roofplaneVertices, `${id} measured flat membrane cap`).toBeGreaterThanOrEqual(3);
    }
  });

  it("does not apply the scalar flat override to the Dell pair, whose ownership is the separate measured regeometry lane", () => {
    for (const id of ["w44528331", "w44528219"]) {
      const { chunks, outcomes } = pushOne(id);
      expect(outcomes, `${id} must not enter the packed straight-skeleton scalar path`).toEqual([]);
      let slopedRoofVertices = 0;
      let maximumY = -Infinity;
      for (const snapshot of chunks.snapshotSinks()) {
        if (snapshot.slot !== "solid") continue;
        for (let vertex = 0; vertex < snapshot.sink.positions.length; vertex += 3) {
          maximumY = Math.max(maximumY, snapshot.sink.positions[vertex + 1]!);
          const normalY = snapshot.sink.normals[vertex + 1]!;
          if (normalY > 0.05 && normalY < 0.95) slopedRoofVertices += 1;
        }
      }
      expect(slopedRoofVertices, `${id} keeps measured sloped two-plane emission rather than a flat proxy`).toBeGreaterThan(0);
      // Terrainless probes use the NAVD88 fallback origin, so the measured
      // z174.2-174.7m ridge appears slightly below simulator y=0 rather than
      // at the falsified packed 9.8/10.2m wallplate plus procedural hip rise.
      expect(maximumY).toBeGreaterThan(-0.6);
      expect(maximumY).toBeLessThan(0.1);
    }
  });
});
