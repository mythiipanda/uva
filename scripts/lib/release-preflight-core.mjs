import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PRODUCTION_COUNTER_IDS, PRODUCTION_PHASE_IDS, validProductionAttributionSample } from "./perf-attribution-consumption.mjs";

const SCHEMA_VERSION = 2;
const MAX_GIT_OUTPUT_BYTES = 64 * 1024 * 1024;
const MAX_REPORTED_PATHS = 20;

export const USAGE = `Usage: node scripts/release-preflight.mjs --expected-sha <sha> [options]

Options:
  --expected-sha <sha>  Required exact HEAD commit SHA expected for release
  --proof <path>        Optional visual proof manifest JSON to validate
  --perf <path>         Optional performance evidence report JSON to validate
  --require-prebuilt    Require .vercel/output to exist as a directory
  --help                Show this help

Examples:
  node scripts/release-preflight.mjs --expected-sha 8aac1c2f00000000000000000000000000000000
  node scripts/release-preflight.mjs --expected-sha 8aac1c2f00000000000000000000000000000000 --proof .artifacts/verify-uva/visual-proof-matrix/visual-proof-matrix.json --require-prebuilt
`;

function directoryPatterns(directory) {
  return new Set([directory, `${directory}/`, `/${directory}`, `/${directory}/`]);
}

const GENERATED_DIRECTORY_EXCLUSIONS = [
  { id: "artifacts", directory: ".artifacts" },
  { id: "audit", directory: ".audit" },
  { id: "data-cache", directory: "data/cache" },
  { id: "dist", directory: "dist" },
  { id: "coverage", directory: "coverage" },
  { id: "reports", directory: "reports" },
  { id: "playwright-report", directory: "playwright-report" },
  { id: "test-results", directory: "test-results" },
  { id: "dot-tmp", directory: ".tmp" },
  { id: "tmp", directory: "tmp" },
  { id: "temp", directory: "temp" },
].map((entry) => ({ ...entry, patterns: directoryPatterns(entry.directory) }));

const REQUIRED_EXCLUSIONS = [
  ...GENERATED_DIRECTORY_EXCLUSIONS,
  { id: "log-files", patterns: new Set(["*.log", "**/*.log"]) },
  { id: "env-file", patterns: new Set([".env", "/.env", "**/.env"]) },
  { id: "env-variants", patterns: new Set([".env.*", "/.env.*", "**/.env.*"]) },
];

const VERCEL_DEFAULT_PRUNE_DIRECTORIES = new Set([
  ".cache",
  ".hg",
  ".next",
  ".now",
  ".svn",
  ".vercel",
  ".venv",
  "__pycache__",
  "CVS",
  "node_modules",
  "venv",
]);

export function parseArgs(argv) {
  const options = {
    expectedSha: null,
    proof: null,
    perf: [],
    requirePrebuilt: false,
    help: false,
    errors: [],
  };

  const readValue = (index, inlineValue, flag) => {
    if (inlineValue !== undefined) {
      if (inlineValue.length === 0) options.errors.push(`${flag} requires a nonempty value`);
      return { value: inlineValue.length === 0 ? null : inlineValue, nextIndex: index };
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      options.errors.push(`${flag} requires a value`);
      return { value: null, nextIndex: index };
    }
    return { value, nextIndex: index + 1 };
  };

  for (let index = 0; index < argv.length; index += 1) {
    const raw = argv[index];
    let flag = raw;
    let inlineValue;
    if (raw.startsWith("--")) {
      const equalsIndex = raw.indexOf("=");
      if (equalsIndex !== -1) {
        flag = raw.slice(0, equalsIndex);
        inlineValue = raw.slice(equalsIndex + 1);
      }
    }

    if (flag === "--help" || flag === "-h") {
      if (inlineValue !== undefined) options.errors.push("--help does not accept a value");
      options.help = true;
      continue;
    }
    if (flag === "--require-prebuilt") {
      if (inlineValue !== undefined) options.errors.push("--require-prebuilt does not accept a value");
      options.requirePrebuilt = true;
      continue;
    }
    if (flag === "--expected-sha" || flag === "--proof" || flag === "--perf") {
      const { value, nextIndex } = readValue(index, inlineValue, flag);
      index = nextIndex;
      if (flag === "--perf") {
        if (value !== null) options.perf.push(value);
      } else {
        const key = flag === "--expected-sha" ? "expectedSha" : "proof";
        if (options[key] !== null) options.errors.push(`${flag} may only be supplied once`);
        else if (value !== null) options[key] = value;
      }
      continue;
    }
    options.errors.push(`unknown argument: ${raw}`);
  }

  if (!options.help && options.expectedSha === null) {
    options.errors.push("missing required --expected-sha <sha>");
  }
  return options;
}

function runGit(cwd, args, input) {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    input,
    maxBuffer: MAX_GIT_OUTPUT_BYTES,
  });
  return {
    status: typeof result.status === "number" ? result.status : null,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    error: result.error ? result.error.message : null,
  };
}

function gitSucceeded(result) {
  return result.error === null && result.status === 0;
}

function gitFailure(result) {
  if (result.error) return result.error;
  const firstStderrLine = result.stderr.trim().split(/\r?\n/, 1)[0];
  if (firstStderrLine) return firstStderrLine;
  return `git exited with status ${String(result.status)}`;
}

function splitNul(output) {
  return output.split("\0").filter((entry) => entry.length > 0);
}

function limitedPaths(paths) {
  return {
    count: paths.length,
    paths: paths.slice(0, MAX_REPORTED_PATHS),
    truncated: paths.length > MAX_REPORTED_PATHS,
  };
}

function parseIgnorePatterns(contents) {
  const patterns = new Set();
  for (const line of contents.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#") || trimmed.startsWith("!")) continue;
    patterns.add(trimmed);
  }
  return patterns;
}

function inspectVercelignore(contents) {
  const patterns = parseIgnorePatterns(contents);
  const missingExclusions = [];
  const coveredDirectoryPaths = [];
  for (const requirement of REQUIRED_EXCLUSIONS) {
    const covered = [...requirement.patterns].some((pattern) => patterns.has(pattern));
    if (!covered) missingExclusions.push(requirement.id);
    else if (requirement.directory) coveredDirectoryPaths.push(requirement.directory);
  }
  return { missingExclusions, coveredDirectoryPaths };
}

function isVercelDefaultPruned(candidatePath) {
  const segments = candidatePath.split("/");
  for (let index = 0; index < segments.length; index += 1) {
    if (VERCEL_DEFAULT_PRUNE_DIRECTORIES.has(segments[index])) return true;
    if (segments[index] === ".yarn" && segments[index + 1] === "cache") return true;
  }
  return false;
}

function uploadCandidatePathspecs(coveredDirectoryPaths) {
  const pathspecs = ["."];
  for (const directory of VERCEL_DEFAULT_PRUNE_DIRECTORIES) {
    pathspecs.push(`:(exclude)${directory}/**`);
  }
  pathspecs.push(":(exclude).yarn/cache/**");
  for (const directory of coveredDirectoryPaths) {
    pathspecs.push(`:(exclude)${directory}/**`);
  }
  return pathspecs;
}

