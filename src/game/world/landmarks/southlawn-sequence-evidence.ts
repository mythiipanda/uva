import type { Vec2, WorldSnapshot } from "@/types/world";

export const SOUTHLAWN_SEQUENCE_SOURCE_ID = "UVA_CENTRAL_SOUTHLAWN_SEQUENCE_EVIDENCE_V3";
export const SOUTHLAWN_SEQUENCE_EVIDENCE_VERSION = 3;
export const SOUTHLAWN_SEQUENCE_ACQUIRED_AT = "2026-12-06T00:00:00Z";

export type SouthlawnEvidenceClass = "measured" | "derived" | "conflict" | "missing-evidence";
export type SouthlawnEvidenceUse =
  | "geometry-anchor"
  | "alignment-reference"
  | "proof-anchor"
  | "composition-context"
  | "diagnostic-only"
  | "excluded-dependency";

export interface SouthlawnLineEvidence {
  readonly id: string;
  readonly classification: SouthlawnEvidenceClass;
  readonly use: SouthlawnEvidenceUse;
  readonly feature: string;
  readonly surface?: string;
  readonly role: string;
  readonly implementationNote: string;
  readonly facts?: Record<string, string | number | boolean | readonly number[]>;
}

export interface SouthlawnBuildingEvidence {
  readonly id: string;
  readonly classification: SouthlawnEvidenceClass;
  readonly use: SouthlawnEvidenceUse;
  readonly role: string;
  readonly implementationNote: string;
  readonly facts?: Record<string, string | number | boolean | readonly number[]>;
}

export interface SouthlawnProofAnchor {
  readonly id: string;
  readonly routeId: "central-southlawn-direct-descent";
  readonly lineId: string;
  readonly playerFraction: number;
  readonly player: Vec2;
  readonly targetFraction?: number;
  readonly target: Vec2;
  readonly requiredCues: readonly string[];
  readonly diagnosticGap?: boolean;
}

export interface SouthlawnTreatmentDecision {
  readonly id: string;
  readonly hostLineId: string;
  readonly treatment: string;
  readonly admission: "admit" | "omit";
  readonly reason: string;
}

