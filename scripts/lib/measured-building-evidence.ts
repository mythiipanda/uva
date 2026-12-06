import type { Vec2, WorldBuilding, WorldSnapshot } from "../../src/types/world";

export const MEASURED_BUILDING_EVIDENCE_VERSION = 3;
export const ENGINEERING_COHORT_BOUNDS = {
  minX: -780,
  maxX: -330,
  minZ: 230,
  maxZ: 445,
} as const;
export const CENTRAL_ACADEMIC_COHORT_BOUNDS = {
  minX: -285,
  maxX: 145,
  minZ: -410,
  maxZ: 475,
} as const;
export const MONROE_HILL_COHORT_BOUNDS = {
  minX: -406,
  maxX: -330,
  minZ: -20,
  maxZ: 225,
} as const;
export const CORNER_ORDINARY_FABRIC_COHORT_BOUNDS = {
  minX: 210,
  maxX: 470,
  minZ: -225,
  maxZ: 210,
} as const;
export const COMMERCE_MEASURED_HEIGHT_BUILDING_IDS = [
  "w44528563",
  "w1290085119",
  "w1290085120",
] as const;
export const COMMERCE_COMPLEX_MASSING_BUILDING_IDS = [
  "w341343965",
] as const;
export const BRANDON_MEASURED_HEIGHT_BUILDING_IDS = [
  "w44528357",
] as const;
export const BRANDON_COMPLEX_MASSING_BUILDING_IDS = [
  "w1316238491",
  "w1316238492",
  "w856078339",
] as const;
export const MCCORMICK_MEASURED_HEIGHT_BUILDING_IDS = [
  "w338429403",
  "w44528132",
  "w44528094",
] as const;
export const MEASURED_HEIGHT_COMPACTNESS_LIMIT_M = 8;
export const CENTRAL_MEASURED_HEIGHT_COMPACTNESS_LIMIT_M = 6;
export const COMMERCE_MEASURED_HEIGHT_COMPACTNESS_LIMIT_M = 12;
export const FLAT_ROOFPLATE_MEDIAN_GAP_LIMIT_M = 2.5;

export type MeasuredHeightTarget = "roofplate" | "peak";
export type CentralMeasuredCohort = "central-academic" | "monroe-hill" | "corner-ordinary-fabric";

export interface MeasuredBuildingHeightEvidence {
  buildingId: string;
  heightMeters: number;
  target: MeasuredHeightTarget;
  confidence: number;
  measuredRoofMeters: number;
  measuredPeakMeters: number;
  proceduralRiseMeters: number;
  compactnessMeters: number;
}

interface ArtifactQuantiles {
  q10: number;
  q50: number;
  q98: number;
}

interface ArtifactBuildingRecord {
  id: string;
  kind: string;
  roof: string;
  landmarkId?: string;
  packedHeightMeters: number;
  status: string;
  sampleCount?: number;
  validFraction?: number;
  negativeFraction?: number;
  confidence: number;
  flags?: string[];
  quantiles?: ArtifactQuantiles;
  estimatedHeights?: {
    roofMeters: number;
    peakMeters: number;
  };
  recommendation?: {
    kind: string;
  };
}

export interface LidarObjectMeasurementArtifact {
  artifactVersion?: number;
  deterministic?: boolean;
  inputWorld?: { sha256?: string };
  buildings?: ArtifactBuildingRecord[];
}

export function parseLidarBuildingMeasurementArtifact(input: unknown): LidarObjectMeasurementArtifact {
  if (typeof input !== "object" || input === null) throw new Error("lidar object measurement artifact must be an object");
  const artifact = input as LidarObjectMeasurementArtifact;
  if (artifact.artifactVersion !== 1) throw new Error(`lidar object measurement artifactVersion must be 1, got ${String(artifact.artifactVersion)}`);
  if (artifact.deterministic !== true) throw new Error("lidar object measurement artifact must be deterministic");
  if (!Array.isArray(artifact.buildings)) throw new Error("lidar object measurement artifact is missing buildings");
  for (const [index, record] of artifact.buildings.entries()) {
    if (typeof record.id !== "string" || record.id.length === 0) throw new Error(`buildings[${index}] is missing id`);
    if (typeof record.status !== "string") throw new Error(`buildings[${index}] is missing status`);
    if (typeof record.confidence !== "number") throw new Error(`buildings[${index}] is missing numeric confidence`);
  }
  return artifact;
}

