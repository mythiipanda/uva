import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createPedestrianNetwork } from "../src/game/npc/pedestrian-network";
import { createSeededRng } from "../src/game/npc/schedule";
import { createNpcSystem } from "../src/game/npc/system";
import type { NpcContext, NpcState } from "../src/game/npc/types";
import type { GameplayWorld } from "../src/game/events/types";
import { closestPointOnSegment, pointInPolygon } from "../src/game/world/geo";
import type { WorldLine, WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const lineById = new Map(world.lines.map((line) => [line.id, line] as const));

type InternalWalker = NpcState & { pathId?: string; plazaId?: string };

function npcCtx(x: number, z: number): NpcContext {
  return { playerX: x, playerZ: z, clock: { hourOfDay: 12, season: "autumn" } };
}

function distanceToLine(line: WorldLine, x: number, z: number): number {
  let best = Infinity;
  for (let index = 0; index < line.points.length - 1; index += 1) {
    const a = line.points[index]!;
    const b = line.points[index + 1]!;
    best = Math.min(best, closestPointOnSegment(x, z, a[0], a[1], b[0], b[1]).d2);
  }
  return Math.sqrt(best);
}

function insideAnyBuilding(x: number, z: number): boolean {
  return world.buildings.some((building) => {
    if (!pointInPolygon(x, z, building.footprint)) return false;
    return !(building.holes ?? []).some((hole) => pointInPolygon(x, z, hole));
  });
}

function walkerCountWithin(system: ReturnType<typeof createNpcSystem>, x: number, z: number, radius: number): number {
  return system.npcs.filter((npc) => npc.kind === "walker" && Math.hypot(npc.x - x, npc.z - z) <= radius).length;
}

function walkers(system: ReturnType<typeof createNpcSystem>): InternalWalker[] {
  return system.npcs.filter((npc) => npc.kind === "walker") as InternalWalker[];
}

function expectValidWalkerState(system: ReturnType<typeof createNpcSystem>): void {
  for (const walker of walkers(system)) {
    expect(Number.isFinite(walker.x), walker.id).toBe(true);
    expect(Number.isFinite(walker.z), walker.id).toBe(true);
    expect(Number.isFinite(walker.heading), walker.id).toBe(true);
    expect(walker.speed, walker.id).toBeGreaterThanOrEqual(1.3);
    expect(walker.speed, walker.id).toBeLessThanOrEqual(2.1);
    if (walker.pathId !== undefined) {
      const line = lineById.get(walker.pathId);
      expect(line, walker.pathId).toBeDefined();
      expect(distanceToLine(line!, walker.x, walker.z), `${walker.id} ${walker.pathId}`).toBeLessThanOrEqual(
        (line!.width ?? 2) / 2 + 0.05,
      );
    } else if (walker.plazaId !== undefined) {
      const plaza = world.areas.find((area) => area.id === walker.plazaId);
      expect(plaza, walker.plazaId).toBeDefined();
      expect(pointInPolygon(walker.x, walker.z, plaza!.outline), `${walker.id} ${walker.plazaId}`).toBe(true);
    }
  }
}

describe("circulation-presence redistribution pilot", () => {
  it("meets the seeded noon census contract at the priority positions", () => {
    const probes: Array<{
      name: string;
      x: number;
      z: number;
      outer: boolean;
      minInitial: number;
      minAfter: number;
      max?: number;
      twoAtOneSample?: boolean;
    }> = [
      { name: "Lawn axis", x: -66.114, z: 156.073, outer: false, minInitial: 3, minAfter: 3 },
      { name: "Rotunda central paths", x: 0, z: 0, outer: false, minInitial: 2, minAfter: 2 },
      { name: "Commerce/Ruppel", x: 28, z: 345.5, outer: false, minInitial: 2, minAfter: 2 },
      { name: "New Cabell arrival", x: -196.526, z: 389.141, outer: true, minInitial: 1, minAfter: 1, twoAtOneSample: true },
      { name: "Engineering/MAE", x: -648, z: 337, outer: true, minInitial: 1, minAfter: 1 },
      { name: "McIntire positive control", x: -212, z: 183, outer: false, minInitial: 3, minAfter: 3, max: 20 },
    ];

    for (const probe of probes) {
      const system = createNpcSystem(world, { rng: createSeededRng(42) });
      const ctx = npcCtx(probe.x, probe.z);
      system.update(0, ctx);

      const initialCount = walkerCountWithin(system, probe.x, probe.z, 45);
      const initialWalkers = walkers(system);
      const expectedTotal = probe.outer ? 10 : 50;
      expect(initialWalkers, `${probe.name} initial population`).toHaveLength(expectedTotal);
      expect(initialCount, `${probe.name} initial census`).toBeGreaterThanOrEqual(probe.minInitial);
      // McIntire is the deliberate dense positive control for the exact
      // 50-walker class-rush cohort. The hard anti-crowd contracts are the
      // foreground and per-surface caps below; the radial ceiling only rejects
      // a truly crowded mass, not a busy but distributed class-change scene.
      if (probe.max !== undefined) expect(initialCount, probe.name).toBeLessThanOrEqual(probe.max);
      expectValidWalkerState(system);

      // The first successful walkers in a fresh fill are the Pass-A allocation.
      // Sparse outer corridors can exhaust valid close stations before reaching
      // the cap; in that case the remainder of the census correctly enters farther
      // out instead of manufacturing a queue or close pop-in. Validate the close
      // prefix that actually uses Pass-A rather than presuming every sparse outer
      // corridor can supply exactly cap-many nearby stations.
      const priorityCount = probe.outer ? 3 : 10;
      const priority: typeof initialWalkers = [];
      for (const walker of initialWalkers) {
        const radial = Math.hypot(walker.x - probe.x, walker.z - probe.z);
        if (radial > 55 || priority.length >= priorityCount) break;
        priority.push(walker);
      }
      if (probe.outer) {
        expect(priority.length, `${probe.name} Pass-A sparse bounded count`).toBeGreaterThan(0);
        expect(priority.length, `${probe.name} Pass-A sparse bounded count`).toBeLessThanOrEqual(priorityCount);
      } else {
        expect(priority, `${probe.name} Pass-A count`).toHaveLength(priorityCount);
      }
      const prioritySurfaceCounts = new Map<string, number>();
      for (const [index, walker] of priority.entries()) {
        const radial = Math.hypot(walker.x - probe.x, walker.z - probe.z);
        expect(radial, `${probe.name} Pass-A ${index} inner radius`).toBeGreaterThanOrEqual(8);
        expect(radial, `${probe.name} Pass-A ${index} outer radius`).toBeLessThanOrEqual(55);
        const surface = walker.pathId ?? walker.plazaId;
        expect(surface, `${probe.name} Pass-A surface`).toBeDefined();
        prioritySurfaceCounts.set(surface!, (prioritySurfaceCounts.get(surface!) ?? 0) + 1);
        for (const other of priority.slice(index + 1)) {
          expect(
            Math.hypot(walker.x - other.x, walker.z - other.z),
            `${probe.name} Pass-A separation ${walker.id}/${other.id}`,
          ).toBeGreaterThanOrEqual(6);
        }
      }
      for (const [surface, count] of prioritySurfaceCounts) {
        expect(count, `${probe.name} Pass-A surface ${surface}`).toBeLessThanOrEqual(2);
      }

      // The cap applies to the whole initial fill inside the walking-scale
      // census band, not just to the internally prioritized subset.
      const initialSurfaceCounts = new Map<string, number>();
      for (const walker of initialWalkers) {
        if (Math.hypot(walker.x - probe.x, walker.z - probe.z) > 45) continue;
        const surface = walker.pathId ?? walker.plazaId;
        if (!surface) continue;
        initialSurfaceCounts.set(surface, (initialSurfaceCounts.get(surface) ?? 0) + 1);
      }
      for (const [surface, count] of initialSurfaceCounts) {
        expect(count, `${probe.name} initial surface cap ${surface}`).toBeLessThanOrEqual(2);
      }

      for (let frame = 0; frame < 1800; frame += 1) system.update(1 / 30, ctx);
      const afterCount = walkerCountWithin(system, probe.x, probe.z, 45);
      expect(walkers(system), `${probe.name} population after 60s`).toHaveLength(expectedTotal);
      expect(afterCount, `${probe.name} census after 60s`).toBeGreaterThanOrEqual(probe.minAfter);
      if (probe.max !== undefined) expect(afterCount, probe.name).toBeLessThanOrEqual(probe.max);
      if (probe.twoAtOneSample) expect(Math.max(initialCount, afterCount), probe.name).toBeGreaterThanOrEqual(2);
      expectValidWalkerState(system);
    }
  });

  it("admits only the validated w338428766 Engineering Way spine", () => {
    const line = lineById.get("w338428766");
    expect(line).toBeDefined();
    expect(line?.kind).toBe("path");

    // NPC lateral placement on this width-5 way is capped at +/-0.9 m. Validate
    // the centerline and that reachable corridor at half-meter stations against
    // building footprints. The authored full edge is closer to buildings in a
    // few places, but pedestrians cannot occupy that edge under the existing
    // lateral cap.
    let sampled = 0;
    for (let index = 0; index < line!.points.length - 1; index += 1) {
      const a = line!.points[index]!;
      const b = line!.points[index + 1]!;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const tx = (b[0] - a[0]) / length;
      const tz = (b[1] - a[1]) / length;
      const nx = -tz;
      const nz = tx;
      for (let d = 0; d <= length; d += 0.5) {
        for (const lateral of [-0.9, 0, 0.9]) {
          const x = a[0] + tx * d + nx * lateral;
          const z = a[1] + tz * d + nz * lateral;
          sampled += 1;
          expect(insideAnyBuilding(x, z), `engineering spine ${index}:${d}:${lateral}`).toBe(false);
        }
      }
    }
    expect(sampled).toBeGreaterThan(1000);

    const network = createPedestrianNetwork(world);
    const candidates = network.spawnCandidatesNear(-648, 337, 130);
    const pathIds = new Set(
      candidates.filter((candidate) => candidate.kind === "path").map((candidate) => candidate.path.id),
    );
    expect(pathIds.has("w338428766")).toBe(true);
    expect(pathIds.has("w338431171")).toBe(false);
  });

  it("keeps priority replenishment separated from existing walkers and honors existing surface occupancy", () => {
    const smallWorld: GameplayWorld = {
      bounds: { minX: -100, minZ: -100, maxX: 100, maxZ: 100 },
      landmarks: [{ id: "rotunda", name: "Rotunda", position: [0, 0], radius: 20, category: "core", description: "" }],
      points: [],
      areas: [],
      lines: [
        { id: "path-a", points: [[-60, 0], [60, 0]], kind: "path", width: 3 },
        { id: "path-b", points: [[-60, 12], [60, 12]], kind: "path", width: 3 },
        { id: "path-c", points: [[-60, 24], [60, 24]], kind: "path", width: 3 },
      ],
    };
    const network = createPedestrianNetwork(smallWorld);
    const candidates = network.spawnCandidatesNear(0, 12, 130);
    const existing = {
      positions: [[0, 12] as [number, number]],
      surfaceCounts: new Map([["path:path-b", 2]]),
    };
    const spawns = network.selectPrioritySpawns(candidates, 0, 12, 8, 55, 4, createSeededRng(91), existing);

    expect(spawns.length).toBeGreaterThan(0);
    for (const spawn of spawns) {
      expect(Math.hypot(spawn.x - 0, spawn.z - 12)).toBeGreaterThanOrEqual(6);
      if (spawn.surface === "path") expect(spawn.pathId).not.toBe("path-b");
    }
  });

  it("reuses one candidate collection for deterministic weighted random spawns", () => {
    const network = createPedestrianNetwork(world);
    const candidates = network.spawnCandidatesNear(0, 0, 130);
    expect(candidates.length).toBeGreaterThan(100);

    const firstRng = createSeededRng(123);
    const secondRng = createSeededRng(123);
    for (let index = 0; index < 12; index += 1) {
      expect(network.spawnFromCandidates(candidates, firstRng)).toEqual(network.spawnFromCandidates(candidates, secondRng));
    }
  });
});
