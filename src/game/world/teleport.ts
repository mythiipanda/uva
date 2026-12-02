import type { WorldCollisionSystem } from "./collision";
import type { Vec2, WorldBuilding, WorldLandmark, WorldSnapshot } from "@/types/world";
import { DEFAULT_TUNING } from "../player/movement";
import { createFrontageIndex } from "./frontage";
import { closestPointOnSegment, ensureCCW, pointInPolygon, polygonCentroid, simplifyRing } from "./geo";
import { axisYaw, lawnAxis, pavilionSpecs } from "./lawn";
import { createTerrainSampler, measureTerrainPad, type TerrainSampler } from "./terrain-sampler";

export interface TeleportDestination {
  x: number;
  z: number;
  yaw: number;
  targetX: number;
  targetZ: number;
  arrivalOffset: number;
  groundY: number;
}

export interface TeleportPlanner {
  destinationFor(landmarkId: string, currentYaw?: number): TeleportDestination | null;
}

interface WalkSegment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  width: number;
  road: boolean;
  stamp: number;
}

interface Candidate {
  x: number;
  z: number;
  preferenceBonus: number;
}

interface EntranceHint {
  x: number;
  z: number;
  angle: number;
  distance: number;
}

interface AreaInfo {
  outline: Vec2[];
  holes: Vec2[][];
  kind: WorldSnapshot["areas"][number]["kind"];
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

interface MassingVolume {
  id: string;
  points: Vec2[];
  holes: Vec2[][];
  bottomY: number;
  topY: number;
  standoff: number;
  cx: number;
  cz: number;
  radius: number;
}

interface ArrivalAssessment {
  x: number;
  z: number;
  groundY: number;
}

const PLAYER_RADIUS = DEFAULT_TUNING.radius;
const PLAYER_HEIGHT = DEFAULT_TUNING.height;
const ARRIVAL_RADIUS = PLAYER_RADIUS + 0.24;
const HEAD_CLEARANCE = 0.3;
const GROUND_PROBE_HEIGHT = 80;
const GROUND_TOLERANCE = 0.05;
const BOUNDS_MARGIN = 8;
const WALK_CELL_SIZE = 64;
const WALK_QUERY_RADIUS = 9;
const RING_RADII = [3, 5, 7, 9, 12, 15, 18, 22, 26, 31, 36, 42, 50, 60, 75, 90, 110, 130, 155, 180, 210, 240];

const PAVILION_CHARACTERS: Record<string, { order: "temple" | "gallery" | "arcade"; width: number; depth: number }> = {
  "pavilion-i": { order: "temple", width: 15.8, depth: 12.6 },
  "pavilion-ii": { order: "temple", width: 14.6, depth: 12.2 },
  "pavilion-iii": { order: "temple", width: 15.4, depth: 12.4 },
  "pavilion-iv": { order: "temple", width: 15.2, depth: 12.4 },
  "pavilion-v": { order: "gallery", width: 15.7, depth: 12.8 },
  "pavilion-vi": { order: "temple", width: 15.1, depth: 12.5 },
  "pavilion-vii": { order: "arcade", width: 18.4, depth: 13.8 },
  "pavilion-viii": { order: "temple", width: 15.5, depth: 12.8 },
  "pavilion-ix": { order: "gallery", width: 15.2, depth: 12.3 },
  "pavilion-x": { order: "temple", width: 16.1, depth: 13.0 },
};

function yawToward(fromX: number, fromZ: number, toX: number, toZ: number, fallback: number): number {
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  if (Math.hypot(dx, dz) < 1) return fallback;
  return Math.atan2(-dx, -dz);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function orientedPoint(cx: number, cz: number, yaw: number, x: number, z: number): Vec2 {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return [cx + cos * x + sin * z, cz - sin * x + cos * z];
}

function orientedBoxRing(cx: number, cz: number, yaw: number, centerX: number, centerZ: number, width: number, depth: number): Vec2[] {
  const ring: Vec2[] = [];
  for (const [x, z] of [
    [-width / 2, -depth / 2],
    [width / 2, -depth / 2],
    [width / 2, depth / 2],
    [-width / 2, depth / 2],
  ] as const) {
    ring.push(orientedPoint(cx, cz, yaw, centerX + x, centerZ + z));
  }
  return ring;
}

function ellipseRing(cx: number, cz: number, radiusX: number, radiusZ: number, sides: number): Vec2[] {
  const ring: Vec2[] = [];
  for (let i = 0; i < sides; i += 1) {
    const angle = (i / sides) * Math.PI * 2;
    ring.push([cx + Math.cos(angle) * radiusX, cz + Math.sin(angle) * radiusZ]);
  }
  return ring;
}

function makeVolume(id: string, points: Vec2[], bottomY: number, topY: number, standoff: number, holes: Vec2[][] = []): MassingVolume {
  const [cx, cz] = polygonCentroid(points);
  let radius = 0;
  for (const point of points) {
    radius = Math.max(radius, Math.hypot(point[0] - cx, point[1] - cz));
  }
  return { id, points, holes, bottomY, topY, standoff, cx, cz, radius };
}

function ringDistance(x: number, z: number, ring: readonly Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    best = Math.min(best, closestPointOnSegment(x, z, a[0], a[1], b[0], b[1]).d2);
  }
  return Math.sqrt(best);
}

function massingDistance(volume: MassingVolume, x: number, z: number): number {
  if (Math.hypot(x - volume.cx, z - volume.cz) > volume.radius + 8) {
    return Math.hypot(x - volume.cx, z - volume.cz) - volume.radius;
  }
  for (const hole of volume.holes) {
    if (pointInPolygon(x, z, hole)) return ringDistance(x, z, hole);
  }
  if (pointInPolygon(x, z, volume.points)) return 0;
  return ringDistance(x, z, volume.points);
}

function rangesOverlap(bottomA: number, topA: number, bottomB: number, topB: number): boolean {
  return bottomA < topB && topA > bottomB;
}

function angularDifference(a: number, b: number): number {
  return Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
}

function approximateHalfWidth(ring: readonly Vec2[]): number {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const point of ring) {
    minX = Math.min(minX, point[0]);
    maxX = Math.max(maxX, point[0]);
    minZ = Math.min(minZ, point[1]);
    maxZ = Math.max(maxZ, point[1]);
  }
  return Math.max(maxX - minX, maxZ - minZ) / 2;
}

