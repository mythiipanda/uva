import { spawn, spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

export const PHASE_C_MATRIX_VERSION = "phase-c-quality2-production3-trace3-v1";
const QUALITIES = Object.freeze(["high", "auto"]);
const PRODUCTION_ATTRIBUTION_MODES = Object.freeze(["off", "ring", "timing"]);
const TRACE_PROFILES = Object.freeze(["off", "attrib-light", "attrib-deep"]);
const HEX_SHA = /^[0-9a-f]{40}$/;

function usage() {
  return [
    "Usage: node scripts/perf-attribution-batch.mjs --out-dir=<dir> [options]",
    "",
    "Defaults to a dry-run plan only; the matrix is never executed unless --execute is present.",
    "Options:",
    "  --matrix=phase-c              Built-in deterministic 18-run Phase C matrix (default).",
    "  --matrix-file=<path>          JSON matrix file with an entries array using the same schema.",
    "  --expected-sha=<40-hex-sha>   Required with --execute; every matrix entry must target this exact commit.",
    "  --out-dir=<dir>               Batch evidence directory (required).",
    "  --port=<port>                 Serialized preview port, default 4173.",
    "  --gpu-backend=<default|d3d11|nvidia-egl|nvidia-vulkan>  Browser GPU backend for built-in matrix entries, default default.",
    "  --execute                     Execute entries serially. Without this flag only print the plan.",
  ].join("\n");
}

function readValue(argv, index) {
  const current = argv[index];
  const equalsAt = current.indexOf("=");
  if (equalsAt !== -1) return { value: current.slice(equalsAt + 1), nextIndex: index };
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) throw new Error(`Missing value for ${current}\n${usage()}`);
  return { value, nextIndex: index + 1 };
}

function parseArgs(argv) {
  const options = {
    matrix: "phase-c",
    matrixFile: null,
    expectedSha: null,
    outDir: null,
    port: 4173,
    gpuBackend: "default",
    execute: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help") {
      globalThis.console.log(usage());
      process.exit(0);
    }
    if (arg === "--execute") {
      options.execute = true;
      continue;
    }
    if (!arg.startsWith("--")) throw new Error(`Unexpected positional argument ${arg}\n${usage()}`);
    const equalsAt = arg.indexOf("=");
    const name = arg.slice(2, equalsAt === -1 ? undefined : equalsAt);
    const { value, nextIndex } = readValue(argv, index);
    index = nextIndex;
    if (name === "matrix") options.matrix = value;
    else if (name === "matrix-file") options.matrixFile = path.resolve(process.cwd(), value);
    else if (name === "expected-sha") options.expectedSha = value.toLowerCase();
    else if (name === "out-dir") options.outDir = path.resolve(process.cwd(), value);
    else if (name === "gpu-backend") {
      if (!["default", "d3d11", "nvidia-egl", "nvidia-vulkan"].includes(value)) throw new Error(`gpu-backend must be default, d3d11, nvidia-egl, or nvidia-vulkan, got ${value}`);
      options.gpuBackend = value;
    }
    else if (name === "port") {
      const port = Number(value);
      if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error(`port must be an integer in 1..65535, got ${value}`);
      options.port = port;
    } else throw new Error(`Unknown option --${name}\n${usage()}`);
  }
  if (!options.outDir) throw new Error(`Missing required --out-dir\n${usage()}`);
  if (options.matrix !== "phase-c") throw new Error(`matrix must be phase-c, got ${options.matrix}`);
  if (options.matrixFile && options.matrix !== "phase-c") throw new Error("--matrix and --matrix-file are mutually exclusive");
  return options;
}

export function buildPhaseCMatrix(expectedSha = null, gpuBackend = "default") {
  const entries = [];
  for (const quality of QUALITIES) {
    for (const productionAttribution of PRODUCTION_ATTRIBUTION_MODES) {
      for (const trace of TRACE_PROFILES) {
        entries.push({
          id: `${quality}-prod-${productionAttribution}-trace-${trace}`,
          quality,
          productionAttribution,
          productionAttributionCapacity: 2400,
          trace,
          traversalPrewarm: true,
          warmupMs: 4000,
          sampleMs: 4000,
          settleMs: 1000,
          movementMs: 9000,
          gpuBackend,
          expectedSha,
        });
      }
    }
  }
  return {
    schemaVersion: 1,
    kind: "uva-perf-attribution-batch-matrix",
    matrixVersion: PHASE_C_MATRIX_VERSION,
    semantics: {
      serialization: "entries execute one at a time; parallel browser instances are prohibited",
      strictFrequencyControl: "productionAttribution=off entries do not activate the production ring and remain release-frequency evidence candidates",
      explicitAttribution: "ring/timing entries are explicit attribution diagnostics and must not be treated as release-frequency measurements",
      dimensions: { quality: [...QUALITIES], productionAttribution: [...PRODUCTION_ATTRIBUTION_MODES], trace: [...TRACE_PROFILES] },
    },
    entries,
  };
}

function finitePositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

export function validateBatchMatrix(matrix, expectedSha = null) {
  const problems = [];
  if (!matrix || typeof matrix !== "object") return ["matrix must be an object"];
  if (matrix.schemaVersion !== 1 || matrix.kind !== "uva-perf-attribution-batch-matrix") problems.push("matrix schemaVersion/kind is invalid");
  if (!Array.isArray(matrix.entries) || matrix.entries.length === 0) {
    problems.push("matrix.entries must be a nonempty array");
    return problems;
  }
  const ids = new Set();
  matrix.entries.forEach((entry, index) => {
    const at = `entries[${index}]`;
    if (!entry || typeof entry !== "object") {
      problems.push(`${at} must be an object`);
      return;
    }
    if (typeof entry.id !== "string" || entry.id.length === 0 || ids.has(entry.id)) problems.push(`${at}.id must be nonempty and unique`);
    ids.add(entry.id);
    if (!QUALITIES.includes(entry.quality)) problems.push(`${at}.quality is invalid`);
    if (!PRODUCTION_ATTRIBUTION_MODES.includes(entry.productionAttribution)) problems.push(`${at}.productionAttribution is invalid`);
    if (!TRACE_PROFILES.includes(entry.trace)) problems.push(`${at}.trace is invalid`);
    if (entry.gpuBackend !== undefined && !["default", "d3d11", "nvidia-egl", "nvidia-vulkan"].includes(entry.gpuBackend)) problems.push(`${at}.gpuBackend is invalid`);
    if (!finitePositiveInteger(entry.productionAttributionCapacity) || entry.productionAttributionCapacity > 10000) problems.push(`${at}.productionAttributionCapacity must be 1..10000`);
    for (const key of ["warmupMs", "sampleMs", "settleMs", "movementMs"]) {
      if (!finitePositiveInteger(entry[key])) problems.push(`${at}.${key} must be a positive integer`);
    }
    if (entry.traversalPrewarm !== true) problems.push(`${at}.traversalPrewarm must remain enabled for Phase C release-comparable evidence`);
    if (expectedSha !== null && entry.expectedSha !== expectedSha) problems.push(`${at}.expectedSha must equal the requested exact input commit`);
  });
  if (matrix.matrixVersion === PHASE_C_MATRIX_VERSION && matrix.entries.length !== 18) problems.push("the exact Phase C matrix must contain 18 entries");
  return problems;
}

export function buildBatchPlan({ matrix, outDir, port, execute }) {
  return {
    schemaVersion: 1,
    kind: "uva-perf-attribution-batch-plan",
    matrixVersion: matrix.matrixVersion,
    execute: execute === true,
    serialized: true,
    parallelBrowsers: false,
    outDir,
    entries: matrix.entries.map((entry, index) => ({
      index,
      id: entry.id,
      quality: entry.quality,
      productionAttribution: entry.productionAttribution,
      trace: entry.trace,
      expectedSha: entry.expectedSha,
      reportPath: path.join(outDir, "runs", entry.id, "report.json"),
      logPath: path.join(outDir, "logs", `${entry.id}.log`),
      harnessArguments: harnessArgumentsForEntry(entry, outDir, port, index > 0),
    })),
  };
}

function harnessArgumentsForEntry(entry, outDir, port, skipBuild) {
  const runDir = path.join(outDir, "runs", entry.id);
  const args = [
    path.join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs"),
    path.join(process.cwd(), "scripts", "perf-harness.ts"),
    "--mode=baseline",
    `--baseline=${path.join(runDir, "baseline.json")}`,
    `--run-output=${path.join(runDir, "report.json")}`,
    `--port=${port}`,
    `--warmup-ms=${entry.warmupMs}`,
    `--sample-ms=${entry.sampleMs}`,
    `--settle-ms=${entry.settleMs}`,
    `--movement-ms=${entry.movementMs}`,
    `--quality=${entry.quality}`,
    "--headless=true",
    `--gpu-backend=${entry.gpuBackend ?? "default"}`,
    `--trace=${entry.trace}`,
    `--production-attribution=${entry.productionAttribution}`,
    `--production-attribution-capacity=${entry.productionAttributionCapacity}`,
    `--traversal-prewarm=${entry.traversalPrewarm === false ? "off" : "on"}`,
  ];
  if (skipBuild) args.push("--skip-build");
  return args;
}

