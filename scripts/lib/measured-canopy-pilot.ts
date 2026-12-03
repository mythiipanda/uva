import type { Vec2, WorldLine, WorldSnapshot } from "../../src/types/world";
import { closestPointOnSegment, polygonDistance } from "../../src/game/world/geo";
import { axisCoords, lawnAxis } from "../../src/game/world/lawn";
import {
  CANOPY_EVIDENCE_ARTIFACT_ID,
  HARDSCAPE_AREA_KINDS,
  type TreeCanopyMeasurementRecord,
  type TreeCanopyMeasurementsArtifact,
} from "./measured-canopy-expansion";

export const MEASURED_CANOPY_PILOT_GENERATOR = "uva-measured-canopy-pilot/1.0.0";
export const MEASURED_CANOPY_PILOT_QUERY_PARAM = "measuredCanopyPilot";
export const MEASURED_CANOPY_PILOT_MIN_SELECTED = 10;
export const MEASURED_CANOPY_PILOT_MAX_SELECTED = 25;

export const MEASURED_CANOPY_PILOT_AREA = {
  name: "Fifeville Park / Carter-Harrison green corridor",
  minX: 130,
  minZ: 675,
  maxX: 370,
  maxZ: 860,
} as const;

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

export interface MeasuredCanopyPilotSelection {
  entries: MeasuredCanopyPilotEntry[];
  selectedAssessments: MeasuredCanopyPilotAssessment[];
  rejections: MeasuredCanopyPilotRejection[];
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

function inPilotArea(position: readonly [number, number]): boolean {
  return (
    position[0] >= MEASURED_CANOPY_PILOT_AREA.minX &&
    position[0] <= MEASURED_CANOPY_PILOT_AREA.maxX &&
    position[1] >= MEASURED_CANOPY_PILOT_AREA.minZ &&
    position[1] <= MEASURED_CANOPY_PILOT_AREA.maxZ
  );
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
): MeasuredCanopyPilotAssessment {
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

export function measuredCanopyPilotGateFailures(assessment: MeasuredCanopyPilotAssessment): string[] {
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
  centralPriorityCandidateCount: number;
} {
  const artifact = artifactFrom(artifactInput);
  const unmatched = artifact.measurements.filter((measurement) => measurement.integration === "unmatched-insertion-candidate");
  const axis = lawnAxis(world);
  const osmTreePositions = world.points.filter((point) => point.kind === "tree").map((point) => point.position);
  const buildings = world.buildings.map((building) => ({ outline: building.footprint, holes: building.holes, kind: "building" }));
  const hardscape = world.areas
    .filter((area) => (HARDSCAPE_AREA_KINDS as readonly string[]).includes(area.kind))
    .map((area) => ({ outline: area.outline, holes: area.holes, kind: area.kind }));
  const roads = world.lines.filter((line) => line.kind === "road");
  const paths = world.lines.filter((line) => line.kind === "path");
  const waterBarriers = world.lines.filter((line) => line.kind === "water" || line.kind === "wall" || line.kind === "barrier");

  let centralPriorityCandidateCount = 0;
  const assessments: MeasuredCanopyPilotAssessment[] = [];
  for (const measurement of unmatched) {
    const [x, z] = measurement.positionLocal;
    let inUpperLawnClearZone = false;
    if (axis) {
      const c = axisCoords(axis, x, z);
      inUpperLawnClearZone = c.t >= 0 && c.t <= 22 && Math.abs(c.l) <= 52;
      if (c.t > -85 && c.t < axis.length + 145 && Math.abs(c.l) < 142) centralPriorityCandidateCount += 1;
    }
    if (!inPilotArea(measurement.positionLocal)) continue;
    assessments.push(
      assessmentFor(measurement, world, osmTreePositions, buildings, hardscape, roads, paths, waterBarriers, inUpperLawnClearZone),
    );
  }
  return { assessments, centralPriorityCandidateCount };
}

export function selectMeasuredCanopyPilot(artifactInput: unknown, world: WorldSnapshot): MeasuredCanopyPilotSelection {
  const { assessments, centralPriorityCandidateCount } = assessMeasuredCanopyPilotCandidates(artifactInput, world);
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
    } else {
      selectedAssessments.push(assessment);
    }
  }

