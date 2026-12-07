import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { evaluateIgnoredWithGit, runPreflight } from "../scripts/lib/release-preflight-core.mjs";
import { PRODUCTION_COUNTER_IDS, PRODUCTION_PHASE_IDS } from "../scripts/lib/perf-attribution-consumption.mjs";
import type {
  GitResult,
  GitRunner,
  IgnoredEvaluator,
  ReleasePreflightOptions,
  ReleasePreflightResult,
} from "../scripts/lib/release-preflight-core.mjs";

type FixtureOptions = {
  ignoreContent?: string | null;
  files?: Record<string, string>;
  prebuilt?: boolean;
};

type FakeGitBehavior = {
  sha?: string;
  status?: string;
  untracked?: string[];
  candidates?: string[];
};

const testDir = path.dirname(fileURLToPath(import.meta.url));
const scriptPath = path.resolve(testDir, "..", "scripts", "release-preflight.mjs");
const canonicalIgnore = readFileSync(path.resolve(testDir, "..", ".vercelignore"), "utf8");
const expectedSha = "1".repeat(40);
const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "uva-release-preflight-test-"));
  tempDirs.push(dir);
  return dir;
}

afterAll(async () => {
  const dirs = tempDirs.splice(0);
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
}, 60000);

async function writeFixture(options: FixtureOptions = {}): Promise<string> {
  const dir = await makeTempDir();
  await writeFile(path.join(dir, "app.txt"), "fixture\n");
  const ignoreContent = options.ignoreContent === undefined ? canonicalIgnore : options.ignoreContent;
  if (ignoreContent !== null) await writeFile(path.join(dir, ".vercelignore"), ignoreContent);
  for (const [relativePath, contents] of Object.entries(options.files ?? {})) {
    const target = path.join(dir, ...relativePath.split("/"));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, contents);
  }
  if (options.prebuilt) await mkdir(path.join(dir, ".vercel", "output"), { recursive: true });
  return dir;
}

function nulSeparated(paths: string[]): string {
  return paths.length === 0 ? "" : `${paths.join("\0")}\0`;
}

function gitSuccess(stdout = ""): GitResult {
  return { status: 0, stdout, stderr: "", error: null };
}

function makeGitRunner(behavior: FakeGitBehavior = {}): { calls: string[]; runGit: GitRunner } {
  const calls: string[] = [];
  const sha = behavior.sha ?? expectedSha;
  const status = behavior.status ?? "";
  const untracked = behavior.untracked ?? [];
  const candidates = behavior.candidates ?? [".vercelignore", "app.txt"];
  const runGit: GitRunner = (_cwd, args) => {
    const command = args.join(" ");
    calls.push(command);
    if (command === "rev-parse HEAD") return gitSuccess(`${sha}\n`);
    if (command === "status --porcelain") return gitSuccess(status);
    if (command === "ls-files --others --exclude-standard -z") return gitSuccess(nulSeparated(untracked));
    if (args[0] === "ls-files" && args.includes("--cached")) return gitSuccess(nulSeparated(candidates));
    throw new Error(`unexpected git command: ${command}`);
  };
  return { calls, runGit };
}

const noIgnoredFiles: IgnoredEvaluator = () => ({ ignored: new Set<string>(), error: null });

function preflightOptions(overrides: {
  expectedSha?: string;
  proof?: string | null;
  perf?: string[] | null;
  requirePrebuilt?: boolean;
  errors?: string[];
} = {}): ReleasePreflightOptions {
  return {
    expectedSha: overrides.expectedSha ?? expectedSha,
    proof: overrides.proof === undefined ? null : overrides.proof,
    perf: overrides.perf === undefined ? [] : (overrides.perf ?? []),
    requirePrebuilt: overrides.requirePrebuilt ?? false,
    errors: overrides.errors ?? [],
  };
}

function check(output: ReleasePreflightResult, id: string) {
  const result = output.checks[id];
  if (!result) throw new Error(`missing check ${id}`);
  return result;
}

async function writeProof(dir: string, manifest: unknown): Promise<string> {
  const proofPath = path.join(dir, "visual-proof-matrix.json");
  await writeFile(proofPath, `${JSON.stringify(manifest)}\n`);
  return proofPath;
}

const STATIC_PROBE_IDS = [
  "rotunda-overview",
  "lawn-center",
  "west-grounds",
  "south-grounds",
  "vegetation-close",
  "corner-university-streetwall",
  "mccormick-dorm-court",
];
const MOVEMENT_IDS = ["moving-lawn-sprint", "traversal-corner-streetwall", "traversal-mccormick-court"];

function passingConsoleSummary() {
  return { errorCount: 0, consoleErrorCount: 0, pageErrorCount: 0, consoleErrors: [], pageErrors: [], errors: [] };
}

function passingRenderSummary() {
  return {
    available: true,
    source: "hook",
    reason: null,
    drawCalls: 120,
    triangles: 250000,
    geometries: 40,
    textures: 4,
    programs: 6,
    textureBytes: 4 * 1024 * 1024,
    shadowBytes: 2 * 1024 * 1024,
    memoryEstimate: { textureBytes: 4 * 1024 * 1024, shadowBytes: 2 * 1024 * 1024, totalBytes: 6 * 1024 * 1024 },
  };
}

