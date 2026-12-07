import type { Vec2, WorldLine, WorldSnapshot } from "../../src/types/world";
import type { WorldCollisionSystem } from "../../src/game/world/collision";
import { createTerrainSampler } from "../../src/game/world/terrain-sampler";
import {
  CENTRAL_TO_MCCORMICK_RESIDENTIAL_EDGE_POSITIONS,
  MCCORMICK_RESIDENTIAL_COURT_LOOP_POSITIONS,
} from "./central-mccormick-route-evidence";
import { buildCampusRouteContinuities, type CampusRouteNetworkContinuity } from "./campus-route-continuity";

export const ROUTE_SEQUENCE_PROOF_SCHEMA_VERSION = 2;
export const ROUTE_SEQUENCE_MIN_FRAMES = 4;
export const ROUTE_SEQUENCE_EXPECTED_COUNT = 8;

export type RouteSequenceProofRole =
  | "lawn-southward"
  | "corner-threshold"
  | "control"
  | "mccormick-residential-edge"
  | "mccormick-court-loop"
  | "scott-stadium-arrival"
  | "jpj-arena-arrival"
  | "observatory-hill-arrival";

export type RouteSequenceFrameClassificationKind = "surface-pedestrian-line" | "intentional-open-space-origin";

export interface RouteSequenceFrameClassification {
  kind: RouteSequenceFrameClassificationKind;
  rationale: string | null;
  maxNearestLineDistanceMeters: number | null;
}

export interface RouteSequenceDefinition {
  id: string;
  label: string;
  proofRole: RouteSequenceProofRole;
  originLabel: string;
  destinationLabel: string;
  positions: Vec2[];
  frameClassifications?: Partial<Record<number, RouteSequenceFrameClassification>>;
  destinationFocus?: Vec2;
  networkContinuity?: CampusRouteNetworkContinuity;
}

export interface RouteSequenceFramePlan {
  index: number;
  x: number;
  z: number;
  yaw: number;
  targetX: number;
  targetZ: number;
  cumulativeDistanceMeters: number;
  distanceFromPreviousMeters: number;
  pathFraction: number;
  nearestLineId: string | null;
  nearestLineFeature: string | null;
  nearestLineDistanceMeters: number | null;
  classification: RouteSequenceFrameClassification;
}

export interface GroundedRouteSequenceFramePlan extends RouteSequenceFramePlan {
  terrainY: number;
  groundY: number;
  terrainToGroundDeltaMeters: number;
  collisionCircleHitIds: string[];
  collisionCapsuleHitIds: string[];
  collisionViolation: boolean;
}

export interface RouteSequencePlan {
  id: string;
  label: string;
  proofRole: RouteSequenceDefinition["proofRole"];
  ordered: true;
  origin: { label: string; x: number; z: number };
  destination: { label: string; x: number; z: number };
  connectivity: {
    method: "curated-ordered-pedestrian-frame-sequence";
    frameLineAssociation: "nearest-surface-pedestrian-line";
    maxNearestLineDistanceMeters: number;
    maxInteriorNearestLineDistanceMeters: number;
    lineIds: string[];
    networkContinuity?: CampusRouteNetworkContinuity;
  };
  path: {
    lengthMeters: number;
    pointCount: number;
    points: Vec2[];
  };
  sampling: {
    minFrames: number;
    frameCount: number;
    meanFrameSpacingMeters: number;
    maxFrameSpacingMeters: number;
  };
  frames: RouteSequenceFramePlan[];
}

function roundMeters(value: number): number {
  return Number(value.toFixed(3));
}

export function yawToward(fromX: number, fromZ: number, toX: number, toZ: number): number {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function linePoints(line: WorldLine): Vec2[] {
  return line.points as Vec2[];
}

function pointSegmentDistance(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lengthSquared = dx * dx + dz * dz;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lengthSquared));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

export function nearestSurfacePedestrianLine(world: WorldSnapshot, x: number, z: number): {
  lineId: string;
  feature: string | null;
  distanceMeters: number;
} | null {
  let best: { lineId: string; feature: string | null; distanceMeters: number } | null = null;
  for (const line of world.lines) {
    if (line.kind !== "path" || (line.circulation?.layer ?? 0) < 0 || line.circulation?.structure === "tunnel" || line.circulation?.feature === "corridor") continue;
    const points = linePoints(line);
    for (let index = 0; index < points.length - 1; index += 1) {
      const a = points[index]!;
      const b = points[index + 1]!;
      const distanceMeters = pointSegmentDistance(x, z, a[0], a[1], b[0], b[1]);
      if (!best || distanceMeters < best.distanceMeters) {
        best = { lineId: line.id, feature: line.circulation?.feature ?? null, distanceMeters };
      }
    }
  }
  return best ? { ...best, distanceMeters: roundMeters(best.distanceMeters) } : null;
}

const SURFACE_PEDESTRIAN_LINE_CLASSIFICATION: RouteSequenceFrameClassification = {
  kind: "surface-pedestrian-line",
  rationale: null,
  maxNearestLineDistanceMeters: null,
};

