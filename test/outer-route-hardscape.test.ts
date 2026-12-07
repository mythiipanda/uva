import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CENTRAL_CORNER_HARDSCAPE_EVIDENCE,
  OUTER_ROUTE_HARDSCAPE_EVIDENCE,
  describeOuterRouteHardscapeAdmission,
  lineInCampusRouteContinuityBounds,
  lineInCampusRouteContinuityCorridor,
  lineInCentralCornerHardscapeCorridor,
  lineInOuterRouteHardscapeCorridor,
  pathSurfaceJointSpec,
  pointInCampusRouteContinuityBounds,
} from "../src/game/world/hardscape";
import type { WorldLine, WorldSnapshot } from "../src/types/world";

const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;

function lineById(id: string): WorldLine {
  const line = world.lines.find((candidate) => candidate.id === id);
  expect(line, `missing world line ${id}`).toBeDefined();
  return line!;
}

describe("outer route hardscape corridor admission", () => {
  it("admits measured outer walking evidence on the Corner/West Main, Scott/athletics, and JPJ corridors", () => {
    for (const id of [
      "w911087681",
      "w931895009",
      "w611883428",
      "w929314306",
      "w935852720",
      "w889297490",
      "w933918203",
      "w335685408",
    ]) {
      const line = lineById(id);
      expect(line.points.some((point) => !pointInCampusRouteContinuityBounds(point[0], point[1])), `${id} should extend beyond the legacy rectangle`).toBe(true);
      expect(lineInOuterRouteHardscapeCorridor(line), `${id} should be explicit outer corridor evidence`).toBe(true);
      expect(lineInCampusRouteContinuityCorridor(line), `${id} should receive corridor continuity detail`).toBe(true);
    }
  });

  it("keeps compiled insufficient cross-section evidence and parallel branches out of runtime detail", () => {
    for (const id of ["w341713427", "w339417463", "w935852723", "w911087680", "w930404516", "w930404517", "w673015932"]) {
      const line = lineById(id);
      expect(lineInOuterRouteHardscapeCorridor(line), `${id} must remain outside outer detail`).toBe(false);
      if (!lineInCampusRouteContinuityBounds(line) && !lineInCentralCornerHardscapeCorridor(line)) {
        expect(lineInCampusRouteContinuityCorridor(line), `${id} must not receive corridor detail`).toBe(false);
      }
    }
  });

  it("keeps outer expansion closed to explicit line evidence without blanket network activation", () => {
    const explicit = new Set([
      ...CENTRAL_CORNER_HARDSCAPE_EVIDENCE.filter((spec) => spec.admission === "admit").map((spec) => spec.id),
      ...OUTER_ROUTE_HARDSCAPE_EVIDENCE.filter((spec) => spec.admission === "admit").map((spec) => spec.id),
    ]);
    const outOfBoundsAdmissions = world.lines.filter((line) => lineInCampusRouteContinuityCorridor(line) && !lineInCampusRouteContinuityBounds(line));
    expect(outOfBoundsAdmissions.length).toBeGreaterThan(20);
    for (const line of outOfBoundsAdmissions) {
      expect(explicit.has(line.id), `${line.id} gained detail without explicit corridor evidence`).toBe(true);
    }

    const unrelated: WorldLine = {
      id: "w-unrelated-outer-test",
      kind: "path",
      width: 2,
      points: [[-1000, 500], [-980, 520]],
      circulation: { feature: "sidewalk", surface: "concrete" },
    };
    expect(lineInOuterRouteHardscapeCorridor(unrelated)).toBe(false);
    expect(lineInCampusRouteContinuityCorridor(unrelated)).toBe(false);
  });

  it("emits honest machine-readable admissions, rejections, corridor bounds, and evidence policy", () => {
    const admission = describeOuterRouteHardscapeAdmission(world.lines) as {
      corridors: Array<{ id: string; admittedLineIds: string[]; rejectedLineIds: string[] }>;
      admittedLineIds: string[];
      rejected: Array<{ id: string; corridor: string; role: string; requestedAdmission: string; present: boolean; reason: string }>;
      decisions: Array<{ id: string; admission: string; present: boolean; widthEvidence: string; surface: string | null; lengthMeters: number | null }>;
      evidencePolicy: Record<string, string>;
      expansionControl: Record<string, string>;
    };
    expect(admission.corridors.map((corridor) => corridor.id)).toEqual(["corner-west-main", "mccormick-alderman-scott", "emmet-jpj", "madison-preston"]);
    for (const corridor of admission.corridors.filter((candidate) => candidate.id !== "madison-preston")) expect(corridor.admittedLineIds.length).toBeGreaterThanOrEqual(7);
    expect(admission.corridors.find((candidate) => candidate.id === "madison-preston")?.admittedLineIds).toEqual(["w1053956315", "w929402357", "w929476656"]);
    expect(admission.admittedLineIds).toContain("w911087681");
    expect(admission.admittedLineIds).toContain("w935852720");
    expect(admission.admittedLineIds).toContain("w335685408");
    expect(admission.admittedLineIds).toContain("w1053956315");
    expect(admission.admittedLineIds).toContain("w929402357");
    expect(admission.rejected.map((decision) => decision.id)).toEqual(expect.arrayContaining(["w341713427", "w930404516", "w930404517", "w1420051890", "w735047216", "w935636012", "w931895008", "w883599220", "w929476661", "w929476662", "w929476663", "w929476657"]));
    expect(admission.rejected.find((decision) => decision.id === "w341713427")?.reason).toContain("remains insufficient");
    expect(admission.evidencePolicy.crossSections).toContain("w341713427 remains inactive");
    expect(admission.expansionControl.intersectionPolicy).toContain("no invented");
    expect(admission.expansionControl.networkAdmission).toContain("closed explicit");
    expect(admission.decisions.every((decision) => decision.present)).toBe(true);
    expect(new Set(admission.decisions.map((decision) => decision.id)).size).toBe(admission.decisions.length);
    expect(admission.decisions.find((decision) => decision.id === "w929402357")).toMatchObject({ admission: "admit", surface: null, widthEvidence: "compiled-runtime-width-or-feature-default-not-reauthored" });
    expect(admission.decisions.filter((decision) => decision.admission === "admit").reduce((sum, decision) => sum + (decision.lengthMeters ?? 0), 0)).toBeLessThan(5000);
  });

  it("activates existing surface construction only for admitted corridor lines", () => {
    for (const id of ["w911087681", "w611883428", "w929314306", "w935852720", "w889297490", "w933918203"]) {
      expect(pathSurfaceJointSpec(lineById(id)), id).toMatchObject({ construction: "control-joints", spacing: 4.2 });
    }
    expect(pathSurfaceJointSpec(lineById("w917896138")), "paving-stones West Main edge").toMatchObject({ construction: "control-joints" });
    expect(pathSurfaceJointSpec(lineById("w335685408")), "untagged JPJ sidewalk continuity fallback").toMatchObject({ construction: "control-joints" });
    expect(pathSurfaceJointSpec(lineById("w929402357")), "untagged Madison sidewalk continuity fallback").toMatchObject({ construction: "control-joints" });
    expect(lineById("w341713427").circulation?.surface).toBe("asphalt");
    expect(lineInOuterRouteHardscapeCorridor(lineById("w341713427"))).toBe(false);
  });
});
