import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createSink } from "../src/game/render/merge";
import { ensureCCW, polygonCentroid } from "../src/game/world/geo";
import {
  MONROE_INTERNAL_WALL_SEGMENT_COUNT,
  MONROE_INTERNAL_WALL_SEGMENTS,
  MONROE_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS,
  MONROE_PROVENANCE_FALLBACK_PAD_BASE_Y,
  MONROE_ROOF_FACES,
  MONROE_ROOF_FACE_COUNT,
  MONROE_ROOF_PLANES,
  MONROE_ROOF_SOURCE_PLANE_IDS,
  MONROE_WALLTOP_KNOT_COUNT,
  MONROE_WALLTOP_TERMINATION_KNOTS,
  createMonroeTerminationProfile,
  pushMonroeInternalRoofWalls,
  pushMonroeMeasuredRoofscape,
} from "../src/game/world/monroe-measured-roof";
import type { Vec2, WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const building = world.buildings.find((candidate) => candidate.id === "r4167951")!;
const [cx, cz] = polygonCentroid(building.footprint);
const outer = building.footprint.map(([x, z]): Vec2 => [x - cx, z - cz]);
const courtyard = building.holes![0]!.map(([x, z]): Vec2 => [x - cx, z - cz]);

function ringArea(ring: readonly Vec2[]): number {
  let sum = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index]!;
    const b = ring[(index + 1) % ring.length]!;
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) / 2;
}

function faceArea(shell: readonly (readonly number[])[], holes: readonly (readonly (readonly number[])[])[]): number {
  return ringArea(shell as readonly Vec2[]) - holes.reduce((sum, hole) => sum + ringArea(hole as readonly Vec2[]), 0);
}

function pointInRing(point: readonly [number, number], ring: readonly (readonly number[])[]): boolean {
  let inside = false;
  const [x, z] = point;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, zi] = ring[i]!;
    const [xj, zj] = ring[j]!;
    if ((zi! > z) !== (zj! > z) && x < ((xj! - xi!) * (z - zi!)) / (zj! - zi!) + xi!) inside = !inside;
  }
  return inside;
}

describe("James Monroe Hall measured lidar roofscape", () => {
  it("preserves the exact measured plane registrations and contract census", () => {
    expect(MONROE_ROOF_PLANES).toHaveLength(32);
    expect(MONROE_ROOF_FACES).toHaveLength(MONROE_ROOF_FACE_COUNT);
    expect(MONROE_ROOF_FACE_COUNT).toBe(43);
    expect(MONROE_WALLTOP_TERMINATION_KNOTS).toHaveLength(MONROE_WALLTOP_KNOT_COUNT);
    expect(MONROE_WALLTOP_KNOT_COUNT).toBe(98);
    expect(MONROE_INTERNAL_WALL_SEGMENTS).toHaveLength(MONROE_INTERNAL_WALL_SEGMENT_COUNT);
    expect(MONROE_INTERNAL_WALL_SEGMENT_COUNT).toBe(62);

    const plane0 = MONROE_ROOF_PLANES[0]!;
    expect(plane0.a).toBeCloseTo(-0.4614553738, 10);
    expect(plane0.b).toBeCloseTo(-0.1974655787, 10);
    expect(plane0.c).toBeCloseTo(77.7461278834, 8);
    expect(MONROE_ROOF_PLANES[8]!.slopeDeg).toBeLessThan(0.2);
    expect(MONROE_ROOF_PLANES[9]!.slopeDeg).toBeLessThan(0.2);
    expect(MONROE_ROOF_SOURCE_PLANE_IDS).toContain(8);
    expect(MONROE_ROOF_SOURCE_PLANE_IDS).toContain(9);
    expect(MONROE_ROOF_SOURCE_PLANE_IDS).not.toContain(28);
    expect(MONROE_ROOF_SOURCE_PLANE_IDS).not.toContain(29);
    expect(MONROE_ROOF_SOURCE_PLANE_IDS).not.toContain(30);
  });

  it("covers the net shell while leaving the courtyard void open", () => {
    const generatedArea = MONROE_ROOF_FACES.reduce((sum, face) => sum + faceArea(face.shell, face.holes), 0);
    const netShellArea = ringArea(outer) - ringArea(courtyard);
    expect(generatedArea / netShellArea).toBeCloseTo(1, 5);

    let courtyardX = 0;
    let courtyardZ = 0;
    for (const point of courtyard) {
      courtyardX += point[0] / courtyard.length;
      courtyardZ += point[1] / courtyard.length;
    }
    const center: readonly [number, number] = [courtyardX + cx, courtyardZ + cz];
    expect(pointInRing(center, courtyard.map(([x, z]) => [x + cx, z + cz]))).toBe(true);
    for (const face of MONROE_ROOF_FACES) {
      expect(pointInRing(center, face.shell)).toBe(false);
    }
  });

  it("reproduces the measured multi-level walltop termination instead of a uniform wallplate", () => {
    const outerProfile = createMonroeTerminationProfile(ensureCCW(outer), "outerShell", cx, cz);
    const courtyardProfile = createMonroeTerminationProfile(ensureCCW(courtyard), "courtyardRing", cx, cz);
    expect(outerProfile.minimumY).toBeCloseTo(6.9552, 4);
    expect(outerProfile.maximumY).toBeCloseTo(11.0415, 4);
    expect(courtyardProfile.minimumY).toBeCloseTo(4.471, 4);
    expect(courtyardProfile.maximumY).toBeCloseTo(10.7956, 4);
    expect(outerProfile.measuredKnotCount).toBeGreaterThan(40);
    expect(courtyardProfile.measuredKnotCount).toBe(8);
    expect(outerProfile.maximumProjectionErrorMeters).toBeLessThan(0.65);
    expect(courtyardProfile.maximumProjectionErrorMeters).toBeLessThan(0.65);
  });

  it("emits deterministic roof and transition triangles with live vertical registration", () => {
    const sink = createSink();
    const roofTriangles = pushMonroeMeasuredRoofscape(
      sink,
      cx,
      cz,
      MONROE_PROVENANCE_FALLBACK_PAD_BASE_Y,
      MONROE_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS,
      0x667788,
    );
    const wallTriangles = pushMonroeInternalRoofWalls(
      sink,
      cx,
      cz,
      MONROE_PROVENANCE_FALLBACK_PAD_BASE_Y,
      MONROE_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS,
      0x443322,
    );
    expect(roofTriangles).toBe(343);
    expect(wallTriangles).toBe(70);
    expect(sink.triangleCount).toBe(413);

    const shifted = createSink();
    pushMonroeMeasuredRoofscape(
      shifted,
      cx,
      cz,
      MONROE_PROVENANCE_FALLBACK_PAD_BASE_Y + 0.4,
      MONROE_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS + 1.0,
      0x667788,
    );
    expect(shifted.positions[1]).toBeCloseTo((sink.positions[1] ?? 0) - 1.4, 6);
    expect(shifted.positions[0]).toBeCloseTo(sink.positions[0] ?? 0, 6);
    expect(shifted.positions[2]).toBeCloseTo(sink.positions[2] ?? 0, 6);
  });
});
