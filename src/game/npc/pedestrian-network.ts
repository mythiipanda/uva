import type { GameplayWorld } from "@/game/events/types";
import { closestPointOnSegment, pointInPolygon } from "@/game/world/geo";
import type { Vec2 } from "@/types/world";

const DEFAULT_CORE_RADIUS = 410;
const PATH_STATION_SPACING = 6;
const MIN_PATH_LENGTH = 4;
const PLAZA_CANDIDATE_WEIGHT = 10;

/**
 * Walking-surface subset of the outer-corridor admissions in
 * src/game/world/hardscape.ts. Road ways and rejected parallel branches remain
 * inert here; this list only reuses centerlines already admitted for the
 * McCormick/Alderman/Scott and Emmet/JPJ pedestrian spines.
 */
const OUTER_CORRIDOR_PATH_IDS = new Set([
  "w611883428",
  "w953162577",
  "w929314304",
  "w929314302",
  "w929314300",
  "w929314306",
  "w935852719",
  "w935852720",
  "w889297490",
  "w933918203",
  "w930404486",
  "w1258392374",
  "w1333094121",
  "w1333094122",
  "w335685408",
]);

/**
 * Short existing centerlines that close the outer walking spines into the two
 * bounded residential stops. These are not a blanket residential-network
 * admission: each chain ends at the named stop/complex edge rather than opening
 * the surrounding neighborhood lattice to ambient spawning.
 */
const BOUNDED_RESIDENTIAL_CONNECTOR_PATH_IDS = new Set([
  // McCormick spine -> McCormick Rd @ Lile-Maupin House (OSM node 8216466615).
  "w737079367",
  "w737079368",
  "w449779134",
  "w737411424",
  "w737411425",
  // Alderman/Scott spine -> Alderman Rd @ Gooch/Dillard (OSM nodes 8217854018/8217887251).
  "w925524210",
  "w1215184610",
  "w925524211",
  "w925524213",
  "w925524214",
]);

export interface PedestrianNetworkOptions {
  coreCenter?: Vec2;
  coreRadius?: number;
}

export type PedestrianSpawn =
  | {
      surface: "path";
      pathId: string;
      distance: number;
      direction: 1 | -1;
      lateral: number;
      x: number;
      z: number;
    }
  | { surface: "plaza"; plazaId: string; x: number; z: number };

export interface PathPose {
  x: number;
  z: number;
  heading: number;
  distance: number;
  direction: 1 | -1;
}

export interface PedestrianNetwork {
  readonly hasAuthoredData: boolean;
  readonly pathCount: number;
  readonly plazaCount: number;
  inCore(x: number, z: number): boolean;
  spawnNear(x: number, z: number, radius: number, rng: () => number): PedestrianSpawn | null;
  advanceOnPath(
    pathId: string,
    distance: number,
    direction: 1 | -1,
    lateral: number,
    step: number,
  ): PathPose | null;
  randomPlazaTarget(plazaId: string, fromX: number, fromZ: number, rng: () => number): Vec2 | null;
}

interface PathRecord {
  id: string;
  points: Vec2[];
  width: number;
  cumulative: number[];
  length: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface PlazaRecord {
  id: string;
  outline: Vec2[];
  holes: Vec2[][];
  cx: number;
  cz: number;
  radius: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function dedupePoints(points: readonly Vec2[]): Vec2[] {
  const clean: Vec2[] = [];
  for (const point of points) {
    const last = clean[clean.length - 1];
    if (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) > 0.01) clean.push(point);
  }
  return clean;
}

function makePath(id: string, sourcePoints: readonly Vec2[], width: number): PathRecord | null {
  const points = dedupePoints(sourcePoints);
  if (points.length < 2) return null;
  const cumulative = [0];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point[0]);
    maxX = Math.max(maxX, point[0]);
    minZ = Math.min(minZ, point[1]);
    maxZ = Math.max(maxZ, point[1]);
  }
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]!;
    const b = points[i + 1]!;
    cumulative.push(cumulative[i]! + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const length = cumulative[cumulative.length - 1] ?? 0;
  if (length < MIN_PATH_LENGTH) return null;
  return { id, points, width, cumulative, length, minX, maxX, minZ, maxZ };
}

