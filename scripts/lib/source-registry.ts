import { readFile } from "node:fs/promises";
import path from "node:path";
import type { WorldSnapshot } from "../../src/types/world";

export const SOURCE_REGISTRY_VERSION = 1;
export const OSM_SOURCE_ID = "OPENSTREETMAP_OVERPASS_API";
export const USGS_OUTER_TERRAIN_SOURCE_ID = "USGS_3DEP_EXPORT_IMAGE_1_3_ARCSECOND";
export const USGS_D24_OPR_SOURCE_ID = "USGS_VA_Central_D24_OPR_DEM";
export const USGS_D24_MSHR_SOURCE_ID = "USGS_VA_Central_D24_MSHR";
export const USGS_D24_LAZ_SOURCE_ID = "USGS_VA_Central_D24_LAZ";
export const LIDAR_OBJECT_MEASUREMENTS_SOURCE_ID = "UVA_LIDAR_OBJECT_MEASUREMENTS_V1";
export const MEASURED_CANOPY_EVIDENCE_SOURCE_ID = "UVA_MEASURED_CANOPY_EVIDENCE_V1";
export const MEASURED_BUILDING_EVIDENCE_SOURCE_ID = "UVA_MEASURED_BUILDING_EVIDENCE_V1";
export const FACADE_ENTRANCE_EVIDENCE_SOURCE_ID = "UVA_FACADE_ENTRANCE_EVIDENCE_V1";
export const MEASURED_CANOPY_EXPANSION_SOURCE_ID = "UVA_MEASURED_CANOPY_EXPANSION_V1";
export const NAIP_ORTHO_SOURCE_ID = "USDA_NAIP_2023_VA_TILE_M_3807860_SE";
export const NAIP_ORTHO_EVIDENCE_SOURCE_ID = "UVA_NAIP_ROTUNDA_ORTHO_EVIDENCE_V1";
export const CHARLOTTESVILLE_TRANSPORTATION_SOURCE_ID = "CHARLOTTESVILLE_OPEN_DATA_TRANSPORTATION";

export type SourceRegistryEntryKind = "upstream" | "derived";
export type SourceConfidenceLevel = "high" | "medium" | "low";
export const ROOF_FORM_EVIDENCE_SOURCE_ID = "UVA_ROOF_FORM_EVIDENCE_V1";
export type SourceArtifactKind = "runtime-pack" | "diagnostic-json" | "diagnostic-report" | "offline-artifact" | "generated-module" | "validation-report";
export interface SourceRegistryEndpoint {
  label: string;
  url: string;
}

export interface SourceRegistryLicense {
  name: string;
  url?: string;
  terms: string;
}

export interface SourceRegistryAcquisition {
  snapshotAt?: string;
  retrievedAt?: string;
  start?: string;
  end?: string;
  publicationDate?: string;
  version?: string;
  method?: string;
}

export interface SourceRegistryArtifact {
  path: string;
  kind: SourceArtifactKind;
  committed: boolean;
  role: string;
}

export interface SourceRegistryConfidence {
  level: SourceConfidenceLevel;
  notes: string;
}

export interface SourceRegistryEntry {
  id: string;
  kind: SourceRegistryEntryKind;
  publisher: string;
  product: string;
  endpoints: SourceRegistryEndpoint[];
  license: SourceRegistryLicense;
  attributionText: string;
  redistributionConstraints: string[];
  acquisition: SourceRegistryAcquisition;
  coveredDataLayers: string[];
  generatedArtifacts: SourceRegistryArtifact[];
  derivedFromSourceIds?: string[];
  confidence: SourceRegistryConfidence;
  notes?: string[];
}

export interface SourceRegistry {
  registryVersion: typeof SOURCE_REGISTRY_VERSION;
  entries: SourceRegistryEntry[];
}

