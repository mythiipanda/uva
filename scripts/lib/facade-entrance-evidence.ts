import type { Dirent } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { BuildingArchitecture, WorldSnapshot } from "../../src/types/world";
import { ARCHITECTURE_SOURCE_ENTRANCE } from "../../src/types/world";
import {
  ENTRANCE_TREATMENTS,
  FACADE_OPENINGS,
  FACADE_TRIMS,
  GROUND_FLOOR_TREATMENTS,
  ROOFLINE_TREATMENTS,
} from "../../src/game/world/pack-format";
import {
  ENTRANCE_JOIN_RADIUS_M,
  nearestFacadeEdgePoint,
  OSM_ENTRANCE_ACCESS_VALUES,
  OSM_ENTRANCE_DOOR_VALUES,
  OSM_ENTRANCE_KINDS,
  OSM_ENTRANCE_WHEELCHAIR_VALUES,
} from "./entrance-metadata";
import { FACADE_ENTRANCE_EVIDENCE_SOURCE_ID, type SourceRegistry } from "./source-registry";

export const FACADE_ENTRANCE_EVIDENCE_PACK_VERSION = 1;
export const FACADE_CENTER_JOIN_RADIUS_M = 5;

export type FacadeEntranceEvidenceStatus = "active" | "fixture" | "archived";
export type FacadeEntranceEvidenceConfidence = "high" | "medium" | "low";
export type FacadeEntranceFacadeRole = "primary" | "secondary" | "service" | "courtyard";
export type LocalPoint = readonly [x: number, z: number];

export type FacadeEntranceClassificationEvidence = Partial<
  Pick<BuildingArchitecture, "opening" | "groundFloor" | "trim" | "roofline" | "entrance">
>;

export type FacadeEntranceRhythmEvidence = Partial<
  Pick<BuildingArchitecture, "floorPitch" | "bayPitch" | "windowWidth" | "windowHeight">
>;

export interface FacadeEntranceEvidenceSource {
  sourceId: string;
  role: string;
  citation: string;
  observedAt?: string;
}

export interface FacadeEntranceTarget {
  buildingId: string;
  name?: string;
}

export interface FacadeEntrancePrimaryFacade {
  facadeId: string;
  centerLocal: LocalPoint;
  classification?: FacadeEntranceClassificationEvidence;
  rhythm?: FacadeEntranceRhythmEvidence;
}

export interface FacadeEntranceEntrance {
  entranceId: string;
  positionLocal: LocalPoint;
  osmElementId?: string;
  kind?: string;
  access?: string;
  wheelchair?: string;
  door?: string;
  level?: string;
  ref?: string;
  widthMeters?: number;
}

export interface FacadeEntranceFacade {
  facadeId: string;
  role: FacadeEntranceFacadeRole;
  centerLocal: LocalPoint;
  entrances: FacadeEntranceEntrance[];
}

export interface FacadeEntranceBuildingRecord {
  recordId: string;
  target: FacadeEntranceTarget;
  confidence: FacadeEntranceEvidenceConfidence;
  provenance: FacadeEntranceEvidenceSource[];
  primaryFacade: FacadeEntrancePrimaryFacade;
  facades: FacadeEntranceFacade[];
  notes?: string[];
}

export interface FacadeEntranceEvidencePack {
  packVersion: typeof FACADE_ENTRANCE_EVIDENCE_PACK_VERSION;
  packId: string;
  title: string;
  issuedAt: string;
  status: FacadeEntranceEvidenceStatus;
  curation: {
    lane: string;
    method: string;
    extent: string;
    sourceIds: string[];
  };
  records: FacadeEntranceBuildingRecord[];
}

export interface LoadedFacadeEntranceEvidencePack {
  filePath: string;
  artifactPath: string;
  pack: FacadeEntranceEvidencePack;
}

