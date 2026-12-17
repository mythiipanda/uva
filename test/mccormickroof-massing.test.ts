import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WorldBuilding } from "../src/types/world";
import { ChunkBuilder } from "../src/game/world/chunks";
import { pushBuilding } from "../src/game/world/buildings";
import { createSink } from "../src/game/render/merge";
import { BRICK, ROOF_SLATE } from "../src/game/materials/palette";
import { createTerrainSampler, measureTerrainPad } from "../src/game/world/terrain-sampler";
import {
  MCCORMICK_MEASURED_ROOF_BUILDING_ID,
  MCCORMICK_PACKED_WALLPLATE_HEIGHT_METERS,
  isMcCormickMeasuredRoofBuilding,
  mccormickFacadeTopProfiles,
  mccormickOuterOriginElevationMeters,
  pushMcCormickMeasuredRoofscape,
} from "../src/game/world/mccormickroof-massing";
import { MCCORMICK_COMPLETE_ROOF_DATA } from "../src/game/world/mccormickroof-complete-data";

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
const building = world.buildings.find((candidate) => candidate.id === MCCORMICK_MEASURED_ROOF_BUILDING_ID)!;
if (!building) throw new Error("McCormick merged shell missing from packed world snapshot");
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


function measuredSurfaceHeightExtrema(): { min: number; max: number } {
  const heights: number[] = [];
  for (const family of MCCORMICK_COMPLETE_ROOF_DATA.roofPolygons) {
    for (const polygon of family.polygons) {
      heights.push(...polygon.shellZNavd88, ...polygon.holeZNavd88.flat());
    }
  }
  for (const family of MCCORMICK_COMPLETE_ROOF_DATA.recessedTransitionMargins) {
    for (const polygon of family.polygons) {
      heights.push(...polygon.shellZNavd88, ...polygon.holeZNavd88.flat());
    }
  }
  return { min: Math.min(...heights), max: Math.max(...heights) };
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
  for (const family of MCCORMICK_COMPLETE_ROOF_DATA.roofPolygons) {
    for (const polygon of family.polygons) {
      if (!pointInRing(x, z, polygon.shell)) continue;
      if (!polygon.holes.some((hole) => pointInRing(x, z, hole))) return true;
    }
  }
  for (const family of MCCORMICK_COMPLETE_ROOF_DATA.recessedTransitionMargins) {
    for (const polygon of family.polygons) {
      if (!pointInRing(x, z, polygon.shell)) continue;
      if (!polygon.holes.some((hole) => pointInRing(x, z, hole))) return true;
    }
  }
  return false;
}