function passingLongTasks() {
  return { count: 0, totalMs: 0, maxMs: 0, tasks: [], observerError: null };
}

function passingQualityStatus(preference: string) {
  return {
    available: true,
    reason: null,
    status: {
      preference,
      activeLevel: preference === "high" ? "high" : "medium",
      deviceCeiling: "high",
      resolutionScale: 1,
      averageFrameMs: 15,
      reason: "initial",
    },
  };
}

function passingMemoryWindow() {
  const before = { usedJSHeapSizeBytes: 60 * 1024 * 1024, totalJSHeapSizeBytes: 80 * 1024 * 1024, jsHeapSizeLimitBytes: null, source: "performance.memory" };
  const after = { ...before, usedJSHeapSizeBytes: 62 * 1024 * 1024 };
  return { before, after, growthBytes: 2 * 1024 * 1024 };
}

function passingFrame(sampleCount: number) {
  return {
    samples: sampleCount,
    medianFps: 60,
    p50FrameMs: 16,
    medianFrameMs: 16,
    p90FrameMs: 16.5,
    p95FrameMs: 16.7,
    p99FrameMs: 17,
    meanFrameMs: 16,
    minFrameMs: 15.8,
    maxFrameMs: 17,
    framesOver33ms: 0,
    framesOver50ms: 0,
    unsupported: false,
    rawSamples: Array.from({ length: sampleCount }, () => 16),
  };
}

function passingProbe(id: string) {
  return {
    id,
    label: id,
    kind: "static",
    viewpoint: { position: { x: 0, y: 5, z: 0 }, target: { x: 0, y: 4, z: -10 }, yaw: 0, pitch: 0 },
    camera: { applied: true, method: "setViewpoint", reason: null },
    frame: passingFrame(120),
    longTaskCount: 0,
    longTasks: passingLongTasks(),
    memory: passingMemoryWindow(),
    quality: { before: passingQualityStatus("auto"), after: passingQualityStatus("auto") },
    network: { requestCount: 0, finishedCount: 0, failedCount: 0, totalEncodedBytes: 0 },
    console: passingConsoleSummary(),
    render: passingRenderSummary(),
    timing: { startedAtWallMs: 0, endedAtWallMs: 1, startedAtMs: 0, endedAtMs: 1, durationMs: 1 },
  };
}

function passingMovement(id: string) {
  const traversal = id !== "moving-lawn-sprint";
  return {
    id,
    label: id,
    kind: traversal ? "kinematic-traversal" : "input-sprint",
    method: traversal ? "teleport-interpolated-polyline" : "playwright-keyboard-input",
    keysOrPath: traversal ? [{ x: 0, z: 0 }, { x: 1, z: 1 }] : ["KeyW", "ShiftLeft"],
    evidenceLabel: traversal ? "kinematic-render-cost-not-collision-or-asset-streaming-proof" : "real-input-player-controller-proof",
    viewpoint: { position: { x: 0, y: 7, z: -48 }, target: { x: 0, y: 4, z: -110 }, yaw: 0, pitch: -0.06 },
    camera: { applied: true, method: "setViewpoint", reason: null },
    input: traversal ? null : { method: "playwright-keyboard-input", keys: ["ShiftLeft", "KeyW"], error: null },
    traversal: traversal ? { method: "teleport-interpolated-polyline", updateCadenceMs: 50, commandedDistanceMeters: 100, teleportCount: 200, failedTeleportCount: 0, error: null } : null,
    movementMs: traversal ? 15000 : 9000,
    postWarmup: true,
    frame: passingFrame(traversal ? 300 : 180),
    displacementMeters: traversal ? 100 : 42,
    displacement3DMeters: traversal ? 100 : 43,
    pathLengthMeters: traversal ? 100 : null,
    pathCompletionRatio: traversal ? 1 : null,
    player: {
      before: { x: 0, y: 5, z: -48, yaw: 0 },
      after: { x: 0, y: 5, z: -90, yaw: 0 },
    },
    memory: passingMemoryWindow(),
    quality: {
      before: passingQualityStatus("auto"),
      after: passingQualityStatus("auto"),
      series: [
        { atMs: 0, timeMs: 0, status: passingQualityStatus("auto").status },
        { atMs: 3000, timeMs: 3000, status: passingQualityStatus("auto").status },
      ],
      transitions: [] as unknown[],
      adaptationObserved: false,
      finalFiveSecondTransitionCount: 0,
    },
    shadowLattice: {
      available: false,
      reason: "unavailable",
      before: { available: false, reason: "unavailable", info: null },
      after: { available: false, reason: "unavailable", info: null },
      qualityTransitionCount: 0,
    },
    longTaskCount: 0,
    longTasks: passingLongTasks(),
    network: { requestCount: 2, finishedCount: 2, failedCount: 0, totalEncodedBytes: 4096 },
    console: passingConsoleSummary(),
    render: passingRenderSummary(),
    timing: { startedAtWallMs: 0, endedAtWallMs: 9000, startedAtMs: 0, endedAtMs: 9000, durationMs: 9000 },
  };
}

