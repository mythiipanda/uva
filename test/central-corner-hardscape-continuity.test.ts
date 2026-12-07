import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CENTRAL_CORNER_HARDSCAPE_EVIDENCE,
  OUTER_ROUTE_HARDSCAPE_EVIDENCE,
  describeCentralCornerHardscapeAdmission,
  lineInCampusRouteContinuityBounds,
  lineInCampusRouteContinuityCorridor,
  lineInCentralCornerHardscapeCorridor,
  pathSurfaceJointSpec,
} from "../src/game/world/hardscape";
import type { WorldLine, WorldSnapshot } from "../src/types/world";

const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;

function lineById(id: string): WorldLine {
  const line = world.lines.find((candidate) => candidate.id === id);
  expect(line, `missing world line ${id}`).toBeDefined();
  return line!;
}

describe("central Corner hardscape corridor admission", () => {
  it("admits explicit east-side evidence lines without widening the legacy campus bounds", () => {
    for (const id of ["w339389078", "w931894987", "w934340960", "w934975384"]) {
      const line = lineById(id);
      expect(lineInCampusRouteContinuityBounds(line), `${id} should remain outside the legacy rectangle`).toBe(false);
      expect(lineInCentralCornerHardscapeCorridor(line), `${id} should be explicit corridor evidence`).toBe(true);
      expect(lineInCampusRouteContinuityCorridor(line), `${id} should receive corridor continuity detail`).toBe(true);
    }
    expect(lineInCampusRouteContinuityBounds(lineById("w259324940"))).toBe(true);
    expect(lineInCampusRouteContinuityCorridor(lineById("w259324940"))).toBe(true);
  });

  it("keeps out-of-bounds expansion closed to the explicit deterministic evidence set", () => {
    const explicit = new Set([
      ...CENTRAL_CORNER_HARDSCAPE_EVIDENCE.filter((spec) => spec.admission === "admit").map((spec) => spec.id),
      ...OUTER_ROUTE_HARDSCAPE_EVIDENCE.filter((spec) => spec.admission === "admit").map((spec) => spec.id),
    ]);
    const outOfBoundsAdmissions = world.lines.filter((line) => lineInCampusRouteContinuityCorridor(line) && !lineInCampusRouteContinuityBounds(line));
    expect(outOfBoundsAdmissions.length).toBeGreaterThan(0);
    for (const line of outOfBoundsAdmissions) {
      expect(explicit.has(line.id), `${line.id} gained detail without explicit corridor evidence`).toBe(true);
    }

    const unrelated: WorldLine = {
      id: "w-unrelated-east-side-test",
      kind: "path",
      width: 2,
      points: [[430, 410], [452, 410]],
      circulation: { feature: "sidewalk" },
    };
    expect(lineInCentralCornerHardscapeCorridor(unrelated)).toBe(false);
    expect(lineInCampusRouteContinuityCorridor(unrelated)).toBe(false);
  });

  it("emits deterministic machine-readable admissions, rejections, and expansion controls", () => {
    const admission = describeCentralCornerHardscapeAdmission(world.lines) as {
      admittedLineIds: string[];
      rejected: Array<{ id: string; requestedAdmission: string; present: boolean; reason: string }>;
      expansionControl: { everyOutOfBoundsAdmissionIsExplicit: boolean; areaAdmission: string; intersectionPolicy: string };
      decisions: Array<{ id: string; admission: string; present: boolean }>;
    };
    expect(admission.admittedLineIds).toEqual([
      "w259324940",
      "w316170736",
      "w339389078",
      "w339392148",
      "w344866075",
      "w483689968",
      "w910890015",
      "w910901590",
      "w931894987",
      "w934340960",
      "w934340961",
      "w934975384",
      "w934979914",
    ]);
    expect(admission.rejected).toHaveLength(2);
    expect(admission.rejected.map((decision) => decision.id)).toEqual(["w911087681", "w934338499"]);
    expect(admission.rejected.find((decision) => decision.id === "w934338499")).toMatchObject({
      requestedAdmission: "reject",
      present: true,
    });
    expect(admission.rejected.find((decision) => decision.id === "w934338499")?.reason).toContain("intersection fragment");
    expect(admission.rejected.find((decision) => decision.id === "w911087681")?.reason).toContain("overextend");
    expect(admission.expansionControl.everyOutOfBoundsAdmissionIsExplicit).toBe(true);
    expect(admission.expansionControl.areaAdmission).toContain("unchanged");
    expect(admission.expansionControl.intersectionPolicy).toContain("no invented");
    expect(admission.decisions.every((decision) => decision.present)).toBe(true);
  });

  it("activates existing concrete control-joint construction for evidenced unclassified sidewalks", () => {
    for (const id of ["w316170736", "w934340960", "w910901590", "w934975384"]) {
      expect(pathSurfaceJointSpec(lineById(id)), id).toMatchObject({
        construction: "control-joints",
        spacing: 4.2,
      });
    }
    expect(pathSurfaceJointSpec(lineById("w931894987")), "explicit concrete sidewalk").toMatchObject({
      construction: "control-joints",
      spacing: 4.2,
    });
  });
});
