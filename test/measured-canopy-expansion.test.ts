import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WorldSnapshot } from "../src/types/world";
import {
  buildMeasuredCanopyExpansionArtifact,
  CANOPY_EVIDENCE_SIZE_BUDGET_BYTES,
  MAX_UNMATCHED_INSERTION_CANDIDATES,
  selectMeasuredCanopyExpansion,
  type TreeCanopyMeasurementsArtifact,
} from "../scripts/lib/measured-canopy-expansion";

function sha256Hex(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function emptyWorld(): WorldSnapshot {
  return {
    schemaVersion: 2,
    generatedAt: "test-world",
    source: "openstreetmap",
    attribution: "test attribution",
    origin: { lat: 38.03564, lon: -78.50339, label: "rotunda" },
    bounds: { minX: -1000, minZ: -1000, maxX: 1000, maxZ: 1000 },
    names: [],
    buildings: [],
    lines: [],
    areas: [],
    points: [],
    landmarks: [
      {
        id: "rotunda",
        name: "Rotunda",
        position: [0, 0],
        radius: 20,
        category: "core",
        description: "test",
      },
      {
        id: "old-cabell-hall",
        name: "Old Cabell Hall",
        position: [0, 200],
        radius: 20,
        category: "core",
        description: "test",
      },
    ],
    stats: { buildingCount: 0, lineCount: 0, areaCount: 0, pointCount: 0, treeCount: 0 },
  };
}

function candidate(id: string, position: readonly [number, number], overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    positionUtm: { easting: 0, northing: 0 },
    positionLocal: position,
    heightMeters: 15,
    smoothedHeightMeters: 15,
    crownRadiusMeters: 5,
    crownAreaM2: 78.5,
    confidence: 100,
    confidenceClass: "high",
    flags: [],
    source: "unclassified-canopy-maximum",
    ...overrides,
  };
}

function runtimeSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return runtimeSourceFiles(path);
    return /\.[cm]?[jt]sx?$/.test(entry.name) ? [path] : [];
  });
}

function artifactWith(candidates: readonly Record<string, unknown>[]): Record<string, unknown> {
  return {
    artifactVersion: 1,
    sourceDataset: { dataset: "test" },
    inputWorld: {
      schemaVersion: 2,
      sha256: "input-world-hash",
      buildingCount: 0,
      osmTreeCount: 0,
      origin: { lat: 38.03564, lon: -78.50339, label: "rotunda" },
    },
    treeCanopyCandidates: candidates,
  };
}

