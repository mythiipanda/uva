import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createPedestrianNetwork } from "../src/game/npc/pedestrian-network";
import { createSeededRng } from "../src/game/npc/schedule";
import { createNpcSystem } from "../src/game/npc/system";
import type { NpcContext } from "../src/game/npc/types";
import { closestPointOnSegment, pointInPolygon } from "../src/game/world/geo";
import type { WorldLine, WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const lineById = new Map(world.lines.map((line) => [line.id, line] as const));

const OUTER_OR_CONNECTOR_PATH_IDS = new Set([
  "w611883428",
  "w953162577",
  "w929314304",
  "w929314302",
  "w929314300",
  "w929314306",
  "w935852719",
  "w935852720",
  "w889297490",
  "w933918203",
  "w930404486",
  "w1258392374",
  "w1333094121",
  "w1333094122",
  "w335685408",
  "w737079367",
  "w737079368",
  "w449779134",
  "w737411424",
  "w737411425",
  "w925524210",
  "w1215184610",
  "w925524211",
  "w925524213",
  "w925524214",
]);

const PROBES = [
  { name: "Lile-Maupin", x: -1117, z: 70 },
  { name: "Gooch/Dillard stop", x: -1148, z: 708 },
  { name: "AFC/Scott edge", x: -890, z: 305 },
  { name: "JPJ diagonal", x: -300, z: -1100 },
] as const;

function npcCtx(x: number, z: number, hour = 12.5): NpcContext {
  return { playerX: x, playerZ: z, clock: { hourOfDay: hour, season: "autumn" } };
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
  return world.buildings.some((building) => pointInPolygon(x, z, building.footprint));
}

describe("outer-corridor pedestrian presence", () => {
  it("deterministically returns valid path spawns at all four outer acceptance probes", () => {
    const network = createPedestrianNetwork(world);

    for (const probe of PROBES) {
      for (const seed of [7, 42, 1819]) {
        const first = network.spawnNear(probe.x, probe.z, 130, createSeededRng(seed));
        const second = network.spawnNear(probe.x, probe.z, 130, createSeededRng(seed));
        expect(first, `${probe.name} seed ${seed}`).toEqual(second);
        expect(first?.surface, `${probe.name} seed ${seed}`).toBe("path");
        if (first?.surface !== "path") continue;

        expect(OUTER_OR_CONNECTOR_PATH_IDS.has(first.pathId), `${probe.name} unexpected ${first.pathId}`).toBe(true);
        const line = lineById.get(first.pathId);
        expect(line, first.pathId).toBeDefined();
        expect(line?.kind).toBe("path");
        expect(distanceToLine(line!, first.x, first.z)).toBeLessThanOrEqual((line!.width ?? 2) / 2 + 1e-6);
        expect(insideAnyBuilding(first.x, first.z), `${probe.name} ${first.pathId}`).toBe(false);
        expect(Math.hypot(first.x - probe.x, first.z - probe.z)).toBeLessThanOrEqual(131);
      }
    }
  });

  it("spawns sparse path-bound walkers on outer corridors without raising the core Rotunda count", () => {
    for (const probe of PROBES) {
      const system = createNpcSystem(world, { rng: createSeededRng(42) });
      system.update(1 / 60, npcCtx(probe.x, probe.z));
      const walkers = system.npcs.filter((npc) => npc.kind === "walker");
      expect(walkers, probe.name).toHaveLength(6);

      for (let frame = 0; frame < 150; frame += 1) system.update(1 / 30, npcCtx(probe.x, probe.z));
      for (const walker of system.npcs.filter((npc) => npc.kind === "walker")) {
        const lines = [...OUTER_OR_CONNECTOR_PATH_IDS].map((id) => lineById.get(id)).filter((line): line is WorldLine => line !== undefined);
        const clearance = Math.min(...lines.map((line) => distanceToLine(line, walker.x, walker.z) - (line.width ?? 2) / 2));
        expect(clearance, `${probe.name} walker ${walker.id}`).toBeLessThanOrEqual(0.03);
        expect(insideAnyBuilding(walker.x, walker.z)).toBe(false);
      }
    }

    const core = createNpcSystem(world, { rng: createSeededRng(42) });
    core.update(1 / 60, npcCtx(0, 0));
    expect(core.npcs.filter((npc) => npc.kind === "walker")).toHaveLength(30);
  });

  it("keeps class-rush outer presence sparse while preserving the existing speed schedule", () => {
    const system = createNpcSystem(world, { rng: createSeededRng(42) });
    system.update(1 / 60, npcCtx(-300, -1100, 12));
    const walkers = system.npcs.filter((npc) => npc.kind === "walker");
    expect(walkers.length).toBeGreaterThan(0);
    expect(walkers.length).toBeLessThanOrEqual(10);
    for (const walker of walkers) {
      expect(walker.speed).toBeGreaterThanOrEqual(1.3);
      expect(walker.speed).toBeLessThanOrEqual(2.1);
    }
  });
});
