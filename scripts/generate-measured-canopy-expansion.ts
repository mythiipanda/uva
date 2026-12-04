import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { WorldSnapshot } from "../src/types/world";
import { sha256Hex } from "./lib/lidar-cache";
import { parseLidarObjectMeasurementArtifact } from "./lib/lidar-object-artifact";
import {
  buildMeasuredCanopyExpansionArtifact,
  CANOPY_EVIDENCE_SIZE_BUDGET_BYTES,
  renderMeasuredCanopyExpansionReport,
} from "./lib/measured-canopy-expansion";

interface CliOptions {
  artifactPath: string;
  worldPath: string;
  outPath: string;
  reportPath: string;
}

function usage(): string {
  return [
    "Usage: tsx scripts/generate-measured-canopy-expansion.ts [options]",
    "  --artifact=<path>   Offline lidar-object-measurements.v1.json input",
    "  --world=<path>      Current world.json used for joins and masks (default public/data/world.json)",
    "  --out=<path>        Derived evidence JSON (default data/evidence/tree-canopy-measurements.v1.json)",
    "  --report=<path>     Validation report Markdown (default data/reports/measured-canopy-expansion-v1.md)",
  ].join("\n");
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    artifactPath: path.join(process.cwd(), ".artifacts", "lidar-object-measurements.v1.json"),
    worldPath: path.join(process.cwd(), "public", "data", "world.json"),
    outPath: path.join(process.cwd(), "data", "evidence", "tree-canopy-measurements.v1.json"),
    reportPath: path.join(process.cwd(), "data", "reports", "measured-canopy-expansion-v1.md"),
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
  if (world.schemaVersion !== 2) throw new Error(`world input schemaVersion must be 2, got ${String(world.schemaVersion)}`);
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
  const artifactBytes = await readFile(options.artifactPath);
  const worldBytes = await readFile(options.worldPath);
  const world = parseWorld(worldBytes.toString("utf8"));
  const { artifact } = buildMeasuredCanopyExpansionArtifact(parseLidarObjectMeasurementArtifact(JSON.parse(artifactBytes.toString("utf8"))), world, {
    sourceArtifactSha256: sha256Hex(artifactBytes),
    worldSha256: sha256Hex(worldBytes),
  });
  if (artifact.validation.status === "fail") {
    throw new Error(`canopy expansion validation failed: ${artifact.validation.checks.filter((check) => check.status === "fail").map((check) => check.id).join(", ")}`);
  }

  const evidenceJson = `${JSON.stringify(artifact, null, 2)}\n`;
  const evidenceBytes = Buffer.byteLength(evidenceJson, "utf8");
  if (evidenceBytes > CANOPY_EVIDENCE_SIZE_BUDGET_BYTES) {
    throw new Error(`canopy expansion evidence is ${evidenceBytes} bytes, over budget ${CANOPY_EVIDENCE_SIZE_BUDGET_BYTES}`);
  }
  const evidenceSha256 = sha256Hex(Buffer.from(evidenceJson, "utf8"));
  const report = renderMeasuredCanopyExpansionReport(artifact, {
    artifactBytes: evidenceBytes,
    artifactSha256: evidenceSha256,
  });

  await atomicWrite(options.outPath, evidenceJson);
  await atomicWrite(options.reportPath, report);

  const summary = artifact.summary;
  console.log(
    `wrote ${options.outPath}: raw=${summary.inputCandidateCount} high=${summary.highConfidenceCandidateCount} ` +
      `matchedHigh=${summary.matchedHighConfidenceCandidateCount} unmatchedHigh=${summary.unmatchedHighConfidenceCandidateCount} ` +
      `acceptedMatched=${summary.acceptedOsmMatchedCount} acceptedUnmatched=${summary.acceptedUnmatchedInsertionCount} ` +
      `rejectedUnmatched=${summary.rejectedUnmatchedHighConfidenceCount} bytes=${evidenceBytes} sha256=${evidenceSha256}`,
  );
  console.log(`wrote ${options.reportPath}`);
  for (const warning of artifact.validation.warnings) console.warn(`warning: ${warning}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
