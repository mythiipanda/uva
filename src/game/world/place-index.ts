import { pointInPolygon, signedArea } from "./geo";
import {
  classifyPlacePresentation,
  isMeaningfulPlaceName,
  type PlacePresentation,
} from "./place-presentation";
import type { Vec2, WorldSnapshot } from "@/types/world";

export { isMeaningfulPlaceName } from "./place-presentation";

export type PlaceKind = "building" | "area" | "landmark" | "road" | "path" | "water" | "point";

export interface PlaceResolution {
  id: string;
  name: string;
  kind: PlaceKind;
  classification: string;
  importance: number;
  contained: boolean;
  distance: number;
  banner: boolean;
}

export interface PlaceIndex {
  readonly placeCount: number;
  resolve(x: number, z: number, out?: PlaceResolution): PlaceResolution | null;
}

type PlaceShape = "polygon" | "line" | "circle" | "point";

interface IndexedPlace {
  id: string;
  name: string;
  kind: PlaceKind;
  classification: string;
  importance: number;
  presentation: PlacePresentation;
  shape: PlaceShape;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  specificity: number;
  points?: readonly Vec2[] | undefined;
  holes?: readonly (readonly Vec2[])[] | undefined;
  centerX: number;
  centerZ: number;
  radius: number;
  width: number;
}

const CELL_SIZE_M = 64;
const NEARBY_RADIUS_M = 32;
const CONTAINED_LINE_ALLOWANCE_M = 1.25;
const POINT_PLACE_RADIUS_M = 12;
const MASKING_AREA_CONTAINER_M2 = 20000;
const BROAD_AREA_CONTAINER_M2 = 700000;

function canonicalPlaceName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

function boundsOf(points: readonly Vec2[]): { minX: number; minZ: number; maxX: number; maxZ: number } {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of points) {
    minX = Math.min(minX, x);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxZ = Math.max(maxZ, z);
  }
  return { minX, minZ, maxX, maxZ };
}

function polygonArea(outline: readonly Vec2[], holes: readonly (readonly Vec2[])[] | undefined): number {
  let area = Math.abs(signedArea(outline));
  for (const hole of holes ?? []) area -= Math.abs(signedArea(hole));
  return Math.max(area, 1);
}

function polylineLength(points: readonly Vec2[]): number {
  let length = 0;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]!;
    const b = points[index]!;
    length += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return length;
}

function squaredDistanceToSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const abx = bx - ax;
  const abz = bz - az;
  const length2 = abx * abx + abz * abz;
  let t = 0;
  if (length2 > 1e-12) {
    t = ((px - ax) * abx + (pz - az) * abz) / length2;
    t = Math.max(0, Math.min(1, t));
  }
  const x = ax + abx * t;
  const z = az + abz * t;
  const dx = px - x;
  const dz = pz - z;
  return dx * dx + dz * dz;
}

function distanceToPolyline(x: number, z: number, points: readonly Vec2[]): number {
  if (points.length === 0) return Infinity;
  if (points.length === 1) {
    const point = points[0]!;
    return Math.hypot(x - point[0], z - point[1]);
  }
  let best2 = Infinity;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1]!;
    const b = points[index]!;
    best2 = Math.min(best2, squaredDistanceToSegment(x, z, a[0], a[1], b[0], b[1]));
  }
  return Math.sqrt(best2);
}

function distanceToRing(x: number, z: number, points: readonly Vec2[]): number {
  if (points.length < 2) return distanceToPolyline(x, z, points);
  let best2 = Infinity;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index]!;
    const b = points[(index + 1) % points.length]!;
    best2 = Math.min(best2, squaredDistanceToSegment(x, z, a[0], a[1], b[0], b[1]));
  }
  return Math.sqrt(best2);
}

function insidePolygon(x: number, z: number, outline: readonly Vec2[], holes: readonly (readonly Vec2[])[] | undefined): boolean {
  if (!pointInPolygon(x, z, outline)) return false;
  for (const hole of holes ?? []) {
    if (pointInPolygon(x, z, hole)) return false;
  }
  return true;
}

function containmentScore(place: IndexedPlace, specificity: number): number {
  if (place.kind === "area") return specificity / (place.importance >= 2 ? 1.35 : 1);
  if (place.importance >= 3) return specificity / 4.5;
  if (place.importance >= 2) return specificity / 2.4;
  return specificity;
}

