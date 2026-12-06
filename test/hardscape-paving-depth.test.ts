import { describe, expect, it } from "vitest";
import { createSink, type GeometrySink } from "../src/game/render/merge";
import {
  PAVER_EDGE_Y,
  PAVER_JOINT_Y,
  PAVER_SURFACE,
  PAVER_TRANSVERSE_JOINT_Y,
  pathEdgeColor,
  pathSurfaceColor,
  pathSurfaceJointSpec,
  pushPathSurfaceJointsTo,
} from "../src/game/world/hardscape";
import type { WorldLine, WorldLineFeature, WorldLineSurface } from "../src/types/world";

function line(id: string, feature: WorldLineFeature, surface: WorldLineSurface | undefined, length: number): WorldLine {
  return {
    id,
    kind: "path",
    width: 2,
    points: [
      [0, 0],
      [length, 0],
    ],
    circulation: surface === undefined ? { feature } : { feature, surface },
  };
}

function emit(length: number): { sink: GeometrySink; count: number } {
  const sink = createSink();
  const spec = pathSurfaceJointSpec(line("paver-proof", "footway", "paving-stones", length));
  expect(spec).toMatchObject({ construction: "brick-pavers", rhythmic: true });
  const count = pushPathSurfaceJointsTo(
    [
      [0, 0],
      [length, 0],
    ],
    2,
    spec!,
    () => sink,
  );
  return { sink, count };
}

describe("hardscape paver material depth", () => {
  it("uses restrained brick-paver construction only for evidence-supported paved surfaces", () => {
    expect(pathSurfaceJointSpec(line("medium-paved", "footway", "paving-stones", 64))).toMatchObject({
      construction: "brick-pavers",
      rhythmic: true,
      hex: 0x6c4d43,
    });
    expect(pathSurfaceJointSpec(line("explicit-brick", "footway", "brick", 150))).toMatchObject({
      construction: "brick-pavers",
      rhythmic: true,
    });
    expect(pathSurfaceJointSpec(line("long-paved", "footway", "paving-stones", 180))).toMatchObject({
      construction: "brick-pavers",
      rhythmic: false,
    });
    expect(pathSurfaceJointSpec(line("concrete", "footway", "concrete", 64))).toMatchObject({
      construction: "control-joints",
      spacing: 4.2,
    });
    expect(pathSurfaceJointSpec(line("unclassified", "footway", undefined, 64))).toBeNull();
  });

  it("emits layered paver field, edge band, reveal, and rhythmic mortar geometry deterministically", () => {
    const first = emit(32);
    const second = emit(32);
    expect(first.sink.positions).toEqual(second.sink.positions);
    expect(first.sink.colors).toEqual(second.sink.colors);
    expect(first.count).toBe(second.count);
    console.info(`paver-depth-canonical-cost ${JSON.stringify({ length: 32, triangles: first.sink.triangleCount, operations: first.count })}`);
    expect(first.sink.triangleCount).toBeGreaterThan(300);
    expect(first.sink.triangleCount).toBeLessThanOrEqual(600);

    const ys = first.sink.positions.filter((_, index) => index % 3 === 1);
    expect(ys).toContain(PAVER_EDGE_Y);
    expect(ys).toContain(PAVER_JOINT_Y);
    expect(Math.min(...ys)).toBeLessThan(0.078);
    expect(ys).toContain(PAVER_TRANSVERSE_JOINT_Y);
    expect(Math.max(...ys)).toBe(PAVER_TRANSVERSE_JOINT_Y);

    const uniqueColors = new Set(first.sink.colors.map((value) => value.toFixed(5)));
    expect(uniqueColors.size).toBeGreaterThanOrEqual(3);
    expect(pathSurfaceColor(line("paver-color", "footway", "paving-stones", 32))).toBe(PAVER_SURFACE);
  });

  it("keeps added paver construction inside the measured path width", () => {
    const { sink } = emit(32);
    for (let i = 0; i < sink.positions.length; i += 3) {
      expect(Math.abs(sink.positions[i + 2]!)).toBeLessThanOrEqual(1.001);
    }
  });

  it("uses a grass-blended transition outside the constructed brick edge band", () => {
    expect(pathEdgeColor(line("brick-edge", "footway", "brick", 32), true)).toBe(0x777a57);
    expect(pathEdgeColor(line("paved-edge", "footway", "paving-stones", 32), true)).toBe(0x777a57);
    expect(pathEdgeColor(line("brick-edge-outside", "footway", "brick", 32), false)).toBe(0x6f4238);
  });
});
