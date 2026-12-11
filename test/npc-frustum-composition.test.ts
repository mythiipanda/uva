import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createSeededRng } from "../src/game/npc/schedule";
import { createNpcSystem } from "../src/game/npc/system";
import type { NpcContext, NpcState } from "../src/game/npc/types";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const PRODUCTION_SEED = 1819;
const ROBUSTNESS_SEEDS = [1, 3, 5, 7, 9] as const;
const SIMULATION_HZ = 10;
const SIMULATION_SECONDS = 180;
const HALF_ANGLE_DEG = 35;

type InternalWalker = NpcState & { pathId?: string; plazaId?: string };

interface ProofView {
  id: keyof typeof MACHINE_GATES;
  x: number;
  z: number;
  yaw: number;
}

const MACHINE_GATES = {
  "rotunda-east-colonnade-life": { productionMean: 1.5, productionAnyPct: 95, robustMean: 1.0, robustAnyPct: 95 },
  "lawn-crossing-corridor": { productionMean: 2.0, productionAnyPct: 95, robustMean: 2.0, robustAnyPct: 95 },
  "commerce-cobb-actual-walk": { productionMean: 2.5, productionAnyPct: 95, robustMean: 1.2, robustAnyPct: 90 },
  "new-cabell-west-circulation": { productionMean: 0.8, productionAnyPct: 75, robustMean: 0.8, robustAnyPct: 70, robustWorstEmptySeconds: 10 },
  "engineering-mae-corridor": { productionMean: 0.8, productionAnyPct: 70, productionWorstEmptySeconds: 35, robustMean: 0.8, robustAnyPct: 50, robustWorstEmptySeconds: 35 },
} as const;

const VIEWS: ProofView[] = [
  { id: "rotunda-east-colonnade-life", x: -17.121, z: 64.196, yaw: -1.308997 },
  { id: "lawn-crossing-corridor", x: -66.114, z: 156.073, yaw: -2.356194 },
  { id: "commerce-cobb-actual-walk", x: 25, z: 317, yaw: -1.123479 },
  { id: "new-cabell-west-circulation", x: -204, z: 345, yaw: 0.587393 },
  { id: "engineering-mae-corridor", x: -648, z: 337, yaw: -1.047198 },
];

function npcCtx(view: ProofView): NpcContext {
  return { playerX: view.x, playerZ: view.z, clock: { hourOfDay: 12, season: "autumn" } };
}

function walkers(system: ReturnType<typeof createNpcSystem>): InternalWalker[] {
  return system.npcs.filter((npc) => npc.kind === "walker") as InternalWalker[];
}

function signedAngleDeg(view: ProofView, x: number, z: number): number {
  // This is the corrected world-bearing convention. In this world yaw=0 faces
  // negative Z, so forward is not the screen-space/math-library default.
  const forwardX = -Math.sin(view.yaw);
  const forwardZ = -Math.cos(view.yaw);
  const vectorX = x - view.x;
  const vectorZ = z - view.z;
  return Math.atan2(
    forwardX * vectorZ - forwardZ * vectorX,
    forwardX * vectorX + forwardZ * vectorZ,
  ) * 180 / Math.PI;
}