const PACK_KEYS = new Set(["packVersion", "packId", "title", "issuedAt", "status", "curation", "records"]);
const CURATION_KEYS = new Set(["lane", "method", "extent", "sourceIds"]);
const RECORD_KEYS = new Set(["recordId", "target", "confidence", "provenance", "primaryFacade", "facades", "notes"]);
const TARGET_KEYS = new Set(["buildingId", "name"]);
const PROVENANCE_KEYS = new Set(["sourceId", "role", "citation", "observedAt"]);
const PRIMARY_FACADE_KEYS = new Set(["facadeId", "centerLocal", "classification", "rhythm"]);
const FACADE_KEYS = new Set(["facadeId", "role", "centerLocal", "entrances"]);
const ENTRANCE_KEYS = new Set(["entranceId", "positionLocal", "osmElementId", "kind", "access", "wheelchair", "door", "level", "ref", "widthMeters"]);
const CLASSIFICATION_KEYS = ["opening", "groundFloor", "trim", "roofline", "entrance"] as const;
const RHYTHM_KEYS = ["floorPitch", "bayPitch", "windowWidth", "windowHeight"] as const;
const STATUSES = new Set<FacadeEntranceEvidenceStatus>(["active", "fixture", "archived"]);
const CONFIDENCE_VALUES = new Set<FacadeEntranceEvidenceConfidence>(["high", "medium", "low"]);
const FACADE_ROLES = new Set<FacadeEntranceFacadeRole>(["primary", "secondary", "service", "courtyard"]);

const CLASSIFICATION_VOCABULARY = {
  opening: FACADE_OPENINGS,
  groundFloor: GROUND_FLOOR_TREATMENTS,
  trim: FACADE_TRIMS,
  roofline: ROOFLINE_TREATMENTS,
  entrance: ENTRANCE_TREATMENTS,
} as const;

const RHYTHM_BOUNDS: Record<(typeof RHYTHM_KEYS)[number], readonly [min: number, max: number]> = {
  floorPitch: [2.2, 5],
  bayPitch: [1, 12],
  windowWidth: [0.2, 4],
  windowHeight: [0.2, 4],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function checkUnknownKeys(record: Record<string, unknown>, allowed: ReadonlySet<string>, label: string, errors: string[]): void {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) errors.push(`${label} has unknown field ${key}`);
  }
}

function requireString(record: Record<string, unknown>, key: string, label: string, errors: string[]): void {
  if (!nonEmptyString(record[key])) errors.push(`${label}.${key} must be a non-empty string`);
}

function validateSlug(value: unknown, label: string, errors: string[]): void {
  if (!nonEmptyString(value) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)) {
    errors.push(`${label} must be a lowercase hyphenated identifier`);
  }
}

function validateSourceId(value: unknown, label: string, errors: string[]): void {
  if (!nonEmptyString(value) || !/^[A-Za-z0-9][A-Za-z0-9_]*$/.test(value)) {
    errors.push(`${label} must be an alphanumeric snake-case source id`);
  }
}

function validateIsoUtc(value: unknown, label: string, errors: string[]): void {
  if (!nonEmptyString(value) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) || !Number.isFinite(new Date(value).getTime())) {
    errors.push(`${label} must be an ISO UTC timestamp`);
  }
}

function validateStringArray(value: unknown, label: string, errors: string[]): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    errors.push(`${label} must be a non-empty array of strings`);
    return [];
  }
  const result: string[] = [];
  for (const [index, item] of value.entries()) {
    if (!nonEmptyString(item)) errors.push(`${label}[${index}] must be a non-empty string`);
    else result.push(item);
  }
  if (new Set(result).size !== result.length) errors.push(`${label} contains duplicate values`);
  return result;
}

function validateLocalPoint(value: unknown, label: string, errors: string[]): boolean {
  if (!Array.isArray(value) || value.length !== 2) {
    errors.push(`${label} must be a two-element local x/z position`);
    return false;
  }
  const [x, z] = value;
  if (typeof x !== "number" || !Number.isFinite(x) || typeof z !== "number" || !Number.isFinite(z)) {
    errors.push(`${label} must contain finite numeric x/z coordinates`);
    return false;
  }
  if (Math.abs(x) > 5000 || Math.abs(z) > 5000) {
    errors.push(`${label} is outside the plausible local world extent`);
    return false;
  }
  return true;
}

function validateEnumValue(value: unknown, allowed: readonly string[] | ReadonlySet<string>, label: string, errors: string[]): void {
  const contains = Array.isArray(allowed)
    ? (allowed as readonly string[]).includes(value as string)
    : (allowed as ReadonlySet<string>).has(value as string);
  if (!nonEmptyString(value) || !contains) errors.push(`${label} has unsupported value ${String(value)}`);
}