async function ignoredByVercelignore(candidates, contents, runGitImpl) {
  if (candidates.length === 0) return { ignored: new Set(), error: null };
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "uva-release-preflight-"));
  try {
    const init = runGitImpl(tempDir, ["init", "-q"]);
    if (!gitSucceeded(init)) return { ignored: null, error: `unable to initialize ignore evaluator: ${gitFailure(init)}` };
    const infoDir = path.join(tempDir, ".git", "info");
    await mkdir(infoDir, { recursive: true });
    await writeFile(path.join(infoDir, "exclude"), contents, "utf8");
    const input = `${candidates.join("\0")}\0`;
    const result = runGitImpl(tempDir, ["check-ignore", "--stdin", "-z"], input);
    if (result.error || (result.status !== 0 && result.status !== 1)) {
      return { ignored: null, error: `unable to evaluate .vercelignore: ${gitFailure(result)}` };
    }
    return { ignored: new Set(splitNul(result.stdout)), error: null };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

export async function evaluateIgnoredWithGit(candidates, contents) {
  return ignoredByVercelignore(candidates, contents, runGit);
}

function isEnvLike(basename) {
  return basename.startsWith(".env");
}

function isApprovedEnvExample(basename) {
  return /^\.env(?:\.[A-Za-z0-9_-]+)*\.(?:example|sample|template)$/.test(basename);
}

async function checkEnvFiles(root, vercelignoreContents, coveredDirectoryPaths, runGitImpl, evaluateIgnored) {
  const args = [
    "ls-files",
    "--cached",
    "--others",
    "-z",
    "--",
    ...uploadCandidatePathspecs(coveredDirectoryPaths),
  ];
  const listed = runGitImpl(root, args);
  if (!gitSucceeded(listed)) {
    return {
      ok: false,
      error: `unable to enumerate upload candidates: ${gitFailure(listed)}`,
    };
  }

  const candidatesBeforeIgnore = splitNul(listed.stdout).filter((candidate) => !isVercelDefaultPruned(candidate));
  const envFiles = candidatesBeforeIgnore.filter((candidate) => isEnvLike(path.posix.basename(candidate)));
  let uploadEnvFiles = envFiles;
  let ignoredEnvFileCount = 0;
  if (vercelignoreContents !== null && envFiles.length > 0) {
    const { ignored, error } = await evaluateIgnored(envFiles, vercelignoreContents);
    if (error) return { ok: false, error };
    ignoredEnvFileCount = ignored.size;
    uploadEnvFiles = envFiles.filter((candidate) => !ignored.has(candidate));
  }

  const unapprovedFiles = uploadEnvFiles.filter((candidate) => !isApprovedEnvExample(path.posix.basename(candidate)));
  const unapprovedSummary = limitedPaths(unapprovedFiles);
  return {
    ok: unapprovedFiles.length === 0,
    candidateFileCount: candidatesBeforeIgnore.length,
    envFileCount: envFiles.length,
    ignoredEnvFileCount,
    unapprovedCount: unapprovedFiles.length,
    ...(unapprovedSummary.count > 0
      ? { unapprovedFiles: unapprovedSummary.paths, unapprovedFilesTruncated: unapprovedSummary.truncated }
      : {}),
  };
}

async function checkVisualProof(root, proofPath) {
  if (proofPath === null) return { ok: true, skipped: true };
  const resolvedPath = path.resolve(root, proofPath);
  let manifest;
  try {
    manifest = JSON.parse(await readFile(resolvedPath, "utf8"));
  } catch (error) {
    return {
      ok: false,
      path: proofPath,
      error: `unable to read proof manifest as JSON: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const malformed = [];
  const views = Array.isArray(manifest.views) ? manifest.views : null;
  const consoleErrors = Array.isArray(manifest.consoleErrors) ? manifest.consoleErrors : null;
  const pageErrors = Array.isArray(manifest.pageErrors) ? manifest.pageErrors : null;
  if (!views) malformed.push("views must be an array");
  if (!consoleErrors || consoleErrors.some((entry) => typeof entry !== "string")) malformed.push("consoleErrors must be a string array");
  if (!pageErrors || pageErrors.some((entry) => typeof entry !== "string")) malformed.push("pageErrors must be a string array");

  const failingViews = views
    ? views
        .map((view, index) => ({ view, index }))
        .filter(({ view }) => !view || view.ok !== true)
        .map(({ view, index }) => (view && typeof view.id === "string" ? view.id : `views[${index}]`))
    : [];
  const ok =
    malformed.length === 0 &&
    failingViews.length === 0 &&
    (consoleErrors?.length ?? 0) === 0 &&
    (pageErrors?.length ?? 0) === 0;
  return {
    ok,
    path: proofPath,
    failingViewCount: failingViews.length,
    consoleErrorCount: consoleErrors?.length ?? 0,
    pageErrorCount: pageErrors?.length ?? 0,
    ...(failingViews.length > 0 ? { failingViews: failingViews.slice(0, MAX_REPORTED_PATHS) } : {}),
    ...(malformed.length > 0 ? { malformed } : {}),
  };
}

const MIB = 1024 * 1024;

export const PERF_GATE_THRESHOLDS = Object.freeze({
  drawCalls: 300,
  triangles: 600000,
  startupMedianMs: 2000,
  networkEncodedBytes: Math.floor(2.2 * MIB),
  worldParseMs: 150,
  manualHighMedianFrameMs: 33.3,
  manualHighP95FrameMs: 17,
  autoMedianFrameMs: 20,
  autoP95FrameMs: 17,
  autoFinalWindowMs: 2000,
  movementDisplacementMeters: 35,
  movementP95MedianRatio: 1.5,
  movementMaxFrameMs: 100,
  finalHeapBytes: 150 * MIB,
  postWarmupHeapGrowthBytes: 25 * MIB,
  textures: 8,
  textureShadowMemoryBytes: 24 * MIB,
  finalFiveSecondTransitionCount: 2,
});

export const PERF_REQUIRED_STATIC_PROBE_IDS = Object.freeze([
  "rotunda-overview",
  "lawn-center",
  "west-grounds",
  "south-grounds",
  "vegetation-close",
  "corner-university-streetwall",
  "mccormick-dorm-court",
]);

export const PERF_REQUIRED_MOVEMENT_IDS = Object.freeze([
  "moving-lawn-sprint",
  "traversal-corner-streetwall",
  "traversal-mccormick-court",
]);

export const PERF_GATE_CALIBRATION_STATUS = "uncalibrated-provisional-transitional-backstop-not-final-release-proof";

const KNOWN_SOFTWARE_RENDERER_PATTERN = /swiftshader|llvmpipe|software rasteri[sz]er|software render(?:er|ing)?|basic rasteri[sz]er|basic render driver/i;

export function isKnownSoftwareRenderer(renderer) {
  return typeof renderer === "string" && KNOWN_SOFTWARE_RENDERER_PATTERN.test(renderer);
}

function perfIsRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function perfObject(value, path, malformed) {
  if (!perfIsRecord(value)) {
    malformed.push(`${path} must be an object`);
    return null;
  }
  return value;
}

function perfNumber(value, path, malformed) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    malformed.push(`${path} must be a finite number`);
    return null;
  }
  return value;
}

function perfInteger(value, path, malformed) {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    malformed.push(`${path} must be an integer`);
    return null;
  }
  return value;
}

function perfBoolean(value, path, malformed) {
  if (typeof value !== "boolean") {
    malformed.push(`${path} must be a boolean`);
    return null;
  }
  return value;
}

function perfString(value, path, malformed, { nonempty = false } = {}) {
  if (typeof value !== "string" || (nonempty && value.length === 0)) {
    malformed.push(`${path} must be a${nonempty ? " nonempty" : ""} string`);
    return null;
  }
  return value;
}

function perfStringArray(value, path, malformed) {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
    malformed.push(`${path} must be a string array`);
    return null;
  }
  return value;
}

function percentileOf(sorted, fraction) {
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1));
  return sorted[index];
}

function frameStatsFromSamples(samples) {
  const clean = samples.filter((value) => typeof value === "number" && Number.isFinite(value) && value > 0);
  if (clean.length === 0) return null;
  const sorted = [...clean].sort((a, b) => a - b);
  return {
    count: sorted.length,
    meanMs: sorted.reduce((sum, value) => sum + value, 0) / sorted.length,
    medianMs: percentileOf(sorted, 0.5),
    p95Ms: percentileOf(sorted, 0.95),
    maxMs: sorted[sorted.length - 1],
  };
}

function trailingWindowSamples(samples, windowMs) {
  const selected = [];
  let covered = 0;
  for (let index = samples.length - 1; index >= 0; index -= 1) {
    const value = samples[index];
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) continue;
    selected.push(value);
    covered += value;
    if (covered >= windowMs) break;
  }
  return selected;
}

function validateRenderSection(renderValue, path, malformed, failures) {
  const render = perfObject(renderValue, path, malformed);
  if (!render) return;
  if (render.available !== true) {
    failures.push(`${path}: renderer info unavailable${typeof render.reason === "string" ? ` (${render.reason})` : ""}`);
    return;
  }
  const drawCalls = perfNumber(render.drawCalls, `${path}.drawCalls`, malformed);
  const triangles = perfNumber(render.triangles, `${path}.triangles`, malformed);
  const textures = perfNumber(render.textures, `${path}.textures`, malformed);
  if (drawCalls !== null && drawCalls > PERF_GATE_THRESHOLDS.drawCalls) {
    failures.push(`${path}.drawCalls ${drawCalls} exceeds ${PERF_GATE_THRESHOLDS.drawCalls}`);
  }
  if (triangles !== null && triangles > PERF_GATE_THRESHOLDS.triangles) {
    failures.push(`${path}.triangles ${triangles} exceeds ${PERF_GATE_THRESHOLDS.triangles}`);
  }
  if (textures !== null && textures > PERF_GATE_THRESHOLDS.textures) {
    failures.push(`${path}.textures ${textures} exceeds ${PERF_GATE_THRESHOLDS.textures}`);
  }
  const memoryEstimate = perfObject(render.memoryEstimate, `${path}.memoryEstimate`, malformed);
  if (memoryEstimate) {
    const totalBytes = perfNumber(memoryEstimate.totalBytes, `${path}.memoryEstimate.totalBytes`, malformed);
    if (totalBytes !== null && totalBytes > PERF_GATE_THRESHOLDS.textureShadowMemoryBytes) {
      failures.push(
        `${path}.memoryEstimate.totalBytes ${Math.round(totalBytes / MIB)} MiB exceeds ${Math.round(PERF_GATE_THRESHOLDS.textureShadowMemoryBytes / MIB)} MiB`,
      );
    }
  }
}

function validateZeroLongTasks(longTasksValue, countValue, path, malformed, failures) {
  const count = countValue !== undefined ? countValue : longTasksValue?.count;
  const parsed = perfInteger(count, `${path}.count`, malformed);
  if (parsed !== null && parsed > 0) failures.push(`${path} records ${parsed} long task(s) during a post-warmup sample window`);
}

function validateConsoleSummary(consoleValue, path, malformed, failures) {
  const consoleSummary = perfObject(consoleValue, path, malformed);
  if (!consoleSummary) return;
  for (const key of ["errorCount", "consoleErrorCount", "pageErrorCount"]) {
    const value = perfInteger(consoleSummary[key], `${path}.${key}`, malformed);
    if (value !== null && value !== 0) failures.push(`${path}.${key} is ${value}, expected zero`);
  }
}

function sameStringList(left, right) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function validateHostProvenance(hostValue, path, malformed) {
  const host = perfObject(hostValue, path, malformed);
  if (!host) return { platform: null };

  let platform = null;
  const osInfo = perfObject(host.os, `${path}.os`, malformed);
  if (osInfo) {
    platform = perfString(osInfo.platform, `${path}.os.platform`, malformed, { nonempty: true });
    perfString(osInfo.release, `${path}.os.release`, malformed, { nonempty: true });
    perfString(osInfo.arch, `${path}.os.arch`, malformed, { nonempty: true });
    if (osInfo.version !== null && typeof osInfo.version !== "string") malformed.push(`${path}.os.version must be a string or null`);
  }

  const cpu = perfObject(host.cpu, `${path}.cpu`, malformed);
  if (cpu) {
    perfString(cpu.model, `${path}.cpu.model`, malformed, { nonempty: true });
    const logicalProcessors = perfInteger(cpu.logicalProcessors, `${path}.cpu.logicalProcessors`, malformed);
    if (logicalProcessors !== null && logicalProcessors < 1) malformed.push(`${path}.cpu.logicalProcessors must be positive`);
  }

  const memory = perfObject(host.memory, `${path}.memory`, malformed);
  if (memory) {
    const totalBytes = perfNumber(memory.totalBytes, `${path}.memory.totalBytes`, malformed);
    if (totalBytes !== null && totalBytes <= 0) malformed.push(`${path}.memory.totalBytes must be positive`);
  }

  if (host.machineLabel !== null && typeof host.machineLabel !== "string") malformed.push(`${path}.machineLabel must be a string or null`);
  return { platform };
}


const RELEASE_GPU_PROFILES = Object.freeze({
  win32: Object.freeze({
    gpuBackend: "d3d11",
    webglBackend: "d3d11",
    launchArgs: Object.freeze(["--use-angle=d3d11", "--ignore-gpu-blocklist"]),
    ignoreDefaultArgs: Object.freeze(["--disable-gpu"]),
    label: "real-GPU D3D11 on Windows",
  }),
  linux: Object.freeze({
    gpuBackend: "nvidia-vulkan",
    webglBackend: "vulkan",
    launchArgs: Object.freeze(["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"]),
    ignoreDefaultArgs: Object.freeze([]),
    label: "real-GPU NVIDIA Vulkan on Linux",
  }),
});

function releaseGpuProfileForPlatform(platform) {
  return RELEASE_GPU_PROFILES[platform] ?? null;
}

function validateBrowserExecutionProvenance(browser, path, hostPlatform, malformed, failures) {
  const provenance = { gpuBackend: null, webglBackend: null, softwareRenderer: null };
  const launch = perfObject(browser.launch, `${path}.launch`, malformed);
  if (launch) {
    const headless = perfBoolean(launch.headless, `${path}.launch.headless`, malformed);
    const gpuBackend = perfString(launch.gpuBackend, `${path}.launch.gpuBackend`, malformed, { nonempty: true });
    if (gpuBackend !== null) {
      if (!["default", "d3d11", "nvidia-egl", "nvidia-vulkan"].includes(gpuBackend)) malformed.push(`${path}.launch.gpuBackend must be a supported Chromium GPU backend`);
      else provenance.gpuBackend = gpuBackend;
    }
    const args = perfStringArray(launch.args, `${path}.launch.args`, malformed);
    const ignoreDefaultArgs = perfStringArray(launch.ignoreDefaultArgs, `${path}.launch.ignoreDefaultArgs`, malformed);
    if (headless !== null && typeof browser.headless === "boolean" && headless !== browser.headless) {
      failures.push(`${path}.launch.headless does not match metrics.browser.headless`);
    }
    const profile = releaseGpuProfileForPlatform(hostPlatform);
    if (
      profile !== null &&
      gpuBackend === profile.gpuBackend &&
      headless === true &&
      args !== null &&
      ignoreDefaultArgs !== null
    ) {
      if (!sameStringList(args, [...profile.launchArgs]) || !sameStringList(ignoreDefaultArgs, [...profile.ignoreDefaultArgs])) {
        failures.push(`${path}.launch does not record the required ${profile.gpuBackend} headless Chromium arguments`);
      }
    }
  }

  const webgl = perfObject(browser.webgl, `${path}.webgl`, malformed);
  if (webgl) {
    const available = perfBoolean(webgl.available, `${path}.webgl.available`, malformed);
    const vendor = perfString(webgl.vendor, `${path}.webgl.vendor`, malformed, { nonempty: true });
    const renderer = perfString(webgl.renderer, `${path}.webgl.renderer`, malformed, { nonempty: true });
    perfString(webgl.version, `${path}.webgl.version`, malformed, { nonempty: true });
    const backend = perfString(webgl.backend, `${path}.webgl.backend`, malformed, { nonempty: true });
    const softwareRenderer = perfBoolean(webgl.softwareRenderer, `${path}.webgl.softwareRenderer`, malformed);
    if (webgl.error !== null && typeof webgl.error !== "string") malformed.push(`${path}.webgl.error must be a string or null`);
    if (backend !== null) provenance.webglBackend = backend;
    if (softwareRenderer !== null) provenance.softwareRenderer = softwareRenderer;
    if (available !== true) {
      failures.push(`${path}.webgl provenance is unavailable${webgl.error ? ` (${String(webgl.error)})` : ""}`);
    }
    if (vendor !== null && renderer !== null) {
      const knownSoftwareRenderer = isKnownSoftwareRenderer(renderer);
      if (knownSoftwareRenderer || softwareRenderer === true) {
        failures.push(`frame-time evidence used a software renderer (${renderer})`);
      }
    } else if (softwareRenderer === true) {
      failures.push("frame-time evidence used a software renderer");
    }
  }
  return provenance;
}

function qualityIsHigh(result) {
  return result?.available === true && result.status?.activeLevel === "high" && Math.abs((result.status?.resolutionScale ?? 0) - 1) <= 0.0005;
}

function qualityStateValid(result) {
  return result?.available === true &&
    typeof result.status?.activeLevel === "string" &&
    ["low", "medium", "high"].includes(result.status.activeLevel) &&
    typeof result.status?.resolutionScale === "number" &&
    result.status.resolutionScale >= 0.58 &&
    result.status.resolutionScale <= 1;
}

function validateFinalQualityBehavior(movement, movementPath, qualityMode, malformed, failures) {
  const quality = perfObject(movement.quality, `${movementPath}.quality`, malformed);
  if (!quality) return;
  if (!qualityStateValid(quality.before) || !qualityStateValid(quality.after)) {
    failures.push(`${movementPath}.quality does not expose valid active-level/resolution-scale states before and after`);
  }
  const transitions = Array.isArray(quality.transitions) ? quality.transitions : null;
  if (!transitions) malformed.push(`${movementPath}.quality.transitions must be an array`);
  const series = Array.isArray(quality.series) ? quality.series : null;
  if (!series || series.length < 2) malformed.push(`${movementPath}.quality.series must contain at least two monotonic samples`);
  else {
    for (let index = 1; index < series.length; index += 1) {
      if ((series[index]?.atMs ?? -1) < (series[index - 1]?.atMs ?? 0)) {
        malformed.push(`${movementPath}.quality.series atMs values must be monotonic`);
        break;
      }
    }
  }
  if (qualityMode === "high") {
    if (!qualityIsHigh(quality.before) || !qualityIsHigh(quality.after)) failures.push(`${movementPath} fixed-high quality did not remain active high at resolution scale 1`);
    if (transitions && transitions.length !== 0) failures.push(`${movementPath} fixed-high quality had ${transitions.length} transition(s)`);
    return;
  }
  if (!transitions) return;
  const duration = typeof movement.movementMs === "number" ? movement.movementMs : 0;
  const finalFive = transitions.filter((transition) => typeof transition.atMs === "number" && transition.atMs >= duration - 5000);
  const directions = new Set(finalFive.map((transition) => transition.direction).filter((direction) => direction === "upgrade" || direction === "downgrade"));
  if (directions.size > 1) failures.push(`${movementPath} reverses effective quality direction during the final five seconds`);
  const finalTwo = transitions.filter((transition) => typeof transition.atMs === "number" && transition.atMs >= duration - 2000);
  if (finalTwo.some((transition) => transition.direction !== "neutral")) failures.push(`${movementPath} has a non-neutral quality transition during the final two seconds`);
}

function perfObserverEntryHealthy(value) {
  return perfIsRecord(value) && (value.observing === true || (typeof value.error === "string" && value.error.length > 0));
}

function validatePerfProductionProvenance(attribution, malformed, failures) {
  const production = perfObject(attribution.productionAttribution, "metrics.metrics.attribution.productionAttribution", malformed);
  if (!production) return "missing";
  const activation = production.activation;
  if (!perfIsRecord(activation) || (activation.requested !== "off" && activation.requested !== "ring" && activation.requested !== "timing") || activation.defaultOff !== true) {
    malformed.push("schema-v3 production attribution activation provenance must preserve off/ring/timing and default-off semantics");
    return "missing";
  }
  if (activation.requested !== "off" || production.enabled === true) {
    failures.push("production attribution is enabled, so this artifact is explicit attribution evidence and cannot be used as strict release-frequency evidence");
  }
  if (!perfIsRecord(production.ring) || !Number.isInteger(production.ring.capacity) || !Number.isInteger(production.ring.capturedSamples) || !Number.isInteger(production.ring.overflowDroppedSamplesDelta)) {
    malformed.push("schema-v3 production attribution ring provenance must preserve capacity/sample/overflow semantics");
  }
  if (!Array.isArray(production.counterIds) || PRODUCTION_COUNTER_IDS.some((counter) => !production.counterIds.includes(counter))) {
    malformed.push("schema-v3 production attribution counterIds are incomplete");
  }
  if (!perfIsRecord(production.counterSemantics) || PRODUCTION_COUNTER_IDS.some((counter) => typeof production.counterSemantics[counter] !== "string")) {
    malformed.push("schema-v3 production attribution counterSemantics are incomplete");
  }
  if (!perfIsRecord(production.unavailablePhases) || Object.values(production.unavailablePhases).some((reason) => typeof reason !== "string" || reason.length === 0)) {
    malformed.push("schema-v3 production unavailable phases must remain explicit");
  }
  if (!Array.isArray(production.phaseIds) || PRODUCTION_PHASE_IDS.some((phase) => !production.phaseIds.includes(phase))) {
    malformed.push("schema-v3 production attribution phaseIds are incomplete");
  }
  if (!Array.isArray(production.windows)) malformed.push("schema-v3 production attribution per-window join health is missing");
  return activation.requested;
}

function validateMovementProductionAttribution(movement, movementPath, requested, malformed, failures) {
  const production = movement.frame?.frameAttribution?.production;
  if (!perfIsRecord(production)) {
    malformed.push(`${movementPath}.frameAttribution.production evidence is missing`);
    return;
  }
  if (!perfIsRecord(production.activation) || production.activation.requested !== requested) {
    malformed.push(`${movementPath}.frameAttribution.production activation does not match run-level provenance`);
  }
  const state = production.state;
  if (!perfIsRecord(state) || state.schemaVersion !== 1 || state.kind !== "uva-production-perf-attribution" || typeof state.enabled !== "boolean" || !Number.isInteger(state.capacity) || !Number.isInteger(state.ringSamples) || !Number.isInteger(state.totalFramesRecorded) || !Number.isInteger(state.overflowDroppedSamples)) {
    malformed.push(`${movementPath}.frameAttribution.production state does not preserve schema-v1 ring metadata`);
  }
  if (!Array.isArray(production.samples) || production.samples.some((sample) => !validProductionAttributionSample(sample))) {
    malformed.push(`${movementPath}.frameAttribution.production samples must satisfy the schema-v1 ring contract`);
  } else if (production.samples.some((sample, sampleIndex) => sampleIndex > 0 && (sample.frameIndex <= production.samples[sampleIndex - 1].frameIndex || sample.rafTimestampMs < production.samples[sampleIndex - 1].rafTimestampMs))) {
    malformed.push(`${movementPath}.frameAttribution.production samples must remain ordered oldest-to-newest`);
  }
  if (!Array.isArray(production.joinedFrames) || !perfIsRecord(production.joinHealth)) {
    malformed.push(`${movementPath}.frameAttribution.production joinedFrames/joinHealth evidence is missing`);
  }
  if (!perfIsRecord(production.capture) || !Number.isInteger(production.capture.capacity) || !Number.isInteger(production.capture.samples) || !Number.isInteger(production.capture.overflowDroppedSamplesDelta)) {
    malformed.push(`${movementPath}.frameAttribution.production capture does not preserve ring capacity/sample/overflow semantics`);
  }
  if (!perfIsRecord(production.unavailablePhases) || Object.keys(production.unavailablePhases).length === 0) {
    malformed.push(`${movementPath}.frameAttribution.production unavailable phases must remain explicit`);
  }
  if (requested === "off") {
    if (production.enabled === true || state?.enabled === true || (Array.isArray(production.samples) && production.samples.length !== 0)) {
      failures.push(`${movementPath} is contaminated by production attribution while strict frequency evidence requires it off`);
    }
    if (production.joinHealth?.status !== "disabled" && production.joinHealth?.status !== "unavailable") {
      malformed.push(`${movementPath}.frameAttribution.production joinHealth must be explicitly disabled or unavailable when off`);
    }
  }
  const dropouts = Array.isArray(movement.dropouts) ? movement.dropouts : [];
  dropouts.forEach((dropout, dropoutIndex) => {
    if (!perfIsRecord(dropout?.overlaps?.production)) malformed.push(`${movementPath}.dropouts[${dropoutIndex}] lacks per-dropout production-evidence overlap`);
  });
}

function validatePerfSchemaV3Attribution(metrics, malformed, failures) {
  const attribution = perfObject(metrics.metrics?.attribution, "metrics.metrics.attribution", malformed);
  if (!attribution) return;
  if (typeof attribution.instrumentationVersion !== "string" || attribution.instrumentationVersion.length === 0) malformed.push("metrics.metrics.attribution.instrumentationVersion must be a nonempty string");
  const observerHealth = perfObject(attribution.observerHealth, "metrics.metrics.attribution.observerHealth", malformed);
  if (observerHealth) {
    if (observerHealth.performanceObserverAvailable !== true) failures.push("schema-v3 PerformanceObserver is unavailable");
    if (!Array.isArray(observerHealth.supportedEntryTypes)) malformed.push("schema-v3 observerHealth.supportedEntryTypes must be an array");
    for (const key of ["longtask", "longAnimationFrame", "event"]) {
      if (!perfObserverEntryHealthy(observerHealth[key])) failures.push(`schema-v3 ${key} observer is neither observing nor explicitly unavailable`);
    }
  }
  const trace = perfObject(attribution.trace, "metrics.metrics.attribution.trace", malformed);
  if (trace) {
    if (typeof trace.enabled !== "boolean" || typeof trace.profile !== "string" || !Array.isArray(trace.categories)) malformed.push("schema-v3 trace provenance must include enabled/profile/categories");
    if (!perfIsRecord(trace.clockSync)) malformed.push("schema-v3 trace clockSync health is missing");
  }
  if (!perfIsRecord(attribution.automationTimeline) || typeof attribution.automationTimeline.entryCount !== "number") malformed.push("schema-v3 automationTimeline health is incomplete");
  const hostMonitor = attribution.hostMonitor;
  if (!perfIsRecord(hostMonitor) || typeof hostMonitor.available !== "boolean" || (hostMonitor.available === false && typeof hostMonitor.reason !== "string")) {
    malformed.push("schema-v3 hostMonitor availability must be explicit");
  }
  const requestedProductionAttribution = validatePerfProductionProvenance(attribution, malformed, failures);

  const movements = Array.isArray(metrics.movements) ? metrics.movements : [];
  movements.forEach((movement, index) => {
    const movementPath = `metrics.movements[${index}]`;
    if (!perfIsRecord(movement)) return;
    validateMovementProductionAttribution(movement, movementPath, requestedProductionAttribution, malformed, failures);
    if (!Array.isArray(movement.longAnimationFrames)) malformed.push(`${movementPath}.longAnimationFrames must be an array`);
    if (!Array.isArray(movement.eventTiming)) malformed.push(`${movementPath}.eventTiming must be an array`);
    if (!Array.isArray(movement.dropouts)) malformed.push(`${movementPath}.dropouts must be an array`);
    else {
      const over33 = movement.frame?.framesOver33ms;
      if (typeof over33 === "number" && movement.dropouts.length !== over33) failures.push(`${movementPath} must classify every frame over 33 ms`);
      movement.dropouts.forEach((dropout, dropoutIndex) => {
        const category = dropout?.classification?.category;
        if (typeof category !== "string" || category === "host-noise" || typeof dropout?.classification?.confidence !== "string" || typeof dropout?.classification?.releaseMeaning !== "string" || !Array.isArray(dropout?.classification?.reasons)) {
          malformed.push(`${movementPath}.dropouts[${dropoutIndex}] lacks a valid non-host-noise classification`);
        }
      });
    }
    if (!perfIsRecord(movement.automation) || !Array.isArray(movement.automation.entries)) malformed.push(`${movementPath}.automation.entries must be an array`);
    if (!perfIsRecord(movement.trace) || typeof movement.trace.enabled !== "boolean" || typeof movement.trace.profile !== "string" || !Array.isArray(movement.trace.categories) || !perfIsRecord(movement.trace.clockSync)) {
      malformed.push(`${movementPath}.trace provenance is incomplete`);
    } else if (movement.trace.enabled === true) {
      const health = perfIsRecord(movement.trace.health) ? movement.trace.health : {};
      const explicitFailure = typeof movement.trace.error === "string" || typeof health.streamReadError === "string" || typeof health.parseError === "string" || health.tracingCompleteTimedOut === true;
      if (typeof movement.trace.artifactPath !== "string" && !explicitFailure) failures.push(`${movementPath} tracing is enabled but neither artifact nor explicit failure is present`);
      const fit = movement.trace.clockSync.fit;
      if (typeof movement.trace.error !== "string" && (!perfIsRecord(fit) || typeof fit.status !== "string" || (fit.status !== "fitted-cdp-performance-metric" && typeof fit.reason !== "string"))) {
        malformed.push(`${movementPath}.trace clock-sync fit lacks a status or explicit unavailable reason`);
      }
    }
    if (!perfIsRecord(movement.frame?.frameAttribution) || !perfIsRecord(movement.frame.frameAttribution.memory)) malformed.push(`${movementPath}.frameAttribution.memory evidence is missing`);
    if (!Array.isArray(movement.frame?.renderWorkload?.resource)) malformed.push(`${movementPath}.frame.renderWorkload.resource series is missing`);
    if (movement.kind === "kinematic-traversal") {
      if (!perfIsRecord(movement.traversalPrewarm)) {
        failures.push(`${movementPath}.traversalPrewarm is missing`);
      } else {
        const prewarm = movement.traversalPrewarm;
        if (prewarm.measured !== false) failures.push(`${movementPath}.traversalPrewarm must remain unmeasured warmup evidence`);
        if (prewarm.enabled !== true) failures.push(`${movementPath}.traversalPrewarm must be enabled for release evidence`);
        if (prewarm.status !== "executed") failures.push(`${movementPath}.traversalPrewarm must have executed cleanly`);
        if (prewarm.resetApplied !== true) failures.push(`${movementPath}.traversalPrewarm reset evidence is missing or false`);
        if (!Number.isFinite(prewarm.settleMs)) failures.push(`${movementPath}.traversalPrewarm settle evidence is missing`);
        if (prewarm.error !== null || prewarm.failedTeleportCount !== 0) failures.push(`${movementPath}.traversalPrewarm contains warmup execution errors`);
      }
    }
  });
}

async function validatePerformanceArtifact(root, perfPath, expectedSha) {
  const resolvedPath = path.resolve(root, perfPath);
  let report;
  try {
    report = JSON.parse(await readFile(resolvedPath, "utf8"));
  } catch (error) {
    return { ok: false, path: perfPath, error: `unable to read performance report as JSON: ${error instanceof Error ? error.message : String(error)}`, failures: [], malformed: [] };
  }
  const malformed = [];
  const failures = [];
  const top = perfObject(report, "report", malformed);
  if (!top) return { ok: false, path: perfPath, malformed, failures, failureCount: 0, malformedCount: malformed.length };
  if (top.kind !== "uva-perf-report") malformed.push("report.kind must be uva-perf-report");
  if (top.schemaVersion !== 2 && top.schemaVersion !== 3) malformed.push(`report.schemaVersion must be 2 or 3; schema v1 artifacts are legacy diagnostics and are explicitly rejected (got ${String(top.schemaVersion)})`);
  if (top.status !== "ok") failures.push(`report.status is ${String(top.status)}, expected ok`);
  if (top.validation?.complete !== true) failures.push("report.validation.complete is false; invalid runs must be rerun, not averaged away");
  if (top.evidence?.class !== "production-preview-real-gpu") failures.push(`evidence class ${String(top.evidence?.class)} is not production-preview-real-gpu release evidence`);

  const run = perfObject(top.run, "report.run", malformed);
  if (run) {
    const git = perfObject(run.git, "report.run.git", malformed);
    if (git) {
      if (typeof git.sha !== "string" || !/^[0-9a-f]{40}$/.test(git.sha)) malformed.push("report.run.git.sha must be a 40-character hex SHA");
      else if (git.sha !== expectedSha) failures.push(`performance evidence SHA ${git.sha} does not match expected ${expectedSha}`);
      if (git.dirty !== false) failures.push("performance evidence was produced from a dirty worktree");
    }
    if (run.attached !== false) failures.push("performance evidence must come from a harness-managed production preview, not --attach");
    const build = perfObject(run.build, "report.run.build", malformed);
    if (build) {
      if (build.production !== true) failures.push("performance evidence must come from a production build");
      if (build.preview !== true) failures.push("performance evidence must come from a harness-managed production preview");
      if (build.skipBuild !== false) failures.push("performance evidence must be produced without --skip-build");
    }
  }

  let gpuBackend = null;
  let webglBackend = null;
  let softwareRenderer = null;
  let qualityMode = null;
  let requestedGpuBackend = null;
  const workload = perfObject(top.workload, "report.workload", malformed);
  if (workload) {
    if (typeof workload.gpuBackend === "string") requestedGpuBackend = workload.gpuBackend;
    if (!["default", "d3d11", "nvidia-egl", "nvidia-vulkan"].includes(String(workload.gpuBackend))) malformed.push("report.workload.gpuBackend must be a supported Chromium GPU backend");
    const expectedWorkload = { warmupMs: 4000, sampleMs: 4000, settleMs: 1000, movementMs: 9000 };
    for (const [key, expected] of Object.entries(expectedWorkload)) {
      if (workload[key] !== expected) failures.push(`report.workload.${key} must be ${expected}, got ${String(workload[key])}`);
    }
  }

  const metrics = perfObject(top.metrics, "report.metrics", malformed);
  if (metrics) {
    if (top.schemaVersion === 3) validatePerfSchemaV3Attribution(metrics, malformed, failures);
    const host = validateHostProvenance(metrics.host, "metrics.host", malformed);
    const gpuProfile = releaseGpuProfileForPlatform(host.platform);
    if (gpuProfile === null) failures.push(`release evidence scope is desktop Windows or Linux; host platform must be win32 or linux, got ${String(host.platform)}`);
    const browser = perfObject(metrics.browser, "metrics.browser", malformed);
    if (browser) {
      if (!/chrom/i.test(String(browser.name ?? ""))) failures.push(`browser ${String(browser.name)} is not Chromium-based`);
      const execution = validateBrowserExecutionProvenance(browser, "metrics.browser", host.platform, malformed, failures);
      gpuBackend = execution.gpuBackend;
      webglBackend = execution.webglBackend;
      softwareRenderer = execution.softwareRenderer;
      if (gpuProfile !== null) {
        if (requestedGpuBackend !== gpuProfile.gpuBackend) failures.push(`release performance evidence must request Chromium GPU backend ${gpuProfile.gpuBackend} for ${host.platform}`);
        if (gpuBackend !== gpuProfile.gpuBackend || webglBackend !== gpuProfile.webglBackend) failures.push(`release evidence must use ${gpuProfile.label} (launch ${String(gpuBackend)}, WebGL ${String(webglBackend)})`);
      }
      if (softwareRenderer !== false) failures.push("softwareRenderer must be explicitly false for real-GPU release evidence");
    }
    const viewport = perfObject(metrics.viewport, "metrics.viewport", malformed);
    if (viewport && (viewport.width !== 1280 || viewport.height !== 720 || viewport.deviceScaleFactor !== 1)) failures.push("release evidence viewport must be exactly 1280x720 at deviceScaleFactor 1");
    const quality = perfObject(metrics.quality, "metrics.quality", malformed);
    if (quality) {
      if (quality.requested !== "auto" && quality.requested !== "high") malformed.push("metrics.quality.requested must be auto or high");
      else qualityMode = quality.requested;
      if (quality.seededBeforeBoot !== true) failures.push("quality preference was not seeded before app boot");
      if (qualityMode === "high" && (!qualityIsHigh(quality.initial) || !qualityIsHigh(quality.final))) failures.push("fixed-high run did not remain active high at resolution scale 1");
    }
    validateConsoleSummary(metrics.console, "metrics.console", malformed, failures);
    validateRenderSection(metrics.render, "metrics.render", malformed, failures);

    const startup = perfObject(metrics.startup, "metrics.startup", malformed);
    if (startup) {
      const startupMs = perfNumber(startup.startupMs, "metrics.startup.startupMs", malformed);
      if (startupMs !== null && startupMs > PERF_GATE_THRESHOLDS.startupMedianMs) failures.push(`median startup ${startupMs.toFixed(0)} ms exceeds provisional backstop ${PERF_GATE_THRESHOLDS.startupMedianMs} ms`);
      if (startup.measurementCount !== 5) failures.push("startup.measurementCount must be exactly 5");
    }
    const network = perfObject(metrics.network, "metrics.network", malformed);
    if (network) {
      const encoded = perfNumber(network.totalEncodedBytes, "metrics.network.totalEncodedBytes", malformed);
      if (encoded !== null && encoded > PERF_GATE_THRESHOLDS.networkEncodedBytes) failures.push(`encoded network bytes exceed provisional backstop ${PERF_GATE_THRESHOLDS.networkEncodedBytes}`);
    }
    const world = perfObject(metrics.world, "metrics.world", malformed);
    if (world) {
      const parseMs = perfNumber(world.parseMs, "metrics.world.parseMs", malformed);
      if (parseMs !== null && parseMs > PERF_GATE_THRESHOLDS.worldParseMs) failures.push(`world parse exceeds provisional backstop ${PERF_GATE_THRESHOLDS.worldParseMs} ms`);
    }
    const memory = perfObject(metrics.memory, "metrics.memory", malformed);
    if (memory) {
      const heap = perfNumber(memory.usedJSHeapSizeBytes, "metrics.memory.usedJSHeapSizeBytes", malformed);
      if (heap !== null && heap > PERF_GATE_THRESHOLDS.finalHeapBytes) failures.push(`final JS heap exceeds provisional backstop ${PERF_GATE_THRESHOLDS.finalHeapBytes / MIB} MiB`);
    }

    const probes = Array.isArray(metrics.probes) ? metrics.probes : null;
    if (!probes) malformed.push("metrics.probes must be an array");
    const probeIds = [];
    if (probes) {
      probes.forEach((probe, index) => {
        const probePath = `metrics.probes[${index}]`;
        if (!perfIsRecord(probe)) { malformed.push(`${probePath} must be an object`); return; }
        if (typeof probe.id === "string") probeIds.push(probe.id);
        if (probe.camera?.applied !== true) failures.push(`${probePath}: viewpoint camera was not applied`);
        validateRenderSection(probe.render, `${probePath}.render`, malformed, failures);
        validateZeroLongTasks(probe.longTasks, probe.longTaskCount, `${probePath}.longTasks`, malformed, failures);
        validateConsoleSummary(probe.console, `${probePath}.console`, malformed, failures);
        const frame = perfObject(probe.frame, `${probePath}.frame`, malformed);
        if (frame) {
          if ((probe.frame.samples ?? 0) < 120) failures.push(`${probePath}.frame.samples must be at least 120`);
          const p95 = perfNumber(frame.p95FrameMs, `${probePath}.frame.p95FrameMs`, malformed);
          const over33 = perfInteger(frame.framesOver33ms, `${probePath}.frame.framesOver33ms`, malformed);
          if (qualityMode === "high") {
            if (p95 !== null && p95 > 17) failures.push(`${probePath} p95 frame ${p95.toFixed(2)} ms exceeds 17.0 ms fixed-high viability gate`);
            if (over33 !== null && over33 !== 0) failures.push(`${probePath} records ${over33} frame(s) over 33 ms`);
          }
        }
        if (qualityMode === "high" && (!qualityIsHigh(probe.quality?.before) || !qualityIsHigh(probe.quality?.after))) failures.push(`${probePath} fixed-high quality did not remain high at resolution scale 1`);
      });
      if (!sameStringList([...probeIds].sort(), [...PERF_REQUIRED_STATIC_PROBE_IDS].sort())) failures.push(`static probe set must be exactly ${PERF_REQUIRED_STATIC_PROBE_IDS.join(",")}`);
    }

    const movements = Array.isArray(metrics.movements) ? metrics.movements : null;
    if (!movements) malformed.push("metrics.movements must be an array");
    const movementIds = [];
    if (movements) {
      movements.forEach((movement, index) => {
        const movementPath = `metrics.movements[${index}]`;
        if (!perfIsRecord(movement)) { malformed.push(`${movementPath} must be an object`); return; }
        if (typeof movement.id === "string") movementIds.push(movement.id);
        if (movement.camera?.applied !== true) failures.push(`${movementPath}: start viewpoint camera was not applied`);
        if (movement.postWarmup !== true) failures.push(`${movementPath} must run after warmup`);
        validateZeroLongTasks(movement.longTasks, movement.longTaskCount, `${movementPath}.longTasks`, malformed, failures);
        validateConsoleSummary(movement.console, `${movementPath}.console`, malformed, failures);
        validateRenderSection(movement.render, `${movementPath}.render`, malformed, failures);
        const frame = perfObject(movement.frame, `${movementPath}.frame`, malformed);
        if (frame) {
          if ((frame.samples ?? 0) < 180) failures.push(`${movementPath}.frame.samples must be at least 180`);
          if (!Array.isArray(frame.rawSamples) || frame.rawSamples.length < 60) malformed.push(`${movementPath}.frame.rawSamples must contain at least 60 samples`);
          const p95 = perfNumber(frame.p95FrameMs, `${movementPath}.frame.p95FrameMs`, malformed);
          const over33 = perfInteger(frame.framesOver33ms, `${movementPath}.frame.framesOver33ms`, malformed);
          if (qualityMode === "high") {
            if (p95 !== null && p95 > 17) failures.push(`${movementPath} p95 frame ${p95.toFixed(2)} ms exceeds 17.0 ms fixed-high viability gate`);
            if (over33 !== null && over33 !== 0) failures.push(`${movementPath} records ${over33} frame(s) over 33 ms`);
          } else if (qualityMode === "auto" && Array.isArray(frame.rawSamples)) {
            const trailing = trailingWindowSamples(frame.rawSamples, 2000);
            const stats = frameStatsFromSamples(trailing);
            const coveredMs = trailing.reduce((sum, value) => sum + value, 0);
            if (!stats || trailing.length < 60 || coveredMs < 2000) failures.push(`${movementPath} auto final two-second window lacks at least 60 samples covering 2000 ms`);
            else if (stats.p95Ms !== null && stats.p95Ms > 17) failures.push(`${movementPath} auto final two-second p95 frame ${stats.p95Ms.toFixed(2)} ms exceeds 17.0 ms`);
          }
        }
        if (movement.id === "moving-lawn-sprint") {
          const displacement = perfNumber(movement.displacementMeters, `${movementPath}.displacementMeters`, malformed);
          if (displacement !== null && displacement < 35) failures.push(`${movementPath} displacement ${displacement.toFixed(1)} m below 35 m`);
          if (movement.input?.error) failures.push(`${movementPath} keyboard input failed: ${String(movement.input.error)}`);
        } else {
          const completion = perfNumber(movement.pathCompletionRatio, `${movementPath}.pathCompletionRatio`, malformed);
          if (completion !== null && completion < 0.98) failures.push(`${movementPath} pathCompletionRatio ${completion.toFixed(3)} below 0.98`);
          if (movement.evidenceLabel !== "kinematic-render-cost-not-collision-or-asset-streaming-proof") failures.push(`${movementPath} is missing the required kinematic evidence label`);
          if (movement.traversal?.error) failures.push(`${movementPath} traversal execution failed: ${String(movement.traversal.error)}`);
        }
        validateFinalQualityBehavior(movement, movementPath, qualityMode, malformed, failures);
      });
      if (!sameStringList([...movementIds].sort(), [...PERF_REQUIRED_MOVEMENT_IDS].sort())) failures.push(`movement route set must be exactly ${PERF_REQUIRED_MOVEMENT_IDS.join(",")}`);
    }
    const expectedPhaseCount = (probes?.length ?? 0) + (movements?.length ?? 0) + 1;
    if (!Array.isArray(metrics.phases) || metrics.phases.length !== expectedPhaseCount) failures.push("metrics.phases must contain exactly one startup phase plus one per static probe and movement/traversal");
  }

  const ok = malformed.length === 0 && failures.length === 0;
  return {
    ok,
    path: perfPath,
    qualityMode,
    gpuBackend,
    webglBackend,
    softwareRenderer,
    failureCount: failures.length,
    malformedCount: malformed.length,
    failures,
    malformed,
  };
}

async function checkPerformanceEvidence(root, perfPaths, expectedSha) {
  if (!Array.isArray(perfPaths) || perfPaths.length === 0) return { ok: true, skipped: true };
  const artifacts = [];
  for (const perfPath of perfPaths) artifacts.push(await validatePerformanceArtifact(root, perfPath, expectedSha));
  const failures = artifacts.flatMap((artifact, index) => (artifact.failures ?? []).map((failure) => `artifact ${index + 1}: ${failure}`));
  const malformed = artifacts.flatMap((artifact, index) => (artifact.malformed ?? []).map((problem) => `artifact ${index + 1}: ${problem}`));
  const modes = new Set(artifacts.filter((artifact) => artifact.ok).map((artifact) => artifact.qualityMode));
  if (!modes.has("high")) failures.push("no passing fixed-high production-preview real-GPU artifact supplied");
  if (!modes.has("auto")) failures.push("no passing auto production-preview real-GPU artifact supplied");
  const first = artifacts[0] ?? {};
  const ok = malformed.length === 0 && failures.length === 0 && artifacts.every((artifact) => artifact.ok);
  return {
    ok,
    artifactCount: artifacts.length,
    fixedHighCount: artifacts.filter((artifact) => artifact.ok && artifact.qualityMode === "high").length,
    autoCount: artifacts.filter((artifact) => artifact.ok && artifact.qualityMode === "auto").length,
    qualityMode: artifacts.length === 1 ? first.qualityMode : undefined,
    gpuBackend: first.gpuBackend,
    webglBackend: first.webglBackend,
    softwareRenderer: first.softwareRenderer,
    failureCount: failures.length,
    malformedCount: malformed.length,
    artifacts: artifacts.map((artifact) => ({ path: artifact.path, ok: artifact.ok, qualityMode: artifact.qualityMode, failureCount: artifact.failureCount, malformedCount: artifact.malformedCount })),
    ...(failures.length > 0 ? { failures: failures.slice(0, MAX_REPORTED_PATHS), failuresTruncated: failures.length > MAX_REPORTED_PATHS } : {}),
    ...(malformed.length > 0 ? { malformed: malformed.slice(0, MAX_REPORTED_PATHS), malformedTruncated: malformed.length > MAX_REPORTED_PATHS } : {}),
  };
}

async function checkPrebuiltOutput(root, requirePrebuilt) {
  if (!requirePrebuilt) return { ok: true, skipped: true };
  try {
    const outputStat = await stat(path.join(root, ".vercel", "output"));
    return {
      ok: outputStat.isDirectory(),
      path: ".vercel/output",
      exists: outputStat.isDirectory(),
    };
  } catch {
    return {
      ok: false,
      path: ".vercel/output",
      exists: false,
    };
  }
}

export async function runPreflight(root, options, dependencies = {}) {
  const runGitImpl = dependencies.runGit ?? runGit;
  const evaluateIgnored =
    dependencies.evaluateIgnored ?? ((candidates, contents) => ignoredByVercelignore(candidates, contents, runGitImpl));
  const checks = {};
  const failures = [];
  const record = (id, check) => {
    checks[id] = check;
    if (!check.ok) failures.push(id);
  };

  if (options.errors.length > 0) {
    record("arguments", { ok: false, errors: options.errors });
    return {
      schemaVersion: SCHEMA_VERSION,
      ok: false,
      failures,
      expectedSha: options.expectedSha,
      options: {
        proof: options.proof,
        perf: options.perf,
        requirePrebuilt: options.requirePrebuilt,
      },
      checks,
    };
  }

  const head = runGitImpl(root, ["rev-parse", "HEAD"]);
  const actualSha = gitSucceeded(head) ? head.stdout.trim() : null;
  record("expected-sha", {
    ok: actualSha === options.expectedSha,
    expected: options.expectedSha,
    actual: actualSha,
    ...(gitSucceeded(head) ? {} : { error: gitFailure(head) }),
  });

  const status = runGitImpl(root, ["status", "--porcelain"]);
  const statusEntries = gitSucceeded(status) ? status.stdout.split(/\r?\n/).filter((entry) => entry.length > 0) : [];
  record("clean-worktree", {
    ok: gitSucceeded(status) && statusEntries.length === 0,
    entryCount: statusEntries.length,
    ...(statusEntries.length > 0 ? { entries: statusEntries.slice(0, MAX_REPORTED_PATHS) } : {}),
    ...(gitSucceeded(status) ? {} : { error: gitFailure(status) }),
  });

  const untracked = runGitImpl(root, ["ls-files", "--others", "--exclude-standard", "-z"]);
  const untrackedPaths = gitSucceeded(untracked) ? splitNul(untracked.stdout) : [];
  record("untracked-files", {
    ok: gitSucceeded(untracked) && untrackedPaths.length === 0,
    ...limitedPaths(untrackedPaths),
    ...(gitSucceeded(untracked) ? {} : { error: gitFailure(untracked) }),
  });

  let vercelignoreContents = null;
  let coveredDirectoryPaths = [];
  try {
    vercelignoreContents = await readFile(path.join(root, ".vercelignore"), "utf8");
    const inspection = inspectVercelignore(vercelignoreContents);
    coveredDirectoryPaths = inspection.coveredDirectoryPaths;
    record("vercelignore", {
      ok: inspection.missingExclusions.length === 0,
      path: ".vercelignore",
      exists: true,
      missingExclusions: inspection.missingExclusions,
    });
  } catch {
    record("vercelignore", {
      ok: false,
      path: ".vercelignore",
      exists: false,
      missingExclusions: REQUIRED_EXCLUSIONS.map((requirement) => requirement.id),
    });
  }

  record("env-files", await checkEnvFiles(root, vercelignoreContents, coveredDirectoryPaths, runGitImpl, evaluateIgnored));
  record("visual-proof", await checkVisualProof(root, options.proof));
  record("performance-evidence", await checkPerformanceEvidence(root, options.perf, options.expectedSha));
  record("prebuilt-output", await checkPrebuiltOutput(root, options.requirePrebuilt));

  return {
    schemaVersion: SCHEMA_VERSION,
    ok: failures.length === 0,
    failures,
    expectedSha: options.expectedSha,
    options: {
      proof: options.proof,
      perf: options.perf,
      requirePrebuilt: options.requirePrebuilt,
    },
    checks,
  };
}
