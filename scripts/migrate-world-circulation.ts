import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Vec2, WorldSnapshot } from "../src/types/world";
import { REQUIRED_LANDMARK_IDS } from "./lib/landmarks";
import type { OsmElement } from "./lib/osm";
import { DATASETS } from "./lib/overpass";
import { buildWorldSnapshot } from "./lib/world-build";
import { compilePinnedCirculationV2 } from "./lib/circulation-construction";
import { semanticCirculationHash } from "./lib/circulation-schema";
import { encodeWorldPack } from "./lib/world-pack";
import { countCirculationFeatures, validateWorldSnapshot } from "./lib/world-schema";
import {
  CHARLOTTESVILLE_TRANSPORTATION_SOURCE_ID,
  loadSourceRegistry,
  requireSourceRegistryEntry,
  validateWorldSourceRegistryLinkage,
} from "./lib/source-registry";

interface MigrationArgs {
  cacheDir: string;
  worldPath: string;
  outPath: string;
  packPath: string;
  write: boolean;
  artifactLineMetadata: boolean;
}

function parseArgs(argv: string[]): MigrationArgs {
  let cacheDir = path.join(process.cwd(), "data", "cache");
  let worldPath = path.join(process.cwd(), "public", "data", "world.json");
  let outPath: string | undefined;
  let packPath = path.join(process.cwd(), "public", "data", "world.bin");
  let write = false;
  let artifactLineMetadata = false;
  for (const arg of argv) {
    if (arg === "--write") write = true;
    else if (arg === "--artifact-line-metadata") artifactLineMetadata = true;
    else if (arg.startsWith("--cache-dir=")) cacheDir = path.resolve(arg.slice("--cache-dir=".length));
    else if (arg.startsWith("--world=")) worldPath = path.resolve(arg.slice("--world=".length));
    else if (arg.startsWith("--out=")) outPath = path.resolve(arg.slice("--out=".length));
    else if (arg.startsWith("--pack-out=")) packPath = path.resolve(arg.slice("--pack-out=".length));
    else throw new Error(`unknown argument ${arg}`);
  }
  if (process.env["UVA_OSM_CACHE_DIR"] && !argv.some((arg) => arg.startsWith("--cache-dir="))) {
    cacheDir = path.resolve(process.env["UVA_OSM_CACHE_DIR"]);
  }
  return { cacheDir, worldPath, outPath: outPath ?? worldPath, packPath, write, artifactLineMetadata };
}

async function readCachedElements(cacheDir: string): Promise<OsmElement[]> {
  const merged = new Map<string, OsmElement>();
  for (const dataset of DATASETS) {
    const file = path.join(cacheDir, dataset.file);
    let raw: string;
    try {
      raw = await readFile(file, "utf8");
    } catch {
      throw new Error(
        `missing Overpass cache file ${file}; pass --cache-dir to the canonical OSM cache or run a full world build when network regeneration is intended`,
      );
    }
    const parsed = JSON.parse(raw) as { elements?: OsmElement[] };
    if (!Array.isArray(parsed.elements)) throw new Error(`Overpass cache file ${file} has no elements array`);
    for (const element of parsed.elements) {
      const key = `${element.type}/${element.id}`;
      if (!merged.has(key)) merged.set(key, element);
    }
  }
  return [...merged.values()];
}

function samePoints(a: readonly Vec2[], b: readonly Vec2[]): boolean {
  return a.length === b.length && a.every(([ax, az], index) => ax === b[index]?.[0] && az === b[index]?.[1]);
}

