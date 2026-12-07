import type { WorldCollisionSystem } from "./collision";
import { isUserFacingLandmark } from "./place-presentation";
import type { Vec2, WorldBuilding, WorldLandmark, WorldSnapshot } from "@/types/world";
import { DEFAULT_TUNING } from "../player/movement";
import { entranceCirculationScore } from "./entrance-evidence";
import { createFrontageIndex } from "./frontage";
import { closestPointOnSegment, ensureCCW, majorAxis, pointInPolygon, polygonDistance, ringDistance, simplifyRing } from "./geo";
import { lawnAxis, pavilionSpecs } from "./lawn";
import { ATHLETIC_FRONTAGE_HINTS, type AthleticFrontageHint } from "./landmarks/athletic";
import { BETA_BRIDGE_ROAD_CENTER_OFFSET, betaBridgeLocalToWorld, createBetaBridgeLayout } from "./landmarks/beta-bridge-layout";
import { shannonFrontDirection } from "./shannon-orientation";
import { createTerrainSampler } from "./terrain-sampler";
import {
  ARRIVAL_COMPOSITION_TOP_ELEVATION_DEGREES,
  ARRIVAL_FIRST_PERSON_EYE_HEIGHT,
  arrivalFramingPenalty,
  measureArrivalFraming,
} from "./teleport-framing";
import { createTeleportMassingVolumes, teleportMassingVolumesForLandmark, type TeleportMassingVolume } from "./teleport-massing";
import { createViewOccluderIndex } from "./teleport-sightlines";
import {
  arrivalTerrainScorePenalty,
  measureArrivalTerrainStability,
  MAXIMUM_SAFE_ARRIVAL_TERRAIN_SLOPE,
  STEEPEST_REASONABLE_ARRIVAL_SLOPE,
  type ArrivalTerrainStability,
} from "./teleport-terrain";
import {
  CURATED_FRONT_COMPOSITIONS,
  curatedFrontAnchor,
  measureCuratedFrontComposition,
} from "./teleport-front-composition";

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
  priority: number;
  evidence: number;
  facadeDistance: number;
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

type MassingVolume = TeleportMassingVolume;

interface TargetMassing {
  shapes: MassingVolume[];
  halfExtent: number;
  maxRadius: number;
  visualStandoff: number;
  minimumClearance: number;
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
  terrainStability: ArrivalTerrainStability;
}

interface ArrivalSolution extends ArrivalAssessment {
  aimX: number;
  aimZ: number;
}

interface VistaComposition {
  score: number;
  aimX: number;
  aimZ: number;
}

interface NonVisualMassingComposition {
  occlusionSeverity: number;
  broadsideUpperWidth: number;
  endOnSeverity: number;
  verticalReliefSeverity: number;
}

