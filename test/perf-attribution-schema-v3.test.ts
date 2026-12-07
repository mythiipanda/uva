import { describe, expect, it } from "vitest";
import { browserProbeArguments, parseMeasurement, validateMeasurement } from "../scripts/perf-harness";
import { PRODUCTION_COUNTER_IDS, PRODUCTION_PHASE_IDS } from "../scripts/lib/perf-attribution-consumption.mjs";

const timing = { startedAtWallMs: 0, endedAtWallMs: 1000, startedAtMs: 0, endedAtMs: 1000, durationMs: 1000 };
const network = { requestCount: 0, finishedCount: 0, failedCount: 0, totalEncodedBytes: 0 };
const consoleSummary = { errorCount: 0, warningCount: 0, consoleErrorCount: 0, pageErrorCount: 0, errors: [], consoleErrors: [], pageErrors: [], warnings: [] };
const memorySummary = { usedJSHeapSizeBytes: 1024, totalJSHeapSizeBytes: 2048, jsHeapSizeLimitBytes: null, source: "performance.memory" };
const memoryWindow = { before: memorySummary, after: memorySummary, growthBytes: 0 };
const qualityStatus = {
  available: true,
  reason: null,
  status: { preference: "high", activeLevel: "high", deviceCeiling: "high", resolutionScale: 1, averageFrameMs: 16, reason: "test" },
};
const render = {
  available: true,
  source: "test",
  reason: null,
  drawCalls: 10,
  triangles: 1000,
  geometries: 2,
  textures: 2,
  programs: 1,
  textureBytes: 1024,
  shadowBytes: 1024,
  memoryEstimate: { textureBytes: 1024, shadowBytes: 1024, totalBytes: 2048, source: "test", auxiliaryTextureCount: 0, bytesPerAuxiliaryTexture: null },
};
const viewpoint = { position: { x: 0, y: 2, z: 0 }, target: { x: 0, y: 2, z: -1 }, yaw: 0, pitch: 0 };
const camera = { applied: true, method: "test", reason: null };

const productionCounterSemantics = Object.fromEntries(PRODUCTION_COUNTER_IDS.map((counter) => [counter, `${counter} test semantics`]));
const productionUnavailablePhases = {
  "scene-render-enqueue": "explicitly unavailable in the production contract",
  "shadow-map-render": "explicitly unavailable in the production contract",
  "terrain-height-sampling": "explicitly unavailable in the production contract",
};

function productionActivation(requested = "off") {
  return {
    requested,
    enabledByHarness: requested !== "off",
    defaultOff: true,
    strictFrequencyContamination: requested === "off" ? "none-production-attribution-not-activated" : "explicit-attribution-run-not-release-frequency-evidence",
    queryParam: requested === "off" ? null : `uvaPerfAttrib=${requested}`,
    capacityQueryParam: requested === "off" ? null : "uvaPerfAttribCapacity=2400",
    userTimingQueryParam: requested === "timing" ? "uvaPerfAttribTiming=1" : null,
    aliasesAcceptedByProduction: ["uva-perf-attrib", "uva-perf-attrib-capacity", "uva-perf-attrib-timing"],
  };
}

function productionState(enabled = false) {
  return {
    schemaVersion: 1,
    kind: "uva-production-perf-attribution",
    enabled,
    userTiming: false,
    capacity: 2400,
    ringSamples: 0,
    totalFramesRecorded: 0,
    overflowDroppedSamples: 0,
  };
}

