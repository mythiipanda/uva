import { simplifyPolyline, simplifyRing } from "@/game/world/geo";
import type { Vec2, WorldLandmark, WorldSnapshot } from "@/types/world";

export interface MapBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface MapView {
  x: number;
  y: number;
  w: number;
}

export interface MapFeature {
  id: string;
  kind: string;
  detail: string;
  overview: string;
  bbox: MapBounds;
  width?: number;
  name?: string;
  landmarkId?: string;
  material?: string;
}

export interface MapLandmark extends WorldLandmark {
  x: number;
  y: number;
}

export interface WorldMapModel {
  bounds: MapBounds;
  aspect: number;
  home: MapView;
  areas: MapFeature[];
  lines: MapFeature[];
  buildings: MapFeature[];
  landmarks: MapLandmark[];
  overview: {
    areas: Record<string, string>;
    lines: Record<string, string>;
    buildings: string;
  };
}

const modelCache = new WeakMap<WorldSnapshot, WorldMapModel>();

function coordinate(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function bboxForRing(points: readonly Vec2[]): MapBounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, z] of points) {
    const y = -z;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}

function ringPath(points: readonly Vec2[], epsilon: number): string {
  const ring = epsilon > 0 ? simplifyRing(points, epsilon) : points;
  if (ring.length < 3) return "";
  const [x0, z0] = ring[0]!;
  let d = `M${coordinate(x0)} ${coordinate(-z0)}`;
  for (let index = 1; index < ring.length; index += 1) {
    const [x, z] = ring[index]!;
    d += `L${coordinate(x)} ${coordinate(-z)}`;
  }
  return `${d}Z`;
}

function polygonPath(outline: readonly Vec2[], holes: readonly (readonly Vec2[])[] | undefined, epsilon: number): string {
  let d = ringPath(outline, epsilon);
  for (const hole of holes ?? []) d += ringPath(hole, epsilon);
  return d;
}

function linePath(points: readonly Vec2[], epsilon: number): string {
  const line = epsilon > 0 ? simplifyPolyline(points, epsilon) : points;
  if (line.length < 2) return "";
  const [x0, z0] = line[0]!;
  let d = `M${coordinate(x0)} ${coordinate(-z0)}`;
  for (let index = 1; index < line.length; index += 1) {
    const [x, z] = line[index]!;
    d += `L${coordinate(x)} ${coordinate(-z)}`;
  }
  return d;
}

function mergeBounds(bounds: MapBounds, points: readonly Vec2[]): MapBounds {
  const next = bboxForRing(points);
  return {
    minX: Math.min(bounds.minX, next.minX),
    minY: Math.min(bounds.minY, next.minY),
    maxX: Math.max(bounds.maxX, next.maxX),
    maxY: Math.max(bounds.maxY, next.maxY),
  };
}

function lineBucket(feature: { kind: string; width?: number }): string {
  if (feature.kind === "road") return (feature.width ?? 0) >= 5.5 ? "road-major" : "road-minor";
  if (feature.kind === "wall" || feature.kind === "barrier") return "wall";
  return feature.kind;
}

function addAggregate(target: Record<string, string>, key: string, path: string): void {
  if (!path) return;
  target[key] = (target[key] ?? "") + path;
}

/** Builds the shared cartographic model once per immutable world snapshot.
 * Coordinates are map coordinates: x east, y south, so north is page-up. */
export function getWorldMapModel(world: WorldSnapshot): WorldMapModel {
  const cached = modelCache.get(world);
  if (cached) return cached;

  const areas: MapFeature[] = [];
  for (const area of world.areas) {
    const detail = polygonPath(area.outline, area.holes, 0.2);
    const overview = polygonPath(area.outline, area.holes, 3);
    if (!detail) continue;
    areas.push({
      id: area.id,
      kind: area.kind,
      detail,
      overview,
      bbox: bboxForRing(area.outline),
      ...(area.nameIndex !== undefined ? { name: world.names[area.nameIndex] } : {}),
    });
  }

  const lines: MapFeature[] = [];
  for (const line of world.lines) {
    const detail = linePath(line.points, 0.2);
    const overview = linePath(line.points, 3);
    if (!detail) continue;
    lines.push({
      id: line.id,
      kind: line.kind,
      detail,
      overview,
      width: line.width,
      bbox: bboxForRing(line.points),
      ...(line.nameIndex !== undefined ? { name: world.names[line.nameIndex] } : {}),
    });
  }

  const buildings: MapFeature[] = [];
  for (const building of world.buildings) {
    const detail = polygonPath(building.footprint, building.holes, 0.15);
    const overview = polygonPath(building.footprint, building.holes, 2.5);
    if (!detail) continue;
    let bbox = bboxForRing(building.footprint);
    buildings.push({
      id: building.id,
      kind: building.kind,
      detail,
      overview,
      bbox,
      material: building.material,
      ...(building.nameIndex !== undefined ? { name: world.names[building.nameIndex] } : {}),
      ...(building.landmarkId ? { landmarkId: building.landmarkId } : {}),
    });
    bbox = mergeBounds(bbox, building.footprint);
  }

  const worldMinY = -world.bounds.maxZ;
  const worldMaxY = -world.bounds.minZ;
  const width = Math.max(world.bounds.maxX - world.bounds.minX, 1);
  const height = Math.max(worldMaxY - worldMinY, 1);
  const aspect = height / width;
  const margin = 80;
  const homeW = width + margin * 2;
  const homeH = homeW * aspect;

  const areaOverview: Record<string, string> = {};
  for (const area of areas) addAggregate(areaOverview, area.kind, area.overview);
  const lineOverview: Record<string, string> = {};
  for (const line of lines) addAggregate(lineOverview, lineBucket(line), line.overview);
  let buildingOverview = "";
  for (const building of buildings) {
    if (!building.landmarkId) buildingOverview += building.overview;
  }

  const model: WorldMapModel = {
    bounds: { minX: world.bounds.minX, minY: worldMinY, maxX: world.bounds.maxX, maxY: worldMaxY },
    aspect,
    home: {
      x: (world.bounds.minX + world.bounds.maxX) / 2 - homeW / 2,
      y: (worldMinY + worldMaxY) / 2 - homeH / 2,
      w: homeW,
    },
    areas,
    lines,
    buildings,
    landmarks: world.landmarks.map((landmark) => ({
      ...landmark,
      x: landmark.position[0],
      y: -landmark.position[1],
    })),
    overview: {
      areas: areaOverview,
      lines: lineOverview,
      buildings: buildingOverview,
    },
  };
  modelCache.set(world, model);
  return model;
}

export function boundsAround(x: number, y: number, radius: number): MapBounds {
  return { minX: x - radius, minY: y - radius, maxX: x + radius, maxY: y + radius };
}

export function intersectsBounds(bounds: MapBounds, view: MapBounds, margin = 0): boolean {
  return (
    bounds.maxX >= view.minX - margin &&
    bounds.minX <= view.maxX + margin &&
    bounds.maxY >= view.minY - margin &&
    bounds.minY <= view.maxY + margin
  );
}

export function viewBounds(view: MapView, aspect: number, margin = 0): MapBounds {
  const height = view.w * aspect;
  return {
    minX: view.x - margin,
    minY: view.y - margin,
    maxX: view.x + view.w + margin,
    maxY: view.y + height + margin,
  };
}

/** SVG rotation for an upward arrow in north-up coordinates. */
export function playerArrowRotation(yaw: number): number {
  return 180 + (yaw * 180) / Math.PI;
}