const REGISTRY_KEYS = new Set(["registryVersion", "entries"]);
const ENTRY_KEYS = new Set([
  "id",
  "kind",
  "publisher",
  "product",
  "endpoints",
  "license",
  "attributionText",
  "redistributionConstraints",
  "acquisition",
  "coveredDataLayers",
  "generatedArtifacts",
  "derivedFromSourceIds",
  "confidence",
  "notes",
]);
const ENDPOINT_KEYS = new Set(["label", "url"]);
const LICENSE_KEYS = new Set(["name", "url", "terms"]);
const ACQUISITION_KEYS = new Set(["snapshotAt", "retrievedAt", "start", "end", "publicationDate", "version", "method"]);
const ARTIFACT_KEYS = new Set(["path", "kind", "committed", "role"]);
const CONFIDENCE_KEYS = new Set(["level", "notes"]);
const ENTRY_KINDS = new Set<SourceRegistryEntryKind>(["upstream", "derived"]);
const CONFIDENCE_LEVELS = new Set<SourceConfidenceLevel>(["high", "medium", "low"]);
const ARTIFACT_KINDS = new Set<SourceArtifactKind>(["runtime-pack", "diagnostic-json", "diagnostic-report", "offline-artifact", "generated-module", "validation-report"]);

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

function validateHttpsUrl(value: unknown, label: string, errors: string[]): void {
  if (!nonEmptyString(value)) {
    errors.push(`${label} must be a non-empty URL string`);
    return;
  }
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") errors.push(`${label} must use https`);
  } catch {
    errors.push(`${label} is not a valid URL`);
  }
}

function validDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validIsoDateTime(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return false;
  return Number.isFinite(new Date(value).getTime());
}

function validateStringArray(value: unknown, label: string, errors: string[]): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    errors.push(`${label} must be a non-empty array of strings`);
    return [];
  }
  const strings: string[] = [];
  for (const [index, item] of value.entries()) {
    if (!nonEmptyString(item)) {
      errors.push(`${label}[${index}] must be a non-empty string`);
    } else {
      strings.push(item);
    }
  }
  if (new Set(strings).size !== strings.length) errors.push(`${label} contains duplicate values`);
  return strings;
}

function validateSourceId(value: unknown, label: string, errors: string[]): void {
  if (!nonEmptyString(value) || !/^[A-Za-z0-9][A-Za-z0-9_]*$/.test(value)) {
    errors.push(`${label} must be an alphanumeric snake-case source id`);
  }
}

function validateArtifactPath(value: unknown, label: string, errors: string[]): void {
  if (!nonEmptyString(value)) {
    errors.push(`${label} must be a non-empty relative path`);
    return;
  }
  const segments = value.split("/");
  if (
    value.includes("\\") ||
    value.startsWith("/") ||
    /^[A-Za-z]:\//.test(value) ||
    segments.includes("..") ||
    segments.some((segment) => segment.length === 0) ||
    value.includes("*") ||
    value.includes("?")
  ) {
    errors.push(`${label} must be an exact repository-relative POSIX path`);
  }
}

function validateAcquisition(value: unknown, label: string, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(`${label} must be an object`);
    return;
  }
  checkUnknownKeys(value, ACQUISITION_KEYS, label, errors);
  if (Object.keys(value).length === 0) errors.push(`${label} must record at least one acquisition date, version, or method`);
  for (const key of ["snapshotAt", "retrievedAt"] as const) {
    const dateTime = value[key];
    if (dateTime !== undefined && (!nonEmptyString(dateTime) || !validIsoDateTime(dateTime))) {
      errors.push(`${label}.${key} must be an ISO UTC timestamp`);
    }
  }
  for (const key of ["start", "end", "publicationDate"] as const) {
    const date = value[key];
    if (date !== undefined && (!nonEmptyString(date) || !validDateOnly(date))) {
      errors.push(`${label}.${key} must be an ISO date`);
    }
  }
  for (const key of ["version", "method"] as const) {
    if (value[key] !== undefined && !nonEmptyString(value[key])) errors.push(`${label}.${key} must be a non-empty string`);
  }
  if (nonEmptyString(value.start) && nonEmptyString(value.end) && value.start > value.end) {
    errors.push(`${label} acquisition start is after acquisition end`);
  }
}

