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
import { CIRCULATION_SCHEMA_VERSION } from "../../src/types/world";
import type { CarriagewaySample, CirculationEvidencePack, CrossingEvidence, KerbNodeEvidence } from "./circulation-evidence";
import { validateCirculationEvidencePack } from "./circulation-evidence";
import {
  CIRCULATION_COMPILER_VERSION,
  CIRCULATION_EVIDENCE_PACK_ID,
  CIRCULATION_EVIDENCE_SHA256,
  CIRCULATION_FIRST_ASSEMBLY_ID,
  CIRCULATION_FIRST_CHAINAGE_END_METERS,
  CIRCULATION_FIRST_CHAINAGE_START_METERS,
  CIRCULATION_FIRST_ROAD_LINE_ID,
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
): { crossing: CirculationCrossing; diagnostic: CirculationAssembly["diagnostics"]["crossingWidthChecks"][number] } {
  const observation = crossingEvidence.carriagewayObservation;
  if (!observation || observation.roadWayKey !== CIRCULATION_FIRST_ROAD_LINE_ID) {
    throw new Error(`${crossingEvidence.crossingWayKey} has no carriageway observation on ${CIRCULATION_FIRST_ROAD_LINE_ID}`);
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