export interface EvidenceRejectionSummary {
  outsideCohort: number;
  notUseMeasured: number;
  confidenceBelow100: number;
  landmark: number;
  unsupportedKind: number;
  unsupportedRoof: number;
  missingWorldBuilding: number;
  missingMeasurement: number;
  weakSamples: number;
  compactness: number;
  flatRoofplateGap: number;
  duplicateFootprint: number;
  complexMassing: number;
}

export interface HeightErrorMetrics {
  count: number;
  beforeMedianAbsMeters: number;
  beforeP90AbsMeters: number;
  afterMedianAbsMeters: number;
  afterP90AbsMeters: number;
  medianDeltaMeters: number;
  p90DeltaMeters: number;
  maxAfterAbsMeters: number;
}

export interface CentralMeasuredEvidenceCohortSelection {
  boundedCandidateCount: number;
  integratedBuildingCount: number;
  integratedBuildingIds: string[];
  integratedCohorts: Record<CentralMeasuredCohort, string[]>;
  rejectionSummary: EvidenceRejectionSummary;
  errorMetrics: HeightErrorMetrics;
}

export interface MeasuredBuildingEvidenceSelection {
  entries: MeasuredBuildingHeightEvidence[];
  measuredInputCount: number;
  useMeasuredInputCount: number;
  boundedCandidateCount: number;
  rejectionSummary: EvidenceRejectionSummary;
  errorMetrics: HeightErrorMetrics;
  centralExpansion: CentralMeasuredEvidenceCohortSelection;
}

function quantize(value: number, quantum = 0.1): number {
  return Number((Math.round(value / quantum) * quantum).toFixed(6));
}

function ringCenter(footprint: readonly Vec2[]): { cx: number; cz: number } {
  let x = 0;
  let z = 0;
  for (const point of footprint) {
    x += point[0];
    z += point[1];
  }
  return { cx: x / Math.max(1, footprint.length), cz: z / Math.max(1, footprint.length) };
}

function ringBounds(footprint: readonly Vec2[]): { minX: number; maxX: number; minZ: number; maxZ: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of footprint) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  return { minX, maxX, minZ, maxZ };
}

export function approximateHalfWidth(footprint: readonly Vec2[]): number {
  const bounds = ringBounds(footprint);
  return Math.min(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) / 2;
}

function footprintArea(footprint: readonly Vec2[]): number {
  let sum = 0;
  for (let index = 0; index < footprint.length; index += 1) {
    const a = footprint[index]!;
    const b = footprint[(index + 1) % footprint.length]!;
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum / 2);
}

function inEngineeringCohort(center: { cx: number; cz: number }): boolean {
  return (
    center.cx >= ENGINEERING_COHORT_BOUNDS.minX &&
    center.cx <= ENGINEERING_COHORT_BOUNDS.maxX &&
    center.cz >= ENGINEERING_COHORT_BOUNDS.minZ &&
    center.cz <= ENGINEERING_COHORT_BOUNDS.maxZ
  );
}

function inBounds(center: { cx: number; cz: number }, bounds: { minX: number; maxX: number; minZ: number; maxZ: number }): boolean {
  return center.cx >= bounds.minX && center.cx <= bounds.maxX && center.cz >= bounds.minZ && center.cz <= bounds.maxZ;
}

