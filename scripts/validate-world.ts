import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { decodeWorldPack } from "../src/game/world/pack";
import { sampleTerrainHeight } from "./lib/elevation";
import { REQUIRED_LANDMARK_IDS } from "./lib/landmarks";
import { countCirculationFeatures, validateWorldSnapshot } from "./lib/world-schema";
import { semanticCirculationHash } from "./lib/circulation-schema";
import { loadPinnedCirculationEvidence } from "./lib/circulation-construction";
import { loadSourceRegistry, validateWorldSourceRegistryLinkage } from "./lib/source-registry";
import { validateWorldArtifactConsistency } from "./lib/world-artifacts";

async function main(): Promise<void> {
  const file = path.join(process.cwd(), "public", "data", "world.bin");
  const diagnosticFile = path.join(process.cwd(), "public", "data", "world.json");
  const world = decodeWorldPack(await readFile(file));
  const errors = validateWorldSnapshot(world, {
    requiredLandmarks: REQUIRED_LANDMARK_IDS,
    minBuildings: 1500,
    minTrees: 1000,
    requireMeasuredInnerTerrain: true,
    requireProductionD24Terrain: true,
    requireCirculationSemantics: true,
    requireCirculationSchema: true,
  });
  try {
    const pinnedCirculation = await loadPinnedCirculationEvidence();
    if (world.circulation?.evidencePackSha256 !== pinnedCirculation.evidencePackSha256) {
      errors.push("world circulation evidence pack hash does not match the pinned evidence artifact bytes");
    }
    if (world.circulation?.validationReportSha256 !== pinnedCirculation.validationReportSha256) {
      errors.push("world circulation validation report hash does not match the pinned validation artifact bytes");
    }
  } catch (error) {
    errors.push(`pinned circulation evidence failed byte-level validation: ${error instanceof Error ? error.message : String(error)}`);
  }
  errors.push(...validateWorldArtifactConsistency(JSON.parse(await readFile(diagnosticFile, "utf8")), world));
  errors.push(...validateWorldSourceRegistryLinkage(world, await loadSourceRegistry()));
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
    return;
  }
  const { size } = await stat(file);
  let terrainSummary = "terrain=absent";
  if (world.terrain) {
    const terrain = world.terrain;
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    for (const height of terrain.heights) {
      min = Math.min(min, height);
      max = Math.max(max, height);
      sum += height;
    }
    const spots = ["rotunda", "old-cabell-hall", "scott-stadium"]
      .map((id) => {
        const landmark = world.landmarks.find((candidate) => candidate.id === id);
        if (!landmark) return undefined;
        return `${id}=${sampleTerrainHeight(terrain, landmark.position[0], landmark.position[1]).toFixed(1)}m`;
      })
      .filter((value): value is string => value !== undefined)
      .join(" ");
    const validation = terrain.provenance?.validation;
    const alignment = terrain.provenance?.verticalAlignment;
    const innerSummary = terrain.inner
      ? ` inner=${terrain.inner.cols}x${terrain.inner.rows}@${terrain.inner.cellSize}m blend=${terrain.inner.blendMeters}m` +
        ` coverage=${validation?.innerCoveragePercent?.toFixed(2) ?? "?"}%` +
        ` nodata=${validation?.innerNodataSamples ?? "?"}` +
        ` innerHash=${validation?.innerHeightSha256?.slice(0, 12) ?? "?"}` +
        ` outerHash=${validation?.outerHeightSha256?.slice(0, 12) ?? "?"}` +
        ` medianBias=${alignment?.medianSourceBiasMeters?.toFixed(3) ?? "?"}m` +
        ` innerOrigin=${alignment?.innerOriginElevationMeters?.toFixed(2) ?? "?"}m`
      : "";
    terrainSummary =
      `terrain=${terrain.cols}x${terrain.rows}@${terrain.cellSize}m ` +
      `range=${min.toFixed(1)}..${max.toFixed(1)}m mean=${(sum / terrain.heights.length).toFixed(1)}m ` +
      `origin=${sampleTerrainHeight(terrain, 0, 0).toFixed(1)}m${innerSummary} ${spots}`;
  }
  const circulation = countCirculationFeatures(world);
  const circulationSummary =
    `circulation: lines=${circulation.linesWithMetadata} steps=${circulation.steps} stepCounts=${circulation.stepsWithStepCount} ` +
    `bridges=${circulation.bridges} tunnels=${circulation.tunnels} layers=${circulation.layered} retainingWalls=${circulation.retainingWalls} ` +
    `surfaces=${circulation.surfaced} pathSurfaces=${circulation.surfacedPaths} explicitWidths=${circulation.explicitWidths} ` +
    `corridors=${circulation.corridors} buildingPassages=${circulation.buildingPassages} covered=${circulation.covered}`;
  const structuredCirculation = world.circulation;
  const assembly = structuredCirculation?.assemblies[0];
  const circulationSchemaSummary = structuredCirculation && assembly
    ? `circulation-schema: schema=${structuredCirculation.schemaVersion} assemblies=${structuredCirculation.assemblies.length} ` +
      `assembly=${assembly.id} stations=${assembly.stations.length} crossings=${assembly.crossings.length} ` +
      `intersectionReturns=${assembly.intersectionReturns.length} semanticHash=${semanticCirculationHash(structuredCirculation).slice(0, 16)}`
    : "circulation-schema: absent";
  console.log(
    `world valid: source=${world.source} schema=${world.schemaVersion} bytes=${size} ` +
      `buildings=${world.buildings.length} lines=${world.lines.length} areas=${world.areas.length} ` +
      `points=${world.points.length} trees=${world.stats.treeCount} landmarks=${world.landmarks.length}/${REQUIRED_LANDMARK_IDS.length}\n` +
      `${terrainSummary}\n${circulationSummary}\n${circulationSchemaSummary}`,
  );
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
