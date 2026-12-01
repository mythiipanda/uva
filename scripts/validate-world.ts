import { readFile } from "node:fs/promises";
import path from "node:path";
import type { WorldSnapshot } from "../src/types/world";
import { validateWorldSnapshot } from "./lib/world-schema";

async function main(): Promise<void> {
  const file = path.join(process.cwd(), "public", "data", "world.json");
  const world = JSON.parse(await readFile(file, "utf8")) as WorldSnapshot;
  const errors = validateWorldSnapshot(world);
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
    return;
  }
  console.log(`world valid: source=${world.source} buildings=${world.buildings.length} landmarks=${world.landmarks.length}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
