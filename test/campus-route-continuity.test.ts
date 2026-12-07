import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildCampusRouteContinuities,
  CAMPUS_ROUTE_CENTRAL_CONNECTOR_POSITIONS,
  CAMPUS_ROUTE_CENTRAL_WAYPOINT,
  CAMPUS_ROUTE_NETWORK_ORIGIN,
} from "../scripts/lib/campus-route-continuity";
import { createRouteSequenceDefinitions, planRouteSequence } from "../scripts/lib/route-sequence-proof";
import type { WorldSnapshot } from "../src/types/world";

const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
const worldLineById = new Map(world.lines.map((line) => [line.id, line]));

function campusDefinitions() {
  return createRouteSequenceDefinitions(world).filter((definition) => definition.networkContinuity !== undefined);
}

describe("campus route continuity evidence", () => {
  it("registers exactly the three requested major-destination routes in a deterministic order", () => {
    const definitions = campusDefinitions();
    expect(definitions.map((definition) => definition.id)).toEqual([
      "central-to-scott-stadium-v1",
      "central-to-jpj-arena-v1",
      "central-to-observatory-hill-v1",
    ]);
    expect(definitions.map((definition) => definition.positions.length)).toEqual([41, 64, 101]);
    expect(definitions.every((definition) => definition.positions[0]![0] === -56.826 && definition.positions[0]![1] === 133.862)).toBe(true);
    expect(CAMPUS_ROUTE_CENTRAL_CONNECTOR_POSITIONS).toHaveLength(6);
    expect(CAMPUS_ROUTE_NETWORK_ORIGIN).toEqual([-67.5, 241.6]);
    expect(CAMPUS_ROUTE_CENTRAL_WAYPOINT).toEqual([-216.2, 177.6]);
  });

  it("rebuilds identical proof-time network evidence on repeated invocation", () => {
    const first = buildCampusRouteContinuities(world);
    const second = buildCampusRouteContinuities(world);
    expect(second).toEqual(first);
    expect(first.map((route) => route.continuity.networkLengthMeters)).toEqual([970.567, 1618.701, 2657.67]);
    expect(first.map((route) => route.positions.length)).toEqual([41, 64, 101]);
  });

  it("emits ordered contiguous line runs made only of existing surface pedestrian world lines", () => {
    for (const definition of campusDefinitions()) {
      const continuity = definition.networkContinuity!;
      expect(continuity.status).toBe("continuous-surface-pedestrian-network-to-arrival-threshold");
      expect(continuity.method).toBe("deterministic-proof-time-waypointed-shortest-path-over-existing-surface-pedestrian-lines");
      expect(continuity.originConnectorEnd).toEqual([-67.5, 241.6]);
      expect(continuity.centralWaypoint).toEqual([-216.2, 177.6]);
      expect(continuity.edgeCount).toBe(continuity.nodeCount - 1);
      expect(continuity.vertexSnapToleranceMeters).toBe(0.01);
      expect(continuity.orderedLineRuns.length).toBeGreaterThanOrEqual(17);
      expect(continuity.orderedLineIds).toEqual(continuity.orderedLineRuns.map((run) => run.lineId));
      for (const [index, run] of continuity.orderedLineRuns.entries()) {
        const line = worldLineById.get(run.lineId);
        expect(line, `${definition.id}/${run.lineId}`).toBeDefined();
        expect(line!.kind).toBe("path");
        expect((line!.circulation?.layer ?? 0) >= 0).toBe(true);
        expect(line!.circulation?.structure).not.toBe("tunnel");
        expect(line!.circulation?.feature).not.toBe("corridor");
        expect(run.lengthMeters).toBeGreaterThan(0);
        if (index > 0) {
          const previous = continuity.orderedLineRuns[index - 1]!;
          expect(Math.hypot(previous.end[0] - run.start[0], previous.end[1] - run.start[1])).toBeLessThanOrEqual(0.02);
        }
      }
    }
  });

  it("keeps each arrival inside the registered outdoor landmark radius without claiming exact building-entry geometry", () => {
    const expected = [
      ["central-to-scott-stadium-v1", [-811.7, 410.3], 133.482, 140],
      ["central-to-jpj-arena-v1", [-293.7, -1061.7], 88.043, 120],
      ["central-to-observatory-hill-v1", [-1661.3, 387.5], 73.462, 130],
    ] as const;
    for (const [id, arrivalNode, arrivalDistance, radius] of expected) {
      const definition = campusDefinitions().find((candidate) => candidate.id === id);
      const continuity = definition?.networkContinuity;
      expect(continuity?.arrivalNode).toEqual(arrivalNode);
      expect(continuity?.arrivalDistanceToLandmarkCenterMeters).toBe(arrivalDistance);
      expect(continuity?.landmarkRadiusMeters).toBe(radius);
      expect(arrivalDistance).toBeLessThan(radius);
      expect(continuity?.caveat).toContain("not a runtime router");
      expect(definition?.positions.at(-1)).toEqual(arrivalNode);
    }
  });

  it("distinguishes Scott Stadium's continuous arrival proof from its explicit untraversed concourse-network gap", () => {
    const scott = campusDefinitions().find((definition) => definition.id === "central-to-scott-stadium-v1")!;
    const continuity = scott.networkContinuity!;
    expect(continuity.gaps).toHaveLength(1);
    expect(continuity.gaps[0]).toMatchObject({
      id: "scott-stadium-internal-concourse-network-disconnection",
      kind: "destination-internal-network-disconnection",
      status: "explicit-untraversed-network-gap",
      nearestMainNetworkNode: [-790.3, 517.7],
      nearestDestinationComponentNode: [-812.8, 521.9],
      mainNetworkLineIds: ["w341577702"],
      destinationComponentLineIds: ["w1021150984", "w1021151003", "w339406613"],
      separationMeters: 22.889,
    });
    expect(continuity.gaps[0]!.note).toContain("not used or claimed as continuous");
    expect(campusDefinitions().filter((definition) => definition.id !== scott.id).every((definition) => definition.networkContinuity!.gaps.length === 0)).toBe(true);
  });

  it("keeps the route plans ordered, sparse enough for bounded key-frame proof, and line-associated", () => {
    const expectedLengths = new Map([
      ["central-to-scott-stadium-v1", 1073.896],
      ["central-to-jpj-arena-v1", 1709.976],
      ["central-to-observatory-hill-v1", 2714.712],
    ]);
    for (const definition of campusDefinitions()) {
      const plan = planRouteSequence(world, definition);
      expect(plan.path.lengthMeters).toBeCloseTo(expectedLengths.get(definition.id)!, 3);
      expect(plan.connectivity.networkContinuity).toEqual(definition.networkContinuity);
      expect(plan.connectivity.maxInteriorNearestLineDistanceMeters).toBeLessThanOrEqual(1.482);
      expect(plan.sampling.maxFrameSpacingMeters).toBeLessThanOrEqual(36);
      expect(plan.frames[0]?.classification.kind).toBe("intentional-open-space-origin");
      expect(plan.frames.at(-1)?.nearestLineDistanceMeters).toBeLessThanOrEqual(0.01);
    }
  });
});
