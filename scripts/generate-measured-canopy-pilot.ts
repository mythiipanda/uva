import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { WorldSnapshot } from "../src/types/world";
import { sha256Hex } from "./lib/lidar-cache";
import type { TreeCanopyMeasurementsArtifact } from "./lib/measured-canopy-expansion";
import { renderMeasuredCanopyPilotModule, renderMeasuredCanopyPilotReport, selectMeasuredCanopyPilot } from "./lib/measured-canopy-pilot";

interface CliOptions {
  evidencePath: string;
  worldPath: string;
  outPath: string;
  reportPath: string;
}

function usage(): string {
  return [
    "Usage: tsx scripts/generate-measured-canopy-pilot.ts [options]",
    "  --evidence=<path>   Derived tree-canopy-measurements.v1.json input (default data/evidence/tree-canopy-measurements.v1.json)",
    "  --world=<path>      Current world.json used for pilot masks (default public/data/world.json)",
    "  --out=<path>        Generated TypeScript runtime module (default src/game/world/measured-canopy-pilot.ts)",
    "  --report=<path>     Pilot review report Markdown (default data/reports/measured-canopy-pilot-v1.md)",
  ].join("\n");
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    evidencePath: path.join(process.cwd(), "data", "evidence", "tree-canopy-measurements.v1.json"),
    worldPath: path.join(process.cwd(), "public", "data", "world.json"),
    outPath: path.join(process.cwd(), "src", "game", "world", "measured-canopy-pilot.ts"),
    reportPath: path.join(process.cwd(), "data", "reports", "measured-canopy-pilot-v1.md"),
  };
  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") {
      console.log(usage());
      process.exit(0);
    } else if (arg.startsWith("--evidence=")) {
      options.evidencePath = path.resolve(arg.slice("--evidence=".length));
    } else if (arg.startsWith("--world=")) {
      options.worldPath = path.resolve(arg.slice("--world=".length));
    } else if (arg.startsWith("--out=")) {
      options.outPath = path.resolve(arg.slice("--out=".length));
    } else if (arg.startsWith("--report=")) {
      options.reportPath = path.resolve(arg.slice("--report=".length));
    } else {
      throw new Error(`unknown argument: ${arg}\n${usage()}`);
    }
  }
  return options;
}

function parseWorld(raw: string): WorldSnapshot {
  const world = JSON.parse(raw) as WorldSnapshot;
  if (world.schemaVersion !== 2 && world.schemaVersion !== 3) throw new Error(`world input schemaVersion must be 2 or 3, got ${String(world.schemaVersion)}`);
  if (!Array.isArray(world.buildings) || !Array.isArray(world.lines) || !Array.isArray(world.areas) || !Array.isArray(world.points)) {
    throw new Error("world input is missing buildings, lines, areas, or points");
  }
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
  const evidenceBytes = await readFile(options.evidencePath);
  const worldBytes = await readFile(options.worldPath);
  const artifact = JSON.parse(evidenceBytes.toString("utf8")) as TreeCanopyMeasurementsArtifact;
  const world = parseWorld(worldBytes.toString("utf8"));
  const selection = selectMeasuredCanopyPilot(artifact, world);
  const canonicalWorldBytes = Buffer.from(worldBytes.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
  const provenance = {
    evidenceArtifactSha256: sha256Hex(evidenceBytes),
    worldSha256: sha256Hex(canonicalWorldBytes),
    validationStatus: artifact.validation.status,
  };
  await atomicWrite(options.outPath, renderMeasuredCanopyPilotModule(selection, provenance));
  await atomicWrite(options.reportPath, renderMeasuredCanopyPilotReport(selection, artifact, provenance));
  console.log(
    `wrote ${options.outPath}: selected=${selection.entries.length} inArea=${selection.inAreaCandidateCount} ` +
      `rejected=${selection.rejections.length} evidenceSha256=${provenance.evidenceArtifactSha256}`,
  );
  console.log(`wrote ${options.reportPath}`);
  console.log(`selected ${selection.entries.map((entry) => entry.candidateId).join(", ")}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
