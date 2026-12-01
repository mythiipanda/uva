import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { access, copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { once } from "node:events";

interface FrameSummary {
  samples: number;
  medianFps: number;
  medianFrameMs: number;
  p95FrameMs: number;
  meanFrameMs: number;
  minFrameMs: number;
  maxFrameMs: number;
}

interface ProbeFrameSummary extends FrameSummary {
  elapsedMs: number;
  unsupported: boolean;
}

interface RenderSummary {
  available: boolean;
  source: string;
  reason: string | null;
  drawCalls: number | null;
  triangles: number | null;
  geometries: number | null;
  textures: number | null;
  programs: number | null;
}

interface WorldSummary {
  available: boolean;
  source: string;
  reason: string | null;
  parseMs: number | null;
  loadMs: number | null;
  bytes: number | null;
}

interface CameraProbeResult {
  applied: boolean;
  method: string;
  reason: string | null;
}

interface ViewpointPosition {
  x: number;
  y: number;
  z: number;
}

interface Viewpoint {
  position: ViewpointPosition;
  target?: ViewpointPosition;
  yaw?: number;
  pitch?: number;
}

interface ProbeMeasurement {
  id: string;
  label: string;
  viewpoint: Viewpoint;
  camera: CameraProbeResult;
  frame: ProbeFrameSummary;
  longTaskCount: number;
  render: RenderSummary;
}

interface StartupSummary {
  startupMs: number;
  samplesMs: number[];
  measurementCount: number;
  canvasReadyMs: number | null;
  automationWallMs: number;
  navigationMs: number | null;
  responseEndMs: number | null;
  domInteractiveMs: number | null;
  domContentLoadedMs: number | null;
  loadEventMs: number | null;
  firstPaintMs: number | null;
  firstContentfulPaintMs: number | null;
}

interface LongTaskEntry {
  name: string;
  startTimeMs: number;
  durationMs: number;
}

interface LongTaskSummary {
  count: number;
  totalMs: number;
  maxMs: number;
  tasks: LongTaskEntry[];
  observerError: string | null;
}

interface MemorySummary {
  usedJSHeapSizeBytes: number;
  totalJSHeapSizeBytes: number;
  jsHeapSizeLimitBytes: number | null;
  source: string;
}

interface NetworkSummary {
  requestCount: number;
  finishedCount: number;
  failedCount: number;
  totalEncodedBytes: number;
}

interface ConsoleSummary {
  errorCount: number;
  warningCount: number;
  errors: string[];
  warnings: string[];
}

interface HookSummary {
  perfHookAvailable: boolean;
  cameraControlAvailable: boolean;
  rendererInfoAvailable: boolean;
}

interface BrowserInfo {
  name: string;
  version: string;
  headless: boolean;
}

interface ViewportInfo {
  width: number;
  height: number;
  deviceScaleFactor: number;
}

interface PerfMeasurement {
  browser: BrowserInfo;
  viewport: ViewportInfo;
  startup: StartupSummary;
  frame: FrameSummary;
  longTasks: LongTaskSummary;
  memory: MemorySummary;
  network: NetworkSummary;
  console: ConsoleSummary;
  hooks: HookSummary;
  render: RenderSummary;
  world: WorldSummary;
  probes: ProbeMeasurement[];
  probeCount: number;
}

interface HarnessOptions {
  mode: "auto" | "baseline" | "compare";
  attach: string | null;
  skipBuild: boolean;
  port: number;
  warmupMs: number;
  sampleMs: number;
  settleMs: number;
  baselinePath: string;
  failOnRegression: boolean;
}

interface ProcessResult {
  code: number;
  stdout: string;
  stderr: string;
}

function usage(): string {
  return [
    "Usage: npm run perf -- [options]",
    "Options:",
    "  --mode=<auto|baseline|compare>  Default auto. Auto records a baseline when none exists, otherwise compares.",
    "  --attach=<url>                  Attach to an already running local app instead of building and starting preview.",
    "  --skip-build                    Start vite preview without rebuilding first.",
    "  --port=<port>                   Preview port, default 4173.",
    "  --warmup-ms=<ms>                Scene warmup duration, default 2500.",
    "  --sample-ms=<ms>                Frame sampling duration per viewpoint, default 1800.",
    "  --settle-ms=<ms>                Settle duration after each viewpoint, default 350.",
    "  --baseline=<path>               Baseline report path, default .artifacts/perf/baseline.json.",
    "  --fail-on-regression            Exit nonzero when compare mode reports a significant regression.",
  ].join("\n");
}

function readValue(argv: string[], index: number): { value: string; nextIndex: number } {
  const current = argv[index];
  const equalsAt = current.indexOf("=");
  if (equalsAt !== -1) return { value: current.slice(equalsAt + 1), nextIndex: index };
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) throw new Error(`Missing value for ${current}\n${usage()}`);
  return { value, nextIndex: index + 1 };
}

