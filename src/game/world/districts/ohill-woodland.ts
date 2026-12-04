import type { Vec2, WorldPoint, WorldSnapshot } from "@/types/world";
import { closestPointOnSegment, hashString, mulberry32, pointInPolygon, polygonDistance, ringDistance } from "../geo";
import {
  OHILL_WOODLAND_POLYGON_ID,
  OHILL_WOODLAND_PROOF_DESTINATION,
  OHILL_WOODLAND_SIGHT_CORRIDOR,
} from "./ohill-woodland-evidence";

export const OHILL_WOODLAND_TREE_ID_PREFIX = "ohill-woodland-edge-";
export const OHILL_WOODLAND_INTERIOR_ID_PREFIX = "ohill-woodland-interior-";
export const OHILL_WOODLAND_CELL_KEY = "ohill-woodland";
export const OHILL_WOODLAND_GENERATION_SEED = "ohill-vista-woodland-v1-20261204a";
export const OHILL_WOODLAND_DETAILED_TARGET = 64;
export const OHILL_WOODLAND_INTERIOR_TARGET = 320;
export const OHILL_WOODLAND_MAX_GENERATED = 460;

export const OHILL_WOODLAND_EDGE_BAND = {
  minimumMeters: 2.2,
  maximumMeters: 26,
  vistaShare: 0.66,
} as const;

export const OHILL_WOODLAND_AVOIDANCE = {
  detailedCirculationMarginMeters: 2.2,
  interiorCirculationMarginMeters: 0.8,
  detailedBuildingMarginMeters: 3,
  interiorBuildingMarginMeters: 1,
  detailedLanduseMarginMeters: 1.5,
  interiorLanduseMarginMeters: 0.5,
  detailedProofCapsuleClearanceMeters: 2.8,
  interiorProofCapsuleClearanceMeters: 3.5,
  interiorMinimumEdgeMeters: 12,
  detailedSpacingMeters: 9.5,
  interiorSpacingMeters: 12.5,
} as const;

export type OHillWoodlandArchetype = "spreading" | "rounded" | "upright";

export interface OHillWoodlandDetailedTree extends WorldPoint {
  kind: "tree";
  edgeDistanceMeters: number;
  vistaFacing: boolean;
}

export interface OHillWoodlandInteriorCanopy {
  id: string;
  position: Vec2;
  crownRadiusMeters: number;
  crownBaseHeightMeters: number;
  crownTopHeightMeters: number;
  archetype: OHillWoodlandArchetype;
  corridorFrame: boolean;
}

export interface OHillWoodlandGenerationSummary {
  polygonId: string | null;
  detailedCount: number;
  interiorCount: number;
  totalCount: number;
  corridorFrameCount: number;
  corridorNegativeSideCount: number;
  corridorPositiveSideCount: number;
  edgeToleranceMeters: 0;
  vistaFacingDetailedCount: number;
  rejectionCounts: Record<string, number>;
}

export interface OHillWoodlandPlan {
  seed: string;
  detailedTrees: OHillWoodlandDetailedTree[];
  interiorCanopies: OHillWoodlandInteriorCanopy[];
  summary: OHillWoodlandGenerationSummary;
}

export interface OHillWoodlandCorridorMetrics {
  alongMeters: number;
  lateralMeters: number;
}

interface Bounds {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

interface ConstraintLine {
  points: readonly Vec2[];
  width: number;
}

interface ConstraintPolygon {
  outline: readonly Vec2[];
  holes: readonly Vec2[][];
}

function emptyPlan(): OHillWoodlandPlan {
  return {
    seed: OHILL_WOODLAND_GENERATION_SEED,
    detailedTrees: [],
    interiorCanopies: [],
    summary: {
      polygonId: null,
      detailedCount: 0,
      interiorCount: 0,
      totalCount: 0,
      corridorFrameCount: 0,
      corridorNegativeSideCount: 0,
      corridorPositiveSideCount: 0,
      edgeToleranceMeters: 0,
      vistaFacingDetailedCount: 0,
      rejectionCounts: {},
    },
  };
}

function boundsOf(points: readonly Vec2[]): Bounds {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point[0]);
    minZ = Math.min(minZ, point[1]);
    maxX = Math.max(maxX, point[0]);
    maxZ = Math.max(maxZ, point[1]);
  }
  return { minX, minZ, maxX, maxZ };
}

