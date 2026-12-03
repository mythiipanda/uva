import type { Vec2, WorldBuilding } from "../../src/types/world";
import { pointInRing, quantize, signedRingArea } from "./geo";
import { elementKey, type OsmElement } from "./osm";
import { parseWidthTag, type Tags } from "./normalize";

export const ENTRANCE_JOIN_RADIUS_M = 2.5;
const BUILDING_JOIN_TIE_EPSILON_M = 0.05;

export const OSM_ENTRANCE_KINDS = new Set(["yes", "main", "secondary", "service", "emergency", "exit", "entrance", "staircase", "home", "shop"]);
export const OSM_ENTRANCE_ACCESS_VALUES = new Set(["yes", "no", "private", "permissive", "destination", "customers", "delivery", "designated", "permit", "employees"]);
export const OSM_ENTRANCE_WHEELCHAIR_VALUES = new Set(["yes", "no", "limited", "designated"]);
export const OSM_ENTRANCE_DOOR_VALUES = new Set(["yes", "no", "hinged", "sliding", "folding", "revolving", "automatic"]);
export const OSM_YES_NO_VALUES = new Set(["yes", "no"]);

function normalizedToken(value: string | undefined): string | undefined {
  const normalized = value?.trim().toLowerCase().replace(/\s+/g, "_");
  return normalized || undefined;
}

function controlledValue(tags: Tags, key: string, allowed: ReadonlySet<string>): string | undefined {
  const value = normalizedToken(tags[key]);
  return value !== undefined && allowed.has(value) ? value : undefined;
}

function printableReference(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed || trimmed.length > 48) return undefined;
  return [...trimmed].every((char) => char >= " " && char !== "\u007f") ? trimmed : undefined;
}

export function normalizeEntranceTags(tags: Tags): Record<string, string> {
  const normalized: Record<string, string> = {};
  const put = (key: string, value: string | undefined): void => {
    if (value !== undefined) normalized[key] = value;
  };

  put("entrance", controlledValue(tags, "entrance", OSM_ENTRANCE_KINDS));
  put("access", controlledValue(tags, "access", OSM_ENTRANCE_ACCESS_VALUES));
  put("wheelchair", controlledValue(tags, "wheelchair", OSM_ENTRANCE_WHEELCHAIR_VALUES));
  put("door", controlledValue(tags, "door", OSM_ENTRANCE_DOOR_VALUES));
  put("automatic_door", controlledValue(tags, "automatic_door", OSM_YES_NO_VALUES));

  const level = tags["level"]?.trim();
  if (level !== undefined && /^[+-]?\d+(?:\.\d+)?$/.test(level)) normalized["level"] = level;
  put("ref", printableReference(tags["ref"]));

  const width = parseWidthTag(tags["entrance:width"] ?? tags["width"]);
  if (width !== undefined && width <= 6) normalized["width_m"] = String(Math.round(width * 100) / 100);
  return normalized;
}

export interface OsmEntranceObservation {
  id: string;
  position: Vec2;
  tags: Record<string, string>;
}

export interface OsmEntranceCollection {
  observations: OsmEntranceObservation[];
  elementCount: number;
  positionedCount: number;
  duplicateElementCount: number;
  unpositionedElementCount: number;
  observationsWithMetadata: number;
  metadataFieldCount: number;
}

export function collectOsmEntranceObservations(
  elements: readonly OsmElement[],
  centroidFor: (element: OsmElement) => { lat: number; lon: number } | undefined,
  project: (lat: number, lon: number) => Vec2,
): OsmEntranceCollection {
  const observations = new Map<string, OsmEntranceObservation>();
  let elementCount = 0;
  let duplicateElementCount = 0;
  let unpositionedElementCount = 0;

  for (const element of elements) {
    const tags = element.tags ?? {};
    if (tags["entrance"] === undefined) continue;
    elementCount += 1;
    const key = elementKey(element);
    if (observations.has(key)) {
      duplicateElementCount += 1;
      continue;
    }

    const centroid = element.type === "node" && element.lat !== undefined && element.lon !== undefined
      ? { lat: element.lat, lon: element.lon }
      : centroidFor(element);
    if (!centroid) {
      unpositionedElementCount += 1;
      continue;
    }
    const [x, z] = project(centroid.lat, centroid.lon);
    observations.set(key, {
      id: key,
      position: [quantize(x), quantize(z)],
      tags: normalizeEntranceTags(tags),
    });
  }

  const values = [...observations.values()];
  return {
    observations: values,
    elementCount,
    positionedCount: values.length,
    duplicateElementCount,
    unpositionedElementCount,
    observationsWithMetadata: values.filter((observation) => Object.keys(observation.tags).length > 0).length,
    metadataFieldCount: values.reduce((sum, observation) => sum + Object.keys(observation.tags).length, 0),
  };
}

export interface FacadeEdgePoint {
  edgeIndex: number;
  edgeLengthMeters: number;
  alongMeters: number;
  distanceMeters: number;
  outwardDistanceMeters: number;
  tiedEdgeCount: number;
}