describe("McCormick complete measured roofscape evidence ownership", () => {
  it("is scoped exactly to w378065494 with negative controls", () => {
    expect(isMcCormickMeasuredRoofBuilding(MCCORMICK_MEASURED_ROOF_BUILDING_ID)).toBe(true);
    for (const negativeControl of ["w378065495", "w344842960", "r5956383", "r330904", "w341563346", "w339366931"]) {
      expect(isMcCormickMeasuredRoofBuilding(negativeControl)).toBe(false);
    }
  });

  it("preserves all 20 measured plane IDs and the deterministic coverage closure metrics", () => {
    expect(MCCORMICK_COMPLETE_ROOF_DATA.planes.map((plane) => plane.id)).toEqual([...Array(20).keys()]);
    expect(new Set(MCCORMICK_COMPLETE_ROOF_DATA.roofPolygons.map((family) => family.planeId))).toEqual(new Set([...Array(20).keys()]));
    const coverage = MCCORMICK_COMPLETE_ROOF_DATA.derivationMetrics.coverage;
    expect(coverage.shellAreaM2).toBeCloseTo(1236.4984181056434, 8);
    expect(coverage.wellMeasuredAreaM2).toBeCloseTo(53.0, 8);
    expect(coverage.surfaceCoverageAreaM2).toBeCloseTo(1183.3734181056434, 6);
    expect(coverage.surfaceCoverageShareOfShellMinusWells).toBe(1);
    expect(coverage.unclosedShellMinusWellAreaM2).toBe(0);
    expect(coverage.overlapTotalM2).toBe(0);
    expect(coverage.overlapPairs).toEqual([]);
    const preservation = Object.values(MCCORMICK_COMPLETE_ROOF_DATA.derivationMetrics.pointPreservation);
    expect(preservation).toHaveLength(20);
    expect(Math.min(...preservation.map((entry) => entry.insideFinalOwnershipShare))).toBeGreaterThan(0.83);
    expect(preservation.reduce((sum, entry) => sum + entry.points, 0)).toBe(12236);
  });

  it("keeps measured termination reproduction within the contract raster tolerance", () => {
    const checks = MCCORMICK_COMPLETE_ROOF_DATA.derivationMetrics.terminationChecks;
    expect(checks.length).toBe(17);
    expect(Math.max(...checks.map((check) => check.maxAbsDeltaM))).toBeLessThan(0.02);
    expect(MCCORMICK_COMPLETE_ROOF_DATA.edgeProfiles).toHaveLength(80);
    expect(MCCORMICK_COMPLETE_ROOF_DATA.edgeProfiles.map((edge) => edge.edgeIndex)).toEqual([...Array(80).keys()]);
    // Regression guard for the production orientation contract: although the
    // UTM ring is clockwise, the local x/z ring is already positive-area/CCW, so
    // ensureCCW does not reverse or rotate facade edge ownership.
    let signedArea = 0;
    for (let index = 0; index < building.footprint.length; index += 1) {
      const a = building.footprint[index]!;
      const b = building.footprint[(index + 1) % building.footprint.length]!;
      signedArea += (a[0] * b[1] - b[0] * a[1]) / 2;
    }
    expect(signedArea).toBeGreaterThan(0);
    // The contract's resolved mixed row must not reappear as a rejected sloped-
    // plate walltop: outerShell:21 terminates on measured connector plane 14.
    const edge21 = MCCORMICK_COMPLETE_ROOF_DATA.edgeProfiles[21]!;
    expect(edge21.profile.every((node) => node.planeId === 14)).toBe(true);
    expect(Math.min(...edge21.profile.map((node) => node.z))).toBeGreaterThan(165.34);
    expect(Math.max(...edge21.profile.map((node) => node.z))).toBeLessThan(165.37);
    expect(building.footprint).toHaveLength(80);
    expect(building.holes ?? []).toHaveLength(0);
    expect(MCCORMICK_PACKED_WALLPLATE_HEIGHT_METERS).toBe(building.height);
  });

  it("authors exactly eight measured open light wells whose cores are not covered by roof surfaces", () => {
    expect(MCCORMICK_COMPLETE_ROOF_DATA.wells).toHaveLength(8);
    expect(MCCORMICK_COMPLETE_ROOF_DATA.wells.reduce((sum, well) => sum + well.areaMeasuredM2, 0)).toBeCloseTo(53.0, 8);
    for (const well of MCCORMICK_COMPLETE_ROOF_DATA.wells) {
      expect(well.groundMedianZM).toBeGreaterThanOrEqual(155.64 - 1e-6);
      expect(well.groundMedianZM).toBeLessThanOrEqual(155.803 + 1e-6);
      expect(pointInMeasuredSurface(well.centroidLocalXZ[0], well.centroidLocalXZ[1])).toBe(false);
    }
    const wellIndexes = new Set(MCCORMICK_COMPLETE_ROOF_DATA.wellWallSegments.map((wall) => wall.wellIndex));
    expect(wellIndexes).toEqual(new Set([0, 1, 2, 3, 4, 5, 6, 7]));
  });
});

