import { describe, expect, it } from "vitest";
import type { WorldBuilding } from "../src/types/world";
import { createSink } from "../src/game/render/merge";
import { pushBuildingArchitecture } from "../src/game/world/architecture-details";
import { pushBuilding } from "../src/game/world/buildings";
import { ChunkBuilder } from "../src/game/world/chunks";
import { pushExtrudedWalls, pushPolygonCap } from "../src/game/world/extrude";
import { createFrontageIndex } from "../src/game/world/frontage";
import { pushFlatRibbon } from "../src/game/world/ribbons";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";

function geometricNormal(positions: readonly number[], offset = 0): [number, number, number] {
  const ax = positions[offset]!;
  const ay = positions[offset + 1]!;
  const az = positions[offset + 2]!;
  const bx = positions[offset + 3]!;
  const by = positions[offset + 4]!;
  const bz = positions[offset + 5]!;
  const cx = positions[offset + 6]!;
  const cy = positions[offset + 7]!;
  const cz = positions[offset + 8]!;
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const acx = cx - ax;
  const acy = cy - ay;
  const acz = cz - az;
  const nx = aby * acz - abz * acy;
  const ny = abz * acx - abx * acz;
  const nz = abx * acy - aby * acx;
  const length = Math.hypot(nx, ny, nz) || 1;
  return [nx / length, ny / length, nz / length];
}

function building(overrides: Partial<WorldBuilding> = {}): WorldBuilding {
  return {
    id: "frontage-test-building",
    footprint: [[0, 0], [30, 0], [30, 10], [0, 10]],
    height: 9,
    kind: "residential",
    roof: "gabled",
    material: "brick",
    ...overrides,
  };
}

describe("extruded wall winding", () => {
  it("winds generic extruded walls toward their supplied outward normals", () => {
    const sink = createSink();
    pushExtrudedWalls(sink, [[-5, -4], [5, -4], [5, 4], [-5, 4]], 0, 8, 0x999999);
    const normal = geometricNormal(sink.positions);
    expect(sink.normals[0]).toBeCloseTo(0, 5);
    expect(sink.normals[2]).toBeCloseTo(-1, 5);
    expect(normal[2]).toBeCloseTo(-1, 5);
    expect(normal[0] * sink.normals[0]! + normal[1] * sink.normals[1]! + normal[2] * sink.normals[2]!).toBeGreaterThan(0.99);
  });

  it("winds base building walls outward instead of exposing interior backfaces", () => {
    const input = building({ footprint: [[0, 0], [12, 0], [12, 9], [0, 9]] });
    const chunks = new ChunkBuilder(128);
    pushBuilding(chunks, input);
    const solid = chunks.sinkFor(6, 4.5, "solid");
    const normal = geometricNormal(solid.positions);
    expect(solid.normals[2]).toBeCloseTo(-1, 5);
    expect(normal[2]).toBeCloseTo(-1, 5);
  });

  it("winds courtyard hole walls inward so interior surfaces render", () => {
    const input = building({
      id: "courtyard-winding-test",
      footprint: [[0, 0], [16, 0], [16, 16], [0, 16]],
      height: 8,
      kind: "academic",
      roof: "flat",
      holes: [[[4, 4], [4, 12], [12, 12], [12, 4]]],
    });
    const chunks = new ChunkBuilder(128);
    pushBuilding(chunks, input);
    const solid = chunks.sinkFor(8, 8, "solid");
    const firstHoleTriangleOffset = 8 * 3 * 3;
    const normal = geometricNormal(solid.positions, firstHoleTriangleOffset);
    expect(solid.normals[firstHoleTriangleOffset]).toBeCloseTo(-1, 5);
    expect(normal[0]).toBeCloseTo(-1, 5);
  });

  it("winds horizontal roof caps upward toward their supplied normals", () => {
    const sink = createSink();
    pushPolygonCap(sink, [[-1, -1], [1, -1], [1, 1], [-1, 1]], undefined, 0, 0x999999);
    const normal = geometricNormal(sink.positions);
    expect(normal[1]).toBeCloseTo(1, 5);
    expect(sink.normals[1]).toBeCloseTo(1, 5);
  });

  it("keeps flat road and path ribbons visible from above", () => {
    const sink = createSink();
    pushFlatRibbon(sink, [[0, 0], [20, 0]], 4, 0.08, 0x555555);
    const normal = geometricNormal(sink.positions);
    expect(normal[1]).toBeCloseTo(1, 5);
    expect(sink.normals[1]).toBeCloseTo(1, 5);
  });
});

describe("frontage-aware entrances", () => {
  it("prefers a shorter circulation-facing edge over the longest rear edge", () => {
    const world = emptyWorldSnapshot();
    world.lines.push({
      id: "east-walk",
      points: [[32, -5], [32, 15]],
      kind: "path",
      width: 2,
    });
    const frontage = createFrontageIndex(world);
    expect(frontage.chooseEdgeIndex(building().footprint)).toBe(1);
  });

  it("uses mapped entrance points as strong frontage evidence", () => {
    const world = emptyWorldSnapshot();
    world.points.push({ id: "door", position: [30.4, 5], kind: "entrance" });
    const frontage = createFrontageIndex(world);
    expect(frontage.chooseEdgeIndex(building().footprint)).toBe(1);
  });

  it("passes the preferred edge through to entrance placement", () => {
    const input = building();
    const solid = createSink();
    const glazing = createSink();
    const result = pushBuildingArchitecture(solid, glazing, input, input.footprint, 9, { frontEdgeIndex: 1 });
    expect(result.frontEdgeIndex).toBe(1);
    expect(result.entrances).toBe(1);
  });
});
