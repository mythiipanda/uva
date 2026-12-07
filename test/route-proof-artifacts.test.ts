import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createRouteProofArtifactManifest,
  decideRouteProofFrameRetention,
  isRouteProofKeyFrame,
  ROUTE_PROOF_KEY_FRAME_INDEXES,
  sha256Hex,
  validateRouteProofArtifactManifest,
  type RouteProofFrameArtifact,
} from "../scripts/lib/route-proof-artifacts.mjs";
import { parseRouteProofArgs } from "../scripts/lib/route-proof-options.mjs";
import { createRouteSequenceDefinitions } from "../scripts/lib/route-sequence-proof";
import type { WorldSnapshot } from "../src/types/world";

const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;

function frameArtifact(overrides: Partial<RouteProofFrameArtifact> = {}): RouteProofFrameArtifact {
  return {
    captureId: "proof-hidden",
    sequenceId: "control-south-walk",
    frameIndex: 0,
    orderedFrameNumber: 1,
    keyFrame: true,
    failure: false,
    failureReasons: [],
    retentionClass: "canonical-key",
    canonicalPath: "frames/proof-hidden/control-south-walk/01-frame.png",
    rawPath: null,
    omissionReason: null,
    sha256: sha256Hex(Buffer.from("frame")),
    bytes: 100,
    width: 1280,
    height: 800,
    ...overrides,
  };
}

describe("route proof artifact retention", () => {
  it("registers the design's deterministic zero-based key-frame indexes", () => {
    expect(ROUTE_PROOF_KEY_FRAME_INDEXES).toEqual({
      "proof-hidden/lawn-to-south-lawn-nau": [0, 2, 6, 11],
      "proof-hidden/central-to-corner-threshold": [0, 6, 14, 19],
      "proof-hidden/control-south-walk": [0, 3],
      "proof-hidden/central-to-mccormick-residential-edge-v1": [0, 6, 17, 22, 26, 29, 32],
      "proof-hidden/mccormick-residential-court-loop-v1": [0, 3, 8, 11, 14, 19],
      "proof-hidden/central-to-scott-stadium-v1": [0, 5, 20, 31, 35, 40],
      "proof-hidden/central-to-jpj-arena-v1": [0, 5, 13, 26, 38, 57, 63],
      "proof-hidden/central-to-observatory-hill-v1": [0, 5, 20, 50, 88, 100],
      "normal-control/control-south-walk": [0, 3],
    });
    expect(isRouteProofKeyFrame("proof-hidden", "central-to-corner-threshold", 14)).toBe(true);
    expect(isRouteProofKeyFrame("proof-hidden", "central-to-corner-threshold", 13)).toBe(false);
  });

  it("keeps key indexes valid endpoint-inclusive route positions", () => {
    const definitions = createRouteSequenceDefinitions(world);
    for (const definition of definitions) {
      const hiddenKey = `proof-hidden/${definition.id}`;
      const indexes = ROUTE_PROOF_KEY_FRAME_INDEXES[hiddenKey] ?? [];
      expect(indexes.length, hiddenKey).toBeGreaterThanOrEqual(2);
      expect(indexes[0]).toBe(0);
      expect(indexes.at(-1)).toBe(definition.positions.length - 1);
      for (const index of indexes) {
        expect(index, `${hiddenKey}/${index}`).toBeGreaterThanOrEqual(0);
        expect(index, `${hiddenKey}/${index}`).toBeLessThan(definition.positions.length);
      }
    }
    expect(ROUTE_PROOF_KEY_FRAME_INDEXES["normal-control/control-south-walk"]).toEqual([0, 3]);
  });

  it("retains canonical key and failure frames while omitting measured passing non-key frames", () => {
    expect(decideRouteProofFrameRetention({ captureId: "proof-hidden", sequenceId: "control-south-walk", frameIndex: 0, failed: false })).toMatchObject({
      canonical: true,
      retentionClass: "canonical-key",
      omissionReason: null,
    });
    expect(decideRouteProofFrameRetention({ captureId: "proof-hidden", sequenceId: "control-south-walk", frameIndex: 1, failed: true })).toMatchObject({
      canonical: true,
      retentionClass: "canonical-failure",
    });
    expect(decideRouteProofFrameRetention({ captureId: "proof-hidden", sequenceId: "control-south-walk", frameIndex: 1, failed: false })).toMatchObject({
      canonical: false,
      raw: false,
      retentionClass: "omitted-passing-non-key",
    });
    expect(decideRouteProofFrameRetention({ captureId: "proof-hidden", sequenceId: "control-south-walk", frameIndex: 1, failed: false, rawOutDir: "raw" })).toMatchObject({
      canonical: false,
      raw: true,
      retentionClass: "raw-only",
    });
    expect(decideRouteProofFrameRetention({ captureId: "proof-hidden", sequenceId: "control-south-walk", frameIndex: 1, failed: false, artifactRetention: "all" })).toMatchObject({
      canonical: true,
      retentionClass: "canonical-all",
    });
  });

  it("validates hashes, dimensions, retention classes, paths, and failure-frame canonical retention", () => {
    const valid = createRouteProofArtifactManifest({
      generatedAt: "2026-12-06T00:00:00Z",
      artifactRetention: "canonical",
      rawOutDir: null,
      frames: [frameArtifact()],
      derivatives: [],
    });
    expect(validateRouteProofArtifactManifest(valid)).toEqual([]);
    expect(validateRouteProofArtifactManifest({ ...valid, frames: [frameArtifact({ sha256: "bad" })] }).join("\n")).toContain("sha256");
    expect(validateRouteProofArtifactManifest({
      ...valid,
      frames: [frameArtifact({ failure: true, canonicalPath: null, omissionReason: null, rawPath: null })],
    }).join("\n")).toContain("failure frame");
    expect(validateRouteProofArtifactManifest({
      ...valid,
      frames: [frameArtifact({ canonicalPath: null, omissionReason: null, rawPath: null })],
    }).join("\n")).toContain("omission reason");
  });

  it("parses legacy positional proof invocation and focused diagnostic options", () => {
    const legacy = parseRouteProofArgs(["http://localhost:4444", ".artifacts/proof"], "C:/repo");
    expect(legacy).toMatchObject({
      mode: "integration",
      gpuBackend: "d3d11",
      frames: "all",
      artifactRetention: "canonical",
      url: "http://localhost:4444",
    });
    const focused = parseRouteProofArgs([
      "--mode=focused",
      "--gpu-backend=d3d11",
      "--sequences=central-to-mccormick-residential-edge-v1",
      "--frames=key",
      "--with-control",
      "http://localhost:4444",
      ".artifacts/proof-focused",
    ], "C:/repo");
    expect(focused).toMatchObject({
      mode: "focused",
      frames: "key",
      withControl: true,
      sequences: ["central-to-mccormick-residential-edge-v1"],
    });
    expect(() => parseRouteProofArgs(["--parallelism=2", "http://localhost:4444", "out"], "C:/repo")).toThrow(/parallelism greater than 1/);
  });
});
