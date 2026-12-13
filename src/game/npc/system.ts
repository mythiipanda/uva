import { distance2D } from "@/game/events/world";
import type { GameplayWorld } from "@/game/events/types";
import type { Vec2, WorldLine, WorldSnapshot } from "@/types/world";
import { closestPointOnSegment } from "@/game/world/geo";
import { axisCoords, axisPoint, axisYaw, type LawnAxis } from "@/game/world/lawn";
import { buildLawnSection, LAWN_TERRACE_EDGE_TS } from "@/game/world/lawn-section";
import {
  JOGGER_COUNT,
  JOGGER_SPEED,
  RUSH_SPEED_FACTOR,
  RUSH_WALKER_BONUS,
  SHUTTLE_DWELL_SECONDS,
  SHUTTLE_SPEED,
  WALKER_SPEED_MAX,
  WALKER_SPEED_MIN,
  classRush,
  createSeededRng,
  frisbeeEnabled,
  joggersEnabled,
  shuttleRunning,
  singersEnabled,
  sittersEnabled,
  targetWalkers,
} from "./schedule";
import { createPedestrianNetwork, type PedestrianSpawn, type PedestrianSpawnCandidate } from "./pedestrian-network";
import type { DiscState, NpcContext, NpcKind, NpcState, NpcSystem, NpcSystemOptions } from "./types";

interface InternalNpc extends NpcState {
  targetX?: number;
  targetZ?: number;
  dwell?: number;
  groupId?: string;
  waypointIndex?: number;
  pathId?: string;
  pathDistance?: number;
  pathDirection?: 1 | -1;
  pathLateral?: number;
  plazaId?: string;
  ambientSlotId?: string;
}

interface FrisbeeGroup {
  groupId: string;
  thrower: InternalNpc;
  catcher: InternalNpc;
  t: number;
  direction: 1 | -1;
}


interface LawnAmbientZone {
  axis: LawnAxis;
  minT: number;
  maxT: number;
  minL: number;
  maxL: number;
  circulation: Array<{
    line: WorldLine;
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    clearance: number;
  }>;
}

const LAWN_AMBIENT_EDGE_MARGIN = 2.4;
const LAWN_AMBIENT_END_MARGIN = 5;
const LAWN_TERRACE_HAZARD_HALF_WIDTH = 2.8;
const LAWN_STATIC_PATH_CLEARANCE = 1.1;
const LAWN_AMBIENT_LINE_KINDS = new Set([
  "path",
  "footway",
  "sidewalk",
  "steps",
  "crossing",
  "pedestrian",
  "road",
  "water",
  "wall",
  "retaining-wall",
  "rail",
  "barrier",
]);

function createLawnAmbientZone(world: GameplayWorld): LawnAmbientZone | null {
  // buildLawnSection consumes only the landmark/area/line slices here, but
  // its declared input is the full renderer snapshot. Gameplay is narrower.
  const section = buildLawnSection({ ...world, lines: world.lines ?? [] } as unknown as WorldSnapshot);
  if (!section) return null;
  const axis = section.axis;
  const extents = { minT: section.minT, maxT: section.maxT, minL: section.minL, maxL: section.maxL };

  const corners = [
    axisPoint(axis, extents.minT, extents.minL),
    axisPoint(axis, extents.minT, extents.maxL),
    axisPoint(axis, extents.maxT, extents.minL),
    axisPoint(axis, extents.maxT, extents.maxL),
  ];
  const minX = Math.min(...corners.map((point) => point[0])) - 8;
  const maxX = Math.max(...corners.map((point) => point[0])) + 8;
  const minZ = Math.min(...corners.map((point) => point[1])) - 8;
  const maxZ = Math.max(...corners.map((point) => point[1])) + 8;
  const circulation: LawnAmbientZone["circulation"] = [];
  for (const line of world.lines ?? []) {
    if (!LAWN_AMBIENT_LINE_KINDS.has(line.kind) || line.points.length < 2) continue;
    const lineMinX = Math.min(...line.points.map((point) => point[0]));
    const lineMaxX = Math.max(...line.points.map((point) => point[0]));
    const lineMinZ = Math.min(...line.points.map((point) => point[1]));
    const lineMaxZ = Math.max(...line.points.map((point) => point[1]));
    if (lineMaxX < minX || lineMinX > maxX || lineMaxZ < minZ || lineMinZ > maxZ) continue;
    const width = line.width ?? (line.kind === "road" ? 5 : 2);
    circulation.push({
      line,
      minX: lineMinX,
      maxX: lineMaxX,
      minZ: lineMinZ,
      maxZ: lineMaxZ,
      clearance: width * 0.5 + LAWN_STATIC_PATH_CLEARANCE,
    });
  }
  return { axis, ...extents, circulation };
}

function lawnAmbientPointClear(zone: LawnAmbientZone, x: number, z: number): boolean {
  const coords = axisCoords(zone.axis, x, z);
  if (coords.t < zone.minT + LAWN_AMBIENT_END_MARGIN || coords.t > zone.maxT - LAWN_AMBIENT_END_MARGIN) return false;
  if (coords.l < zone.minL + LAWN_AMBIENT_EDGE_MARGIN || coords.l > zone.maxL - LAWN_AMBIENT_EDGE_MARGIN) return false;
  for (const terraceT of LAWN_TERRACE_EDGE_TS) {
    if (Math.abs(coords.t - terraceT) <= LAWN_TERRACE_HAZARD_HALF_WIDTH) return false;
  }
  for (const record of zone.circulation) {
    if (
      x < record.minX - record.clearance ||
      x > record.maxX + record.clearance ||
      z < record.minZ - record.clearance ||
      z > record.maxZ + record.clearance
    ) continue;
    for (let index = 0; index < record.line.points.length - 1; index += 1) {
      const a = record.line.points[index]!;
      const b = record.line.points[index + 1]!;
      const close = closestPointOnSegment(x, z, a[0], a[1], b[0], b[1]);
      if (close.d2 < record.clearance * record.clearance) return false;
    }
  }
  return true;
}

function lawnAmbientSegmentClear(zone: LawnAmbientZone, ax: number, az: number, bx: number, bz: number): boolean {
  for (let step = 0; step <= 6; step += 1) {
    const t = step / 6;
    if (!lawnAmbientPointClear(zone, ax + (bx - ax) * t, az + (bz - az) * t)) return false;
  }
  return true;
}

function sampleLawnAmbientPoint(zone: LawnAmbientZone, rng: () => number): Vec2 | null {
  for (let attempt = 0; attempt < 32; attempt += 1) {
    const t = zone.minT + LAWN_AMBIENT_END_MARGIN + rng() * (zone.maxT - zone.minT - LAWN_AMBIENT_END_MARGIN * 2);
    const l = zone.minL + LAWN_AMBIENT_EDGE_MARGIN + rng() * (zone.maxL - zone.minL - LAWN_AMBIENT_EDGE_MARGIN * 2);
    const point = axisPoint(zone.axis, t, l);
    if (lawnAmbientPointClear(zone, point[0], point[1])) return point;
  }
  return null;
}