function validateClassification(value: unknown, label: string, errors: string[]): boolean {
  if (value === undefined) return false;
  if (!isRecord(value)) {
    errors.push(`${label} must be an object`);
    return false;
  }
  checkUnknownKeys(value, new Set(CLASSIFICATION_KEYS), label, errors);
  let present = 0;
  for (const key of CLASSIFICATION_KEYS) {
    if (value[key] === undefined) continue;
    present += 1;
    validateEnumValue(value[key], CLASSIFICATION_VOCABULARY[key], `${label}.${key}`, errors);
  }
  if (present === 0) errors.push(`${label} must contain at least one classification field`);
  return present > 0;
}

function validateRhythm(value: unknown, label: string, errors: string[]): boolean {
  if (value === undefined) return false;
  if (!isRecord(value)) {
    errors.push(`${label} must be an object`);
    return false;
  }
  checkUnknownKeys(value, new Set(RHYTHM_KEYS), label, errors);
  let present = 0;
  for (const key of RHYTHM_KEYS) {
    const measurement = value[key];
    if (measurement === undefined) continue;
    present += 1;
    const [min, max] = RHYTHM_BOUNDS[key];
    if (typeof measurement !== "number" || !Number.isFinite(measurement) || measurement < min || measurement > max) {
      errors.push(`${label}.${key} must be a finite measurement between ${min}m and ${max}m`);
    }
  }
  if (present === 0) errors.push(`${label} must contain at least one rhythm field`);
  const floorPitch = value["floorPitch"];
  const windowHeight = value["windowHeight"];
  const bayPitch = value["bayPitch"];
  const windowWidth = value["windowWidth"];
  if (typeof floorPitch === "number" && typeof windowHeight === "number" && windowHeight >= floorPitch) {
    errors.push(`${label}.windowHeight must be smaller than floorPitch`);
  }
  if (typeof bayPitch === "number" && typeof windowWidth === "number" && windowWidth >= bayPitch) {
    errors.push(`${label}.windowWidth must be smaller than bayPitch`);
  }
  return present > 0;
}

function validateBuildingId(value: unknown, label: string, errors: string[]): void {
  if (!nonEmptyString(value) || !/^[nwr]\d+(?::\d+)?$/.test(value)) {
    errors.push(`${label} must be an emitted OSM building id such as w123 or r123:1`);
  }
}

function validateEvidenceEntrance(value: unknown, label: string, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(`${label} must be an object`);
    return;
  }
  checkUnknownKeys(value, ENTRANCE_KEYS, label, errors);
  validateSlug(value.entranceId, `${label}.entranceId`, errors);
  validateLocalPoint(value.positionLocal, `${label}.positionLocal`, errors);
  if (value.osmElementId !== undefined && (!nonEmptyString(value.osmElementId) || !/^[nwr]\d+$/.test(value.osmElementId))) {
    errors.push(`${label}.osmElementId must be an OSM element key such as n123`);
  }
  if (value.kind !== undefined) validateEnumValue(value.kind, OSM_ENTRANCE_KINDS, `${label}.kind`, errors);
  if (value.access !== undefined) validateEnumValue(value.access, OSM_ENTRANCE_ACCESS_VALUES, `${label}.access`, errors);
  if (value.wheelchair !== undefined) validateEnumValue(value.wheelchair, OSM_ENTRANCE_WHEELCHAIR_VALUES, `${label}.wheelchair`, errors);
  if (value.door !== undefined) validateEnumValue(value.door, OSM_ENTRANCE_DOOR_VALUES, `${label}.door`, errors);
  if (value.level !== undefined && (!nonEmptyString(value.level) || !/^[+-]?\d+(?:\.\d+)?$/.test(value.level))) {
    errors.push(`${label}.level must be a numeric level string`);
  }
  if (value.ref !== undefined && (!nonEmptyString(value.ref) || value.ref.length > 48)) {
    errors.push(`${label}.ref must be a non-empty string no longer than 48 characters`);
  }
  if (value.widthMeters !== undefined && (typeof value.widthMeters !== "number" || !Number.isFinite(value.widthMeters) || value.widthMeters <= 0 || value.widthMeters > 6)) {
    errors.push(`${label}.widthMeters must be a positive measurement no greater than 6m`);
  }
}

