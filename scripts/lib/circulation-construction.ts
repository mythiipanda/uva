import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import type {
  CirculationAssembly,
  CirculationCrossing,
  CirculationInsufficientReason,
  CirculationProvenanceEntry,
  CirculationQuantity,
  CirculationStation,
  WorldCirculation,
} from "../../src/types/world";
import { CIRCULATION_SCHEMA_VERSION, CIRCULATION_SCHEMA_VERSION_V2 } from "../../src/types/world";
import type { CarriagewaySample, CirculationEvidencePack, CrossingEvidence, KerbNodeEvidence } from "./circulation-evidence";
import { validateCirculationEvidencePack } from "./circulation-evidence";
import {
  CIRCULATION_COMPILER_VERSION,
  CIRCULATION_COMPILER_VERSION_V2,
  CIRCULATION_EVIDENCE_PACK_ID,
  CIRCULATION_EVIDENCE_SHA256,
  CIRCULATION_FIRST_ASSEMBLY_ID,
  CIRCULATION_FIRST_CHAINAGE_END_METERS,
  CIRCULATION_FIRST_CHAINAGE_START_METERS,
  CIRCULATION_FIRST_ROAD_LINE_ID,
  CIRCULATION_PHASE_A_ENDPOINT_PADDING_METERS,
  CIRCULATION_PHASE_A_MIN_RUN_LENGTH_METERS,
  CIRCULATION_PHASE_A_SOURCE_WAY_ALLOWLIST,
  CIRCULATION_VALIDATION_REPORT_SHA256,
  roundCentimeters,
  roundMeters,
  roundMillimeters,
  validateWorldCirculation,
} from "./circulation-schema";

export interface CirculationValidationReportArtifact {
  schemaVersion: number;
  generatedAt: string;
  packId: string;
  validationErrors: string[];
  circScBlockers?: string[];
}

export interface PinnedCirculationEvidence {
  pack: CirculationEvidencePack;
  validationReport: CirculationValidationReportArtifact;
  evidencePackSha256: string;
  validationReportSha256: string;
}