function validateEndpoints(value: unknown, label: string, upstream: boolean, errors: string[]): void {
  if (!Array.isArray(value)) {
    errors.push(`${label} must be an array`);
    return;
  }
  if (upstream && value.length === 0) errors.push(`${label} must name at least one upstream URL or endpoint`);
  const urls = new Set<string>();
  for (const [index, endpoint] of value.entries()) {
    const endpointLabel = `${label}[${index}]`;
    if (!isRecord(endpoint)) {
      errors.push(`${endpointLabel} must be an object`);
      continue;
    }
    checkUnknownKeys(endpoint, ENDPOINT_KEYS, endpointLabel, errors);
    requireString(endpoint, "label", endpointLabel, errors);
    validateHttpsUrl(endpoint.url, `${endpointLabel}.url`, errors);
    if (nonEmptyString(endpoint.url)) {
      if (urls.has(endpoint.url)) errors.push(`${endpointLabel}.url duplicates another endpoint`);
      urls.add(endpoint.url);
    }
  }
}

function validateLicense(value: unknown, label: string, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(`${label} must be an object`);
    return;
  }
  checkUnknownKeys(value, LICENSE_KEYS, label, errors);
  requireString(value, "name", label, errors);
  requireString(value, "terms", label, errors);
  if (value.url !== undefined) validateHttpsUrl(value.url, `${label}.url`, errors);
}

function validateArtifacts(value: unknown, label: string, errors: string[]): void {
  if (!Array.isArray(value)) {
    errors.push(`${label} must be an array`);
    return;
  }
  const seen = new Set<string>();
  for (const [index, artifact] of value.entries()) {
    const artifactLabel = `${label}[${index}]`;
    if (!isRecord(artifact)) {
      errors.push(`${artifactLabel} must be an object`);
      continue;
    }
    checkUnknownKeys(artifact, ARTIFACT_KEYS, artifactLabel, errors);
    validateArtifactPath(artifact.path, `${artifactLabel}.path`, errors);
    if (!nonEmptyString(artifact.kind) || !ARTIFACT_KINDS.has(artifact.kind as SourceArtifactKind)) {
      errors.push(`${artifactLabel}.kind must be one of ${[...ARTIFACT_KINDS].join(", ")}`);
    }
    if (typeof artifact.committed !== "boolean") errors.push(`${artifactLabel}.committed must be boolean`);
    requireString(artifact, "role", artifactLabel, errors);
    if (nonEmptyString(artifact.path)) {
      if (seen.has(artifact.path)) errors.push(`${artifactLabel}.path duplicates another artifact in this entry`);
      seen.add(artifact.path);
    }
  }
}

function validateConfidence(value: unknown, label: string, errors: string[]): void {
  if (!isRecord(value)) {
    errors.push(`${label} must be an object`);
    return;
  }
  checkUnknownKeys(value, CONFIDENCE_KEYS, label, errors);
  if (!nonEmptyString(value.level) || !CONFIDENCE_LEVELS.has(value.level as SourceConfidenceLevel)) {
    errors.push(`${label}.level must be high, medium, or low`);
  }
  requireString(value, "notes", label, errors);
}

