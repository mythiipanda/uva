export interface MeasuredCanopyEvidenceRecord {
  osmTreeId: string;
  position: readonly [number, number];
  heightMeters: number;
  crownRadiusMeters: number;
  confidence: number;
  matchDistanceMeters: number;
}

export interface MeasuredCanopySelection {
  entries: MeasuredCanopyEvidenceRecord[];
  inputCandidateCount: number;
  highConfidenceCount: number;
  matchedHighConfidenceCount: number;
  missingWorldTreeCount: number;
}

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function requiredFinite(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${label} must be a finite number`);
  return value;
}

function roundCentimeters(value: number): number {
  return Math.round(value * 100) / 100;
}

export function selectMeasuredCanopyEvidence(artifactInput: unknown, worldTreeIds: ReadonlySet<string>): MeasuredCanopySelection {
  const artifact = asObject(artifactInput);
  if (!artifact) throw new Error("measured canopy artifact must be an object");
  if (artifact.artifactVersion !== 1) throw new Error(`measured canopy artifactVersion must be 1, got ${String(artifact.artifactVersion)}`);
  if (!Array.isArray(artifact.treeCanopyCandidates)) throw new Error("measured canopy artifact is missing treeCanopyCandidates");

  const entries: MeasuredCanopyEvidenceRecord[] = [];
  const seen = new Set<string>();
  let highConfidenceCount = 0;
  let matchedHighConfidenceCount = 0;
  let missingWorldTreeCount = 0;

  for (const [index, candidateInput] of artifact.treeCanopyCandidates.entries()) {
    const candidate = asObject(candidateInput);
    if (!candidate) throw new Error(`treeCanopyCandidates[${index}] must be an object`);
    if (candidate.confidenceClass !== "high") continue;
    highConfidenceCount += 1;
    const matched = asObject(candidate.matchedOsm);
    if (!matched) continue;
    matchedHighConfidenceCount += 1;
    if (typeof matched.id !== "string" || matched.id.length === 0) throw new Error(`treeCanopyCandidates[${index}].matchedOsm.id must be a string`);
    if (!worldTreeIds.has(matched.id)) {
      missingWorldTreeCount += 1;
      continue;
    }

    if (seen.has(matched.id)) throw new Error(`duplicate high-confidence canopy match for ${matched.id}`);
    seen.add(matched.id);
    if (!Array.isArray(candidate.positionLocal) || candidate.positionLocal.length !== 2) {
      throw new Error(`treeCanopyCandidates[${index}].positionLocal must be a two-element array`);
    }

    const confidence = requiredFinite(candidate.confidence, `treeCanopyCandidates[${index}].confidence`);
    const heightMeters = requiredFinite(candidate.heightMeters, `treeCanopyCandidates[${index}].heightMeters`);
    const crownRadiusMeters = requiredFinite(candidate.crownRadiusMeters, `treeCanopyCandidates[${index}].crownRadiusMeters`);
    const matchDistanceMeters = requiredFinite(matched.distanceMeters, `treeCanopyCandidates[${index}].matchedOsm.distanceMeters`);
    if (confidence < 75 || confidence > 100) throw new Error(`high-confidence canopy ${matched.id} has confidence ${confidence}`);
    if (!(heightMeters >= 5 && heightMeters <= 35)) throw new Error(`high-confidence canopy ${matched.id} has implausible height ${heightMeters}`);
    if (!(crownRadiusMeters >= 1.5 && crownRadiusMeters <= 14)) throw new Error(`high-confidence canopy ${matched.id} has implausible crown radius ${crownRadiusMeters}`);
    if (!(matchDistanceMeters >= 0 && matchDistanceMeters <= 8)) throw new Error(`high-confidence canopy ${matched.id} has implausible match distance ${matchDistanceMeters}`);

    entries.push({
      osmTreeId: matched.id,
      position: [
        roundCentimeters(requiredFinite(candidate.positionLocal[0], `treeCanopyCandidates[${index}].positionLocal[0]`)),
        roundCentimeters(requiredFinite(candidate.positionLocal[1], `treeCanopyCandidates[${index}].positionLocal[1]`)),
      ],
      heightMeters: roundCentimeters(heightMeters),
      crownRadiusMeters: roundCentimeters(crownRadiusMeters),
      confidence: roundCentimeters(confidence),
      matchDistanceMeters: roundCentimeters(matchDistanceMeters),
    });
  }

  entries.sort((a, b) => a.osmTreeId.localeCompare(b.osmTreeId));
  if (entries.length === 0) throw new Error("no high-confidence measured canopy matches are present in the input world");
  return {
    entries,
    inputCandidateCount: artifact.treeCanopyCandidates.length,
    highConfidenceCount,
    matchedHighConfidenceCount,
    missingWorldTreeCount,
  };
}

export function renderMeasuredCanopyEvidenceModule(
  selection: MeasuredCanopySelection,
  provenance: {
    sourceArtifactSha256: string;
    artifactInputWorldSha256: string;
    integrationRule: string;
  },
): string {
  const generatedProvenance = {
    ...provenance,
    inputCandidateCount: selection.inputCandidateCount,
    highConfidenceCount: selection.highConfidenceCount,
    matchedHighConfidenceCount: selection.matchedHighConfidenceCount,
    integratedTreeCount: selection.entries.length,
    missingWorldTreeCount: selection.missingWorldTreeCount,
  };
  const entries = selection.entries.map((entry) => `  ${JSON.stringify(entry)}`).join(",\n");
  return `export interface MeasuredCanopyEvidence {
  osmTreeId: string;
  position: readonly [number, number];
  heightMeters: number;
  crownRadiusMeters: number;
  confidence: number;
  matchDistanceMeters: number;
}

export const MEASURED_CANOPY_EVIDENCE_PROVENANCE = ${JSON.stringify(generatedProvenance, null, 2)} as const;

export const MEASURED_CANOPY_EVIDENCE: readonly MeasuredCanopyEvidence[] = [
${entries}
];

export const MEASURED_CANOPY_BY_OSM_ID: ReadonlyMap<string, MeasuredCanopyEvidence> = new Map(
  MEASURED_CANOPY_EVIDENCE.map((entry) => [entry.osmTreeId, entry]),
);
`;
}