function nearbyLimit(place: IndexedPlace): number {
  if (place.shape === "polygon") return place.kind === "building" ? 10 : 5;
  if (place.shape === "circle") return 12;
  if (place.shape === "point") return 9;
  return place.kind === "road" ? 7 : 5;
}

function nearbyWeight(place: IndexedPlace): number {
  if (place.kind === "building") return 1.25;
  if (place.kind === "point") return 1.05;
  if (place.kind === "landmark") return 1.35;
  if (place.kind === "area") return 1.8;
  return 0.9;
}

/** Uniform-grid place lookup over the baked OSM world. Querying scans only
 * overlapping grid cells and reuses the caller's result object, so the engine
 * can resolve place awareness several times per second without per-query
 * candidate arrays. */
class WorldPlaceIndex implements PlaceIndex {
  readonly placeCount: number;
  private readonly places: IndexedPlace[] = [];
  private readonly cells: Array<number[] | undefined>;
  private readonly stamps: Uint32Array;
  private readonly cols: number;
  private readonly rows: number;
  private readonly originX: number;
  private readonly originZ: number;
  private stamp = 0;

  constructor(world: WorldSnapshot) {
    for (const building of world.buildings) {
      const name = building.nameIndex === undefined ? undefined : world.names[building.nameIndex];
      if (!isMeaningfulPlaceName(name)) continue;
      const presentation = classifyPlacePresentation({
        feature: "building",
        name,
        classification: building.kind,
        landmark: Boolean(building.landmarkId),
      });
      if (!presentation.userFacing) continue;
      const bounds = boundsOf(building.footprint);
      this.places.push({
        id: building.id,
        name,
        kind: "building",
        classification: building.kind,
        importance: presentation.importance,
        presentation,
        shape: "polygon",
        ...bounds,
        specificity: polygonArea(building.footprint, building.holes) * 0.82,
        points: building.footprint,
        holes: building.holes,
        centerX: (bounds.minX + bounds.maxX) / 2,
        centerZ: (bounds.minZ + bounds.maxZ) / 2,
        radius: 0,
        width: 0,
      });
    }

    for (const area of world.areas) {
      const name = area.nameIndex === undefined ? undefined : world.names[area.nameIndex];
      if (!isMeaningfulPlaceName(name)) continue;
      const presentation = classifyPlacePresentation({ feature: "area", name, classification: area.kind });
      if (!presentation.userFacing) continue;
      const bounds = boundsOf(area.outline);
      this.places.push({
        id: area.id,
        name,
        kind: "area",
        classification: area.kind,
        importance: presentation.importance,
        presentation,
        shape: "polygon",
        ...bounds,
        specificity: polygonArea(area.outline, area.holes),
        points: area.outline,
        holes: area.holes,
        centerX: (bounds.minX + bounds.maxX) / 2,
        centerZ: (bounds.minZ + bounds.maxZ) / 2,
        radius: 0,
        width: 0,
      });
    }

    for (const landmark of world.landmarks) {
      if (!isMeaningfulPlaceName(landmark.name)) continue;
      const presentation = classifyPlacePresentation({ feature: "landmark", name: landmark.name, classification: landmark.category });
      if (!presentation.userFacing) continue;
      const [x, z] = landmark.position;
      this.places.push({
        id: `landmark:${landmark.id}`,
        name: landmark.name,
        kind: "landmark",
        classification: landmark.category,
        importance: presentation.importance,
        presentation,
        shape: "circle",
        minX: x - landmark.radius,
        minZ: z - landmark.radius,
        maxX: x + landmark.radius,
        maxZ: z + landmark.radius,
        specificity: Math.PI * landmark.radius * landmark.radius * 0.94,
        centerX: x,
        centerZ: z,
        radius: landmark.radius,
        width: 0,
      });
    }

    for (const line of world.lines) {
      if (line.kind !== "road" && line.kind !== "path" && line.kind !== "water") continue;
      const name = line.nameIndex === undefined ? undefined : world.names[line.nameIndex];
      if (!isMeaningfulPlaceName(name)) continue;
      const presentation = classifyPlacePresentation({ feature: line.kind, name, classification: line.kind });
      if (!presentation.userFacing) continue;
      const bounds = boundsOf(line.points);
      const width = Math.max(line.width, 1.5);
      const length = Math.max(polylineLength(line.points), width);
      const margin = width / 2 + CONTAINED_LINE_ALLOWANCE_M;
      this.places.push({
        id: line.id,
        name,
        kind: line.kind,
        classification: line.kind,
        importance: presentation.importance,
        presentation,
        shape: "line",
        minX: bounds.minX - margin,
        minZ: bounds.minZ - margin,
        maxX: bounds.maxX + margin,
        maxZ: bounds.maxZ + margin,
        specificity: length * (width + CONTAINED_LINE_ALLOWANCE_M * 2) * 1.08,
        points: line.points,
        centerX: (bounds.minX + bounds.maxX) / 2,
        centerZ: (bounds.minZ + bounds.maxZ) / 2,
        radius: 0,
        width,
      });
    }

    const nonPointNames = new Set(this.places.map((place) => canonicalPlaceName(place.name)));
    for (const point of world.points) {
      if (point.kind !== "poi" && point.kind !== "artwork") continue;
      const name = point.nameIndex === undefined ? undefined : world.names[point.nameIndex];
      if (!isMeaningfulPlaceName(name) || nonPointNames.has(canonicalPlaceName(name))) continue;
      const presentation = classifyPlacePresentation({ feature: "point", name, classification: point.kind });
      if (!presentation.userFacing) continue;
      const [x, z] = point.position;
      this.places.push({
        id: point.id,
        name,
        kind: "point",
        classification: point.kind,
        importance: presentation.importance,
        presentation,
        shape: "point",
        minX: x - POINT_PLACE_RADIUS_M,
        minZ: z - POINT_PLACE_RADIUS_M,
        maxX: x + POINT_PLACE_RADIUS_M,
        maxZ: z + POINT_PLACE_RADIUS_M,
        specificity: Math.PI * POINT_PLACE_RADIUS_M * POINT_PLACE_RADIUS_M * 0.7,
        centerX: x,
        centerZ: z,
        radius: POINT_PLACE_RADIUS_M,
        width: 0,
      });
    }

    this.placeCount = this.places.length;
    this.stamps = new Uint32Array(this.places.length);
    const margin = NEARBY_RADIUS_M + CELL_SIZE_M;
    this.originX = world.bounds.minX - margin;
    this.originZ = world.bounds.minZ - margin;
    this.cols = Math.max(1, Math.ceil((world.bounds.maxX - world.bounds.minX + margin * 2) / CELL_SIZE_M));
    this.rows = Math.max(1, Math.ceil((world.bounds.maxZ - world.bounds.minZ + margin * 2) / CELL_SIZE_M));
    this.cells = new Array<number[] | undefined>(this.cols * this.rows);
    for (let index = 0; index < this.places.length; index += 1) this.insert(index, this.places[index]!);
  }

