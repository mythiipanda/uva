import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createSeededRng } from "../src/game/npc/schedule";
import { createNpcSystem } from "../src/game/npc/system";
import type { NpcContext, NpcState } from "../src/game/npc/types";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;

type InternalWalker = NpcState & { pathId?: string; plazaId?: string; pathDistance?: number };

function npcCtx(x: number, z: number): NpcContext {
  return { playerX: x, playerZ: z, clock: { hourOfDay: 12, season: "autumn" } };
}

function walkers(system: ReturnType<typeof createNpcSystem>): InternalWalker[] {
  return system.npcs.filter((npc) => npc.kind === "walker") as InternalWalker[];
}

function countWithin45(system: ReturnType<typeof createNpcSystem>, x: number, z: number): number {
  return walkers(system).filter((walker) => Math.hypot(walker.x - x, walker.z - z) <= 45).length;
}

function presenceRow(seed: number, x: number, z: number, required: number) {
  const system = createNpcSystem(world, { rng: createSeededRng(seed) });
  const ctx = npcCtx(x, z);
  system.update(0, ctx);
  let presentSeconds = 0;
  let maxBelowStreak = 0;
  let belowStreak = 0;
  let closeReplacementSpawns = 0;
  let previousIds = new Set(walkers(system).map((walker) => walker.id));
  for (let frame = 1; frame <= 180 * 30; frame += 1) {
    system.update(1 / 30, ctx);
    const current = walkers(system);
    for (const walker of current) {
      if (!previousIds.has(walker.id) && Math.hypot(walker.x - x, walker.z - z) < 55) closeReplacementSpawns += 1;
    }
    previousIds = new Set(current.map((walker) => walker.id));
    if (frame % 30 === 0) {
      const present = countWithin45(system, x, z) >= required;
      presentSeconds += present ? 1 : 0;
      belowStreak = present ? 0 : belowStreak + 1;
      maxBelowStreak = Math.max(maxBelowStreak, belowStreak);
    }
  }
  return {
    presenceFraction: presentSeconds / 180,
    maxBelowStreak,
    closeReplacementSpawns,
    total: walkers(system).length,
  };
}

