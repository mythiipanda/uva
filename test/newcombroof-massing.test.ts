import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WorldBuilding } from "../src/types/world";
import { ChunkBuilder } from "../src/game/world/chunks";
import { pushBuilding } from "../src/game/world/buildings";
import { createSink } from "../src/game/render/merge";
import { BRICK, ROOF_SLATE } from "../src/game/materials/palette";
import { createTerrainSampler, measureTerrainPad } from "../src/game/world/terrain-sampler";
import {
  NEWCOMB_MEASURED_ROOF_BUILDING_ID,
  isNewcombMeasuredRoofBuilding,
  newcombFacadeTopProfiles,
  newcombOuterOriginElevationMeters,
  pushNewcombMeasuredRoofscape,
} from "../src/game/world/newcombroof-massing";
import { NEWCOMB_COMPLETE_ROOF_DATA } from "../src/game/world/newcombroof-complete-data";

interface WorldJsonBuilding {
  id: string;
  footprint: [number, number][];
  height: number;
  kind: string;
  roof: string;
  material: string;
  holes?: [number, number][][];
}

const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as {
  buildings: WorldJsonBuilding[];
  terrain: Parameters<typeof createTerrainSampler>[0];
};
const building = world.buildings.find((candidate) => candidate.id === NEWCOMB_MEASURED_ROOF_BUILDING_ID)!;
if (!building) throw new Error("Newcomb shell missing from packed world snapshot");
const terrain = createTerrainSampler(world.terrain);

function emitIsolated(record: WorldJsonBuilding = building) {
  const chunks = new ChunkBuilder();
  pushBuilding(chunks, record as unknown as WorldBuilding, undefined, terrain);
  let triangles = 0;
  let solidTriangles = 0;
  let glazingTriangles = 0;
  for (const chunk of chunks.snapshotSinks()) {
    triangles += chunk.sink.triangleCount;
    if (chunk.slot === "solid") solidTriangles += chunk.sink.triangleCount;
    if (chunk.slot === "window") glazingTriangles += chunk.sink.triangleCount;
  }
  return { chunks, triangles, solidTriangles, glazingTriangles };
}