export function nearestFacadeEdgePoint(position: Vec2, ring: readonly Vec2[]): FacadeEdgePoint | undefined {
  if (ring.length < 3) return undefined;
  const orientation = signedRingArea([...ring]) >= 0 ? 1 : -1;
  let best: Omit<FacadeEdgePoint, "tiedEdgeCount"> | undefined;
  let tiedEdgeCount = 0;

  for (let edgeIndex = 0; edgeIndex < ring.length; edgeIndex += 1) {
    const a = ring[edgeIndex]!;
    const b = ring[(edgeIndex + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const edgeLengthMeters = Math.hypot(dx, dz);
    if (edgeLengthMeters < 1e-6) continue;
    const ux = dx / edgeLengthMeters;
    const uz = dz / edgeLengthMeters;
    const rawAlong = (position[0] - a[0]) * ux + (position[1] - a[1]) * uz;
    const alongMeters = Math.max(0, Math.min(edgeLengthMeters, rawAlong));
    const closestX = a[0] + ux * alongMeters;
    const closestZ = a[1] + uz * alongMeters;
    const offsetX = position[0] - closestX;
    const offsetZ = position[1] - closestZ;
    const distanceMeters = Math.hypot(offsetX, offsetZ);
    const outwardX = orientation * uz;
    const outwardZ = orientation * -ux;
    const outwardDistanceMeters = offsetX * outwardX + offsetZ * outwardZ;
    const candidate = { edgeIndex, edgeLengthMeters, alongMeters, distanceMeters, outwardDistanceMeters };

    if (!best || distanceMeters < best.distanceMeters - 1e-9 || (Math.abs(distanceMeters - best.distanceMeters) <= 1e-9 && edgeIndex < best.edgeIndex)) {
      tiedEdgeCount = best && Math.abs(distanceMeters - best.distanceMeters) <= 1e-9 ? tiedEdgeCount : 1;
      best = candidate;
    } else if (Math.abs(distanceMeters - best.distanceMeters) <= 1e-9) {
      tiedEdgeCount += 1;
    }
  }

  return best ? { ...best, tiedEdgeCount } : undefined;
}

export interface EntranceBuildingJoin extends FacadeEdgePoint {
  buildingId: string;
  insideFootprint: boolean;
  candidateCount: number;
  ambiguousBuilding: boolean;
}

export function joinEntrancePositionToBuildings(
  position: Vec2,
  buildings: readonly WorldBuilding[],
  radiusMeters = ENTRANCE_JOIN_RADIUS_M,
): EntranceBuildingJoin | undefined {
  const candidates: Array<EntranceBuildingJoin & { area: number }> = [];
  for (const building of buildings) {
    const edge = nearestFacadeEdgePoint(position, building.footprint);
    if (!edge || edge.distanceMeters > radiusMeters) continue;
    candidates.push({
      ...edge,
      buildingId: building.id,
      insideFootprint: pointInRing(position, [...building.footprint]),
      candidateCount: 0,
      ambiguousBuilding: false,
      area: Math.abs(signedRingArea([...building.footprint])),
    });
  }
  if (candidates.length === 0) return undefined;

  candidates.sort((a, b) =>
    a.distanceMeters - b.distanceMeters ||
    b.area - a.area ||
    a.buildingId.localeCompare(b.buildingId) ||
    a.edgeIndex - b.edgeIndex,
  );
  const best = candidates[0]!;
  const tiedBuildings = new Set(
    candidates
      .filter((candidate) => Math.abs(candidate.distanceMeters - best.distanceMeters) <= BUILDING_JOIN_TIE_EPSILON_M)
      .map((candidate) => candidate.buildingId),
  );
  return {
    edgeIndex: best.edgeIndex,
    edgeLengthMeters: best.edgeLengthMeters,
    alongMeters: best.alongMeters,
    distanceMeters: best.distanceMeters,
    outwardDistanceMeters: best.outwardDistanceMeters,
    tiedEdgeCount: best.tiedEdgeCount,
    buildingId: best.buildingId,
    insideFootprint: best.insideFootprint,
    candidateCount: candidates.length,
    ambiguousBuilding: tiedBuildings.size > 1,
  };
}

export interface EntranceJoinRecord {
  observation: OsmEntranceObservation;
  join?: EntranceBuildingJoin | undefined;
}

export interface EntranceJoinDiagnostics {
  elementCount: number;
  positionedCount: number;
  duplicateElementCount: number;
  unpositionedElementCount: number;
  observationsWithMetadata: number;
  metadataFieldCount: number;
  joinedCount: number;
  unambiguousJoinedCount: number;
  ambiguousJoinedCount: number;
  unmatchedCount: number;
  joinRate: number;
  unambiguousJoinRate: number;
}

export function joinEntranceObservationsToBuildings(
  observations: readonly OsmEntranceObservation[],
  buildings: readonly WorldBuilding[],
  radiusMeters = ENTRANCE_JOIN_RADIUS_M,
): { records: EntranceJoinRecord[]; diagnostics: Omit<EntranceJoinDiagnostics, "elementCount" | "positionedCount" | "duplicateElementCount" | "unpositionedElementCount" | "observationsWithMetadata" | "metadataFieldCount"> } {
  let joinedCount = 0;
  let ambiguousJoinedCount = 0;
  const records = observations.map((observation) => {
    const join = joinEntrancePositionToBuildings(observation.position, buildings, radiusMeters);
    if (join) {
      joinedCount += 1;
      if (join.ambiguousBuilding) ambiguousJoinedCount += 1;
    }
    return { observation, join };
  });
  const positionedCount = observations.length;
  const unmatchedCount = positionedCount - joinedCount;
  const unambiguousJoinedCount = joinedCount - ambiguousJoinedCount;
  return {
    records,
    diagnostics: {
      joinedCount,
      unambiguousJoinedCount,
      ambiguousJoinedCount,
      unmatchedCount,
      joinRate: positionedCount === 0 ? 0 : joinedCount / positionedCount,
      unambiguousJoinRate: positionedCount === 0 ? 0 : unambiguousJoinedCount / positionedCount,
    },
  };
}