const CENTRAL_LAWN_OPEN_SPACE_CLASSIFICATION: RouteSequenceFrameClassification = {
  kind: "intentional-open-space-origin",
  rationale: "central Lawn axis composition origin; intentional open-space evidence rather than path-center proof",
  maxNearestLineDistanceMeters: 30,
};

const LAWN_POSITIONS: Vec2[] = [
  [-56.826, 133.862], [-62.985, 163.01], [-43.796, 180.917], [-55.787, 214.036],
  [-69.375, 246.287], [-82.335, 278.795], [-85.987, 310.88], [-56.997, 327.971],
  [-24.837, 341.772], [-34.455, 373.389], [-34.645, 406.611], [-69.521, 407.944],
];

const CORNER_POSITIONS: Vec2[] = [
  [-56.826, 133.862], [-59.246, 164.605], [-47.364, 188.731], [-60.565, 225.255],
  [-47.935, 250.028], [-11.945, 243.878], [22.379, 234.332], [40.036, 201.804],
  [63.065, 179.398], [83.695, 161.44], [116.133, 167.661], [144.692, 142.952],
  [181.194, 129.401], [219.831, 129.422], [256.202, 143.419], [289.498, 163.819],
  [322.341, 180.304], [340.148, 145.888], [354.34, 109.495], [333.162, 90.827],
];

const CONTROL_POSITIONS: Vec2[] = [
  [-102.9, 408.9], [-80.784, 408.39], [-58.678, 407.436], [-36.6, 407.1],
];

export function createRouteSequenceDefinitions(world: WorldSnapshot): RouteSequenceDefinition[] {
  const campusRoutes = buildCampusRouteContinuities(world).map((route) => ({
    id: route.spec.sequenceId,
    label: route.spec.label,
    proofRole: route.spec.proofRole,
    originLabel: "central Lawn axis intentional open-space frame",
    destinationLabel: route.spec.destinationLabel,
    positions: route.positions,
    destinationFocus: route.spec.landmarkPosition,
    frameClassifications: { 0: CENTRAL_LAWN_OPEN_SPACE_CLASSIFICATION },
    networkContinuity: route.continuity,
  } satisfies RouteSequenceDefinition));
  return [
    {
      id: "lawn-to-south-lawn-nau",
      label: "Central Lawn toward the South Lawn/Monroe-Nau approach",
      proofRole: "lawn-southward",
      originLabel: "central Lawn axis",
      destinationLabel: "South Lawn/Monroe-Nau outdoor approach",
      positions: LAWN_POSITIONS,
      frameClassifications: { 0: CENTRAL_LAWN_OPEN_SPACE_CLASSIFICATION },
    },
    {
      id: "central-to-corner-threshold",
      label: "Central Lawn toward the Corner urban threshold",
      proofRole: "corner-threshold",
      originLabel: "central Lawn axis",
      destinationLabel: "Wertland/Corner urban threshold outdoor approach",
      positions: CORNER_POSITIONS,
      frameClassifications: { 0: CENTRAL_LAWN_OPEN_SPACE_CLASSIFICATION },
    },
    {
      id: "control-south-walk",
      label: "Control: straight South Walk sidewalk sequence",
      proofRole: "control",
      originLabel: "South Walk west control",
      destinationLabel: "South Walk east control",
      positions: CONTROL_POSITIONS,
    },
    {
      id: "central-to-mccormick-residential-edge-v1",
      label: "Central Lawn toward the McCormick Road and Bonnycastle residential edge",
      proofRole: "mccormick-residential-edge",
      originLabel: "central Lawn axis intentional open-space frame",
      destinationLabel: "Bonnycastle Drive crossing at McCormick residential edge",
      positions: CENTRAL_TO_MCCORMICK_RESIDENTIAL_EDGE_POSITIONS,
      frameClassifications: { 0: CENTRAL_LAWN_OPEN_SPACE_CLASSIFICATION },
    },
    {
      id: "mccormick-residential-court-loop-v1",
      label: "McCormick/Bonnycastle residential edge through lower court, Dabney/Kent courtyard, and northern residential edge",
      proofRole: "mccormick-court-loop",
      originLabel: "Bonnycastle Drive crossing end",
      destinationLabel: "northern residential edge near Humphreys/Page",
      positions: MCCORMICK_RESIDENTIAL_COURT_LOOP_POSITIONS,
    },
    ...campusRoutes,
  ];
}

