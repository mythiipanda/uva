import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const SCHEMA_VERSION = 1;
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
    perf: null,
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
      const key = flag === "--expected-sha" ? "expectedSha" : flag === "--proof" ? "proof" : "perf";
      if (options[key] !== null) options.errors.push(`${flag} may only be supplied once`);
      else if (value !== null) options[key] = value;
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
  manualHighP95FrameMs: 50,
  autoMedianFrameMs: 20,
  autoP95FrameMs: 33.3,
  autoFinalWindowMs: 2000,
  movementDisplacementMeters: 20,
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
]);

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

function validateBrowserExecutionProvenance(browser, path, hostPlatform, malformed, failures) {
  const provenance = { gpuBackend: null, webglBackend: null, softwareRenderer: null };
  const launch = perfObject(browser.launch, `${path}.launch`, malformed);
  if (launch) {
    const headless = perfBoolean(launch.headless, `${path}.launch.headless`, malformed);
    const gpuBackend = perfString(launch.gpuBackend, `${path}.launch.gpuBackend`, malformed, { nonempty: true });
    if (gpuBackend !== null) {
      if (gpuBackend !== "default" && gpuBackend !== "d3d11") malformed.push(`${path}.launch.gpuBackend must be default or d3d11`);
      else provenance.gpuBackend = gpuBackend;
    }
    const args = perfStringArray(launch.args, `${path}.launch.args`, malformed);
    const ignoreDefaultArgs = perfStringArray(launch.ignoreDefaultArgs, `${path}.launch.ignoreDefaultArgs`, malformed);
    if (headless !== null && typeof browser.headless === "boolean" && headless !== browser.headless) {
      failures.push(`${path}.launch.headless does not match metrics.browser.headless`);
    }
    if (
      gpuBackend === "d3d11" &&
      headless === true &&
      hostPlatform === "win32" &&
      args !== null &&
      ignoreDefaultArgs !== null
    ) {
      const expectedArgs = ["--use-angle=d3d11", "--ignore-gpu-blocklist"];
      const expectedIgnoredDefaults = ["--disable-gpu"];
      if (!sameStringList(args, expectedArgs) || !sameStringList(ignoreDefaultArgs, expectedIgnoredDefaults)) {
        failures.push(`${path}.launch does not record the required d3d11 headless Windows Chromium arguments`);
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

async function checkPerformanceEvidence(root, perfPath, expectedSha) {
  if (perfPath === null) return { ok: true, skipped: true };
  const resolvedPath = path.resolve(root, perfPath);
  let report;
  try {
    report = JSON.parse(await readFile(resolvedPath, "utf8"));
  } catch (error) {
    return {
      ok: false,
      path: perfPath,
      error: `unable to read performance report as JSON: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const malformed = [];
  const failures = [];
  const top = perfObject(report, "report", malformed);
  if (!top) {
    return { ok: false, path: perfPath, malformed, failureCount: 0, malformedCount: malformed.length };
  }

  if (top.kind !== "uva-perf-report") malformed.push("report.kind must be uva-perf-report");
  if (top.schemaVersion !== 1) malformed.push("report.schemaVersion must be 1");
  if (top.status !== "ok") failures.push(`report.status is ${String(top.status)}, expected ok`);
  const validation = perfObject(top.validation, "report.validation", malformed);
  if (validation && validation.complete !== true) {
    failures.push("report.validation.complete is false; the measurement itself is incomplete");
  }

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
    if (build && build.production !== true) failures.push("performance evidence must come from a production build");
  }

  let gpuBackend = null;
  let webglBackend = null;
  let softwareRenderer = null;
  let workloadGpuBackend = null;
  const workload = perfObject(top.workload, "report.workload", malformed);
  if (workload) {
    const requestedBackend = perfString(workload.gpuBackend, "report.workload.gpuBackend", malformed, { nonempty: true });
    if (requestedBackend !== null) {
      if (requestedBackend !== "default" && requestedBackend !== "d3d11") malformed.push("report.workload.gpuBackend must be default or d3d11");
      else workloadGpuBackend = requestedBackend;
    }
  }

  const metrics = perfObject(top.metrics, "report.metrics", malformed);
  let qualityMode = null;
  if (metrics) {
    const host = validateHostProvenance(metrics.host, "metrics.host", malformed);
    const browser = perfObject(metrics.browser, "metrics.browser", malformed);
    if (browser) {
      if (typeof browser.name !== "string" || browser.name.length === 0) malformed.push("metrics.browser.name must be a nonempty string");
      else if (!/chrom/i.test(browser.name)) failures.push(`browser ${browser.name} is not Chromium-based`);
      if (typeof browser.version !== "string" || browser.version.length === 0) malformed.push("metrics.browser.version must be a nonempty string");
      perfBoolean(browser.headless, "metrics.browser.headless", malformed);
      const executionProvenance = validateBrowserExecutionProvenance(browser, "metrics.browser", host.platform, malformed, failures);
      gpuBackend = executionProvenance.gpuBackend;
      webglBackend = executionProvenance.webglBackend;
      softwareRenderer = executionProvenance.softwareRenderer;
    }
    if (workloadGpuBackend !== null && gpuBackend !== null && workloadGpuBackend !== gpuBackend) {
      failures.push(`workload GPU backend ${workloadGpuBackend} does not match browser launch GPU backend ${gpuBackend}`);
    }

    const quality = perfObject(metrics.quality, "metrics.quality", malformed);
    if (quality) {
      if (quality.requested !== "auto" && quality.requested !== "high") {
        malformed.push("metrics.quality.requested must be auto or high");
      } else {
        qualityMode = quality.requested;
      }
      if (quality.seededBeforeBoot !== true) failures.push("quality preference was not seeded before app boot");
    }

    validateConsoleSummary(metrics.console, "metrics.console", malformed, failures);

    const startup = perfObject(metrics.startup, "metrics.startup", malformed);
    if (startup) {
      const startupMs = perfNumber(startup.startupMs, "metrics.startup.startupMs", malformed);
      if (startupMs !== null && startupMs > PERF_GATE_THRESHOLDS.startupMedianMs) {
        failures.push(`median startup ${startupMs.toFixed(0)} ms exceeds ${PERF_GATE_THRESHOLDS.startupMedianMs} ms`);
      }
    }

    const network = perfObject(metrics.network, "metrics.network", malformed);
    if (network) {
      const encoded = perfNumber(network.totalEncodedBytes, "metrics.network.totalEncodedBytes", malformed);
      if (encoded !== null && encoded > PERF_GATE_THRESHOLDS.networkEncodedBytes) {
        failures.push(
          `encoded network bytes ${(encoded / MIB).toFixed(2)} MiB exceeds ${(PERF_GATE_THRESHOLDS.networkEncodedBytes / MIB).toFixed(1)} MiB`,
        );
      }
    }

    const world = perfObject(metrics.world, "metrics.world", malformed);
    if (world) {
      const parseMs = perfNumber(world.parseMs, "metrics.world.parseMs", malformed);
      if (parseMs !== null && parseMs > PERF_GATE_THRESHOLDS.worldParseMs) {
        failures.push(`world parse ${parseMs.toFixed(1)} ms exceeds ${PERF_GATE_THRESHOLDS.worldParseMs} ms`);
      }
    }

    const memory = perfObject(metrics.memory, "metrics.memory", malformed);
    if (memory) {
      const heap = perfNumber(memory.usedJSHeapSizeBytes, "metrics.memory.usedJSHeapSizeBytes", malformed);
      if (heap !== null && heap > PERF_GATE_THRESHOLDS.finalHeapBytes) {
        failures.push(`final JS heap ${(heap / MIB).toFixed(1)} MiB exceeds ${PERF_GATE_THRESHOLDS.finalHeapBytes / MIB} MiB`);
      }
    }

    validateRenderSection(metrics.render, "metrics.render", malformed, failures);
    const topLongTasks = perfObject(metrics.longTasks, "metrics.longTasks", malformed);
    if (topLongTasks) perfInteger(topLongTasks.count, "metrics.longTasks.count", malformed);

    const probes = Array.isArray(metrics.probes) ? metrics.probes : null;
    if (!probes) malformed.push("metrics.probes must be an array");
    const probeById = new Map();
    if (probes) {
      for (let index = 0; index < probes.length; index += 1) {
        const probePath = `metrics.probes[${index}]`;
        const probe = perfObject(probes[index], probePath, malformed);
        if (!probe) continue;
        if (typeof probe.id !== "string" || probe.id.length === 0) malformed.push(`${probePath}.id must be a nonempty string`);
        else probeById.set(probe.id, probe);
        if (probe.camera?.applied !== true) failures.push(`${probePath}: viewpoint camera was not applied`);
        validateRenderSection(probe.render, `${probePath}.render`, malformed, failures);
        validateZeroLongTasks(probe.longTasks, probe.longTaskCount, `${probePath}.longTasks`, malformed, failures);
        validateConsoleSummary(probe.console, `${probePath}.console`, malformed, failures);
        const frame = perfObject(probe.frame, `${probePath}.frame`, malformed);
        if (frame && qualityMode === "high") {
          const median = perfNumber(frame.medianFrameMs, `${probePath}.frame.medianFrameMs`, malformed);
          const p95 = perfNumber(frame.p95FrameMs, `${probePath}.frame.p95FrameMs`, malformed);
          if (median !== null && median > PERF_GATE_THRESHOLDS.manualHighMedianFrameMs) {
            failures.push(`${probePath} median frame ${median.toFixed(2)} ms exceeds ${PERF_GATE_THRESHOLDS.manualHighMedianFrameMs} ms (manual high)`);
          }
          if (p95 !== null && p95 > PERF_GATE_THRESHOLDS.manualHighP95FrameMs) {
            failures.push(`${probePath} p95 frame ${p95.toFixed(2)} ms exceeds ${PERF_GATE_THRESHOLDS.manualHighP95FrameMs} ms (manual high)`);
          }
        }
      }
      for (const requiredId of PERF_REQUIRED_STATIC_PROBE_IDS) {
        if (!probeById.has(requiredId)) failures.push(`missing required static probe ${requiredId}`);
      }
    }

    const movement = perfObject(metrics.movement, "metrics.movement", malformed);
    if (movement) {
      const displacement = perfNumber(movement.displacementMeters, "metrics.movement.displacementMeters", malformed);
      if (displacement !== null && displacement < PERF_GATE_THRESHOLDS.movementDisplacementMeters) {
        failures.push(`moving probe displacement ${displacement.toFixed(1)} m below ${PERF_GATE_THRESHOLDS.movementDisplacementMeters} m`);
      }
      if (movement.input?.error !== null && movement.input?.error !== undefined) {
        failures.push(`moving probe keyboard input failed: ${String(movement.input.error)}`);
      }
      if (movement.postWarmup !== true) failures.push("moving probe must run after warmup");
      const frame = perfObject(movement.frame, "metrics.movement.frame", malformed);
      if (frame) {
        const movementMedian = perfNumber(frame.medianFrameMs, "metrics.movement.frame.medianFrameMs", malformed);
        const movementP95 = perfNumber(frame.p95FrameMs, "metrics.movement.frame.p95FrameMs", malformed);
        const movementMax = perfNumber(frame.maxFrameMs, "metrics.movement.frame.maxFrameMs", malformed);
        if (!Array.isArray(frame.rawSamples) || frame.rawSamples.length === 0) {
          malformed.push("metrics.movement.frame.rawSamples must be a nonempty array");
        }
        if (movementMedian !== null && movementP95 !== null && movementMedian > 0) {
          const ratio = movementP95 / movementMedian;
          if (ratio > PERF_GATE_THRESHOLDS.movementP95MedianRatio) {
            failures.push(`moving probe p95/median ratio ${ratio.toFixed(2)} exceeds ${PERF_GATE_THRESHOLDS.movementP95MedianRatio}`);
          }
        }
        if (movementMax !== null && movementMax > PERF_GATE_THRESHOLDS.movementMaxFrameMs) {
          failures.push(`moving probe max frame ${movementMax.toFixed(1)} ms exceeds ${PERF_GATE_THRESHOLDS.movementMaxFrameMs} ms`);
        }
      }
      validateZeroLongTasks(movement.longTasks, movement.longTaskCount, "metrics.movement.longTasks", malformed, failures);
      validateConsoleSummary(movement.console, "metrics.movement.console", malformed, failures);
      const movementMemory = perfObject(movement.memory, "metrics.movement.memory", malformed);
      if (movementMemory) {
        const growth = perfNumber(movementMemory.growthBytes, "metrics.movement.memory.growthBytes", malformed);
        if (growth !== null && growth > PERF_GATE_THRESHOLDS.postWarmupHeapGrowthBytes) {
          failures.push(
            `post-warmup heap growth ${(growth / MIB).toFixed(1)} MiB exceeds ${PERF_GATE_THRESHOLDS.postWarmupHeapGrowthBytes / MIB} MiB`,
          );
        }
      }

      const movementQuality = perfObject(movement.quality, "metrics.movement.quality", malformed);
      if (movementQuality) {
        const series = Array.isArray(movementQuality.series) ? movementQuality.series : null;
        if (!series || series.length < 2) malformed.push("metrics.movement.quality.series must contain at least two samples");
        else {
          for (let index = 0; index < series.length; index += 1) {
            const entry = series[index];
            if (!perfIsRecord(entry) || typeof entry.atMs !== "number" || !perfIsRecord(entry.status)) {
              malformed.push(`metrics.movement.quality.series[${index}] must include atMs and a status object`);
              break;
            }
          }
        }
        const transitionCount = perfInteger(
          movementQuality.finalFiveSecondTransitionCount,
          "metrics.movement.quality.finalFiveSecondTransitionCount",
          malformed,
        );
        if (transitionCount !== null && transitionCount > PERF_GATE_THRESHOLDS.finalFiveSecondTransitionCount) {
          failures.push(
            `quality transitioned ${transitionCount} times in the final five seconds, exceeding ${PERF_GATE_THRESHOLDS.finalFiveSecondTransitionCount}`,
          );
        }

        if (qualityMode === "auto" && frame && Array.isArray(frame.rawSamples) && frame.rawSamples.length > 0) {
          const finalStats = frameStatsFromSamples(trailingWindowSamples(frame.rawSamples, PERF_GATE_THRESHOLDS.autoFinalWindowMs));
          if (finalStats) {
            if (finalStats.medianMs !== null && finalStats.medianMs > PERF_GATE_THRESHOLDS.autoMedianFrameMs) {
              failures.push(
                `auto mode final-window median frame ${finalStats.medianMs.toFixed(2)} ms exceeds ${PERF_GATE_THRESHOLDS.autoMedianFrameMs} ms`,
              );
            }
            if (finalStats.p95Ms !== null && finalStats.p95Ms > PERF_GATE_THRESHOLDS.autoP95FrameMs) {
              failures.push(
                `auto mode final-window p95 frame ${finalStats.p95Ms.toFixed(2)} ms exceeds ${PERF_GATE_THRESHOLDS.autoP95FrameMs} ms`,
              );
            }
            if (finalStats.meanMs > PERF_GATE_THRESHOLDS.autoMedianFrameMs && movementQuality.adaptationObserved !== true) {
              failures.push("average frame time stayed above 20 ms but adaptive quality adaptation was not observed");
            }
          }
        }
      }
    }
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
