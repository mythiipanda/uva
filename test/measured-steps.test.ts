import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { InputFrame } from "../src/game/core/systems";
import { createInputFrame } from "../src/game/input/types";
import { createPlayerController } from "../src/game/player/PlayerController";
import { createSink } from "../src/game/render/merge";
import { createWorldMaterials } from "../src/game/render/materials";
import { ChunkBuilder } from "../src/game/world/chunks";
import { createCollisionSystem } from "../src/game/world/collision";
import { collectMeasuredStairRuns, gradeTerrainForMeasuredStairs, measureStairLine, pushMeasuredStairRun, type MeasuredStairRun } from "../src/game/world/steps";
import { buildTerrain } from "../src/game/world/terrain";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import type { WorldLine, WorldSnapshot } from "../src/types/world";

function frame(overrides: Partial<InputFrame> = {}): InputFrame {
  return { ...createInputFrame(), ...overrides };
}

function slopedWorld(line?: WorldLine): WorldSnapshot {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: -10, minZ: -10, maxX: 21, maxZ: 10 };
  const heights: number[] = [];
  for (let row = 0; row < 20; row += 1) {
    for (let col = 0; col < 31; col += 1) heights.push((col - 10) * 0.2);
  }
  world.terrain = { cellSize: 1, originX: -10, originZ: -10, cols: 31, rows: 20, heights };
  world.lines.push(line ?? {
    id: "stair",
    points: [[0, 0], [10, 0]],
    kind: "path",
    width: 2,
    circulation: { feature: "steps", surface: "concrete", stairs: { incline: "up", stepCount: 10, handrail: true, ramp: "no" } },
  });
  return world;
}

function measured(world: WorldSnapshot): MeasuredStairRun {
  const result = measureStairLine(world.lines[0]!, createTerrainSampler(world.terrain));
  if (!result || "reason" in result) throw new Error("expected a measured stair run");
  return result;
}

