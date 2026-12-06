import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { createFrontageIndex } from "../src/game/world/frontage";
import type { Vec2, WorldSnapshot } from "../src/types/world";
import { productionFrontageRing } from "./analyze-frontage-evidence";

interface SelectionRecord {
  buildingId: string;
  edgeIndex: number | null;
}

interface BenchmarkArtifact {
  schemaVersion: 1;
  generatedAt: string;
  label: string;
  methodology: {
    ringTransform: string;
    timedOperation: string;
    cacheIsolation: string;
    warmupScans: number;
    measuredScans: number;
  };
  world: {
    path: string;
    generatedAt: string;
    buildingCount: number;
    analyzableRingCount: number;
    ringVertexCount: number;
  };
  timingMs: {
    runs: number[];
    min: number;
    median: number;
    max: number;
  };
  selectedCount: number;
  selections: SelectionRecord[];
  comparison: {
    baselinePath: string | null;
    comparedCount: number;
    baselineSelectedCount: number | null;
    diffCount: number;
    differingBuildingIds: string[];
  };
}

function argumentValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  const inline = process.argv.slice(2).find((argument) => argument.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = process.argv.slice(2).indexOf(`--${name}`);
  return index >= 0 ? process.argv.slice(2)[index + 1] : undefined;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle]!;
  return (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function roundTiming(value: number): number {
  return Math.round(value * 100) / 100;
}

async function main(): Promise<void> {
  const worldPath = path.resolve(argumentValue("world") ?? "public/data/world.json");
  const outputPath = path.resolve(argumentValue("out") ?? ".artifacts/analysis/frontage-compatibility-performance.json");
  const baselinePathValue = argumentValue("baseline");
  const baselinePath = baselinePathValue === undefined ? null : path.resolve(baselinePathValue);
  const label = argumentValue("label") ?? "current";
  const measuredScans = Math.max(1, Number.parseInt(argumentValue("runs") ?? "7", 10));
  const warmupScans = Math.max(0, Number.parseInt(argumentValue("warmups") ?? "2", 10));

  const world = JSON.parse(await readFile(worldPath, "utf8")) as WorldSnapshot;
  const rings: Array<{ buildingId: string; ring: Vec2[] }> = [];
  for (const building of world.buildings) {
    if (building.footprint.length < 3) continue;
    const ring = productionFrontageRing(building.footprint);
    if (ring.length < 3) continue;
    rings.push({ buildingId: building.id, ring });
  }

  const scanOnce = (): { selections: SelectionRecord[]; elapsedMs: number } => {
    const frontage = createFrontageIndex(world);
    const started = performance.now();
    const selections = rings.map(({ buildingId, ring }) => ({
      buildingId,
      edgeIndex: frontage.chooseEdgeIndex(ring) ?? null,
    }));
    return { selections, elapsedMs: performance.now() - started };
  };

  for (let warmup = 0; warmup < warmupScans; warmup += 1) scanOnce();

  const runs: number[] = [];
  let selections: SelectionRecord[] = [];
  for (let run = 0; run < measuredScans; run += 1) {
    const result = scanOnce();
    selections = result.selections;
    runs.push(roundTiming(result.elapsedMs));
  }

  let baseline: BenchmarkArtifact | null = null;
  if (baselinePath !== null) {
    baseline = JSON.parse(await readFile(baselinePath, "utf8")) as BenchmarkArtifact;
  }
  const baselineSelections = new Map((baseline?.selections ?? []).map((selection) => [selection.buildingId, selection.edgeIndex]));
  const differingBuildingIds: string[] = [];
  let comparedCount = 0;
  if (baseline !== null) {
    for (const selection of selections) {
      if (!baselineSelections.has(selection.buildingId)) continue;
      comparedCount += 1;
      if (baselineSelections.get(selection.buildingId) !== selection.edgeIndex) differingBuildingIds.push(selection.buildingId);
    }
  }

  const artifact: BenchmarkArtifact = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    label,
    methodology: {
      ringTransform: "productionFrontageRing: ensureCCW(footprint), adaptive simplifyRing epsilon min(0.5,max(0.15,halfWidth*0.04)); identical to production building-wall input",
      timedOperation: "one chooseEdgeIndex call per analyzable production building ring; ring simplification and spatial-index construction are excluded",
      cacheIsolation: "each measured scan constructs a fresh frontage index before timing so identity-keyed per-ring join caches cannot warm across repeated scans",
      warmupScans,
      measuredScans,
    },
    world: {
      path: path.relative(process.cwd(), worldPath).split(path.sep).join("/"),
      generatedAt: world.generatedAt,
      buildingCount: world.buildings.length,
      analyzableRingCount: rings.length,
      ringVertexCount: rings.reduce((sum, candidate) => sum + candidate.ring.length, 0),
    },
    timingMs: {
      runs,
      min: roundTiming(Math.min(...runs)),
      median: roundTiming(median(runs)),
      max: roundTiming(Math.max(...runs)),
    },
    selectedCount: selections.filter((selection) => selection.edgeIndex !== null).length,
    selections,
    comparison: {
      baselinePath: baselinePath === null ? null : path.relative(process.cwd(), baselinePath).split(path.sep).join("/"),
      comparedCount,
      baselineSelectedCount: baseline?.selectedCount ?? null,
      diffCount: differingBuildingIds.length,
      differingBuildingIds: differingBuildingIds.slice(0, 100),
    },
  };

  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(artifact)}\n`, "utf8");
  console.log(JSON.stringify({
    output: path.relative(process.cwd(), outputPath).split(path.sep).join("/"),
    analyzableRingCount: artifact.world.analyzableRingCount,
    selectedCount: artifact.selectedCount,
    comparedCount: artifact.comparison.comparedCount,
    diffCount: artifact.comparison.diffCount,
    timingMs: artifact.timingMs,
  }));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
