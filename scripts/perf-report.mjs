import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const COMPARISONS = Object.freeze([
  { key: "metrics.frame.medianFrameMs", label: "Median frame time", unit: "ms", direction: "lower", noiseFloor: 1 },
  { key: "metrics.frame.p95FrameMs", label: "P95 frame time", unit: "ms", direction: "lower", noiseFloor: 2 },
  { key: "metrics.frame.medianFps", label: "Median FPS", unit: "fps", direction: "higher", noiseFloor: 1 },
  { key: "metrics.longTasks.count", label: "Long tasks", unit: "count", direction: "lower", noiseFloor: 1 },
  { key: "metrics.memory.usedJSHeapSizeBytes", label: "Used JS heap", unit: "bytes", direction: "lower", noiseFloor: 512 * 1024 },
  { key: "metrics.startup.startupMs", label: "Startup time", unit: "ms", direction: "lower", noiseFloor: 150 },
  { key: "metrics.network.totalEncodedBytes", label: "Encoded network bytes", unit: "bytes", direction: "lower", noiseFloor: 1024 },
  { key: "metrics.console.errorCount", label: "Console errors", unit: "count", direction: "lower", noiseFloor: 0 },
]);

function usage() {
  return [
    "Usage:",
    "  node scripts/perf-report.mjs report --input=<report.json> --output=<report.md>",
    "  node scripts/perf-report.mjs compare --baseline=<baseline.json> --candidate=<candidate.json> --output=<compare.md> --json=<compare.json>",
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

function renderMarkdown(report) {
  const metrics = report.metrics ?? {};
  const validation = report.validation ?? {};
  const probes = Array.isArray(metrics.probes) ? metrics.probes : [];
  const lines = [
    "# UVA Simulator performance report",
    "",
    `- Status: ${report.status ?? "unknown"}`,
    `- Mode: ${report.mode ?? "unknown"}`,
    `- Generated: ${report.generatedAt ?? "unknown"}`,
    `- Target: ${report.run?.targetUrl ?? "unknown"}`,
    `- Git: ${report.run?.git?.sha ?? "unknown"}${report.run?.git?.dirty ? " (dirty)" : ""}`,
    `- Browser: ${metrics.browser?.name ?? "chromium"} ${metrics.browser?.version ?? "unknown"}`,
    "",
    "## Headline metrics",
    "",
    "| Metric | Value |",
    "| --- | ---: |",
    metricRow("Median FPS", formatMetric(get(metrics, "frame.medianFps"), "fps")),
    metricRow("Median frame time", formatMetric(get(metrics, "frame.medianFrameMs"), "ms")),
    metricRow("P95 frame time", formatMetric(get(metrics, "frame.p95FrameMs"), "ms")),
    metricRow("Frame samples", formatNumber(get(metrics, "frame.samples"), 0)),
    metricRow("Long tasks", formatNumber(get(metrics, "longTasks.count"), 0)),
    metricRow("Long-task total", formatMetric(get(metrics, "longTasks.totalMs"), "ms")),
    metricRow("Used JS heap", formatMetric(get(metrics, "memory.usedJSHeapSizeBytes"), "bytes")),
    metricRow("Startup time", formatMetric(get(metrics, "startup.startupMs"), "ms")),
    metricRow("Startup measurements", formatNumber(get(metrics, "startup.measurementCount"), 0)),
    metricRow("World parse time", formatMetric(get(metrics, "world.parseMs"), "ms")),
    metricRow("First contentful paint", formatMetric(get(metrics, "startup.firstContentfulPaintMs"), "ms")),
    metricRow("Encoded network bytes", formatMetric(get(metrics, "network.totalEncodedBytes"), "bytes")),
    metricRow("Network requests", formatNumber(get(metrics, "network.requestCount"), 0)),
    metricRow("Console errors", formatNumber(get(metrics, "console.errorCount"), 0)),
    metricRow("Page errors", formatNumber(get(metrics, "console.pageErrorCount"), 0)),
    metricRow("Quality preference", metrics.quality?.requested ?? "unknown"),
    metricRow("Active quality", get(metrics, "quality.final.status.activeLevel") ?? "unknown"),
    "",
    "## Viewpoint probes",
    "",
    "| Probe | Camera hook | Median frame | P95 frame | Samples | Draw calls | Triangles | Long tasks |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];

  for (const probe of probes) {
    lines.push(
      `| ${probe.label ?? probe.id ?? "unknown"} | ${probe.camera?.applied ? probe.camera.method : `not applied${probe.camera?.reason ? `: ${probe.camera.reason}` : ""}`} | ${formatMetric(probe.frame?.medianFrameMs, "ms")} | ${formatMetric(probe.frame?.p95FrameMs, "ms")} | ${formatNumber(probe.frame?.samples, 0)} | ${formatNumber(probe.render?.drawCalls, 0)} | ${formatNumber(probe.render?.triangles, 0)} | ${formatNumber(probe.longTaskCount, 0)} |`,
    );
  }

  lines.push(
    "",
    "## Moving probe",
    "",
    "| Probe | Displacement | Median frame | P95 frame | Max frame | Heap growth | Quality transitions | Long tasks |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    `| ${metrics.movement?.label ?? metrics.movement?.id ?? "moving"} | ${formatNumber(metrics.movement?.displacementMeters)} m | ${formatMetric(metrics.movement?.frame?.medianFrameMs, "ms")} | ${formatMetric(metrics.movement?.frame?.p95FrameMs, "ms")} | ${formatMetric(metrics.movement?.frame?.maxFrameMs, "ms")} | ${formatMetric(metrics.movement?.memory?.growthBytes, "bytes")} | ${formatNumber(metrics.movement?.quality?.transitions?.length, 0)} | ${formatNumber(metrics.movement?.longTaskCount, 0)} |`,
    "",
    "## Renderer and hooks",
    "",
    `- Renderer info: ${metrics.render?.available ? "available" : "unavailable"}${metrics.render?.reason ? ` (${metrics.render.reason})` : ""}`,
    `- Renderer source: ${metrics.render?.source ?? "unknown"}`,
    `- Draw calls: ${formatNumber(metrics.render?.drawCalls, 0)}`,
    `- Triangles: ${formatNumber(metrics.render?.triangles, 0)}`,
    `- Geometries: ${formatNumber(metrics.render?.geometries, 0)}`,
    `- Textures: ${formatNumber(metrics.render?.textures, 0)}`,
    `- Programs: ${formatNumber(metrics.render?.programs, 0)}`,
    `- Estimated texture/shadow memory: ${formatMetric(metrics.render?.memoryEstimate?.totalBytes, "bytes")}`,
    `- Camera control: ${metrics.hooks?.cameraControlAvailable ? "available" : "unavailable"}`,
    `- Perf hook: ${metrics.hooks?.perfHookAvailable ? "available" : "unavailable"}`,
    `- World info: ${metrics.world?.available ? "available" : `unavailable${metrics.world?.reason ? ` (${metrics.world.reason})` : ""}`}`,
    "",
    "## Validation",
    "",
    `- Required fields: ${validation.complete ? "complete" : "missing or invalid"}`,
  );

  if (Array.isArray(validation.problems) && validation.problems.length > 0) {
    for (const problem of validation.problems) lines.push(`- ${problem}`);
  }

  if (Array.isArray(metrics.console?.errors) && metrics.console.errors.length > 0) {
    lines.push("", "## Console errors", "");
    for (const error of metrics.console.errors) lines.push(`- ${error}`);
  }

  lines.push("");
  return lines.join("\n");
}

function compareMetric(baselineReport, candidateReport, definition) {
  const baseline = finiteNumber(get(baselineReport, definition.key));
  const candidate = finiteNumber(get(candidateReport, definition.key));
  if (baseline === null || candidate === null) {
    return {
      label: definition.label,
      key: definition.key,
      unit: definition.unit,
      direction: definition.direction,
      noiseFloor: definition.noiseFloor,
      baseline,
      candidate,
      delta: null,
      percentDelta: null,
      verdict: "missing",
    };
  }
  const delta = candidate - baseline;
  const percentDelta = baseline === 0 ? (candidate === 0 ? 0 : null) : (delta / baseline) * 100;
  const adverse = definition.direction === "lower" ? delta > 0 : delta < 0;
  const favorable = definition.direction === "lower" ? delta < 0 : delta > 0;
  const magnitude = baseline === 0 ? Math.abs(delta) : Math.abs(delta / baseline);
  const beyondNoise = Math.abs(delta) > definition.noiseFloor;
  const significant = baseline === 0 ? beyondNoise && delta !== 0 : magnitude >= 0.05 && beyondNoise;
  const verdict = !significant ? "unchanged" : adverse ? "regression" : favorable ? "improvement" : "unchanged";
  return {
    label: definition.label,
    key: definition.key,
    unit: definition.unit,
    direction: definition.direction,
    noiseFloor: definition.noiseFloor,
    baseline,
    candidate,
    delta,
    percentDelta,
    verdict,
  };
}

function compareMarkdown(comparison) {
  const lines = [
    "# UVA Simulator performance comparison",
    "",
    `- Status: ${comparison.status}`,
    `- Generated: ${comparison.generatedAt}`,
    `- Baseline: ${comparison.baseline.path}`,
    `- Candidate: ${comparison.candidate.path}`,
    "",
    "| Metric | Baseline | Candidate | Delta | Noise floor | Verdict |",
    "| --- | ---: | ---: | ---: | ---: | --- |",
  ];
  for (const metric of comparison.metrics) {
    const delta = metric.percentDelta === null ? formatMetric(metric.delta, metric.unit) : `${formatNumber(metric.percentDelta)}%`;
    lines.push(`| ${metric.label} | ${formatMetric(metric.baseline, metric.unit)} | ${formatMetric(metric.candidate, metric.unit)} | ${delta} | ${formatMetric(metric.noiseFloor, metric.unit)} | ${metric.verdict} |`);
  }
  if (comparison.regressions.length > 0) {
    lines.push("", "## Regressions", "");
    for (const regression of comparison.regressions) lines.push(`- ${regression}`);
  }
  lines.push("");
  return lines.join("\n");
}

async function writeSingleReport(options) {
  if (!options.input || !options.output) throw new Error(`report requires --input and --output\n${usage()}`);
  const report = await readJson(options.input);
  await writeText(options.output, renderMarkdown(report));
  globalThis.console.log(`performance markdown written to ${displayPath(options.output)}`);
}

async function writeComparison(options) {
  if (!options.baseline || !options.candidate || !options.output || !options.json) {
    throw new Error(`compare requires --baseline, --candidate, --output, and --json\n${usage()}`);
  }
  const baselineReport = await readJson(options.baseline);
  const candidateReport = await readJson(options.candidate);
  const metrics = COMPARISONS.map((definition) => compareMetric(baselineReport, candidateReport, definition));
  const regressions = metrics.filter((metric) => metric.verdict === "regression").map((metric) => metric.label);
  const improvements = metrics.filter((metric) => metric.verdict === "improvement").map((metric) => metric.label);
  const status = regressions.length > 0 && improvements.length > 0
    ? "mixed"
    : regressions.length > 0
      ? "regressed"
      : improvements.length > 0
        ? "improved"
        : "unchanged";
  const comparison = {
    schemaVersion: 1,
    kind: "uva-perf-comparison",
    generatedAt: new Date().toISOString(),
    status,
    baseline: {
      path: displayPath(options.baseline),
      generatedAt: baselineReport.generatedAt ?? null,
      gitSha: baselineReport.run?.git?.sha ?? null,
    },
    candidate: {
      path: displayPath(options.candidate),
      generatedAt: candidateReport.generatedAt ?? null,
      gitSha: candidateReport.run?.git?.sha ?? null,
    },
    metrics,
    regressions,
    improvements,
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