function makePlaza(id: string, outline: readonly Vec2[], holes: readonly (readonly Vec2[])[] | undefined): PlazaRecord | null {
  if (outline.length < 3) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let cx = 0;
  let cz = 0;
  for (const point of outline) {
    cx += point[0];
    cz += point[1];
    minX = Math.min(minX, point[0]);
    maxX = Math.max(maxX, point[0]);
    minZ = Math.min(minZ, point[1]);
    maxZ = Math.max(maxZ, point[1]);
  }
  cx /= outline.length;
  cz /= outline.length;
  let radius = 0;
  for (const point of outline) radius = Math.max(radius, Math.hypot(point[0] - cx, point[1] - cz));
  return {
    id,
    outline: [...outline],
    holes: (holes ?? []).filter((hole) => hole.length >= 3).map((hole) => [...hole]),
    cx,
    cz,
    radius,
    minX,
    maxX,
    minZ,
    maxZ,
  };
}

function polylineDistanceToPoint(path: PathRecord, x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < path.points.length - 1; i += 1) {
    const a = path.points[i]!;
    const b = path.points[i + 1]!;
    const close = closestPointOnSegment(x, z, a[0], a[1], b[0], b[1]);
    best = Math.min(best, close.d2);
  }
  return Math.sqrt(best);
}

function poseOnPath(path: PathRecord, distance: number, direction: 1 | -1, lateral: number): PathPose {
  const clamped = Math.min(Math.max(distance, 0), path.length);
  let segment = 0;
  while (segment < path.points.length - 2 && clamped > path.cumulative[segment + 1]!) segment += 1;
  const a = path.points[segment]!;
  const b = path.points[segment + 1]!;
  const segmentStart = path.cumulative[segment]!;
  const segmentLength = Math.max(0.0001, (path.cumulative[segment + 1]! ?? segmentStart) - segmentStart);
  const t = Math.min(Math.max((clamped - segmentStart) / segmentLength, 0), 1);
  const tangentX = (b[0] - a[0]) / segmentLength;
  const tangentZ = (b[1] - a[1]) / segmentLength;
  const normalX = -tangentZ;
  const normalZ = tangentX;
  return {
    x: a[0] + (b[0] - a[0]) * t + normalX * lateral,
    z: a[1] + (b[1] - a[1]) * t + normalZ * lateral,
    heading: Math.atan2(tangentX * direction, tangentZ * direction),
    distance: clamped,
    direction,
  };
}

function insidePlaza(plaza: PlazaRecord, x: number, z: number): boolean {
  if (!pointInPolygon(x, z, plaza.outline)) return false;
  for (const hole of plaza.holes) {
    if (pointInPolygon(x, z, hole)) return false;
  }
  return true;
}

function samplePlazaPoint(plaza: PlazaRecord, rng: () => number): Vec2 | null {
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const x = plaza.minX + rng() * (plaza.maxX - plaza.minX);
    const z = plaza.minZ + rng() * (plaza.maxZ - plaza.minZ);
    if (insidePlaza(plaza, x, z)) return [x, z];
  }
  return insidePlaza(plaza, plaza.cx, plaza.cz) ? [plaza.cx, plaza.cz] : null;
}

function plazaSegmentInside(plaza: PlazaRecord, ax: number, az: number, bx: number, bz: number): boolean {
  for (let step = 0; step <= 6; step += 1) {
    const t = step / 6;
    if (!insidePlaza(plaza, ax + (bx - ax) * t, az + (bz - az) * t)) return false;
  }
  return true;
}

