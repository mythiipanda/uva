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

function prohibitedMechanicsArgs(fixture: { root: string; filesFile: string }): string[] {
  return ["--root", fixture.root, "--files-file", fixture.filesFile, "--json", "--rule", "no-prohibited-mechanics"];
}

function governanceArgs(fixture: { root: string; filesFile: string }): string[] {
  return [
    "--root",
    fixture.root,
    "--files-file",
    fixture.filesFile,
    "--json",
    "--rule",
    "canonical-proof-evidence",
    "--rule",
    "agent-swarm-contract",
  ];
}

const canonicalPackageScripts = {
  "check:agent-rules": "node scripts/check-agent-rules.mjs",
  typecheck: "tsc -b --pretty",
  test: "vitest run",
  build: "tsc -b && vite build",
  verify: "npm run check:agent-rules && npm run typecheck && npm run test && npm run build",
  "visual:proof": "tsx scripts/visual-proof-matrix.mjs",
  perf: "tsx scripts/perf-harness.ts",
  "world:build": "tsx scripts/build-world.ts",
  "world:validate": "tsx scripts/validate-world.ts",
};

const gitignoreEntries = [
  "node_modules",
  "dist",
  "coverage",
  "playwright-report",
  "test-results",
  ".artifacts/",
  ".audit/",
  "data/cache/",
  "*.log",
  ".env",
  ".env.*",
  "!.env.example",
];

const vercelignoreEntries = [
  "/.artifacts/",
  "/.audit/",
  "/data/cache/",
  "/dist/",
  "/coverage/",
  "/playwright-report/",
  "/test-results/",
  "*.log",
  ".env",
  ".env.*",
];

function validBlackboard(): Record<string, unknown> {
  return {
    lane_id: "stable-kebab-id",
    integration_head: "exact-commit-sha-or-detached-head",
    goal: "one narrow outcome tied to the integration HEAD",
    owns: ["exact file, module, or directory ownership"],
    out_of_bounds: ["explicit paths and lanes the worker must not touch"],
    acceptance_criteria: ["binary criterion with required evidence or measurement"],
    browser_proof_lock: "mkdir /tmp/uva-browser-proof.lock; remove on success or failure",
    browser_proof_budget: "maximum browser proof runs and exact gates",
    validation: ["npm run check:agent-rules", "npm run typecheck", "npm run build"],
    commit: "exactly one clean commit; no dirty, partial, or uncommitted integration input",
    report: "commit, files changed, validation summaries, evidence paths, risks, and remaining debt",
  };
}

function swarmDocument(blackboard: Record<string, unknown>, ownershipHeading = "## Ownership boundaries"): string {
  return `# Agent swarm lane contract

Maximum active lanes: 3 implementation workers plus 1 read-only research/design worker.

## Lane identity and goal

Use a stable lane id and exact integration HEAD.

${ownershipHeading}

Exclusive ownership and explicit out-of-bounds paths. Generated browser/performance evidence stays under ignored .artifacts/ paths.

## Objective acceptance criteria

Binary acceptance criteria only.

## Exact validation commands

Exact commands only.

## Commit and report contract

Workers must create exactly one commit and leave a clean tracked worktree.

\`\`\`json
${JSON.stringify(blackboard, null, 2)}
\`\`\`
`;
}