function passingPerfReport() {
  const probes = STATIC_PROBE_IDS.map((id) => passingProbe(id));
  const movements = MOVEMENT_IDS.map((id) => passingMovement(id));
  return {
    schemaVersion: 2,
    kind: "uva-perf-report",
    status: "ok",
    mode: "compare",
    generatedAt: "2026-01-01T00:00:00.000Z",
    run: {
      id: "run",
      command: "npm run perf",
      targetUrl: "http://127.0.0.1:4173",
      attached: false,
      build: { production: true, preview: true, skipBuild: false },
      git: { branch: "main", sha: expectedSha, dirty: false },
      node: "v22.0.0",
      platform: "win32",
      arch: "x64",
    },
    workload: {
      warmupMs: 4000, sampleMs: 4000, settleMs: 1000, movementMs: 9000,
      qualityPreference: "auto", headless: true, gpuBackend: "d3d11", staticProbeCount: STATIC_PROBE_IDS.length, movementCount: MOVEMENT_IDS.length,
      deterministicProbes: [], movementRoutes: [],
    },
    metrics: {
      browser: {
        name: "chromium",
        version: "120.0.0.0",
        headless: true,
        launch: {
          headless: true,
          gpuBackend: "d3d11",
          args: ["--use-angle=d3d11", "--ignore-gpu-blocklist"],
          ignoreDefaultArgs: ["--disable-gpu"],
        },
        webgl: {
          available: true,
          vendor: "Google Inc. (NVIDIA)",
          renderer: "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0, D3D11)",
          version: "WebGL 2.0 (OpenGL ES 3.0 Chromium)",
          backend: "d3d11",
          softwareRenderer: false,
          error: null,
        },
      },
      host: {
        os: { platform: "win32", release: "10.0.26100", arch: "x64", version: "Windows 11 Pro" },
        cpu: { model: "13th Gen Intel(R) Core(TM) i7-13700K", logicalProcessors: 24 },
        memory: { totalBytes: 32 * 1024 * 1024 * 1024 },
        machineLabel: "perf-test-machine",
      },
      viewport: { width: 1280, height: 720, deviceScaleFactor: 1 },
      quality: {
        requested: "auto", seededBeforeBoot: true, storageKey: "uva-simulator:interface",
        initial: passingQualityStatus("auto"), final: passingQualityStatus("auto"),
      },
      startup: { startupMs: 900, samplesMs: [880, 900, 920, 890, 910], measurementCount: 5, firstContentfulPaintMs: 500 },
      frame: passingFrame(120),
      longTasks: passingLongTasks(),
      memory: { usedJSHeapSizeBytes: 62 * 1024 * 1024, totalJSHeapSizeBytes: 80 * 1024 * 1024, jsHeapSizeLimitBytes: null, source: "performance.memory" },
      network: { requestCount: 20, finishedCount: 20, failedCount: 0, totalEncodedBytes: 1024 * 1024 },
      console: passingConsoleSummary(),
      hooks: { perfHookAvailable: true, cameraControlAvailable: true, rendererInfoAvailable: true },
      render: passingRenderSummary(),
      world: { available: true, reason: null, parseMs: 80 },
      probes,
      probeCount: probes.length,
      movements,
      movementCount: movements.length,
      phases: Array.from({ length: probes.length + movements.length + 1 }, (_, index) => ({ id: index === 0 ? "startup" : `phase-${index}` })),
    },
    validation: { complete: true, problems: [] },
    evidence: { class: "production-preview-real-gpu" },
    artifacts: { json: "perf.json", markdown: "perf.md", latestJson: "latest.json", latestMarkdown: "latest.md" },
  };
}

function productionCounterSemantics() {
  return Object.fromEntries(PRODUCTION_COUNTER_IDS.map((counter) => [counter, `${counter} test semantics`]));
}

function productionActivation(requested = "off") {
  return {
    requested,
    enabledByHarness: requested !== "off",
    defaultOff: true,
    strictFrequencyContamination: requested === "off" ? "none-production-attribution-not-activated" : "explicit-attribution-run-not-release-frequency-evidence",
    queryParam: requested === "off" ? null : `uvaPerfAttrib=${requested}`,
    capacityQueryParam: requested === "off" ? null : "uvaPerfAttribCapacity=2400",
    userTimingQueryParam: requested === "timing" ? "uvaPerfAttribTiming=1" : null,
  };
}