function productionFrameEvidence(sampleCount: number, requested = "off"): Record<string, unknown> {
  const enabled = requested !== "off";
  return {
    available: true,
    enabled,
    schemaVersion: 1,
    kind: "uva-production-perf-attribution",
    activation: productionActivation(requested),
    state: productionState(enabled),
    capture: {
      sourceOfTruth: "production attribution ring",
      userTiming: "disabled-or-unavailable",
      discardedSamplesAtWindowStart: 0,
      samples: 0,
      ringSamplesBeforeDrain: 0,
      ringSamplesAfterDrain: 0,
      capacity: 2400,
      totalFramesRecordedDelta: 0,
      overflowDroppedSamplesDelta: 0,
      errors: [],
    },
    samples: [],
    joinedFrames: Array.from({ length: sampleCount }, (_, frameIndex) => ({
      frameIndex,
      rafTimestampMs: frameIndex * 16,
      endTimestampMs: (frameIndex + 1) * 16,
      productionFrameIndex: null,
      productionSourceIndex: null,
      join: "unmatched",
      deltaMs: null,
      sample: null,
    })),
    joinHealth: {
      status: enabled ? "incomplete" : "disabled",
      alignment: "production-sample-rafTimestampMs-to-harness-raf-interval-start-timestamp",
      clock: "shared browser performance.now() origin; wall-clock is not used",
      toleranceMs: 0.1,
      harnessFrameCount: sampleCount,
      productionSampleCount: 0,
      relevantProductionSampleCount: 0,
      exactCount: 0,
      nearExactCount: 0,
      unmatchedHarnessFrames: enabled ? sampleCount : 0,
      unmatchedProductionSamples: [],
      malformedSamples: [],
      maxAbsDeltaMs: null,
    },
    phaseIds: [...PRODUCTION_PHASE_IDS],
    counterIds: [...PRODUCTION_COUNTER_IDS],
    counterSemantics: { ...productionCounterSemantics },
    unavailablePhases: { ...productionUnavailablePhases },
    reason: enabled ? null : "production attribution is disabled for strict frequency evidence",
  };
}

function enabledProductionFrameEvidence(sampleCount: number) {
  const evidence = productionFrameEvidence(sampleCount, "ring");
  const samples = Array.from({ length: sampleCount }, (_, index) => ({
    schemaVersion: 1,
    frameIndex: index + 1,
    rafTimestampMs: index * 16,
    startedAtMs: index * 16 + 0.2,
    endedAtMs: index * 16 + 2,
    durationMs: 1.8,
    phases: { "input-read": 0.1, "webgl-render": 1 },
    counters: Object.fromEntries(PRODUCTION_COUNTER_IDS.map((counter) => [counter, 0])),
    shadowRenderIncluded: false,
  }));
  evidence.available = true;
  evidence.enabled = true;
  evidence.state = { ...productionState(true), ringSamples: sampleCount, totalFramesRecorded: sampleCount };
  evidence.capture = { ...(evidence.capture as Record<string, unknown>), samples: sampleCount, ringSamplesBeforeDrain: sampleCount, totalFramesRecordedDelta: sampleCount };
  evidence.samples = samples;
  evidence.joinedFrames = samples.map((sample, frameIndex) => ({
    frameIndex,
    rafTimestampMs: sample.rafTimestampMs,
    endTimestampMs: sample.rafTimestampMs + 16,
    productionFrameIndex: sample.frameIndex,
    productionSourceIndex: frameIndex,
    join: "exact",
    deltaMs: 0,
    sample,
  }));
  evidence.joinHealth = { ...(evidence.joinHealth as Record<string, unknown>), status: "exact", exactCount: sampleCount, unmatchedHarnessFrames: 0 };
  return evidence;
}

function productionRunEvidence() {
  return {
    activation: productionActivation("off"),
    baseTargetUrl: "http://127.0.0.1:4173/",
    effectiveTargetUrl: "http://127.0.0.1:4173/",
    contract: { kind: "uva-production-perf-attribution", schemaVersion: 1, sourceOfTruth: "ring", userTimingRole: "supporting evidence only" },
    available: true,
    enabled: false,
    userTiming: false,
    state: productionState(false),
    ring: { capacity: 2400, capturedSamples: 0, totalFramesRecordedDelta: 0, overflowDroppedSamplesDelta: 0 },
    phaseIds: [...PRODUCTION_PHASE_IDS],
    counterIds: [...PRODUCTION_COUNTER_IDS],
    counterSemantics: { ...productionCounterSemantics },
    unavailablePhases: { ...productionUnavailablePhases },
    windows: [],
  };
}

