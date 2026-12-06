import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { access, mkdir, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { runRouteSequenceProof } from "./proof-route-sequence.mjs";

export function runRouteProofUsage() {
  return [
    "Usage: npx tsx scripts/run-route-proof.mjs --mode=<integration|release> --out-dir=<dir> [options]",
    "",
    "Options:",
    "  --mode=<integration|release>       Proof tier; default integration.",
    "  --gpu-backend=<default|d3d11>              Chromium GPU backend; default d3d11.",
    "  --artifact-retention=<canonical|canonical-plus-review|all>",
    "                                             Artifact retention; default canonical.",
    "  --out-dir=<dir>                            Canonical artifact output directory (required).",
    "  --raw-out-dir=<dir>                        Optional raw full-size lossless frame output directory.",
    "  --port=<port>                              Strict preview port; default 4444.",
    "  --expected-sha=<sha>                       Require this exact git commit.",
    "  --allow-non-release-provenance             Explicitly label dirty/wrong-SHA evidence as non-release diagnostic.",
    "  --help                                     Show this help.",
    "",
    "Examples:",
    "  npx tsx scripts/run-route-proof.mjs --mode=integration --gpu-backend=d3d11 --artifact-retention=canonical --out-dir=.artifacts/verify-uva/route-proof-integration",
    "  npx tsx scripts/run-route-proof.mjs --mode=release --gpu-backend=d3d11 --artifact-retention=canonical-plus-review --raw-out-dir=.artifacts/verify-uva/route-proof-release-raw --out-dir=.artifacts/verify-uva/route-proof-release",
  ].join("\n");
}

export function parseRunRouteProofArgs(argv, cwd = process.cwd()) {
  const options = {
    mode: "integration",
    gpuBackend: "d3d11",
    artifactRetention: "canonical",
    outDir: null,
    rawOutDir: null,
    port: 4444,
    expectedSha: null,
    allowNonReleaseProvenance: false,
    help: false,
  };
  for (const argument of argv) {
    if (!argument.startsWith("--")) throw new Error(`unexpected positional argument ${argument}\n${runRouteProofUsage()}`);
    const withoutPrefix = argument.slice(2);
    const equals = withoutPrefix.indexOf("=");
    const name = equals === -1 ? withoutPrefix : withoutPrefix.slice(0, equals);
    const inlineValue = equals === -1 ? undefined : withoutPrefix.slice(equals + 1);
    if (name === "help") {
      options.help = true;
      continue;
    }
    if (name === "allow-non-release-provenance" || name === "allow-dirty") {
      options.allowNonReleaseProvenance = inlineValue === undefined || inlineValue === "true" || inlineValue === "1";
      continue;
    }
    const value = inlineValue;
    if (value === undefined) throw new Error(`missing value for --${name}\n${runRouteProofUsage()}`);
    if (name === "mode") {
      if (!["integration", "release"].includes(value)) throw new Error(`mode must be integration or release, got ${value}`);
      options.mode = value;
    } else if (name === "gpu-backend") {
      if (!["default", "d3d11"].includes(value)) throw new Error(`gpu-backend must be default or d3d11, got ${value}`);
      options.gpuBackend = value;
    } else if (name === "artifact-retention") {
      if (!["canonical", "canonical-plus-review", "all"].includes(value)) throw new Error(`artifact-retention must be canonical, canonical-plus-review, or all, got ${value}`);
      options.artifactRetention = value;
    } else if (name === "out-dir") {
      options.outDir = path.resolve(cwd, value);
    } else if (name === "raw-out-dir") {
      options.rawOutDir = path.resolve(cwd, value);
    } else if (name === "port") {
      const port = Number(value);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`port must be an integer 1..65535, got ${value}`);
      options.port = port;
    } else if (name === "expected-sha") {
      if (!/^[0-9a-f]{7,40}$/i.test(value)) throw new Error(`expected-sha must be a git SHA prefix, got ${value}`);
      options.expectedSha = value.toLowerCase();
    } else {
      throw new Error(`unknown option --${name}\n${runRouteProofUsage()}`);
    }
  }
  if (!options.help && !options.outDir) throw new Error(`--out-dir is required\n${runRouteProofUsage()}`);
  return options;
}