export function createPedestrianNetwork(world: GameplayWorld, options: PedestrianNetworkOptions = {}): PedestrianNetwork {
  const rotunda = world.landmarks.find((landmark) => landmark.id === "rotunda");
  const coreCenter = options.coreCenter ?? rotunda?.position ?? ([0, 0] as Vec2);
  const coreRadius = options.coreRadius ?? DEFAULT_CORE_RADIUS;
  const authoredPaths = (world.lines ?? []).filter((line) => line.kind === "path" && line.points.length >= 2);
  const authoredPlazas = world.areas.filter((area) => area.kind === "plaza" && area.outline.length >= 3);

  const paths: PathRecord[] = [];
  for (const line of authoredPaths) {
    const path = makePath(line.id, line.points, line.width);
    if (!path) continue;
    const corePath = polylineDistanceToPoint(path, coreCenter[0], coreCenter[1]) <= coreRadius;
    if (corePath || OUTER_CORRIDOR_PATH_IDS.has(line.id) || BOUNDED_RESIDENTIAL_CONNECTOR_PATH_IDS.has(line.id)) {
      paths.push(path);
    }
  }

  const plazas: PlazaRecord[] = [];
  for (const area of authoredPlazas) {
    const plaza = makePlaza(area.id, area.outline, area.holes);
    if (!plaza) continue;
    if (Math.hypot(plaza.cx - coreCenter[0], plaza.cz - coreCenter[1]) - plaza.radius <= coreRadius) plazas.push(plaza);
  }

  const pathById = new Map(paths.map((path) => [path.id, path] as const));
  const plazaById = new Map(plazas.map((plaza) => [plaza.id, plaza] as const));

  function randomPlazaTarget(plazaId: string, fromX: number, fromZ: number, rng: () => number): Vec2 | null {
    const plaza = plazaById.get(plazaId);
    if (!plaza) return null;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const target = samplePlazaPoint(plaza, rng);
      if (target && plazaSegmentInside(plaza, fromX, fromZ, target[0], target[1])) return target;
    }
    return null;
  }

  return {
    hasAuthoredData: authoredPaths.length > 0 || authoredPlazas.length > 0,
    pathCount: paths.length,
    plazaCount: plazas.length,

    inCore(x, z) {
      return Math.hypot(x - coreCenter[0], z - coreCenter[1]) <= coreRadius;
    },

    spawnNear(x, z, radius, rng) {
      type Candidate =
        | { kind: "path"; path: PathRecord; distance: number; x: number; z: number; weight: number }
        | { kind: "plaza"; plaza: PlazaRecord; weight: number };
      const candidates: Candidate[] = [];
      for (const path of paths) {
        if (x + radius < path.minX || x - radius > path.maxX || z + radius < path.minZ || z - radius > path.maxZ) continue;
        for (let segment = 0; segment < path.points.length - 1; segment += 1) {
          const a = path.points[segment]!;
          const b = path.points[segment + 1]!;
          const segmentLength = Math.hypot(b[0] - a[0], b[1] - a[1]);
          const divisions = Math.max(1, Math.ceil(segmentLength / PATH_STATION_SPACING));
          for (let division = 0; division <= divisions; division += 1) {
            const t = division / divisions;
            const px = a[0] + (b[0] - a[0]) * t;
            const pz = a[1] + (b[1] - a[1]) * t;
            if (Math.hypot(px - x, pz - z) > radius) continue;
            candidates.push({
              kind: "path",
              path,
              distance: path.cumulative[segment]! + segmentLength * t,
              x: px,
              z: pz,
              weight: 1,
            });
          }
        }
      }
      for (const plaza of plazas) {
        if (Math.hypot(plaza.cx - x, plaza.cz - z) - plaza.radius <= radius) {
          candidates.push({ kind: "plaza", plaza, weight: PLAZA_CANDIDATE_WEIGHT });
        }
      }
      if (candidates.length === 0) return null;
      const totalWeight = candidates.reduce((sum, candidate) => sum + candidate.weight, 0);
      let pick = rng() * totalWeight;
      let chosen = candidates[candidates.length - 1]!;
      for (const candidate of candidates) {
        pick -= candidate.weight;
        if (pick <= 0) {
          chosen = candidate;
          break;
        }
      }
      if (chosen.kind === "plaza") {
        const point = samplePlazaPoint(chosen.plaza, rng);
        return point ? { surface: "plaza", plazaId: chosen.plaza.id, x: point[0], z: point[1] } : null;
      }
      const lateralRoom = Math.max(0, Math.min(chosen.path.width / 2 - 0.25, 0.9));
      const lateral = lateralRoom === 0 ? 0 : (rng() * 2 - 1) * lateralRoom;
      const direction = rng() < 0.5 ? -1 : 1;
      const pose = poseOnPath(chosen.path, chosen.distance, direction, lateral);
      return {
        surface: "path",
        pathId: chosen.path.id,
        distance: chosen.distance,
        direction,
        lateral,
        x: pose.x,
        z: pose.z,
      };
    },

    advanceOnPath(pathId, distance, direction, lateral, step) {
      const path = pathById.get(pathId);
      if (!path || path.length <= 0) return null;
      let nextDistance = distance + direction * step;
      let nextDirection = direction;
      if (nextDistance > path.length) {
        nextDistance = Math.max(0, path.length - (nextDistance - path.length));
        nextDirection = -1;
      } else if (nextDistance < 0) {
        nextDistance = Math.min(path.length, -nextDistance);
        nextDirection = 1;
      }
      return poseOnPath(path, nextDistance, nextDirection, lateral);
    },

    randomPlazaTarget,
  };
}