const LAWN_FALLBACK = { position: [-66, 156] as Vec2, radius: 110 };
const CABELL_FALLBACK = { position: [-130, 306] as Vec2, radius: 34 };
const DISC_FLIGHT_SECONDS = 1.6;
const SITTER_COUNT = 6;
const SINGER_COUNT = 5;
const OUTER_WALKER_DENSITY_SCALE = 0.2;
// Keep the outer scale proportional to the exact 50-walker class-rush cohort:
// round(50 * 0.2) is the bounded outer-corridor presence.
const OUTER_WALKER_CAP = 10;
const PRIORITY_SPAWN_MIN_RADIUS = 8;
const PRIORITY_SPAWN_MAX_RADIUS = 55;
// Ten priority placements are one fifth of the exact 50-walker rush cohort.
// The per-surface/separation constraints below remain the anti-crowd bound.
const PRIORITY_CORE_WALKER_CAP = 10;
// Keep the outer priority allocation sparse: several outer corridors are a
// single validated spine, where the per-surface maximum of two is the real
// anti-line bound. The larger outer volume is filled without relaxing that
// placement discipline; routine replacements remain outside 55 m.
const PRIORITY_OUTER_WALKER_CAP = 3;
// Humanoid rendering hides walkers at 135 m of camera distance. The
// simulation only knows player position, so use a conservative player-space
// radius covering the maximum third-person camera boom plus motion margin.
const WALKER_HIDDEN_RECYCLE_RADIUS = 145;
// Routine replacements enter from the outer part of the existing spawn bubble.
// The close 8-55 m priority annulus remains reserved for fresh-cohort
// establishment; otherwise replacement spawning can read as foreground pop-in.
const REPLENISHMENT_MIN_RADIUS = 55;
const FRESH_COHORT_PLAYER_JUMP_RADIUS = 30;
// Walking-scale circulation constraints are continuous invariants, not merely
// spawn-time placement rules. The radial limits mirror the proof contract:
// no more than two people from one authored surface in the 45 m walking-scale
// neighborhood, and no more than three total in the 15 m foreground.
const SURFACE_CIRCULATION_RADIUS = 45;
const FOREGROUND_CIRCULATION_RADIUS = 15;
const MAX_PER_SURFACE_IN_WALKING_SCALE = 2;
const MAX_FOREGROUND_WALKERS = 3;
const SAME_DIRECTION_SPACING = 7;
// Static ambient groups enter inside the cull bubble with enough margin that a
// member at the edge of the group cannot be culled on the same frame and then
// respawned repeatedly while the player stands near the bubble boundary.
const STATIC_AMBIENT_SPAWN_MARGIN = 12;

interface LawnAxisCompositionSlot {
  t: number;
  l: number;
}

/** Open northern-panel Lawn grass used by the existing two-person frisbee activity. */
const LAWN_FRISBEE_CENTER_SLOT: LawnAxisCompositionSlot = { t: 134, l: 0 };

type StaticSocialVignetteCenter =
  | { space: "lawn-axis"; t: number; l: number }
  | { space: "world"; position: Vec2 };

interface StaticSocialVignetteMemberDefinition {
  role: string;
  /** Polar offset in the vignette frame: zero degrees is the group forward direction. */
  offset: { radiusM: number; angleDeg: number };
  face: "center";
}

interface StaticSocialVignetteDefinition {
  id: string;
  kind: "sitter" | "singer";
  purpose: "seated-conversation" | "standing-conversation";
  center: StaticSocialVignetteCenter;
  orientation: { reference: "lawn-axis-forward" | "world-forward"; yawOffsetDeg: number };
  members: readonly StaticSocialVignetteMemberDefinition[];
  validation: {
    interpersonalSpacingM: readonly [number, number];
    circulationClearanceM: number;
    canonicalViewSetback?: { x: number; z: number; minDistanceM: number };
  };
}

export interface ResolvedStaticSocialVignetteMember {
  role: string;
  slotId: string;
  x: number;
  z: number;
  heading: number;
  offsetRadiusM: number;
  offsetAngleDeg: number;
}

export interface ResolvedStaticSocialVignette {
  id: string;
  kind: "sitter" | "singer";
  purpose: "seated-conversation" | "standing-conversation";
  center: Vec2;
  groupYaw: number;
  validation: StaticSocialVignetteDefinition["validation"];
  members: readonly ResolvedStaticSocialVignetteMember[];
}

/**
 * Validation-only canonical composition pose. This is not a runtime camera
 * rule: it prevents authored static vignettes from re-entering the immediate
 * foreground of the signature Lawn axis view.
 */
const CANONICAL_LAWN_VIEW_SETBACK = { x: -70, z: 130, minDistanceM: 5 };
const LAWN_SEATED_MEMBER_RADIUS_M = 1.2;

/**
 * Atomic static-social vignettes. A member has no independent authored world
 * coordinate; its position and facing are derived once from the vignette's
 * center, orientation, and polar offset. The north pair is deliberately outside
 * the canonical foreground while remaining close enough to read as one small
 * seated conversation at walking scale.
 */
export const LAWN_SEATED_SOCIAL_VIGNETTES: readonly StaticSocialVignetteDefinition[] = [
  {
    id: "lawn-north-seated-conversation",
    kind: "sitter",
    purpose: "seated-conversation",
    center: { space: "lawn-axis", t: 138, l: -5 },
    orientation: { reference: "lawn-axis-forward", yawOffsetDeg: 0 },
    members: [
      { role: "east-member", offset: { radiusM: LAWN_SEATED_MEMBER_RADIUS_M, angleDeg: 90 }, face: "center" },
      { role: "west-member", offset: { radiusM: LAWN_SEATED_MEMBER_RADIUS_M, angleDeg: 270 }, face: "center" },
    ],
    validation: {
      interpersonalSpacingM: [1.4, 2.4],
      circulationClearanceM: LAWN_STATIC_PATH_CLEARANCE,
      canonicalViewSetback: CANONICAL_LAWN_VIEW_SETBACK,
    },
  },
  {
    id: "lawn-crossing-seated-conversation",
    kind: "sitter",
    purpose: "seated-conversation",
    center: { space: "lawn-axis", t: 188, l: 15 },
    orientation: { reference: "lawn-axis-forward", yawOffsetDeg: 0 },
    members: [
      { role: "east-member", offset: { radiusM: LAWN_SEATED_MEMBER_RADIUS_M, angleDeg: 90 }, face: "center" },
      { role: "west-member", offset: { radiusM: LAWN_SEATED_MEMBER_RADIUS_M, angleDeg: 270 }, face: "center" },
    ],
    validation: {
      interpersonalSpacingM: [1.4, 2.4],
      circulationClearanceM: LAWN_STATIC_PATH_CLEARANCE,
      canonicalViewSetback: CANONICAL_LAWN_VIEW_SETBACK,
    },
  },
  {
    id: "lawn-south-seated-conversation",
    kind: "sitter",
    purpose: "seated-conversation",
    center: { space: "lawn-axis", t: 265, l: -14 },
    orientation: { reference: "lawn-axis-forward", yawOffsetDeg: 0 },
    members: [
      { role: "east-member", offset: { radiusM: LAWN_SEATED_MEMBER_RADIUS_M, angleDeg: 90 }, face: "center" },
      { role: "west-member", offset: { radiusM: LAWN_SEATED_MEMBER_RADIUS_M, angleDeg: 270 }, face: "center" },
    ],
    validation: {
      interpersonalSpacingM: [1.4, 2.4],
      circulationClearanceM: LAWN_STATIC_PATH_CLEARANCE,
      canonicalViewSetback: CANONICAL_LAWN_VIEW_SETBACK,
    },
  },
];

interface StandingSocialVignetteDefinition extends StaticSocialVignetteDefinition {
  supportPathId: string;
}

/**
 * Small standing conversations reusing the existing singer/standing NPC
 * capacity. The support-path gate keeps these production-composed vignettes out
 * of sparse synthetic test worlds; each group is beside validated circulation
 * rather than in a building or walking-lane center.
 */
export const STANDING_SOCIAL_VIGNETTES: readonly StandingSocialVignetteDefinition[] = [
  {
    id: "rotunda-colonnade-edge",
    kind: "singer",
    purpose: "standing-conversation",
    supportPathId: "w267801599",
    center: { space: "world", position: [1.5, 60.9] },
    orientation: { reference: "world-forward", yawOffsetDeg: 0 },
    members: [
      { role: "east-member", offset: { radiusM: 1.2, angleDeg: 90 }, face: "center" },
      { role: "southwest-member", offset: { radiusM: 1.2, angleDeg: 210 }, face: "center" },
      { role: "northwest-member", offset: { radiusM: 1.2, angleDeg: 330 }, face: "center" },
    ],
    validation: {
      interpersonalSpacingM: [1.4, 2.8],
      circulationClearanceM: LAWN_STATIC_PATH_CLEARANCE,
    },
  },
  {
    id: "commerce-green-edge",
    kind: "singer",
    purpose: "standing-conversation",
    supportPathId: "w273582966",
    center: { space: "world", position: [45.75, 304.45] },
    orientation: { reference: "world-forward", yawOffsetDeg: 0 },
    members: [
      { role: "southeast-member", offset: { radiusM: Math.SQRT2 * 0.8, angleDeg: 45 }, face: "center" },
      { role: "northwest-member", offset: { radiusM: Math.SQRT2 * 0.8, angleDeg: 225 }, face: "center" },
    ],
    validation: {
      interpersonalSpacingM: [1.4, 2.8],
      circulationClearanceM: LAWN_STATIC_PATH_CLEARANCE,
    },
  },
];

