import type { Vec2, WorldBuilding, WorldSnapshot } from "../../src/types/world";
import { MEASURED_BUILDING_HEIGHT_BY_ID } from "../../src/game/world/measured-building-evidence";
import { inferBuildingArchitecture, summarizeArchitecture } from "./architecture-infer";
import {
  collectOsmEntranceObservations,
  joinEntranceObservationsToBuildings,
  normalizeEntranceTags,
  type EntranceJoinDiagnostics,
} from "./entrance-metadata";
import {
  compileFacadeEntranceEvidence,
  type FacadeEntranceCompileDiagnostics,
  type FacadeEntranceEvidencePack,
} from "./facade-entrance-evidence";
import { dropClosingDuplicate, pointInRing, projectPoint, quantize, quantizeRing, ringCentroid, signedRingArea, unprojectPoint } from "./geo";
import { LANDMARKS, resolveLandmarks, type LandmarkResolution } from "./landmarks";
import { oHillBuildingTruthOverride, tagsForOHillBuildingTruth } from "./ohill-observatory-truth";
import {
  classifyAreaKind,
  classifyBuildingKind,
  classifyLineKind,
  classifyMaterial,
  classifyPointKind,
  classifyRoof,
  extractLineCirculation,
  inferHeight,
  lineWidth,
  parseHeightTag,
  parseLevelsTag,
  type Tags,
} from "./normalize";
import {
  buildNodeIndex,
  elementKey,
  isClosedRing,
  memberKey,
  relationRings,
  wayGeoPoints,
  type OsmElement,
  type OsmGeoPoint,
} from "./osm";
import { compileGroundObject, classifyGroundObjectKind } from "./ground-objects";
import { emptyWorldSnapshot, ROTUNDA_LAT, ROTUNDA_LON } from "./world-schema";

export const WORLD_ORIGIN = { lat: ROTUNDA_LAT, lon: ROTUNDA_LON } as const;

export interface BuildReport {
  skippedBuildingParts: number;
  matchedBuildingParts: number;
  emittedBuildingParts: number;
  partInformedBuildings: number;
  skippedRelationMembers: number;
  skippedLandmarkDuplicates: number;
  droppedRingSegments: number;
  droppedHoles: number;
  unclassifiedAreas: number;
  unclassifiedPoints: number;
  entrances: EntranceJoinDiagnostics;
  facadeEntranceEvidence: FacadeEntranceCompileDiagnostics;
  architecture: Record<string, number>;
  measuredHeights: {
    evidenceCount: number;
    applied: number;
  };
}

export interface BuildWorldOptions {
  facadeEntranceEvidence?: readonly FacadeEntranceEvidencePack[];
}

export interface BuildResult {
  world: WorldSnapshot;
  report: BuildReport;
  resolutions: LandmarkResolution[];
}

interface EmittedBuildingRecord {
  building: WorldBuilding;
  area: number;
  inferredHeight: number;
  directHeight: boolean;
  measuredHeight: boolean;
}

interface BuildingPartRecord {
  elementKey: string;
  id: string;
  tags: Tags;
  outline: Vec2[];
  holes: Vec2[][];
  area: number;
}

interface PreparedBuildingPart extends BuildingPartRecord {
  height: number;
  compositionHeight: number;
  levels?: number;
  roof: WorldBuilding["roof"];
  material: WorldBuilding["material"];
}

const MIN_BUILDING_PART_AREA_M2 = 20;
const MIN_PART_ACCENT_DELTA_M = 1;
const RETAIL_GROUND_FLOOR_AMENITIES = new Set(["restaurant", "cafe", "fast_food", "bar", "pub", "ice_cream", "food_court"]);

function ringContainmentScore(ring: readonly Vec2[], building: WorldBuilding): number {
  const probes = [ringCentroid([...ring]), ...ring];
  let inside = 0;
  for (const probe of probes) {
    if (!pointInRing(probe, building.footprint)) continue;
    if ((building.holes ?? []).some((hole) => pointInRing(probe, hole))) continue;
    inside += 1;
  }
  return inside / probes.length;
}

