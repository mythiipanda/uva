import type { Vec2, WorldSnapshot } from "../../src/types/world";
import type { WorldCollisionSystem } from "../../src/game/world/collision";
import { axisCoords, lawnAxis } from "../../src/game/world/lawn";
import { buildLawnSection } from "../../src/game/world/lawn-section";
import { measureArrivalTerrainStability } from "../../src/game/world/teleport-terrain";
import { createViewOccluderIndex } from "../../src/game/world/teleport-sightlines";
import { createTerrainSampler, type TerrainSampler } from "../../src/game/world/terrain-sampler";
import { treePlacement } from "../../src/game/world/tree-evidence";
import { VEGETATION_CLOSE_VIEW_TARGET } from "./visual-proof-gates";

export interface VisualProofVegetationDestination {
  x: number;
  z: number;
  yaw: number;
  targetX: number;
  targetZ: number;
  aimX: number;
  aimZ: number;
  arrivalOffset: number;
  groundY: number;
  targetTreeId: string;
  targetTreeHeightMeters: number;
  targetTreeCrownRadiusMeters: number;
  targetTreeConfidence: number;
  clusterTreeCount: number;
  measuredClusterTreeCount: number;
  viewConcept: string;
}

export interface VisualProofVegetationEvaluation {
  pass: boolean;
  reasons: string[];
  collisionHits: number;
  terrainMaxSlope: number;
  terrainRelief: number;
  canopyTotalSeverity: number;
  canopyMaxSeverity: number;
  closeBlockingTrunkSeverity: number;
  crossesBuilding: boolean;
  crossesWall: boolean;
  crossesLawnTerrace: boolean;
  viewpointAreaKinds: string[];
}