interface RawCrossSection {
  center: [number, number];
  tangent: [number, number];
  leftEdgeOffset: number;
  rightEdgeOffset: number;
  width: number;
  widthProvenance: CarriagewaySample["widthProvenance"];
  widthStatus: CarriagewaySample["widthStatus"];
  intersectionContext: boolean;
  leftSidewalk?: CarriagewaySample["sidewalk"]["left"] | undefined;
  rightSidewalk?: CarriagewaySample["sidewalk"]["right"] | undefined;
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function interpolateNumber(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function interpolatePoint(a: readonly [number, number], b: readonly [number, number], t: number): [number, number] {
  return [interpolateNumber(a[0], b[0], t), interpolateNumber(a[1], b[1], t)];
}

function rightNormal(tangent: readonly [number, number]): [number, number] {
  return [-tangent[1], tangent[0]];
}

function edgeOffsets(sample: CarriagewaySample): { left: number; right: number } {
  if (!sample.leftEdge || !sample.rightEdge) throw new Error(`${sample.sampleKey} is missing measured polygon edge positions`);
  const normal = rightNormal(sample.tangent);
  const leftVector: [number, number] = [sample.leftEdge[0] - sample.center[0], sample.leftEdge[1] - sample.center[1]];
  const rightVector: [number, number] = [sample.rightEdge[0] - sample.center[0], sample.rightEdge[1] - sample.center[1]];
  const left = -(leftVector[0] * normal[0] + leftVector[1] * normal[1]);
  const right = rightVector[0] * normal[0] + rightVector[1] * normal[1];
  if (!(left > 0) || !(right > 0)) throw new Error(`${sample.sampleKey} polygon edges do not straddle the centerline in the expected directions`);
  return { left, right };
}

function bracketingSamples(samples: readonly CarriagewaySample[], chainage: number): [CarriagewaySample, CarriagewaySample, number] {
  if (chainage < samples[0]!.chainageMeters || chainage > samples[samples.length - 1]!.chainageMeters) {
    throw new Error(`chainage ${chainage} is outside the available evidence sample range`);
  }
  for (let index = 1; index < samples.length; index += 1) {
    const after = samples[index]!;
    if (after.chainageMeters >= chainage) {
      const before = samples[index - 1]!;
      const span = after.chainageMeters - before.chainageMeters;
      const t = span > 0 ? (chainage - before.chainageMeters) / span : 0;
      return [before, after, t];
    }
  }
  const last = samples[samples.length - 1]!;
  return [last, last, 0];
}

function optionalNumber(a: number | undefined, b: number | undefined, t: number): number | undefined {
  if (a === undefined || b === undefined) return undefined;
  return interpolateNumber(a, b, t);
}

function interpolateSidewalk(
  a: CarriagewaySample["sidewalk"]["left"] | undefined,
  b: CarriagewaySample["sidewalk"]["left"] | undefined,
  t: number,
): CarriagewaySample["sidewalk"]["left"] | undefined {
  const source = (t < 0.5 ? a : b) ?? a ?? b;
  if (!source) return undefined;
  const result: NonNullable<typeof source> = { ...source };
  const widthMeters = optionalNumber(a?.widthMeters, b?.widthMeters, t) ?? source.widthMeters;
  const centerlineOffsetMeters = optionalNumber(a?.centerlineOffsetMeters, b?.centerlineOffsetMeters, t) ?? source.centerlineOffsetMeters;
  const carriagewayEdgeOffsetMeters = optionalNumber(a?.carriagewayEdgeOffsetMeters, b?.carriagewayEdgeOffsetMeters, t) ?? source.carriagewayEdgeOffsetMeters;
  if (widthMeters === undefined) delete result.widthMeters;
  else result.widthMeters = widthMeters;
  if (centerlineOffsetMeters === undefined) delete result.centerlineOffsetMeters;
  else result.centerlineOffsetMeters = centerlineOffsetMeters;
  if (carriagewayEdgeOffsetMeters === undefined) delete result.carriagewayEdgeOffsetMeters;
  else result.carriagewayEdgeOffsetMeters = carriagewayEdgeOffsetMeters;
  return result;
}

function interpolateCrossSection(samples: readonly CarriagewaySample[], chainage: number): RawCrossSection {
  const [before, after, t] = bracketingSamples(samples, chainage);
  const beforeOffsets = edgeOffsets(before);
  const afterOffsets = edgeOffsets(after);
  const tangent = interpolatePoint(before.tangent, after.tangent, t);
  const tangentLength = Math.hypot(tangent[0], tangent[1]) || 1;
  const widthProvenance = t < 0.5 ? before.widthProvenance : after.widthProvenance;
  return {
    center: interpolatePoint(before.center, after.center, t),
    tangent: [tangent[0] / tangentLength, tangent[1] / tangentLength],
    leftEdgeOffset: interpolateNumber(beforeOffsets.left, afterOffsets.left, t),
    rightEdgeOffset: interpolateNumber(beforeOffsets.right, afterOffsets.right, t),
    width: interpolateNumber(before.widthMeters ?? beforeOffsets.left + beforeOffsets.right, after.widthMeters ?? afterOffsets.left + afterOffsets.right, t),
    widthProvenance,
    widthStatus: t < 0.5 ? before.widthStatus : after.widthStatus,
    intersectionContext: t < 0.5 ? before.intersectionContext : after.intersectionContext,
    leftSidewalk: interpolateSidewalk(before.sidewalk.left, after.sidewalk.left, t),
    rightSidewalk: interpolateSidewalk(before.sidewalk.right, after.sidewalk.right, t),
  };
}

class ProvenanceBuilder {
  readonly entries: CirculationProvenanceEntry[] = [];
  private readonly indices = new Map<string, number>();

  add(entry: CirculationProvenanceEntry): number {
    const key = JSON.stringify([entry.confidence, entry.level, entry.method, entry.sourceRefs, entry.assumptions ?? []]);
    const existing = this.indices.get(key);
    if (existing !== undefined) return existing;
    const index = this.entries.length;
    this.entries.push(entry);
    this.indices.set(key, index);
    return index;
  }
}

function quantity(value: number, basis: CirculationQuantity["basis"], use: CirculationQuantity["use"], provenanceRef: number): CirculationQuantity {
  return { valueMeters: roundCentimeters(value), basis, use, provenanceRef };
}

function reconstructCrossingCenterline(crossing: CrossingEvidence): [number, number][] {
  const start = crossing.endpointPositions[0];
  const expectedEnd = crossing.endpointPositions[1];
  if (!start || !expectedEnd) throw new Error(`${crossing.crossingWayKey} is missing endpoint positions`);
  let current: [number, number] = [...start];
  const points: [number, number][] = [[roundCentimeters(current[0]), roundCentimeters(current[1])]];
  for (const segment of crossing.segments) {
    current = [2 * segment.midpoint[0] - current[0], 2 * segment.midpoint[1] - current[1]];
    points.push([roundCentimeters(current[0]), roundCentimeters(current[1])]);
  }
  const endError = Math.hypot(current[0] - expectedEnd[0], current[1] - expectedEnd[1]);
  if (endError > 0.02) throw new Error(`${crossing.crossingWayKey} reconstructed centerline endpoint differs from evidence by ${endError.toFixed(3)}m`);
  points[points.length - 1] = [roundCentimeters(expectedEnd[0]), roundCentimeters(expectedEnd[1])];
  return points;
}

function endpointTreatment(kerb: KerbNodeEvidence): CirculationCrossing["endpoints"][number]["treatment"] {
  if (kerb.curbRampObservation === "supported" && (kerb.kerbType === "lowered" || kerb.kerbType === "flush")) return "geometric-lowered-or-flush-ramp";
  if (kerb.curbRampObservation === "unknown" || kerb.kerbType === "unknown" || kerb.kerbType === undefined) return "paint-only-unknown";
  return "no-ramp-raised-or-not-indicated";
}

function copyInteriorCrossSection(raw: RawCrossSection, interior: RawCrossSection): RawCrossSection {
  return {
    ...raw,
    leftEdgeOffset: interior.leftEdgeOffset,
    rightEdgeOffset: interior.rightEdgeOffset,
    width: interior.width,
    widthProvenance: interior.widthProvenance,
    widthStatus: interior.widthStatus,
    intersectionContext: false,
    leftSidewalk: interior.leftSidewalk,
    rightSidewalk: interior.rightSidewalk,
  };
}

function compileStation(
  raw: RawCrossSection,
  chainage: number,
  stationKind: CirculationStation["stationKind"],
  direct: boolean,
  provenance: {
    roadWidth: number;
    sidewalkWidth: number;
    interpolation: number;
    solver: number;
    sidewalkPosition: number;
  },
): CirculationStation {
  const dimensionalProvenance = direct ? provenance.roadWidth : provenance.interpolation;
  const basis = direct ? "measured-evidence" : "derived-evidence";
  const leftOffset = quantity(raw.leftEdgeOffset, basis, "geometry", dimensionalProvenance);
  const rightOffset = quantity(raw.rightEdgeOffset, basis, "geometry", dimensionalProvenance);
  const width = quantity(raw.width, basis, "geometry", dimensionalProvenance);

  const makeSide = (sideName: "left" | "right"): NonNullable<CirculationStation["sides"]["left"]> => {
    const evidence = sideName === "right" ? raw.rightSidewalk : raw.leftSidewalk;
    if (sideName === "right") {
      const edgeOffset = rightOffset.valueMeters;
      const widthEvidence = evidence?.widthProvenance;
      const useMeasuredSidewalk = widthEvidence?.confidence === "measured" && widthEvidence.level === "high";
      const sidewalkWidth = evidence?.widthMeters;
      const observedNearEdge =
        evidence?.centerlineOffsetMeters !== undefined && sidewalkWidth !== undefined
          ? evidence.centerlineOffsetMeters - sidewalkWidth / 2 - raw.rightEdgeOffset
          : undefined;
      return {
        sidewalk: {
          presence: evidence?.presence ?? "unknown",
          ...(useMeasuredSidewalk && sidewalkWidth !== undefined
            ? { widthMeters: quantity(sidewalkWidth, direct ? "measured-evidence" : "derived-evidence", "geometry", direct ? provenance.sidewalkWidth : provenance.interpolation) }
            : {}),
          ...(observedNearEdge !== undefined
            ? { observedNearEdgeOffsetMeters: quantity(observedNearEdge, "derived-evidence", "diagnostic-only", provenance.sidewalkPosition) }
            : {}),
          solvedNearEdgeOffsetMeters: quantity(edgeOffset + 0.15, "solver-constraint", "geometry", provenance.solver),
          regularization: "curb-aligned-solver-constraint",
        },
        curb: { construction: "authored-template", templateRef: 0 },
      };
    }
    return {
      sidewalk: {
        presence: evidence?.presence ?? "unknown",
        regularization: "omitted-insufficient-evidence",
      },
      curb: { construction: "authored-template", templateRef: 0 },
    };
  };

  return {
    chainageMeters: roundMillimeters(chainage),
    center: [roundCentimeters(raw.center[0]), roundCentimeters(raw.center[1])],
    tangent: [roundMeters(raw.tangent[0], 6), roundMeters(raw.tangent[1], 6)],
    stationKind,
    carriageway: {
      leftEdgeOffsetMeters: leftOffset,
      rightEdgeOffsetMeters: rightOffset,
      widthMeters: width,
      widthStatus: raw.widthStatus,
      intersectionContext: direct ? raw.intersectionContext : false,
      profile: { kind: "flat", basis: "solver-constraint", evidenceStatus: "insufficient-evidence" },
    },
    sides: {
      left: makeSide("left"),
      right: makeSide("right"),
    },
  };
}

function compileCrossing(
  crossingEvidence: CrossingEvidence,
  kerbNodes: ReadonlyMap<string, KerbNodeEvidence>,
  samples: readonly CarriagewaySample[],
  provenance: ProvenanceBuilder,
  fallbackWidthProvenance: number,
  roadLineId = CIRCULATION_FIRST_ROAD_LINE_ID,
): { crossing: CirculationCrossing; diagnostic: CirculationAssembly["diagnostics"]["crossingWidthChecks"][number] } {
  const observation = crossingEvidence.carriagewayObservation;
  if (!observation || observation.roadWayKey !== roadLineId) {
    throw new Error(`${crossingEvidence.crossingWayKey} has no carriageway observation on ${roadLineId}`);
  }
  const chainage = observation.roadChainageMeters;
  const rawRoad = interpolateCrossSection(samples, chainage);
  const normal = rightNormal(rawRoad.tangent);
  const centerline = reconstructCrossingCenterline(crossingEvidence);
  const endpoints = crossingEvidence.endpointNodeKeys.map((nodeKey, index) => {
    if (!nodeKey) throw new Error(`${crossingEvidence.crossingWayKey} endpoint ${index} is missing its node key`);
    const kerb = kerbNodes.get(nodeKey);
    if (!kerb) throw new Error(`${crossingEvidence.crossingWayKey} endpoint ${nodeKey} is missing classified kerb evidence`);
    const position = crossingEvidence.endpointPositions[index];
    if (!position) throw new Error(`${crossingEvidence.crossingWayKey} endpoint ${nodeKey} is missing its position`);
    const lateral = (position[0] - rawRoad.center[0]) * normal[0] + (position[1] - rawRoad.center[1]) * normal[1];
    if (Math.abs(lateral) < 0.2) throw new Error(`${crossingEvidence.crossingWayKey} endpoint ${nodeKey} is too close to the road centerline to classify its side`);
    const provenanceRef = provenance.add(kerb.provenance);
    return {
      nodeKey,
      position: [roundCentimeters(position[0]), roundCentimeters(position[1])] as [number, number],
      side: lateral > 0 ? ("right" as const) : ("left" as const),
      ...(kerb.kerbType !== undefined ? { kerbType: kerb.kerbType } : {}),
      ...(kerb.tactilePaving !== undefined ? { tactilePaving: kerb.tactilePaving } : {}),
      curbRampObservation: kerb.curbRampObservation,
      provenanceRef,
      treatment: endpointTreatment(kerb),
    };
  });

  const crossingSpanProvenance = provenance.add(observation.provenance);
  void crossingSpanProvenance;
  const polygonWidth = rawRoad.width;
  const observedSpan = observation.widthMeters;
  const diagnostic = {
    crossingLineId: crossingEvidence.crossingWayKey,
    roadChainageMeters: roundMillimeters(chainage),
    polygonWidthMeters: roundMillimeters(polygonWidth),
    observedSpanMeters: roundMillimeters(observedSpan),
    signedErrorMeters: roundMillimeters(observedSpan - polygonWidth),
  };

  return {
    crossing: {
      lineId: crossingEvidence.crossingWayKey,
      centerline,
      roadChainageMeters: roundMillimeters(chainage),
      ...(crossingEvidence.crossingMarking !== undefined ? { crossingMarking: crossingEvidence.crossingMarking } : {}),
      ...(crossingEvidence.surface !== undefined ? { surface: crossingEvidence.surface } : {}),
      visualWidthMeters: quantity(2, "derived-evidence", "styling", fallbackWidthProvenance),
      endpoints,
    },
    diagnostic,
  };
}

export function compileCirculationEvidence(
  pack: CirculationEvidencePack,
  validationReport: CirculationValidationReportArtifact,
  hashes: { evidencePackSha256: string; validationReportSha256: string },
): WorldCirculation {
  const evidenceErrors = validateCirculationEvidencePack(pack);
  if (evidenceErrors.length) throw new Error(`pinned circulation evidence failed validation: ${evidenceErrors.join("; ")}`);
  if (validationReport.schemaVersion !== 1 || validationReport.packId !== CIRCULATION_EVIDENCE_PACK_ID) {
    throw new Error("circulation validation report does not match the pinned evidence pack contract");
  }
  if (validationReport.validationErrors.length !== 0) {
    throw new Error(`pinned circulation validation report contains errors: ${validationReport.validationErrors.join("; ")}`);
  }
  if (hashes.evidencePackSha256 !== CIRCULATION_EVIDENCE_SHA256 || hashes.validationReportSha256 !== CIRCULATION_VALIDATION_REPORT_SHA256) {
    throw new Error("circulation evidence artifacts do not match the pinned CIRC-SC SHA-256 contract");
  }

  const road = pack.roads.find((candidate) => candidate.osmWayKey === CIRCULATION_FIRST_ROAD_LINE_ID);
  if (!road) throw new Error(`${CIRCULATION_FIRST_ROAD_LINE_ID} is missing from the pinned circulation evidence pack`);
  const samples = road.samples.filter(
    (sample) =>
      sample.chainageMeters >= 40 &&
      sample.chainageMeters <= 120 &&
      sample.widthMeters !== undefined &&
      sample.widthStatus === "authoritative-polygon" &&
      sample.widthProvenance.confidence === "measured" &&
      sample.widthProvenance.level === "high",
  );
  if (samples.length < 2) throw new Error("Newcomb Road North lacks bracketing measured/high authoritative-polygon evidence");

  const interiorSamples = samples.filter(
    (sample) => sample.chainageMeters >= 50 && sample.chainageMeters <= 110 && !sample.intersectionContext,
  );
  if (interiorSamples.length !== 7) throw new Error(`expected seven midblock evidence stations in the Newcomb slice, got ${interiorSamples.length}`);

  const provenance = new ProvenanceBuilder();
  const templateProvenance = provenance.add({
    confidence: "authored",
    level: "low",
    method: "circ-sc-authored-curb-gutter-construction-template-v1",
    sourceRefs: [],
    assumptions: [
      "Curb, gutter, ramp, tactile-strip, and legacy-blend dimensions are authored product construction constants, not measurements.",
      "Measured pavement edges are treated as curb faces only for this explicitly labeled schematic construction template.",
    ],
  });
  const centerlineProvenance = provenance.add(road.centerlineProvenance);
  void centerlineProvenance;
  const roadWidthProvenance = provenance.add(interiorSamples[0]!.widthProvenance);
  const sidewalkWidthProvenance = provenance.add(interiorSamples[0]!.sidewalk.right.widthProvenance ?? interiorSamples[0]!.widthProvenance);
  const interpolationProvenance = provenance.add({
    confidence: "derived",
    level: "high",
    method: "piecewise-linear-interpolation-of-adjacent-measured-high-authoritative-polygon-stations",
    sourceRefs: interiorSamples[0]!.widthProvenance.sourceRefs,
    assumptions: [
      "Crossing-feature stations interpolate only between adjacent measured/high midblock stations; evidence stations themselves are not moved or smoothed.",
      "Assembly endpoint cross-sections reuse the nearest interior midblock cross-section for widths so intersection-influenced transects outside the admitted slice do not enter construction; endpoint center positions still follow the OSM chainage parameterization.",
    ],
  });
  const solverProvenance = provenance.add({
    confidence: "authored",
    level: "medium",
    method: "curb-aligned-solver-constraint-v1",
    sourceRefs: [],
    assumptions: [
      "Raw sidewalk centerline and edge offsets are not positionally validated and therefore do not move the constructed curb line.",
      "The detailed sidewalk near edge is solved flush outside the authored curb top rather than copied from conflicting raw offsets.",
    ],
  });
  const sidewalkPositionProvenance = provenance.add({
    confidence: "derived",
    level: "medium",
    method: "sidewalk-near-edge-offset-derived-from-unvalidated-polygon-centerline-and-width",
    sourceRefs: interiorSamples[0]!.sidewalk.right.widthProvenance?.sourceRefs ?? [],
    assumptions: ["This diagnostic exposes the overlap/gap conflict in the evidence pack; it is not a construction position."],
  });
  const fallbackWidthProvenance = provenance.add({
    confidence: "derived",
    level: "low",
    method: "osm-pedestrian-default-width",
    sourceRefs: ["OPENSTREETMAP_OVERPASS_API#way/932009535", "OPENSTREETMAP_OVERPASS_API#way/932009532"],
    assumptions: ["The 2.0m crossing width is legacy styling fallback only and never constrains physical pavement or collision geometry."],
  });

  const rawAt45 = interpolateCrossSection(samples, CIRCULATION_FIRST_CHAINAGE_START_METERS);
  const rawAt50 = interpolateCrossSection(samples, 50);
  const rawAt110 = interpolateCrossSection(samples, 110);
  const rawAt115 = interpolateCrossSection(samples, CIRCULATION_FIRST_CHAINAGE_END_METERS);
  const endpoint45 = copyInteriorCrossSection(rawAt45, rawAt50);
  const endpoint115 = copyInteriorCrossSection(rawAt115, rawAt110);

  const crossingChainages = pack.crossings
    .filter((crossing) => ["w932009535", "w932009532"].includes(crossing.crossingWayKey))
    .map((crossing) => crossing.carriagewayObservation?.roadChainageMeters)
    .filter((value): value is number => value !== undefined)
    .sort((a, b) => a - b);
  if (crossingChainages.length !== 2) throw new Error("expected exactly two Newcomb slice crossing chainages");

  const stationSpecs: Array<{ chainage: number; kind: CirculationStation["stationKind"]; raw: RawCrossSection; direct: boolean }> = [
    { chainage: 45, kind: "assembly-endpoint", raw: endpoint45, direct: false },
  ];
  for (const sample of interiorSamples) {
    stationSpecs.push({ chainage: sample.chainageMeters, kind: "evidence", raw: interpolateCrossSection(samples, sample.chainageMeters), direct: true });
    for (const crossingChainage of crossingChainages) {
      if (crossingChainage > sample.chainageMeters && crossingChainage < sample.chainageMeters + 10) {
        stationSpecs.push({ chainage: crossingChainage, kind: "crossing-feature", raw: interpolateCrossSection(samples, crossingChainage), direct: false });
      }
    }
  }
  stationSpecs.push({ chainage: 115, kind: "assembly-endpoint", raw: endpoint115, direct: false });
  stationSpecs.sort((a, b) => a.chainage - b.chainage);
  const uniqueChainages = new Set(stationSpecs.map((station) => roundMillimeters(station.chainage)));
  if (uniqueChainages.size !== stationSpecs.length) throw new Error("Newcomb slice station chainages are not unique");

  const stations = stationSpecs.map((spec) =>
    compileStation(spec.raw, spec.chainage, spec.kind, spec.direct, {
      roadWidth: roadWidthProvenance,
      sidewalkWidth: sidewalkWidthProvenance,
      interpolation: interpolationProvenance,
      solver: solverProvenance,
      sidewalkPosition: sidewalkPositionProvenance,
    }),
  );

  const kerbNodes = new Map(pack.kerbNodes.map((kerb) => [kerb.osmNodeKey, kerb]));
  const compiledCrossings = pack.crossings
    .filter((crossing) => ["w932009535", "w932009532"].includes(crossing.crossingWayKey))
    .sort((a, b) => (a.carriagewayObservation?.roadChainageMeters ?? 0) - (b.carriagewayObservation?.roadChainageMeters ?? 0))
    .map((crossing) => compileCrossing(crossing, kerbNodes, samples, provenance, fallbackWidthProvenance));

  const insufficientReasons: CirculationInsufficientReason[] = [
    "carriageway-checkpoint-fail",
    "sidewalk-checkpoint-insufficient-evidence",
    "curb-checkpoint-fail",
    "vertical-profile-unmeasured",
    "corner-radius-unmeasured",
    "sidewalk-position-unvalidated",
  ];

  const assembly: CirculationAssembly = {
    id: CIRCULATION_FIRST_ASSEMBLY_ID,
    roadLineId: CIRCULATION_FIRST_ROAD_LINE_ID,
    chainageStartMeters: CIRCULATION_FIRST_CHAINAGE_START_METERS,
    chainageEndMeters: CIRCULATION_FIRST_CHAINAGE_END_METERS,
    direction: "osm-way",
    status: "constructible",
    insufficientReasons,
    provenance: provenance.entries,
    stations,
    crossings: compiledCrossings.map((entry) => entry.crossing),
    intersectionReturns: [],
    replacement: {
      road: {
        lineId: CIRCULATION_FIRST_ROAD_LINE_ID,
        chainageStartMeters: CIRCULATION_FIRST_CHAINAGE_START_METERS,
        chainageEndMeters: CIRCULATION_FIRST_CHAINAGE_END_METERS,
      },
      crossings: compiledCrossings.map((entry) => ({ lineId: entry.crossing.lineId, mode: "full-line" })),
      sidewalks: [],
    },
    diagnostics: {
      crossingWidthChecks: compiledCrossings.map((entry) => entry.diagnostic),
      sidewalkOverlapOrGapDiagnostics: [
        "Detailed left sidewalk construction is omitted: positive left-side evidence is discontinuous in the slice and, where present, uses only the derived/low 2.0m fallback width rather than a measured/high polygon width.",
        "Right sidewalk raw centerline/edge offsets are diagnostic-only because they overlap the measured carriageway by as much as roughly 2m in this slice; construction uses the explicit curb-aligned solver constraint.",
      ],
    },
  };

  const circulation: WorldCirculation = {
    schemaVersion: CIRCULATION_SCHEMA_VERSION,
    generatorVersion: CIRCULATION_COMPILER_VERSION,
    evidencePackId: CIRCULATION_EVIDENCE_PACK_ID,
    evidencePackSha256: hashes.evidencePackSha256,
    validationReportSha256: hashes.validationReportSha256,
    evidenceGeneratedAt: pack.generatedAt,
    coordinateSystem: "east-up-south-local-meters",
    templates: [
      {
        id: "curb-gutter-authored-v1",
        provenanceRef: templateProvenance,
        carriagewayEdgeReference: "curb-face",
        gutterWidthMeters: 0.45,
        gutterDepressionMeters: 0.03,
        curbRevealMeters: 0.15,
        curbTopWidthMeters: 0.15,
        rampWidthMeters: 1.5,
        rampRunMeters: 1.2,
        tactileStripDepthMeters: 0.6,
        legacyBlendLengthMeters: 3,
      },
    ],
    assemblies: [assembly],
    rejectedCorridors: [
      {
        id: "central-grounds-network-circ-sc-v1",
        scope: "network",
        reasons: ["carriageway-checkpoint-fail", "sidewalk-checkpoint-insufficient-evidence", "curb-checkpoint-fail", "fallback-width-only", "corner-radius-unmeasured"],
        detail: `Network-wide detailed circulation construction remains rejected; only ${CIRCULATION_FIRST_ASSEMBLY_ID} is admitted as a renderer/contract vertical slice. ${(validationReport.circScBlockers ?? []).join(" ")}`.trim(),
        sourceRefs: pack.source.sourceRefs,
      },
    ],
  };

  const errors = validateWorldCirculation(circulation, { requireFirstSlice: true });
  if (errors.length) throw new Error(`compiled circulation payload failed schema validation: ${errors.join("; ")}`);
  return circulation;
}

function compileStationV2(
  raw: RawCrossSection,
  chainage: number,
  stationKind: CirculationStation["stationKind"],
  direct: boolean,
  provenance: {
    roadWidth: number;
    sidewalkWidth: number;
    interpolation: number;
    solver: number;
    sidewalkPosition: number;
  },
  sideAdmission: { left: boolean; right: boolean } = { left: true, right: true },
): CirculationStation {
  const dimensionalProvenance = direct ? provenance.roadWidth : provenance.interpolation;
  const basis = direct ? "measured-evidence" : "derived-evidence";
  const leftOffset = quantity(raw.leftEdgeOffset, basis, "geometry", dimensionalProvenance);
  const rightOffset = quantity(raw.rightEdgeOffset, basis, "geometry", dimensionalProvenance);
  const width = quantity(raw.width, basis, "geometry", dimensionalProvenance);

  const makeSide = (sideName: "left" | "right"): NonNullable<CirculationStation["sides"]["left"]> => {
    const evidence = sideName === "right" ? raw.rightSidewalk : raw.leftSidewalk;
    const edgeOffset = sideName === "right" ? raw.rightEdgeOffset : raw.leftEdgeOffset;
    const widthEvidence = evidence?.widthProvenance;
    const useMeasuredSidewalk = sideAdmission[sideName] && widthEvidence?.confidence === "measured" && widthEvidence.level === "high" && evidence?.widthMeters !== undefined;
    const observedNearEdge =
      evidence?.centerlineOffsetMeters !== undefined && evidence.widthMeters !== undefined
        ? evidence.centerlineOffsetMeters - evidence.widthMeters / 2 - edgeOffset
        : undefined;
    if (!useMeasuredSidewalk) {
      return {
        sidewalk: {
          presence: evidence?.presence ?? "unknown",
          ...(observedNearEdge !== undefined
            ? { observedNearEdgeOffsetMeters: quantity(observedNearEdge, "derived-evidence", "diagnostic-only", provenance.sidewalkPosition) }
            : {}),
          regularization: "omitted-insufficient-evidence",
        },
        curb: { construction: "authored-template", templateRef: 0 },
      };
    }
    return {
      sidewalk: {
        presence: evidence?.presence ?? "unknown",
        widthMeters: quantity(evidence!.widthMeters!, direct ? "measured-evidence" : "derived-evidence", "geometry", direct ? provenance.sidewalkWidth : provenance.interpolation),
        ...(observedNearEdge !== undefined
          ? { observedNearEdgeOffsetMeters: quantity(observedNearEdge, "derived-evidence", "diagnostic-only", provenance.sidewalkPosition) }
          : {}),
        solvedNearEdgeOffsetMeters: quantity(edgeOffset + 0.15, "solver-constraint", "geometry", provenance.solver),
        regularization: "curb-aligned-solver-constraint",
      },
      curb: { construction: "authored-template", templateRef: 0 },
    };
  };

  return {
    chainageMeters: roundMillimeters(chainage),
    center: [roundCentimeters(raw.center[0]), roundCentimeters(raw.center[1])],
    tangent: [roundMeters(raw.tangent[0], 6), roundMeters(raw.tangent[1], 6)],
    stationKind,
    carriageway: {
      leftEdgeOffsetMeters: leftOffset,
      rightEdgeOffsetMeters: rightOffset,
      widthMeters: width,
      widthStatus: raw.widthStatus,
      intersectionContext: direct ? raw.intersectionContext : false,
      profile: { kind: "flat", basis: "solver-constraint", evidenceStatus: "insufficient-evidence" },
    },
    sides: { left: makeSide("left"), right: makeSide("right") },
  };
}

function measuredHighPolygonSample(sample: CarriagewaySample): boolean {
  return (
    sample.widthMeters !== undefined &&
    sample.widthStatus === "authoritative-polygon" &&
    sample.widthProvenance.confidence === "measured" &&
    sample.widthProvenance.level === "high"
  );
}

function phaseASampleReason(sample: CarriagewaySample): CirculationInsufficientReason | undefined {
  if (sample.intersectionContext) return "intersection-context";
  if (!measuredHighPolygonSample(sample)) return "insufficient-carriageway-width";
  return undefined;
}

function formatChainageId(value: number): string {
  const rounded = roundMillimeters(value);
  if (Number.isInteger(rounded)) return String(rounded).padStart(6, "0");
  const [integer, fraction] = rounded.toFixed(3).split(".");
  return `${integer!.padStart(6, "0")}.${fraction}`;
}

interface PhaseASampleGroup {
  startIndex: number;
  endIndex: number;
  reason: CirculationInsufficientReason | undefined;
}

function groupPhaseASamples(samples: readonly CarriagewaySample[]): PhaseASampleGroup[] {
  const groups: PhaseASampleGroup[] = [];
  let start = 0;
  let reason = phaseASampleReason(samples[0]!);
  for (let index = 1; index < samples.length; index += 1) {
    const nextReason = phaseASampleReason(samples[index]!);
    const evidenceGap = samples[index]!.chainageMeters - samples[index - 1]!.chainageMeters;
    const breakGroup = nextReason !== reason || (reason === undefined && evidenceGap > 11);
    if (!breakGroup) continue;
    groups.push({ startIndex: start, endIndex: index - 1, reason });
    start = index;
    reason = nextReason;
  }
  groups.push({ startIndex: start, endIndex: samples.length - 1, reason });
  return groups;
}

function phaseAIntervalForGroup(samples: readonly CarriagewaySample[], roadLengthMeters: number, group: PhaseASampleGroup): { start: number; end: number } {
  const first = samples[group.startIndex]!;
  const last = samples[group.endIndex]!;
  const previous = group.startIndex > 0 ? samples[group.startIndex - 1] : undefined;
  const next = group.endIndex + 1 < samples.length ? samples[group.endIndex + 1] : undefined;
  const start = previous ? (previous.chainageMeters + first.chainageMeters) / 2 : Math.max(0, first.chainageMeters - CIRCULATION_PHASE_A_ENDPOINT_PADDING_METERS);
  const end = next ? (last.chainageMeters + next.chainageMeters) / 2 : Math.min(roadLengthMeters, last.chainageMeters + CIRCULATION_PHASE_A_ENDPOINT_PADDING_METERS);
  return { start: roundMillimeters(start), end: roundMillimeters(end) };
}

function compilePhaseAAssembly(
  pack: CirculationEvidencePack,
  road: CirculationEvidencePack["roads"][number],
  samples: readonly CarriagewaySample[],
  group: PhaseASampleGroup,
  interval: { start: number; end: number },
): CirculationAssembly {
  const runSamples = samples.slice(group.startIndex, group.endIndex + 1);
  const firstSample = runSamples[0]!;
  const lastSample = runSamples[runSamples.length - 1]!;
  const provenance = new ProvenanceBuilder();
  const templateProvenance = provenance.add({
    confidence: "authored",
    level: "low",
    method: "circ-sc-authored-curb-gutter-construction-template-v1",
    sourceRefs: [],
    assumptions: [
      "Curb, gutter, ramp, tactile-strip, and legacy-blend dimensions are authored product construction constants, not measurements.",
      "Measured pavement edges are treated as curb faces only for this explicitly labeled schematic construction template.",
    ],
  });
  provenance.add(road.centerlineProvenance);
  const roadWidthProvenance = provenance.add(firstSample.widthProvenance);
  const firstMeasuredSidewalk = runSamples.flatMap((sample) => [sample.sidewalk.left, sample.sidewalk.right]).find((side) => side?.widthProvenance?.confidence === "measured" && side.widthProvenance.level === "high");
  const sidewalkWidthProvenance = provenance.add(firstMeasuredSidewalk?.widthProvenance ?? firstSample.widthProvenance);
  const interpolationProvenance = provenance.add({
    confidence: "derived",
    level: "high",
    method: "piecewise-linear-interpolation-of-adjacent-measured-high-authoritative-polygon-stations",
    sourceRefs: firstSample.widthProvenance.sourceRefs,
    assumptions: [
      "Crossing-feature and endpoint stations interpolate only within the admitted contiguous non-intersection run; evidence stations themselves are not moved or smoothed.",
      "Assembly endpoint cross-sections reuse the nearest interior midblock cross-section for widths so intersection-influenced transects outside the admitted interval do not enter construction.",
    ],
  });
  const solverProvenance = provenance.add({
    confidence: "authored",
    level: "medium",
    method: "curb-aligned-solver-constraint-v1",
    sourceRefs: [],
    assumptions: [
      "Raw sidewalk centerline and edge offsets are not positionally validated and therefore do not move the constructed curb line.",
      "The detailed sidewalk near edge is solved flush outside the authored curb top rather than copied from conflicting raw offsets.",
    ],
  });
  const sidewalkPositionProvenance = provenance.add({
    confidence: "derived",
    level: "medium",
    method: "sidewalk-near-edge-offset-derived-from-unvalidated-polygon-centerline-and-width",
    sourceRefs: firstMeasuredSidewalk?.widthProvenance?.sourceRefs ?? [],
    assumptions: ["This diagnostic exposes overlap/gap conflict in the evidence pack; it is not a construction position."],
  });

  const crossingEvidence = pack.crossings
    .filter((crossing) => crossing.carriagewayObservation?.roadWayKey === road.osmWayKey)
    .filter((crossing) => {
      const chainage = crossing.carriagewayObservation?.roadChainageMeters;
      return chainage !== undefined && chainage > interval.start && chainage < interval.end;
    })
    .sort((a, b) => (a.carriagewayObservation?.roadChainageMeters ?? 0) - (b.carriagewayObservation?.roadChainageMeters ?? 0));
  const fallbackWidthProvenance = provenance.add({
    confidence: "derived",
    level: "low",
    method: "osm-pedestrian-default-width",
    sourceRefs: crossingEvidence.map((crossing) => `OPENSTREETMAP_OVERPASS_API#way/${crossing.crossingWayKey.slice(1)}`),
    assumptions: ["The 2.0m crossing width is legacy styling fallback only and never constrains physical pavement or collision geometry."],
  });

  const polygonSamples = samples.filter(measuredHighPolygonSample);
  const nearestInterior = (chainage: number): RawCrossSection => {
    const sample = chainage <= firstSample.chainageMeters ? firstSample : lastSample;
    return interpolateCrossSection(runSamples, sample.chainageMeters);
  };
  const endpointRaw = (chainage: number): RawCrossSection => {
    const raw = interpolateCrossSection(polygonSamples, chainage);
    return copyInteriorCrossSection(raw, nearestInterior(chainage));
  };
  const chainages = new Map<number, { kind: CirculationStation["stationKind"]; direct: boolean; raw: RawCrossSection }>();
  chainages.set(roundMillimeters(interval.start), { kind: "assembly-endpoint", direct: false, raw: endpointRaw(interval.start) });
  for (const sample of runSamples) chainages.set(roundMillimeters(sample.chainageMeters), { kind: "evidence", direct: true, raw: interpolateCrossSection(runSamples, sample.chainageMeters) });
  for (const crossing of crossingEvidence) {
    const chainage = roundMillimeters(crossing.carriagewayObservation!.roadChainageMeters);
    if (!chainages.has(chainage)) chainages.set(chainage, { kind: "crossing-feature", direct: false, raw: interpolateCrossSection(runSamples, chainage) });
  }
  chainages.set(roundMillimeters(interval.end), { kind: "assembly-endpoint", direct: false, raw: endpointRaw(interval.end) });
  const measuredSide = (sample: CarriagewaySample, side: "left" | "right"): boolean => {
    const evidence = sample.sidewalk[side];
    return evidence?.widthMeters !== undefined && evidence.widthProvenance?.confidence === "measured" && evidence.widthProvenance.level === "high";
  };
  const sideAdmissionFor = (chainage: number, kind: CirculationStation["stationKind"]): { left: boolean; right: boolean } => {
    if (kind === "assembly-endpoint") {
      const sample = chainage <= firstSample.chainageMeters ? firstSample : lastSample;
      return { left: measuredSide(sample, "left"), right: measuredSide(sample, "right") };
    }
    if (kind === "evidence") {
      const sample = runSamples.find((candidate) => roundMillimeters(candidate.chainageMeters) === roundMillimeters(chainage)) ?? firstSample;
      return { left: measuredSide(sample, "left"), right: measuredSide(sample, "right") };
    }
    const [before, after] = bracketingSamples(runSamples, chainage);
    return {
      left: measuredSide(before, "left") && measuredSide(after, "left"),
      right: measuredSide(before, "right") && measuredSide(after, "right"),
    };
  };
  const stations = [...chainages.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([chainage, spec]) => compileStationV2(spec.raw, chainage, spec.kind, spec.direct, {
      roadWidth: roadWidthProvenance,
      sidewalkWidth: sidewalkWidthProvenance,
      interpolation: interpolationProvenance,
      solver: solverProvenance,
      sidewalkPosition: sidewalkPositionProvenance,
    }, sideAdmissionFor(chainage, spec.kind)));

  const kerbNodes = new Map(pack.kerbNodes.map((kerb) => [kerb.osmNodeKey, kerb]));
  const compiledCrossings = crossingEvidence.map((crossing) => compileCrossing(crossing, kerbNodes, runSamples, provenance, fallbackWidthProvenance, road.osmWayKey));
  const leftConstructed = stations.some((station) => station.sides.left?.sidewalk?.widthMeters !== undefined);
  const rightConstructed = stations.some((station) => station.sides.right?.sidewalk?.widthMeters !== undefined);
  const insufficientReasons: CirculationInsufficientReason[] = [
    "carriageway-checkpoint-fail",
    "sidewalk-checkpoint-insufficient-evidence",
    "curb-checkpoint-fail",
    "vertical-profile-unmeasured",
    "corner-radius-unmeasured",
    "sidewalk-position-unvalidated",
    ...(leftConstructed ? [] : ["insufficient-left-sidewalk-width" as const]),
    ...(rightConstructed ? [] : ["insufficient-right-sidewalk-width" as const]),
  ];
  const id = `circ/${road.osmWayKey}/${formatChainageId(interval.start)}-${formatChainageId(interval.end)}`;
  return {
    id,
    roadLineId: road.osmWayKey,
    chainageStartMeters: interval.start,
    chainageEndMeters: interval.end,
    direction: "osm-way",
    status: "constructible",
    insufficientReasons,
    admission: {
      sourceLineId: road.osmWayKey,
      evidenceStatus: "measured-high-authoritative-polygon",
      selectionRule: "contiguous-non-intersection-midblock-run-v1",
      sampleKeys: runSamples.map((sample) => sample.sampleKey),
      minimumRunLengthMeters: CIRCULATION_PHASE_A_MIN_RUN_LENGTH_METERS,
      endpointPaddingMeters: CIRCULATION_PHASE_A_ENDPOINT_PADDING_METERS,
    },
    provenance: provenance.entries,
    stations,
    crossings: compiledCrossings.map((entry) => entry.crossing),
    intersectionReturns: [],
    replacement: {
      road: { lineId: road.osmWayKey, chainageStartMeters: interval.start, chainageEndMeters: interval.end },
      crossings: compiledCrossings.map((entry) => ({ lineId: entry.crossing.lineId, mode: "full-line" })),
      sidewalks: [],
    },
    diagnostics: {
      crossingWidthChecks: compiledCrossings.map((entry) => entry.diagnostic),
      sidewalkOverlapOrGapDiagnostics: [
        ...(leftConstructed ? [] : ["Detailed left sidewalk construction is omitted in this assembly because continuous measured/high polygon width evidence is unavailable."]),
        ...(rightConstructed ? [] : ["Detailed right sidewalk construction is omitted in this assembly because continuous measured/high polygon width evidence is unavailable."]),
        "Sidewalk raw centerline/edge offsets are diagnostic-only because they are not positionally validated; construction uses the explicit curb-aligned solver constraint.",
      ],
    },
  };
}

export function compileCirculationEvidenceV2(
  pack: CirculationEvidencePack,
  validationReport: CirculationValidationReportArtifact,
  hashes: { evidencePackSha256: string; validationReportSha256: string },
): WorldCirculation {
  const evidenceErrors = validateCirculationEvidencePack(pack);
  if (evidenceErrors.length) throw new Error(`pinned circulation evidence failed validation: ${evidenceErrors.join("; ")}`);
  if (hashes.evidencePackSha256 !== CIRCULATION_EVIDENCE_SHA256 || hashes.validationReportSha256 !== CIRCULATION_VALIDATION_REPORT_SHA256) {
    throw new Error("circulation evidence artifacts do not match the pinned CIRC-SC SHA-256 contract");
  }
  const assemblies: CirculationAssembly[] = [];
  const rejectedCorridors: WorldCirculation["rejectedCorridors"] = [];
  let templateProvenance = 0;
  for (const roadLineId of CIRCULATION_PHASE_A_SOURCE_WAY_ALLOWLIST) {
    const road = pack.roads.find((candidate) => candidate.osmWayKey === roadLineId);
    if (!road) throw new Error(`${roadLineId} is missing from the pinned circulation evidence pack`);
    const samples = [...road.samples].sort((a, b) => a.chainageMeters - b.chainageMeters);
    if (samples.length === 0) continue;
    for (const group of groupPhaseASamples(samples)) {
      const interval = phaseAIntervalForGroup(samples, road.lengthMeters, group);
      if (!(interval.end > interval.start)) continue;
      if (group.reason === undefined && interval.end - interval.start >= CIRCULATION_PHASE_A_MIN_RUN_LENGTH_METERS) {
        const assembly = compilePhaseAAssembly(pack, road, samples, group, interval);
        templateProvenance = assembly.provenance.findIndex((entry) => entry.method === "circ-sc-authored-curb-gutter-construction-template-v1");
        assemblies.push(assembly);
      } else {
        const reason = group.reason ?? "noncontinuous-evidence";
        const groupSamples = samples.slice(group.startIndex, group.endIndex + 1);
        rejectedCorridors.push({
          id: `reject/${road.osmWayKey}/${formatChainageId(interval.start)}-${formatChainageId(interval.end)}`,
          scope: "corridor",
          reasons: group.reason === undefined ? ["noncontinuous-evidence"] : [reason],
          detail:
            group.reason === undefined
              ? `Contiguous measured/high non-intersection evidence covers only ${roundMeters(interval.end - interval.start, 3)}m, below the ${CIRCULATION_PHASE_A_MIN_RUN_LENGTH_METERS}m Phase A minimum useful run.`
              : `Evidence samples in this exact interval are excluded by deterministic Phase A admission: ${reason}.`,
          sourceRefs: [...new Set(groupSamples.flatMap((sample) => sample.widthProvenance.sourceRefs))].sort(),
          roadLineId: road.osmWayKey,
          chainageStartMeters: interval.start,
          chainageEndMeters: interval.end,
          sampleKeys: groupSamples.map((sample) => sample.sampleKey),
        });
      }
    }
  }
  rejectedCorridors.push({
    id: "central-grounds-network-circ-sc-v2",
    scope: "network",
    reasons: ["carriageway-checkpoint-fail", "sidewalk-checkpoint-insufficient-evidence", "curb-checkpoint-fail", "fallback-width-only", "corner-radius-unmeasured", "vertical-profile-unmeasured"],
    detail: `Network-wide detailed circulation construction remains rejected; Phase A admits only deterministic measured/high non-intersection runs from the closed source-way allowlist. ${(validationReport.circScBlockers ?? []).join(" ")}`.trim(),
    sourceRefs: pack.source.sourceRefs,
  });

  const circulation: WorldCirculation = {
    schemaVersion: CIRCULATION_SCHEMA_VERSION_V2,
    generatorVersion: CIRCULATION_COMPILER_VERSION_V2,
    evidencePackId: CIRCULATION_EVIDENCE_PACK_ID,
    evidencePackSha256: hashes.evidencePackSha256,
    validationReportSha256: hashes.validationReportSha256,
    evidenceGeneratedAt: pack.generatedAt,
    coordinateSystem: "east-up-south-local-meters",
    templates: [
      {
        id: "curb-gutter-authored-v1",
        provenanceRef: templateProvenance,
        carriagewayEdgeReference: "curb-face",
        gutterWidthMeters: 0.45,
        gutterDepressionMeters: 0.03,
        curbRevealMeters: 0.15,
        curbTopWidthMeters: 0.15,
        rampWidthMeters: 1.5,
        rampRunMeters: 1.2,
        tactileStripDepthMeters: 0.6,
        legacyBlendLengthMeters: 3,
      },
    ],
    assemblies,
    rejectedCorridors,
  };
  const errors = validateWorldCirculation(circulation);
  if (errors.length) throw new Error(`compiled schema v2 circulation payload failed validation: ${errors.join("; ")}`);
  return circulation;
}

export async function compilePinnedCirculationV2(rootDirectory = process.cwd()): Promise<WorldCirculation> {
  const pinned = await loadPinnedCirculationEvidence(rootDirectory);
  return compileCirculationEvidenceV2(pinned.pack, pinned.validationReport, {
    evidencePackSha256: pinned.evidencePackSha256,
    validationReportSha256: pinned.validationReportSha256,
  });
}

export async function loadPinnedCirculationEvidence(rootDirectory = process.cwd()): Promise<PinnedCirculationEvidence> {
  const directory = path.join(rootDirectory, "data", "evidence", "circulation", "circulation-evidence-v1");
  const evidencePath = path.join(directory, "circulation-evidence.v1.json");
  const validationPath = path.join(directory, "validation-report.v1.json");
  const [evidenceBytes, validationBytes] = await Promise.all([readFile(evidencePath), readFile(validationPath)]);
  const evidencePackSha256 = sha256(evidenceBytes);
  const validationReportSha256 = sha256(validationBytes);
  if (evidencePackSha256 !== CIRCULATION_EVIDENCE_SHA256) {
    throw new Error(`circulation evidence pack SHA-256 ${evidencePackSha256} does not match pinned ${CIRCULATION_EVIDENCE_SHA256}`);
  }
  if (validationReportSha256 !== CIRCULATION_VALIDATION_REPORT_SHA256) {
    throw new Error(`circulation validation report SHA-256 ${validationReportSha256} does not match pinned ${CIRCULATION_VALIDATION_REPORT_SHA256}`);
  }
  return {
    pack: JSON.parse(evidenceBytes.toString("utf8")) as CirculationEvidencePack,
    validationReport: JSON.parse(validationBytes.toString("utf8")) as CirculationValidationReportArtifact,
    evidencePackSha256,
    validationReportSha256,
  };
}

export async function compilePinnedCirculation(rootDirectory = process.cwd()): Promise<WorldCirculation> {
  const pinned = await loadPinnedCirculationEvidence(rootDirectory);
  return compileCirculationEvidence(pinned.pack, pinned.validationReport, {
    evidencePackSha256: pinned.evidencePackSha256,
    validationReportSha256: pinned.validationReportSha256,
  });
}
