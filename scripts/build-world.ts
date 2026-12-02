import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { acquireUsgsTerrain, USGS_3DEP_ATTRIBUTION } from "./lib/elevation";
import { REQUIRED_LANDMARK_IDS } from "./lib/landmarks";
import type { OsmElement } from "./lib/osm";
import { DATASETS, loadDataset } from "./lib/overpass";
import { buildWorldSnapshot } from "./lib/world-build";
import { encodeWorldPack } from "./lib/world-pack";
import { validateWorldSnapshot } from "./lib/world-schema";

function parseArgs(argv: string[]): { cacheDir: string; outPath: string; packPath: string; forceFetch: boolean } {
  let cacheDir = path.join(process.cwd(), "data", "cache");
  let outPath = path.join(process.cwd(), "public", "data", "world.json");
  let packPath = path.join(process.cwd(), "public", "data", "world.bin");
  let forceFetch = false;
  for (const arg of argv) {
    if (arg === "--fetch") forceFetch = true;
    else if (arg.startsWith("--cache-dir=")) cacheDir = path.resolve(arg.slice("--cache-dir=".length));
    else if (arg.startsWith("--out=")) outPath = path.resolve(arg.slice("--out=".length));
    else if (arg.startsWith("--pack-out=")) packPath = path.resolve(arg.slice("--pack-out=".length));
  }
  if (process.env["UVA_OSM_CACHE_DIR"] && !argv.some((arg) => arg.startsWith("--cache-dir="))) {
    cacheDir = path.resolve(process.env["UVA_OSM_CACHE_DIR"]);
  }
  return { cacheDir, outPath, packPath, forceFetch };
}

async function gatherElements(cacheDir: string, forceFetch: boolean): Promise<{ elements: OsmElement[]; sources: Record<string, "cache" | "fetch"> }> {
  const merged = new Map<string, OsmElement>();
  const sources: Record<string, "cache" | "fetch"> = {};
  for (const dataset of DATASETS) {
    const { result, source } = await loadDataset(cacheDir, dataset, { forceFetch });
    sources[dataset.name] = source;
    for (const element of result.elements ?? []) {
      const key = `${element.type}/${element.id}`;
      if (!merged.has(key)) merged.set(key, element);
    }
  }
  return { elements: [...merged.values()], sources };
}

async function main(): Promise<void> {
  const { cacheDir, outPath, packPath, forceFetch } = parseArgs(process.argv.slice(2));
  const { elements, sources } = await gatherElements(cacheDir, forceFetch);
  if (elements.length === 0) throw new Error(`no OSM elements available (cache dir: ${cacheDir})`);

  const { world, report, resolutions } = buildWorldSnapshot(elements);
  const terrainResult = await acquireUsgsTerrain({
    bounds: world.bounds,
    origin: world.origin,
    cacheDir,
    forceFetch,
  });
  world.terrain = terrainResult.terrain;
  world.attribution = `${world.attribution}; ${USGS_3DEP_ATTRIBUTION}`;

  const errors = validateWorldSnapshot(world, {
    requiredLandmarks: REQUIRED_LANDMARK_IDS,
    minBuildings: 1500,
    minTrees: 1000,
  });
  if (errors.length) {
    console.error(errors.join("\n"));
    throw new Error(`world snapshot failed validation with ${errors.length} error(s)`);
  }

  await mkdir(path.dirname(outPath), { recursive: true });
  await mkdir(path.dirname(packPath), { recursive: true });
  const pack = encodeWorldPack(world);
  await writeFile(outPath, `${JSON.stringify(world)}\n`, "utf8");
  await writeFile(packPath, pack);

  console.log(`sources: ${Object.entries(sources).map(([name, source]) => `${name}:${source}`).join(" ")} elevation:${terrainResult.source}`);
  console.log(
    `wrote ${outPath} and ${packPath} (${pack.byteLength} bytes)\n` +
      `buildings=${world.stats.buildingCount} lines=${world.stats.lineCount} areas=${world.stats.areaCount} ` +
      `points=${world.stats.pointCount} trees=${world.stats.treeCount} names=${world.names.length} landmarks=${world.landmarks.length}\n` +
      `terrain=${world.terrain.cols}x${world.terrain.rows}@${world.terrain.cellSize}m ` +
      `range=${terrainResult.report.minHeight.toFixed(1)}..${terrainResult.report.maxHeight.toFixed(1)}m ` +
      `originElevation=${terrainResult.report.originElevation.toFixed(2)}m nodataFilled=${terrainResult.report.nodataCount}`,
  );
  console.log(
    `skipped: parts=${report.skippedBuildingParts} members=${report.skippedRelationMembers} ` +
      `landmarkDupes=${report.skippedLandmarkDuplicates} ringSegments=${report.droppedRingSegments} ` +
      `holes=${report.droppedHoles} unclassifiedAreas=${report.unclassifiedAreas} unclassifiedPoints=${report.unclassifiedPoints}\n` +
      `building parts: matched=${report.matchedBuildingParts} emitted=${report.emittedBuildingParts} informed=${report.partInformedBuildings}`,
  );
  console.log(`architecture: ${Object.entries(report.architecture).map(([key, count]) => `${key}=${count}`).join(" ")}`);
  for (const resolution of resolutions) {
    console.log(`landmark ${resolution.id}: ${resolution.source} (${resolution.detail})`);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