function gitOutput(args) {
  const result = spawnSync("git", args, { cwd: process.cwd(), encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

export function validateExactCleanCommit(expectedSha) {
  if (!HEX_SHA.test(expectedSha ?? "")) throw new Error(`expected sha must be exactly 40 lowercase hex characters, got ${expectedSha ?? "missing"}`);
  const head = gitOutput(["rev-parse", "HEAD"]);
  if (head !== expectedSha) throw new Error(`batch input commit mismatch: HEAD is ${head}, expected ${expectedSha}`);
  const trackedStatus = gitOutput(["status", "--porcelain", "--untracked-files=no"]);
  if (trackedStatus.length !== 0) throw new Error(`batch input commit is not clean in tracked files:\n${trackedStatus}`);
  return { head, cleanTracked: true };
}

function runSerialized(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

async function writeJson(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function readJsonIfExists(filePath) {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch {
    return null;
  }
}

async function loadMatrix(options) {
  if (!options.matrixFile) {
    const matrix = buildPhaseCMatrix(options.expectedSha, options.gpuBackend);
    return matrix;
  }
  const parsed = JSON.parse(await readFile(options.matrixFile, "utf8"));
  return parsed;
}

async function executeBatch(options, matrix, plan) {
  validateExactCleanCommit(options.expectedSha);
  await mkdir(path.join(options.outDir, "runs"), { recursive: true });
  await mkdir(path.join(options.outDir, "logs"), { recursive: true });
  const manifestPath = path.join(options.outDir, "manifest.json");
  const existing = await readJsonIfExists(manifestPath);
  if (existing !== null) throw new Error(`batch output directory already contains a manifest: ${manifestPath}`);
  const startedAt = new Date().toISOString();
  const results = [];
  for (const planned of plan.entries) {
    validateExactCleanCommit(options.expectedSha);
    const entryStartedAt = new Date().toISOString();
    const [command, ...args] = planned.harnessArguments;
    const result = await runSerialized(command, args);
    await mkdir(path.dirname(planned.logPath), { recursive: true });
    await writeFile(planned.logPath, `$ ${[command, ...args].join(" ")}\n\n[stdout]\n${result.stdout}\n\n[stderr]\n${result.stderr}\n`, "utf8");
    const report = await readJsonIfExists(planned.reportPath);
    const status = report === null
      ? "failed"
      : result.code === 0 && report.status === "ok" && report.validation?.complete === true
        ? "valid"
        : "invalid";
    results.push({
      index: planned.index,
      id: planned.id,
      status,
      exitCode: result.code,
      startedAt: entryStartedAt,
      completedAt: new Date().toISOString(),
      reportPath: report === null ? null : planned.reportPath,
      logPath: planned.logPath,
      validation: report?.validation ?? null,
      evidenceClass: report?.evidence?.class ?? null,
      productionAttribution: planned.productionAttribution,
      trace: planned.trace,
      quality: planned.quality,
      error: report === null ? (result.stderr || result.stdout).trim().slice(0, 2000) : null,
    });
  }
  const completedAt = new Date().toISOString();
  validateExactCleanCommit(options.expectedSha);
  const manifest = {
    schemaVersion: 1,
    kind: "uva-perf-attribution-batch-manifest",
    matrixVersion: matrix.matrixVersion,
    startedAt,
    completedAt,
    serialized: true,
    parallelBrowsers: false,
    expectedSha: options.expectedSha,
    inputCommitValidation: { exact: true, cleanTracked: true },
    status: results.every((result) => result.status === "valid") ? "valid" : "completed-with-invalid-or-failed-artifacts",
    counts: {
      total: results.length,
      valid: results.filter((result) => result.status === "valid").length,
      invalid: results.filter((result) => result.status === "invalid").length,
      failed: results.filter((result) => result.status === "failed").length,
    },
    artifactsPreserved: {
      valid: results.filter((result) => result.status === "valid").map((result) => result.reportPath).filter(Boolean),
      invalid: results.filter((result) => result.status === "invalid").map((result) => result.reportPath).filter(Boolean),
      failed: results.filter((result) => result.status === "failed").map((result) => result.logPath),
    },
    results,
  };
  await writeJson(manifestPath, manifest);
  return manifest;
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.execute && !HEX_SHA.test(options.expectedSha ?? "")) throw new Error("--execute requires --expected-sha=<40 lowercase hex characters>");
  const matrix = await loadMatrix(options);
  const matrixProblems = validateBatchMatrix(matrix, options.execute ? options.expectedSha : matrix.entries[0]?.expectedSha ?? null);
  if (matrixProblems.length > 0) throw new Error(`invalid attribution batch matrix:\n${matrixProblems.map((problem) => `- ${problem}`).join("\n")}`);
  const plan = buildBatchPlan({ matrix, outDir: options.outDir, port: options.port, execute: options.execute });
  if (!options.execute) {
    globalThis.console.log(JSON.stringify({ ...plan, note: "dry-run only; pass --execute with --expected-sha to run serially" }, null, 2));
    return null;
  }
  const manifest = await executeBatch(options, matrix, plan);
  globalThis.console.log(`attribution batch ${manifest.status}: ${manifest.counts.valid}/${manifest.counts.total} valid; manifest ${path.relative(process.cwd(), path.join(options.outDir, "manifest.json"))}`);
  if (manifest.counts.valid !== manifest.counts.total) process.exitCode = 1;
  return manifest;
}

const invokedAsScript = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedAsScript) {
  main().catch((error) => {
    globalThis.console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
