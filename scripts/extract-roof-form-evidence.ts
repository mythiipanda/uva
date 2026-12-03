import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { WorldSnapshot } from "../src/types/world";
import { scanLazFile, type LazScanSummary } from "./lib/laz-points";
import { ensureLazCache, parseLidarTileId, sha256Hex, type LidarProductProvenance, type LidarTileId } from "./lib/lidar-cache";
import {
  createEmptyRoofPointCollection,
  createRoofBuildingTargets,
  collectRoofPoint,
  DEFAULT_ROOF_COHORT_BUILDING_IDS,
  DEFAULT_ROOF_EXTRACTION_TUNING,
  extractRoofFormForTarget,
  ROOF_FORM_ATTRIBUTION,
  ROOF_FORM_EXTRACTOR_VERSION,
  validateRoofFormEvidenceArtifact,
  type RoofExtractionTuning,
  type RoofFormEvidenceArtifact,
  type RoofFormRecord,
  type RoofValidationCheck,
  type RoofValidationResult,
} from "./lib/roof-form";

interface CliOptions {
  cacheDir: string;
  worldPath: string;
  outPath: string;
  reportPath: string;
  buildingIds: string[];
  explicitTiles?: LidarTileId[];
  forceFetch: boolean;
  tuning: RoofExtractionTuning;
}

interface TileEvidence {
  tile: LidarTileId;
  provenance: LidarProductProvenance;
  scan: LazScanSummary;
}

function usage(): string {
  return [
    "Usage: tsx scripts/extract-roof-form-evidence.ts [options]",
    "  --cache-dir=<dir>       LAZ cache directory (default .artifacts/cache/usgs-va-central-d24-laz)",
    "  --world=<path>          Input world.json (default public/data/world.json)",
    "  --out=<path>            Committed compact evidence artifact (default data/roof-form-evidence.v1.json)",
    "  --report=<path>         Quantitative validation report (default data/roof-form-validation-v1.md)",
    "  --buildings=<id,id>     Cohort building IDs (default Rotunda, Old Cabell, Shannon, Rice, AFC)",
    "  --tiles=<id,id>         Explicit supported central tile IDs; default is exact cohort coverage",
    "  --erosion-m=<m>         Building footprint erosion in meters (default 0.65)",
    "  --ground-buffer-m=<m>   Ground-reference annulus width in meters (default 12)",
    "  --force-fetch           Replace cached LAZ products",
    "",
    "UVA_LAZ_CACHE_DIR overrides the default cache directory when --cache-dir is not supplied.",
  ].join("\n");
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    cacheDir: path.join(process.cwd(), ".artifacts", "cache", "usgs-va-central-d24-laz"),
    worldPath: path.join(process.cwd(), "public", "data", "world.json"),
    outPath: path.join(process.cwd(), "data", "roof-form-evidence.v1.json"),
    reportPath: path.join(process.cwd(), "data", "roof-form-validation-v1.md"),
    buildingIds: [...DEFAULT_ROOF_COHORT_BUILDING_IDS],
    forceFetch: false,
    tuning: { ...DEFAULT_ROOF_EXTRACTION_TUNING },
  };
  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") {
      console.log(usage());
      process.exit(0);
    } else if (arg === "--force-fetch") {
      options.forceFetch = true;
    } else if (arg.startsWith("--cache-dir=")) {
      options.cacheDir = path.resolve(arg.slice("--cache-dir=".length));
    } else if (arg.startsWith("--world=")) {
      options.worldPath = path.resolve(arg.slice("--world=".length));
    } else if (arg.startsWith("--out=")) {
      options.outPath = path.resolve(arg.slice("--out=".length));
    } else if (arg.startsWith("--report=")) {
      options.reportPath = path.resolve(arg.slice("--report=".length));
    } else if (arg.startsWith("--buildings=")) {
      options.buildingIds = arg
        .slice("--buildings=".length)
        .split(",")
        .map((id) => id.trim())
        .filter((id) => id.length > 0);
      if (options.buildingIds.length === 0) throw new Error("--buildings must name at least one building");
    } else if (arg.startsWith("--tiles=")) {
      options.explicitTiles = arg
        .slice("--tiles=".length)
        .split(",")
        .map((part) => {
          const tile = parseLidarTileId(part.trim());
          if (!tile) throw new Error(`invalid tile id in --tiles: ${part}`);
          return tile;
        });
      if (options.explicitTiles.length === 0) throw new Error("--tiles must name at least one tile");
    } else if (arg.startsWith("--erosion-m=")) {
      options.tuning.erosionMeters = Number.parseFloat(arg.slice("--erosion-m=".length));
      if (!(options.tuning.erosionMeters >= 0 && options.tuning.erosionMeters <= 3)) throw new Error("--erosion-m must be between 0 and 3");
    } else if (arg.startsWith("--ground-buffer-m=")) {
      options.tuning.groundBufferMeters = Number.parseFloat(arg.slice("--ground-buffer-m=".length));
      if (!(options.tuning.groundBufferMeters >= 4 && options.tuning.groundBufferMeters <= 30)) {
        throw new Error("--ground-buffer-m must be between 4 and 30");
      }
    } else {
      throw new Error(`unknown argument: ${arg}\n${usage()}`);
    }
  }
  if (process.env["UVA_LAZ_CACHE_DIR"] && !argv.some((arg) => arg.startsWith("--cache-dir="))) {
    options.cacheDir = path.resolve(process.env["UVA_LAZ_CACHE_DIR"]);
  }
  return options;
}

