import { distance2D } from "@/game/events/world";
import type { GameplayWorld } from "@/game/events/types";
import type { Vec2 } from "@/types/world";
import {
  JOGGER_COUNT,
  JOGGER_SPEED,
  MASCOT_SPEED,
  MASCOT_TAG_COOLDOWN_SECONDS,
  RUSH_SPEED_FACTOR,
  RUSH_WALKER_BONUS,
  SHUTTLE_DWELL_SECONDS,
  SHUTTLE_SPEED,
  TAGGED_SECONDS,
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
import type { DiscState, NpcContext, NpcKind, NpcState, NpcSystem, NpcSystemOptions } from "./types";

interface InternalNpc extends NpcState {
  targetX?: number;
  targetZ?: number;
  dwell?: number;
  tagTimer?: number;
  waypointIndex?: number;
}

interface FrisbeeGroup {
  groupId: string;
  thrower: InternalNpc;
  catcher: InternalNpc;
  t: number;
  direction: 1 | -1;
}

const LAWN_FALLBACK = { position: [0, -95] as Vec2, radius: 110 };
const CABELL_FALLBACK = { position: [0, -220] as Vec2, radius: 34 };
const DISC_FLIGHT_SECONDS = 1.6;
const SITTER_COUNT = 6;
const SINGER_COUNT = 5;

function anchor(world: GameplayWorld, id: string, fallback: { position: Vec2; radius: number }) {
  const landmark = world.landmarks.find((l) => l.id === id);
  return landmark ? { position: landmark.position, radius: landmark.radius } : fallback;
}

/**
 * Ambient student life: walkers, Lawn sitters, a frisbee pair, an a cappella
 * cluster, a shuttle loop, and maroon mascot wanderers once the foam saber
 * is unlocked. Spawns and culls around the player; all movement is pure
 * simulation with no rendering dependency.
 */
export function createNpcSystem(world: GameplayWorld, options: NpcSystemOptions = {}): NpcSystem {
  const rng = options.rng ?? createSeededRng(1819);
  const spawnRadius = options.spawnRadius ?? 130;
  const cullRadius = options.cullRadius ?? 190;
  const mascotCap = options.mascotCap ?? 3;

  const npcs: InternalNpc[] = [];
  const discs: DiscState[] = [];
  const frisbeeGroups: FrisbeeGroup[] = [];
  let mascotRespawnTimer = 0;
  let nextId = 0;

  const lawn = anchor(world, "the-lawn", LAWN_FALLBACK);
  const cabell = anchor(world, "old-cabell-hall", CABELL_FALLBACK);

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

  function spawnWalker(ctx: NpcContext): void {
    const angle = rng() * Math.PI * 2;
    const dist = spawnRadius * (0.4 + rng() * 0.6);
    const x = ctx.playerX + Math.cos(angle) * dist;
    const z = ctx.playerZ + Math.sin(angle) * dist;
    const target = randomWalkTarget();
    const npc = makeNpc("walker", x, z, 0, WALKER_SPEED_MIN + rng() * (WALKER_SPEED_MAX - WALKER_SPEED_MIN), "walking");
    npc.targetX = target[0];
    npc.targetZ = target[1];
  }

  function spawnSitters(ctx: NpcContext): void {
    if (!nearPlayer(lawn.position, ctx, cullRadius)) return;
    const existing = npcs.filter((n) => n.kind === "sitter").length;
    for (let i = existing; i < SITTER_COUNT; i += 1) {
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

  function spawnMascot(ctx: NpcContext): void {
    const angle = rng() * Math.PI * 2;
    const dist = 40 + rng() * 50;
    makeNpc(
      "mascot",
      ctx.playerX + Math.cos(angle) * dist,
      ctx.playerZ + Math.sin(angle) * dist,
      rng() * Math.PI * 2,
      MASCOT_SPEED,
      "wandering",
    );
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

  function updateMascot(npc: InternalNpc, dt: number, ctx: NpcContext): void {
    if (npc.activity === "tagged") {
      npc.tagTimer = (npc.tagTimer ?? TAGGED_SECONDS) - dt;
      if (npc.tagTimer <= 0) {
        npc.activity = "fleeing";
        npc.speed = 3.4;
        npc.tagTimer = 4;
        npc.heading = Math.atan2(npc.x - ctx.playerX, npc.z - ctx.playerZ);
      }
      return;
    }
    if (npc.activity === "fleeing") {
      npc.x += Math.sin(npc.heading) * npc.speed * dt;
      npc.z += Math.cos(npc.heading) * npc.speed * dt;
      npc.tagTimer = (npc.tagTimer ?? 0) - dt;
      return;
    }
    if (npc.targetX === undefined || moveToward(npc, npc.targetX, npc.targetZ ?? npc.z, dt)) {
      const angle = rng() * Math.PI * 2;
      npc.targetX = npc.x + Math.cos(angle) * 30;
      npc.targetZ = npc.z + Math.sin(angle) * 30;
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

  function cullAndCap(ctx: NpcContext): void {
    const desiredWalkers = desiredWalkerCount(ctx.clock);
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
      const far = distance2D(npc.x, npc.z, ctx.playerX, ctx.playerZ) > cullRadius;
      const doneFleeing = npc.activity === "fleeing" && (npc.tagTimer ?? 0) <= 0;
      if (far || offShift || doneFleeing) {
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
    mascotRespawnTimer = Math.max(0, mascotRespawnTimer - dt);

    const desiredWalkers = desiredWalkerCount(ctx.clock);
    let walkers = npcs.filter((n) => n.kind === "walker").length;
    while (walkers < desiredWalkers) {
      spawnWalker(ctx);
      walkers += 1;
    }
    if (sittersEnabled(ctx.clock)) spawnSitters(ctx);
    if (frisbeeEnabled(ctx.clock)) spawnFrisbee(ctx);
    if (singersEnabled(ctx.clock)) spawnSingers(ctx);
    if (joggersEnabled(ctx.clock)) spawnJoggers(ctx);
    spawnShuttle();

    const mascots = npcs.filter((n) => n.kind === "mascot" && n.activity !== "fleeing").length;
    if (ctx.foamSaberUnlocked && mascots < mascotCap && mascotRespawnTimer === 0) {
      spawnMascot(ctx);
    }

    const walkerSpeed = classRush(ctx.clock) ? RUSH_SPEED_FACTOR : 1;
    for (const npc of npcs) {
      if (npc.kind === "walker") updateWalker(npc, dt, walkerSpeed);
      else if (npc.kind === "jogger") updateJogger(npc, dt);
      else if (npc.kind === "shuttle") updateShuttle(npc, dt, ctx);
      else if (npc.kind === "mascot") updateMascot(npc, dt, ctx);
      else npc.phase += dt;
    }
    updateFrisbee(dt);
    cullAndCap(ctx);
  }

  function tagNearestMascot(x: number, z: number, maxDistance: number): NpcState | null {
    let best: InternalNpc | null = null;
    let bestDistance = maxDistance;
    for (const npc of npcs) {
      if (npc.kind !== "mascot" || npc.activity === "tagged" || npc.activity === "fleeing") continue;
      const distance = distance2D(npc.x, npc.z, x, z);
      if (distance <= bestDistance) {
        best = npc;
        bestDistance = distance;
      }
    }
    if (!best) return null;
    best.activity = "tagged";
    best.tagTimer = TAGGED_SECONDS;
    mascotRespawnTimer = MASCOT_TAG_COOLDOWN_SECONDS;
    return best;
  }

  return {
    get npcs() {
      return npcs;
    },
    get discs() {
      return discs;
    },
    update,
    tagNearestMascot,
  };
}
