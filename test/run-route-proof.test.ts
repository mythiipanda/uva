import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseRunRouteProofArgs, provenanceGate } from "../scripts/run-route-proof.mjs";

describe("managed route proof wrapper", () => {
  it("parses managed integration and release commands with strict output paths", () => {
    const integration = parseRunRouteProofArgs([
      "--mode=integration",
      "--gpu-backend=d3d11",
      "--artifact-retention=canonical",
      "--out-dir=.artifacts/verify-uva/route-proof-integration",
    ], "C:/repo");
    expect(integration).toMatchObject({
      mode: "integration",
      gpuBackend: "d3d11",
      artifactRetention: "canonical",
      port: 4444,
      allowNonReleaseProvenance: false,
    });
    expect(integration.outDir).toBe(path.resolve("C:/repo", ".artifacts/verify-uva/route-proof-integration"));

    const release = parseRunRouteProofArgs([
      "--mode=release",
      "--artifact-retention=canonical-plus-review",
      "--raw-out-dir=.artifacts/raw",
      "--out-dir=.artifacts/release",
      "--port=4555",
    ], "C:/repo");
    expect(release.rawOutDir).toBe(path.resolve("C:/repo", ".artifacts/raw"));
    expect(release.port).toBe(4555);
  });

  it("requires out-dir and rejects unknown or positional arguments", () => {
    expect(() => parseRunRouteProofArgs([], "C:/repo")).toThrow(/--out-dir is required/);
    expect(() => parseRunRouteProofArgs(["unexpected"], "C:/repo")).toThrow(/unexpected positional/);
    expect(() => parseRunRouteProofArgs(["--out-dir=x", "--parallelism=2"], "C:/repo")).toThrow(/unknown option/);
  });

  it("accepts exact clean commits as release-relevant provenance", () => {
    expect(provenanceGate(
      { expectedSha: null, allowNonReleaseProvenance: false },
      { branch: "feature/uva-simulator", sha: "3a6d607abcdef", dirty: false },
    )).toEqual({ allowed: true, evidenceLabel: "exact-clean-commit", problems: [] });
    expect(provenanceGate(
      { expectedSha: "3a6d607", allowNonReleaseProvenance: false },
      { branch: "feature/uva-simulator", sha: "3a6d607abcdef", dirty: false },
    ).allowed).toBe(true);
  });

  it("rejects dirty or wrong-SHA evidence unless explicitly labeled non-release", () => {
    const dirty = { branch: "feature/uva-simulator", sha: "3a6d607abcdef", dirty: true };
    expect(provenanceGate({ expectedSha: null, allowNonReleaseProvenance: false }, dirty)).toMatchObject({
      allowed: false,
      evidenceLabel: "rejected-non-release-provenance",
    });
    expect(provenanceGate({ expectedSha: null, allowNonReleaseProvenance: true }, dirty)).toMatchObject({
      allowed: true,
      evidenceLabel: "explicit-non-release-provenance-diagnostic",
    });
    expect(provenanceGate(
      { expectedSha: "fffffff", allowNonReleaseProvenance: false },
      { branch: "feature/uva-simulator", sha: "3a6d607abcdef", dirty: false },
    ).problems.join("\n")).toContain("does not match");
  });
});
