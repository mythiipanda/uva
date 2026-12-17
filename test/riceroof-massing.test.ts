import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createSink } from "../src/game/render/merge";
import { ensureCCW, polygonCentroid } from "../src/game/world/geo";
import {
  RICE_MEASURED_ROOF_BUILDING_ID,
  createRiceTerminationProfile,
  isRiceMeasuredRoofBuilding,
  pushRiceMeasuredRoofscape,
  riceMeasuredPlaneById,
  riceOuterOriginElevationMeters,
} from "../src/game/world/riceroof-massing";
import { RICE_MEASURED_ROOF_DATA } from "../src/game/world/riceroof-data";
import { createTerrainSampler, measureTerrainPad } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const rice = world.buildings.find((building) => building.id === RICE_MEASURED_ROOF_BUILDING_ID)!;

function measuredContext() {
  const terrain = createTerrainSampler(world.terrain);
  const pad = measureTerrainPad(terrain, rice.footprint);
  const [cx, cz] = polygonCentroid(rice.footprint);
  const ring = ensureCCW(rice.footprint).map(([x, z]): [number, number] => [x - cx, z - cz]);
  return { terrain, pad, cx, cz, ring };
}

function ringArea(ring: readonly (readonly number[])[]): number {
  let area = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index]!;
    const b = ring[(index + 1) % ring.length]!;
    area += a[0]! * b[1]! - b[0]! * a[1]!;
  }
  return area / 2;
}

function polygonArea(shell: readonly (readonly number[])[], holes: readonly (readonly (readonly number[])[])[]): number {
  return Math.abs(ringArea(shell)) - holes.reduce((sum, hole) => sum + Math.abs(ringArea(hole)), 0);
}

function pointInRing(point: readonly [number, number], ring: readonly (readonly number[])[]): boolean {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const a = ring[index]!;
    const b = ring[previous]!;
    const intersects = (a[1]! > point[1]) !== (b[1]! > point[1])
      && point[0] < ((b[0]! - a[0]!) * (point[1] - a[1]!)) / (b[1]! - a[1]!) + a[0]!;
    if (intersects) inside = !inside;
  }
  return inside;
}

function pointInMeasuredPolygon(point: readonly [number, number], polygon: { shell: readonly (readonly number[])[]; holes: readonly (readonly (readonly number[])[])[] }): boolean {
  if (!pointInRing(point, polygon.shell)) return false;
  return !polygon.holes.some((hole) => pointInRing(point, hole));
}

function slopeDegrees(ring: readonly (readonly number[])[]): number {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const current = ring[index]!;
    const next = ring[(index + 1) % ring.length]!;
    nx += (current[1]! - next[1]!) * (current[2]! + next[2]!);
    ny += (current[2]! - next[2]!) * (current[0]! + next[0]!);
    nz += (current[0]! - next[0]!) * (current[1]! + next[1]!);
  }
  const length = Math.hypot(nx, ny, nz) || 1;
  return (Math.acos(Math.abs(ny / length)) * 180) / Math.PI;
}