function parseWorldSnapshot(raw: string): WorldSnapshot {
  const value: unknown = JSON.parse(raw);
  if (typeof value !== "object" || value === null) throw new Error("world input is not an object");
  const world = value as WorldSnapshot;
  if (world.schemaVersion !== 2) throw new Error(`world input schemaVersion must be 2, got ${String(world.schemaVersion)}`);
  if (!Array.isArray(world.buildings) || !Array.isArray(world.names) || !world.origin) throw new Error("world input is incomplete");
  return world;
}

async function atomicWrite(outPath: string, contents: string): Promise<void> {
  const partPath = `${outPath}.part`;
  await mkdir(path.dirname(outPath), { recursive: true });
  await rm(partPath, { force: true });
  await writeFile(partPath, contents, "utf8");
  await rm(outPath, { force: true });
  await rename(partPath, outPath);
}

function round(value: number, places = 3): number {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
}

function repositoryRelativePath(filePath: string): string {
  return path.relative(process.cwd(), filePath).split(path.sep).join("/");
}

function classifyValidation(records: readonly RoofFormRecord[], tiles: readonly TileEvidence[], expectedProductCount: number): RoofValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const checks: RoofValidationCheck[] = [];
  const pass = (name: string, detail: string) => checks.push({ name, status: "pass", detail });
  const warn = (name: string, detail: string) => {
    checks.push({ name, status: "warning", detail });
    warnings.push(`${name}: ${detail}`);
  };
  const fail = (name: string, detail: string) => {
    checks.push({ name, status: "fail", detail });
    errors.push(`${name}: ${detail}`);
  };

  if (tiles.length === expectedProductCount && tiles.every((tile) => tile.provenance.bytes > 0 && /^[a-f0-9]{64}$/.test(tile.provenance.sha256))) {
    pass("cache provenance", `${tiles.length} LAZ tiles have nonzero byte counts and SHA-256 digests`);
  } else {
    fail("cache provenance", `expected ${expectedProductCount} hashed LAZ products, got ${tiles.length}`);
  }

  for (const tile of tiles) {
    const header = tile.scan.header;
    if (
      header.versionMajor === 1 &&
      header.versionMinor === 4 &&
      header.pointDataRecordFormat === 6 &&
      header.compressed &&
      header.pointDataRecordLength === 30 &&
      tile.scan.decodedPointCount === header.pointCount
    ) {
      pass(`${tile.tile} LAS contract`, `LAS 1.4 compressed point format 6, ${header.pointCount.toLocaleString("en-US")} decoded points`);
    } else {
      fail(
        `${tile.tile} LAS contract`,
        `version ${header.versionMajor}.${header.versionMinor}, format ${header.pointDataRecordFormat}, compressed=${header.compressed}, decoded ${tile.scan.decodedPointCount}/${header.pointCount}`,
      );
    }
    if (header.crsWkt?.includes("NAD83(2011) / UTM zone 17N") && header.crsWkt.includes("NAVD88")) {
      pass(`${tile.tile} CRS`, "WKT names NAD83(2011) UTM zone 17N and NAVD88 height");
    } else {
      fail(`${tile.tile} CRS`, "WKT does not confirm NAD83(2011) UTM zone 17N plus NAVD88 height");
    }
    const class2 = tile.scan.classificationCounts["2"] ?? 0;
    if (class2 > 1000) pass(`${tile.tile} ground returns`, `${class2.toLocaleString("en-US")} ASPRS class-2 ground returns`);
    else warn(`${tile.tile} ground returns`, `only ${class2} ASPRS class-2 ground returns`);
    const semanticBuildingVegetation = (tile.scan.classificationCounts["5"] ?? 0) + (tile.scan.classificationCounts["6"] ?? 0);
    if (semanticBuildingVegetation === 0) {
      pass(`${tile.tile} semantic classification boundary`, "no class-5 vegetation or class-6 building returns; extraction remains geometric rather than semantic");
    } else {
      pass(`${tile.tile} semantic classification boundary`, `${semanticBuildingVegetation} class-5/6 returns present but unused`);
    }
  }

  const expectedBands = new Map<string, [number, number]>([
    ["r4809573", [8, 28]],
    ["w339366928", [6, 28]],
    ["r4866579", [4, 28]],
    ["w44528406", [4, 32]],
    ["w44528462", [2, 28]],
  ]);
  for (const record of records) {
    if (record.status === "rejected") {
      warn(`${record.id} rejection`, record.rejectionReasons.join(", "));
      continue;
    }
    const quantiles = record.heights.quantiles;
    if (!(quantiles.q10 <= quantiles.q50 && quantiles.q50 <= quantiles.q90 && quantiles.q90 <= quantiles.q98 && quantiles.q98 <= quantiles.max)) {
      fail(`${record.id} quantile ordering`, JSON.stringify(quantiles));
    } else {
      pass(`${record.id} quantile ordering`, "height quantiles are monotonic");
    }
    const band = expectedBands.get(record.id);
    if (band && record.heights.peakMeters >= band[0] && record.heights.peakMeters <= band[1]) {
      pass(`${record.id} plausible height band`, `peak ${record.heights.peakMeters}m within ${band[0]}..${band[1]}m`);
    } else if (band) {
      warn(`${record.id} plausible height band`, `peak ${record.heights.peakMeters}m outside ${band[0]}..${band[1]}m`);
    }
    if (record.pointEvidence.pointDensityPerM2 >= 4) {
      pass(`${record.id} point density`, `${record.pointEvidence.pointDensityPerM2} interior points/m²`);
    } else {
      warn(`${record.id} point density`, `${record.pointEvidence.pointDensityPerM2} interior points/m²`);
    }
    if (record.confidenceClass === "low") warn(`${record.id} low confidence`, record.flags.join(", ") || "no flags");
  }

  const measured = records.filter((record) => record.status === "measured");
  const rejected = records.filter((record) => record.status === "rejected");
  if (measured.length === records.length) pass("cohort completeness", `all ${records.length} cohort buildings produced measured evidence`);
  else warn("cohort completeness", `${measured.length}/${records.length} measured; ${rejected.length} rejected`);
  const rotunda = records.find((record) => record.id === "r4809573");
  if (!rotunda || rotunda.status !== "measured") fail("Rotunda control", "Rotunda did not produce measured roof evidence");
  const meanCoverage =
    measured.length === 0 ? null : round(measured.reduce((sum, record) => sum + (record.status === "measured" ? record.planeSummary.coverageFraction : 0), 0) / measured.length, 4);

  return {
    status: errors.length > 0 ? "fail" : warnings.length > 0 ? "warning" : "pass",
    errors,
    warnings,
    checks,
    summary: {
      cohortBuildingCount: records.length,
      measuredCount: measured.length,
      rejectedCount: rejected.length,
      highConfidenceCount: measured.filter((record) => record.confidenceClass === "high").length,
      mediumConfidenceCount: measured.filter((record) => record.confidenceClass === "medium").length,
      lowConfidenceCount: measured.filter((record) => record.confidenceClass === "low").length,
      extractedPlaneCount: measured.reduce((sum, record) => sum + (record.status === "measured" ? record.planeSummary.extractedPlaneCount : 0), 0),
      meanPlaneCoverageFraction: meanCoverage,
    },
  };
}

