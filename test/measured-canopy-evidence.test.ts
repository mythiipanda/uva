import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WorldSnapshot } from "../src/types/world";
import { lawnAxis } from "../src/game/world/lawn";
import {
  MEASURED_CANOPY_BY_OSM_ID,
  MEASURED_CANOPY_EVIDENCE,
  MEASURED_CANOPY_EVIDENCE_PROVENANCE,
} from "../src/game/world/measured-canopy-evidence";
import { isUpperLawnClearZone, treePlacement } from "../src/game/world/tree-evidence";
import { renderMeasuredCanopyEvidenceModule, selectMeasuredCanopyEvidence } from "../scripts/lib/measured-canopy-evidence";

function candidate(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "candidate-a",
    positionLocal: [10, -20],
    heightMeters: 15,
    crownRadiusMeters: 5,
    confidence: 100,
    confidenceClass: "high",
    matchedOsm: { id: "tree-a", distanceMeters: 1 },
    ...overrides,
  };
}

describe("offline measured canopy evidence generation", () => {
  it("selects only high-confidence one-to-one matches present in the world", () => {
    const artifact = {
      artifactVersion: 1,
      treeCanopyCandidates: [
        candidate({}),
        candidate({ matchedOsm: { id: "tree-missing", distanceMeters: 1 } }),
        candidate({ confidenceClass: "medium", matchedOsm: { id: "tree-medium", distanceMeters: 1 } }),
        candidate({ matchedOsm: undefined }),
      ],
    };
    const selection = selectMeasuredCanopyEvidence(artifact, new Set(["tree-a", "tree-medium"]));
    expect(selection.entries).toEqual([
      {
        osmTreeId: "tree-a",
        position: [10, -20],
        heightMeters: 15,
        crownRadiusMeters: 5,
        confidence: 100,
        matchDistanceMeters: 1,
      },
    ]);
    expect(selection.highConfidenceCount).toBe(3);
    expect(selection.matchedHighConfidenceCount).toBe(2);
    expect(selection.missingWorldTreeCount).toBe(1);

    const moduleSource = renderMeasuredCanopyEvidenceModule(selection, {
      sourceArtifactSha256: "abc",
      artifactInputWorldSha256: "def",
      integrationRule: "test-rule",
    });
    expect(moduleSource).toContain("MEASURED_CANOPY_BY_OSM_ID");
    expect(moduleSource).toContain('"osmTreeId":"tree-a"');
    expect(moduleSource).not.toContain("tree-medium");
  });

  it("rejects implausible high-confidence measurements instead of integrating them silently", () => {
    const artifact = {
      artifactVersion: 1,
      treeCanopyCandidates: [candidate({ heightMeters: 80 })],
    };
    expect(() => selectMeasuredCanopyEvidence(artifact, new Set(["tree-a"]))).toThrow(/implausible height/);
  });
});

describe("integrated measured canopy evidence", () => {
  const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;

  it("is compact, high-confidence, provenance-labeled, and fully joined to shipped OSM trees", () => {
    const treeIds = new Set(world.points.filter((point) => point.kind === "tree").map((point) => point.id));
    expect(MEASURED_CANOPY_EVIDENCE).toHaveLength(126);
    expect(MEASURED_CANOPY_EVIDENCE_PROVENANCE.inputCandidateCount).toBe(9067);
    expect(MEASURED_CANOPY_EVIDENCE_PROVENANCE.highConfidenceCount).toBe(1066);
    expect(MEASURED_CANOPY_EVIDENCE_PROVENANCE.matchedHighConfidenceCount).toBe(126);
    expect(MEASURED_CANOPY_EVIDENCE_PROVENANCE.missingWorldTreeCount).toBe(0);
    expect(MEASURED_CANOPY_EVIDENCE_PROVENANCE.integrationRule).toContain("unmatched canopy candidates excluded");
    for (const entry of MEASURED_CANOPY_EVIDENCE) {
      expect(treeIds.has(entry.osmTreeId)).toBe(true);
      expect(entry.confidence).toBeGreaterThanOrEqual(75);
      expect(entry.heightMeters).toBeGreaterThanOrEqual(5);
      expect(entry.heightMeters).toBeLessThanOrEqual(35);
      expect(entry.crownRadiusMeters).toBeGreaterThan(0);
      expect(MEASURED_CANOPY_BY_OSM_ID.get(entry.osmTreeId)).toBe(entry);
    }
  });

  it("corrects only close high-confidence placement matches while retaining farther matches as size evidence", () => {
    const close = treePlacement({ id: "n3465657210", position: [-5.9, -62.1] });
    expect(close.measured?.heightMeters).toBeCloseTo(22.61, 2);
    expect(close.positionCorrected).toBe(true);
    expect(close.x).toBeCloseTo(-6.6, 2);
    expect(close.z).toBeCloseTo(-63.24, 2);

    const far = treePlacement({ id: "n3465657226", position: [-26.3, -23.8] });
    expect(far.measured?.crownRadiusMeters).toBeCloseTo(8.16, 2);
    expect(far.positionCorrected).toBe(false);
    expect(far.x).toBeCloseTo(-26.3, 5);
    expect(far.z).toBeCloseTo(-23.8, 5);
  });

  it("marks the evidence-supported upper Lawn clear zone without touching confirmed nearby trees", () => {
    const axis = lawnAxis(world);
    expect(axis).toBeTruthy();
    for (const id of ["n3465800628", "n3465800630", "n3465800626", "n3465800625"]) {
      const tree = world.points.find((point) => point.id === id);
      expect(tree).toBeTruthy();
      expect(isUpperLawnClearZone(axis, tree!.position[0], tree!.position[1])).toBe(true);
    }
    const confirmed = world.points.find((point) => point.id === "n3465657226");
    expect(confirmed).toBeTruthy();
    const placement = treePlacement(confirmed!);
    expect(isUpperLawnClearZone(axis, placement.x, placement.z)).toBe(false);
  });
});
