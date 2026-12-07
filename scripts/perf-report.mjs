import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const AGGREGATE_COMPARISONS = Object.freeze([
  { key: "frame.medianFrameMs", label: "Median frame time", unit: "ms", direction: "lower", noiseFloor: 0.25 },
  { key: "frame.p90FrameMs", label: "P90 frame time", unit: "ms", direction: "lower", noiseFloor: 0.5 },
  { key: "frame.p95FrameMs", label: "P95 frame time", unit: "ms", direction: "lower", noiseFloor: 0.75 },
  { key: "frame.p99FrameMs", label: "P99 frame time", unit: "ms", direction: "lower", noiseFloor: 1 },
  { key: "frame.framesOver33ms", label: "Frames over 33 ms", unit: "count", direction: "lower", noiseFloor: 0 },
  { key: "frame.framesOver50ms", label: "Frames over 50 ms", unit: "count", direction: "lower", noiseFloor: 0 },
  { key: "longTasks.count", label: "Long tasks", unit: "count", direction: "lower", noiseFloor: 0 },
  { key: "memory.usedJSHeapSizeBytes", label: "Used JS heap", unit: "bytes", direction: "lower", noiseFloor: 512 * 1024 },
  { key: "startup.startupMs", label: "Startup time", unit: "ms", direction: "lower", noiseFloor: 150 },
  { key: "network.totalEncodedBytes", label: "Encoded network bytes", unit: "bytes", direction: "lower", noiseFloor: 1024 },
  { key: "console.errorCount", label: "Console errors", unit: "count", direction: "lower", noiseFloor: 0 },
]);

function usage() {
  return [
    "Usage:",
    "  node scripts/perf-report.mjs report --input=<report.json> --output=<report.md>",
    "  node scripts/perf-report.mjs compare --baseline=<run1.json[,run2.json...]> --candidate=<run1.json[,run2.json...]> --output=<compare.md> --json=<compare.json>",
  ].join("\n");
}

function parseArgs(argv) {
  const command = argv[0];
  const options = {};
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) throw new Error(`Unexpected positional argument ${arg}\n${usage()}`);
    const equalsAt = arg.indexOf("=");
    let name;
    let value;
    if (equalsAt === -1) {
      name = arg.slice(2);
      value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) throw new Error(`Missing value for ${arg}\n${usage()}`);
      index += 1;
    } else {
      name = arg.slice(2, equalsAt);
      value = arg.slice(equalsAt + 1);
    }
    options[name] = value;
  }
  return { command, options };
}

function get(value, key) {
  return key.split(".").reduce((current, part) => {
    if (current === null || typeof current !== "object") return undefined;
    return current[part];
  }, value);
}

function finiteNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function formatNumber(value, digits = 2) {
  const number = finiteNumber(value);
  if (number === null) return "n/a";
  return number.toLocaleString("en-US", { maximumFractionDigits: digits });
}

function formatBytes(value) {
  const bytes = finiteNumber(value);
  if (bytes === null) return "n/a";
  if (bytes >= 1024 * 1024) return `${formatNumber(bytes / (1024 * 1024))} MiB`;
  if (bytes >= 1024) return `${formatNumber(bytes / 1024)} KiB`;
  return `${formatNumber(bytes, 0)} B`;
}

function formatMetric(value, unit) {
  if (finiteNumber(value) === null) return "n/a";
  if (unit === "bytes") return formatBytes(value);
  if (unit === "ms") return `${formatNumber(value)} ms`;
  if (unit === "fps") return `${formatNumber(value)} fps`;
  return formatNumber(value, 0);
}

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

async function writeText(filePath, content) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content, "utf8");
}

function displayPath(filePath) {
  const relative = path.relative(process.cwd(), filePath);
  return relative && !relative.startsWith("..") ? relative.split(path.sep).join("/") : filePath;
}

function metricRow(label, value) {
  return `| ${label} | ${value} |`;
}

function median(values) {
  const sorted = values.filter((value) => Number.isFinite(value)).slice().sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}

function percentile(values, fraction) {
  const sorted = values.filter((value) => Number.isFinite(value)).slice().sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1));
  return sorted[index];
}

function spread(values) {
  const valid = values.filter((value) => Number.isFinite(value));
  if (valid.length === 0) return { min: null, max: null, spread: null };
  const min = Math.min(...valid);
  const max = Math.max(...valid);
  return { min, max, spread: max - min };
}

