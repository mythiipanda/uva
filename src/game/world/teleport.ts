import type { CollisionSystem } from "@/game/core/systems";
import type { WorldLandmark, WorldSnapshot } from "@/types/world";
import { closestPointOnSegment, pointInPolygon } from "./geo";
import { createTerrainSampler } from "./terrain-sampler";

export interface TeleportDestination {
  x: number;
  z: number;
  yaw: number;
  targetX: number;
  targetZ: number;
  arrivalOffset: number;
}

export interface TeleportPlanner {
  destinationFor(landmarkId: string, currentYaw?: number): TeleportDestination | null;
}

interface WalkSegment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
}

interface Candidate {
  x: number;
  z: number;
  entranceBonus: number;
}

const PLAYER_RADIUS = 0.55;
const BOUNDS_MARGIN = 8;
const RING_RADII = [3, 5, 7, 9, 12, 15, 18, 22, 26, 31, 36, 42, 50, 60, 75, 90];

function yawToward(fromX: number, fromZ: number, toX: number, toZ: number, fallback: number): number {
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  if (Math.hypot(dx, dz) < 1) return fallback;
  return Math.atan2(-dx, -dz);
}

export function createTeleportPlanner(world: WorldSnapshot, collision: CollisionSystem): TeleportPlanner {
  const terrain = createTerrainSampler(world.terrain);
  const walkSegments: WalkSegment[] = [];
  for (const line of world.lines) {
    if (line.kind !== "road" && line.kind !== "path") continue;
    for (let i = 0; i < line.points.length - 1; i += 1) {
      const a = line.points[i]!;
      const b = line.points[i + 1]!;
      walkSegments.push({ ax: a[0], az: a[1], bx: b[0], bz: b[1] });
    }
  }

  const entrances = world.points.filter((point) => point.kind === "entrance");

  const inBounds = (x: number, z: number): boolean =>
    x >= world.bounds.minX + BOUNDS_MARGIN &&
    x <= world.bounds.maxX - BOUNDS_MARGIN &&
    z >= world.bounds.minZ + BOUNDS_MARGIN &&
    z <= world.bounds.maxZ - BOUNDS_MARGIN;

  const valid = (x: number, z: number): boolean =>
    inBounds(x, z) && collision.resolveCircle(x, z, PLAYER_RADIUS, terrain.sampleHeight(x, z)).length === 0;

  const walkwayDistance = (x: number, z: number): number => {
    let best = Infinity;
    for (const segment of walkSegments) {
      const close = closestPointOnSegment(x, z, segment.ax, segment.az, segment.bx, segment.bz);
      best = Math.min(best, close.d2);
    }
    return Math.sqrt(best);
  };

  const areaPenalty = (x: number, z: number): number => {
    let penalty = 0;
    for (const area of world.areas) {
      if (!pointInPolygon(x, z, area.outline)) continue;
      if (area.kind === "water") return 1000;
      if (area.kind === "construction") penalty += 18;
      else if (area.kind === "parking") penalty += 10;
      else if (area.kind === "wood") penalty += 3;
      else if (area.kind === "grass" || area.kind === "plaza" || area.kind === "sports") penalty -= 2;
    }
    return penalty;
  };

  const scoreCandidate = (candidate: Candidate, targetX: number, targetZ: number): number => {
    const distance = Math.hypot(candidate.x - targetX, candidate.z - targetZ);
    const walkway = walkwayDistance(candidate.x, candidate.z);
    const walkwayBonus = walkway < 3 ? 5 : walkway < 6 ? 2 : 0;
    return distance + areaPenalty(candidate.x, candidate.z) - walkwayBonus - candidate.entranceBonus;
  };

  const solve = (targetX: number, targetZ: number): { x: number; z: number } | null => {
    if (valid(targetX, targetZ)) return { x: targetX, z: targetZ };

    const candidates: Candidate[] = [];
    for (const entrance of entrances) {
      const ex = entrance.position[0];
      const ez = entrance.position[1];
      if (Math.hypot(ex - targetX, ez - targetZ) > 70) continue;
      for (const radius of [0, 1.5, 3]) {
        const steps = radius === 0 ? 1 : 8;
        for (let i = 0; i < steps; i += 1) {
          const angle = (i / steps) * Math.PI * 2;
          const x = ex + Math.cos(angle) * radius;
          const z = ez + Math.sin(angle) * radius;
          if (valid(x, z)) candidates.push({ x, z, entranceBonus: 6 });
        }
      }
    }

    for (const radius of RING_RADII) {
      const ring: Candidate[] = [];
      const steps = Math.max(24, Math.round(radius * 1.4));
      for (let i = 0; i < steps; i += 1) {
        const angle = (i / steps) * Math.PI * 2;
        const x = targetX + Math.cos(angle) * radius;
        const z = targetZ + Math.sin(angle) * radius;
        if (valid(x, z)) ring.push({ x, z, entranceBonus: 0 });
      }
      if (ring.length > 0) {
        candidates.push(...ring);
        break;
      }
    }

    let best: Candidate | null = null;
    let bestScore = Infinity;
    for (const candidate of candidates) {
      const score = scoreCandidate(candidate, targetX, targetZ);
      if (score < bestScore) {
        best = candidate;
        bestScore = score;
      }
    }
    return best ? { x: best.x, z: best.z } : null;
  };

  return {
    destinationFor(landmarkId: string, currentYaw = 0): TeleportDestination | null {
      const landmark: WorldLandmark | undefined = world.landmarks.find((item) => item.id === landmarkId);
      if (!landmark) return null;
      const targetX = landmark.position[0];
      const targetZ = landmark.position[1];
      const arrival = solve(targetX, targetZ);
      if (!arrival) return null;
      return {
        x: arrival.x,
        z: arrival.z,
        yaw: yawToward(arrival.x, arrival.z, targetX, targetZ, currentYaw),
        targetX,
        targetZ,
        arrivalOffset: Math.hypot(arrival.x - targetX, arrival.z - targetZ),
      };
    },
  };
}
