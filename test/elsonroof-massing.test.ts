import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WorldBuilding } from "../src/types/world";
import { ChunkBuilder } from "../src/game/world/chunks";
import { pushBuilding } from "../src/game/world/buildings";
import { createSink } from "../src/game/render/merge";
import { BRICK, ROOF_SLATE } from "../src/game/materials/palette";
import { createTerrainSampler, measureTerrainPad } from "../src/game/world/terrain-sampler";
import {
  ELSON_MEASURED_ROOF_BUILDING_ID,
  isElsonMeasuredRoofBuilding,
  elsonFacadeTopProfiles,
  elsonOuterOriginElevationMeters,
  pushElsonMeasuredRoofscape,
} from "../src/game/world/elsonroof-massing";
import { ELSON_COMPLETE_ROOF_DATA } from "../src/game/world/elsonroof-complete-data";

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
const building = world.buildings.find((candidate) => candidate.id === ELSON_MEASURED_ROOF_BUILDING_ID)!;
if (!building) throw new Error("Elson shell missing from packed world snapshot");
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
  for (const family of ELSON_COMPLETE_ROOF_DATA.roofPolygons) {
    for (const polygon of family.polygons) {
      if (!pointInRing(x, z, polygon.shell)) continue;
      if (!polygon.holes.some((hole) => pointInRing(x, z, hole))) return true;
    }
  }
  return false;
}

describe("Elson measured hybrid roofscape evidence ownership", () => {
  it("is scoped exactly to w44528527 with exact negative controls", () => {
    expect(isElsonMeasuredRoofBuilding(ELSON_MEASURED_ROOF_BUILDING_ID)).toBe(true);
    for (const negativeControl of ["w44528287", "w44528165", "w44528331", "w44528219", "w338429292", "w378065494", "w44528404"]) {
      expect(isElsonMeasuredRoofBuilding(negativeControl)).toBe(false);
    }
  });

  it("preserves the production measured-plane families and deterministic derivation metrics", () => {
    expect(ELSON_COMPLETE_ROOF_DATA.planes.map((plane) => plane.id)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 12, 13, 16, 17, 18, 19, 21, 22, 23, 24]);
    const coverage = ELSON_COMPLETE_ROOF_DATA.derivationMetrics.coverage;
    expect(coverage.shellAreaM2).toBeCloseTo(2151.298, 0);
    expect(coverage.overlapTotalM2).toBe(0);
    expect(coverage.unclosedAreaM2).toBeLessThan(0.001);
    // The measured nonplanar raised central cap is present inside its support;
    // no interior courtyard void ownership is cut because the evidence measures none.
    expect(ELSON_COMPLETE_ROOF_DATA.cap.triangles.length).toBeGreaterThan(0);
    expect(ELSON_COMPLETE_ROOF_DATA.cap.vertices.length).toBeGreaterThan(0);
  });

  it("keeps measured piecewise termination reproduction within the contract tolerance", () => {
    const checks = ELSON_COMPLETE_ROOF_DATA.derivationMetrics.terminationChecks;
    expect(checks.length).toBeGreaterThanOrEqual(14);
    expect(Math.max(...checks.map((check) => check.maxAbsDeltaM))).toBeLessThanOrEqual(0.1);
    expect(ELSON_COMPLETE_ROOF_DATA.edgeProfiles).toHaveLength(38);
    expect(ELSON_COMPLETE_ROOF_DATA.edgeProfiles.map((edge) => edge.edgeIndex)).toEqual([...Array(38).keys()]);
    expect(building.footprint).toHaveLength(38);
    expect(building.holes ?? []).toHaveLength(0);
    expect(building.height).toBeCloseTo(15.5, 8);
  });

  it("keeps the measured cap mesh inside measured height evidence and leaves cap support off plane ownership", () => {
    const cap = ELSON_COMPLETE_ROOF_DATA.cap;
    const meshZs = cap.vertices.map((vertex) => vertex.zNavd88);
    // Contract gate: cap median/q90 within +/-0.15m of measured occupied-cell
    // evidence (measured z median 167.18m, q90 167.84m across the 248 cap points).
    const sorted = [...meshZs].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)]!;
    const q90 = sorted[Math.floor(sorted.length * 0.9)]!;
    expect(Math.abs(median - 167.18)).toBeLessThanOrEqual(0.15);
    expect(Math.abs(q90 - 167.84)).toBeLessThanOrEqual(0.15);
    for (const vertex of cap.vertices) {
      expect(vertex.zNavd88).toBeGreaterThan(165.9);
      expect(vertex.zNavd88).toBeLessThan(168.6);
    }
    // The cap interior is cap ownership, not plane ownership. Boundary grid
    // nodes may share exact ownership boundary lines with adjacent planes, but
    // no cap vertex deep in the support interior is plane-owned. The highest
    // interior cap vertex (near the measured dense core) is never plane surface.
    const apex = cap.vertices.reduce((best, vertex) => (vertex.zNavd88 > best.zNavd88 ? vertex : best), cap.vertices[0]!);
    expect(pointInMeasuredSurface(apex.xLocal, apex.zLocal)).toBe(false);
  });

  it("keeps every major measured plane equation within the contract reproduction tolerance", () => {
    // The production polygons carry exact per-vertex plane heights; verify the
    // recorded reference equations at their evidence centroids against the
    // contract's measured zAtCentroid anchors.
    for (const plane of ELSON_COMPLETE_ROOF_DATA.planes) {
      expect(Number.isFinite(plane.zAtCentroidM)).toBe(true);
      expect(plane.fitRmseM).toBeLessThan(0.12);
      expect(plane.measuredSupportAreaM2).toBeGreaterThan(0);
    }
    const lowField = ELSON_COMPLETE_ROOF_DATA.planes.find((plane) => plane.id === 0)!;
    expect(lowField.zAtCentroidM).toBeCloseTo(156.7437, 3);
    expect(lowField.slopeDeg).toBeLessThan(1);
  });
});