function renderMarkdown(report) {
  const metrics = report.metrics ?? {};
  const validation = report.validation ?? {};
  const probes = Array.isArray(metrics.probes) ? metrics.probes : [];
  const movements = Array.isArray(metrics.movements) ? metrics.movements : [];
  const lines = [
    "# UVA Simulator performance report",
    "",
    `- Schema: ${report.schemaVersion ?? "unknown"}`,
    `- Status: ${report.status ?? "unknown"}`,
    `- Evidence class: ${report.evidence?.class ?? "unknown"}`,
    `- Mode: ${report.mode ?? "unknown"}`,
    `- Generated: ${report.generatedAt ?? "unknown"}`,
    `- Target: ${report.run?.targetUrl ?? "unknown"}`,
    `- Git: ${report.run?.git?.sha ?? "unknown"}${report.run?.git?.dirty ? " (dirty)" : ""}`,
    `- Browser: ${metrics.browser?.name ?? "chromium"} ${metrics.browser?.version ?? "unknown"}`,
    `- WebGL backend: ${metrics.browser?.webgl?.backend ?? "unknown"}`,
    `- WebGL renderer: ${metrics.browser?.webgl?.renderer ?? "unknown"}`,
    `- Software renderer: ${metrics.browser?.webgl?.softwareRenderer === false ? "false" : metrics.browser?.webgl?.softwareRenderer === true ? "true" : "unknown"}`,
    "",
    "## Headline metrics",
    "",
    "| Metric | Value |",
    "| --- | ---: |",
    metricRow("Median frame time", formatMetric(get(metrics, "frame.medianFrameMs"), "ms")),
    metricRow("P90 frame time", formatMetric(get(metrics, "frame.p90FrameMs"), "ms")),
    metricRow("P95 frame time", formatMetric(get(metrics, "frame.p95FrameMs"), "ms")),
    metricRow("P99 frame time", formatMetric(get(metrics, "frame.p99FrameMs"), "ms")),
    metricRow("Frames over 33 ms", formatNumber(get(metrics, "frame.framesOver33ms"), 0)),
    metricRow("Frames over 50 ms", formatNumber(get(metrics, "frame.framesOver50ms"), 0)),
    metricRow("Frame samples", formatNumber(get(metrics, "frame.samples"), 0)),
    metricRow("Long tasks", formatNumber(get(metrics, "longTasks.count"), 0)),
    metricRow("Used JS heap", formatMetric(get(metrics, "memory.usedJSHeapSizeBytes"), "bytes")),
    metricRow("Startup time", formatMetric(get(metrics, "startup.startupMs"), "ms")),
    metricRow("Startup measurements", formatNumber(get(metrics, "startup.measurementCount"), 0)),
    metricRow("Encoded network bytes", formatMetric(get(metrics, "network.totalEncodedBytes"), "bytes")),
    metricRow("Console errors", formatNumber(get(metrics, "console.errorCount"), 0)),
    metricRow("Quality preference", metrics.quality?.requested ?? "unknown"),
    metricRow("Active quality", get(metrics, "quality.final.status.activeLevel") ?? "unknown"),
    metricRow("Resolution scale", get(metrics, "quality.final.status.resolutionScale") ?? "unknown"),
    "",
    "## Static viewpoint probes",
    "",
    "| Probe | P50 | P90 | P95 | P99 | >33 ms | Samples | Draw calls | Triangles | Long tasks |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];

  for (const probe of probes) {
    lines.push(`| ${probe.label ?? probe.id ?? "unknown"} | ${formatMetric(probe.frame?.p50FrameMs, "ms")} | ${formatMetric(probe.frame?.p90FrameMs, "ms")} | ${formatMetric(probe.frame?.p95FrameMs, "ms")} | ${formatMetric(probe.frame?.p99FrameMs, "ms")} | ${formatNumber(probe.frame?.framesOver33ms, 0)} | ${formatNumber(probe.frame?.samples, 0)} | ${formatNumber(probe.render?.drawCalls, 0)} | ${formatNumber(probe.render?.triangles, 0)} | ${formatNumber(probe.longTaskCount, 0)} |`);
  }

  lines.push(
    "",
    "## Movement and traversal routes",
    "",
    "| Route | Kind | Displacement/path completion | P95 frame | >33 ms | Samples | Quality transitions | Long tasks | Evidence label |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
  );
  for (const movement of movements) {
    const completion = movement.kind === "kinematic-traversal" ? `${formatNumber((movement.pathCompletionRatio ?? 0) * 100)}%` : `${formatNumber(movement.displacementMeters)} m`;
    lines.push(`| ${movement.label ?? movement.id ?? "movement"} | ${movement.kind ?? "unknown"} | ${completion} | ${formatMetric(movement.frame?.p95FrameMs, "ms")} | ${formatNumber(movement.frame?.framesOver33ms, 0)} | ${formatNumber(movement.frame?.samples, 0)} | ${formatNumber(movement.quality?.transitions?.length, 0)} | ${formatNumber(movement.longTaskCount, 0)} | ${movement.evidenceLabel ?? "unknown"} |`);
  }

  if (report.schemaVersion === 3) {
    const attribution = metrics.metrics?.attribution ?? metrics.attribution ?? {};
    const observerHealth = attribution.observerHealth ?? {};
    const trace = attribution.trace ?? {};
    const dropoutRows = movements.map((movement) => {
      const categories = {};
      for (const dropout of Array.isArray(movement.dropouts) ? movement.dropouts : []) {
        const category = dropout?.classification?.category ?? "missing";
        categories[category] = (categories[category] ?? 0) + 1;
      }
      const categoryText = Object.entries(categories).map(([category, count]) => `${category}:${count}`).join(", ") || "none";
      const prewarm = movement.traversalPrewarm ? `present (enabled=${movement.traversalPrewarm.enabled}, status=${movement.traversalPrewarm.status}, measured=${movement.traversalPrewarm.measured}, reset=${movement.traversalPrewarm.resetApplied})` : "absent";
      const productionJoin = movement.frame?.frameAttribution?.production?.joinHealth?.status ?? "missing";
      return `| ${movement.label ?? movement.id ?? "movement"} | ${formatNumber(movement.dropouts?.length, 0)} | ${categoryText} | ${prewarm} | ${movement.trace?.clockSync?.fit?.status ?? "n/a"} | ${productionJoin} |`;
    });
    const production = attribution.productionAttribution ?? {};
    lines.push(
      "",
      "## Schema-v3 dropout attribution health",
      "",
      `- Instrumentation: ${attribution.instrumentationVersion ?? "unknown"}`,
      `- PerformanceObserver: ${observerHealth.performanceObserverAvailable === true ? "available" : "unavailable or unknown"}`,
      `- Long-task observer: ${observerHealth.longtask?.observing === true ? "observing" : observerHealth.longtask?.error ?? "unknown"}`,
      `- LoAF observer: ${observerHealth.longAnimationFrame?.observing === true ? "observing" : observerHealth.longAnimationFrame?.error ?? "unknown"}`,
      `- Event-timing observer: ${observerHealth.event?.observing === true ? "observing" : observerHealth.event?.error ?? "unknown"}`,
      `- Trace profile: ${trace.profile ?? "unknown"}; clock sync: ${trace.clockSync?.status ?? "unknown"}`,
      `- Production attribution: ${production.activation?.requested ?? "missing"} (enabled=${production.enabled === true}); ring capacity ${formatNumber(production.ring?.capacity, 0)}, captured samples ${formatNumber(production.ring?.capturedSamples, 0)}, overflow delta ${formatNumber(production.ring?.overflowDroppedSamplesDelta, 0)}`,
      `- Production unavailable phases: ${Object.keys(production.unavailablePhases ?? {}).join(", ") || "missing"}`,
      `- Host monitor: ${attribution.hostMonitor?.available === true ? "available" : attribution.hostMonitor?.reason ?? "unavailable"}`,
      "",
      "| Route | Dropouts | Classification counts | traversalPrewarm | Trace clock fit | Production rAF join |",
      "| --- | ---: | --- | --- | --- | --- |",
      ...dropoutRows,
    );
  }

  lines.push(
    "",
    "## Renderer and hooks",
    "",
    `- Renderer info: ${metrics.render?.available ? "available" : "unavailable"}${metrics.render?.reason ? ` (${metrics.render.reason})` : ""}`,
    `- Draw calls: ${formatNumber(metrics.render?.drawCalls, 0)}`,
    `- Triangles: ${formatNumber(metrics.render?.triangles, 0)}`,
    `- Programs: ${formatNumber(metrics.render?.programs, 0)}`,
    `- Textures: ${formatNumber(metrics.render?.textures, 0)}`,
    `- Camera control: ${metrics.hooks?.cameraControlAvailable ? "available" : "unavailable"}`,
    "",
    "## Validation",
    "",
    `- Required fields: ${validation.complete ? "complete" : "missing or invalid"}`,
  );
  if (Array.isArray(validation.problems) && validation.problems.length > 0) {
    for (const problem of validation.problems) lines.push(`- ${problem}`);
  }
  lines.push("");
  return lines.join("\n");
}

function parseArtifactList(value, optionName) {
  if (typeof value !== "string") throw new Error(`compare requires --${optionName}\n${usage()}`);
  const entries = value.split(",").map((entry) => entry.trim());
  if (entries.some((entry) => entry.length === 0)) throw new Error(`--${optionName} contains an empty artifact path`);
  const unique = new Set(entries);
  if (unique.size !== entries.length) throw new Error(`--${optionName} contains duplicate artifact paths`);
  return entries;
}

function assertSupportedSchema(report, filePath) {
  if (report?.schemaVersion !== 2 && report?.schemaVersion !== 3) {
    throw new Error(`${filePath} is schemaVersion ${report?.schemaVersion ?? "missing"}; only schema v2/v3 artifacts are supported and schema v1 artifacts remain explicitly rejected`);
  }
  if (report.kind !== "uva-perf-report") throw new Error(`${filePath} is not a uva-perf-report artifact`);
  if (report.validation?.complete !== true || report.status !== "ok") {
    throw new Error(`${filePath} is invalid release evidence; rerun it rather than averaging an invalid run`);
  }
}

function sortedIds(items) {
  return items.map((item) => item?.id).filter((id) => typeof id === "string").sort();
}

function sameArray(left, right) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function validateSide(reports, sideName) {
  const gitShas = [...new Set(reports.map(({ report }) => report.run?.git?.sha).filter(Boolean))];
  if (gitShas.length !== 1) throw new Error(`${sideName} artifacts must share exactly one git SHA, got ${gitShas.length}`);
  return { gitSha: gitShas[0] };
}

function validateCompatibility(baselineReports, candidateReports) {
  const first = baselineReports[0].report;
  const compatibilityError = (message) => {
    throw new Error(`incompatible comparison artifacts: ${message}`);
  };
  for (const side of [baselineReports, candidateReports]) {
    for (const { report, filePath } of side) {
      if (report.schemaVersion !== first.schemaVersion) compatibilityError(`schema version mismatch in ${filePath}`);
      if (report.workload?.qualityPreference !== first.workload?.qualityPreference) compatibilityError(`quality mode mismatch in ${filePath}`);
      if ((report.workload?.productionAttribution ?? "off") !== (first.workload?.productionAttribution ?? "off")) compatibilityError(`production attribution mode mismatch in ${filePath}`);
      if (report.metrics?.browser?.webgl?.backend !== first.metrics?.browser?.webgl?.backend) compatibilityError(`WebGL backend mismatch in ${filePath}`);
      const viewport = report.metrics?.viewport ?? {};
      const firstViewport = first.metrics?.viewport ?? {};
      if (viewport.width !== firstViewport.width || viewport.height !== firstViewport.height || viewport.deviceScaleFactor !== firstViewport.deviceScaleFactor) compatibilityError(`viewport mismatch in ${filePath}`);
      if (report.evidence?.class !== first.evidence?.class) compatibilityError(`evidence class mismatch in ${filePath}`);
      if (!sameArray(sortedIds(report.metrics?.probes ?? []), sortedIds(first.metrics?.probes ?? []))) compatibilityError(`static probe ID set mismatch in ${filePath}`);
      if (!sameArray(sortedIds(report.metrics?.movements ?? []), sortedIds(first.metrics?.movements ?? []))) compatibilityError(`movement route ID set mismatch in ${filePath}`);
    }
  }
}

function locateMetricValue(report, scope, key) {
  const metrics = report.metrics ?? {};
  if (scope.kind === "aggregate") return finiteNumber(get(metrics, key));
  const collection = scope.kind === "probe" ? metrics.probes : metrics.movements;
  const item = Array.isArray(collection) ? collection.find((entry) => entry?.id === scope.id) : null;
  return finiteNumber(get(item, key));
}

function compareSeries(baselineReports, candidateReports, definition, scope) {
  const baselineValues = baselineReports.map(({ report }) => locateMetricValue(report, scope, definition.key)).filter((value) => value !== null);
  const candidateValues = candidateReports.map(({ report }) => locateMetricValue(report, scope, definition.key)).filter((value) => value !== null);
  if (baselineValues.length !== baselineReports.length || candidateValues.length !== candidateReports.length) {
    return { ...definition, scope, baseline: null, candidate: null, verdict: "missing", runs: { baseline: baselineValues, candidate: candidateValues } };
  }
  const baseline = median(baselineValues);
  const candidate = median(candidateValues);
  const baselineDeviationRadius = percentile(baselineValues.map((value) => Math.abs(value - baseline)), 0.8) ?? 0;
  const noiseRadius = Math.max(definition.noiseFloor, baselineDeviationRadius);
  const delta = candidate - baseline;
  const adverse = definition.direction === "lower" ? delta > noiseRadius : delta < -noiseRadius;
  const favorable = definition.direction === "lower" ? delta < -noiseRadius : delta > noiseRadius;
  return {
    key: definition.key,
    label: definition.label,
    scope,
    unit: definition.unit,
    direction: definition.direction,
    baseline,
    candidate,
    delta,
    percentDelta: baseline === 0 ? null : (delta / baseline) * 100,
    noiseRadius,
    baselineP80AbsoluteDeviation: baselineDeviationRadius,
    baselineSpread: spread(baselineValues),
    candidateSpread: spread(candidateValues),
    verdict: adverse ? "regression" : favorable ? "improvement" : "unchanged",
    runs: { baseline: baselineValues, candidate: candidateValues },
  };
}

function frameDefinitions(prefix = "frame.") {
  return [
    { key: `${prefix}medianFrameMs`, label: "median frame time", unit: "ms", direction: "lower", noiseFloor: 0.25 },
    { key: `${prefix}p95FrameMs`, label: "p95 frame time", unit: "ms", direction: "lower", noiseFloor: 0.75 },
    { key: `${prefix}framesOver33ms`, label: "frames over 33 ms", unit: "count", direction: "lower", noiseFloor: 0 },
  ];
}

function compareMarkdown(comparison) {
  const lines = [
    "# UVA Simulator performance comparison",
    "",
    `- Status: ${comparison.status}`,
    `- Schema: ${comparison.schemaVersion}`,
    `- Evidence class: ${comparison.evidenceClass}`,
    `- Quality mode: ${comparison.qualityMode}`,
    `- Generated: ${comparison.generatedAt}`,
    `- Baseline runs: ${comparison.baseline.runCount} (${comparison.baseline.gitSha})`,
    `- Candidate runs: ${comparison.candidate.runCount} (${comparison.candidate.gitSha})`,
    `- Interpretation: ${comparison.interpretation}`,
    "",
    "## Aggregate metrics",
    "",
    "| Metric | Baseline median | Candidate median | Delta | Noise radius | Verdict |",
    "| --- | ---: | ---: | ---: | ---: | --- |",
  ];
  for (const metric of comparison.metrics) {
    lines.push(`| ${metric.label} | ${formatMetric(metric.baseline, metric.unit)} | ${formatMetric(metric.candidate, metric.unit)} | ${formatMetric(metric.delta, metric.unit)} | ${formatMetric(metric.noiseRadius, metric.unit)} | ${metric.verdict} |`);
  }
  lines.push("", "## Per-probe and per-route regressions", "");
  const detailRegressions = comparison.details.filter((detail) => detail.verdict === "regression");
  if (detailRegressions.length === 0) lines.push("- none");
  for (const detail of detailRegressions) lines.push(`- ${detail.scope.kind} ${detail.scope.id}: ${detail.label} baseline ${formatMetric(detail.baseline, detail.unit)} candidate ${formatMetric(detail.candidate, detail.unit)}`);
  if (comparison.regressions.length > 0) {
    lines.push("", "## Aggregate regressions", "");
    for (const regression of comparison.regressions) lines.push(`- ${regression}`);
  }
  lines.push("");
  return lines.join("\n");
}

async function writeSingleReport(options) {
  if (!options.input || !options.output) throw new Error(`report requires --input and --output\n${usage()}`);
  const report = await readJson(options.input);
  if (report.schemaVersion !== 2 && report.schemaVersion !== 3) throw new Error(`${options.input} is schemaVersion ${report.schemaVersion ?? "missing"}; only schema v2/v3 artifacts are supported`);
  await writeText(options.output, renderMarkdown(report));
  globalThis.console.log(`performance markdown written to ${displayPath(options.output)}`);
}

async function writeComparison(options) {
  if (!options.baseline || !options.candidate || !options.output || !options.json) {
    throw new Error(`compare requires --baseline, --candidate, --output, and --json\n${usage()}`);
  }
  const baselinePaths = parseArtifactList(options.baseline, "baseline");
  const candidatePaths = parseArtifactList(options.candidate, "candidate");
  const overlap = baselinePaths.filter((filePath) => candidatePaths.includes(filePath));
  if (overlap.length > 0) throw new Error(`baseline and candidate artifact lists overlap: ${overlap.join(", ")}`);
  const loadSide = async (paths) => Promise.all(paths.map(async (filePath) => {
    const report = await readJson(filePath);
    assertSupportedSchema(report, filePath);
    return { filePath, report };
  }));
  const baselineReports = await loadSide(baselinePaths);
  const candidateReports = await loadSide(candidatePaths);
  const baselineSide = validateSide(baselineReports, "baseline");
  const candidateSide = validateSide(candidateReports, "candidate");
  validateCompatibility(baselineReports, candidateReports);

  const first = baselineReports[0].report;
  const metrics = AGGREGATE_COMPARISONS.map((definition) => compareSeries(baselineReports, candidateReports, definition, { kind: "aggregate" }));
  const details = [];
  const probeDefinitions = [
    ...frameDefinitions(),
    { key: "render.drawCalls", label: "draw calls", unit: "count", direction: "lower", noiseFloor: 0 },
    { key: "render.triangles", label: "triangles", unit: "count", direction: "lower", noiseFloor: 0 },
    { key: "longTaskCount", label: "long tasks", unit: "count", direction: "lower", noiseFloor: 0 },
  ];
  for (const probe of first.metrics.probes) {
    for (const definition of probeDefinitions) details.push(compareSeries(baselineReports, candidateReports, definition, { kind: "probe", id: probe.id }));
  }
  for (const movement of first.metrics.movements) {
    for (const definition of frameDefinitions()) details.push(compareSeries(baselineReports, candidateReports, definition, { kind: "movement", id: movement.id }));
  }
  const regressions = metrics.filter((metric) => metric.verdict === "regression").map((metric) => metric.label);
  const improvements = metrics.filter((metric) => metric.verdict === "improvement").map((metric) => metric.label);
  const detailRegressionCount = details.filter((detail) => detail.verdict === "regression").length;
  const status = regressions.length > 0 || detailRegressionCount > 0 ? "regressed" : improvements.length > 0 ? "improved" : "unchanged";
  const p95 = median(baselineReports.map(({ report }) => report.metrics.frame.p95FrameMs));
  const vsyncLimited = p95 !== null && p95 <= 17.5;
  const comparison = {
    schemaVersion: first.schemaVersion,
    kind: "uva-perf-comparison",
    generatedAt: new Date().toISOString(),
    status,
    evidenceClass: first.evidence?.class ?? "unknown",
    qualityMode: first.workload?.qualityPreference ?? "unknown",
    interpretation: first.evidence?.class === "production-preview-real-gpu"
      ? vsyncLimited
        ? "production-preview real-GPU evidence; p95 at or below the 60 Hz vsync interval, so small differences are vsync-limited and must not be overinterpreted"
        : "production-preview real-GPU evidence"
      : "diagnostic evidence only; not release proof",
    noiseMethod: "median comparison with noise radius max(metric floor, baseline percentile-80 absolute deviation); raw frame samples are never concatenated across runs",
    baseline: { paths: baselinePaths.map(displayPath), runCount: baselineReports.length, gitSha: baselineSide.gitSha },
    candidate: { paths: candidatePaths.map(displayPath), runCount: candidateReports.length, gitSha: candidateSide.gitSha },
    metrics,
    details,
    regressions,
    improvements,
    detailRegressionCount,
  };
  await writeText(options.json, `${JSON.stringify(comparison, null, 2)}\n`);
  await writeText(options.output, compareMarkdown(comparison));
  globalThis.console.log(`performance comparison written to ${displayPath(options.output)}`);
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));
  if (command === "report") await writeSingleReport(options);
  else if (command === "compare") await writeComparison(options);
  else throw new Error(usage());
}

main().catch((error) => {
  globalThis.console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
