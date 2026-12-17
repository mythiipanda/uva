import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { WorldSnapshot } from "../src/types/world";
import { sha256Hex } from "./lib/lidar-cache";
import {
  parseLidarBuildingMeasurementArtifact,
  renderMeasuredBuildingEvidenceModule,
  selectMeasuredBuildingEvidence,
} from "./lib/measured-building-evidence";

interface CliOptions {
  artifactPath: string;
  worldPath: string;
  outPath: string;
  reportPath: string;
}

function usage(): string {
  return [
    "Usage: tsx scripts/generate-measured-building-evidence.ts [options]",
    "  --artifact=<path>   Offline lidar-object-measurements.v1.json input",
    "  --world=<path>      Input world.json used to resolve cohort IDs and footprints (default public/data/world.json)",
    "  --out=<path>        Generated TypeScript module (default src/game/world/measured-building-evidence.ts)",
    "  --report=<path>     Diagnostic JSON report (default .artifacts/measured-building-evidence-report.json)",
  ].join("\n");
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    artifactPath: path.join(process.cwd(), ".artifacts", "lidar-object-measurements.v1.json"),
    worldPath: path.join(process.cwd(), "public", "data", "world.json"),
    outPath: path.join(process.cwd(), "src", "game", "world", "measured-building-evidence.ts"),
    reportPath: path.join(process.cwd(), ".artifacts", "measured-building-evidence-report.json"),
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
  const artifact = parseLidarBuildingMeasurementArtifact(JSON.parse(artifactBytes.toString("utf8")));
  const worldBytes = await readFile(options.worldPath);
  const world = JSON.parse(worldBytes.toString("utf8")) as WorldSnapshot;
  const selection = selectMeasuredBuildingEvidence(artifact, world);
  const inputWorldSha256 = sha256Hex(worldBytes);
  const artifactInputWorldSha256 = typeof artifact.inputWorld?.sha256 === "string" ? artifact.inputWorld.sha256 : "unknown";
  const provenance = {
    sourceArtifactSha256: sha256Hex(artifactBytes),
    artifactInputWorldSha256,
    selectionInputWorldSha256: inputWorldSha256,
    inputWorldHashMatchesArtifact: inputWorldSha256 === artifactInputWorldSha256,
    integrationRule:
      "bounded Engineering academic/service cohort plus explicit Rouss/Cobb/Shumway Commerce measured-height IDs, Bice House Brandon measured-height ID, Kent/Dabney/Hancock McCormick Georgian dormitory measured-height IDs, the explicit R5 eleven-building measured scalar cohort, and a bounded central-campus expansion covering Central Grounds/South Lawn academic-service fabric, Monroe Hill portal-slope academic-service fabric, and Corner ordinary fabric; use-measured confidence-100 records only; Robertson and terrace/roofplate-ambiguous Brandon complex massing excluded; courtyard/hole and merged-footprint records rejected; compactness, sample, flat-roofplate, duplicate-footprint, and landmark gates",
  };
  await atomicWrite(options.outPath, renderMeasuredBuildingEvidenceModule(selection, provenance));
  const report = {
    ...provenance,
    generatedModule: path.relative(process.cwd(), options.outPath),
    artifact: path.relative(process.cwd(), options.artifactPath),
    inputWorld: path.relative(process.cwd(), options.worldPath),
    inputWorldSha256,
    cohortIds: selection.entries.map((entry) => entry.buildingId),
    measuredInputCount: selection.measuredInputCount,
    useMeasuredInputCount: selection.useMeasuredInputCount,
    boundedCandidateCount: selection.boundedCandidateCount,
    integratedBuildingCount: selection.entries.length,
    rejectionSummary: selection.rejectionSummary,
    errorMetrics: selection.errorMetrics,
    centralExpansion: selection.centralExpansion,
  };
  await atomicWrite(options.reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    `wrote ${options.outPath}: integrated=${selection.entries.length}/${selection.boundedCandidateCount} bounded ` +
      `useMeasured=${selection.useMeasuredInputCount}/${selection.measuredInputCount} ` +
      `medianError=${selection.errorMetrics.beforeMedianAbsMeters}->${selection.errorMetrics.afterMedianAbsMeters}m ` +
      `p90Error=${selection.errorMetrics.beforeP90AbsMeters}->${selection.errorMetrics.afterP90AbsMeters}m`,
  );
  console.log(`wrote ${options.reportPath}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
