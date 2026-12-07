import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { access, copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { PRODUCTION_COUNTER_IDS, PRODUCTION_PHASE_IDS, validProductionAttributionSample } from "./lib/perf-attribution-consumption.mjs";

interface FrameSummary {
  samples: number;
  medianFps: number;
  p50FrameMs: number;
  medianFrameMs: number;
  p90FrameMs: number;
  p95FrameMs: number;
  p99FrameMs: number;
  meanFrameMs: number;
  minFrameMs: number;
  maxFrameMs: number;
  framesOver33ms: number;
  framesOver50ms: number;
}

interface RenderWorkloadSeries {
  alignment: string;
  startTimestampMs: (number | null)[];
  endTimestampMs: (number | null)[];
  drawCalls: (number | null)[];
  triangles: (number | null)[];
  resource?: (Record<string, unknown> | null)[] | undefined;
  missingCount: number;
}

interface ProbeFrameSummary extends FrameSummary {
  elapsedMs: number;
  unsupported: boolean;
  rawSamples: number[];
  renderWorkload?: RenderWorkloadSeries | undefined;
  frameAttribution?: Record<string, unknown> | undefined;
}

interface RenderMemoryEstimate {
  textureBytes: number;
  shadowBytes: number;
  totalBytes: number;
  source: string;
  auxiliaryTextureCount: number;
  bytesPerAuxiliaryTexture: number | null;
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
  textureBytes: number | null;
  shadowBytes: number | null;
  memoryEstimate: RenderMemoryEstimate;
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
  target?: ViewpointPosition | undefined;
  yaw?: number | undefined;
  pitch?: number | undefined;
}

interface PhaseTiming {
  startedAtWallMs: number;
  endedAtWallMs: number;
  startedAtMs: number;
  endedAtMs: number;
  durationMs: number;
}

interface MemoryWindow {
  before: MemorySummary;
  after: MemorySummary;
  growthBytes: number;
}

interface QualityStatusSnapshot {
  preference: string;
  activeLevel: string;
  deviceCeiling: string;
  resolutionScale: number;
  averageFrameMs: number;
  reason: string;
}

interface QualityStatusResult {
  available: boolean;
  reason: string | null;
  status: QualityStatusSnapshot | null;
}

interface ProbeQualitySummary {
  before: QualityStatusResult;
  after: QualityStatusResult;
}

interface ProbeMeasurement {
  id: string;
  label: string;
  kind: string;
  viewpoint: Viewpoint;
  camera: CameraProbeResult;
  frame: ProbeFrameSummary;
  longTaskCount: number;
  longTasks: LongTaskSummary;
  memory: MemoryWindow;
  quality: ProbeQualitySummary;
  network: NetworkSummary;
  console: ConsoleSummary;
  render: RenderSummary;
  timing: PhaseTiming;
}

interface PlayerPosition {
  x: number;
  y: number;
  z: number;
  yaw: number | null;
}

interface QualitySeriesEntry {
  atMs: number;
  timeMs: number;
  status: QualityStatusSnapshot | null;
}

interface QualityTransitionKey {
  activeLevel: string | null;
  resolutionScale: number | null;
}

interface QualityTransition {
  index: number;
  atMs: number;
  before: QualityTransitionKey;
  after: QualityTransitionKey;
  direction: "upgrade" | "downgrade" | "neutral";
}

interface MovementQualitySummary extends ProbeQualitySummary {
  series: QualitySeriesEntry[];
  transitions: QualityTransition[];
  resolutionEvents?: QualityTransition[] | undefined;
  adaptationObserved: boolean;
  finalFiveSecondTransitionCount: number;
}

interface ShadowLatticeStatus {
  available: boolean;
  reason: string | null;
  info: unknown;
}

interface ShadowLatticeSummary {
  available: boolean;
  reason: string | null;
  before: ShadowLatticeStatus;
  after: ShadowLatticeStatus;
  qualityTransitionCount: number;
}

interface MovementInputSummary {
  method: string;
  keys: string[];
  error: string | null;
}

interface TraversalExecutionSummary {
  method: string;
  updateCadenceMs: number;
  commandedDistanceMeters: number;
  teleportCount: number;
  failedTeleportCount: number;
  error: string | null;
}

interface TraversalPrewarmSummary extends TraversalExecutionSummary {
  enabled?: boolean | undefined;
  status?: string | undefined;
  settleMs?: number | undefined;
  measured: boolean;
  resetApplied: boolean;
  resetMethod: string | null;
  resetReason: string | null;
}

interface MovementMeasurement {
  id: string;
  label: string;
  kind: "input-sprint" | "kinematic-traversal";
  method: string;
  keysOrPath: unknown;
  evidenceLabel: string;
  viewpoint: Viewpoint;
  camera: CameraProbeResult;
  input: MovementInputSummary | null;
  traversal: TraversalExecutionSummary | null;
  traversalPrewarm: TraversalPrewarmSummary | null;
  movementMs: number;
  postWarmup: boolean;
  frame: ProbeFrameSummary;
  displacementMeters: number;
  displacement3DMeters: number;
  pathLengthMeters: number | null;
  pathCompletionRatio: number | null;
  player: {
    before: PlayerPosition | null;
    after: PlayerPosition | null;
  };
  memory: MemoryWindow;
  quality: MovementQualitySummary;
  shadowLattice: ShadowLatticeSummary;
  longTaskCount: number;
  longTasks: LongTaskSummary;
  longAnimationFrames: unknown[];
  eventTiming: unknown[];
  measureEntries: unknown[];
  paintEntries: unknown[];
  automation: Record<string, unknown> | null;
  trace: Record<string, unknown> | null;
  dropouts: unknown[];
  network: NetworkSummary;
  console: ConsoleSummary;
  render: RenderSummary;
  timing: PhaseTiming;
}

interface QualityRunSummary {
  requested: string;
  seededBeforeBoot: boolean;
  storageKey: string;
  initial: QualityStatusResult;
  final: QualityStatusResult;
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
  entryType?: string | undefined;
  attribution?: unknown;
  availableFields?: unknown;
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
  consoleErrorCount: number;
  pageErrorCount: number;
  errors: string[];
  consoleErrors: string[];
  pageErrors: string[];
  warnings: string[];
}

interface HookSummary {
  perfHookAvailable: boolean;
  cameraControlAvailable: boolean;
  rendererInfoAvailable: boolean;
}

export type GpuBackend = "default" | "d3d11" | "nvidia-egl" | "nvidia-vulkan";

interface BrowserLaunchInfo {
  headless: boolean;
  gpuBackend: GpuBackend;
  args: string[];
  ignoreDefaultArgs: string[];
}

interface WebGLProvenance {
  available: boolean;
  vendor: string | null;
  renderer: string | null;
  version: string | null;
  backend: string;
  softwareRenderer: boolean | null;
  error: string | null;
}

interface HostProvenance {
  os: {
    platform: string;
    release: string;
    arch: string;
    version: string | null;
  };
  cpu: {
    model: string | null;
    logicalProcessors: number;
  };
  memory: {
    totalBytes: number;
  };
  machineLabel: string | null;
}

interface BrowserInfo {
  name: string;
  version: string;
  headless: boolean;
  launch: BrowserLaunchInfo;
  webgl: WebGLProvenance;
}

interface ViewportInfo {
  width: number;
  height: number;
  deviceScaleFactor: number;
}

interface EnterGroundsEvidence {
  buttonFound: boolean;
  clicked: boolean;
  method: string | null;
  menuDismissed?: boolean | undefined;
  error: string | null;
}

interface PerfMeasurement {
  schemaVersion: 2 | 3;
  browser: BrowserInfo;
  host: HostProvenance;
  viewport: ViewportInfo;
  quality: QualityRunSummary;
  startup: StartupSummary;
  frame: FrameSummary;
  longTasks: LongTaskSummary;
  memory: MemorySummary;
  network: NetworkSummary;
  console: ConsoleSummary;
  hooks: HookSummary;
  render: RenderSummary;
  world: WorldSummary;
  metrics: { attribution: Record<string, unknown> } | null;
  probes: ProbeMeasurement[];
  probeCount: number;
  movements: MovementMeasurement[];
  movementCount: number;
  phases: unknown[];
  environment: { enterGrounds: EnterGroundsEvidence };
}

interface HarnessOptions {
  mode: "auto" | "baseline" | "compare";
  attach: string | null;
  skipBuild: boolean;
  port: number;
  warmupMs: number;
  sampleMs: number;
  settleMs: number;
  movementMs: number;
  quality: "auto" | "high";
  headless: boolean;
  gpuBackend: GpuBackend;
  trace: "off" | "attrib-light" | "attrib-deep";
  productionAttribution: "off" | "ring" | "timing";
  productionAttributionCapacity: number;
  traversalPrewarm: boolean;
  baselinePath: string;
  runOutputPath: string | null;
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
    "  --warmup-ms=<ms>                Scene warmup duration, default 4000.",
    "  --sample-ms=<ms>                Frame sampling duration per viewpoint, default 4000.",
    "  --settle-ms=<ms>                Settle duration after each viewpoint, default 1000.",
    "  --movement-ms=<ms>              Moving-camera frame sampling duration, default 9000.",
    "  --quality=<auto|high>           Quality preference seeded before app boot, default auto.",
    "  --headless=<boolean>            Launch Chromium headless, default true.",
    "  --gpu-backend=<default|d3d11|nvidia-egl|nvidia-vulkan>   Chromium GPU backend preference, default default.",
    "  --trace=<off|attrib-light|attrib-deep>  Chromium tracing attribution profile, default off.",
    "  --production-attribution=<off|ring|timing>  Production attribution mode, default off for strict frequency evidence.",
    "  --production-attribution-capacity=<1..10000>  Production attribution ring capacity when enabled, default 2400.",
    "  --traversal-prewarm=<on|off>   Run unmeasured traversal warmup before measured traversal, default on.",
    "  --baseline=<path>               Baseline report path, default .artifacts/perf/baseline.json.",
    "  --run-output=<path>             Copy the canonical raw JSON report byte-for-byte after validation.",
    "  --fail-on-regression            Exit nonzero when compare mode reports a significant regression.",
    "Environment:",
    "  UVA_PERF_MACHINE_LABEL            Optional non-sensitive machine label recorded in provenance.",
  ].join("\n");
}

