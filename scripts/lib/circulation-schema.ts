import { createHash } from "node:crypto";
import type {
  CirculationAssembly,
  CirculationProvenanceEntry,
  CirculationQuantity,
  CirculationStation,
  WorldCirculation,
} from "../../src/types/world";
import { CIRCULATION_SCHEMA_VERSION, CIRCULATION_SCHEMA_VERSION_V2 } from "../../src/types/world";

export const CIRCULATION_COMPILER_VERSION = "circ-sc-compiler-v1";
export const CIRCULATION_COMPILER_VERSION_V2 = "circ-sc-compiler-v2";
export const CIRCULATION_PHASE_A_SOURCE_WAY_ALLOWLIST = [
  "w19779492",
  "w19779352",
  "w19780202",
  "w656867826",
  "w656867827",
  "w135994164",
  "w259324940",
  "w339389078",
  "w341713427",
] as const;
export const CIRCULATION_PHASE_A_MAX_SOURCE_WAYS = 9;
export const CIRCULATION_PHASE_A_MIN_RUN_LENGTH_METERS = 35;
export const CIRCULATION_PHASE_A_ENDPOINT_PADDING_METERS = 5;
export const CIRCULATION_PHASE_A_PAYLOAD_BUDGET_BYTES = 256 * 1024;
export const CIRCULATION_EVIDENCE_PACK_ID = "central-grounds-circulation-evidence-v1";
export const CIRCULATION_EVIDENCE_SHA256 = "f950d30da12a1bd4cf78eded9689dcad7690889598c692374f3f14a8d4511d6b";
export const CIRCULATION_VALIDATION_REPORT_SHA256 = "264d259bee3a535c60643a78097d04b874d64fc46f24d3b4634e63d640ca3e63";
export const CIRCULATION_FIRST_ASSEMBLY_ID = "circ/w19779492/000045-000115";
export const CIRCULATION_FIRST_ROAD_LINE_ID = "w19779492";
export const CIRCULATION_FIRST_CHAINAGE_START_METERS = 45;
export const CIRCULATION_FIRST_CHAINAGE_END_METERS = 115;

const SHA256_PATTERN = /^[a-f0-9]{64}$/;

export function roundMeters(value: number, digits: number): number {
  const rounded = Number(value.toFixed(digits));
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function roundCentimeters(value: number): number {
  return roundMeters(value, 2);
}

export function roundMillimeters(value: number): number {
  return roundMeters(value, 3);
}

function isCentimeterQuantized(value: number): boolean {
  return Math.abs(value * 100 - Math.round(value * 100)) <= 1e-7;
}

function isMillimeterQuantized(value: number): boolean {
  return Math.abs(value * 1000 - Math.round(value * 1000)) <= 1e-7;
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (typeof value === "number") return Object.is(value, -0) ? 0 : value;
  if (typeof value !== "object" || value === null) return value;
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    const child = (value as Record<string, unknown>)[key];
    if (child !== undefined) result[key] = canonicalize(child);
  }
  return result;
}

export function canonicalCirculationJson(circulation: WorldCirculation): string {
  return JSON.stringify(canonicalize(circulation));
}

export function semanticCirculationHash(circulation: WorldCirculation): string {
  return createHash("sha256").update(canonicalCirculationJson(circulation)).digest("hex");
}

function validateQuantity(
  quantity: CirculationQuantity,
  provenance: readonly CirculationProvenanceEntry[],
  label: string,
  errors: string[],
  options: { ratio?: boolean } = {},
): void {
  if (!Number.isFinite(quantity.valueMeters)) errors.push(`${label} must be finite`);
  if (!options.ratio && !isCentimeterQuantized(quantity.valueMeters)) errors.push(`${label} is not quantized to centimeters`);
  if (options.ratio && Math.abs(quantity.valueMeters * 100000 - Math.round(quantity.valueMeters * 100000)) > 1e-7) {
    errors.push(`${label} is not quantized to five decimal places`);
  }
  if (quantity.provenanceRef === undefined) {
    errors.push(`${label} is missing provenanceRef`);
    return;
  }
  if (!Number.isInteger(quantity.provenanceRef) || quantity.provenanceRef < 0 || quantity.provenanceRef >= provenance.length) {
    errors.push(`${label} has out-of-range provenanceRef ${quantity.provenanceRef}`);
    return;
  }
  const entry = provenance[quantity.provenanceRef]!;
  if (quantity.use === "geometry" && entry.level === "low") {
    errors.push(`${label} uses low-confidence ${entry.confidence} evidence for physical geometry`);
  }
}