export const SOUTHLAWN_SEQUENCE_LINE_EVIDENCE = [
  {
    id: "w223462140",
    classification: "measured",
    use: "proof-anchor",
    feature: "footway",
    surface: "concrete",
    role: "Cabell-side release loop/link",
    implementationNote: "The measured release loop remains a fixed proof context only. V2 edge fragments at its paver junction are explicitly omitted rather than clipped by invention.",
    facts: { lengthMeters: 191, junction: [-91.1, 301.0] },
  },
  {
    id: "w273581524",
    classification: "measured",
    use: "proof-anchor",
    feature: "footway",
    surface: "paving-stones",
    role: "paver link into the upper descent",
    implementationNote: "Centerline and endpoints remain fixed proof context. No additional edge inlay is admitted because the existing construction already reads as a brick-paver field.",
    facts: { lengthMeters: 25.1, widthMeters: 2, start: [-91.1, 301.0], end: [-76.4, 319.9] },
  },
  {
    id: "w341343967",
    classification: "conflict",
    use: "geometry-anchor",
    feature: "steps",
    surface: "concrete",
    role: "east descent measured stair",
    implementationNote: "OSM step count and incline are preserved as evidence, but the incline conflicts with sampled terrain; geometry uses the measured centerline/endpoints without reinterpreting the stair as a ramp.",
    facts: { lengthMeters: 12.87, widthMeters: 2.5, osmStepCount: 30, sampledRiseMeters: 1.72, incline: "down", inclineConflictsWithTerrain: true, handrail: true },
  },
  {
    id: "w339366956",
    classification: "measured",
    use: "geometry-anchor",
    feature: "footway",
    surface: "concrete",
    role: "direct sloped scholastic terrace walk",
    implementationNote: "The way remains a sloped walk. Flush edge/control inlays are admitted only on the long continuous sloped portion and are clipped before the lower stair-junction hook; no intermediate stair, cheek, curb, or retaining construction is invented.",
    facts: { lengthMeters: 92.7, widthMeters: 2, terrainRiseMeters: 8.28, grade: 0.089, start: [-104.3, 384.7], end: [-61.2, 316.9] },
  },
  {
    id: "w931720399",
    classification: "measured",
    use: "proof-anchor",
    feature: "sidewalk",
    role: "South Lawn/Nau/Gibson spine",
    implementationNote: "Fixed proof spine only; the missing Jefferson Park Avenue connection is not constructed in this lane.",
    facts: { start: [-102.9, 408.9], end: [-119.9, 516.5] },
  },
  {
    id: "w339385939",
    classification: "measured",
    use: "alignment-reference",
    feature: "retaining-wall",
    role: "upper east Lawn masonry retaining-edge reference",
    implementationNote: "May inform masonry scale/alignment only; the existing wall way is not duplicated or extended.",
  },
  {
    id: "w339385940",
    classification: "measured",
    use: "alignment-reference",
    feature: "retaining-wall",
    role: "upper east Lawn masonry retaining-edge reference",
    implementationNote: "May inform masonry scale/alignment only; the existing wall way is not duplicated or extended.",
  },
  {
    id: "w326167074",
    classification: "measured",
    use: "alignment-reference",
    feature: "wall",
    role: "nearby masonry wall reference",
    implementationNote: "May inform masonry scale/alignment only; the existing wall way is not duplicated or extended.",
  },
  {
    id: "w879956819",
    classification: "measured",
    use: "composition-context",
    feature: "footway",
    surface: "paving-stones",
    role: "west Cabell compression-court footway evidence",
    implementationNote: "Evidence context for the compression court; no geometry is added on this way in the connective batch.",
  },
  {
    id: "w879956820",
    classification: "conflict",
    use: "composition-context",
    feature: "steps",
    surface: "paving-stones",
    role: "west Cabell compression-court stair evidence",
    implementationNote: "The OSM 18-step way is real evidence but turns sharply and is rejected as a straight measured run; it is not force-fit or duplicated.",
    facts: { osmStepCount: 18, incline: "up", structuredRejection: "sharp-turn" },
  },
  {
    id: "w879956821",
    classification: "measured",
    use: "composition-context",
    feature: "footway",
    surface: "paving-stones",
    role: "west Cabell compression-court footway evidence",
    implementationNote: "Evidence context only in this batch.",
  },
  {
    id: "w879956822",
    classification: "measured",
    use: "composition-context",
    feature: "steps",
    role: "west Cabell compression-court stair evidence",
    implementationNote: "Evidence context only in this batch; no stair geometry is duplicated.",
  },
  {
    id: "w879956824",
    classification: "conflict",
    use: "diagnostic-only",
    feature: "steps",
    role: "layer-minus-one stair ambiguity",
    implementationNote: "Layer -1 is not structure evidence; it remains diagnostic and receives no tunnel or retaining construction.",
    facts: { layer: -1 },
  },
  {
    id: "w931720405",
    classification: "conflict",
    use: "excluded-dependency",
    feature: "footway",
    role: "South Lawn Commons bridge/crossing dependency",
    implementationNote: "Rejected as steep-endpoint-grade by structured circulation; explicitly outside this lane.",
    facts: { structure: "bridge", layer: 1, structuredRejection: "steep-endpoint-grade" },
  },
  {
    id: "w931720406",
    classification: "conflict",
    use: "excluded-dependency",
    feature: "footway",
    role: "South Lawn Commons bridge/crossing dependency",
    implementationNote: "Rejected as steep-endpoint-grade by structured circulation; explicitly outside this lane.",
    facts: { structure: "bridge", layer: 1, structuredRejection: "steep-endpoint-grade" },
  },
  {
    id: "w267801594",
    classification: "conflict",
    use: "diagnostic-only",
    feature: "footway",
    surface: "paving-stones",
    role: "long layer-minus-one footway ambiguity",
    implementationNote: "No tunnel, underpass, or negative-layer construction is inferred.",
    facts: { layer: -1, lengthMeters: 277.9 },
  },
  {
    id: "jpa-crossing-at-w339366956-w931720399",
    classification: "missing-evidence",
    use: "excluded-dependency",
    feature: "crossing",
    role: "aligned Jefferson Park Avenue crossing gap",
    implementationNote: "No crossing way connects (-104.3,384.7) to (-102.9,408.9); crosswalk, curb-ramp, refuge, and road-section construction are explicitly withheld.",
    facts: { northEndpoint: [-104.3, 384.7], southEndpoint: [-102.9, 408.9], separationMeters: 24.3 },
  },
] as const satisfies readonly SouthlawnLineEvidence[];

