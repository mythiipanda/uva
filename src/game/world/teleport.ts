import type { WorldCollisionSystem } from "./collision";
import { isUserFacingLandmark } from "./place-presentation";
import type { Vec2, WorldBuilding, WorldLandmark, WorldSnapshot } from "@/types/world";
import { DEFAULT_TUNING } from "../player/movement";
import { createFrontageIndex } from "./frontage";
import { closestPointOnSegment, ensureCCW, pointInPolygon, polygonCentroid, polygonDistance, simplifyRing } from "./geo";
import { axisYaw, lawnAxis, pavilionSpecs } from "./lawn";
import { resolveBuildingHeight } from "./massing";
import { shannonFrontDirection } from "./shannon-orientation";
import { createTerrainSampler, measureTerrainPad, type TerrainSampler } from "./terrain-sampler";

export interface TeleportDestination {
  x: number;
  z: number;
  yaw: number;
  targetX: number;
  targetZ: number;
  aimX: number;
  aimZ: number;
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
  synthetic: boolean;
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

interface TargetMassing {
  shapes: MassingVolume[];
  halfExtent: number;
  height: number;
  maxRadius: number;
  visualStandoff: number;
  visual: boolean;
}

interface DirectionPreference {
  angle: number;
  weight: number;
}

interface ArrivalAssessment {
  x: number;
  z: number;
  groundY: number;
}

interface ArrivalSolution extends ArrivalAssessment {
  aimX: number;
  aimZ: number;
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
const VISUAL_STANDOFF_OVERRIDES: Record<string, number> = {
  rotunda: 4.5,
  "old-cabell-hall": 20,
  "beta-bridge": 0,
};
const NON_VISUAL_MASSING = new Set(["beta-bridge"]);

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

function massingDistance(volume: MassingVolume, x: number, z: number): number {
  return polygonDistance(x, z, volume.points, volume.holes);
}

function targetMassingDistance(target: TargetMassing, x: number, z: number): number {
  let best = Infinity;
  for (const shape of target.shapes) {
    best = Math.min(best, massingDistance(shape, x, z));
  }
  return best;
}

function visualStandoffFor(landmarkId: string, halfExtent: number, height: number): number {
  const override = VISUAL_STANDOFF_OVERRIDES[landmarkId];
  if (override !== undefined) return override;
  const scaleAware = clamp(5 + height * 0.45 + halfExtent * 0.32, 7, 48);
  return halfExtent < 15 ? Math.min(scaleAware, 10) : scaleAware;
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
      const measuredD = (spec.backL - spec.frontL) * spec.side;
      const width = clamp(Number.isFinite(measuredW) ? measuredW : character.width, character.width - 1.2, character.width + 1.2);
      const depth = clamp(Number.isFinite(measuredD) ? measuredD : character.depth, character.depth - 1.0, character.depth + 1.0);
      const faceX = -spec.side * axis.dz;
      const faceZ = spec.side * axis.dx;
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
  const shannonBuilding = buildings.get("shannon-library");
  if (shannon && shannonBuilding?.footprint && shannonBuilding.footprint.length >= 3) {
    const outer = ensureCCW(shannonBuilding.footprint);
    const holes = (shannonBuilding.holes ?? [])
      .filter((hole) => hole.length >= 3)
      .map((hole) => ensureCCW(hole));
    const pad = measureTerrainPad(terrain, outer);
    volumes.push(makeVolume(
      "shannon-library",
      outer,
      pad.base - pad.skirtDepth,
      pad.base + 20.5,
      3.5,
      holes,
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

  const walkwayInfo = (x: number, z: number, queryRadius = WALK_QUERY_RADIUS): { distance: number; road: boolean } => {
    let best = Infinity;
    let road = false;
    walkStamp += 1;
    const minCX = Math.floor((x - queryRadius) / WALK_CELL_SIZE);
    const maxCX = Math.floor((x + queryRadius) / WALK_CELL_SIZE);
    const minCZ = Math.floor((z - queryRadius) / WALK_CELL_SIZE);
    const maxCZ = Math.floor((z + queryRadius) / WALK_CELL_SIZE);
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

  const massingVolumesForLandmark = (landmarkId: string): MassingVolume[] =>
    massingVolumes.filter((volume) =>
      volume.id === landmarkId ||
      volume.id.startsWith(`${landmarkId}-`) ||
      (landmarkId === "old-cabell-hall" && volume.id.startsWith("old-cabell-"))
    );

  const targetMassingCache = new Map<string, TargetMassing | null>();
  const targetMassingFor = (landmarkId: string, targetX: number, targetZ: number): TargetMassing | null => {
    if (targetMassingCache.has(landmarkId)) return targetMassingCache.get(landmarkId) ?? null;
    let shapes = massingVolumesForLandmark(landmarkId);
    if (shapes.length === 0) {
      const building = buildingsByLandmark.get(landmarkId);
      if (building && building.footprint.length >= 3) {
        const outer = ensureCCW(building.footprint);
        const pad = measureTerrainPad(terrain, outer);
        const holes = (building.holes ?? [])
          .filter((hole) => hole.length >= 3)
          .map((hole) => ensureCCW(hole));
        shapes = [makeVolume(
          `building-${landmarkId}`,
          outer,
          pad.base - pad.skirtDepth,
          pad.base + resolveBuildingHeight(building),
          0,
          holes,
        )];
      }
    }
    let target: TargetMassing | null = null;
    if (shapes.length > 0) {
      let halfExtent = 0;
      let height = 1;
      let maxRadius = 1;
      for (const shape of shapes) {
        halfExtent = Math.max(halfExtent, approximateHalfWidth(shape.points));
        height = Math.max(height, shape.topY - shape.bottomY);
        for (const point of shape.points) {
          maxRadius = Math.max(maxRadius, Math.hypot(point[0] - targetX, point[1] - targetZ));
        }
      }
      const visual = !NON_VISUAL_MASSING.has(landmarkId);
      target = {
        shapes,
        halfExtent,
        height,
        maxRadius,
        visualStandoff: visual ? visualStandoffFor(landmarkId, halfExtent, height) : 0,
        visual,
      };
    }
    targetMassingCache.set(landmarkId, target);
    return target;
  };

  const frontDirectionFor = (landmarkId: string): Vec2 | null => {
    if (landmarkId === "rotunda" && axis) return [axis.dx, axis.dz];
    if (landmarkId === "old-cabell-hall" && axis) return [-axis.dx, -axis.dz];
    if (landmarkId === "shannon-library") {
      const building = buildingsByLandmark.get(landmarkId);
      return building ? shannonFrontDirection(building.footprint) : null;
    }
    if (landmarkId === "john-paul-jones-arena" || landmarkId === "scott-stadium") return [0, 1];
    const pavilion = pavilions.get(landmarkId);
    if (pavilion && axis) return [-pavilion.side * axis.dz, pavilion.side * axis.dx];
    return null;
  };

  const entranceHints = (targetX: number, targetZ: number, landmarkId: string, searchRadius = 60): EntranceHint[] => {
    const hints: EntranceHint[] = [];
    for (const entrance of entrances) {
      const ex = entrance.position[0];
      const ez = entrance.position[1];
      const dx = ex - targetX;
      const dz = ez - targetZ;
      const distance = Math.hypot(dx, dz);
      if (distance > searchRadius) continue;
      hints.push({ x: ex, z: ez, angle: Math.atan2(dz, dx), distance, synthetic: false });
    }
    const front = frontDirectionFor(landmarkId);
    if (front) {
      const distance = landmarkId.startsWith("pavilion-")
        ? 16
        : landmarkId === "scott-stadium"
          ? 105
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
        synthetic: true,
      });
    }
    return hints;
  };

  const primaryDirectionFor = (landmarkId: string, hints: readonly EntranceHint[], targetMassing: TargetMassing | null): DirectionPreference | null => {
    const front = frontDirectionFor(landmarkId);
    const weight = targetMassing?.visual ? clamp(14 + targetMassing.visualStandoff * 1.1, 16, 48) : 12;
    if (front) return { angle: Math.atan2(front[1], front[0]), weight };
    const mapped = hints.filter((hint) => !hint.synthetic);
    if (mapped.length === 0) return null;
    const nearest = Math.min(...mapped.map((hint) => hint.distance));
    const close = mapped.filter((hint) => hint.distance <= nearest + Math.max(12, nearest * 0.35));
    let x = 0;
    let z = 0;
    for (const hint of close) {
      const weightForHint = 1 / (hint.distance + 8);
      x += Math.cos(hint.angle) * weightForHint;
      z += Math.sin(hint.angle) * weightForHint;
    }
    if (Math.hypot(x, z) < 1e-4) return { angle: close[0]!.angle, weight };
    return { angle: Math.atan2(z, x), weight };
  };

  const entrancePreference = (x: number, z: number, targetX: number, targetZ: number, hints: readonly EntranceHint[]): number => {
    let bonus = 0;
    const candidateDistance = Math.hypot(x - targetX, z - targetZ);
    const candidateAngle = Math.atan2(z - targetZ, x - targetX);
    for (const hint of hints) {
      const proximity = Math.hypot(x - hint.x, z - hint.z);
      if (!hint.synthetic && proximity < 2.2) bonus = Math.max(bonus, 5);
      else if (!hint.synthetic && proximity < 5) bonus = Math.max(bonus, 2.5);
      if (candidateDistance > 2 && hint.distance > 2) {
        const alignment = angularDifference(candidateAngle, hint.angle);
        if (alignment < 0.48) bonus = Math.max(bonus, 3.5 * (1 - alignment / 0.48));
      }
    }
    return Math.min(7, bonus);
  };

  const scoreCandidate = (
    candidate: Candidate,
    targetX: number,
    targetZ: number,
    hints: readonly EntranceHint[],
    targetMassing: TargetMassing | null,
    primaryDirection: DirectionPreference | null,
  ): number => {
    const distance = Math.hypot(candidate.x - targetX, candidate.z - targetZ);
    const walkwayQueryRadius = targetMassing?.visual ? clamp(10 + targetMassing.visualStandoff * 0.45, 12, 24) : WALK_QUERY_RADIUS;
    const walkway = walkwayInfo(candidate.x, candidate.z, walkwayQueryRadius);
    let walkwayBonus = 0;
    if (walkway.distance < 2.5) walkwayBonus = walkway.road ? 3.5 : 7;
    else if (walkway.distance < 5) walkwayBonus = walkway.road ? 2 : 4;
    else if (walkway.distance < 8) walkwayBonus = walkway.road ? 0.75 : 1.5;
    else if (walkway.distance < walkwayQueryRadius) walkwayBonus = walkway.road ? 0.4 : 0.8;
    let score = distance + areaPenalty(candidate.x, candidate.z) - walkwayBonus - entrancePreference(candidate.x, candidate.z, targetX, targetZ, hints) - candidate.preferenceBonus;
    if (targetMassing?.visual) {
      const clearance = targetMassingDistance(targetMassing, candidate.x, candidate.z);
      const desired = targetMassing.visualStandoff;
      const shortfall = desired - clearance;
      if (shortfall > 0) {
        score += shortfall * clamp(2 + desired / 7, 2.5, 6.5);
      } else {
        score += Math.min(8, -shortfall * 0.18);
      }
      if (primaryDirection && distance > 2) {
        const candidateAngle = Math.atan2(candidate.z - targetZ, candidate.x - targetX);
        score += (angularDifference(candidateAngle, primaryDirection.angle) / Math.PI) * primaryDirection.weight;
      }
    }
    return score;
  };

  const hasOverrideMassing = (landmarkId: string): boolean => massingVolumesForLandmark(landmarkId).length > 0;

  const addFrontageCandidates = (landmarkId: string, candidates: Candidate[], targetMassing: TargetMassing | null): void => {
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
    const standoff = targetMassing?.visual ? targetMassing.visualStandoff : 0;
    const offsets = Array.from(new Set(
      standoff > 0
        ? [1.2, 2.8, 5, 8, standoff * 0.65, standoff, standoff + 4]
        : [1.2, 2.8, 5, 8],
    )).sort((a, b) => a - b);
    for (const fraction of fractions) {
      const edgeX = a[0] + dx * fraction;
      const edgeZ = a[1] + dz * fraction;
      for (const offset of offsets) {
        const x = edgeX + nx * offset;
        const z = edgeZ + nz * offset;
        if (assess(x, z)) candidates.push({ x, z, preferenceBonus: offset >= standoff && standoff > 0 ? 5.5 : 4.5 });
      }
    }
  };

  const addDirectionalCandidates = (
    targetX: number,
    targetZ: number,
    targetMassing: TargetMassing,
    hints: readonly EntranceHint[],
    candidates: Candidate[],
  ): number => {
    if (!targetMassing.visual || targetMassing.visualStandoff <= 0) return 0;
    const desired = targetMassing.visualStandoff;
    const goals = Array.from(new Set([desired * 0.6, desired, desired + 9]));
    const angleSteps = targetMassing.halfExtent > 45 ? 64 : 48;
    const angles: number[] = [];
    for (let i = 0; i < angleSteps; i += 1) angles.push((i / angleSteps) * Math.PI * 2);
    const hintAngles = hints
      .filter((hint) => hint.synthetic || hint.distance < targetMassing.maxRadius + 20)
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 10);
    for (const hint of hintAngles) angles.push(hint.angle);

    const maxRadius = targetMassing.maxRadius + desired + 30;
    const seen = new Set<string>();
    let added = 0;
    for (const angle of angles) {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const crossings: Array<number | null> = goals.map(() => null);
      for (let radius = 2; radius <= maxRadius; radius += 2) {
        const clearance = targetMassingDistance(targetMassing, targetX + cos * radius, targetZ + sin * radius);
        let complete = true;
        for (let i = 0; i < goals.length; i += 1) {
          if (crossings[i] === null && clearance >= goals[i]!) crossings[i] = radius;
          if (crossings[i] === null) complete = false;
        }
        if (complete) break;
      }
      for (let i = 0; i < goals.length; i += 1) {
        const radius = crossings[i];
        if (radius === null || radius === undefined) continue;
        const x = targetX + cos * radius;
        const z = targetZ + sin * radius;
        const key = `${Math.round(x * 2)},${Math.round(z * 2)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (assess(x, z)) {
          candidates.push({ x, z, preferenceBonus: i === 1 ? 2.5 : i === 2 ? 1 : 0 });
          added += 1;
        }
      }
    }
    return added;
  };

  const boundaryRadiusFor = (targetMassing: TargetMassing, targetX: number, targetZ: number, angle: number): number | null => {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const maxRadius = targetMassing.maxRadius + 2;
    for (let radius = 1; radius <= maxRadius; radius += 1) {
      if (targetMassingDistance(targetMassing, targetX + cos * radius, targetZ + sin * radius) > 0.1) return radius;
    }
    return null;
  };

  const aimPointFor = (
    x: number,
    z: number,
    targetX: number,
    targetZ: number,
    targetMassing: TargetMassing | null,
    primaryDirection: DirectionPreference | null,
  ): Vec2 => {
    if (!targetMassing?.visual) return [targetX, targetZ];
    const candidateAngle = Math.atan2(z - targetZ, x - targetX);
    const usePrimary = primaryDirection && angularDifference(candidateAngle, primaryDirection.angle) < 0.55;
    const aimAngle = usePrimary ? primaryDirection.angle : candidateAngle;
    const boundaryRadius = boundaryRadiusFor(targetMassing, targetX, targetZ, aimAngle);
    if (boundaryRadius === null || boundaryRadius < 2) return [targetX, targetZ];
    const facadeRadius = Math.max(1, boundaryRadius - 0.6);
    return [targetX + Math.cos(aimAngle) * facadeRadius, targetZ + Math.sin(aimAngle) * facadeRadius];
  };

  const solve = (targetX: number, targetZ: number, landmarkId: string): ArrivalSolution | null => {
    const targetMassing = targetMassingFor(landmarkId, targetX, targetZ);
    const direct = assess(targetX, targetZ);
    if (direct) return { ...direct, aimX: targetX, aimZ: targetZ };

    const entranceSearchRadius = targetMassing?.visual ? clamp(targetMassing.maxRadius + 10, 60, 90) : 60;
    const hints = entranceHints(targetX, targetZ, landmarkId, entranceSearchRadius);
    const primaryDirection = primaryDirectionFor(landmarkId, hints, targetMassing);
    const candidates: Candidate[] = [];
    addFrontageCandidates(landmarkId, candidates, targetMassing);
    const nearbyEntrances = hints
      .filter((hint) => !hint.synthetic)
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 10);
    for (const entrance of nearbyEntrances) {
      for (const radius of [0, 1.5, 3]) {
        const steps = radius === 0 ? 1 : 8;
        for (let i = 0; i < steps; i += 1) {
          const angle = (i / steps) * Math.PI * 2;
          const x = entrance.x + Math.cos(angle) * radius;
          const z = entrance.z + Math.sin(angle) * radius;
          if (assess(x, z)) candidates.push({ x, z, preferenceBonus: 6 });
        }
      }
    }

    const directionalCount = targetMassing ? addDirectionalCandidates(targetX, targetZ, targetMassing, hints, candidates) : 0;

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

    if (!targetMassing?.visual || directionalCount === 0) {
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
    }

    let best: Candidate | null = null;
    let bestScore = Infinity;
    let bestAssessment: ArrivalAssessment | null = null;
    for (const candidate of candidates) {
      const assessment = assess(candidate.x, candidate.z);
      if (!assessment) continue;
      const score = scoreCandidate(candidate, targetX, targetZ, hints, targetMassing, primaryDirection);
      if (score < bestScore) {
        best = candidate;
        bestScore = score;
        bestAssessment = assessment;
      }
    }
    if (!best || !bestAssessment) return null;
    const [aimX, aimZ] = aimPointFor(best.x, best.z, targetX, targetZ, targetMassing, primaryDirection);
    return { x: best.x, z: best.z, groundY: bestAssessment.groundY, aimX, aimZ };
  };

  const solutionCache = new Map<string, ArrivalSolution | null>();

  return {
    destinationFor(landmarkId: string, currentYaw = 0): TeleportDestination | null {
      const landmark: WorldLandmark | undefined = world.landmarks.find((item) => item.id === landmarkId);
      if (!landmark || !isUserFacingLandmark(landmark)) return null;
      const targetX = landmark.position[0];
      const targetZ = landmark.position[1];
      if (!solutionCache.has(landmarkId)) solutionCache.set(landmarkId, solve(targetX, targetZ, landmark.id));
      const arrival = solutionCache.get(landmarkId) ?? null;
      if (!arrival) return null;
      return {
        x: arrival.x,
        z: arrival.z,
        yaw: yawToward(arrival.x, arrival.z, arrival.aimX, arrival.aimZ, currentYaw),
        targetX,
        targetZ,
        aimX: arrival.aimX,
        aimZ: arrival.aimZ,
        arrivalOffset: Math.hypot(arrival.x - targetX, arrival.z - targetZ),
        groundY: arrival.groundY,
      };
    },
  };
}
