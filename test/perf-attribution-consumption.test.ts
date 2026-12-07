import { describe, expect, it } from "vitest";
import {
  classifyDropoutEvidenceDecision,
  classifyProductionAttributionEvidence,
  joinProductionAttributionSamples,
  productionEvidenceForDropout,
  PRODUCTION_COUNTER_IDS,
} from "../scripts/lib/perf-attribution-consumption.mjs";
import { buildBatchPlan, buildPhaseCMatrix, validateBatchMatrix, validateExactCleanCommit } from "../scripts/perf-attribution-batch.mjs";

function counters(overrides: Record<string, number> = {}) {
  return { ...Object.fromEntries(PRODUCTION_COUNTER_IDS.map((counter) => [counter, 0])), ...overrides };
}

function sample(rafTimestampMs: number, overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    frameIndex: Math.round(rafTimestampMs),
    rafTimestampMs,
    startedAtMs: rafTimestampMs + 0.2,
    endedAtMs: rafTimestampMs + 8,
    durationMs: 7.8,
    phases: {},
    counters: counters(),
    shadowRenderIncluded: false,
    ...overrides,
  };
}

describe("production attribution ring joining", () => {
  it("joins exact and near-exact samples to harness rAF interval starts on the same clock", () => {
    const result = joinProductionAttributionSamples([100, 116.7, 133.4], [
      sample(100),
      sample(116.75),
      sample(133.4),
    ]);
    expect(result.frames).toHaveLength(2);
    expect(result.frames[0]).toMatchObject({ join: "exact", productionFrameIndex: 100, deltaMs: 0 });
    expect(result.frames[1]).toMatchObject({ join: "near-exact", productionFrameIndex: 117 });
    expect(result.frames[1]?.deltaMs).toBeCloseTo(0.05, 5);
    expect(result.health).toMatchObject({ status: "exact-or-near-exact", exactCount: 1, nearExactCount: 1, unmatchedHarnessFrames: 0 });
    expect(result.health.unmatchedProductionSamples).toEqual([]);
  });

  it("marks malformed, missing, and orphan ring evidence explicitly incomplete", () => {
    const result = joinProductionAttributionSamples([100, 116.7, 133.4], [
      sample(100),
      { malformed: true },
      sample(105),
    ]);
    expect(result.health.status).toBe("incomplete");
    expect(result.health.unmatchedHarnessFrames).toBe(1);
    expect(result.health.malformedSamples).toHaveLength(1);
    expect(result.health.unmatchedProductionSamples).toHaveLength(1);
  });
});

describe("production phase/counter dropout evidence", () => {
  it("uses counter-correlated collision evidence before broader fixed-substep evidence", () => {
    const decision = classifyProductionAttributionEvidence(sample(100, {
      phases: {
        "player-update": 20,
        "movement-fixed-substeps": 19,
        "collision-query": 18,
      },
      counters: counters({ fixedSubsteps: 4, collisionRaycastDownCalls: 2, collisionCandidateIterations: 40 }),
    }), 20, "exact");
    expect(decision).toMatchObject({ category: "app-collision-query", confidence: "high", phase: "collision-query" });
    expect(decision?.reason).toContain("inclusive");
  });

  it("uses shadow counters without fabricating the explicitly unavailable shadow-map-render phase", () => {
    const decision = classifyProductionAttributionEvidence(sample(100, {
      phases: { "webgl-render": 19 },
      counters: counters({ shadowMapRefreshApplied: 1, shadowRefreshConsumes: 1 }),
      shadowRenderIncluded: true,
    }), 20, "exact");
    expect(decision?.category).toBe("app-webgl-render-shadow-included");
    expect(decision?.phase).toBe("webgl-render");
    expect(decision?.reason).toContain("not fabricated");
  });

  it("preserves automation precedence, then production, LoAF, resource, and never emits host noise", () => {
    const productionClassification = { category: "app-collision-query", confidence: "high", reason: "direct" };
    const base = {
      automationOverlapCount: 0,
      productionClassification,
      productionAvailable: true,
      productionJoinKind: "exact",
      scriptExcessMs: 20,
      excessMs: 20,
      longAnimationFrameCount: 1,
      resourceCount: 2,
      resourceMethods: ["compileShader"],
      heapDropBytes: 2 * 1024 * 1024,
      traceGcEventCount: 1,
      longTaskCount: 1,
      traceEnabled: true,
      traceUnavailable: false,
    };
    expect(classifyDropoutEvidenceDecision({ ...base, automationOverlapCount: 1 }).category).toBe("automation-interference");
    expect(classifyDropoutEvidenceDecision(base).category).toBe("app-collision-query");
    expect(classifyDropoutEvidenceDecision({ ...base, productionClassification: null }).category).toBe("app-main-thread");
    expect(classifyDropoutEvidenceDecision({ ...base, productionClassification: null, scriptExcessMs: 0 }).category).toBe("resource-upload-or-compile");
    expect(classifyDropoutEvidenceDecision({ ...base, productionClassification: null, scriptExcessMs: 0, resourceCount: 0 }).category).toBe("gc-main-thread");
    const unexplained = classifyDropoutEvidenceDecision({ ...base, productionClassification: null, scriptExcessMs: 0, resourceCount: 0, heapDropBytes: 0, traceGcEventCount: 0 });
    expect(unexplained.category).toBe("unexplained");
    for (const decision of [classifyDropoutEvidenceDecision(base), unexplained]) {
      expect(decision.category).not.toBe("host-noise");
      expect(decision.reasons.join(" ")).not.toContain("host noise");
    }
  });

  it("represents the disabled default as explicit uncontaminated evidence", () => {
    const disabled = productionEvidenceForDropout({ enabled: false, joinedFrames: [] }, 0);
    expect(disabled.available).toBe(false);
    expect(disabled.reason).toBe("production attribution is disabled for strict frequency evidence");
    expect(disabled.sample).toBeNull();
  });
});