function positiveInteger(value: string, name: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`${name} must be a positive integer, got ${value}`);
  return parsed;
}

function parseArgs(argv: string[]): HarnessOptions {
  const options: HarnessOptions = {
    mode: "auto",
    attach: null,
    skipBuild: false,
    port: 4173,
    warmupMs: 2500,
    sampleMs: 1800,
    settleMs: 350,
    baselinePath: path.join(process.cwd(), ".artifacts", "perf", "baseline.json"),
    failOnRegression: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help") {
      console.log(usage());
      process.exit(0);
    }
    if (!arg.startsWith("--")) throw new Error(`Unexpected positional argument ${arg}\n${usage()}`);
    if (arg === "--skip-build") {
      options.skipBuild = true;
      continue;
    }
    if (arg === "--fail-on-regression") {
      options.failOnRegression = true;
      continue;
    }
    const equalsAt = arg.indexOf("=");
    const name = arg.slice(2, equalsAt === -1 ? undefined : equalsAt);
    const { value, nextIndex } = readValue(argv, index);
    index = nextIndex;

    if (name === "mode") {
      if (value !== "auto" && value !== "baseline" && value !== "compare") throw new Error(`mode must be auto, baseline, or compare, got ${value}`);
      options.mode = value;
    } else if (name === "attach") options.attach = value;
    else if (name === "port") options.port = positiveInteger(value, name);
    else if (name === "warmup-ms") options.warmupMs = positiveInteger(value, name);
    else if (name === "sample-ms") options.sampleMs = positiveInteger(value, name);
    else if (name === "settle-ms") options.settleMs = positiveInteger(value, name);
    else if (name === "baseline") options.baselinePath = path.resolve(process.cwd(), value);
    else throw new Error(`Unknown option --${name}\n${usage()}`);
  }

  return options;
}

function runProcess(command: string, args: string[], cwd: string): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

async function runChecked(command: string, args: string[], cwd: string, label: string): Promise<ProcessResult> {
  const result = await runProcess(command, args, cwd);
  if (result.code !== 0) {
    const output = (result.stderr || result.stdout).trim().slice(0, 6000);
    throw new Error(`${label} failed with exit code ${result.code}${output ? `\n${output}` : ""}`);
  }
  return result;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function recordField(value: unknown, pathName: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`browser probe report missing object ${pathName}`);
  return value;
}

function numberField(record: Record<string, unknown>, key: string, pathName: string): number {
  const value = record[key];
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`browser probe report missing numeric ${pathName}.${key}`);
  return value;
}

function integerField(record: Record<string, unknown>, key: string, pathName: string): number {
  const value = numberField(record, key, pathName);
  if (!Number.isInteger(value) || value < 0) throw new Error(`browser probe report invalid integer ${pathName}.${key}`);
  return value;
}

function stringField(record: Record<string, unknown>, key: string, pathName: string): string {
  const value = record[key];
  if (typeof value !== "string") throw new Error(`browser probe report missing string ${pathName}.${key}`);
  return value;
}

function booleanField(record: Record<string, unknown>, key: string, pathName: string): boolean {
  const value = record[key];
  if (typeof value !== "boolean") throw new Error(`browser probe report missing boolean ${pathName}.${key}`);
  return value;
}

function nullableNumberField(record: Record<string, unknown>, key: string, pathName: string): number | null {
  const value = record[key];
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`browser probe report invalid nullable number ${pathName}.${key}`);
  return value;
}