function readValue(argv: string[], index: number): { value: string; nextIndex: number } {
  const current = argv[index];
  if (current === undefined) throw new Error(`Missing argument at index ${index}\n${usage()}`);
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
    warmupMs: 4000,
    sampleMs: 4000,
    settleMs: 1000,
    movementMs: 9000,
    quality: "auto",
    headless: true,
    gpuBackend: "default",
    trace: "off",
    productionAttribution: "off",
    productionAttributionCapacity: 2400,
    traversalPrewarm: true,
    baselinePath: path.join(process.cwd(), ".artifacts", "perf", "baseline.json"),
    runOutputPath: null,
    failOnRegression: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) throw new Error(`Missing argument at index ${index}\n${usage()}`);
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
    else if (name === "movement-ms") options.movementMs = positiveInteger(value, name);
    else if (name === "quality") {
      if (value !== "auto" && value !== "high") throw new Error(`quality must be auto or high, got ${value}`);
      options.quality = value;
    } else if (name === "headless") {
      if (value !== "true" && value !== "false") throw new Error(`headless must be true or false, got ${value}`);
      options.headless = value === "true";
    } else if (name === "gpu-backend") {
      if (!["default", "d3d11", "nvidia-egl", "nvidia-vulkan"].includes(value)) throw new Error(`gpu-backend must be default, d3d11, nvidia-egl, or nvidia-vulkan, got ${value}`);
      options.gpuBackend = value as GpuBackend;
    } else if (name === "trace") {
      if (value !== "off" && value !== "attrib-light" && value !== "attrib-deep") throw new Error(`trace must be off, attrib-light, or attrib-deep, got ${value}`);
      options.trace = value;
    } else if (name === "production-attribution") {
      if (value !== "off" && value !== "ring" && value !== "timing") throw new Error(`production-attribution must be off, ring, or timing, got ${value}`);
      options.productionAttribution = value;
    } else if (name === "production-attribution-capacity") {
      const capacity = positiveInteger(value, name);
      if (capacity > 10000) throw new Error(`production-attribution-capacity must be between 1 and 10000, got ${value}`);
      options.productionAttributionCapacity = capacity;
    } else if (name === "traversal-prewarm") {
      if (value !== "on" && value !== "off") throw new Error(`traversal-prewarm must be on or off, got ${value}`);
      options.traversalPrewarm = value === "on";
    } else if (name === "baseline") options.baselinePath = path.resolve(process.cwd(), value);
    else if (name === "run-output") options.runOutputPath = path.resolve(process.cwd(), value);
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

function unknownArrayField(record: Record<string, unknown>, key: string, pathName: string): unknown[] {
  const value = record[key];
  if (!Array.isArray(value)) throw new Error(`browser probe report missing array ${pathName}.${key}`);
  return value;
}

function nullableRecordField(record: Record<string, unknown>, key: string, pathName: string): Record<string, unknown> | null {
  const value = record[key];
  if (value === null) return null;
  if (!isRecord(value)) throw new Error(`browser probe report invalid nullable object ${pathName}.${key}`);
  return value;
}

