import type { Vec2, WorldLine, WorldSnapshot } from "../../src/types/world";
import { closestPointOnSegment, polygonDistance } from "../../src/game/world/geo";
import { axisCoords, lawnAxis } from "../../src/game/world/lawn";
import {
  CANOPY_EVIDENCE_ARTIFACT_ID,
  HARDSCAPE_AREA_KINDS,
  type TreeCanopyMeasurementRecord,
  type TreeCanopyMeasurementsArtifact,
} from "./measured-canopy-expansion";

export const MEASURED_CANOPY_PILOT_GENERATOR = "uva-measured-canopy-pilot/1.1.0";
export const MEASURED_CANOPY_PILOT_QUERY_PARAM = "measuredCanopyPilot";
export const MEASURED_CANOPY_PILOT_MIN_SELECTED = 10;
export const MEASURED_CANOPY_PILOT_MAX_SELECTED = 25;
export const MEASURED_CANOPY_VISIBLE_TRIANGLES_PER_TREE = 154;
export const MEASURED_CANOPY_LOADED_TRIANGLES_PER_TREE = 166;
export const MEASURED_CANOPY_MESH_OBJECTS_PER_NEW_CELL = 9;
export const MEASURED_CANOPY_TREE_CELL_SIZE_METERS = 512;

export const MEASURED_CANOPY_PILOT_AREAS = [
  {
    id: "central-grounds-southeast-fringe",
    name: "Central Grounds southeast fringe / The Corner edge",
    minX: 330,
    minZ: 220,
    maxX: 420,
    maxZ: 290,
  },
  {
    id: "northeast-woodland-edge",
    name: "Northeast woodland edge",
    minX: -100,
    minZ: -910,
    maxX: 230,
    maxZ: -740,
  },
  {
    id: "east-residential-green-edge",
    name: "East residential green edge",
    minX: 730,
    minZ: 450,
    maxX: 910,
    maxZ: 600,
  },
  {
    id: "fifeville-carter-harrison-corridor",
    name: "Fifeville Park / Carter-Harrison green corridor",
    minX: 130,
    minZ: 675,
    maxX: 370,
    maxZ: 860,
  },
] as const;

export type MeasuredCanopyPilotArea = (typeof MEASURED_CANOPY_PILOT_AREAS)[number];
export type MeasuredCanopyPilotAreaId = MeasuredCanopyPilotArea["id"];

export const MEASURED_CANOPY_PILOT_COST_HARNESS = [
  { areaId: "central-grounds-southeast-fringe", x: 380, z: 255, visibleObjects: 3, visibleMeshObjects: 3, visibleTriangles: 2690 },
  { areaId: "northeast-woodland-edge", x: 80, z: -825, visibleObjects: 8, visibleMeshObjects: 8, visibleTriangles: 1410 },
  { areaId: "east-residential-green-edge", x: 820, z: 520, visibleObjects: 5, visibleMeshObjects: 5, visibleTriangles: 3612 },
  { areaId: "fifeville-carter-harrison-corridor", x: 245, z: 765, visibleObjects: 4, visibleMeshObjects: 4, visibleTriangles: 4890 },
] as const;

export const MEASURED_CANOPY_PILOT_GATES = {
  heightMeters: [8, 25],
  crownRadiusMeters: [2, 7],
  osmTreeDistanceMeters: 100,
  buildingEdgeDistanceMeters: 7.5,
  roadEdgeDistanceMeters: 5,
  pathEdgeDistanceMeters: 5,
  waterBarrierEdgeDistanceMeters: 5,
  hardscapeAreaEdgeDistanceMeters: 10,
  selectedCenterSpacingMeters: 15,
  selectedCrownRadiusSumFactor: 1.5,
} as const;

export interface MeasuredCanopyPilotAssessment {
  id: string;
  areaId: MeasuredCanopyPilotAreaId;
  position: readonly [number, number];
  heightMeters: number;
  crownRadiusMeters: number;
  confidence: number;
  extractionFlags: readonly string[];
  osmTreeDistanceMeters: number;
  buildingEdgeDistanceMeters: number;
  roadEdgeDistanceMeters: number;
  pathEdgeDistanceMeters: number;
  waterBarrierEdgeDistanceMeters: number;
  hardscapeAreaEdgeDistanceMeters: number;
  hardscapeAreaKind: string | null;
  inUpperLawnClearZone: boolean;
}

export type MeasuredCanopyPilotMaskAssessment = Omit<MeasuredCanopyPilotAssessment, "areaId">;

export interface MeasuredCanopyPilotEntry {
  treeId: string;
  candidateId: string;
  position: readonly [number, number];
  heightMeters: number;
  crownRadiusMeters: number;
  confidence: number;
}

export interface MeasuredCanopyPilotRejection {
  candidateId: string;
  reasons: readonly string[];
  assessment: MeasuredCanopyPilotAssessment;
}