function pointInReadonlyRing(point: Vec2, ring: readonly Vec2[]): boolean {
  return pointInRing(point, ring as Vec2[]);
}

function ringBounds(ring: readonly Vec2[]): { minX: number; minZ: number; maxX: number; maxZ: number } {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of ring) {
    minX = Math.min(minX, x);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxZ = Math.max(maxZ, z);
  }
  return { minX, minZ, maxX, maxZ };
}

function sampledOverlapRatio(a: readonly Vec2[], b: readonly Vec2[]): number {
  const areaA = Math.abs(signedRingArea([...a]));
  const areaB = Math.abs(signedRingArea([...b]));
  const small = areaA <= areaB ? a : b;
  const other = areaA <= areaB ? b : a;
  const bounds = ringBounds(small);
  const width = bounds.maxX - bounds.minX;
  const depth = bounds.maxZ - bounds.minZ;
  if (!(width > 0) || !(depth > 0)) return 0;
  const steps = 16;
  let insideSmall = 0;
  let insideBoth = 0;
  for (let ix = 0; ix < steps; ix += 1) {
    for (let iz = 0; iz < steps; iz += 1) {
      const probe: Vec2 = [bounds.minX + ((ix + 0.5) / steps) * width, bounds.minZ + ((iz + 0.5) / steps) * depth];
      if (!pointInReadonlyRing(probe, small)) continue;
      insideSmall += 1;
      if (pointInReadonlyRing(probe, other)) insideBoth += 1;
    }
  }
  return insideSmall === 0 ? 0 : insideBoth / insideSmall;
}

function conflictsWithAcceptedAccent(part: PreparedBuildingPart, accepted: readonly PreparedBuildingPart[]): boolean {
  for (const other of accepted) {
    const overlap = sampledOverlapRatio(part.outline, other.outline);
    if (overlap < 0.2) continue;
    if (Math.abs(part.compositionHeight - other.compositionHeight) < 0.5) return true;
    if (overlap > 0.8 && part.compositionHeight < other.compositionHeight) return true;
  }
  return false;
}

function weightedMedian(entries: readonly { height: number; weight: number }[]): number | undefined {
  const sorted = [...entries].sort((a, b) => a.height - b.height);
  const total = sorted.reduce((sum, entry) => sum + entry.weight, 0);
  if (total <= 0) return undefined;
  let cumulative = 0;
  for (const entry of sorted) {
    cumulative += entry.weight;
    if (cumulative >= total / 2) return entry.height;
  }
  return sorted[sorted.length - 1]?.height;
}

function hasExplicitPartHeight(tags: Tags): boolean {
  return parseHeightTag(tags["height"]) !== undefined || parseLevelsTag(tags["building:levels"]) !== undefined;
}

function isMassingPart(part: BuildingPartRecord): boolean {
  if (part.area < MIN_BUILDING_PART_AREA_M2) return false;
  if (["roof", "canopy"].includes(part.tags["building"] ?? "")) return false;
  if (part.tags["man_made"] === "column") return false;
  return hasExplicitPartHeight(part.tags);
}

function vertexAverage(points: readonly OsmGeoPoint[]): { lat: number; lon: number } | undefined {
  if (points.length === 0) return undefined;
  let lat = 0;
  let lon = 0;
  for (const point of points) {
    lat += point.lat;
    lon += point.lon;
  }
  return { lat: lat / points.length, lon: lon / points.length };
}

function projectGeoRing(points: readonly OsmGeoPoint[]): Vec2[] {
  return points.map((point) => projectPoint(point.lat, point.lon, WORLD_ORIGIN));
}

export function latLonCentroid(points: OsmGeoPoint[]): { lat: number; lon: number } | undefined {
  if (points.length === 0) return undefined;
  if (!isClosedRing(points) || points.length < 4) return vertexAverage(points);
  const [x, z] = ringCentroid(projectGeoRing(points));
  return unprojectPoint(x, z, WORLD_ORIGIN);
}

