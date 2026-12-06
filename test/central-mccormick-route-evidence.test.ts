import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CENTRAL_MCCORMICK_ROUTE_EVIDENCE,
  CENTRAL_TO_MCCORMICK_RESIDENTIAL_EDGE_POSITIONS,
  MCCORMICK_RESIDENTIAL_COURT_LOOP_POSITIONS,
} from "../scripts/lib/central-mccormick-route-evidence";
import { createCollisionSystem } from "../src/game/world/collision";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;

describe("Central to McCormick route evidence registration", () => {
  it("is a deterministic data-only module tied to the design artifact", () => {
    expect(CENTRAL_MCCORMICK_ROUTE_EVIDENCE.schemaVersion).toBe(1);
    expect(CENTRAL_MCCORMICK_ROUTE_EVIDENCE.status).toBe("proof-registration-data-only");
    expect(CENTRAL_MCCORMICK_ROUTE_EVIDENCE.sourceArtifact).toBe(".artifacts/orchestrate/uva/central-mccormick-sequence-design-v1.json");
    expect(CENTRAL_MCCORMICK_ROUTE_EVIDENCE.proofSequences.map((sequence) => sequence.id)).toEqual([
      "central-to-mccormick-residential-edge-v1",
      "mccormick-residential-court-loop-v1",
    ]);
  });

  it("registers the exact 33-position primary route and 20-position court loop", () => {
    const [edge, court] = CENTRAL_MCCORMICK_ROUTE_EVIDENCE.proofSequences;
    expect(edge?.positions).toEqual(CENTRAL_TO_MCCORMICK_RESIDENTIAL_EDGE_POSITIONS);
    expect(court?.positions).toEqual(MCCORMICK_RESIDENTIAL_COURT_LOOP_POSITIONS);
    expect(edge?.positions).toHaveLength(33);
    expect(court?.positions).toHaveLength(20);
    expect(edge?.positions[0]).toEqual([-56.826, 133.862]);
    expect(edge?.positions.at(-1)).toEqual([-663.8, 169.9]);
    expect(court?.positions[0]).toEqual([-663.8, 169.9]);
    expect(court?.positions.at(-1)).toEqual([-739.8, 126.3]);
    expect(edge?.preflight.openSpaceFrame).toEqual({
      index: 0,
      position: [-56.826, 133.862],
      nearestLineId: "w267801636",
      nearestLineDistanceMeters: 29.227,
      rationale: "intentional open-Lawn composition origin; open-space evidence rather than path-center proof",
    });
  });

  it("registers only existing world line IDs for pedestrian, road, vertical, and gap evidence", () => {
    const worldLineIds = new Set(world.lines.map((line) => line.id));
    const pedestrianLineIds = new Set(CENTRAL_MCCORMICK_ROUTE_EVIDENCE.pedestrianLines.map((line) => line.id));
    for (const sequence of CENTRAL_MCCORMICK_ROUTE_EVIDENCE.proofSequences) {
      for (const id of sequence.preflight.dominantLineIds) {
        expect(pedestrianLineIds.has(id), `dominant line ${id} is not evidence-registered`).toBe(true);
      }
    }
    const registeredLineIds = new Set<string>();
    for (const line of CENTRAL_MCCORMICK_ROUTE_EVIDENCE.pedestrianLines) registeredLineIds.add(line.id);
    for (const line of CENTRAL_MCCORMICK_ROUTE_EVIDENCE.roadAndServiceLines) registeredLineIds.add(line.id);
    for (const id of CENTRAL_MCCORMICK_ROUTE_EVIDENCE.serviceAndParkingEvidence.internalServiceRoadIds) registeredLineIds.add(id);
    for (const gap of CENTRAL_MCCORMICK_ROUTE_EVIDENCE.unsupportedGaps) {
      for (const id of gap.lineIds ?? []) registeredLineIds.add(id);
    }
    registeredLineIds.add(CENTRAL_MCCORMICK_ROUTE_EVIDENCE.verticalAndLayeredEvidence.measuredStairLine.id);
    registeredLineIds.add(CENTRAL_MCCORMICK_ROUTE_EVIDENCE.verticalAndLayeredEvidence.shortStepBranch.id);
    registeredLineIds.add(CENTRAL_MCCORMICK_ROUTE_EVIDENCE.verticalAndLayeredEvidence.bridgeSidewalk.id);
    registeredLineIds.add(CENTRAL_MCCORMICK_ROUTE_EVIDENCE.verticalAndLayeredEvidence.directWestRangeFootwayIssue.id);
    registeredLineIds.add(CENTRAL_MCCORMICK_ROUTE_EVIDENCE.verticalAndLayeredEvidence.directServiceRoadIssue.id);

    expect(registeredLineIds.size).toBeGreaterThan(25);
    for (const id of registeredLineIds) expect(worldLineIds.has(id), `missing world line ${id}`).toBe(true);
  });

  it("keeps unsupported intersection, bridge, cross-section, desire-line, and service gaps explicit", () => {
    expect(CENTRAL_MCCORMICK_ROUTE_EVIDENCE.unsupportedGaps.map((gap) => gap.id)).toEqual([
      "newcomb-mccormick-intersection",
      "cabell-mccormick-edge-crossing",
      "emmet-mccormick-bridge-threshold",
      "mccormick-dormitory-frontage-cross-section",
      "direct-west-range-desire-line",
      "residential-service-parking-edge-hierarchy",
    ]);
    expect(CENTRAL_MCCORMICK_ROUTE_EVIDENCE.unsupportedGaps.every((gap) => gap.note.length > 20)).toBe(true);
    expect(CENTRAL_MCCORMICK_ROUTE_EVIDENCE.unsupportedGaps.find((gap) => gap.id === "mccormick-dormitory-frontage-cross-section")?.lineIds).toEqual([
      "w341713427",
      "w341713428",
    ]);
  });

  it("registers exactly the ten-house inventory without upgrading unproven houses", () => {
    const inventory = CENTRAL_MCCORMICK_ROUTE_EVIDENCE.dormitoryInventory;
    expect(inventory).toHaveLength(10);
    expect(new Set(inventory.map((entry) => entry.id)).size).toBe(10);
    expect(inventory.map((entry) => entry.house)).toEqual([
      "Hancock",
      "Bonnycastle",
      "Metcalf",
      "Lefevre",
      "Dabney",
      "Humphreys",
      "Kent",
      "Emmet",
      "Echols",
      "Page",
    ]);
    expect(inventory.filter((entry) => entry.cohortStatus.startsWith("measured-cohort")).map((entry) => entry.id)).toEqual([
      "w44528094",
      "w44528132",
      "w338429403",
    ]);
    expect(inventory.filter((entry) => entry.cohortStatus === "unproven-generic")).toHaveLength(7);
    expect(inventory.filter((entry) => entry.confidence === "inferred").every((entry) => entry.cohortStatus === "unproven-generic")).toBe(true);
  });

  it("registers exact entrance anchors as evidence rather than spawn positions", () => {
    const entrances = CENTRAL_MCCORMICK_ROUTE_EVIDENCE.entranceEvidence;
    expect(entrances.exactNodesAreNotSpawnPositions).toBe(true);
    expect(entrances.cohortAnchors).toHaveLength(7);
    expect(entrances.cohortAnchors.every((anchor) => anchor.safeApproach !== undefined)).toBe(true);
    expect(entrances.additionalUnexpandedHouseEntrances).toHaveLength(12);
    expect(entrances.unexpandedHouseSafeApproaches).toEqual([
      { house: "Bonnycastle", label: "east", position: [-646.4, -20.6], note: "collision-free standoff used in preflight; not an exact entrance node" },
      { house: "Bonnycastle", label: "court", position: [-654.4, -0.1], note: "collision-free standoff used in preflight; not an exact entrance node" },
    ]);
    for (const anchor of entrances.cohortAnchors) {
      expect(anchor.safeApproach).not.toEqual(anchor.position);
    }
  });

  it("keeps registered proof positions and safe standoffs collision-free", () => {
    const collision = createCollisionSystem(world);
    const terrain = createTerrainSampler(world.terrain);
    try {
      const positions = [
        ...CENTRAL_TO_MCCORMICK_RESIDENTIAL_EDGE_POSITIONS,
        ...MCCORMICK_RESIDENTIAL_COURT_LOOP_POSITIONS,
        ...CENTRAL_MCCORMICK_ROUTE_EVIDENCE.entranceEvidence.cohortAnchors.map((anchor) => anchor.safeApproach!),
        ...CENTRAL_MCCORMICK_ROUTE_EVIDENCE.entranceEvidence.unexpandedHouseSafeApproaches.map((approach) => approach.position),
      ];
      expect(positions).toHaveLength(33 + 20 + 7 + 2);
      for (const [x, z] of positions) {
        const terrainY = terrain.sampleHeight(x, z);
        const groundY = collision.raycastDown(x, z, terrainY + 3) ?? terrainY;
        expect(collision.resolveCircle(x, z, 0.62, groundY), `circle collision at ${x},${z}`).toEqual([]);
        expect(collision.resolveCapsule(x, z, 0.62, groundY + 0.03, groundY + 1.95), `capsule collision at ${x},${z}`).toEqual([]);
      }
    } finally {
      collision.dispose();
    }
  });

  it("keeps dependency statuses explicit and externally owned", () => {
    expect(CENTRAL_MCCORMICK_ROUTE_EVIDENCE.dependencies.map((dependency) => dependency.id)).toEqual([
      "circulation-cross-sections",
      "frontage-evidence",
      "facade-shader-material-repair",
      "selective-depth-ordinary-fabric",
      "measured-building-evidence-freshness",
      "vertical-link-terrain-evidence",
      "central-southlawn-connective-fabric",
    ]);
    expect(CENTRAL_MCCORMICK_ROUTE_EVIDENCE.dependencies.every((dependency) => dependency.notes.length > 20)).toBe(true);
  });
});