describe("R5RICEROOF1 measured Rice roofscape ownership", () => {
  it("owns exactly Rice Hall and no neighboring negative-control shell", () => {
    expect(isRiceMeasuredRoofBuilding("w44528406")).toBe(true);
    for (const id of ["w976402368", "w44528141", "w44528176", "w44528295", "w44528558"]) {
      expect(isRiceMeasuredRoofBuilding(id)).toBe(false);
    }
  });

  it("preserves the measured major plane equations and multi-system semantics", () => {
    const expected: Record<number, { z: number; slope: number; rmse: number }> = {
      0: { z: 191.4945, slope: 22.591, rmse: 0.04989 },
      1: { z: 194.0583, slope: 0.189, rmse: 0.0383 },
      2: { z: 189.3, slope: 0.124, rmse: 0.07681 },
      4: { z: 191.8149, slope: 22.672, rmse: 0.03588 },
      5: { z: 191.3227, slope: 22.541, rmse: 0.03334 },
      6: { z: 191.4603, slope: 23.792, rmse: 0.0857 },
      7: { z: 192.0184, slope: 4.384, rmse: 0.02483 },
      8: { z: 194.7921, slope: 1.318, rmse: 0.02703 },
    };
    for (const [planeIdText, expectation] of Object.entries(expected)) {
      const plane = riceMeasuredPlaneById(Number(planeIdText));
      expect(plane).toBeTruthy();
      expect(plane!.zAtCentroidM).toBeCloseTo(expectation.z, 4);
      expect(plane!.slopeDeg).toBeCloseTo(expectation.slope, 3);
      expect(plane!.fitRmseM).toBeCloseTo(expectation.rmse, 5);
    }
    for (const family of RICE_MEASURED_ROOF_DATA.surfaceFamilies) {
      const plane = riceMeasuredPlaneById(family.planeId)!;
      const ring3d = family.polygons[0]!.shell.map(([x, z], index): [number, number, number] => [x, family.polygons[0]!.shellZNavd88[index]!, z]);
      expect(Math.abs(slopeDegrees(ring3d) - plane.slopeDeg), `plane ${family.planeId} normal`).toBeLessThanOrEqual(0.5);
    }
    const kinds = new Map(RICE_MEASURED_ROOF_DATA.surfaceFamilies.map((family) => [family.planeId, family.kind]));
    expect(kinds.get(2)).toBe("lower-membrane");
    for (const planeId of [0, 4, 5, 6] as const) expect(kinds.get(planeId)).toBe("tilted-canopy");
    for (const planeId of [1, 7, 8] as const) expect(kinds.get(planeId)).toBe("upper-deck-cap");
  });

  it("keeps plane4 as a gapped canopy field rather than a continuous structural sheet", () => {
    const plane4 = RICE_MEASURED_ROOF_DATA.surfaceFamilies.find((family) => family.planeId === 4)!;
    const area = plane4.polygons.reduce((sum, polygon) => sum + polygonArea(polygon.shell, polygon.holes), 0);
    expect(area).toBeGreaterThan(180);
    expect(area).toBeLessThan(372.554 * 0.65);
    expect(plane4.polygons.reduce((sum, polygon) => sum + polygon.shell.length, 0)).toBeGreaterThanOrEqual(20);
    const plane8 = RICE_MEASURED_ROOF_DATA.surfaceFamilies.find((family) => family.planeId === 8)!;
    expect(plane8.polygons).toHaveLength(1);
  });

  it("leaves the measured northeast open court unroofed in every production surface family", () => {
    const openSamples: Array<[number, number]> = [
      [-634.6662, 434.7531], [-634.586, 431.746], [-631.6718, 434.8337],
      [-628.6774, 434.9142], [-625.7632, 438.0018], [-625.683, 434.9947],
      [-622.7688, 438.0824], [-619.8546, 441.17], [-619.7744, 438.1629],
      [-627.0754, 435.9535],
    ];
    for (const family of RICE_MEASURED_ROOF_DATA.surfaceFamilies) {
      for (const polygon of family.polygons) {
        for (const openSample of openSamples) {
          expect(pointInMeasuredPolygon(openSample, polygon), `plane ${family.planeId} covers open court`).toBe(false);
        }
      }
    }
    expect(RICE_MEASURED_ROOF_DATA.courtWallSegments).toHaveLength(3);
    for (const wall of RICE_MEASURED_ROOF_DATA.courtWallSegments) {
      expect(wall.bottomZ1).toBeCloseTo(172.05, 4);
      expect(wall.topZ1).toBeGreaterThan(189);
    }
  });

  it("emits deterministic measured surfaces and wall-backed transitions into the existing solid sink", () => {
    const { terrain, pad, cx, cz } = measuredContext();
    const sink = createSink();
    const emitted = pushRiceMeasuredRoofscape(sink, cx, cz, pad.base, terrain, 0xbdb9ad, 0x565d62, 0xbdb9ad, 0x34383d, 0x7a3f32);
    expect(emitted).toEqual({
      triangles: 268,
      surfaceTriangles: 162,
      transitionWallTriangles: 100,
      courtClosureTriangles: 6,
    });
    expect(sink.triangleCount).toBe(268);
    expect(emitted.triangles).toBeLessThanOrEqual(400);
    for (const wall of RICE_MEASURED_ROOF_DATA.wallSegments) {
      expect(wall.verticalSeparationM).toBeGreaterThanOrEqual(0.32);
      expect(Math.min(wall.topZ1, wall.topZ2)).toBeGreaterThan(Math.max(wall.bottomZ1, wall.bottomZ2));
    }
  });

  it("registers measured heights from live terrain provenance rather than a frozen pad constant", () => {
    const { terrain, pad } = measuredContext();
    expect(riceOuterOriginElevationMeters(terrain)).toBeCloseTo(174.90011596679688, 8);
    expect(pad.base).toBeCloseTo(-7.362666666666668, 8);
    expect(riceOuterOriginElevationMeters(terrain) + pad.base).toBeCloseTo(167.53744930013022, 8);
  });

  it("samples reliable piecewise walltop knots exactly and lower-treats only unresolved/open edges", () => {
    const { terrain, pad, cx, cz, ring } = measuredContext();
    const fallbackY = 16.7;
    const profile = createRiceTerminationProfile(ring, cx, cz, pad.base, terrain, fallbackY);
    expect(profile.measuredKnotCount).toBe(26);
    expect(profile.minimumY).toBeCloseTo(21.1151507, 5);
    expect(profile.maximumY).toBeCloseTo(24.2853507, 5);
    const datum = riceOuterOriginElevationMeters(terrain) + pad.base;
    let maximumKnotError = 0;
    let plane7InsertionError = Infinity;
    for (const knot of RICE_MEASURED_ROOF_DATA.terminationKnots) {
      const sampled = profile.heightAtPoint([knot.x - cx, knot.z - cz]);
      const error = Math.abs(sampled - (knot.zNavd88 - datum));
      maximumKnotError = Math.max(maximumKnotError, error);
      if (knot.planeId === 7) plane7InsertionError = Math.min(plane7InsertionError, error);
    }
    expect(maximumKnotError).toBeLessThanOrEqual(0.1);
    expect(plane7InsertionError).toBeLessThanOrEqual(0.1);
    const originalEdge12Midpoint: [number, number] = [
      ((rice.footprint[12]![0] + rice.footprint[13]![0]) / 2) - cx,
      ((rice.footprint[12]![1] + rice.footprint[13]![1]) / 2) - cz,
    ];
    expect(profile.heightAtPoint(originalEdge12Midpoint)).toBeCloseTo(fallbackY, 5);
  });
});