  private cellX(x: number): number {
    return Math.max(0, Math.min(this.cols - 1, Math.floor((x - this.originX) / CELL_SIZE_M)));
  }

  private cellZ(z: number): number {
    return Math.max(0, Math.min(this.rows - 1, Math.floor((z - this.originZ) / CELL_SIZE_M)));
  }

  private insert(index: number, place: IndexedPlace): void {
    const x0 = this.cellX(place.minX);
    const x1 = this.cellX(place.maxX);
    const z0 = this.cellZ(place.minZ);
    const z1 = this.cellZ(place.maxZ);
    for (let cz = z0; cz <= z1; cz += 1) {
      for (let cx = x0; cx <= x1; cx += 1) {
        const cell = cz * this.cols + cx;
        const bucket = this.cells[cell];
        if (bucket) bucket.push(index);
        else this.cells[cell] = [index];
      }
    }
  }

  private containment(place: IndexedPlace, x: number, z: number): number {
    if (place.shape === "polygon") {
      if (!place.points || !insidePolygon(x, z, place.points, place.holes)) return -1;
      return place.specificity;
    }
    if (place.shape === "point") return -1;
    if (place.shape === "circle") {
      const distance = Math.hypot(x - place.centerX, z - place.centerZ);
      return distance <= place.radius ? place.specificity : -1;
    }
    if (!place.points) return -1;
    const distance = distanceToPolyline(x, z, place.points);
    return distance <= place.width / 2 + CONTAINED_LINE_ALLOWANCE_M ? place.specificity : -1;
  }

  private edgeDistance(place: IndexedPlace, x: number, z: number): number {
    if (place.shape === "polygon") {
      if (!place.points) return Infinity;
      let distance = distanceToRing(x, z, place.points);
      for (const hole of place.holes ?? []) distance = Math.min(distance, distanceToRing(x, z, hole));
      return distance;
    }
    if (place.shape === "circle" || place.shape === "point") {
      return Math.max(0, Math.hypot(x - place.centerX, z - place.centerZ) - place.radius);
    }
    if (!place.points) return Infinity;
    return Math.max(0, distanceToPolyline(x, z, place.points) - place.width / 2);
  }