describe("serialized attribution batch plan", () => {
  it("defines the exact deterministic 18-run Phase C matrix without executing it by default", () => {
    const sha = "da43604599288c286f2f187ee0c1d20e890ca564";
    const matrix = buildPhaseCMatrix(sha);
    expect(matrix.entries).toHaveLength(18);
    expect(validateBatchMatrix(matrix, sha)).toEqual([]);
    expect(matrix.entries.map((entry) => entry.id)).toEqual([
      "high-prod-off-trace-off",
      "high-prod-off-trace-attrib-light",
      "high-prod-off-trace-attrib-deep",
      "high-prod-ring-trace-off",
      "high-prod-ring-trace-attrib-light",
      "high-prod-ring-trace-attrib-deep",
      "high-prod-timing-trace-off",
      "high-prod-timing-trace-attrib-light",
      "high-prod-timing-trace-attrib-deep",
      "auto-prod-off-trace-off",
      "auto-prod-off-trace-attrib-light",
      "auto-prod-off-trace-attrib-deep",
      "auto-prod-ring-trace-off",
      "auto-prod-ring-trace-attrib-light",
      "auto-prod-ring-trace-attrib-deep",
      "auto-prod-timing-trace-off",
      "auto-prod-timing-trace-attrib-light",
      "auto-prod-timing-trace-attrib-deep",
    ]);
    const plan = buildBatchPlan({ matrix, outDir: "/tmp/uva-attribution-batch", port: 4173, execute: false });
    expect(plan.execute).toBe(false);
    expect(plan.serialized).toBe(true);
    expect(plan.parallelBrowsers).toBe(false);
    expect(plan.entries[0]?.harnessArguments.join(" ")).toContain("--production-attribution=off");
    expect(plan.entries[0]?.harnessArguments.join(" ")).toContain("--gpu-backend=default");
    const gpuMatrix = buildPhaseCMatrix(sha, "nvidia-vulkan");
    expect(validateBatchMatrix(gpuMatrix, sha)).toEqual([]);
    const gpuPlan = buildBatchPlan({ matrix: gpuMatrix, outDir: "/tmp/uva-attribution-batch", port: 4173, execute: false });
    expect(gpuPlan.entries[0]?.harnessArguments.join(" ")).toContain("--gpu-backend=nvidia-vulkan");
    expect(plan.entries[3]?.harnessArguments.join(" ")).toContain("--production-attribution=ring");
    expect(plan.entries[1]?.harnessArguments.join(" ")).toContain("--skip-build");
    expect(plan.entries[0]?.harnessArguments.join(" ")).not.toContain("--skip-build");
  });

  it("rejects matrix entries whose input commit differs from the exact requested commit", () => {
    const matrix = buildPhaseCMatrix("da43604599288c286f2f187ee0c1d20e890ca564");
    expect(validateBatchMatrix(matrix, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa").some((problem) => problem.includes("expectedSha"))).toBe(true);
    expect(() => validateExactCleanCommit("not-a-sha")).toThrow("40 lowercase hex");
  });
});