function centralSpatialCohort(center: { cx: number; cz: number }): CentralMeasuredCohort | null {
  if (inBounds(center, CENTRAL_ACADEMIC_COHORT_BOUNDS)) return "central-academic";
  if (inBounds(center, MONROE_HILL_COHORT_BOUNDS)) return "monroe-hill";
  if (inBounds(center, CORNER_ORDINARY_FABRIC_COHORT_BOUNDS)) return "corner-ordinary-fabric";
  return null;
}

function priorMeasuredCohort(building: WorldBuilding, center: { cx: number; cz: number }): boolean {
  return (
    inEngineeringCohort(center) ||
    (COMMERCE_MEASURED_HEIGHT_BUILDING_IDS as readonly string[]).includes(building.id) ||
    (COMMERCE_COMPLEX_MASSING_BUILDING_IDS as readonly string[]).includes(building.id) ||
    (BRANDON_MEASURED_HEIGHT_BUILDING_IDS as readonly string[]).includes(building.id) ||
    (BRANDON_COMPLEX_MASSING_BUILDING_IDS as readonly string[]).includes(building.id) ||
    (MCCORMICK_MEASURED_HEIGHT_BUILDING_IDS as readonly string[]).includes(building.id)
  );
}

function centralExpansionCohort(building: WorldBuilding, center: { cx: number; cz: number }): CentralMeasuredCohort | null {
  if (priorMeasuredCohort(building, center)) return null;
  return centralSpatialCohort(center);
}

function inMeasuredCohort(building: WorldBuilding, center: { cx: number; cz: number }): boolean {
  return priorMeasuredCohort(building, center) || centralSpatialCohort(center) !== null;
}

function commerceMeasuredHeightRecord(record: ArtifactBuildingRecord): boolean {
  return (COMMERCE_MEASURED_HEIGHT_BUILDING_IDS as readonly string[]).includes(record.id);
}

function brandonMeasuredHeightRecord(record: ArtifactBuildingRecord): boolean {
  return (BRANDON_MEASURED_HEIGHT_BUILDING_IDS as readonly string[]).includes(record.id);
}

function mccormickMeasuredHeightRecord(record: ArtifactBuildingRecord): boolean {
  return (MCCORMICK_MEASURED_HEIGHT_BUILDING_IDS as readonly string[]).includes(record.id);
}

function brandonCohortRecord(record: ArtifactBuildingRecord): boolean {
  return (
    brandonMeasuredHeightRecord(record) ||
    (BRANDON_COMPLEX_MASSING_BUILDING_IDS as readonly string[]).includes(record.id)
  );
}

function complexMassingRecord(record: ArtifactBuildingRecord, building?: WorldBuilding): boolean {
  const flags = new Set(record.flags ?? []);
  return (
    (COMMERCE_COMPLEX_MASSING_BUILDING_IDS as readonly string[]).includes(record.id) ||
    (BRANDON_COMPLEX_MASSING_BUILDING_IDS as readonly string[]).includes(record.id) ||
    flags.has("holes-or-courtyard") ||
    flags.has("large-or-merged-footprint") ||
    (building?.holes?.length ?? 0) > 0
  );
}

function measurementRoofKind(record: ArtifactBuildingRecord): string {
  return brandonMeasuredHeightRecord(record) ? "flat" : record.roof;
}

function pitchedRoofKind(roof: WorldBuilding["roof"] | string): boolean {
  return roof === "hipped" || roof === "gabled" || roof === "custom";
}

export function proceduralRoofRise(wallHeightMeters: number, halfWidthMeters: number): number {
  return Math.min(halfWidthMeters * 0.42, wallHeightMeters * 0.45, 5.5);
}

export function representativeMeasuredHeight(wallHeightMeters: number, roof: string, halfWidthMeters: number): number {
  return pitchedRoofKind(roof) ? wallHeightMeters + proceduralRoofRise(wallHeightMeters, halfWidthMeters) : wallHeightMeters;
}