function quantityProvenance(quantity: CirculationQuantity, provenance: readonly CirculationProvenanceEntry[]): CirculationProvenanceEntry | undefined {
  return quantity.provenanceRef === undefined ? undefined : provenance[quantity.provenanceRef];
}

function validateSideStations(station: CirculationStation, assembly: CirculationAssembly, errors: string[]): void {
  for (const sideName of ["left", "right"] as const) {
    const side = station.sides[sideName];
    if (!side) continue;
    const label = `${assembly.id} station ${station.chainageMeters} ${sideName}`;
    if (side.sidewalk) {
      const sidewalk = side.sidewalk;
      if (sidewalk.widthMeters) validateQuantity(sidewalk.widthMeters, assembly.provenance, `${label} sidewalk width`, errors);
      if (sidewalk.observedNearEdgeOffsetMeters) {
        validateQuantity(sidewalk.observedNearEdgeOffsetMeters, assembly.provenance, `${label} observed sidewalk near-edge offset`, errors);
        if (sidewalk.observedNearEdgeOffsetMeters.use !== "diagnostic-only") {
          errors.push(`${label} observed sidewalk near-edge offset must be diagnostic-only in CIRC-SC v1`);
        }
      }
      if (sidewalk.solvedNearEdgeOffsetMeters) {
        validateQuantity(sidewalk.solvedNearEdgeOffsetMeters, assembly.provenance, `${label} solved sidewalk near-edge offset`, errors);
      }
      if (sidewalk.regularization === "omitted-insufficient-evidence") {
        if (sidewalk.widthMeters?.use === "geometry" || sidewalk.solvedNearEdgeOffsetMeters?.use === "geometry") {
          errors.push(`${label} marks omitted sidewalk geometry as physical geometry`);
        }
      } else if (!sidewalk.solvedNearEdgeOffsetMeters) {
        errors.push(`${label} constructible sidewalk is missing its solved near-edge offset`);
      }
      if (sidewalk.crossfallRatio) validateQuantity(sidewalk.crossfallRatio, assembly.provenance, `${label} sidewalk crossfall`, errors, { ratio: true });
    }
    if (side.verge) validateQuantity(side.verge.widthMeters, assembly.provenance, `${label} verge width`, errors);
    if (side.curb.construction === "authored-template") {
      if (side.curb.templateRef === undefined) errors.push(`${label} authored curb is missing templateRef`);
    } else if (side.curb.templateRef !== undefined) {
      errors.push(`${label} omitted curb must not reference a construction template`);
    }
  }
}

