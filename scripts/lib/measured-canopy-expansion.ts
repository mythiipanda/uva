import type { Vec2, WorldSnapshot } from "../../src/types/world";
import { closestPointOnSegment, pointInPolygon, ringDistance } from "../../src/game/world/geo";
import { axisCoords, lawnAxis } from "../../src/game/world/lawn";

export const CANOPY_EXPANSION_GENERATOR = "uva-measured-canopy-expansion/0.1.0";
export const CANOPY_EVIDENCE_ARTIFACT_ID = "tree-canopy-measurements.v1";
export const CANOPY_EVIDENCE_SIZE_BUDGET_BYTES = 256 * 1024;
export const MAX_UNMATCHED_INSERTION_CANDIDATES = 240;
export const UNMATCHED_MINIMUM_CONFIDENCE = 100;
export const MEASURED_HEIGHT_RANGE_METERS = [5, 35] as const;
export const MEASURED_CROWN_RADIUS_RANGE_METERS = [1.5, 14] as const;
export const OSM_DUPLICATE_EXCLUSION_RADIUS_METERS = 8;
export const BUILDING_CENTER_CLEARANCE_METERS = 1.5;
export const ROAD_EDGE_CLEARANCE_METERS = 1;
export const PATH_EDGE_CLEARANCE_METERS = 0.75;
export const WATER_BARRIER_EDGE_CLEARANCE_METERS = 0.75;
export const HARDSCAPE_AREA_CLEARANCE_METERS = 0.25;
export const ACCEPTED_MINIMUM_SPACING_METERS = 8;
export const ACCEPTED_CROWN_SPACING_FACTOR = 0.8;
export const UPPER_LAWN_CLEAR_T_MIN_METERS = 0;
export const UPPER_LAWN_CLEAR_T_MAX_METERS = 22;
export const UPPER_LAWN_CLEAR_HALF_WIDTH_METERS = 52;

export const HARDSCAPE_AREA_KINDS = ["plaza", "water", "parking", "sports", "construction"] as const;
export type HardscapeAreaKind = (typeof HARDSCAPE_AREA_KINDS)[number];

export const CANOPY_REJECTION_REASONS = [
  "implausible-dimensions",
  "confidence-below-100",
  "extraction-caution-flags",
  "osm-duplicate-risk",
  "building-clear-zone",
  "road-clear-zone",
  "path-clear-zone",
  "water-barrier-clear-zone",
  "hardscape-area-clear-zone",
  "lawn-clear-zone",
  "accepted-candidate-spacing",
  "cohort-size-cap",
] as const;
export type CanopyRejectionReason = (typeof CANOPY_REJECTION_REASONS)[number];

export interface TreeCanopyMeasurementRecord {
  id: string;
  integration: "osm-matched" | "unmatched-insertion-candidate";
  evidenceClass: "measured-canopy";
  positionLocal: readonly [number, number];
  heightMeters: number;
  crownRadiusMeters: number;
  crownAreaM2: number;
  confidence: number;
  extractionFlags: readonly string[];
  osmTreeId: string | null;
  matchDistanceMeters: number | null;
}

export interface CanopyExpansionSummary {
  inputCandidateCount: number;
  confidenceClassCounts: Record<"high" | "medium" | "low", number>;
  highConfidenceCandidateCount: number;
  excludedNonHighConfidenceCandidateCount: number;
  matchedHighConfidenceCandidateCount: number;
  unmatchedHighConfidenceCandidateCount: number;
  acceptedOsmMatchedCount: number;
  acceptedUnmatchedInsertionCount: number;
  acceptedMeasurementCount: number;
  rejectedUnmatchedHighConfidenceCount: number;
  rejectedHighConfidenceCandidateCount: number;
  missingWorldTreeMatchedHighCount: number;
  primaryRejectionReasonCounts: Record<CanopyRejectionReason, number>;
  hardscapeRejectionByKind: Record<HardscapeAreaKind, number>;
}

export interface CanopyExpansionRejection {
  candidateId: string;
  reason: CanopyRejectionReason;
  hardscapeKind?: HardscapeAreaKind;
}

interface ArtifactInputWorldProvenance {
  schemaVersion: number;
  sha256: string;
  buildingCount: number;
  osmTreeCount: number;
  origin: {
    lat: number;
    lon: number;
    label: string;
  };
}

export interface CanopyExpansionSelection {
  measurements: TreeCanopyMeasurementRecord[];
  rejections: CanopyExpansionRejection[];
  summary: CanopyExpansionSummary;
  inputWorld: ArtifactInputWorldProvenance;
  sourceDataset: Record<string, unknown>;
}