export function validateSourceRegistry(input: unknown): string[] {
  const errors: string[] = [];
  if (!isRecord(input)) return ["source registry must be an object"];
  checkUnknownKeys(input, REGISTRY_KEYS, "source registry", errors);
  if (input.registryVersion !== SOURCE_REGISTRY_VERSION) {
    errors.push(`source registry registryVersion must be ${SOURCE_REGISTRY_VERSION}`);
  }
  if (!Array.isArray(input.entries) || input.entries.length === 0) {
    errors.push("source registry entries must be a non-empty array");
    return errors;
  }

  const ids = new Set<string>();
  const derivedReferences = new Map<string, string[]>();
  for (const [index, entry] of input.entries.entries()) {
    const label = `entries[${index}]`;
    if (!isRecord(entry)) {
      errors.push(`${label} must be an object`);
      continue;
    }
    checkUnknownKeys(entry, ENTRY_KEYS, label, errors);
    validateSourceId(entry.id, `${label}.id`, errors);
    if (nonEmptyString(entry.id)) {
      if (ids.has(entry.id)) errors.push(`${label}.id duplicates source id ${entry.id}`);
      ids.add(entry.id);
    }

    const kind = entry.kind;
    if (!nonEmptyString(kind) || !ENTRY_KINDS.has(kind as SourceRegistryEntryKind)) {
      errors.push(`${label}.kind must be upstream or derived`);
    }
    requireString(entry, "publisher", label, errors);
    requireString(entry, "product", label, errors);
    validateEndpoints(entry.endpoints, `${label}.endpoints`, kind === "upstream", errors);
    validateLicense(entry.license, `${label}.license`, errors);
    requireString(entry, "attributionText", label, errors);
    validateStringArray(entry.redistributionConstraints, `${label}.redistributionConstraints`, errors);
    validateAcquisition(entry.acquisition, `${label}.acquisition`, errors);
    validateStringArray(entry.coveredDataLayers, `${label}.coveredDataLayers`, errors);
    validateArtifacts(entry.generatedArtifacts, `${label}.generatedArtifacts`, errors);
    validateConfidence(entry.confidence, `${label}.confidence`, errors);
    if (entry.notes !== undefined) validateStringArray(entry.notes, `${label}.notes`, errors);

    if (kind === "derived") {
      const references = validateStringArray(entry.derivedFromSourceIds, `${label}.derivedFromSourceIds`, errors);
      for (const reference of references) validateSourceId(reference, `${label}.derivedFromSourceIds`, errors);
      if (nonEmptyString(entry.id)) derivedReferences.set(entry.id, references);
    } else if (entry.derivedFromSourceIds !== undefined) {
      errors.push(`${label}.derivedFromSourceIds is only valid for derived entries`);
    }
  }

  for (const [id, references] of derivedReferences) {
    for (const reference of references) {
      if (!ids.has(reference)) errors.push(`derived source ${id} references unknown source id ${reference}`);
      if (reference === id) errors.push(`derived source ${id} references itself`);
    }
  }

  const lineageState = new Map<string, "visiting" | "visited">();
  const visitLineage = (id: string, lineage: readonly string[]): void => {
    if (lineage.includes(id)) {
      errors.push(`derived source lineage cycle: ${[...lineage, id].join(" -> ")}`);
      return;
    }
    if (lineageState.get(id) === "visited") return;
    lineageState.set(id, "visiting");
    for (const reference of derivedReferences.get(id) ?? []) {
      if (derivedReferences.has(reference)) visitLineage(reference, [...lineage, id]);
    }
    lineageState.set(id, "visited");
  };
  for (const id of derivedReferences.keys()) visitLineage(id, []);
  return errors;
}

