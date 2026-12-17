import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { ChunkBuilder } from "../src/game/world/chunks";
import {
  MEASURED_CIRCULAR_FLAT_ROOF_EMISSION_OVERRIDE_BUILDING_IDS,
  MEASURED_FLAT_ROOF_EMISSION_OVERRIDE_BUILDING_IDS,
  MEASURED_GABLED_ROOF_EMISSION_OVERRIDE_BUILDING_IDS,
  pushBuilding,
} from "../src/game/world/buildings";
import { resolveBuildingHeight } from "../src/game/world/massing";
import {
  MEASURED_BUILDING_EVIDENCE_PROVENANCE,
  MEASURED_BUILDING_HEIGHT_BY_ID,
  type MeasuredBuildingHeightEvidence,
} from "../src/game/world/measured-building-evidence";
import { measuredFlatRoofPlaneFor } from "../src/game/world/measured-flat-roof-planes";
import type { BuildingRoofOutcome } from "../src/game/world/roof-skeleton";
import { createTerrainSampler, measureTerrainPad } from "../src/game/world/terrain-sampler";
import { ensureCCW } from "../src/game/world/geo";
import { R5_W44528642_EXACT_IMPLEMENTATION_ROWS, R5_W44528642_MEASURED_HEIGHT_BUILDING_IDS, selectMeasuredBuildingEvidence } from "../scripts/lib/measured-building-evidence";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import type { WorldBuilding, WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const terrain = createTerrainSampler(world.terrain);

const CONTRACT_ROW: MeasuredBuildingHeightEvidence = {
  buildingId: "w44528642",
  heightMeters: 27.0,
  target: "roofplate",
  confidence: 100,
  measuredRoofMeters: 27.04,
  measuredPeakMeters: 27.31,
  proceduralRiseMeters: 0,
  compactnessMeters: 0.47,
};

const NEGATIVE_CONTROL_IDS = ["w44528179", "w44528321", "w240403215", "w240441117", "w44528308", "w44528604"] as const;

function building(id: string): WorldBuilding {
  const value = world.buildings.find((candidate) => candidate.id === id);
  if (!value) throw new Error(`missing ${id}`);
  return value;
}

function pushOne(id: string) {
  const chunks = new ChunkBuilder();
  const outcomes: BuildingRoofOutcome[] = [];
  pushBuilding(chunks, building(id), undefined, terrain, (outcome) => outcomes.push(outcome));
  return { chunks, outcomes };
}

function solidRows(chunks: ChunkBuilder) {
  const rows: { y: number; normalY: number }[] = [];
  for (const snapshot of chunks.snapshotSinks()) {
    if (snapshot.slot !== "solid") continue;
    for (let vertex = 0; vertex < snapshot.sink.positions.length; vertex += 3) {
      rows.push({ y: snapshot.sink.positions[vertex + 1]!, normalY: snapshot.sink.normals[vertex + 1]! });
    }
  }
  return rows;
}

describe("R5W44528642ROOF1 measured circular flat roofplate correction", () => {
  it("carries the binding contract row verbatim and resolves the measured wallplate exactly", () => {
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.get("w44528642")).toEqual(CONTRACT_ROW);
    expect(R5_W44528642_MEASURED_HEIGHT_BUILDING_IDS).toEqual(["w44528642"]);
    expect(R5_W44528642_EXACT_IMPLEMENTATION_ROWS.w44528642).toEqual(CONTRACT_ROW);
    expect(resolveBuildingHeight(building("w44528642"))).toBeCloseTo(27.0, 5);
    expect(building("w44528642").roof).toBe("hipped");
    expect(building("w44528642").height).toBeCloseTo(8.7, 5);
  });

  it("labels the binding contract and flat override in provenance", () => {
    const provenance = MEASURED_BUILDING_EVIDENCE_PROVENANCE.r5w44528642FlatCohort;
    expect(provenance.measuredBuildingIds).toEqual(["w44528642"]);
    expect(provenance.flatRoofplateOverrideBuildingIds).toEqual(["w44528642"]);
    expect(provenance.bindingContract).toBe(".artifacts/orchestrate/uva/r5batchev0/r5w44528642roof1-contract.json");
    expect(provenance.datumRule).toContain("direct LAZ-to-production-pad registration");
    expect(provenance.roofFormRule).toContain("no dome, cone, or invented seam");
  });

  it("regenerates the exact direct-LAZ implementation row through the selection pipeline", () => {
    const snapshot: WorldSnapshot = emptyWorldSnapshot();
    const target = building("w44528642");
    snapshot.buildings.push(target);
    const record = {
      id: "w44528642",
      kind: "academic",
      roof: "hipped",
      landmarkId: undefined,
      packedHeightMeters: 8.7,
      status: "measured",
      sampleCount: 200,
      validFraction: 1,
      negativeFraction: 0,
      confidence: 97,
      quantiles: { q10: 24, q50: 27, q98: 28 },
      estimatedHeights: { roofMeters: 27.04, peakMeters: 27.31 },
      recommendation: { kind: "use-measured" },
    };
    const selection = selectMeasuredBuildingEvidence({ artifactVersion: 1, deterministic: true, buildings: [record] } as never, snapshot);
    expect(selection.entries).toEqual([CONTRACT_ROW]);
  });

  it("forces only w44528642 into the circular flat override without disturbing prior override sets", () => {
    expect(MEASURED_CIRCULAR_FLAT_ROOF_EMISSION_OVERRIDE_BUILDING_IDS).toEqual(["w44528642"]);
    expect(MEASURED_FLAT_ROOF_EMISSION_OVERRIDE_BUILDING_IDS).toEqual(["w44528308", "w44528604"]);
    expect(MEASURED_GABLED_ROOF_EMISSION_OVERRIDE_BUILDING_IDS).toEqual(["w240441117"]);
    expect(measuredFlatRoofPlaneFor("w44528642")).toBeUndefined();
  });

  it("emits a flat measured cap at the live recomputed pad with no pitched solver outcome or sloped roof remnant", () => {
    const target = building("w44528642");
    const pad = measureTerrainPad(terrain, ensureCCW(target.footprint));
    // Live pad registration: the contract artifact pins base -29.505 with the
    // current production terrain; recompute rather than freeze it.
    expect(pad.base).toBeCloseTo(-29.505, 3);
    const capY = pad.base + 27.0;
    // z172.395m NAVD88 with the production outer origin, within the measured
    // walltop/eave band z172.4009-172.4313 inside centimetre rounding and the
    // binding scalar wallplate 27.0m.
    expect(capY + 174.90011596679688).toBeGreaterThan(172.39);
    expect(capY + 174.90011596679688).toBeLessThan(172.44);

    const { chunks, outcomes } = pushOne("w44528642");
    expect(outcomes, "no straight-skeleton or legacy pitched emission may run").toEqual([]);
    const rows = solidRows(chunks);
    const capVertices = rows.filter((row) => row.normalY > 0.95 && Math.abs(row.y - capY) < 1e-4);
    expect(capVertices.length, "flat circular cap owns the shell at the measured wallplate").toBeGreaterThanOrEqual(3);
    const slopedRoofVertices = rows.filter((row) => row.normalY > 0.05 && row.normalY < 0.95);
    expect(slopedRoofVertices, "no hip/pitched remnant").toHaveLength(0);
    // No dome, cone, or invented seam may rise more than the ordinary shared
    // flat-roof parapet/coping course (about 0.45m, identical to the contracted
    // Leake/Astronomy scalar flat proxy) above the measured cap.
    const maximumY = Math.max(...rows.map((row) => row.y));
    expect(maximumY - capY).toBeLessThan(0.5);
    // Walltop reaches the measured wallplate exactly on every shell edge.
    const wallTopRows = rows.filter((row) => Math.abs(row.normalY) < 0.1 && Math.abs(row.y - capY) < 1e-4);
    expect(wallTopRows.length).toBeGreaterThanOrEqual(target.footprint.length);
  });

  it("keeps the packed negative controls and unrelated measured roofs byte-exact outside this lane", () => {
    for (const id of NEGATIVE_CONTROL_IDS) {
      expect(MEASURED_CIRCULAR_FLAT_ROOF_EMISSION_OVERRIDE_BUILDING_IDS).not.toContain(id);
    }
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.has("w44528179")).toBe(false);
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.has("w44528321")).toBe(false);
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.has("w240403215")).toBe(false);
    // Observatory Hill Dining and Brooks Hall keep their exact packed input records.
    expect(building("w44528179").roof).toBe("flat");
    expect(building("w44528179").height).toBeCloseTo(11.7, 5);
    expect(building("w44528321").roof).toBe("hipped");
    expect(building("w44528321").height).toBeCloseTo(9.8, 5);
  });
});