function degreesToRadians(degrees: number): number {
  return degrees * Math.PI / 180;
}

function resolvePolarMember(
  definition: StaticSocialVignetteDefinition,
  member: StaticSocialVignetteMemberDefinition,
  center: Vec2,
  groupYaw: number,
): ResolvedStaticSocialVignetteMember {
  const angle = groupYaw + degreesToRadians(member.offset.angleDeg);
  const x = center[0] + Math.sin(angle) * member.offset.radiusM;
  const z = center[1] + Math.cos(angle) * member.offset.radiusM;
  return {
    role: member.role,
    slotId: `${definition.id}:${member.role}`,
    x,
    z,
    heading: headingToward(x, z, center[0], center[1]),
    offsetRadiusM: member.offset.radiusM,
    offsetAngleDeg: member.offset.angleDeg,
  };
}

export function validateStaticSocialVignette(vignette: ResolvedStaticSocialVignette): string[] {
  const errors: string[] = [];
  const [minSpacing, maxSpacing] = vignette.validation.interpersonalSpacingM;
  if (!(minSpacing > 0) || !(maxSpacing >= minSpacing)) {
    errors.push(`${vignette.id}: invalid interpersonal spacing envelope`);
  }
  if (!(vignette.validation.circulationClearanceM > 0)) {
    errors.push(`${vignette.id}: circulation clearance must be positive`);
  }
  if (vignette.members.length < 2) errors.push(`${vignette.id}: vignette requires at least two members`);
  const roles = new Set<string>();
  for (const member of vignette.members) {
    if (!Number.isFinite(member.x) || !Number.isFinite(member.z) || !Number.isFinite(member.heading)) {
      errors.push(`${vignette.id}/${member.role}: non-finite derived member pose`);
    }
    if (roles.has(member.role)) errors.push(`${vignette.id}/${member.role}: duplicate role`);
    roles.add(member.role);
    if (vignette.validation.canonicalViewSetback) {
      const setback = vignette.validation.canonicalViewSetback;
      const canonicalDistance = distance2D(member.x, member.z, setback.x, setback.z);
      if (canonicalDistance < setback.minDistanceM) {
        errors.push(`${vignette.id}/${member.role}: canonical-view distance ${canonicalDistance.toFixed(3)} below ${setback.minDistanceM}`);
      }
    }
  }
  for (const [index, member] of vignette.members.entries()) {
    for (const other of vignette.members.slice(index + 1)) {
      const spacing = distance2D(member.x, member.z, other.x, other.z);
      if (spacing < minSpacing - 1e-9 || spacing > maxSpacing + 1e-9) {
        errors.push(`${vignette.id}/${member.role}/${other.role}: spacing ${spacing.toFixed(3)} outside [${minSpacing},${maxSpacing}]`);
      }
      if (spacing <= 0.62 * 2) {
        errors.push(`${vignette.id}/${member.role}/${other.role}: capsule overlap at radius 0.62`);
      }
    }
  }
  return errors;
}

function assertValidStaticSocialVignette(vignette: ResolvedStaticSocialVignette): ResolvedStaticSocialVignette {
  const errors = validateStaticSocialVignette(vignette);
  if (errors.length > 0) throw new Error(`invalid static social vignette: ${errors.join("; ")}`);
  return vignette;
}

export function resolveStaticSocialVignette(
  definition: StaticSocialVignetteDefinition,
  center: Vec2,
  groupYaw: number,
): ResolvedStaticSocialVignette {
  return assertValidStaticSocialVignette({
    id: definition.id,
    kind: definition.kind,
    purpose: definition.purpose,
    center,
    groupYaw,
    validation: definition.validation,
    members: definition.members.map((member) => resolvePolarMember(definition, member, center, groupYaw)),
  });
}

export function resolveLawnSeatedSocialVignettes(axis: LawnAxis): ResolvedStaticSocialVignette[] {
  return LAWN_SEATED_SOCIAL_VIGNETTES.map((definition) => {
    if (definition.center.space !== "lawn-axis") throw new Error(`${definition.id}: expected Lawn-axis center`);
    const center = axisPoint(axis, definition.center.t, definition.center.l);
    const groupYaw = axisYaw(axis) + degreesToRadians(definition.orientation.yawOffsetDeg);
    return resolveStaticSocialVignette(definition, center, groupYaw);
  });
}

export function resolveStandingSocialVignette(definition: StandingSocialVignetteDefinition): ResolvedStaticSocialVignette {
  if (definition.center.space !== "world") throw new Error(`${definition.id}: expected world center`);
  return resolveStaticSocialVignette(
    definition,
    definition.center.position,
    degreesToRadians(definition.orientation.yawOffsetDeg),
  );
}

function headingToward(x: number, z: number, targetX: number, targetZ: number): number {
  return Math.atan2(targetX - x, targetZ - z);
}

function anchor(world: GameplayWorld, id: string, fallback: { position: Vec2; radius: number }) {
  const landmark = world.landmarks.find((l) => l.id === id);
  return landmark ? { position: landmark.position, radius: landmark.radius } : fallback;
}

/**
 * Ambient student life: walkers, Lawn sitters, a frisbee pair, small
 * standing social clusters, a shuttle loop, and other ordinary Grounds
 * routines. Spawns and culls around the player; all movement is pure
 * simulation with no rendering dependency.
 */
