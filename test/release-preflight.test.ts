import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { evaluateIgnoredWithGit, runPreflight } from "../scripts/lib/release-preflight-core.mjs";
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
  requirePrebuilt?: boolean;
  errors?: string[];
} = {}): ReleasePreflightOptions {
  return {
    expectedSha: overrides.expectedSha ?? expectedSha,
    proof: overrides.proof === undefined ? null : overrides.proof,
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
});