describe("measured canopy expansion selection", () => {
  it("carries forward OSM matches and applies quality, duplicate, mask, and spacing gates", () => {
    const world = emptyWorld();
    world.points.push({ id: "tree-a", position: [0, 0], kind: "tree" });
    world.stats.treeCount = 1;
    world.stats.pointCount = 1;
    world.buildings.push({
      id: "building-a",
      footprint: [
        [15, -5],
        [25, -5],
        [25, 5],
        [15, 5],
      ],
      height: 10,
      kind: "academic",
      roof: "flat",
      material: "brick",
    });
    world.lines.push(
      { id: "road-a", points: [[40, -20], [40, 20]], kind: "road", width: 4 },
      { id: "path-a", points: [[60, -20], [60, 20]], kind: "path", width: 2 },
    );
    world.areas.push({
      id: "plaza-a",
      outline: [
        [75, -5],
        [85, -5],
        [85, 5],
        [75, 5],
      ],
      kind: "plaza",
    });

    const artifact = artifactWith([
      candidate("matched", [1, 1], { confidence: 90, flags: ["near-building-mask"], matchedOsm: { id: "tree-a", distanceMeters: 1.4 } }),
      candidate("accepted", [100, 100]),
      candidate("duplicate", [7.9, 0]),
      candidate("low-confidence", [120, 100], { confidence: 90, flags: ["close-neighboring-maximum"] }),
      candidate("flagged", [140, 100], { flags: ["irregular-crown"] }),
      candidate("building", [20, 0]),
      candidate("road", [42.5, 0]),
      candidate("path", [61.4, 0]),
      candidate("hardscape", [80, 0]),
      candidate("lawn", [0, 10]),
      candidate("spacing", [104, 100]),
      candidate("implausible", [160, 100], { heightMeters: 36 }),
      candidate("medium", [180, 100], { confidenceClass: "medium", confidence: 60 }),
    ]);

    const selection = selectMeasuredCanopyExpansion(artifact, world);
    expect(selection.summary.inputCandidateCount).toBe(13);
    expect(selection.summary.highConfidenceCandidateCount).toBe(12);
    expect(selection.summary.acceptedOsmMatchedCount).toBe(1);
    expect(selection.summary.acceptedUnmatchedInsertionCount).toBe(1);
    expect(selection.summary.rejectedUnmatchedHighConfidenceCount).toBe(10);
    expect(selection.summary.primaryRejectionReasonCounts).toMatchObject({
      "implausible-dimensions": 1,
      "confidence-below-100": 1,
      "extraction-caution-flags": 1,
      "osm-duplicate-risk": 1,
      "building-clear-zone": 1,
      "road-clear-zone": 1,
      "path-clear-zone": 1,
      "water-barrier-clear-zone": 0,
      "hardscape-area-clear-zone": 1,
      "lawn-clear-zone": 1,
      "accepted-candidate-spacing": 1,
      "cohort-size-cap": 0,
    });
    expect(selection.summary.hardscapeRejectionByKind.plaza).toBe(1);

    const matched = selection.measurements.find((measurement) => measurement.id === "matched");
    const accepted = selection.measurements.find((measurement) => measurement.id === "accepted");
    expect(matched?.integration).toBe("osm-matched");
    expect(matched?.osmTreeId).toBe("tree-a");
    expect(accepted?.integration).toBe("unmatched-insertion-candidate");
    expect(accepted?.osmTreeId).toBeNull();
    expect(selection.measurements).toHaveLength(2);
  });

  it("enforces the unmatched cohort cap deterministically", () => {
    const world = emptyWorld();
    const candidates = Array.from({ length: MAX_UNMATCHED_INSERTION_CANDIDATES + 1 }, (_, index) =>
      candidate(`c${String(index).padStart(3, "0")}`, [(index % 20) * 20, 200 + Math.floor(index / 20) * 20]),
    );
    const selection = selectMeasuredCanopyExpansion(artifactWith(candidates), world);
    expect(selection.summary.acceptedUnmatchedInsertionCount).toBe(MAX_UNMATCHED_INSERTION_CANDIDATES);
    expect(selection.summary.primaryRejectionReasonCounts["cohort-size-cap"]).toBe(1);
    expect(selection.measurements.map((measurement) => measurement.id)).toEqual([...selection.measurements.map((measurement) => measurement.id)].sort());
  });

  it("produces deterministic artifacts and explicit provenance warnings", () => {
    const world = emptyWorld();
    world.points.push({ id: "tree-a", position: [0, 0], kind: "tree" });
    const input = artifactWith([
      candidate("matched", [1, 1], { matchedOsm: { id: "tree-a", distanceMeters: 1 } }),
      candidate("accepted", [100, 100]),
    ]);
    const provenance = { sourceArtifactSha256: "artifact-hash", worldSha256: "different-world-hash" };
    const first = buildMeasuredCanopyExpansionArtifact(input, world, provenance);
    const second = buildMeasuredCanopyExpansionArtifact(input, world, provenance);
    expect(JSON.stringify(first.artifact)).toBe(JSON.stringify(second.artifact));
    expect(first.artifact.validation.status).toBe("pass-with-warnings");
    expect(first.artifact.validation.warnings.join("\n")).toContain("differs from current world hash");
    expect(first.artifact.renderingIntegration.status).toBe("not-integrated");
  });
});