function yawToward(fromX: number, fromZ: number, toX: number, toZ: number): number {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function orient(ox: number, oz: number, px: number, pz: number, qx: number, qz: number): number {
  return (px - ox) * (qz - oz) - (pz - oz) * (qx - ox);
}

function segmentsIntersect(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const d1 = orient(c[0], c[1], d[0], d[1], a[0], a[1]);
  const d2 = orient(c[0], c[1], d[0], d[1], b[0], b[1]);
  const d3 = orient(a[0], a[1], b[0], b[1], c[0], c[1]);
  const d4 = orient(a[0], a[1], b[0], b[1], d[0], d[1]);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function crossesBuilding(world: WorldSnapshot, x0: number, z0: number, x1: number, z1: number): boolean {
  const a: Vec2 = [x0, z0];
  const b: Vec2 = [x1, z1];
  return world.buildings.some((building) =>
    building.footprint.some((point, index) => segmentsIntersect(a, b, point, building.footprint[(index + 1) % building.footprint.length]!)),
  );
}

function crossesWall(world: WorldSnapshot, x0: number, z0: number, x1: number, z1: number): boolean {
  const a: Vec2 = [x0, z0];
  const b: Vec2 = [x1, z1];
  return world.lines.some((line) =>
    (line.kind === "wall" || line.kind === "barrier") &&
    line.points.slice(0, -1).some((point, index) => segmentsIntersect(a, b, point, line.points[index + 1]!)),
  );
}

function crossesLawnTerrace(world: WorldSnapshot, terrain: TerrainSampler, x0: number, z0: number, x1: number, z1: number): boolean {
  const axis = lawnAxis(world);
  const section = axis ? buildLawnSection(world, terrain) : null;
  if (!axis || !section) return false;
  const c0 = axisCoords(axis, x0, z0);
  const c1 = axisCoords(axis, x1, z1);
  return section.terraceEdges.some((edge) => {
    const before = c0.t - edge.t;
    const after = c1.t - edge.t;
    if ((before <= 0 && after <= 0) || (before >= 0 && after >= 0) || Math.abs(after - before) < 1e-9) return false;
    const fraction = (edge.t - c0.t) / (c1.t - c0.t);
    if (fraction <= 0 || fraction >= 1) return false;
    const lateral = c0.l + (c1.l - c0.l) * fraction;
    return lateral >= edge.minL && lateral <= edge.maxL;
  });
}

function areaKindsAt(world: WorldSnapshot, x: number, z: number): string[] {
  return world.areas
    .filter((area) =>
      pointInPolygon(x, z, area.outline) &&
      !(area.holes ?? []).some((hole) => pointInPolygon(x, z, hole)),
    )
    .map((area) => area.kind);
}

function pointInPolygon(x: number, z: number, ring: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i]!;
    const b = ring[j]!;
    if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

export function evaluateVegetationCloseDestination(
  world: WorldSnapshot,
  collision: WorldCollisionSystem,
  destination: VisualProofVegetationDestination,
): VisualProofVegetationEvaluation {
  const terrain = createTerrainSampler(world.terrain);
  const stability = measureArrivalTerrainStability(terrain, destination.x, destination.z);
  const circleHits = collision.resolveCircle(destination.x, destination.z, 0.62, destination.groundY).length;
  const capsuleHits = collision.resolveCapsule(destination.x, destination.z, 0.62, destination.groundY + 0.03, destination.groundY + 1.95).length;
  const ray = collision.raycastDown(destination.x, destination.z, destination.groundY + 80);
  const occluders = createViewOccluderIndex(world);
  const canopy = occluders.assessCanopyComposition(destination.x, destination.z, destination.targetX, destination.targetZ);
  const trunks = occluders.assessSightline(destination.x, destination.z, destination.targetX, destination.targetZ);
  const closeBlockingTrunkSeverity = Math.max(0, ...trunks.occluders
    .filter((item) => item.id !== destination.targetTreeId && item.alongDistance < destination.arrivalOffset * 0.7)
    .map((item) => item.severity));
  const building = crossesBuilding(world, destination.x, destination.z, destination.targetX, destination.targetZ);
  const wall = crossesWall(world, destination.x, destination.z, destination.targetX, destination.targetZ);
  const terrace = crossesLawnTerrace(world, terrain, destination.x, destination.z, destination.targetX, destination.targetZ);
  const areas = areaKindsAt(world, destination.x, destination.z);
  const reasons: string[] = [];
  if (circleHits + capsuleHits > 0) reasons.push("collision");
  if (ray === null || Math.abs(ray - destination.groundY) > 0.05) reasons.push("non-terrain-support");
  if (stability.maxSlope > VEGETATION_CLOSE_VIEW_TARGET.maximumTerrainSlope) reasons.push("steep-terrain");
  if (stability.relief > VEGETATION_CLOSE_VIEW_TARGET.maximumTerrainReliefMeters) reasons.push("terrain-relief");
  if (building) reasons.push("building-crosses-sightline");
  if (wall) reasons.push("wall-crosses-sightline");
  if (terrace) reasons.push("lawn-terrace-crosses-sightline");
  if (!areas.includes("grass") && !areas.includes("wood")) reasons.push("viewpoint-not-open-vegetation-ground");
  if (canopy.totalSeverity < 0.75 || canopy.maxSeverity < 0.5) reasons.push("insufficient-canopy-composition");
  if (closeBlockingTrunkSeverity >= 0.65) reasons.push("close-trunk-blocks-target");
  return {
    pass: reasons.length === 0,
    reasons,
    collisionHits: circleHits + capsuleHits,
    terrainMaxSlope: stability.maxSlope,
    terrainRelief: stability.relief,
    canopyTotalSeverity: canopy.totalSeverity,
    canopyMaxSeverity: canopy.maxSeverity,
    closeBlockingTrunkSeverity,
    crossesBuilding: building,
    crossesWall: wall,
    crossesLawnTerrace: terrace,
    viewpointAreaKinds: areas,
  };
}

export function selectVegetationCloseViewpoint(
  world: WorldSnapshot,
  collision: WorldCollisionSystem,
): VisualProofVegetationDestination | null {
  const target = VEGETATION_CLOSE_VIEW_TARGET;
  const source = world.points.find((point) => point.id === target.treeId && point.kind === "tree");
  if (!source) return null;
  const placement = treePlacement(source);
  const measured = placement.measured;
  if (!measured) return null;

  const trees = world.points
    .filter((point) => point.kind === "tree")
    .map((point) => ({ id: point.id, ...treePlacement(point) }));
  const clusterTrees = trees.filter((tree) => Math.hypot(tree.x - placement.x, tree.z - placement.z) <= 28);
  const measuredClusterTreeCount = clusterTrees.filter((tree) => tree.measured).length;
  if (clusterTrees.length < target.minimumTreesWithin28m || measuredClusterTreeCount < target.minimumMeasuredTreesWithin28m) return null;

  const x = placement.x + Math.cos(target.standoffAngleRadians) * target.standoffMeters;
  const z = placement.z + Math.sin(target.standoffAngleRadians) * target.standoffMeters;
  const terrain = createTerrainSampler(world.terrain);
  const groundY = terrain.sampleHeight(x, z);
  const destination: VisualProofVegetationDestination = {
    x,
    z,
    yaw: yawToward(x, z, placement.x, placement.z),
    targetX: placement.x,
    targetZ: placement.z,
    aimX: placement.x,
    aimZ: placement.z,
    arrivalOffset: target.standoffMeters,
    groundY,
    targetTreeId: source.id,
    targetTreeHeightMeters: measured.heightMeters,
    targetTreeCrownRadiusMeters: measured.crownRadiusMeters,
    targetTreeConfidence: measured.confidence,
    clusterTreeCount: clusterTrees.length,
    measuredClusterTreeCount,
    viewConcept: target.viewConcept,
  };
  return evaluateVegetationCloseDestination(world, collision, destination).pass ? destination : null;
}