  private writeResult(place: IndexedPlace, contained: boolean, distance: number, out: PlaceResolution): PlaceResolution {
    const arrivalDistance = place.kind === "building" ? 7 : place.kind === "point" ? 4 : 0;
    out.id = place.id;
    out.name = place.name;
    out.kind = place.kind;
    out.classification = place.classification;
    out.importance = place.importance;
    out.contained = contained;
    out.distance = contained ? 0 : distance;
    const broadContainer = place.kind === "area" && place.specificity > BROAD_AREA_CONTAINER_M2;
    out.banner = !broadContainer && place.presentation.banner && (contained || distance <= arrivalDistance);
    return out;
  }

  resolve(x: number, z: number, out: PlaceResolution = {} as PlaceResolution): PlaceResolution | null {
    this.stamp = (this.stamp + 1) >>> 0;
    if (this.stamp === 0) {
      this.stamps.fill(0);
      this.stamp = 1;
    }
    const stamp = this.stamp;
    let containedIndex = -1;
    let containedSpecificity = Infinity;
    let bestContainmentScore = Infinity;

    const containX = this.cellX(x);
    const containZ = this.cellZ(z);
    const containingCell = this.cells[containZ * this.cols + containX];
    if (containingCell) {
      for (const index of containingCell) {
        const place = this.places[index]!;
        if (x < place.minX || x > place.maxX || z < place.minZ || z > place.maxZ) continue;
        const specificity = this.containment(place, x, z);
        if (specificity < 0) continue;
        const score = containmentScore(place, specificity);
        if (score < bestContainmentScore) {
          bestContainmentScore = score;
          containedSpecificity = specificity;
          containedIndex = index;
        }
      }
    }

    if (containedIndex >= 0) {
      const contained = this.places[containedIndex]!;
      if (contained.kind !== "area" || containedSpecificity <= MASKING_AREA_CONTAINER_M2) {
        return this.writeResult(contained, true, 0, out);
      }
    }

    const x0 = this.cellX(x - NEARBY_RADIUS_M);
    const x1 = this.cellX(x + NEARBY_RADIUS_M);
    const z0 = this.cellZ(z - NEARBY_RADIUS_M);
    const z1 = this.cellZ(z + NEARBY_RADIUS_M);
    let nearbyIndex = -1;
    let bestScore = Infinity;
    let bestDistance = Infinity;
    for (let cz = z0; cz <= z1; cz += 1) {
      for (let cx = x0; cx <= x1; cx += 1) {
        const cell = this.cells[cz * this.cols + cx];
        if (!cell) continue;
        for (const index of cell) {
          if (index === containedIndex || this.stamps[index] === stamp) continue;
          this.stamps[index] = stamp;
          const place = this.places[index]!;
          if (x + NEARBY_RADIUS_M < place.minX || x - NEARBY_RADIUS_M > place.maxX) continue;
          if (z + NEARBY_RADIUS_M < place.minZ || z - NEARBY_RADIUS_M > place.maxZ) continue;
          const distance = this.edgeDistance(place, x, z);
          const limit = nearbyLimit(place);
          if (distance > limit) continue;
          const score = distance * nearbyWeight(place);
          if (score < bestScore) {
            bestScore = score;
            bestDistance = distance;
            nearbyIndex = index;
          }
        }
      }
    }

    if (containedIndex >= 0) {
      const contained = this.places[containedIndex]!;
      const broadContainer = containedSpecificity > BROAD_AREA_CONTAINER_M2;
      if (nearbyIndex >= 0) {
        const nearby = this.places[nearbyIndex]!;
        if (broadContainer || nearby.kind !== "area") {
          return this.writeResult(nearby, false, bestDistance, out);
        }
      }
      if (broadContainer) return null;
      return this.writeResult(contained, true, 0, out);
    }

    if (nearbyIndex < 0) return null;
    return this.writeResult(this.places[nearbyIndex]!, false, bestDistance, out);
  }
}

export function createPlaceIndex(world: WorldSnapshot): PlaceIndex {
  return new WorldPlaceIndex(world);
}

export function createPlaceResolutionTarget(): PlaceResolution {
  return {
    id: "",
    name: "",
    kind: "area",
    classification: "",
    importance: 0,
    contained: false,
    distance: 0,
    banner: false,
  };
}
