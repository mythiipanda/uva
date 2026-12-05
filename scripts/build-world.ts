import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { acquireUsgsTerrain } from "./lib/elevation";
import { acquireUsgsD24InnerTerrain, hashHeightArray, INNER_TERRAIN_GENERATOR_VERSION } from "./lib/inner-terrain";
import { REQUIRED_LANDMARK_IDS } from "./lib/landmarks";
import type { OsmElement } from "./lib/osm";
import { DATASETS, loadDataset } from "./lib/overpass";
import { loadFacadeEntranceEvidencePacks, validateFacadeEntranceEvidenceSourceLinkage } from "./lib/facade-entrance-evidence";
import { loadOHillObservatoryPinnedInput, OHILL_OBSERVATORY_PINNED_SOURCE_ID } from "./lib/ohill-observatory-input";
import { buildWorldSnapshot } from "./lib/world-build";
import { compilePinnedCirculation } from "./lib/circulation-construction";
import { semanticCirculationHash } from "./lib/circulation-schema";
import { encodeWorldPack } from "./lib/world-pack";
import { countCirculationFeatures, validateWorldSnapshot } from "./lib/world-schema";
import {
  CHARLOTTESVILLE_TRANSPORTATION_SOURCE_ID,
  FACADE_ENTRANCE_EVIDENCE_SOURCE_ID,
  loadSourceRegistry,
  OSM_SOURCE_ID,
  requireSourceRegistryEntry,
  USGS_D24_OPR_SOURCE_ID,
  USGS_OUTER_TERRAIN_SOURCE_ID,
  validateWorldSourceRegistryLinkage,
} from "./lib/source-registry";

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

async function gatherElements(cacheDir: string, forceFetch: boolean): Promise<{ elements: OsmElement[]; sources: Record<string, "cache" | "fetch" | "pinned"> }> {
  const merged = new Map<string, OsmElement>();
  const sources: Record<string, "cache" | "fetch" | "pinned"> = {};
  const mergeElements = (elements: readonly OsmElement[]): void => {
    for (const element of elements) {
      const key = `${element.type}/${element.id}`;
      if (!merged.has(key)) merged.set(key, element);
    }
  };
  const pinnedObservatory = await loadOHillObservatoryPinnedInput();
  mergeElements(pinnedObservatory.elements);
  sources["ohill-observatory-pinned"] = "pinned";
  for (const dataset of DATASETS) {
    const { result, source } = await loadDataset(cacheDir, dataset, { forceFetch });
    sources[dataset.name] = source;
    mergeElements(result.elements ?? []);
  }
  return { elements: [...merged.values()], sources };
}