function areaBounds(outline: readonly Vec2[]): { minX: number; minZ: number; maxX: number; maxZ: number } {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const point of outline) {
    minX = Math.min(minX, point[0]);
    minZ = Math.min(minZ, point[1]);
    maxX = Math.max(maxX, point[0]);
    maxZ = Math.max(maxZ, point[1]);
  }
  return { minX, minZ, maxX, maxZ };
}

function insideArea(area: AreaInfo, x: number, z: number): boolean {
  if (x < area.minX || x > area.maxX || z < area.minZ || z > area.maxZ) return false;
  if (!pointInPolygon(x, z, area.outline)) return false;
  for (const hole of area.holes) {
    if (pointInPolygon(x, z, hole)) return false;
  }
  return true;
}

function padMeasure(terrain: TerrainSampler, building: WorldBuilding | undefined, x: number, z: number): { base: number; skirtDepth: number } {
  return building ? measureTerrainPad(terrain, ensureCCW(building.footprint)) : { base: terrain.sampleHeight(x, z), skirtDepth: 1.6 };
}

function buildMassingVolumes(world: WorldSnapshot, terrain: TerrainSampler): MassingVolume[] {
  const volumes: MassingVolume[] = [];
  const landmarks = new Map(world.landmarks.map((landmark) => [landmark.id, landmark]));
  const buildings = new Map<string, WorldBuilding>();
  for (const building of world.buildings) {
    if (building.landmarkId) buildings.set(building.landmarkId, building);
  }
  const axis = lawnAxis(world);

  if (axis) {
    for (const spec of pavilionSpecs(world, axis)) {
      const character = PAVILION_CHARACTERS[spec.id] ?? { order: "temple" as const, width: 15.2, depth: 12.4 };
      const measuredW = spec.maxT - spec.minT;
      const measuredD = spec.backL - spec.frontL;
      const width = clamp(Number.isFinite(measuredW) ? measuredW : character.width, character.width - 1.2, character.width + 1.2);
      const depth = clamp(Number.isFinite(measuredD) ? measuredD : character.depth, character.depth - 1.0, character.depth + 1.0);
      const faceX = spec.side * axis.dz;
      const faceZ = -spec.side * axis.dx;
      const yaw = Math.atan2(faceX, faceZ);
      const back = -depth / 2 - 0.45;
      const front = depth / 2 + 4.25;
      const centerZ = (back + front) / 2;
      const base = terrain.sampleHeight(spec.cx, spec.cz);
      const height = clamp(spec.height, 8.8, character.order === "arcade" ? 10.9 : 11.4) + 3.2;
      volumes.push(makeVolume(
        spec.id,
        orientedBoxRing(spec.cx, spec.cz, yaw, 0, centerZ, width + 0.9, front - back),
        base - 1.8,
        base + height,
        2.2,
      ));
    }
  }

  const rotunda = landmarks.get("rotunda");
  if (rotunda) {
    const building = buildings.get("rotunda");
    const [cx, cz] = rotunda.position;
    const pad = padMeasure(terrain, building, cx, cz);
    const base = pad.base;
    volumes.push(makeVolume("rotunda-terrace", ellipseRing(cx, cz, 14.35, 14.35, 40), base - Math.max(2.1, pad.skirtDepth), base + 21.5, 3.5));
    if (axis) {
      volumes.push(makeVolume(
        "rotunda-portico",
        orientedBoxRing(cx, cz, axisYaw(axis), 0, 15.1, 17.8, 8.4),
        base - 0.4,
        base + 14.2,
        2.5,
      ));
    }
  }

  const cabell = landmarks.get("old-cabell-hall");
  if (cabell && axis) {
    const building = buildings.get("old-cabell-hall");
    const [cx, cz] = cabell.position;
    const pad = padMeasure(terrain, building, cx, cz);
    const base = pad.base;
    const yaw = axisYaw(axis) + Math.PI;
    volumes.push(makeVolume(
      "old-cabell-front",
      orientedBoxRing(cx, cz, yaw, 0, 2.7, 69, 26.6),
      base - pad.skirtDepth,
      base + 14.3,
      3,
    ));
    volumes.push(makeVolume(
      "old-cabell-rear",
      orientedBoxRing(cx, cz, yaw, 0, -18.3, 35.5, 23.2),
      base - pad.skirtDepth,
      base + 15.2,
      2,
    ));
  }

  const shannon = landmarks.get("shannon-library");
  if (shannon) {
    const building = buildings.get("shannon-library");
    const [cx, cz] = building ? polygonCentroid(building.footprint) : shannon.position;
    const pad = padMeasure(terrain, building, cx, cz);
    const base = pad.base;
    volumes.push(makeVolume(
      "shannon-library",
      orientedBoxRing(cx, cz, 0, 0, 2.05, 46.8, 34.9),
      base - pad.skirtDepth,
      base + 20.5,
      3.5,
    ));
  }

  const arena = landmarks.get("john-paul-jones-arena");
  if (arena) {
    const building = buildings.get("john-paul-jones-arena");
    const [cx, cz] = building ? polygonCentroid(building.footprint) : arena.position;
    const pad = padMeasure(terrain, building, cx, cz);
    const base = pad.base;
    volumes.push(makeVolume("john-paul-jones-arena", ellipseRing(cx, cz, 60.8, 60.8, 48), base - pad.skirtDepth, base + 41, 4.5));
  }

  const stadium = landmarks.get("scott-stadium");
  if (stadium) {
    const [cx, cz] = stadium.position;
    const base = terrain.sampleHeight(cx, cz);
    volumes.push(makeVolume("scott-stadium", ellipseRing(cx, cz, 139.5, 96.5, 64), base - 1.2, base + 20.5, 6));
  }

  const bridge = landmarks.get("beta-bridge");
  if (bridge) {
    const [cx, cz] = bridge.position;
    const base = terrain.sampleHeight(cx, cz);
    volumes.push(makeVolume("beta-bridge-deck", orientedBoxRing(cx, cz, 0, 0, 0, 26.5, 7.4), base + 1.5, base + 3.3, 1.2));
    for (const side of [-1, 1]) {
      volumes.push(makeVolume(
        `beta-bridge-abutment-${side}`,
        orientedBoxRing(cx, cz, 0, side * 13.5, 0, 4.4, 9.4),
        base - 0.5,
        base + 2.1,
        1,
      ));
    }
  }

  return volumes;
}

