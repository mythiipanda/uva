import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createFrontageIndex, type BuildingFrontageEvidence, type FrontageCuratedBuildingEvidenceInput } from "../src/game/world/frontage";
import { ensureCCW, simplifyRing } from "../src/game/world/geo";
import type { Vec2, WorldBuilding, WorldSnapshot } from "../src/types/world";
import { loadFacadeEntranceEvidencePacks, type FacadeEntranceBuildingRecord, type LoadedFacadeEntranceEvidencePack } from "./lib/facade-entrance-evidence";

export interface FrontageEvidenceReport {
  schemaVersion: 1;
  generatedAt: string;
  generatedFromWorldGeneratedAt: string;
  buildingCount: number;
  analyzedBuildingCount: number;
  edgeCount: number;
  selectedEdgeCount: number;
  curatedPrimaryJoinCount: number;
  curatedPrimaryJoinFailureCount: number;
  curatedPrimaryMismatchCount: number;
  entranceJoinFailureCount: number;
  ambiguousEntranceJoinCount: number;
  conflictCounts: Record<string, number>;
  buildings: BuildingFrontageEvidence[];
}

interface ActiveCuratedRecord {
  packId: string;
  artifactPath: string;
  record: FacadeEntranceBuildingRecord;
}

function approximateHalfWidth(ring: readonly Vec2[]): number {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const point of ring) {
    minX = Math.min(minX, point[0]);
    maxX = Math.max(maxX, point[0]);
    minZ = Math.min(minZ, point[1]);
    maxZ = Math.max(maxZ, point[1]);
  }
  return Math.min(maxX - minX, maxZ - minZ) / 2;
}

export function productionFrontageRing(outline: readonly Vec2[]): Vec2[] {
  const ring = ensureCCW(outline);
  const epsilon = Math.min(0.5, Math.max(0.15, approximateHalfWidth(ring) * 0.04));
  return simplifyRing(ring, epsilon);
}

function productionFrontageHoles(building: WorldBuilding, exterior: readonly Vec2[]): Vec2[][] {
  const epsilon = Math.min(0.5, Math.max(0.15, approximateHalfWidth(exterior) * 0.04));
  return (building.holes ?? [])
    .map((hole) => ensureCCW(simplifyRing(hole, epsilon)))
    .filter((hole) => hole.length >= 3);
}

export function activeCuratedRecords(artifacts: readonly LoadedFacadeEntranceEvidencePack[]): ActiveCuratedRecord[] {
  return artifacts
    .filter((artifact) => artifact.pack.status === "active")
    .flatMap((artifact) => artifact.pack.records.map((record) => ({ packId: artifact.pack.packId, artifactPath: artifact.artifactPath, record })));
}

export function curatedEvidenceInputs(records: readonly ActiveCuratedRecord[]): FrontageCuratedBuildingEvidenceInput[] {
  return records.map(({ packId, record }) => ({
    packId,
    recordId: record.recordId,
    buildingId: record.target.buildingId,
    confidence: record.confidence,
    primaryFacadeId: record.primaryFacade.facadeId,
    facades: record.facades.map((facade) => ({
      facadeId: facade.facadeId,
      role: facade.role,
      centerLocal: facade.centerLocal,
      entrances: facade.entrances.map((entrance) => ({ ...entrance })),
    })),
  }));
}