function validateRecord(value: unknown, label: string, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(`${label} must be an object`);
    return;
  }
  checkUnknownKeys(value, RECORD_KEYS, label, errors);
  validateSlug(value.recordId, `${label}.recordId`, errors);
  validateEnumValue(value.confidence, CONFIDENCE_VALUES, `${label}.confidence`, errors);

  if (!isRecord(value.target)) {
    errors.push(`${label}.target must be an object`);
  } else {
    checkUnknownKeys(value.target, TARGET_KEYS, `${label}.target`, errors);
    validateBuildingId(value.target.buildingId, `${label}.target.buildingId`, errors);
    if (value.target.name !== undefined && !nonEmptyString(value.target.name)) errors.push(`${label}.target.name must be a non-empty string`);
  }

  if (!Array.isArray(value.provenance) || value.provenance.length === 0) {
    errors.push(`${label}.provenance must be a non-empty array`);
  } else {
    for (const [index, source] of value.provenance.entries()) {
      const sourceLabel = `${label}.provenance[${index}]`;
      if (!isRecord(source)) {
        errors.push(`${sourceLabel} must be an object`);
        continue;
      }
      checkUnknownKeys(source, PROVENANCE_KEYS, sourceLabel, errors);
      validateSourceId(source.sourceId, `${sourceLabel}.sourceId`, errors);
      requireString(source, "role", sourceLabel, errors);
      requireString(source, "citation", sourceLabel, errors);
      if (source.observedAt !== undefined) validateIsoUtc(source.observedAt, `${sourceLabel}.observedAt`, errors);
    }
  }

  if (!isRecord(value.primaryFacade)) {
    errors.push(`${label}.primaryFacade must be an object`);
  } else {
    const primaryLabel = `${label}.primaryFacade`;
    checkUnknownKeys(value.primaryFacade, PRIMARY_FACADE_KEYS, primaryLabel, errors);
    validateSlug(value.primaryFacade.facadeId, `${primaryLabel}.facadeId`, errors);
    validateLocalPoint(value.primaryFacade.centerLocal, `${primaryLabel}.centerLocal`, errors);
    const hasClassification = validateClassification(value.primaryFacade.classification, `${primaryLabel}.classification`, errors);
    const hasRhythm = validateRhythm(value.primaryFacade.rhythm, `${primaryLabel}.rhythm`, errors);
    if (!hasClassification && !hasRhythm) errors.push(`${primaryLabel} must carry classification and/or rhythm evidence`);
  }

  if (!Array.isArray(value.facades) || value.facades.length === 0) {
    errors.push(`${label}.facades must be a non-empty array`);
  } else {
    const facadeIds = new Set<string>();
    let primaryCount = 0;
    for (const [facadeIndex, facade] of value.facades.entries()) {
      const facadeLabel = `${label}.facades[${facadeIndex}]`;
      if (!isRecord(facade)) {
        errors.push(`${facadeLabel} must be an object`);
        continue;
      }
      checkUnknownKeys(facade, FACADE_KEYS, facadeLabel, errors);
      validateSlug(facade.facadeId, `${facadeLabel}.facadeId`, errors);
      if (nonEmptyString(facade.facadeId)) {
        if (facadeIds.has(facade.facadeId)) errors.push(`${facadeLabel}.facadeId duplicates another facade`);
        facadeIds.add(facade.facadeId);
      }
      validateEnumValue(facade.role, FACADE_ROLES, `${facadeLabel}.role`, errors);
      if (facade.role === "primary") primaryCount += 1;
      validateLocalPoint(facade.centerLocal, `${facadeLabel}.centerLocal`, errors);
      if (!Array.isArray(facade.entrances)) {
        errors.push(`${facadeLabel}.entrances must be an array`);
      } else {
        const entranceIds = new Set<string>();
        for (const [entranceIndex, entrance] of facade.entrances.entries()) {
          const entranceLabel = `${facadeLabel}.entrances[${entranceIndex}]`;
          validateEvidenceEntrance(entrance, entranceLabel, errors);
          if (isRecord(entrance) && nonEmptyString(entrance.entranceId)) {
            if (entranceIds.has(entrance.entranceId)) errors.push(`${entranceLabel}.entranceId duplicates another entrance on this facade`);
            entranceIds.add(entrance.entranceId);
          }
        }
      }
    }
    if (primaryCount !== 1) errors.push(`${label}.facades must contain exactly one primary facade`);
    if (isRecord(value.primaryFacade) && nonEmptyString(value.primaryFacade.facadeId) && !facadeIds.has(value.primaryFacade.facadeId)) {
      errors.push(`${label}.primaryFacade.facadeId does not match a facade entry`);
    }
    const primaryFacadeId = isRecord(value.primaryFacade) && nonEmptyString(value.primaryFacade.facadeId) ? value.primaryFacade.facadeId : undefined;
    if (primaryFacadeId !== undefined) {
      const matchingPrimary = value.facades.find((facade) => isRecord(facade) && facade.facadeId === primaryFacadeId);
      if (isRecord(matchingPrimary) && matchingPrimary.role !== "primary") {
        errors.push(`${label}.primaryFacade.facadeId must reference the facade whose role is primary`);
      }
    }
  }

  if (value.notes !== undefined) validateStringArray(value.notes, `${label}.notes`, errors);
}

