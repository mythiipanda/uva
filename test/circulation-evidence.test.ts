import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  computeCirculationCoverage,
  validateCirculationEvidencePack,
  type CirculationEvidencePack,
} from "../scripts/lib/circulation-evidence";
import { loadSourceRegistry } from "../scripts/lib/source-registry";

const evidencePath = "data/evidence/circulation/circulation-evidence-v1/circulation-evidence.v1.json";
const reportPath = "data/evidence/circulation/circulation-evidence-v1/validation-report.v1.json";
const manifestPath = "data/evidence/circulation/circulation-evidence-v1/manifest.v1.json";

function loadPack(): CirculationEvidencePack {
  return JSON.parse(readFileSync(evidencePath, "utf8")) as CirculationEvidencePack;
}

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function collectSourceRefs(value: unknown, refs = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const child of value) collectSourceRefs(child, refs);
  } else if (typeof value === "object" && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      if (key === "sourceRefs" && Array.isArray(child)) {
        for (const ref of child) if (typeof ref === "string") refs.add(ref);
      } else {
        collectSourceRefs(child, refs);
      }
    }
  }
  return refs;
}

describe("circulation evidence v1 artifact", () => {
  it("validates the committed pack, report, and manifest hashes", () => {
    const pack = loadPack();
    const report = JSON.parse(readFileSync(reportPath, "utf8")) as { validationErrors: string[] };
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      artifactSha256: Record<string, string>;
      inputSha256: Record<string, string>;
      validation: { errors: string[]; acceptance: Record<string, boolean> };
    };

    expect(pack.schemaVersion).toBe(1);
    expect(pack.packId).toBe("central-grounds-circulation-evidence-v1");
    expect(validateCirculationEvidencePack(pack)).toEqual([]);
    expect(report.validationErrors).toEqual([]);
    expect(manifest.validation.errors).toEqual([]);
    expect(manifest.validation.acceptance).toEqual({
      roadWidthCoverageAtLeast95Percent: true,
      sidewalkCoverageAtLeast90Percent: true,
      allKerbNodesAccounted: true,
      sampleSpacingWithinTargets: true,
    });
    expect(Object.keys(manifest.inputSha256).sort()).toEqual([
      "ada-crosswalks.geojson",
      "ada-curb-ramps.geojson",
      "ada-sidewalk-lines.geojson",
      "osm-circulation.json",
      "road-areas.geojson",
      "sidewalk-areas.geojson",
      "walkway-areas.geojson",
    ]);
    expect(sha256(readFileSync(evidencePath))).toBe(manifest.artifactSha256["circulation-evidence.v1.json"]);
    expect(sha256(readFileSync(reportPath))).toBe(manifest.artifactSha256["validation-report.v1.json"]);
  });

  it("meets road, sidewalk, kerb, and sample-spacing coverage gates", () => {
    const coverage = computeCirculationCoverage(loadPack());
    expect(coverage.centralRoadLengthMeters).toBeGreaterThan(50_000);
    expect(coverage.centralRoadWidthCoverageFraction).toBeGreaterThanOrEqual(0.95);
    expect(coverage.centralSidewalkCoverageFraction).toBeGreaterThanOrEqual(0.9);
    expect(coverage.kerbNodeAccountedFraction).toBe(1);
    expect(coverage.spacing.maxRoadSampleSpacingMeters).toBeLessThanOrEqual(coverage.spacing.roadTargetMeters);
    expect(coverage.spacing.maxIntersectionSampleSpacingMeters).toBeLessThanOrEqual(coverage.spacing.intersectionTargetMeters);
  });

  it("carries measured polygon-backed width evidence on all priority circulation corridors", () => {
    const pack = loadPack();
    const priorities = [
      ["McCormick Road", 0.8],
      ["University Avenue", 0.9],
      ["Jefferson Park Avenue", 0.9],
      ["Hospital Drive", 0.9],
      ["Newcomb Road North", 0.9],
      ["Rotunda Drive", 0.95],
    ] as const;
    for (const [name, minimumMeasuredFraction] of priorities) {
      const roads = pack.roads.filter((road) => road.name === name);
      expect(roads.length, `${name} should be present`).toBeGreaterThan(0);
      const total = roads.reduce((sum, road) => sum + road.lengthMeters, 0);
      const measured = roads.reduce((sum, road) => sum + road.widthEvidenceSummary.measuredLengthMeters, 0);
      const covered = roads.reduce((sum, road) => sum + road.widthEvidenceSummary.measuredLengthMeters + road.widthEvidenceSummary.derivedLengthMeters, 0);
      expect(total).toBeGreaterThan(50);
      expect(measured / total, `${name} measured fraction`).toBeGreaterThanOrEqual(minimumMeasuredFraction);
      expect(covered / total, `${name} measured/derived fraction`).toBeGreaterThanOrEqual(0.95);
    }
  });

  it("uses stable OSM way/node keys and explicit confidence on dimensional samples", () => {
    const pack = loadPack();
    for (const road of pack.roads) {
      expect(road.osmWayKey).toMatch(/^w\d+$/);
      expect(road.samples.length).toBeGreaterThanOrEqual(2);
      for (const sample of road.samples) {
        expect(sample.sampleKey).toMatch(new RegExp(`^${road.osmWayKey}/c\\d{8}$`));
        expect(sample.nearestInputNodeKeys.length).toBeGreaterThan(0);
        for (const key of sample.nearestInputNodeKeys) expect(key).toMatch(/^n\d+$/);
        expect(["measured", "derived", "authored"]).toContain(sample.widthProvenance.confidence);
        expect(sample.widthProvenance.sourceRefs.length).toBeGreaterThan(0);
        for (const side of [sample.sidewalk.left, sample.sidewalk.right]) {
          expect(["present", "separate", "none", "unknown"]).toContain(side.presence);
          if (side.widthMeters !== undefined) expect(side.widthProvenance).toBeDefined();
        }
      }
    }
  });

  it("imports and accounts for every central OSM kerb node with crossing or rejection metadata", () => {
    const pack = loadPack();
    expect(pack.kerbNodes.length).toBeGreaterThan(250);
    expect(new Set(pack.kerbNodes.map((kerb) => kerb.osmNodeKey)).size).toBe(pack.kerbNodes.length);
    for (const kerb of pack.kerbNodes) {
      expect(kerb.osmNodeKey).toMatch(/^n\d+$/);
      expect(["classified", "rejected"]).toContain(kerb.disposition);
      if (kerb.disposition === "rejected") expect(kerb.rejectionReason).toBeTruthy();
      else expect(["on-crossing", "near-crossing", "midblock-or-intersection"]).toContain(kerb.classification);
      expect(kerb.provenance.confidence).toBe("measured");
    }
  });

  it("segments crossings and emits deterministic held-out checkpoint diagnostics", () => {
    const pack = loadPack();
    expect(pack.crossings.length).toBeGreaterThan(200);
    for (const crossing of pack.crossings) {
      expect(crossing.crossingWayKey).toMatch(/^w\d+$/);
      expect(crossing.endpointNodeKeys.length).toBeGreaterThanOrEqual(2);
      expect(crossing.endpointPositions.length).toBe(crossing.endpointNodeKeys.length);
      expect(crossing.segments.length).toBeGreaterThan(0);
      for (const segment of crossing.segments) expect(segment.segmentKey.startsWith(`${crossing.crossingWayKey}/`)).toBe(true);
    }

    expect(pack.checkpointEvaluations.map((evaluation) => evaluation.kind).sort()).toEqual(["carriageway", "curb", "sidewalk"]);
    for (const evaluation of pack.checkpointEvaluations) {
      expect(["pass", "fail", "insufficient-evidence"]).toContain(evaluation.status);
      expect(evaluation.candidateCount).toBeGreaterThan(0);
      expect(evaluation.heldOutCount).toBeGreaterThan(0);
      expect(evaluation.targetMaeMeters).toBeGreaterThan(0);
      if (evaluation.maeMeters !== undefined) expect(evaluation.maeMeters).toBeGreaterThanOrEqual(0);
    }
    expect(pack.checkpointEvaluations.find((evaluation) => evaluation.kind === "carriageway")?.targetMaeMeters).toBe(0.25);
    expect(pack.checkpointEvaluations.find((evaluation) => evaluation.kind === "sidewalk")?.targetMaeMeters).toBe(0.15);
    expect(pack.checkpointEvaluations.find((evaluation) => evaluation.kind === "curb")?.targetMaeMeters).toBe(0.2);
  });

  it("links every embedded source reference to registered upstream or derived sources", async () => {
    const pack = loadPack();
    const registry = await loadSourceRegistry();
    const ids = new Set(registry.entries.map((entry) => entry.id));
    expect(ids.has("CHARLOTTESVILLE_OPEN_DATA_TRANSPORTATION")).toBe(true);
    expect(ids.has("UVA_CIRCULATION_EVIDENCE_V1")).toBe(true);
    const refs = collectSourceRefs(pack);
    expect(refs.size).toBeGreaterThan(100);
    for (const ref of refs) {
      const sourceId = ref.split("#", 1)[0]!;
      expect(ids.has(sourceId), `${ref} has an unregistered source`).toBe(true);
      expect(sourceId).not.toBe("UVA_CIRCULATION_EVIDENCE_V1");
    }
    const derived = registry.entries.find((entry) => entry.id === "UVA_CIRCULATION_EVIDENCE_V1");
    expect(derived?.generatedArtifacts.map((artifact) => artifact.path)).toEqual(expect.arrayContaining([evidencePath, reportPath, manifestPath]));
  });
});
