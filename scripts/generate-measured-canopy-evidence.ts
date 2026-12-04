import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { WorldSnapshot } from "../src/types/world";
import { sha256Hex } from "./lib/lidar-cache";
import { parseLidarObjectMeasurementArtifact } from "./lib/lidar-object-artifact";
import { renderMeasuredCanopyEvidenceModule, selectMeasuredCanopyEvidence } from "./lib/measured-canopy-evidence";

interface CliOptions {
  artifactPath: string;
  worldPath: string;
  outPath: string;
}

function usage(): string {
  return [
    "Usage: tsx scripts/generate-measured-canopy-evidence.ts [options]",
    "  --artifact=<path>   Offline lidar-object-measurements.v1.json input",
    "  --world=<path>      Input world.json used to validate OSM tree IDs (default public/data/world.json)",
    "  --out=<path>        Generated TypeScript module (default src/game/world/measured-canopy-evidence.ts)",
  ].join("\n");
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    artifactPath: path.join(process.cwd(), ".artifacts", "lidar-object-measurements.v1.json"),
    worldPath: path.join(process.cwd(), "public", "data", "world.json"),
    outPath: path.join(process.cwd(), "src", "game", "world", "measured-canopy-evidence.ts"),
  };
  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") {
      console.log(usage());
      process.exit(0);
    } else if (arg.startsWith("--artifact=")) {
      options.artifactPath = path.resolve(arg.slice("--artifact=".length));
    } else if (arg.startsWith("--world=")) {
      options.worldPath = path.resolve(arg.slice("--world=".length));
    } else if (arg.startsWith("--out=")) {
      options.outPath = path.resolve(arg.slice("--out=".length));
    } else {
      throw new Error(`unknown argument: ${arg}\n${usage()}`);
    }
  }
  return options;
}

function parseWorld(raw: string): WorldSnapshot {
  const world = JSON.parse(raw) as WorldSnapshot;
  if (!Array.isArray(world.points)) throw new Error("world input is missing points");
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

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const artifactBytes = await readFile(options.artifactPath);
  const artifact = parseLidarObjectMeasurementArtifact(JSON.parse(artifactBytes.toString("utf8")));
  const world = parseWorld(await readFile(options.worldPath, "utf8"));
  const treeIds = new Set(world.points.filter((point) => point.kind === "tree").map((point) => point.id));
  const selection = selectMeasuredCanopyEvidence(artifact, treeIds);
  const inputWorldSha256 = typeof artifact.inputWorld?.sha256 === "string" ? artifact.inputWorld.sha256 : "unknown";
  const moduleSource = renderMeasuredCanopyEvidenceModule(selection, {
    sourceArtifactSha256: sha256Hex(artifactBytes),
    artifactInputWorldSha256: inputWorldSha256,
    integrationRule: "high-confidence one-to-one OSM tree matches only; unmatched canopy candidates excluded",
  });
  await atomicWrite(options.outPath, moduleSource);
  console.log(
    `wrote ${options.outPath}: integrated=${selection.entries.length} high=${selection.highConfidenceCount} ` +
      `matchedHigh=${selection.matchedHighConfidenceCount} missingWorldTree=${selection.missingWorldTreeCount} ` +
      `artifactSha256=${sha256Hex(artifactBytes)}`,
  );
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
