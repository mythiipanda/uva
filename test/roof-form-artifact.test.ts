import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validateRoofFormEvidenceArtifact, type RoofFormEvidenceArtifact } from "../scripts/lib/roof-form";

describe("committed roof-form evidence artifact", () => {
  it("validates against the artifact schema and records the bounded two-tile cohort", () => {
    const artifact = JSON.parse(readFileSync("data/roof-form-evidence.v1.json", "utf8")) as RoofFormEvidenceArtifact;
    expect(validateRoofFormEvidenceArtifact(artifact)).toEqual([]);
    expect(artifact.tiles.map((tile) => tile.tile)).toEqual(["17SQC180120", "17SQC190120"]);
    expect(artifact.cohort.buildingIds).toEqual(["r4809573", "w339366928", "r4866579", "w44528406", "w44528462"]);
    expect(artifact.validation.summary.cohortBuildingCount).toBe(5);
    expect(artifact.validation.status).not.toBe("fail");
    expect(artifact.cache.totalBytes).toBe(artifact.tiles.reduce((sum, tile) => sum + tile.provenance.bytes, 0));
  });
});
