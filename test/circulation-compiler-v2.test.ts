import { describe, expect, it } from "vitest";
import { compilePinnedCirculation, compilePinnedCirculationV2 } from "../scripts/lib/circulation-construction";
import {
  CIRCULATION_COMPILER_VERSION_V2,
  CIRCULATION_PHASE_A_PAYLOAD_BUDGET_BYTES,
  CIRCULATION_PHASE_A_SOURCE_WAY_ALLOWLIST,
  semanticCirculationHash,
  validateWorldCirculation,
} from "../scripts/lib/circulation-schema";
import { encodeWorldPack } from "../scripts/lib/world-pack";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { decodeWorldPack } from "../src/game/world/pack";
import type { CirculationQuantity, WorldSnapshot } from "../src/types/world";

async function fixture(): Promise<WorldSnapshot> {
  const world = emptyWorldSnapshot();
  world.schemaVersion = 3;
  world.circulation = await compilePinnedCirculationV2(process.cwd());
  return world;
}

function geometryQuantities(world: WorldSnapshot): Array<{ quantity: CirculationQuantity; provenanceLevel: string | undefined; label: string }> {
  const circulation = world.circulation!;
  const result: Array<{ quantity: CirculationQuantity; provenanceLevel: string | undefined; label: string }> = [];
  for (const assembly of circulation.assemblies) {
    for (const station of assembly.stations) {
      const entries: Array<[string, CirculationQuantity | undefined]> = [
        ["carriageway-width", station.carriageway.widthMeters],
        ["carriageway-left", station.carriageway.leftEdgeOffsetMeters],
        ["carriageway-right", station.carriageway.rightEdgeOffsetMeters],
        ["left-sidewalk-width", station.sides.left?.sidewalk?.widthMeters],
        ["right-sidewalk-width", station.sides.right?.sidewalk?.widthMeters],
      ];
      for (const [label, quantity] of entries) {
        if (!quantity || quantity.use !== "geometry") continue;
        result.push({ quantity, provenanceLevel: quantity.provenanceRef === undefined ? undefined : assembly.provenance[quantity.provenanceRef]?.level, label: `${assembly.id}/${station.chainageMeters}/${label}` });
      }
    }
  }
  return result;
}