function nullableStringField(record: Record<string, unknown>, key: string, pathName: string): string | null {
  const value = record[key];
  if (value === null) return null;
  if (typeof value !== "string") throw new Error(`browser probe report invalid nullable string ${pathName}.${key}`);
  return value;
}

function stringArrayField(record: Record<string, unknown>, key: string, pathName: string): string[] {
  const value = record[key];
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new Error(`browser probe report invalid string array ${pathName}.${key}`);
  }
  return value;
}

function numberArrayField(record: Record<string, unknown>, key: string, pathName: string): number[] {
  const value = record[key];
  if (!Array.isArray(value) || value.some((item) => typeof item !== "number" || !Number.isFinite(item))) {
    throw new Error(`browser probe report invalid number array ${pathName}.${key}`);
  }
  return value;
}

function parseFrame(value: unknown, pathName: string): FrameSummary {
  const record = recordField(value, pathName);
  return {
    samples: integerField(record, "samples", pathName),
    medianFps: numberField(record, "medianFps", pathName),
    medianFrameMs: numberField(record, "medianFrameMs", pathName),
    p95FrameMs: numberField(record, "p95FrameMs", pathName),
    meanFrameMs: numberField(record, "meanFrameMs", pathName),
    minFrameMs: numberField(record, "minFrameMs", pathName),
    maxFrameMs: numberField(record, "maxFrameMs", pathName),
  };
}

function parseProbeFrame(value: unknown, pathName: string): ProbeFrameSummary {
  const frame = parseFrame(value, pathName);
  const record = recordField(value, pathName);
  return {
    ...frame,
    elapsedMs: numberField(record, "elapsedMs", pathName),
    unsupported: booleanField(record, "unsupported", pathName),
  };
}

function parseRender(value: unknown, pathName: string): RenderSummary {
  const record = recordField(value, pathName);
  return {
    available: booleanField(record, "available", pathName),
    source: stringField(record, "source", pathName),
    reason: nullableStringField(record, "reason", pathName),
    drawCalls: nullableNumberField(record, "drawCalls", pathName),
    triangles: nullableNumberField(record, "triangles", pathName),
    geometries: nullableNumberField(record, "geometries", pathName),
    textures: nullableNumberField(record, "textures", pathName),
    programs: nullableNumberField(record, "programs", pathName),
  };
}

function parseWorld(value: unknown): WorldSummary {
  const record = recordField(value, "world");
  return {
    available: booleanField(record, "available", "world"),
    source: stringField(record, "source", "world"),
    reason: nullableStringField(record, "reason", "world"),
    parseMs: nullableNumberField(record, "parseMs", "world"),
    loadMs: nullableNumberField(record, "loadMs", "world"),
    bytes: nullableNumberField(record, "bytes", "world"),
  };
}

function parsePosition(value: unknown, pathName: string): ViewpointPosition {
  const record = recordField(value, pathName);
  return {
    x: numberField(record, "x", pathName),
    y: numberField(record, "y", pathName),
    z: numberField(record, "z", pathName),
  };
}

function parseOptionalPosition(value: unknown, pathName: string): ViewpointPosition | undefined {
  if (value === undefined) return undefined;
  return parsePosition(value, pathName);
}

function parseOptionalNumber(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("browser probe report invalid optional viewpoint number");
  return value;
}

function parseViewpoint(value: unknown, pathName: string): Viewpoint {
  const record = recordField(value, pathName);
  return {
    position: parsePosition(record.position, `${pathName}.position`),
    target: parseOptionalPosition(record.target, `${pathName}.target`),
    yaw: parseOptionalNumber(record.yaw),
    pitch: parseOptionalNumber(record.pitch),
  };
}

function parseCamera(value: unknown, pathName: string): CameraProbeResult {
  const record = recordField(value, pathName);
  return {
    applied: booleanField(record, "applied", pathName),
    method: stringField(record, "method", pathName),
    reason: nullableStringField(record, "reason", pathName),
  };
}