export function validateFacadeEntranceEvidencePack(input: unknown): string[] {
  const errors: string[] = [];
  if (!isRecord(input)) return ["facade/entrance evidence pack must be an object"];
  checkUnknownKeys(input, PACK_KEYS, "evidence pack", errors);
  if (input.packVersion !== FACADE_ENTRANCE_EVIDENCE_PACK_VERSION) {
    errors.push(`evidence pack packVersion must be ${FACADE_ENTRANCE_EVIDENCE_PACK_VERSION}`);
  }
  validateSlug(input.packId, "evidence pack.packId", errors);
  requireString(input, "title", "evidence pack", errors);
  validateIsoUtc(input.issuedAt, "evidence pack.issuedAt", errors);
  validateEnumValue(input.status, STATUSES, "evidence pack.status", errors);

  if (!isRecord(input.curation)) {
    errors.push("evidence pack.curation must be an object");
  } else {
    checkUnknownKeys(input.curation, CURATION_KEYS, "evidence pack.curation", errors);
    validateSlug(input.curation.lane, "evidence pack.curation.lane", errors);
    requireString(input.curation, "method", "evidence pack.curation", errors);
    requireString(input.curation, "extent", "evidence pack.curation", errors);
    const sourceIds = validateStringArray(input.curation.sourceIds, "evidence pack.curation.sourceIds", errors);
    for (const [index, sourceId] of sourceIds.entries()) validateSourceId(sourceId, `evidence pack.curation.sourceIds[${index}]`, errors);
  }

  if (!Array.isArray(input.records) || input.records.length === 0) {
    errors.push("evidence pack.records must be a non-empty array");
  } else {
    const recordIds = new Set<string>();
    for (const [index, record] of input.records.entries()) {
      validateRecord(record, `records[${index}]`, errors);
      if (isRecord(record) && nonEmptyString(record.recordId)) {
        if (recordIds.has(record.recordId)) errors.push(`records[${index}].recordId duplicates another record`);
        recordIds.add(record.recordId);
      }
    }
  }
  return errors;
}