function measureComposition(view: ProofView, seed: number) {
  const system = createNpcSystem(world, { rng: createSeededRng(seed) });
  const ctx = npcCtx(view);
  system.update(0, ctx);
  const totalFrames = SIMULATION_SECONDS * SIMULATION_HZ;
  let countSum = 0;
  let occupiedSamples = 0;
  let emptySeconds = 0;
  let maxEmptySeconds = 0;
  let maxCount = 0;
  let maxForeground = 0;
  let closePopIns = 0;
  let finiteViolations = 0;
  let previousIds = new Set(walkers(system).map((walker) => walker.id));
  const bandCounts = { near: 0, mid: 0, far: 0 };
  const owners = new Set<string>();

  for (let frame = 0; frame < totalFrames; frame += 1) {
    if (frame > 0) system.update(1 / SIMULATION_HZ, ctx);
    const current = walkers(system);
    for (const walker of current) {
      if (!Number.isFinite(walker.x) || !Number.isFinite(walker.z) || !Number.isFinite(walker.heading)) finiteViolations += 1;
      if (
        !previousIds.has(walker.id)
        && Math.hypot(walker.x - view.x, walker.z - view.z) < 30
        && Math.abs(signedAngleDeg(view, walker.x, walker.z)) <= HALF_ANGLE_DEG
      ) closePopIns += 1;
    }
    previousIds = new Set(current.map((walker) => walker.id));

    let primaryCount = 0;
    let foregroundCount = 0;
    for (const walker of current) {
      const distance = Math.hypot(walker.x - view.x, walker.z - view.z);
      const angle = signedAngleDeg(view, walker.x, walker.z);
      if (Math.abs(angle) > HALF_ANGLE_DEG) continue;
      if (distance <= 15) foregroundCount += 1;
      if (distance >= 8 && distance < 15) bandCounts.near += 1;
      if (distance >= 15 && distance < 45) bandCounts.mid += 1;
      if (distance >= 45 && distance <= 135) bandCounts.far += 1;
      if (distance >= 8 && distance <= 45) {
        primaryCount += 1;
        owners.add(walker.pathId ? `path:${walker.pathId}` : walker.plazaId ? `plaza:${walker.plazaId}` : "unowned");
      }
    }
    countSum += primaryCount;
    maxCount = Math.max(maxCount, primaryCount);
    maxForeground = Math.max(maxForeground, foregroundCount);
    if (primaryCount > 0) {
      occupiedSamples += 1;
      emptySeconds = 0;
    } else {
      emptySeconds += 1 / SIMULATION_HZ;
      maxEmptySeconds = Math.max(maxEmptySeconds, emptySeconds);
    }
  }

  return {
    meanCount: countSum / totalFrames,
    timeWithAnyPct: (100 * occupiedSamples) / totalFrames,
    maxEmptySeconds,
    maxCount,
    maxForeground,
    closePopIns,
    finiteViolations,
    bandCounts,
    owners,
  };
}

describe("NPC ambient-life frustum proof composition", () => {
  it("uses the corrected world-bearing formula", () => {
    const view = { id: "rotunda-east-colonnade-life", x: 10, z: 20, yaw: 0 } as const;
    expect(signedAngleDeg(view, 10, 15)).toBeCloseTo(0, 8);
    expect(signedAngleDeg(view, 15, 20)).toBeCloseTo(90, 8);
    expect(signedAngleDeg(view, 5, 20)).toBeCloseTo(-90, 8);
    expect(signedAngleDeg(view, 10, 25)).toBeCloseTo(180, 8);
  });

  it("meets the binding multi-seed corrected-corridor machine gates", () => {
    for (const view of VIEWS) {
      const gate = MACHINE_GATES[view.id];
      const production = measureComposition(view, PRODUCTION_SEED);
      expect(production.meanCount, `${view.id} production mean`).toBeGreaterThanOrEqual(gate.productionMean);
      expect(production.timeWithAnyPct, `${view.id} production time-with-any`).toBeGreaterThanOrEqual(gate.productionAnyPct);
      if ("productionWorstEmptySeconds" in gate) {
        expect(production.maxEmptySeconds, `${view.id} production empty streak`).toBeLessThanOrEqual(gate.productionWorstEmptySeconds);
      }

      const robust = ROBUSTNESS_SEEDS.map((seed) => measureComposition(view, seed));
      expect(Math.min(...robust.map((row) => row.meanCount)), `${view.id} robust seed-min mean`).toBeGreaterThanOrEqual(gate.robustMean);
      expect(Math.min(...robust.map((row) => row.timeWithAnyPct)), `${view.id} robust seed-min time-with-any`).toBeGreaterThanOrEqual(gate.robustAnyPct);
      if ("robustWorstEmptySeconds" in gate) {
        expect(Math.max(...robust.map((row) => row.maxEmptySeconds)), `${view.id} robust worst empty streak`).toBeLessThanOrEqual(gate.robustWorstEmptySeconds);
      }

      for (const row of [production, ...robust]) {
        expect(row.maxForeground, `${view.id} foreground concentration`).toBeLessThanOrEqual(3);
        expect(row.closePopIns, `${view.id} replacement pop-ins inside 30m`).toBe(0);
        expect(row.finiteViolations, `${view.id} finite walker state`).toBe(0);
        expect(row.owners.size, `${view.id} path/plaza owner evidence`).toBeGreaterThan(0);
      }
    }
  }, 120_000);
});