describe("measured OSM stair geometry", () => {
  it("uses measured endpoints and exact OSM step count on an ascending straight run", () => {
    const world = slopedWorld();
    const terrain = createTerrainSampler(world.terrain);
    const run = measured(world);

    expect(run.stepCount).toBe(10);
    expect(run.stepCountAdjusted).toBe(false);
    expect(run.forwardAscends).toBe(true);
    expect(run.lowEnd).toBe("start");
    expect(run.inclineAgreement).toBe("agrees");
    expect(run.inclineConfidence).toBe("explicit-agrees-with-terrain");
    expect(run.riserHeight).toBeCloseTo(0.2, 6);
    expect(run.treadDepth).toBeCloseTo(1, 6);
    expect(run.treads).toHaveLength(10);
    expect(run.treads[0]!.lowerY).toBeCloseTo(terrain.sampleHeight(0, 0), 6);
    expect(run.treads[0]!.topY).toBeCloseTo(0.2, 6);
    expect(run.treads[9]!.topY).toBeCloseTo(terrain.sampleHeight(10, 0), 6);
    expect(run.treads[0]!.downhillX).toBeLessThan(0);
  });

  it("measures continuous side-construction profiles along the full stair length", () => {
    const world = slopedWorld();
    const run = measured(world);
    for (const profile of [run.sideProfiles.negative, run.sideProfiles.positive]) {
      expect(profile.length).toBeGreaterThanOrEqual(6);
      expect(profile[0]!.station).toBeCloseTo(0, 6);
      expect(profile[profile.length - 1]!.station).toBeCloseTo(run.length, 6);
      for (let index = 1; index < profile.length; index += 1) {
        expect(profile[index]!.station - profile[index - 1]!.station).toBeLessThanOrEqual(2 + 1e-6);
        expect(Number.isFinite(profile[index]!.terrainY)).toBe(true);
      }
    }
  });

  it("reverses tread ordering correctly when the OSM way descends forward", () => {
    const world = slopedWorld({
      id: "descending-stair",
      points: [[10, 0], [0, 0]],
      kind: "path",
      width: 2,
      circulation: { feature: "steps", stairs: { incline: "down", stepCount: 10 } },
    });
    const run = measured(world);

    expect(run.forwardAscends).toBe(false);
    expect(run.lowEnd).toBe("end");
    expect(run.inclineAgreement).toBe("agrees");
    expect(run.treads[0]!.stationStart).toBeCloseTo(9, 6);
    expect(run.treads[0]!.topY).toBeCloseTo(0.2, 6);
    expect(run.treads[9]!.stationEnd).toBeCloseTo(1, 6);
    expect(run.treads[9]!.topY).toBeCloseTo(2, 6);
    expect(run.treads[0]!.downhillX).toBeLessThan(0);
  });

  it("measures gently curved multi-point stairs without flattening their OSM centerline", () => {
    const world = slopedWorld({
      id: "curved-stair",
      points: [[0, 0], [5, 0], [10, 2]],
      kind: "path",
      width: 2,
      circulation: { feature: "steps", stairs: { stepCount: 12 } },
    });
    const run = measured(world);
    expect(run.centerline).toEqual([[0, 0], [5, 0], [10, 2]]);
    expect(run.length).toBeGreaterThan(10.2);
    expect(run.stepCount).toBe(12);
    expect(run.inclineConfidence).toBe("terrain-strong");
    expect(run.treads).toHaveLength(12);
    for (const tread of run.treads) {
      expect(tread.points.flat().every(Number.isFinite)).toBe(true);
      expect(tread.topY).toBeGreaterThanOrEqual(tread.lowerY);
    }
    expect(run.treads[11]!.topY).toBeCloseTo(run.endY, 6);
  });

  it("rejects sharp switchbacks and out-of-scope short or long stairs rather than inventing geometry", () => {
    const cases: Array<[string, [number, number][], string]> = [
      ["sharp", [[0, 0], [4, 0], [4, 4]], "sharp-turn"],
      ["short", [[0, 0], [0.4, 0]], "too-short"],
      ["long", [[0, 0], [70, 0]], "too-long"],
    ];
    for (const [id, points, reason] of cases) {
      const world = slopedWorld({
        id,
        points,
        kind: "path",
        width: 2,
        circulation: { feature: "steps" },
      });
      const result = measureStairLine(world.lines[0]!, createTerrainSampler(world.terrain));
      expect(result && "reason" in result ? result.reason : undefined).toBe(reason);
    }
  });

  it("keeps collision walkable through the throat instead of making risers horizontal walls", () => {
    const world = slopedWorld();
    const collision = createCollisionSystem(world);
    expect(collision.raycastDown(0.5, 0, 8)).toBeCloseTo(0.2, 6);
    expect(collision.raycastDown(5.5, 0, 8)).toBeCloseTo(1.2, 6);
    expect(collision.raycastDown(9.5, 0, 8)).toBeCloseTo(2, 6);
    expect(collision.resolveCircle(0.5, 0, 0.36, 0)).toEqual([]);
    expect(collision.resolveCircle(5.5, 0, 0.36, 1)).toEqual([]);

    const controller = createPlayerController({ spawn: { x: -0.7, z: 0, y: -0.14, yaw: -Math.PI / 2 } });
    for (let elapsed = 0; elapsed < 4 && controller.transform.x < 9.5; elapsed += 1 / 60) {
      controller.update(1 / 60, frame({ moveZ: 1 }), collision);
    }
    expect(controller.transform.x).toBeGreaterThan(9.5);
    expect(controller.transform.y).toBeCloseTo(2, 3);
    expect(controller.mode).toBe("grounded");

    const descendingWorld = slopedWorld({
      id: "descending-walk",
      points: [[10, 0], [0, 0]],
      kind: "path",
      width: 2,
      circulation: { feature: "steps", stairs: { incline: "down", stepCount: 10 } },
    });
    const descendingCollision = createCollisionSystem(descendingWorld);
    const descending = createPlayerController({ spawn: { x: 10.7, z: 0, y: 2.14, yaw: Math.PI / 2 } });
    for (let elapsed = 0; elapsed < 4 && descending.transform.x > 0.5; elapsed += 1 / 60) {
      descending.update(1 / 60, frame({ moveZ: 1 }), descendingCollision);
    }
    expect(descending.transform.x).toBeLessThan(0.5);
    expect(descending.transform.y).toBeCloseTo(0.2, 3);
    expect(descending.mode).toBe("grounded");

    collision.dispose();
    descendingCollision.dispose();
  });

  it("leaves a smooth collision surface beside integrated-ramp stairs", () => {
    const world = slopedWorld({
      id: "ramp-stair",
      points: [[0, 0], [10, 0]],
      kind: "path",
      width: 2.5,
      circulation: { feature: "steps", stairs: { incline: "up", stepCount: 10, ramp: "yes" } },
    });
    const run = measured(world);
    expect(run.rampWidth).toBeGreaterThan(0.5);
    expect(run.treadWidth).toBeCloseTo(2.5 - run.rampWidth, 6);
    expect(run.rampPieces.length).toBeGreaterThan(3);

    const collision = createCollisionSystem(world);
    const rampY = collision.raycastDown(5.2, -1.0, 8);
    const treadY = collision.raycastDown(5.2, 0, 8);
    expect(rampY).toBeCloseTo(1.04, 3);
    expect(treadY).toBeCloseTo(1.2, 3);
    expect(collision.resolveCircle(5.2, -1.0, 0.36, 0.9)).toEqual([]);
    collision.dispose();
  });

  it("closes the exposed seam between integrated ramp chord and stepped treads within a bounded cost", () => {
    const world = slopedWorld({
      id: "ramp-stair-seam",
      points: [[0, 0], [10, 0]],
      kind: "path",
      width: 2.5,
      circulation: { feature: "steps", stairs: { incline: "up", stepCount: 10, ramp: "yes" } },
    });
    const run = measured(world);
    const sink = createSink();
    pushMeasuredStairRun(run, () => sink);

    let seamTriangles = 0;
    let outwardFacingSeamTriangles = 0;
    for (let index = 0; index < sink.positions.length; index += 9) {
      const xs = [sink.positions[index]!, sink.positions[index + 3]!, sink.positions[index + 6]!];
      const ys = [sink.positions[index + 1]!, sink.positions[index + 4]!, sink.positions[index + 7]!];
      const zs = [sink.positions[index + 2]!, sink.positions[index + 5]!, sink.positions[index + 8]!];
      const xSpan = Math.max(...xs) - Math.min(...xs);
      const ySpan = Math.max(...ys) - Math.min(...ys);
      const zSpan = Math.max(...zs) - Math.min(...zs);
      const seamZ = -(run.width / 2 - run.rampWidth);
      if (xSpan > 0.2 && ySpan > 0.05 && zSpan < 0.02 && zs.every((z) => Math.abs(z - seamZ) < 0.002)) {
        seamTriangles += 1;
        // For this eastward test line the assumed integrated ramp occupies the
        // negative-Z side; seam faces must present outward rather than being
        // back-face-culled when viewed from the ramp.
        if ((sink.normals[index + 2] ?? 0) < -0.9) outwardFacingSeamTriangles += 1;
      }
    }
    expect(seamTriangles).toBeGreaterThanOrEqual(run.stepCount);
    expect(outwardFacingSeamTriangles).toBe(seamTriangles);
    expect(sink.triangleCount).toBeLessThan(120);
    console.info(`stair-ramp-seam-cost ${JSON.stringify({ stepCount: run.stepCount, triangles: sink.triangleCount })}`);
  });

  it("adds only restrained sub-centimetre nosing relief at the measured tread edges", () => {
    const world = slopedWorld();
    const run = measured(world);
    const sink = createSink();
    pushMeasuredStairRun(run, () => sink);
    const nosingLikeYs: number[] = [];
    for (let index = 1; index < sink.positions.length; index += 3) {
      const y = sink.positions[index]!;
      const treadY = Math.round(y / run.riserHeight) * run.riserHeight;
      const lift = y - treadY;
      if (Math.abs(lift - 0.0016) < 0.0002 || Math.abs(lift - 0.0052) < 0.0002) nosingLikeYs.push(y);
    }
    expect(nosingLikeYs.length).toBeGreaterThanOrEqual(run.stepCount);
    for (const y of nosingLikeYs) {
      const treadY = Math.round(y / run.riserHeight) * run.riserHeight;
      expect(y - treadY).toBeLessThanOrEqual(0.0053);
    }
    expect(sink.triangleCount).toBe(68);
  });

  it("emits only stepped chunk geometry for a stair line, without the duplicate flat ribbon", () => {
    const world = slopedWorld();
    const terrain = createTerrainSampler(world.terrain);
    const chunks = new ChunkBuilder(128);
    const materials = createWorldMaterials();
    buildTerrain(world, chunks, materials, terrain);
    const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });

    // Ten treads cost six triangles each (top, nosing edge, plus riser). On this straight uniform slope,
    // adaptive continuous side skirts simplify to one segment per side, costing eight triangles total.
    // A surviving flat ribbon would add at least twenty more.
    expect(built.triangles).toBe(68);
    built.group.traverse((object) => {
      if ("geometry" in object) (object as { geometry: { dispose(): void } }).geometry.dispose();
    });
    materials.dispose();
  });
});

