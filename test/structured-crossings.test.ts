import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { InputFrame } from "../src/game/core/systems";
import { createInputFrame } from "../src/game/input/types";
import { createPlayerController } from "../src/game/player/PlayerController";
import { createWorldMaterials } from "../src/game/render/materials";
import { createSink } from "../src/game/render/merge";
import { ChunkBuilder } from "../src/game/world/chunks";
import { createCollisionSystem } from "../src/game/world/collision";
import {
  collectStructuredCrossings,
  measureStructuredCrossing,
  pushStructuredCrossing,
  STRUCTURED_CROSSING_SURFACE_LIFT,
} from "../src/game/world/structured-crossings";
import { buildTerrain } from "../src/game/world/terrain";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import type { WorldLine, WorldSnapshot } from "../src/types/world";

function frame(overrides: Partial<InputFrame> = {}): InputFrame {
  return { ...createInputFrame(), ...overrides };
}

function profileHeight(x: number, sign: 1 | -1): number {
  if (x < 4 || x >= 16) return 0;
  if (x < 10) return sign * (x - 4) * 0.5;
  return sign * (3 - (x - 10) * 0.5);
}

function crossingWorld(line: WorldLine, sign: 1 | -1): WorldSnapshot {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: -10, minZ: -10, maxX: 21, maxZ: 10 };
  const heights: number[] = [];
  for (let row = 0; row < 20; row += 1) {
    for (let col = 0; col < 31; col += 1) heights.push(profileHeight(col - 10, sign));
  }
  world.terrain = { cellSize: 1, originX: -10, originZ: -10, cols: 31, rows: 20, heights };
  world.lines.push(line);
  return world;
}

function bridgeLine(overrides: Partial<WorldLine> = {}): WorldLine {
  return {
    id: "bridge",
    points: [[0, 0], [20, 0]],
    kind: "path",
    width: 2,
    circulation: { feature: "footway", structure: "bridge", layer: 1, surface: "concrete", explicitWidth: true },
    ...overrides,
  };
}

