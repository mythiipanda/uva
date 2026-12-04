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

function fixtureFromFiles(fileText: Record<string, string>): { root: string; filesFile: string } {
  const root = mkdtempSync(path.join(tmpdir(), "uva-agent-rules-"));
  temporaryRoots.push(root);
  writeFixture(root, "package.json", JSON.stringify({ scripts: { typecheck: "tsc" } }));
  for (const [file, text] of Object.entries(fileText)) writeFixture(root, file, text);
  const files = ["package.json", ...Object.keys(fileText)];
  writeFixture(root, "files.txt", `${files.join("\n")}\n`);
  return { root, filesFile: "files.txt" };
}

const staticGateRules = [
  "no-arbitrary-typography",
  "no-pure-white-ui",
  "no-one-off-gradients",
  "no-duplicate-dialog-frames",
  "no-local-motion-constants",
  "no-inappropriate-rounded-full",
  "no-decorative-looping-motion",
];

function staticGateArgs(fixture: { root: string; filesFile: string }): string[] {
  return [
    "--root",
    fixture.root,
    "--files-file",
    fixture.filesFile,
    "--json",
    ...staticGateRules.flatMap((rule) => ["--rule", rule]),
  ];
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

  it("detects positive violations for each static design gate", () => {
    const fixture = fixtureFromFiles({
      "src/ui/TypographyBad.tsx": "export function TypographyBad() { return <div className=\"sm:text-[13px] tracking-[0.2em] leading-[1.1] !text-[10px]\" />; }\n",
      "src/ui/WhiteBad.tsx": "export function WhiteBad() { return <div className=\"text-white bg-white/90 border-white sm:text-white text-white/[.4] !bg-white\" />; }\n",
      "src/ui/GradientBad.tsx": "export function GradientBad() { return <div className=\"bg-[linear-gradient(90deg,red,blue)] !bg-gradient-to-r\" />; }\n",
      "src/ui/DialogBad.tsx": "export function DialogBad() { return <div role=\"dialog\" aria-modal=\"true\" />; }\n",
      "src/lib/trap.ts": "export function trap(panel: HTMLElement) { document.addEventListener(\"focusin\", () => undefined); cycleTab(new KeyboardEvent(\"keydown\"), panel); }\n",
      "src/ui/MotionBad.tsx": "export function MotionBad() { return <div transition={{ type: \"spring\", stiffness: 500 }} data-spring={{ stiffness: 420, damping: 28 }} data-ease={{ ease: [0.16, 1, 0.3, 1] }} />; }\n",
      "src/ui/RoundedBad.tsx": "export function RoundedBad() { return <div className=\"rounded-full\" />; }\n",
      "src/ui/LoopBad.tsx": "const loop = { repeat: Infinity }; export function LoopBad() { return <div className=\"animate-spin\" data-loop={loop} />; }\n",
      "src/ui/loop.css": ".decorative { animation: spin 1s infinite; }\n",
    });
    const result = runChecker(staticGateArgs(fixture));
    expect(result.status).toBe(1);
    const payload = JSON.parse(result.stdout) as {
      violations: Array<{ rule: string }>;
      inventory: Record<string, { findings: number; violations: number }>;
    };
    expect(new Set(payload.violations.map((item) => item.rule))).toEqual(new Set(staticGateRules));
    const expectedFindings: Record<string, number> = {
      "no-arbitrary-typography": 4,
      "no-pure-white-ui": 6,
      "no-one-off-gradients": 2,
      "no-duplicate-dialog-frames": 3,
      "no-local-motion-constants": 3,
      "no-inappropriate-rounded-full": 1,
      "no-decorative-looping-motion": 3,
    };
    for (const [rule, findings] of Object.entries(expectedFindings)) {
      expect(payload.inventory[rule]?.findings).toBe(findings);
      expect(payload.inventory[rule]?.violations).toBe(findings);
    }
  });

  it("passes negative fixtures for ownership, comments, tokens, and documented exceptions", () => {
    const fixture = fixtureFromFiles({
      "src/ui/Good.tsx": "// text-[99px] text-white rounded-full repeat: Infinity linear-gradient( animate-spin\n/* tracking-[9em] type: \"spring\" role=\"dialog\" */\nexport function Good() { return <div className=\"text-sm tracking-tight leading-5 text-foreground bg-background border-border rounded-control\" />; }\n",
      "src/ui/PanelChrome.tsx": "export function PanelChrome() { return <div role=\"dialog\" aria-modal=\"true\" />; }\n",
      "src/lib/hooks/use-focus-trap.ts": "export function useFocusTrap(panel: HTMLElement) { document.addEventListener(\"focusin\", () => undefined); cycleTab(new KeyboardEvent(\"keydown\"), panel); }\n",
      "src/lib/ease.ts": "export const SPRING = { type: \"spring\", stiffness: 500 }; export const TRANSITION = { ease: [0.16, 1, 0.3, 1] };\n",
      "src/ui/StartMenu.tsx": "export function StartMenu() { return <div transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }} />; }\n",
      "src/ui/BootVeil.tsx": "export function BootVeil() { return <div className=\"mt-7 h-1 w-full overflow-hidden rounded-full bg-foreground/10\"><div className=\"h-full w-full rounded-full bg-primary\" /></div>; }\n",
      "src/components/motion/button/stateful.tsx": "export function Stateful() { return <Loader2 className=\"h-4 w-4 animate-spin\" />; }\n",
      "src/components/motion/button/metallic.tsx": "const SILVER_DRIFT = { duration: 8, repeat: Infinity };\nexport function Metallic() { const size = \"icon\"; return <div data-shape={size === \"icon\" && \"rounded-full\"} data-loop={SILVER_DRIFT} className=\"bg-[linear-gradient(105deg,#111_0%,#737373_14%)] bg-[linear-gradient(90deg,transparent,rgba(255,255,255,0.5)_48%,transparent)]\" />; }\n",
    });
    const result = runChecker(staticGateArgs(fixture));
    expect(result.status).toBe(0);
    const payload = JSON.parse(result.stdout) as {
      ok: boolean;
      violations: unknown[];
      inventory: Record<string, { findings: number; excepted: number; violations: number }>;
    };
    expect(payload.ok).toBe(true);
    expect(payload.violations).toEqual([]);
    expect(payload.inventory["no-one-off-gradients"]?.excepted).toBe(2);
    expect(payload.inventory["no-local-motion-constants"]?.excepted).toBe(1);
    expect(payload.inventory["no-inappropriate-rounded-full"]?.excepted).toBe(3);
    expect(payload.inventory["no-decorative-looping-motion"]?.excepted).toBe(2);
  });

  it("enforces count bounds when a new rounded-full occurrence appears", () => {
    const fixture = fixtureFromFiles({
      "src/ui/BootVeil.tsx": "export function BootVeil() { return <><div className=\"mt-7 h-1 w-full overflow-hidden rounded-full bg-foreground/10\"><div className=\"h-full w-full rounded-full bg-primary\" /></div><span className=\"rounded-full\" /></>; }\n",
    });
    const result = runChecker(staticGateArgs(fixture));
    expect(result.status).toBe(1);
    const payload = JSON.parse(result.stdout) as {
      violations: Array<{ rule: string; file: string; line: number }>;
      inventory: Record<string, { findings: number; excepted: number; violations: number }>;
    };
    expect(payload.violations).toHaveLength(1);
    expect(payload.violations[0]?.rule).toBe("no-inappropriate-rounded-full");
    expect(payload.inventory["no-inappropriate-rounded-full"]?.findings).toBe(3);
    expect(payload.inventory["no-inappropriate-rounded-full"]?.excepted).toBe(2);
    expect(payload.inventory["no-inappropriate-rounded-full"]?.violations).toBe(1);
  });
});
