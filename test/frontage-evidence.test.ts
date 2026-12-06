import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json" with { type: "json" };
import { createFrontageIndex, type BuildingFrontageEvidence, type FrontageEvidenceIndex } from "../src/game/world/frontage";
import type { WorldSnapshot } from "../src/types/world";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { loadFacadeEntranceEvidencePacks } from "../scripts/lib/facade-entrance-evidence";
import { activeCuratedRecords, curatedEvidenceInputs, productionFrontageRing } from "../scripts/analyze-frontage-evidence";

const world = worldJson as unknown as WorldSnapshot;

const evidenceIndexPromise = (async (): Promise<FrontageEvidenceIndex> => {
  const artifacts = await loadFacadeEntranceEvidencePacks();
  return createFrontageIndex(world, {
    curatedEvidence: curatedEvidenceInputs(activeCuratedRecords(artifacts)),
  });
})();

function ringFor(buildingId: string) {
  const building = world.buildings.find((candidate) => candidate.id === buildingId);
  if (!building) throw new Error(`missing building ${buildingId}`);
  return productionFrontageRing(building.footprint);
}

async function analyze(buildingId: string): Promise<{ index: FrontageEvidenceIndex; ring: ReturnType<typeof ringFor>; evidence: BuildingFrontageEvidence }> {
  const index = await evidenceIndexPromise;
  const ring = ringFor(buildingId);
  return {
    index,
    ring,
    evidence: index.analyzeBuilding({ buildingId, ring }),
  };
}

function edge(evidence: BuildingFrontageEvidence, edgeIndex: number) {
  const result = evidence.edges.find((candidate) => candidate.edgeIndex === edgeIndex);
  if (!result) throw new Error(`missing edge e${edgeIndex} for ${evidence.buildingId ?? "anonymous"}`);
  return result;
}