const PLAYER_RADIUS = DEFAULT_TUNING.radius;
const PLAYER_HEIGHT = DEFAULT_TUNING.height;
const ARRIVAL_RADIUS = PLAYER_RADIUS + 0.24;
const HEAD_CLEARANCE = 0.3;
const GROUND_PROBE_HEIGHT = 80;
const GROUND_TOLERANCE = 0.05;
const BOUNDS_MARGIN = 8;
const WALK_CELL_SIZE = 64;
const MASSING_CELL_SIZE = 64;
const WALK_QUERY_RADIUS = 9;
const RING_RADII = [3, 5, 7, 9, 12, 15, 18, 22, 26, 31, 36, 42, 50, 60, 75, 90, 110, 130, 155, 180, 210, 240];
const TERRAIN_REFINEMENT_RADII = [1.2, 2.4, 3.6];
const TERRAIN_REFINEMENT_DIRECTIONS = 8;
const CENTRAL_VIEW_SCORE_PENALTY = 35;
const CANOPY_COMPOSITION_SCORE_PENALTY = 25;
const FOREGROUND_MASSING_SCORE_PENALTY = 24;
const ROAD_FOREGROUND_SCORE_PENALTY = 16;
const FOREGROUND_COMPOSITION_HALF_ANGLE = 32 * Math.PI / 180;
const FOREGROUND_MASSING_RANGE = 42;
const FOREGROUND_MASSING_WIDTH_REFERENCE_ANGLE = 22 * Math.PI / 180;
const FOREGROUND_ARTICULATED_MASSING_SCALE = 0.65;
const CLOSE_FOREGROUND_DOMINANCE_RANGE = 10;
const CLOSE_FOREGROUND_DOMINANCE_BOOST = 1.4;
const CURATED_FRONT_ALIGNMENT_SCORE_PENALTY = 24;
const CURATED_FRONT_STANDOFF_SCORE_PENALTY = 30;
const CURATED_FRONT_LATERAL_SCORE_PENALTY = 34;
const CURATED_FRONT_BACKSIDE_SCORE_PENALTY = 28;
const NON_VISUAL_FOREGROUND_OCCLUSION_SCORE_PENALTY = 30;
const NON_VISUAL_UPPER_SURFACE_VISIBILITY_SCORE_REWARD = 12;
const NON_VISUAL_END_CAP_SCORE_PENALTY = 18;
const NON_VISUAL_VERTICAL_RELIEF_SCORE_PENALTY = 24;
const NON_VISUAL_VERTICAL_RELIEF_GRADE_TOLERANCE = 0.2;
const NON_VISUAL_VERTICAL_RELIEF_REFERENCE_HEIGHT = 2;
const NON_VISUAL_ELONGATED_AXIS_RATIO = 2.5;
const NON_VISUAL_SUPPORT_STACK_TOLERANCE = 0.35;
const NON_VISUAL_SUPPORT_MINIMUM_HEIGHT_GAIN = 0.2;
const NON_VISUAL_OCCLUSION_MINIMUM_WIDTH = 1.5 * Math.PI / 180;
const ROAD_FOREGROUND_SAMPLE_DISTANCES = [2, 4, 6, 9, 12, 16, 20];
const SCENIC_VISTA_MINIMUM_LANDMARK_RADIUS = 100;
const SCENIC_VISTA_DIRECTION_STEPS = 24;
const SCENIC_VISTA_VIEW_DISTANCE = 180;
const SCENIC_VISTA_TERRAIN_SAMPLE_DISTANCES = [15, 25, 40, 65, 95, 130, 170];
const SCENIC_VISTA_WIDTH_REFERENCE_ANGLE = 28 * Math.PI / 180;
const SCENIC_VISTA_MINIMUM_MASSING_OVERLAP_WIDTH = 0.2 * Math.PI / 180;
const SCENIC_VISTA_MASSING_SCORE_PENALTY = 72;
const SCENIC_VISTA_CANOPY_SCORE_PENALTY = 14;
const SCENIC_VISTA_OPENNESS_SCORE_REWARD = 16;
const SCENIC_VISTA_CENTER_ANCHOR_RADIUS_FRACTION = 0.25;
const SCENIC_VISTA_DISTANCE_COST_SCALE = 0.55;
const SCENIC_VISTA_SELF_FOCUS_LANDMARKS = new Set(["observatory-hill"]);
const AUTHORED_SCENIC_VISTA_SKYLINE_TARGETS: Record<string, string> = {
  "observatory-hill": "rotunda",
};
const AUTHORED_SCENIC_VISTA_SKYLINE_ARC = 72 * Math.PI / 180;
const AUTHORED_SCENIC_VISTA_ALIGNMENT_SCORE_PENALTY = 30;
const NON_VISUAL_MASSING = new Set(["beta-bridge"]);
const CURATED_ARRIVAL_POSITIONS: Record<string, readonly Vec2[]> = {
  "beta-bridge": [[126, -461]],
  "mcintire-amphitheatre": [[-212, 180]],
  "scott-stadium": [[-944.2, 357.4]],
  "observatory-hill": [[-1671.54, 338.48]],
};
const CURATED_ARRIVAL_POSITION_PREFERENCE_BONUS = 40;
const SUPPLEMENTAL_FRONTAGE_HINTS: Record<string, readonly AthleticFrontageHint[]> = {
  "davenport-field": [
    {
      id: "southwest-grandstand-apron",
      label: "Southwest grandstand apron by the spectator circulation road",
      direction: [-0.8660254, 0.5],
      distance: 40,
      kind: "primary-entrance",
    },
  ],
  "the-corner": [
    {
      id: "east-pedestrian-frontage",
      label: "East pedestrian frontage on the mapped Corner circulation spine",
      direction: [1, 0],
      distance: 20,
      kind: "primary-entrance",
    },
  ],
  "new-cabell-hall": [
    {
      id: "south-entry-porch",
      label: "South entrance porch and terrace frontage",
      direction: [-0.7165, 0.6975],
      distance: 90,
      kind: "primary-entrance",
    },
  ],
  "fralin-museum": [
    {
      id: "east-neoclassical-front",
      label: "East neoclassical entrance front",
      direction: [0.585, 0.811],
      distance: 37,
      kind: "primary-entrance",
    },
  ],
  "memorial-gymnasium": [
    {
      id: "east-nameless-field-facade",
      label: "East facade facing Nameless Field",
      direction: [1, 0],
      distance: 58,
      kind: "primary-entrance",
    },
  ],
  "mcintire-amphitheatre": [
    {
      id: "stage-overlooking-bowl",
      label: "Audience approach overlooking the curved amphitheatre seating bowl",
      direction: [0, -1],
      distance: 55,
      kind: "primary-entrance",
    },
  ],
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

function visualStandoffFor(height: number): number {
  const topAngle = ARRIVAL_COMPOSITION_TOP_ELEVATION_DEGREES * Math.PI / 180;
  return clamp((height - ARRIVAL_FIRST_PERSON_EYE_HEIGHT) / Math.tan(topAngle), 7, 48);
}

function isScenicVistaLandmark(landmark: WorldLandmark): boolean {
  return landmark.category === "nature" && landmark.radius >= SCENIC_VISTA_MINIMUM_LANDMARK_RADIUS;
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

function segmentsIntersect(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number,
): boolean {
  const abx = bx - ax;
  const abz = bz - az;
  const cdx = dx - cx;
  const cdz = dz - cz;
  const denominator = abx * cdz - abz * cdx;
  if (Math.abs(denominator) < 1e-9) return false;
  const acx = cx - ax;
  const acz = cz - az;
  const t = (acx * cdz - acz * cdx) / denominator;
  const u = (acx * abz - acz * abx) / denominator;
  return t >= -1e-8 && t <= 1 + 1e-8 && u >= -1e-8 && u <= 1 + 1e-8;
}

function ringsOverlap(a: readonly Vec2[], b: readonly Vec2[]): boolean {
  if (a.some(([x, z]) => pointInPolygon(x, z, b))) return true;
  if (b.some(([x, z]) => pointInPolygon(x, z, a))) return true;
  for (let i = 0; i < a.length; i += 1) {
    const a0 = a[i]!;
    const a1 = a[(i + 1) % a.length]!;
    for (let j = 0; j < b.length; j += 1) {
      const b0 = b[j]!;
      const b1 = b[(j + 1) % b.length]!;
      if (segmentsIntersect(a0[0], a0[1], a1[0], a1[1], b0[0], b0[1], b1[0], b1[1])) return true;
    }
  }
  return false;
}

function massingStacksAbove(upper: MassingVolume, lower: MassingVolume): boolean {
  return upper !== lower &&
    upper.topY > lower.topY + NON_VISUAL_SUPPORT_MINIMUM_HEIGHT_GAIN &&
    upper.bottomY > lower.bottomY &&
    upper.bottomY <= lower.topY + NON_VISUAL_SUPPORT_STACK_TOLERANCE &&
    ringsOverlap(upper.points, lower.points);
}

export function createTeleportPlanner(world: WorldSnapshot, collision: WorldCollisionSystem): TeleportPlanner {
  const terrain = createTerrainSampler(world.terrain);
  const viewOccluders = createViewOccluderIndex(world);
  const massingVolumes = createTeleportMassingVolumes(world, terrain);
  const frontage = createFrontageIndex(world);
  const axis = lawnAxis(world);
  const pavilions = new Map(axis ? pavilionSpecs(world, axis).map((spec) => [spec.id, spec]) : []);
  const buildingsByLandmark = new Map<string, WorldBuilding>();
  const buildingsById = new Map<string, WorldBuilding>();
  for (const building of world.buildings) {
    buildingsById.set(building.id, building);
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

  const massingGrid = new Map<string, MassingVolume[]>();
  for (const volume of massingVolumes) {
    const minCX = Math.floor((volume.cx - volume.radius) / MASSING_CELL_SIZE);
    const maxCX = Math.floor((volume.cx + volume.radius) / MASSING_CELL_SIZE);
    const minCZ = Math.floor((volume.cz - volume.radius) / MASSING_CELL_SIZE);
    const maxCZ = Math.floor((volume.cz + volume.radius) / MASSING_CELL_SIZE);
    for (let cx = minCX; cx <= maxCX; cx += 1) {
      for (let cz = minCZ; cz <= maxCZ; cz += 1) {
        const key = `${cx},${cz}`;
        let bucket = massingGrid.get(key);
        if (!bucket) {
          bucket = [];
          massingGrid.set(key, bucket);
        }
        bucket.push(volume);
      }
    }
  }

  const massingVolumesNear = (x: number, z: number, range: number): MassingVolume[] => {
    const result: MassingVolume[] = [];
    const seen = new Set<MassingVolume>();
    const minCX = Math.floor((x - range) / MASSING_CELL_SIZE);
    const maxCX = Math.floor((x + range) / MASSING_CELL_SIZE);
    const minCZ = Math.floor((z - range) / MASSING_CELL_SIZE);
    const maxCZ = Math.floor((z + range) / MASSING_CELL_SIZE);
    for (let cx = minCX; cx <= maxCX; cx += 1) {
      for (let cz = minCZ; cz <= maxCZ; cz += 1) {
        const bucket = massingGrid.get(`${cx},${cz}`);
        if (!bucket) continue;
        for (const volume of bucket) {
          if (seen.has(volume)) continue;
          seen.add(volume);
          result.push(volume);
        }
      }
    }
    return result;
  };

  const entrances = world.points.filter((point) => point.kind === "entrance");
  const entranceEvidenceCache = new Map<string, number>();
  const entranceEvidenceFor = (entrance: (typeof entrances)[number]): number => {
    const cached = entranceEvidenceCache.get(entrance.id);
    if (cached !== undefined) return cached;
    const evidence = entranceCirculationScore(world, entrance.position[0], entrance.position[1]);
    entranceEvidenceCache.set(entrance.id, evidence);
    return evidence;
  };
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

  const massingBlocked = (x: number, z: number): boolean => {
    for (const volume of massingVolumesNear(x, z, ARRIVAL_RADIUS + 1)) {
      const reach = ARRIVAL_RADIUS + volume.standoff;
      if (Math.hypot(x - volume.cx, z - volume.cz) - volume.radius >= reach) continue;
      if (massingDistance(volume, x, z) < reach) return true;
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
    if (massingBlocked(x, z)) return null;
    const terrainStability = measureArrivalTerrainStability(terrain, x, z);
    if (terrainStability.maxSlope > MAXIMUM_SAFE_ARRIVAL_TERRAIN_SLOPE) return null;
    return { x, z, groundY, terrainStability };
  };

  const assessmentCache = new Map<string, ArrivalAssessment | null>();
  const assess = (x: number, z: number): ArrivalAssessment | null => {
    const key = `${Math.round(x * 100)},${Math.round(z * 100)}`;
    if (!assessmentCache.has(key)) assessmentCache.set(key, assessUncached(x, z));
    return assessmentCache.get(key) ?? null;
  };

  const walkwayInfo = (x: number, z: number, queryRadius = WALK_QUERY_RADIUS, roadOnly = false): { distance: number; road: boolean } => {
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
          if (roadOnly && !segment.road) continue;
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

  const targetMassingCache = new Map<string, TargetMassing | null>();
  const targetMassingFor = (landmarkId: string, targetX: number, targetZ: number): TargetMassing | null => {
    if (targetMassingCache.has(landmarkId)) return targetMassingCache.get(landmarkId) ?? null;
    const shapes = teleportMassingVolumesForLandmark(massingVolumes, landmarkId);
    let target: TargetMassing | null = null;
    if (shapes.length > 0) {
      const targetGroundY = terrain.sampleHeight(targetX, targetZ);
      let halfExtent = 0;
      let height = 1;
      let maxRadius = 1;
      for (const shape of shapes) {
        halfExtent = Math.max(halfExtent, approximateHalfWidth(shape.points));
        height = Math.max(height, shape.topY - targetGroundY);
        for (const point of shape.points) {
          maxRadius = Math.max(maxRadius, Math.hypot(point[0] - targetX, point[1] - targetZ));
        }
      }
      const visual = !NON_VISUAL_MASSING.has(landmarkId);
      target = {
        shapes,
        halfExtent,
        maxRadius,
        visualStandoff: visual ? visualStandoffFor(height) : 0,
        minimumClearance: visual ? 0 : 5,
        visual,
      };
    }
    targetMassingCache.set(landmarkId, target);
    return target;
  };

  const athleticFrontageFor = (landmarkId: string): readonly AthleticFrontageHint[] => {
    const athletic = landmarkId === "scott-stadium" || landmarkId === "john-paul-jones-arena" ? ATHLETIC_FRONTAGE_HINTS[landmarkId] : [];
    return [...athletic, ...(SUPPLEMENTAL_FRONTAGE_HINTS[landmarkId] ?? [])];
  };

  const frontDirectionFor = (landmarkId: string): Vec2 | null => {
    const athleticPrimary = athleticFrontageFor(landmarkId).find((hint) => hint.kind === "primary-entrance");
    if (athleticPrimary) return athleticPrimary.direction;
    if (landmarkId === "rotunda" && axis) return [axis.dx, axis.dz];
    if (landmarkId === "old-cabell-hall" && axis) return [-axis.dx, -axis.dz];
    if (landmarkId === "shannon-library") {
      const building = buildingsByLandmark.get(landmarkId);
      return building ? shannonFrontDirection(building.footprint) : null;
    }
    const pavilion = pavilions.get(landmarkId);
    if (pavilion && axis) return [-pavilion.side * axis.dz, pavilion.side * axis.dx];
    return null;
  };

  const frontagePriority = (kind: AthleticFrontageHint["kind"]): number => {
    if (kind === "primary-entrance") return 10;
    if (kind === "plaza") return 4;
    if (kind === "gate") return 3.5;
    if (kind === "auxiliary-entrance") return 3;
    return 1.5;
  };

  const betaLayout = world.landmarks.some((landmark) => landmark.id === "beta-bridge") ? createBetaBridgeLayout(terrain) : null;

  const entranceHints = (targetX: number, targetZ: number, landmarkId: string, targetMassing: TargetMassing | null, searchRadius = 60): EntranceHint[] => {
    const hints: EntranceHint[] = [];
    for (const entrance of entrances) {
      const ex = entrance.position[0];
      const ez = entrance.position[1];
      const dx = ex - targetX;
      const dz = ez - targetZ;
      const distance = Math.hypot(dx, dz);
      if (distance > searchRadius) continue;
      const facadeDistance = targetMassing
        ? Math.min(...targetMassing.shapes.map((shape) => ringDistance(ex, ez, shape.points)))
        : 0;
      hints.push({ x: ex, z: ez, angle: Math.atan2(dz, dx), distance, synthetic: false, priority: 5, evidence: entranceEvidenceFor(entrance), facadeDistance });
    }

    const athletic = athleticFrontageFor(landmarkId);
    for (const frontage of athletic.filter((hint) => hint.kind !== "service")) {
      const [dx, dz] = frontage.direction;
      hints.push({
        x: targetX + dx * frontage.distance,
        z: targetZ + dz * frontage.distance,
        angle: Math.atan2(dz, dx),
        distance: frontage.distance,
        synthetic: true,
        priority: frontagePriority(frontage.kind),
        evidence: 0,
        facadeDistance: 0,
      });
    }

    if (landmarkId === "beta-bridge" && betaLayout) {
      for (const side of [-1, 1] as const) {
        for (const lateralSide of [-1, 1] as const) {
          const lateralOffset = BETA_BRIDGE_ROAD_CENTER_OFFSET + lateralSide * betaLayout.halfWidth * 0.55;
          const [x, z] = betaBridgeLocalToWorld(betaLayout, side * (betaLayout.halfLength + 2), lateralOffset);
          const dx = x - targetX;
          const dz = z - targetZ;
          hints.push({
            x,
            z,
            angle: Math.atan2(dz, dx),
            distance: Math.hypot(dx, dz),
            synthetic: true,
            priority: 10,
            evidence: 0,
            facadeDistance: 0,
          });
        }
      }
    }

    const front = athletic.length === 0 ? frontDirectionFor(landmarkId) : null;
    if (front) {
      const distance = landmarkId.startsWith("pavilion-")
        ? 16
        : landmarkId === "shannon-library"
          ? 25
          : 24;
      hints.push({
        x: targetX + front[0] * distance,
        z: targetZ + front[1] * distance,
        angle: Math.atan2(front[1], front[0]),
        distance,
        synthetic: true,
        priority: 4,
        evidence: 0,
        facadeDistance: 0,
      });
    }
    return hints;
  };

  const primaryDirectionFor = (landmarkId: string, hints: readonly EntranceHint[], targetMassing: TargetMassing | null): DirectionPreference | null => {
    const front = frontDirectionFor(landmarkId);
    const athleticPrimary = athleticFrontageFor(landmarkId).some((hint) => hint.kind === "primary-entrance");
    const weight = athleticPrimary ? 82 : targetMassing?.visual ? clamp(24 + targetMassing.visualStandoff * 2, 30, 56) : 12;
    if (front) return { angle: Math.atan2(front[1], front[0]), weight };
    const mapped = hints.filter((hint) => !hint.synthetic);
    if (mapped.length === 0) return null;
    const nearest = Math.min(...mapped.map((hint) => hint.distance));
    const close = mapped.filter((hint) => hint.distance <= nearest + Math.max(12, nearest * 0.35));
    const attached = close.filter((hint) => hint.facadeDistance <= 3.5);
    const directional = attached.length > 0 ? attached : close;
    let strongestEvidence = 0;
    let secondEvidence = 0;
    for (const hint of directional) {
      if (hint.evidence >= strongestEvidence) {
        secondEvidence = strongestEvidence;
        strongestEvidence = hint.evidence;
      } else {
        secondEvidence = Math.max(secondEvidence, hint.evidence);
      }
    }
    const evidenceDecisive = strongestEvidence >= Math.max(1, secondEvidence * 2);
    const weightForHint = (hint: EntranceHint): number => (evidenceDecisive ? Math.pow(hint.evidence + 1, 0.75) : 1) / (hint.distance + 8);
    let strongest = directional[0]!;
    for (const hint of directional) {
      if (weightForHint(hint) > weightForHint(strongest)) strongest = hint;
    }
    let x = 0;
    let z = 0;
    for (const hint of directional) {
      const weight = weightForHint(hint);
      x += Math.cos(hint.angle) * weight;
      z += Math.sin(hint.angle) * weight;
    }
    if (Math.hypot(x, z) < 1e-4) return { angle: strongest.angle, weight };
    return { angle: Math.atan2(z, x), weight };
  };

  const entrancePreference = (x: number, z: number, targetX: number, targetZ: number, hints: readonly EntranceHint[]): number => {
    let bonus = 0;
    const candidateDistance = Math.hypot(x - targetX, z - targetZ);
    const candidateAngle = Math.atan2(z - targetZ, x - targetX);
    for (const hint of hints) {
      const proximity = Math.hypot(x - hint.x, z - hint.z);
      if (proximity < 2.2) bonus = Math.max(bonus, hint.priority);
      else if (proximity < 5) bonus = Math.max(bonus, hint.priority * 0.55);
      if (candidateDistance > 2 && hint.distance > 2) {
        const alignment = angularDifference(candidateAngle, hint.angle);
        if (alignment < 0.48) bonus = Math.max(bonus, 3.5 * (1 - alignment / 0.48));
      }
    }
    return Math.min(7, bonus);
  };

  const nearbyMassingPenalty = (x: number, z: number, targetMassing: TargetMassing | null): number => {
    let nearest = Infinity;
    for (const volume of massingVolumesNear(x, z, 4)) {
      if (targetMassing?.shapes.includes(volume)) continue;
      const broadDistance = Math.hypot(x - volume.cx, z - volume.cz) - volume.radius;
      if (broadDistance > 4) continue;
      nearest = Math.min(nearest, polygonDistance(x, z, volume.points, volume.holes));
    }
    if (nearest >= 4) return 0;
    const encroachment = 4 - nearest;
    return encroachment * encroachment * 1.5;
  };

  const forwardMassingAngularRange = (x: number, z: number, ux: number, uz: number, points: readonly Vec2[]): [number, number] | null => {
    const minimumAlong = 0.5;
    let minimumAngle = Infinity;
    let maximumAngle = -Infinity;
    const projected = points.map((point) => {
      const dx = point[0] - x;
      const dz = point[1] - z;
      return { along: dx * ux + dz * uz, lateral: dx * uz - dz * ux };
    });
    const include = (along: number, lateral: number): void => {
      const angle = Math.atan2(lateral, along);
      minimumAngle = Math.min(minimumAngle, angle);
      maximumAngle = Math.max(maximumAngle, angle);
    };
    for (const point of projected) {
      if (point.along > minimumAlong) include(point.along, point.lateral);
    }
    for (let i = 0; i < projected.length; i += 1) {
      const a = projected[i]!;
      const b = projected[(i + 1) % projected.length]!;
      if ((a.along > minimumAlong) === (b.along > minimumAlong)) continue;
      const t = (minimumAlong - a.along) / (b.along - a.along);
      include(minimumAlong, a.lateral + (b.lateral - a.lateral) * t);
    }
    if (!Number.isFinite(minimumAngle) || !Number.isFinite(maximumAngle)) return null;
    return [minimumAngle, maximumAngle];
  };

  const forwardMassingOverlapWidth = (x: number, z: number, ux: number, uz: number, points: readonly Vec2[]): number => {
    const range = forwardMassingAngularRange(x, z, ux, uz, points);
    if (!range) return 0;
    return Math.max(0, Math.min(range[1], FOREGROUND_COMPOSITION_HALF_ANGLE) - Math.max(range[0], -FOREGROUND_COMPOSITION_HALF_ANGLE));
  };

  const foregroundMassingSeverity = (
    x: number,
    z: number,
    groundY: number,
    aimX: number,
    aimZ: number,
    targetMassing: TargetMassing | null,
    landmarkId: string,
    scenicVista = false,
  ): number => {
    const viewX = aimX - x;
    const viewZ = aimZ - z;
    const viewDistance = Math.hypot(viewX, viewZ);
    if (viewDistance < 1) return 0;
    const ux = viewX / viewDistance;
    const uz = viewZ / viewDistance;
    const targetClearance = !scenicVista && targetMassing ? Math.max(1, targetMassingDistance(targetMassing, x, z)) : Infinity;
    const widthReferenceAngle = scenicVista ? SCENIC_VISTA_WIDTH_REFERENCE_ANGLE : FOREGROUND_MASSING_WIDTH_REFERENCE_ANGLE;
    const eyeY = groundY + ARRIVAL_FIRST_PERSON_EYE_HEIGHT;
    let totalSeverity = 0;
    let maxSeverity = 0;

    for (const volume of massingVolumesNear(x, z, FOREGROUND_MASSING_RANGE)) {
      if (!scenicVista && (volume.landmarkId === landmarkId || targetMassing?.shapes.includes(volume))) continue;
      const broadDistance = Math.hypot(x - volume.cx, z - volume.cz) - volume.radius;
      if (broadDistance > FOREGROUND_MASSING_RANGE) continue;
      const clearance = polygonDistance(x, z, volume.points, volume.holes);
      if (clearance > FOREGROUND_MASSING_RANGE) continue;
      const overlapWidth = forwardMassingOverlapWidth(x, z, ux, uz, volume.points);
      const minimumOverlapWidth = scenicVista ? SCENIC_VISTA_MINIMUM_MASSING_OVERLAP_WIDTH : 1.5 * Math.PI / 180;
      if (overlapWidth < minimumOverlapWidth) continue;
      const widthFactor = clamp(overlapWidth / widthReferenceAngle, 0, 1.45);
      const topElevation = Math.atan((volume.topY - eyeY) / Math.max(1, clearance));
      const verticalFactor = clamp((topElevation + 4 * Math.PI / 180) / (24 * Math.PI / 180), 0.28, 1.15);
      const depthFactor = Number.isFinite(targetClearance)
        ? clamp(1.2 - clearance / (targetClearance * 1.15), 0.2, 1)
        : clamp(1 - clearance / FOREGROUND_MASSING_RANGE, 0.2, 1);
      const proximityFactor = clamp(1.05 - clearance / FOREGROUND_MASSING_RANGE, 0.25, 1);
      const building = volume.source === "building" ? buildingsById.get(volume.id.slice("building:".length)) : undefined;
      const architecture = building?.architecture;
      const serviceLike = architecture && (
        architecture.opening === "blank" ||
        architecture.opening === "sparse" ||
        architecture.groundFloor === "blank" ||
        architecture.groundFloor === "service" ||
        architecture.groundFloor === "garage-open" ||
        architecture.entrance === "service"
      );
      const foregroundMassingWeight = scenicVista || serviceLike ? 1 : FOREGROUND_ARTICULATED_MASSING_SCALE;
      const closeDominance = clamp((CLOSE_FOREGROUND_DOMINANCE_RANGE - clearance) / CLOSE_FOREGROUND_DOMINANCE_RANGE, 0, 1) *
        clamp(topElevation / (25 * Math.PI / 180), 0, 1);
      const severity = foregroundMassingWeight * (1 + closeDominance * CLOSE_FOREGROUND_DOMINANCE_BOOST) *
        widthFactor * Math.max(verticalFactor, scenicVista ? 0.55 : 0.45) * Math.max(depthFactor, proximityFactor * 0.75);
      totalSeverity += severity;
      maxSeverity = Math.max(maxSeverity, severity);
    }
    if (maxSeverity === 0) return 0;
    return Math.min(1.6, maxSeverity + (totalSeverity - maxSeverity) * 0.35);
  };

  const nonVisualMassingComposition = (
    x: number,
    z: number,
    groundY: number,
    aimX: number,
    aimZ: number,
    targetMassing: TargetMassing,
  ): NonVisualMassingComposition => {
    const viewX = aimX - x;
    const viewZ = aimZ - z;
    const viewDistance = Math.hypot(viewX, viewZ);
    if (viewDistance < 1) return { occlusionSeverity: 0, broadsideUpperWidth: 0, endOnSeverity: 0, verticalReliefSeverity: 0 };
    const ux = viewX / viewDistance;
    const uz = viewZ / viewDistance;
    const projections = targetMassing.shapes.map((volume) => {
      const range = forwardMassingAngularRange(x, z, ux, uz, volume.points);
      const width = range
        ? Math.max(0, Math.min(range[1], FOREGROUND_COMPOSITION_HALF_ANGLE) - Math.max(range[0], -FOREGROUND_COMPOSITION_HALF_ANGLE))
        : 0;
      return {
        volume,
        range,
        width,
        clearance: polygonDistance(x, z, volume.points, volume.holes),
      };
    });
    const upperProjections = projections.filter((projection) =>
      !targetMassing.shapes.some((other) => massingStacksAbove(other, projection.volume))
    );
    const lowerProjections = projections.filter((projection) =>
      targetMassing.shapes.some((other) => massingStacksAbove(other, projection.volume))
    );
    const mergedIntervalWidth = (intervals: [number, number][]): number => {
      if (intervals.length === 0) return 0;
      intervals.sort((a, b) => a[0] - b[0]);
      let width = 0;
      let intervalStart = intervals[0]![0];
      let intervalEnd = intervals[0]![1];
      for (let i = 1; i < intervals.length; i += 1) {
        const [start, end] = intervals[i]!;
        if (start <= intervalEnd + 1e-9) {
          intervalEnd = Math.max(intervalEnd, end);
        } else {
          width += intervalEnd - intervalStart;
          intervalStart = start;
          intervalEnd = end;
        }
      }
      return width + intervalEnd - intervalStart;
    };
    const severities: number[] = [];
    const lowerSeverities: number[] = [];
    const verticalReliefSeverities: number[] = [];
    let broadsideUpperWidth = 0;
    let endOnSeverity = 0;

    for (const lower of lowerProjections) {
      if (!lower.range) continue;
      const overlapIntervals: [number, number][] = [];
      for (const upper of upperProjections) {
        if (!upper.range || !massingStacksAbove(upper.volume, lower.volume)) continue;
        const overlapStart = Math.max(upper.range[0], lower.range[0], -FOREGROUND_COMPOSITION_HALF_ANGLE);
        const overlapEnd = Math.min(upper.range[1], lower.range[1], FOREGROUND_COMPOSITION_HALF_ANGLE);
        if (overlapEnd - overlapStart >= NON_VISUAL_OCCLUSION_MINIMUM_WIDTH) overlapIntervals.push([overlapStart, overlapEnd]);
      }
      const overlapWidth = mergedIntervalWidth(overlapIntervals);
      if (overlapWidth < NON_VISUAL_OCCLUSION_MINIMUM_WIDTH) continue;
      const riseAboveGround = lower.volume.topY - groundY;
      const riseFactor = clamp((riseAboveGround + 0.15) / 1.25, 0.15, 1);
      const proximity = clamp(1.05 - lower.clearance / FOREGROUND_MASSING_RANGE, 0.25, 1);
      const severity = clamp(overlapWidth / FOREGROUND_MASSING_WIDTH_REFERENCE_ANGLE, 0, 1.45) * proximity * riseFactor;
      if (severity > 0) lowerSeverities.push(severity);
      const verticalRelief = clamp((riseAboveGround - NON_VISUAL_VERTICAL_RELIEF_GRADE_TOLERANCE) / NON_VISUAL_VERTICAL_RELIEF_REFERENCE_HEIGHT, 0, 1);
      if (verticalRelief > 0) {
        verticalReliefSeverities.push(clamp(lower.width / FOREGROUND_MASSING_WIDTH_REFERENCE_ANGLE, 0, 1.45) * proximity * verticalRelief);
      }
    }

    for (const upper of upperProjections) {
      if (!upper.range || upper.width < NON_VISUAL_OCCLUSION_MINIMUM_WIDTH) continue;
      const intervals: [number, number][] = [];
      let proximityWeight = 0;
      let proximityWeightedWidth = 0;
      let reliefWeight = 0;
      let reliefWeightedWidth = 0;
      for (const lower of projections) {
        if (lower === upper || !lower.range) continue;
        if (!massingStacksAbove(upper.volume, lower.volume)) continue;
        if (lower.clearance >= upper.clearance - 0.05) continue;
        const overlapStart = Math.max(upper.range[0], lower.range[0], -FOREGROUND_COMPOSITION_HALF_ANGLE);
        const overlapEnd = Math.min(upper.range[1], lower.range[1], FOREGROUND_COMPOSITION_HALF_ANGLE);
        const overlapWidth = overlapEnd - overlapStart;
        if (overlapWidth < NON_VISUAL_OCCLUSION_MINIMUM_WIDTH) continue;
        intervals.push([overlapStart, overlapEnd]);
        const proximity = clamp(1.05 - lower.clearance / FOREGROUND_MASSING_RANGE, 0.25, 1);
        const relief = clamp((upper.volume.topY - lower.volume.topY) / 2.5, 0.3, 1);
        proximityWeightedWidth += proximity * overlapWidth;
        proximityWeight += overlapWidth;
        reliefWeightedWidth += relief * overlapWidth;
        reliefWeight += overlapWidth;
      }

      const occludedWidth = mergedIntervalWidth(intervals);
      const unoccludedWidth = Math.max(0, upper.width - occludedWidth);
      const axis = majorAxis(upper.volume.points);
      const elongation = axis.halfLength / Math.max(0.1, axis.halfWidth);
      const elongatedFactor = clamp((elongation - 1) / (NON_VISUAL_ELONGATED_AXIS_RATIO - 1), 0, 1);
      const axisAlignment = Math.abs(ux * axis.dirX + uz * axis.dirZ);
      const broadsideFactor = (1 - elongatedFactor) + elongatedFactor * Math.sqrt(Math.max(0, 1 - axisAlignment * axisAlignment));
      broadsideUpperWidth = Math.max(broadsideUpperWidth, unoccludedWidth * broadsideFactor);
      const endOnProximity = clamp(1.05 - upper.clearance / FOREGROUND_MASSING_RANGE, 0.25, 1);
      endOnSeverity = Math.max(endOnSeverity, elongatedFactor * axisAlignment * axisAlignment * endOnProximity);
      if (occludedWidth < NON_VISUAL_OCCLUSION_MINIMUM_WIDTH || proximityWeight === 0 || reliefWeight === 0) continue;
      const severity =
        clamp(occludedWidth / FOREGROUND_MASSING_WIDTH_REFERENCE_ANGLE, 0, 1.45) *
        (proximityWeightedWidth / proximityWeight) *
        (reliefWeightedWidth / reliefWeight);
      if (severity > 0) severities.push(severity);
    }

    const combineSeverity = (values: readonly number[]): number => {
      if (values.length === 0) return 0;
      const maxSeverity = Math.max(...values);
      const totalSeverity = values.reduce((sum, severity) => sum + severity, 0);
      return Math.min(1.6, maxSeverity + (totalSeverity - maxSeverity) * 0.35);
    };
    const upperOcclusionSeverity = combineSeverity(severities);
    const lowerForegroundSeverity = combineSeverity(lowerSeverities);
    const verticalReliefSeverity = combineSeverity(verticalReliefSeverities);
    return {
      occlusionSeverity: Math.min(
        1.6,
        Math.max(upperOcclusionSeverity, lowerForegroundSeverity) + Math.min(upperOcclusionSeverity, lowerForegroundSeverity) * 0.35,
      ),
      broadsideUpperWidth,
      endOnSeverity,
      verticalReliefSeverity,
    };
  };

  const roadForegroundSeverity = (x: number, z: number, aimX: number, aimZ: number): number => {
    const viewX = aimX - x;
    const viewZ = aimZ - z;
    const viewDistance = Math.hypot(viewX, viewZ);
    if (viewDistance < 1) return 0;
    const ux = viewX / viewDistance;
    const uz = viewZ / viewDistance;
    let roadWeight = 0;
    let totalWeight = 0;
    for (const sampleDistance of ROAD_FOREGROUND_SAMPLE_DISTANCES) {
      if (sampleDistance > viewDistance + 1) continue;
      const weight = 1 / (1 + sampleDistance / 8);
      totalWeight += weight;
      const sample = walkwayInfo(x + ux * sampleDistance, z + uz * sampleDistance, 5, true);
      roadWeight += weight * clamp(1 - sample.distance / 1.5, 0, 1);
    }
    return totalWeight === 0 ? 0 : roadWeight / totalWeight;
  };

  const vistaTerrainOpenness = (x: number, z: number, groundY: number, angle: number): number => {
    const ux = Math.cos(angle);
    const uz = Math.sin(angle);
    const eyeY = groundY + ARRIVAL_FIRST_PERSON_EYE_HEIGHT;
    let horizon = -Infinity;
    let drop = 0;
    let dropWeight = 0;
    for (const sampleDistance of SCENIC_VISTA_TERRAIN_SAMPLE_DISTANCES) {
      const sampleY = terrain.sampleHeight(x + ux * sampleDistance, z + uz * sampleDistance);
      if (sampleDistance >= 25) {
        horizon = Math.max(horizon, Math.atan((sampleY - eyeY) / sampleDistance));
      }
      const weight = 1 / Math.sqrt(sampleDistance);
      dropWeight += weight;
      drop += weight * (groundY - sampleY) / sampleDistance;
    }
    const averageDrop = dropWeight === 0 ? 0 : drop / dropWeight;
    const horizonOpenness = clamp((2 * Math.PI / 180 - horizon) / (8 * Math.PI / 180), -1, 1);
    const descentOpenness = clamp(averageDrop * 8, -0.5, 1);
    return clamp(horizonOpenness + descentOpenness, -1, 1.6);
  };

  const scenicVistaCompositionFor = (x: number, z: number, groundY: number, landmarkId: string): VistaComposition => {
    if (SCENIC_VISTA_SELF_FOCUS_LANDMARKS.has(landmarkId)) {
      const focus = world.landmarks.find((landmark) => landmark.id === landmarkId);
      if (focus) return { score: 0, aimX: focus.position[0], aimZ: focus.position[1] };
    }
    const skylineTargetId = AUTHORED_SCENIC_VISTA_SKYLINE_TARGETS[landmarkId];
    const skylineTarget = skylineTargetId ? world.landmarks.find((landmark) => landmark.id === skylineTargetId) : undefined;
    const skylineAngle = skylineTarget ? Math.atan2(skylineTarget.position[1] - z, skylineTarget.position[0] - x) : null;
    let bestScore = Infinity;
    let bestAimX = x;
    let bestAimZ = z;
    const directionAngles: number[] = [];
    for (let step = 0; step < SCENIC_VISTA_DIRECTION_STEPS; step += 1) directionAngles.push((step / SCENIC_VISTA_DIRECTION_STEPS) * Math.PI * 2);
    if (skylineAngle !== null) directionAngles.push(skylineAngle);
    for (const angle of directionAngles) {
      const skylineError = skylineAngle === null ? 0 : angularDifference(angle, skylineAngle);
      if (skylineAngle !== null && skylineError > AUTHORED_SCENIC_VISTA_SKYLINE_ARC) continue;
      const openness = vistaTerrainOpenness(x, z, groundY, angle);
      const aimX = x + Math.cos(angle) * SCENIC_VISTA_VIEW_DISTANCE;
      const aimZ = z + Math.sin(angle) * SCENIC_VISTA_VIEW_DISTANCE;
      const massingSeverity = foregroundMassingSeverity(x, z, groundY, aimX, aimZ, null, landmarkId, true);
      const canopySeverity = viewOccluders.assessCanopyComposition(x, z, aimX, aimZ).totalSeverity;
      const score =
        massingSeverity * SCENIC_VISTA_MASSING_SCORE_PENALTY +
        canopySeverity * SCENIC_VISTA_CANOPY_SCORE_PENALTY -
        openness * SCENIC_VISTA_OPENNESS_SCORE_REWARD +
        (skylineError / AUTHORED_SCENIC_VISTA_SKYLINE_ARC) * AUTHORED_SCENIC_VISTA_ALIGNMENT_SCORE_PENALTY;
      if (score < bestScore - 1e-6) {
        bestScore = score;
        bestAimX = aimX;
        bestAimZ = aimZ;
      }
    }
    return { score: bestScore, aimX: bestAimX, aimZ: bestAimZ };
  };

  const scoreCandidate = (
    candidate: Candidate,
    assessment: ArrivalAssessment,
    targetX: number,
    targetZ: number,
    hints: readonly EntranceHint[],
    targetMassing: TargetMassing | null,
    primaryDirection: DirectionPreference | null,
    centralViewSeverity: number,
    framingPenalty: number,
    compositionPenalty: number,
    scenicVistaRadius: number,
  ): number => {
    const distance = Math.hypot(candidate.x - targetX, candidate.z - targetZ);
    const distanceCost = scenicVistaRadius > 0
      ? Math.max(0, distance - scenicVistaRadius * SCENIC_VISTA_CENTER_ANCHOR_RADIUS_FRACTION) * SCENIC_VISTA_DISTANCE_COST_SCALE
      : distance;
    const walkwayQueryRadius = targetMassing?.visual ? clamp(12 + targetMassing.halfExtent * 0.35, 14, 48) : WALK_QUERY_RADIUS;
    const walkway = walkwayInfo(candidate.x, candidate.z, walkwayQueryRadius);
    let walkwayBonus = 0;
    if (walkway.distance < 2.5) walkwayBonus = walkway.road ? 3.5 : 7;
    else if (walkway.distance < 5) walkwayBonus = walkway.road ? 2 : 4;
    else if (walkway.distance < 8) walkwayBonus = walkway.road ? 0.75 : 1.5;
    else if (walkway.distance < walkwayQueryRadius) walkwayBonus = walkway.road ? 0.4 : 0.8;
    const circulationDistance = Number.isFinite(walkway.distance) ? walkway.distance : walkwayQueryRadius;
    const circulationPenalty = circulationDistance <= 12 ? 0 : Math.min(24, (circulationDistance - 12) * (walkway.road ? 0.45 : 0.8));
    let score = distanceCost + areaPenalty(candidate.x, candidate.z) + nearbyMassingPenalty(candidate.x, candidate.z, targetMassing) + circulationPenalty - walkwayBonus - entrancePreference(candidate.x, candidate.z, targetX, targetZ, hints) - candidate.preferenceBonus;
    score += centralViewSeverity * CENTRAL_VIEW_SCORE_PENALTY;
    score += framingPenalty;
    score += compositionPenalty;
    score += arrivalTerrainScorePenalty(assessment.terrainStability);
    if (targetMassing) {
      const clearance = targetMassingDistance(targetMassing, candidate.x, candidate.z);
      const desired = targetMassing.visual ? targetMassing.visualStandoff : targetMassing.minimumClearance;
      const shortfall = desired - clearance;
      if (shortfall > 0) {
        score += shortfall * (targetMassing.visual ? clamp(5 + desired / 2.5, 6, 12) : 3.5);
      } else if (targetMassing.visual) {
        score += Math.min(8, -shortfall * 0.18);
      }
      if (targetMassing.visual && primaryDirection && distance > 2) {
        const candidateAngle = Math.atan2(candidate.z - targetZ, candidate.x - targetX);
        score += (angularDifference(candidateAngle, primaryDirection.angle) / Math.PI) * primaryDirection.weight;
      }
    }
    return score;
  };

  const hasOverrideMassing = (landmarkId: string): boolean => teleportMassingVolumesForLandmark(massingVolumes, landmarkId).length > 0;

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
    const goals = Array.from(new Set([desired * 0.65, desired, desired + 10, desired + 22, desired + 34]));
    const angleSteps = targetMassing.halfExtent > 45 ? 64 : 48;
    const angles: number[] = [];
    for (let i = 0; i < angleSteps; i += 1) angles.push((i / angleSteps) * Math.PI * 2);
    const hintAngles = hints
      .filter((hint) => hint.synthetic || hint.distance < targetMassing.maxRadius + 20)
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 10);
    for (const hint of hintAngles) angles.push(hint.angle);

    const maxRadius = targetMassing.maxRadius + desired + 38;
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
        const preferenceBonus = i === 1 ? 2.5 : i === 2 ? 1 : 0;
        const addCandidate = (candidateX: number, candidateZ: number): ArrivalAssessment | null => {
          const key = `${Math.round(candidateX * 2)},${Math.round(candidateZ * 2)}`;
          if (seen.has(key)) return null;
          seen.add(key);
          const assessment = assess(candidateX, candidateZ);
          if (!assessment) return null;
          candidates.push({ x: candidateX, z: candidateZ, preferenceBonus });
          added += 1;
          return assessment;
        };
        const assessment = addCandidate(x, z);
        if (!assessment || assessment.terrainStability.maxSlope <= STEEPEST_REASONABLE_ARRIVAL_SLOPE) continue;
        for (const refinementRadius of TERRAIN_REFINEMENT_RADII) {
          for (let step = 0; step < TERRAIN_REFINEMENT_DIRECTIONS; step += 1) {
            const refinementAngle = (step / TERRAIN_REFINEMENT_DIRECTIONS) * Math.PI * 2;
            addCandidate(
              x + Math.cos(refinementAngle) * refinementRadius,
              z + Math.sin(refinementAngle) * refinementRadius,
            );
          }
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
  ): Vec2 => {
    if (!targetMassing?.visual) {
      if (!targetMassing) return [targetX, targetZ];
      const upperShapes = targetMassing.shapes.filter((shape) =>
        !targetMassing.shapes.some((other) => massingStacksAbove(other, shape))
      );
      const aimShapes = upperShapes.length > 0 ? upperShapes : targetMassing.shapes;
      let aimX = 0;
      let aimZ = 0;
      for (const shape of aimShapes) {
        aimX += shape.cx;
        aimZ += shape.cz;
      }
      return [aimX / aimShapes.length, aimZ / aimShapes.length];
    }
    const aimAngle = Math.atan2(z - targetZ, x - targetX);
    const boundaryRadius = boundaryRadiusFor(targetMassing, targetX, targetZ, aimAngle);
    if (boundaryRadius === null || boundaryRadius < 2) return [targetX, targetZ];
    const facadeRadius = Math.max(1, boundaryRadius - 0.6);
    return [targetX + Math.cos(aimAngle) * facadeRadius, targetZ + Math.sin(aimAngle) * facadeRadius];
  };

  const entranceAimFor = (
    x: number,
    z: number,
    targetX: number,
    targetZ: number,
    targetMassing: TargetMassing | null,
    hints: readonly EntranceHint[],
    baseAimX: number,
    baseAimZ: number,
  ): Vec2 => {
    if (!targetMassing?.visual) return [baseAimX, baseAimZ];
    const viewAngle = Math.atan2(baseAimZ - z, baseAimX - x);
    const aligned = hints.filter((hint) => {
      if (hint.synthetic) return false;
      const entranceAngle = Math.atan2(hint.z - z, hint.x - x);
      return angularDifference(viewAngle, entranceAngle) < 0.55;
    });
    if (aligned.length === 0) return [baseAimX, baseAimZ];
    let nearest: EntranceHint | null = null;
    let nearestDistance = Infinity;
    for (const hint of aligned) {
      const distance = Math.hypot(hint.x - baseAimX, hint.z - baseAimZ);
      if (distance < nearestDistance) {
        nearest = hint;
        nearestDistance = distance;
      }
    }
    if (!nearest || nearestDistance > 18) return [baseAimX, baseAimZ];
    const cluster = aligned.filter((hint) => Math.hypot(hint.x - nearest!.x, hint.z - nearest!.z) <= 8);
    let aimX = 0;
    let aimZ = 0;
    for (const hint of cluster) {
      aimX += hint.x;
      aimZ += hint.z;
    }
    return [aimX / cluster.length, aimZ / cluster.length];
  };

  const centralViewSeverityFor = (
    x: number,
    z: number,
    targetX: number,
    targetZ: number,
    aimX: number,
    aimZ: number,
  ): number => {
    const broadAssessment = viewOccluders.assessSightline(x, z, targetX, targetZ);
    if (broadAssessment.totalSeverity === 0) return 0;
    if (aimX === targetX && aimZ === targetZ) return broadAssessment.totalSeverity;
    return viewOccluders.assessSightline(x, z, aimX, aimZ).totalSeverity;
  };

  const solve = (targetX: number, targetZ: number, landmark: WorldLandmark): ArrivalSolution | null => {
    const landmarkId = landmark.id;
    const authoredTargetMassing = targetMassingFor(landmarkId, targetX, targetZ);
    const scenicVista = isScenicVistaLandmark(landmark);
    const scenicMinimumClearance = authoredTargetMassing ? clamp(8 + authoredTargetMassing.halfExtent * 0.15, 10, 16) : 5;
    const curatedFront = authoredTargetMassing?.visual ? CURATED_FRONT_COMPOSITIONS[landmarkId] : undefined;
    const targetMassing = authoredTargetMassing && scenicVista
      ? { ...authoredTargetMassing, visualStandoff: 0, minimumClearance: scenicMinimumClearance, visual: false }
      : authoredTargetMassing && curatedFront
        ? { ...authoredTargetMassing, visualStandoff: curatedFront.visualClearance ?? curatedFront.standoff * 0.85 }
        : authoredTargetMassing;
    const direct = assess(targetX, targetZ);
    const hasCuratedPrimaryApproach = athleticFrontageFor(landmarkId).some((hint) => hint.kind === "primary-entrance");
    if (
      direct &&
      direct.terrainStability.maxSlope <= STEEPEST_REASONABLE_ARRIVAL_SLOPE &&
      areaPenalty(targetX, targetZ) < 8 &&
      !hasCuratedPrimaryApproach
    ) return { ...direct, aimX: targetX, aimZ: targetZ };

    const entranceSearchRadius = targetMassing?.visual ? clamp(targetMassing.maxRadius + 10, 60, 90) : 60;
    const hints = entranceHints(targetX, targetZ, landmarkId, targetMassing, entranceSearchRadius);
    const hasFacadeEntrance = hints.some((hint) => !hint.synthetic && hint.facadeDistance <= 3.5);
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

    for (const frontage of hints.filter((hint) => hint.synthetic).sort((a, b) => b.priority - a.priority).slice(0, 6)) {
      for (const radius of [0, 2.5, 5, 8]) {
        const steps = radius === 0 ? 1 : 8;
        for (let i = 0; i < steps; i += 1) {
          const angle = (i / steps) * Math.PI * 2;
          const x = frontage.x + Math.cos(angle) * radius;
          const z = frontage.z + Math.sin(angle) * radius;
          if (assess(x, z)) candidates.push({ x, z, preferenceBonus: frontage.priority * 0.8 });
        }
      }
    }

    if (curatedFront && targetMassing?.visual) {
      const [anchorX, anchorZ] = curatedFrontAnchor(targetX, targetZ, curatedFront);
      const [nx, nz] = curatedFront.normal;
      const tx = -nz;
      const tz = nx;
      const lateralOptions = Array.from(new Set([
        0,
        curatedFront.minimumLateralOffset,
        curatedFront.maximumLateralOffset,
        curatedFront.preferredLateralOffset,
        (curatedFront.minimumLateralOffset + curatedFront.preferredLateralOffset) / 2,
        (curatedFront.maximumLateralOffset + curatedFront.preferredLateralOffset) / 2,
      ]));
      const lateralTolerance = Math.max(1, (curatedFront.maximumLateralOffset - curatedFront.minimumLateralOffset) / 2);
      for (const distanceScale of [0.9, 1, 1.1, 1.22]) {
        const normalDistance = curatedFront.standoff * distanceScale;
        for (const lateralOffset of lateralOptions) {
          const baseX = anchorX + nx * normalDistance + tx * lateralOffset;
          const baseZ = anchorZ + nz * normalDistance + tz * lateralOffset;
          for (const radius of [0, 1.5, 3]) {
            const steps = radius === 0 ? 1 : 6;
            for (let step = 0; step < steps; step += 1) {
              const refinementAngle = (step / steps) * Math.PI * 2;
              const x = baseX + Math.cos(refinementAngle) * radius;
              const z = baseZ + Math.sin(refinementAngle) * radius;
              if (assess(x, z)) {
                const lateralFit = 1 - clamp(Math.abs(lateralOffset - curatedFront.preferredLateralOffset) / lateralTolerance, 0, 1);
                const distanceFit = 1 - clamp(Math.abs(distanceScale - 1) / 0.22, 0, 1);
                candidates.push({ x, z, preferenceBonus: 14 + lateralFit * 4 + distanceFit * 4 });
              }
            }
          }
        }
      }
    }

    for (const [curatedX, curatedZ] of CURATED_ARRIVAL_POSITIONS[landmarkId] ?? []) {
      for (const radius of [0, 1.5, 3]) {
        const steps = radius === 0 ? 1 : 8;
        for (let step = 0; step < steps; step += 1) {
          const angle = (step / steps) * Math.PI * 2;
          const x = curatedX + Math.cos(angle) * radius;
          const z = curatedZ + Math.sin(angle) * radius;
          if (assess(x, z)) candidates.push({ x, z, preferenceBonus: CURATED_ARRIVAL_POSITION_PREFERENCE_BONUS - radius });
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
          if (radius >= 26) break;
        }
        previousRadius = radius;
      }
    }

    const composedAimFor = (x: number, z: number, vista: VistaComposition | null): Vec2 => {
      const baseAim: Vec2 = vista ? [vista.aimX, vista.aimZ] : aimPointFor(x, z, targetX, targetZ, targetMassing);
      if (curatedFront && targetMassing?.visual) return curatedFrontAnchor(targetX, targetZ, curatedFront);
      return entranceAimFor(x, z, targetX, targetZ, targetMassing, hints, baseAim[0], baseAim[1]);
    };

    let best: Candidate | null = null;
    let bestScore = Infinity;
    let bestAssessment: ArrivalAssessment | null = null;
    for (const candidate of candidates) {
      const assessment = assess(candidate.x, candidate.z);
      if (!assessment) continue;
      const vista = scenicVista ? scenicVistaCompositionFor(candidate.x, candidate.z, assessment.groundY, landmarkId) : null;
      const [candidateAimX, candidateAimZ] = composedAimFor(candidate.x, candidate.z, vista);
      const centralViewSeverity = centralViewSeverityFor(candidate.x, candidate.z, targetX, targetZ, candidateAimX, candidateAimZ);
      const framing = targetMassing?.visual
        ? measureArrivalFraming(candidate.x, candidate.z, assessment.groundY, candidateAimX, candidateAimZ, targetMassing.shapes)
        : null;
      const framingPenalty = framing ? arrivalFramingPenalty(framing) * (curatedFront ? 0.25 : 1) : 0;
      const canopySeverity = targetMassing?.visual && targetMassing.visualStandoff >= 35
        ? viewOccluders.assessCanopyComposition(candidate.x, candidate.z, candidateAimX, candidateAimZ).totalSeverity
        : 0;
      const massingSeverity = targetMassing?.visual && (hasFacadeEntrance || athleticFrontageFor(landmarkId).length > 0)
        ? foregroundMassingSeverity(candidate.x, candidate.z, assessment.groundY, candidateAimX, candidateAimZ, targetMassing, landmarkId)
        : 0;
      const roadSeverity = targetMassing && !targetMassing.visual && !scenicVista
        ? roadForegroundSeverity(candidate.x, candidate.z, candidateAimX, candidateAimZ)
        : 0;
      const nonVisualComposition = targetMassing && !targetMassing.visual && !scenicVista
        ? nonVisualMassingComposition(candidate.x, candidate.z, assessment.groundY, candidateAimX, candidateAimZ, targetMassing)
        : null;
      const nonVisualVisibilityRatio = nonVisualComposition
        ? clamp(nonVisualComposition.broadsideUpperWidth / FOREGROUND_MASSING_WIDTH_REFERENCE_ANGLE, 0, 1)
        : 0;
      const nonVisualVisibilityReward = nonVisualVisibilityRatio * NON_VISUAL_UPPER_SURFACE_VISIBILITY_SCORE_REWARD;
      const curatedFrontMetrics = curatedFront
        ? measureCuratedFrontComposition(candidate.x, candidate.z, targetX, targetZ, curatedFront)
        : null;
      const curatedFrontPenalty = curatedFrontMetrics && curatedFront
        ? (() => {
          const lateralTolerance = Math.max(1, (curatedFront.maximumLateralOffset - curatedFront.minimumLateralOffset) / 2);
          const lateralOutOfBounds = curatedFrontMetrics.lateralOffset < curatedFront.minimumLateralOffset
            ? curatedFront.minimumLateralOffset - curatedFrontMetrics.lateralOffset
            : Math.max(0, curatedFrontMetrics.lateralOffset - curatedFront.maximumLateralOffset);
          const lateralError = lateralOutOfBounds > 0
            ? 1 + lateralOutOfBounds / lateralTolerance
            : Math.abs(curatedFrontMetrics.lateralOffset - curatedFront.preferredLateralOffset) / lateralTolerance;
          const alignmentExcess = Math.max(0, curatedFrontMetrics.normalAlignmentDegrees - curatedFront.maximumNormalAlignmentDegrees) / curatedFront.maximumNormalAlignmentDegrees;
          return lateralError * CURATED_FRONT_LATERAL_SCORE_PENALTY +
            clamp(Math.abs(curatedFrontMetrics.standoffError) / curatedFront.standoff, 0, 1) * CURATED_FRONT_STANDOFF_SCORE_PENALTY +
            alignmentExcess * alignmentExcess * CURATED_FRONT_ALIGNMENT_SCORE_PENALTY +
            (curatedFrontMetrics.normalDistance < 4 ? CURATED_FRONT_BACKSIDE_SCORE_PENALTY : 0);
        })()
        : 0;
      const compositionPenalty =
        canopySeverity * CANOPY_COMPOSITION_SCORE_PENALTY +
        massingSeverity * FOREGROUND_MASSING_SCORE_PENALTY +
        roadSeverity * ROAD_FOREGROUND_SCORE_PENALTY +
        curatedFrontPenalty +
        (nonVisualComposition?.occlusionSeverity ?? 0) * (1 - nonVisualVisibilityRatio) * NON_VISUAL_FOREGROUND_OCCLUSION_SCORE_PENALTY +
        (nonVisualComposition?.endOnSeverity ?? 0) * NON_VISUAL_END_CAP_SCORE_PENALTY +
        (nonVisualComposition?.verticalReliefSeverity ?? 0) * NON_VISUAL_VERTICAL_RELIEF_SCORE_PENALTY -
        nonVisualVisibilityReward +
        (vista?.score ?? 0);
      const score = scoreCandidate(candidate, assessment, targetX, targetZ, hints, targetMassing, primaryDirection, centralViewSeverity, framingPenalty, compositionPenalty, scenicVista ? landmark.radius : 0);
      if (score < bestScore) {
        best = candidate;
        bestScore = score;
        bestAssessment = assessment;
      }
    }
    if (!best || !bestAssessment) return null;
    const vista = scenicVista ? scenicVistaCompositionFor(best.x, best.z, bestAssessment.groundY, landmarkId) : null;
    const [aimX, aimZ] = composedAimFor(best.x, best.z, vista);
    return { x: best.x, z: best.z, groundY: bestAssessment.groundY, terrainStability: bestAssessment.terrainStability, aimX, aimZ };
  };

  const solutionCache = new Map<string, ArrivalSolution | null>();

  return {
    destinationFor(landmarkId: string, currentYaw = 0): TeleportDestination | null {
      const landmark: WorldLandmark | undefined = world.landmarks.find((item) => item.id === landmarkId);
      if (!landmark || !isUserFacingLandmark(landmark)) return null;
      const targetX = landmark.position[0];
      const targetZ = landmark.position[1];
      if (!solutionCache.has(landmarkId)) solutionCache.set(landmarkId, solve(targetX, targetZ, landmark));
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
