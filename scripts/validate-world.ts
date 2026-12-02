import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { decodeWorldPack } from "../src/game/world/pack";
import { sampleTerrainHeight } from "./lib/elevation";
import { REQUIRED_LANDMARK_IDS } from "./lib/landmarks";
import { validateWorldSnapshot } from "./lib/world-schema";

async function main(): Promise<void> {
  const file = path.join(process.cwd(), "public", "data", "world.bin");
  const world = decodeWorldPack(await readFile(file));
  const errors = validateWorldSnapshot(world, {
    requiredLandmarks: REQUIRED_LANDMARK_IDS,
    minBuildings: 1500,
    minTrees: 1000,
  });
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
    terrainSummary =
      `terrain=${terrain.cols}x${terrain.rows}@${terrain.cellSize}m ` +
      `range=${min.toFixed(1)}..${max.toFixed(1)}m mean=${(sum / terrain.heights.length).toFixed(1)}m ` +
      `origin=${sampleTerrainHeight(terrain, 0, 0).toFixed(1)}m ${spots}`;
  }
  console.log(
    `world valid: source=${world.source} bytes=${size} ` +
      `buildings=${world.buildings.length} lines=${world.lines.length} areas=${world.areas.length} ` +
      `points=${world.points.length} trees=${world.stats.treeCount} landmarks=${world.landmarks.length}/${REQUIRED_LANDMARK_IDS.length}\n` +
      terrainSummary,
  );
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