export const SOUTHLAWN_SEQUENCE_BUILDING_EVIDENCE = [
  {
    id: "w339366929",
    classification: "measured",
    use: "composition-context",
    role: "New Cabell Hall compression edge",
    implementationNote: "Manual-confidence building mass and edge positions define compression context only; no facade detail is added.",
    facts: { architectureConfidence: "manual", heightMeters: 27.2 },
  },
  {
    id: "w339366931",
    classification: "measured",
    use: "composition-context",
    role: "Wilson Hall compression/release edge",
    implementationNote: "Inferred ordinary-fabric edge positions provide scale context only; no facade detail is added.",
    facts: { architectureConfidence: "inferred" },
  },
  {
    id: "w153041025",
    classification: "measured",
    use: "proof-anchor",
    role: "Nau Hall release edge",
    implementationNote: "Manual-confidence edge positions are proof context only; selective-depth and facade composition are outside this lane.",
    facts: { architectureConfidence: "manual" },
  },
  {
    id: "w153041024",
    classification: "derived",
    use: "proof-anchor",
    role: "Gibson Hall release edge",
    implementationNote: "Fallback-confidence ordinary fabric is proof context only; no facade detail or blank-wall mitigation is invented.",
    facts: { architectureConfidence: "fallback" },
  },
  {
    id: "w153041032",
    classification: "derived",
    use: "diagnostic-only",
    role: "South Lawn Commons vertical-connection blocker/context",
    implementationNote: "Inferred ordinary fabric physically intersects current bridge diagnostics; no geometry or facade change is made here.",
    facts: { architectureConfidence: "inferred" },
  },
  {
    id: "w153041027",
    classification: "derived",
    use: "diagnostic-only",
    role: "Dean Commons vertical-connection context",
    implementationNote: "Inferred ordinary fabric remains diagnostic context only.",
    facts: { architectureConfidence: "inferred" },
  },
] as const satisfies readonly SouthlawnBuildingEvidence[];

export const SOUTHLAWN_SEQUENCE_PROOF_ANCHORS = [
  {
    id: "cabell-release",
    routeId: "central-southlawn-direct-descent",
    lineId: "w223462140",
    playerFraction: 0.72,
    player: [-87.27, 291.29],
    targetFraction: 0.65,
    target: [-93.78, 299.8],
    requiredCues: ["Lawn release", "Cabell compression edge", "continuous hardscape"],
  },
  {
    id: "paver-to-stair-threshold",
    routeId: "central-southlawn-direct-descent",
    lineId: "w273581524",
    playerFraction: 0.12,
    player: [-89.74, 303.69],
    targetFraction: 0.9,
    target: [-78.72, 318.93],
    requiredCues: ["paver material transition", "stair threshold", "adjacent building scale"],
  },
  {
    id: "east-stair-run",
    routeId: "central-southlawn-direct-descent",
    lineId: "w341343967",
    playerFraction: 0.1,
    player: [-75.21, 320.39],
    targetFraction: 0.9,
    target: [-65.69, 324.31],
    requiredCues: ["measured stair treads", "handrail", "landing"],
  },
  {
    id: "sloped-scholastic-walk",
    routeId: "central-southlawn-direct-descent",
    lineId: "w339366956",
    playerFraction: 0.45,
    player: [-87.94, 346.32],
    targetFraction: 0.12,
    target: [-99.91, 374.48],
    requiredCues: ["continuous descent", "retaining edge if evidenced", "tree continuity"],
  },
  {
    id: "jpa-missing-crossing-north",
    routeId: "central-southlawn-direct-descent",
    lineId: "w339366956",
    playerFraction: 0,
    player: [-104.3, 384.7],
    target: [-102.9, 408.9],
    diagnosticGap: true,
    requiredCues: ["road threshold", "missing crossing evidence", "aligned south sidewalk"],
  },
] as const satisfies readonly SouthlawnProofAnchor[];

export const SOUTHLAWN_SEQUENCE_TREATMENT_DECISIONS = [
  {
    id: "scholastic-walk-edge-inlays",
    hostLineId: "w339366956",
    treatment: "continuous flush brick-toned edge inlays",
    admission: "admit",
    reason: "Both edges of the long sloped concrete walk are continuous in the fixed walking view. The treatment is clipped before the lower stair-junction hook and stays inside the host walking surface.",
  },
  {
    id: "scholastic-walk-control-inlays",
    hostLineId: "w339366956",
    treatment: "transverse flush control inlays at the concrete-joint cadence",
    admission: "admit",
    reason: "The measured walk already has a 4.2 m concrete-control cadence; narrow brick-toned control bands reinforce that cadence without crossing into junction geometry.",
  },
  {
    id: "east-stair-tread-edge-inlays",
    hostLineId: "w341343967",
    treatment: "flush tread-top edge inlays",
    admission: "admit",
    reason: "The measured stair run has coherent repeated tread tops, and the v2 tread-edge treatment was the strongest accepted visual improvement.",
  },
  {
    id: "cabell-release-edge-inlays",
    hostLineId: "w223462140",
    treatment: "continuous edge inlays around the release junction",
    admission: "omit",
    reason: "V2 produced broken junction fragments and partial strips here. No exposure/adjacency-aware measured clipping evidence is available, so the treatment is omitted.",
  },
  {
    id: "paver-link-edge-inlays",
    hostLineId: "w273581524",
    treatment: "brick-toned edge inlays",
    admission: "omit",
    reason: "The host surface already reads as brick pavers; additional brick edging was redundant overlay in v2.",
  },
  {
    id: "full-width-threshold-inlays",
    hostLineId: "w273581524",
    treatment: "full-width threshold strips at release, stair, and slope transitions",
    admission: "omit",
    reason: "Clean alignment within each host surface and non-overlap at adjacent strips could not be proven at full size, so threshold fabric is withheld.",
  },
] as const satisfies readonly SouthlawnTreatmentDecision[];