function latLonAreaCentroid(outers: readonly OsmGeoPoint[][], inners: readonly OsmGeoPoint[][]): { lat: number; lon: number } | undefined {
  let weightedX = 0;
  let weightedZ = 0;
  let totalWeight = 0;
  const projectedInners = inners.map(projectGeoRing);
  for (const outer of outers) {
    if (!isClosedRing(outer) || outer.length < 4) continue;
    const projectedOuter = projectGeoRing(outer);
    const rings: Array<{ ring: Vec2[]; sign: 1 | -1 }> = [{ ring: projectedOuter, sign: 1 }];
    for (const hole of projectedInners) {
      const probe = hole[0];
      if (probe && pointInRing(probe, projectedOuter)) rings.push({ ring: hole, sign: -1 });
    }
    for (const { ring, sign } of rings) {
      const area = Math.abs(signedRingArea(ring));
      if (area < 1e-6) continue;
      const [cx, cz] = ringCentroid(ring);
      const weight = area * sign;
      weightedX += cx * weight;
      weightedZ += cz * weight;
      totalWeight += weight;
    }
  }
  if (Math.abs(totalWeight) > 1e-6) return unprojectPoint(weightedX / totalWeight, weightedZ / totalWeight, WORLD_ORIGIN);
  return vertexAverage(outers.flat());
}

function emptyEntranceDiagnostics(): EntranceJoinDiagnostics {
  return {
    elementCount: 0,
    positionedCount: 0,
    duplicateElementCount: 0,
    unpositionedElementCount: 0,
    observationsWithMetadata: 0,
    metadataFieldCount: 0,
    joinedCount: 0,
    unambiguousJoinedCount: 0,
    ambiguousJoinedCount: 0,
    unmatchedCount: 0,
    joinRate: 0,
    unambiguousJoinRate: 0,
  };
}

