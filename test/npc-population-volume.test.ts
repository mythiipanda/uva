import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { classRush, createSeededRng, RUSH_WALKER_BONUS, targetWalkers } from "../src/game/npc/schedule";
import { createNpcSystem } from "../src/game/npc/system";
import type { NpcContext, NpcState } from "../src/game/npc/types";
import { closestPointOnSegment, pointInPolygon } from "../src/game/world/geo";
import type { WorldLine, WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const lineById = new Map(world.lines.map((line) => [line.id, line] as const));

type InternalWalker = NpcState & { pathId?: string; plazaId?: string };

function npcCtx(x: number, z: number): NpcContext {
  return { playerX: x, playerZ: z, clock: { hourOfDay: 12, season: "autumn" } };
}

function walkers(system: ReturnType<typeof createNpcSystem>): InternalWalker[] {
  return system.npcs.filter((npc) => npc.kind === "walker") as InternalWalker[];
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

function expectValidWalker(walker: InternalWalker): void {
  expect(Number.isFinite(walker.x), walker.id).toBe(true);
  expect(Number.isFinite(walker.z), walker.id).toBe(true);
  expect(Number.isFinite(walker.heading), walker.id).toBe(true);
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

describe("bounded ambient walker population volume", () => {
  it("encodes the exact modest schedule correction without changing night density", () => {
    const clock = { hourOfDay: 0, season: "autumn" as const };
    expect(targetWalkers({ ...clock, hourOfDay: 2 })).toBe(2);
    expect(targetWalkers({ ...clock, hourOfDay: 8 })).toBe(15);
    expect(targetWalkers({ ...clock, hourOfDay: 12.5 })).toBe(30);
    expect(targetWalkers({ ...clock, hourOfDay: 18 })).toBe(15);
    expect(targetWalkers({ ...clock, hourOfDay: 22.5 })).toBe(4);
    expect(RUSH_WALKER_BONUS).toBe(20);
    expect(classRush({ ...clock, hourOfDay: 12 })).toBe(true);
    expect(targetWalkers({ ...clock, hourOfDay: 12 }) + RUSH_WALKER_BONUS).toBe(50);
  });

  it("keeps the canonical 180s class-rush census bounded, persistent, and walkable", () => {
    // Radial census is deliberately not a visibility/life acceptance gate: the
    // R6 audit showed that a blind cone can contain no admitted circulation.
    // Frustum-aware acceptance lives in npc-frustum-composition.test.ts.
    const probes = [
      { name: "Rotunda arrival", x: -17.121, z: 64.196, outer: false },
      { name: "Lawn axis", x: -66.114, z: 156.073, outer: false },
      { name: "Commerce Cobb walk", x: 28, z: 345.5, outer: false },
      { name: "New Cabell arrival", x: -196.526, z: 389.141, outer: true },
      { name: "Engineering MAE east", x: -648, z: 337, outer: true },
    ];

    for (const probe of probes) {
      const system = createNpcSystem(world, { rng: createSeededRng(1819) });
      const ctx = npcCtx(probe.x, probe.z);
      system.update(0, ctx);
      expect(walkers(system), `${probe.name} initial census`).toHaveLength(probe.outer ? 10 : 50);

      const initialSurfaceCounts = new Map<string, number>();
      for (const walker of walkers(system)) {
        if (Math.hypot(walker.x - probe.x, walker.z - probe.z) > 45) continue;
        const surface = walker.pathId ?? walker.plazaId;
        if (surface) initialSurfaceCounts.set(surface, (initialSurfaceCounts.get(surface) ?? 0) + 1);
      }
      for (const [surface, count] of initialSurfaceCounts) {
        expect(count, `${probe.name} initial surface ${surface}`).toBeLessThanOrEqual(2);
      }

      let closeReplacementSpawns = 0;
      let maxForeground = 0;
      let previousIds = new Set(walkers(system).map((walker) => walker.id));
      for (let frame = 1; frame <= 180 * 10; frame += 1) {
        system.update(1 / 10, ctx);
        const current = walkers(system);
        for (const walker of current) {
          expect(Number.isFinite(walker.x), walker.id).toBe(true);
          expect(Number.isFinite(walker.z), walker.id).toBe(true);
          expect(Number.isFinite(walker.heading), walker.id).toBe(true);
          if (!previousIds.has(walker.id) && Math.hypot(walker.x - probe.x, walker.z - probe.z) < 30) {
            closeReplacementSpawns += 1;
          }
        }
        previousIds = new Set(current.map((walker) => walker.id));
        if (frame % 10 === 0) {
          for (const walker of current) expectValidWalker(walker);
          const near = current.filter((walker) => Math.hypot(walker.x - probe.x, walker.z - probe.z) <= 45);
          maxForeground = Math.max(maxForeground, near.filter((walker) => Math.hypot(walker.x - probe.x, walker.z - probe.z) <= 15).length);
        }
      }

      expect(closeReplacementSpawns, `${probe.name} close pop-in count`).toBe(0);
      // Three people inside a 15 m radius is still sparse walking-scale
      // seasoning (one per 235 m²); more risks foreground blockage.
      expect(maxForeground, `${probe.name} foreground concentration`).toBeLessThanOrEqual(3);
      expect(walkers(system), `${probe.name} final census`).toHaveLength(probe.outer ? 10 : 50);
    }
  });
});