function validateAssembly(assembly: CirculationAssembly, circulation: WorldCirculation, errors: string[]): void {
  if (!assembly.id) errors.push("circulation assembly is missing id");
  if (!assembly.roadLineId) errors.push(`${assembly.id} is missing roadLineId`);
  if (!(assembly.chainageStartMeters < assembly.chainageEndMeters)) errors.push(`${assembly.id} has an invalid chainage range`);
  if (assembly.provenance.length === 0) errors.push(`${assembly.id} has no provenance entries`);
  for (const [index, entry] of assembly.provenance.entries()) {
    if (!entry.method) errors.push(`${assembly.id} provenance ${index} is missing method`);
    if (!Array.isArray(entry.sourceRefs)) errors.push(`${assembly.id} provenance ${index} sourceRefs must be an array`);
  }

  let previousChainage = -Infinity;
  for (const station of assembly.stations) {
    if (!(station.chainageMeters > previousChainage)) errors.push(`${assembly.id} stations are not strictly chainage sorted`);
    previousChainage = station.chainageMeters;
    if (!isMillimeterQuantized(station.chainageMeters)) errors.push(`${assembly.id} station ${station.chainageMeters} chainage is not millimeter quantized`);
    if (!station.center.every(isCentimeterQuantized)) errors.push(`${assembly.id} station ${station.chainageMeters} center is not centimeter quantized`);
    const tangentLength = Math.hypot(station.tangent[0], station.tangent[1]);
    if (!(Math.abs(tangentLength - 1) <= 0.00001)) errors.push(`${assembly.id} station ${station.chainageMeters} tangent is not unit length`);
    validateQuantity(station.carriageway.leftEdgeOffsetMeters, assembly.provenance, `${assembly.id} station ${station.chainageMeters} left edge offset`, errors);
    validateQuantity(station.carriageway.rightEdgeOffsetMeters, assembly.provenance, `${assembly.id} station ${station.chainageMeters} right edge offset`, errors);
    validateQuantity(station.carriageway.widthMeters, assembly.provenance, `${assembly.id} station ${station.chainageMeters} carriageway width`, errors);
    if (station.carriageway.widthMeters.use === "geometry" && station.carriageway.widthStatus !== "authoritative-polygon") {
      errors.push(`${assembly.id} station ${station.chainageMeters} uses non-authoritative ${station.carriageway.widthStatus} width for geometry`);
    }
    if (station.stationKind === "evidence") {
      const widthProvenance = quantityProvenance(station.carriageway.widthMeters, assembly.provenance);
      if (widthProvenance?.confidence !== "measured" || widthProvenance.level !== "high") {
        errors.push(`${assembly.id} evidence station ${station.chainageMeters} carriageway width is not measured/high`);
      }
      if (station.carriageway.intersectionContext) errors.push(`${assembly.id} evidence station ${station.chainageMeters} remains in intersection context`);
    }
    if (station.carriageway.profile.kind === "flat") {
      if (station.carriageway.profile.basis !== "solver-constraint" || station.carriageway.profile.evidenceStatus !== "insufficient-evidence") {
        errors.push(`${assembly.id} station ${station.chainageMeters} flat profile is not honestly labeled as a solver constraint`);
      }
    } else if (station.carriageway.profile.kind === "crown") {
      validateQuantity(station.carriageway.profile.centerlineRiseMeters, assembly.provenance, `${assembly.id} station ${station.chainageMeters} crown rise`, errors);
    } else {
      validateQuantity(station.carriageway.profile.ratio, assembly.provenance, `${assembly.id} station ${station.chainageMeters} crossfall ratio`, errors, { ratio: true });
    }
    validateSideStations(station, assembly, errors);
  }

  for (const crossing of assembly.crossings) {
    if (!crossing.lineId) errors.push(`${assembly.id} has a crossing without lineId`);
    if (crossing.centerline.length < 2) errors.push(`${assembly.id} crossing ${crossing.lineId} has fewer than two centerline points`);
    for (const point of crossing.centerline) {
      if (!point.every(isCentimeterQuantized)) errors.push(`${assembly.id} crossing ${crossing.lineId} centerline is not centimeter quantized`);
    }
    if (!isMillimeterQuantized(crossing.roadChainageMeters)) errors.push(`${assembly.id} crossing ${crossing.lineId} road chainage is not millimeter quantized`);
    validateQuantity(crossing.visualWidthMeters, assembly.provenance, `${assembly.id} crossing ${crossing.lineId} visual width`, errors);
    if (crossing.visualWidthMeters.use === "geometry") errors.push(`${assembly.id} crossing ${crossing.lineId} fallback visual width is marked for physical geometry`);
    if (crossing.endpoints.length !== 2) errors.push(`${assembly.id} crossing ${crossing.lineId} must have exactly two endpoints`);
    const sides = new Set(crossing.endpoints.map((endpoint) => endpoint.side));
    if (crossing.endpoints.length === 2 && sides.size !== 2) errors.push(`${assembly.id} crossing ${crossing.lineId} endpoints do not span both sides`);
    for (const endpoint of crossing.endpoints) {
      if (!endpoint.position.every(isCentimeterQuantized)) errors.push(`${assembly.id} crossing ${crossing.lineId} endpoint ${endpoint.nodeKey} is not centimeter quantized`);
      if (!Number.isInteger(endpoint.provenanceRef) || endpoint.provenanceRef < 0 || endpoint.provenanceRef >= assembly.provenance.length) {
        errors.push(`${assembly.id} crossing ${crossing.lineId} endpoint ${endpoint.nodeKey} has out-of-range provenanceRef`);
      }
      if (endpoint.curbRampObservation === "supported" && endpoint.treatment !== "geometric-lowered-or-flush-ramp") {
        errors.push(`${assembly.id} crossing ${crossing.lineId} endpoint ${endpoint.nodeKey} supported ramp evidence does not control treatment`);
      }
      if (endpoint.curbRampObservation === "unknown" && endpoint.treatment !== "paint-only-unknown") {
        errors.push(`${assembly.id} crossing ${crossing.lineId} endpoint ${endpoint.nodeKey} unknown kerb evidence does not control treatment`);
      }
      if (endpoint.curbRampObservation === "not-indicated" && endpoint.treatment !== "no-ramp-raised-or-not-indicated") {
        errors.push(`${assembly.id} crossing ${crossing.lineId} endpoint ${endpoint.nodeKey} negative ramp evidence does not control treatment`);
      }
    }
  }

  for (const check of assembly.diagnostics.crossingWidthChecks) {
    for (const [label, value] of [
      ["road chainage", check.roadChainageMeters],
      ["polygon width", check.polygonWidthMeters],
      ["observed span", check.observedSpanMeters],
      ["signed error", check.signedErrorMeters],
    ] as const) {
      if (!Number.isFinite(value) || !isMillimeterQuantized(value)) errors.push(`${assembly.id} crossing diagnostic ${check.crossingLineId} ${label} is not millimeter quantized`);
    }
    const recomputed = roundMillimeters(check.observedSpanMeters - check.polygonWidthMeters);
    if (Math.abs(recomputed - check.signedErrorMeters) > 0.001) {
      errors.push(`${assembly.id} crossing diagnostic ${check.crossingLineId} signed error does not equal observed minus polygon width`);
    }
  }
}