export function solveMeasuredWallHeight(input: {
  roof: string;
  roofMeters: number;
  peakMeters: number;
  halfWidthMeters: number;
}): { heightMeters: number; target: MeasuredHeightTarget; proceduralRiseMeters: number } {
  if (input.roof === "flat" || input.roof === "dome") {
    const heightMeters = quantize(input.roofMeters);
    return { heightMeters, target: "roofplate", proceduralRiseMeters: 0 };
  }
  if (!pitchedRoofKind(input.roof)) throw new Error(`unsupported measured roof kind ${input.roof}`);

  let low = 1.5;
  let high = Math.max(2, input.peakMeters);
  for (let iteration = 0; iteration < 48; iteration += 1) {
    const mid = (low + high) / 2;
    const peak = mid + proceduralRoofRise(mid, input.halfWidthMeters);
    if (peak < input.peakMeters) low = mid;
    else high = mid;
  }
  const heightMeters = Math.max(1.5, quantize((low + high) / 2));
  return {
    heightMeters,
    target: "peak",
    proceduralRiseMeters: proceduralRoofRise(heightMeters, input.halfWidthMeters),
  };
}

function percentileSorted(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return Number.NaN;
  const position = (sorted.length - 1) * q;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const low = sorted[lower]!;
  const high = sorted[upper]!;
  return lower === upper ? low : low + (high - low) * (position - lower);
}

function errorMetrics(rows: readonly { beforeAbsMeters: number; afterAbsMeters: number }[]): HeightErrorMetrics {
  const before = rows.map((row) => row.beforeAbsMeters).sort((a, b) => a - b);
  const after = rows.map((row) => row.afterAbsMeters).sort((a, b) => a - b);
  const beforeMedian = percentileSorted(before, 0.5);
  const beforeP90 = percentileSorted(before, 0.9);
  const afterMedian = percentileSorted(after, 0.5);
  const afterP90 = percentileSorted(after, 0.9);
  return {
    count: rows.length,
    beforeMedianAbsMeters: quantize(beforeMedian, 0.01),
    beforeP90AbsMeters: quantize(beforeP90, 0.01),
    afterMedianAbsMeters: quantize(afterMedian, 0.01),
    afterP90AbsMeters: quantize(afterP90, 0.01),
    medianDeltaMeters: quantize(beforeMedian - afterMedian, 0.01),
    p90DeltaMeters: quantize(beforeP90 - afterP90, 0.01),
    maxAfterAbsMeters: quantize(after[after.length - 1] ?? 0, 0.01),
  };
}

function emptyRejections(): EvidenceRejectionSummary {
  return {
    outsideCohort: 0,
    notUseMeasured: 0,
    confidenceBelow100: 0,
    landmark: 0,
    unsupportedKind: 0,
    unsupportedRoof: 0,
    missingWorldBuilding: 0,
    missingMeasurement: 0,
    weakSamples: 0,
    compactness: 0,
    flatRoofplateGap: 0,
    duplicateFootprint: 0,
    complexMassing: 0,
  };
}

function nearDuplicateFootprint(a: WorldBuilding, b: WorldBuilding): boolean {
  const centerA = ringCenter(a.footprint);
  const centerB = ringCenter(b.footprint);
  if (Math.hypot(centerA.cx - centerB.cx, centerA.cz - centerB.cz) > 1) return false;
  const areaA = footprintArea(a.footprint);
  const areaB = footprintArea(b.footprint);
  const ratio = Math.min(areaA, areaB) / Math.max(areaA, areaB);
  if (ratio < 0.95) return false;
  const boundsA = ringBounds(a.footprint);
  const boundsB = ringBounds(b.footprint);
  const overlapX = Math.max(0, Math.min(boundsA.maxX, boundsB.maxX) - Math.max(boundsA.minX, boundsB.minX));
  const overlapZ = Math.max(0, Math.min(boundsA.maxZ, boundsB.maxZ) - Math.max(boundsA.minZ, boundsB.minZ));
  const overlapArea = overlapX * overlapZ;
  const boxA = Math.max(1, (boundsA.maxX - boundsA.minX) * (boundsA.maxZ - boundsA.minZ));
  const boxB = Math.max(1, (boundsB.maxX - boundsB.minX) * (boundsB.maxZ - boundsB.minZ));
  return overlapArea / Math.min(boxA, boxB) > 0.9;
}