function parseStartup(value: unknown): StartupSummary {
  const record = recordField(value, "startup");
  return {
    startupMs: numberField(record, "startupMs", "startup"),
    samplesMs: numberArrayField(record, "samplesMs", "startup"),
    measurementCount: integerField(record, "measurementCount", "startup"),
    canvasReadyMs: nullableNumberField(record, "canvasReadyMs", "startup"),
    automationWallMs: numberField(record, "automationWallMs", "startup"),
    navigationMs: nullableNumberField(record, "navigationMs", "startup"),
    responseEndMs: nullableNumberField(record, "responseEndMs", "startup"),
    domInteractiveMs: nullableNumberField(record, "domInteractiveMs", "startup"),
    domContentLoadedMs: nullableNumberField(record, "domContentLoadedMs", "startup"),
    loadEventMs: nullableNumberField(record, "loadEventMs", "startup"),
    firstPaintMs: nullableNumberField(record, "firstPaintMs", "startup"),
    firstContentfulPaintMs: nullableNumberField(record, "firstContentfulPaintMs", "startup"),
  };
}

function parseLongTasks(value: unknown): LongTaskSummary {
  const record = recordField(value, "longTasks");
  const rawTasks = record.tasks;
  if (!Array.isArray(rawTasks)) throw new Error("browser probe report invalid array longTasks.tasks");
  const tasks = rawTasks.map((task, index): LongTaskEntry => {
    const taskRecord = recordField(task, `longTasks.tasks[${index}]`);
    return {
      name: stringField(taskRecord, "name", `longTasks.tasks[${index}]`),
      startTimeMs: numberField(taskRecord, "startTimeMs", `longTasks.tasks[${index}]`),
      durationMs: numberField(taskRecord, "durationMs", `longTasks.tasks[${index}]`),
    };
  });
  return {
    count: integerField(record, "count", "longTasks"),
    totalMs: numberField(record, "totalMs", "longTasks"),
    maxMs: numberField(record, "maxMs", "longTasks"),
    tasks,
    observerError: nullableStringField(record, "observerError", "longTasks"),
  };
}

function parseMemory(value: unknown): MemorySummary {
  const record = recordField(value, "memory");
  return {
    usedJSHeapSizeBytes: numberField(record, "usedJSHeapSizeBytes", "memory"),
    totalJSHeapSizeBytes: numberField(record, "totalJSHeapSizeBytes", "memory"),
    jsHeapSizeLimitBytes: nullableNumberField(record, "jsHeapSizeLimitBytes", "memory"),
    source: stringField(record, "source", "memory"),
  };
}

function parseNetwork(value: unknown): NetworkSummary {
  const record = recordField(value, "network");
  return {
    requestCount: integerField(record, "requestCount", "network"),
    finishedCount: integerField(record, "finishedCount", "network"),
    failedCount: integerField(record, "failedCount", "network"),
    totalEncodedBytes: numberField(record, "totalEncodedBytes", "network"),
  };
}

function parseConsole(value: unknown): ConsoleSummary {
  const record = recordField(value, "console");
  return {
    errorCount: integerField(record, "errorCount", "console"),
    warningCount: integerField(record, "warningCount", "console"),
    errors: stringArrayField(record, "errors", "console"),
    warnings: stringArrayField(record, "warnings", "console"),
  };
}

function parseHooks(value: unknown): HookSummary {
  const record = recordField(value, "hooks");
  return {
    perfHookAvailable: booleanField(record, "perfHookAvailable", "hooks"),
    cameraControlAvailable: booleanField(record, "cameraControlAvailable", "hooks"),
    rendererInfoAvailable: booleanField(record, "rendererInfoAvailable", "hooks"),
  };
}

function parseBrowser(value: unknown): BrowserInfo {
  const record = recordField(value, "browser");
  return {
    name: stringField(record, "name", "browser"),
    version: stringField(record, "version", "browser"),
    headless: booleanField(record, "headless", "browser"),
  };
}

function parseViewport(value: unknown): ViewportInfo {
  const record = recordField(value, "viewport");
  return {
    width: integerField(record, "width", "viewport"),
    height: integerField(record, "height", "viewport"),
    deviceScaleFactor: numberField(record, "deviceScaleFactor", "viewport"),
  };
}

