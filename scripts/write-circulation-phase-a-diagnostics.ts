import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { compilePinnedCirculation, compilePinnedCirculationV2 } from "./lib/circulation-construction";
import { CIRCULATION_PHASE_A_PAYLOAD_BUDGET_BYTES, semanticCirculationHash } from "./lib/circulation-schema";
import { encodeWorldPack } from "./lib/world-pack";
import { emptyWorldSnapshot } from "./lib/world-schema";
import { inventoryCirculationVerticalNetwork } from "../src/game/world/circulation-vertical-network";
import type { WorldSnapshot } from "../src/types/world";

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object") {
    const input = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(input).sort().map((key) => [key, canonicalize(input[key])]));
  }
  return value;
}

function sha256Json(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(canonicalize(value))).digest("hex");
}

async function main(): Promise<void> {
  const root = process.cwd();
  const [circulationV1, circulationV2, worldBytes] = await Promise.all([
    compilePinnedCirculation(root),
    compilePinnedCirculationV2(root),
    readFile(path.join(root, "public", "data", "world.json"), "utf8"),
  ]);
  const world = JSON.parse(worldBytes) as WorldSnapshot;
  const verticalInventory = inventoryCirculationVerticalNetwork(world);

  const circulationPackSize = (circulation: WorldSnapshot["circulation"]): number => {
    const base = emptyWorldSnapshot();
    const withCirculation = emptyWorldSnapshot();
    withCirculation.circulation = circulation;
    return encodeWorldPack(withCirculation).byteLength - encodeWorldPack(base).byteLength;
  };
  const legacyCirculationBytes = circulationPackSize(circulationV1);
  const phaseACirculationBytes = circulationPackSize(circulationV2);
  const rejectionCounts: Record<string, number> = {};
  for (const corridor of circulationV2.rejectedCorridors) {
    for (const reason of corridor.reasons) rejectionCounts[reason] = (rejectionCounts[reason] ?? 0) + 1;
  }

  const diagnostics = {
    artifactId: "circulation-phase-a-diagnostics-v1",
    deterministic: true,
    inputs: {
      evidencePackId: circulationV2.evidencePackId,
      evidencePackSha256: circulationV2.evidencePackSha256,
      validationReportSha256: circulationV2.validationReportSha256,
    },
    circulation: {
      schemaVersion: circulationV2.schemaVersion,
      generatorVersion: circulationV2.generatorVersion,
      semanticHash: semanticCirculationHash(circulationV2),
      assemblyCount: circulationV2.assemblies.length,
      sourceWayCount: new Set(circulationV2.assemblies.map((assembly) => assembly.roadLineId)).size,
      stationCount: circulationV2.assemblies.reduce((sum, assembly) => sum + assembly.stations.length, 0),
      crossingCount: circulationV2.assemblies.reduce((sum, assembly) => sum + assembly.crossings.length, 0),
      admittedAssemblies: circulationV2.assemblies.map((assembly) => ({
        id: assembly.id,
        roadLineId: assembly.roadLineId,
        chainageStartMeters: assembly.chainageStartMeters,
        chainageEndMeters: assembly.chainageEndMeters,
        evidenceStatus: assembly.admission?.evidenceStatus,
        selectionRule: assembly.admission?.selectionRule,
        sampleKeys: assembly.admission?.sampleKeys,
        stationCount: assembly.stations.length,
        crossingLineIds: assembly.crossings.map((crossing) => crossing.lineId),
        insufficientReasons: assembly.insufficientReasons,
      })),
      rejectedCorridorCount: circulationV2.rejectedCorridors.length,
      exactCorridorRejectionCount: circulationV2.rejectedCorridors.filter((corridor) => corridor.scope === "corridor").length,
      rejectionCounts,
      rejectedCorridors: circulationV2.rejectedCorridors.map((corridor) => ({
        id: corridor.id,
        scope: corridor.scope,
        roadLineId: corridor.roadLineId,
        chainageStartMeters: corridor.chainageStartMeters,
        chainageEndMeters: corridor.chainageEndMeters,
        reasons: corridor.reasons,
        sampleKeys: corridor.sampleKeys,
        detail: corridor.detail,
      })),
    },
    verticalNetwork: {
      candidateCap: verticalInventory.candidateCap,
      inventoriedCount: verticalInventory.records.length,
      candidateLineIds: verticalInventory.candidateLineIds,
      ownerCounts: verticalInventory.ownerCounts,
      classificationCounts: verticalInventory.classificationCounts,
      duplicateOwnership: verticalInventory.duplicateOwnership,
      representativeRecords: verticalInventory.records,
      inventorySha256: sha256Json(verticalInventory.records),
    },
    payloadBudget: {
      phaseABudgetBytes: CIRCULATION_PHASE_A_PAYLOAD_BUDGET_BYTES,
      legacyCirculationBytes,
      phaseACirculationBytes,
      growthRelativeToLegacyBytes: phaseACirculationBytes - legacyCirculationBytes,
      withinBudget: phaseACirculationBytes <= CIRCULATION_PHASE_A_PAYLOAD_BUDGET_BYTES,
    },
  };
  const outputPath = path.join(root, ".artifacts", "orchestrate", "uva", "circulation-phase-a-diagnostics-v1.json");
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(canonicalize(diagnostics), null, 2)}\n`, "utf8");
  console.log(outputPath);
}

void main();