function emptyFacadeEntranceCompileDiagnostics(): FacadeEntranceCompileDiagnostics {
  return {
    packCount: 0,
    activePackCount: 0,
    fixturePackCount: 0,
    archivedPackCount: 0,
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
}

export function buildWorldSnapshot(elements: OsmElement[], options: BuildWorldOptions = {}): BuildResult {
  const report: BuildReport = {
    skippedBuildingParts: 0,
    matchedBuildingParts: 0,
    emittedBuildingParts: 0,
    partInformedBuildings: 0,
    skippedRelationMembers: 0,
    skippedLandmarkDuplicates: 0,
    droppedRingSegments: 0,
    droppedHoles: 0,
    unclassifiedAreas: 0,
    unclassifiedPoints: 0,
    entrances: emptyEntranceDiagnostics(),
    facadeEntranceEvidence: emptyFacadeEntranceCompileDiagnostics(),
    architecture: {},
    measuredHeights: {
      evidenceCount: MEASURED_BUILDING_HEIGHT_BY_ID.size,
      applied: 0,
    },
  };

  const nodeIndex = buildNodeIndex(elements);
  const project = (lat: number, lon: number): Vec2 => projectPoint(lat, lon, WORLD_ORIGIN);

  const centroidOf = new Map<string, { lat: number; lon: number }>();
  for (const element of elements) {
    const key = elementKey(element);
    if (element.type === "node" && element.lat !== undefined && element.lon !== undefined) {
      centroidOf.set(key, { lat: element.lat, lon: element.lon });
    } else if (element.type === "way") {
      const centroid = latLonCentroid(wayGeoPoints(element, nodeIndex));
      if (centroid) centroidOf.set(key, centroid);
    } else if (element.type === "relation") {
      const { outers, inners } = relationRings(element.members);
      const centroid = latLonAreaCentroid(outers, inners);
      if (centroid) centroidOf.set(key, centroid);
    }
  }

  const cornerRetailPoints: Vec2[] = [];
  for (const element of elements) {
    const tags = element.tags ?? {};
    const retailUse = tags["shop"] !== undefined || RETAIL_GROUND_FLOOR_AMENITIES.has(tags["amenity"] ?? "");
    if (!retailUse) continue;
    const centroid = centroidOf.get(elementKey(element));
    if (!centroid) continue;
    const [x, z] = project(centroid.lat, centroid.lon);
    if (x >= 200 && x <= 480 && z >= -235 && z <= 145) cornerRetailPoints.push([x, z]);
  }

  const resolved = resolveLandmarks(LANDMARKS, elements, (key) => centroidOf.get(key), project);

  const world = emptyWorldSnapshot();
  world.source = "openstreetmap";
  const nameIndex = new Map<string, number>();
  const indexOfName = (name: string | undefined): number | undefined => {
    if (!name) return undefined;
    const trimmed = name.trim();
    if (!trimmed) return undefined;
    const existing = nameIndex.get(trimmed);
    if (existing !== undefined) return existing;
    const index = world.names.length;
    world.names.push(trimmed);
    nameIndex.set(trimmed, index);
    return index;
  };

  const emitted = new Set<string>();
  const projectRing = (points: OsmGeoPoint[]): Vec2[] =>
    dropClosingDuplicate(quantizeRing(points.map((point) => project(point.lat, point.lon))));

  const landmarkRoof = new Map<string, WorldBuilding["roof"]>();
  const landmarkName = new Map<string, string>();
  for (const spec of LANDMARKS) {
    if (spec.roofOverride) landmarkRoof.set(spec.id, spec.roofOverride);
    landmarkName.set(spec.id, spec.name);
  }
  const landmarkIdOf = new Map<string, string>(resolved.buildingLinks);
  const droppedByLandmark = resolved.dropElements;

  const buildingRelationMembers = new Set<string>();
  for (const element of elements) {
    if (element.type !== "relation" || element.tags?.["building"] === undefined) continue;
    for (const member of element.members ?? []) {
      buildingRelationMembers.add(memberKey(member));
    }
  }

  const emittedBuildings: EmittedBuildingRecord[] = [];
  const buildingPartElements: OsmElement[] = [];
  const ohillFlatBrickIds = new Set([
    "w44528179",
    "w44528590",
    "w44528238",
    "w44528276",
    "w44528599", "w44528550", "w44528260", "w44528647", "w44528700", "w44528594",
  ]);
  const isOHillFlatBrick = (id: string): boolean => ohillFlatBrickIds.has(id.split(":")[0] ?? id);

  const emitBuilding = (id: string, tags: Tags, outline: Vec2[], holes: Vec2[][]): void => {
    const baseKey = id.split(":")[0] ?? id;
    const truth = oHillBuildingTruthOverride(baseKey.replace(/^w/, "way/").replace(/^r/, "relation/"), tags);
    const inferenceTags = tagsForOHillBuildingTruth(tags, truth);
    const landmarkId = landmarkIdOf.get(baseKey) ?? landmarkIdOf.get(id);
    const kind: WorldBuilding["kind"] = landmarkId ? "landmark" : (truth?.kind ?? classifyBuildingKind(tags));
    const classifiedRoof = landmarkId ? (landmarkRoof.get(landmarkId) ?? classifyRoof(tags, kind)) : (truth?.roof ?? classifyRoof(tags, kind));
    const roof: WorldBuilding["roof"] = isOHillFlatBrick(id) ? "flat" : classifiedRoof;
    const footprintArea = Math.abs(signedRingArea(outline));
    const inferred = inferHeight(inferenceTags, kind, classifiedRoof, { id, area: footprintArea });
    const displayName = landmarkId ? (landmarkName.get(landmarkId) ?? tags["name"]) : tags["name"];
    const nameIdx = indexOfName(displayName);
    const material: WorldBuilding["material"] = isOHillFlatBrick(id) ? "brick" : (truth?.material ?? classifyMaterial(tags, kind));
    const measured = landmarkId ? undefined : MEASURED_BUILDING_HEIGHT_BY_ID.get(id);
    const height = quantize(measured?.heightMeters ?? truth?.heightMeters ?? inferred.height, 0.1);
    if (measured) report.measuredHeights.applied += 1;
    const building: WorldBuilding = {
      id,
      footprint: outline,
      height,
      kind,
      roof,
      material,
    };
    if (holes.length > 0) building.holes = holes;
    if (inferred.levels !== undefined) building.levels = inferred.levels;
    building.architecture = inferBuildingArchitecture({
      id,
      tags,
      kind,
      roof,
      material,
      footprint: outline,
      holes,
      height,
      levels: inferred.levels,
      measuredHeight: measured !== undefined,
      retailEvidence: cornerRetailPoints.some((point) => pointInRing(point, outline)),
    });
    if (nameIdx !== undefined) building.nameIndex = nameIdx;
    if (landmarkId) building.landmarkId = landmarkId;
    world.buildings.push(building);
    emittedBuildings.push({
      building,
      area: footprintArea,
      inferredHeight: quantize(inferred.height, 0.1),
      directHeight: inferred.source !== "inferred",
      measuredHeight: measured !== undefined,
    });
  };

  const assignHoles = (outers: Vec2[][], inners: Vec2[][]): Vec2[][][] => {
    const holesPerOuter = outers.map((): Vec2[][] => []);
    for (const inner of inners) {
      const probe = inner[0];
      if (!probe) continue;
      const owner = outers.findIndex((outer) => pointInRing(probe, outer));
      if (owner >= 0) holesPerOuter[owner]?.push(inner);
      else report.droppedHoles += 1;
    }
    return holesPerOuter;
  };

  for (const element of elements) {
    if (element.type !== "relation") continue;
    const tags = element.tags ?? {};
    if (tags["building"] === undefined && tags["building:part"] === undefined) continue;
    if (tags["building:part"] !== undefined) buildingPartElements.push(element);
    if (tags["building"] === undefined) continue;
    const { outers, inners, droppedSegments } = relationRings(element.members);
    report.droppedRingSegments += droppedSegments;
    if (outers.length === 0) continue;
    const projectedOuters = outers.map(projectRing);
    const projectedInners = inners.map(projectRing);
    const holesPerOuter = assignHoles(projectedOuters, projectedInners);
    projectedOuters.forEach((outline, index) => {
      if (outline.length < 3) return;
      const id = index === 0 ? elementKey(element) : `${elementKey(element)}:${index}`;
      emitBuilding(id, tags, outline, holesPerOuter[index] ?? []);
    });
    emitted.add(elementKey(element));
  }

  for (const element of elements) {
    if (element.type !== "way") continue;
    const tags = element.tags ?? {};
    if (tags["building"] === undefined && tags["building:part"] === undefined) continue;
    if (tags["building:part"] !== undefined) buildingPartElements.push(element);
    if (tags["building"] === undefined) continue;
    const key = elementKey(element);
    if (buildingRelationMembers.has(key)) {
      report.skippedRelationMembers += 1;
      continue;
    }
    if (droppedByLandmark.has(key)) {
      report.skippedLandmarkDuplicates += 1;
      continue;
    }
    const points = wayGeoPoints(element, nodeIndex);
    if (!isClosedRing(points)) continue;
    const outline = projectRing(points);
    if (outline.length < 3 || Math.abs(signedRingArea(outline)) < 1) continue;
    emitBuilding(key, tags, outline, []);
    emitted.add(key);
  }

  const partRecords: BuildingPartRecord[] = [];
  for (const element of buildingPartElements) {
    const key = elementKey(element);
    emitted.add(key);
    const tags = element.tags ?? {};
    const before = partRecords.length;
    if (element.type === "way") {
      const points = wayGeoPoints(element, nodeIndex);
      if (isClosedRing(points)) {
        const outline = projectRing(points);
        const area = Math.abs(signedRingArea(outline));
        if (outline.length >= 3 && area >= 1) {
          partRecords.push({ elementKey: key, id: key, tags, outline, holes: [], area });
        }
      }
    } else if (element.type === "relation") {
      const { outers, inners, droppedSegments } = relationRings(element.members);
      report.droppedRingSegments += droppedSegments;
      const projectedOuters = outers.map(projectRing);
      const projectedInners = inners.map(projectRing);
      const holesPerOuter = assignHoles(projectedOuters, projectedInners);
      projectedOuters.forEach((outline, index) => {
        const area = Math.abs(signedRingArea(outline));
        if (outline.length < 3 || area < 1) return;
        const id = index === 0 ? key : `${key}:${index}`;
        partRecords.push({ elementKey: key, id, tags, outline, holes: holesPerOuter[index] ?? [], area });
      });
    }
    if (partRecords.length === before) report.skippedBuildingParts += 1;
  }

  const partsByParent = new Map<string, { parent: EmittedBuildingRecord; parts: BuildingPartRecord[] }>();
  for (const part of partRecords) {
    if (!isMassingPart(part)) {
      report.skippedBuildingParts += 1;
      continue;
    }
    let best: { parent: EmittedBuildingRecord; score: number } | undefined;
    for (const parent of emittedBuildings) {
      if (parent.building.id === part.id) continue;
      const score = ringContainmentScore(part.outline, parent.building);
      if (score < 0.5) continue;
      if (!best || score > best.score + 1e-6 || (Math.abs(score - best.score) <= 1e-6 && parent.area < best.parent.area)) {
        best = { parent, score };
      }
    }
    if (!best) {
      report.skippedBuildingParts += 1;
      continue;
    }
    report.matchedBuildingParts += 1;
    const key = best.parent.building.id;
    const group = partsByParent.get(key) ?? { parent: best.parent, parts: [] };
    group.parts.push(part);
    partsByParent.set(key, group);
  }

  for (const { parent, parts } of partsByParent.values()) {
    const prepared: PreparedBuildingPart[] = parts.map((part) => {
      const roof = classifyRoof(part.tags, parent.building.kind);
      const inferred = inferHeight(part.tags, parent.building.kind, roof, { id: part.id, area: part.area });
      const material = classifyMaterial(part.tags, parent.building.kind);
      const measured = parent.building.landmarkId ? undefined : MEASURED_BUILDING_HEIGHT_BY_ID.get(part.id);
      if (measured) report.measuredHeights.applied += 1;
      return {
        ...part,
        height: quantize(measured?.heightMeters ?? inferred.height, 0.1),
        compositionHeight: quantize(inferred.height, 0.1),
        roof,
        material: material === "unknown" ? parent.building.material : material,
        ...(inferred.levels !== undefined ? { levels: inferred.levels } : {}),
      };
    });

    if (parent.building.landmarkId) {
      const peak = Math.max(...prepared.map((part) => part.height));
      if (peak > parent.building.height + 0.5) {
        parent.building.height = quantize(peak, 0.1);
        report.partInformedBuildings += 1;
      }
      continue;
    }

    let compositionBaseline = parent.inferredHeight;
    if (!parent.directHeight) {
      const median = weightedMedian(prepared.map((part) => ({ height: part.compositionHeight, weight: part.area })));
      if (median !== undefined) {
        const nextBaseline = quantize(median, 0.1);
        compositionBaseline = nextBaseline;
        if (!parent.measuredHeight) {
          if (Math.abs(nextBaseline - parent.building.height) > 0.05) report.partInformedBuildings += 1;
          parent.building.height = nextBaseline;
        }
      }
    }

    const candidates = prepared
      .filter((part) => part.compositionHeight >= compositionBaseline + MIN_PART_ACCENT_DELTA_M)
      .sort((a, b) => b.compositionHeight - a.compositionHeight || b.area - a.area || a.id.localeCompare(b.id));
    const accepted: PreparedBuildingPart[] = [];
    for (const part of candidates) {
      if (conflictsWithAcceptedAccent(part, accepted)) continue;
      accepted.push(part);
      const nameIdx = indexOfName(part.tags["name"]);
      const accent: WorldBuilding = {
        id: part.id,
        footprint: part.outline,
        height: part.height,
        kind: parent.building.kind,
        roof: part.roof,
        material: part.material,
      };
      if (part.holes.length > 0) accent.holes = part.holes;
      if (part.levels !== undefined) accent.levels = part.levels;
      accent.architecture = inferBuildingArchitecture({
        id: part.id,
        tags: part.tags,
        kind: parent.building.kind,
        roof: part.roof,
        material: part.material,
        footprint: part.outline,
        holes: part.holes,
        height: part.height,
        levels: part.levels,
        measuredHeight: MEASURED_BUILDING_HEIGHT_BY_ID.has(part.id),
        retailEvidence: cornerRetailPoints.some((point) => pointInRing(point, part.outline)),
      });
      if (nameIdx !== undefined) accent.nameIndex = nameIdx;
      world.buildings.push(accent);
      report.emittedBuildingParts += 1;
    }
  }

  for (const element of elements) {
    const key = elementKey(element);
    if (emitted.has(key)) continue;
    const tags = element.tags ?? {};
    const isRelation = element.type === "relation";
    const kind = classifyAreaKind(tags, isRelation);
    if (!kind) {
      if (element.type !== "node" && (tags["landuse"] || tags["leisure"] || tags["natural"] || tags["amenity"] || tags["historic"])) {
        report.unclassifiedAreas += 1;
      }
      continue;
    }

    if (isRelation) {
      const { outers, inners, droppedSegments } = relationRings(element.members);
      report.droppedRingSegments += droppedSegments;
      if (outers.length === 0) continue;
      const projectedOuters = outers.map(projectRing);
      const projectedInners = inners.map(projectRing);
      const holesPerOuter = assignHoles(projectedOuters, projectedInners);
      projectedOuters.forEach((outline, index) => {
        if (outline.length < 3 || Math.abs(signedRingArea(outline)) < 1) return;
        const id = index === 0 ? key : `${key}:${index}`;
        const nameIdx = indexOfName(tags["name"]);
        world.areas.push({
          id,
          outline,
          kind,
          ...(holesPerOuter[index]?.length ? { holes: holesPerOuter[index] ?? [] } : {}),
          ...(nameIdx !== undefined ? { nameIndex: nameIdx } : {}),
        });
      });
      emitted.add(key);
      continue;
    }

    if (element.type !== "way") continue;
    const points = wayGeoPoints(element, nodeIndex);
    if (!isClosedRing(points)) continue;
    const outline = projectRing(points);
    if (outline.length < 3 || Math.abs(signedRingArea(outline)) < 1) continue;
    const nameIdx = indexOfName(tags["name"]);
    world.areas.push({ id: key, outline, kind, ...(nameIdx !== undefined ? { nameIndex: nameIdx } : {}) });
    emitted.add(key);
  }

  for (const element of elements) {
    if (element.type !== "way") continue;
    const key = elementKey(element);
    if (emitted.has(key)) continue;
    const tags = element.tags ?? {};
    const kind = classifyLineKind(tags);
    if (!kind) continue;
    const points = wayGeoPoints(element, nodeIndex);
    if (points.length < 2) continue;
    const projected = points.map((point): Vec2 => {
      const [x, z] = project(point.lat, point.lon);
      return [quantize(x), quantize(z)];
    });
    const nameIdx = indexOfName(tags["name"]);
    const circulation = extractLineCirculation(tags);
    world.lines.push({
      id: key,
      points: projected,
      kind,
      width: quantize(lineWidth(tags, kind)),
      ...(nameIdx !== undefined ? { nameIndex: nameIdx } : {}),
      ...(circulation !== undefined ? { circulation } : {}),
    });
    emitted.add(key);
  }

  for (const element of elements) {
    const key = elementKey(element);
    if (emitted.has(key)) continue;
    const tags = element.tags ?? {};
    let position: Vec2 | undefined;
    if (element.type === "node" && element.lat !== undefined && element.lon !== undefined) {
      position = project(element.lat, element.lon);
    } else {
      const centroid = centroidOf.get(key);
      if (centroid) position = project(centroid.lat, centroid.lon);
    }
    if (!position) continue;
    const quantizedPosition: Vec2 = [quantize(position[0]), quantize(position[1])];
    const objectKind = classifyGroundObjectKind(tags);
    const objectWayPoints = element.type === "way"
      ? wayGeoPoints(element, nodeIndex).map((point): Vec2 => {
        const [x, z] = project(point.lat, point.lon);
        return [quantize(x), quantize(z)];
      })
      : undefined;
    const groundObject = objectKind
      ? compileGroundObject({
        kind: objectKind,
        elementType: element.type,
        position: quantizedPosition,
        wayPoints: objectWayPoints,
        tags,
        lines: world.lines,
      })
      : null;
    const kind = groundObject?.kind ?? classifyPointKind(tags);
    if (!kind) {
      if (element.type === "node" && (tags["amenity"] || tags["tourism"] || tags["historic"] || tags["barrier"])) report.unclassifiedPoints += 1;
      continue;
    }
    const nameIdx = indexOfName(tags["name"]);
    const entranceTags = kind === "entrance" ? normalizeEntranceTags(tags) : undefined;
    const pointTags = groundObject?.kind === kind
      ? groundObject.tags
      : entranceTags;
    world.points.push({
      id: key,
      position: quantizedPosition,
      kind,
      ...(nameIdx !== undefined ? { nameIndex: nameIdx } : {}),
      ...(pointTags !== undefined && Object.keys(pointTags).length > 0 ? { tags: pointTags } : {}),
    });
    emitted.add(key);
  }

  world.landmarks = resolved.landmarks;

  const entranceCollection = collectOsmEntranceObservations(
    elements,
    (element) => centroidOf.get(elementKey(element)),
    project,
  );
  const entranceJoins = joinEntranceObservationsToBuildings(entranceCollection.observations, world.buildings);
  report.entrances = {
    elementCount: entranceCollection.elementCount,
    positionedCount: entranceCollection.positionedCount,
    duplicateElementCount: entranceCollection.duplicateElementCount,
    unpositionedElementCount: entranceCollection.unpositionedElementCount,
    observationsWithMetadata: entranceCollection.observationsWithMetadata,
    metadataFieldCount: entranceCollection.metadataFieldCount,
    ...entranceJoins.diagnostics,
  };

  report.facadeEntranceEvidence = compileFacadeEntranceEvidence(world, options.facadeEntranceEvidence ?? []);

  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  const extend = (ring: readonly Vec2[]) => {
    for (const [x, z] of ring) {
      minX = Math.min(minX, x);
      minZ = Math.min(minZ, z);
      maxX = Math.max(maxX, x);
      maxZ = Math.max(maxZ, z);
    }
  };
  for (const building of world.buildings) extend(building.footprint);
  for (const area of world.areas) extend(area.outline);
  for (const line of world.lines) extend(line.points);
  for (const point of world.points) extend([point.position]);
  if (!Number.isFinite(minX)) {
    minX = -1000;
    minZ = -1000;
    maxX = 1000;
    maxZ = 1000;
  }
  const margin = 25;
  world.bounds = {
    minX: Math.floor(minX - margin),
    minZ: Math.floor(minZ - margin),
    maxX: Math.ceil(maxX + margin),
    maxZ: Math.ceil(maxZ + margin),
  };

  world.stats = {
    buildingCount: world.buildings.length,
    lineCount: world.lines.length,
    areaCount: world.areas.length,
    pointCount: world.points.length,
    treeCount: world.points.filter((point) => point.kind === "tree").length,
  };
  report.architecture = summarizeArchitecture(world.buildings);

  return { world, report, resolutions: resolved.resolutions };
}