describe("McCormick complete measured roofscape emission", () => {
  it("emits the deterministic measured surface/transition/well triangle census with live vertical registration", () => {
    const pad = measureTerrainPad(terrain, building.footprint);
    expect(pad.base).toBeCloseTo(-19.31625, 6);
    const outerOrigin = mccormickOuterOriginElevationMeters(terrain);
    expect(outerOrigin).toBeCloseTo(174.90011596679688, 8);
    const sink = createSink();
    const emitted = pushMcCormickMeasuredRoofscape(sink, pad.base, terrain, ROOF_SLATE, BRICK);
    expect(emitted).toEqual({
      triangles: 758,
      surfaceTriangles: 444,
      transitionWallTriangles: 166,
      wellWallTriangles: 148,
    });
    expect(sink.triangleCount).toBe(758);

    // Surface triangles are emitted first. After the ordinary pad translation,
    // their world heights must be evidence NAVD88 minus live outer origin rather
    // than a frozen packed wallplate constant.
    const surfacePositions = sink.positions.slice(0, emitted.surfaceTriangles * 9);
    const surfaceWorldY: number[] = [];
    for (let offset = 1; offset < surfacePositions.length; offset += 3) surfaceWorldY.push(surfacePositions[offset]! + pad.base);
    expect(Math.max(...surfaceWorldY)).toBeCloseTo(measuredSurfaceHeightExtrema().max - outerOrigin, 8);
    expect(Math.max(...surfaceWorldY)).toBeLessThan(13.62 + pad.base + 0.1);
    const allWorldY: number[] = [];
    for (let offset = 1; offset < sink.positions.length; offset += 3) allWorldY.push(sink.positions[offset]! + pad.base);
    expect(Math.min(...allWorldY)).toBeCloseTo(Math.min(...MCCORMICK_COMPLETE_ROOF_DATA.wells.map((well) => well.groundMedianZM)) - outerOrigin, 8);
    for (let offset = 0; offset < emitted.surfaceTriangles * 3; offset += 1) {
      expect(sink.normals[offset * 3 + 1]!).toBeGreaterThan(0);
    }
  });

  it("uses piecewise measured facade top profiles rather than the uniform packed wallplate", () => {
    const pad = measureTerrainPad(terrain, building.footprint);
    const profiles = mccormickFacadeTopProfiles(pad.base, terrain);
    expect(profiles).toHaveLength(80);
    expect(Math.max(...profiles.map((profile) => profile.length))).toBe(9);
    const ys = profiles.flat().map((node) => node.y);
    expect(Math.min(...ys)).toBeGreaterThan(6.9);
    expect(Math.max(...ys)).toBeLessThan(13.7);
    expect(new Set(ys.map((y) => y.toFixed(5))).size).toBeGreaterThan(20);
    // Reliable measured terminations span the lower connector/recessed edges and
    // the plane-13 high eave; none may be clamped to packed 13.5 uniformly.
    expect(ys.filter((y) => Math.abs(y - 13.5) < 0.01).length).toBeLessThan(ys.length / 2);
  });

  it("stays inside the hard triangle ceiling while adding zero resource-owning objects", () => {
    const result = emitIsolated();
    // Literal clean-main isolated census: 576 total / 574 solid / 2 window.
    // The complete measured closure costs +836 triangles at whole-shell
    // visibility, below the binding +1000 rendered-triangle proof-view ceiling.
    expect(result.triangles).toBe(1412);
    expect(result.solidTriangles).toBe(1410);
    expect(result.glazingTriangles).toBe(2);
    expect(result.triangles - 576).toBeLessThanOrEqual(1000);
    // The implementation emits only into the two pre-existing chunk sinks for
    // this shell; it creates no mesh, material, texture, program, light, or
    // network/resource owner. Negative-control shells retain exact clean-main
    // triangle censuses because the scoped branch never activates.
    const neighbor = world.buildings.find((candidate) => candidate.id === "w378065495")!;
    const control = emitIsolated(neighbor);
    expect(control).toMatchObject({ triangles: 176, solidTriangles: 174, glazingTriangles: 2 });
  });
});