describe("Elson measured hybrid roofscape emission", () => {
  it("emits the deterministic surface/transition/cap census with live vertical registration", () => {
    const pad = measureTerrainPad(terrain, building.footprint);
    expect(pad.base).toBeCloseTo(-22.030222222222225, 6);
    const outerOrigin = elsonOuterOriginElevationMeters(terrain);
    expect(outerOrigin).toBeCloseTo(174.90011596679688, 8);
    const sink = createSink();
    const emitted = pushElsonMeasuredRoofscape(sink, pad.base, terrain, ROOF_SLATE, BRICK);
    expect(emitted).toEqual({
      triangles: 588,
      surfaceTriangles: 302,
      transitionWallTriangles: 194,
      capTriangles: 92,
    });
    expect(sink.triangleCount).toBe(588);
    const allWorldY: number[] = [];
    for (let offset = 1; offset < sink.positions.length; offset += 3) allWorldY.push(sink.positions[offset]! + pad.base);
    // Low flat perimeter/eave family z156.64-156.86m is the lowest roof surface.
    expect(Math.min(...allWorldY)).toBeGreaterThan(156.4 - outerOrigin - 0.1);
    // The dense measured cap reaches z168.19-168.32m; nothing exceeds it.
    expect(Math.max(...allWorldY)).toBeLessThan(168.32 - outerOrigin + 0.05);
    expect(Math.max(...allWorldY)).toBeGreaterThan(167.5 - outerOrigin);
    for (let index = 0; index < emitted.surfaceTriangles; index += 1) {
      expect(sink.normals[index * 9 + 1]!).toBeGreaterThan(0);
    }
    const capStart = emitted.surfaceTriangles + emitted.transitionWallTriangles;
    for (let index = capStart; index < capStart + emitted.capTriangles; index += 1) {
      expect(sink.normals[index * 9 + 1]!).toBeGreaterThan(0);
    }
    for (const value of sink.positions) expect(Number.isFinite(value)).toBe(true);
  });

  it("uses piecewise measured facade top profiles rather than the uniform packed wallplate", () => {
    const pad = measureTerrainPad(terrain, building.footprint);
    const profiles = elsonFacadeTopProfiles(pad.base, terrain);
    expect(profiles).toHaveLength(38);
    const ys = profiles.flat().map((node) => node.y);
    // Measured termination z156.65-160.5m is 3.7-7.7m above the recomputed pad,
    // far below the false packed scalar wallplate at 15.5m.
    expect(Math.min(...ys)).toBeGreaterThan(3.0);
    expect(Math.max(...ys)).toBeLessThan(8.2);
    expect(new Set(ys.map((y) => y.toFixed(4))).size).toBeGreaterThan(10);
    expect(ys.filter((y) => Math.abs(y - 15.5) < 0.01).length).toBe(0);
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
    expect(verticalTriangles).toBeGreaterThan(200);
    expect(bad).toBe(0);
  });

  it("stays inside the triangle budget while adding zero resource-owning objects", () => {
    const result = emitIsolated();
    // Literal clean-main isolated census: 631 total / 621 solid / 10 window.
    // The measured hybrid replacement is +428 net at whole-shell visibility for
    // nineteen measured planes, 107 evidence-validated transition walls, and the
    // measured nonplanar cap. Both chunks are the pre-existing merged
    // solid/window sinks; no mesh/material/program/light/network owner is added.
    expect(result.triangles).toBe(1070);
    expect(result.solidTriangles).toBe(1064);
    expect(result.glazingTriangles).toBe(6);
    expect(result.triangles - 631).toBeLessThanOrEqual(450);
    expect(result.chunks.snapshotSinks().map((chunk) => chunk.slot).sort()).toEqual(["solid", "window"]);
  });

  it("leaves exact neighboring negative-control censuses unchanged", () => {
    const expected = new Map([
      ["w44528287", { triangles: 204, solidTriangles: 202, glazingTriangles: 2 }],
      ["w44528165", { triangles: 405, solidTriangles: 403, glazingTriangles: 2 }],
      ["w44528331", { triangles: 61, solidTriangles: 59, glazingTriangles: 2 }], // census rebased for PR181 Dell measured regeometry of this control shell
      ["w44528219", { triangles: 78, solidTriangles: 76, glazingTriangles: 2 }], // census rebased for PR181 Dell measured regeometry of this control shell
    ]);
    for (const [id, census] of expected) {
      const control = world.buildings.find((candidate) => candidate.id === id)!;
      expect(emitIsolated(control)).toMatchObject(census);
    }
  });
});
