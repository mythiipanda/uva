import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const checkerPath = path.resolve("scripts/check-agent-rules.mjs");
const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { recursive: true, force: true });
});

type CheckerResult = {
  status: number | null;
  stdout: string;
  stderr: string;
};

function runChecker(args: string[]): CheckerResult {
  const result = spawnSync(process.execPath, [checkerPath, ...args], { encoding: "utf8" });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function writeFixture(root: string, file: string, text = ""): void {
  const absolute = path.join(root, ...file.split("/"));
  mkdirSync(path.dirname(absolute), { recursive: true });
  writeFileSync(absolute, text);
}

function violationFixture(): { root: string; filesFile: string } {
  const root = mkdtempSync(path.join(tmpdir(), "uva-agent-rules-"));
  temporaryRoots.push(root);
  writeFixture(root, "package.json", JSON.stringify({ scripts: { typecheck: "tsc" } }));
  writeFixture(root, "src/ui/Bad.tsx", "export function Bad() { return <button>#E57200 ⚠</button>; }\n");
  writeFixture(root, ".artifacts/shot.png");
  writeFixture(root, ".env.local", "TOKEN=secret\n");
  writeFixture(root, "123456789.json", "{}\n");
  writeFixture(root, "README.md", "Run `npm run missing-script` before verifying.\n");
  const files = [
    "package.json",
    "src/ui/Bad.tsx",
    ".artifacts/shot.png",
    ".env.local",
    "123456789.json",
    "README.md",
  ];
  writeFixture(root, "files.txt", `${files.join("\n")}\n`);
  return { root, filesFile: "files.txt" };
}

describe("agent rule checker", () => {
  it("passes the current repository in compact JSON mode", () => {
    const result = runChecker(["--json"]);
    expect(result.status).toBe(0);
    const payload = JSON.parse(result.stdout) as {
      ok: boolean;
      filesChecked: number;
      violationCount: number;
      violations: unknown[];
    };
    expect(payload.ok).toBe(true);
    expect(payload.filesChecked).toBeGreaterThan(0);
    expect(payload.violationCount).toBe(0);
    expect(payload.violations).toEqual([]);
  });

  it("reports seeded violations with file, rule, reason, and remediation in JSON", () => {
    const fixture = violationFixture();
    const result = runChecker(["--root", fixture.root, "--files-file", fixture.filesFile, "--json"]);
    expect(result.status).toBe(1);
    const payload = JSON.parse(result.stdout) as {
      ok: boolean;
      violations: Array<{ file: string; rule: string; reason: string; remediation: string }>;
    };
    expect(payload.ok).toBe(false);
    const rules = new Set(payload.violations.map((item) => item.rule));
    expect(rules).toEqual(
      new Set([
        "no-tracked-artifacts",
        "no-emoji-in-source",
        "no-raw-colors",
        "no-unauthorized-raw-buttons",
        "markdown-script-names",
      ]),
    );
    for (const item of payload.violations) {
      expect(item.file.length).toBeGreaterThan(0);
      expect(item.reason.length).toBeGreaterThan(0);
      expect(item.remediation.length).toBeGreaterThan(0);
    }
  });

  it("makes human failures actionable", () => {
    const fixture = violationFixture();
    const result = runChecker(["--root", fixture.root, "--files-file", fixture.filesFile]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("no-raw-colors");
    expect(result.stderr).toContain("reason:");
    expect(result.stderr).toContain("fix:");
    expect(result.stderr).toContain("--explain <rule-id>");
  });

  it("exposes layered help and per-rule executable allowlist details", () => {
    const help = runChecker(["--help"]);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("Options:");
    expect(help.stdout).toContain("Examples:");
    expect(help.stdout).toContain("--json");
    expect(help.stdout).toContain("--files-file");

    const explain = runChecker(["--explain", "no-unauthorized-raw-buttons"]);
    expect(explain.status).toBe(0);
    expect(explain.stdout).toContain("Executable allowlists:");
    expect(explain.stdout).toContain("src/ui/controls.tsx");
    expect(explain.stdout).toContain("src/components/motion/**");
  });
});