describe("circulation schema/compiler v2 Phase A foundation", () => {
  it("adopts only deterministic measured/high non-intersection runs from the closed allowlist", async () => {
    const circulation = (await fixture()).circulation!;
    expect(circulation.schemaVersion).toBe(2);
    expect(circulation.generatorVersion).toBe(CIRCULATION_COMPILER_VERSION_V2);
    expect(validateWorldCirculation(circulation)).toEqual([]);
    expect(circulation.assemblies.map((assembly) => [assembly.roadLineId, assembly.chainageStartMeters, assembly.chainageEndMeters])).toEqual([
      ["w19779492", 45, 195],
      ["w19779352", 0, 115],
      ["w19780202", 35, 175],
      ["w135994164", 45, 165],
      ["w259324940", 35, 75],
      ["w341713427", 35, 105],
    ]);
    expect(new Set(circulation.assemblies.map((assembly) => assembly.roadLineId)).size).toBeLessThanOrEqual(CIRCULATION_PHASE_A_SOURCE_WAY_ALLOWLIST.length);
    for (const assembly of circulation.assemblies) {
      expect(CIRCULATION_PHASE_A_SOURCE_WAY_ALLOWLIST).toContain(assembly.roadLineId);
      expect(assembly.admission?.evidenceStatus).toBe("measured-high-authoritative-polygon");
      expect(assembly.admission?.sampleKeys.length).toBeGreaterThan(0);
      for (const station of assembly.stations.filter((candidate) => candidate.stationKind === "evidence")) {
        expect(station.carriageway.widthStatus).toBe("authoritative-polygon");
        expect(station.carriageway.intersectionContext).toBe(false);
      }
    }
  });

  it("admits the measured McCormick dormitory-edge midblock with exact residual rejections", async () => {
    const circulation = (await fixture()).circulation!;
    const assembly = circulation.assemblies.find((candidate) => candidate.id === "circ/w341713427/000035-000105")!;
    expect(assembly).toBeDefined();
    expect(assembly.status).toBe("constructible");
    expect(assembly.admission?.sampleKeys).toEqual([
      "w341713427/c00040000",
      "w341713427/c00050000",
      "w341713427/c00060000",
      "w341713427/c00070000",
      "w341713427/c00080000",
      "w341713427/c00090000",
      "w341713427/c00100000",
    ]);
    expect(assembly.crossings.map((crossing) => crossing.lineId)).toEqual(["w311357283"]);
    expect(assembly.crossings[0]?.endpoints.map((endpoint) => [endpoint.curbRampObservation, endpoint.treatment])).toEqual([
      ["supported", "geometric-lowered-or-flush-ramp"],
      ["supported", "geometric-lowered-or-flush-ramp"],
    ]);
    expect(assembly.intersectionReturns).toEqual([]);
    expect(assembly.insufficientReasons).toEqual(expect.arrayContaining([
      "carriageway-checkpoint-fail",
      "sidewalk-checkpoint-insufficient-evidence",
      "curb-checkpoint-fail",
      "vertical-profile-unmeasured",
      "corner-radius-unmeasured",
      "sidewalk-position-unvalidated",
    ]));
    expect(circulation.assemblies.some((candidate) => candidate.roadLineId === "w341713428")).toBe(false);
    expect(circulation.rejectedCorridors.filter((corridor) => corridor.roadLineId === "w341713427").map((corridor) => [
      corridor.id,
      corridor.chainageStartMeters,
      corridor.chainageEndMeters,
      corridor.reasons,
    ])).toEqual([
      ["reject/w341713427/000000-000035", 0, 35, ["intersection-context"]],
      ["reject/w341713427/000105-000185.019", 105, 185.019, ["intersection-context"]],
    ]);
  });

  it("is deterministic across repeated compilation", async () => {
    const [first, second] = await Promise.all([compilePinnedCirculationV2(process.cwd()), compilePinnedCirculationV2(process.cwd())]);
    expect(semanticCirculationHash(first)).toBe(semanticCirculationHash(second));
    expect(first).toEqual(second);
  });

  it("preserves the pinned Newcomb 45-115 regression semantics inside the generalized interval", async () => {
    const legacy = await compilePinnedCirculation(process.cwd());
    const v2 = await compilePinnedCirculationV2(process.cwd());
    const legacyAssembly = legacy.assemblies[0]!;
    const newcomb = v2.assemblies.find((assembly) => assembly.roadLineId === "w19779492")!;
    expect(newcomb.chainageStartMeters).toBeLessThanOrEqual(45);
    expect(newcomb.chainageEndMeters).toBeGreaterThanOrEqual(115);
    expect(newcomb.crossings.map((crossing) => [crossing.lineId, crossing.roadChainageMeters])).toEqual(
      legacyAssembly.crossings.map((crossing) => [crossing.lineId, crossing.roadChainageMeters]),
    );
    for (const legacyStation of legacyAssembly.stations.filter((station) => station.stationKind === "evidence")) {
      const station = newcomb.stations.find((candidate) => candidate.stationKind === "evidence" && candidate.chainageMeters === legacyStation.chainageMeters);
      expect(station, `missing Newcomb evidence station ${legacyStation.chainageMeters}`).toBeDefined();
      expect(station!.center).toEqual(legacyStation.center);
      expect(station!.carriageway.widthMeters).toEqual(legacyStation.carriageway.widthMeters);
      expect(station!.carriageway.leftEdgeOffsetMeters).toEqual(legacyStation.carriageway.leftEdgeOffsetMeters);
      expect(station!.carriageway.rightEdgeOffsetMeters).toEqual(legacyStation.carriageway.rightEdgeOffsetMeters);
    }
  });

  it("never uses low-confidence fallback widths as admitted physical geometry", async () => {
    const world = await fixture();
    const quantities = geometryQuantities(world);
    expect(quantities.length).toBeGreaterThan(0);
    expect(quantities.filter((entry) => entry.provenanceLevel === "low").map((entry) => entry.label)).toEqual([]);
  });

  it("emits exact corridor rejection intervals and reasons for every allowlisted source way", async () => {
    const circulation = (await fixture()).circulation!;
    const corridorRejections = circulation.rejectedCorridors.filter((corridor) => corridor.scope === "corridor");
    expect(corridorRejections.length).toBeGreaterThan(0);
    expect(new Set(corridorRejections.map((corridor) => corridor.roadLineId))).toEqual(new Set(CIRCULATION_PHASE_A_SOURCE_WAY_ALLOWLIST));
    for (const corridor of corridorRejections) {
      expect(corridor.roadLineId).toBeDefined();
      expect(corridor.chainageStartMeters).toBeDefined();
      expect(corridor.chainageEndMeters).toBeDefined();
      expect(corridor.chainageEndMeters!).toBeGreaterThan(corridor.chainageStartMeters!);
      expect(corridor.reasons.length).toBeGreaterThan(0);
      expect(corridor.sampleKeys!.length).toBeGreaterThan(0);
    }
    expect(corridorRejections.some((corridor) => corridor.reasons.includes("intersection-context"))).toBe(true);
    expect(corridorRejections.some((corridor) => corridor.reasons.includes("noncontinuous-evidence"))).toBe(true);
  });

  it("round-trips schema v2 through the binary pack and stays inside the Phase A payload budget", async () => {
    const source = await fixture();
    const decoded = decodeWorldPack(encodeWorldPack(source));
    expect(decoded.circulation).toEqual(source.circulation);
    expect(semanticCirculationHash(decoded.circulation!)).toBe(semanticCirculationHash(source.circulation!));
    expect(validateWorldCirculation(decoded.circulation!)).toEqual([]);

    const base = emptyWorldSnapshot();
    const delta = encodeWorldPack(source).byteLength - encodeWorldPack(base).byteLength;
    expect(delta).toBeGreaterThan(0);
    expect(delta).toBeLessThanOrEqual(CIRCULATION_PHASE_A_PAYLOAD_BUDGET_BYTES);
  });
});