export function validateWorldCirculation(circulation: WorldCirculation, options: { requireFirstSlice?: boolean } = {}): string[] {
  const errors: string[] = [];
  const isV1 = circulation.schemaVersion === CIRCULATION_SCHEMA_VERSION;
  const isV2 = circulation.schemaVersion === CIRCULATION_SCHEMA_VERSION_V2;
  if (!isV1 && !isV2) errors.push(`circulation schemaVersion must be ${CIRCULATION_SCHEMA_VERSION} or ${CIRCULATION_SCHEMA_VERSION_V2}`);
  const expectedGenerator = isV2 ? CIRCULATION_COMPILER_VERSION_V2 : CIRCULATION_COMPILER_VERSION;
  if (circulation.generatorVersion !== expectedGenerator) errors.push(`circulation generatorVersion must be ${expectedGenerator}`);
  if (circulation.evidencePackId !== CIRCULATION_EVIDENCE_PACK_ID) errors.push(`circulation evidencePackId must be ${CIRCULATION_EVIDENCE_PACK_ID}`);
  if (!SHA256_PATTERN.test(circulation.evidencePackSha256)) errors.push("circulation evidence pack hash is not lowercase SHA-256");
  if (!SHA256_PATTERN.test(circulation.validationReportSha256)) errors.push("circulation validation report hash is not lowercase SHA-256");
  if (circulation.evidencePackSha256 !== CIRCULATION_EVIDENCE_SHA256) errors.push("circulation evidence pack hash does not match the pinned CIRC-SC evidence artifact");
  if (circulation.validationReportSha256 !== CIRCULATION_VALIDATION_REPORT_SHA256) errors.push("circulation validation report hash does not match the pinned CIRC-SC validation artifact");
  if (!circulation.evidenceGeneratedAt) errors.push("circulation evidenceGeneratedAt is required for deterministic replay");
  if (circulation.coordinateSystem !== "east-up-south-local-meters") errors.push("circulation coordinateSystem must be east-up-south-local-meters");

  for (const [index, template] of circulation.templates.entries()) {
    if (template.id !== "curb-gutter-authored-v1") errors.push(`circulation template ${index} has unsupported id ${template.id}`);
    for (const [label, value, expected] of [
      ["gutterWidthMeters", template.gutterWidthMeters, 0.45],
      ["gutterDepressionMeters", template.gutterDepressionMeters, 0.03],
      ["curbRevealMeters", template.curbRevealMeters, 0.15],
      ["curbTopWidthMeters", template.curbTopWidthMeters, 0.15],
      ["rampWidthMeters", template.rampWidthMeters, 1.5],
      ["rampRunMeters", template.rampRunMeters, 1.2],
      ["tactileStripDepthMeters", template.tactileStripDepthMeters, 0.6],
      ["legacyBlendLengthMeters", template.legacyBlendLengthMeters, 3],
    ] as const) {
      if (value !== expected) errors.push(`circulation template ${template.id} ${label} must be the authored v1 value ${expected}`);
    }
    if (!Number.isInteger(template.provenanceRef) || template.provenanceRef < 0) errors.push(`circulation template ${template.id} has invalid provenanceRef`);
  }

  for (const assembly of circulation.assemblies) validateAssembly(assembly, circulation, errors);

  if (isV2) {
    const allowlist = new Set<string>(CIRCULATION_PHASE_A_SOURCE_WAY_ALLOWLIST);
    const sourceIds = new Set<string>();
    if (circulation.assemblies.length > CIRCULATION_PHASE_A_MAX_SOURCE_WAYS) {
      errors.push(`schema v2 must not admit more than ${CIRCULATION_PHASE_A_MAX_SOURCE_WAYS} assemblies`);
    }
    for (const assembly of circulation.assemblies) {
      sourceIds.add(assembly.roadLineId);
      if (!allowlist.has(assembly.roadLineId)) errors.push(`${assembly.id} uses non-allowlisted source way ${assembly.roadLineId}`);
      const admission = assembly.admission;
      if (!admission) {
        errors.push(`${assembly.id} is missing schema v2 admission metadata`);
      } else {
        if (admission.sourceLineId !== assembly.roadLineId) errors.push(`${assembly.id} admission sourceLineId does not match roadLineId`);
        if (admission.evidenceStatus !== "measured-high-authoritative-polygon") errors.push(`${assembly.id} has unsupported admission evidence status`);
        if (admission.selectionRule !== "contiguous-non-intersection-midblock-run-v1") errors.push(`${assembly.id} has unsupported admission selection rule`);
        if (admission.sampleKeys.length === 0) errors.push(`${assembly.id} admission has no evidence sample keys`);
        if (admission.minimumRunLengthMeters !== CIRCULATION_PHASE_A_MIN_RUN_LENGTH_METERS) errors.push(`${assembly.id} admission minimum run length mismatch`);
        if (admission.endpointPaddingMeters !== CIRCULATION_PHASE_A_ENDPOINT_PADDING_METERS) errors.push(`${assembly.id} admission endpoint padding mismatch`);
      }
      if (!(assembly.chainageEndMeters - assembly.chainageStartMeters >= CIRCULATION_PHASE_A_MIN_RUN_LENGTH_METERS)) {
        errors.push(`${assembly.id} is shorter than the Phase A minimum useful run`);
      }
      for (const station of assembly.stations) {
        for (const quantity of [station.carriageway.leftEdgeOffsetMeters, station.carriageway.rightEdgeOffsetMeters, station.carriageway.widthMeters]) {
          const entry = quantity.provenanceRef === undefined ? undefined : assembly.provenance[quantity.provenanceRef];
          if (quantity.use === "geometry" && entry?.level === "low") errors.push(`${assembly.id} station ${station.chainageMeters} uses low-confidence fallback width`);
        }
      }
    }
    if (sourceIds.size > CIRCULATION_PHASE_A_MAX_SOURCE_WAYS) errors.push(`schema v2 uses more than ${CIRCULATION_PHASE_A_MAX_SOURCE_WAYS} source ways`);
    const byRoad = new Map<string, CirculationAssembly[]>();
    for (const assembly of circulation.assemblies) byRoad.set(assembly.roadLineId, [...(byRoad.get(assembly.roadLineId) ?? []), assembly]);
    for (const assemblies of byRoad.values()) {
      assemblies.sort((a, b) => a.chainageStartMeters - b.chainageStartMeters);
      for (let index = 1; index < assemblies.length; index += 1) {
        if (assemblies[index]!.chainageStartMeters < assemblies[index - 1]!.chainageEndMeters) errors.push(`${assemblies[index]!.id} overlaps a prior admitted interval`);
      }
    }
    for (const corridor of circulation.rejectedCorridors) {
      if (corridor.scope !== "corridor") continue;
      if (!corridor.roadLineId || corridor.chainageStartMeters === undefined || corridor.chainageEndMeters === undefined) {
        errors.push(`${corridor.id} corridor rejection is missing its exact road interval`);
      }
      if (!(corridor.chainageEndMeters! > corridor.chainageStartMeters!)) errors.push(`${corridor.id} corridor rejection has an invalid interval`);
      if (corridor.reasons.length === 0) errors.push(`${corridor.id} corridor rejection has no reason`);
    }
  }

  if (options.requireFirstSlice) {
    if (!isV1) {
      errors.push("requireFirstSlice legacy validation applies only to circulation schema v1");
    } else if (circulation.assemblies.length !== 1) {
      errors.push(`production circulation payload must contain exactly one assembly, got ${circulation.assemblies.length}`);
    } else {
      const assembly = circulation.assemblies[0]!;
      if (assembly.id !== CIRCULATION_FIRST_ASSEMBLY_ID) errors.push(`production circulation assembly must be ${CIRCULATION_FIRST_ASSEMBLY_ID}`);
      if (assembly.roadLineId !== CIRCULATION_FIRST_ROAD_LINE_ID) errors.push("production circulation assembly references the wrong road line");
      if (assembly.chainageStartMeters !== CIRCULATION_FIRST_CHAINAGE_START_METERS || assembly.chainageEndMeters !== CIRCULATION_FIRST_CHAINAGE_END_METERS) {
        errors.push("production circulation assembly chainage must be exactly 45..115m");
      }
      if (assembly.status !== "constructible") errors.push("production circulation assembly must be constructible");
      const crossingIds = assembly.crossings.map((crossing) => crossing.lineId).sort();
      if (crossingIds.join(",") !== "w932009532,w932009535") errors.push("production circulation assembly must represent exactly crossings w932009535 and w932009532");
      if (assembly.intersectionReturns.length !== 0) errors.push("production circulation assembly must not invent intersection returns");
      if (!assembly.insufficientReasons?.includes("corner-radius-unmeasured")) errors.push("production circulation assembly must explicitly record unmeasured corner radii");
      if (!assembly.insufficientReasons?.includes("vertical-profile-unmeasured")) errors.push("production circulation assembly must explicitly record unmeasured vertical profiles");
      if (!assembly.insufficientReasons?.includes("sidewalk-position-unvalidated")) errors.push("production circulation assembly must explicitly record unvalidated sidewalk positions");
    }
  }
  return errors;
}