export function selectMeasuredBuildingEvidence(artifact: LidarObjectMeasurementArtifact, world: WorldSnapshot): MeasuredBuildingEvidenceSelection {
  if (artifact.artifactVersion !== 1) throw new Error(`lidar object measurement artifactVersion must be 1, got ${String(artifact.artifactVersion)}`);
  if (artifact.deterministic !== true) throw new Error("lidar object measurement artifact must be deterministic");
  if (!Array.isArray(artifact.buildings)) throw new Error("lidar object measurement artifact is missing buildings");

  const rejectionSummary = emptyRejections();
  const centralRejectionSummary = emptyRejections();
  const buildingsById = new Map(world.buildings.map((building) => [building.id, building]));
  const entries: MeasuredBuildingHeightEvidence[] = [];
  const errors: Array<{ beforeAbsMeters: number; afterAbsMeters: number; centralExpansion: boolean }> = [];
  const acceptedBuildings: WorldBuilding[] = [];
  const centralCohortByBuildingId = new Map<string, CentralMeasuredCohort>();
  let measuredInputCount = 0;
  let useMeasuredInputCount = 0;
  let boundedCandidateCount = 0;
  let centralBoundedCandidateCount = 0;

  const reject = (key: keyof EvidenceRejectionSummary, centralCohort: CentralMeasuredCohort | null): void => {
    rejectionSummary[key] += 1;
    if (centralCohort !== null) centralRejectionSummary[key] += 1;
  };

  for (const record of artifact.buildings) {
    if (record.status !== "measured") continue;
    measuredInputCount += 1;
    if (record.recommendation?.kind !== "use-measured") continue;
    useMeasuredInputCount += 1;
    const building = buildingsById.get(record.id);
    if (!building) {
      rejectionSummary.missingWorldBuilding += 1;
      continue;
    }
    const center = ringCenter(building.footprint);
    const centralCohort = centralExpansionCohort(building, center);
    if (!inMeasuredCohort(building, center)) {
      reject("outsideCohort", centralCohort);
      continue;
    }
    boundedCandidateCount += 1;
    if (centralCohort !== null) centralBoundedCandidateCount += 1;
    if (complexMassingRecord(record, building)) {
      reject("complexMassing", centralCohort);
      continue;
    }
    if (record.confidence !== 100) {
      reject("confidenceBelow100", centralCohort);
      continue;
    }
    if (record.landmarkId !== undefined || building.landmarkId !== undefined) {
      reject("landmark", centralCohort);
      continue;
    }
    const supportedKind =
      record.kind === "academic" ||
      record.kind === "service" ||
      ((brandonCohortRecord(record) || mccormickMeasuredHeightRecord(record)) && record.kind === "residential") ||
      (centralCohort === "corner-ordinary-fabric" && (record.kind === "residential" || record.kind === "commercial" || record.kind === "other"));
    if (!supportedKind) {
      reject("unsupportedKind", centralCohort);
      continue;
    }
    const measurementRoof = measurementRoofKind(record);
    if (measurementRoof !== "flat" && !pitchedRoofKind(measurementRoof)) {
      reject("unsupportedRoof", centralCohort);
      continue;
    }
    const quantiles = record.quantiles;
    const estimated = record.estimatedHeights;
    if (!quantiles || !estimated) {
      reject("missingMeasurement", centralCohort);
      continue;
    }
    if ((record.sampleCount ?? 0) < 30 || (record.validFraction ?? 0) < 0.9 || (record.negativeFraction ?? 1) >= 0.02) {
      reject("weakSamples", centralCohort);
      continue;
    }
    const compactness = quantiles.q98 - quantiles.q10;
    const compactnessLimit = commerceMeasuredHeightRecord(record)
      ? COMMERCE_MEASURED_HEIGHT_COMPACTNESS_LIMIT_M
      : centralCohort !== null
      ? CENTRAL_MEASURED_HEIGHT_COMPACTNESS_LIMIT_M
      : MEASURED_HEIGHT_COMPACTNESS_LIMIT_M;
    if (compactness > compactnessLimit) {
      reject("compactness", centralCohort);
      continue;
    }
    if (measurementRoof === "flat" && estimated.roofMeters - quantiles.q50 > FLAT_ROOFPLATE_MEDIAN_GAP_LIMIT_M) {
      reject("flatRoofplateGap", centralCohort);
      continue;
    }

    const halfWidth = approximateHalfWidth(building.footprint);
    const solved = solveMeasuredWallHeight({
      roof: measurementRoof,
      roofMeters: estimated.roofMeters,
      peakMeters: estimated.peakMeters,
      halfWidthMeters: halfWidth,
    });
    const beforeRepresentative = representativeMeasuredHeight(record.packedHeightMeters, measurementRoof, halfWidth);
    const afterRepresentative = representativeMeasuredHeight(solved.heightMeters, measurementRoof, halfWidth);
    const measuredTarget = measurementRoof === "flat" ? estimated.roofMeters : estimated.peakMeters;
    errors.push({
      beforeAbsMeters: Math.abs(beforeRepresentative - measuredTarget),
      afterAbsMeters: Math.abs(afterRepresentative - measuredTarget),
      centralExpansion: centralCohort !== null,
    });
    entries.push({
      buildingId: record.id,
      heightMeters: quantize(solved.heightMeters),
      target: solved.target,
      confidence: record.confidence,
      measuredRoofMeters: estimated.roofMeters,
      measuredPeakMeters: estimated.peakMeters,
      proceduralRiseMeters: quantize(solved.proceduralRiseMeters, 0.01),
      compactnessMeters: quantize(compactness, 0.01),
    });
    if (centralCohort !== null) centralCohortByBuildingId.set(record.id, centralCohort);
    acceptedBuildings.push(building);
  }

  const duplicateIds = new Set<string>();
  for (let index = 0; index < acceptedBuildings.length; index += 1) {
    for (let other = index + 1; other < acceptedBuildings.length; other += 1) {
      const a = acceptedBuildings[index]!;
      const b = acceptedBuildings[other]!;
      if (!nearDuplicateFootprint(a, b)) continue;
      duplicateIds.add(a.id);
      duplicateIds.add(b.id);
    }
  }
  const filtered = entries.filter((entry) => !duplicateIds.has(entry.buildingId));
  rejectionSummary.duplicateFootprint = entries.length - filtered.length;
  centralRejectionSummary.duplicateFootprint = [...duplicateIds].filter((id) => centralCohortByBuildingId.has(id)).length;
  const filteredErrors = errors.filter((_, index) => !duplicateIds.has(entries[index]!.buildingId));
  filtered.sort((a, b) => a.buildingId.localeCompare(b.buildingId));
  const centralIntegratedBuildingIds = filtered
    .filter((entry) => centralCohortByBuildingId.has(entry.buildingId))
    .map((entry) => entry.buildingId);
  const centralIntegratedCohorts: Record<CentralMeasuredCohort, string[]> = {
    "central-academic": [],
    "monroe-hill": [],
    "corner-ordinary-fabric": [],
  };
  for (const id of centralIntegratedBuildingIds) centralIntegratedCohorts[centralCohortByBuildingId.get(id)!].push(id);
  const centralErrors = filteredErrors.filter((error) => error.centralExpansion);

  return {
    entries: filtered,
    measuredInputCount,
    useMeasuredInputCount,
    boundedCandidateCount,
    rejectionSummary,
    errorMetrics: errorMetrics(filteredErrors),
    centralExpansion: {
      boundedCandidateCount: centralBoundedCandidateCount,
      integratedBuildingCount: centralIntegratedBuildingIds.length,
      integratedBuildingIds: centralIntegratedBuildingIds,
      integratedCohorts: centralIntegratedCohorts,
      rejectionSummary: centralRejectionSummary,
      errorMetrics: errorMetrics(centralErrors),
    },
  };
}