function boundsOverlap(a: Bounds, b: Bounds): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minZ <= b.maxZ && a.maxZ >= b.minZ;
}

function expandBounds(bounds: Bounds, amount: number): Bounds {
  return {
    minX: bounds.minX - amount,
    minZ: bounds.minZ - amount,
    maxX: bounds.maxX + amount,
    maxZ: bounds.maxZ + amount,
  };
}

function distanceToPolyline(x: number, z: number, points: readonly Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]!;
    const b = points[i + 1]!;
    best = Math.min(best, closestPointOnSegment(x, z, a[0], a[1], b[0], b[1]).d2);
  }
  return Math.sqrt(best);
}

export function isOHillWoodlandTreeId(id: string): boolean {
  return id.startsWith(OHILL_WOODLAND_TREE_ID_PREFIX);
}

export function ohillWoodlandCorridorMetrics(x: number, z: number, rotundaPosition: Vec2): OHillWoodlandCorridorMetrics {
  const dx = rotundaPosition[0] - OHILL_WOODLAND_PROOF_DESTINATION.x;
  const dz = rotundaPosition[1] - OHILL_WOODLAND_PROOF_DESTINATION.z;
  const length = Math.hypot(dx, dz) || 1;
  const ux = dx / length;
  const uz = dz / length;
  const rx = x - OHILL_WOODLAND_PROOF_DESTINATION.x;
  const rz = z - OHILL_WOODLAND_PROOF_DESTINATION.z;
  return {
    alongMeters: rx * ux + rz * uz,
    lateralMeters: rx * uz - rz * ux,
  };
}

function archetypeFor(random: number): OHillWoodlandArchetype {
  if (random < 0.38) return "spreading";
  if (random < 0.76) return "rounded";
  return "upright";
}

function makeInteriorCanopy(id: string, position: Vec2, corridorFrame: boolean): OHillWoodlandInteriorCanopy {
  const rng = mulberry32(hashString(id));
  const archetype = archetypeFor(rng());
  const radiusNoise = rng();
  const topNoise = rng();
  const baseNoise = rng();
  const crownRadiusMeters = corridorFrame ? 6.2 + radiusNoise * 1.6 : 7.8 + radiusNoise * 3.8;
  const crownTopHeightMeters = corridorFrame ? 12.5 + topNoise * 3.5 : 13.5 + topNoise * 5.2;
  const crownBaseHeightMeters = corridorFrame ? 4.1 + baseNoise * 1.4 : 4.4 + baseNoise * 2.1;
  return {
    id,
    position,
    crownRadiusMeters,
    crownBaseHeightMeters: Math.min(crownBaseHeightMeters, crownTopHeightMeters * 0.48),
    crownTopHeightMeters,
    archetype,
    corridorFrame,
  };
}