function productionFrameEvidence(sampleCount: number, requested = "off") {
  return {
    available: true,
    enabled: requested !== "off",
    schemaVersion: 1,
    kind: "uva-production-perf-attribution",
    activation: productionActivation(requested),
    state: { schemaVersion: 1, kind: "uva-production-perf-attribution", enabled: requested !== "off", userTiming: requested === "timing", capacity: 2400, ringSamples: 0, totalFramesRecorded: 0, overflowDroppedSamples: 0 },
    capture: { samples: 0, ringSamplesBeforeDrain: 0, ringSamplesAfterDrain: 0, capacity: 2400, totalFramesRecordedDelta: 0, overflowDroppedSamplesDelta: 0, errors: [] },
    samples: [],
    joinedFrames: Array.from({ length: sampleCount }, (_, frameIndex) => ({ frameIndex, join: "unmatched", sample: null })),
    joinHealth: { status: requested === "off" ? "disabled" : "incomplete", clock: "shared browser performance.now() origin; wall-clock is not used", unmatchedHarnessFrames: 0, unmatchedProductionSamples: [], malformedSamples: [] },
    counterIds: [...PRODUCTION_COUNTER_IDS],
    counterSemantics: productionCounterSemantics(),
    unavailablePhases: { "scene-render-enqueue": "explicitly unavailable", "shadow-map-render": "explicitly unavailable" },
    reason: requested === "off" ? "production attribution is disabled for strict frequency evidence" : null,
  };
}

function productionRunEvidence() {
  return {
    activation: productionActivation("off"),
    contract: { kind: "uva-production-perf-attribution", schemaVersion: 1, sourceOfTruth: "ring" },
    available: true,
    enabled: false,
    state: { schemaVersion: 1, kind: "uva-production-perf-attribution", enabled: false, userTiming: false, capacity: 2400, ringSamples: 0, totalFramesRecorded: 0, overflowDroppedSamples: 0 },
    ring: { capacity: 2400, capturedSamples: 0, totalFramesRecordedDelta: 0, overflowDroppedSamplesDelta: 0 },
    phaseIds: [...PRODUCTION_PHASE_IDS],
    counterIds: [...PRODUCTION_COUNTER_IDS],
    counterSemantics: productionCounterSemantics(),
    unavailablePhases: { "scene-render-enqueue": "explicitly unavailable", "shadow-map-render": "explicitly unavailable" },
    windows: [],
  };
}

function schemaV3PerfReport() {
  const report = passingPerfReport() as Record<string, any>;
  report.schemaVersion = 3;
  report.metrics.metrics = {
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
      automationTimeline: { entryCount: 1, cdpSendWrapped: true, pageEvaluateWrapped: true, inputWrapped: true },
      productionAttribution: productionRunEvidence(),
      hostMonitor: { available: false, reason: "host monitoring unavailable in Phase A" },
    },
  };
  for (const movement of report.metrics.movements) {
    movement.longAnimationFrames = [];
    movement.eventTiming = [];
    movement.measureEntries = [];
    movement.paintEntries = [];
    movement.automation = { entries: [], clockMapping: "test" };
    movement.trace = { enabled: false, profile: "off", categories: [], artifactPath: null, clockSync: { before: null, after: null, fit: null }, health: {} };
    movement.dropouts = [];
    movement.frame.frameAttribution = { memory: { samples: [], missingCount: 0, source: "performance.memory" }, phases: [], production: productionFrameEvidence(movement.frame.rawSamples.length), fixedSubsteps: [], collisionQueries: [] };
    movement.frame.renderWorkload = { resource: [] };
    if (movement.kind === "kinematic-traversal") {
      movement.traversalPrewarm = { ...(movement.traversal as object), enabled: true, status: "executed", settleMs: 1000, measured: false, resetApplied: true, resetMethod: "teleport", resetReason: null };
    }
  }
  return report;
}

async function writePerfReport(dir: string, report: unknown): Promise<string> {
  const perfPath = path.join(dir, "perf-report.json");
  await writeFile(perfPath, `${JSON.stringify(report)}\n`);
  return perfPath;
}

