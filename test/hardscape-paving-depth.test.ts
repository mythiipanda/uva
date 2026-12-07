import { describe, expect, it } from "vitest";
import { createSink, type GeometrySink } from "../src/game/render/merge";
import {
  CONCRETE_EDGE_Y,
  PAVER_EDGE_Y,
  PAVER_JOINT_Y,
  PAVER_SURFACE,
  PAVER_TRANSVERSE_JOINT_Y,
  PATH_SURFACE_JOINT_Y,
  ROAD_GUTTER_DROP,
  pathEdgeColor,
  pathSurfaceColor,
  pathSurfaceJointSpec,
  pushPathSurfaceJointsTo,
  pushRoadSurfaceConstructionTo,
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

  it("layers concrete sidewalk edge bands, shallow edge reveals, and control joints deterministically", () => {
    const concrete = line("concrete-sidewalk", "sidewalk", "concrete", 20);
    const spec = pathSurfaceJointSpec(concrete);
    expect(spec?.construction).toBe("control-joints");
    const a = createSink();
    const b = createSink();
    pushPathSurfaceJointsTo([[0, 0], [20, 0]], 2.2, spec!, () => a);
    pushPathSurfaceJointsTo([[0, 0], [20, 0]], 2.2, spec!, () => b);
    expect(Array.from(a.positions)).toEqual(Array.from(b.positions));
    const ys = Array.from({ length: a.positions.length / 3 }, (_, i) => a.positions[i * 3 + 1]!);
    expect(ys.some((y) => Math.abs(y - CONCRETE_EDGE_Y) < 1e-6)).toBe(true);
    expect(ys.some((y) => Math.abs(y - PATH_SURFACE_JOINT_Y) < 1e-6)).toBe(true);
    expect(ys.some((y) => y < 0.07)).toBe(true);
    expect(a.positions.length / 3).toBeGreaterThan(40);
    expect(a.positions.length / 3).toBeLessThan(150);
  });

  it("emits a bounded two-level asphalt carriageway with the measured-depth gutter and edge faces", () => {
    expect(ROAD_GUTTER_DROP).toBe(0.031);
    const a = createSink();
    const b = createSink();
    pushRoadSurfaceConstructionTo([[0, 0], [20, 0]], 9, "asphalt", 0.093, 0x464c54, () => a, 1);
    pushRoadSurfaceConstructionTo([[0, 0], [20, 0]], 9, "asphalt", 0.093, 0x464c54, () => b, 1);
    expect(Array.from(a.positions)).toEqual(Array.from(b.positions));
    const ys = Array.from({ length: a.positions.length / 3 }, (_, i) => a.positions[i * 3 + 1]!);
    const zs = Array.from({ length: a.positions.length / 3 }, (_, i) => a.positions[i * 3 + 2]!);
    expect(ys.some((y) => Math.abs(y - 0.093) < 1e-6)).toBe(true);
    expect(ys.some((y) => Math.abs(y - (0.093 - ROAD_GUTTER_DROP)) < 1e-6)).toBe(true);
    // Preserve the physical walking-edge hierarchy without collapsing onto the
    // road-bed face: gutter below the 78 mm walking surface, above the 48 mm bed.
    expect(0.093 - ROAD_GUTTER_DROP).toBeLessThan(0.078);
    expect(0.093 - ROAD_GUTTER_DROP).toBeGreaterThan(0.048);
    expect(ys.some((y) => y < 0.06)).toBe(true);
    expect(Math.max(...zs.map(Math.abs))).toBeLessThanOrEqual(4.501);
    expect(a.positions.length / 3).toBeGreaterThan(40);
    expect(a.positions.length / 3).toBeLessThan(120);
  });
});
