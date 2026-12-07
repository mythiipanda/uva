import type { Vec2, WorldSnapshot } from "@/types/world";
import { ensureCCW, hashString, pointInPolygon } from "./geo";

const CELL_SIZE = 24;
const ACCESS_RADIUS = 18;
const ENTRANCE_RADIUS = 3.4;
const MIN_FRONTAGE_LENGTH = 5.2;
const FACADE_CENTER_JOIN_RADIUS = 5;
const ENTRANCE_JOIN_RADIUS = 2.5;
const BUILDING_JOIN_TIE_EPSILON = 0.05;

interface AccessSegment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  lineId: string;
  lineKind: "road" | "path";
  width: number;
  road: boolean;
  stamp: number;
}

interface EntrancePoint {
  id: string;
  x: number;
  z: number;
  tags?: Record<string, string> | undefined;
  stamp: number;
}

export type FrontageConflictFlag =
  | "curated-primary-mismatch"
  | "curated-secondary-entrance-promoted"
  | "multiple-entrance-bearing-edges"
  | "entrance-kind-service-only"
  | "entrance-join-ambiguous"
  | "entrance-join-tied-edge"
  | "access-nearest-inward"
  | "access-edge-endpoint-only"
  | "multiple-accessible-edges"
  | "long-wall-not-selected"
  | "fragmented-ring"
  | "courtyard-hole-present"
  | "landmark-or-custom-overlay-present"
  | "insufficient-access-evidence";

export type FrontageProvisionalRole =
  | "primary-front"
  | "secondary-front"
  | "side"
  | "rear"
  | "courtyard"
  | "service"
  | "party-or-attached"
  | "unknown";

export type FrontageEvidenceConfidence = "high" | "medium" | "low" | "insufficient";

export interface FrontageAccessEvidence {
  lineId: string | null;
  lineKind: "road" | "path" | null;
  lineWidthMeters: number | null;
  centerlineDistanceMeters: number | null;
  edgeClearanceMeters: number | null;
  outwardMeters: number | null;
  side: "exterior" | "interior" | "on-wall" | "unknown";
  withinFrontageRadius: boolean;
  road: boolean;
}

export interface FrontageEntranceEvidence {
  pointId: string;
  osmElementId: string | null;
  kind: string | null;
  access: string | null;
  wheelchair: string | null;
  alongMeters: number;
  outwardMeters: number;
  distanceMeters: number;
  tiedEdgeCount: number | null;
  insideFootprint: boolean | null;
  ambiguousBuildingJoin: boolean | null;
}

export interface FrontageEntranceSummary {
  count: number;
  mainCount: number;
  secondaryCount: number;
  serviceCount: number;
  emergencyCount: number;
  exactOsmCount: number;
  nearestOutwardDistanceMeters: number | null;
}

export interface FrontageCuratedFacadeMatch {
  packId: string;
  recordId: string;
  facadeId: string;
  role: "primary" | "secondary" | "service" | "courtyard";
  centerJoinDistanceMeters: number;
  centerAlongMeters: number;
  entranceIds: readonly string[];
}

export interface FrontageEdgeScoreEvidence {
  accessDistanceComponent: number;
  lengthRewardComponent: number;
  roadBiasComponent: number;
  entranceComponent: number;
  curatedPrimaryComponent: number;
  total: number;
  rank: number;
  rejectedReason: string | null;
}

export interface FrontageEdgeEvidence {
  schemaVersion: 1;
  buildingId: string | null;
  edgeKey: string;
  edgeIndex: number;
  endpoints: readonly [readonly [number, number], readonly [number, number]];
  lengthMeters: number;
  midpoint: readonly [number, number];
  tangent: readonly [number, number];
  outwardNormal: readonly [number, number];
  orientationDegrees: number;
  access: FrontageAccessEvidence;
  entrances: readonly FrontageEntranceEvidence[];
  entranceSummary: FrontageEntranceSummary;
  curatedFacadeMatches: readonly FrontageCuratedFacadeMatch[];
  score: FrontageEdgeScoreEvidence;
  provisionalRole: FrontageProvisionalRole;
  evidenceConfidence: FrontageEvidenceConfidence;
  conflictFlags: readonly FrontageConflictFlag[];
}

export interface BuildingFrontageEvidence {
  schemaVersion: 1;
  buildingId: string | null;
  ringEdgeCount: number;
  simplifiedRingHash: string;
  chosenEdgeIndex: number | null;
  chosenEdgeKey: string | null;
  selectionConfidence: FrontageEvidenceConfidence;
  selectionReason: string;
  frontageClass:
    | "single-front"
    | "multi-frontage"
    | "corner-lot"
    | "interior-courtyard"
    | "service-or-rear-only"
    | "uncertain";
  curatedPrimaryEdgeKey: string | null;
  chosenMatchesCuratedPrimary: boolean | null;
  primaryEdgeKeys: readonly string[];
  secondaryEdgeKeys: readonly string[];
  sideEdgeKeys: readonly string[];
  rearEdgeKeys: readonly string[];
  courtyardEdgeKeys: readonly string[];
  serviceEdgeKeys: readonly string[];
  unknownEdgeKeys: readonly string[];
  edges: readonly FrontageEdgeEvidence[];
  conflictFlags: readonly FrontageConflictFlag[];
}

export interface FrontageCuratedEntranceEvidenceInput {
  entranceId: string;
  positionLocal: Vec2;
  osmElementId?: string;
  kind?: string;
  access?: string;
  wheelchair?: string;
}

export interface FrontageCuratedFacadeEvidenceInput {
  facadeId: string;
  role: "primary" | "secondary" | "service" | "courtyard";
  centerLocal: Vec2;
  entrances: readonly FrontageCuratedEntranceEvidenceInput[];
}

export interface FrontageCuratedBuildingEvidenceInput {
  packId: string;
  recordId: string;
  buildingId: string;
  confidence: "high" | "medium" | "low";
  primaryFacadeId: string;
  facades: readonly FrontageCuratedFacadeEvidenceInput[];
}

export interface AnalyzeFrontageBuildingInput {
  buildingId?: string;
  ring: readonly Vec2[];
  holes?: readonly Vec2[][];
  curatedEvidence?: readonly FrontageCuratedBuildingEvidenceInput[];
  landmarkOrCustomOverlayPresent?: boolean;
}

export interface FrontageEntranceAnchor {
  pointId: string;
  osmElementId: string | null;
  kind: string | null;
  access: string | null;
  alongMeters: number;
  centeredAlongMeters: number;
  outwardMeters: number;
  distanceMeters: number;
}