function governanceFiles({ corrupt = false } = {}): Record<string, string> {
  const scripts = { ...canonicalPackageScripts };
  const blackboard = validBlackboard();
  const ignores = [...gitignoreEntries];
  if (corrupt) {
    scripts["visual:proof"] = "tsx scripts/missing-visual-proof.mjs";
    delete blackboard.owns;
    ignores.splice(ignores.indexOf(".artifacts/"), 1);
  }
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ scripts }),
    ".gitignore": `${ignores.join("\n")}\n`,
    ".vercelignore": `${vercelignoreEntries.join("\n")}\n`,
    "AGENTS.md": "Follow docs/agent-swarm.md before parallel work. Use .devin/skills/uva-threejs-reconstruction/SKILL.md and .devin/skills/verify-uva/SKILL.md.\n",
    "README.md": "Read docs/agent-swarm.md and docs/agent-scripts.md before agent work.\n",
    "docs/agent-swarm.md": swarmDocument(blackboard, corrupt ? "## Boundaries" : "## Ownership boundaries"),
    ".devin/skills/uva-threejs-reconstruction/SKILL.md": "# reconstruction router\n",
    ".devin/skills/verify-uva/SKILL.md": "# verify router\n",
  };
  for (const file of [
    "scripts/check-agent-rules.mjs",
    "scripts/visual-proof-matrix.mjs",
    "scripts/lib/visual-proof-gates.ts",
    "scripts/perf-harness.ts",
    "scripts/lib/perf-attribution-consumption.mjs",
    "scripts/browser-perf-probe.mjs",
    "scripts/perf-attribution-batch.mjs",
    "scripts/perf-report.mjs",
    "scripts/release-preflight.mjs",
    "scripts/lib/release-preflight-core.mjs",
    "scripts/build-world.ts",
    "scripts/validate-world.ts",
    "scripts/acquire-circulation-evidence.ts",
    "scripts/acquire-naip-ortho.ts",
    "scripts/extract-lidar-objects.ts",
    "scripts/extract-roof-form-evidence.ts",
    "scripts/generate-measured-building-evidence.ts",
    "scripts/generate-measured-canopy-evidence.ts",
    "scripts/generate-measured-canopy-expansion.ts",
    "scripts/generate-measured-canopy-pilot.ts",
    "scripts/migrate-world-circulation.ts",
    "scripts/verify-realtime.mjs",
    "scripts/smoke-shots.mjs",
    "scripts/run-route-proof.mjs",
  ]) {
    files[file] = "// canonical contract fixture\n";
  }
  return files;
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
      inventory: Record<string, { findings: number; violations: number; exceptionsConfigured: number; exceptionSlots: number }>;
    };
    expect(payload.ok).toBe(true);
    expect(payload.filesChecked).toBeGreaterThan(0);
    expect(payload.violationCount).toBe(0);
    expect(payload.violations).toEqual([]);
    expect(payload.inventory["no-prohibited-mechanics"]).toMatchObject({
      findings: 0,
      violations: 0,
      exceptionsConfigured: 0,
      exceptionSlots: 0,
    });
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
        "canonical-proof-evidence",
        "agent-swarm-contract",
        "markdown-script-names",
      ]),
    );
    for (const item of payload.violations) {
      expect(item.file.length).toBeGreaterThan(0);
      expect(item.reason.length).toBeGreaterThan(0);
      expect(item.remediation.length).toBeGreaterThan(0);
    }
  });

  it("scans untracked non-ignored files while honoring ignore rules", () => {
    const root = mkdtempSync(path.join(tmpdir(), "uva-agent-rules-git-"));
    temporaryRoots.push(root);
    expect(spawnSync("git", ["-C", root, "init"], { encoding: "utf8" }).status).toBe(0);
    writeFixture(root, ".gitignore", ".artifacts/\n");
    writeFixture(root, "secret-key.pem", "not a real key\n");
    writeFixture(root, ".artifacts/shot.png", "png\n");
    const result = runChecker(["--root", root, "--json", "--rule", "no-tracked-artifacts"]);
    expect(result.status).toBe(1);
    const payload = JSON.parse(result.stdout) as {
      filesChecked: number;
      violations: Array<{ rule: string; file: string }>;
    };
    expect(payload.filesChecked).toBe(2);
    expect(payload.violations).toHaveLength(1);
    expect(payload.violations[0]).toMatchObject({ rule: "no-tracked-artifacts", file: "secret-key.pem" });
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

  it("passes a valid canonical evidence and swarm governance fixture", () => {
    const fixture = fixtureFromFiles(governanceFiles());
    const result = runChecker(governanceArgs(fixture));
    expect(result.status).toBe(0);
    const payload = JSON.parse(result.stdout) as { ok: boolean; violations: unknown[]; rules: string[] };
    expect(payload.ok).toBe(true);
    expect(payload.violations).toEqual([]);
    expect(payload.rules).toEqual(["canonical-proof-evidence", "agent-swarm-contract"]);
  });

  it("detects canonical command drift, evidence-ignore drift, and swarm template drift", () => {
    const fixture = fixtureFromFiles(governanceFiles({ corrupt: true }));
    const result = runChecker(governanceArgs(fixture));
    expect(result.status).toBe(1);
    const payload = JSON.parse(result.stdout) as {
      violations: Array<{ rule: string; file: string; match: string; reason: string; remediation: string }>;
    };
    expect(new Set(payload.violations.map((item) => item.rule))).toEqual(new Set(["canonical-proof-evidence", "agent-swarm-contract"]));
    const reasons = payload.violations.map((item) => `${item.file} ${item.match} ${item.reason}`).join("\n");
    expect(reasons).toContain("scripts.visual:proof");
    expect(reasons).toContain(".artifacts/");
    expect(reasons).toContain("## Ownership boundaries");
    expect(reasons).toContain("owns");
    for (const item of payload.violations) expect(item.remediation.length).toBeGreaterThan(0);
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

  it("detects representative prohibited-mechanics reintroductions across files, imports, signatures, and API contracts", () => {
    const fixture = fixtureFromFiles({
      "src/game/player/skyline.ts": "export interface GrapplePoint { x: number }\nexport function buildSkylineHitches() { return [{ id: \"skyline:rotunda\" }]; }\n",
      "src/game/player/index.ts": "export { buildSkylineHitches } from \"./skyline\";\n",
      "src/game/quests/secret-society.ts": "export {};\n",
      "src/game/quests/timed-runs.ts": "export {};\n",
      "src/types/game.ts": `export type MovementMode = "grounded" | "jumping" | "gliding" | "grappling" | "riding" | "mantling";
export interface PlayerTransform {
  movementMode: MovementMode;
  animation: "idle" | "walk" | "run" | "jump" | "wave" | "glide" | "ride" | "roll";
  grappleTarget: string | null;
}
export interface QuestProgress {
  discoveredLandmarks: string[];
  betaBridgePaintIndex: number;
  foundSevenMarks: string[];
  unlockedGlide: boolean;
  unlockedFoamSaber: boolean;
  bestTimesMs: Record<string, number>;
}
`,
      "src/game/core/systems.ts": `export interface InputFrame {
  moveX: number;
  moveZ: number;
  sprint: boolean;
  jumpPressed: boolean;
  jumpHeld: boolean;
  interactPressed: boolean;
  primaryActionPressed: boolean;
  cameraDeltaX: number;
  cameraDeltaY: number;
  rollPressed: boolean;
  glideHeld: boolean;
  mantlePressed: boolean;
}
`,
      "src/game/player/PlayerController.ts": `export interface PlayerController {
  readonly transform: unknown;
  readonly mode: unknown;
  readonly state: { flowStreak: number; rollTime: number; mantleT: number };
  readonly activeInteraction: null;
  update(): void;
  teleport(): void;
  playEmote(id: string): void;
  dispose(): void;
  beginGrapple(point: unknown): boolean;
}
`,
      "src/game/player/movement.ts": `export interface MovementTuning {
  rollThreshold: number;
  rollDuration: number;
  mantleReach: number;
  flowCap: number;
  flowHopGain: number;
}
export function startRoll() { return "rolled"; }
`,
      "src/game/core/gameplay.ts": `export interface GameplayRuntime {
  load(): void;
  update(): void;
  updateNpcs(): void;
  offers(): void;
  interact(): void;
  playEmote(): void;
  applyRemotePaint(): void;
  questView(): void;
  npcStates(): void;
  discStates(): void;
  flush(): void;
  reset(): void;
  dispose(): void;
  submitChat(text: string): void;
}
`,
      "src/game/persistence/types.ts": `export interface PersistedGameplay {
  bucketCompleted: string[];
  paintsApplied: number;
  emotesUsed: string[];
  eventsAttended: string[];
  traditionsHonored: string[];
  sevenAwakened: boolean;
  saberTags: number;
  echoesFound: string[];
  hecklersRepelled: number;
  runsCompleted: string[];
}
export interface PersistedSave {
  version: number;
  savedAt: string;
  progress: unknown;
  gameplay: PersistedGameplay;
  secret: unknown;
}
export interface PersistenceSystem {
  load(): void;
  save(): void;
  reset(): void;
  readonly storage: unknown;
  migrateSecrets(): void;
}
`,
      "src/game/quests/types.ts": `export type GameplayEvent =
  | { type: "landmark-discovered" }
  | { type: "bucket-item-completed" }
  | { type: "paint-started" }
  | { type: "paint-applied" }
  | { type: "emote" }
  | { type: "event-entered" }
  | { type: "event-exited" }
  | { type: "crowd-moment" }
  | { type: "tradition-honored" }
  | { type: "landmark-nearby" }
  | { type: "toast" }
  | { type: "run-started" }
  | { type: "seven-awakened" }
  | { type: "echo-collected" }
  | { type: "saber-tag" }
  | { type: "heckler-taunt" };
export interface QuestSystem {
  update(): void;
  interact(): void;
  interactions(): void;
  playEmote(): void;
  applyRemotePaint(): void;
  snapshot(): void;
  capture(): void;
  restore(): void;
  handleChatMessage(text: string): void;
  recordSaberTag(): void;
  recordHecklerRepel(): void;
  cancelRun(): void;
}
`,
      "src/game/npc/types.ts": `export type NpcKind = "walker" | "sitter" | "frisbee" | "singer" | "shuttle" | "jogger" | "mascot" | "heckler";
export type NpcActivity = "walking" | "jogging" | "sitting" | "playing" | "singing" | "driving" | "parked" | "wandering" | "taunting" | "tagged" | "fleeing";
export interface NpcState {
  id: string;
  kind: NpcKind;
  activity: NpcActivity;
  x: number;
  z: number;
  heading: number;
  speed: number;
  phase: number;
  health: number;
}
export interface NpcSystem {
  readonly npcs: unknown[];
  readonly discs: unknown[];
  update(): void;
  tagNearestMascot(): void;
  bonkNearestHeckler(): void;
  drainEvents(): void;
}
`,
      "src/types/realtime.ts": `export type ClientRealtimeMessage =
  | { type: "hello" }
  | { type: "state" }
  | { type: "chat" }
  | { type: "emote" }
  | { type: "beta-paint" }
  | { type: "saber-tag" };
export type ServerRealtimeMessage =
  | { type: "welcome" }
  | { type: "presence" }
  | { type: "player-joined" }
  | { type: "player-left" }
  | { type: "player-state" }
  | { type: "chat" }
  | { type: "emote" }
  | { type: "beta-paint" }
  | { type: "error" }
  | { type: "saber-tag" };
`,
      "src/game/net/protocol.ts": `const MOVEMENT_MODES = ["grounded", "jumping", "gliding"] as const;
const ANIMATIONS = ["idle", "walk", "run", "jump", "wave", "roll"] as const;
const EMOTES = ["wave", "cheer", "dance", "point", "bonk"] as const;
export { ANIMATIONS, EMOTES, MOVEMENT_MODES };
`,
    });
    const result = runChecker(prohibitedMechanicsArgs(fixture));
    expect(result.status).toBe(1);
    const payload = JSON.parse(result.stdout) as {
      violationCount: number;
      violations: Array<{ rule: string; file: string; line: number | null; reason: string; remediation: string }>;
      inventory: Record<string, { mode: string; findings: number; violations: number; exceptionsConfigured: number; exceptionSlots: number }>;
    };
    expect(payload.violationCount).toBeGreaterThan(0);
    expect(new Set(payload.violations.map((item) => item.rule))).toEqual(new Set(["no-prohibited-mechanics"]));
    const reasons = payload.violations.map((item) => item.reason).join("\n");
    for (const signature of [
      "skyline-hitching-grappling",
      "seven-society-secret-progression",
      "grounds-echoes-stride-unlock",
      "timed-runs-medals-best-times",
      "glide",
      "foam-saber-combat",
      "mascot-tagging-riding-combat",
      "hokie-heckler-gameplay",
      "wahoo-flow-speed-chaining",
      "roll",
      "auto-mantle-flow-traversal",
      "chat-as-gameplay-input",
    ]) {
      expect(reasons).toContain(`[signature:${signature}]`);
    }
    for (const contract of [
      "movement-mode-union",
      "player-transform-members",
      "player-animation-union",
      "quest-progress-members",
      "input-frame-members",
      "player-controller-members",
      "gameplay-runtime-members",
      "persisted-gameplay-members",
      "persisted-save-members",
      "persistence-system-members",
      "quest-system-members",
      "gameplay-event-types",
      "npc-kind-union",
      "npc-activity-union",
      "npc-state-members",
      "npc-system-members",
      "client-realtime-message-types",
      "server-realtime-message-types",
      "protocol-movement-modes",
      "protocol-animations",
      "protocol-emotes",
    ]) {
      expect(reasons).toContain(`[api-contract:${contract}]`);
    }
    expect(reasons).toContain("[file:skyline hitching/grappling]");
    expect(reasons).toContain("[file:Seven Society/secret progression/awakening/sigils]");
    expect(reasons).toContain("[file:timed runs/medals/best times]");
    expect(reasons).toContain("[import:skyline hitching/grappling]");
    expect(payload.inventory["no-prohibited-mechanics"]).toMatchObject({
      mode: "enforcing-zero-exceptions",
      exceptionsConfigured: 0,
      exceptionSlots: 0,
    });
    expect(payload.inventory["no-prohibited-mechanics"]?.findings).toBe(payload.violationCount);
    expect(payload.inventory["no-prohibited-mechanics"]?.violations).toBe(payload.violationCount);
    for (const item of payload.violations) {
      expect(item.file.length).toBeGreaterThan(0);
      expect(item.remediation.length).toBeGreaterThan(0);
    }
  });

  it("passes legitimate product systems while ignoring removal-contract tests, docs, scripts, and static data", () => {
    const fixture = fixtureFromFiles({
      "src/types/game.ts": `export type MovementMode = "grounded" | "jumping";
export interface PlayerTransform {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  movementMode: MovementMode;
  animation: "idle" | "walk" | "run" | "jump" | "wave";
}
export interface QuestProgress {
  discoveredLandmarks: string[];
  betaBridgePaintIndex: number;
}
`,
      "src/game/core/systems.ts": `export interface InputFrame {
  moveX: number;
  moveZ: number;
  sprint: boolean;
  jumpPressed: boolean;
  jumpHeld: boolean;
  interactPressed: boolean;
  primaryActionPressed: boolean;
  cameraDeltaX: number;
  cameraDeltaY: number;
}
`,
      "src/game/player/PlayerController.ts": `export interface PlayerController {
  readonly transform: unknown;
  readonly mode: unknown;
  readonly state: unknown;
  readonly activeInteraction: null;
  update(): void;
  teleport(): void;
  playEmote(id: string): void;
  dispose(): void;
}
`,
      "src/game/player/movement.ts": `export interface MovementTuning {
  walkSpeed: number;
  sprintSpeed: number;
  jumpVelocity: number;
}
export function stepMovement(input: { sprint: boolean; jumpPressed: boolean }) { return input.sprint || input.jumpPressed; }
`,
      "src/game/core/gameplay.ts": `export interface GameplayRuntime {
  load(): void;
  update(): void;
  updateNpcs(): void;
  offers(): void;
  interact(): void;
  playEmote(): void;
  applyRemotePaint(): void;
  questView(): void;
  npcStates(): void;
  discStates(): void;
  flush(): void;
  reset(): void;
  dispose(): void;
}
`,
      "src/game/persistence/types.ts": `export interface PersistedGameplay {
  bucketCompleted: string[];
  paintsApplied: number;
  emotesUsed: string[];
  eventsAttended: string[];
  traditionsHonored: string[];
}
export interface PersistedSave {
  version: number;
  savedAt: string;
  progress: unknown;
  gameplay: PersistedGameplay;
}
export interface PersistenceSystem {
  load(): void;
  save(): void;
  reset(): void;
  readonly storage: unknown;
}
`,
      "src/game/quests/types.ts": `export type GameplayEvent =
  | { type: "landmark-discovered" }
  | { type: "bucket-item-completed" }
  | { type: "paint-started" }
  | { type: "paint-applied" }
  | { type: "emote" }
  | { type: "event-entered" }
  | { type: "event-exited" }
  | { type: "crowd-moment" }
  | { type: "tradition-honored" }
  | { type: "landmark-nearby" }
  | { type: "toast" };
export interface QuestSystem {
  update(): void;
  interact(): void;
  interactions(): void;
  playEmote(): void;
  applyRemotePaint(): void;
  snapshot(): void;
  capture(): void;
  restore(): void;
}
`,
      "src/game/quests/system.ts": `export function legitimateQuestEvents() {
  return [
    { type: "landmark-discovered", landmarkId: "rotunda" },
    { type: "paint-applied", index: 1 },
    { type: "tradition-honored", traditionId: "memorial-names" },
    { type: "emote", emote: "wave" },
  ];
}
`,
      "src/game/npc/types.ts": `export type NpcKind = "walker" | "sitter" | "frisbee" | "singer" | "shuttle" | "jogger";
export type NpcActivity = "walking" | "jogging" | "sitting" | "playing" | "singing" | "driving" | "parked" | "wandering";
export interface NpcState {
  id: string;
  kind: NpcKind;
  activity: NpcActivity;
  x: number;
  z: number;
  heading: number;
  speed: number;
  phase: number;
}
export interface NpcSystem {
  readonly npcs: unknown[];
  readonly discs: unknown[];
  update(): void;
}
`,
      "src/game/npc/system.ts": `export function spawnAmbient() {
  return [
    { kind: "walker", activity: "walking" },
    { kind: "singer", activity: "singing" },
    { kind: "jogger", activity: "jogging" },
  ];
}
`,
      "src/game/net/client.ts": `export function sendChat(text: string) {
  return { type: "chat", text, sentAt: 10 };
}
`,
      "src/types/realtime.ts": `export type ClientRealtimeMessage =
  | { type: "hello" }
  | { type: "state" }
  | { type: "chat" }
  | { type: "emote" }
  | { type: "beta-paint" };
export type ServerRealtimeMessage =
  | { type: "welcome" }
  | { type: "presence" }
  | { type: "player-joined" }
  | { type: "player-left" }
  | { type: "player-state" }
  | { type: "chat" }
  | { type: "emote" }
  | { type: "beta-paint" }
  | { type: "error" };
`,
      "src/game/net/protocol.ts": `const MOVEMENT_MODES = ["grounded", "jumping"] as const;
const ANIMATIONS = ["idle", "walk", "run", "jump", "wave"] as const;
const EMOTES = ["wave", "cheer", "dance", "point"] as const;
export { ANIMATIONS, EMOTES, MOVEMENT_MODES };
`,
      "src/ui/ChatDock.tsx": `export function ChatDock() {
  const chatOpen = true;
  return <div>{chatOpen ? "chat" : ""}</div>;
}
`,
      "src/game/player/AvatarModel.tsx": `export function AvatarModel() {
  const stride = 0.75;
  return <group position-x={stride} />;
}
`,
      "src/game/world/vegetation.ts": `export function vegetationRotation() {
  const roll = 0.2;
  return roll;
}
`,
      "src/game/quests/catalog.ts": `export const ROTUNDA_COPY = "The echo of seven arches is architectural context, not collectible progression.";
`,
      "test/gameplay.test.ts": `import { expect, it } from "vitest";
it("removal contract", () => {
  expect("foundSevenMarks").not.toHaveProperty("unlockedGlide");
  expect("skyline:rotunda").toContain("skyline:");
  expect("run-started saber-tag echo-collected heckler-taunt mascot glide roll mantle flow").toBeTruthy();
});
`,
      "docs/removal-contract.md": "The retired skyline, Seven Society, echo, timed-run, glide, foam-saber, mascot, heckler, flow, roll, and mantle mechanics must not return.\n",
      "scripts/browser-perf-probe.mjs": "const legacy = { foundSevenMarks: [], unlockedGlide: false, bestTimesMs: {}, saberTags: 0, echoesFound: [], hecklersRepelled: 0 };\n",
      "public/data/world.json": "{\"name\":\"skyline echo ceremonial roll\"}\n",
    });
    const result = runChecker(prohibitedMechanicsArgs(fixture));
    expect(result.status).toBe(0);
    const payload = JSON.parse(result.stdout) as {
      ok: boolean;
      violations: unknown[];
      inventory: Record<string, { findings: number; violations: number; excepted: number }>;
    };
    expect(payload.ok).toBe(true);
    expect(payload.violations).toEqual([]);
    expect(payload.inventory["no-prohibited-mechanics"]).toMatchObject({ findings: 0, violations: 0, excepted: 0 });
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