function frame(sampleCount: number) {
  const rawSamples = Array.from({ length: sampleCount }, () => 16);
  const workloadSeries = Array.from({ length: sampleCount }, () => 10);
  return {
    samples: sampleCount,
    medianFps: 60,
    p50FrameMs: 16,
    medianFrameMs: 16,
    p90FrameMs: 16.5,
    p95FrameMs: 16.7,
    p99FrameMs: 17,
    meanFrameMs: 16,
    minFrameMs: 15,
    maxFrameMs: 17,
    framesOver33ms: 0,
    framesOver50ms: 0,
    elapsedMs: sampleCount * 16,
    unsupported: false,
    rawSamples,
    renderWorkload: {
      alignment: "test",
      startTimestampMs: Array.from({ length: sampleCount }, () => 0),
      endTimestampMs: Array.from({ length: sampleCount }, () => 16),
      drawCalls: workloadSeries,
      triangles: workloadSeries,
      resource: Array.from({ length: sampleCount }, () => null),
      missingCount: 0,
    },
    frameAttribution: {
      phases: [],
      production: productionFrameEvidence(sampleCount),
      webglResource: Array.from({ length: sampleCount }, () => null),
      memory: { alignment: "test", samples: [], missingCount: 0, source: "performance.memory" },
      fixedSubsteps: [],
      collisionQueries: [],
      unavailableReasons: { phases: "phase instrumentation unavailable in Phase A" },
    },
  };
}

function longTasks() {
  return {
    count: 1,
    totalMs: 50,
    maxMs: 50,
    tasks: [{ name: "self", entryType: "longtask", startTimeMs: 10, durationMs: 50, attribution: [{ name: "script", availableFields: ["name"] }], availableFields: ["attribution"] }],
    observerError: null,
  };
}

function movement() {
  return {
    id: "traversal-corner-streetwall",
    label: "Corner traversal",
    kind: "kinematic-traversal",
    method: "teleport-interpolated-polyline",
    keysOrPath: { type: "polyline", waypoints: [{ x: 0, z: 0 }] },
    evidenceLabel: "kinematic-render-cost-not-collision-or-asset-streaming-proof",
    viewpoint,
    camera,
    input: null,
    traversal: { method: "teleport-interpolated-polyline", updateCadenceMs: 50, commandedDistanceMeters: 100, teleportCount: 10, failedTeleportCount: 0, error: null },
    traversalPrewarm: { method: "teleport-interpolated-polyline", updateCadenceMs: 50, commandedDistanceMeters: 100, teleportCount: 10, failedTeleportCount: 0, error: null, enabled: true, status: "executed", settleMs: 1000, measured: false, resetApplied: true, resetMethod: "teleport", resetReason: null },
    movementMs: 15000,
    postWarmup: true,
    frame: frame(180),
    displacementMeters: 100,
    displacement3DMeters: 100,
    pathLengthMeters: 100,
    pathCompletionRatio: 1,
    player: { before: null, after: null },
    memory: memoryWindow,
    quality: { before: qualityStatus, after: qualityStatus, series: [], transitions: [], adaptationObserved: false, finalFiveSecondTransitionCount: 0 },
    shadowLattice: { available: false, reason: "unavailable", before: { available: false, reason: "unavailable", info: null }, after: { available: false, reason: "unavailable", info: null }, qualityTransitionCount: 0 },
    longTaskCount: 1,
    longTasks: longTasks(),
    longAnimationFrames: [{ name: "long-animation-frame", startTimeMs: 10, durationMs: 50, blockingDurationMs: 30, scripts: [], availableFields: ["blockingDuration"] }],
    eventTiming: [],
    measureEntries: [],
    paintEntries: [],
    automation: { entries: [], clockMapping: "test" },
    trace: { enabled: false, profile: "off", categories: [], artifactPath: null, clockSync: { before: null, after: null, fit: null }, health: {} },
    dropouts: [] as unknown[],
    network,
    console: consoleSummary,
    render,
    timing,
  };
}