describe("release preflight", () => {
  it("passes a clean exact-sha release candidate with passing proof and prebuilt output", async () => {
    const root = await writeFixture({ prebuilt: true });
    const proofDir = await makeTempDir();
    const proofPath = await writeProof(proofDir, {
      url: "http://localhost:4444",
      views: [{ id: "lawn-axis", ok: true }],
      consoleErrors: [],
      pageErrors: [],
      ok: true,
    });
    const git = makeGitRunner({ candidates: [".vercelignore", "app.txt", ".env.example"] });

    const result = await runPreflight(
      root,
      preflightOptions({ proof: proofPath, requirePrebuilt: true }),
      { runGit: git.runGit, evaluateIgnored: noIgnoredFiles },
    );

    expect(result.ok).toBe(true);
    expect(result.failures).toEqual([]);
    for (const id of ["expected-sha", "clean-worktree", "untracked-files", "vercelignore", "env-files", "visual-proof", "prebuilt-output"]) {
      expect(check(result, id).ok).toBe(true);
    }
    expect(check(result, "visual-proof").failingViewCount).toBe(0);
    expect(git.calls).toEqual(
      expect.arrayContaining([
        "rev-parse HEAD",
        "status --porcelain",
        "ls-files --others --exclude-standard -z",
      ]),
    );
    expect(git.calls.some((command) => command.startsWith("ls-files --cached --others -z -- ."))).toBe(true);
  });

  it("rejects a dirty worktree and accidental untracked file", async () => {
    const root = await writeFixture();
    const git = makeGitRunner({
      status: " M app.txt\n?? 0\n",
      untracked: ["0"],
    });

    const result = await runPreflight(root, preflightOptions(), {
      runGit: git.runGit,
      evaluateIgnored: noIgnoredFiles,
    });

    expect(result.ok).toBe(false);
    expect(result.failures).toEqual(expect.arrayContaining(["clean-worktree", "untracked-files"]));
    expect(check(result, "untracked-files").paths).toContain("0");
  });

  it("rejects a missing root .vercelignore", async () => {
    const root = await writeFixture({ ignoreContent: null });
    const git = makeGitRunner({ candidates: ["app.txt"] });

    const result = await runPreflight(root, preflightOptions(), {
      runGit: git.runGit,
      evaluateIgnored: noIgnoredFiles,
    });

    expect(result.failures).toContain("vercelignore");
    expect(check(result, "vercelignore").exists).toBe(false);
  });

  it("rejects a .vercelignore missing a required generated-content exclusion", async () => {
    const withoutCache = canonicalIgnore.replace(/^\/data\/cache\/\r?\n/m, "");
    expect(withoutCache).not.toBe(canonicalIgnore);
    const root = await writeFixture({ ignoreContent: withoutCache });
    const git = makeGitRunner();

    const result = await runPreflight(root, preflightOptions(), {
      runGit: git.runGit,
      evaluateIgnored: noIgnoredFiles,
    });

    expect(result.failures).toContain("vercelignore");
    expect(check(result, "vercelignore").missingExclusions).toContain("data-cache");
  });

  it("rejects an exact HEAD sha mismatch", async () => {
    const root = await writeFixture();
    const actualSha = "2".repeat(40);
    const git = makeGitRunner({ sha: actualSha });

    const result = await runPreflight(root, preflightOptions(), {
      runGit: git.runGit,
      evaluateIgnored: noIgnoredFiles,
    });

    expect(result.failures).toContain("expected-sha");
    expect(check(result, "expected-sha").actual).toBe(actualSha);
  });

  it("rejects a proof manifest with failing views and console or page errors", async () => {
    const root = await writeFixture();
    const proofDir = await makeTempDir();
    const proofPath = await writeProof(proofDir, {
      views: [
        { id: "lawn-axis", ok: true },
        { id: "vegetation-close", ok: false },
      ],
      consoleErrors: ["console failure"],
      pageErrors: ["page failure"],
      ok: false,
    });
    const git = makeGitRunner();

    const result = await runPreflight(root, preflightOptions({ proof: proofPath }), {
      runGit: git.runGit,
      evaluateIgnored: noIgnoredFiles,
    });

    expect(result.failures).toEqual(["visual-proof"]);
    expect(check(result, "visual-proof").failingViewCount).toBe(1);
    expect(check(result, "visual-proof").consoleErrorCount).toBe(1);
    expect(check(result, "visual-proof").pageErrorCount).toBe(1);
  });

  it("rejects unapproved env files in the upload candidate set without exposing values", async () => {
    const secretValue = "SECRET_VALUE_DO_NOT_PRINT";
    const root = await writeFixture({
      ignoreContent: `${canonicalIgnore}!/.env.production\n`,
      files: { ".env.production": `TOKEN=${secretValue}\n` },
    });
    const git = makeGitRunner({ candidates: [".vercelignore", "app.txt", ".env.production"] });

    const result = await runPreflight(root, preflightOptions(), {
      runGit: git.runGit,
      evaluateIgnored: noIgnoredFiles,
    });

    expect(result.failures).toContain("env-files");
    expect(check(result, "env-files").unapprovedFiles).toContain(".env.production");
    expect(JSON.stringify(result)).not.toContain(secretValue);
  });

  it("rejects a missing prebuilt output directory only when required", async () => {
    const root = await writeFixture();
    const git = makeGitRunner();

    const result = await runPreflight(root, preflightOptions({ requirePrebuilt: true }), {
      runGit: git.runGit,
      evaluateIgnored: noIgnoredFiles,
    });

    expect(result.failures).toEqual(["prebuilt-output"]);
    expect(check(result, "prebuilt-output").exists).toBe(false);
  });

  it("uses gitignore semantics for env exclusions and approved examples", async () => {
    const evaluation = await evaluateIgnoredWithGit([".env", ".env.example", "sub/.env.production"], canonicalIgnore);

    expect(evaluation.error).toBeNull();
    expect(evaluation.ignored?.has(".env")).toBe(true);
    expect(evaluation.ignored?.has("sub/.env.production")).toBe(true);
    expect(evaluation.ignored?.has(".env.example")).toBe(false);
  }, 30000);

  it("emits machine-readable argument errors through the CLI without running git", () => {
    const completed = spawnSync(process.execPath, [scriptPath], { encoding: "utf8", timeout: 10000 });

    expect(completed.status).toBe(1);
    expect(completed.stderr).toBe("");
    const output = JSON.parse(completed.stdout) as ReleasePreflightResult;
    expect(output.ok).toBe(false);
    expect(output.failures).toEqual(["arguments"]);
    expect(check(output, "arguments").errors).toContain("missing required --expected-sha <sha>");
  });

  async function runWithPerf(report: unknown): Promise<{ result: ReleasePreflightResult; perf: ReturnType<typeof check> }> {
    const root = await writeFixture();
    const perfDir = await makeTempDir();
    const perfPath = await writePerfReport(perfDir, report);
    const highReport = passingPerfReport();
    highReport.metrics.quality.requested = "high";
    highReport.metrics.quality.initial = passingQualityStatus("high");
    highReport.metrics.quality.final = passingQualityStatus("high");
    highReport.workload.qualityPreference = "high";
    for (const probe of highReport.metrics.probes) probe.quality = { before: passingQualityStatus("high"), after: passingQualityStatus("high") };
    for (const movement of highReport.metrics.movements) {
      movement.quality.before = passingQualityStatus("high");
      movement.quality.after = passingQualityStatus("high");
    }
    const highPerfPath = path.join(perfDir, "perf-report-high.json");
    await writeFile(highPerfPath, `${JSON.stringify(highReport)}
`);
    const git = makeGitRunner();
    const result = await runPreflight(root, preflightOptions({ perf: [perfPath, highPerfPath] }), {
      runGit: git.runGit,
      evaluateIgnored: noIgnoredFiles,
    });
    return { result, perf: check(result, "performance-evidence") };
  }

  it("skips performance evidence when --perf is not supplied", async () => {
    const root = await writeFixture();
    const git = makeGitRunner();

    const result = await runPreflight(root, preflightOptions(), {
      runGit: git.runGit,
      evaluateIgnored: noIgnoredFiles,
    });

    expect(check(result, "performance-evidence").ok).toBe(true);
    expect(check(result, "performance-evidence").skipped).toBe(true);
  });

  it("passes a well-formed passing auto-mode performance report with real-GPU provenance", async () => {
    const { result, perf } = await runWithPerf(passingPerfReport());

    expect(perf.ok).toBe(true);
    expect(perf.autoCount).toBe(1);
    expect(perf.fixedHighCount).toBe(1);
    expect(perf.gpuBackend).toBe("d3d11");
    expect(perf.webglBackend).toBe("d3d11");
    expect(perf.softwareRenderer).toBe(false);
    expect(result.ok).toBe(true);
  });

  it("passes schema-v3 performance evidence with complete attribution health", async () => {
    const { result, perf } = await runWithPerf(schemaV3PerfReport());

    expect(perf.ok).toBe(true);
    expect(result.ok).toBe(true);
  });

  it("rejects schema-v3 release-frequency evidence contaminated by explicit production attribution", async () => {
    const report = schemaV3PerfReport();
    report.metrics.metrics.attribution.productionAttribution.activation.requested = "ring";
    report.metrics.metrics.attribution.productionAttribution.enabled = true;
    const { perf } = await runWithPerf(report);

    expect(perf.ok).toBe(false);
    expect((perf.failures as string[]).join("\n")).toContain("cannot be used as strict release-frequency evidence");
  });

  it("rejects schema-v3 evidence when production attribution provenance is malformed", async () => {
    const report = schemaV3PerfReport();
    delete report.metrics.metrics.attribution.productionAttribution.counterSemantics.fixedSubsteps;
    const { perf } = await runWithPerf(report);

    expect(perf.ok).toBe(false);
    expect((perf.malformed as string[]).join("\n")).toContain("counterSemantics");
  });

  it("rejects schema-v3 evidence when traversalPrewarm or observer health is incomplete", async () => {
    const report = schemaV3PerfReport();
    delete report.metrics.movements[1].traversalPrewarm;
    report.metrics.metrics.attribution.observerHealth.longAnimationFrame = { available: false, observing: false, error: null, droppedEntries: 0 };
    const { perf } = await runWithPerf(report);

    expect(perf.ok).toBe(false);
    const failures = (perf.failures as string[]).join("\n");
    expect(failures).toContain("traversalPrewarm");
    expect(failures).toContain("longAnimationFrame observer");
  });

  it("rejects prewarm-off schema-v3 artifacts as release evidence", async () => {
    const report = schemaV3PerfReport();
    report.metrics.movements[1].traversalPrewarm = {
      ...report.metrics.movements[1].traversalPrewarm,
      enabled: false,
      status: "skipped-by-option",
      resetApplied: false,
    };
    const { perf } = await runWithPerf(report);

    expect(perf.ok).toBe(false);
    expect((perf.failures as string[]).join("\n")).toContain("traversalPrewarm must be enabled for release evidence");
  });

  it("rejects schema-v3 dropout classifications that use host noise", async () => {
    const report = schemaV3PerfReport();
    report.metrics.movements[0].frame.framesOver33ms = 1;
    report.metrics.movements[0].dropouts = [{ frameIndex: 0, classification: { category: "host-noise", confidence: "low", releaseMeaning: "invalid", reasons: ["incorrect"] } }];
    const { perf } = await runWithPerf(report);

    expect(perf.ok).toBe(false);
    expect((perf.malformed as string[]).join("\n")).toContain("non-host-noise classification");
  });

  it("rejects SwiftShader frame-time evidence as a software renderer", async () => {
    const report = passingPerfReport();
    report.metrics.browser.webgl.renderer = "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)";
    report.metrics.browser.webgl.backend = "swiftshader";
    report.metrics.browser.webgl.softwareRenderer = true;
    const { perf } = await runWithPerf(report);

    expect(perf.ok).toBe(false);
    expect((perf.failures as string[]).join("\n")).toContain("software renderer");
  });

  it("rejects performance evidence missing GPU, launch, or host provenance", async () => {
    const report = passingPerfReport();
    delete (report.metrics.browser as { launch?: unknown }).launch;
    delete (report.metrics.browser as { webgl?: unknown }).webgl;
    delete (report.metrics as { host?: unknown }).host;
    const { perf } = await runWithPerf(report);

    expect(perf.ok).toBe(false);
    const malformed = (perf.malformed as string[]).join("\n");
    expect(malformed).toContain("metrics.browser.launch");
    expect(malformed).toContain("metrics.browser.webgl");
    expect(malformed).toContain("metrics.host");
  });

  it("rejects incorrect d3d11 headless Windows launch provenance", async () => {
    const report = passingPerfReport();
    report.workload.gpuBackend = "d3d11";
    report.metrics.browser.launch.gpuBackend = "d3d11";
    report.metrics.browser.launch.args = ["--use-angle=d3d11"];
    const { perf } = await runWithPerf(report);

    expect(perf.ok).toBe(false);
    expect((perf.failures as string[]).join("\n")).toContain("required d3d11 headless Chromium arguments");
  });

  it("passes correct d3d11 headless Windows launch provenance", async () => {
    const report = passingPerfReport();
    report.workload.gpuBackend = "d3d11";
    report.metrics.browser.launch.gpuBackend = "d3d11";
    report.metrics.browser.launch.args = ["--use-angle=d3d11", "--ignore-gpu-blocklist"];
    report.metrics.browser.launch.ignoreDefaultArgs = ["--disable-gpu"];
    const { perf } = await runWithPerf(report);

    expect(perf.ok).toBe(true);
    expect(perf.gpuBackend).toBe("d3d11");
  });

  it("passes correct NVIDIA Vulkan headless Linux launch provenance", async () => {
    const report = passingPerfReport() as Record<string, any>;
    report.run.platform = "linux";
    report.workload.gpuBackend = "nvidia-vulkan";
    report.metrics.browser.launch.gpuBackend = "nvidia-vulkan";
    report.metrics.browser.launch.args = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
    report.metrics.browser.launch.ignoreDefaultArgs = [];
    report.metrics.browser.webgl.renderer = "ANGLE (NVIDIA, Vulkan 1.4.312 (NVIDIA Tesla T4 (0x00001EB8)), NVIDIA)";
    report.metrics.browser.webgl.backend = "vulkan";
    report.metrics.host.os = { platform: "linux", release: "6.8.0", arch: "x64", version: "#1 SMP" };
    const { perf } = await runWithPerf(report);

    expect(perf.ok).toBe(true);
    expect(perf.gpuBackend).toBe("nvidia-vulkan");
    expect(perf.webglBackend).toBe("vulkan");
  });

  it("rejects incorrect NVIDIA Vulkan headless Linux launch provenance", async () => {
    const report = passingPerfReport() as Record<string, any>;
    report.run.platform = "linux";
    report.workload.gpuBackend = "nvidia-vulkan";
    report.metrics.browser.launch.gpuBackend = "nvidia-vulkan";
    report.metrics.browser.launch.args = ["--use-angle=vulkan"];
    report.metrics.browser.launch.ignoreDefaultArgs = [];
    report.metrics.browser.webgl.backend = "vulkan";
    report.metrics.host.os.platform = "linux";
    const { perf } = await runWithPerf(report);

    expect(perf.ok).toBe(false);
    expect((perf.failures as string[]).join("\n")).toContain("required nvidia-vulkan headless Chromium arguments");
  });

  it("rejects a performance report from the wrong SHA or a dirty worktree", async () => {
    const report = passingPerfReport();
    report.run.git.sha = "3".repeat(40);
    const { perf } = await runWithPerf(report);

    expect(perf.ok).toBe(false);
    expect(perf.failures).toEqual(expect.arrayContaining([expect.stringContaining("does not match expected")]));

    const dirtyReport = passingPerfReport();
    dirtyReport.run.git.dirty = true;
    const { perf: dirtyPerf } = await runWithPerf(dirtyReport);
    expect(dirtyPerf.ok).toBe(false);
    expect(dirtyPerf.failures).toEqual(expect.arrayContaining([expect.stringContaining("dirty worktree")]));
  });

  it("rejects attached or non-production performance evidence", async () => {
    const report = passingPerfReport();
    report.run.attached = true;
    report.run.build.production = false;
    const { perf } = await runWithPerf(report);

    expect(perf.ok).toBe(false);
    expect(perf.failures).toEqual(expect.arrayContaining([expect.stringContaining("--attach"), expect.stringContaining("production build")]));
  });

  it("rejects a report missing the vegetation-close probe", async () => {
    const report = passingPerfReport();
    report.metrics.probes = report.metrics.probes.filter((probe) => probe.id !== "vegetation-close");
    const { perf } = await runWithPerf(report);

    expect(perf.ok).toBe(false);
    expect(perf.failures).toEqual(expect.arrayContaining([expect.stringContaining("vegetation-close")]));
  });

  it("rejects render, startup, network, memory, and long-task threshold violations", async () => {
    const report = passingPerfReport();
    report.metrics.render.drawCalls = 450;
    report.metrics.startup.startupMs = 3200;
    report.metrics.network.totalEncodedBytes = 4 * 1024 * 1024;
    report.metrics.memory.usedJSHeapSizeBytes = 200 * 1024 * 1024;
    report.metrics.world.parseMs = 400;
    report.metrics.movements[0]!.longTaskCount = 2;
    const { perf } = await runWithPerf(report);

    expect(perf.ok).toBe(false);
    const failures = (perf.failures as string[]).join("\n");
    expect(failures).toContain("drawCalls");
    expect(failures).toContain("startup");
    expect(failures).toContain("network");
    expect(failures).toContain("heap");
    expect(failures).toContain("world parse");
    expect(failures).toContain("long task");
  });

  it("rejects moving-probe displacement, ratio, and max-frame violations", async () => {
    const report = passingPerfReport();
    report.metrics.movements[0]!.displacementMeters = 8;
    report.metrics.movements[0]!.frame.medianFrameMs = 16;
    report.metrics.movements[0]!.frame.p95FrameMs = 40;
    report.metrics.movements[0]!.frame.maxFrameMs = 150;
    const { perf } = await runWithPerf(report);

    expect(perf.ok).toBe(false);
    const failures = (perf.failures as string[]).join("\n");
    expect(failures).toContain("displacement");
    expect(failures).not.toContain("p95/median ratio");
  });

  it("requires adaptation in auto mode when frames stay slow", async () => {
    const report = passingPerfReport();
    report.metrics.movements[0]!.frame.rawSamples = Array.from({ length: 300 }, () => 28);
    report.metrics.movements[0]!.frame.medianFrameMs = 28;
    report.metrics.movements[0]!.frame.p95FrameMs = 30;
    report.metrics.movements[0]!.quality.adaptationObserved = false;
    const { perf } = await runWithPerf(report);

    expect(perf.ok).toBe(false);
    expect((perf.failures as string[]).join("\n")).toContain("final two-second p95");
  });

  it("passes auto mode when slow frames trigger observed adaptation within limits", async () => {
    const report = passingPerfReport();
    const samples = [...Array.from({ length: 150 }, () => 30), ...Array.from({ length: 150 }, () => 15)];
    report.metrics.movements[0]!.frame.rawSamples = samples;
    report.metrics.movements[0]!.frame.medianFrameMs = 15;
    report.metrics.movements[0]!.frame.p95FrameMs = 18;
    report.metrics.movements[0]!.quality.adaptationObserved = true;
    const { perf } = await runWithPerf(report);

    expect(perf.ok).toBe(true);
  });

  it("enforces stricter frame thresholds in manual high mode", async () => {
    const report = passingPerfReport();
    report.metrics.quality.requested = "high";
    report.metrics.quality.initial = passingQualityStatus("high");
    report.metrics.quality.final = passingQualityStatus("high");
    const vegetation = report.metrics.probes.find((probe) => probe.id === "vegetation-close");
    if (!vegetation) throw new Error("missing vegetation probe fixture");
    vegetation.frame.medianFrameMs = 40;
    vegetation.quality.before = passingQualityStatus("high");
    vegetation.quality.after = passingQualityStatus("high");
    const { perf } = await runWithPerf(report);

    expect(perf.ok).toBe(false);
    expect((perf.failures as string[]).join("\n")).toContain("fixed-high");
  });

  it("rejects malformed reports and console errors", async () => {
    const { perf: unreadable } = await (async () => {
      const root = await writeFixture();
      const perfDir = await makeTempDir();
      const badPath = path.join(perfDir, "bad.json");
      await writeFile(badPath, "not json\n");
      const git = makeGitRunner();
      const result = await runPreflight(root, preflightOptions({ perf: [badPath] }), {
        runGit: git.runGit,
        evaluateIgnored: noIgnoredFiles,
      });
      return { perf: check(result, "performance-evidence") };
    })();
    expect(unreadable.ok).toBe(false);

    const report = passingPerfReport();
    report.metrics.console.pageErrorCount = 1;
    const { perf } = await runWithPerf(report);
    expect(perf.ok).toBe(false);
    expect((perf.failures as string[]).join("\n")).toContain("pageErrorCount");
  });

  it("rejects oscillating adaptive quality in the final five seconds", async () => {
    const report = passingPerfReport();
    report.metrics.movements[0]!.quality.transitions = [{ index: 0, atMs: 7000, before: { activeLevel: "medium", resolutionScale: 1 }, after: { activeLevel: "low", resolutionScale: 0.75 }, direction: "downgrade" }, { index: 1, atMs: 8000, before: { activeLevel: "low", resolutionScale: 0.75 }, after: { activeLevel: "medium", resolutionScale: 1 }, direction: "upgrade" }];
    const { perf } = await runWithPerf(report);

    expect(perf.ok).toBe(false);
    expect((perf.failures as string[]).join("\n")).toContain("final five seconds");
  });
});