export interface MeasuredCanopyPilotAreaSummary {
  area: MeasuredCanopyPilotArea;
  candidateCount: number;
  selectedCount: number;
  rejectedCount: number;
}

export interface MeasuredCanopyPilotCentralDiagnostic {
  candidateId: string;
  position: readonly [number, number];
  failures: readonly string[];
  osmTreeDistanceMeters: number;
  buildingEdgeDistanceMeters: number;
  pathEdgeDistanceMeters: number;
}

export interface MeasuredCanopyPilotCellSummary {
  pilotCellCount: number;
  preExistingOsmCellCount: number;
  newCellCount: number;
  loadedMeshObjectDelta: number;
}

export interface MeasuredCanopyPilotSelection {
  entries: MeasuredCanopyPilotEntry[];
  selectedAssessments: MeasuredCanopyPilotAssessment[];
  rejections: MeasuredCanopyPilotRejection[];
  areaSummaries: MeasuredCanopyPilotAreaSummary[];
  centralPriorityCandidates: MeasuredCanopyPilotCentralDiagnostic[];
  cellSummary: MeasuredCanopyPilotCellSummary;
  inAreaCandidateCount: number;
  centralPriorityCandidateCount: number;
}

function finiteNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${label} must be a finite number`);
  return value;
}

function artifactFrom(input: unknown): TreeCanopyMeasurementsArtifact {
  const artifact = input as TreeCanopyMeasurementsArtifact;
  if (artifact?.artifactVersion !== 1 || artifact.artifactId !== CANOPY_EVIDENCE_ARTIFACT_ID || !Array.isArray(artifact.measurements)) {
    throw new Error("input must be tree-canopy-measurements.v1 with a measurements array");
  }
  return artifact;
}

function pilotAreaForPosition(position: readonly [number, number]): MeasuredCanopyPilotArea | null {
  for (const area of MEASURED_CANOPY_PILOT_AREAS) {
    if (position[0] >= area.minX && position[0] <= area.maxX && position[1] >= area.minZ && position[1] <= area.maxZ) return area;
  }
  return null;
}

function lineCenterDistance(x: number, z: number, points: readonly Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]!;
    const b = points[i + 1]!;
    best = Math.min(best, closestPointOnSegment(x, z, a[0], a[1], b[0], b[1]).d2);
  }
  return Math.sqrt(best);
}

function nearestLineEdgeDistance(x: number, z: number, lines: readonly WorldLine[]): number {
  let best = Infinity;
  for (const line of lines) {
    best = Math.min(best, Math.max(0, lineCenterDistance(x, z, line.points) - line.width / 2));
  }
  return best;
}

function nearestPolygonDistance(
  x: number,
  z: number,
  polygons: readonly { outline: readonly Vec2[]; holes?: readonly Vec2[][]; kind?: string }[],
): { distanceMeters: number; kind: string | null } {
  let distanceMeters = Infinity;
  let kind: string | null = null;
  for (const polygon of polygons) {
    const distance = polygonDistance(x, z, polygon.outline, polygon.holes ?? []);
    if (distance < distanceMeters) {
      distanceMeters = distance;
      kind = polygon.kind ?? null;
    }
  }
  return { distanceMeters, kind };
}

function roundCentimeters(value: number): number {
  return Math.round(value * 100) / 100;
}

function assessmentFor(
  measurement: TreeCanopyMeasurementRecord,
  world: WorldSnapshot,
  osmTreePositions: readonly Vec2[],
  buildings: readonly { outline: readonly Vec2[]; holes?: readonly Vec2[][]; kind?: string }[],
  hardscape: readonly { outline: readonly Vec2[]; holes?: readonly Vec2[][]; kind?: string }[],
  roads: readonly WorldLine[],
  paths: readonly WorldLine[],
  waterBarriers: readonly WorldLine[],
  inUpperLawnClearZone: boolean,
): MeasuredCanopyPilotMaskAssessment {
  const [x, z] = measurement.positionLocal;
  let osmTreeDistanceMeters = Infinity;
  for (const position of osmTreePositions) {
    osmTreeDistanceMeters = Math.min(osmTreeDistanceMeters, Math.hypot(x - position[0], z - position[1]));
  }
  const building = nearestPolygonDistance(x, z, buildings);
  const hardscapeDistance = nearestPolygonDistance(x, z, hardscape);
  return {
    id: measurement.id,
    position: [roundCentimeters(finiteNumber(x, `${measurement.id}.positionLocal[0]`)), roundCentimeters(finiteNumber(z, `${measurement.id}.positionLocal[1]`))],
    heightMeters: finiteNumber(measurement.heightMeters, `${measurement.id}.heightMeters`),
    crownRadiusMeters: finiteNumber(measurement.crownRadiusMeters, `${measurement.id}.crownRadiusMeters`),
    confidence: finiteNumber(measurement.confidence, `${measurement.id}.confidence`),
    extractionFlags: measurement.extractionFlags,
    osmTreeDistanceMeters,
    buildingEdgeDistanceMeters: building.distanceMeters,
    roadEdgeDistanceMeters: nearestLineEdgeDistance(x, z, roads),
    pathEdgeDistanceMeters: nearestLineEdgeDistance(x, z, paths),
    waterBarrierEdgeDistanceMeters: nearestLineEdgeDistance(x, z, waterBarriers),
    hardscapeAreaEdgeDistanceMeters: hardscapeDistance.distanceMeters,
    hardscapeAreaKind: hardscapeDistance.kind,
    inUpperLawnClearZone,
  };
}

export function measuredCanopyPilotGateFailures(assessment: MeasuredCanopyPilotMaskAssessment): string[] {
  const failures: string[] = [];
  if (assessment.confidence !== 100) failures.push("confidence-not-100");
  if (assessment.extractionFlags.length > 0) failures.push("extraction-caution-flags");
  if (
    assessment.heightMeters < MEASURED_CANOPY_PILOT_GATES.heightMeters[0] ||
    assessment.heightMeters > MEASURED_CANOPY_PILOT_GATES.heightMeters[1]
  ) {
    failures.push("height-outside-pilot-range");
  }
  if (
    assessment.crownRadiusMeters < MEASURED_CANOPY_PILOT_GATES.crownRadiusMeters[0] ||
    assessment.crownRadiusMeters > MEASURED_CANOPY_PILOT_GATES.crownRadiusMeters[1]
  ) {
    failures.push("crown-radius-outside-pilot-range");
  }
  if (assessment.osmTreeDistanceMeters < MEASURED_CANOPY_PILOT_GATES.osmTreeDistanceMeters) failures.push("osm-tree-distance-below-pilot-margin");
  if (assessment.buildingEdgeDistanceMeters < MEASURED_CANOPY_PILOT_GATES.buildingEdgeDistanceMeters) failures.push("building-edge-below-pilot-margin");
  if (assessment.roadEdgeDistanceMeters < MEASURED_CANOPY_PILOT_GATES.roadEdgeDistanceMeters) failures.push("road-edge-below-pilot-margin");
  if (assessment.pathEdgeDistanceMeters < MEASURED_CANOPY_PILOT_GATES.pathEdgeDistanceMeters) failures.push("path-edge-below-pilot-margin");
  if (assessment.waterBarrierEdgeDistanceMeters < MEASURED_CANOPY_PILOT_GATES.waterBarrierEdgeDistanceMeters) {
    failures.push("water-barrier-edge-below-pilot-margin");
  }
  if (assessment.hardscapeAreaEdgeDistanceMeters < MEASURED_CANOPY_PILOT_GATES.hardscapeAreaEdgeDistanceMeters) {
    failures.push("hardscape-area-edge-below-pilot-margin");
  }
  if (assessment.inUpperLawnClearZone) failures.push("upper-lawn-clear-zone");
  return failures;
}

function selectedSpacingLimit(a: MeasuredCanopyPilotAssessment, b: MeasuredCanopyPilotAssessment): number {
  return Math.max(
    MEASURED_CANOPY_PILOT_GATES.selectedCenterSpacingMeters,
    MEASURED_CANOPY_PILOT_GATES.selectedCrownRadiusSumFactor * (a.crownRadiusMeters + b.crownRadiusMeters),
  );
}

function assessmentDistance(a: MeasuredCanopyPilotAssessment, b: MeasuredCanopyPilotAssessment): number {
  return Math.hypot(a.position[0] - b.position[0], a.position[1] - b.position[1]);
}

export function assessMeasuredCanopyPilotCandidates(artifactInput: unknown, world: WorldSnapshot): {
  assessments: MeasuredCanopyPilotAssessment[];
  centralPriorityCandidates: MeasuredCanopyPilotCentralDiagnostic[];
  centralPriorityCandidateCount: number;
} {
  const artifact = artifactFrom(artifactInput);
  const unmatched = artifact.measurements.filter((measurement) => measurement.integration === "unmatched-insertion-candidate");
  const axis = lawnAxis(world);
  const osmTreePositions = world.points.filter((point) => point.kind === "tree").map((point) => point.position);
  const buildings = world.buildings.map((building) =>
    building.holes === undefined
      ? { outline: building.footprint, kind: "building" }
      : { outline: building.footprint, holes: building.holes, kind: "building" },
  );
  const hardscape = world.areas
    .filter((area) => (HARDSCAPE_AREA_KINDS as readonly string[]).includes(area.kind))
    .map((area) =>
      area.holes === undefined
        ? { outline: area.outline, kind: area.kind }
        : { outline: area.outline, holes: area.holes, kind: area.kind },
    );
  const roads = world.lines.filter((line) => line.kind === "road");
  const paths = world.lines.filter((line) => line.kind === "path");
  const waterBarriers = world.lines.filter((line) => line.kind === "water" || line.kind === "wall" || line.kind === "barrier");

  const assessments: MeasuredCanopyPilotAssessment[] = [];
  const centralPriorityCandidates: MeasuredCanopyPilotCentralDiagnostic[] = [];
  for (const measurement of unmatched) {
    const [x, z] = measurement.positionLocal;
    let inUpperLawnClearZone = false;
    let centralPriority = false;
    if (axis) {
      const c = axisCoords(axis, x, z);
      inUpperLawnClearZone = c.t >= 0 && c.t <= 22 && Math.abs(c.l) <= 52;
      centralPriority = c.t > -85 && c.t < axis.length + 145 && Math.abs(c.l) < 142;
    }
    const maskAssessment = assessmentFor(measurement, world, osmTreePositions, buildings, hardscape, roads, paths, waterBarriers, inUpperLawnClearZone);
    if (centralPriority) {
      centralPriorityCandidates.push({
        candidateId: measurement.id,
        position: maskAssessment.position,
        failures: measuredCanopyPilotGateFailures(maskAssessment),
        osmTreeDistanceMeters: maskAssessment.osmTreeDistanceMeters,
        buildingEdgeDistanceMeters: maskAssessment.buildingEdgeDistanceMeters,
        pathEdgeDistanceMeters: maskAssessment.pathEdgeDistanceMeters,
      });
    }
    const area = pilotAreaForPosition(measurement.positionLocal);
    if (area) assessments.push({ ...maskAssessment, areaId: area.id });
  }
  centralPriorityCandidates.sort((a, b) => a.candidateId.localeCompare(b.candidateId));
  return { assessments, centralPriorityCandidates, centralPriorityCandidateCount: centralPriorityCandidates.length };
}

function treeCellKey(position: readonly [number, number]): string {
  return `${Math.floor(position[0] / MEASURED_CANOPY_TREE_CELL_SIZE_METERS)},${Math.floor(position[1] / MEASURED_CANOPY_TREE_CELL_SIZE_METERS)}`;
}

function pilotCellSummary(world: WorldSnapshot, selectedAssessments: readonly MeasuredCanopyPilotAssessment[]): MeasuredCanopyPilotCellSummary {
  const osmCellKeys = new Set(
    world.points.filter((point) => point.kind === "tree").map((point) => treeCellKey(point.position)),
  );
  const pilotCellKeys = new Set(selectedAssessments.map((assessment) => treeCellKey(assessment.position)));
  let preExistingOsmCellCount = 0;
  for (const key of pilotCellKeys) {
    if (osmCellKeys.has(key)) preExistingOsmCellCount += 1;
  }
  const newCellCount = pilotCellKeys.size - preExistingOsmCellCount;
  return {
    pilotCellCount: pilotCellKeys.size,
    preExistingOsmCellCount,
    newCellCount,
    loadedMeshObjectDelta: newCellCount * MEASURED_CANOPY_MESH_OBJECTS_PER_NEW_CELL,
  };
}

export function selectMeasuredCanopyPilot(artifactInput: unknown, world: WorldSnapshot): MeasuredCanopyPilotSelection {
  const { assessments, centralPriorityCandidates, centralPriorityCandidateCount } = assessMeasuredCanopyPilotCandidates(artifactInput, world);
  const selectedAssessments: MeasuredCanopyPilotAssessment[] = [];
  const rejections: MeasuredCanopyPilotRejection[] = [];
  const eligible = assessments
    .map((assessment) => ({ assessment, failures: measuredCanopyPilotGateFailures(assessment) }))
    .sort((a, b) => a.assessment.crownRadiusMeters - b.assessment.crownRadiusMeters || a.assessment.id.localeCompare(b.assessment.id));

  for (const { assessment, failures } of eligible) {
    if (failures.length > 0) {
      rejections.push({ candidateId: assessment.id, reasons: failures, assessment });
      continue;
    }
    const conflict = selectedAssessments.find((selected) => assessmentDistance(assessment, selected) < selectedSpacingLimit(assessment, selected));
    if (conflict) {
      rejections.push({ candidateId: assessment.id, reasons: [`selected-spacing-conflict:${conflict.id}`], assessment });
    } else if (selectedAssessments.length >= MEASURED_CANOPY_PILOT_MAX_SELECTED) {
      rejections.push({ candidateId: assessment.id, reasons: ["cohort-size-cap"], assessment });
    } else {
      selectedAssessments.push(assessment);
    }
  }

  if (selectedAssessments.length < MEASURED_CANOPY_PILOT_MIN_SELECTED) {
    throw new Error(
      `measured canopy pilot selected ${selectedAssessments.length} candidates, below the reviewed minimum of ${MEASURED_CANOPY_PILOT_MIN_SELECTED}`,
    );
  }

  selectedAssessments.sort((a, b) => a.id.localeCompare(b.id));
  rejections.sort((a, b) => a.candidateId.localeCompare(b.candidateId));
  const areaSummaries = MEASURED_CANOPY_PILOT_AREAS.map((area) => ({
    area,
    candidateCount: assessments.filter((assessment) => assessment.areaId === area.id).length,
    selectedCount: selectedAssessments.filter((assessment) => assessment.areaId === area.id).length,
    rejectedCount: rejections.filter((rejection) => rejection.assessment.areaId === area.id).length,
  }));
  return {
    entries: selectedAssessments.map((assessment) => ({
      treeId: `measured-canopy-pilot/${assessment.id}`,
      candidateId: assessment.id,
      position: assessment.position,
      heightMeters: assessment.heightMeters,
      crownRadiusMeters: assessment.crownRadiusMeters,
      confidence: assessment.confidence,
    })),
    selectedAssessments,
    rejections,
    areaSummaries,
    centralPriorityCandidates,
    cellSummary: pilotCellSummary(world, selectedAssessments),
    inAreaCandidateCount: assessments.length,
    centralPriorityCandidateCount,
  };
}

function formatMeters(value: number): string {
  return value.toFixed(2);
}

function spacingSummary(assessments: readonly MeasuredCanopyPilotAssessment[]): { minimumCenterDistanceMeters: number; minimumCrownEdgeGapMeters: number } {
  let minimumCenterDistanceMeters = Infinity;
  let minimumCrownEdgeGapMeters = Infinity;
  for (let i = 0; i < assessments.length; i += 1) {
    for (let j = i + 1; j < assessments.length; j += 1) {
      const a = assessments[i]!;
      const b = assessments[j]!;
      const distance = assessmentDistance(a, b);
      minimumCenterDistanceMeters = Math.min(minimumCenterDistanceMeters, distance);
      minimumCrownEdgeGapMeters = Math.min(minimumCrownEdgeGapMeters, distance - a.crownRadiusMeters - b.crownRadiusMeters);
    }
  }
  return { minimumCenterDistanceMeters, minimumCrownEdgeGapMeters };
}

export function renderMeasuredCanopyPilotModule(
  selection: MeasuredCanopyPilotSelection,
  provenance: {
    evidenceArtifactSha256: string;
    worldSha256: string;
    validationStatus: string;
  },
): string {
  const generatedProvenance = {
    generator: MEASURED_CANOPY_PILOT_GENERATOR,
    sourceEvidenceArtifactId: CANOPY_EVIDENCE_ARTIFACT_ID,
    sourceEvidenceArtifactSha256: provenance.evidenceArtifactSha256,
    sourceEvidenceValidationStatus: provenance.validationStatus,
    worldSha256: provenance.worldSha256,
    integrationRule: "reviewed unmatched measured-canopy pilot only; existing OSM trees and the 126 OSM-matched measured records are unchanged",
    defaultEnabled: false,
    comparisonQueryParam: MEASURED_CANOPY_PILOT_QUERY_PARAM,
    selectionAreas: MEASURED_CANOPY_PILOT_AREAS,
    quantitativeGates: MEASURED_CANOPY_PILOT_GATES,
    inAreaCandidateCount: selection.inAreaCandidateCount,
    selectedCandidateCount: selection.entries.length,
    rejectedInAreaCandidateCount: selection.rejections.length,
    areaCounts: selection.areaSummaries.map((summary) => ({
      areaId: summary.area.id,
      candidateCount: summary.candidateCount,
      selectedCount: summary.selectedCount,
      rejectedCount: summary.rejectedCount,
    })),
    rendererCost: {
      visibleDetailedTriangleDelta: selection.entries.length * MEASURED_CANOPY_VISIBLE_TRIANGLES_PER_TREE,
      loadedLodTriangleDelta: selection.entries.length * MEASURED_CANOPY_LOADED_TRIANGLES_PER_TREE,
      pilotCellCount: selection.cellSummary.pilotCellCount,
      preExistingOsmCellCount: selection.cellSummary.preExistingOsmCellCount,
      newCellCount: selection.cellSummary.newCellCount,
      loadedMeshObjectDelta: selection.cellSummary.loadedMeshObjectDelta,
    },
  };
  const entries = selection.entries.map((entry) => `  ${JSON.stringify(entry)}`).join(",\n");
  return `export interface MeasuredCanopyPilotEvidence {
  treeId: string;
  candidateId: string;
  position: readonly [number, number];
  heightMeters: number;
  crownRadiusMeters: number;
  confidence: number;
}