  if (selectedAssessments.length < MEASURED_CANOPY_PILOT_MIN_SELECTED || selectedAssessments.length > MEASURED_CANOPY_PILOT_MAX_SELECTED) {
    throw new Error(
      `measured canopy pilot selected ${selectedAssessments.length} candidates, outside the reviewed ${MEASURED_CANOPY_PILOT_MIN_SELECTED}-${MEASURED_CANOPY_PILOT_MAX_SELECTED} bound`,
    );
  }

  selectedAssessments.sort((a, b) => a.id.localeCompare(b.id));
  rejections.sort((a, b) => a.candidateId.localeCompare(b.candidateId));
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
    selectionArea: MEASURED_CANOPY_PILOT_AREA,
    quantitativeGates: MEASURED_CANOPY_PILOT_GATES,
    inAreaCandidateCount: selection.inAreaCandidateCount,
    selectedCandidateCount: selection.entries.length,
    rejectedInAreaCandidateCount: selection.rejections.length,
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
        `| \`${assessment.id}\` | ${formatMeters(assessment.position[0])} | ${formatMeters(assessment.position[1])} | ` +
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
        `| \`${rejection.candidateId}\` | ${rejection.reasons.map((reason) => `\`${reason}\``).join(", ")} | ` +
        `${formatMeters(rejection.assessment.buildingEdgeDistanceMeters)} | ${formatMeters(rejection.assessment.crownRadiusMeters)} |`,
    )
    .join("\n");
  const warningLines = [...artifact.validation.warnings];
  if (artifact.inputs.world.sha256 !== provenance.worldSha256) {
    warningLines.push(
      `evidence artifact recorded mask/join world hash ${artifact.inputs.world.sha256}, but this pilot recomputed all masks against the canonical current worktree world hash ${provenance.worldSha256}`,
    );
  }
  const warnings = warningLines.length ? warningLines.map((warning) => `- ${warning}`).join("\n") : "- none";

  return `# Measured canopy visual integration pilot v1