describe("real UVA measured stair ways", () => {
  function loadWorld(): WorldSnapshot {
    return JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
  }

  it("matches count, direction, and endpoint terrain on multiple Grounds stairways", () => {
    const world = loadWorld();
    const terrain = createTerrainSampler(world.terrain);
    const collection = collectMeasuredStairRuns(world, terrain);
    const expectations = [
      { id: "w273582962", count: 18, incline: "up" },
      { id: "w267801625", count: 27, incline: "down" },
      { id: "w335414805", count: 61, incline: "up" },
    ] as const;

    for (const expectation of expectations) {
      const line = world.lines.find((candidate) => candidate.id === expectation.id);
      expect(line, expectation.id).toBeDefined();
      const run = collection.byLineId.get(expectation.id);
      expect(run, expectation.id).toBeDefined();
      expect(run!.stepCount).toBe(expectation.count);
      expect(run!.semanticStepCount).toBe(expectation.count);
      expect(run!.semanticIncline).toBe(expectation.incline);
      expect(run!.inclineAgreement).toBe("agrees");
      expect(run!.riserHeight).toBeGreaterThan(0.1);
      expect(run!.riserHeight).toBeLessThan(0.22);

      const first = line!.points[0]!;
      const last = line!.points[line!.points.length - 1]!;
      const low = Math.min(terrain.sampleHeight(first[0], first[1]), terrain.sampleHeight(last[0], last[1]));
      const high = Math.max(terrain.sampleHeight(first[0], first[1]), terrain.sampleHeight(last[0], last[1]));
      expect(run!.treads[0]!.lowerY, `${expectation.id} lower endpoint`).toBeCloseTo(low, 5);
      expect(run!.treads[run!.treads.length - 1]!.topY, `${expectation.id} upper endpoint`).toBeCloseTo(high, 5);
    }

    expect(collection.rejections.some((rejection) => rejection.lineId === "w339385988" && rejection.reason === "authored-lawn-stair")).toBe(true);
  });

  it("grades excess bare-earth terrain below the Newcomb stair chord", () => {
    const world = loadWorld();
    const graded = gradeTerrainForMeasuredStairs(world);
    expect(graded).not.toBe(world);
    const originalTerrain = createTerrainSampler(world.terrain);
    const gradedTerrain = createTerrainSampler(graded.terrain);
    const line = world.lines.find((candidate) => candidate.id === "w338430115")!;
    const a = line.points[0]!;
    const b = line.points[line.points.length - 1]!;
    const startY = originalTerrain.sampleHeight(a[0], a[1]);
    const endY = originalTerrain.sampleHeight(b[0], b[1]);
    for (const t of [0.35, 0.5, 0.65]) {
      const x = a[0] + (b[0] - a[0]) * t;
      const z = a[1] + (b[1] - a[1]) * t;
      const chordY = startY + (endY - startY) * t;
      expect(gradedTerrain.sampleHeight(x, z)).toBeLessThan(chordY - 0.05);
    }
    expect(Math.abs(gradedTerrain.sampleHeight(a[0], a[1]) - startY)).toBeLessThan(0.14);
    expect(Math.abs(gradedTerrain.sampleHeight(b[0], b[1]) - endY)).toBeLessThan(0.14);
  });

  it("keeps stair grading immutable, monotonic, locally bounded, and pinned at endpoints", () => {
    const world = loadWorld();
    const inner = world.terrain!.inner!;
    const originalHeights = inner.heights;
    const probes: Array<[number, number]> = [];
    for (let index = 0; index < originalHeights.length; index += 9973) probes.push([index, originalHeights[index] ?? 0]);

    const graded = gradeTerrainForMeasuredStairs(world);
    const gradedHeights = graded.terrain!.inner!.heights;
    expect(gradedHeights).not.toBe(originalHeights);
    expect(world.terrain!.inner!.heights).toBe(originalHeights);
    for (const [index, height] of probes) expect(originalHeights[index]).toBe(height);

    let changed = 0;
    let raises = 0;
    let maxCut = 0;
    const changedNodes: Array<{ x: number; z: number }> = [];
    for (let index = 0; index < originalHeights.length; index += 1) {
      const original = originalHeights[index] ?? 0;
      const adjusted = gradedHeights[index] ?? 0;
      if (adjusted > original + 1e-9) raises += 1;
      const cut = original - adjusted;
      if (cut > 1e-9) {
        changed += 1;
        maxCut = Math.max(maxCut, cut);
        changedNodes.push({
          x: inner.originX + (index % inner.cols) * inner.cellSize,
          z: inner.originZ + Math.floor(index / inner.cols) * inner.cellSize,
        });
      }
    }
    expect(raises).toBe(0);
    expect(changed).toBeGreaterThan(0);
    expect(maxCut).toBeLessThanOrEqual(1.25 + 1e-9);

    const originalTerrain = createTerrainSampler(world.terrain);
    const collection = collectMeasuredStairRuns(world, originalTerrain);
    const distanceToSegment = (x: number, z: number, a: readonly [number, number], b: readonly [number, number]): number => {
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const lengthSq = Math.max(1e-9, dx * dx + dz * dz);
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / lengthSq));
      return Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t));
    };
    const runBounds = collection.runs.map((run) => ({
      run,
      minX: Math.min(...run.centerline.map((point) => point[0])) - 5,
      maxX: Math.max(...run.centerline.map((point) => point[0])) + 5,
      minZ: Math.min(...run.centerline.map((point) => point[1])) - 5,
      maxZ: Math.max(...run.centerline.map((point) => point[1])) + 5,
    }));
    let furthestLocalEffect = 0;
    for (const node of changedNodes) {
      let nearest = Infinity;
      for (const { run, minX, maxX, minZ, maxZ } of runBounds) {
        if (node.x < minX || node.x > maxX || node.z < minZ || node.z > maxZ) continue;
        for (let index = 0; index < run.centerline.length - 1; index += 1) {
          nearest = Math.min(nearest, distanceToSegment(node.x, node.z, run.centerline[index]!, run.centerline[index + 1]!));
        }
      }
      furthestLocalEffect = Math.max(furthestLocalEffect, nearest);
    }
    expect(furthestLocalEffect).toBeLessThan(5);

    const gradedTerrain = createTerrainSampler(graded.terrain);
    for (const id of ["w338430115", "w1204007341"]) {
      const line = world.lines.find((candidate) => candidate.id === id)!;
      for (const point of [line.points[0]!, line.points[line.points.length - 1]!]) {
        expect(Math.abs(gradedTerrain.sampleHeight(point[0], point[1]) - originalTerrain.sampleHeight(point[0], point[1]))).toBeLessThan(1e-9);
      }
    }
  });

  it("lets the player ascend a real Central Grounds stairway to the measured upper endpoint", () => {
    const world = loadWorld();
    const line = world.lines.find((candidate) => candidate.id === "w273582962")!;
    const terrain = createTerrainSampler(world.terrain);
    const collision = createCollisionSystem(world);
    const a = line.points[0]!;
    const b = line.points[line.points.length - 1]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const ux = (b[0] - a[0]) / length;
    const uz = (b[1] - a[1]) / length;
    const sx = a[0] - ux * 0.7;
    const sz = a[1] - uz * 0.7;
    const startY = collision.raycastDown(sx, sz, 80)!;
    const controller = createPlayerController({
      spawn: { x: sx, z: sz, y: startY, yaw: Math.atan2(-ux, -uz) },
    });
    for (let elapsed = 0; elapsed < 5 && controller.transform.y < terrain.sampleHeight(b[0], b[1]) - 0.03; elapsed += 1 / 60) {
      controller.update(1 / 60, frame({ moveZ: 1 }), collision);
    }
    expect(controller.transform.y).toBeCloseTo(terrain.sampleHeight(b[0], b[1]), 3);
    expect(controller.mode).toBe("grounded");
    collision.dispose();
  });
});