async function main(): Promise<void> {
  const { cacheDir, outPath, packPath, forceFetch } = parseArgs(process.argv.slice(2));
  const { elements, sources } = await gatherElements(cacheDir, forceFetch);
  if (elements.length === 0) throw new Error(`no OSM elements available (cache dir: ${cacheDir})`);

  const sourceRegistry = await loadSourceRegistry();
  const facadeEntranceEvidence = await loadFacadeEntranceEvidencePacks();
  const evidenceLinkageErrors = facadeEntranceEvidence.flatMap((artifact) =>
    validateFacadeEntranceEvidenceSourceLinkage(artifact.pack, sourceRegistry, artifact.artifactPath),
  );
  if (evidenceLinkageErrors.length > 0) {
    console.error(evidenceLinkageErrors.join("\n"));
    throw new Error(`facade/entrance evidence failed source-registry linkage with ${evidenceLinkageErrors.length} error(s)`);
  }
  requireSourceRegistryEntry(sourceRegistry, FACADE_ENTRANCE_EVIDENCE_SOURCE_ID);
  requireSourceRegistryEntry(sourceRegistry, OHILL_OBSERVATORY_PINNED_SOURCE_ID);

  const { world, report, resolutions } = buildWorldSnapshot(elements, {
    facadeEntranceEvidence: facadeEntranceEvidence.map((artifact) => artifact.pack),
  });
  const terrainResult = await acquireUsgsTerrain({
    bounds: world.bounds,
    origin: world.origin,
    cacheDir,
    forceFetch,
  });
  const innerTerrainResult = await acquireUsgsD24InnerTerrain({
    origin: world.origin,
    outerTerrain: terrainResult.terrain,
    outerOriginElevation: terrainResult.report.originElevation,
    cacheDir,
    forceFetch,
  });
  const osmSource = requireSourceRegistryEntry(sourceRegistry, OSM_SOURCE_ID);
  const outerTerrainSource = requireSourceRegistryEntry(sourceRegistry, USGS_OUTER_TERRAIN_SOURCE_ID);
  const innerTerrainSource = requireSourceRegistryEntry(sourceRegistry, USGS_D24_OPR_SOURCE_ID);
  const transportationSource = requireSourceRegistryEntry(sourceRegistry, CHARLOTTESVILLE_TRANSPORTATION_SOURCE_ID);
  world.schemaVersion = 3;
  world.circulation = await compilePinnedCirculation();
  world.terrain = {
    ...terrainResult.terrain,
    inner: innerTerrainResult.inner,
    provenance: {
      generatedAt: world.generatedAt,
      generatorVersion: INNER_TERRAIN_GENERATOR_VERSION,
      outer: {
        sourceId: "USGS_3DEP_EXPORT_IMAGE_1_3_ARCSECOND",
        dataset: "3DEPElevation ImageServer exportImage",
        horizontalCrs: "EPSG:4326",
        verticalCrs: "NAVD88 meters (USGS 3DEP service)",
        sourceCellSizeMeters: 10,
        processing: "dynamic 1/3 arc-second USGS 3DEP exportImage BSQ resampled to the 10m outer local lattice; nodata filled by nearest-valid flood fill; quantized to decimeters relative to the Rotunda origin",
        license: "US Government public domain",
        attribution: outerTerrainSource.attributionText,
        tiles: [
          {
            tile: "outer-export-image-window",
            downloadUrl: terrainResult.requestUrl,
          },
        ],
      },
      inner: innerTerrainResult.provenance,
      innerGrid: {
        cellSizeMeters: innerTerrainResult.inner.cellSize,
        extent: [
          innerTerrainResult.inner.originX,
          innerTerrainResult.inner.originZ,
          innerTerrainResult.inner.originX + (innerTerrainResult.inner.cols - 1) * innerTerrainResult.inner.cellSize,
          innerTerrainResult.inner.originZ + (innerTerrainResult.inner.rows - 1) * innerTerrainResult.inner.cellSize,
        ],
        blendMeters: innerTerrainResult.inner.blendMeters,
        quantizationMeters: 0.01,
        resampling: "seamless bilinear interpolation of 0.5m pixel-as-area source values at pixel-center coordinates, including across source tile boundaries",
      },
      verticalAlignment: {
        method: "median constant bias over the aligned inner/outer overlap, sampled every 10m; inner grid shifted into the outer vertical frame; outer grid unchanged",
        sampleCount: innerTerrainResult.report.verticalAlignmentSampleCount,
        medianSourceBiasMeters: innerTerrainResult.report.medianSourceBiasMeters,
        outerShiftMeters: 0,
        innerOriginElevationMeters: innerTerrainResult.report.innerOriginElevationMeters,
        outerOriginElevationMeters: innerTerrainResult.report.outerOriginElevationMeters,
      },
      validation: {
        innerNodataSamples: innerTerrainResult.report.nodataSamples,
        innerNodataPercent: innerTerrainResult.report.nodataPercent,
        innerCoveragePercent: innerTerrainResult.report.coveragePercent,
        boundaryMaxSourceDifferenceMeters: innerTerrainResult.report.boundaryMaxAbsoluteDifferenceMeters,
        boundaryMaxBlendedDifferenceMeters: 0,
        innerHeightSha256: innerTerrainResult.report.innerHeightSha256,
        outerHeightSha256: hashHeightArray(terrainResult.terrain.heights),
      },
    },
  };
  world.attribution = [osmSource, outerTerrainSource, innerTerrainSource, transportationSource].map((source) => source.attributionText).join("; ");

  const errors = validateWorldSnapshot(world, {
    requiredLandmarks: REQUIRED_LANDMARK_IDS,
    minBuildings: 1500,
    minTrees: 1000,
    requireMeasuredInnerTerrain: true,
    requireCirculationSemantics: true,
    requireCirculationSchema: true,
  });
  errors.push(...validateWorldSourceRegistryLinkage(world, sourceRegistry));
  errors.push(...report.facadeEntranceEvidence.errors);
  if (errors.length) {
    console.error(errors.join("\n"));
    throw new Error(`world snapshot failed validation with ${errors.length} error(s)`);
  }

  await mkdir(path.dirname(outPath), { recursive: true });
  await mkdir(path.dirname(packPath), { recursive: true });
  const pack = encodeWorldPack(world);
  await writeFile(outPath, `${JSON.stringify(world)}\n`, "utf8");
  await writeFile(packPath, pack);

  const innerTileSourceSummary = Object.values(innerTerrainResult.tileSources).every((source) => source === "cache") ? "cache" : "fetch";
  console.log(`sources: ${Object.entries(sources).map(([name, source]) => `${name}:${source}`).join(" ")} elevation:${terrainResult.source} d24-inner:${innerTileSourceSummary}`);
  console.log(
    `wrote ${outPath} and ${packPath} (${pack.byteLength} bytes)\n` +
      `buildings=${world.stats.buildingCount} lines=${world.stats.lineCount} areas=${world.stats.areaCount} ` +
      `points=${world.stats.pointCount} trees=${world.stats.treeCount} names=${world.names.length} landmarks=${world.landmarks.length}\n` +
      `terrain=${world.terrain.cols}x${world.terrain.rows}@${world.terrain.cellSize}m ` +
      `range=${terrainResult.report.minHeight.toFixed(1)}..${terrainResult.report.maxHeight.toFixed(1)}m ` +
      `originElevation=${terrainResult.report.originElevation.toFixed(2)}m nodataFilled=${terrainResult.report.nodataCount}\n` +
      `innerTerrain=${innerTerrainResult.inner.cols}x${innerTerrainResult.inner.rows}@${innerTerrainResult.inner.cellSize}m ` +
      `range=${innerTerrainResult.report.minHeight.toFixed(2)}..${innerTerrainResult.report.maxHeight.toFixed(2)}m ` +
      `coverage=${innerTerrainResult.report.coveragePercent.toFixed(2)}% nodata=${innerTerrainResult.report.nodataSamples} ` +
      `medianBias=${innerTerrainResult.report.medianSourceBiasMeters.toFixed(3)}m boundarySourceMax=${innerTerrainResult.report.boundaryMaxAbsoluteDifferenceMeters.toFixed(2)}m`,
  );
  console.log(
    `skipped: parts=${report.skippedBuildingParts} members=${report.skippedRelationMembers} ` +
      `landmarkDupes=${report.skippedLandmarkDuplicates} ringSegments=${report.droppedRingSegments} ` +
      `holes=${report.droppedHoles} unclassifiedAreas=${report.unclassifiedAreas} unclassifiedPoints=${report.unclassifiedPoints}\n` +
      `building parts: matched=${report.matchedBuildingParts} emitted=${report.emittedBuildingParts} informed=${report.partInformedBuildings}`,
  );
  const circulation = countCirculationFeatures(world);
  const structuredCirculation = world.circulation;
  console.log(
    `circulation-schema: assemblies=${structuredCirculation?.assemblies.length ?? 0} ` +
      `constructible=${structuredCirculation?.assemblies.filter((assembly) => assembly.status === "constructible").length ?? 0} ` +
      `semanticHash=${structuredCirculation ? semanticCirculationHash(structuredCirculation).slice(0, 16) : "absent"}`,
  );
  console.log(
    `circulation: lines=${circulation.linesWithMetadata} steps=${circulation.steps} stepCounts=${circulation.stepsWithStepCount} ` +
      `bridges=${circulation.bridges} tunnels=${circulation.tunnels} layers=${circulation.layered} retainingWalls=${circulation.retainingWalls} ` +
      `surfaces=${circulation.surfaced} pathSurfaces=${circulation.surfacedPaths} explicitWidths=${circulation.explicitWidths} ` +
      `corridors=${circulation.corridors} buildingPassages=${circulation.buildingPassages} covered=${circulation.covered}`,
  );
  console.log(
    `entrances: elements=${report.entrances.elementCount} positioned=${report.entrances.positionedCount} ` +
      `metadata=${report.entrances.observationsWithMetadata}/${report.entrances.positionedCount} fields=${report.entrances.metadataFieldCount} ` +
      `joined=${report.entrances.joinedCount} unambiguous=${report.entrances.unambiguousJoinedCount} ` +
      `ambiguous=${report.entrances.ambiguousJoinedCount} unmatched=${report.entrances.unmatchedCount} ` +
      `joinRate=${(report.entrances.joinRate * 100).toFixed(1)}%`,
  );
  console.log(
    `facade evidence: packs=${report.facadeEntranceEvidence.packCount} active=${report.facadeEntranceEvidence.activePackCount} ` +
      `fixture=${report.facadeEntranceEvidence.fixturePackCount} records=${report.facadeEntranceEvidence.recordCount} ` +
      `validated=${report.facadeEntranceEvidence.validatedRecordCount} compiled=${report.facadeEntranceEvidence.compiledRecordCount} ` +
      `compiledFields=${report.facadeEntranceEvidence.compiledFieldCount} skippedFixture=${report.facadeEntranceEvidence.skippedFixtureRecordCount} ` +
      `skippedLow=${report.facadeEntranceEvidence.skippedLowConfidenceRecordCount}`,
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
