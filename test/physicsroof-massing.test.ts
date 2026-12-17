import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WorldBuilding } from "../src/types/world";
import { ChunkBuilder } from "../src/game/world/chunks";
import { pushBuilding } from "../src/game/world/buildings";
import { createSink } from "../src/game/render/merge";
import { BRICK, ROOF_SLATE } from "../src/game/materials/palette";
import { createTerrainSampler, measureTerrainPad } from "../src/game/world/terrain-sampler";
import {
  PHYSICS_MEASURED_ROOF_BUILDING_ID,
  isPhysicsMeasuredRoofBuilding,
  physicsFacadeTopProfiles,
  physicsOuterOriginElevationMeters,
  pushPhysicsMeasuredRoofscape,
} from "../src/game/world/physicsroof-massing";
import { PHYSICS_COMPLETE_ROOF_DATA } from "../src/game/world/physicsroof-complete-data";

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
const building = world.buildings.find((candidate) => candidate.id === PHYSICS_MEASURED_ROOF_BUILDING_ID)!;
if (!building) throw new Error("Physics shell missing from packed world snapshot");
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
  for (const family of PHYSICS_COMPLETE_ROOF_DATA.roofPolygons) {
    for (const polygon of family.polygons) {
      if (!pointInRing(x, z, polygon.shell)) continue;
      if (!polygon.holes.some((hole) => pointInRing(x, z, hole))) return true;
    }
  }
  return false;
}

describe("Physics measured hybrid roofscape evidence ownership", () => {
  it("is scoped exactly to w44528404 with exact negative controls", () => {
    expect(isPhysicsMeasuredRoofBuilding(PHYSICS_MEASURED_ROOF_BUILDING_ID)).toBe(true);
    for (const negativeControl of ["w44528331", "w44528219", "w338429292", "w44528542", "w264230379", "w378065494"]) {
      expect(isPhysicsMeasuredRoofBuilding(negativeControl)).toBe(false);
    }
  });

  it("preserves the production measured-plane families, void cut, and deterministic derivation metrics", () => {
    expect(PHYSICS_COMPLETE_ROOF_DATA.planes.map((plane) => plane.id)).toEqual([0, 1, 5, 6, 7, 14, 15, 16, 17, 18, 24, 27, 28, 42, 49]);
    const coverage = PHYSICS_COMPLETE_ROOF_DATA.derivationMetrics.coverage;
    expect(coverage.shellAreaM2).toBeCloseTo(3061.64712865635, 8);
    expect(coverage.voidExactAreaM2).toBe(13.0);
    expect(coverage.voidProductionAreaM2).toBe(13.0);
    expect(coverage.voidSimplificationM).toBeLessThanOrEqual(0.25);
    expect(coverage.voidCoveredByRoofAreaM2).toBe(0);
    // Exact pre-simplification ownership was closed by derivation; the production
    // 3.5m simplification is an intentional disclosed triangle-ceiling tradeoff.
    expect(coverage.surfaceCoverageShareOfShellMinusVoid).toBeGreaterThan(0.999999);
    expect(coverage.unclosedShellMinusVoidAreaM2).toBe(0);
    expect(PHYSICS_COMPLETE_ROOF_DATA.derivationMetrics.estimatedSurfaceTriangles).toBe(214);
    expect(PHYSICS_COMPLETE_ROOF_DATA.derivationMetrics.wallSegmentsTriangleUpperBound).toBe(86);
    expect(PHYSICS_COMPLETE_ROOF_DATA.derivationMetrics.voidWallSegmentsTriangleUpperBound).toBe(60);
  });

  it("keeps measured piecewise termination reproduction within the contract tolerance", () => {
    const checks = PHYSICS_COMPLETE_ROOF_DATA.derivationMetrics.terminationChecks;
    expect(checks.length).toBe(29);
    expect(Math.max(...checks.map((check) => check.maxAbsDeltaM))).toBeLessThanOrEqual(0.1);
    expect(PHYSICS_COMPLETE_ROOF_DATA.edgeProfiles).toHaveLength(48);
    expect(PHYSICS_COMPLETE_ROOF_DATA.edgeProfiles.map((edge) => edge.edgeIndex)).toEqual([...Array(48).keys()]);
    expect(building.footprint).toHaveLength(48);
    expect(building.holes ?? []).toHaveLength(0);
    expect(building.height).toBeCloseTo(15.1, 8);
  });

  it("leaves the measured 13m2 interior void uncovered", () => {
    expect(PHYSICS_COMPLETE_ROOF_DATA.wells).toHaveLength(1);
    const well = PHYSICS_COMPLETE_ROOF_DATA.wells[0]!;
    expect(well.areaMeasuredM2).toBe(13.0);
    expect(well.groundMedianZM).toBeCloseTo(171.97, 8);
    expect(pointInMeasuredSurface(well.centroidLocalXZ[0], well.centroidLocalXZ[1])).toBe(false);
    expect(PHYSICS_COMPLETE_ROOF_DATA.wellWallSegments.length).toBe(30);
  });
});

