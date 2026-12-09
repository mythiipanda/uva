import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createSink } from "../src/game/render/merge";
import {
  emitSerpentineWalls,
  LAWN_SERPENTINE_WALL_MODEL,
  measureSerpentineCopingContinuity,
  serpentineCenterlineMetrics,
  simplifySerpentineCenterline,
  wallIsCentralSerpentine,
} from "../src/game/world/landmarks/serpentine-walls";
import { lawnAxis } from "../src/game/world/lawn";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;

describe("serpentine garden wall construction", () => {
  it("documents the measured wall trace evidence and the bounded height/coping inference", () => {
    expect(LAWN_SERPENTINE_WALL_MODEL.evidence).toContain("Measured OSM garden-wall centerlines");
    expect(LAWN_SERPENTINE_WALL_MODEL.evidence).toContain("waist-high brick wall");
    expect(LAWN_SERPENTINE_WALL_MODEL.inference).toContain("not surveyed");
    expect(LAWN_SERPENTINE_WALL_MODEL.copingTopY).toBeCloseTo(1.05, 5);
    expect(LAWN_SERPENTINE_WALL_MODEL.bodyTopY).toBeLessThan(LAWN_SERPENTINE_WALL_MODEL.copingTopY);
    expect(LAWN_SERPENTINE_WALL_MODEL.copingBaseY).toBeLessThan(LAWN_SERPENTINE_WALL_MODEL.bodyTopY);
    expect(LAWN_SERPENTINE_WALL_MODEL.copingProjectionMeters).toBeLessThanOrEqual(0.03);
  });

  it("keeps the measured sinusoidal centerlines within the bounded planar tolerance", () => {
    const axis = lawnAxis(world);
    expect(axis).toBeTruthy();
    const walls = world.lines.filter((line) => wallIsCentralSerpentine(line, axis!));
    expect(walls.length).toBeGreaterThanOrEqual(8);

    let renderVertices = 0;
    let worst = 0;
    let meanSum = 0;
    let sourceLength = 0;
    let renderLength = 0;
    for (const line of walls) {
      const render = simplifySerpentineCenterline(line.points);
      renderVertices += render.length;
      const metrics = serpentineCenterlineMetrics(line.points, render);
      worst = Math.max(worst, metrics.maxErrorMeters);
      meanSum += metrics.meanErrorMeters;
      sourceLength += metrics.sourceLengthMeters;
      renderLength += metrics.renderLengthMeters;
    }

    expect(worst).toBeLessThanOrEqual(LAWN_SERPENTINE_WALL_MODEL.planToleranceMeters + 1e-6);
    expect(meanSum / walls.length).toBeLessThanOrEqual(0.005);
    expect(100 * (1 - renderLength / sourceLength)).toBeLessThan(0.02);
    expect(renderVertices).toBeGreaterThan(700);
  });

  it("preserves closed garden-ring topology instead of aliasing the wave into chords", () => {
    const source = world.lines.find((line) => line.id === "w339385952");
    expect(source).toBeTruthy();
    const render = simplifySerpentineCenterline(source!.points);
    const first = render[0]!;
    const last = render[render.length - 1]!;
    expect(Math.hypot(last[0] - first[0], last[1] - first[1])).toBeLessThan(1e-9);
    expect(render.length).toBeGreaterThan(55);
    expect(serpentineCenterlineMetrics(source!.points, render).maxErrorMeters).toBeLessThanOrEqual(0.08);
  });

  it("shares both coping edge vertices across every continuous wall joint", () => {
    const axis = lawnAxis(world)!;
    let continuousJointEdges = 0;
    let totalJointEdges = 0;
    for (const line of world.lines) {
      if (!wallIsCentralSerpentine(line, axis)) continue;
      const sink = createSink();
      emitSerpentineWalls(sink, { ...world, lines: [line] }, axis);
      const render = simplifySerpentineCenterline(line.points);
      const continuity = measureSerpentineCopingContinuity(sink, render);
      continuousJointEdges += continuity.continuousJointEdges;
      totalJointEdges += continuity.totalJointEdges;
    }
    expect(totalJointEdges).toBeGreaterThan(650);
    expect(continuousJointEdges).toBe(totalJointEdges);
  });

  it("emits continuous wall and coping ribbons at the collision-aligned crown height", () => {
    const axis = lawnAxis(world)!;
    const sink = createSink();
    const count = emitSerpentineWalls(sink, world, axis);
    expect(count).toBeGreaterThanOrEqual(8);

    let expectedTriangles = 0;
    for (const line of world.lines) {
      if (!wallIsCentralSerpentine(line, axis)) continue;
      expectedTriangles += (simplifySerpentineCenterline(line.points).length - 1) * 10;
    }
    expect(sink.triangleCount).toBe(expectedTriangles);
    expect(sink.triangleCount).toBe(7160);

    const ys = sink.positions.filter((_value, index) => index % 3 === 1);
    expect(Math.min(...ys)).toBeCloseTo(LAWN_SERPENTINE_WALL_MODEL.baseY, 5);
    expect(Math.max(...ys)).toBeCloseTo(LAWN_SERPENTINE_WALL_MODEL.copingTopY, 5);
  });
});