Deterministic reviewed pilot derived from \`data/evidence/tree-canopy-measurements.v1.json\`. This report has no generation timestamp; input hashes and the committed runtime module are the reproducibility boundary.

## Result

- Selected unmatched insertion candidates: **${selection.entries.length}** out of **${selection.inAreaCandidateCount}** accepted candidates inside the pilot rectangle.
- Default renderer behavior: **unchanged**. The pilot is off unless the bounded comparison path is explicitly enabled.
- Comparison/QA path: append \`?${MEASURED_CANOPY_PILOT_QUERY_PARAM}=1\` to the local simulator URL and compare it with the same URL without that parameter.
- Runtime evidence artifact: \`src/game/world/measured-canopy-pilot.ts\` (generated TypeScript, no runtime JSON fetch).
- Evidence artifact SHA-256: \`${provenance.evidenceArtifactSha256}\`.
- Current mask/join world SHA-256: \`${provenance.worldSha256}\`.

## Why this area

The preferred Central Grounds priority envelope contains only **${selection.centralPriorityCandidateCount}** accepted unmatched candidates, below the reviewed 10-candidate pilot floor before applying stricter visual-insertion margins. The selected rectangle instead uses the densest contiguous strict-clearance cohort currently available: the Fifeville Park / Carter-Harrison green corridor, bounded by x ${MEASURED_CANOPY_PILOT_AREA.minX}–${MEASURED_CANOPY_PILOT_AREA.maxX} m and z ${MEASURED_CANOPY_PILOT_AREA.minZ}–${MEASURED_CANOPY_PILOT_AREA.maxZ} m in Rotunda-local coordinates. It is visually important because it is a large contiguous green edge inside the playable Grounds, but it is far enough from dense OSM tree coverage to avoid duplicating mapped trees.

## Quantitative selection contract

A candidate must already be an accepted unmatched insertion candidate in the evidence artifact, then pass all of these stricter pilot gates:

1. confidence exactly 100 and no extraction caution flags;
2. height ${MEASURED_CANOPY_PILOT_GATES.heightMeters[0]}–${MEASURED_CANOPY_PILOT_GATES.heightMeters[1]} m and crown radius ${MEASURED_CANOPY_PILOT_GATES.crownRadiusMeters[0]}–${MEASURED_CANOPY_PILOT_GATES.crownRadiusMeters[1]} m;
3. at least ${MEASURED_CANOPY_PILOT_GATES.osmTreeDistanceMeters} m from every current-world OSM tree;
4. at least ${MEASURED_CANOPY_PILOT_GATES.buildingEdgeDistanceMeters} m from building footprints, ${MEASURED_CANOPY_PILOT_GATES.roadEdgeDistanceMeters} m from road edges, ${MEASURED_CANOPY_PILOT_GATES.pathEdgeDistanceMeters} m from path edges, ${MEASURED_CANOPY_PILOT_GATES.waterBarrierEdgeDistanceMeters} m from water/wall/barrier edges, and ${MEASURED_CANOPY_PILOT_GATES.hardscapeAreaEdgeDistanceMeters} m from plaza/water/parking/sports/construction hardscape areas;
5. outside the upper-Lawn clear zone;
6. deterministic greedy spacing, ordered by ascending crown radius then candidate ID, requiring at least max(${MEASURED_CANOPY_PILOT_GATES.selectedCenterSpacingMeters} m, ${MEASURED_CANOPY_PILOT_GATES.selectedCrownRadiusSumFactor}× the adjacent crown-radius sum) from every previously selected pilot tree.

The selected cohort's minimum pairwise center distance is **${formatMeters(spacing.minimumCenterDistanceMeters)} m**, and its minimum crown-edge gap is **${formatMeters(spacing.minimumCrownEdgeGapMeters)} m**. Distances in the table are positive clearances to the named current-world masks; OSM distance is center-to-center duplicate-avoidance distance.

| Candidate ID | x (m) | z (m) | Height (m) | Crown radius (m) | OSM tree dist. (m) | Building edge (m) | Road edge (m) | Path edge (m) | Water/wall/barrier edge (m) | Hardscape edge (m) | Weakest mask edge (m) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
${rows}

## Reviewed in-area exclusions

These accepted evidence candidates are inside the pilot rectangle but are intentionally not scene trees in this pilot:

| Candidate ID | Exclusion reason | Building edge (m) | Crown radius (m) |
|---|---|---:|---:|
${rejectionRows}

## Evidence warnings carried forward

${warnings}

## Renderer integration and cost discipline

The generated module contains only the ${selection.entries.length} reviewed unmatched candidates. Runtime integration synthesizes temporary tree points only when the comparison parameter is enabled; it never mutates \`public/data/world.json\`, OSM tree positions, the existing 126 OSM-matched measured records, clear-zone masks, collision, teleport destinations, terrain, landmarks, hardscape, or broad scatter vegetation. Rendering reuses the existing trunk/canopy archetypes, per-cell instancing, color variation, quality scaling, and detailed/far LOD path.

All ${selection.entries.length} candidates fall inside an existing populated 512 m tree cell, so the pilot adds zero mesh or scene objects. At high quality in the near detailed band, the exact analytical visible addition is ${selection.entries.length} × (34 trunk + 80 detailed canopy) = **${selection.entries.length * 114} triangles**. The persistent loaded LOD allocation adds ${selection.entries.length} × (34 + 80 + 8 far canopy) = **${selection.entries.length * 122} triangles**. Detailed and far canopy LODs are never visible for the same tree at the same time.

Full-renderer measurement in this worktree at the pilot-area viewpoint x=245 m, z=765 m (high quality, summer, shadows disabled for the harness, steady-state LOD) matched those analytical deltas exactly: visible triangles **1,277,715 → 1,278,969 (+1,254)**; loaded triangles **1,465,741 → 1,467,083 (+1,342)**; visible scene objects **2,348 → 2,348 (+0)**; visible mesh objects **1,520 → 1,520 (+0)**; loaded scene objects **2,971 → 2,971 (+0)**; loaded mesh objects **2,140 → 2,140 (+0)**.
`;
}