export function buildFrontageEvidenceReport(
  world: WorldSnapshot,
  records: readonly ActiveCuratedRecord[],
  generatedAt = new Date().toISOString(),
): FrontageEvidenceReport {
  const curatedEvidence = curatedEvidenceInputs(records);
  const frontage = createFrontageIndex(world, { curatedEvidence });
  const buildings: BuildingFrontageEvidence[] = [];
  const sortedBuildings = [...world.buildings].sort((a, b) => a.id.localeCompare(b.id));
  for (const building of sortedBuildings) {
    if (building.footprint.length < 3) continue;
    const ring = productionFrontageRing(building.footprint);
    if (ring.length < 3) continue;
    buildings.push(frontage.analyzeBuilding({
      buildingId: building.id,
      ring,
      holes: productionFrontageHoles(building, building.footprint),
      landmarkOrCustomOverlayPresent: building.kind === "landmark" || building.roof === "custom" || building.landmarkId !== undefined,
    }));
  }
  const byId = new Map(buildings.map((building) => [building.buildingId, building]));

  let edgeCount = 0;
  let selectedEdgeCount = 0;
  let curatedPrimaryJoinCount = 0;
  let curatedPrimaryJoinFailureCount = 0;
  let curatedPrimaryMismatchCount = 0;
  let entranceJoinFailureCount = 0;
  const conflictCounts = new Map<string, number>();
  const ambiguousEntrances = new Set<string>();

  for (const building of buildings) {
    edgeCount += building.edges.length;
    if (building.chosenEdgeIndex !== null) selectedEdgeCount += 1;
    if (building.chosenMatchesCuratedPrimary === false) curatedPrimaryMismatchCount += 1;
    const buildingConflictUnion = new Set(building.conflictFlags);
    for (const edge of building.edges) {
      for (const flag of edge.conflictFlags) buildingConflictUnion.add(flag);
      for (const entrance of edge.entrances) {
        if (entrance.ambiguousBuildingJoin === true) ambiguousEntrances.add(`${building.buildingId ?? "anonymous"}:${entrance.pointId}`);
      }
    }
    for (const flag of [...buildingConflictUnion].sort((a, b) => a.localeCompare(b))) {
      conflictCounts.set(flag, (conflictCounts.get(flag) ?? 0) + 1);
    }
  }

  const worldPointIds = new Set(world.points.map((point) => point.id));
  for (const { packId, record } of records) {
    const analyzed = byId.get(record.target.buildingId);
    const primaryJoined = analyzed?.edges.some((edge) => edge.curatedFacadeMatches.some((match) =>
      match.packId === packId && match.recordId === record.recordId && match.facadeId === record.primaryFacade.facadeId,
    )) === true;
    if (primaryJoined) curatedPrimaryJoinCount += 1;
    else curatedPrimaryJoinFailureCount += 1;

    for (const facade of record.facades) {
      for (const entrance of facade.entrances) {
        if (entrance.osmElementId === undefined) continue;
        const osmPointPresent = worldPointIds.has(entrance.osmElementId);
        const edgeJoined = analyzed?.edges.some((edge) => edge.entrances.some((candidate) => candidate.pointId === entrance.osmElementId)) === true;
        if (!osmPointPresent || !edgeJoined) entranceJoinFailureCount += 1;
      }
    }
  }

  return {
    schemaVersion: 1,
    generatedAt,
    generatedFromWorldGeneratedAt: world.generatedAt,
    buildingCount: world.buildings.length,
    analyzedBuildingCount: buildings.length,
    edgeCount,
    selectedEdgeCount,
    curatedPrimaryJoinCount,
    curatedPrimaryJoinFailureCount,
    curatedPrimaryMismatchCount,
    entranceJoinFailureCount,
    ambiguousEntranceJoinCount: ambiguousEntrances.size,
    conflictCounts: Object.fromEntries([...conflictCounts.entries()].sort((a, b) => a[0].localeCompare(b[0]))),
    buildings,
  };
}

function argumentValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  const inline = process.argv.slice(2).find((argument) => argument.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = process.argv.slice(2).indexOf(`--${name}`);
  return index >= 0 ? process.argv.slice(2)[index + 1] : undefined;
}

async function main(): Promise<void> {
  const worldPath = path.resolve(argumentValue("world") ?? "public/data/world.json");
  const outputPath = path.resolve(argumentValue("out") ?? ".artifacts/analysis/frontage-evidence-v1.json");
  const world = JSON.parse(await readFile(worldPath, "utf8")) as WorldSnapshot;
  const artifacts = await loadFacadeEntranceEvidencePacks();
  const report = buildFrontageEvidenceReport(world, activeCuratedRecords(artifacts));
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(report)}\n`, "utf8");
  console.log(JSON.stringify({
    output: path.relative(process.cwd(), outputPath).split(path.sep).join("/"),
    buildingCount: report.buildingCount,
    analyzedBuildingCount: report.analyzedBuildingCount,
    edgeCount: report.edgeCount,
    selectedEdgeCount: report.selectedEdgeCount,
    curatedPrimaryJoinCount: report.curatedPrimaryJoinCount,
    curatedPrimaryJoinFailureCount: report.curatedPrimaryJoinFailureCount,
    curatedPrimaryMismatchCount: report.curatedPrimaryMismatchCount,
    entranceJoinFailureCount: report.entranceJoinFailureCount,
    ambiguousEntranceJoinCount: report.ambiguousEntranceJoinCount,
  }));
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : null;
if (invokedPath === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