function nullableRecordArrayField(record: Record<string, unknown>, key: string, pathName: string): (Record<string, unknown> | null)[] {
  const value = record[key];
  if (!Array.isArray(value) || value.some((item) => item !== null && !isRecord(item))) {
    throw new Error(`browser probe report invalid nullable object array ${pathName}.${key}`);
  }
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

function nullableNumberArrayField(record: Record<string, unknown>, key: string, pathName: string): (number | null)[] {
  const value = record[key];
  if (!Array.isArray(value) || value.some((item) => item !== null && (typeof item !== "number" || !Number.isFinite(item)))) {
    throw new Error(`browser probe report invalid nullable number array ${pathName}.${key}`);
  }
  return value;
}

function parseFrame(value: unknown, pathName: string): FrameSummary {
  const record = recordField(value, pathName);
  return {
    samples: integerField(record, "samples", pathName),
    medianFps: numberField(record, "medianFps", pathName),
    p50FrameMs: numberField(record, "p50FrameMs", pathName),
    medianFrameMs: numberField(record, "medianFrameMs", pathName),
    p90FrameMs: numberField(record, "p90FrameMs", pathName),
    p95FrameMs: numberField(record, "p95FrameMs", pathName),
    p99FrameMs: numberField(record, "p99FrameMs", pathName),
    meanFrameMs: numberField(record, "meanFrameMs", pathName),
    minFrameMs: numberField(record, "minFrameMs", pathName),
    maxFrameMs: numberField(record, "maxFrameMs", pathName),
    framesOver33ms: integerField(record, "framesOver33ms", pathName),
    framesOver50ms: integerField(record, "framesOver50ms", pathName),
  };
}

function parseRenderWorkload(value: unknown, pathName: string): RenderWorkloadSeries | undefined {
  if (value === undefined) return undefined;
  const record = recordField(value, pathName);
  const parsed = {
    alignment: stringField(record, "alignment", pathName),
    startTimestampMs: nullableNumberArrayField(record, "startTimestampMs", pathName),
    endTimestampMs: nullableNumberArrayField(record, "endTimestampMs", pathName),
    drawCalls: nullableNumberArrayField(record, "drawCalls", pathName),
    triangles: nullableNumberArrayField(record, "triangles", pathName),
    resource: record.resource === undefined ? undefined : nullableRecordArrayField(record, "resource", pathName),
    missingCount: integerField(record, "missingCount", pathName),
  };
  const length = parsed.drawCalls.length;
  if (
    parsed.startTimestampMs.length !== length ||
    parsed.endTimestampMs.length !== length ||
    parsed.triangles.length !== length ||
    (parsed.resource !== undefined && parsed.resource.length !== length)
  ) {
    throw new Error(`browser probe report inconsistent array lengths in ${pathName}`);
  }
  return parsed;
}

function parseProbeFrame(value: unknown, pathName: string): ProbeFrameSummary {
  const frame = parseFrame(value, pathName);
  const record = recordField(value, pathName);
  if (record.frameAttribution !== undefined && !isRecord(record.frameAttribution)) {
    throw new Error(`browser probe report invalid object ${pathName}.frameAttribution`);
  }
  return {
    ...frame,
    elapsedMs: numberField(record, "elapsedMs", pathName),
    unsupported: booleanField(record, "unsupported", pathName),
    rawSamples: numberArrayField(record, "rawSamples", pathName),
    renderWorkload: parseRenderWorkload(record.renderWorkload, `${pathName}.renderWorkload`),
    frameAttribution: record.frameAttribution as Record<string, unknown> | undefined,
  };
}

function parseRenderMemoryEstimate(value: unknown, pathName: string): RenderMemoryEstimate {
  const record = recordField(value, pathName);
  return {
    textureBytes: numberField(record, "textureBytes", pathName),
    shadowBytes: numberField(record, "shadowBytes", pathName),
    totalBytes: numberField(record, "totalBytes", pathName),
    source: stringField(record, "source", pathName),
    auxiliaryTextureCount: integerField(record, "auxiliaryTextureCount", pathName),
    bytesPerAuxiliaryTexture: nullableNumberField(record, "bytesPerAuxiliaryTexture", pathName),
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
    textureBytes: nullableNumberField(record, "textureBytes", pathName),
    shadowBytes: nullableNumberField(record, "shadowBytes", pathName),
    memoryEstimate: parseRenderMemoryEstimate(record.memoryEstimate, `${pathName}.memoryEstimate`),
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

function parseLongTasks(value: unknown, pathName = "longTasks"): LongTaskSummary {
  const record = recordField(value, pathName);
  const rawTasks = record.tasks;
  if (!Array.isArray(rawTasks)) throw new Error(`browser probe report invalid array ${pathName}.tasks`);
  const tasks = rawTasks.map((task, index): LongTaskEntry => {
    const taskRecord = recordField(task, `${pathName}.tasks[${index}]`);
    return {
      ...taskRecord,
      name: stringField(taskRecord, "name", `${pathName}.tasks[${index}]`),
      startTimeMs: numberField(taskRecord, "startTimeMs", `${pathName}.tasks[${index}]`),
      durationMs: numberField(taskRecord, "durationMs", `${pathName}.tasks[${index}]`),
    };
  });
  return {
    count: integerField(record, "count", pathName),
    totalMs: numberField(record, "totalMs", pathName),
    maxMs: numberField(record, "maxMs", pathName),
    tasks,
    observerError: nullableStringField(record, "observerError", pathName),
  };
}

function parseMemory(value: unknown, pathName = "memory"): MemorySummary {
  const record = recordField(value, pathName);
  return {
    usedJSHeapSizeBytes: numberField(record, "usedJSHeapSizeBytes", pathName),
    totalJSHeapSizeBytes: numberField(record, "totalJSHeapSizeBytes", pathName),
    jsHeapSizeLimitBytes: nullableNumberField(record, "jsHeapSizeLimitBytes", pathName),
    source: stringField(record, "source", pathName),
  };
}

function parseMemoryWindow(value: unknown, pathName: string): MemoryWindow {
  const record = recordField(value, pathName);
  return {
    before: parseMemory(record.before, `${pathName}.before`),
    after: parseMemory(record.after, `${pathName}.after`),
    growthBytes: numberField(record, "growthBytes", pathName),
  };
}

function parseNetwork(value: unknown, pathName = "network"): NetworkSummary {
  const record = recordField(value, pathName);
  return {
    requestCount: integerField(record, "requestCount", pathName),
    finishedCount: integerField(record, "finishedCount", pathName),
    failedCount: integerField(record, "failedCount", pathName),
    totalEncodedBytes: numberField(record, "totalEncodedBytes", pathName),
  };
}

function parseConsole(value: unknown, pathName = "console"): ConsoleSummary {
  const record = recordField(value, pathName);
  return {
    errorCount: integerField(record, "errorCount", pathName),
    warningCount: integerField(record, "warningCount", pathName),
    consoleErrorCount: integerField(record, "consoleErrorCount", pathName),
    pageErrorCount: integerField(record, "pageErrorCount", pathName),
    errors: stringArrayField(record, "errors", pathName),
    consoleErrors: stringArrayField(record, "consoleErrors", pathName),
    pageErrors: stringArrayField(record, "pageErrors", pathName),
    warnings: stringArrayField(record, "warnings", pathName),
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

function gpuBackendField(record: Record<string, unknown>, key: string, pathName: string): GpuBackend {
  const value = stringField(record, key, pathName);
  if (!["default", "d3d11", "nvidia-egl", "nvidia-vulkan"].includes(value)) throw new Error(`browser probe report invalid GPU backend ${pathName}.${key}`);
  return value as GpuBackend;
}

function parseBrowserLaunch(value: unknown): BrowserLaunchInfo {
  const pathName = "browser.launch";
  const record = recordField(value, pathName);
  return {
    headless: booleanField(record, "headless", pathName),
    gpuBackend: gpuBackendField(record, "gpuBackend", pathName),
    args: stringArrayField(record, "args", pathName),
    ignoreDefaultArgs: stringArrayField(record, "ignoreDefaultArgs", pathName),
  };
}

function parseWebGLProvenance(value: unknown): WebGLProvenance {
  const pathName = "browser.webgl";
  const record = recordField(value, pathName);
  return {
    available: booleanField(record, "available", pathName),
    vendor: nullableStringField(record, "vendor", pathName),
    renderer: nullableStringField(record, "renderer", pathName),
    version: nullableStringField(record, "version", pathName),
    backend: stringField(record, "backend", pathName),
    softwareRenderer: record.softwareRenderer === null ? null : booleanField(record, "softwareRenderer", pathName),
    error: nullableStringField(record, "error", pathName),
  };
}

function parseHostProvenance(value: unknown): HostProvenance {
  const pathName = "host";
  const record = recordField(value, pathName);
  const osRecord = recordField(record.os, `${pathName}.os`);
  const cpuRecord = recordField(record.cpu, `${pathName}.cpu`);
  const memoryRecord = recordField(record.memory, `${pathName}.memory`);
  return {
    os: {
      platform: stringField(osRecord, "platform", `${pathName}.os`),
      release: stringField(osRecord, "release", `${pathName}.os`),
      arch: stringField(osRecord, "arch", `${pathName}.os`),
      version: nullableStringField(osRecord, "version", `${pathName}.os`),
    },
    cpu: {
      model: nullableStringField(cpuRecord, "model", `${pathName}.cpu`),
      logicalProcessors: integerField(cpuRecord, "logicalProcessors", `${pathName}.cpu`),
    },
    memory: {
      totalBytes: numberField(memoryRecord, "totalBytes", `${pathName}.memory`),
    },
    machineLabel: nullableStringField(record, "machineLabel", pathName),
  };
}

function parseBrowser(value: unknown): BrowserInfo {
  const record = recordField(value, "browser");
  return {
    name: stringField(record, "name", "browser"),
    version: stringField(record, "version", "browser"),
    headless: booleanField(record, "headless", "browser"),
    launch: parseBrowserLaunch(record.launch),
    webgl: parseWebGLProvenance(record.webgl),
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

function parseTiming(value: unknown, pathName: string): PhaseTiming {
  const record = recordField(value, pathName);
  return {
    startedAtWallMs: numberField(record, "startedAtWallMs", pathName),
    endedAtWallMs: numberField(record, "endedAtWallMs", pathName),
    startedAtMs: numberField(record, "startedAtMs", pathName),
    endedAtMs: numberField(record, "endedAtMs", pathName),
    durationMs: numberField(record, "durationMs", pathName),
  };
}

function parseQualityStatusSnapshot(value: unknown, pathName: string): QualityStatusSnapshot {
  const record = recordField(value, pathName);
  return {
    preference: stringField(record, "preference", pathName),
    activeLevel: stringField(record, "activeLevel", pathName),
    deviceCeiling: stringField(record, "deviceCeiling", pathName),
    resolutionScale: numberField(record, "resolutionScale", pathName),
    averageFrameMs: numberField(record, "averageFrameMs", pathName),
    reason: stringField(record, "reason", pathName),
  };
}

function parseQualityStatusResult(value: unknown, pathName: string): QualityStatusResult {
  const record = recordField(value, pathName);
  const status = record.status;
  return {
    available: booleanField(record, "available", pathName),
    reason: nullableStringField(record, "reason", pathName),
    status: status === null ? null : parseQualityStatusSnapshot(status, `${pathName}.status`),
  };
}

function parseProbeQuality(value: unknown, pathName: string): ProbeQualitySummary {
  const record = recordField(value, pathName);
  return {
    before: parseQualityStatusResult(record.before, `${pathName}.before`),
    after: parseQualityStatusResult(record.after, `${pathName}.after`),
  };
}

function parsePlayerPosition(value: unknown, pathName: string): PlayerPosition | null {
  if (value === null) return null;
  const record = recordField(value, pathName);
  return {
    x: numberField(record, "x", pathName),
    y: numberField(record, "y", pathName),
    z: numberField(record, "z", pathName),
    yaw: nullableNumberField(record, "yaw", pathName),
  };
}

function parseQualitySeriesEntry(value: unknown, pathName: string): QualitySeriesEntry {
  const record = recordField(value, pathName);
  const status = record.status;
  return {
    atMs: numberField(record, "atMs", pathName),
    timeMs: numberField(record, "timeMs", pathName),
    status: status === null ? null : parseQualityStatusSnapshot(status, `${pathName}.status`),
  };
}

function parseQualityTransitionKey(value: unknown, pathName: string): QualityTransitionKey {
  const record = recordField(value, pathName);
  return {
    activeLevel: nullableStringField(record, "activeLevel", pathName),
    resolutionScale: nullableNumberField(record, "resolutionScale", pathName),
  };
}

function parseQualityTransition(value: unknown, pathName: string): QualityTransition {
  const record = recordField(value, pathName);
  return {
    index: integerField(record, "index", pathName),
    atMs: numberField(record, "atMs", pathName),
    before: parseQualityTransitionKey(record.before, `${pathName}.before`),
    after: parseQualityTransitionKey(record.after, `${pathName}.after`),
    direction: parseQualityTransitionDirection(record.direction, pathName),
  };
}

function parseQualityTransitionDirection(value: unknown, pathName: string): "upgrade" | "downgrade" | "neutral" {
  if (value !== "upgrade" && value !== "downgrade" && value !== "neutral") {
    throw new Error(`browser probe report invalid transition direction ${pathName}.direction`);
  }
  return value;
}

function parseMovementQuality(value: unknown, pathName: string): MovementQualitySummary {
  const record = recordField(value, pathName);
  const seriesValue = record.series;
  if (!Array.isArray(seriesValue)) throw new Error(`browser probe report missing array ${pathName}.series`);
  const transitionsValue = record.transitions;
  if (!Array.isArray(transitionsValue)) throw new Error(`browser probe report missing array ${pathName}.transitions`);
  return {
    before: parseQualityStatusResult(record.before, `${pathName}.before`),
    after: parseQualityStatusResult(record.after, `${pathName}.after`),
    series: seriesValue.map((entry, index) => parseQualitySeriesEntry(entry, `${pathName}.series[${index}]`)),
    transitions: transitionsValue.map((entry, index) => parseQualityTransition(entry, `${pathName}.transitions[${index}]`)),
    resolutionEvents: record.resolutionEvents === undefined ? undefined : unknownArrayField(record, "resolutionEvents", pathName).map((entry, index) => parseQualityTransition(entry, `${pathName}.resolutionEvents[${index}]`)),
    adaptationObserved: booleanField(record, "adaptationObserved", pathName),
    finalFiveSecondTransitionCount: integerField(record, "finalFiveSecondTransitionCount", pathName),
  };
}

function parseShadowLatticeStatus(value: unknown, pathName: string): ShadowLatticeStatus {
  const record = recordField(value, pathName);
  return {
    available: booleanField(record, "available", pathName),
    reason: nullableStringField(record, "reason", pathName),
    info: record.info ?? null,
  };
}

function parseShadowLattice(value: unknown, pathName: string): ShadowLatticeSummary {
  const record = recordField(value, pathName);
  return {
    available: booleanField(record, "available", pathName),
    reason: nullableStringField(record, "reason", pathName),
    before: parseShadowLatticeStatus(record.before, `${pathName}.before`),
    after: parseShadowLatticeStatus(record.after, `${pathName}.after`),
    qualityTransitionCount: integerField(record, "qualityTransitionCount", pathName),
  };
}

function parseProbe(value: unknown, index: number): ProbeMeasurement {
  const pathName = `probes[${index}]`;
  const record = recordField(value, pathName);
  return {
    id: stringField(record, "id", pathName),
    label: stringField(record, "label", pathName),
    kind: stringField(record, "kind", pathName),
    viewpoint: parseViewpoint(record.viewpoint, `${pathName}.viewpoint`),
    camera: parseCamera(record.camera, `${pathName}.camera`),
    frame: parseProbeFrame(record.frame, `${pathName}.frame`),
    longTaskCount: integerField(record, "longTaskCount", pathName),
    longTasks: parseLongTasks(record.longTasks, `${pathName}.longTasks`),
    memory: parseMemoryWindow(record.memory, `${pathName}.memory`),
    quality: parseProbeQuality(record.quality, `${pathName}.quality`),
    network: parseNetwork(record.network, `${pathName}.network`),
    console: parseConsole(record.console, `${pathName}.console`),
    render: parseRender(record.render, `${pathName}.render`),
    timing: parseTiming(record.timing, `${pathName}.timing`),
  };
}

function parseMovementInput(value: unknown, pathName: string): MovementInputSummary | null {
  if (value === null) return null;
  const record = recordField(value, pathName);
  return {
    method: stringField(record, "method", pathName),
    keys: stringArrayField(record, "keys", pathName),
    error: nullableStringField(record, "error", pathName),
  };
}

function parseTraversalExecution(value: unknown, pathName: string): TraversalExecutionSummary | null {
  if (value === null) return null;
  const record = recordField(value, pathName);
  return {
    method: stringField(record, "method", pathName),
    updateCadenceMs: numberField(record, "updateCadenceMs", pathName),
    commandedDistanceMeters: numberField(record, "commandedDistanceMeters", pathName),
    teleportCount: integerField(record, "teleportCount", pathName),
    failedTeleportCount: integerField(record, "failedTeleportCount", pathName),
    error: nullableStringField(record, "error", pathName),
  };
}

function parseTraversalPrewarm(value: unknown, pathName: string): TraversalPrewarmSummary | null {
  if (value === null || value === undefined) return null;
  const record = recordField(value, pathName);
  const execution = parseTraversalExecution(record, pathName);
  if (execution === null) throw new Error(`browser probe report invalid ${pathName}`);
  return {
    ...execution,
    enabled: record.enabled === undefined ? undefined : booleanField(record, "enabled", pathName),
    status: record.status === undefined ? undefined : stringField(record, "status", pathName),
    settleMs: record.settleMs === undefined ? undefined : numberField(record, "settleMs", pathName),
    measured: booleanField(record, "measured", pathName),
    resetApplied: booleanField(record, "resetApplied", pathName),
    resetMethod: nullableStringField(record, "resetMethod", pathName),
    resetReason: nullableStringField(record, "resetReason", pathName),
  };
}

function movementKind(value: unknown, pathName: string): "input-sprint" | "kinematic-traversal" {
  if (value !== "input-sprint" && value !== "kinematic-traversal") {
    throw new Error(`browser probe report invalid movement kind ${pathName}.kind`);
  }
  return value;
}

function parseMovement(value: unknown, index: number): MovementMeasurement {
  const pathName = `movements[${index}]`;
  const record = recordField(value, pathName);
  const player = recordField(record.player, `${pathName}.player`);
  if (!("keysOrPath" in record)) throw new Error(`browser probe report missing ${pathName}.keysOrPath`);
  return {
    id: stringField(record, "id", pathName),
    label: stringField(record, "label", pathName),
    kind: movementKind(record.kind, pathName),
    method: stringField(record, "method", pathName),
    keysOrPath: record.keysOrPath,
    evidenceLabel: stringField(record, "evidenceLabel", pathName),
    viewpoint: parseViewpoint(record.viewpoint, `${pathName}.viewpoint`),
    camera: parseCamera(record.camera, `${pathName}.camera`),
    input: parseMovementInput(record.input, `${pathName}.input`),
    traversal: parseTraversalExecution(record.traversal, `${pathName}.traversal`),
    traversalPrewarm: parseTraversalPrewarm(record.traversalPrewarm, `${pathName}.traversalPrewarm`),
    movementMs: numberField(record, "movementMs", pathName),
    postWarmup: booleanField(record, "postWarmup", pathName),
    frame: parseProbeFrame(record.frame, `${pathName}.frame`),
    displacementMeters: numberField(record, "displacementMeters", pathName),
    displacement3DMeters: numberField(record, "displacement3DMeters", pathName),
    pathLengthMeters: nullableNumberField(record, "pathLengthMeters", pathName),
    pathCompletionRatio: nullableNumberField(record, "pathCompletionRatio", pathName),
    player: {
      before: parsePlayerPosition(player.before, `${pathName}.player.before`),
      after: parsePlayerPosition(player.after, `${pathName}.player.after`),
    },
    memory: parseMemoryWindow(record.memory, `${pathName}.memory`),
    quality: parseMovementQuality(record.quality, `${pathName}.quality`),
    shadowLattice: parseShadowLattice(record.shadowLattice, `${pathName}.shadowLattice`),
    longTaskCount: integerField(record, "longTaskCount", pathName),
    longTasks: parseLongTasks(record.longTasks, `${pathName}.longTasks`),
    longAnimationFrames: record.longAnimationFrames === undefined ? [] : unknownArrayField(record, "longAnimationFrames", pathName),
    eventTiming: record.eventTiming === undefined ? [] : unknownArrayField(record, "eventTiming", pathName),
    measureEntries: record.measureEntries === undefined ? [] : unknownArrayField(record, "measureEntries", pathName),
    paintEntries: record.paintEntries === undefined ? [] : unknownArrayField(record, "paintEntries", pathName),
    automation: record.automation === undefined ? null : nullableRecordField(record, "automation", pathName),
    trace: record.trace === undefined ? null : nullableRecordField(record, "trace", pathName),
    dropouts: record.dropouts === undefined ? [] : unknownArrayField(record, "dropouts", pathName),
    network: parseNetwork(record.network, `${pathName}.network`),
    console: parseConsole(record.console, `${pathName}.console`),
    render: parseRender(record.render, `${pathName}.render`),
    timing: parseTiming(record.timing, `${pathName}.timing`),
  };
}

function parseQualityRun(value: unknown): QualityRunSummary {
  const pathName = "quality";
  const record = recordField(value, pathName);
  return {
    requested: stringField(record, "requested", pathName),
    seededBeforeBoot: booleanField(record, "seededBeforeBoot", pathName),
    storageKey: stringField(record, "storageKey", pathName),
    initial: parseQualityStatusResult(record.initial, `${pathName}.initial`),
    final: parseQualityStatusResult(record.final, `${pathName}.final`),
  };
}

function parseMetrics(value: unknown, schemaVersion: 2 | 3): { attribution: Record<string, unknown> } | null {
  if (schemaVersion === 2) {
    if (value === undefined) return null;
    throw new Error("browser probe report schemaVersion 2 must not define schema-v3 metrics evidence");
  }
  const metrics = recordField(value, "metrics");
  const attribution = recordField(metrics.attribution, "metrics.attribution");
  for (const key of ["observerHealth", "phaseAlignment", "trace", "automationTimeline"]) {
    recordField(attribution[key], `metrics.attribution.${key}`);
  }
  stringField(attribution, "instrumentationVersion", "metrics.attribution");
  return { attribution };
}

export function parseMeasurement(raw: unknown): PerfMeasurement {
  const record = recordField(raw, "browser probe report");
  if (record.schemaVersion !== 2 && record.schemaVersion !== 3) throw new Error(`browser probe report schemaVersion must be 2 or 3, got ${String(record.schemaVersion)}`);
  const schemaVersion = record.schemaVersion;
  if (record.status !== "ok") {
    const error = typeof record.error === "string" ? record.error : "browser probe did not complete";
    throw new Error(error);
  }
  const probesValue = record.probes;
  if (!Array.isArray(probesValue)) throw new Error("browser probe report missing array probes");
  const movementsValue = record.movements;
  if (!Array.isArray(movementsValue)) throw new Error("browser probe report missing array movements");
  const phasesValue = record.phases;
  if (!Array.isArray(phasesValue)) throw new Error("browser probe report missing array phases");
  return {
    schemaVersion,
    browser: parseBrowser(record.browser),
    host: parseHostProvenance(record.host),
    viewport: parseViewport(record.viewport),
    quality: parseQualityRun(record.quality),
    startup: parseStartup(record.startup),
    frame: parseFrame(record.frame, "frame"),
    longTasks: parseLongTasks(record.longTasks),
    memory: parseMemory(record.memory),
    network: parseNetwork(record.network),
    console: parseConsole(record.console),
    hooks: parseHooks(record.hooks),
    render: parseRender(record.render, "render"),
    world: parseWorld(record.world),
    metrics: parseMetrics(record.metrics, schemaVersion),
    probes: probesValue.map((probe, index) => parseProbe(probe, index)),
    probeCount: integerField(record, "probeCount", "browser probe report"),
    movements: movementsValue.map((movement, index) => parseMovement(movement, index)),
    movementCount: integerField(record, "movementCount", "browser probe report"),
    phases: phasesValue,
    environment: parseEnvironment(record.environment),
  };
}

function parseEnvironment(value: unknown): { enterGrounds: EnterGroundsEvidence } {
  const record = recordField(value, "environment");
  const enter = recordField(record.enterGrounds, "environment.enterGrounds");
  return {
    enterGrounds: {
      buttonFound: booleanField(enter, "buttonFound", "environment.enterGrounds"),
      clicked: booleanField(enter, "clicked", "environment.enterGrounds"),
      method: nullableStringField(enter, "method", "environment.enterGrounds"),
      menuDismissed: typeof enter.menuDismissed === "boolean" ? enter.menuDismissed : undefined,
      error: nullableStringField(enter, "error", "environment.enterGrounds"),
    },
  };
}

const REQUIRED_STATIC_PROBE_IDS = Object.freeze([
  "rotunda-overview",
  "lawn-center",
  "west-grounds",
  "south-grounds",
  "vegetation-close",
  "corner-university-streetwall",
  "mccormick-dorm-court",
]);

const REQUIRED_MOVEMENT_IDS = Object.freeze([
  "moving-lawn-sprint",
  "traversal-corner-streetwall",
  "traversal-mccormick-court",
]);

function renderEvidenceIncomplete(render: RenderSummary): boolean {
  return !render.available || render.drawCalls === null || render.triangles === null;
}

function fixedHighStatusValid(result: QualityStatusResult): boolean {
  return result.available === true &&
    result.status !== null &&
    result.status.activeLevel === "high" &&
    Math.abs(result.status.resolutionScale - 1) <= 0.0005;
}

function observerHealthEntryValid(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const observing = value.observing === true;
  const explicitError = typeof value.error === "string" && value.error.length > 0;
  return observing || explicitError;
}

function dropoutClassificationValid(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value.classification)) return false;
  const classification = value.classification;
  return typeof classification.category === "string" &&
    classification.category !== "host-noise" &&
    typeof classification.confidence === "string" &&
    typeof classification.releaseMeaning === "string" &&
    Array.isArray(classification.reasons) &&
    classification.reasons.every((reason) => typeof reason === "string");
}

function productionRingStateValid(state: unknown): boolean {
  if (!isRecord(state)) return false;
  return state.schemaVersion === 1 &&
    state.kind === "uva-production-perf-attribution" &&
    typeof state.enabled === "boolean" &&
    typeof state.userTiming === "boolean" &&
    Number.isInteger(state.capacity) &&
    (state.capacity as number) >= 1 &&
    (state.capacity as number) <= 10000 &&
    Number.isInteger(state.ringSamples) &&
    Number.isInteger(state.totalFramesRecorded) &&
    Number.isInteger(state.overflowDroppedSamples);
}

function validateProductionAttributionProvenance(value: unknown, pathName: string, problems: string[]): void {
  if (!isRecord(value)) {
    problems.push(`${pathName} production attribution provenance is missing`);
    return;
  }
  const activation = value.activation;
  if (!isRecord(activation) || (activation.requested !== "off" && activation.requested !== "ring" && activation.requested !== "timing") || activation.defaultOff !== true) {
    problems.push(`${pathName}.activation must explicitly preserve off/ring/timing provenance and the default-off contract`);
  }
  if (!isRecord(value.ring) || !Number.isInteger(value.ring.capacity) || !Number.isInteger(value.ring.capturedSamples) || !Number.isInteger(value.ring.overflowDroppedSamplesDelta)) {
    problems.push(`${pathName}.ring must preserve capacity, captured sample count, and overflow delta`);
  }
  const counterIds = value.counterIds;
  if (!Array.isArray(counterIds) || PRODUCTION_COUNTER_IDS.some((counter) => !counterIds.includes(counter))) {
    problems.push(`${pathName}.counterIds must preserve the complete production counter contract`);
  }
  const counterSemantics = value.counterSemantics;
  if (!isRecord(counterSemantics) || PRODUCTION_COUNTER_IDS.some((counter) => typeof counterSemantics[counter] !== "string")) {
    problems.push(`${pathName}.counterSemantics must preserve complete counter semantics`);
  }
  if (!isRecord(value.unavailablePhases) || Object.values(value.unavailablePhases).some((reason) => typeof reason !== "string" || reason.length === 0)) {
    problems.push(`${pathName}.unavailablePhases must remain explicit`);
  }
  const phaseIds = value.phaseIds;
  if (!Array.isArray(phaseIds) || PRODUCTION_PHASE_IDS.some((phase) => !phaseIds.includes(phase))) {
    problems.push(`${pathName}.phaseIds must preserve the complete production phase contract`);
  }
  if (!Array.isArray(value.windows)) problems.push(`${pathName}.windows join/ring health is missing`);
}

function validateMovementProductionAttribution(movement: MovementMeasurement, index: number, requested: string, problems: string[]): void {
  const pathName = `movements[${index}].frame.frameAttribution.production`;
  const production = movement.frame.frameAttribution?.production;
  if (!isRecord(production)) {
    problems.push(`${pathName} is missing`);
    return;
  }
  if (!isRecord(production.activation) || production.activation.requested !== requested) {
    problems.push(`${pathName}.activation does not match the run-level production attribution request`);
  }
  if (!productionRingStateValid(production.state)) {
    problems.push(`${pathName}.state must preserve schema-v1 ring state`);
    return;
  }
  const state = production.state as Record<string, unknown>;
  const productionSamples = production.samples;
  if (!Array.isArray(productionSamples) || productionSamples.some((sample) => !validProductionAttributionSample(sample))) {
    problems.push(`${pathName}.samples must preserve only valid ordered schema-v1 ring samples`);
  } else if (productionSamples.some((sample, sampleIndex) => {
    if (sampleIndex === 0 || !isRecord(sample)) return false;
    const previous = productionSamples[sampleIndex - 1];
    return !isRecord(previous) || (sample.frameIndex as number) <= (previous.frameIndex as number) || (sample.rafTimestampMs as number) < (previous.rafTimestampMs as number);
  })) {
    problems.push(`${pathName}.samples must remain ordered oldest-to-newest`);
  }
  if (!Array.isArray(production.joinedFrames) || production.joinedFrames.length !== movement.frame.rawSamples.length) {
    problems.push(`${pathName}.joinedFrames must align one production join decision with every harness rAF interval`);
  }
  if (!isRecord(production.joinHealth) || production.joinHealth.clock !== "shared browser performance.now() origin; wall-clock is not used") {
    problems.push(`${pathName}.joinHealth must preserve same-origin rafTimestampMs clock semantics`);
  }
  if (!isRecord(production.capture) || !Number.isInteger(production.capture.capacity) || !Number.isInteger(production.capture.samples) || !Number.isInteger(production.capture.overflowDroppedSamplesDelta)) {
    problems.push(`${pathName}.capture must preserve ring capacity/sample/overflow semantics`);
  }
  if (!isRecord(production.unavailablePhases) || Object.keys(production.unavailablePhases).length === 0) {
    problems.push(`${pathName}.unavailablePhases must remain explicit`);
  }
  const joinHealth = production.joinHealth;
  if (requested === "off") {
    if (production.enabled === true || state.enabled === true || (Array.isArray(production.samples) && production.samples.length !== 0)) {
      problems.push(`${pathName} contaminates strict frequency evidence while production attribution is off`);
    }
    if (!isRecord(joinHealth) || (joinHealth.status !== "disabled" && joinHealth.status !== "unavailable")) {
      problems.push(`${pathName}.joinHealth must be explicitly disabled or unavailable for strict frequency evidence`);
    }
    return;
  }
  if (production.enabled !== true || state.enabled !== true || production.available !== true) {
    problems.push(`${pathName} was explicitly requested but is not enabled and available`);
    return;
  }
  const health = production.joinHealth;
  if (!isRecord(health) || (health.status !== "exact" && health.status !== "exact-or-near-exact") || health.unmatchedHarnessFrames !== 0 || (Array.isArray(health.unmatchedProductionSamples) && health.unmatchedProductionSamples.length !== 0) || (Array.isArray(health.malformedSamples) && health.malformedSamples.length !== 0)) {
    problems.push(`${pathName}.joinHealth must be exact/near-exact with no unmatched or malformed evidence for an explicit attribution run`);
  }
  movement.dropouts.forEach((dropout, dropoutIndex) => {
    if (!isRecord(dropout) || !isRecord(dropout.overlaps) || !isRecord(dropout.overlaps.production)) {
      problems.push(`movements[${index}].dropouts[${dropoutIndex}] lacks per-dropout production-evidence overlap`);
    }
  });
}

function validateSchemaV3Attribution(measurement: PerfMeasurement): string[] {
  const problems: string[] = [];
  const attribution = measurement.metrics?.attribution;
  if (!attribution) {
    problems.push("schema-v3 metrics.attribution is missing");
    return problems;
  }
  const observerHealth = attribution.observerHealth;
  if (!isRecord(observerHealth)) {
    problems.push("schema-v3 observerHealth is missing");
  } else {
    if (observerHealth.performanceObserverAvailable !== true) problems.push("schema-v3 PerformanceObserver is unavailable");
    if (!Array.isArray(observerHealth.supportedEntryTypes)) problems.push("schema-v3 observerHealth.supportedEntryTypes must be an array");
    if (!observerHealthEntryValid(observerHealth.longtask)) problems.push("schema-v3 longtask observer is neither observing nor explicitly unavailable");
    if (!observerHealthEntryValid(observerHealth.longAnimationFrame)) problems.push("schema-v3 long-animation-frame observer is neither observing nor explicitly unavailable");
    if (!observerHealthEntryValid(observerHealth.event)) problems.push("schema-v3 event-timing observer is neither observing nor explicitly unavailable");
  }
  const automationTimeline = attribution.automationTimeline;
  if (!isRecord(automationTimeline) || typeof automationTimeline.entryCount !== "number") {
    problems.push("schema-v3 automationTimeline health is incomplete");
  }
  const trace = attribution.trace;
  if (!isRecord(trace) || typeof trace.enabled !== "boolean" || typeof trace.profile !== "string" || !Array.isArray(trace.categories) || !isRecord(trace.clockSync)) {
    problems.push("schema-v3 trace provenance is incomplete");
  }
  const hostMonitor = attribution.hostMonitor;
  if (!isRecord(hostMonitor) || typeof hostMonitor.available !== "boolean" || (hostMonitor.available === false && typeof hostMonitor.reason !== "string")) {
    problems.push("schema-v3 hostMonitor availability must be explicit");
  }
  validateProductionAttributionProvenance(attribution.productionAttribution, "schema-v3 metrics.attribution.productionAttribution", problems);
  const productionActivation = isRecord(attribution.productionAttribution) && isRecord(attribution.productionAttribution.activation)
    ? attribution.productionAttribution.activation.requested
    : "missing";
  const requestedProductionAttribution = typeof productionActivation === "string" ? productionActivation : "missing";

  measurement.movements.forEach((movement, index) => {
    validateMovementProductionAttribution(movement, index, requestedProductionAttribution, problems);
    if (!Array.isArray(movement.longAnimationFrames)) problems.push(`movements[${index}].longAnimationFrames must be an array`);
    if (!Array.isArray(movement.eventTiming)) problems.push(`movements[${index}].eventTiming must be an array`);
    if (!Array.isArray(movement.dropouts)) problems.push(`movements[${index}].dropouts must be an array`);
    if (movement.dropouts.length !== movement.frame.framesOver33ms) {
      problems.push(`movements[${index}] must classify every frame over 33 ms (dropouts ${movement.dropouts.length}, frames ${movement.frame.framesOver33ms})`);
    }
    movement.dropouts.forEach((dropout, dropoutIndex) => {
      if (!dropoutClassificationValid(dropout)) problems.push(`movements[${index}].dropouts[${dropoutIndex}] lacks a valid non-host-noise classification`);
    });
    if (!isRecord(movement.automation) || !Array.isArray(movement.automation.entries)) problems.push(`movements[${index}].automation entries are missing`);
    if (!isRecord(movement.trace) || typeof movement.trace.enabled !== "boolean" || typeof movement.trace.profile !== "string" || !Array.isArray(movement.trace.categories) || !isRecord(movement.trace.clockSync)) {
      problems.push(`movements[${index}].trace provenance is incomplete`);
    } else if (movement.trace.enabled === true) {
      const health = isRecord(movement.trace.health) ? movement.trace.health : {};
      const explicitTraceFailure = typeof movement.trace.error === "string" ||
        typeof health.streamReadError === "string" ||
        typeof health.parseError === "string" ||
        health.tracingCompleteTimedOut === true;
      if (typeof movement.trace.artifactPath !== "string" && !explicitTraceFailure) {
        problems.push(`movements[${index}] tracing is enabled but neither artifact nor explicit failure is present`);
      }
      const fit = isRecord(movement.trace.clockSync) && isRecord(movement.trace.clockSync.fit) ? movement.trace.clockSync.fit : null;
      if (typeof movement.trace.error !== "string" && (fit === null || typeof fit.status !== "string" || (fit.status !== "fitted-cdp-performance-metric" && typeof fit.reason !== "string"))) {
        problems.push(`movements[${index}] trace clock-sync health is missing a fit status or explicit reason`);
      }
    }
    if (!isRecord(movement.frame.frameAttribution) || !isRecord(movement.frame.frameAttribution.memory)) {
      problems.push(`movements[${index}].frameAttribution memory evidence is missing`);
    }
    if (!movement.frame.renderWorkload || !Array.isArray(movement.frame.renderWorkload.resource)) {
      problems.push(`movements[${index}].renderWorkload.resource series is missing`);
    }
    if (movement.kind === "kinematic-traversal") {
      if (movement.traversalPrewarm === null) {
        problems.push(`movements[${index}].traversalPrewarm is missing`);
      } else {
        const prewarm = movement.traversalPrewarm;
        if (prewarm.measured !== false) problems.push(`movements[${index}].traversalPrewarm must remain unmeasured warmup evidence`);
        if (typeof prewarm.enabled !== "boolean") problems.push(`movements[${index}].traversalPrewarm.enabled evidence is missing`);
        if (typeof prewarm.status !== "string") problems.push(`movements[${index}].traversalPrewarm.status evidence is missing`);
        if (!Number.isFinite(prewarm.settleMs)) problems.push(`movements[${index}].traversalPrewarm.settleMs evidence is missing`);
        if (prewarm.enabled === true && (!prewarm.resetApplied || prewarm.error !== null || prewarm.failedTeleportCount !== 0)) {
          problems.push(`movements[${index}].traversalPrewarm did not complete and reset cleanly`);
        }
        if (prewarm.enabled === false && prewarm.status !== "skipped-by-option") {
          problems.push(`movements[${index}].traversalPrewarm disabled state must be explicitly marked skipped-by-option`);
        }
      }
    }
  });
  return problems;
}

export function validateMeasurement(measurement: PerfMeasurement): string[] {
  const problems: string[] = [];
  if (measurement.schemaVersion === 3) problems.push(...validateSchemaV3Attribution(measurement));
  if (measurement.browser.name !== "chromium") problems.push(`browser must be chromium, got ${measurement.browser.name}`);
  if (measurement.browser.launch.headless !== measurement.browser.headless) problems.push("browser launch headless provenance does not match browser headless state");
  if (!measurement.browser.webgl.available) problems.push("browser WebGL provenance is unavailable");
  if (!measurement.browser.webgl.vendor) problems.push("browser WebGL vendor provenance is missing");
  if (!measurement.browser.webgl.renderer) problems.push("browser WebGL renderer provenance is missing");
  if (!measurement.browser.webgl.version) problems.push("browser WebGL version provenance is missing");
  if (measurement.viewport.width !== 1280 || measurement.viewport.height !== 720 || measurement.viewport.deviceScaleFactor !== 1) {
    problems.push("viewport must be exactly 1280x720 with deviceScaleFactor 1");
  }
  if (!measurement.host.os.platform || !measurement.host.os.release || !measurement.host.os.arch) problems.push("host OS provenance is incomplete");
  if (!measurement.host.cpu.model) problems.push("host CPU model provenance is missing");
  if (measurement.host.cpu.logicalProcessors < 1) problems.push("host logical processor count must be positive");
  if (measurement.host.memory.totalBytes <= 0) problems.push("host total memory must be positive");
  if (measurement.frame.samples < 120) problems.push(`aggregate frame.samples must be at least 120, got ${measurement.frame.samples}`);
  if (measurement.frame.medianFrameMs <= 0 || measurement.frame.p95FrameMs <= 0 || measurement.frame.p99FrameMs <= 0) problems.push("frame percentiles must be positive");
  if (measurement.frame.medianFps <= 0) problems.push("frame.medianFps must be positive");
  if (measurement.startup.startupMs <= 0) problems.push("startup.startupMs must be positive");
  if (measurement.startup.measurementCount !== measurement.startup.samplesMs.length) problems.push("startup.measurementCount does not match samplesMs length");
  if (measurement.startup.measurementCount !== 5) problems.push(`startup requires exactly five measurements, got ${measurement.startup.measurementCount}`);
  if (measurement.memory.usedJSHeapSizeBytes <= 0) problems.push("memory.usedJSHeapSizeBytes must be positive");
  if (measurement.network.totalEncodedBytes < 0) problems.push("network.totalEncodedBytes cannot be negative");
  if (measurement.network.failedCount !== 0) problems.push(`network.failedCount must be zero, got ${measurement.network.failedCount}`);
  if (measurement.console.errorCount !== 0 || measurement.console.consoleErrorCount !== 0 || measurement.console.pageErrorCount !== 0) {
    problems.push("whole-run console and page error counts must be zero");
  }
  if (measurement.probeCount !== measurement.probes.length) problems.push("probeCount does not match probes length");
  if (measurement.movementCount !== measurement.movements.length) problems.push("movementCount does not match movements length");
  for (const requiredProbeId of REQUIRED_STATIC_PROBE_IDS) {
    if (!measurement.probes.some((probe) => probe.id === requiredProbeId)) problems.push(`missing required static probe ${requiredProbeId}`);
  }
  for (const requiredMovementId of REQUIRED_MOVEMENT_IDS) {
    if (!measurement.movements.some((movement) => movement.id === requiredMovementId)) problems.push(`missing required movement route ${requiredMovementId}`);
  }

  measurement.probes.forEach((probe, index) => {
    if (probe.camera.applied !== true) problems.push(`probes[${index}] viewpoint was not applied${probe.camera.reason ? `: ${probe.camera.reason}` : ""}`);
    if (probe.frame.unsupported) problems.push(`probes[${index}].frame is unsupported in this browser`);
    if (probe.frame.samples < 120) problems.push(`probes[${index}].frame.samples must be at least 120, got ${probe.frame.samples}`);
    if (probe.frame.samples !== probe.frame.rawSamples.length) problems.push(`probes[${index}].frame.samples does not match rawSamples length`);
    if (probe.network.failedCount !== 0) problems.push(`probes[${index}].network.failedCount must be zero`);
    if (probe.console.errorCount !== 0 || probe.console.consoleErrorCount !== 0 || probe.console.pageErrorCount !== 0) problems.push(`probes[${index}] console/page error counts must be zero`);
    if (renderEvidenceIncomplete(probe.render)) problems.push(`probes[${index}].render does not expose numeric drawCalls and triangles`);
    if (!probe.quality.before.available || !probe.quality.after.available) problems.push(`probes[${index}].quality must be available before and after`);
    if (measurement.quality.requested === "high" && (!fixedHighStatusValid(probe.quality.before) || !fixedHighStatusValid(probe.quality.after))) {
      problems.push(`probes[${index}] fixed-high quality did not remain high at resolution scale 1`);
    }
  });

  measurement.movements.forEach((movement, index) => {
    if (movement.camera.applied !== true) problems.push(`movements[${index}] start viewpoint was not applied${movement.camera.reason ? `: ${movement.camera.reason}` : ""}`);
    if (movement.frame.unsupported) problems.push(`movements[${index}].frame is unsupported in this browser`);
    if (movement.frame.samples < 180) problems.push(`movements[${index}].frame.samples must be at least 180, got ${movement.frame.samples}`);
    if (movement.frame.samples !== movement.frame.rawSamples.length) problems.push(`movements[${index}].frame.samples does not match rawSamples length`);
    if (movement.postWarmup !== true) problems.push(`movements[${index}] must run after warmup`);
    if (movement.network.failedCount !== 0) problems.push(`movements[${index}].network.failedCount must be zero`);
    if (movement.console.errorCount !== 0 || movement.console.consoleErrorCount !== 0 || movement.console.pageErrorCount !== 0) problems.push(`movements[${index}] console/page error counts must be zero`);
    if (renderEvidenceIncomplete(movement.render)) problems.push(`movements[${index}].render does not expose numeric drawCalls and triangles`);
    if (movement.quality.series.length < 2) problems.push(`movements[${index}].quality.series requires at least two samples`);
    for (let seriesIndex = 1; seriesIndex < movement.quality.series.length; seriesIndex += 1) {
      if (movement.quality.series[seriesIndex]!.atMs < movement.quality.series[seriesIndex - 1]!.atMs) {
        problems.push(`movements[${index}].quality.series atMs values must be monotonic`);
        break;
      }
    }
    if (!movement.quality.before.available || !movement.quality.after.available) problems.push(`movements[${index}].quality must be available before and after`);
    if (movement.kind === "input-sprint") {
      if (movement.method !== "playwright-keyboard-input") problems.push(`movements[${index}] input sprint method is invalid`);
      if (movement.input?.error) problems.push(`movement keyboard input failed: ${movement.input.error}`);
      if (movement.displacementMeters < 35) problems.push(`moving-lawn-sprint displacement ${movement.displacementMeters.toFixed(2)} m is below 35 m`);
    } else {
      if (movement.method !== "teleport-interpolated-polyline") problems.push(`movements[${index}] traversal method is invalid`);
      if (movement.evidenceLabel !== "kinematic-render-cost-not-collision-or-asset-streaming-proof") problems.push(`movements[${index}] traversal evidence label is invalid`);
      if (movement.traversal === null) problems.push(`movements[${index}] traversal execution evidence is missing`);
      if (movement.traversal?.error) problems.push(`movements[${index}] traversal execution failed: ${movement.traversal.error}`);
      if (movement.traversal !== null && movement.traversal.failedTeleportCount !== 0) problems.push(`movements[${index}] traversal has failed teleports`);
      if (movement.pathCompletionRatio === null || movement.pathCompletionRatio < 0.98) {
        problems.push(`movements[${index}] pathCompletionRatio must be at least 0.98, got ${movement.pathCompletionRatio ?? "missing"}`);
      }
    }
    if (measurement.quality.requested === "high") {
      if (!fixedHighStatusValid(movement.quality.before) || !fixedHighStatusValid(movement.quality.after)) {
        problems.push(`movements[${index}] fixed-high quality did not remain high at resolution scale 1`);
      }
      if (movement.quality.transitions.length !== 0) problems.push(`movements[${index}] fixed-high quality had ${movement.quality.transitions.length} transition(s)`);
    }
  });

  if (measurement.quality.requested !== "auto" && measurement.quality.requested !== "high") problems.push(`quality.requested must be auto or high, got ${measurement.quality.requested}`);
  if (!measurement.quality.seededBeforeBoot) problems.push("quality preference was not seeded before app boot");
  if (!measurement.quality.initial.available || !measurement.quality.final.available) problems.push("quality status must be available before and after measurement");
  if (measurement.quality.requested === "high" && (!fixedHighStatusValid(measurement.quality.initial) || !fixedHighStatusValid(measurement.quality.final))) {
    problems.push("fixed-high run did not remain active level high at resolution scale 1");
  }
  const enterGrounds = measurement.environment.enterGrounds;
  if (!enterGrounds.clicked || enterGrounds.menuDismissed === false) problems.push("Enter the Grounds menu flow did not complete; gameplay measurements are invalid");
  if (measurement.phases.length !== measurement.probes.length + measurement.movements.length + 1) {
    problems.push("phases must include exactly one startup phase, one per static probe, and one per movement/traversal");
  }
  const expectedPhaseIds = new Set([
    "startup",
    ...measurement.probes.map((probe) => `probe:${probe.id}`),
    ...measurement.movements.map((movement) => `movement:${movement.id}`),
  ]);
  const actualPhaseIds = new Set<string>();
  for (const phaseValue of measurement.phases) {
    if (!isRecord(phaseValue) || typeof phaseValue.id !== "string") {
      problems.push("every phase must expose a string id");
      continue;
    }
    if (actualPhaseIds.has(phaseValue.id)) problems.push(`duplicate phase id ${phaseValue.id}`);
    actualPhaseIds.add(phaseValue.id);
  }
  for (const expected of expectedPhaseIds) {
    if (!actualPhaseIds.has(expected)) problems.push(`missing phase ${expected}`);
  }
  if (renderEvidenceIncomplete(measurement.render)) problems.push("top-level renderer evidence does not expose numeric drawCalls and triangles");
  return problems;
}

type EvidenceClass = "production-preview-real-gpu" | "production-preview-software-renderer-diagnostic" | "development-diagnostic" | "invalid-release-evidence";

function releaseScope(measurement: PerfMeasurement): string {
  return `desktop-${measurement.host.os.platform}-chromium-production-preview-real-gpu-${measurement.browser.webgl.backend ?? "unknown"}`;
}

function classifyEvidence(
  measurement: PerfMeasurement,
  validation: { complete: boolean },
  provenance: { attached: boolean; production: boolean; preview: boolean; skipBuild: boolean; dirty: boolean },
): EvidenceClass {
  if (!validation.complete) return "invalid-release-evidence";
  if (provenance.attached || !provenance.production || !provenance.preview || provenance.skipBuild || provenance.dirty) return "development-diagnostic";
  if (measurement.schemaVersion === 3 && measurement.movements.some((movement) => movement.kind === "kinematic-traversal" && movement.traversalPrewarm?.enabled === false)) return "development-diagnostic";
  const productionAttribution = measurement.metrics?.attribution.productionAttribution;
  const productionRequested = isRecord(productionAttribution) && isRecord(productionAttribution.activation) ? productionAttribution.activation.requested : "off";
  if (productionRequested !== "off" || (isRecord(productionAttribution) && productionAttribution.enabled === true)) return "development-diagnostic";
  if (!measurement.browser.webgl.available || measurement.browser.webgl.error !== null) return "invalid-release-evidence";
  if (measurement.browser.webgl.softwareRenderer !== false) return "production-preview-software-renderer-diagnostic";
  if (!measurement.browser.webgl.vendor || !measurement.browser.webgl.renderer || !measurement.browser.webgl.version) return "invalid-release-evidence";
  if (measurement.browser.webgl.backend === "unavailable" || measurement.browser.webgl.backend === "unknown") return "invalid-release-evidence";
  if (measurement.viewport.width !== 1280 || measurement.viewport.height !== 720 || measurement.viewport.deviceScaleFactor !== 1) return "invalid-release-evidence";
  return "production-preview-real-gpu";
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

export interface BrowserProbeCommandOptions {
  warmupMs: number;
  sampleMs: number;
  settleMs: number;
  movementMs: number;
  quality: "auto" | "high";
  headless: boolean;
  gpuBackend: GpuBackend;
  trace?: "off" | "attrib-light" | "attrib-deep" | undefined;
  productionAttribution?: "off" | "ring" | "timing" | undefined;
  productionAttributionCapacity?: number | undefined;
  traversalPrewarm?: boolean | undefined;
}

export function browserProbeArguments(root: string, targetUrl: string, probeOutputPath: string, options: BrowserProbeCommandOptions): string[] {
  return [
    path.join(root, "scripts", "browser-perf-probe.mjs"),
    `--url=${targetUrl}`,
    `--out=${probeOutputPath}`,
    `--warmup-ms=${options.warmupMs}`,
    `--sample-ms=${options.sampleMs}`,
    `--settle-ms=${options.settleMs}`,
    `--movement-ms=${options.movementMs}`,
    `--quality=${options.quality}`,
    "--viewport=1280x720",
    `--headless=${options.headless}`,
    `--gpu-backend=${options.gpuBackend}`,
    `--trace=${options.trace ?? "off"}`,
    `--production-attribution=${options.productionAttribution ?? "off"}`,
    `--production-attribution-capacity=${options.productionAttributionCapacity ?? 2400}`,
    `--traversal-prewarm=${options.traversalPrewarm === false ? "off" : "on"}`,
  ];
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
      browserProbeArguments(root, targetUrl, probeOutputPath, options),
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
    const runProvenance = {
      attached: options.attach !== null,
      production: options.attach === null,
      preview: options.attach === null,
      skipBuild: options.skipBuild,
      dirty: git.dirty,
    };
    const evidenceClass = classifyEvidence(measurement, validation, runProvenance);
    const report = {
      schemaVersion: measurement.schemaVersion,
      kind: "uva-perf-report",
      status: validation.complete ? "ok" : "invalid",
      mode,
      generatedAt,
      run: {
        id: runId,
        command: `npm run perf${process.argv.length > 2 ? ` -- ${process.argv.slice(2).join(" ")}` : ""}`,
        targetUrl,
        attached: options.attach !== null,
        build: {
          production: options.attach === null,
          preview: options.attach === null,
          skipBuild: options.skipBuild,
        },
        git,
        node: process.version,
        platform: process.platform,
        arch: process.arch,
      },
      workload: {
        warmupMs: options.warmupMs,
        sampleMs: options.sampleMs,
        settleMs: options.settleMs,
        movementMs: options.movementMs,
        qualityPreference: options.quality,
        headless: options.headless,
        gpuBackend: options.gpuBackend,
        trace: options.trace,
        productionAttribution: options.productionAttribution,
        productionAttributionCapacity: options.productionAttributionCapacity,
        traversalPrewarm: options.traversalPrewarm,
        staticProbeCount: measurement.probeCount,
        movementCount: measurement.movementCount,
        deterministicProbes: measurement.probes.map((probe) => ({ id: probe.id, label: probe.label, viewpoint: probe.viewpoint })),
        movementRoutes: measurement.movements.map((movement) => ({
          id: movement.id,
          label: movement.label,
          kind: movement.kind,
          method: movement.method,
          keysOrPath: movement.keysOrPath,
          evidenceLabel: movement.evidenceLabel,
          durationMs: movement.movementMs,
        })),
        probeSchema: {
          startupMeasurementCount: 5,
          minimumStaticFrameSamples: 120,
          minimumMovementFrameSamples: 180,
        },
      },
      metrics: measurement,
      validation,
      evidence: {
        class: evidenceClass,
        releaseScope: releaseScope(measurement),
        basis: {
          validationComplete: validation.complete,
          harnessManagedProductionPreview: runProvenance.production && runProvenance.preview && !runProvenance.attached && !runProvenance.skipBuild,
          cleanGitTree: !git.dirty,
          chromiumWebglAvailable: measurement.browser.webgl.available,
          softwareRenderer: measurement.browser.webgl.softwareRenderer,
          backend: measurement.browser.webgl.backend,
          viewport: measurement.viewport,
        },
      },
      artifacts: {
        json: relativePath(root, runJsonPath),
        markdown: relativePath(root, runMarkdownPath),
        latestJson: relativePath(root, latestJsonPath),
        latestMarkdown: relativePath(root, latestMarkdownPath),
      },
    };

    await writeJson(runJsonPath, report);
    await writeJson(latestJsonPath, report);
    if (options.runOutputPath) {
      await mkdir(path.dirname(options.runOutputPath), { recursive: true });
      await copyFile(runJsonPath, options.runOutputPath);
    }
    await writeMarkdownReport(root, runJsonPath, runMarkdownPath);
    await copyFile(runMarkdownPath, latestMarkdownPath);

    if (!validation.complete) {
      throw new Error(`performance measurement is missing required fields:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
    }

    if (mode === "baseline") {
      const baselineMarkdownPath = path.join(outDir, "baseline.md");
      await mkdir(path.dirname(options.baselinePath), { recursive: true });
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

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : null;
if (invokedPath === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