function runProcess(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      shell: process.platform === "win32" && command.toLowerCase().endsWith(".cmd"),
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

async function runChecked(command, args, cwd, label) {
  const result = await runProcess(command, args, cwd);
  if (result.code !== 0) {
    const output = (result.stderr || result.stdout).trim().slice(0, 6000);
    throw new Error(`${label} failed with exit code ${result.code}${output ? `\n${output}` : ""}`);
  }
  return result;
}

async function fileExists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function killProcessTree(child) {
  if (child.exitCode !== null) return;
  if (process.platform === "win32" && child.pid) {
    spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
    return;
  }
  child.kill();
}

async function stopPreview(child) {
  if (!child || child.exitCode !== null) return;
  killProcessTree(child);
  await Promise.race([once(child, "exit"), delay(2500)]);
}

async function gitInfo(root) {
  try {
    const branch = await runChecked("git", ["branch", "--show-current"], root, "git branch lookup");
    const sha = await runChecked("git", ["rev-parse", "HEAD"], root, "git sha lookup");
    const status = await runChecked("git", ["status", "--porcelain"], root, "git status lookup");
    return {
      branch: branch.stdout.trim() || "unknown",
      sha: sha.stdout.trim() || "unknown",
      dirty: status.stdout.trim().length > 0,
    };
  } catch {
    return { branch: "unknown", sha: "unknown", dirty: true };
  }
}

export function provenanceGate(options, git) {
  const problems = [];
  if (git.sha === "unknown") problems.push("git SHA is unknown");
  if (git.dirty) problems.push("git worktree is dirty");
  if (options.expectedSha && !git.sha.toLowerCase().startsWith(options.expectedSha)) {
    problems.push(`git SHA ${git.sha} does not match expected ${options.expectedSha}`);
  }
  if (problems.length === 0) {
    return { allowed: true, evidenceLabel: "exact-clean-commit", problems: [] };
  }
  if (options.allowNonReleaseProvenance) {
    return { allowed: true, evidenceLabel: "explicit-non-release-provenance-diagnostic", problems };
  }
  return { allowed: false, evidenceLabel: "rejected-non-release-provenance", problems };
}

async function buildProductionApp(root) {
  const tscBin = path.join(root, "node_modules", "typescript", "bin", "tsc");
  const viteBin = path.join(root, "node_modules", "vite", "bin", "vite.js");
  if (!(await fileExists(tscBin)) || !(await fileExists(viteBin))) {
    throw new Error("dependencies are missing; run npm ci before run-route-proof");
  }
  const commands = [
    { label: "TypeScript build", command: process.execPath, args: [tscBin, "-b"] },
    { label: "Vite production build", command: process.execPath, args: [viteBin, "build"] },
  ];
  const results = [];
  const started = Date.now();
  for (const command of commands) {
    const commandStarted = Date.now();
    await runChecked(command.command, command.args, root, command.label);
    results.push({
      label: command.label,
      command: command.command,
      args: command.args.map((argument) => path.isAbsolute(argument) ? path.relative(root, argument).split(path.sep).join("/") : argument),
      elapsedMs: Date.now() - commandStarted,
    });
  }
  return {
    production: true,
    commandLines: results.map((result) => `${result.command} ${result.args.join(" ")}`),
    commands: results,
    elapsedMs: Date.now() - started,
  };
}

async function startPreview(root, port) {
  const viteBin = path.join(root, "node_modules", "vite", "bin", "vite.js");
  if (!(await fileExists(viteBin))) throw new Error("dependencies are missing; run npm ci before run-route-proof");
  const started = Date.now();
  const child = spawn(process.execPath, [viteBin, "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  let spawnError = null;
  child.stdout.on("data", (chunk) => { output += chunk.toString(); });
  child.stderr.on("data", (chunk) => { output += chunk.toString(); });
  child.on("error", (error) => { spawnError = error; });
  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (spawnError) throw new Error(`vite preview failed to start: ${spawnError.message}`);
    if (child.exitCode !== null) throw new Error(`vite preview exited with code ${child.exitCode}\n${output.trim()}`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.ok) {
        return {
          child,
          url,
          provenance: {
            url,
            host: "127.0.0.1",
            port,
            strictPort: true,
            startupMs: Date.now() - started,
            command: `${process.execPath} ${path.relative(root, viteBin).split(path.sep).join("/")} preview --host 127.0.0.1 --port ${port} --strictPort`,
          },
        };
      }
    } catch {
      await delay(150);
    }
  }
  killProcessTree(child);
  throw new Error(`vite preview did not become ready at ${url}\n${output.trim()}`);
}

async function directoryStats(root) {
  let files = 0;
  let bytes = 0;
  async function visit(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const filePath = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(filePath);
      else if (entry.isFile()) {
        files += 1;
        bytes += (await stat(filePath)).size;
      }
    }
  }
  try {
    await visit(root);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  return { files, bytes, miB: round(bytes / (1024 * 1024), 3) };
}

const round = (value, digits = 5) => Number(value.toFixed(digits));

export async function runManagedRouteProof(options) {
  const root = process.cwd();
  const started = Date.now();
  const gitBefore = await gitInfo(root);
  const gate = provenanceGate(options, gitBefore);
  if (!gate.allowed) {
    throw new Error(`refusing managed integration/release evidence with non-release provenance: ${gate.problems.join("; ")}; use --allow-non-release-provenance to label an explicit diagnostic run`);
  }

  const build = await buildProductionApp(root);
  const preview = await startPreview(root, options.port);
  let result = null;
  try {
    const gitAtCaptureStart = await gitInfo(root);
    if (gitAtCaptureStart.sha !== gitBefore.sha) {
      throw new Error(`git SHA changed during build/preview startup: before=${gitBefore.sha} after=${gitAtCaptureStart.sha}`);
    }
    const execution = {
      managedProductionPreview: true,
      attachMode: "managed-production-preview",
      build,
      preview: preview.provenance,
      git: gitBefore,
      provenanceLabel: gate.evidenceLabel,
      provenanceProblems: gate.problems,
    };
    result = await runRouteSequenceProof({
      url: preview.url,
      outDir: options.outDir,
      rawOutDir: options.rawOutDir,
      mode: options.mode,
      gpuBackend: options.gpuBackend,
      artifactRetention: options.artifactRetention,
      frames: "all",
      parallelism: 1,
      execution,
      command: `npx tsx scripts/run-route-proof.mjs ${process.argv.slice(2).join(" ")}`.trim(),
    });
  } finally {
    await stopPreview(preview.child);
  }

  const gitAfter = await gitInfo(root);
  const exactCommitStable = gitAfter.sha === gitBefore.sha;
  const cleanStable = gitAfter.dirty === gitBefore.dirty;
  const canonicalBytesBeforeWrapperReport = await directoryStats(options.outDir);
  const rawBytes = options.rawOutDir ? await directoryStats(options.rawOutDir) : null;
  const wrapperReport = {
    schemaVersion: "route-proof-managed-run/v1",
    generatedAt: new Date().toISOString(),
    ok: result.summary.ok && exactCommitStable && cleanStable && gate.evidenceLabel === "exact-clean-commit",
    mode: options.mode,
    command: `npx tsx scripts/run-route-proof.mjs ${process.argv.slice(2).join(" ")}`.trim(),
    timingMs: {
      totalWallClock: Date.now() - started,
      build: build.elapsedMs,
      previewStartup: preview.provenance.startupMs,
      routeProofRunner: result.summary.proofCost.wallClockMs,
      artifactWrite: result.artifactWriteMs,
    },
    provenance: {
      evidenceLabel: gate.evidenceLabel,
      initialProblems: gate.problems,
      gitBefore,
      gitAfter,
      exactCommitStable,
      cleanStable,
      cleanAtStart: !gitBefore.dirty,
      cleanAtEnd: !gitAfter.dirty,
      build,
      preview: preview.provenance,
    },
    artifacts: {
      canonicalOutDir: options.outDir,
      rawOutDir: options.rawOutDir,
      canonicalBytesBeforeWrapperReport,
      rawBytes,
    },
    routeProof: {
      ok: result.summary.ok,
      evidenceClass: result.summary.evidenceClass,
      totals: result.summary.totals,
      proofCost: result.summary.proofCost,
      gpu: result.summary.provenance.browser.webgl,
    },
  };
  await mkdir(options.outDir, { recursive: true });
  await writeFile(path.join(options.outDir, "run-route-proof-wrapper.json"), `${JSON.stringify(wrapperReport, null, 2)}\n`);
  return { wrapperReport, routeProof: result };
}

async function main() {
  let options;
  try {
    options = parseRunRouteProofArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    console.log(runRouteProofUsage());
    return;
  }
  try {
    const result = await runManagedRouteProof(options);
    process.stdout.write(`${JSON.stringify({
      ok: result.wrapperReport.ok,
      routeProofOk: result.routeProof.summary.ok,
      evidenceClass: result.routeProof.summary.evidenceClass,
      timingMs: result.wrapperReport.timingMs,
      artifacts: result.wrapperReport.artifacts,
      gpu: result.wrapperReport.routeProof.gpu,
      outDir: options.outDir,
    }, null, 2)}\n`);
    if (!result.wrapperReport.ok) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : null;
if (invokedPath === path.resolve(fileURLToPath(import.meta.url))) {
  await main();
}
