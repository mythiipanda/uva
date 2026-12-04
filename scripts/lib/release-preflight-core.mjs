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
    if (flag === "--expected-sha" || flag === "--proof") {
      const { value, nextIndex } = readValue(index, inlineValue, flag);
      index = nextIndex;
      const key = flag === "--expected-sha" ? "expectedSha" : "proof";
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
  record("prebuilt-output", await checkPrebuiltOutput(root, options.requirePrebuilt));

  return {
    schemaVersion: SCHEMA_VERSION,
    ok: failures.length === 0,
    failures,
    expectedSha: options.expectedSha,
    options: {
      proof: options.proof,
      requirePrebuilt: options.requirePrebuilt,
    },
    checks,
  };
}