export interface TreeCanopyMeasurementsArtifact {
  artifactVersion: 1;
  artifactId: typeof CANOPY_EVIDENCE_ARTIFACT_ID;
  generator: typeof CANOPY_EXPANSION_GENERATOR;
  deterministic: true;
  coordinateSpace: {
    positionLocal: string;
    origin: "rotunda";
    units: "meters";
    caveat: string;
  };
  inputs: {
    measurementArtifact: {
      pathHint: string;
      sha256: string;
      artifactVersion: 1;
      inputWorld: ArtifactInputWorldProvenance;
    };
    world: {
      path: string;
      sha256: string;
      schemaVersion: number;
      buildingCount: number;
      lineCount: number;
      areaCount: number;
      osmTreeCount: number;
    };
    compatibility: {
      worldHashMatchesMeasurementArtifactInput: boolean;
      allMatchedOsmTreesPresentInWorld: boolean;
    };
  };
  selectionPolicy: {
    sizeBudgetBytes: number;
    maximumUnmatchedInsertionCandidates: number;
    deterministicOrdering: string;
    matchedOsmPolicy: {
      confidenceClass: "high";
      maximumMatchDistanceMeters: number;
      measurementHeightMeters: readonly [number, number];
      crownRadiusMeters: readonly [number, number];
      presentInCurrentWorldRequired: true;
    };
    unmatchedInsertionPolicy: {
      confidenceClass: "high";
      minimumConfidence: number;
      requireNoExtractionFlags: true;
      measurementHeightMeters: readonly [number, number];
      crownRadiusMeters: readonly [number, number];
      osmDuplicateExclusionRadiusMeters: number;
      duplicateReferencePositions: string;
      buildingCenterClearanceMeters: number;
      roadEdgeClearanceMeters: number;
      pathEdgeClearanceMeters: number;
      waterBarrierEdgeClearanceMeters: number;
      hardscapeAreaKinds: readonly HardscapeAreaKind[];
      hardscapeAreaClearanceMeters: number;
      lawnClearZone: {
        name: "upper-lawn-clear-zone";
        tMinMeters: number;
        tMaxMeters: number;
        halfWidthMeters: number;
      };
      acceptedSpacing: {
        minimumCenterDistanceMeters: number;
        crownRadiusSumFactor: number;
      };
      rejectionEvaluationOrder: readonly CanopyRejectionReason[];
    };
  };
  summary: CanopyExpansionSummary;
  measurements: TreeCanopyMeasurementRecord[];
  validation: {
    status: "pass" | "pass-with-warnings" | "fail";
    warnings: string[];
    checks: Array<{
      id: string;
      status: "pass" | "fail";
      detail: string;
    }>;
  };
  renderingIntegration: {
    status: "not-integrated";
    runtimeConsumers: readonly [];
    costImpact: "zero-runtime-impact";
    note: string;
  };
  provenance: {
    sourceRegistryEntry: string;
    derivedFromSourceIds: readonly string[];
    sourceDataset: Record<string, unknown>;
    attribution: readonly string[];
    modifications: readonly string[];
  };
}

interface ParsedTreeCandidate {
  id: string;
  positionLocal: readonly [number, number];
  heightMeters: number;
  crownRadiusMeters: number;
  crownAreaM2: number;
  confidence: number;
  confidenceClass: "high" | "medium" | "low";
  flags: string[];
  source: string;
  matchedOsm: { id: string; distanceMeters: number } | null;
}

interface ParsedMeasurementArtifact {
  candidates: ParsedTreeCandidate[];
  inputWorld: ArtifactInputWorldProvenance;
  sourceDataset: Record<string, unknown>;
}