function pointInRing(x: number, z: number, ring: readonly (readonly [number, number])[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i]![0];
    const zi = ring[i]![1];
    const xj = ring[j]![0];
    const zj = ring[j]![1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function pointInMeasuredSurface(x: number, z: number): boolean {
  for (const family of NEWCOMB_COMPLETE_ROOF_DATA.roofPolygons) {
    for (const polygon of family.polygons) {
      if (!pointInRing(x, z, polygon.shell)) continue;
      if (!polygon.holes.some((hole) => pointInRing(x, z, hole))) return true;
    }
  }
  return false;
}

describe("Newcomb measured multi-level roofscape evidence ownership", () => {
  it("is scoped exactly to w44528295 with exact negative controls", () => {
    expect(isNewcombMeasuredRoofBuilding(NEWCOMB_MEASURED_ROOF_BUILDING_ID)).toBe(true);
    for (const negativeControl of ["w44528141", "w44528552", "w342870532", "w44528308", "w44528604", "w44528404"]) {
      expect(isNewcombMeasuredRoofBuilding(negativeControl)).toBe(false);
    }
  });

  it("preserves the production measured-plane families, void cut, and deterministic derivation metrics", () => {
    expect(NEWCOMB_COMPLETE_ROOF_DATA.planes.map((plane) => plane.id)).toEqual([
      0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14, 15, 16, 17, 18, 19, 20, 22, 23, 24, 25, 26, 27, 28, 29, 34, 35, 36, 40,
    ]);
    const coverage = NEWCOMB_COMPLETE_ROOF_DATA.derivationMetrics.coverage;
    expect(coverage.shellAreaM2).toBeCloseTo(4190.208055251429, 8);
    expect(coverage.voidExactAreaM2).toBeCloseTo(147.25, 8);
    expect(coverage.voidSimplificationM).toBeLessThanOrEqual(0.25);
    expect(coverage.voidCoveredByRoofAreaM2).toBe(0);
    expect(coverage.surfaceCoverageShareOfShellMinusVoid).toBeGreaterThan(0.999998);
    expect(coverage.unclosedShellMinusVoidAreaM2).toBeLessThan(0.01);
    expect(NEWCOMB_COMPLETE_ROOF_DATA.derivationMetrics.estimatedSurfaceTriangles).toBe(259);
    expect(NEWCOMB_COMPLETE_ROOF_DATA.derivationMetrics.wallSegmentsTriangleUpperBound).toBe(104);
    expect(NEWCOMB_COMPLETE_ROOF_DATA.derivationMetrics.voidWallSegmentsTriangleUpperBound).toBe(140);
  });

  it("pins the evidence plane heights and slopes for every major plane with at least 500 returns", () => {
    const expected = new Map([
      [0, [169.4441, 1.176]], [4, [174.9428, 0.175]], [1, [186.8197, 24.678]], [5, [186.8022, 24.676]],
      [10, [183.8858, 24.493]], [14, [183.897, 24.675]], [8, [181.5968, 0.049]], [12, [179.2071, 0.906]],
      [13, [179.1965, 1.013]], [19, [184.0521, 24.67]], [17, [183.5257, 25.27]], [20, [184.1553, 24.792]],
      [15, [183.2744, 24.963]], [22, [178.5776, 12.004]], [9, [181.5967, 0.082]], [16, [183.3717, 24.918]],
      [27, [185.316, 0.195]],
    ]);
    for (const plane of NEWCOMB_COMPLETE_ROOF_DATA.planes) {
      const target = expected.get(plane.id);
      if (!target) continue;
      expect(plane.pointCount).toBeGreaterThanOrEqual(500);
      expect(plane.zAtCentroidM).toBeCloseTo(target[0]!, 4);
      expect(plane.slopeDeg).toBeCloseTo(target[1]!, 3);
    }
  });

  it("keeps measured piecewise termination reproduction within the contract tolerance", () => {
    const checks = NEWCOMB_COMPLETE_ROOF_DATA.derivationMetrics.terminationChecks;
    expect(checks.length).toBe(11);
    expect(Math.max(...checks.map((check) => check.maxAbsDeltaM))).toBeLessThanOrEqual(0.1);
    expect(NEWCOMB_COMPLETE_ROOF_DATA.edgeProfiles).toHaveLength(22);
    expect(NEWCOMB_COMPLETE_ROOF_DATA.edgeProfiles.map((edge) => edge.edgeIndex)).toEqual([...Array(22).keys()]);
    expect(building.footprint).toHaveLength(22);
    expect(building.holes ?? []).toHaveLength(0);
    expect(building.height).toBeCloseTo(10.2, 8);
  });

  it("leaves the measured interior courtyard void uncovered and wall-backed", () => {
    expect(NEWCOMB_COMPLETE_ROOF_DATA.wells).toHaveLength(1);
    const well = NEWCOMB_COMPLETE_ROOF_DATA.wells[0]!;
    expect(well.groundMedianZM).toBeCloseTo(167.27, 8);
    expect(pointInMeasuredSurface(well.centroidLocalXZ[0], well.centroidLocalXZ[1])).toBe(false);
    expect(NEWCOMB_COMPLETE_ROOF_DATA.wellWallSegments.length).toBe(70);
    expect(Math.min(...NEWCOMB_COMPLETE_ROOF_DATA.wellWallSegments.map((wall) => wall.bottomZ))).toBeCloseTo(167.27, 8);
  });
});

describe("Newcomb measured multi-level roofscape emission", () => {
  it("emits the deterministic surface/transition/void-wall census with live vertical registration", () => {
    const pad = measureTerrainPad(terrain, building.footprint);
    expect(pad.base).toBeCloseTo(-5.7289, 6);
    expect(pad.max - pad.min).toBeCloseTo(12.638142857142845, 6);
    const outerOrigin = newcombOuterOriginElevationMeters(terrain);
    expect(outerOrigin).toBeCloseTo(174.90011596679688, 8);
    const sink = createSink();
    const emitted = pushNewcombMeasuredRoofscape(sink, pad.base, terrain, ROOF_SLATE, BRICK);
    expect(emitted).toEqual({
      triangles: 747,
      surfaceTriangles: 259,
      transitionWallTriangles: 208,
      wellWallTriangles: 280,
    });
    const allWorldY: number[] = [];
    for (let offset = 1; offset < sink.positions.length; offset += 3) allWorldY.push(sink.positions[offset]! + pad.base);
    expect(Math.min(...allWorldY)).toBeCloseTo(167.27 - outerOrigin, 8);
    for (let index = 0; index < emitted.surfaceTriangles; index += 1) {
      expect(sink.normals[index * 9 + 1]!).toBeGreaterThan(0);
    }
  });

  it("uses piecewise measured facade top profiles rather than the uniform packed wallplate", () => {
    const pad = measureTerrainPad(terrain, building.footprint);
    const profiles = newcombFacadeTopProfiles(pad.base, terrain);
    expect(profiles).toHaveLength(22);
    expect(Math.max(...profiles.map((profile) => profile.length))).toBe(13);
    const ys = profiles.flat().map((node) => node.y);
    expect(Math.min(...ys)).toBeCloseTo(-0.03231596679685822, 8);
    expect(Math.max(...ys)).toBeCloseTo(15.498784033203123, 8);
    expect(new Set(ys.map((y) => y.toFixed(4))).size).toBeGreaterThan(25);
    expect(ys.filter((y) => Math.abs(y - 10.2) < 0.01).length).toBeLessThan(ys.length / 2);
  });

  it("keeps every vertical facade/closure triangle wound toward its encoded outward normal", () => {
    const result = emitIsolated();
    let bad = 0;
    let verticalTriangles = 0;
    for (const chunk of result.chunks.snapshotSinks()) {
      if (chunk.slot !== "solid") continue;
      const positions = chunk.sink.positions;
      const normals = chunk.sink.normals;
      for (let triangle = 0; triangle < chunk.sink.triangleCount; triangle += 1) {
        const offset = triangle * 9;
        const normal = [normals[offset]!, normals[offset + 1]!, normals[offset + 2]!];
        if (Math.abs(normal[1]!) > 0.2) continue;
        const points = [0, 1, 2].map((vertex) => [
          positions[offset + vertex * 3]!,
          positions[offset + vertex * 3 + 1]!,
          positions[offset + vertex * 3 + 2]!,
        ]);
        const u = [points[1]![0]! - points[0]![0]!, points[1]![1]! - points[0]![1]!, points[1]![2]! - points[0]![2]!];
        const v = [points[2]![0]! - points[0]![0]!, points[2]![1]! - points[0]![1]!, points[2]![2]! - points[0]![2]!];
        const cross = [
          u[1]! * v[2]! - u[2]! * v[1]!,
          u[2]! * v[0]! - u[0]! * v[2]!,
          u[0]! * v[1]! - u[1]! * v[0]!,
        ];
        if (cross[0]! * normal[0]! + cross[1]! * normal[1]! + cross[2]! * normal[2]! < -1e-8) bad += 1;
        verticalTriangles += 1;
      }
    }
    expect(verticalTriangles).toBeGreaterThan(300);
    expect(bad).toBe(0);
  });

  it("stays inside the hard triangle ceiling while adding zero resource-owning objects", () => {
    const result = emitIsolated();
    // Literal clean-main isolated census: 880 total / 806 solid / 74 window.
    // The scoped measured replacement is +397 at whole-shell visibility, below
    // the +400 measured-roof lane ceiling. Both chunks are the pre-existing
    // merged solid/window sinks; no mesh/material/program/light/network owner is added.
    expect(result.triangles).toBe(1277);
    expect(result.solidTriangles).toBe(1227);
    expect(result.glazingTriangles).toBe(50);
    expect(result.triangles - 880).toBeLessThanOrEqual(400);
    expect(result.chunks.snapshotSinks().map((chunk) => chunk.slot).sort()).toEqual(["solid", "window"]);
  });

  it("leaves exact neighboring negative-control censuses unchanged", () => {
    const expected = new Map([
      ["w44528141", { triangles: 500, solidTriangles: 492, glazingTriangles: 8 }],
      ["w44528552", { triangles: 248, solidTriangles: 240, glazingTriangles: 8 }],
      ["w342870532", { triangles: 282, solidTriangles: 282, glazingTriangles: 0 }],
    ]);
    for (const [id, census] of expected) {
      const control = world.buildings.find((candidate) => candidate.id === id)!;
      expect(emitIsolated(control)).toMatchObject(census);
    }
  });
});