function rawSchemaV3Probe() {
  const movements = [movement()];
  return {
    schemaVersion: 3,
    status: "ok",
    browser: {
      name: "chromium",
      version: "test",
      headless: true,
      launch: { headless: true, gpuBackend: "d3d11", args: [], ignoreDefaultArgs: [] },
      webgl: { available: true, vendor: "test", renderer: "test", version: "test", backend: "d3d11", softwareRenderer: false, error: null },
    },
    host: {
      os: { platform: "win32", release: "test", arch: "x64", version: "test" },
      cpu: { model: "test", logicalProcessors: 8 },
      memory: { totalBytes: 1024 },
      machineLabel: null,
    },
    viewport: { width: 1280, height: 720, deviceScaleFactor: 1 },
    quality: { requested: "high", seededBeforeBoot: true, storageKey: "test", initial: qualityStatus, final: qualityStatus },
    startup: { startupMs: 100, samplesMs: [100], measurementCount: 1, canvasReadyMs: null, automationWallMs: 100, navigationMs: null, responseEndMs: null, domInteractiveMs: null, domContentLoadedMs: null, loadEventMs: null, firstPaintMs: null, firstContentfulPaintMs: null },
    frame: { samples: 180, medianFps: 60, p50FrameMs: 16, medianFrameMs: 16, p90FrameMs: 16.5, p95FrameMs: 16.7, p99FrameMs: 17, meanFrameMs: 16, minFrameMs: 15, maxFrameMs: 17, framesOver33ms: 0, framesOver50ms: 0 },
    longTasks: longTasks(),
    memory: memorySummary,
    network,
    console: consoleSummary,
    hooks: { perfHookAvailable: true, cameraControlAvailable: true, rendererInfoAvailable: true },
    render,
    world: { available: true, source: "test", reason: null, parseMs: 1, loadMs: 1, bytes: 1 },
    metrics: {
      attribution: {
        instrumentationVersion: "schema-v3-phase-a-observer-cdp-v1",
        observerHealth: {
          performanceObserverAvailable: true,
          supportedEntryTypes: ["longtask", "long-animation-frame", "event"],
          longtask: { available: true, observing: true, error: null, droppedEntries: 0 },
          longAnimationFrame: { available: true, observing: true, error: null, droppedEntries: 0 },
          event: { available: true, observing: true, error: null, droppedEntries: 0 },
          serializationErrors: [],
        },
        phaseAlignment: { status: "harness-owned-partial" },
        trace: { enabled: false, profile: "off", categories: [], artifactPaths: [], runs: [], clockSync: { status: "not-required-trace-off" } },
        automationTimeline: { entryCount: 0, cdpSendWrapped: true, pageEvaluateWrapped: true, inputWrapped: true },
        productionAttribution: productionRunEvidence(),
        hostMonitor: { available: false, reason: "host monitoring unavailable in Phase A" },
      },
    },
    probes: [],
    probeCount: 0,
    movements,
    movementCount: movements.length,
    phases: [],
    environment: { enterGrounds: { buttonFound: true, clicked: true, method: "test", menuDismissed: true, error: null } },
  };
}

