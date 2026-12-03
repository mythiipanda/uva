import { simplifyPolyline, simplifyRing } from "@/game/world/geo";
import { isUserFacingLandmark } from "@/game/world/place-presentation";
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
  labelX?: number;
  labelY?: number;
  area?: number;
  length?: number;
}

export interface MapLandmark extends WorldLandmark {
  x: number;
  y: number;
}

export interface WorldMapModel {
  bounds: MapBounds;
  focusBounds: MapBounds;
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
    const y = z;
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
  let d = `M${coordinate(x0)} ${coordinate(z0)}`;
  for (let index = 1; index < ring.length; index += 1) {
    const [x, z] = ring[index]!;
    d += `L${coordinate(x)} ${coordinate(z)}`;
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
  let d = `M${coordinate(x0)} ${coordinate(z0)}`;
  for (let index = 1; index < line.length; index += 1) {
    const [x, z] = line[index]!;
    d += `L${coordinate(x)} ${coordinate(z)}`;
  }
  return d;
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

function polygonLabelMetrics(points: readonly Vec2[]): { x: number; y: number; area: number } {
  let twiceArea = 0;
  let cx = 0;
  let cz = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index]!;
    const b = points[(index + 1) % points.length]!;
    const cross = a[0] * b[1] - b[0] * a[1];
    twiceArea += cross;
    cx += (a[0] + b[0]) * cross;
    cz += (a[1] + b[1]) * cross;
  }
  if (Math.abs(twiceArea) > 1e-6) {
    return { x: cx / (3 * twiceArea), y: cz / (3 * twiceArea), area: Math.abs(twiceArea) / 2 };
  }
  const bbox = bboxForRing(points);
  return { x: (bbox.minX + bbox.maxX) / 2, y: (bbox.minY + bbox.maxY) / 2, area: 0 };
}

function lineLabelMetrics(points: readonly Vec2[]): { x: number; y: number; length: number } {
  let length = 0;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]!;
    const b = points[index]!;
    length += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  if (length <= 0 || points.length === 0) {
    const point = points[0] ?? [0, 0];
    return { x: point[0], y: point[1], length: 0 };
  }
  const halfway = length / 2;
  let walked = 0;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]!;
    const b = points[index]!;
    const segment = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (walked + segment >= halfway && segment > 0) {
      const t = (halfway - walked) / segment;
      const x = a[0] + (b[0] - a[0]) * t;
      const z = a[1] + (b[1] - a[1]) * t;
      return { x, y: z, length };
    }
    walked += segment;
  }
  const point = points[points.length - 1]!;
  return { x: point[0], y: point[1], length };
}

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.max(0, Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1))));
  return sorted[index]!;
}

function focusBoundsFor(world: WorldSnapshot): MapBounds {
  const xs: number[] = [];
  const zs: number[] = [];
  const collect = (points: readonly Vec2[]) => {
    for (const [x, z] of points) {
      xs.push(x);
      zs.push(z);
    }
  };
  for (const building of world.buildings) collect(building.footprint);
  for (const area of world.areas) collect(area.outline);
  for (const line of world.lines) collect(line.points);
  if (xs.length < 20) {
    return { minX: world.bounds.minX, minY: world.bounds.minZ, maxX: world.bounds.maxX, maxY: world.bounds.maxZ };
  }
  xs.sort((a, b) => a - b);
  zs.sort((a, b) => a - b);
  const padding = 150;
  const minX = Math.max(world.bounds.minX, quantile(xs, 0.01) - padding);
  const maxX = Math.min(world.bounds.maxX, quantile(xs, 0.99) + padding);
  const minZ = Math.max(world.bounds.minZ, quantile(zs, 0.01) - padding);
  const maxZ = Math.min(world.bounds.maxZ, quantile(zs, 0.99) + padding);
  if (maxX - minX < 100 || maxZ - minZ < 100) {
    return { minX: world.bounds.minX, minY: world.bounds.minZ, maxX: world.bounds.maxX, maxY: world.bounds.maxZ };
  }
  const distributionBounds = { minX, minY: minZ, maxX, maxY: maxZ };
  if (world.landmarks.length >= 3) {
    const landmarkXs = world.landmarks.map((landmark) => landmark.position[0]).sort((a, b) => a - b);
    const landmarkZs = world.landmarks.map((landmark) => landmark.position[1]).sort((a, b) => a - b);
    const centerX = quantile(landmarkXs, 0.5);
    const centerZ = quantile(landmarkZs, 0.5);
    const radius = 1200;
    return {
      minX: Math.max(world.bounds.minX, centerX - radius),
      minY: Math.max(world.bounds.minZ, centerZ - radius),
      maxX: Math.min(world.bounds.maxX, centerX + radius),
      maxY: Math.min(world.bounds.maxZ, centerZ + radius),
    };
  }
  return distributionBounds;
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
    const label = polygonLabelMetrics(area.outline);
    areas.push({
      id: area.id,
      kind: area.kind,
      detail,
      overview,
      bbox: bboxForRing(area.outline),
      labelX: label.x,
      labelY: label.y,
      area: label.area,
      ...(area.nameIndex !== undefined ? { name: world.names[area.nameIndex] } : {}),
    });
  }

  const lines: MapFeature[] = [];
  for (const line of world.lines) {
    const detail = linePath(line.points, 0.2);
    const overview = linePath(line.points, 3);
    if (!detail) continue;
    const label = lineLabelMetrics(line.points);
    lines.push({
      id: line.id,
      kind: line.kind,
      detail,
      overview,
      width: line.width,
      bbox: bboxForRing(line.points),
      labelX: label.x,
      labelY: label.y,
      length: label.length,
      ...(line.nameIndex !== undefined ? { name: world.names[line.nameIndex] } : {}),
    });
  }

  const buildings: MapFeature[] = [];
  for (const building of world.buildings) {
    const detail = polygonPath(building.footprint, building.holes, 0.15);
    const overview = polygonPath(building.footprint, building.holes, 2.5);
    if (!detail) continue;
    const bbox = bboxForRing(building.footprint);
    const label = polygonLabelMetrics(building.footprint);
    buildings.push({
      id: building.id,
      kind: building.kind,
      detail,
      overview,
      bbox,
      material: building.material,
      labelX: label.x,
      labelY: label.y,
      area: label.area,
      ...(building.nameIndex !== undefined ? { name: world.names[building.nameIndex] } : {}),
      ...(building.landmarkId ? { landmarkId: building.landmarkId } : {}),
    });
  }

  const worldMinY = world.bounds.minZ;
  const worldMaxY = world.bounds.maxZ;
  const width = Math.max(world.bounds.maxX - world.bounds.minX, 1);
  const height = Math.max(worldMaxY - worldMinY, 1);
  const aspect = height / width;
  const focusBounds = focusBoundsFor(world);
  const focusW = Math.max(focusBounds.maxX - focusBounds.minX, 1);
  const focusH = Math.max(focusBounds.maxY - focusBounds.minY, 1);
  const margin = 80;
  const homeW = focusW + margin * 2;
  const homeH = homeW * (focusH / focusW);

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
    focusBounds,
    aspect,
    home: {
      x: (focusBounds.minX + focusBounds.maxX) / 2 - homeW / 2,
      y: (focusBounds.minY + focusBounds.maxY) / 2 - homeH / 2,
      w: homeW,
    },
    areas,
    lines,
    buildings,
    landmarks: world.landmarks.filter(isUserFacingLandmark).map((landmark) => ({
      ...landmark,
      x: landmark.position[0],
      y: landmark.position[1],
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