describe("committed measured canopy expansion evidence", () => {
  const evidencePath = "data/evidence/tree-canopy-measurements.v1.json";
  const evidenceBytes = readFileSync(evidencePath);
  const artifact = JSON.parse(evidenceBytes.toString("utf8")) as TreeCanopyMeasurementsArtifact;
  const report = readFileSync("data/reports/measured-canopy-expansion-v1.md", "utf8");
  const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;

  it("has exact cohort counts, rejection accounting, provenance, and bounded size", () => {
    expect(artifact.artifactVersion).toBe(1);
    expect(artifact.generator).toBe("uva-measured-canopy-expansion/0.1.0");
    expect(artifact.summary.inputCandidateCount).toBe(9067);
    expect(artifact.summary.highConfidenceCandidateCount).toBe(1066);
    expect(artifact.summary.excludedNonHighConfidenceCandidateCount).toBe(8001);
    expect(artifact.summary.matchedHighConfidenceCandidateCount).toBe(126);
    expect(artifact.summary.unmatchedHighConfidenceCandidateCount).toBe(940);
    expect(artifact.summary.acceptedOsmMatchedCount).toBe(126);
    expect(artifact.summary.acceptedUnmatchedInsertionCount).toBe(219);
    expect(artifact.summary.acceptedMeasurementCount).toBe(345);
    expect(artifact.summary.rejectedUnmatchedHighConfidenceCount).toBe(721);
    expect(artifact.summary.rejectedHighConfidenceCandidateCount).toBe(721);
    expect(artifact.summary.missingWorldTreeMatchedHighCount).toBe(0);
    expect(artifact.summary.primaryRejectionReasonCounts).toEqual({
      "implausible-dimensions": 3,
      "confidence-below-100": 402,
      "extraction-caution-flags": 0,
      "osm-duplicate-risk": 22,
      "building-clear-zone": 161,
      "road-clear-zone": 64,
      "path-clear-zone": 33,
      "water-barrier-clear-zone": 4,
      "hardscape-area-clear-zone": 31,
      "lawn-clear-zone": 0,
      "accepted-candidate-spacing": 1,
      "cohort-size-cap": 0,
    });
    expect(artifact.summary.hardscapeRejectionByKind).toEqual({ plaza: 2, water: 0, parking: 16, sports: 8, construction: 5 });
    expect(statSync(evidencePath).size).toBe(153598);
    expect(statSync(evidencePath).size).toBeLessThanOrEqual(CANOPY_EVIDENCE_SIZE_BUDGET_BYTES);
    expect(artifact.inputs.measurementArtifact.sha256).toBe("9bf233ed6926d3d227703f2270930df9597cfe441bd2a47f94510d8e76f3b075");
    expect(artifact.inputs.world.sha256).toBe("fd0a40f4a31a11c07ef87ce57baaae02459e082cac5ce9fcff39b8e3b7929357");
    expect(artifact.validation.status).toBe("pass-with-warnings");
    expect(artifact.validation.warnings.join("\n")).toContain("schema v1");
  });

  it("contains unique, deterministic, high-quality records with exact OSM join semantics", () => {
    expect(artifact.measurements).toHaveLength(345);
    const ids = new Set(artifact.measurements.map((measurement) => measurement.id));
    expect(ids.size).toBe(artifact.measurements.length);
    const sorted = [...artifact.measurements].sort((a, b) => a.integration.localeCompare(b.integration) || a.id.localeCompare(b.id));
    expect(artifact.measurements.map((measurement) => `${measurement.integration}:${measurement.id}`)).toEqual(
      sorted.map((measurement) => `${measurement.integration}:${measurement.id}`),
    );

    const worldTreeIds = new Set(world.points.filter((point) => point.kind === "tree").map((point) => point.id));
    const matched = artifact.measurements.filter((measurement) => measurement.integration === "osm-matched");
    const unmatched = artifact.measurements.filter((measurement) => measurement.integration === "unmatched-insertion-candidate");
    expect(matched).toHaveLength(126);
    expect(unmatched).toHaveLength(219);
    for (const measurement of matched) {
      expect(measurement.osmTreeId).not.toBeNull();
      expect(worldTreeIds.has(measurement.osmTreeId!)).toBe(true);
      expect(measurement.matchDistanceMeters).not.toBeNull();
    }
    for (const measurement of unmatched) {
      expect(measurement.osmTreeId).toBeNull();
      expect(measurement.matchDistanceMeters).toBeNull();
      expect(measurement.confidence).toBe(100);
      expect(measurement.extractionFlags).toEqual([]);
      expect(measurement.heightMeters).toBeGreaterThanOrEqual(5);
      expect(measurement.heightMeters).toBeLessThanOrEqual(35);
      expect(measurement.crownRadiusMeters).toBeGreaterThanOrEqual(1.5);
      expect(measurement.crownRadiusMeters).toBeLessThanOrEqual(14);
      expect(measurement).not.toHaveProperty("species");
    }
  });

  it("keeps the report, artifact bytes, artifact hash, and renderer non-integration contract aligned", () => {
    const bytes = statSync(evidencePath).size;
    const hash = sha256Hex(evidenceBytes);
    expect(report).toContain(`**${bytes.toLocaleString("en-US")} bytes**`);
    expect(report).toContain(`\`${hash}\``);
    expect(report).toContain("raw canopy candidates | 9,067");
    expect(report).toContain("accepted unmatched insertion candidates | 219");
    expect(report).toContain("renderer cost impact is exactly zero");
    expect(report).toContain("Do **not** scatter this cohort wholesale");
    expect(artifact.renderingIntegration).toEqual({
      status: "not-integrated",
      runtimeConsumers: [],
      costImpact: "zero-runtime-impact",
      note: "This is an offline evidence contract. It does not add, delete, move, or restyle any tree in the renderer.",
    });
  });

  it("is not coupled to runtime expansion generation or the shipped world payload", () => {
    const generatedPilotModule = "src/game/world/measured-canopy-pilot.ts";
    const references = runtimeSourceFiles("src").filter((path) => {
      const source = readFileSync(path, "utf8");
      const referencesRawEvidence = source.includes("tree-canopy-measurements.v1") || source.includes("measured-canopy-expansion");
      return referencesRawEvidence && path.replace(/\\/g, "/") !== generatedPilotModule;
    });
    expect(references).toEqual([]);

    const pilotSource = readFileSync(generatedPilotModule, "utf8");
    expect(pilotSource).toContain('"sourceEvidenceArtifactId": "tree-canopy-measurements.v1"');
    expect(pilotSource).not.toContain('from "../../data/evidence');
    expect(pilotSource).not.toContain("readFileSync");
    expect(pilotSource).not.toContain("measured-canopy-expansion");
    expect(readFileSync("public/data/world.json", "utf8")).not.toContain("tree-canopy-measurements.v1");
  });
});