export function renderMeasuredBuildingEvidenceModule(
  selection: MeasuredBuildingEvidenceSelection,
  provenance: {
    sourceArtifactSha256: string;
    artifactInputWorldSha256: string;
    integrationRule: string;
  },
): string {
  const rows = selection.entries.map((entry) => `  ${JSON.stringify(entry)},`);
  const metadata = {
    ...provenance,
    evidenceVersion: MEASURED_BUILDING_EVIDENCE_VERSION,
    cohortBounds: ENGINEERING_COHORT_BOUNDS,
    commerceCohort: {
      measuredBuildingIds: [...COMMERCE_MEASURED_HEIGHT_BUILDING_IDS],
      complexMassingExcludedBuildingIds: [...COMMERCE_COMPLEX_MASSING_BUILDING_IDS],
      compactnessQ98MinusQ10MaxMeters: COMMERCE_MEASURED_HEIGHT_COMPACTNESS_LIMIT_M,
      localValidationArtifactSha256: "7c4b4041bc4b7940b0a896d5e1e994c24571a2448caa124e1356baa48e8e895d",
      localValidationArtifactInputWorldSha256: "290918b61e81b8bb0f17c84ca8ffcf8dd691c1af2fafc652825da44d986f1f7f",
      localValidationTileIds: ["17SQC180120", "17SQC190120"],
      provenanceNote: "canonical hash retains the original central measurement artifact used for the Engineering cohort; the two-tile local validation artifact reproduced the parent-supplied Commerce roof/peak leads exactly because the canonical offline artifact is not committed",
    },
    brandonCohort: {
      measuredBuildingIds: [...BRANDON_MEASURED_HEIGHT_BUILDING_IDS],
      complexMassingExcludedBuildingIds: [...BRANDON_COMPLEX_MASSING_BUILDING_IDS],
      roofFormRule: "Bice House uses a flat/parapet roofplate override because public renovation evidence documents a nine-story contemporary dormitory and the packed small-house gabled roof form is demonstrably false",
      localValidationArtifactSha256: "b1577069feb217f8a5b00929322aca10210f1d7728a19e00ec1523827dc219b8",
      localValidationArtifactInputWorldSha256: "290918b61e81b8bb0f17c84ca8ffcf8dd691c1af2fafc652825da44d986f1f7f",
      localValidationTileIds: ["17SQC180120", "17SQC190120"],
      provenanceNote: "the Brandon two-tile local validation artifact reproduces the committed Engineering and Commerce measurements while adding Bice; canonical artifact identity remains pinned to the original central measurement artifact because that canonical offline artifact is not committed",
    },
    mccormickGeorgianDormCohort: {
      measuredBuildingIds: [...MCCORMICK_MEASURED_HEIGHT_BUILDING_IDS],
      lane: "mccormick-georgian-dorm-cohort-v1-20261205a",
      roofFormRule: "Kent, Dabney, and Hancock keep their ordinary OSM gabled roof forms; measured q98 peaks solve only wall heights and no connected-roof replacement is introduced",
      artifactConsumptionNote: "production consumption uses a narrow building-row parser because the canonical artifact has unrelated tree-canopy candidate transforms that fail the strict whole-artifact parser; building measurements are raster-derived rows and do not consume canopy positions",
    },
    centralCampusCohort: {
      lane: "central-measured-building-massing-expansion-v1-20261206a",
      selectionRule: "bounded Central Grounds/South Lawn academic-service rectangle, bounded Monroe Hill portal-slope academic-service rectangle, and bounded Corner ordinary-fabric rectangle; prior Engineering/Commerce/Brandon/McCormick cohorts are not counted as new central expansion rows; use-measured confidence-100 records only; landmark, courtyard/hole, merged-footprint, duplicate-footprint, weak-sample, unsupported-kind/roof, and compactness rejections retained",
      bounds: {
        centralAcademic: CENTRAL_ACADEMIC_COHORT_BOUNDS,
        monroeHill: MONROE_HILL_COHORT_BOUNDS,
        cornerOrdinaryFabric: CORNER_ORDINARY_FABRIC_COHORT_BOUNDS,
      },
      supportedKinds: {
        centralAcademic: ["academic", "service"],
        monroeHill: ["academic", "service"],
        cornerOrdinaryFabric: ["academic", "service", "residential", "commercial", "other"],
      },
      compactnessQ98MinusQ10MaxMeters: CENTRAL_MEASURED_HEIGHT_COMPACTNESS_LIMIT_M,
      boundedCandidateCount: selection.centralExpansion.boundedCandidateCount,
      integratedBuildingCount: selection.centralExpansion.integratedBuildingCount,
      integratedBuildingIds: selection.centralExpansion.integratedBuildingIds,
      integratedCohorts: selection.centralExpansion.integratedCohorts,
      rejectionSummary: selection.centralExpansion.rejectionSummary,
      errorMetrics: selection.centralExpansion.errorMetrics,
    },
    qualityGates: {
      recommendation: "use-measured",
      confidence: 100,
      kinds: ["academic", "service", "residential/commercial/other (bounded Corner ordinary-fabric cohort only)", "residential (explicit Brandon and McCormick cohorts only)"],
      compactnessQ98MinusQ10MaxMeters: MEASURED_HEIGHT_COMPACTNESS_LIMIT_M,
      centralCohortCompactnessQ98MinusQ10MaxMeters: CENTRAL_MEASURED_HEIGHT_COMPACTNESS_LIMIT_M,
      flatRoofMinusQ50MaxMeters: FLAT_ROOFPLATE_MEDIAN_GAP_LIMIT_M,
      minimumSampleCount: 30,
      minimumValidFraction: 0.9,
      maximumNegativeFractionExclusive: 0.02,
      duplicateFootprintsExcluded: true,
      landmarksExcluded: true,
      complexMassingExcluded: true,
    },
    measuredInputCount: selection.measuredInputCount,
    useMeasuredInputCount: selection.useMeasuredInputCount,
    boundedCandidateCount: selection.boundedCandidateCount,
    integratedBuildingCount: selection.entries.length,
    rejectionSummary: selection.rejectionSummary,
    errorMetrics: selection.errorMetrics,
  };
  return `export interface MeasuredBuildingHeightEvidence {
  buildingId: string;
  heightMeters: number;
  target: "roofplate" | "peak";
  confidence: number;
  measuredRoofMeters: number;
  measuredPeakMeters: number;
  proceduralRiseMeters: number;
  compactnessMeters: number;
}

export const MEASURED_BUILDING_EVIDENCE_PROVENANCE = ${JSON.stringify(metadata, null, 2)} as const;

export const MEASURED_BUILDING_HEIGHT_EVIDENCE: readonly MeasuredBuildingHeightEvidence[] = [
${rows.join("\n")}
];

export const MEASURED_BUILDING_HEIGHT_IDS: ReadonlySet<string> = new Set(
  MEASURED_BUILDING_HEIGHT_EVIDENCE.map((entry) => entry.buildingId),
);

export const MEASURED_BUILDING_HEIGHT_BY_ID: ReadonlyMap<string, MeasuredBuildingHeightEvidence> = new Map(
  MEASURED_BUILDING_HEIGHT_EVIDENCE.map((entry) => [entry.buildingId, entry]),
);
`;
}