export function generateOHillWoodland(world: WorldSnapshot): OHillWoodlandPlan {
  const area = world.areas.find((candidate) => candidate.id === OHILL_WOODLAND_POLYGON_ID && candidate.kind === "wood");
  const rotunda = world.landmarks.find((landmark) => landmark.id === "rotunda");
  if (!area || !rotunda) return emptyPlan();

  const outline = area.outline;
  const woodlandBounds = boundsOf(outline);
  const constraintBounds = expandBounds(woodlandBounds, 42);
  const lines: ConstraintLine[] = world.lines
    .filter((line) => (line.kind === "road" || line.kind === "path" || line.kind === "water") && boundsOverlap(boundsOf(line.points), constraintBounds))
    .map((line) => ({ points: line.points, width: line.width }));
  const excludedAreaKinds = new Set(["parking", "plaza", "water", "sports", "construction"]);
  const excludedAreas: ConstraintPolygon[] = world.areas
    .filter((candidate) => excludedAreaKinds.has(candidate.kind) && boundsOverlap(boundsOf(candidate.outline), constraintBounds))
    .map((candidate) => ({ outline: candidate.outline, holes: candidate.holes ?? [] }));
  const buildings: ConstraintPolygon[] = world.buildings
    .filter((building) => boundsOverlap(boundsOf(building.footprint), constraintBounds))
    .map((building) => ({ outline: building.footprint, holes: building.holes ?? [] }));

  const rejectionCounts: Record<string, number> = {};
  const reject = (reason: string): string => {
    rejectionCounts[reason] = (rejectionCounts[reason] ?? 0) + 1;
    return reason;
  };

  const validate = (x: number, z: number, tier: "detailed" | "interior"): { ok: boolean; reason: string | null; edgeDistanceMeters: number } => {
    if (!pointInPolygon(x, z, outline)) return { ok: false, reason: reject("outside-immediate-polygon"), edgeDistanceMeters: 0 };
    const edgeDistanceMeters = ringDistance(x, z, outline);
    if (tier === "detailed") {
      if (edgeDistanceMeters < OHILL_WOODLAND_EDGE_BAND.minimumMeters || edgeDistanceMeters > OHILL_WOODLAND_EDGE_BAND.maximumMeters) {
        return { ok: false, reason: reject("outside-detailed-edge-band"), edgeDistanceMeters };
      }
    } else if (edgeDistanceMeters < OHILL_WOODLAND_AVOIDANCE.interiorMinimumEdgeMeters) {
      return { ok: false, reason: reject("too-close-to-woodland-edge"), edgeDistanceMeters };
    }

    const corridor = ohillWoodlandCorridorMetrics(x, z, rotunda.position);
    if (
      corridor.alongMeters >= -2 &&
      corridor.alongMeters <= OHILL_WOODLAND_SIGHT_CORRIDOR.firstMeters + 2 &&
      Math.abs(corridor.lateralMeters) < OHILL_WOODLAND_SIGHT_CORRIDOR.canopyCenterExclusionHalfWidthMeters
    ) {
      return { ok: false, reason: reject("rotunda-corridor-center"), edgeDistanceMeters };
    }

    const proofClearance = tier === "detailed"
      ? OHILL_WOODLAND_AVOIDANCE.detailedProofCapsuleClearanceMeters
      : OHILL_WOODLAND_AVOIDANCE.interiorProofCapsuleClearanceMeters;
    if (Math.hypot(x - OHILL_WOODLAND_PROOF_DESTINATION.x, z - OHILL_WOODLAND_PROOF_DESTINATION.z) < proofClearance) {
      return { ok: false, reason: reject("proof-capsule"), edgeDistanceMeters };
    }

    const circulationMargin = tier === "detailed"
      ? OHILL_WOODLAND_AVOIDANCE.detailedCirculationMarginMeters
      : OHILL_WOODLAND_AVOIDANCE.interiorCirculationMarginMeters;
    for (const line of lines) {
      if (distanceToPolyline(x, z, line.points) < line.width / 2 + circulationMargin) {
        return { ok: false, reason: reject("circulation-clear-zone"), edgeDistanceMeters };
      }
    }

    const buildingMargin = tier === "detailed"
      ? OHILL_WOODLAND_AVOIDANCE.detailedBuildingMarginMeters
      : OHILL_WOODLAND_AVOIDANCE.interiorBuildingMarginMeters;
    for (const building of buildings) {
      if (polygonDistance(x, z, building.outline, building.holes) < buildingMargin) {
        return { ok: false, reason: reject("building-clear-zone"), edgeDistanceMeters };
      }
    }

    const landuseMargin = tier === "detailed"
      ? OHILL_WOODLAND_AVOIDANCE.detailedLanduseMarginMeters
      : OHILL_WOODLAND_AVOIDANCE.interiorLanduseMarginMeters;
    for (const excluded of excludedAreas) {
      if (polygonDistance(x, z, excluded.outline, excluded.holes) < landuseMargin) {
        return { ok: false, reason: reject("excluded-landuse"), edgeDistanceMeters };
      }
    }

    return { ok: true, reason: null, edgeDistanceMeters };
  };

  const spacingClear = (x: number, z: number, accepted: readonly { position: Vec2 }[], spacing: number): boolean => {
    const spacing2 = spacing * spacing;
    for (const item of accepted) {
      const dx = x - item.position[0];
      const dz = z - item.position[1];
      if (dx * dx + dz * dz < spacing2) return false;
    }
    return true;
  };

  const corridorCrownClear = (canopy: OHillWoodlandInteriorCanopy): boolean => {
    const corridor = ohillWoodlandCorridorMetrics(canopy.position[0], canopy.position[1], rotunda.position);
    if (corridor.alongMeters < 0 || corridor.alongMeters > OHILL_WOODLAND_SIGHT_CORRIDOR.firstMeters) return true;
    return Math.abs(corridor.lateralMeters) - canopy.crownRadiusMeters >= OHILL_WOODLAND_SIGHT_CORRIDOR.framingCentralClearanceMeters;
  };

  const detailedTrees: OHillWoodlandDetailedTree[] = [];
  const interiorCanopies: OHillWoodlandInteriorCanopy[] = [];
  const rng = mulberry32(hashString(OHILL_WOODLAND_GENERATION_SEED));
  const vistaTarget = Math.round(OHILL_WOODLAND_DETAILED_TARGET * OHILL_WOODLAND_EDGE_BAND.vistaShare);
  let vistaFacingDetailedCount = 0;
  let attempts = 0;
  while (detailedTrees.length < OHILL_WOODLAND_DETAILED_TARGET && attempts < 42_000) {
    attempts += 1;
    const x = woodlandBounds.minX + rng() * (woodlandBounds.maxX - woodlandBounds.minX);
    const z = woodlandBounds.minZ + rng() * (woodlandBounds.maxZ - woodlandBounds.minZ);
    const corridor = ohillWoodlandCorridorMetrics(x, z, rotunda.position);
    const vistaFacing = corridor.alongMeters > 0;
    if (vistaFacingDetailedCount < vistaTarget && !vistaFacing) continue;
    const valid = validate(x, z, "detailed");
    if (!valid.ok) continue;
    if (!spacingClear(x, z, detailedTrees, OHILL_WOODLAND_AVOIDANCE.detailedSpacingMeters)) {
      reject("detailed-spacing");
      continue;
    }
    if (vistaFacing) vistaFacingDetailedCount += 1;
    detailedTrees.push({
      id: `${OHILL_WOODLAND_TREE_ID_PREFIX}${String(detailedTrees.length).padStart(2, "0")}`,
      position: [x, z],
      kind: "tree",
      edgeDistanceMeters: valid.edgeDistanceMeters,
      vistaFacing,
    });
  }

  const frameAlong = [24, 42, 60, 78, 96, 114];
  const dx = rotunda.position[0] - OHILL_WOODLAND_PROOF_DESTINATION.x;
  const dz = rotunda.position[1] - OHILL_WOODLAND_PROOF_DESTINATION.z;
  const corridorLength = Math.hypot(dx, dz) || 1;
  const ux = dx / corridorLength;
  const uz = dz / corridorLength;
  for (const baseAlong of frameAlong) {
    for (const side of [-1, 1] as const) {
      const frameSeed = `${OHILL_WOODLAND_GENERATION_SEED}:frame:${baseAlong}:${side}`;
      const frameRng = mulberry32(hashString(frameSeed));
      const along = baseAlong + (frameRng() - 0.5) * 7;
      const lateralJitter = (frameRng() - 0.5) * 1.4;
      let accepted: OHillWoodlandInteriorCanopy | null = null;
      for (let step = 0; step < 48 && !accepted; step += 1) {
        const lateral = side * (15 + step * 0.85 + lateralJitter);
        const x = OHILL_WOODLAND_PROOF_DESTINATION.x + ux * along + uz * lateral;
        const z = OHILL_WOODLAND_PROOF_DESTINATION.z + uz * along - ux * lateral;
        const valid = validate(x, z, "interior");
        if (!valid.ok) continue;
        if (!spacingClear(x, z, interiorCanopies, OHILL_WOODLAND_AVOIDANCE.interiorSpacingMeters)) continue;
        const id = `${OHILL_WOODLAND_INTERIOR_ID_PREFIX}frame-${baseAlong}-${side < 0 ? "n" : "s"}`;
        const canopy = makeInteriorCanopy(id, [x, z], true);
        if (!corridorCrownClear(canopy)) continue;
        accepted = canopy;
      }
      if (accepted) interiorCanopies.push(accepted);
      else reject("corridor-frame-unplaced");
    }
  }

  interface InteriorCandidate {
    id: string;
    x: number;
    z: number;
    order: number;
  }

  const candidates: InteriorCandidate[] = [];
  const cellSize = 18;
  const minCellX = Math.floor(woodlandBounds.minX / cellSize);
  const maxCellX = Math.floor(woodlandBounds.maxX / cellSize);
  const minCellZ = Math.floor(woodlandBounds.minZ / cellSize);
  const maxCellZ = Math.floor(woodlandBounds.maxZ / cellSize);
  for (let ix = minCellX; ix <= maxCellX; ix += 1) {
    for (let iz = minCellZ; iz <= maxCellZ; iz += 1) {
      const cellSeed = `${OHILL_WOODLAND_GENERATION_SEED}:cell:${ix}:${iz}`;
      const cellRng = mulberry32(hashString(cellSeed));
      const x = (ix + 0.5) * cellSize + (cellRng() - 0.5) * 12.5;
      const z = (iz + 0.5) * cellSize + (cellRng() - 0.5) * 12.5;
      candidates.push({
        id: `${OHILL_WOODLAND_INTERIOR_ID_PREFIX}${ix}-${iz}`,
        x,
        z,
        order: hashString(cellSeed),
      });
    }
  }
  candidates.sort((a, b) => a.order - b.order);

  for (const candidate of candidates) {
    if (interiorCanopies.length >= OHILL_WOODLAND_INTERIOR_TARGET) break;
    const valid = validate(candidate.x, candidate.z, "interior");
    if (!valid.ok) continue;
    if (!spacingClear(candidate.x, candidate.z, interiorCanopies, OHILL_WOODLAND_AVOIDANCE.interiorSpacingMeters)) {
      reject("interior-spacing");
      continue;
    }
    const canopy = makeInteriorCanopy(candidate.id, [candidate.x, candidate.z], false);
    if (!corridorCrownClear(canopy)) {
      reject("corridor-crown-clearance");
      continue;
    }
    interiorCanopies.push(canopy);
  }

  let corridorFrameCount = 0;
  let corridorNegativeSideCount = 0;
  let corridorPositiveSideCount = 0;
  for (const canopy of interiorCanopies) {
    if (canopy.corridorFrame) corridorFrameCount += 1;
    const corridor = ohillWoodlandCorridorMetrics(canopy.position[0], canopy.position[1], rotunda.position);
    if (corridor.alongMeters >= 0 && corridor.alongMeters <= OHILL_WOODLAND_SIGHT_CORRIDOR.firstMeters) {
      if (corridor.lateralMeters < 0) corridorNegativeSideCount += 1;
      else corridorPositiveSideCount += 1;
    }
  }

  return {
    seed: OHILL_WOODLAND_GENERATION_SEED,
    detailedTrees,
    interiorCanopies,
    summary: {
      polygonId: OHILL_WOODLAND_POLYGON_ID,
      detailedCount: detailedTrees.length,
      interiorCount: interiorCanopies.length,
      totalCount: detailedTrees.length + interiorCanopies.length,
      corridorFrameCount,
      corridorNegativeSideCount,
      corridorPositiveSideCount,
      edgeToleranceMeters: 0,
      vistaFacingDetailedCount,
      rejectionCounts,
    },
  };
}