export function createTeleportPlanner(world: WorldSnapshot, collision: WorldCollisionSystem): TeleportPlanner {
  const terrain = createTerrainSampler(world.terrain);
  const massingVolumes = buildMassingVolumes(world, terrain);
  const frontage = createFrontageIndex(world);
  const axis = lawnAxis(world);
  const pavilions = new Map(axis ? pavilionSpecs(world, axis).map((spec) => [spec.id, spec]) : []);
  const buildingsByLandmark = new Map<string, WorldBuilding>();
  for (const building of world.buildings) {
    if (building.landmarkId) buildingsByLandmark.set(building.landmarkId, building);
  }
  const walkGrid = new Map<string, WalkSegment[]>();
  let walkStamp = 0;

  const insertWalkSegment = (segment: WalkSegment): void => {
    const minX = Math.min(segment.ax, segment.bx);
    const maxX = Math.max(segment.ax, segment.bx);
    const minZ = Math.min(segment.az, segment.bz);
    const maxZ = Math.max(segment.az, segment.bz);
    const minCX = Math.floor(minX / WALK_CELL_SIZE);
    const maxCX = Math.floor(maxX / WALK_CELL_SIZE);
    const minCZ = Math.floor(minZ / WALK_CELL_SIZE);
    const maxCZ = Math.floor(maxZ / WALK_CELL_SIZE);
    for (let cx = minCX; cx <= maxCX; cx += 1) {
      for (let cz = minCZ; cz <= maxCZ; cz += 1) {
        const key = `${cx},${cz}`;
        let bucket = walkGrid.get(key);
        if (!bucket) {
          bucket = [];
          walkGrid.set(key, bucket);
        }
        bucket.push(segment);
      }
    }
  };

  for (const line of world.lines) {
    if (line.kind !== "road" && line.kind !== "path") continue;
    for (let i = 0; i < line.points.length - 1; i += 1) {
      const a = line.points[i]!;
      const b = line.points[i + 1]!;
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-5) continue;
      const segment: WalkSegment = { ax: a[0], az: a[1], bx: b[0], bz: b[1], width: line.width, road: line.kind === "road", stamp: -1 };
      insertWalkSegment(segment);
    }
  }

  const entrances = world.points.filter((point) => point.kind === "entrance");
  const areas: AreaInfo[] = world.areas.map((area) => ({
    outline: area.outline,
    holes: area.holes ?? [],
    kind: area.kind,
    ...areaBounds(area.outline),
  }));

  const inBounds = (x: number, z: number): boolean =>
    x >= world.bounds.minX + BOUNDS_MARGIN &&
    x <= world.bounds.maxX - BOUNDS_MARGIN &&
    z >= world.bounds.minZ + BOUNDS_MARGIN &&
    z <= world.bounds.maxZ - BOUNDS_MARGIN;

  const isWater = (x: number, z: number): boolean => {
    for (const area of areas) {
      if (area.kind === "water" && insideArea(area, x, z)) return true;
    }
    return false;
  };

  const massingBlocked = (x: number, z: number, bottomY: number, topY: number): boolean => {
    const groundY = bottomY - 0.03;
    for (const volume of massingVolumes) {
      if (massingDistance(volume, x, z) >= ARRIVAL_RADIUS + volume.standoff) continue;
      if (rangesOverlap(bottomY, topY, volume.bottomY, volume.topY)) return true;
      if (volume.bottomY > groundY + 0.25 && volume.bottomY < groundY + 4.5) return true;
    }
    return false;
  };

  const assessUncached = (x: number, z: number): ArrivalAssessment | null => {
    if (!inBounds(x, z) || isWater(x, z)) return null;
    const terrainY = terrain.sampleHeight(x, z);
    const groundY = collision.raycastDown(x, z, terrainY + GROUND_PROBE_HEIGHT);
    if (groundY === null || Math.abs(groundY - terrainY) > GROUND_TOLERANCE) return null;
    if (collision.resolveCircle(x, z, ARRIVAL_RADIUS, groundY).length > 0) return null;
    const capsuleBottom = groundY + 0.03;
    const capsuleTop = groundY + PLAYER_HEIGHT + HEAD_CLEARANCE;
    if (collision.resolveCapsule(x, z, ARRIVAL_RADIUS, capsuleBottom, capsuleTop).length > 0) return null;
    if (massingBlocked(x, z, capsuleBottom, capsuleTop)) return null;
    return { x, z, groundY };
  };

  const assessmentCache = new Map<string, ArrivalAssessment | null>();
  const assess = (x: number, z: number): ArrivalAssessment | null => {
    const key = `${Math.round(x * 100)},${Math.round(z * 100)}`;
    if (!assessmentCache.has(key)) assessmentCache.set(key, assessUncached(x, z));
    return assessmentCache.get(key) ?? null;
  };

  const walkwayInfo = (x: number, z: number): { distance: number; road: boolean } => {
    let best = Infinity;
    let road = false;
    walkStamp += 1;
    const minCX = Math.floor((x - WALK_QUERY_RADIUS) / WALK_CELL_SIZE);
    const maxCX = Math.floor((x + WALK_QUERY_RADIUS) / WALK_CELL_SIZE);
    const minCZ = Math.floor((z - WALK_QUERY_RADIUS) / WALK_CELL_SIZE);
    const maxCZ = Math.floor((z + WALK_QUERY_RADIUS) / WALK_CELL_SIZE);
    for (let cx = minCX; cx <= maxCX; cx += 1) {
      for (let cz = minCZ; cz <= maxCZ; cz += 1) {
        const bucket = walkGrid.get(`${cx},${cz}`);
        if (!bucket) continue;
        for (const segment of bucket) {
          if (segment.stamp === walkStamp) continue;
          segment.stamp = walkStamp;
          const close = closestPointOnSegment(x, z, segment.ax, segment.az, segment.bx, segment.bz);
          const distance = Math.max(0, Math.sqrt(close.d2) - segment.width / 2);
          if (distance < best) {
            best = distance;
            road = segment.road;
          }
        }
      }
    }
    return { distance: best, road };
  };

  const areaPenalty = (x: number, z: number): number => {
    let penalty = 0;
    for (const area of areas) {
      if (!insideArea(area, x, z)) continue;
      if (area.kind === "water") return 1000;
      if (area.kind === "construction") penalty += 18;
      else if (area.kind === "parking") penalty += 10;
      else if (area.kind === "wood") penalty += 3;
      else if (area.kind === "grass" || area.kind === "plaza" || area.kind === "sports") penalty -= 2;
    }
    return penalty;
  };

  const frontDirectionFor = (landmarkId: string): Vec2 | null => {
    if (landmarkId === "rotunda" && axis) return [axis.dx, axis.dz];
    if (landmarkId === "old-cabell-hall" && axis) return [-axis.dx, -axis.dz];
    if (landmarkId === "shannon-library" || landmarkId === "john-paul-jones-arena") return [0, 1];
    const pavilion = pavilions.get(landmarkId);
    if (pavilion && axis) return [pavilion.side * axis.dz, -pavilion.side * axis.dx];
    return null;
  };

  const entranceHints = (targetX: number, targetZ: number, landmarkId: string): EntranceHint[] => {
    const hints: EntranceHint[] = [];
    for (const entrance of entrances) {
      const ex = entrance.position[0];
      const ez = entrance.position[1];
      const dx = ex - targetX;
      const dz = ez - targetZ;
      const distance = Math.hypot(dx, dz);
      if (distance > 60) continue;
      hints.push({ x: ex, z: ez, angle: Math.atan2(dz, dx), distance });
    }
    const front = frontDirectionFor(landmarkId);
    if (front) {
      const distance = landmarkId.startsWith("pavilion-")
        ? 16
        : landmarkId === "john-paul-jones-arena"
          ? 70
          : landmarkId === "shannon-library"
            ? 25
            : 24;
      hints.push({
        x: targetX + front[0] * distance,
        z: targetZ + front[1] * distance,
        angle: Math.atan2(front[1], front[0]),
        distance,
      });
    }
    return hints;
  };

  const entrancePreference = (x: number, z: number, targetX: number, targetZ: number, hints: readonly EntranceHint[]): number => {
    let bonus = 0;
    const candidateDistance = Math.hypot(x - targetX, z - targetZ);
    const candidateAngle = Math.atan2(z - targetZ, x - targetX);
    for (const hint of hints) {
      const proximity = Math.hypot(x - hint.x, z - hint.z);
      if (proximity < 2.2) bonus = Math.max(bonus, 5);
      else if (proximity < 5) bonus = Math.max(bonus, 2.5);
      if (candidateDistance > 2 && hint.distance > 2) {
        const alignment = angularDifference(candidateAngle, hint.angle);
        if (alignment < 0.48) bonus = Math.max(bonus, 3.5 * (1 - alignment / 0.48));
      }
    }
    return Math.min(7, bonus);
  };

  const scoreCandidate = (candidate: Candidate, targetX: number, targetZ: number, hints: readonly EntranceHint[]): number => {
    const distance = Math.hypot(candidate.x - targetX, candidate.z - targetZ);
    const walkway = walkwayInfo(candidate.x, candidate.z);
    let walkwayBonus = 0;
    if (walkway.distance < 2.5) walkwayBonus = walkway.road ? 3.5 : 7;
    else if (walkway.distance < 5) walkwayBonus = walkway.road ? 2 : 4;
    else if (walkway.distance < 8) walkwayBonus = walkway.road ? 0.75 : 1.5;
    return distance + areaPenalty(candidate.x, candidate.z) - walkwayBonus - entrancePreference(candidate.x, candidate.z, targetX, targetZ, hints) - candidate.preferenceBonus;
  };

  const hasOverrideMassing = (landmarkId: string): boolean =>
    massingVolumes.some((volume) => volume.id === landmarkId || volume.id.startsWith(`${landmarkId}-`));

  const addFrontageCandidates = (landmarkId: string, candidates: Candidate[]): void => {
    if (hasOverrideMassing(landmarkId)) return;
    const building = buildingsByLandmark.get(landmarkId);
    if (!building) return;
    const sourceRing = ensureCCW(building.footprint);
    const epsilon = Math.min(0.5, Math.max(0.15, approximateHalfWidth(sourceRing) * 0.04));
    const ring = ensureCCW(simplifyRing(sourceRing, epsilon));
    if (ring.length < 3) return;
    const edgeIndex = frontage.chooseEdgeIndex(ring);
    if (edgeIndex === undefined) return;
    const a = ring[edgeIndex]!;
    const b = ring[(edgeIndex + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length < 1) return;
    const ux = dx / length;
    const uz = dz / length;
    const nx = uz;
    const nz = -ux;
    const fractions = length > 30 ? [0.25, 0.5, 0.75] : [0.5];
    for (const fraction of fractions) {
      const edgeX = a[0] + dx * fraction;
      const edgeZ = a[1] + dz * fraction;
      for (const offset of [1.2, 2.8, 5, 8]) {
        const x = edgeX + nx * offset;
        const z = edgeZ + nz * offset;
        if (assess(x, z)) candidates.push({ x, z, preferenceBonus: 4.5 });
      }
    }
  };

  const solve = (targetX: number, targetZ: number, landmarkId: string): ArrivalAssessment | null => {
    const direct = assess(targetX, targetZ);
    if (direct) return direct;

    const hints = entranceHints(targetX, targetZ, landmarkId);
    const candidates: Candidate[] = [];
    addFrontageCandidates(landmarkId, candidates);
    for (const entrance of entrances) {
      const ex = entrance.position[0];
      const ez = entrance.position[1];
      if (Math.hypot(ex - targetX, ez - targetZ) > 60) continue;
      for (const radius of [0, 1.5, 3]) {
        const steps = radius === 0 ? 1 : 8;
        for (let i = 0; i < steps; i += 1) {
          const angle = (i / steps) * Math.PI * 2;
          const x = ex + Math.cos(angle) * radius;
          const z = ez + Math.sin(angle) * radius;
          if (assess(x, z)) candidates.push({ x, z, preferenceBonus: 6 });
        }
      }
    }

    const sampleRing = (radius: number): Candidate[] => {
      const ring: Candidate[] = [];
      const steps = Math.max(24, Math.round(radius * 1.4));
      for (let i = 0; i < steps; i += 1) {
        const angle = (i / steps) * Math.PI * 2;
        const x = targetX + Math.cos(angle) * radius;
        const z = targetZ + Math.sin(angle) * radius;
        if (assess(x, z)) ring.push({ x, z, preferenceBonus: 0 });
      }
      return ring;
    };

    let previousRadius = 0;
    for (const radius of RING_RADII) {
      const ring = sampleRing(radius);
      if (ring.length > 0) {
        const step = radius <= 12 ? 1 : 2;
        for (let innerRadius = Math.max(1, previousRadius + step); innerRadius < radius; innerRadius += step) {
          candidates.push(...sampleRing(innerRadius));
        }
        candidates.push(...ring);
        for (let outerRadius = radius + step; outerRadius <= radius + step * 2; outerRadius += step) {
          candidates.push(...sampleRing(outerRadius));
        }
        break;
      }
      previousRadius = radius;
    }

    let best: Candidate | null = null;
    let bestScore = Infinity;
    let bestAssessment: ArrivalAssessment | null = null;
    for (const candidate of candidates) {
      const assessment = assess(candidate.x, candidate.z);
      if (!assessment) continue;
      const score = scoreCandidate(candidate, targetX, targetZ, hints);
      if (score < bestScore) {
        best = candidate;
        bestScore = score;
        bestAssessment = assessment;
      }
    }
    return best && bestAssessment ? { x: best.x, z: best.z, groundY: bestAssessment.groundY } : null;
  };

  return {
    destinationFor(landmarkId: string, currentYaw = 0): TeleportDestination | null {
      const landmark: WorldLandmark | undefined = world.landmarks.find((item) => item.id === landmarkId);
      if (!landmark) return null;
      const targetX = landmark.position[0];
      const targetZ = landmark.position[1];
      const arrival = solve(targetX, targetZ, landmark.id);
      if (!arrival) return null;
      return {
        x: arrival.x,
        z: arrival.z,
        yaw: yawToward(arrival.x, arrival.z, targetX, targetZ, currentYaw),
        targetX,
        targetZ,
        arrivalOffset: Math.hypot(arrival.x - targetX, arrival.z - targetZ),
        groundY: arrival.groundY,
      };
    },
  };
}
