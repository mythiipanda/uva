import { distance2D } from "@/game/events/world";
import type { GameplayWorld } from "@/game/events/types";
import type { Vec2, WorldLine, WorldSnapshot } from "@/types/world";
import { closestPointOnSegment } from "@/game/world/geo";
import { axisCoords, axisPoint, type LawnAxis } from "@/game/world/lawn";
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
// Keep the outer scale proportional to the reconciled 30-walker rush cohort:
// round(30 * 0.2) is 6, so the former cap of 4 silently nullified the scale.
const OUTER_WALKER_CAP = 6;
const PRIORITY_SPAWN_MIN_RADIUS = 8;
const PRIORITY_SPAWN_MAX_RADIUS = 55;
// Six priority placements are one fifth of the 30-walker rush cohort, the
// same proportion that four placements were for the former 20-walker cohort.
// The per-surface/separation constraints below remain the anti-crowd bound.
const PRIORITY_CORE_WALKER_CAP = 6;
// Keep the outer priority allocation sparse: several outer corridors are a
// single validated spine, where the per-surface maximum of two is the real
// anti-line bound. The larger outer volume is filled without relaxing that
// placement discipline; routine replacements remain outside 55 m.
const PRIORITY_OUTER_WALKER_CAP = 2;
// Humanoid rendering hides walkers at 135 m of camera distance. The
// simulation only knows player position, so use a conservative player-space
// radius covering the maximum third-person camera boom plus motion margin.
const WALKER_HIDDEN_RECYCLE_RADIUS = 145;
// Routine replacements enter from the outer part of the existing spawn bubble.
// The close 8-55 m priority annulus remains reserved for fresh-cohort
// establishment; otherwise replacement spawning can read as foreground pop-in.
const REPLENISHMENT_MIN_RADIUS = 55;
const FRESH_COHORT_PLAYER_JUMP_RADIUS = 30;

function anchor(world: GameplayWorld, id: string, fallback: { position: Vec2; radius: number }) {
  const landmark = world.landmarks.find((l) => l.id === id);
  return landmark ? { position: landmark.position, radius: landmark.radius } : fallback;
}

/**
 * Ambient student life: walkers, Lawn sitters, a frisbee pair, an a cappella
 * cluster, a shuttle loop, and other ordinary Grounds routines. Spawns and
 * culls around the player; all movement is pure simulation with no rendering
 * dependency.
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
      const surfaceId = spawnSurfaceId(spawn);
      const inPriorityBand = distance2D(spawn.x, spawn.z, ctx.playerX, ctx.playerZ) <= PRIORITY_SPAWN_MAX_RADIUS;
      if (inPriorityBand && (surfaceCounts.get(surfaceId) ?? 0) >= 2) continue;
      const spawned = spawnWalkerOnSurface(spawn, inboundToward);
      if (spawned && inPriorityBand) noteBandSpawn(ctx, spawn, surfaceCounts);
      return spawned;
    }
    return false;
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
      const spawned = spawnWalkerOnSurface(spawn, [ctx.playerX, ctx.playerZ]);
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

    if (!outerCorridor) {
      // Core behavior remains the PR112 placement algorithm exactly. Its larger
      // 20-walker cohort already has strong continuous coverage; changing its
      // replacement geometry would risk either visible close pop-in or artificial
      // convergence on the player.
      const prioritySpawns = pedestrianNetwork.selectPrioritySpawns(
        candidates,
        ctx.playerX,
        ctx.playerZ,
        PRIORITY_SPAWN_MIN_RADIUS,
        PRIORITY_SPAWN_MAX_RADIUS,
        priorityCap,
        rng,
        constraints,
      );
      let priorityIndex = 0;
      while (walkers < desiredWalkers) {
        let spawned = false;
        if (priorityIndex < prioritySpawns.length) {
          const spawn = prioritySpawns[priorityIndex++]!;
          spawned = spawnWalkerOnSurface(spawn);
          if (spawned) noteBandSpawn(ctx, spawn, bandSurfaceCounts);
        } else {
          spawned = spawnRandomBandConstrainedWalker(ctx, candidates, bandSurfaceCounts);
        }
        if (!spawned) break;
        walkers += 1;
      }
      return;
    }

    // In outer corridors the tiny fixed cohort is vulnerable to invisible-slot
    // starvation. A fresh cohort may use the PR112 close priority allocation;
    // once established, replacements must enter from the outer bubble instead.
    const freshCohort = !walkerCohortEstablished;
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
        spawned = spawnWalkerOnSurface(spawn, [ctx.playerX, ctx.playerZ]);
        if (spawned) noteBandSpawn(ctx, spawn, bandSurfaceCounts);
      } else if (freshCohort) {
        // The whole tiny outer cohort must be able to reach the player's
        // walking-scale band; disconnected ping-pong stubs otherwise consume
        // slots indefinitely without ever becoming local presence.
        const freshCandidates = candidates.filter((candidate) => candidateCanApproachCensusBand(ctx, candidate));
        spawned = spawnRandomBandConstrainedWalker(ctx, freshCandidates, bandSurfaceCounts, [ctx.playerX, ctx.playerZ]);
        if (!spawned) {
          // Sparse bounded connectors can have too few approach-capable stations
          // to satisfy separation/per-surface constraints. Fall back to the
          // ordinary authored candidate set rather than under-populating the
          // fixed schedule cohort.
          spawned = spawnRandomBandConstrainedWalker(ctx, candidates, bandSurfaceCounts, [ctx.playerX, ctx.playerZ]);
        }
      } else {
        spawned = spawnReplenishmentWalker(ctx, candidates, bandSurfaceCounts);
      }
      if (!spawned) break;
      walkers += 1;
    }
  }

  function spawnSitters(ctx: NpcContext): void {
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
    if (frisbeeGroups.length > 0 || !nearPlayer(lawn.position, ctx, cullRadius)) return;
    const groupId = `frisbee-${nextId}`;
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

  function updateWalker(npc: InternalNpc, dt: number, speedScale: number): void {
    if (npc.pathId !== undefined) {
      const pose = pedestrianNetwork.advanceOnPath(
        npc.pathId,
        npc.pathDistance ?? 0,
        npc.pathDirection ?? 1,
        npc.pathLateral ?? 0,
        npc.speed * speedScale * dt,
      );
      if (pose) {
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
    }
    fillWalkers(ctx, desiredWalkers);
    if (npcs.some((npc) => npc.kind === "walker")) walkerCohortEstablished = true;
    if (sittersEnabled(ctx.clock)) spawnSitters(ctx);
    if (frisbeeEnabled(ctx.clock)) spawnFrisbee(ctx);
    if (singersEnabled(ctx.clock)) spawnSingers(ctx);
    if (joggersEnabled(ctx.clock)) spawnJoggers(ctx);
    spawnShuttle();

    for (const npc of npcs) {
      if (npc.kind === "walker") updateWalker(npc, dt, walkerSpeed);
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