describe("schema-v3 dropout attribution harness parsing", () => {
  it("preserves traversalPrewarm and attribution evidence instead of dropping unknown schema-v3 fields", () => {
    const parsed = parseMeasurement(rawSchemaV3Probe());
    expect(parsed.schemaVersion).toBe(3);
    expect(parsed.movements[0]?.traversalPrewarm).toMatchObject({ measured: false, resetApplied: true, commandedDistanceMeters: 100 });
    expect(parsed.movements[0]?.longAnimationFrames).toHaveLength(1);
    expect(parsed.movements[0]?.longTasks.tasks[0]).toMatchObject({ attribution: [{ name: "script" }] });
    expect(parsed.movements[0]?.frame.renderWorkload?.resource).toHaveLength(180);
    expect(parsed.movements[0]?.frame.frameAttribution?.memory).toMatchObject({ source: "performance.memory" });
    expect(parsed.metrics?.attribution.instrumentationVersion).toBe("schema-v3-phase-a-observer-cdp-v1");
    expect(parsed.metrics?.attribution.productionAttribution).toMatchObject({ enabled: false, ring: { capacity: 2400 } });
  });

  it("schema-v3 validation reports route-completeness issues without attribution-health false positives", () => {
    const parsed = parseMeasurement(rawSchemaV3Probe());
    const problems = validateMeasurement(parsed);
    expect(problems.some((problem) => problem.includes("schema-v3"))).toBe(false);
    expect(problems.some((problem) => problem.includes("traversalPrewarm"))).toBe(false);
    expect(problems.some((problem) => problem.includes("missing required static probe"))).toBe(true);
  });


  it("accepts exact joined production ring provenance in explicit attribution artifacts", () => {
    const raw = rawSchemaV3Probe();
    raw.movements[0]!.frame.frameAttribution.production = enabledProductionFrameEvidence(180);
    raw.metrics.attribution.productionAttribution.activation = productionActivation("ring");
    raw.metrics.attribution.productionAttribution.enabled = true;
    raw.metrics.attribution.productionAttribution.state = productionState(true);
    raw.metrics.attribution.productionAttribution.ring = { capacity: 2400, capturedSamples: 180, totalFramesRecordedDelta: 180, overflowDroppedSamplesDelta: 0 };
    const parsed = parseMeasurement(raw);
    const problems = validateMeasurement(parsed);
    expect(problems.some((problem) => problem.includes("production"))).toBe(false);
  });

  it("rejects explicitly requested but unavailable production evidence instead of fabricating it", () => {
    const raw = rawSchemaV3Probe();
    const production = raw.movements[0]!.frame.frameAttribution.production;
    production.activation = productionActivation("ring");
    production.available = false;
    production.enabled = false;
    production.state = null;
    production.joinHealth = { ...(production.joinHealth as Record<string, unknown>), status: "unavailable" };
    raw.metrics.attribution.productionAttribution.activation = productionActivation("ring");
    const parsed = parseMeasurement(raw);
    const problems = validateMeasurement(parsed);
    expect(problems.some((problem) => problem.includes("schema-v1 ring state") || problem.includes("not enabled and available"))).toBe(true);
    expect(problems.some((problem) => problem.includes("host-noise"))).toBe(false);
  });

  it("rejects contaminated strict-frequency artifacts when production attribution should be off", () => {
    const raw = rawSchemaV3Probe();
    raw.movements[0]!.frame.frameAttribution.production.enabled = true;
    const parsed = parseMeasurement(raw);
    expect(validateMeasurement(parsed).some((problem) => problem.includes("contaminates strict frequency evidence"))).toBe(true);
  });

  it("forwards the traversal-prewarm matrix switch to the browser probe", () => {
    const args = browserProbeArguments(".", "http://127.0.0.1:4173", ".artifacts/probe.json", {
      warmupMs: 4000,
      sampleMs: 4000,
      settleMs: 1000,
      movementMs: 9000,
      quality: "high",
      headless: true,
      gpuBackend: "d3d11",
      trace: "attrib-light",
      productionAttribution: "ring",
      productionAttributionCapacity: 1200,
      traversalPrewarm: false,
    });
    expect(args).toContain("--trace=attrib-light");
    expect(args).toContain("--production-attribution=ring");
    expect(args).toContain("--production-attribution-capacity=1200");
    expect(args).toContain("--traversal-prewarm=off");
  });
  it("rejects host-noise dropout classifications explicitly", () => {
    const raw = rawSchemaV3Probe();
    raw.movements[0]!.frame.framesOver33ms = 1;
    raw.movements[0]!.dropouts = [{ frameIndex: 0, classification: { category: "host-noise", confidence: "low", releaseMeaning: "invalid", reasons: ["incorrect"] } }];
    const parsed = parseMeasurement(raw);
    expect(validateMeasurement(parsed).some((problem) => problem.includes("non-host-noise classification"))).toBe(true);
  });
});