export interface FrontageEvidenceIndex {
  analyzeBuilding(input: AnalyzeFrontageBuildingInput): BuildingFrontageEvidence;
  chooseEdgeIndex(ring: readonly Vec2[]): number | undefined;
  chooseEntranceAnchor(ring: readonly Vec2[], edgeIndex: number): FrontageEntranceAnchor | undefined;
}

export type FrontageIndex = FrontageEvidenceIndex;

export interface FrontageIndexOptions {
  curatedEvidence?: readonly FrontageCuratedBuildingEvidenceInput[];
}

interface AccessHit {
  lineId: string;
  lineKind: "road" | "path";
  lineWidthMeters: number;
  centerlineDistanceMeters: number;
  edgeClearanceMeters: number;
  outwardMeters: number;
  road: boolean;
}

interface EdgeDraft {
  edgeIndex: number;
  a: Vec2;
  b: Vec2;
  length: number;
  ux: number;
  uz: number;
  nx: number;
  nz: number;
  midpointX: number;
  midpointZ: number;
  access: AccessHit | null;
  scoringAccess: AccessHit | null;
  entrances: FrontageEntranceEvidence[];
  curatedFacadeMatches: FrontageCuratedFacadeMatch[];
  score: FrontageEdgeScoreEvidence;
  eligible: boolean;
  conflictFlags: Set<FrontageConflictFlag>;
  provisionalRole: FrontageProvisionalRole;
  evidenceConfidence: FrontageEvidenceConfidence;
  curatedEvidenceConfidence: "high" | "medium" | "low" | null;
}

function cellKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

function clipSegmentRange(p: number, q: number, state: { t0: number; t1: number }): boolean {
  if (Math.abs(p) < 1e-12) return q >= 0;
  const t = q / p;
  if (p < 0) {
    if (t > state.t1) return false;
    if (t > state.t0) state.t0 = t;
  } else {
    if (t < state.t0) return false;
    if (t < state.t1) state.t1 = t;
  }
  return true;
}

function segmentIntersectsCell(segment: AccessSegment, cx: number, cz: number): boolean {
  const minX = cx * CELL_SIZE;
  const maxX = minX + CELL_SIZE;
  const minZ = cz * CELL_SIZE;
  const maxZ = minZ + CELL_SIZE;
  const state = { t0: 0, t1: 1 };
  const dx = segment.bx - segment.ax;
  const dz = segment.bz - segment.az;
  return (
    clipSegmentRange(-dx, segment.ax - minX, state) &&
    clipSegmentRange(dx, maxX - segment.ax, state) &&
    clipSegmentRange(-dz, segment.az - minZ, state) &&
    clipSegmentRange(dz, maxZ - segment.az, state)
  );
}

function insertSegment(grid: Map<string, AccessSegment[]>, segment: AccessSegment): void {
  const minX = Math.min(segment.ax, segment.bx);
  const maxX = Math.max(segment.ax, segment.bx);
  const minZ = Math.min(segment.az, segment.bz);
  const maxZ = Math.max(segment.az, segment.bz);
  const cx0 = Math.floor(minX / CELL_SIZE);
  const cx1 = Math.floor(maxX / CELL_SIZE);
  const cz0 = Math.floor(minZ / CELL_SIZE);
  const cz1 = Math.floor(maxZ / CELL_SIZE);
  for (let cx = cx0; cx <= cx1; cx += 1) {
    for (let cz = cz0; cz <= cz1; cz += 1) {
      if (!segmentIntersectsCell(segment, cx, cz)) continue;
      const key = cellKey(cx, cz);
      let bucket = grid.get(key);
      if (!bucket) {
        bucket = [];
        grid.set(key, bucket);
      }
      bucket.push(segment);
    }
  }
}

function insertPoint(grid: Map<string, EntrancePoint[]>, point: EntrancePoint): void {
  const key = cellKey(Math.floor(point.x / CELL_SIZE), Math.floor(point.z / CELL_SIZE));
  let bucket = grid.get(key);
  if (!bucket) {
    bucket = [];
    grid.set(key, bucket);
  }
  bucket.push(point);
}

function nearestOnSegment(
  px: number,
  pz: number,
  segment: AccessSegment,
): { distance2: number; x: number; z: number } {
  const dx = segment.bx - segment.ax;
  const dz = segment.bz - segment.az;
  const length2 = dx * dx + dz * dz;
  const t = length2 < 1e-8 ? 0 : Math.max(0, Math.min(1, ((px - segment.ax) * dx + (pz - segment.az) * dz) / length2));
  const x = segment.ax + dx * t;
  const z = segment.az + dz * t;
  const ox = px - x;
  const oz = pz - z;
  return { distance2: ox * ox + oz * oz, x, z };
}

function emptyAccessEvidence(): FrontageAccessEvidence {
  return {
    lineId: null,
    lineKind: null,
    lineWidthMeters: null,
    centerlineDistanceMeters: null,
    edgeClearanceMeters: null,
    outwardMeters: null,
    side: "unknown",
    withinFrontageRadius: false,
    road: false,
  };
}

function accessEvidence(hit: AccessHit | null): FrontageAccessEvidence {
  if (!hit) return emptyAccessEvidence();
  const side = hit.outwardMeters > 0.2 ? "exterior" : hit.outwardMeters < -0.2 ? "interior" : "on-wall";
  return {
    lineId: hit.lineId,
    lineKind: hit.lineKind,
    lineWidthMeters: hit.lineWidthMeters,
    centerlineDistanceMeters: hit.centerlineDistanceMeters,
    edgeClearanceMeters: hit.edgeClearanceMeters,
    outwardMeters: hit.outwardMeters,
    side,
    withinFrontageRadius: hit.outwardMeters >= -0.2 && hit.edgeClearanceMeters <= ACCESS_RADIUS - 1,
    road: hit.road,
  };
}

function projectToEdge(
  x: number,
  z: number,
  a: Vec2,
  b: Vec2,
): { alongMeters: number; rawAlongMeters: number; distanceMeters: number; outwardMeters: number; lengthMeters: number } {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const lengthMeters = Math.hypot(dx, dz);
  if (lengthMeters < 1e-9) {
    return { alongMeters: 0, rawAlongMeters: 0, distanceMeters: Math.hypot(x - a[0], z - a[1]), outwardMeters: 0, lengthMeters };
  }
  const ux = dx / lengthMeters;
  const uz = dz / lengthMeters;
  const nx = uz;
  const nz = -ux;
  const rx = x - a[0];
  const rz = z - a[1];
  const rawAlongMeters = rx * ux + rz * uz;
  const alongMeters = Math.max(0, Math.min(lengthMeters, rawAlongMeters));
  const closestX = a[0] + ux * alongMeters;
  const closestZ = a[1] + uz * alongMeters;
  const outwardMeters = (x - closestX) * nx + (z - closestZ) * nz;
  return {
    alongMeters,
    rawAlongMeters,
    distanceMeters: Math.hypot(x - closestX, z - closestZ),
    outwardMeters,
    lengthMeters,
  };
}