describe("outer walker persistence and recycling", () => {
  it("recycles a walker only after it is beyond the hidden visual range and replenishes outside the close band", () => {
    const system = createNpcSystem(world, { rng: createSeededRng(77) });
    const ctx = npcCtx(-196.526, 389.141);
    system.update(0, ctx);
    expect(walkers(system)).toHaveLength(10);

    // Put an existing authored-path walker at the far end of a real admitted
    // New Cabell corridor. w341343966 distance zero is about 165 m from the
    // probe, beyond the 145 m hidden-recycling threshold; the next ordinary
    // path advance keeps it there rather than relying on direct x/z mutation.
    const sacrificed = walkers(system)[0]!;
    const originalId = sacrificed.id;
    sacrificed.pathId = "w341343966";
    sacrificed.pathDistance = 0;
    const stillVisible = walkers(system)[1]!;
    const stillVisibleId = stillVisible.id;
    stillVisible.pathId = "w341343966";
    stillVisible.pathDistance = 39;
    system.update(1 / 30, ctx);
    expect(walkers(system).some((walker) => walker.id === originalId)).toBe(false);
    // At about 131 m this walker is still inside the silhouette-visible range,
    // so the hidden-range recycler must not remove it merely for being outside
    // the 45 m walking-scale census band.
    expect(walkers(system).some((walker) => walker.id === stillVisibleId)).toBe(true);
    expect(walkers(system)).toHaveLength(9);

    const survivorIds = new Set(walkers(system).map((walker) => walker.id));
    // dt=0 isolates the spawn position itself; otherwise a legal 55 m spawn
    // would take one ordinary walking step before the test could observe it.
    system.update(0, ctx);
    const replenished = walkers(system);
    expect(replenished).toHaveLength(10);
    const replacement = replenished.find((walker) => !survivorIds.has(walker.id));
    expect(replacement).toBeDefined();
    expect(replacement!.pathId, "replacement must belong to an authored path").toBeDefined();
    expect(Math.hypot(replacement!.x - ctx.playerX, replacement!.z - ctx.playerZ)).toBeGreaterThanOrEqual(55);
    expect(Math.hypot(replacement!.x - ctx.playerX, replacement!.z - ctx.playerZ)).toBeLessThanOrEqual(131);
  });

  it("keeps visible walkers continuous while only hidden walkers are recycled", () => {
    const system = createNpcSystem(world, { rng: createSeededRng(7) });
    const ctx = npcCtx(-196.526, 389.141);
    system.update(0, ctx);
    let previous = new Map(walkers(system).map((walker) => [walker.id, { x: walker.x, z: walker.z }] as const));
    for (let frame = 0; frame < 180 * 30; frame += 1) {
      const dt = 1 / 30;
      system.update(dt, ctx);
      const current = walkers(system);
      for (const walker of current) {
        const before = previous.get(walker.id);
        if (!before) continue;
        const step = Math.hypot(walker.x - before.x, walker.z - before.z);
        // Curved lateral frames can make the Euclidean step slightly exceed
        // centerline arc speed, but ordinary walking remains far below 0.12 m
        // per 30 Hz frame. A replacement/teleport discontinuity is meters, not
        // a few centimeters of curve following.
        expect(step, `${walker.id} visible-motion continuity`).toBeLessThanOrEqual(0.12);
        expect(Number.isFinite(walker.x)).toBe(true);
        expect(Number.isFinite(walker.z)).toBe(true);
        expect(Number.isFinite(walker.heading)).toBe(true);
      }
      previous = new Map(current.map((walker) => [walker.id, { x: walker.x, z: walker.z }] as const));
    }
  });


  it("does not re-enable close priority spawning when routine hidden recycling depletes the whole cohort", () => {
    const system = createNpcSystem(world, { rng: createSeededRng(91) });
    const ctx = npcCtx(-196.526, 389.141);
    system.update(0, ctx);
    expect(walkers(system)).toHaveLength(10);
    const initialIds = new Set(walkers(system).map((walker) => walker.id));

    for (const walker of walkers(system)) {
      walker.pathId = "w341343966";
      walker.pathDistance = 0;
    }
    system.update(1 / 30, ctx);
    expect(walkers(system)).toHaveLength(0);

    system.update(0, ctx);
    const replacements = walkers(system);
    expect(replacements).toHaveLength(10);
    for (const replacement of replacements) {
      expect(initialIds.has(replacement.id)).toBe(false);
      const radial = Math.hypot(replacement.x - ctx.playerX, replacement.z - ctx.playerZ);
      expect(radial, `${replacement.id} routine replacement radius`).toBeGreaterThanOrEqual(55);
      expect(radial).toBeLessThanOrEqual(131);
    }
  });

  it("improves deterministic outer continuous presence across seeds without close routine replacement spawns", () => {
    // Adding walkers changes downstream RNG consumption, so one seed can churn
    // even when the corridor is not starving. Use a fixed spread of seeds and
    // judge continuous coverage in aggregate rather than tuning to seed noise.
    const seeds = [1, 3, 5, 7, 9];
    const newCabellRows = seeds.map((seed) => presenceRow(seed, -196.526, 389.141, 1));
    const newCabellMean = newCabellRows.reduce((sum, row) => sum + row.presenceFraction, 0) / newCabellRows.length;
    expect(newCabellMean).toBeGreaterThanOrEqual(0.94);
    expect(Math.min(...newCabellRows.map((row) => row.presenceFraction))).toBeGreaterThanOrEqual(0.7);
    expect(newCabellRows.reduce((sum, row) => sum + row.closeReplacementSpawns, 0)).toBe(0);
    for (const row of newCabellRows) expect(row.total).toBe(10);

    const engineeringRows = seeds.map((seed) => presenceRow(seed, -648, 337, 1));
    const engineeringMean = engineeringRows.reduce((sum, row) => sum + row.presenceFraction, 0) / engineeringRows.length;
    expect(engineeringMean).toBeGreaterThanOrEqual(0.85);
    expect(Math.min(...engineeringRows.map((row) => row.presenceFraction))).toBeGreaterThanOrEqual(0.65);
    expect(engineeringRows.reduce((sum, row) => sum + row.closeReplacementSpawns, 0)).toBe(0);
    for (const row of engineeringRows) expect(row.total).toBe(10);
  });
});