describe("Physics measured hybrid roofscape emission", () => {
  it("emits the deterministic surface/transition/void-wall census with live vertical registration", () => {
    const pad = measureTerrainPad(terrain, building.footprint);
    expect(pad.base).toBeCloseTo(-6.4425, 6);
    const outerOrigin = physicsOuterOriginElevationMeters(terrain);
    expect(outerOrigin).toBeCloseTo(174.90011596679688, 8);
    const sink = createSink();
    const emitted = pushPhysicsMeasuredRoofscape(sink, pad.base, terrain, ROOF_SLATE, BRICK);
    expect(emitted).toEqual({
      triangles: 352,
      surfaceTriangles: 206,
      transitionWallTriangles: 86,
      wellWallTriangles: 60,
    });
    expect(sink.triangleCount).toBe(352);
    const surfacePositions = sink.positions.slice(0, emitted.surfaceTriangles * 9);
    const surfaceWorldY: number[] = [];
    for (let offset = 1; offset < surfacePositions.length; offset += 3) surfaceWorldY.push(surfacePositions[offset]! + pad.base);
    expect(Math.max(...surfaceWorldY)).toBeCloseTo(192.1213 - outerOrigin, 3);
    expect(Math.min(...surfaceWorldY)).toBeGreaterThan(176.0 - outerOrigin - 0.1);
    const allWorldY: number[] = [];
    for (let offset = 1; offset < sink.positions.length; offset += 3) allWorldY.push(sink.positions[offset]! + pad.base);
    expect(Math.min(...allWorldY)).toBeCloseTo(171.97 - outerOrigin, 8);
    for (let index = 0; index < emitted.surfaceTriangles; index += 1) {
      expect(sink.normals[index * 9 + 1]!).toBeGreaterThan(0);
    }
  });

  it("uses piecewise measured facade top profiles rather than the uniform packed wallplate", () => {
    const pad = measureTerrainPad(terrain, building.footprint);
    const profiles = physicsFacadeTopProfiles(pad.base, terrain);
    expect(profiles).toHaveLength(48);
    expect(Math.max(...profiles.map((profile) => profile.length))).toBe(22);
    const ys = profiles.flat().map((node) => node.y);
    expect(Math.min(...ys)).toBeGreaterThan(7.5);
    expect(Math.max(...ys)).toBeLessThan(21.5);
    expect(new Set(ys.map((y) => y.toFixed(4))).size).toBeGreaterThan(25);
    expect(ys.filter((y) => Math.abs(y - 15.1) < 0.01).length).toBeLessThan(ys.length / 2);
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
    // Regression guard for the scoped earcut facade optimization: earcut's
    // output winding is opposite the clockwise BL→top→BR wall polygon, and an
    // un-reversed triangle list makes exact upper wall strips invisible.
    expect(verticalTriangles).toBeGreaterThan(500);
    expect(bad).toBe(0);
  });

  it("stays inside the hard triangle ceiling while adding zero resource-owning objects", () => {
    const result = emitIsolated();
    // Literal clean-main isolated census: 411 total / 409 solid / 2 window.
    // The scoped measured replacement is +376 at whole-shell visibility, below
    // the binding +400 proof-view ceiling. Both chunks are the pre-existing
    // merged solid/window sinks; no mesh/material/program/light/network owner is added.
    expect(result.triangles).toBe(787);
    expect(result.solidTriangles).toBe(785);
    expect(result.glazingTriangles).toBe(2);
    expect(result.triangles - 411).toBeLessThanOrEqual(400);
    expect(result.chunks.snapshotSinks().map((chunk) => chunk.slot).sort()).toEqual(["solid", "window"]);
  });

  it("leaves exact neighboring negative-control censuses unchanged", () => {
    const expected = new Map([
      ["w44528331", { triangles: 68, solidTriangles: 66, glazingTriangles: 2 }],
      ["w44528219", { triangles: 80, solidTriangles: 78, glazingTriangles: 2 }],
      ["w338429292", { triangles: 172, solidTriangles: 170, glazingTriangles: 2 }],
      ["w44528542", { triangles: 374, solidTriangles: 366, glazingTriangles: 8 }],
    ]);
    for (const [id, census] of expected) {
      const control = world.buildings.find((candidate) => candidate.id === id)!;
      expect(emitIsolated(control)).toMatchObject(census);
    }
  });
});