export function planRouteSequence(world: WorldSnapshot, definition: RouteSequenceDefinition): RouteSequencePlan {
  if (definition.positions.length < ROUTE_SEQUENCE_MIN_FRAMES) throw new Error(`${definition.id}: at least ${ROUTE_SEQUENCE_MIN_FRAMES} frames are required`);
  const distances = definition.positions.slice(1).map((point, index) => {
    const previous = definition.positions[index]!;
    return Math.hypot(point[0] - previous[0], point[1] - previous[1]);
  });
  const lengthMeters = distances.reduce((sum, distance) => sum + distance, 0);
  if (lengthMeters < 1) throw new Error(`${definition.id}: route length is degenerate`);
  const frames: RouteSequenceFramePlan[] = [];
  const lineIds = new Set<string>();
  let cumulative = 0;
  let maxNearestLineDistanceMeters = 0;
  let maxInteriorNearestLineDistanceMeters = 0;
  for (const [index, point] of definition.positions.entries()) {
    if (index > 0) cumulative += distances[index - 1]!;
    const next = definition.positions[index + 1];
    const previous = definition.positions[index - 1];
    if (!next && !previous) throw new Error(`${definition.id}: route needs a direction target`);
    const destinationFocus = !next ? definition.destinationFocus : undefined;
    const yaw = next
      ? yawToward(point[0], point[1], next[0], next[1])
      : destinationFocus
        ? yawToward(point[0], point[1], destinationFocus[0], destinationFocus[1])
        : yawToward(previous![0], previous![1], point[0], point[1]);
    const finalExtrapolation = next || destinationFocus ? 0 : Math.max(4, distances[index - 1]! * 0.35);
    const targetX = next ? next[0] : destinationFocus ? destinationFocus[0] : point[0] - Math.sin(yaw) * finalExtrapolation;
    const targetZ = next ? next[1] : destinationFocus ? destinationFocus[1] : point[1] - Math.cos(yaw) * finalExtrapolation;
    const nearest = nearestSurfacePedestrianLine(world, point[0], point[1]);
    const classification = definition.frameClassifications?.[index] ?? SURFACE_PEDESTRIAN_LINE_CLASSIFICATION;
    if (nearest) {
      lineIds.add(nearest.lineId);
      maxNearestLineDistanceMeters = Math.max(maxNearestLineDistanceMeters, nearest.distanceMeters);
      if (index > 0) maxInteriorNearestLineDistanceMeters = Math.max(maxInteriorNearestLineDistanceMeters, nearest.distanceMeters);
    }
    frames.push({
      index,
      x: point[0],
      z: point[1],
      yaw: Number(yaw.toFixed(6)),
      targetX: roundMeters(targetX),
      targetZ: roundMeters(targetZ),
      cumulativeDistanceMeters: roundMeters(cumulative),
      distanceFromPreviousMeters: index === 0 ? 0 : roundMeters(distances[index - 1]!),
      pathFraction: Number((cumulative / lengthMeters).toFixed(6)),
      nearestLineId: nearest?.lineId ?? null,
      nearestLineFeature: nearest?.feature ?? null,
      nearestLineDistanceMeters: nearest?.distanceMeters ?? null,
      classification: { ...classification },
    });
  }
  return {
    id: definition.id,
    label: definition.label,
    proofRole: definition.proofRole,
    ordered: true,
    origin: { label: definition.originLabel, x: definition.positions[0]![0], z: definition.positions[0]![1] },
    destination: { label: definition.destinationLabel, x: definition.positions.at(-1)![0], z: definition.positions.at(-1)![1] },
    connectivity: {
      method: "curated-ordered-pedestrian-frame-sequence",
      frameLineAssociation: "nearest-surface-pedestrian-line",
      maxNearestLineDistanceMeters: roundMeters(maxNearestLineDistanceMeters),
      maxInteriorNearestLineDistanceMeters: roundMeters(maxInteriorNearestLineDistanceMeters),
      lineIds: [...lineIds].sort(),
      ...(definition.networkContinuity ? { networkContinuity: definition.networkContinuity } : {}),
    },
    path: {
      lengthMeters: roundMeters(lengthMeters),
      pointCount: definition.positions.length,
      points: definition.positions.map((point) => [point[0], point[1]]),
    },
    sampling: {
      minFrames: ROUTE_SEQUENCE_MIN_FRAMES,
      frameCount: frames.length,
      meanFrameSpacingMeters: roundMeters(lengthMeters / (frames.length - 1)),
      maxFrameSpacingMeters: roundMeters(Math.max(...distances)),
    },
    frames,
  };
}

export function groundRouteSequenceFrames(
  world: WorldSnapshot,
  collision: WorldCollisionSystem,
  frames: readonly RouteSequenceFramePlan[],
): GroundedRouteSequenceFramePlan[] {
  const terrain = createTerrainSampler(world.terrain);
  return frames.map((frame) => {
    const terrainY = terrain.sampleHeight(frame.x, frame.z);
    const groundY = collision.raycastDown(frame.x, frame.z, terrainY + 3) ?? terrainY;
    const collisionCircleHitIds = collision.resolveCircle(frame.x, frame.z, 0.62, groundY).map((hit) => hit.id);
    const collisionCapsuleHitIds = collision.resolveCapsule(frame.x, frame.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    return {
      ...frame,
      terrainY: roundMeters(terrainY),
      groundY: roundMeters(groundY),
      terrainToGroundDeltaMeters: roundMeters(groundY - terrainY),
      collisionCircleHitIds,
      collisionCapsuleHitIds,
      collisionViolation: collisionCircleHitIds.length > 0 || collisionCapsuleHitIds.length > 0,
    };
  });
}
