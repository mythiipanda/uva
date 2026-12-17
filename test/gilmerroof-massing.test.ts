import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createSink } from "../src/game/render/merge";
import { ensureCCW, polygonCentroid } from "../src/game/world/geo";
import {
  GILMER_MEASURED_ROOF_BUILDING_ID,
  createGilmerTerminationProfile,
  gilmerOuterOriginElevationMeters,
  isGilmerMeasuredRoofBuilding,
  pushGilmerMeasuredRoofscape,
} from "../src/game/world/gilmerroof-massing";
import { GILMER_COMPLETE_ROOF_DATA } from "../src/game/world/gilmerroof-complete-data";
import { createTerrainSampler, measureTerrainPad } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const gilmer = world.buildings.find((building) => building.id === GILMER_MEASURED_ROOF_BUILDING_ID)!;

function measuredContext() {
  const terrain = createTerrainSampler(world.terrain);
  const pad = measureTerrainPad(terrain, gilmer.footprint);
  const [cx, cz] = polygonCentroid(gilmer.footprint);
  const ring = ensureCCW(gilmer.footprint).map(([x, z]): [number, number] => [x - cx, z - cz]);
  return { terrain, pad, cx, cz, ring };
}

describe("R5GILMERROOF1 measured Gilmer roofscape", () => {
  it("owns exactly the measured shell and no neighboring negative-control building", () => {
    expect(isGilmerMeasuredRoofBuilding("w44528558")).toBe(true);
    for (const id of ["w44528583", "w44528141", "w44528176", "w378065494", "w44528559"]) {
      expect(isGilmerMeasuredRoofBuilding(id)).toBe(false);
    }
  });

  it("preserves measured plane families and wall-backed vertical separation in the production data", () => {
    expect(GILMER_COMPLETE_ROOF_DATA.planes).toHaveLength(35);
    expect(GILMER_COMPLETE_ROOF_DATA.membranePolygons.length).toBe(12);
    expect(GILMER_COMPLETE_ROOF_DATA.capPolygons.length).toBeGreaterThanOrEqual(20);
    expect(GILMER_COMPLETE_ROOF_DATA.wallSegments).toHaveLength(297);
    for (const wall of GILMER_COMPLETE_ROOF_DATA.wallSegments) {
      expect(wall.verticalSeparationM).toBeGreaterThanOrEqual(0.12);
      expect(Math.min(wall.topZ1, wall.topZ2)).toBeGreaterThan(Math.max(wall.bottomZ1, wall.bottomZ2));
      expect(wall.lengthM).toBeGreaterThanOrEqual(0.35);
    }
    const membraneIds = new Set(GILMER_COMPLETE_ROOF_DATA.membranePolygons.map((plane) => plane.familyId));
    const majorMembraneSlopes = GILMER_COMPLETE_ROOF_DATA.planes
      .filter((plane) => membraneIds.has(plane.familyId) && plane.pointCount > 1000)
      .map((plane) => plane.slopeDeg);
    expect(Math.max(...majorMembraneSlopes)).toBeLessThan(1.5);
    expect(Math.min(...GILMER_COMPLETE_ROOF_DATA.planes.map((plane) => plane.fitRmseM))).toBeGreaterThan(0);
    const planeByFamily = new Map(GILMER_COMPLETE_ROOF_DATA.planes.map((plane) => [plane.familyId, plane]));
    expect(planeByFamily.get(13)).toMatchObject({ zAtCentroidM: 179.6951, slopeDeg: 0.065, fitRmseM: 0.02681 });
    expect(planeByFamily.get(1)).toMatchObject({ zAtCentroidM: 183.6919, slopeDeg: 0.423, fitRmseM: 0.04809 });
    expect(planeByFamily.get(34)).toMatchObject({ zAtCentroidM: 179.2442, slopeDeg: 0.641, fitRmseM: 0.04876 });
  });

  it("emits deterministic measured surfaces and transition walls into the existing solid sink", () => {
    const { terrain, pad, cx, cz } = measuredContext();
    const sink = createSink();
    const emitted = pushGilmerMeasuredRoofscape(sink, cx, cz, pad.base, terrain, 0x34383c, 0x5a342c);
    expect(emitted).toEqual({
      triangles: 1118,
      surfaceTriangles: 524,
      transitionWallTriangles: 594,
    });
    expect(sink.triangleCount).toBe(1118);
  });

  it("registers measured heights from live terrain provenance rather than a frozen pad constant", () => {
    const { terrain, pad } = measuredContext();
    expect(gilmerOuterOriginElevationMeters(terrain)).toBeCloseTo(174.90011596679688, 8);
    expect(pad.base).toBeCloseTo(-0.693, 5);
    expect(gilmerOuterOriginElevationMeters(terrain) + pad.base).toBeCloseTo(174.20711596679686, 8);
  });

  it("samples piecewise measured facade termination and lower-treats only the rejected run", () => {
    const { terrain, pad, cx, cz, ring } = measuredContext();
    const fallbackY = 7.35;
    const profile = createGilmerTerminationProfile(ring, cx, cz, pad.base, terrain, fallbackY);
    expect(profile.measuredKnotCount).toBe(108);
    expect(profile.maximumProjectionErrorMeters).toBeLessThan(0.1);
    expect(profile.minimumY).toBeCloseTo(5.031584, 4);
    expect(profile.maximumY).toBeCloseTo(14.749784, 4);
    expect(profile.heightAtEdge(2, 0.5)).toBeCloseTo(5.5, 2);
    expect(profile.heightAtEdge(42, 0.5)).toBeCloseTo(14.726, 2);
    for (const edgeIndex of [34, 35, 36, 37]) {
      expect(profile.heightAtEdge(edgeIndex, 0.5)).toBeCloseTo(fallbackY, 5);
    }
    expect(profile.heightAtEdge(33, 0.5)).toBeGreaterThan(9);
    expect(profile.heightAtEdge(38, 0.5)).toBeLessThan(5.5);
    const datum = gilmerOuterOriginElevationMeters(terrain) + pad.base;
    let maximumKnotError = 0;
    for (const knot of GILMER_COMPLETE_ROOF_DATA.terminationKnots) {
      const projection = profile.projectPoint([knot.x - cx, knot.z - cz]);
      const sampled = profile.heightAtRingDistance(projection.ringDistanceMeters);
      maximumKnotError = Math.max(maximumKnotError, Math.abs(sampled - (knot.zNavd88 - datum)));
    }
    expect(maximumKnotError).toBeLessThanOrEqual(0.1);
  });
});