export function createNpcSystem(world: GameplayWorld, options: NpcSystemOptions = {}): NpcSystem {
  const rng = options.rng ?? createSeededRng(1819);
  const spawnRadius = options.spawnRadius ?? 130;
  const cullRadius = options.cullRadius ?? 190;

  const npcs: InternalNpc[] = [];
  const discs: DiscState[] = [];
  const frisbeeGroups: FrisbeeGroup[] = [];
  let nextId = 0;
  let walkerCohortEstablished = false;
  let previousPlayerX: number | undefined;
  let previousPlayerZ: number | undefined;

  const lawn = anchor(world, "the-lawn", LAWN_FALLBACK);
  const cabell = anchor(world, "old-cabell-hall", CABELL_FALLBACK);
  const pedestrianNetwork = createPedestrianNetwork(world);
  const lawnAmbientZone = createLawnAmbientZone(world);
  const composedLawnSlots =
    lawnAmbientZone !== null &&
    lawnAmbientZone.maxT - lawnAmbientZone.minT > 250 &&
    lawnAmbientZone.maxL - lawnAmbientZone.minL > 45;
  let lawnSeatedVignettesCache: ResolvedStaticSocialVignette[] | null = null;
  let socialVignettesCache: ResolvedStaticSocialVignette[] | null = null;

  function lawnSeatedVignettes(): ResolvedStaticSocialVignette[] {
    // Resolve once at first static-spawn admission, never per frame. Until that
    // point members have no independent coordinates: the vignette is the only
    // authored compositional unit.
    if (lawnSeatedVignettesCache) return lawnSeatedVignettesCache;
    lawnSeatedVignettesCache =
      lawnAmbientZone && composedLawnSlots
        ? resolveLawnSeatedSocialVignettes(lawnAmbientZone.axis).filter((vignette) =>
            vignette.validation.circulationClearanceM === LAWN_STATIC_PATH_CLEARANCE &&
            lawnAmbientPointClear(lawnAmbientZone, vignette.center[0], vignette.center[1]) &&
            vignette.members.every((member) => lawnAmbientPointClear(lawnAmbientZone, member.x, member.z)),
          )
        : [];
    return lawnSeatedVignettesCache;
  }

  function socialVignettes(): ResolvedStaticSocialVignette[] {
    if (socialVignettesCache) return socialVignettesCache;
    socialVignettesCache = STANDING_SOCIAL_VIGNETTES.filter((vignette) =>
      world.lines?.some((line) => line.id === vignette.supportPathId),
    ).map((vignette) => resolveStandingSocialVignette(vignette));
    return socialVignettesCache;
  }

  const walkTargets: Vec2[] = [
    ...world.landmarks.map((l) => l.position),
    ...world.points.filter((p) => p.kind !== "tree").map((p) => p.position),
  ];
  if (walkTargets.length < 4) {
    for (const side of [-1, 1]) {
      for (let i = 0; i < 8; i += 1) walkTargets.push([side * 24, 30 - i * 32]);
    }
  }

  const shuttleRoute: Vec2[] = (() => {
    const roads = world.lines?.filter((line) => line.kind === "road" && line.points.length >= 2) ?? [];
    const longest = roads.reduce<Vec2[] | null>(
      (best, line) => (best === null || line.points.length > best.length ? line.points : best),
      null,
    );
    return longest ?? [
      [120, 80],
      [120, -160],
      [-120, -160],
      [-120, 80],
    ];
  })();

  /** Joggers run a fixed ellipse that hugs the Lawn's long axis. */
  const joggerRoute: Vec2[] = (() => {
    const points: Vec2[] = [];
    const rx = lawn.radius * 0.55;
    const rz = lawn.radius * 0.9;
    for (let i = 0; i < 10; i += 1) {
      const angle = (i / 10) * Math.PI * 2;
      points.push([lawn.position[0] + Math.cos(angle) * rx, lawn.position[1] + Math.sin(angle) * rz]);
    }
    return points;
  })();

  function makeNpc(kind: NpcKind, x: number, z: number, heading: number, speed: number, activity: NpcState["activity"], groupId?: string): InternalNpc {
    const npc: InternalNpc = {
      id: `npc-${nextId++}`,
      kind,
      x,
      z,
      heading,
      speed,
      activity,
      phase: rng() * Math.PI * 2,
    };
    if (groupId !== undefined) npc.groupId = groupId;
    npcs.push(npc);
    return npc;
  }

  function randomWalkTarget(): Vec2 {
    const target = walkTargets[Math.floor(rng() * walkTargets.length)] ?? [0, 0];
    return [target[0] + (rng() - 0.5) * 14, target[1] + (rng() - 0.5) * 14];
  }

  function nearPlayer(point: Vec2, ctx: NpcContext, radius: number): boolean {
    return distance2D(point[0], point[1], ctx.playerX, ctx.playerZ) <= radius;
  }

  function spawnWalkerOnSurface(spawn: PedestrianSpawn, inboundToward?: Vec2): boolean {
    const speed = WALKER_SPEED_MIN + rng() * (WALKER_SPEED_MAX - WALKER_SPEED_MIN);
    const npc = makeNpc("walker", spawn.x, spawn.z, 0, speed, "walking");
    if (spawn.surface === "path") {
      npc.pathId = spawn.pathId;
      npc.pathDistance = spawn.distance;
      npc.pathDirection = spawn.direction;
      npc.pathLateral = spawn.lateral;
      if (inboundToward) {
        // A pedestrian should enter the local walking scene rather than
        // immediately walk out of it. Choose the endpoint-bound direction whose
        // reachable centerline physically approaches the player; ties keep the
        // seeded direction from the spawn sampler. This is radial player-space
        // placement only, with no camera/view-direction coupling.
        const inboundDirection = pedestrianNetwork.pathDirectionToward(spawn.pathId, spawn.distance, inboundToward[0], inboundToward[1]);
        if (inboundDirection !== null) {
          npc.pathDirection = inboundDirection;
          const pose = pedestrianNetwork.advanceOnPath(spawn.pathId, spawn.distance, inboundDirection, spawn.lateral, 0);
          if (pose) npc.heading = pose.heading;
        }
      }
    } else {
      npc.plazaId = spawn.plazaId;
      const target = pedestrianNetwork.randomPlazaTarget(spawn.plazaId, spawn.x, spawn.z, rng);
      if (target) {
        npc.targetX = target[0];
        npc.targetZ = target[1];
      }
    }
    return true;
  }

  function spawnWalker(ctx: NpcContext, candidates?: readonly PedestrianSpawnCandidate[]): boolean {
    if (pedestrianNetwork.hasAuthoredData) {
      const spawn = candidates
        ? pedestrianNetwork.spawnFromCandidates(candidates, rng)
        : pedestrianNetwork.spawnNear(ctx.playerX, ctx.playerZ, spawnRadius, rng);
      return spawn ? spawnWalkerOnSurface(spawn) : false;
    }

    const speed = WALKER_SPEED_MIN + rng() * (WALKER_SPEED_MAX - WALKER_SPEED_MIN);
    const angle = rng() * Math.PI * 2;
    const dist = spawnRadius * (0.4 + rng() * 0.6);
    const x = ctx.playerX + Math.cos(angle) * dist;
    const z = ctx.playerZ + Math.sin(angle) * dist;
    const target = randomWalkTarget();
    const npc = makeNpc("walker", x, z, 0, speed, "walking");
    npc.targetX = target[0];
    npc.targetZ = target[1];
    return true;
  }

  function walkerSurfaceId(npc: InternalNpc): string | null {
    if (npc.pathId !== undefined) return `path:${npc.pathId}`;
    if (npc.plazaId !== undefined) return `plaza:${npc.plazaId}`;
    return null;
  }

  function spawnSurfaceId(spawn: PedestrianSpawn): string {
    return spawn.surface === "path" ? `path:${spawn.pathId}` : `plaza:${spawn.plazaId}`;
  }

  function currentWalkerConstraints(ctx: NpcContext): { positions: Vec2[]; surfaceCounts: Map<string, number> } {
    const positions: Vec2[] = [];
    const surfaceCounts = new Map<string, number>();
    for (const npc of npcs) {
      if (npc.kind !== "walker") continue;
      const radialDistance = distance2D(npc.x, npc.z, ctx.playerX, ctx.playerZ);
      if (radialDistance <= PRIORITY_SPAWN_MAX_RADIUS + 6) positions.push([npc.x, npc.z]);
      const surfaceId = walkerSurfaceId(npc);
      if (surfaceId && radialDistance <= PRIORITY_SPAWN_MAX_RADIUS) {
        surfaceCounts.set(surfaceId, (surfaceCounts.get(surfaceId) ?? 0) + 1);
      }
    }
    return { positions, surfaceCounts };
  }

  function noteBandSpawn(ctx: NpcContext, spawn: PedestrianSpawn, surfaceCounts: Map<string, number>): void {
    if (distance2D(spawn.x, spawn.z, ctx.playerX, ctx.playerZ) > PRIORITY_SPAWN_MAX_RADIUS) return;
    const surfaceId = spawnSurfaceId(spawn);
    surfaceCounts.set(surfaceId, (surfaceCounts.get(surfaceId) ?? 0) + 1);
  }

  function spawnRandomBandConstrainedWalker(
    ctx: NpcContext,
    candidates: readonly PedestrianSpawnCandidate[],
    surfaceCounts: Map<string, number>,
    inboundToward?: Vec2,
  ): boolean {
    // Preserve weighted random placement among valid authored candidates, but
    // bounded-retry rejects draws that would stack a third walker on one small
    // corridor segment. This keeps replenishment sparse without rescanning or
    // looping forever on a single-corridor network.
    for (let attempt = 0; attempt < 16; attempt += 1) {
      const spawn = pedestrianNetwork.spawnFromCandidates(candidates, rng);
      if (!spawn) return false;
      if (!spawnPreservesCirculationInvariants(ctx, spawn)) continue;
      const surfaceId = spawnSurfaceId(spawn);
      const inPriorityBand = distance2D(spawn.x, spawn.z, ctx.playerX, ctx.playerZ) <= PRIORITY_SPAWN_MAX_RADIUS;
      if (inPriorityBand && (surfaceCounts.get(surfaceId) ?? 0) >= 2) continue;
      const spawned = spawnWalkerOnSurface(spawn, inboundToward);
      if (spawned && inPriorityBand) noteBandSpawn(ctx, spawn, surfaceCounts);
      return spawned;
    }
    return false;
  }

  function countWalkersWithin(ctx: NpcContext, radius: number, excludeId?: string): number {
    let count = 0;
    for (const npc of npcs) {
      if (npc.kind !== "walker" || npc.id === excludeId) continue;
      if (distance2D(npc.x, npc.z, ctx.playerX, ctx.playerZ) <= radius) count += 1;
    }
    return count;
  }

  function countSurfaceWithin(ctx: NpcContext, surfaceId: string, radius: number, excludeId?: string): number {
    let count = 0;
    for (const npc of npcs) {
      if (npc.kind !== "walker" || npc.id === excludeId || walkerSurfaceId(npc) !== surfaceId) continue;
      if (distance2D(npc.x, npc.z, ctx.playerX, ctx.playerZ) <= radius) count += 1;
    }
    return count;
  }

  function spawnPreservesCirculationInvariants(ctx: NpcContext, spawn: PedestrianSpawn): boolean {
    const radialDistance = distance2D(spawn.x, spawn.z, ctx.playerX, ctx.playerZ);
    if (radialDistance <= FOREGROUND_CIRCULATION_RADIUS && countWalkersWithin(ctx, FOREGROUND_CIRCULATION_RADIUS) >= MAX_FOREGROUND_WALKERS) {
      return false;
    }
    if (
      radialDistance <= SURFACE_CIRCULATION_RADIUS &&
      countSurfaceWithin(ctx, spawnSurfaceId(spawn), SURFACE_CIRCULATION_RADIUS) >= MAX_PER_SURFACE_IN_WALKING_SCALE
    ) {
      return false;
    }
    return true;
  }

  function circulationEntryBlocked(npc: InternalNpc, nextX: number, nextZ: number, ctx: NpcContext): boolean {
    const currentDistance = distance2D(npc.x, npc.z, ctx.playerX, ctx.playerZ);
    const nextDistance = distance2D(nextX, nextZ, ctx.playerX, ctx.playerZ);
    const surfaceId = walkerSurfaceId(npc);
    if (
      surfaceId &&
      currentDistance > SURFACE_CIRCULATION_RADIUS &&
      nextDistance <= SURFACE_CIRCULATION_RADIUS &&
      countSurfaceWithin(ctx, surfaceId, SURFACE_CIRCULATION_RADIUS, npc.id) >= MAX_PER_SURFACE_IN_WALKING_SCALE
    ) {
      return true;
    }
    return (
      currentDistance > FOREGROUND_CIRCULATION_RADIUS &&
      nextDistance <= FOREGROUND_CIRCULATION_RADIUS &&
      countWalkersWithin(ctx, FOREGROUND_CIRCULATION_RADIUS, npc.id) >= MAX_FOREGROUND_WALKERS
    );
  }

  function computeSameDirectionSpacingScales(): Map<string, number> {
    // Spacing is a per-frame traffic decision, so build it once from the frame's
    // starting cohort instead of scanning the full population for every walker.
    // Sorting each authored-path direction lane preserves the same nearest-ahead
    // semantics while keeping the larger class-rush census out of an O(n²) loop.
    const scales = new Map<string, number>();
    const lanes = new Map<string, InternalNpc[]>();
    for (const npc of npcs) {
      if (npc.kind !== "walker" || npc.pathId === undefined || npc.pathDistance === undefined || npc.pathDirection === undefined) continue;
      const key = `${npc.pathId}:${npc.pathDirection}`;
      const lane = lanes.get(key);
      if (lane) lane.push(npc);
      else lanes.set(key, [npc]);
    }
    for (const [key, lane] of lanes) {
      const direction = key.endsWith(":1") ? 1 : -1;
      lane.sort((a, b) => (a.pathDistance ?? 0) - (b.pathDistance ?? 0));
      for (const [index, npc] of lane.entries()) {
        let scale = 1;
        for (let otherIndex = index + direction; otherIndex >= 0 && otherIndex < lane.length; otherIndex += direction) {
          const other = lane[otherIndex]!;
          const ahead = ((other.pathDistance ?? 0) - (npc.pathDistance ?? 0)) * direction;
          if (ahead <= 0) continue;
          if (ahead >= SAME_DIRECTION_SPACING) break;
          // A faster trailing walker is allowed to overtake rather than forming a
          // queue; an equal/slower one yields speed until separation reopens.
          scale = Math.min(scale, npc.speed > other.speed + 0.08 ? 1.18 : 0.52);
        }
        scales.set(npc.id, scale);
      }
    }
    return scales;
  }

  function candidateCanApproachCensusBand(ctx: NpcContext, candidate: PedestrianSpawnCandidate): boolean {
    if (candidate.kind === "plaza") {
      const centerDistance = distance2D(candidate.plaza.cx, candidate.plaza.cz, ctx.playerX, ctx.playerZ);
      return centerDistance - candidate.plaza.radius <= 45;
    }
    const closest = pedestrianNetwork.closestPathDistance(candidate.path.id, ctx.playerX, ctx.playerZ);
    return closest !== null && closest <= 45;
  }

  function spawnReplenishmentWalker(
    ctx: NpcContext,
    candidates: readonly PedestrianSpawnCandidate[],
    surfaceCounts: Map<string, number>,
  ): boolean {
    // Use the post-55 m outer half of the existing spawn bubble. Never use the
    // close priority band for a routine replacement: a new person appearing
    // there while the cohort is established is indistinguishable from a teleport.
    const outerCandidates = candidates.filter((candidate) => {
      if (!candidateCanApproachCensusBand(ctx, candidate)) return false;
      if (candidate.kind === "plaza") {
        const centerDistance = distance2D(candidate.plaza.cx, candidate.plaza.cz, ctx.playerX, ctx.playerZ);
        return centerDistance - candidate.plaza.radius <= spawnRadius && centerDistance + candidate.plaza.radius >= REPLENISHMENT_MIN_RADIUS;
      }
      return distance2D(candidate.x, candidate.z, ctx.playerX, ctx.playerZ) >= REPLENISHMENT_MIN_RADIUS;
    });
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const spawn = pedestrianNetwork.spawnFromCandidates(outerCandidates, rng);
      if (!spawn) break;
      const radialDistance = distance2D(spawn.x, spawn.z, ctx.playerX, ctx.playerZ);
      if (radialDistance < REPLENISHMENT_MIN_RADIUS) continue;
      const surfaceId = spawnSurfaceId(spawn);
      if (radialDistance <= PRIORITY_SPAWN_MAX_RADIUS && (surfaceCounts.get(surfaceId) ?? 0) >= 2) continue;
      if (!spawnPreservesCirculationInvariants(ctx, spawn)) continue;
      // Replenishment keeps the authored two-way direction mix. Direction is a
      // circulation property, while admission distance already prevents close
      // pop-in; forcing every replacement toward the player creates queues.
      const spawned = spawnWalkerOnSurface(spawn);
      if (spawned) noteBandSpawn(ctx, spawn, surfaceCounts);
      return spawned;
    }
    return false;
  }

  function fillWalkers(ctx: NpcContext, desiredWalkers: number): void {
    let walkers = npcs.filter((n) => n.kind === "walker").length;
    if (walkers >= desiredWalkers) return;

    if (!pedestrianNetwork.hasAuthoredData) {
      while (walkers < desiredWalkers && spawnWalker(ctx)) walkers += 1;
      return;
    }

    // Scan the admitted walking network once for this fill batch. Pass A reuses
    // those candidates for bounded walking-scale allocation; pass B reuses the
    // same array for the pre-existing weighted random spawn behavior.
    const candidates = pedestrianNetwork.spawnCandidatesNear(ctx.playerX, ctx.playerZ, spawnRadius);
    const constraints = currentWalkerConstraints(ctx);
    const bandSurfaceCounts = new Map(constraints.surfaceCounts);
    const outerCorridor = !pedestrianNetwork.inCore(ctx.playerX, ctx.playerZ);
    const priorityCap = outerCorridor ? PRIORITY_OUTER_WALKER_CAP : PRIORITY_CORE_WALKER_CAP;

    // Close walking-scale placement is only for a genuine fresh cohort (initial
    // entry or a teleport discontinuity). Once any cohort exists, routine
    // replacements enter outside 55 m in both core and outer corridors; a new
    // person materializing inside the close annulus is indistinguishable from
    // pop-in even when it preserves the fixed census.
    const freshCohort = !walkerCohortEstablished;

    if (!outerCorridor) {
      const prioritySpawns = freshCohort
        ? pedestrianNetwork.selectPrioritySpawns(
            candidates,
            ctx.playerX,
            ctx.playerZ,
            PRIORITY_SPAWN_MIN_RADIUS,
            PRIORITY_SPAWN_MAX_RADIUS,
            priorityCap,
            rng,
            constraints,
          )
        : [];
      let priorityIndex = 0;
      while (walkers < desiredWalkers) {
        let spawned = false;
        if (priorityIndex < prioritySpawns.length) {
          const spawn = prioritySpawns[priorityIndex++]!;
          spawned = spawnPreservesCirculationInvariants(ctx, spawn) ? spawnWalkerOnSurface(spawn) : false;
          if (spawned) noteBandSpawn(ctx, spawn, bandSurfaceCounts);
        } else if (freshCohort) {
          spawned = spawnRandomBandConstrainedWalker(ctx, candidates, bandSurfaceCounts);
        } else {
          spawned = spawnReplenishmentWalker(ctx, candidates, bandSurfaceCounts);
        }
        if (!spawned) break;
        walkers += 1;
      }
      return;
    }

    // In outer corridors the fixed cohort is vulnerable to invisible-slot
    // starvation. Fresh cohorts may use close priority allocation; once
    // established, replacements enter from the outer bubble instead.
    const prioritySpawns = freshCohort
      ? pedestrianNetwork.selectPrioritySpawns(
          candidates,
          ctx.playerX,
          ctx.playerZ,
          PRIORITY_SPAWN_MIN_RADIUS,
          PRIORITY_SPAWN_MAX_RADIUS,
          priorityCap,
          rng,
          constraints,
        )
      : [];
    let priorityIndex = 0;
    while (walkers < desiredWalkers) {
      let spawned = false;
      if (priorityIndex < prioritySpawns.length) {
        const spawn = prioritySpawns[priorityIndex++]!;
        // Keep the sampler's ordinary two-way direction. Forcing a fresh outer
        // cohort inbound turns one validated spine into a visible pulse; sparse
        // mixed-direction circulation is the anti-platoon behavior.
        spawned = spawnPreservesCirculationInvariants(ctx, spawn) ? spawnWalkerOnSurface(spawn) : false;
        if (spawned) noteBandSpawn(ctx, spawn, bandSurfaceCounts);
      } else if (freshCohort) {
        // The whole tiny outer cohort must be able to reach the player's
        // walking-scale band; disconnected ping-pong stubs otherwise consume
        // slots indefinitely without ever becoming local presence.
        const freshCandidates = candidates.filter((candidate) => candidateCanApproachCensusBand(ctx, candidate));
        spawned = spawnRandomBandConstrainedWalker(ctx, freshCandidates, bandSurfaceCounts);
        if (!spawned) {
          // Sparse bounded connectors can have too few approach-capable stations
          // to satisfy separation/per-surface constraints. Fall back to the
          // ordinary authored candidate set rather than under-populating the
          // fixed schedule cohort.
          spawned = spawnRandomBandConstrainedWalker(ctx, candidates, bandSurfaceCounts);
        }
      } else {
        spawned = spawnReplenishmentWalker(ctx, candidates, bandSurfaceCounts);
      }
      if (!spawned) break;
      walkers += 1;
    }
  }

  function spawnSitters(ctx: NpcContext): void {
    if (lawnAmbientZone && composedLawnSlots) {
      // Static Lawn life is owned by whole vignettes, not by independently
      // hand-placed people. Admit derived members only while their vignette is
      // inside the existing spawn/cull bubble; slot identity still prevents the
      // prior far-end cull/respawn churn within one Lawn visit.
      const occupiedSlots = new Set<string>();
      for (const npc of npcs) {
        if (npc.kind === "sitter" && npc.ambientSlotId !== undefined) occupiedSlots.add(npc.ambientSlotId);
      }
      for (const vignette of lawnSeatedVignettes()) {
        if (!nearPlayer(vignette.center, ctx, cullRadius - STATIC_AMBIENT_SPAWN_MARGIN)) continue;
        for (const member of vignette.members) {
          if (occupiedSlots.has(member.slotId)) continue;
          const npc = makeNpc("sitter", member.x, member.z, member.heading, 0, "sitting");
          npc.ambientSlotId = member.slotId;
        }
      }
      return;
    }

    if (!nearPlayer(lawn.position, ctx, cullRadius)) return;
    const existing = npcs.filter((n) => n.kind === "sitter").length;
    for (let i = existing; i < SITTER_COUNT; i += 1) {
      if (lawnAmbientZone) {
        const point = sampleLawnAmbientPoint(lawnAmbientZone, rng);
        if (!point) break;
        makeNpc("sitter", point[0], point[1], rng() * Math.PI * 2, 0, "sitting");
        continue;
      }
      const angle = rng() * Math.PI * 2;
      const dist = lawn.radius * 0.55 * Math.sqrt(rng());
      const x = lawn.position[0] + Math.cos(angle) * dist;
      const z = lawn.position[1] + Math.sin(angle) * dist * 1.6;
      makeNpc("sitter", x, z, rng() * Math.PI * 2, 0, "sitting");
    }
  }

  function spawnFrisbee(ctx: NpcContext): void {
    if (frisbeeGroups.length > 0) return;
    const groupId = `frisbee-${nextId}`;
    if (lawnAmbientZone && composedLawnSlots) {
      const center = axisPoint(lawnAmbientZone.axis, LAWN_FRISBEE_CENTER_SLOT.t, LAWN_FRISBEE_CENTER_SLOT.l);
      if (!nearPlayer(center, ctx, cullRadius - STATIC_AMBIENT_SPAWN_MARGIN)) return;
      const axis = lawnAmbientZone.axis;
      const throwerX = center[0] - axis.dx * 9;
      const throwerZ = center[1] - axis.dz * 9;
      const catcherX = center[0] + axis.dx * 9;
      const catcherZ = center[1] + axis.dz * 9;
      if (!lawnAmbientSegmentClear(lawnAmbientZone, throwerX, throwerZ, catcherX, catcherZ)) return;
      const throwerHeading = Math.atan2(axis.dx, axis.dz);
      const thrower = makeNpc("frisbee", throwerX, throwerZ, throwerHeading, 0, "playing", groupId);
      const catcher = makeNpc("frisbee", catcherX, catcherZ, throwerHeading + Math.PI, 0, "playing", groupId);
      frisbeeGroups.push({ groupId, thrower, catcher, t: rng(), direction: 1 });
      discs.push({ id: `disc-${groupId}`, x: throwerX, z: throwerZ, y: 1.4, groupId });
      return;
    }
    if (!nearPlayer(lawn.position, ctx, cullRadius)) return;
    if (lawnAmbientZone) {
      for (let attempt = 0; attempt < 32; attempt += 1) {
        const center = sampleLawnAmbientPoint(lawnAmbientZone, rng);
        if (!center) break;
        const axis = lawnAmbientZone.axis;
        const throwerX = center[0] - axis.dx * 9;
        const throwerZ = center[1] - axis.dz * 9;
        const catcherX = center[0] + axis.dx * 9;
        const catcherZ = center[1] + axis.dz * 9;
        if (!lawnAmbientSegmentClear(lawnAmbientZone, throwerX, throwerZ, catcherX, catcherZ)) continue;
        const throwerHeading = Math.atan2(axis.dx, axis.dz);
        const thrower = makeNpc("frisbee", throwerX, throwerZ, throwerHeading, 0, "playing", groupId);
        const catcher = makeNpc("frisbee", catcherX, catcherZ, throwerHeading + Math.PI, 0, "playing", groupId);
        frisbeeGroups.push({ groupId, thrower, catcher, t: rng(), direction: 1 });
        discs.push({ id: `disc-${groupId}`, x: throwerX, z: throwerZ, y: 1.4, groupId });
        return;
      }
      return;
    }
    const cx = lawn.position[0] + (rng() - 0.5) * lawn.radius * 0.3;
    const cz = lawn.position[1] + (rng() - 0.5) * lawn.radius * 0.6;
    const thrower = makeNpc("frisbee", cx - 9, cz, Math.PI / 2, 0, "playing", groupId);
    const catcher = makeNpc("frisbee", cx + 9, cz, -Math.PI / 2, 0, "playing", groupId);
    frisbeeGroups.push({ groupId, thrower, catcher, t: rng(), direction: 1 });
    discs.push({ id: `disc-${groupId}`, x: cx - 9, z: cz, y: 1.4, groupId });
  }

  function spawnSingers(ctx: NpcContext): void {
    const standingVignettes = socialVignettes();
    if (standingVignettes.length > 0) {
      const occupiedSlots = new Set<string>();
      for (const npc of npcs) {
        if (npc.kind === "singer" && npc.ambientSlotId !== undefined) occupiedSlots.add(npc.ambientSlotId);
      }
      for (const vignette of standingVignettes) {
        if (!nearPlayer(vignette.center, ctx, cullRadius - STATIC_AMBIENT_SPAWN_MARGIN)) continue;
        for (const member of vignette.members) {
          if (occupiedSlots.has(member.slotId)) continue;
          const npc = makeNpc(
            "singer",
            member.x,
            member.z,
            member.heading,
            0,
            "singing",
            vignette.id,
          );
          npc.ambientSlotId = member.slotId;
        }
      }
      return;
    }

    if (!nearPlayer(cabell.position, ctx, cullRadius)) return;
    if (npcs.some((n) => n.kind === "singer")) return;
    const groupId = `singers-${nextId}`;
    const cx = cabell.position[0];
    const cz = cabell.position[1] - cabell.radius * 0.8;
    for (let i = 0; i < SINGER_COUNT; i += 1) {
      const angle = -Math.PI / 2 + ((i - (SINGER_COUNT - 1) / 2) / SINGER_COUNT) * Math.PI;
      const x = cx + Math.cos(angle) * 4.5;
      const z = cz + Math.sin(angle) * 4.5;
      makeNpc("singer", x, z, angle + Math.PI, 0, "singing", groupId);
    }
  }

  function spawnShuttle(): void {
    if (npcs.some((n) => n.kind === "shuttle")) return;
    const first = shuttleRoute[0] ?? [0, 0];
    const npc = makeNpc("shuttle", first[0], first[1], 0, SHUTTLE_SPEED, "driving");
    npc.waypointIndex = 1;
  }

  function spawnJoggers(ctx: NpcContext): void {
    if (npcs.some((n) => n.kind === "jogger")) return;
    if (!nearPlayer(lawn.position, ctx, cullRadius)) return;
    for (let i = 0; i < JOGGER_COUNT; i += 1) {
      const startIndex = (i * 3) % joggerRoute.length;
      const start = joggerRoute[startIndex] ?? [0, 0];
      const npc = makeNpc("jogger", start[0], start[1], 0, JOGGER_SPEED, "jogging");
      npc.waypointIndex = (startIndex + 1) % joggerRoute.length;
    }
  }

  function moveToward(npc: InternalNpc, tx: number, tz: number, dt: number, speedScale = 1): boolean {
    const dx = tx - npc.x;
    const dz = tz - npc.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.05) return true;
    npc.heading = Math.atan2(dx, dz);
    const step = Math.min(dist, npc.speed * speedScale * dt);
    npc.x += (dx / dist) * step;
    npc.z += (dz / dist) * step;
    npc.phase += dt * 4 * speedScale;
    return dist <= 0.6;
  }

  function updateWalker(npc: InternalNpc, dt: number, speedScale: number, ctx: NpcContext, spacingScales: ReadonlyMap<string, number>): void {
    if (npc.pathId !== undefined) {
      const direction = npc.pathDirection ?? 1;
      const step = npc.speed * speedScale * (spacingScales.get(npc.id) ?? 1) * dt;
      const pose = pedestrianNetwork.advanceOnPath(
        npc.pathId,
        npc.pathDistance ?? 0,
        direction,
        npc.pathLateral ?? 0,
        step,
      );
      if (pose) {
        if (circulationEntryBlocked(npc, pose.x, pose.z, ctx)) {
          // Admission control is continuous: a third walker for one surface (or
          // a fourth foreground walker) never crosses into the protected walking
          // scene. The blocked pedestrian chooses the reverse direction outside
          // the close view instead of stopping in a queue. This uses ordinary
          // path ownership and preserves the fixed census without teleporting.
          const reversePose = pedestrianNetwork.advanceOnPath(
            npc.pathId,
            npc.pathDistance ?? 0,
            direction === 1 ? -1 : 1,
            npc.pathLateral ?? 0,
            step,
          );
          if (reversePose && !circulationEntryBlocked(npc, reversePose.x, reversePose.z, ctx)) {
            npc.x = reversePose.x;
            npc.z = reversePose.z;
            npc.heading = reversePose.heading;
            npc.pathDistance = reversePose.distance;
            npc.pathDirection = reversePose.direction;
            npc.phase += dt * 4 * speedScale;
          } else {
            npc.phase += dt * 0.5;
          }
          return;
        }
        npc.x = pose.x;
        npc.z = pose.z;
        npc.heading = pose.heading;
        npc.pathDistance = pose.distance;
        npc.pathDirection = pose.direction;
        npc.phase += dt * 4 * speedScale;
        return;
      }
    }

    if (npc.plazaId !== undefined) {
      if (npc.targetX !== undefined && npc.targetZ !== undefined) {
        const dx = npc.targetX - npc.x;
        const dz = npc.targetZ - npc.z;
        const dist = Math.hypot(dx, dz);
        if (dist >= 0.05) {
          const step = Math.min(dist, npc.speed * speedScale * dt);
          const nextX = npc.x + (dx / dist) * step;
          const nextZ = npc.z + (dz / dist) * step;
          if (circulationEntryBlocked(npc, nextX, nextZ, ctx)) {
            // Pick another in-plaza destination rather than crossing into an
            // already occupied foreground. A few bounded samples keep this a
            // direction choice, not a teleport or a static crowd member.
            let redirected = false;
            for (let attempt = 0; attempt < 8; attempt += 1) {
              const alternative = pedestrianNetwork.randomPlazaTarget(npc.plazaId, npc.x, npc.z, rng);
              if (!alternative) break;
              const alternativeDistance = distance2D(alternative[0], alternative[1], ctx.playerX, ctx.playerZ);
              if (alternativeDistance > distance2D(npc.x, npc.z, ctx.playerX, ctx.playerZ) + 2) {
                npc.targetX = alternative[0];
                npc.targetZ = alternative[1];
                redirected = true;
                break;
              }
            }
            if (!redirected) npc.phase += dt * 0.5;
            return;
          }
        }
        if (!moveToward(npc, npc.targetX, npc.targetZ, dt, speedScale)) return;
        delete npc.targetX;
        delete npc.targetZ;
      }
      const target = pedestrianNetwork.randomPlazaTarget(npc.plazaId, npc.x, npc.z, rng);
      if (target) {
        npc.targetX = target[0];
        npc.targetZ = target[1];
      } else {
        npc.phase += dt;
      }
      return;
    }

    if (npc.targetX === undefined || npc.targetZ === undefined || moveToward(npc, npc.targetX, npc.targetZ, dt, speedScale)) {
      const target = randomWalkTarget();
      npc.targetX = target[0];
      npc.targetZ = target[1];
    }
  }

  function updateJogger(npc: InternalNpc, dt: number): void {
    const target = joggerRoute[(npc.waypointIndex ?? 0) % joggerRoute.length] ?? [0, 0];
    if (moveToward(npc, target[0], target[1], dt)) {
      npc.waypointIndex = ((npc.waypointIndex ?? 0) + 1) % joggerRoute.length;
    }
  }

  function updateShuttle(npc: InternalNpc, dt: number, ctx: NpcContext): void {
    if (!shuttleRunning(ctx.clock)) {
      npc.activity = "parked";
      const depot = shuttleRoute[0] ?? [0, 0];
      moveToward(npc, depot[0], depot[1], dt);
      return;
    }
    npc.activity = "driving";
    if (npc.dwell !== undefined && npc.dwell > 0) {
      npc.dwell -= dt;
      return;
    }
    const target = shuttleRoute[(npc.waypointIndex ?? 0) % shuttleRoute.length] ?? [0, 0];
    if (moveToward(npc, target[0], target[1], dt)) {
      npc.waypointIndex = ((npc.waypointIndex ?? 0) + 1) % shuttleRoute.length;
      npc.dwell = SHUTTLE_DWELL_SECONDS;
    }
  }

  function updateFrisbee(dt: number): void {
    for (const group of frisbeeGroups) {
      group.t += dt / DISC_FLIGHT_SECONDS;
      const disc = discs.find((d) => d.groupId === group.groupId);
      if (!disc) continue;
      const from = group.direction === 1 ? group.thrower : group.catcher;
      const to = group.direction === 1 ? group.catcher : group.thrower;
      const t = Math.min(group.t, 1);
      disc.x = from.x + (to.x - from.x) * t;
      disc.z = from.z + (to.z - from.z) * t;
      disc.y = 1.4 + Math.sin(t * Math.PI) * 2.2;
      if (group.t >= 1) {
        group.t = -0.35;
        group.direction = group.direction === 1 ? -1 : 1;
      }
    }
  }

  function desiredWalkerCount(clock: NpcContext["clock"]): number {
    return targetWalkers(clock) + (classRush(clock) ? RUSH_WALKER_BONUS : 0);
  }

  function desiredWalkerCountForContext(ctx: NpcContext): number {
    const desired = desiredWalkerCount(ctx.clock);
    if (!pedestrianNetwork.hasAuthoredData || pedestrianNetwork.inCore(ctx.playerX, ctx.playerZ)) return desired;
    return Math.max(1, Math.min(OUTER_WALKER_CAP, Math.round(desired * OUTER_WALKER_DENSITY_SCALE)));
  }

  function cullAndCap(ctx: NpcContext): void {
    const desiredWalkers = desiredWalkerCountForContext(ctx);
    const sittersOn = sittersEnabled(ctx.clock);
    const frisbeeOn = frisbeeEnabled(ctx.clock);
    const singersOn = singersEnabled(ctx.clock);
    const joggersOn = joggersEnabled(ctx.clock);
    for (let i = npcs.length - 1; i >= 0; i -= 1) {
      const npc = npcs[i];
      if (!npc || npc.kind === "shuttle") continue;
      const offShift =
        (npc.kind === "sitter" && !sittersOn) ||
        (npc.kind === "frisbee" && !frisbeeOn) ||
        (npc.kind === "singer" && !singersOn) ||
        (npc.kind === "jogger" && !joggersOn);
      const npcDistance = distance2D(npc.x, npc.z, ctx.playerX, ctx.playerZ);
      const far = npcDistance > cullRadius;
      // Walkers are the only ambient kind with a population replenishment
      // contract. Once one passes beyond the humanoid hide distance plus a
      // camera-margin it is invisible, so recycle it back into the same
      // fixed population rather than letting it occupy a desired-walker slot
      // until the legacy 190 m radius. Static/group/shuttle semantics are
      // unchanged.
      const recyclableHiddenWalker =
        npc.kind === "walker" && !pedestrianNetwork.inCore(ctx.playerX, ctx.playerZ) && npcDistance > WALKER_HIDDEN_RECYCLE_RADIUS;
      if (far || recyclableHiddenWalker || offShift) {
        if (npc.groupId) {
          const gi = frisbeeGroups.findIndex((g) => g.groupId === npc.groupId);
          if (gi >= 0) {
            frisbeeGroups.splice(gi, 1);
            for (let d = discs.length - 1; d >= 0; d -= 1) {
              if (discs[d]?.groupId === npc.groupId) discs.splice(d, 1);
            }
            for (let j = npcs.length - 1; j >= 0; j -= 1) {
              if (npcs[j]?.groupId === npc.groupId) npcs.splice(j, 1);
            }
            continue;
          }
        }
        npcs.splice(i, 1);
      }
    }

    const walkers = npcs.filter((n) => n.kind === "walker");
    if (walkers.length > desiredWalkers) {
      walkers.sort(
        (a, b) =>
          distance2D(b.x, b.z, ctx.playerX, ctx.playerZ) - distance2D(a.x, a.z, ctx.playerX, ctx.playerZ),
      );
      for (const extra of walkers.slice(desiredWalkers)) {
        const index = npcs.indexOf(extra);
        if (index >= 0) npcs.splice(index, 1);
      }
    }
  }

  function update(dt: number, ctx: NpcContext): void {
    const walkerSpeed = classRush(ctx.clock) ? RUSH_SPEED_FACTOR : 1;
    const desiredWalkers = desiredWalkerCountForContext(ctx);
    if (
      previousPlayerX !== undefined &&
      previousPlayerZ !== undefined &&
      distance2D(ctx.playerX, ctx.playerZ, previousPlayerX, previousPlayerZ) > FRESH_COHORT_PLAYER_JUMP_RADIUS
    ) {
      // A large one-frame player displacement is a genuine scene discontinuity
      // (teleport/fast travel), so close initial placement is acceptable there.
      // Routine depletion to zero is not a fresh cohort: without this explicit
      // state, hidden recycling of the last walker would re-enable close pop-in
      // on the very next frame.
      walkerCohortEstablished = false;
      // Cull against the new pose before filling. Existing local survivors are
      // preserved (there is no teleport reset), but walkers left hundreds of
      // meters behind do not consume the fixed census while the fresh local
      // cohort is established.
      cullAndCap(ctx);
    }
    fillWalkers(ctx, desiredWalkers);
    if (npcs.some((npc) => npc.kind === "walker")) walkerCohortEstablished = true;
    if (sittersEnabled(ctx.clock)) spawnSitters(ctx);
    if (frisbeeEnabled(ctx.clock)) spawnFrisbee(ctx);
    if (singersEnabled(ctx.clock)) spawnSingers(ctx);
    if (joggersEnabled(ctx.clock)) spawnJoggers(ctx);
    spawnShuttle();

    const spacingScales = computeSameDirectionSpacingScales();
    for (const npc of npcs) {
      if (npc.kind === "walker") updateWalker(npc, dt, walkerSpeed, ctx, spacingScales);
      else if (npc.kind === "jogger") updateJogger(npc, dt);
      else if (npc.kind === "shuttle") updateShuttle(npc, dt, ctx);
      else npc.phase += dt;
    }
    updateFrisbee(dt);
    cullAndCap(ctx);
    previousPlayerX = ctx.playerX;
    previousPlayerZ = ctx.playerZ;
  }

  return {
    get npcs() {
      return npcs;
    },
    get discs() {
      return discs;
    },
    update,
  };
}