export async function loadFacadeEntranceEvidencePacks(
  directory = path.join(process.cwd(), "data", "evidence", "facade-entrance"),
): Promise<LoadedFacadeEntranceEvidencePack[]> {
  let entries: Dirent[];
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (isRecord(error) && error.code === "ENOENT") return [];
    throw error;
  }
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".v1.json"))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
  const packs: LoadedFacadeEntranceEvidencePack[] = [];
  for (const file of files) {
    const filePath = path.join(directory, file);
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(filePath, "utf8"));
    } catch (error) {
      throw new Error(`facade/entrance evidence pack ${filePath} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
    const errors = validateFacadeEntranceEvidencePack(parsed);
    if (errors.length > 0) throw new Error(`facade/entrance evidence pack ${filePath} is invalid:\n${errors.join("\n")}`);
    const artifactPath = path.relative(process.cwd(), filePath).split(path.sep).join("/");
    packs.push({ filePath, artifactPath, pack: parsed as FacadeEntranceEvidencePack });
  }
  return packs;
}

export interface FacadeEntranceWorldValidation {
  recordCount: number;
  validatedRecordCount: number;
  missingTargetCount: number;
  facadeJoinFailureCount: number;
  entranceJoinFailureCount: number;
  invalidRecordIds: string[];
  errors: string[];
}

function targetName(world: WorldSnapshot, building: WorldSnapshot["buildings"][number]): string | undefined {
  return building.nameIndex === undefined ? undefined : world.names[building.nameIndex];
}

function distanceToTargetFootprint(position: LocalPoint, building: WorldSnapshot["buildings"][number]): number | undefined {
  return nearestFacadeEdgePoint([position[0], position[1]], building.footprint)?.distanceMeters;
}

export function validateFacadeEntranceEvidenceAgainstWorld(
  pack: FacadeEntranceEvidencePack,
  world: WorldSnapshot,
): FacadeEntranceWorldValidation {
  const errors: string[] = [];
  const invalidRecordIds: string[] = [];
  let validatedRecordCount = 0;
  let missingTargetCount = 0;
  let facadeJoinFailureCount = 0;
  let entranceJoinFailureCount = 0;

  for (const record of pack.records) {
    const before = errors.length;
    const recordLabel = `${pack.packId}/${record.recordId}`;
    const building = world.buildings.find((candidate) => candidate.id === record.target.buildingId);
    if (!building) {
      missingTargetCount += 1;
      errors.push(`${recordLabel} target ${record.target.buildingId} is not present in generated building footprints`);
    } else {
      const emittedName = targetName(world, building);
      if (record.target.name !== undefined && emittedName !== undefined && record.target.name !== emittedName) {
        errors.push(`${recordLabel} target name ${record.target.name} does not match generated name ${emittedName}`);
      }

      const primaryDistance = distanceToTargetFootprint(record.primaryFacade.centerLocal, building);
      if (primaryDistance === undefined || primaryDistance > FACADE_CENTER_JOIN_RADIUS_M) {
        facadeJoinFailureCount += 1;
        errors.push(`${recordLabel} primary facade center does not join target footprint within ${FACADE_CENTER_JOIN_RADIUS_M}m`);
      }

      for (const facade of record.facades) {
        const facadeDistance = distanceToTargetFootprint(facade.centerLocal, building);
        if (facadeDistance === undefined || facadeDistance > FACADE_CENTER_JOIN_RADIUS_M) {
          facadeJoinFailureCount += 1;
          errors.push(`${recordLabel} facade ${facade.facadeId} center does not join target footprint within ${FACADE_CENTER_JOIN_RADIUS_M}m`);
        }
        for (const entrance of facade.entrances) {
          const entranceDistance = distanceToTargetFootprint(entrance.positionLocal, building);
          if (entranceDistance === undefined || entranceDistance > ENTRANCE_JOIN_RADIUS_M) {
            entranceJoinFailureCount += 1;
            errors.push(`${recordLabel} entrance ${entrance.entranceId} does not join target footprint within ${ENTRANCE_JOIN_RADIUS_M}m`);
          }
        }
      }
    }

    if (errors.length === before) validatedRecordCount += 1;
    else invalidRecordIds.push(record.recordId);
  }

  return {
    recordCount: pack.records.length,
    validatedRecordCount,
    missingTargetCount,
    facadeJoinFailureCount,
    entranceJoinFailureCount,
    invalidRecordIds,
    errors,
  };
}

function copyDefinedFields<Target extends object, Key extends keyof Target>(
  target: Target,
  source: Partial<Pick<Target, Key>> | undefined,
  keys: readonly Key[],
): number {
  if (source === undefined) return 0;
  let count = 0;
  for (const key of keys) {
    const value = source[key];
    if (value === undefined) continue;
    target[key] = value;
    count += 1;
  }
  return count;
}

export interface FacadeEntranceCompileDiagnostics {
  packCount: number;
  activePackCount: number;
  fixturePackCount: number;
  archivedPackCount: number;
  recordCount: number;
  validatedRecordCount: number;
  missingTargetCount: number;
  facadeJoinFailureCount: number;
  entranceJoinFailureCount: number;
  compiledRecordCount: number;
  compiledFieldCount: number;
  skippedFixtureRecordCount: number;
  skippedArchivedRecordCount: number;
  skippedLowConfidenceRecordCount: number;
  errors: string[];
}

export function compileFacadeEntranceEvidence(
  world: WorldSnapshot,
  packs: readonly FacadeEntranceEvidencePack[],
): FacadeEntranceCompileDiagnostics {
  const diagnostics: FacadeEntranceCompileDiagnostics = {
    packCount: packs.length,
    activePackCount: packs.filter((pack) => pack.status === "active").length,
    fixturePackCount: packs.filter((pack) => pack.status === "fixture").length,
    archivedPackCount: packs.filter((pack) => pack.status === "archived").length,
    recordCount: 0,
    validatedRecordCount: 0,
    missingTargetCount: 0,
    facadeJoinFailureCount: 0,
    entranceJoinFailureCount: 0,
    compiledRecordCount: 0,
    compiledFieldCount: 0,
    skippedFixtureRecordCount: 0,
    skippedArchivedRecordCount: 0,
    skippedLowConfidenceRecordCount: 0,
    errors: [],
  };
  const compiledTargets = new Map<string, string>();

  for (const pack of packs) {
    const validation = validateFacadeEntranceEvidenceAgainstWorld(pack, world);
    diagnostics.recordCount += validation.recordCount;
    diagnostics.validatedRecordCount += validation.validatedRecordCount;
    diagnostics.missingTargetCount += validation.missingTargetCount;
    diagnostics.facadeJoinFailureCount += validation.facadeJoinFailureCount;
    diagnostics.entranceJoinFailureCount += validation.entranceJoinFailureCount;
    diagnostics.errors.push(...validation.errors);
    const invalidRecords = new Set(validation.invalidRecordIds);

    for (const record of pack.records) {
      if (invalidRecords.has(record.recordId)) continue;
      if (pack.status === "fixture") {
        diagnostics.skippedFixtureRecordCount += 1;
        continue;
      }
      if (pack.status === "archived") {
        diagnostics.skippedArchivedRecordCount += 1;
        continue;
      }
      if (record.confidence === "low") {
        diagnostics.skippedLowConfidenceRecordCount += 1;
        continue;
      }

      const owner = compiledTargets.get(record.target.buildingId);
      if (owner) {
        diagnostics.errors.push(`${pack.packId}/${record.recordId} target ${record.target.buildingId} conflicts with active evidence record ${owner}`);
        continue;
      }
      const building = world.buildings.find((candidate) => candidate.id === record.target.buildingId);
      if (!building?.architecture) {
        diagnostics.errors.push(`${pack.packId}/${record.recordId} target ${record.target.buildingId} has no generated architecture fields`);
        continue;
      }

      const fields =
        copyDefinedFields(building.architecture, record.primaryFacade.classification, CLASSIFICATION_KEYS) +
        copyDefinedFields(building.architecture, record.primaryFacade.rhythm, RHYTHM_KEYS);
      if (fields === 0) continue;
      building.architecture.sourceFlags |= ARCHITECTURE_SOURCE_ENTRANCE;
      compiledTargets.set(record.target.buildingId, `${pack.packId}/${record.recordId}`);
      diagnostics.compiledRecordCount += 1;
      diagnostics.compiledFieldCount += fields;
    }
  }

  return diagnostics;
}

export function validateFacadeEntranceEvidenceSourceLinkage(
  pack: FacadeEntranceEvidencePack,
  registry: SourceRegistry,
  artifactPath?: string,
): string[] {
  const errors: string[] = [];
  const ids = new Set(registry.entries.map((entry) => entry.id));
  const evidenceEntry = registry.entries.find((entry) => entry.id === FACADE_ENTRANCE_EVIDENCE_SOURCE_ID);
  if (!evidenceEntry) {
    errors.push(`source registry is missing required facade/entrance evidence source ${FACADE_ENTRANCE_EVIDENCE_SOURCE_ID}`);
  } else if (artifactPath !== undefined && !evidenceEntry.generatedArtifacts.some((artifact) => artifact.path === artifactPath)) {
    errors.push(`source registry ${FACADE_ENTRANCE_EVIDENCE_SOURCE_ID} does not list evidence artifact ${artifactPath}`);
  }

  const referenced = new Set(pack.curation.sourceIds);
  for (const record of pack.records) {
    for (const source of record.provenance) referenced.add(source.sourceId);
  }
  for (const sourceId of referenced) {
    if (!ids.has(sourceId)) errors.push(`${pack.packId} references unknown source id ${sourceId}`);
    if (sourceId === FACADE_ENTRANCE_EVIDENCE_SOURCE_ID) errors.push(`${pack.packId} must not use its own registry id as upstream provenance`);
  }
  return errors;
}