function circulationSummary(world: WorldSnapshot): string {
  const counts = countCirculationFeatures(world);
  return (
    `lines=${counts.linesWithMetadata} steps=${counts.steps} stepCounts=${counts.stepsWithStepCount} ` +
    `bridges=${counts.bridges} tunnels=${counts.tunnels} layers=${counts.layered} retainingWalls=${counts.retainingWalls} ` +
    `surfaces=${counts.surfaced} pathSurfaces=${counts.surfacedPaths} explicitWidths=${counts.explicitWidths} ` +
    `corridors=${counts.corridors} buildingPassages=${counts.buildingPassages} sidewalks=${counts.sidewalks} crossings=${counts.crossings} covered=${counts.covered}`
  );
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const world = JSON.parse(await readFile(args.worldPath, "utf8")) as WorldSnapshot;
  let widthUpdates = 0;
  let addedMetadata = 0;
  let refreshedMetadata = 0;
  let lineMetadataMode = "strict-cached-osm-line-validation";
  if (args.artifactLineMetadata) {
    // Deterministic artifact-preserving mode for compiler-only circulation migrations.
    // The shipped world artifact is already the pinned OSM artifact of record for line
    // geometry/width/circulation metadata. This mode honestly does not claim a fresh
    // Overpass fetch; it only recomputes the pinned CIRC-SC payload and revalidates the
    // resulting world invariants before rewriting JSON+bin.
    lineMetadataMode = "artifact-preserved-line-metadata-no-fresh-osm-fetch";
    refreshedMetadata = world.lines.filter((line) => line.circulation).length;
    addedMetadata = 0;
    if (world.lines.length === 0) throw new Error("artifact-preserving circulation migration requires existing artifact line metadata");
  } else {
    const elements = await readCachedElements(args.cacheDir);
    const { world: semanticWorld } = buildWorldSnapshot(elements);
    const semanticById = new Map(semanticWorld.lines.map((line) => [line.id, line]));

    const missing: string[] = [];
    const kindMismatches: string[] = [];
    const geometryMismatches: string[] = [];
    if (world.lines.length !== semanticWorld.lines.length) {
      throw new Error(`line count mismatch: artifact has ${world.lines.length}, cached OSM build has ${semanticWorld.lines.length}; run a full world build instead`);
    }
    for (const line of world.lines) {
      const semantic = semanticById.get(line.id);
      if (!semantic) {
        missing.push(line.id);
        continue;
      }
      if (line.kind !== semantic.kind) kindMismatches.push(line.id);
      if (!samePoints(line.points, semantic.points)) geometryMismatches.push(line.id);
    }
    if (missing.length || kindMismatches.length || geometryMismatches.length) {
      throw new Error(
        `cached OSM line geometry does not match the artifact (missing=${missing.length}, kind=${kindMismatches.length}, geometry=${geometryMismatches.length}); run a full world build instead`,
      );
    }

    for (const line of world.lines) {
      const semantic = semanticById.get(line.id)!;
      if (line.width !== semantic.width) widthUpdates += 1;
      if (line.circulation) refreshedMetadata += 1;
      else addedMetadata += 1;
      line.width = semantic.width;
      line.circulation = semantic.circulation;
    }
  }

  world.schemaVersion = 3;
  world.circulation = await compilePinnedCirculationV2();
  const sourceRegistry = await loadSourceRegistry();
  const transportationSource = requireSourceRegistryEntry(sourceRegistry, CHARLOTTESVILLE_TRANSPORTATION_SOURCE_ID);
  if (!world.attribution.includes(transportationSource.attributionText)) {
    world.attribution = `${world.attribution}; ${transportationSource.attributionText}`;
  }

  const errors = validateWorldSnapshot(world, {
    requiredLandmarks: REQUIRED_LANDMARK_IDS,
    minBuildings: 1500,
    minTrees: 1000,
    requireMeasuredInnerTerrain: true,
    requireCirculationSemantics: true,
    requireCirculationSchema: true,
  });
  errors.push(...validateWorldSourceRegistryLinkage(world, sourceRegistry));
  if (errors.length) {
    console.error(errors.join("\n"));
    throw new Error(`circulation-migrated world failed validation with ${errors.length} error(s)`);
  }

  const pack = encodeWorldPack(world);
  const priorPackBytes = await stat(args.packPath).then((result) => result.size, () => 0);
  if (args.write) {
    await mkdir(path.dirname(args.outPath), { recursive: true });
    await mkdir(path.dirname(args.packPath), { recursive: true });
    await writeFile(args.outPath, `${JSON.stringify(world)}\n`, "utf8");
    await writeFile(args.packPath, pack);
  }

  console.log(
    `${args.write ? "wrote" : "checked"} ${args.outPath} and ${args.packPath} ` +
      `packBytes=${pack.byteLength} priorPackBytes=${priorPackBytes} delta=${pack.byteLength - priorPackBytes}\n` +
      `migration: mode=${lineMetadataMode} widthUpdates=${widthUpdates} addedMetadata=${addedMetadata} refreshedMetadata=${refreshedMetadata}\n` +
      `circulation-schema: assemblies=${world.circulation.assemblies.length} semanticHash=${semanticCirculationHash(world.circulation).slice(0, 16)}\n` +
      `circulation: ${circulationSummary(world)}`,
  );
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