function meters(value: number | null | undefined): string {
  return value === null || value === undefined ? "n/a" : `${value.toFixed(2)}m`;
}

function renderValidationReport(artifact: {
  generator: string;
  extraction: { method: string; tuning: RoofExtractionTuning; coordinateTransform: string };
  cache: { totalBytes: number; downloadedBytes: number; reusedBytes: number; manifestPath: string };
  tiles: Array<{
    tile: string;
    provenance: LidarProductProvenance;
    scan: LazScanSummary;
  }>;
  buildings: RoofFormRecord[];
  validation: RoofValidationResult;
}): string {
  const lines: string[] = [];
  lines.push("# Roof-form extraction validation v1");
  lines.push("");
  lines.push(`Generator: \`${artifact.generator}\`; method: \`${artifact.extraction.method}\`.`);
  lines.push(`Validation status: **${artifact.validation.status.toUpperCase()}**.`);
  lines.push("");
  lines.push("## Acquisition and cache boundary");
  lines.push("");
  lines.push(`LAZ bytes are cached under \`.artifacts/cache/usgs-va-central-d24-laz\` (ignored by git) with manifest \`${artifact.cache.manifestPath}\`.`);
  lines.push(
    `Cache bytes represented by this artifact: ${artifact.cache.totalBytes.toLocaleString("en-US")} total; ${artifact.cache.downloadedBytes.toLocaleString("en-US")} downloaded and ${artifact.cache.reusedBytes.toLocaleString("en-US")} reused during the generating run. No raw LAZ or DEM bytes are committed.`,
  );
  lines.push("");
  lines.push("| tile | bytes | SHA-256 | points | classes (class:count) | bounds easting/northing |");
  lines.push("| --- | ---: | --- | ---: | --- | --- |");
  for (const tile of artifact.tiles) {
    const classes = Object.entries(tile.scan.classificationCounts)
      .map(([classification, count]) => `${classification}:${count.toLocaleString("en-US")}`)
      .join("<br>");
    lines.push(
      `| ${tile.tile} | ${tile.provenance.bytes.toLocaleString("en-US")} | \`${tile.provenance.sha256}\` | ${tile.scan.decodedPointCount.toLocaleString("en-US")} | ${classes} | ${tile.scan.header.min[0].toFixed(2)}..${tile.scan.header.max[0].toFixed(2)} / ${tile.scan.header.min[1].toFixed(2)}..${tile.scan.header.max[1].toFixed(2)} |`,
    );
  }
  lines.push("");
  lines.push("## Cohort measurements");
  lines.push("");
  lines.push("| building | status | density pts/m² | ground m | eave q20 m | ridge q95 m | peak q98 m | planes | coverage | RMSE m | confidence | flags/rejections |");
  lines.push("| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |");
  for (const record of artifact.buildings) {
    const label = `${record.name ?? record.id}<br>\`${record.id}\``;
    if (record.status === "rejected") {
      lines.push(
        `| ${label} | rejected | ${record.pointEvidence.pointDensityPerM2.toFixed(2)} | n/a | n/a | n/a | n/a | 0 | n/a | n/a | 0 low | ${record.rejectionReasons.join(", ") || "none"} |`,
      );
    } else {
      lines.push(
        `| ${label} | measured | ${record.pointEvidence.pointDensityPerM2.toFixed(2)} | ${meters(record.ground.referenceMeters)} | ${meters(record.heights.eaveMeters)} | ${meters(record.heights.ridgeMeters)} | ${meters(record.heights.peakMeters)} | ${record.planeSummary.extractedPlaneCount} | ${(record.planeSummary.coverageFraction * 100).toFixed(1)}% | ${meters(record.planeSummary.weightedRmseMeters)} | ${record.confidence} ${record.confidenceClass} | ${record.flags.join(", ") || "none"} |`,
      );
    }
  }
  lines.push("");
  lines.push("## Validation checks");
  lines.push("");
  for (const check of artifact.validation.checks) lines.push(`- **${check.status.toUpperCase()}** ${check.name}: ${check.detail}`);
  lines.push("");
  lines.push("## Method semantics and limitations");
  lines.push("");
  lines.push("- Heights are relative to a local ground reference fit from ASPRS class-2 returns in a 12m annulus where available. LAS absolute heights remain NAVD88 Geoid18 meters; relative roof heights cancel the vertical datum offset.");
  lines.push("- `eaveMeters`, `ridgeMeters`, and `peakMeters` are q20, q95, and q98 statistical horizontal-surface heights, not direct semantic edge or ridge detections.");
  lines.push("- Plane records are deterministic RANSAC orientation/support clusters over 0.75m upper-surface cells. They are evidence for renderer roofscape design, not watertight roofplate geometry.");
  lines.push("- The source point clouds have no semantic building or vegetation classification in the cohort tiles. Tree overhang, facade returns, roof equipment, antennas, and adjacent structures can remain in the geometric surface evidence.");
  lines.push("- Old Cabell Hall intentionally crosses the 719000m tile boundary and requires both acquired tiles. Other cohort buildings are contained in the listed tiles.");
  lines.push("- UVA local geometry is transformed through the existing WGS84 longitude/latitude projection chain into EPSG:6346 UTM zone 17N. Residual local-projection rotation or OSM footprint error is not corrected.");
  lines.push("");
  lines.push("## Reproduction");
  lines.push("");
  lines.push("```bash");
  lines.push("npx tsx scripts/extract-roof-form-evidence.ts \\");
  lines.push("  --out=data/roof-form-evidence.v1.json \\");
  lines.push("  --report=data/roof-form-validation-v1.md");
  lines.push("```");
  lines.push("");
  lines.push(`Coordinate transform: ${artifact.extraction.coordinateTransform}.`);
  lines.push(`Tuning: ${JSON.stringify(artifact.extraction.tuning)}.`);
  lines.push("The extraction is deterministic for the same input world snapshot, LAZ bytes, cohort, and tuning. Re-running reuses validated cached files unless `--force-fetch` is supplied.");
  return `${lines.join("\n")}\n`;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fetchWithRetry(): typeof fetch {
  return async (input, init) => {
    const headers = new Headers(init?.headers);
    if (!headers.has("user-agent")) headers.set("user-agent", "UVA-Simulator-offline-data-pipeline/0.1");
    let response: Response | undefined;
    let networkError: unknown;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        response = await fetch(input, { ...init, headers });
        if (response.ok || (response.status !== 429 && response.status < 500)) return response;
      } catch (error) {
        networkError = error;
      }
      if (attempt < 4) await delay(1000 * 2 ** attempt);
    }
    if (!response) throw networkError instanceof Error ? networkError : new Error("fetch did not produce a response");
    return response;
  };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const worldBytes = await readFile(options.worldPath);
  const world = parseWorldSnapshot(worldBytes.toString("utf8"));
  const worldHash = sha256Hex(worldBytes);
  const targets = createRoofBuildingTargets(world, options.buildingIds, options.tuning.groundBufferMeters);
  const requiredTiles = [...new Set(targets.flatMap((target) => target.acquisitionTileIds))].sort();
  const tiles = options.explicitTiles ?? requiredTiles;
  const missingTiles = requiredTiles.filter((tile) => !tiles.includes(tile));
  if (missingTiles.length > 0) throw new Error(`explicit --tiles omit required cohort coverage: ${missingTiles.join(", ")}`);

  const acquisition = await ensureLazCache({
    cacheDir: options.cacheDir,
    tiles,
    forceFetch: options.forceFetch,
    fetchImpl: fetchWithRetry(),
  });
  const collections = new Map(targets.map((target) => [target.id, createEmptyRoofPointCollection()]));
  const tileEvidence: TileEvidence[] = [];

  for (const entry of acquisition.entries) {
    const bytes = await readFile(entry.absolutePath);
    const scan = await scanLazFile(bytes, (point) => collectRoofPoint(point, targets, collections, options.tuning));
    tileEvidence.push({ tile: entry.provenance.tile, provenance: entry.provenance, scan });
    console.log(
      `decoded ${entry.provenance.tile}: points=${scan.decodedPointCount} format=${scan.header.pointDataRecordFormat} ` +
        `classes=${Object.entries(scan.classificationCounts).map(([key, count]) => `${key}:${count}`).join(",")}`,
    );
  }

  const records = targets.map((target) => {
    const collection = collections.get(target.id);
    if (!collection) throw new Error(`missing collection for ${target.id}`);
    return extractRoofFormForTarget(target, collection, options.tuning);
  });
  const validation = classifyValidation(records, tileEvidence, tiles.length);

  const artifact: RoofFormEvidenceArtifact = {
    artifactVersion: 1,
    generator: ROOF_FORM_EXTRACTOR_VERSION,
    deterministic: true,
    sourceDataset: {
      dataset: "VA_Central_D24",
      workUnit: "VA_Central_1_D24",
      acquisitionStart: "2025-03-04",
      acquisitionEnd: "2025-05-11",
      horizontalCrs: "EPSG:6346 / NAD83(2011) UTM zone 17N",
      verticalCrs: "EPSG:5703 / NAVD88 Geoid18",
    },
    inputWorld: {
      schemaVersion: world.schemaVersion,
      sha256: worldHash,
      buildingCount: world.buildings.length,
      origin: world.origin,
    },
    cohort: {
      buildingIds: options.buildingIds,
      selection: "Rotunda plus four landmark or complex Central Grounds buildings bounded to two LAZ tiles",
    },
    extraction: {
      method: "laz-format6-eroded-footprint-ground-annulus-upper-surface-ransac-planes",
      coordinateTransform: "UVA local -> WGS84 longitude/latitude -> EPSG:6346 UTM zone 17N; LAZ heights retained as NAVD88 Geoid18 meters",
      tuning: options.tuning,
      semantics:
        "geometric upper-surface evidence only; no semantic building/vegetation point classifications are assumed; eave/ridge/peak labels are quantile evidence rather than direct feature detections",
    },
    cache: {
      manifestPath: repositoryRelativePath(acquisition.manifestPath),
      totalBytes: acquisition.totalBytes,
      downloadedBytes: acquisition.downloadedBytes,
      reusedBytes: acquisition.reusedBytes,
    },
    tiles: tileEvidence,
    provenance: {
      products: acquisition.manifest.products,
      attribution: ROOF_FORM_ATTRIBUTION,
      modifications: [
        "LAZ tiles were decoded offline and filtered to a bounded five-building Central Grounds cohort",
        "OSM footprints were transformed from UVA local coordinates through WGS84 longitude/latitude to EPSG:6346",
        "ground references were fit from nearby ASPRS class-2 returns or a bounded low-quantile fallback",
        "interior points were eroded from footprint boundaries, aggregated to upper-surface cells, and segmented with deterministic RANSAC planes",
        "no semantic building or vegetation classification was used even if present in a future tile regeneration",
      ],
    },
    buildings: records,
    validation,
  };

  const schemaErrors = validateRoofFormEvidenceArtifact(artifact);
  if (schemaErrors.length > 0) throw new Error(`generated roof-form evidence artifact is invalid:\n${schemaErrors.join("\n")}`);

  await atomicWrite(options.outPath, `${JSON.stringify(artifact, null, 2)}\n`);
  await atomicWrite(options.reportPath, renderValidationReport(artifact));

  console.log(
    `cache: total=${acquisition.totalBytes}B downloaded=${acquisition.downloadedBytes}B reused=${acquisition.reusedBytes}B manifest=${acquisition.manifestPath}`,
  );
  console.log(
    `roof evidence: measured=${validation.summary.measuredCount}/${validation.summary.cohortBuildingCount} planes=${validation.summary.extractedPlaneCount} ` +
      `high=${validation.summary.highConfidenceCount} medium=${validation.summary.mediumConfidenceCount} low=${validation.summary.lowConfidenceCount}`,
  );
  console.log(`wrote ${options.outPath}`);
  console.log(`wrote ${options.reportPath}`);
  for (const warning of validation.warnings) console.warn(`warning: ${warning}`);
  if (validation.errors.length > 0) {
    for (const error of validation.errors) console.error(`validation error: ${error}`);
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
