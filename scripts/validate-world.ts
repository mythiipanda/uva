import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { WorldSnapshot } from "../src/types/world";
import { REQUIRED_LANDMARK_IDS } from "./lib/landmarks";
import { validateWorldSnapshot } from "./lib/world-schema";

async function main(): Promise<void> {
  const file = path.join(process.cwd(), "public", "data", "world.json");
  const world = JSON.parse(await readFile(file, "utf8")) as WorldSnapshot;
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
  console.log(
    `world valid: source=${world.source} bytes=${size} ` +
      `buildings=${world.buildings.length} lines=${world.lines.length} areas=${world.areas.length} ` +
      `points=${world.points.length} trees=${world.stats.treeCount} landmarks=${world.landmarks.length}/${REQUIRED_LANDMARK_IDS.length}`,
  );
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