export const MEASURED_CANOPY_PILOT_PROVENANCE = ${JSON.stringify(generatedProvenance, null, 2)} as const;

export const MEASURED_CANOPY_PILOT_EVIDENCE: readonly MeasuredCanopyPilotEvidence[] = [
${entries}
];

export const MEASURED_CANOPY_PILOT_BY_TREE_ID: ReadonlyMap<string, MeasuredCanopyPilotEvidence> = new Map(
  MEASURED_CANOPY_PILOT_EVIDENCE.map((entry) => [entry.treeId, entry]),
);
`;
}

export function renderMeasuredCanopyPilotReport(
  selection: MeasuredCanopyPilotSelection,
  artifact: TreeCanopyMeasurementsArtifact,
  provenance: {
    evidenceArtifactSha256: string;
    worldSha256: string;
  },
): string {
  const spacing = spacingSummary(selection.selectedAssessments);
  const visibleDetailedTriangleDelta = selection.entries.length * MEASURED_CANOPY_VISIBLE_TRIANGLES_PER_TREE;
  const loadedLodTriangleDelta = selection.entries.length * MEASURED_CANOPY_LOADED_TRIANGLES_PER_TREE;
  const minimumBuildingCrownGap = Math.min(
    ...selection.selectedAssessments.map((assessment) => assessment.buildingEdgeDistanceMeters - assessment.crownRadiusMeters),
  );
  const minimumWaterBarrierCrownGap = Math.min(
    ...selection.selectedAssessments.map((assessment) => assessment.waterBarrierEdgeDistanceMeters - assessment.crownRadiusMeters),
  );
  const minimumHardscapeCrownGap = Math.min(
    ...selection.selectedAssessments.map((assessment) => assessment.hardscapeAreaEdgeDistanceMeters - assessment.crownRadiusMeters),
  );
  const centralPassCount = selection.centralPriorityCandidates.filter((candidate) => candidate.failures.length === 0).length;
  const reasonCounts = new Map<string, number>();
  for (const rejection of selection.rejections) {
    const normalizedReasons = new Set(
      rejection.reasons.map((reason) => (reason.startsWith("selected-spacing-conflict:") ? "selected-spacing-conflict" : reason)),
    );
    for (const reason of normalizedReasons) reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
  }
  const rejectionReasonRows = [...reasonCounts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([reason, count]) => `| \`${reason}\` | ${count.toLocaleString("en-US")} |`)
    .join("\n");
  const areaRows = selection.areaSummaries
    .map(
      (summary) =>
        `| ${summary.area.name} | \`${summary.area.id}\` | ${summary.area.minX}..${summary.area.maxX} | ${summary.area.minZ}..${summary.area.maxZ} | ` +
        `${summary.candidateCount} | ${summary.selectedCount} | ${summary.rejectedCount} |`,
    )
    .join("\n");
  const rows = selection.selectedAssessments
    .map((assessment) => {
      const weakestMask = Math.min(
        assessment.buildingEdgeDistanceMeters,
        assessment.roadEdgeDistanceMeters,
        assessment.pathEdgeDistanceMeters,
        assessment.waterBarrierEdgeDistanceMeters,
        assessment.hardscapeAreaEdgeDistanceMeters,
      );
      return (
        `| \`${assessment.id}\` | \`${assessment.areaId}\` | ${formatMeters(assessment.position[0])} | ${formatMeters(assessment.position[1])} | ` +
        `${formatMeters(assessment.heightMeters)} | ${formatMeters(assessment.crownRadiusMeters)} | ` +
        `${formatMeters(assessment.osmTreeDistanceMeters)} | ${formatMeters(assessment.buildingEdgeDistanceMeters)} | ` +
        `${formatMeters(assessment.roadEdgeDistanceMeters)} | ${formatMeters(assessment.pathEdgeDistanceMeters)} | ` +
        `${formatMeters(assessment.waterBarrierEdgeDistanceMeters)} | ${formatMeters(assessment.hardscapeAreaEdgeDistanceMeters)} | ${formatMeters(weakestMask)} |`
      );
    })
    .join("\n");
  const rejectionRows = selection.rejections
    .map(
      (rejection) =>
        `| \`${rejection.candidateId}\` | \`${rejection.assessment.areaId}\` | ${rejection.reasons.map((reason) => `\`${reason}\``).join(", ")} | ` +
        `${formatMeters(rejection.assessment.buildingEdgeDistanceMeters)} | ${formatMeters(rejection.assessment.crownRadiusMeters)} |`,
    )
    .join("\n");
  const centralRows = selection.centralPriorityCandidates
    .map(
      (candidate) =>
        `| \`${candidate.candidateId}\` | ${formatMeters(candidate.position[0])} | ${formatMeters(candidate.position[1])} | ` +
        `${candidate.failures.map((failure) => `\`${failure}\``).join(", ") || "passes"} | ${formatMeters(candidate.osmTreeDistanceMeters)} | ` +
        `${formatMeters(candidate.buildingEdgeDistanceMeters)} | ${formatMeters(candidate.pathEdgeDistanceMeters)} |`,
    )
    .join("\n");
  const warningLines = [...artifact.validation.warnings];
  if (artifact.inputs.world.sha256 !== provenance.worldSha256) {
    warningLines.push(
      `evidence artifact recorded mask/join world hash ${artifact.inputs.world.sha256}, but this pilot recomputed all masks against the canonical current worktree world hash ${provenance.worldSha256}`,
    );
  }
  const warnings = warningLines.length ? warningLines.map((warning) => `- ${warning}`).join("\n") : "- none";
  const costHarnessRows = MEASURED_CANOPY_PILOT_COST_HARNESS.map(
    (measurement) =>
      `| \`${measurement.areaId}\` | ${measurement.x}, ${measurement.z} | +${measurement.visibleObjects} | +${measurement.visibleMeshObjects} | +${measurement.visibleTriangles.toLocaleString("en-US")} |`,
  ).join("\n");

  return `# Measured canopy visual integration pilot v1.1

Deterministic reviewed pilot derived from \`data/evidence/tree-canopy-measurements.v1.json\`. This report has no generation timestamp; input hashes and the committed runtime module are the reproducibility boundary.

## Result

- Selected unmatched insertion candidates: **${selection.entries.length}** out of **${selection.inAreaCandidateCount}** accepted evidence candidates inside the reviewed comparison areas.
- Default renderer behavior: **unchanged**. The pilot is off unless the bounded comparison path is explicitly enabled.
- Comparison/QA path: append \`?${MEASURED_CANOPY_PILOT_QUERY_PARAM}=1\` to the local simulator URL and compare it with the same URL without that parameter. There is one cohort-wide opt-in flag and no per-area runtime toggle.
- Runtime evidence artifact: \`src/game/world/measured-canopy-pilot.ts\` (generated TypeScript, no runtime JSON fetch).
- Evidence artifact SHA-256: \`${provenance.evidenceArtifactSha256}\`.
- Current canonical mask/join world SHA-256: \`${provenance.worldSha256}\`.

## Reviewed comparison areas

| Area | Area ID | x bounds (m) | z bounds (m) | Evidence candidates | Selected | Excluded |
|---|---|---:|---:|---:|---:|---:|
${areaRows}

## Why these areas

The strict Central Grounds priority envelope contains **${selection.centralPriorityCandidateCount}** accepted unmatched evidence candidates, and **${centralPassCount}** pass the unchanged visual-insertion gates. Their OSM duplicate distances and edge clearances are reported below rather than weakening the gates to force a central insertion. The nearest defensible Central Grounds-adjacent strict-passing cohort is the southeast fringe / The Corner edge rectangle, which contributes ${selection.areaSummaries.find((summary) => summary.area.id === "central-grounds-southeast-fringe")?.selectedCount ?? 0} trees. The northeast woodland, east residential green edge, and Fifeville Park / Carter-Harrison corridor rectangles add independent visual comparison settings while retaining the reviewed Fifeville cohort unchanged as a subset.

Central priority-envelope diagnostics:

| Candidate ID | x (m) | z (m) | Gate failures | OSM tree dist. (m) | Building edge (m) | Path edge (m) |
|---|---:|---:|---|---:|---:|---:|
${centralRows}

## Quantitative selection contract

A candidate must already be an accepted unmatched insertion candidate in the evidence artifact, then pass all of these stricter pilot gates:

1. confidence exactly 100 and no extraction caution flags;
2. height ${MEASURED_CANOPY_PILOT_GATES.heightMeters[0]}–${MEASURED_CANOPY_PILOT_GATES.heightMeters[1]} m and crown radius ${MEASURED_CANOPY_PILOT_GATES.crownRadiusMeters[0]}–${MEASURED_CANOPY_PILOT_GATES.crownRadiusMeters[1]} m;
3. at least ${MEASURED_CANOPY_PILOT_GATES.osmTreeDistanceMeters} m from every current-world OSM tree;
4. at least ${MEASURED_CANOPY_PILOT_GATES.buildingEdgeDistanceMeters} m from building footprints, ${MEASURED_CANOPY_PILOT_GATES.roadEdgeDistanceMeters} m from road edges, ${MEASURED_CANOPY_PILOT_GATES.pathEdgeDistanceMeters} m from path edges, ${MEASURED_CANOPY_PILOT_GATES.waterBarrierEdgeDistanceMeters} m from water/wall/barrier edges, and ${MEASURED_CANOPY_PILOT_GATES.hardscapeAreaEdgeDistanceMeters} m from plaza/water/parking/sports/construction hardscape areas;
5. outside the upper-Lawn clear zone;
6. deterministic greedy spacing, ordered by ascending crown radius then candidate ID, requiring at least max(${MEASURED_CANOPY_PILOT_GATES.selectedCenterSpacingMeters} m, ${MEASURED_CANOPY_PILOT_GATES.selectedCrownRadiusSumFactor}× the adjacent crown-radius sum) from every previously selected pilot tree;
7. cohort cap of ${MEASURED_CANOPY_PILOT_MAX_SELECTED} trees.

The selected cohort's minimum pairwise center distance is **${formatMeters(spacing.minimumCenterDistanceMeters)} m**, and its minimum crown-edge gap is **${formatMeters(spacing.minimumCrownEdgeGapMeters)} m**. Distances in the table are positive clearances to the named current-world masks; OSM distance is center-to-center duplicate-avoidance distance.

| Candidate ID | Area ID | x (m) | z (m) | Height (m) | Crown radius (m) | OSM tree dist. (m) | Building edge (m) | Road edge (m) | Path edge (m) | Water/wall/barrier edge (m) | Hardscape edge (m) | Weakest mask edge (m) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
${rows}

## Collision and crown clearance

The pilot does not add collision objects: trees remain visual-only and the collision system still consumes only the immutable shipped world. The focused vitest harness resolves a player-radius circle at every inserted trunk center and requires zero collision hits. Quantitatively, after subtracting each measured crown radius from the center-to-mask distance, the cohort minimum crown-edge gap is **${formatMeters(minimumBuildingCrownGap)} m** to buildings, **${formatMeters(minimumWaterBarrierCrownGap)} m** to water/wall/barrier lines, and **${formatMeters(minimumHardscapeCrownGap)} m** to hardscape areas. Road and path center-to-edge distances remain at least ${MEASURED_CANOPY_PILOT_GATES.roadEdgeDistanceMeters} m and ${MEASURED_CANOPY_PILOT_GATES.pathEdgeDistanceMeters} m respectively before considering crown overhang.

## Reviewed in-area exclusions

These accepted evidence candidates are inside the reviewed rectangles but are intentionally not scene trees in this pilot:

| Candidate ID | Area ID | Exclusion reason | Building edge (m) | Crown radius (m) |
|---|---|---|---:|---:|
${rejectionRows}

Rejection reasons, counting each reason at most once per candidate:

| Reason | Candidates |
|---|---:|
${rejectionReasonRows}

## Evidence warnings carried forward

${warnings}

## Renderer integration and cost discipline

The generated module contains only the ${selection.entries.length} reviewed unmatched candidates. Runtime integration synthesizes temporary tree points only when the comparison parameter is enabled; it never mutates \`public/data/world.json\`, OSM tree positions, the existing 126 OSM-matched measured records, clear-zone masks, collision, teleport destinations, terrain, landmarks, hardscape, or broad scatter vegetation. Rendering reuses the existing trunk/canopy archetypes, per-cell instancing, color variation, quality scaling, and detailed/far LOD path.

The cohort spans ${selection.cellSummary.pilotCellCount} 512 m tree cells: ${selection.cellSummary.preExistingOsmCellCount} already contain OSM trees and ${selection.cellSummary.newCellCount} are newly populated. Each newly populated cell allocates nine tree meshes (one trunk batch, one legacy branch-scaffold batch, three winter LOD scaffold batches, three detailed canopy archetype batches, and one far canopy batch), so the exact loaded mesh/scene-object delta is **+${selection.cellSummary.loadedMeshObjectDelta}**; visible object delta is viewpoint-dependent and bounded by 0..+${selection.cellSummary.loadedMeshObjectDelta}. At high quality in the detailed band, the exact analytical visible addition is ${selection.entries.length} × (16 trunk + 18 branch scaffold + 120 detailed canopy) = **${visibleDetailedTriangleDelta.toLocaleString("en-US")} triangles**. The persistent loaded LOD allocation adds ${selection.entries.length} × (16 + 18 + 120 + 12 far canopy) = **${loadedLodTriangleDelta.toLocaleString("en-US")} triangles**. Detailed and far canopy LODs are never visible for the same tree at the same time.

The focused vitest harness recomputes vegetation-only off/on scene graphs, asserts the same loaded triangle and object deltas analytically, and emits these deterministic visible deltas at high quality after view/quality stabilization. Visible totals are viewpoint-dependent because adding trees can change cell LOD/visibility bands for nearby pre-existing vegetation; they are exact harness outputs, not scene-wide budgets.

| Area ID | Viewpoint x, z (m) | Visible object delta | Visible mesh-object delta | Visible triangle delta |
|---|---:|---:|---:|---:|
${costHarnessRows}

No browser, dev server, production build, or deployment is required for that harness.

## Risks and follow-up review

- Positions reuse the extractor's approximate Rotunda-local transform. They are appropriate for a gated visual comparison, not for default-on placement or legal/survey use.
- Species are unknown; the renderer reuses existing archetypes and measured dimensions only.
- The evidence artifact carries schema/hash provenance warnings listed above. The mitigation is that every insertion gate, spacing decision, clearance, and join in this pilot is recomputed against the canonical current worktree world hash.
- Central Grounds proper remains excluded because nearby mapped OSM trees and tight path/building margins fail the unchanged duplicate/clearance gates. Only the southeast fringe contributes central-adjacent comparisons.
- The cohort remains opt-in and visual-only; it does not alter collision, navigation, teleporting, world payload bytes, or default renderer cost.
`;
}