function ringJoinDiagnostics(position: Vec2, ring: readonly Vec2[], holes: readonly Vec2[][] = []): { tiedEdgeCount: number; insideFootprint: boolean } | null {
  if (ring.length < 3) return null;
  let bestDistance = Infinity;
  let tiedEdgeCount = 0;
  for (let edgeIndex = 0; edgeIndex < ring.length; edgeIndex += 1) {
    const a = ring[edgeIndex]!;
    const b = ring[(edgeIndex + 1) % ring.length]!;
    const projected = projectToEdge(position[0], position[1], a, b);
    const distance = projected.distanceMeters;
    if (distance < bestDistance - 1e-9) {
      bestDistance = distance;
      tiedEdgeCount = 1;
    } else if (Math.abs(distance - bestDistance) <= 1e-9) {
      tiedEdgeCount += 1;
    }
  }
  const insideOuter = pointInPolygon(position[0], position[1], ring);
  const insideHole = holes.some((hole) => pointInPolygon(position[0], position[1], hole));
  return { tiedEdgeCount, insideFootprint: insideOuter && !insideHole };
}

function entranceKindRank(kind: string | null): "main" | "secondary" | "service" | "emergency" | "other" {
  if (kind === "service") return "service";
  if (kind === "emergency") return "emergency";
  if (kind === "secondary") return "secondary";
  if (kind === "main") return "main";
  return "other";
}

function summarizeEntrances(entrances: readonly FrontageEntranceEvidence[]): FrontageEntranceSummary {
  let mainCount = 0;
  let secondaryCount = 0;
  let serviceCount = 0;
  let emergencyCount = 0;
  let exactOsmCount = 0;
  let nearest: FrontageEntranceEvidence | null = null;
  for (const entrance of entrances) {
    const rank = entranceKindRank(entrance.kind);
    if (rank === "main") mainCount += 1;
    else if (rank === "secondary") secondaryCount += 1;
    else if (rank === "service") serviceCount += 1;
    else if (rank === "emergency") emergencyCount += 1;
    if (entrance.osmElementId !== null) exactOsmCount += 1;
    if (!nearest || entrance.distanceMeters < nearest.distanceMeters || (entrance.distanceMeters === nearest.distanceMeters && entrance.pointId < nearest.pointId)) {
      nearest = entrance;
    }
  }
  return {
    count: entrances.length,
    mainCount,
    secondaryCount,
    serviceCount,
    emergencyCount,
    exactOsmCount,
    nearestOutwardDistanceMeters: nearest?.outwardMeters ?? null,
  };
}

function orientationDegrees(nx: number, nz: number): number {
  return (Math.atan2(nz, nx) * 180) / Math.PI + (Math.atan2(nz, nx) < 0 ? 360 : 0);
}

function stableRingHash(ring: readonly Vec2[]): string {
  const serialized = ring.map((point) => `${point[0].toFixed(3)},${point[1].toFixed(3)}`).join(";");
  return `fnv1a32-${hashString(serialized).toString(16).padStart(8, "0")}`;
}

function edgeKey(buildingId: string | null, edgeIndex: number): string {
  return `${buildingId ?? "anonymous"}:e${edgeIndex}`;
}

function formatScoreComponent(value: number): string {
  return value.toFixed(3);
}


