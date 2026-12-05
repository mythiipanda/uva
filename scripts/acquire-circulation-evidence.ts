import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import type { OverpassResult } from "./lib/osm";
import { OVERPASS_ENDPOINTS } from "./lib/overpass";
import { sha256Hex } from "./lib/lidar-cache";
import {
  buildCirculationEvidencePack,
  CENTRAL_CIRCULATION_BBOX,
  computeCirculationCoverage,
  validateCirculationEvidencePack,
  type CirculationInputs,
  type GeoJsonFeatureCollection,
} from "./lib/circulation-evidence";

interface CliOptions {
  outDir: string;
  cacheDir: string;
  forceFetch: boolean;
}

function usage(): string {
  return [
    "Usage: tsx scripts/acquire-circulation-evidence.ts [options]",
    "  --out-dir=<path>      Evidence pack output directory (default data/evidence/circulation/circulation-evidence-v1)",
    "  --cache-dir=<path>    Raw upstream response cache (default .artifacts/cache/circulation-evidence)",
    "  --force-fetch         Re-download upstream responses even when cache files exist",
  ].join("\n");
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    outDir: path.join(process.cwd(), "data", "evidence", "circulation", "circulation-evidence-v1"),
    cacheDir: path.join(process.cwd(), ".artifacts", "cache", "circulation-evidence"),
    forceFetch: false,
  };
  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") {
      console.log(usage());
      process.exit(0);
    } else if (arg.startsWith("--out-dir=")) {
      options.outDir = path.resolve(arg.slice("--out-dir=".length));
    } else if (arg.startsWith("--cache-dir=")) {
      options.cacheDir = path.resolve(arg.slice("--cache-dir=".length));
    } else if (arg === "--force-fetch") {
      options.forceFetch = true;
    } else {
      throw new Error(`unknown argument: ${arg}\n${usage()}`);
    }
  }
  return options;
}

async function atomicWrite(outPath: string, contents: string | Uint8Array): Promise<void> {
  const partPath = `${outPath}.part`;
  await mkdir(path.dirname(outPath), { recursive: true });
  await rm(partPath, { force: true });
  await writeFile(partPath, contents);
  await rm(outPath, { force: true });
  await rename(partPath, outPath);
}

function overpassQuery(): string {
  const bbox = `${CENTRAL_CIRCULATION_BBOX.south},${CENTRAL_CIRCULATION_BBOX.west},${CENTRAL_CIRCULATION_BBOX.north},${CENTRAL_CIRCULATION_BBOX.east}`;
  return `[out:json][timeout:90][bbox:${bbox}];\n(\n  way["highway"];\n  node["barrier"="kerb"];\n  node["kerb"];\n  node["highway"="crossing"];\n  node["crossing"];\n  node["tactile_paving"];\n  way["barrier"="kerb"];\n);\nout geom;\n`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchOsmCirculation(): Promise<Buffer> {
  const query = overpassQuery();
  let lastError: unknown;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const endpoint = OVERPASS_ENDPOINTS[attempt % OVERPASS_ENDPOINTS.length]!;
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "user-agent": "UVA-Simulator-circulation-evidence/1.0",
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(100_000),
      });
      const bytes = Buffer.from(await response.arrayBuffer());
      if (response.ok) {
        const parsed = JSON.parse(bytes.toString("utf8")) as OverpassResult;
        if (!Array.isArray(parsed.elements)) throw new Error(`${endpoint} returned no elements array`);
        return bytes;
      }
      lastError = new Error(`${endpoint} -> HTTP ${response.status}: ${bytes.toString("utf8").slice(0, 160)}`);
    } catch (error) {
      lastError = error;
    }
    await sleep(1200 * (attempt + 1));
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

const ARCGIS_FEATURE_SERVER = "https://gisweb.charlottesville.org/arcgis/rest/services/Public/OpenData_1_UpdateAll/FeatureServer";

const CITY_LAYERS = [
  ["road-areas", 131],
  ["sidewalk-areas", 132],
  ["walkway-areas", 133],
  ["ada-crosswalks", 160],
  ["ada-curb-ramps", 161],
  ["ada-sidewalk-lines", 165],
] as const;