export async function loadSourceRegistry(filePath = path.join(process.cwd(), "data", "source-registry.json")): Promise<SourceRegistry> {
  const raw = await readFile(filePath, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`source registry ${filePath} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  const errors = validateSourceRegistry(parsed);
  if (errors.length > 0) {
    throw new Error(`source registry ${filePath} is invalid:\n${errors.join("\n")}`);
  }
  return parsed as SourceRegistry;
}

export function requireSourceRegistryEntry(registry: SourceRegistry, id: string): SourceRegistryEntry {
  const entry = registry.entries.find((candidate) => candidate.id === id);
  if (!entry) throw new Error(`source registry is missing required source ${id}`);
  return entry;
}

export function validateWorldSourceRegistryLinkage(world: WorldSnapshot, registry: SourceRegistry): string[] {
  const errors: string[] = [];
  const entries = new Map(registry.entries.map((entry) => [entry.id, entry]));
  const osm = entries.get(OSM_SOURCE_ID);
  if (!osm) {
    errors.push(`source registry is missing required OSM source ${OSM_SOURCE_ID}`);
  } else if (world.source === "openstreetmap" && !world.attribution.includes(osm.attributionText)) {
    errors.push(`world attribution does not include the registry attribution for ${OSM_SOURCE_ID}`);
  }

  if (world.terrain) {
    const outer = entries.get(USGS_OUTER_TERRAIN_SOURCE_ID);
    if (!outer) {
      errors.push(`source registry is missing required outer terrain source ${USGS_OUTER_TERRAIN_SOURCE_ID}`);
    } else {
      if (!world.attribution.includes(outer.attributionText)) {
        errors.push(`world attribution does not include the registry attribution for ${USGS_OUTER_TERRAIN_SOURCE_ID}`);
      }
      if (world.terrain.provenance?.outer.sourceId !== outer.id) {
        errors.push(`outer terrain provenance sourceId does not reference registry source ${outer.id}`);
      }
      if (world.terrain.provenance?.outer.attribution !== outer.attributionText) {
        errors.push(`outer terrain provenance attribution does not match registry source ${outer.id}`);
      }
      if (world.terrain.provenance?.outer.license !== outer.license.name) {
        errors.push(`outer terrain provenance license does not match registry source ${outer.id}`);
      }
    }
  }

  if (world.circulation) {
    const transportation = entries.get(CHARLOTTESVILLE_TRANSPORTATION_SOURCE_ID);
    if (!transportation) {
      errors.push(`source registry is missing required circulation source ${CHARLOTTESVILLE_TRANSPORTATION_SOURCE_ID}`);
    } else if (!world.attribution.includes(transportation.attributionText)) {
      errors.push(`world attribution does not include the registry attribution for ${CHARLOTTESVILLE_TRANSPORTATION_SOURCE_ID}`);
    }

    const sourceRefs = new Set<string>();
    for (const assembly of world.circulation.assemblies) {
      for (const provenance of assembly.provenance) {
        for (const sourceRef of provenance.sourceRefs) sourceRefs.add(sourceRef.split("#", 1)[0]!);
      }
    }
    for (const corridor of world.circulation.rejectedCorridors) {
      for (const sourceRef of corridor.sourceRefs) sourceRefs.add(sourceRef.split("#", 1)[0]!);
    }
    for (const sourceId of sourceRefs) {
      if (!entries.has(sourceId)) errors.push(`circulation provenance references unregistered source ${sourceId}`);
    }
    if (!sourceRefs.has(CHARLOTTESVILLE_TRANSPORTATION_SOURCE_ID)) {
      errors.push(`circulation provenance does not reference ${CHARLOTTESVILLE_TRANSPORTATION_SOURCE_ID}`);
    }
  }

  if (world.terrain?.inner || world.terrain?.provenance?.inner) {
    const inner = entries.get(USGS_D24_OPR_SOURCE_ID);
    if (!inner) {
      errors.push(`source registry is missing required inner terrain source ${USGS_D24_OPR_SOURCE_ID}`);
    } else {
      if (!world.attribution.includes(inner.attributionText)) {
        errors.push(`world attribution does not include the registry attribution for ${USGS_D24_OPR_SOURCE_ID}`);
      }
      if (world.terrain.provenance?.inner?.sourceId !== inner.id) {
        errors.push(`inner terrain provenance sourceId does not reference registry source ${inner.id}`);
      }
      if (world.terrain.provenance?.inner?.attribution !== inner.attributionText) {
        errors.push(`inner terrain provenance attribution does not match registry source ${inner.id}`);
      }
      if (world.terrain.provenance?.inner?.license !== inner.license.name) {
        errors.push(`inner terrain provenance license does not match registry source ${inner.id}`);
      }
      const source = world.terrain.provenance?.inner;
      if (source) {
        if (inner.acquisition.start && source.acquisitionStart !== inner.acquisition.start) {
          errors.push(`inner terrain acquisition start does not match registry source ${inner.id}`);
        }
        if (inner.acquisition.end && source.acquisitionEnd !== inner.acquisition.end) {
          errors.push(`inner terrain acquisition end does not match registry source ${inner.id}`);
        }
        if (inner.acquisition.publicationDate && source.publicationDate !== inner.acquisition.publicationDate) {
          errors.push(`inner terrain publication date does not match registry source ${inner.id}`);
        }
        if (inner.acquisition.version) {
          for (const token of [source.workUnit, source.qualityLevel]) {
            if (token && !inner.acquisition.version.includes(token)) {
              errors.push(`inner terrain provenance token ${token} is not recorded in registry source ${inner.id}`);
            }
          }
        }
        const endpointUrls = new Set(inner.endpoints.map((endpoint) => endpoint.url));
        if (source.project && ![...endpointUrls].some((url) => url.includes(`/Projects/${source.project}/`))) {
          errors.push(`inner terrain project ${source.project} is not represented in registry endpoints for ${inner.id}`);
        }
        for (const tile of source.tiles) {
          if (!endpointUrls.has(tile.downloadUrl)) errors.push(`inner terrain tile ${tile.tile} download URL is not registered for ${inner.id}`);
        }
      }
    }
  }
  return errors;
}