describe("frontage evidence analyzer", () => {
  it.each([
    ["w44528258", 0],
    ["w44528132", 0],
    ["w44528295", 1],
    ["w44528451", 12],
    ["w44528406", 6],
  ] as const)("keeps compatibility selection unchanged for %s", async (buildingId, expectedEdgeIndex) => {
    const { index, ring, evidence } = await analyze(buildingId);
    expect(index.chooseEdgeIndex(ring)).toBe(expectedEdgeIndex);
    expect(evidence.chosenEdgeIndex).toBe(expectedEdgeIndex);
    expect(evidence.chosenEdgeKey).toBe(`${buildingId}:e${expectedEdgeIndex}`);
  });

  it("emits finite per-edge geometry, access, score, role, confidence, and conflict records", async () => {
    const { evidence } = await analyze("w44528258");
    expect(evidence.ringEdgeCount).toBe(8);
    expect(evidence.edges).toHaveLength(8);
    expect(evidence.simplifiedRingHash).toMatch(/^fnv1a32-[0-9a-f]{8}$/);
    for (const record of evidence.edges) {
      expect(record.schemaVersion).toBe(1);
      expect(record.edgeKey).toBe(`w44528258:e${record.edgeIndex}`);
      expect(record.endpoints).toHaveLength(2);
      expect(Number.isFinite(record.lengthMeters)).toBe(true);
      expect(Number.isFinite(record.midpoint[0])).toBe(true);
      expect(Number.isFinite(record.midpoint[1])).toBe(true);
      expect(Math.hypot(...record.tangent)).toBeCloseTo(1, 8);
      expect(Math.hypot(...record.outwardNormal)).toBeCloseTo(1, 8);
      expect(record.orientationDegrees).toBeGreaterThanOrEqual(0);
      expect(record.orientationDegrees).toBeLessThan(360);
      expect(record.access).toMatchObject({
        withinFrontageRadius: expect.any(Boolean),
        road: expect.any(Boolean),
      });
      expect(Number.isFinite(record.score.accessDistanceComponent)).toBe(true);
      expect(Number.isFinite(record.score.lengthRewardComponent)).toBe(true);
      expect(Number.isFinite(record.score.roadBiasComponent)).toBe(true);
      expect(Number.isFinite(record.score.entranceComponent)).toBe(true);
      expect(Number.isFinite(record.score.curatedPrimaryComponent)).toBe(true);
      expect(Number.isFinite(record.score.total)).toBe(true);
      expect(Number.isInteger(record.score.rank)).toBe(true);
      expect(record.score.rejectedReason === null || typeof record.score.rejectedReason === "string").toBe(true);
      expect(record.provisionalRole).not.toBe("party-or-attached");
      expect(record.evidenceConfidence).not.toBe("insufficient");
      expect(Array.isArray(record.conflictFlags)).toBe(true);
    }
  });

  it("exposes the Corner Building curated-primary mismatch and secondary entrance promotion", async () => {
    const { evidence } = await analyze("w44528258");
    expect(evidence.curatedPrimaryEdgeKey).toBe("w44528258:e4");
    expect(evidence.chosenEdgeKey).toBe("w44528258:e0");
    expect(evidence.chosenMatchesCuratedPrimary).toBe(false);
    expect(evidence.conflictFlags).toContain("curated-primary-mismatch");
    expect(evidence.conflictFlags).toContain("curated-secondary-entrance-promoted");

    const chosen = edge(evidence, 0);
    expect(chosen.entranceSummary).toMatchObject({
      count: 1,
      mainCount: 0,
      secondaryCount: 0,
      serviceCount: 0,
      emergencyCount: 0,
      exactOsmCount: 1,
    });
    expect(chosen.entrances[0]).toMatchObject({
      pointId: "n9416849331",
      osmElementId: "n9416849331",
      kind: "yes",
      ambiguousBuildingJoin: false,
    });
    expect(chosen.curatedFacadeMatches).toEqual([
      expect.objectContaining({
        role: "secondary",
        facadeId: "southwest-osm-entrance-frontage",
        entranceIds: ["corner-building-osm-n9416849331"],
      }),
    ]);
    expect(chosen.score.entranceComponent).toBe(-20);

    const curatedPrimary = edge(evidence, 4);
    expect(curatedPrimary.curatedFacadeMatches).toEqual([
      expect.objectContaining({
        role: "primary",
        facadeId: "university-avenue-frontage",
        entranceIds: [],
      }),
    ]);
    expect(curatedPrimary.provisionalRole).toBe("primary-front");
    expect(curatedPrimary.score.total).toBeGreaterThan(chosen.score.total);
  });

  it("preserves Dabney curated long-wall and exact secondary entrance distinctions", async () => {
    const { evidence } = await analyze("w44528132");
    expect(evidence.curatedPrimaryEdgeKey).toBe("w44528132:e12");
    expect(evidence.chosenEdgeKey).toBe("w44528132:e0");
    expect(evidence.chosenMatchesCuratedPrimary).toBe(false);
    expect(evidence.conflictFlags).toEqual(expect.arrayContaining([
      "curated-primary-mismatch",
      "curated-secondary-entrance-promoted",
      "fragmented-ring",
      "multiple-entrance-bearing-edges",
    ]));

    expect(edge(evidence, 12).curatedFacadeMatches).toEqual([
      expect.objectContaining({ role: "primary", facadeId: "dabney-southwest-long-wall" }),
    ]);
    expect(edge(evidence, 0).curatedFacadeMatches).toEqual([
      expect.objectContaining({
        role: "secondary",
        facadeId: "dabney-southeast-entrance-wall",
        entranceIds: ["dabney-osm-n3455073154"],
      }),
    ]);
    expect(edge(evidence, 10).curatedFacadeMatches).toEqual([
      expect.objectContaining({
        role: "secondary",
        facadeId: "dabney-northeast-entrance-wall",
        entranceIds: ["dabney-osm-n3488227218"],
      }),
    ]);
    expect(edge(evidence, 9).conflictFlags).toEqual(expect.arrayContaining(["entrance-join-tied-edge", "access-edge-endpoint-only"]));
    expect(edge(evidence, 10).conflictFlags).toEqual(expect.arrayContaining(["entrance-join-tied-edge", "access-edge-endpoint-only"]));
    expect(edge(evidence, 9).entrances[0]?.pointId).toBe("n3488227218");
    expect(edge(evidence, 10).entrances[0]?.pointId).toBe("n3488227218");
  });

  it("classifies representative long connector, courtyard, and fragmented-ring conflicts", async () => {
    const newcomb = (await analyze("w44528295")).evidence;
    expect(newcomb.chosenEdgeIndex).toBe(1);
    expect(newcomb.curatedPrimaryEdgeKey).toBeNull();
    expect(newcomb.chosenMatchesCuratedPrimary).toBeNull();
    expect(edge(newcomb, 13).entranceSummary).toMatchObject({ count: 2, mainCount: 2, exactOsmCount: 2 });
    expect(edge(newcomb, 13).conflictFlags).toEqual(expect.arrayContaining(["long-wall-not-selected", "multiple-entrance-bearing-edges"]));
    expect(newcomb.conflictFlags).toEqual(expect.arrayContaining(["fragmented-ring", "long-wall-not-selected", "multiple-entrance-bearing-edges"]));

    const wilsdorf = (await analyze("w44528451")).evidence;
    expect(wilsdorf.chosenEdgeIndex).toBe(12);
    expect(edge(wilsdorf, 12).entranceSummary).toMatchObject({ count: 3, mainCount: 0, exactOsmCount: 3 });
    expect(edge(wilsdorf, 5).access.side).toBe("interior");
    expect(edge(wilsdorf, 5).access.outwardMeters).toBeLessThan(-19);
    expect(edge(wilsdorf, 5).conflictFlags).toEqual(expect.arrayContaining(["access-nearest-inward", "long-wall-not-selected"]));

    const rice = (await analyze("w44528406")).evidence;
    expect(rice.chosenEdgeIndex).toBe(6);
    expect(edge(rice, 6).entranceSummary.count).toBe(1);
    expect(edge(rice, 0).conflictFlags).toContain("long-wall-not-selected");
    expect(edge(rice, 12).conflictFlags).toContain("long-wall-not-selected");
    expect(rice.conflictFlags).toEqual(expect.arrayContaining(["fragmented-ring", "long-wall-not-selected"]));
  });

  it("keeps service and secondary entrance kinds machine-distinct", () => {
    const synthetic = emptyWorldSnapshot();
    synthetic.points.push(
      { id: "n1", position: [30.2, 5], kind: "entrance", tags: { entrance: "service", access: "private", wheelchair: "no" } },
      { id: "n2", position: [15, 10.2], kind: "entrance", tags: { entrance: "secondary", access: "yes", wheelchair: "limited" } },
    );
    const index = createFrontageIndex(synthetic);
    const ring = [[0, 0], [30, 0], [30, 10], [0, 10]] as const;
    const evidence = index.analyzeBuilding({ ring });
    const service = edge(evidence, 1);
    const secondary = edge(evidence, 2);
    expect(service.entranceSummary).toMatchObject({ count: 1, mainCount: 0, secondaryCount: 0, serviceCount: 1, emergencyCount: 0 });
    expect(service.entrances[0]).toMatchObject({ kind: "service", access: "private", wheelchair: "no" });
    expect(service.conflictFlags).toContain("entrance-kind-service-only");
    expect(secondary.entranceSummary).toMatchObject({ count: 1, mainCount: 0, secondaryCount: 1, serviceCount: 0, emergencyCount: 0 });
    expect(secondary.entrances[0]).toMatchObject({ kind: "secondary", access: "yes", wheelchair: "limited" });
    expect(evidence.conflictFlags).toContain("multiple-entrance-bearing-edges");
  });

  it("is deterministic across repeated analysis of the same inputs", async () => {
    const index = await evidenceIndexPromise;
    const ring = ringFor("w44528258");
    const first = index.analyzeBuilding({ buildingId: "w44528258", ring });
    const second = index.analyzeBuilding({ buildingId: "w44528258", ring });
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });
});