async function fetchArcGisLayer(layerId: number): Promise<Buffer> {
  const features: unknown[] = [];
  let offset = 0;
  for (;;) {
    const params = new URLSearchParams({
      f: "geojson",
      where: "1=1",
      outFields: "*",
      returnGeometry: "true",
      geometry: `${CENTRAL_CIRCULATION_BBOX.west},${CENTRAL_CIRCULATION_BBOX.south},${CENTRAL_CIRCULATION_BBOX.east},${CENTRAL_CIRCULATION_BBOX.north}`,
      geometryType: "esriGeometryEnvelope",
      inSR: "4326",
      spatialRel: "esriSpatialRelIntersects",
      outSR: "4326",
      resultRecordCount: "500",
      resultOffset: String(offset),
      orderByFields: "OBJECTID",
    });
    const response = await fetch(`${ARCGIS_FEATURE_SERVER}/${layerId}/query?${params}`, {
      headers: { "user-agent": "UVA-Simulator-circulation-evidence/1.0" },
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw new Error(`ArcGIS layer ${layerId} -> HTTP ${response.status}`);
    const parsed = (await response.json()) as GeoJsonFeatureCollection & { error?: unknown };
    if (parsed.error) throw new Error(`ArcGIS layer ${layerId} -> ${JSON.stringify(parsed.error)}`);
    features.push(...parsed.features);
    if (!parsed.exceededTransferLimit || parsed.features.length === 0) break;
    offset += parsed.features.length;
  }
  return Buffer.from(JSON.stringify({ type: "FeatureCollection", features }), "utf8");
}

async function readOrFetch(cachePath: string, fetchImpl: () => Promise<Buffer>, forceFetch: boolean): Promise<Buffer> {
  if (!forceFetch && existsSync(cachePath)) return readFile(cachePath);
  const bytes = await fetchImpl();
  await mkdir(path.dirname(cachePath), { recursive: true });
  await writeFile(cachePath, bytes);
  return bytes;
}

function parseGeoJson(bytes: Buffer, label: string): GeoJsonFeatureCollection {
  const parsed = JSON.parse(bytes.toString("utf8")) as GeoJsonFeatureCollection;
  if (parsed.type !== "FeatureCollection" || !Array.isArray(parsed.features)) throw new Error(`${label} is not a GeoJSON FeatureCollection`);
  return parsed;
}

function blockerReport(coverage: ReturnType<typeof computeCirculationCoverage>, pack: ReturnType<typeof buildCirculationEvidencePack>): string[] {
  const blockers: string[] = [];
  for (const evaluation of pack.checkpointEvaluations) {
    if (evaluation.status !== "pass") {
      blockers.push(
        `${evaluation.kind} checkpoint status is ${evaluation.status} (target MAE ${evaluation.targetMaeMeters} m; ` +
          `held-out ${evaluation.heldOutCount}/${evaluation.candidateCount}; MAE ${evaluation.maeMeters ?? "not assessable"})`,
      );
    }
  }
  const fallbackLength = pack.roads.reduce((sum, road) => {
    return sum + road.samples.reduce((sampleSum, sample) => sampleSum + (sample.widthStatus === "derived-fallback" ? sample.intervalLengthMeters : 0), 0);
  }, 0);
  if (fallbackLength > 0) {
    blockers.push(`${fallbackLength.toFixed(1)} m of central road centerline still uses low-confidence lane/class fallback width evidence rather than authoritative polygon measurement`);
  }
  const unsupportedCorners = pack.intersectionCorners.filter((intersection) => intersection.supportStatus !== "measured").length;
  if (unsupportedCorners > 0) blockers.push(`${unsupportedCorners}/${pack.intersectionCorners.length} central intersection nodes have insufficient corner-radius evidence`);
  if (!coverage.acceptance.sidewalkCoverageAtLeast90Percent) blockers.push("central sidewalk measured/derived coverage is below the 90% acceptance gate");
  if (!coverage.acceptance.roadWidthCoverageAtLeast95Percent) blockers.push("central road measured/derived width coverage is below the 95% acceptance gate");
  return blockers;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  await mkdir(options.cacheDir, { recursive: true });
  const osmBytes = await readOrFetch(path.join(options.cacheDir, "osm-circulation.json"), fetchOsmCirculation, options.forceFetch);
  const cityBytes = new Map<string, Buffer>();
  for (const [name, layerId] of CITY_LAYERS) {
    cityBytes.set(name, await readOrFetch(path.join(options.cacheDir, `${name}.geojson`), () => fetchArcGisLayer(layerId), options.forceFetch));
  }

  const osm = JSON.parse(osmBytes.toString("utf8")) as OverpassResult;
  if (!Array.isArray(osm.elements)) throw new Error("OSM input has no elements array");
  const inputs: CirculationInputs = {
    osm,
    roadAreas: parseGeoJson(cityBytes.get("road-areas")!, "road areas"),
    sidewalkAreas: parseGeoJson(cityBytes.get("sidewalk-areas")!, "sidewalk areas"),
    walkwayAreas: parseGeoJson(cityBytes.get("walkway-areas")!, "walkway areas"),
    adaCrosswalks: parseGeoJson(cityBytes.get("ada-crosswalks")!, "ADA crosswalks"),
    adaCurbRamps: parseGeoJson(cityBytes.get("ada-curb-ramps")!, "ADA curb ramps"),
    adaSidewalks: parseGeoJson(cityBytes.get("ada-sidewalk-lines")!, "ADA sidewalks"),
  };
  const inputHashes: Record<string, string> = {
    "osm-circulation.json": sha256Hex(osmBytes),
  };
  for (const [name, bytes] of cityBytes) inputHashes[`${name}.geojson`] = sha256Hex(bytes);

  const generatedAt = new Date().toISOString();
  const pack = buildCirculationEvidencePack(inputs, {
    generatedAt,
    inputHashes,
    ...(osm.osm3s?.timestamp_osm_base ? { osmTimestamp: osm.osm3s.timestamp_osm_base } : {}),
  });
  const validationErrors = validateCirculationEvidencePack(pack);
  const coverage = computeCirculationCoverage(pack);
  const report = {
    schemaVersion: 1,
    generatedAt,
    packId: pack.packId,
    validationErrors,
    coverage,
    checkpoints: Object.fromEntries(pack.checkpointEvaluations.map((evaluation) => [evaluation.kind, {
      status: evaluation.status,
      targetMaeMeters: evaluation.targetMaeMeters,
      candidateCount: evaluation.candidateCount,
      heldOutCount: evaluation.heldOutCount,
      maeMeters: evaluation.maeMeters,
      medianAbsoluteErrorMeters: evaluation.medianAbsoluteErrorMeters,
      p90AbsoluteErrorMeters: evaluation.p90AbsoluteErrorMeters,
    }])),
    circScBlockers: blockerReport(coverage, pack),
    limitations: pack.limitations,
  };

  const evidencePath = path.join(options.outDir, "circulation-evidence.v1.json");
  const reportPath = path.join(options.outDir, "validation-report.v1.json");
  const manifestPath = path.join(options.outDir, "manifest.v1.json");
  const evidenceBytes = Buffer.from(`${JSON.stringify(pack)}\n`, "utf8");
  const reportBytes = Buffer.from(`${JSON.stringify(report, null, 2)}\n`, "utf8");
  await atomicWrite(evidencePath, evidenceBytes);
  await atomicWrite(reportPath, reportBytes);
  const manifest = {
    schemaVersion: 1,
    packId: pack.packId,
    generatedAt,
    bbox: CENTRAL_CIRCULATION_BBOX,
    upstream: {
      overpassEndpoints: [...OVERPASS_ENDPOINTS],
      overpassQuery: overpassQuery(),
      arcgisFeatureServer: ARCGIS_FEATURE_SERVER,
      cityLayers: Object.fromEntries(CITY_LAYERS),
      osmTimestamp: osm.osm3s?.timestamp_osm_base,
    },
    inputSha256: inputHashes,
    artifactSha256: {
      "circulation-evidence.v1.json": sha256Hex(evidenceBytes),
      "validation-report.v1.json": sha256Hex(reportBytes),
    },
    generator: "scripts/acquire-circulation-evidence.ts",
    validation: {
      errors: validationErrors,
      acceptance: coverage.acceptance,
    },
  };
  await atomicWrite(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`wrote ${evidencePath}`);
  console.log(`wrote ${reportPath}`);
  console.log(`wrote ${manifestPath}`);
  console.log(
    `coverage road=${(coverage.centralRoadWidthCoverageFraction * 100).toFixed(2)}% ` +
      `sidewalk=${(coverage.centralSidewalkCoverageFraction * 100).toFixed(2)}% ` +
      `kerbs=${(coverage.kerbNodeAccountedFraction * 100).toFixed(2)}% errors=${validationErrors.length}`,
  );
  console.log(`CIRC-SC blockers=${report.circScBlockers.length}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
