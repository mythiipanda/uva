import type { Vec2, WorldBuilding, WorldSnapshot } from "../../src/types/world";
import { dropClosingDuplicate, pointInRing, projectPoint, quantize, quantizeRing, signedRingArea } from "./geo";
import { LANDMARKS, resolveLandmarks, type LandmarkResolution } from "./landmarks";
import {
  classifyAreaKind,
  classifyBuildingKind,
  classifyLineKind,
  classifyMaterial,
  classifyPointKind,
  classifyRoof,
  inferHeight,
  lineWidth,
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
import { emptyWorldSnapshot, ROTUNDA_LAT, ROTUNDA_LON } from "./world-schema";

export const WORLD_ORIGIN = { lat: ROTUNDA_LAT, lon: ROTUNDA_LON } as const;

export interface BuildReport {
  skippedBuildingParts: number;
  skippedRelationMembers: number;
  skippedLandmarkDuplicates: number;
  droppedRingSegments: number;
  droppedHoles: number;
  unclassifiedAreas: number;
  unclassifiedPoints: number;
}

export interface BuildResult {
  world: WorldSnapshot;
  report: BuildReport;
  resolutions: LandmarkResolution[];
}

function latLonCentroid(points: OsmGeoPoint[]): { lat: number; lon: number } | undefined {
  if (points.length === 0) return undefined;
  let lat = 0;
  let lon = 0;
  for (const point of points) {
    lat += point.lat;
    lon += point.lon;
  }
  return { lat: lat / points.length, lon: lon / points.length };
}

export function buildWorldSnapshot(elements: OsmElement[]): BuildResult {
  const report: BuildReport = {
    skippedBuildingParts: 0,
    skippedRelationMembers: 0,
    skippedLandmarkDuplicates: 0,
    droppedRingSegments: 0,
    droppedHoles: 0,
    unclassifiedAreas: 0,
    unclassifiedPoints: 0,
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
      const { outers } = relationRings(element.members);
      let best: OsmGeoPoint[] | undefined;
      for (const ring of outers) {
        if (!best || ring.length > best.length) best = ring;
      }
      const centroid = best ? latLonCentroid(best) : undefined;
      if (centroid) centroidOf.set(key, centroid);
    }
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

  const emitBuilding = (id: string, tags: Record<string, string>, outline: Vec2[], holes: Vec2[][]): void => {
    const landmarkId = landmarkIdOf.get(id.split(":")[0] ?? id) ?? landmarkIdOf.get(id);
    const kind = landmarkId ? "landmark" : classifyBuildingKind(tags);
    const roof = landmarkId ? (landmarkRoof.get(landmarkId) ?? classifyRoof(tags, kind)) : classifyRoof(tags, kind);
    const { height, levels } = inferHeight(tags, kind, roof);
    const displayName = landmarkId ? (landmarkName.get(landmarkId) ?? tags["name"]) : tags["name"];
    const nameIdx = indexOfName(displayName);
    const building: WorldBuilding = {
      id,
      footprint: outline,
      height: quantize(height, 0.1),
      kind,
      roof,
      material: classifyMaterial(tags, kind),
    };
    if (holes.length > 0) building.holes = holes;
    if (levels !== undefined) building.levels = levels;
    if (nameIdx !== undefined) building.nameIndex = nameIdx;
    if (landmarkId) building.landmarkId = landmarkId;
    world.buildings.push(building);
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
    if (tags["building:part"] !== undefined) {
      report.skippedBuildingParts += 1;
      continue;
    }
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
    if (tags["building:part"] !== undefined) {
      report.skippedBuildingParts += 1;
      continue;
    }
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
    world.lines.push({
      id: key,
      points: projected,
      kind,
      width: quantize(lineWidth(tags, kind)),
      ...(nameIdx !== undefined ? { nameIndex: nameIdx } : {}),
    });
    emitted.add(key);
  }

  for (const element of elements) {
    const key = elementKey(element);
    if (emitted.has(key)) continue;
    const tags = element.tags ?? {};
    const kind = classifyPointKind(tags);
    if (!kind) {
      if (element.type === "node" && (tags["amenity"] || tags["tourism"] || tags["historic"])) report.unclassifiedPoints += 1;
      continue;
    }
    let position: Vec2 | undefined;
    if (element.type === "node" && element.lat !== undefined && element.lon !== undefined) {
      position = project(element.lat, element.lon);
    } else {
      const centroid = centroidOf.get(key);
      if (centroid) position = project(centroid.lat, centroid.lon);
    }
    if (!position) continue;
    const nameIdx = indexOfName(tags["name"]);
    world.points.push({
      id: key,
      position: [quantize(position[0]), quantize(position[1])],
      kind,
      ...(nameIdx !== undefined ? { nameIndex: nameIdx } : {}),
    });
    emitted.add(key);
  }

  world.landmarks = resolved.landmarks;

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

  return { world, report, resolutions: resolved.resolutions };
}
