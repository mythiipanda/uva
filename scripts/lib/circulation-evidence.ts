import type { OsmElement, OverpassResult } from "./osm";
import { elementKey } from "./osm";
import { parseWidthTag } from "./normalize";
import { metersPerDegreeLon, projectPoint } from "./geo";
import { ROTUNDA_LAT, ROTUNDA_LON } from "./world-schema";

export const CIRCULATION_EVIDENCE_SCHEMA_VERSION = 1;
export const CIRCULATION_EVIDENCE_PACK_ID = "central-grounds-circulation-evidence-v1";
export const CIRCULATION_EVIDENCE_SOURCE_ID = "UVA_CIRCULATION_EVIDENCE_V1";
export const CHARLOTTESVILLE_OPEN_DATA_SOURCE_ID = "CHARLOTTESVILLE_OPEN_DATA_TRANSPORTATION";
export const OSM_CIRCULATION_SOURCE_ID = "OPENSTREETMAP_OVERPASS_API";

export const CENTRAL_CIRCULATION_BBOX = {
  south: 38.027,
  west: -78.516,
  north: 38.043,
  east: -78.493,
} as const;

export const CIRCULATION_TARGET_MAE_METERS = {
  carriageway: 0.25,
  sidewalk: 0.15,
  curb: 0.2,
} as const;

export const CIRCULATION_SAMPLE_SPACING = {
  roadMeters: 25,
  intersectionMeters: 10,
  intersectionInfluenceMeters: 30,
  uniformGenerationMeters: 10,
} as const;

export const PRIORITY_ROAD_NAMES = [
  "McCormick Road",
  "University Avenue",
  "Jefferson Park Avenue",
  "Hospital Drive",
  "Rotunda Drive",
  "Newcomb Road North",
] as const;

const ROADWAY_HIGHWAY = /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|road|service)(?:_link)?$/;
const PEDESTRIAN_HIGHWAY = new Set(["footway", "path", "pedestrian", "steps", "cycleway"]);
const ORIGIN = { lat: ROTUNDA_LAT, lon: ROTUNDA_LON };
const FALLBACK_ROAD_WIDTH: Record<string, number> = {
  motorway: 16,
  trunk: 14,
  primary: 11,
  secondary: 10,
  tertiary: 8,
  unclassified: 7,
  residential: 7,
  living_street: 6,
  road: 7,
  service: 4.5,
};

export type EvidenceConfidence = "measured" | "derived" | "authored";
export type EvidenceLevel = "high" | "medium" | "low";
export type Vec2 = [number, number];

function projectGeo(lat: number, lon: number, origin: { lat: number; lon: number } = ORIGIN): Vec2 {
  const projected = projectPoint(lat, lon, origin);
  return [projected[0], projected[1]];
}

export interface EvidenceProvenance {
  confidence: EvidenceConfidence;
  level: EvidenceLevel;
  method: string;
  sourceRefs: string[];
  assumptions?: string[];
}

export interface GeoJsonFeature {
  type: "Feature";
  properties?: Record<string, unknown> | null;
  geometry:
    | { type: "Point"; coordinates: [number, number] }
    | { type: "LineString"; coordinates: [number, number][] }
    | { type: "MultiLineString"; coordinates: [number, number][][] }
    | { type: "Polygon"; coordinates: [number, number][][] }
    | { type: "MultiPolygon"; coordinates: [number, number][][][] };
}

export interface GeoJsonFeatureCollection {
  type: "FeatureCollection";
  features: GeoJsonFeature[];
  exceededTransferLimit?: boolean;
}

export interface CirculationInputs {
  osm: OverpassResult;
  roadAreas: GeoJsonFeatureCollection;
  sidewalkAreas: GeoJsonFeatureCollection;
  walkwayAreas: GeoJsonFeatureCollection;
  adaCrosswalks: GeoJsonFeatureCollection;
  adaCurbRamps: GeoJsonFeatureCollection;
  adaSidewalks: GeoJsonFeatureCollection;
}

export interface ProjectedRing {
  points: Vec2[];
  exterior: boolean;
  bbox: { minX: number; minZ: number; maxX: number; maxZ: number };
}

export interface ProjectedPolygonFeature {
  objectId: string;
  rings: ProjectedRing[];
}

interface SegmentRecord {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  featureIndex: number;
  ringIndex: number;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

class SegmentIndex {
  private readonly cells = new Map<string, number[]>();
  readonly segments: SegmentRecord[] = [];

  constructor(private readonly cellSize = 5) {}

  private key(ix: number, iz: number): string {
    return `${ix},${iz}`;
  }

  private addToCell(ix: number, iz: number, segmentIndex: number): void {
    const key = this.key(ix, iz);
    let cell = this.cells.get(key);
    if (!cell) {
      cell = [];
      this.cells.set(key, cell);
    }
    cell.push(segmentIndex);
  }

  addSegment(segment: Omit<SegmentRecord, "minX" | "minZ" | "maxX" | "maxZ">): void {
    const record: SegmentRecord = {
      ...segment,
      minX: Math.min(segment.ax, segment.bx),
      minZ: Math.min(segment.az, segment.bz),
      maxX: Math.max(segment.ax, segment.bx),
      maxZ: Math.max(segment.az, segment.bz),
    };
    const index = this.segments.length;
    this.segments.push(record);
    const pad = 0.02;
    const minIx = Math.floor((record.minX - pad) / this.cellSize);
    const maxIx = Math.floor((record.maxX + pad) / this.cellSize);
    const minIz = Math.floor((record.minZ - pad) / this.cellSize);
    const maxIz = Math.floor((record.maxZ + pad) / this.cellSize);
    for (let ix = minIx; ix <= maxIx; ix += 1) {
      for (let iz = minIz; iz <= maxIz; iz += 1) this.addToCell(ix, iz, index);
    }
  }