export function createFrontageIndex(
  world: Pick<WorldSnapshot, "lines" | "points"> & Partial<Pick<WorldSnapshot, "buildings">>,
  options: FrontageIndexOptions = {},
): FrontageEvidenceIndex {
  const segmentGrid = new Map<string, AccessSegment[]>();
  const entranceGrid = new Map<string, EntrancePoint[]>();
  const buildings = world.buildings ?? [];
  const buildingsById = new Map(buildings.map((building) => [building.id, building]));

  for (const line of world.lines) {
    if (line.kind !== "road" && line.kind !== "path") continue;
    for (let i = 0; i + 1 < line.points.length; i += 1) {
      const a = line.points[i]!;
      const b = line.points[i + 1]!;
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-5) continue;
      insertSegment(segmentGrid, {
        ax: a[0],
        az: a[1],
        bx: b[0],
        bz: b[1],
        lineId: line.id,
        lineKind: line.kind,
        width: line.width,
        road: line.kind === "road",
        stamp: -1,
      });
    }
  }

  for (const point of world.points) {
    if (point.kind !== "entrance") continue;
    insertPoint(entranceGrid, {
      id: point.id,
      x: point.position[0],
      z: point.position[1],
      tags: point.tags,
      stamp: -1,
    });
  }

  let stamp = 0;
  const targetJoinCache = new Map<string, { tiedEdgeCount: number; insideFootprint: boolean } | null>();
  const anonymousTargetJoinCache = new WeakMap<readonly Vec2[], Map<string, { tiedEdgeCount: number; insideFootprint: boolean } | null>>();
  const globalJoinCache = new Map<string, boolean | null>();

  function scanSegments(x: number, z: number, radius: number, visit: (segment: AccessSegment) => void): void {
    stamp += 1;
    const mark = stamp;
    const cx0 = Math.floor((x - radius) / CELL_SIZE);
    const cx1 = Math.floor((x + radius) / CELL_SIZE);
    const cz0 = Math.floor((z - radius) / CELL_SIZE);
    const cz1 = Math.floor((z + radius) / CELL_SIZE);
    for (let cx = cx0; cx <= cx1; cx += 1) {
      for (let cz = cz0; cz <= cz1; cz += 1) {
        const bucket = segmentGrid.get(cellKey(cx, cz));
        if (!bucket) continue;
        for (const segment of bucket) {
          if (segment.stamp === mark) continue;
          segment.stamp = mark;
          visit(segment);
        }
      }
    }
  }

  function scanEntrances(x: number, z: number, radius: number, visit: (point: EntrancePoint) => boolean | void): boolean {
    stamp += 1;
    const mark = stamp;
    const cx0 = Math.floor((x - radius) / CELL_SIZE);
    const cx1 = Math.floor((x + radius) / CELL_SIZE);
    const cz0 = Math.floor((z - radius) / CELL_SIZE);
    const cz1 = Math.floor((z + radius) / CELL_SIZE);
    for (let cx = cx0; cx <= cx1; cx += 1) {
      for (let cz = cz0; cz <= cz1; cz += 1) {
        const bucket = entranceGrid.get(cellKey(cx, cz));
        if (!bucket) continue;
        for (const point of bucket) {
          if (point.stamp === mark) continue;
          point.stamp = mark;
          if (visit(point) === true) return true;
        }
      }
    }
    return false;
  }

  function ringCenterAndRadius(ring: readonly Vec2[], padding: number): { x: number; z: number; radius: number } {
    let cx = 0;
    let cz = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of ring) {
      cx += p[0];
      cz += p[1];
      minX = Math.min(minX, p[0]);
      maxX = Math.max(maxX, p[0]);
      minZ = Math.min(minZ, p[1]);
      maxZ = Math.max(maxZ, p[1]);
    }
    cx /= ring.length;
    cz /= ring.length;
    return { x: cx, z: cz, radius: Math.hypot(maxX - minX, maxZ - minZ) / 2 + padding };
  }

  function entrancesNear(ring: readonly Vec2[]): EntrancePoint[] {
    const query = ringCenterAndRadius(ring, ENTRANCE_RADIUS);
    const points: EntrancePoint[] = [];
    scanEntrances(query.x, query.z, query.radius, (point) => {
      points.push(point);
    });
    return points;
  }

  function nearestScoringAccess(
    ax: number,
    az: number,
    ux: number,
    uz: number,
    nx: number,
    nz: number,
    length: number,
  ): { edgeClearanceMeters: number; road: boolean } | null {
    let hasScoring = false;
    let bestEdgeClearanceMeters = Infinity;
    let bestRoad = false;
    const sx = ax + ux * length * 0.5;
    const sz = az + uz * length * 0.5;
    scanSegments(sx, sz, ACCESS_RADIUS, (segment) => {
      const nearestPoint = nearestOnSegment(sx, sz, segment);
      const centerlineDistanceMeters = Math.sqrt(nearestPoint.distance2);
      const edgeClearanceMeters = Math.max(0, centerlineDistanceMeters - segment.width * 0.5);
      const outwardMeters = (nearestPoint.x - sx) * nx + (nearestPoint.z - sz) * nz;
      if (outwardMeters >= -0.2 && (!hasScoring || edgeClearanceMeters < bestEdgeClearanceMeters)) {
        hasScoring = true;
        bestEdgeClearanceMeters = edgeClearanceMeters;
        bestRoad = segment.road;
      }
    });
    return hasScoring ? { edgeClearanceMeters: bestEdgeClearanceMeters, road: bestRoad } : null;
  }

  function edgeHasMappedEntrance(
    entrances: readonly EntrancePoint[],
    a: Vec2,
    ux: number,
    uz: number,
    nx: number,
    nz: number,
    length: number,
  ): boolean {
    for (const point of entrances) {
      const rx = point.x - a[0];
      const rz = point.z - a[1];
      const rawAlongMeters = rx * ux + rz * uz;
      const alongMeters = Math.max(0, Math.min(length, rawAlongMeters));
      const closestX = a[0] + ux * alongMeters;
      const closestZ = a[1] + uz * alongMeters;
      const outwardMeters = (point.x - closestX) * nx + (point.z - closestZ) * nz;
      if (!(rawAlongMeters < -0.5 || rawAlongMeters > length + 0.5 || Math.abs(outwardMeters) > 1.8)) return true;
    }
    return false;
  }

  function chooseEdgeIndexFast(ring: readonly Vec2[]): number | undefined {
    const ccw = ensureCCW(ring);
    const entrances = entrancesNear(ccw);
    let bestIndex: number | undefined;
    let bestScore: number | null = null;
    for (let edgeIndex = 0; edgeIndex < ccw.length; edgeIndex += 1) {
      const a = ccw[edgeIndex]!;
      const b = ccw[(edgeIndex + 1) % ccw.length]!;
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const length = Math.hypot(dx, dz);
      if (length < MIN_FRONTAGE_LENGTH) continue;
      const ux = dx / length;
      const uz = dz / length;
      const nx = uz;
      const nz = -ux;
      const mappedEntrance = edgeHasMappedEntrance(entrances, a, ux, uz, nx, nz, length);
      const access = nearestScoringAccess(a[0], a[1], ux, uz, nx, nz, length);
      if (!mappedEntrance && (!access || access.edgeClearanceMeters > ACCESS_RADIUS - 1)) continue;
      const accessDistanceComponent = access?.edgeClearanceMeters ?? 8;
      const lengthRewardComponent = -Math.min(length, 24) * 0.22;
      const roadBiasComponent = access?.road ? -0.35 : 0;
      const entranceComponent = mappedEntrance ? -20 : 0;
      const curatedPrimaryComponent = 0;
      const total = accessDistanceComponent + lengthRewardComponent + roadBiasComponent + entranceComponent + curatedPrimaryComponent;
      if (bestScore === null || total < bestScore) {
        bestScore = total;
        bestIndex = edgeIndex;
      }
    }
    return bestIndex;
  }

  function nearestAccess(
    ax: number,
    az: number,
    ux: number,
    uz: number,
    nx: number,
    nz: number,
    length: number,
  ): { nearest: AccessHit | null; scoring: AccessHit | null } {
    let nearest: AccessHit | null = null;
    let scoring: AccessHit | null = null;
    const sx = ax + ux * length * 0.5;
    const sz = az + uz * length * 0.5;
    scanSegments(sx, sz, ACCESS_RADIUS, (segment) => {
      const nearestPoint = nearestOnSegment(sx, sz, segment);
      const centerlineDistanceMeters = Math.sqrt(nearestPoint.distance2);
      const edgeClearanceMeters = Math.max(0, centerlineDistanceMeters - segment.width * 0.5);
      const outwardMeters = (nearestPoint.x - sx) * nx + (nearestPoint.z - sz) * nz;
      const hit: AccessHit = {
        lineId: segment.lineId,
        lineKind: segment.lineKind,
        lineWidthMeters: segment.width,
        centerlineDistanceMeters,
        edgeClearanceMeters,
        outwardMeters,
        road: segment.road,
      };
      if (!nearest || edgeClearanceMeters < nearest.edgeClearanceMeters) nearest = hit;
      if (outwardMeters >= -0.2 && (!scoring || edgeClearanceMeters < scoring.edgeClearanceMeters)) scoring = hit;
    });
    return { nearest, scoring };
  }

  function targetJoin(point: EntrancePoint, buildingId: string | null, ring: readonly Vec2[]): { tiedEdgeCount: number; insideFootprint: boolean } | null {
    if (buildingId === null) {
      let cache = anonymousTargetJoinCache.get(ring);
      if (!cache) {
        cache = new Map();
        anonymousTargetJoinCache.set(ring, cache);
      }
      const cachedAnonymous = cache.get(point.id);
      if (cachedAnonymous !== undefined) return cachedAnonymous;
      const join = ringJoinDiagnostics([point.x, point.z], ring);
      cache.set(point.id, join);
      return join;
    }
    const cacheKey = `${buildingId}:${point.id}`;
    const cached = targetJoinCache.get(cacheKey);
    if (cached !== undefined) return cached;
    const building = buildingsById.get(buildingId);
    const join = ringJoinDiagnostics([point.x, point.z], building?.footprint ?? ring, building?.holes ?? []);
    targetJoinCache.set(cacheKey, join);
    return join;
  }

  function ambiguousBuildingJoin(point: EntrancePoint, buildingId: string | null): boolean | null {
    if (buildingId === null || buildings.length === 0) return null;
    const cached = globalJoinCache.get(point.id);
    if (cached !== undefined) return cached;
    const candidates: Array<{ buildingId: string; distanceMeters: number }> = [];
    for (const building of buildings) {
      let bestDistance = Infinity;
      for (let edgeIndex = 0; edgeIndex < building.footprint.length; edgeIndex += 1) {
        const a = building.footprint[edgeIndex]!;
        const b = building.footprint[(edgeIndex + 1) % building.footprint.length]!;
        bestDistance = Math.min(bestDistance, projectToEdge(point.x, point.z, a, b).distanceMeters);
      }
      if (bestDistance <= ENTRANCE_JOIN_RADIUS) candidates.push({ buildingId: building.id, distanceMeters: bestDistance });
    }
    let result: boolean | null = null;
    if (candidates.length > 0) {
      const bestDistance = Math.min(...candidates.map((candidate) => candidate.distanceMeters));
      result = new Set(candidates.filter((candidate) => Math.abs(candidate.distanceMeters - bestDistance) <= BUILDING_JOIN_TIE_EPSILON).map((candidate) => candidate.buildingId)).size > 1;
    }
    globalJoinCache.set(point.id, result);
    return result;
  }

  function collectMappedEntrances(
    entrances: readonly EntrancePoint[],
    draft: Pick<EdgeDraft, "a" | "b" | "length" | "ux" | "uz" | "nx" | "nz">,
    buildingId: string | null,
    ring: readonly Vec2[],
  ): FrontageEntranceEvidence[] {
    const mapped: FrontageEntranceEvidence[] = [];
    for (const point of entrances) {
      const projected = projectToEdge(point.x, point.z, draft.a, draft.b);
      if (projected.rawAlongMeters < -0.5 || projected.rawAlongMeters > draft.length + 0.5 || Math.abs(projected.outwardMeters) > 1.8) continue;
      const join = targetJoin(point, buildingId, ring);
      const osmElementId = /^[nwr]\d+$/.test(point.id) ? point.id : null;
      mapped.push({
        pointId: point.id,
        osmElementId,
        kind: point.tags?.["entrance"] ?? null,
        access: point.tags?.["access"] ?? null,
        wheelchair: point.tags?.["wheelchair"] ?? null,
        alongMeters: projected.alongMeters,
        outwardMeters: projected.outwardMeters,
        distanceMeters: projected.distanceMeters,
        tiedEdgeCount: join?.tiedEdgeCount ?? null,
        insideFootprint: join?.insideFootprint ?? null,
        ambiguousBuildingJoin: ambiguousBuildingJoin(point, buildingId),
      });
    }
    mapped.sort((a, b) => a.alongMeters - b.alongMeters || a.pointId.localeCompare(b.pointId));
    return mapped;
  }

  function curatedRecordsFor(input: AnalyzeFrontageBuildingInput, buildingId: string | null): FrontageCuratedBuildingEvidenceInput[] {
    const combined = new Map<string, FrontageCuratedBuildingEvidenceInput>();
    const add = (record: FrontageCuratedBuildingEvidenceInput, requireTarget: boolean): void => {
      if (requireTarget && buildingId !== null && record.buildingId !== buildingId) return;
      if (requireTarget && buildingId === null) return;
      combined.set(`${record.packId}/${record.recordId}/${record.buildingId}`, record);
    };
    for (const record of options.curatedEvidence ?? []) add(record, true);
    for (const record of input.curatedEvidence ?? []) add(record, false);
    return [...combined.values()].sort((a, b) => a.packId.localeCompare(b.packId) || a.recordId.localeCompare(b.recordId) || a.buildingId.localeCompare(b.buildingId));
  }

  function attachCuratedEvidence(
    drafts: EdgeDraft[],
    records: readonly FrontageCuratedBuildingEvidenceInput[],
  ): void {
    for (const record of records) {
      for (const facade of record.facades) {
        let best: { draft: EdgeDraft; alongMeters: number; distanceMeters: number } | null = null;
        for (const draft of drafts) {
          const projected = projectToEdge(facade.centerLocal[0], facade.centerLocal[1], draft.a, draft.b);
          if (
            !best ||
            projected.distanceMeters < best.distanceMeters - 1e-9 ||
            (Math.abs(projected.distanceMeters - best.distanceMeters) <= 1e-9 && draft.edgeIndex < best.draft.edgeIndex)
          ) {
            best = { draft, alongMeters: projected.alongMeters, distanceMeters: projected.distanceMeters };
          }
        }
        if (!best || best.distanceMeters > FACADE_CENTER_JOIN_RADIUS) continue;
        const entranceIds = new Set<string>();
        for (const entrance of facade.entrances) {
          if (entrance.osmElementId !== undefined && best.draft.entrances.some((candidate) => candidate.pointId === entrance.osmElementId || candidate.osmElementId === entrance.osmElementId)) {
            entranceIds.add(entrance.entranceId);
            continue;
          }
          const projected = projectToEdge(entrance.positionLocal[0], entrance.positionLocal[1], best.draft.a, best.draft.b);
          if (projected.rawAlongMeters >= -0.5 && projected.rawAlongMeters <= best.draft.length + 0.5 && Math.abs(projected.outwardMeters) <= 1.8) {
            entranceIds.add(entrance.entranceId);
          }
        }
        best.draft.curatedFacadeMatches.push({
          packId: record.packId,
          recordId: record.recordId,
          facadeId: facade.facadeId,
          role: facade.role,
          centerJoinDistanceMeters: best.distanceMeters,
          centerAlongMeters: best.alongMeters,
          entranceIds: [...entranceIds].sort((a, b) => a.localeCompare(b)),
        });
        const confidenceRank = { high: 3, medium: 2, low: 1 } as const;
        if (best.draft.curatedEvidenceConfidence === null || confidenceRank[record.confidence] > confidenceRank[best.draft.curatedEvidenceConfidence]) {
          best.draft.curatedEvidenceConfidence = record.confidence;
        }
      }
    }
    for (const draft of drafts) {
      draft.curatedFacadeMatches.sort((a, b) =>
        a.packId.localeCompare(b.packId) ||
        a.recordId.localeCompare(b.recordId) ||
        a.facadeId.localeCompare(b.facadeId),
      );
    }
  }

  function scoreDrafts(drafts: EdgeDraft[]): void {
    for (const draft of drafts) {
      const mappedEntrance = draft.entrances.length > 0;
      const access = draft.scoringAccess;
      const accessDistanceComponent = access?.edgeClearanceMeters ?? 8;
      const lengthRewardComponent = -Math.min(draft.length, 24) * 0.22;
      const roadBiasComponent = access?.road ? -0.35 : 0;
      const entranceComponent = mappedEntrance ? -20 : 0;
      const curatedPrimaryComponent = 0;
      const total = accessDistanceComponent + lengthRewardComponent + roadBiasComponent + entranceComponent + curatedPrimaryComponent;
      let rejectedReason: string | null = null;
      let eligible = true;
      if (draft.length < MIN_FRONTAGE_LENGTH) {
        eligible = false;
        rejectedReason = "edge-shorter-than-minimum-frontage-length";
      } else if (!mappedEntrance && !access) {
        eligible = false;
        rejectedReason = "no-exterior-access-or-entrance-evidence";
      } else if (!mappedEntrance && access !== null && access.edgeClearanceMeters > ACCESS_RADIUS - 1) {
        eligible = false;
        rejectedReason = "access-beyond-frontage-radius";
      }
      draft.eligible = eligible;
      draft.score = {
        accessDistanceComponent,
        lengthRewardComponent,
        roadBiasComponent,
        entranceComponent,
        curatedPrimaryComponent,
        total,
        rank: 0,
        rejectedReason,
      };
    }
    const ranked = drafts
      .filter((draft) => draft.eligible)
      .sort((a, b) => a.score.total - b.score.total || a.edgeIndex - b.edgeIndex);
    ranked.forEach((draft, index) => {
      draft.score = { ...draft.score, rank: index + 1 };
    });
  }

  function chosenDraft(drafts: readonly EdgeDraft[]): EdgeDraft | null {
    let best: EdgeDraft | null = null;
    for (const draft of drafts) {
      if (!draft.eligible) continue;
      if (!best || draft.score.total < best.score.total) best = draft;
    }
    return best;
  }

  function addBaseConflictFlags(drafts: readonly EdgeDraft[]): void {
    const pointEdgeCounts = new Map<string, number>();
    for (const draft of drafts) {
      for (const entrance of draft.entrances) {
        pointEdgeCounts.set(entrance.pointId, (pointEdgeCounts.get(entrance.pointId) ?? 0) + 1);
      }
    }
    for (const draft of drafts) {
      const access = draft.access;
      if (!access) draft.conflictFlags.add("insufficient-access-evidence");
      else if (access.outwardMeters < -0.2) draft.conflictFlags.add("access-nearest-inward");
      const summary = summarizeEntrances(draft.entrances);
      if (summary.count > 0 && summary.serviceCount + summary.emergencyCount === summary.count) draft.conflictFlags.add("entrance-kind-service-only");
      if (draft.entrances.some((entrance) => entrance.ambiguousBuildingJoin === true)) draft.conflictFlags.add("entrance-join-ambiguous");
      if (draft.entrances.some((entrance) => (entrance.tiedEdgeCount ?? 0) > 1 || (pointEdgeCounts.get(entrance.pointId) ?? 0) > 1)) draft.conflictFlags.add("entrance-join-tied-edge");
      if (
        summary.count > 0 &&
        draft.entrances.every((entrance) => entrance.alongMeters <= 0.75 || entrance.alongMeters >= draft.length - 0.75)
      ) {
        draft.conflictFlags.add("access-edge-endpoint-only");
      }
    }
  }

  function classifyDrafts(
    drafts: readonly EdgeDraft[],
    chosen: EdgeDraft | null,
    buildingFlags: Set<FrontageConflictFlag>,
  ): void {
    const entranceBearing = drafts.filter((draft) => draft.entrances.length > 0);
    if (entranceBearing.length > 1) {
      buildingFlags.add("multiple-entrance-bearing-edges");
      for (const draft of entranceBearing) draft.conflictFlags.add("multiple-entrance-bearing-edges");
    }
    const accessible = drafts.filter((draft) => accessEvidence(draft.access).withinFrontageRadius);
    if (accessible.length > 1) buildingFlags.add("multiple-accessible-edges");
    if (chosen) {
      const chosenLength = chosen.length;
      for (const draft of drafts) {
        if (draft !== chosen && draft.length >= 24 && draft.length > chosenLength * 1.25) {
          draft.conflictFlags.add("long-wall-not-selected");
          buildingFlags.add("long-wall-not-selected");
        }
      }
    }

    for (const draft of drafts) {
      const curatedRoles = new Set(draft.curatedFacadeMatches.map((match) => match.role));
      const summary = summarizeEntrances(draft.entrances);
      if (curatedRoles.has("primary")) draft.provisionalRole = "primary-front";
      else if (curatedRoles.has("secondary")) draft.provisionalRole = "secondary-front";
      else if (curatedRoles.has("service")) draft.provisionalRole = "service";
      else if (curatedRoles.has("courtyard")) draft.provisionalRole = "courtyard";
      else if (draft === chosen) draft.provisionalRole = "primary-front";
      else if (summary.count > 0 && summary.serviceCount + summary.emergencyCount === summary.count) draft.provisionalRole = "service";
      else if (summary.count > 0 && accessEvidence(draft.access).withinFrontageRadius) draft.provisionalRole = "secondary-front";
      else if (!chosen) draft.provisionalRole = "unknown";
      else {
        const dot = draft.nx * chosen.nx + draft.nz * chosen.nz;
        draft.provisionalRole = dot < -0.35 ? "rear" : "side";
      }

      if (draft.curatedFacadeMatches.length > 0) draft.evidenceConfidence = draft.curatedEvidenceConfidence ?? "low";
      else if (draft === chosen && summary.mainCount > 0 && accessEvidence(draft.access).withinFrontageRadius) draft.evidenceConfidence = "high";
      else if (draft === chosen && (summary.count > 0 || accessEvidence(draft.access).withinFrontageRadius)) draft.evidenceConfidence = "medium";
      else if (summary.count > 0 || accessEvidence(draft.access).withinFrontageRadius) draft.evidenceConfidence = "low";
      else if (draft.access) draft.evidenceConfidence = "low";
      else draft.evidenceConfidence = "insufficient";
    }
  }

  function primaryCuratedMatch(drafts: readonly EdgeDraft[]): { edge: EdgeDraft; match: FrontageCuratedFacadeMatch } | null {
    const matches: Array<{ edge: EdgeDraft; match: FrontageCuratedFacadeMatch }> = [];
    for (const edge of drafts) {
      for (const match of edge.curatedFacadeMatches) {
        if (match.role === "primary") matches.push({ edge, match });
      }
    }
    matches.sort((a, b) =>
      a.match.packId.localeCompare(b.match.packId) ||
      a.match.recordId.localeCompare(b.match.recordId) ||
      a.match.facadeId.localeCompare(b.match.facadeId) ||
      a.edge.edgeIndex - b.edge.edgeIndex,
    );
    return matches[0] ?? null;
  }

  function edgeListsByRole(drafts: readonly EdgeDraft[], buildingId: string | null): Pick<
    BuildingFrontageEvidence,
    "primaryEdgeKeys" | "secondaryEdgeKeys" | "sideEdgeKeys" | "rearEdgeKeys" | "courtyardEdgeKeys" | "serviceEdgeKeys" | "unknownEdgeKeys"
  > {
    const keys = {
      primaryEdgeKeys: [] as string[],
      secondaryEdgeKeys: [] as string[],
      sideEdgeKeys: [] as string[],
      rearEdgeKeys: [] as string[],
      courtyardEdgeKeys: [] as string[],
      serviceEdgeKeys: [] as string[],
      unknownEdgeKeys: [] as string[],
    };
    for (const draft of drafts) {
      const key = edgeKey(buildingId, draft.edgeIndex);
      if (draft.provisionalRole === "primary-front") keys.primaryEdgeKeys.push(key);
      else if (draft.provisionalRole === "secondary-front") keys.secondaryEdgeKeys.push(key);
      else if (draft.provisionalRole === "side") keys.sideEdgeKeys.push(key);
      else if (draft.provisionalRole === "rear") keys.rearEdgeKeys.push(key);
      else if (draft.provisionalRole === "courtyard") keys.courtyardEdgeKeys.push(key);
      else if (draft.provisionalRole === "service") keys.serviceEdgeKeys.push(key);
      else keys.unknownEdgeKeys.push(key);
    }
    return keys;
  }

  function analyze(input: AnalyzeFrontageBuildingInput): BuildingFrontageEvidence {
    const ccw = ensureCCW(input.ring);
    const buildingId = input.buildingId ?? null;
    const entrances = entrancesNear(ccw);
    const drafts: EdgeDraft[] = [];
    for (let edgeIndex = 0; edgeIndex < ccw.length; edgeIndex += 1) {
      const a = ccw[edgeIndex]!;
      const b = ccw[(edgeIndex + 1) % ccw.length]!;
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const length = Math.hypot(dx, dz);
      if (length < 1e-9) continue;
      const ux = dx / length;
      const uz = dz / length;
      const nx = uz;
      const nz = -ux;
      const access = nearestAccess(a[0], a[1], ux, uz, nx, nz, length);
      const draft: EdgeDraft = {
        edgeIndex,
        a,
        b,
        length,
        ux,
        uz,
        nx,
        nz,
        midpointX: a[0] + ux * length * 0.5,
        midpointZ: a[1] + uz * length * 0.5,
        access: access.nearest,
        scoringAccess: access.scoring,
        entrances: [],
        curatedFacadeMatches: [],
        score: {
          accessDistanceComponent: 0,
          lengthRewardComponent: 0,
          roadBiasComponent: 0,
          entranceComponent: 0,
          curatedPrimaryComponent: 0,
          total: 0,
          rank: 0,
          rejectedReason: null,
        },
        eligible: false,
        conflictFlags: new Set(),
        provisionalRole: "unknown",
        evidenceConfidence: "insufficient",
        curatedEvidenceConfidence: null,
      };
      draft.entrances = collectMappedEntrances(entrances, draft, buildingId, ccw);
      drafts.push(draft);
    }

    attachCuratedEvidence(drafts, curatedRecordsFor(input, buildingId));
    scoreDrafts(drafts);
    addBaseConflictFlags(drafts);

    const buildingFlags = new Set<FrontageConflictFlag>();
    if ((input.holes?.length ?? 0) > 0) buildingFlags.add("courtyard-hole-present");
    if (input.landmarkOrCustomOverlayPresent === true) buildingFlags.add("landmark-or-custom-overlay-present");
    if (drafts.length >= 10 || drafts.filter((draft) => draft.length < MIN_FRONTAGE_LENGTH).length >= 4) buildingFlags.add("fragmented-ring");

    const chosen = chosenDraft(drafts);
    const primary = primaryCuratedMatch(drafts);
    const chosenKey = chosen ? edgeKey(buildingId, chosen.edgeIndex) : null;
    const curatedPrimaryEdgeKey = primary ? edgeKey(buildingId, primary.edge.edgeIndex) : null;
    const chosenMatchesCuratedPrimary = curatedPrimaryEdgeKey === null ? null : chosenKey === curatedPrimaryEdgeKey;
    if (curatedPrimaryEdgeKey !== null && chosenKey !== null && chosenKey !== curatedPrimaryEdgeKey) {
      buildingFlags.add("curated-primary-mismatch");
      chosen?.conflictFlags.add("curated-primary-mismatch");
      primary?.edge.conflictFlags.add("curated-primary-mismatch");
    }
    if (chosen) {
      const secondaryMatch = chosen.curatedFacadeMatches.find((match) => match.role === "secondary" && match.entranceIds.length > 0);
      if (secondaryMatch || (chosen.curatedFacadeMatches.some((match) => match.role === "secondary") && chosen.entrances.length > 0)) {
        buildingFlags.add("curated-secondary-entrance-promoted");
        chosen.conflictFlags.add("curated-secondary-entrance-promoted");
      }
    }

    classifyDrafts(drafts, chosen, buildingFlags);

    const accessibleCount = drafts.filter((draft) => accessEvidence(draft.access).withinFrontageRadius).length;
    const entranceBearingCount = drafts.filter((draft) => draft.entrances.length > 0).length;
    let frontageClass: BuildingFrontageEvidence["frontageClass"] = "uncertain";
    if (chosen) {
      const chosenSummary = summarizeEntrances(chosen.entrances);
      const cornerLike = accessibleCount >= 2 && drafts.some((draft) => draft !== chosen && accessEvidence(draft.access).withinFrontageRadius && draft.nx * chosen.nx + draft.nz * chosen.nz < 0.35);
      if (chosenSummary.count > 0 && chosenSummary.serviceCount + chosenSummary.emergencyCount === chosenSummary.count) frontageClass = "service-or-rear-only";
      else if ((input.holes?.length ?? 0) > 0 && chosen.curatedFacadeMatches.some((match) => match.role === "courtyard")) frontageClass = "interior-courtyard";
      else if (entranceBearingCount > 1 || (curatedPrimaryEdgeKey !== null && drafts.some((draft) => draft.curatedFacadeMatches.some((match) => match.role === "secondary")))) frontageClass = "multi-frontage";
      else if (cornerLike) frontageClass = "corner-lot";
      else frontageClass = "single-front";
    }

    let selectionConfidence: FrontageEvidenceConfidence = "insufficient";
    if (chosen) {
      const chosenSummary = summarizeEntrances(chosen.entrances);
      if (chosenMatchesCuratedPrimary === true) selectionConfidence = "high";
      else if (chosenSummary.mainCount > 0 && accessEvidence(chosen.access).withinFrontageRadius && chosenMatchesCuratedPrimary !== false) selectionConfidence = "high";
      else if (chosenMatchesCuratedPrimary === false) selectionConfidence = "medium";
      else if (chosenSummary.count > 0 || accessEvidence(chosen.access).withinFrontageRadius) selectionConfidence = "medium";
      else selectionConfidence = "low";
    }

    const selectionReason = chosen
      ? `edge-e${chosen.edgeIndex}-lowest-compatibility-score:${formatScoreComponent(chosen.score.total)}=access:${formatScoreComponent(chosen.score.accessDistanceComponent)}+length:${formatScoreComponent(chosen.score.lengthRewardComponent)}+road:${formatScoreComponent(chosen.score.roadBiasComponent)}+entrance:${formatScoreComponent(chosen.score.entranceComponent)}+curated-primary:${formatScoreComponent(chosen.score.curatedPrimaryComponent)}${chosenMatchesCuratedPrimary === false ? `;curated-primary-${curatedPrimaryEdgeKey}-not-selected` : ""}`
      : "no-edge-satisfied-minimum-length-and-exterior-access-or-entrance-evidence";

    const roleKeys = edgeListsByRole(drafts, buildingId);
    const edges = drafts.map((draft): FrontageEdgeEvidence => {
      const key = edgeKey(buildingId, draft.edgeIndex);
      return {
        schemaVersion: 1,
        buildingId,
        edgeKey: key,
        edgeIndex: draft.edgeIndex,
        endpoints: [
          [draft.a[0], draft.a[1]],
          [draft.b[0], draft.b[1]],
        ],
        lengthMeters: draft.length,
        midpoint: [draft.midpointX, draft.midpointZ],
        tangent: [draft.ux, draft.uz],
        outwardNormal: [draft.nx, draft.nz],
        orientationDegrees: orientationDegrees(draft.nx, draft.nz),
        access: accessEvidence(draft.access),
        entrances: draft.entrances,
        entranceSummary: summarizeEntrances(draft.entrances),
        curatedFacadeMatches: draft.curatedFacadeMatches,
        score: draft.score,
        provisionalRole: draft.provisionalRole,
        evidenceConfidence: draft.evidenceConfidence,
        conflictFlags: [...draft.conflictFlags].sort((a, b) => a.localeCompare(b)),
      };
    });

    return {
      schemaVersion: 1,
      buildingId,
      ringEdgeCount: drafts.length,
      simplifiedRingHash: stableRingHash(ccw),
      chosenEdgeIndex: chosen?.edgeIndex ?? null,
      chosenEdgeKey: chosenKey,
      selectionConfidence,
      selectionReason,
      frontageClass,
      curatedPrimaryEdgeKey,
      chosenMatchesCuratedPrimary,
      ...roleKeys,
      edges,
      conflictFlags: [...buildingFlags].sort((a, b) => a.localeCompare(b)),
    };
  }

  function chooseEntranceAnchor(ring: readonly Vec2[], edgeIndex: number): FrontageEntranceAnchor | undefined {
    const ccw = ensureCCW(ring);
    if (edgeIndex < 0 || edgeIndex >= ccw.length) return undefined;
    const a = ccw[edgeIndex]!;
    const b = ccw[(edgeIndex + 1) % ccw.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length < 1e-9) return undefined;
    const candidates: Array<FrontageEntranceAnchor & { rank: number }> = [];
    for (const point of entrancesNear(ccw)) {
      const projected = projectToEdge(point.x, point.z, a, b);
      if (projected.rawAlongMeters < -0.5 || projected.rawAlongMeters > length + 0.5 || Math.abs(projected.outwardMeters) > 1.8) continue;
      const kind = point.tags?.["entrance"] ?? null;
      const access = point.tags?.["access"] ?? null;
      const kindRank = kind === "main" ? 0 : kind === "yes" || kind === null ? 1 : kind === "secondary" ? 2 : 3;
      const accessRank = access === "private" || access === "no" ? 2 : 0;
      candidates.push({
        pointId: point.id,
        osmElementId: /^[nwr]\d+$/.test(point.id) ? point.id : null,
        kind,
        access,
        alongMeters: projected.alongMeters,
        centeredAlongMeters: projected.alongMeters - length / 2,
        outwardMeters: projected.outwardMeters,
        distanceMeters: projected.distanceMeters,
        rank: kindRank * 4 + accessRank,
      });
    }
    candidates.sort((left, right) =>
      left.rank - right.rank ||
      left.distanceMeters - right.distanceMeters ||
      Math.abs(left.outwardMeters) - Math.abs(right.outwardMeters) ||
      left.alongMeters - right.alongMeters ||
      left.pointId.localeCompare(right.pointId),
    );
    const best = candidates[0];
    if (!best) return undefined;
    const { rank: _rank, ...anchor } = best;
    return anchor;
  }

  return {
    analyzeBuilding(input: AnalyzeFrontageBuildingInput): BuildingFrontageEvidence {
      return analyze(input);
    },
    chooseEdgeIndex(ring: readonly Vec2[]): number | undefined {
      return chooseEdgeIndexFast(ring);
    },
    chooseEntranceAnchor(ring: readonly Vec2[], edgeIndex: number): FrontageEntranceAnchor | undefined {
      return chooseEntranceAnchor(ring, edgeIndex);
    },
  };
}