export const SOUTHLAWN_SEQUENCE_PROVENANCE = {
  evidenceVersion: SOUTHLAWN_SEQUENCE_EVIDENCE_VERSION,
  sourceId: SOUTHLAWN_SEQUENCE_SOURCE_ID,
  acquiredAt: SOUTHLAWN_SEQUENCE_ACQUIRED_AT,
  acquisitionMethod:
    "Frozen from central-southlawn-sequence-design-v1.md/json, the rejected v1/v2 parent inspection artifacts, and the shipped public/data/world.json circulation/building records. No new remote evidence was acquired for this implementation batch.",
  curationMethod:
    "V3 is deliberately subtractive. Measured line/building IDs are anchors or proof context. Admitted derived geometry is limited to continuous flush edge/control inlays on the long coherent portion of sloped walk w339366956 and tread-top edge inlays on measured east stair w341343967. Cabell release edge fragments, paver-link overlays, full-width thresholds, raised blocks, pseudo-walls, crossing construction, and junction invention are omitted.",
  implementedGeometryEvidence: {
    measuredAnchors: ["w341343967", "w339366956"],
    proofAnchors: ["w223462140", "w273581524"],
    alignmentReferences: ["w339385939", "w339385940", "w326167074"],
    compressionContext: ["w339366929", "w339366931", "w879956819", "w879956820", "w879956821", "w879956822"],
    excludedDependencies: ["jpa-crossing-at-w339366956-w931720399", "w931720405", "w931720406"],
  },
  treatmentDecisions: SOUTHLAWN_SEQUENCE_TREATMENT_DECISIONS,
  designConstants: {
    continuousEdgeInlayWidthMeters: 0.26,
    continuousEdgeInlayInsetMeters: 0.025,
    scholasticEndpointClipDistanceMeters: 1.2,
    scholasticLowerJunctionClipDistanceMeters: 2,
    transverseControlInlayDepthMeters: 0.24,
    transverseControlInlaySpacingMeters: 4.2,
    stairTreadInlayLiftMeters: 0.006,
    surfaceLiftAboveExistingPathMeters: 0.018,
    rationale:
      "Flush brick-toned walking-surface inlays are a restrained landscape-design constant chosen for continuous walking-scale legibility. Widths, spacing, station clipping, and lifts are explicitly derived rather than measured construction evidence; because they are walkable surface detail and remain below normal collision resolution, they add no collision volumes.",
  },
} as const;

export function southlawnLineEvidence(id: string): SouthlawnLineEvidence | undefined {
  return SOUTHLAWN_SEQUENCE_LINE_EVIDENCE.find((entry) => entry.id === id);
}

export function southlawnBuildingEvidence(id: string): SouthlawnBuildingEvidence | undefined {
  return SOUTHLAWN_SEQUENCE_BUILDING_EVIDENCE.find((entry) => entry.id === id);
}

export function southlawnTreatmentDecision(id: string): SouthlawnTreatmentDecision | undefined {
  return SOUTHLAWN_SEQUENCE_TREATMENT_DECISIONS.find((entry) => entry.id === id);
}

export interface SouthlawnEvidenceAuditEntry {
  readonly id: string;
  readonly kind: "line" | "building";
  readonly classification: SouthlawnEvidenceClass;
  readonly use: SouthlawnEvidenceUse;
  readonly present: boolean;
}

export function auditSouthlawnSequenceEvidence(world: WorldSnapshot): readonly SouthlawnEvidenceAuditEntry[] {
  const lineIds = new Set(world.lines.map((line) => line.id));
  const buildingIds = new Set(world.buildings.map((building) => building.id));
  return [
    ...SOUTHLAWN_SEQUENCE_LINE_EVIDENCE.map((entry) => ({
      id: entry.id,
      kind: "line" as const,
      classification: entry.classification,
      use: entry.use,
      present: entry.id.startsWith("jpa-") ? false : lineIds.has(entry.id),
    })),
    ...SOUTHLAWN_SEQUENCE_BUILDING_EVIDENCE.map((entry) => ({
      id: entry.id,
      kind: "building" as const,
      classification: entry.classification,
      use: entry.use,
      present: buildingIds.has(entry.id),
    })),
  ];
}