  query(minX: number, minZ: number, maxX: number, maxZ: number): SegmentRecord[] {
    const minIx = Math.floor(minX / this.cellSize);
    const maxIx = Math.floor(maxX / this.cellSize);
    const minIz = Math.floor(minZ / this.cellSize);
    const maxIz = Math.floor(maxZ / this.cellSize);
    const seen = new Set<number>();
    const result: SegmentRecord[] = [];
    for (let ix = minIx; ix <= maxIx; ix += 1) {
      for (let iz = minIz; iz <= maxIz; iz += 1) {
        for (const index of this.cells.get(this.key(ix, iz)) ?? []) {
          if (seen.has(index)) continue;
          seen.add(index);
          const segment = this.segments[index]!;
          if (segment.maxX >= minX && segment.minX <= maxX && segment.maxZ >= minZ && segment.minZ <= maxZ) {
            result.push(segment);
          }
        }
      }
    }
    return result;
  }
}

export interface PolygonSet {
  features: ProjectedPolygonFeature[];
  index: SegmentIndex;
}

export interface TransectInterval {
  startMeters: number;
  endMeters: number;
}

export interface TransectMeasurement {
  startInside: boolean;
  crossings: number[];
  intervals: TransectInterval[];
  truncated: boolean;
}

function roundMeters(value: number, digits = 3): number {
  return Number(value.toFixed(digits));
}

function roundPoint(point: Vec2): Vec2 {
  return [roundMeters(point[0]), roundMeters(point[1])];
}

function ringAreaLonLat(ring: readonly [number, number][]): number {
  let area = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area / 2;
}

function projectedRing(ring: readonly [number, number][], exterior: boolean): ProjectedRing | undefined {
  const points = ring.map(([lon, lat]) => projectGeo(lat, lon, ORIGIN));
  if (points.length < 4) return undefined;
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
  return { points, exterior, bbox: { minX, minZ, maxX, maxZ } };
}

export function projectPolygonFeatures(collection: GeoJsonFeatureCollection): ProjectedPolygonFeature[] {
  const features: ProjectedPolygonFeature[] = [];
  for (const [featureIndex, feature] of collection.features.entries()) {
    const geometry = feature.geometry;
    const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.type === "MultiPolygon" ? geometry.coordinates : [];
    const rings: ProjectedRing[] = [];
    for (const polygon of polygons) {
      const signedRings = polygon.map((ring) => ({ ring, area: ringAreaLonLat(ring) }));
      const positiveCount = signedRings.filter((ring) => ring.area > 0).length;
      for (const { ring, area } of signedRings) {
        const exterior = signedRings.length === 1 || positiveCount === 0 || area > 0;
        const projected = projectedRing(ring, exterior);
        if (projected) rings.push(projected);
      }
    }
    if (rings.length > 0) {
      const rawId = feature.properties?.["OBJECTID"] ?? feature.properties?.["objectid"] ?? featureIndex + 1;
      features.push({ objectId: String(rawId), rings });
    }
  }
  return features;
}

export function createPolygonSet(collection: GeoJsonFeatureCollection): PolygonSet {
  const features = projectPolygonFeatures(collection);
  const index = new SegmentIndex(5);
  for (const [featureIndex, feature] of features.entries()) {
    for (const [ringIndex, ring] of feature.rings.entries()) {
      for (let i = 0; i < ring.points.length - 1; i += 1) {
        const a = ring.points[i]!;
        const b = ring.points[i + 1]!;
        if (a[0] === b[0] && a[1] === b[1]) continue;
        index.addSegment({ ax: a[0], az: a[1], bx: b[0], bz: b[1], featureIndex, ringIndex });
      }
    }
  }
  return { features, index };
}

function ringContains(point: Vec2, ring: ProjectedRing): boolean {
  const [px, pz] = point;
  const bbox = ring.bbox;
  if (px < bbox.minX || px > bbox.maxX || pz < bbox.minZ || pz > bbox.maxZ) return false;
  let inside = false;
  const points = ring.points;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const a = points[i]!;
    const b = points[j]!;
    if (a[1] > pz !== b[1] > pz && px < ((b[0] - a[0]) * (pz - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

export function pointInPolygonSet(set: PolygonSet, point: Vec2): boolean {
  for (const feature of set.features) {
    let insideExterior = false;
    for (const ring of feature.rings) {
      if (ring.exterior && ringContains(point, ring)) {
        insideExterior = true;
        break;
      }
    }
    if (!insideExterior) continue;
    let insideHole = false;
    for (const ring of feature.rings) {
      if (!ring.exterior && ringContains(point, ring)) {
        insideHole = true;
        break;
      }
    }
    if (!insideHole) return true;
  }
  return false;
}

function raySegmentIntersection(origin: Vec2, dir: Vec2, maxDistance: number, segment: SegmentRecord): number | undefined {
  const ex = segment.bx - segment.ax;
  const ez = segment.bz - segment.az;
  const denominator = dir[0] * ez - dir[1] * ex;
  if (Math.abs(denominator) < 1e-12) return undefined;
  const dx = segment.ax - origin[0];
  const dz = segment.az - origin[1];
  const t = (dx * ez - dz * ex) / denominator;
  const u = (dx * dir[1] - dz * dir[0]) / denominator;
  if (t < -1e-9 || t > maxDistance + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return undefined;
  return Math.max(0, Math.min(maxDistance, t));
}

export function measurePolygonTransect(set: PolygonSet, origin: Vec2, direction: Vec2, maxDistanceMeters: number): TransectMeasurement {
  const length = Math.hypot(direction[0], direction[1]);
  if (!(length > 0)) throw new Error("transect direction must be nonzero");
  const dir: Vec2 = [direction[0] / length, direction[1] / length];
  const end: Vec2 = [origin[0] + dir[0] * maxDistanceMeters, origin[1] + dir[1] * maxDistanceMeters];
  const segments = set.index.query(
    Math.min(origin[0], end[0]) - 0.05,
    Math.min(origin[1], end[1]) - 0.05,
    Math.max(origin[0], end[0]) + 0.05,
    Math.max(origin[1], end[1]) + 0.05,
  );
  const crossings: number[] = [];
  for (const segment of segments) {
    const t = raySegmentIntersection(origin, dir, maxDistanceMeters, segment);
    if (t !== undefined) crossings.push(t);
  }
  crossings.sort((a, b) => a - b);
  const deduped: number[] = [];
  for (const crossing of crossings) {
    if (deduped.length === 0 || crossing - deduped[deduped.length - 1]! > 0.015) deduped.push(crossing);
  }

  const startInside = pointInPolygonSet(set, origin);
  const intervals: TransectInterval[] = [];
  let inside = startInside;
  let intervalStart = inside ? 0 : undefined;
  for (const crossing of deduped) {
    if (inside) {
      intervals.push({ startMeters: intervalStart ?? 0, endMeters: crossing });
      inside = false;
      intervalStart = undefined;
    } else {
      intervalStart = crossing;
      inside = true;
    }
  }
  let truncated = false;
  if (inside) {
    intervals.push({ startMeters: intervalStart ?? 0, endMeters: maxDistanceMeters });
    truncated = true;
  }
  return { startInside, crossings: deduped, intervals, truncated };
}

function distanceToSegment(point: Vec2, segment: SegmentRecord): number {
  const dx = segment.bx - segment.ax;
  const dz = segment.bz - segment.az;
  const lengthSquared = dx * dx + dz * dz;
  if (lengthSquared === 0) return Math.hypot(point[0] - segment.ax, point[1] - segment.az);
  const t = Math.max(0, Math.min(1, ((point[0] - segment.ax) * dx + (point[1] - segment.az) * dz) / lengthSquared));
  return Math.hypot(point[0] - (segment.ax + dx * t), point[1] - (segment.az + dz * t));
}

export function distanceToPolygonBoundary(set: PolygonSet, point: Vec2, maxDistanceMeters = 10): number | undefined {
  let best: number | undefined;
  for (const radius of [3, 6, maxDistanceMeters]) {
    const segments = set.index.query(point[0] - radius, point[1] - radius, point[0] + radius, point[1] + radius);
    for (const segment of segments) best = Math.min(best ?? Infinity, distanceToSegment(point, segment));
    if (best !== undefined && best <= radius) return best;
  }
  return best !== undefined && best <= maxDistanceMeters ? best : undefined;
}

interface Polyline {
  points: readonly Vec2[];
  chainages: number[];
  length: number;
}

function createPolyline(points: readonly Vec2[]): Polyline | undefined {
  if (points.length < 2) return undefined;
  const chainages = [0];
  for (let i = 1; i < points.length; i += 1) {
    chainages.push(chainages[i - 1]! + Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]));
  }
  const length = chainages[chainages.length - 1]!;
  if (!(length > 0)) return undefined;
  return { points, chainages, length };
}

function interpolatePolyline(polyline: Polyline, chainage: number): Vec2 {
  const clamped = Math.max(0, Math.min(polyline.length, chainage));
  let index = 1;
  while (index < polyline.chainages.length - 1 && polyline.chainages[index]! < clamped) index += 1;
  const startChainage = polyline.chainages[index - 1]!;
  const endChainage = polyline.chainages[index]!;
  const a = polyline.points[index - 1]!;
  const b = polyline.points[index]!;
  const span = endChainage - startChainage;
  const t = span > 0 ? (clamped - startChainage) / span : 0;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function tangentAt(polyline: Polyline, chainage: number): Vec2 {
  const a = interpolatePolyline(polyline, Math.max(0, chainage - 1));
  const b = interpolatePolyline(polyline, Math.min(polyline.length, chainage + 1));
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
}

function nearestOnPolyline(polyline: Polyline, point: Vec2): { distance: number; chainage: number; point: Vec2 } {
  let best = { distance: Infinity, chainage: 0, point: polyline.points[0]! };
  for (let i = 1; i < polyline.points.length; i += 1) {
    const a = polyline.points[i - 1]!;
    const b = polyline.points[i]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const lengthSquared = dx * dx + dz * dz;
    if (lengthSquared === 0) continue;
    const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / lengthSquared));
    const candidate: Vec2 = [a[0] + dx * t, a[1] + dz * t];
    const distance = Math.hypot(point[0] - candidate[0], point[1] - candidate[1]);
    if (distance < best.distance) {
      best = { distance, chainage: polyline.chainages[i - 1]! + Math.sqrt(lengthSquared) * t, point: candidate };
    }
  }
  return best;
}

function nodeKey(id: number): string {
  return `n${id}`;
}

function wayKey(id: number): string {
  return `w${id}`;
}

function pointInBounds(point: Vec2, bounds: { minX: number; minZ: number; maxX: number; maxZ: number }): boolean {
  return point[0] >= bounds.minX && point[0] <= bounds.maxX && point[1] >= bounds.minZ && point[1] <= bounds.maxZ;
}

export function centralProjectedBounds(): { minX: number; minZ: number; maxX: number; maxZ: number } {
  const sw = projectGeo(CENTRAL_CIRCULATION_BBOX.south, CENTRAL_CIRCULATION_BBOX.west, ORIGIN);
  const ne = projectGeo(CENTRAL_CIRCULATION_BBOX.north, CENTRAL_CIRCULATION_BBOX.east, ORIGIN);
  return {
    minX: Math.min(sw[0], ne[0]),
    maxX: Math.max(sw[0], ne[0]),
    minZ: Math.min(sw[1], ne[1]),
    maxZ: Math.max(sw[1], ne[1]),
  };
}

interface RoadRecord {
  osmWayKey: string;
  osmWayId: number;
  name?: string;
  highway: string;
  tags: Record<string, string>;
  polyline: Polyline;
  nodeIds: number[];
  priority: boolean;
}

export interface CarriagewayObservation {
  observationKey: string;
  crossingWayKey: string;
  roadWayKey: string;
  roadName?: string;
  roadChainageMeters: number;
  widthMeters: number;
  kerbSpanMeters: number;
  crossingRoadSinAngle: number;
  kerbNodeKeys: string[];
  provenance: EvidenceProvenance;
}

export interface CrossingEvidence {
  crossingWayKey: string;
  osmWayId: number;
  endpointNodeKeys: [string?, string?];
  endpointPositions: [Vec2?, Vec2?];
  lengthMeters: number;
  crossingMarking?: string;
  surface?: string;
  tactilePaving?: string;
  segments: Array<{
    segmentKey: string;
    startNodeKey?: string;
    endNodeKey?: string;
    startChainageMeters: number;
    endChainageMeters: number;
    lengthMeters: number;
    midpoint: Vec2;
    insideAuthoritativeRoadArea: boolean;
  }>;
  kerbNodeKeys: string[];
  adaCrosswalkObjectIds: string[];
  adaCurbRampObjectIds: string[];
  carriagewayObservation?: CarriagewayObservation;
  rejection?: { reason: string; detail: string };
}

function provenance(confidence: EvidenceConfidence, level: EvidenceLevel, method: string, sourceRefs: string[], assumptions?: string[]): EvidenceProvenance {
  return { confidence, level, method, sourceRefs, ...(assumptions?.length ? { assumptions } : {}) };
}

function osmWayRef(id: number): string {
  return `${OSM_CIRCULATION_SOURCE_ID}#way/${id}`;
}

function osmNodeRef(id: number): string {
  return `${OSM_CIRCULATION_SOURCE_ID}#node/${id}`;
}

function cityRef(layer: string, objectId: string): string {
  return `${CHARLOTTESVILLE_OPEN_DATA_SOURCE_ID}#${layer}/${objectId}`;
}

function explicitRoadWidth(tags: Record<string, string>): number | undefined {
  return parseWidthTag(tags["width:carriageway"]) ?? parseWidthTag(tags["width"]);
}

function fallbackRoadWidth(tags: Record<string, string>): { width: number; method: string; assumptions: string[] } {
  const explicit = explicitRoadWidth(tags);
  if (explicit !== undefined) return { width: explicit, method: "osm-width-tag", assumptions: [] };
  const lanes = Number(tags["lanes"]);
  if (Number.isFinite(lanes) && lanes > 0) {
    return {
      width: lanes * 3,
      method: "osm-lanes-times-3m",
      assumptions: ["Each OSM lane is represented as 3.0 m, matching the existing world-builder normalization; this is a low-precision derivation, not a lane-width measurement."],
    };
  }
  const base = (tags["highway"] ?? "").replace(/_link$/, "");
  return {
    width: FALLBACK_ROAD_WIDTH[base] ?? 6,
    method: "osm-highway-class-width-table",
    assumptions: ["Highway-class fallback widths mirror the existing world-builder table and are low-confidence derived evidence pending independent measurement."],
  };
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function distancePointToPolylineMeters(points: readonly Vec2[], point: Vec2): number {
  const polyline = createPolyline(points);
  if (!polyline) return Infinity;
  return nearestOnPolyline(polyline, point).distance;
}

function featurePoint(feature: GeoJsonFeature): Vec2 | undefined {
  if (feature.geometry.type !== "Point") return undefined;
  const [lon, lat] = feature.geometry.coordinates;
  return projectGeo(lat, lon, ORIGIN);
}

function attributes(feature: GeoJsonFeature): Record<string, unknown> {
  return feature.properties ?? {};
}

function nearestObjectIds(features: GeoJsonFeature[], point: Vec2, maxDistance: number): string[] {
  const result: Array<{ id: string; distance: number }> = [];
  for (const feature of features) {
    const position = featurePoint(feature);
    if (!position) continue;
    const distance = Math.hypot(position[0] - point[0], position[1] - point[1]);
    if (distance <= maxDistance) {
      result.push({ id: String(attributes(feature)["OBJECTID"] ?? "unknown"), distance });
    }
  }
  return result.sort((a, b) => a.distance - b.distance).map((entry) => entry.id);
}

export interface SidewalkSideEvidence {
  side: "left" | "right";
  presence: "present" | "separate" | "none" | "unknown";
  presenceProvenance: EvidenceProvenance;
  widthMeters?: number;
  widthProvenance?: EvidenceProvenance;
  centerlineOffsetMeters?: number;
  carriagewayEdgeOffsetMeters?: number;
  authoritativeObjectIds?: string[];
}

export interface CarriagewaySample {
  sampleKey: string;
  osmWayKey: string;
  chainageMeters: number;
  intervalLengthMeters: number;
  center: Vec2;
  tangent: Vec2;
  leftEdge?: Vec2;
  rightEdge?: Vec2;
  widthMeters?: number;
  widthProvenance: EvidenceProvenance;
  widthStatus: "authoritative-polygon" | "osm-width-tag" | "crossing-observation" | "derived-fallback" | "unsupported";
  nearestInputNodeKeys: string[];
  intersectionContext: boolean;
  sidewalk: {
    left: SidewalkSideEvidence;
    right: SidewalkSideEvidence;
  };
}

export interface RoadEvidence {
  osmWayKey: string;
  osmWayId: number;
  name?: string;
  highway: string;
  lengthMeters: number;
  priorityCorridor: boolean;
  priorityNames: string[];
  centerlineProvenance: EvidenceProvenance;
  widthEvidenceSummary: {
    measuredLengthMeters: number;
    derivedLengthMeters: number;
    authoredLengthMeters: number;
    unsupportedLengthMeters: number;
    maxSampleSpacingMeters: number;
    maxIntersectionSampleSpacingMeters: number;
  };
  samples: CarriagewaySample[];
}

export interface KerbNodeEvidence {
  osmNodeKey: string;
  osmNodeId: number;
  position?: Vec2;
  disposition: "classified" | "rejected";
  classification?: "on-crossing" | "near-crossing" | "midblock-or-intersection";
  rejectionReason?: string;
  kerbType?: string;
  tactilePaving?: string;
  curbRampObservation: "supported" | "not-indicated" | "unknown" | "not-assessed";
  crossingWayKeys: string[];
  authoritativeCurbRampObjectIds: string[];
  boundaryDistanceMeters?: number;
  provenance: EvidenceProvenance;
}

export interface PedestrianCorridorEvidence {
  osmWayKey: string;
  osmWayId: number;
  name?: string;
  highway: string;
  footway?: string;
  lengthMeters: number;
  centralLawnOrColonnade: boolean;
  samples: Array<{
    sampleKey: string;
    chainageMeters: number;
    center: Vec2;
    widthMeters?: number;
    widthProvenance: EvidenceProvenance;
    status: "walkway-polygon" | "sidewalk-polygon" | "osm-width-tag" | "derived-fallback" | "unsupported";
  }>;
}

export interface IntersectionCornerEvidence {
  intersectionKey: string;
  osmNodeKey: string;
  position: Vec2;
  roadWayKeys: string[];
  supportStatus: "measured" | "rejected" | "insufficient-evidence";
  rejectionReason?: string;
  corners: Array<{
    cornerKey: string;
    center: Vec2;
    radiusMeters: number;
    arcLengthMeters: number;
    radialRmsErrorMeters: number;
    sourceObjectIds: string[];
    provenance: EvidenceProvenance;
  }>;
}

export interface CheckpointEvaluation {
  kind: "carriageway" | "sidewalk" | "curb";
  targetMaeMeters: number;
  candidateCount: number;
  heldOutCount: number;
  status: "pass" | "fail" | "insufficient-evidence";
  maeMeters?: number;
  medianAbsoluteErrorMeters?: number;
  p90AbsoluteErrorMeters?: number;
  holdoutRule: string;
  checkpoints: Array<{
    checkpointKey: string;
    predictedMeters: number;
    observedMeters: number;
    absoluteErrorMeters: number;
    sourceRefs: string[];
  }>;
}

export interface CirculationEvidencePack {
  schemaVersion: typeof CIRCULATION_EVIDENCE_SCHEMA_VERSION;
  packId: typeof CIRCULATION_EVIDENCE_PACK_ID;
  generatedAt: string;
  coordinateSystem: {
    origin: { lat: number; lon: number };
    axes: "x east meters, z south meters from the Rotunda";
    metersPerDegreeLat: number;
    metersPerDegreeLon: number;
  };
  studyArea: {
    bbox: typeof CENTRAL_CIRCULATION_BBOX;
    projectedBounds: ReturnType<typeof centralProjectedBounds>;
    priorityRoadNames: string[];
    notes: string[];
  };
  confidenceVocabulary: Record<EvidenceConfidence, string>;
  source: {
    osmTimestamp?: string;
    inputHashes: Record<string, string>;
    sourceRefs: string[];
    acquisitionNotes: string[];
  };
  counts: Record<string, number>;
  roads: RoadEvidence[];
  crossings: CrossingEvidence[];
  kerbNodes: KerbNodeEvidence[];
  pedestrianCorridors: PedestrianCorridorEvidence[];
  intersectionCorners: IntersectionCornerEvidence[];
  checkpointEvaluations: CheckpointEvaluation[];
  limitations: string[];
}

function chainageKey(chainage: number): string {
  return String(Math.round(chainage * 1000)).padStart(8, "0");
}

function buildSampleChainages(polyline: Polyline, intersectionChainages: number[]): number[] {
  const spacing = CIRCULATION_SAMPLE_SPACING.uniformGenerationMeters;
  const values = new Set<number>();
  for (let s = 0; s < polyline.length; s += spacing) values.add(roundMeters(s, 6));
  values.add(roundMeters(polyline.length, 6));
  for (const s of intersectionChainages) values.add(roundMeters(s, 6));
  return [...values].sort((a, b) => a - b);
}

function intervalLengths(chainages: readonly number[], totalLength: number): number[] {
  return chainages.map((chainage, index) => {
    const previous = index === 0 ? 0 : chainages[index - 1]!;
    const next = index === chainages.length - 1 ? totalLength : chainages[index + 1]!;
    return Math.max(0, (next - previous) / 2);
  });
}

function nearestNodeKeysAt(polyline: Polyline, nodeIds: readonly number[], chainage: number): string[] {
  let before: number | undefined;
  let after: number | undefined;
  for (const [index, nodeChainage] of polyline.chainages.entries()) {
    if (nodeChainage <= chainage + 1e-6) before = nodeIds[index];
    if (after === undefined && nodeChainage >= chainage - 1e-6) after = nodeIds[index];
  }
  return [...new Set([before, after].filter((value): value is number => value !== undefined).map(nodeKey))];
}

function crossingSidewalkTag(tags: Record<string, string>, side: "left" | "right"): string | undefined {
  return tags[`sidewalk:${side}`] ?? tags["sidewalk"];
}

interface SidewalkWayRecord {
  osmWayId: number;
  tags: Record<string, string>;
  polyline: Polyline;
}

function createSidewalkWayIndex(ways: readonly OsmElement[]): { records: SidewalkWayRecord[]; cells: Map<string, Set<number>> } {
  const records: SidewalkWayRecord[] = [];
  const cells = new Map<string, Set<number>>();
  const cellSize = 10;
  const add = (point: Vec2, index: number) => {
    const key = `${Math.floor(point[0] / cellSize)},${Math.floor(point[1] / cellSize)}`;
    let cell = cells.get(key);
    if (!cell) {
      cell = new Set();
      cells.set(key, cell);
    }
    cell.add(index);
  };
  for (const way of ways) {
    if (way.tags?.["footway"] !== "sidewalk" || !way.geometry) continue;
    const polyline = createPolyline(way.geometry.map((point) => projectGeo(point.lat, point.lon, ORIGIN)));
    if (!polyline) continue;
    const index = records.length;
    records.push({ osmWayId: way.id, tags: way.tags, polyline });
    for (const point of polyline.points) add(point, index);
  }
  return { records, cells };
}

function findSeparateSidewalk(
  index: { records: SidewalkWayRecord[]; cells: Map<string, Set<number>> },
  center: Vec2,
  sideNormal: Vec2,
  maxDistanceMeters = 20,
): { record: SidewalkWayRecord; distance: number; lateralOffset: number } | undefined {
  const cellSize = 10;
  const range = Math.ceil((maxDistanceMeters + cellSize) / cellSize);
  const cx = Math.floor(center[0] / cellSize);
  const cz = Math.floor(center[1] / cellSize);
  const candidates = new Set<number>();
  for (let ix = cx - range; ix <= cx + range; ix += 1) {
    for (let iz = cz - range; iz <= cz + range; iz += 1) {
      for (const indexOfRecord of index.cells.get(`${ix},${iz}`) ?? []) candidates.add(indexOfRecord);
    }
  }
  let best: { record: SidewalkWayRecord; distance: number; lateralOffset: number } | undefined;
  for (const candidate of candidates) {
    const record = index.records[candidate]!;
    const nearest = nearestOnPolyline(record.polyline, center);
    const vx = nearest.point[0] - center[0];
    const vz = nearest.point[1] - center[1];
    const lateralOffset = vx * sideNormal[0] + vz * sideNormal[1];
    const along = Math.abs(vx * -sideNormal[1] + vz * sideNormal[0]);
    if (nearest.distance <= maxDistanceMeters && lateralOffset > 0.4 && along < maxDistanceMeters) {
      if (!best || nearest.distance < best.distance) best = { record, distance: nearest.distance, lateralOffset };
    }
  }
  return best;
}

function classifySidePresence(tags: Record<string, string>, side: "left" | "right", polygonFound: boolean, wayRef: string): { presence: SidewalkSideEvidence["presence"]; provenance: EvidenceProvenance } {
  if (polygonFound) {
    return {
      presence: "separate",
      provenance: provenance("measured", "high", "charlottesville-sidewalk-polygon-transect", [cityRef("sidewalk-areas", "intersecting-polygon"), wayRef]),
    };
  }
  const raw = crossingSidewalkTag(tags, side)?.trim().toLowerCase();
  if (raw === "both" || raw === side || raw === "yes") {
    return { presence: "present", provenance: provenance("measured", "medium", "osm-sidewalk-tag", [wayRef]) };
  }
  if (raw === "separate") {
    return { presence: "separate", provenance: provenance("measured", "medium", "osm-sidewalk-separate-tag", [wayRef]) };
  }
  if (raw === "no" || raw === "none") {
    return { presence: "none", provenance: provenance("measured", "medium", "osm-sidewalk-absence-tag", [wayRef]) };
  }
  const both = tags["sidewalk:both"]?.trim().toLowerCase();
  if (both === "separate" || both === "yes") {
    return { presence: both === "separate" ? "separate" : "present", provenance: provenance("measured", "medium", "osm-sidewalk-both-tag", [wayRef]) };
  }
  return { presence: "unknown", provenance: provenance("derived", "low", "no-positive-sidewalk-source", [wayRef]) };
}

function sidewalkFallbackWidth(presence: SidewalkSideEvidence["presence"], wayRef: string): { width: number; provenance: EvidenceProvenance } | undefined {
  if (presence !== "present" && presence !== "separate") return undefined;
  return {
    width: 2,
    provenance: provenance("derived", "low", "osm-pedestrian-default-width", [wayRef], [
      "A 2.0 m pedestrian-way fallback is used only when presence is source-backed but no polygon or explicit width measurement is available.",
    ]),
  };
}

function firstUsableSidewalkBand(transect: TransectMeasurement): { start: number; end: number } | undefined {
  for (const interval of transect.intervals) {
    const width = interval.endMeters - interval.startMeters;
    if (interval.startMeters >= 0.2 && interval.startMeters <= 18 && width >= 0.4 && width <= 8) {
      return { start: interval.startMeters, end: interval.endMeters };
    }
  }
  return undefined;
}

function measuredCarriagewayFromPolygons(roadSet: PolygonSet, center: Vec2, tangent: Vec2): { width: number; leftDistance: number; rightDistance: number; truncated: boolean } | undefined {
  const left: Vec2 = [tangent[1], -tangent[0]];
  const right: Vec2 = [-tangent[1], tangent[0]];
  const leftTransect = measurePolygonTransect(roadSet, center, left, 30);
  const rightTransect = measurePolygonTransect(roadSet, center, right, 30);
  if (!leftTransect.startInside || !rightTransect.startInside) return undefined;
  const leftFirst = leftTransect.intervals.find((interval) => interval.startMeters <= 0.02);
  const rightFirst = rightTransect.intervals.find((interval) => interval.startMeters <= 0.02);
  if (!leftFirst || !rightFirst) return undefined;
  if (leftFirst.endMeters >= 29.99 || rightFirst.endMeters >= 29.99) return undefined;
  const leftDistance = leftFirst.endMeters;
  const rightDistance = rightFirst.endMeters;
  const width = leftDistance + rightDistance;
  if (width < 2 || width > 35 || leftDistance < 0.5 || rightDistance < 0.5) return undefined;
  return { width, leftDistance, rightDistance, truncated: leftTransect.truncated || rightTransect.truncated };
}

function crossingObservationSortKey(observation: CarriagewayObservation): string {
  return observation.observationKey;
}

export function evaluateHeldOutCheckpoints(
  kind: CheckpointEvaluation["kind"],
  candidates: Array<{ checkpointKey: string; predictedMeters: number; observedMeters: number; sourceRefs: string[] }>,
  targetMaeMeters: number,
  minimumHeldOut = 5,
): CheckpointEvaluation {
  const eligible = candidates
    .filter((candidate) => Number.isFinite(candidate.predictedMeters) && Number.isFinite(candidate.observedMeters))
    .sort((a, b) => a.checkpointKey.localeCompare(b.checkpointKey));
  const heldOut = eligible.filter((_, index) => index % 5 === 0);
  const checkpoints = heldOut.map((candidate) => ({
    ...candidate,
    absoluteErrorMeters: Math.abs(candidate.predictedMeters - candidate.observedMeters),
  }));
  const errors = checkpoints.map((checkpoint) => checkpoint.absoluteErrorMeters).sort((a, b) => a - b);
  const mae = errors.length ? errors.reduce((sum, value) => sum + value, 0) / errors.length : undefined;
  return {
    kind,
    targetMaeMeters,
    candidateCount: eligible.length,
    heldOutCount: checkpoints.length,
    status: checkpoints.length < minimumHeldOut || mae === undefined ? "insufficient-evidence" : mae <= targetMaeMeters ? "pass" : "fail",
    ...(mae !== undefined ? { maeMeters: roundMeters(mae, 4) } : {}),
    ...(errors.length ? { medianAbsoluteErrorMeters: roundMeters(median(errors), 4), p90AbsoluteErrorMeters: roundMeters(errors[Math.min(errors.length - 1, Math.floor(errors.length * 0.9))]!, 4) } : {}),
    holdoutRule: "deterministic every fifth checkpoint after lexicographic stable-key sort; held-out observations are not used to fit or override the predicted evidence value",
    checkpoints: checkpoints.map((checkpoint) => ({ ...checkpoint, absoluteErrorMeters: roundMeters(checkpoint.absoluteErrorMeters, 4) })),
  };
}

interface CircleFit {
  center: Vec2;
  radius: number;
  rms: number;
}

function solve3(matrix: number[][], vector: number[]): number[] | undefined {
  const a = matrix.map((row, index) => [...row, vector[index]!]);
  for (let col = 0; col < 3; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < 3; row += 1) if (Math.abs(a[row]![col]!) > Math.abs(a[pivot]![col]!)) pivot = row;
    if (Math.abs(a[pivot]![col]!) < 1e-12) return undefined;
    [a[col], a[pivot]] = [a[pivot]!, a[col]!];
    const divisor = a[col]![col]!;
    for (let k = col; k < 4; k += 1) a[col]![k] = a[col]![k]! / divisor;
    for (let row = 0; row < 3; row += 1) {
      if (row === col) continue;
      const factor = a[row]![col]!;
      for (let k = col; k < 4; k += 1) a[row]![k] = a[row]![k]! - factor * a[col]![k]!;
    }
  }
  return [a[0]![3]!, a[1]![3]!, a[2]![3]!];
}

function fitCircle(points: readonly Vec2[]): CircleFit | undefined {
  if (points.length < 3) return undefined;
  let sx = 0;
  let sz = 0;
  for (const point of points) {
    sx += point[0];
    sz += point[1];
  }
  const cx = sx / points.length;
  const cz = sz / points.length;
  let sxx = 0;
  let sxz = 0;
  let szz = 0;
  let sxz2 = 0;
  let szz2 = 0;
  let sx2z2 = 0;
  for (const [x0, z0] of points) {
    const x = x0 - cx;
    const z = z0 - cz;
    const r2 = x * x + z * z;
    sxx += x * x;
    sxz += x * z;
    szz += z * z;
    sxz2 += x * r2;
    szz2 += z * r2;
    sx2z2 += r2;
  }
  const solved = solve3(
    [
      [sxx, sxz, sx],
      [sxz, szz, sz],
      [sx, sz, points.length],
    ],
    [sxz2, szz2, sx2z2],
  );
  if (!solved) return undefined;
  const d = solved[0]!;
  const e = solved[1]!;
  const f = solved[2]!;
  const center: Vec2 = [-d / 2, -e / 2];
  const radiusSquared = center[0] * center[0] + center[1] * center[1] - f;
  if (!(radiusSquared > 0)) return undefined;
  const radius = Math.sqrt(radiusSquared);
  let sumSquared = 0;
  for (const point of points) {
    const residual = Math.hypot(point[0] - center[0], point[1] - center[1]) - radius;
    sumSquared += residual * residual;
  }
  return { center, radius, rms: Math.sqrt(sumSquared / points.length) };
}

function polylineLength(points: readonly Vec2[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i += 1) length += Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]);
  return length;
}

function turningAngle(points: readonly Vec2[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 1; i < points.length - 1; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const c = points[i + 1]!;
    const a1 = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const a2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
    let delta = a2 - a1;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    sum += delta;
  }
  return sum;
}

function collectCornerCandidates(roadSet: PolygonSet, center: Vec2, intersectionKey: string): IntersectionCornerEvidence["corners"] {
  const radiusLimit = 28;
  const candidates: IntersectionCornerEvidence["corners"] = [];
  let sequenceNumber = 0;
  for (const feature of roadSet.features) {
    for (const ring of feature.rings) {
      let current: Vec2[] = [];
      const flush = () => {
        sequenceNumber += 1;
        const sequence = current;
        current = [];
        if (sequence.length < 5) return;
        const arcLength = polylineLength(sequence);
        const turn = Math.abs(turningAngle(sequence));
        if (arcLength < 2.5 || arcLength > 45 || turn < Math.PI / 5 || turn > Math.PI * 0.9) return;
        const fit = fitCircle(sequence);
        if (!fit || fit.radius < 0.5 || fit.radius > 20 || fit.rms > 0.35) return;
        const cx = sequence.reduce((sum, point) => sum + point[0], 0) / sequence.length;
        const cz = sequence.reduce((sum, point) => sum + point[1], 0) / sequence.length;
        if (candidates.some((corner) => Math.hypot(corner.center[0] - cx, corner.center[1] - cz) < 1.5)) return;
        candidates.push({
          cornerKey: `${intersectionKey}/c${sequenceNumber}`,
          center: roundPoint([cx, cz]),
          radiusMeters: roundMeters(fit.radius),
          arcLengthMeters: roundMeters(arcLength),
          radialRmsErrorMeters: roundMeters(fit.rms),
          sourceObjectIds: [feature.objectId],
          provenance: provenance("measured", fit.rms <= 0.15 ? "high" : "medium", "charlottesville-road-boundary-circle-fit", [cityRef("road-areas", feature.objectId)], [
            "Boundary sequences are accepted only when contiguous arc length, total turning angle, radius range, and radial RMS gates all pass; otherwise the intersection is marked insufficient rather than inventing a radius.",
          ]),
        });
      };
      for (const point of ring.points) {
        if (Math.hypot(point[0] - center[0], point[1] - center[1]) <= radiusLimit) {
          current.push(point);
        } else {
          flush();
        }
      }
      flush();
    }
  }
  return candidates.slice(0, 12);
}

export interface BuildCirculationEvidenceOptions {
  generatedAt: string;
  inputHashes: Record<string, string>;
  osmTimestamp?: string;
}

export function buildCirculationEvidencePack(inputs: CirculationInputs, options: BuildCirculationEvidenceOptions): CirculationEvidencePack {
  const bounds = centralProjectedBounds();
  const roadSet = createPolygonSet(inputs.roadAreas);
  const sidewalkSet = createPolygonSet(inputs.sidewalkAreas);
  const walkwaySet = createPolygonSet(inputs.walkwayAreas);
  const nodes = new Map<number, OsmElement>();
  for (const element of inputs.osm.elements) if (element.type === "node") nodes.set(element.id, element);

  const roadRecords: RoadRecord[] = [];
  const crossingWays: OsmElement[] = [];
  const pedestrianWays: OsmElement[] = [];
  for (const element of inputs.osm.elements) {
    if (element.type !== "way" || !element.tags?.["highway"] || !element.geometry) continue;
    const highway = element.tags["highway"]!;
    const points = element.geometry.map((point) => projectGeo(point.lat, point.lon, ORIGIN));
    const polyline = createPolyline(points);
    if (!polyline) continue;
    if (ROADWAY_HIGHWAY.test(highway)) {
      if (!points.some((point) => pointInBounds(point, bounds))) continue;
      const name = element.tags["name"];
      roadRecords.push({
        osmWayKey: wayKey(element.id),
        osmWayId: element.id,
        ...(name ? { name } : {}),
        highway,
        tags: element.tags,
        polyline,
        nodeIds: element.nodes ?? [],
        priority: PRIORITY_ROAD_NAMES.includes(name as never),
      });
    } else if (highway === "crossing" || element.tags["footway"] === "crossing") {
      if (points.some((point) => pointInBounds(point, bounds))) crossingWays.push(element);
    } else if (PEDESTRIAN_HIGHWAY.has(highway)) {
      if (points.some((point) => pointInBounds(point, bounds))) pedestrianWays.push(element);
    }
  }

  const separateSidewalkIndex = createSidewalkWayIndex(pedestrianWays);
  const intersectionNodePositions = new Map<number, Vec2>();
  const nodeUse = new Map<number, Set<string>>();
  for (const road of roadRecords) {
    for (const [nodeIndex, id] of road.nodeIds.entries()) {
      let uses = nodeUse.get(id);
      if (!uses) {
        uses = new Set();
        nodeUse.set(id, uses);
      }
      uses.add(road.osmWayKey);
      const point = road.polyline.points[nodeIndex];
      if (point && !intersectionNodePositions.has(id)) intersectionNodePositions.set(id, point);
    }
  }

  const crossingEvidence: CrossingEvidence[] = [];
  const carriagewayObservations: CarriagewayObservation[] = [];
  for (const crossing of crossingWays) {
    const points = crossing.geometry!.map((point) => projectGeo(point.lat, point.lon, ORIGIN));
    const polyline = createPolyline(points);
    if (!polyline) continue;
    const nodeIds = crossing.nodes ?? [];
    const kerbEntries: Array<{ id: number; chainage: number }> = [];
    nodeIds.forEach((id, index) => {
      const node = nodes.get(id);
      if (node?.tags?.["barrier"] === "kerb" || node?.tags?.["kerb"]) kerbEntries.push({ id, chainage: polyline.chainages[index] ?? 0 });
    });
    const segments = [];
    for (let i = 1; i < points.length; i += 1) {
      const start = polyline.chainages[i - 1]!;
      const end = polyline.chainages[i]!;
      const midpoint = interpolatePolyline(polyline, (start + end) / 2);
      segments.push({
        segmentKey: `${wayKey(crossing.id)}/s${String(i - 1).padStart(2, "0")}`,
        ...(nodeIds[i - 1] ? { startNodeKey: nodeKey(nodeIds[i - 1]!) } : {}),
        ...(nodeIds[i] ? { endNodeKey: nodeKey(nodeIds[i]!) } : {}),
        startChainageMeters: roundMeters(start),
        endChainageMeters: roundMeters(end),
        lengthMeters: roundMeters(end - start),
        midpoint: roundPoint(midpoint),
        insideAuthoritativeRoadArea: pointInPolygonSet(roadSet, midpoint),
      });
    }
    const mid = interpolatePolyline(polyline, polyline.length / 2);
    const evidence: CrossingEvidence = {
      crossingWayKey: wayKey(crossing.id),
      osmWayId: crossing.id,
      endpointNodeKeys: [nodeKey(nodeIds[0]!), nodeKey(nodeIds[nodeIds.length - 1]!)],
      endpointPositions: [roundPoint(points[0]!), roundPoint(points[points.length - 1]!)],
      lengthMeters: roundMeters(polyline.length),
      ...(crossing.tags?.["crossing"] ? { crossingMarking: crossing.tags["crossing"] } : {}),
      ...(crossing.tags?.["surface"] ? { surface: crossing.tags["surface"] } : {}),
      ...(crossing.tags?.["tactile_paving"] ? { tactilePaving: crossing.tags["tactile_paving"] } : {}),
      segments,
      kerbNodeKeys: kerbEntries.map((entry) => nodeKey(entry.id)),
      adaCrosswalkObjectIds: nearestObjectIds(inputs.adaCrosswalks.features, mid, 10),
      adaCurbRampObjectIds: nearestObjectIds(inputs.adaCurbRamps.features, mid, 12),
    };

    if (kerbEntries.length < 2) {
      evidence.rejection = { reason: "insufficient-kerb-pair", detail: "fewer than two OSM kerb nodes are joined to this crossing way" };
    } else {
      kerbEntries.sort((a, b) => a.chainage - b.chainage);
      const first = kerbEntries[0]!;
      const last = kerbEntries[kerbEntries.length - 1]!;
      const span = last.chainage - first.chainage;
      const spanMid = (first.chainage + last.chainage) / 2;
      const spanPoint = interpolatePolyline(polyline, spanMid);
      let best: { road: RoadRecord; nearest: ReturnType<typeof nearestOnPolyline>; sin: number; score: number } | undefined;
      for (const road of roadRecords) {
        const nearest = nearestOnPolyline(road.polyline, spanPoint);
        if (nearest.distance > 5) continue;
        const crossingTangent = tangentAt(polyline, spanMid);
        const roadTangent = tangentAt(road.polyline, nearest.chainage);
        const dot = Math.abs(crossingTangent[0] * roadTangent[0] + crossingTangent[1] * roadTangent[1]);
        const sin = Math.sqrt(Math.max(0, 1 - dot * dot));
        const sharedBonus = crossing.nodes?.some((id) => road.nodeIds.includes(id)) ? -0.75 : 0;
        const score = nearest.distance + (1 - sin) * 3 + sharedBonus;
        if (!best || score < best.score) best = { road, nearest, sin, score };
      }
      if (!best) {
        evidence.rejection = { reason: "no-central-road-join", detail: "crossing kerb span midpoint is not within 5 m of a central OSM roadway" };
      } else if (span < 2 || span > 30) {
        evidence.rejection = { reason: "implausible-kerb-span", detail: `kerb span ${span.toFixed(3)} m is outside the 2-30 m evidence gate` };
      } else if (best.sin < 0.5) {
        evidence.rejection = { reason: "grazing-crossing-angle", detail: `crossing/road sine angle ${best.sin.toFixed(3)} is below the 0.5 evidence gate` };
      } else {
        const width = span * best.sin;
        const observation: CarriagewayObservation = {
          observationKey: `${wayKey(crossing.id)}->${best.road.osmWayKey}@${chainageKey(best.nearest.chainage)}`,
          crossingWayKey: wayKey(crossing.id),
          roadWayKey: best.road.osmWayKey,
          ...(best.road.name ? { roadName: best.road.name } : {}),
          roadChainageMeters: roundMeters(best.nearest.chainage),
          widthMeters: roundMeters(width),
          kerbSpanMeters: roundMeters(span),
          crossingRoadSinAngle: roundMeters(best.sin, 4),
          kerbNodeKeys: [first, last].map((entry) => nodeKey(entry.id)),
          provenance: provenance("derived", "high", "osm-crossing-kerb-span-angle-corrected", [osmWayRef(crossing.id), ...[first, last].map((entry) => osmNodeRef(entry.id))]),
        };
        evidence.carriagewayObservation = observation;
        carriagewayObservations.push(observation);
      }
    }
    crossingEvidence.push(evidence);
  }

  const observationsByRoad = new Map<string, CarriagewayObservation[]>();
  const observationsByName = new Map<string, CarriagewayObservation[]>();
  for (const observation of carriagewayObservations) {
    const roadList = observationsByRoad.get(observation.roadWayKey) ?? [];
    roadList.push(observation);
    observationsByRoad.set(observation.roadWayKey, roadList);
    if (observation.roadName) {
      const nameList = observationsByName.get(observation.roadName) ?? [];
      nameList.push(observation);
      observationsByName.set(observation.roadName, nameList);
    }
  }

  const roads: RoadEvidence[] = [];
  for (const road of roadRecords) {
    const intersectionChainages: number[] = [];
    for (const [index, id] of road.nodeIds.entries()) {
      if ((nodeUse.get(id)?.size ?? 0) > 1) intersectionChainages.push(road.polyline.chainages[index]!);
    }
    const chainages = buildSampleChainages(road.polyline, intersectionChainages);
    const intervals = intervalLengths(chainages, road.polyline.length);
    const samples: CarriagewaySample[] = [];
    let measuredLength = 0;
    let derivedLength = 0;
    let authoredLength = 0;
    let unsupportedLength = 0;
    let maxSpacing = 0;
    let maxIntersectionSpacing = 0;
    for (const [sampleIndex, chainage] of chainages.entries()) {
      const center = interpolatePolyline(road.polyline, chainage);
      const tangent = tangentAt(road.polyline, chainage);
      const leftNormal: Vec2 = [tangent[1], -tangent[0]];
      const rightNormal: Vec2 = [-tangent[1], tangent[0]];
      const intervalLength = intervals[sampleIndex]!;
      const intersectionContext = intersectionChainages.some((value) => Math.abs(value - chainage) <= CIRCULATION_SAMPLE_SPACING.intersectionInfluenceMeters);
      if (sampleIndex > 0) {
        const spacing = chainage - chainages[sampleIndex - 1]!;
        maxSpacing = Math.max(maxSpacing, spacing);
        if (intersectionContext) maxIntersectionSpacing = Math.max(maxIntersectionSpacing, spacing);
      }

      const measured = measuredCarriagewayFromPolygons(roadSet, center, tangent);
      const explicit = explicitRoadWidth(road.tags);
      const fallback = fallbackRoadWidth(road.tags);
      const sameWay = (observationsByRoad.get(road.osmWayKey) ?? []).filter((observation) => observation.widthMeters > 0);
      let width: number | undefined;
      let widthProvenance: EvidenceProvenance;
      let widthStatus: CarriagewaySample["widthStatus"];
      if (measured) {
        width = measured.width;
        widthProvenance = provenance("measured", measured.truncated ? "medium" : "high", "charlottesville-road-area-perpendicular-transect", [cityRef("road-areas", "polygon-network"), osmWayRef(road.osmWayId)]);
        widthStatus = "authoritative-polygon";
      } else if (explicit !== undefined) {
        width = explicit;
        widthProvenance = provenance("measured", "medium", "osm-width-tag", [osmWayRef(road.osmWayId)]);
        widthStatus = "osm-width-tag";
      } else if (sameWay.length > 0) {
        let numerator = 0;
        let denominator = 0;
        for (const observation of sameWay) {
          const weight = 1 / Math.max(2, Math.abs(observation.roadChainageMeters - chainage));
          numerator += observation.widthMeters * weight;
          denominator += weight;
        }
        width = numerator / denominator;
        widthProvenance = provenance("derived", "medium", "inverse-distance-crossing-kerb-width-interpolation", sameWay.map((observation) => osmWayRef(Number(observation.crossingWayKey.slice(1)))));
        widthStatus = "crossing-observation";
      } else if (road.name && observationsByName.has(road.name)) {
        const corridor = observationsByName.get(road.name)!;
        width = median(corridor.map((observation) => observation.widthMeters));
        widthProvenance = provenance("derived", "low", "same-corridor-crossing-kerb-width-median", corridor.map((observation) => osmWayRef(Number(observation.crossingWayKey.slice(1)))));
        widthStatus = "crossing-observation";
      } else {
        width = fallback.width;
        widthProvenance = provenance("derived", "low", fallback.method, [osmWayRef(road.osmWayId)], fallback.assumptions);
        widthStatus = fallback.method === "osm-width-tag" ? "osm-width-tag" : "derived-fallback";
      }

      if (widthProvenance.confidence === "measured") measuredLength += intervalLength;
      else if (widthProvenance.confidence === "derived") derivedLength += intervalLength;
      else if (widthProvenance.confidence === "authored") authoredLength += intervalLength;
      if (width === undefined) unsupportedLength += intervalLength;

      const halfWidth = width !== undefined ? width / 2 : undefined;
      const leftEdge = measured && halfWidth !== undefined ? roundPoint([center[0] + leftNormal[0] * measured.leftDistance, center[1] + leftNormal[1] * measured.leftDistance]) : halfWidth !== undefined ? roundPoint([center[0] + leftNormal[0] * halfWidth, center[1] + leftNormal[1] * halfWidth]) : undefined;
      const rightEdge = measured && halfWidth !== undefined ? roundPoint([center[0] + rightNormal[0] * measured.rightDistance, center[1] + rightNormal[1] * measured.rightDistance]) : halfWidth !== undefined ? roundPoint([center[0] + rightNormal[0] * halfWidth, center[1] + rightNormal[1] * halfWidth]) : undefined;

      const sidewalk = {} as CarriagewaySample["sidewalk"];
      for (const side of ["left", "right"] as const) {
        const normal = side === "left" ? leftNormal : rightNormal;
        const transect = measurePolygonTransect(sidewalkSet, center, normal, 18);
        const band = firstUsableSidewalkBand(transect);
        let presenceInfo = classifySidePresence(road.tags, side, band !== undefined, osmWayRef(road.osmWayId));
        const separateSidewalk = band ? undefined : findSeparateSidewalk(separateSidewalkIndex, center, normal);
        if (!band && separateSidewalk && presenceInfo.presence === "unknown") {
          presenceInfo = {
            presence: "separate",
            provenance: provenance("measured", "medium", "osm-separate-sidewalk-way-association", [osmWayRef(separateSidewalk.record.osmWayId), osmWayRef(road.osmWayId)]),
          };
        }
        let sideWidth: number | undefined;
        let sideWidthProvenance: EvidenceProvenance | undefined;
        let centerlineOffset: number | undefined;
        let edgeOffset: number | undefined;
        if (band) {
          sideWidth = band.end - band.start;
          centerlineOffset = band.start;
          edgeOffset = halfWidth !== undefined ? band.start - halfWidth : undefined;
          sideWidthProvenance = provenance("measured", "high", "charlottesville-sidewalk-polygon-transect", [cityRef("sidewalk-areas", "intersecting-polygon"), osmWayRef(road.osmWayId)]);
        } else {
          if (separateSidewalk) {
            centerlineOffset = separateSidewalk.lateralOffset;
            edgeOffset = halfWidth !== undefined ? separateSidewalk.lateralOffset - halfWidth : undefined;
            const explicitSeparateWidth = parseWidthTag(separateSidewalk.record.tags["width"]);
            if (explicitSeparateWidth !== undefined) {
              sideWidth = explicitSeparateWidth;
              sideWidthProvenance = provenance("measured", "medium", "osm-separate-sidewalk-width-tag", [osmWayRef(separateSidewalk.record.osmWayId)]);
            }
          }
          if (sideWidth === undefined) {
            const fallbackSide = sidewalkFallbackWidth(presenceInfo.presence, osmWayRef(road.osmWayId));
            if (fallbackSide) {
              sideWidth = fallbackSide.width;
              sideWidthProvenance = fallbackSide.provenance;
            }
          }
        }
        sidewalk[side] = {
          side,
          presence: presenceInfo.presence,
          presenceProvenance: presenceInfo.provenance,
          ...(sideWidth !== undefined ? { widthMeters: roundMeters(sideWidth) } : {}),
          ...(sideWidthProvenance ? { widthProvenance: sideWidthProvenance } : {}),
          ...(centerlineOffset !== undefined ? { centerlineOffsetMeters: roundMeters(centerlineOffset) } : {}),
          ...(edgeOffset !== undefined ? { carriagewayEdgeOffsetMeters: roundMeters(edgeOffset) } : {}),
          ...(band ? { authoritativeObjectIds: ["polygon-network"] } : {}),
        };
      }

      samples.push({
        sampleKey: `${road.osmWayKey}/c${chainageKey(chainage)}`,
        osmWayKey: road.osmWayKey,
        chainageMeters: roundMeters(chainage),
        intervalLengthMeters: roundMeters(intervalLength),
        center: roundPoint(center),
        tangent: [roundMeters(tangent[0], 5), roundMeters(tangent[1], 5)],
        ...(leftEdge ? { leftEdge } : {}),
        ...(rightEdge ? { rightEdge } : {}),
        ...(width !== undefined ? { widthMeters: roundMeters(width) } : {}),
        widthProvenance,
        widthStatus,
        nearestInputNodeKeys: nearestNodeKeysAt(road.polyline, road.nodeIds, chainage),
        intersectionContext,
        sidewalk,
      });
    }

    roads.push({
      osmWayKey: road.osmWayKey,
      osmWayId: road.osmWayId,
      ...(road.name ? { name: road.name } : {}),
      highway: road.highway,
      lengthMeters: roundMeters(road.polyline.length),
      priorityCorridor: road.priority,
      priorityNames: road.priority && road.name ? [road.name] : [],
      centerlineProvenance: provenance("measured", "medium", "osm-way-node-geometry", [osmWayRef(road.osmWayId)]),
      widthEvidenceSummary: {
        measuredLengthMeters: roundMeters(measuredLength),
        derivedLengthMeters: roundMeters(derivedLength),
        authoredLengthMeters: roundMeters(authoredLength),
        unsupportedLengthMeters: roundMeters(unsupportedLength),
        maxSampleSpacingMeters: roundMeters(maxSpacing),
        maxIntersectionSampleSpacingMeters: roundMeters(maxIntersectionSpacing),
      },
      samples,
    });
  }

  const kerbNodes: KerbNodeEvidence[] = [];
  const crossingByNode = new Map<number, string[]>();
  for (const crossing of crossingEvidence) {
    for (const key of crossing.kerbNodeKeys) {
      const id = Number(key.slice(1));
      crossingByNode.set(id, [...(crossingByNode.get(id) ?? []), crossing.crossingWayKey]);
    }
  }
  for (const element of inputs.osm.elements) {
    if (element.type !== "node" || (element.tags?.["barrier"] !== "kerb" && !element.tags?.["kerb"])) continue;
    const position = element.lat !== undefined && element.lon !== undefined ? projectGeo(element.lat, element.lon, ORIGIN) : undefined;
    const refs = [osmNodeRef(element.id)];
    if (!position) {
      kerbNodes.push({
        osmNodeKey: nodeKey(element.id),
        osmNodeId: element.id,
        disposition: "rejected",
        rejectionReason: "missing-node-coordinates",
        curbRampObservation: "not-assessed",
        crossingWayKeys: [],
        authoritativeCurbRampObjectIds: [],
        provenance: provenance("measured", "low", "osm-kerb-node-import", refs),
      });
      continue;
    }
    if (!pointInBounds(position, bounds)) {
      kerbNodes.push({
        osmNodeKey: nodeKey(element.id),
        osmNodeId: element.id,
        position: roundPoint(position),
        disposition: "rejected",
        rejectionReason: "outside-central-study-area",
        curbRampObservation: "not-assessed",
        crossingWayKeys: [],
        authoritativeCurbRampObjectIds: [],
        provenance: provenance("measured", "low", "osm-kerb-node-import", refs),
      });
      continue;
    }
    const crossingKeys = crossingByNode.get(element.id) ?? [];
    let classification: NonNullable<KerbNodeEvidence["classification"]> = "midblock-or-intersection";
    if (crossingKeys.length > 0) classification = "on-crossing";
    else {
      const nearCrossing = crossingEvidence.some((crossing) => crossing.segments.some((segment) => Math.hypot(segment.midpoint[0] - position[0], segment.midpoint[1] - position[1]) <= 4));
      if (nearCrossing) classification = "near-crossing";
    }
    const kerbType = element.tags?.["kerb"];
    const curbRampObservation = kerbType === "lowered" || kerbType === "flush" ? "supported" : kerbType === "raised" ? "not-indicated" : "unknown";
    const rampIds = nearestObjectIds(inputs.adaCurbRamps.features, position, 3);
    kerbNodes.push({
      osmNodeKey: nodeKey(element.id),
      osmNodeId: element.id,
      position: roundPoint(position),
      disposition: "classified",
      classification,
      ...(kerbType ? { kerbType } : {}),
      ...(element.tags?.["tactile_paving"] ? { tactilePaving: element.tags["tactile_paving"] } : {}),
      curbRampObservation,
      crossingWayKeys: crossingKeys,
      authoritativeCurbRampObjectIds: rampIds,
      ...(distanceToPolygonBoundary(roadSet, position, 10) !== undefined ? { boundaryDistanceMeters: roundMeters(distanceToPolygonBoundary(roadSet, position, 10)!) } : {}),
      provenance: provenance("measured", "medium", "osm-kerb-node-import-classification", refs),
    });
  }

  const pedestrianCorridors: PedestrianCorridorEvidence[] = [];
  for (const way of pedestrianWays) {
    const footway = way.tags?.["footway"];
    if (footway === "sidewalk" || footway === "crossing") continue;
    const points = way.geometry!.map((point) => projectGeo(point.lat, point.lon, ORIGIN));
    const polyline = createPolyline(points);
    if (!polyline) continue;
    const centroid = interpolatePolyline(polyline, polyline.length / 2);
    const centralLawnOrColonnade = centroid[0] >= -280 && centroid[0] <= 200 && centroid[1] >= -390 && centroid[1] <= 260;
    const name = way.tags?.["name"];
    if (!centralLawnOrColonnade && !/lawn|colonnade|range|rotunda/i.test(name ?? "")) continue;
    const chainages: number[] = [];
    for (let s = 0; s < polyline.length; s += 15) chainages.push(s);
    chainages.push(polyline.length);
    const samples = [...new Set(chainages)].sort((a, b) => a - b).map((chainage) => {
      const center = interpolatePolyline(polyline, chainage);
      const tangent = tangentAt(polyline, chainage);
      const left: Vec2 = [tangent[1], -tangent[0]];
      const right: Vec2 = [-tangent[1], tangent[0]];
      const measureWidth = (set: PolygonSet) => {
        const l = measurePolygonTransect(set, center, left, 12);
        const r = measurePolygonTransect(set, center, right, 12);
        if (!l.startInside || !r.startInside) return undefined;
        const li = l.intervals.find((interval) => interval.startMeters <= 0.02);
        const ri = r.intervals.find((interval) => interval.startMeters <= 0.02);
        if (!li || !ri || li.endMeters >= 11.99 || ri.endMeters >= 11.99) return undefined;
        const width = li.endMeters + ri.endMeters;
        return width >= 0.4 && width <= 15 ? width : undefined;
      };
      const walkwayWidth = measureWidth(walkwaySet);
      const sidewalkWidth = walkwayWidth === undefined ? measureWidth(sidewalkSet) : undefined;
      const explicit = parseWidthTag(way.tags?.["width"]);
      let width: number | undefined;
      let prov: EvidenceProvenance;
      let status: PedestrianCorridorEvidence["samples"][number]["status"];
      if (walkwayWidth !== undefined) {
        width = walkwayWidth;
        prov = provenance("measured", "high", "charlottesville-walkway-polygon-transect", [cityRef("walkway-areas", "polygon-network"), osmWayRef(way.id)]);
        status = "walkway-polygon";
      } else if (sidewalkWidth !== undefined) {
        width = sidewalkWidth;
        prov = provenance("measured", "high", "charlottesville-sidewalk-polygon-transect", [cityRef("sidewalk-areas", "polygon-network"), osmWayRef(way.id)]);
        status = "sidewalk-polygon";
      } else if (explicit !== undefined) {
        width = explicit;
        prov = provenance("measured", "medium", "osm-width-tag", [osmWayRef(way.id)]);
        status = "osm-width-tag";
      } else {
        width = way.tags?.["highway"] === "pedestrian" ? 5 : way.tags?.["highway"] === "cycleway" ? 3 : way.tags?.["highway"] === "steps" ? 2.5 : 2;
        prov = provenance("derived", "low", "osm-pedestrian-class-default-width", [osmWayRef(way.id)], ["Pedestrian fallback widths mirror the existing world-builder normalization and are not measurements."]);
        status = "derived-fallback";
      }
      return {
        sampleKey: `${wayKey(way.id)}/c${chainageKey(chainage)}`,
        chainageMeters: roundMeters(chainage),
        center: roundPoint(center),
        widthMeters: roundMeters(width),
        widthProvenance: prov,
        status,
      };
    });
    pedestrianCorridors.push({
      osmWayKey: wayKey(way.id),
      osmWayId: way.id,
      ...(name ? { name } : {}),
      highway: way.tags?.["highway"] ?? "path",
      ...(footway ? { footway } : {}),
      lengthMeters: roundMeters(polyline.length),
      centralLawnOrColonnade,
      samples,
    });
  }

  const intersectionCorners: IntersectionCornerEvidence[] = [];
  for (const [nodeId, uses] of nodeUse) {
    if (uses.size < 2) continue;
    const position = intersectionNodePositions.get(nodeId);
    if (!position || !pointInBounds(position, bounds)) continue;
    const key = `i${nodeId}`;
    const corners = collectCornerCandidates(roadSet, position, key);
    intersectionCorners.push({
      intersectionKey: key,
      osmNodeKey: nodeKey(nodeId),
      position: roundPoint(position),
      roadWayKeys: [...uses].sort(),
      supportStatus: corners.length > 0 ? "measured" : "insufficient-evidence",
      ...(corners.length === 0 ? { rejectionReason: "no contiguous authoritative road-boundary arc passed the curvature, radius, and RMS gates" } : {}),
      corners,
    });
  }

  const roadByKey = new Map(roads.map((road) => [road.osmWayKey, road]));
  const carriagewayCandidates = carriagewayObservations.flatMap((observation) => {
    const road = roadByKey.get(observation.roadWayKey);
    if (!road) return [];
    let best = road.samples[0];
    for (const sample of road.samples) {
      if (!best || Math.abs(sample.chainageMeters - observation.roadChainageMeters) < Math.abs(best.chainageMeters - observation.roadChainageMeters)) best = sample;
    }
    if (!best?.widthMeters || best.widthStatus !== "authoritative-polygon") return [];
    return [{
      checkpointKey: observation.observationKey,
      predictedMeters: best.widthMeters,
      observedMeters: observation.widthMeters,
      sourceRefs: [osmWayRef(Number(observation.crossingWayKey.slice(1))), cityRef("road-areas", "polygon-network")],
    }];
  });
  const curbCandidates = kerbNodes.flatMap((kerb) => {
    if (kerb.disposition !== "classified" || kerb.boundaryDistanceMeters === undefined) return [];
    return [{
      checkpointKey: kerb.osmNodeKey,
      predictedMeters: 0,
      observedMeters: kerb.boundaryDistanceMeters,
      sourceRefs: [osmNodeRef(kerb.osmNodeId), cityRef("road-areas", "polygon-network")],
    }];
  });
  const explicitSidewalkCandidates: Array<{ checkpointKey: string; predictedMeters: number; observedMeters: number; sourceRefs: string[] }> = [];
  for (const way of pedestrianWays) {
    const explicit = parseWidthTag(way.tags?.["width"]);
    if (explicit === undefined) continue;
    const points = way.geometry!.map((point) => projectGeo(point.lat, point.lon, ORIGIN));
    const polyline = createPolyline(points);
    if (!polyline) continue;
    const center = interpolatePolyline(polyline, polyline.length / 2);
    const tangent = tangentAt(polyline, polyline.length / 2);
    const left: Vec2 = [tangent[1], -tangent[0]];
    const right: Vec2 = [-tangent[1], tangent[0]];
    const measureWidth = (set: PolygonSet) => {
      const l = measurePolygonTransect(set, center, left, 12);
      const r = measurePolygonTransect(set, center, right, 12);
      if (!l.startInside || !r.startInside) return undefined;
      const li = l.intervals.find((interval) => interval.startMeters <= 0.02);
      const ri = r.intervals.find((interval) => interval.startMeters <= 0.02);
      if (!li || !ri || li.endMeters >= 11.99 || ri.endMeters >= 11.99) return undefined;
      return li.endMeters + ri.endMeters;
    };
    const predicted = measureWidth(sidewalkSet) ?? measureWidth(walkwaySet);
    if (predicted !== undefined) {
      explicitSidewalkCandidates.push({
        checkpointKey: `${wayKey(way.id)}-explicit-width`,
        predictedMeters: predicted,
        observedMeters: explicit,
        sourceRefs: [osmWayRef(way.id), cityRef("sidewalk-areas", "polygon-network"), cityRef("walkway-areas", "polygon-network")],
      });
    }
  }

  const checkpointEvaluations = [
    evaluateHeldOutCheckpoints("carriageway", carriagewayCandidates, CIRCULATION_TARGET_MAE_METERS.carriageway),
    evaluateHeldOutCheckpoints("sidewalk", explicitSidewalkCandidates, CIRCULATION_TARGET_MAE_METERS.sidewalk),
    evaluateHeldOutCheckpoints("curb", curbCandidates, CIRCULATION_TARGET_MAE_METERS.curb),
  ];

  const limitations = [
    "OSM centerlines and kerb nodes are community-sourced; their positional accuracy is not survey-grade even when individual tags are treated as direct observations.",
    "Charlottesville road-area polygons represent contiguous pavement. At intersections, perpendicular transects can include intersection or side-street pavement and therefore describe pavement extent rather than lane-level carriageway width.",
    "Road-area, sidewalk, walkway, and ADA layers are authoritative City of Charlottesville maintenance data, but coverage and update cadence may differ on University-controlled roads and paths.",
    "Low-confidence derived fallback widths are retained only to make coverage explicit; they must not be treated as dimensional measurements by CIRC-SC.",
    "Corner-radius fits are emitted only where contiguous polygon-boundary arcs pass curvature and radial-RMS gates; many complex intersections remain insufficiently supported.",
    "No curb vertical-profile measurement is present in either source. OSM kerb type and City ADA ramp attributes support ramp/tactile classification, not curb height modeling.",
  ];

  return {
    schemaVersion: CIRCULATION_EVIDENCE_SCHEMA_VERSION,
    packId: CIRCULATION_EVIDENCE_PACK_ID,
    generatedAt: options.generatedAt,
    coordinateSystem: {
      origin: { lat: ROTUNDA_LAT, lon: ROTUNDA_LON },
      axes: "x east meters, z south meters from the Rotunda",
      metersPerDegreeLat: 111_320,
      metersPerDegreeLon: metersPerDegreeLon(ROTUNDA_LAT),
    },
    studyArea: {
      bbox: CENTRAL_CIRCULATION_BBOX,
      projectedBounds: bounds,
      priorityRoadNames: [...PRIORITY_ROAD_NAMES],
      notes: [
        "Central circulation scope is the acquisition bbox west of the Corner through Hospital Drive and the central Grounds; OSM ways are included when any vertex intersects this bbox.",
        "Left and right are relative to the direction of each OSM way, not compass directions.",
      ],
    },
    confidenceVocabulary: {
      measured: "direct source observation or a geometric measurement taken directly from an authoritative polygon/point source; no width is invented",
      derived: "computed from measured source geometry/tags using a documented transformation or interpolation; assumptions are explicit",
      authored: "manual or renderer-convention value with no independent measurement; retained only for transparent low-confidence fallback accounting",
    },
    source: {
      ...(options.osmTimestamp ? { osmTimestamp: options.osmTimestamp } : {}),
      inputHashes: options.inputHashes,
      sourceRefs: [OSM_CIRCULATION_SOURCE_ID, CHARLOTTESVILLE_OPEN_DATA_SOURCE_ID],
      acquisitionNotes: [
        "OSM circulation extract queried with highway ways plus kerb/crossing/tactile nodes and kerb ways using out geom.",
        "City transportation layers queried as GeoJSON in EPSG:4326 from the public OpenData_1_UpdateAll FeatureServer over the same central bbox.",
      ],
    },
    counts: {
      centralRoadWays: roads.length,
      centralRoadSamples: roads.reduce((sum, road) => sum + road.samples.length, 0),
      crossingWays: crossingEvidence.length,
      crossingCarriagewayObservations: carriagewayObservations.length,
      kerbNodes: kerbNodes.length,
      classifiedKerbNodes: kerbNodes.filter((kerb) => kerb.disposition === "classified").length,
      rejectedKerbNodes: kerbNodes.filter((kerb) => kerb.disposition === "rejected").length,
      pedestrianCorridors: pedestrianCorridors.length,
      intersectionNodes: intersectionCorners.length,
      measuredIntersectionCorners: intersectionCorners.reduce((sum, intersection) => sum + intersection.corners.length, 0),
    },
    roads,
    crossings: crossingEvidence,
    kerbNodes,
    pedestrianCorridors,
    intersectionCorners,
    checkpointEvaluations,
    limitations,
  };
}

export interface CirculationCoverageReport {
  centralRoadLengthMeters: number;
  centralRoadMeasuredOrDerivedLengthMeters: number;
  centralRoadMeasuredLengthMeters: number;
  centralRoadWidthCoverageFraction: number;
  centralSidewalkLengthMeters: number;
  centralSidewalkMeasuredOrDerivedLengthMeters: number;
  centralSidewalkCoverageFraction: number;
  kerbNodeAccountedFraction: number;
  spacing: {
    maxRoadSampleSpacingMeters: number;
    maxIntersectionSampleSpacingMeters: number;
    roadTargetMeters: number;
    intersectionTargetMeters: number;
  };
  checkpointStatus: Record<string, CheckpointEvaluation["status"]>;
  acceptance: {
    roadWidthCoverageAtLeast95Percent: boolean;
    sidewalkCoverageAtLeast90Percent: boolean;
    allKerbNodesAccounted: boolean;
    sampleSpacingWithinTargets: boolean;
  };
}

export function computeCirculationCoverage(pack: CirculationEvidencePack): CirculationCoverageReport {
  let roadTotal = 0;
  let roadCovered = 0;
  let roadMeasured = 0;
  let sidewalkTotal = 0;
  let sidewalkCovered = 0;
  let maxRoadSpacing = 0;
  let maxIntersectionSpacing = 0;
  for (const road of pack.roads) {
    roadTotal += road.lengthMeters;
    roadMeasured += road.widthEvidenceSummary.measuredLengthMeters;
    roadCovered += road.widthEvidenceSummary.measuredLengthMeters + road.widthEvidenceSummary.derivedLengthMeters;
    maxRoadSpacing = Math.max(maxRoadSpacing, road.widthEvidenceSummary.maxSampleSpacingMeters);
    maxIntersectionSpacing = Math.max(maxIntersectionSpacing, road.widthEvidenceSummary.maxIntersectionSampleSpacingMeters);
    for (const sample of road.samples) {
      for (const side of [sample.sidewalk.left, sample.sidewalk.right]) {
        if (side.presence !== "present" && side.presence !== "separate") continue;
        sidewalkTotal += sample.intervalLengthMeters;
        if (side.widthProvenance && (side.widthProvenance.confidence === "measured" || side.widthProvenance.confidence === "derived")) {
          sidewalkCovered += sample.intervalLengthMeters;
        }
      }
    }
  }
  const kerbAccounted = pack.kerbNodes.filter((kerb) => kerb.disposition === "classified" || kerb.disposition === "rejected").length;
  const roadFraction = roadTotal > 0 ? roadCovered / roadTotal : 0;
  const sidewalkFraction = sidewalkTotal > 0 ? sidewalkCovered / sidewalkTotal : 0;
  const kerbFraction = pack.kerbNodes.length > 0 ? kerbAccounted / pack.kerbNodes.length : 1;
  return {
    centralRoadLengthMeters: roundMeters(roadTotal),
    centralRoadMeasuredOrDerivedLengthMeters: roundMeters(roadCovered),
    centralRoadMeasuredLengthMeters: roundMeters(roadMeasured),
    centralRoadWidthCoverageFraction: roundMeters(roadFraction, 5),
    centralSidewalkLengthMeters: roundMeters(sidewalkTotal),
    centralSidewalkMeasuredOrDerivedLengthMeters: roundMeters(sidewalkCovered),
    centralSidewalkCoverageFraction: roundMeters(sidewalkFraction, 5),
    kerbNodeAccountedFraction: roundMeters(kerbFraction, 5),
    spacing: {
      maxRoadSampleSpacingMeters: roundMeters(maxRoadSpacing),
      maxIntersectionSampleSpacingMeters: roundMeters(maxIntersectionSpacing),
      roadTargetMeters: CIRCULATION_SAMPLE_SPACING.roadMeters,
      intersectionTargetMeters: CIRCULATION_SAMPLE_SPACING.intersectionMeters,
    },
    checkpointStatus: Object.fromEntries(pack.checkpointEvaluations.map((evaluation) => [evaluation.kind, evaluation.status])),
    acceptance: {
      roadWidthCoverageAtLeast95Percent: roadFraction >= 0.95,
      sidewalkCoverageAtLeast90Percent: sidewalkFraction >= 0.9,
      allKerbNodesAccounted: kerbFraction === 1,
      sampleSpacingWithinTargets: maxRoadSpacing <= CIRCULATION_SAMPLE_SPACING.roadMeters && maxIntersectionSpacing <= CIRCULATION_SAMPLE_SPACING.intersectionMeters + 0.001,
    },
  };
}

export function validateCirculationEvidencePack(input: unknown): string[] {
  const errors: string[] = [];
  if (typeof input !== "object" || input === null || Array.isArray(input)) return ["circulation evidence pack must be an object"];
  const pack = input as CirculationEvidencePack;
  if (pack.schemaVersion !== CIRCULATION_EVIDENCE_SCHEMA_VERSION) errors.push("schemaVersion must be 1");
  if (pack.packId !== CIRCULATION_EVIDENCE_PACK_ID) errors.push(`packId must be ${CIRCULATION_EVIDENCE_PACK_ID}`);
  if (!Array.isArray(pack.roads)) errors.push("roads must be an array");
  if (!Array.isArray(pack.crossings)) errors.push("crossings must be an array");
  if (!Array.isArray(pack.kerbNodes)) errors.push("kerbNodes must be an array");
  if (!Array.isArray(pack.checkpointEvaluations)) errors.push("checkpointEvaluations must be an array");
  if (errors.length) return errors;

  const wayIds = new Set<string>();
  for (const [index, road] of pack.roads.entries()) {
    if (!/^w\d+$/.test(road.osmWayKey)) errors.push(`roads[${index}].osmWayKey is not a stable OSM way key`);
    if (wayIds.has(road.osmWayKey)) errors.push(`duplicate road way key ${road.osmWayKey}`);
    wayIds.add(road.osmWayKey);
    if (!Array.isArray(road.samples) || road.samples.length < 2) errors.push(`roads[${index}] must have at least two samples`);
    for (const sample of road.samples ?? []) {
      if (!sample.sampleKey.startsWith(`${road.osmWayKey}/`)) errors.push(`${road.osmWayKey} has a sample key that does not include its way key`);
      if (sample.nearestInputNodeKeys.some((key) => !/^n\d+$/.test(key))) errors.push(`${sample.sampleKey} has an invalid node join key`);
      if (!["measured", "derived", "authored"].includes(sample.widthProvenance?.confidence)) errors.push(`${sample.sampleKey} has invalid width provenance`);
    }
  }
  for (const kerb of pack.kerbNodes) {
    if (!/^n\d+$/.test(kerb.osmNodeKey)) errors.push(`kerb node key ${kerb.osmNodeKey} is invalid`);
    if (kerb.disposition !== "classified" && kerb.disposition !== "rejected") errors.push(`${kerb.osmNodeKey} is neither classified nor explicitly rejected`);
  }
  const coverage = computeCirculationCoverage(pack);
  if (!coverage.acceptance.roadWidthCoverageAtLeast95Percent) errors.push("central road measured/derived width coverage is below 95%");
  if (!coverage.acceptance.sidewalkCoverageAtLeast90Percent) errors.push("central sidewalk measured/derived coverage is below 90%");
  if (!coverage.acceptance.allKerbNodesAccounted) errors.push("not every OSM kerb node is classified or explicitly rejected");
  if (!coverage.acceptance.sampleSpacingWithinTargets) errors.push("sample spacing exceeds road or intersection targets");
  return errors;
}