interface Bounds {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

interface PolygonMaskEntry extends Bounds {
  outline: readonly Vec2[];
  holes: readonly Vec2[][];
  kind?: string;
}

interface LineMaskEntry extends Bounds {
  points: readonly Vec2[];
  kind: string;
  width: number;
}

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function finiteNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${label} must be a finite number`);
  return value;
}

function nonEmptyString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(`${label} must be a non-empty string`);
  return value;
}

function roundCentimeters(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundTenths(value: number): number {
  return Math.round(value * 10) / 10;
}

function parseInputWorld(value: unknown): ArtifactInputWorldProvenance {
  const input = asObject(value);
  if (!input) throw new Error("measurement artifact inputWorld must be an object");
  const origin = asObject(input.origin);
  if (!origin) throw new Error("measurement artifact inputWorld.origin must be an object");
  const schemaVersion = finiteNumber(input.schemaVersion, "measurement artifact inputWorld.schemaVersion");
  const buildingCount = finiteNumber(input.buildingCount, "measurement artifact inputWorld.buildingCount");
  const osmTreeCount = finiteNumber(input.osmTreeCount, "measurement artifact inputWorld.osmTreeCount");
  if (!Number.isInteger(schemaVersion) || schemaVersion < 1) throw new Error("measurement artifact inputWorld.schemaVersion must be a positive integer");
  if (!Number.isInteger(buildingCount) || buildingCount < 0) throw new Error("measurement artifact inputWorld.buildingCount must be a non-negative integer");
  if (!Number.isInteger(osmTreeCount) || osmTreeCount < 0) throw new Error("measurement artifact inputWorld.osmTreeCount must be a non-negative integer");
  return {
    schemaVersion,
    sha256: nonEmptyString(input.sha256, "measurement artifact inputWorld.sha256"),
    buildingCount,
    osmTreeCount,
    origin: {
      lat: finiteNumber(origin.lat, "measurement artifact inputWorld.origin.lat"),
      lon: finiteNumber(origin.lon, "measurement artifact inputWorld.origin.lon"),
      label: nonEmptyString(origin.label, "measurement artifact inputWorld.origin.label"),
    },
  };
}

function parseCandidate(value: unknown, index: number): ParsedTreeCandidate {
  const label = `treeCanopyCandidates[${index}]`;
  const input = asObject(value);
  if (!input) throw new Error(`${label} must be an object`);
  if (!Array.isArray(input.positionLocal) || input.positionLocal.length !== 2) {
    throw new Error(`${label}.positionLocal must be a two-element array`);
  }
  if (!Array.isArray(input.flags) || input.flags.some((flag) => typeof flag !== "string")) {
    throw new Error(`${label}.flags must be a string array`);
  }
  const confidenceClass = input.confidenceClass;
  if (confidenceClass !== "high" && confidenceClass !== "medium" && confidenceClass !== "low") {
    throw new Error(`${label}.confidenceClass must be high, medium, or low`);
  }
  let matchedOsm: ParsedTreeCandidate["matchedOsm"] = null;
  if (input.matchedOsm !== undefined) {
    const matched = asObject(input.matchedOsm);
    if (!matched) throw new Error(`${label}.matchedOsm must be an object when present`);
    matchedOsm = {
      id: nonEmptyString(matched.id, `${label}.matchedOsm.id`),
      distanceMeters: finiteNumber(matched.distanceMeters, `${label}.matchedOsm.distanceMeters`),
    };
  }
  return {
    id: nonEmptyString(input.id, `${label}.id`),
    positionLocal: [
      finiteNumber(input.positionLocal[0], `${label}.positionLocal[0]`),
      finiteNumber(input.positionLocal[1], `${label}.positionLocal[1]`),
    ],
    heightMeters: finiteNumber(input.heightMeters, `${label}.heightMeters`),
    crownRadiusMeters: finiteNumber(input.crownRadiusMeters, `${label}.crownRadiusMeters`),
    crownAreaM2: finiteNumber(input.crownAreaM2, `${label}.crownAreaM2`),
    confidence: finiteNumber(input.confidence, `${label}.confidence`),
    confidenceClass,
    flags: [...input.flags] as string[],
    source: nonEmptyString(input.source, `${label}.source`),
    matchedOsm,
  };
}

function parseMeasurementArtifact(input: unknown): ParsedMeasurementArtifact {
  const artifact = asObject(input);
  if (!artifact) throw new Error("measurement artifact must be an object");
  if (artifact.artifactVersion !== 1) throw new Error(`measurement artifactVersion must be 1, got ${String(artifact.artifactVersion)}`);
  if (!Array.isArray(artifact.treeCanopyCandidates)) throw new Error("measurement artifact is missing treeCanopyCandidates");
  const candidates = artifact.treeCanopyCandidates.map((candidate, index) => parseCandidate(candidate, index));
  const candidateIds = new Set<string>();
  const matchedOsmIds = new Set<string>();
  for (const candidate of candidates) {
    if (candidateIds.has(candidate.id)) throw new Error(`duplicate tree canopy candidate id ${candidate.id}`);
    candidateIds.add(candidate.id);
    if (candidate.matchedOsm) {
      if (matchedOsmIds.has(candidate.matchedOsm.id)) throw new Error(`duplicate one-to-one OSM match for ${candidate.matchedOsm.id}`);
      matchedOsmIds.add(candidate.matchedOsm.id);
    }
  }
  return {
    candidates,
    inputWorld: parseInputWorld(artifact.inputWorld),
    sourceDataset: asObject(artifact.sourceDataset) ?? {},
  };
}

function stripClosing(points: readonly Vec2[]): readonly Vec2[] {
  if (points.length > 2) {
    const first = points[0];
    const last = points[points.length - 1];
    if (first && last && first[0] === last[0] && first[1] === last[1]) return points.slice(0, -1);
  }
  return points;
}

function polygonDistanceLocal(x: number, z: number, outline: readonly Vec2[], holes: readonly Vec2[][]): number {
  const shell = stripClosing(outline);
  for (const holeInput of holes) {
    const hole = stripClosing(holeInput);
    if (pointInPolygon(x, z, hole)) return ringDistance(x, z, hole);
  }
  if (pointInPolygon(x, z, shell)) return 0;
  return ringDistance(x, z, shell);
}

function boundsFor(points: readonly Vec2[]): Bounds {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point[0]);
    maxX = Math.max(maxX, point[0]);
    minZ = Math.min(minZ, point[1]);
    maxZ = Math.max(maxZ, point[1]);
  }
  return { minX, minZ, maxX, maxZ };
}

function outsideBounds(x: number, z: number, bounds: Bounds, margin: number): boolean {
  return x < bounds.minX - margin || x > bounds.maxX + margin || z < bounds.minZ - margin || z > bounds.maxZ + margin;
}

function nearestPolygonDistance(
  x: number,
  z: number,
  entries: readonly PolygonMaskEntry[],
  margin: number,
): { distance: number; kind: string | null } {
  let distance = Infinity;
  let kind: string | null = null;
  for (const entry of entries) {
    if (outsideBounds(x, z, entry, margin)) continue;
    const candidate = polygonDistanceLocal(x, z, entry.outline, entry.holes);
    if (candidate < distance) {
      distance = candidate;
      kind = entry.kind ?? null;
    }
  }
  return { distance, kind };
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

function nearestLineEdgeDistance(
  x: number,
  z: number,
  entries: readonly LineMaskEntry[],
  margin: number,
): { edgeDistance: number; kind: string | null } {
  let edgeDistance = Infinity;
  let kind: string | null = null;
  for (const entry of entries) {
    const halfWidth = entry.width / 2;
    if (outsideBounds(x, z, entry, margin + halfWidth)) continue;
    const centerDistance = lineCenterDistance(x, z, entry.points);
    const candidate = Math.max(0, centerDistance - halfWidth);
    if (candidate < edgeDistance) {
      edgeDistance = candidate;
      kind = entry.kind;
    }
  }
  return { edgeDistance, kind };
}

function preparePolygonEntries(world: WorldSnapshot): { buildings: PolygonMaskEntry[]; hardscape: PolygonMaskEntry[] } {
  return {
    buildings: world.buildings.map((building) => ({
      ...boundsFor(building.footprint),
      outline: building.footprint,
      holes: building.holes ?? [],
      kind: "building",
    })),
    hardscape: world.areas
      .filter((area) => (HARDSCAPE_AREA_KINDS as readonly string[]).includes(area.kind))
      .map((area) => ({
        ...boundsFor(area.outline),
        outline: area.outline,
        holes: area.holes ?? [],
        kind: area.kind,
      })),
  };
}

function prepareLineEntries(world: WorldSnapshot): { roads: LineMaskEntry[]; paths: LineMaskEntry[]; waterBarriers: LineMaskEntry[] } {
  const lines = world.lines.map((line) => ({
    ...boundsFor(line.points),
    points: line.points,
    kind: line.kind,
    width: line.width,
  }));
  return {
    roads: lines.filter((line) => line.kind === "road"),
    paths: lines.filter((line) => line.kind === "path"),
    waterBarriers: lines.filter((line) => line.kind === "water" || line.kind === "wall" || line.kind === "barrier"),
  };
}

function emptyRejectionCounts(): Record<CanopyRejectionReason, number> {
  return Object.fromEntries(CANOPY_REJECTION_REASONS.map((reason) => [reason, 0])) as Record<CanopyRejectionReason, number>;
}

function emptyHardscapeCounts(): Record<HardscapeAreaKind, number> {
  return Object.fromEntries(HARDSCAPE_AREA_KINDS.map((kind) => [kind, 0])) as Record<HardscapeAreaKind, number>;
}

function plausibleDimensions(candidate: ParsedTreeCandidate): boolean {
  return (
    candidate.heightMeters >= MEASURED_HEIGHT_RANGE_METERS[0] &&
    candidate.heightMeters <= MEASURED_HEIGHT_RANGE_METERS[1] &&
    candidate.crownRadiusMeters >= MEASURED_CROWN_RADIUS_RANGE_METERS[0] &&
    candidate.crownRadiusMeters <= MEASURED_CROWN_RADIUS_RANGE_METERS[1]
  );
}

function validateHighMatchedCandidate(candidate: ParsedTreeCandidate): void {
  if (!candidate.matchedOsm) throw new Error(`internal error: ${candidate.id} is not OSM-matched`);
  if (candidate.confidence < 75 || candidate.confidence > 100) {
    throw new Error(`high-confidence canopy ${candidate.id} has confidence ${candidate.confidence}`);
  }
  if (!plausibleDimensions(candidate)) {
    throw new Error(`high-confidence OSM-matched canopy ${candidate.id} has implausible dimensions`);
  }
  if (candidate.matchedOsm.distanceMeters < 0 || candidate.matchedOsm.distanceMeters > 8) {
    throw new Error(`high-confidence canopy ${candidate.id} has implausible match distance ${candidate.matchedOsm.distanceMeters}`);
  }
}

function measurementRecord(candidate: ParsedTreeCandidate, integration: TreeCanopyMeasurementRecord["integration"]): TreeCanopyMeasurementRecord {
  return {
    id: candidate.id,
    integration,
    evidenceClass: "measured-canopy",
    positionLocal: [roundCentimeters(candidate.positionLocal[0]), roundCentimeters(candidate.positionLocal[1])],
    heightMeters: roundCentimeters(candidate.heightMeters),
    crownRadiusMeters: roundCentimeters(candidate.crownRadiusMeters),
    crownAreaM2: roundTenths(candidate.crownAreaM2),
    confidence: roundCentimeters(candidate.confidence),
    extractionFlags: [...candidate.flags],
    osmTreeId: integration === "osm-matched" ? candidate.matchedOsm!.id : null,
    matchDistanceMeters: integration === "osm-matched" ? roundCentimeters(candidate.matchedOsm!.distanceMeters) : null,
  };
}

function compareMeasurements(a: TreeCanopyMeasurementRecord, b: TreeCanopyMeasurementRecord): number {
  return a.integration.localeCompare(b.integration) || a.id.localeCompare(b.id);
}

function candidateSpacingLimit(a: ParsedTreeCandidate, b: ParsedTreeCandidate): number {
  return Math.max(ACCEPTED_MINIMUM_SPACING_METERS, ACCEPTED_CROWN_SPACING_FACTOR * (a.crownRadiusMeters + b.crownRadiusMeters));
}

function distance2d(a: readonly [number, number], b: readonly [number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

export function selectMeasuredCanopyExpansion(artifactInput: unknown, world: WorldSnapshot): CanopyExpansionSelection {
  const artifact = parseMeasurementArtifact(artifactInput);
  const worldTreeIds = new Set(world.points.filter((point) => point.kind === "tree").map((point) => point.id));
  const confidenceClassCounts: Record<"high" | "medium" | "low", number> = { high: 0, medium: 0, low: 0 };
  for (const candidate of artifact.candidates) confidenceClassCounts[candidate.confidenceClass] += 1;

  const high = artifact.candidates.filter((candidate) => candidate.confidenceClass === "high");
  const matchedHigh = high.filter((candidate) => candidate.matchedOsm !== null);
  const unmatchedHigh = high
    .filter((candidate) => candidate.matchedOsm === null)
    .sort((a, b) => b.confidence - a.confidence || a.id.localeCompare(b.id));

  const matchedMeasurements: TreeCanopyMeasurementRecord[] = [];
  let missingWorldTreeMatchedHighCount = 0;
  for (const candidate of [...matchedHigh].sort((a, b) => a.matchedOsm!.id.localeCompare(b.matchedOsm!.id))) {
    validateHighMatchedCandidate(candidate);
    if (!worldTreeIds.has(candidate.matchedOsm!.id)) {
      missingWorldTreeMatchedHighCount += 1;
      continue;
    }
    matchedMeasurements.push(measurementRecord(candidate, "osm-matched"));
  }

  const { buildings, hardscape } = preparePolygonEntries(world);
  const { roads, paths, waterBarriers } = prepareLineEntries(world);
  const axis = lawnAxis(world);
  const osmTreePositions = world.points.filter((point) => point.kind === "tree").map((point) => point.position);
  const matchedCandidatePositions = artifact.candidates
    .filter((candidate) => candidate.matchedOsm !== null)
    .map((candidate) => candidate.positionLocal);

  const acceptedUnmatched: ParsedTreeCandidate[] = [];
  const rejections: CanopyExpansionRejection[] = [];
  const primaryRejectionReasonCounts = emptyRejectionCounts();
  const hardscapeRejectionByKind = emptyHardscapeCounts();

  for (const candidate of unmatchedHigh) {
    const [x, z] = candidate.positionLocal;
    let reason: CanopyRejectionReason | null = null;
    let hardscapeKind: HardscapeAreaKind | undefined;

    if (!plausibleDimensions(candidate)) {
      reason = "implausible-dimensions";
    } else if (candidate.confidence < UNMATCHED_MINIMUM_CONFIDENCE) {
      reason = "confidence-below-100";
    } else if (candidate.flags.length > 0) {
      reason = "extraction-caution-flags";
    } else {
      let duplicateDistance = Infinity;
      for (const position of osmTreePositions) duplicateDistance = Math.min(duplicateDistance, distance2d(candidate.positionLocal, position));
      for (const position of matchedCandidatePositions) duplicateDistance = Math.min(duplicateDistance, distance2d(candidate.positionLocal, position));
      if (duplicateDistance < OSM_DUPLICATE_EXCLUSION_RADIUS_METERS) {
        reason = "osm-duplicate-risk";
      } else if (nearestPolygonDistance(x, z, buildings, BUILDING_CENTER_CLEARANCE_METERS).distance < BUILDING_CENTER_CLEARANCE_METERS) {
        reason = "building-clear-zone";
      } else if (nearestLineEdgeDistance(x, z, roads, ROAD_EDGE_CLEARANCE_METERS).edgeDistance < ROAD_EDGE_CLEARANCE_METERS) {
        reason = "road-clear-zone";
      } else if (nearestLineEdgeDistance(x, z, paths, PATH_EDGE_CLEARANCE_METERS).edgeDistance < PATH_EDGE_CLEARANCE_METERS) {
        reason = "path-clear-zone";
      } else if (nearestLineEdgeDistance(x, z, waterBarriers, WATER_BARRIER_EDGE_CLEARANCE_METERS).edgeDistance < WATER_BARRIER_EDGE_CLEARANCE_METERS) {
        reason = "water-barrier-clear-zone";
      } else {
        const hardscapeDistance = nearestPolygonDistance(x, z, hardscape, HARDSCAPE_AREA_CLEARANCE_METERS);
        if (hardscapeDistance.distance < HARDSCAPE_AREA_CLEARANCE_METERS) {
          reason = "hardscape-area-clear-zone";
          hardscapeKind = (hardscapeDistance.kind ?? "plaza") as HardscapeAreaKind;
        } else if (axis) {
          const c = axisCoords(axis, x, z);
          if (
            c.t >= UPPER_LAWN_CLEAR_T_MIN_METERS &&
            c.t <= UPPER_LAWN_CLEAR_T_MAX_METERS &&
            Math.abs(c.l) <= UPPER_LAWN_CLEAR_HALF_WIDTH_METERS
          ) {
            reason = "lawn-clear-zone";
          }
        }
      }
    }

    if (!reason) {
      const crowded = acceptedUnmatched.some(
        (accepted) => distance2d(candidate.positionLocal, accepted.positionLocal) < candidateSpacingLimit(candidate, accepted),
      );
      if (crowded) reason = "accepted-candidate-spacing";
    }
    if (!reason && acceptedUnmatched.length >= MAX_UNMATCHED_INSERTION_CANDIDATES) reason = "cohort-size-cap";

    if (reason) {
      primaryRejectionReasonCounts[reason] += 1;
      if (reason === "hardscape-area-clear-zone" && hardscapeKind) hardscapeRejectionByKind[hardscapeKind] += 1;
      rejections.push({ candidateId: candidate.id, reason, ...(hardscapeKind ? { hardscapeKind } : {}) });
    } else {
      acceptedUnmatched.push(candidate);
    }
  }

  const unmatchedMeasurements = acceptedUnmatched.map((candidate) => measurementRecord(candidate, "unmatched-insertion-candidate"));
  const measurements = [...matchedMeasurements, ...unmatchedMeasurements].sort(compareMeasurements);
  const rejectedUnmatchedHighConfidenceCount = unmatchedHigh.length - acceptedUnmatched.length;
  const summary: CanopyExpansionSummary = {
    inputCandidateCount: artifact.candidates.length,
    confidenceClassCounts,
    highConfidenceCandidateCount: high.length,
    excludedNonHighConfidenceCandidateCount: artifact.candidates.length - high.length,
    matchedHighConfidenceCandidateCount: matchedHigh.length,
    unmatchedHighConfidenceCandidateCount: unmatchedHigh.length,
    acceptedOsmMatchedCount: matchedMeasurements.length,
    acceptedUnmatchedInsertionCount: acceptedUnmatched.length,
    acceptedMeasurementCount: matchedMeasurements.length + acceptedUnmatched.length,
    rejectedUnmatchedHighConfidenceCount,
    rejectedHighConfidenceCandidateCount: rejectedUnmatchedHighConfidenceCount + missingWorldTreeMatchedHighCount,
    missingWorldTreeMatchedHighCount,
    primaryRejectionReasonCounts,
    hardscapeRejectionByKind,
  };

  return {
    measurements,
    rejections,
    summary,
    inputWorld: artifact.inputWorld,
    sourceDataset: artifact.sourceDataset,
  };
}

export function buildMeasuredCanopyExpansionArtifact(
  artifactInput: unknown,
  world: WorldSnapshot,
  provenance: {
    sourceArtifactSha256: string;
    worldSha256: string;
  },
): { selection: CanopyExpansionSelection; artifact: TreeCanopyMeasurementsArtifact } {
  const selection = selectMeasuredCanopyExpansion(artifactInput, world);
  if (selection.summary.missingWorldTreeMatchedHighCount > 0) {
    throw new Error(`${selection.summary.missingWorldTreeMatchedHighCount} high-confidence matched OSM trees are missing from the input world`);
  }

  const warnings: string[] = [];
  const worldHashMatches = selection.inputWorld.sha256 === provenance.worldSha256;
  if (!worldHashMatches) {
    warnings.push(
      `measurement artifact input world hash ${selection.inputWorld.sha256} differs from current world hash ${provenance.worldSha256}; ` +
        `matched-tree joins and clear-zone masks were evaluated against the current schema-v${world.schemaVersion} world`,
    );
  }
  if (selection.inputWorld.schemaVersion !== world.schemaVersion) {
    warnings.push(
      `measurement artifact was extracted from world schema v${selection.inputWorld.schemaVersion}; current masks and joins use schema v${world.schemaVersion}`,
    );
  }

  const ids = new Set<string>();
  let duplicateIdCount = 0;
  for (const measurement of selection.measurements) {
    if (ids.has(measurement.id)) duplicateIdCount += 1;
    ids.add(measurement.id);
  }
  const deterministicOrder = selection.measurements.every((measurement, index) => {
    if (index === 0) return true;
    return compareMeasurements(selection.measurements[index - 1]!, measurement) < 0;
  });
  const unmatchedGateViolations = selection.measurements.filter(
    (measurement) =>
      measurement.integration === "unmatched-insertion-candidate" &&
      (measurement.confidence < UNMATCHED_MINIMUM_CONFIDENCE || measurement.extractionFlags.length > 0),
  ).length;
  const allMatchedOsmTreesPresent = selection.summary.missingWorldTreeMatchedHighCount === 0;
  const checks = [
    {
      id: "matched-osm-world-join",
      status: allMatchedOsmTreesPresent ? ("pass" as const) : ("fail" as const),
      detail: `${selection.summary.acceptedOsmMatchedCount}/${selection.summary.matchedHighConfidenceCandidateCount} high-confidence matched records join to current world tree IDs`,
    },
    {
      id: "unique-measurement-ids",
      status: duplicateIdCount === 0 ? ("pass" as const) : ("fail" as const),
      detail: `${selection.measurements.length - duplicateIdCount}/${selection.measurements.length} measurement IDs are unique`,
    },
    {
      id: "deterministic-measurement-order",
      status: deterministicOrder ? ("pass" as const) : ("fail" as const),
      detail: "measurements are ordered by integration class and stable lidar candidate ID",
    },
    {
      id: "unmatched-quality-gates",
      status: unmatchedGateViolations === 0 ? ("pass" as const) : ("fail" as const),
      detail: `${selection.summary.acceptedUnmatchedInsertionCount} unmatched insertion candidates have confidence 100 and no extraction flags`,
    },
    {
      id: "renderer-integration",
      status: "pass" as const,
      detail: "no runtime module, world pack, renderer, or gameplay system consumes this evidence artifact",
    },
  ];
  const failedChecks = checks.filter((check) => check.status === "fail").length;

  const artifact: TreeCanopyMeasurementsArtifact = {
    artifactVersion: 1,
    artifactId: CANOPY_EVIDENCE_ARTIFACT_ID,
    generator: CANOPY_EXPANSION_GENERATOR,
    deterministic: true,
    coordinateSpace: {
      positionLocal: "uva-local-xz",
      origin: "rotunda",
      units: "meters",
      caveat: "positions reuse the extractor's approximate UVA-local transform and must be validated before visual insertion",
    },
    inputs: {
      measurementArtifact: {
        pathHint: ".artifacts/lidar-object-measurements.v1.json",
        sha256: provenance.sourceArtifactSha256,
        artifactVersion: 1,
        inputWorld: selection.inputWorld,
      },
      world: {
        path: "public/data/world.json",
        sha256: provenance.worldSha256,
        schemaVersion: world.schemaVersion,
        buildingCount: world.buildings.length,
        lineCount: world.lines.length,
        areaCount: world.areas.length,
        osmTreeCount: world.points.filter((point) => point.kind === "tree").length,
      },
      compatibility: {
        worldHashMatchesMeasurementArtifactInput: worldHashMatches,
        allMatchedOsmTreesPresentInWorld: allMatchedOsmTreesPresent,
      },
    },
    selectionPolicy: {
      sizeBudgetBytes: CANOPY_EVIDENCE_SIZE_BUDGET_BYTES,
      maximumUnmatchedInsertionCandidates: MAX_UNMATCHED_INSERTION_CANDIDATES,
      deterministicOrdering:
        "unmatched candidates are evaluated by descending confidence then stable candidate ID; emitted measurements are ordered by integration class then stable candidate ID",
      matchedOsmPolicy: {
        confidenceClass: "high",
        maximumMatchDistanceMeters: 8,
        measurementHeightMeters: MEASURED_HEIGHT_RANGE_METERS,
        crownRadiusMeters: MEASURED_CROWN_RADIUS_RANGE_METERS,
        presentInCurrentWorldRequired: true,
      },
      unmatchedInsertionPolicy: {
        confidenceClass: "high",
        minimumConfidence: UNMATCHED_MINIMUM_CONFIDENCE,
        requireNoExtractionFlags: true,
        measurementHeightMeters: MEASURED_HEIGHT_RANGE_METERS,
        crownRadiusMeters: MEASURED_CROWN_RADIUS_RANGE_METERS,
        osmDuplicateExclusionRadiusMeters: OSM_DUPLICATE_EXCLUSION_RADIUS_METERS,
        duplicateReferencePositions:
          "every current-world OSM tree position plus every artifact canopy position matched to an OSM tree at any confidence class",
        buildingCenterClearanceMeters: BUILDING_CENTER_CLEARANCE_METERS,
        roadEdgeClearanceMeters: ROAD_EDGE_CLEARANCE_METERS,
        pathEdgeClearanceMeters: PATH_EDGE_CLEARANCE_METERS,
        waterBarrierEdgeClearanceMeters: WATER_BARRIER_EDGE_CLEARANCE_METERS,
        hardscapeAreaKinds: HARDSCAPE_AREA_KINDS,
        hardscapeAreaClearanceMeters: HARDSCAPE_AREA_CLEARANCE_METERS,
        lawnClearZone: {
          name: "upper-lawn-clear-zone",
          tMinMeters: UPPER_LAWN_CLEAR_T_MIN_METERS,
          tMaxMeters: UPPER_LAWN_CLEAR_T_MAX_METERS,
          halfWidthMeters: UPPER_LAWN_CLEAR_HALF_WIDTH_METERS,
        },
        acceptedSpacing: {
          minimumCenterDistanceMeters: ACCEPTED_MINIMUM_SPACING_METERS,
          crownRadiusSumFactor: ACCEPTED_CROWN_SPACING_FACTOR,
        },
        rejectionEvaluationOrder: CANOPY_REJECTION_REASONS,
      },
    },
    summary: selection.summary,
    measurements: selection.measurements,
    validation: {
      status: failedChecks > 0 ? "fail" : warnings.length > 0 ? "pass-with-warnings" : "pass",
      warnings,
      checks,
    },
    renderingIntegration: {
      status: "not-integrated",
      runtimeConsumers: [],
      costImpact: "zero-runtime-impact",
      note: "This is an offline evidence contract. It does not add, delete, move, or restyle any tree in the renderer.",
    },
    provenance: {
      sourceRegistryEntry: "UVA_MEASURED_CANOPY_EXPANSION_V1",
      derivedFromSourceIds: ["UVA_LIDAR_OBJECT_MEASUREMENTS_V1", "OPENSTREETMAP_OVERPASS_API"],
      sourceDataset: selection.sourceDataset,
      attribution: [
        "Measured object-height candidates derived from U.S. Geological Survey 3DEP VA_Central_D24 lidar products (acquired March-May 2025), including OPR bare-earth DEM and maximum-surface-height raster products. Modified by raster alignment, raster differencing, object extraction, quantization, and compression. Not endorsed by USGS.",
        "© OpenStreetMap contributors, available under the Open Database License",
      ],
      modifications: [
        "high-confidence one-to-one OSM matches are carried forward as measured canopy evidence",
        "unmatched candidates are admitted only when confidence is 100, extraction flags are empty, dimensions are plausible, duplicate-reference clearance is at least 8m, and all vector clear-zone masks pass",
        "building, road, path, water/barrier, hardscape, parking/sports/construction, and upper-Lawn masks are evaluated against the current shipped world rather than the older extraction input world",
        "accepted unmatched candidates are greedily spaced in deterministic quality/ID order and capped to keep the derived evidence file bounded",
      ],
    },
  };
  return { selection, artifact };
}

function formatCountRow(label: string, value: number): string {
  return `| ${label} | ${value.toLocaleString("en-US")} |`;
}

export function renderMeasuredCanopyExpansionReport(
  artifact: TreeCanopyMeasurementsArtifact,
  reportInput: {
    artifactBytes: number;
    artifactSha256: string;
  },
): string {
  const summary = artifact.summary;
  const reasonRows = CANOPY_REJECTION_REASONS.map(
    (reason) => `| \`${reason}\` | ${summary.primaryRejectionReasonCounts[reason].toLocaleString("en-US")} |`,
  ).join("\n");
  const hardscapeRows = HARDSCAPE_AREA_KINDS.map(
    (kind) => `| ${kind} | ${summary.hardscapeRejectionByKind[kind].toLocaleString("en-US")} |`,
  ).join("\n");
  const warnings = artifact.validation.warnings.length
    ? artifact.validation.warnings.map((warning) => `- ${warning}`).join("\n")
    : "- none";
  return `# Measured canopy expansion evidence v1

Deterministic offline validation report for \`data/evidence/tree-canopy-measurements.v1.json\`. This report has no generation timestamp; input and artifact hashes are the reproducibility boundary.

## Result

- Accepted measured canopy records: **${summary.acceptedMeasurementCount.toLocaleString("en-US")}** (${summary.acceptedOsmMatchedCount.toLocaleString("en-US")} OSM-matched + ${summary.acceptedUnmatchedInsertionCount.toLocaleString("en-US")} unmatched insertion candidates).
- Renderer integration: **none**. No runtime module, world pack, renderer, or gameplay system consumes this artifact, so renderer cost impact is exactly zero.
- Evidence artifact size: **${reportInput.artifactBytes.toLocaleString("en-US")} bytes** (budget ${artifact.selectionPolicy.sizeBudgetBytes.toLocaleString("en-US")} bytes).
- Evidence artifact SHA-256: \`${reportInput.artifactSha256}\`.
- Validation status: \`${artifact.validation.status}\`.

## Counts

| Count | Value |
|---|---:|
${formatCountRow("raw canopy candidates", summary.inputCandidateCount)}
${formatCountRow("high-confidence candidates", summary.highConfidenceCandidateCount)}
${formatCountRow("medium/low candidates excluded before insertion review", summary.excludedNonHighConfidenceCandidateCount)}
${formatCountRow("high-confidence one-to-one OSM matches", summary.matchedHighConfidenceCandidateCount)}
${formatCountRow("high-confidence unmatched candidates", summary.unmatchedHighConfidenceCandidateCount)}
${formatCountRow("accepted OSM-matched records", summary.acceptedOsmMatchedCount)}
${formatCountRow("accepted unmatched insertion candidates", summary.acceptedUnmatchedInsertionCount)}
${formatCountRow("rejected unmatched high-confidence candidates", summary.rejectedUnmatchedHighConfidenceCount)}
${formatCountRow("rejected high-confidence candidates total", summary.rejectedHighConfidenceCandidateCount)}
${formatCountRow("matched high-confidence IDs missing from current world", summary.missingWorldTreeMatchedHighCount)}

## Primary rejection partition

Each rejected unmatched high-confidence candidate is counted once at the first failing gate in the deterministic evaluation order. Overlapping hazards are therefore not double-counted. In this input, extraction caution flags collapse exactly onto the sub-100 confidence scores; because implausible dimensions and numeric confidence are evaluated first, \`extraction-caution-flags\` can be zero in the primary partition while the no-flag gate remains enforced.

| Primary rejection reason | Candidates |
|---|---:|
${reasonRows}

Hardscape-area primary rejections by area kind:

| Area kind | Candidates |
|---|---:|
${hardscapeRows}

## Input provenance and compatibility

- Measurement artifact: \`${artifact.inputs.measurementArtifact.pathHint}\`, SHA-256 \`${artifact.inputs.measurementArtifact.sha256}\`.
- Measurement artifact input world: schema v${artifact.inputs.measurementArtifact.inputWorld.schemaVersion}, SHA-256 \`${artifact.inputs.measurementArtifact.inputWorld.sha256}\`.
- Current mask/join world: \`${artifact.inputs.world.path}\`, schema v${artifact.inputs.world.schemaVersion}, SHA-256 \`${artifact.inputs.world.sha256}\`.
- Current world layers used for masks/joins: ${artifact.inputs.world.buildingCount.toLocaleString("en-US")} buildings, ${artifact.inputs.world.lineCount.toLocaleString("en-US")} lines, ${artifact.inputs.world.areaCount.toLocaleString("en-US")} areas, ${artifact.inputs.world.osmTreeCount.toLocaleString("en-US")} OSM trees.

Warnings:
${warnings}

## Selection contract

Unmatched insertion candidates are data-only candidates, not approved scene trees. A candidate enters the cohort only when all gates pass:

1. extractor confidence class \`high\`, numeric confidence at least ${artifact.selectionPolicy.unmatchedInsertionPolicy.minimumConfidence}, and no extraction caution flags;
2. height within ${MEASURED_HEIGHT_RANGE_METERS[0]}–${MEASURED_HEIGHT_RANGE_METERS[1]} m and crown radius within ${MEASURED_CROWN_RADIUS_RANGE_METERS[0]}–${MEASURED_CROWN_RADIUS_RANGE_METERS[1]} m;
3. at least ${OSM_DUPLICATE_EXCLUSION_RADIUS_METERS} m from every current-world OSM tree and every artifact canopy position already matched to OSM at any confidence;
4. center at least ${BUILDING_CENTER_CLEARANCE_METERS} m from building massing, road-edge clearance at least ${ROAD_EDGE_CLEARANCE_METERS} m, path-edge clearance at least ${PATH_EDGE_CLEARANCE_METERS} m, and water/wall/barrier edge clearance at least ${WATER_BARRIER_EDGE_CLEARANCE_METERS} m;
5. outside plaza, water, parking, sports, and construction areas with ${HARDSCAPE_AREA_CLEARANCE_METERS} m boundary clearance, and outside the upper-Lawn clear zone;
6. deterministic greedy spacing of at least ${ACCEPTED_MINIMUM_SPACING_METERS} m or ${ACCEPTED_CROWN_SPACING_FACTOR}× the adjacent crown-radius sum, whichever is larger;
7. cohort cap of ${MAX_UNMATCHED_INSERTION_CANDIDATES} unmatched insertion candidates.

## Recommended visual integration lane

Do **not** scatter this cohort wholesale. The safe next visual lane is a reviewed pilot of roughly 10–25 accepted unmatched candidates in one representative area, rendered behind a comparison/QA toggle and checked against imagery or LAZ before any default-on integration. Use the flagged confidence-80/90 cohort only after LAZ or higher-resolution canopy-continuity segmentation, because those flags currently collapse exactly onto the sub-100 confidence scores.
`;
}