function parseProbe(value: unknown, index: number): ProbeMeasurement {
  const pathName = `probes[${index}]`;
  const record = recordField(value, pathName);
  return {
    id: stringField(record, "id", pathName),
    label: stringField(record, "label", pathName),
    viewpoint: parseViewpoint(record.viewpoint, `${pathName}.viewpoint`),
    camera: parseCamera(record.camera, `${pathName}.camera`),
    frame: parseProbeFrame(record.frame, `${pathName}.frame`),
    longTaskCount: integerField(record, "longTaskCount", pathName),
    render: parseRender(record.render, `${pathName}.render`),
  };
}

function parseMeasurement(raw: unknown): PerfMeasurement {
  const record = recordField(raw, "browser probe report");
  if (record.status !== "ok") {
    const error = typeof record.error === "string" ? record.error : "browser probe did not complete";
    throw new Error(error);
  }
  const probesValue = record.probes;
  if (!Array.isArray(probesValue)) throw new Error("browser probe report missing array probes");
  return {
    browser: parseBrowser(record.browser),
    viewport: parseViewport(record.viewport),
    startup: parseStartup(record.startup),
    frame: parseFrame(record.frame, "frame"),
    longTasks: parseLongTasks(record.longTasks),
    memory: parseMemory(record.memory),
    network: parseNetwork(record.network),
    console: parseConsole(record.console),
    hooks: parseHooks(record.hooks),
    render: parseRender(record.render, "render"),
    world: parseWorld(record.world),
    probes: probesValue.map((probe, index) => parseProbe(probe, index)),
    probeCount: integerField(record, "probeCount", "browser probe report"),
  };
}

function validateMeasurement(measurement: PerfMeasurement): string[] {
  const problems: string[] = [];
  if (measurement.frame.samples < 20) problems.push(`frame.samples must be at least 20, got ${measurement.frame.samples}`);
  if (measurement.frame.medianFrameMs <= 0) problems.push("frame.medianFrameMs must be positive");
  if (measurement.frame.p95FrameMs <= 0) problems.push("frame.p95FrameMs must be positive");
  if (measurement.frame.medianFps <= 0) problems.push("frame.medianFps must be positive");
  if (measurement.startup.startupMs <= 0) problems.push("startup.startupMs must be positive");
  if (measurement.startup.measurementCount !== measurement.startup.samplesMs.length) problems.push("startup.measurementCount does not match samplesMs length");
  if (measurement.startup.measurementCount < 3) problems.push("startup requires at least three measurements");
  if (measurement.memory.usedJSHeapSizeBytes <= 0) problems.push("memory.usedJSHeapSizeBytes must be positive");
  if (measurement.network.totalEncodedBytes < 0) problems.push("network.totalEncodedBytes cannot be negative");
  if (measurement.probes.length === 0) problems.push("at least one viewpoint probe is required");
  if (measurement.probeCount !== measurement.probes.length) problems.push("probeCount does not match probes length");
  measurement.probes.forEach((probe, index) => {
    if (probe.frame.unsupported) problems.push(`probes[${index}].frame is unsupported in this browser`);
    if (probe.frame.samples < 10) problems.push(`probes[${index}].frame.samples must be at least 10, got ${probe.frame.samples}`);
  });
  if (measurement.render.source === "hook" && (!measurement.render.available || measurement.render.drawCalls === null || measurement.render.triangles === null)) {
    problems.push("renderer hook is present but drawCalls or triangles are missing");
  }
  return problems;
}

async function buildApp(root: string): Promise<void> {
  const tscBin = path.join(root, "node_modules", "typescript", "bin", "tsc");
  const viteBin = path.join(root, "node_modules", "vite", "bin", "vite.js");
  if (!(await fileExists(tscBin)) || !(await fileExists(viteBin))) {
    throw new Error("dependencies are missing; run npm ci before npm run perf");
  }
  await runChecked(process.execPath, [tscBin, "-b"], root, "TypeScript build");
  await runChecked(process.execPath, [viteBin, "build"], root, "Vite build");
}

function validateAttachUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`--attach must be a valid URL, got ${value}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error(`--attach must use http or https, got ${value}`);
  return url.toString();
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function killProcessTree(child: ChildProcess): void {
  if (child.exitCode !== null) return;
  if (process.platform === "win32" && child.pid) {
    // Windows does not propagate ChildProcess.kill() to a process tree. The
    // harness owns this preview process, so taskkill is safe and prevents a
    // stale server from contaminating later measurements.
    spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
    return;
  }
  child.kill();
}

async function startPreview(root: string, port: number): Promise<{ child: ChildProcess; url: string }> {
  const viteBin = path.join(root, "node_modules", "vite", "bin", "vite.js");
  if (!(await fileExists(viteBin))) throw new Error("dependencies are missing; run npm ci before npm run perf");
  const child = spawn(process.execPath, [viteBin, "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  let spawnError: Error | null = null;
  child.stdout.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  child.stderr.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  child.on("error", (error) => {
    spawnError = error;
  });

  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15_000;
  const readSpawnError = (): Error | null => spawnError;
  while (Date.now() < deadline) {
    const startupError = readSpawnError();
    if (startupError) throw new Error(`vite preview failed to start: ${startupError.message}`);
    if (child.exitCode !== null) throw new Error(`vite preview exited with code ${child.exitCode}\n${output.trim()}`);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.ok) return { child, url };
    } catch {
      await delay(150);
    }
  }
  killProcessTree(child);
  throw new Error(`vite preview did not become ready at ${url}\n${output.trim()}`);
}

async function stopPreview(child: ChildProcess | null): Promise<void> {
  if (!child || child.exitCode !== null) return;
  killProcessTree(child);
  await Promise.race([once(child, "exit"), delay(2500)]);
}

async function gitInfo(root: string): Promise<{ branch: string; sha: string; dirty: boolean }> {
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

function relativePath(root: string, filePath: string): string {
  return path.relative(root, filePath).split(path.sep).join("/");
}

async function writeJson(filePath: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function writeMarkdownReport(root: string, inputPath: string, outputPath: string): Promise<void> {
  await runChecked(process.execPath, [path.join(root, "scripts", "perf-report.mjs"), "report", `--input=${inputPath}`, `--output=${outputPath}`], root, "performance markdown report");
}

async function writeComparisonReport(root: string, baselinePath: string, candidatePath: string, markdownPath: string, jsonPath: string): Promise<void> {
  await runChecked(
    process.execPath,
    [path.join(root, "scripts", "perf-report.mjs"), "compare", `--baseline=${baselinePath}`, `--candidate=${candidatePath}`, `--output=${markdownPath}`, `--json=${jsonPath}`],
    root,
    "performance comparison report",
  );
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const root = process.cwd();
  const outDir = path.join(root, ".artifacts", "perf");
  await mkdir(outDir, { recursive: true });

  const baselineExists = await fileExists(options.baselinePath);
  if (options.mode === "compare" && !baselineExists) {
    throw new Error(`compare mode requires a baseline report at ${options.baselinePath}; run npm run perf -- --mode=baseline first`);
  }
  const mode = options.mode === "auto" ? (baselineExists ? "compare" : "baseline") : options.mode;
  const generatedAt = new Date().toISOString();
  const runId = `${generatedAt.replace(/[:.]/g, "-")}-${mode}`;
  const runJsonPath = path.join(outDir, `${runId}.json`);
  const runMarkdownPath = path.join(outDir, `${runId}.md`);
  const latestJsonPath = path.join(outDir, "latest.json");
  const latestMarkdownPath = path.join(outDir, "latest.md");
  const probeOutputPath = path.join(outDir, `.probe-${runId}.tmp`);

  let preview: ChildProcess | null = null;
  try {
    let targetUrl: string;
    if (options.attach) {
      targetUrl = validateAttachUrl(options.attach);
    } else {
      if (!options.skipBuild) await buildApp(root);
      const started = await startPreview(root, options.port);
      preview = started.child;
      targetUrl = started.url;
    }

    const browserProbe = await runProcess(
      process.execPath,
      [
        path.join(root, "scripts", "browser-perf-probe.mjs"),
        `--url=${targetUrl}`,
        `--out=${probeOutputPath}`,
        `--warmup-ms=${options.warmupMs}`,
        `--sample-ms=${options.sampleMs}`,
        `--settle-ms=${options.settleMs}`,
        "--viewport=1280x720",
        "--headless=true",
      ],
      root,
    );
    if (browserProbe.code !== 0) {
      const output = (browserProbe.stderr || browserProbe.stdout).trim().slice(0, 6000);
      throw new Error(`browser performance probe failed with exit code ${browserProbe.code}${output ? `\n${output}` : ""}`);
    }

    const rawMeasurement: unknown = JSON.parse(await readFile(probeOutputPath, "utf8"));
    await rm(probeOutputPath, { force: true });
    const measurement = parseMeasurement(rawMeasurement);
    const problems = validateMeasurement(measurement);
    const validation = { complete: problems.length === 0, problems };
    const git = await gitInfo(root);
    const report = {
      schemaVersion: 1,
      kind: "uva-perf-report",
      status: validation.complete ? "ok" : "invalid",
      mode,
      generatedAt,
      run: {
        id: runId,
        command: `npm run perf${process.argv.length > 2 ? ` -- ${process.argv.slice(2).join(" ")}` : ""}`,
        targetUrl,
        attached: options.attach !== null,
        git,
        node: process.version,
        platform: process.platform,
        arch: process.arch,
      },
      workload: {
        warmupMs: options.warmupMs,
        sampleMs: options.sampleMs,
        settleMs: options.settleMs,
        viewpointCount: measurement.probeCount,
        deterministicProbes: measurement.probes.map((probe) => ({ id: probe.id, label: probe.label, viewpoint: probe.viewpoint })),
      },
      metrics: measurement,
      validation,
      artifacts: {
        json: relativePath(root, runJsonPath),
        markdown: relativePath(root, runMarkdownPath),
        latestJson: relativePath(root, latestJsonPath),
        latestMarkdown: relativePath(root, latestMarkdownPath),
      },
    };

    await writeJson(runJsonPath, report);
    await writeJson(latestJsonPath, report);
    await writeMarkdownReport(root, runJsonPath, runMarkdownPath);
    await copyFile(runMarkdownPath, latestMarkdownPath);

    if (!validation.complete) {
      throw new Error(`performance measurement is missing required fields:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
    }

    if (mode === "baseline") {
      const baselineMarkdownPath = path.join(outDir, "baseline.md");
      await copyFile(runJsonPath, options.baselinePath);
      await copyFile(runMarkdownPath, baselineMarkdownPath);
      console.log(`performance baseline written to ${relativePath(root, options.baselinePath)}`);
    } else {
      const compareJsonPath = path.join(outDir, "compare.json");
      const compareMarkdownPath = path.join(outDir, "compare.md");
      await writeComparisonReport(root, options.baselinePath, runJsonPath, compareMarkdownPath, compareJsonPath);
      if (options.failOnRegression) {
        const comparison: unknown = JSON.parse(await readFile(compareJsonPath, "utf8"));
        const regressions = isRecord(comparison) && Array.isArray(comparison.regressions) ? comparison.regressions : [];
        if (regressions.length > 0) throw new Error(`performance regression detected: ${regressions.join(", ")}`);
      }
      console.log(`performance comparison written to ${relativePath(root, compareMarkdownPath)}`);
    }

    console.log(
      `perf ${mode}: median ${measurement.frame.medianFrameMs.toFixed(2)} ms, p95 ${measurement.frame.p95FrameMs.toFixed(2)} ms, ` +
        `${measurement.frame.medianFps.toFixed(1)} fps, heap ${(measurement.memory.usedJSHeapSizeBytes / (1024 * 1024)).toFixed(1)} MiB, ` +
        `startup ${measurement.startup.startupMs.toFixed(0)} ms`,
    );
    console.log(`artifacts: ${relativePath(root, runJsonPath)} and ${relativePath(root, runMarkdownPath)}`);
    if (!measurement.hooks.cameraControlAvailable) {
      console.log("camera probes measured real frames but viewpoints were not applied because __UVA_PERF__.setViewpoint or teleport is unavailable");
    }
    if (!measurement.render.available) {
      console.log("renderer draw calls and triangles are unavailable because no renderer info hook is exposed");
    }
  } finally {
    await stopPreview(preview);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