describe("structured circulation crossings", () => {
  it("measures a straight bridge deck from endpoint terrain without following the valley", () => {
    const world = crossingWorld(bridgeLine(), -1);
    const terrain = createTerrainSampler(world.terrain);
    const measured = measureStructuredCrossing(world.lines[0]!, terrain);
    if (!measured || "reason" in measured) throw new Error("expected a supported bridge crossing");

    expect(measured.kind).toBe("bridge-deck");
    expect(measured.length).toBeCloseTo(20, 6);
    expect(measured.startY).toBeCloseTo(terrain.sampleHeight(0, 0) + STRUCTURED_CROSSING_SURFACE_LIFT, 6);
    expect(measured.endY).toBeCloseTo(terrain.sampleHeight(20, 0) + STRUCTURED_CROSSING_SURFACE_LIFT, 6);
    expect(measured.maxTerrainDelta).toBeGreaterThan(2.4);
    expect(measured.pieces).toHaveLength(1);
    expect(measured.surface).toBe("concrete");
  });

  it("keeps bridge collision layered above the valley without walling off the underside", () => {
    const world = crossingWorld(bridgeLine(), -1);
    const terrain = createTerrainSampler(world.terrain);
    const collision = createCollisionSystem(world);
    const valleyY = terrain.sampleHeight(10, 0);

    expect(valleyY).toBeCloseTo(-3, 5);
    expect(collision.raycastDown(10, 0, 5)).toBeCloseTo(STRUCTURED_CROSSING_SURFACE_LIFT, 5);
    expect(collision.raycastDown(10, 0, valleyY + 0.55)).toBeCloseTo(valleyY, 5);
    expect(collision.resolveCircle(10, 0, 0.36, valleyY)).toEqual([]);

    const controller = createPlayerController({ spawn: { x: -0.7, z: 0, y: 0, yaw: -Math.PI / 2 } });
    for (let elapsed = 0; elapsed < 5.5 && controller.transform.x < 19.5; elapsed += 1 / 60) {
      controller.update(1 / 60, frame({ moveZ: 1 }), collision);
    }
    expect(controller.transform.x).toBeGreaterThan(19.5);
    expect(controller.transform.y).toBeCloseTo(STRUCTURED_CROSSING_SURFACE_LIFT, 3);
    expect(controller.mode).toBe("grounded");
    collision.dispose();
  });

  it("keeps an underpass floor below overhead terrain while high probes still see the terrain surface", () => {
    const line: WorldLine = {
      id: "underpass",
      points: [[0, 0], [20, 0]],
      kind: "path",
      width: 2,
      circulation: { feature: "footway", structure: "tunnel", layer: -1, surface: "concrete" },
    };
    const world = crossingWorld(line, 1);
    const terrain = createTerrainSampler(world.terrain);
    const collision = createCollisionSystem(world);

    expect(terrain.sampleHeight(10, 0)).toBeCloseTo(3, 5);
    expect(collision.raycastDown(10, 0, 6)).toBeCloseTo(3, 5);
    expect(collision.raycastDown(10, 0, 0.6)).toBeCloseTo(STRUCTURED_CROSSING_SURFACE_LIFT, 5);
    expect(collision.resolveCircle(10, 0, 0.36, 0)).toEqual([]);
    collision.dispose();
  });

  it("rejects sharp, long, steep, and layer-inconsistent crossings instead of inventing structure", () => {
    const cases: Array<[WorldLine, 1 | -1, string]> = [
      [bridgeLine({ id: "sharp", points: [[0, 0], [10, 0], [10, 4]] }), -1, "sharp-turn"],
      [bridgeLine({ id: "long", points: [[0, 0], [70, 0]] }), -1, "too-long"],
      [bridgeLine({ id: "steep", points: [[0, 0], [6, 0]] }), 1, "steep-endpoint-grade"],
      [bridgeLine({ id: "wrong-layer", circulation: { feature: "footway", structure: "bridge", layer: 0 } }), -1, "unsupported-layer"],
    ];
    for (const [line, sign, reason] of cases) {
      const world = crossingWorld(line, sign);
      const measured = measureStructuredCrossing(line, createTerrainSampler(world.terrain));
      expect(measured && "reason" in measured ? measured.reason : undefined).toBe(reason);
    }
  });

  it("emits restrained absolute bridge geometry and no duplicate flat ribbon", () => {
    const world = crossingWorld(bridgeLine(), -1);
    const terrain = createTerrainSampler(world.terrain);
    const chunks = new ChunkBuilder(128);
    const materials = createWorldMaterials();
    buildTerrain(world, chunks, materials, terrain);
    const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });

    expect(built.triangles).toBe(12);
    built.group.traverse((object) => {
      if ("geometry" in object) (object as { geometry: { dispose(): void } }).geometry.dispose();
    });
    materials.dispose();
  });

  it("suppresses open water inside a supported culvert and emits only dark portal mouths", () => {
    const line: WorldLine = {
      id: "culvert",
      points: [[0, 0], [20, 0]],
      kind: "water",
      width: 1.5,
      circulation: { feature: "water", structure: "culvert", layer: -1 },
    };
    const world = crossingWorld(line, 1);
    const terrain = createTerrainSampler(world.terrain);
    const collection = collectStructuredCrossings(world, terrain);
    expect(collection.byLineId.get("culvert")?.kind).toBe("culvert");

    const sink = createSink();
    pushStructuredCrossing(collection.byLineId.get("culvert")!, () => sink);
    expect(sink.triangleCount).toBe(4);

    const chunks = new ChunkBuilder(128);
    const materials = createWorldMaterials();
    buildTerrain(world, chunks, materials, terrain);
    const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });
    expect(built.triangles).toBe(4);
    built.group.traverse((object) => {
      if ("geometry" in object) (object as { geometry: { dispose(): void } }).geometry.dispose();
    });
    materials.dispose();
  });
});

describe("real UVA structured circulation inventory", () => {
  it("supports only short straight measured crossings and explicitly rejects the rest", () => {
    const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
    const collection = collectStructuredCrossings(world, createTerrainSampler(world.terrain));
    const supported = new Map<string, number>();
    for (const crossing of collection.crossings) supported.set(crossing.kind, (supported.get(crossing.kind) ?? 0) + 1);
    const rejections = new Map<string, number>();
    for (const rejection of collection.rejections) {
      const key = `${rejection.structure}:${rejection.reason}`;
      rejections.set(key, (rejections.get(key) ?? 0) + 1);
    }

    expect(world.lines.filter((line) => line.circulation?.structure !== undefined)).toHaveLength(92);
    expect(supported.get("bridge-deck")).toBe(36);
    expect(supported.get("underpass")).toBe(1);
    expect(supported.get("culvert")).toBe(18);
    expect(collection.crossings).toHaveLength(55);
    expect(collection.rejections).toHaveLength(37);
    expect(rejections.get("bridge:authored-beta-bridge")).toBe(3);
    expect(rejections.get("building-passage:unsupported-structure")).toBe(5);
    expect(rejections.get("boardwalk:unsupported-structure")).toBe(2);
    expect(rejections.get("culvert:too-long")).toBe(10);
    expect(world.lines.filter((line) => (line.circulation?.layer ?? 0) !== 0)).toHaveLength(132);
    expect(world.lines.filter((line) => (line.circulation?.layer ?? 0) !== 0 && line.circulation?.structure === undefined)).toHaveLength(52);

    for (const betaOwned of ["w204088804", "w1221880019", "w1221880021"]) {
      expect(collection.byLineId.has(betaOwned), betaOwned).toBe(false);
      expect(collection.rejections.some((rejection) => rejection.lineId === betaOwned && rejection.reason === "authored-beta-bridge")).toBe(true);
    }
  });
});
