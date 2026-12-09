import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createCollisionSystem } from "../src/game/world/collision";
import { axisPoint, lawnAxis } from "../src/game/world/lawn";
import {
  buildLawnSection,
  colonnadeColumnPositions,
  HABS_LAWN_TERRACE_FALLS,
  isCentralLawnColonnadeRoofMass,
  LAWN_COLONNADE_COLUMN_SPACING_METERS,
  ROTUNDA_STAIR,
  terraceSegmentElevations,
} from "../src/game/world/lawn-section";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import { isUpperLawnClearZone, treePlacement } from "../src/game/world/tree-evidence";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const terrain = createTerrainSampler(world.terrain);
const axis = lawnAxis(world)!;
const section = buildLawnSection(world, terrain)!;

function sampleAt(t: number, l = 0): number {
  const point = axisPoint(axis, t, l);
  return terrain.sampleHeight(point[0], point[1]);
}

function collisionGroundAt(t: number, l = 0, fromY = 5): number {
  const point = axisPoint(axis, t, l);
  const collision = createCollisionSystem(world);
  const ground = collision.raycastDown(point[0], point[1], fromY);
  collision.dispose();
  if (ground === null) throw new Error("expected collision ground");
  return ground;
}

describe("Academical Village physical section model", () => {
  it("uses the documented fifteen-step south portico sequence and ties it to the upper Lawn walk", () => {
    expect(section.rotunda.stepCount).toBe(15);
    expect(section.rotunda.stepWidth).toBeCloseTo(17.1, 5);
    expect(section.rotunda.stairDepth).toBeCloseTo(8.4, 5);
    expect(section.rotunda.treadDepth).toBeCloseTo(0.56, 5);
    expect(section.rotunda.riserHeight).toBeCloseTo(2.1 / 15, 5);
    expect(section.rotunda.stairBottomT).toBeCloseTo(24, 5);
    expect(section.rotunda.bottomElevation).toBeCloseTo(sampleAt(24), 5);
    expect(section.rotunda.platformElevation - section.rotunda.bottomElevation).toBeCloseTo(2.1, 5);
    expect(ROTUNDA_STAIR.count).toBe(15);
  });

  it("keeps the measured long section descending southward in terrace-scale increments", () => {
    const upper = sampleAt(50);
    const firstLower = sampleAt(110);
    const middle = sampleAt(205);
    const lower = sampleAt(270);
    expect(upper).toBeGreaterThan(1.2);
    expect(firstLower).toBeLessThan(0.4);
    expect(middle).toBeLessThan(-0.9);
    expect(lower).toBeLessThan(-3.8);
    expect(upper - lower).toBeGreaterThan(5.2);
    expect(upper - firstLower).toBeGreaterThan(0.8);
    expect(firstLower - middle).toBeGreaterThan(0.8);
    expect(middle - lower).toBeGreaterThan(1.5);
  });

  it("encodes evidence-separated retaining edges with measured longitudinal circulation gaps", () => {
    expect(section.terraceEdges.map((edge) => edge.t)).toEqual([103, 171, 213, 244]);
    expect(section.terraceEdges.map((edge) => edge.evidenceClass)).toEqual([
      "measured-habs",
      "measured-habs",
      "derived-terrain",
      "derived-terrain",
    ]);
    expect(section.terraceEdges[0]!.wallHeight).toBeCloseTo(HABS_LAWN_TERRACE_FALLS.firstMeters, 5);
    expect(section.terraceEdges[1]!.wallHeight).toBeCloseTo(HABS_LAWN_TERRACE_FALLS.secondMeters, 5);
    expect(section.terraceEdges[0]!.wallHeight).not.toBeCloseTo(section.terraceEdges[1]!.wallHeight, 3);
    expect(section.terraceEdges[0]!.wallHeight).toBeCloseTo(0.889, 5);
    expect(section.terraceEdges[1]!.wallHeight).toBeCloseTo(1.1684, 5);
    expect(section.terraceEdges[2]!.habsFallMeters).toBeUndefined();
    expect(section.terraceEdges[3]!.habsFallMeters).toBeUndefined();
    expect(new Set(section.terraceEdges.map((edge) => edge.wallHeight.toFixed(4))).size).toBeGreaterThanOrEqual(3);
    for (const edge of section.terraceEdges) expect(edge.gaps.length).toBeGreaterThanOrEqual(1);
    expect(section.terraceEdges[0]!.gaps.length).toBe(2);
    expect(section.terraceEdges[1]!.gaps.length).toBe(2);
    expect(section.terraceEdges[0]!.gaps.some((gap) => gap.centerL < -20)).toBe(true);
    expect(section.terraceEdges[0]!.gaps.some((gap) => gap.centerL > 20)).toBe(true);
  });

  it("validates HABS falls against broad terrain panels without forcing exact drops into local stair throats", () => {
    const first = section.terraceEdges[0]!;
    const second = section.terraceEdges[1]!;
    expect(first.terrainPanelDropMeters).toBeCloseTo(first.habsFallMeters!, 1);
    // The second break is present but spread by the measured heightfield; this
    // is why the exact 46-inch HABS fall remains a section target while local
    // walking surfaces are anchored to terrain instead of being buried.
    expect(second.terrainPanelDropMeters!).toBeGreaterThan(0.95);
    expect(second.terrainPanelDropMeters!).toBeLessThan(second.habsFallMeters!);

    const firstElevations = terraceSegmentElevations(section, first, -1, 1, terrain);
    const secondElevations = terraceSegmentElevations(section, second, -1, 1, terrain);
    expect(firstElevations.bottom).toBeCloseTo(firstElevations.lower - 0.18, 5);
    expect(secondElevations.drop).toBeLessThan(0.2);
    expect(secondElevations.bottom).toBeCloseTo(secondElevations.lower - 0.18, 5);
    expect(secondElevations.crown).toBeGreaterThan(secondElevations.upper);
  });

  it("keeps the immediate upper Rotunda vista clear without stripping the lower Lawn rows", () => {
    const upper = world.points.find((point) => point.id === "n3465755520")!;
    const lower = world.points.find((point) => point.id === "n3465657226")!;
    const upperPlacement = treePlacement(upper);
    const lowerPlacement = treePlacement(lower);
    expect(isUpperLawnClearZone(axis, upperPlacement.x, upperPlacement.z)).toBe(true);
    expect(isUpperLawnClearZone(axis, lowerPlacement.x, lowerPlacement.z)).toBe(false);
  });

  it("derives continuous covered-walk centerlines from the surviving longitudinal footways", () => {
    expect(section.colonnadePaths[-1]?.id).toBe("w267801594");
    expect(section.colonnadePaths[1]?.id).toBe("w267801599");
    const westColumns = colonnadeColumnPositions(section, -1);
    const eastColumns = colonnadeColumnPositions(section, 1);
    expect(westColumns).toHaveLength(56);
    expect(eastColumns).toHaveLength(59);
    expect(westColumns[1]!.t - westColumns[0]!.t).toBeCloseTo(LAWN_COLONNADE_COLUMN_SPACING_METERS, 5);
    expect(LAWN_COLONNADE_COLUMN_SPACING_METERS).toBeCloseTo(1.92, 5);
    expect(westColumns.some((column) => column.t > 89 && column.t < 104)).toBe(false);
    expect(eastColumns.some((column) => column.t > 180 && column.t < 196)).toBe(false);
    expect(isCentralLawnColonnadeRoofMass(world.buildings.find((building) => building.id === "w339379988")!, axis)).toBe(true);
    expect(isCentralLawnColonnadeRoofMass(world.buildings.find((building) => building.id === "w339379991")!, axis)).toBe(false);
    expect(world.buildings.find((building) => building.id === "w339379991")?.height).toBeGreaterThan(7);
  });
});

describe("Academical Village collision and circulation", () => {
  it("makes each Rotunda stair tread a walkable surface in the correct order", () => {
    const collision = createCollisionSystem(world);
    const heights: number[] = [];
    for (let i = 0; i < section.rotunda.stepCount; i += 1) {
      const t = section.rotunda.stairStartT + (i + 0.5) * section.rotunda.treadDepth;
      const point = axisPoint(axis, t, 0);
      const ground = collision.raycastDown(point[0], point[1], section.rotunda.platformElevation + 0.5);
      expect(ground).not.toBeNull();
      if (ground === null) continue;
      heights.push(ground);
      expect(collision.resolveCircle(point[0], point[1], 0.36, ground)).toEqual([]);
    }
    expect(heights[0]).toBeCloseTo(section.rotunda.platformElevation, 3);
    expect(heights[heights.length - 1]).toBeCloseTo(section.rotunda.bottomElevation + section.rotunda.riserHeight, 3);
    for (let i = 1; i < heights.length; i += 1) {
      expect(heights[i]!).toBeLessThan(heights[i - 1]!);
      expect(heights[i - 1]! - heights[i]!).toBeCloseTo(section.rotunda.riserHeight, 3);
    }
    collision.dispose();
  });

  it("blocks the exposed lower face of terrace retaining edges but preserves footway gaps", () => {
    const collision = createCollisionSystem(world);
    const edge = section.terraceEdges[0]!;
    const center = axisPoint(axis, edge.t, 0);
    const lowerCenter = axisPoint(axis, edge.t + 2, 0);
    const lowerFeet = terrain.sampleHeight(lowerCenter[0], lowerCenter[1]);
    expect(collision.resolveCircle(center[0], center[1], 0.36, lowerFeet).length).toBeGreaterThan(0);

    for (const gap of edge.gaps) {
      const point = axisPoint(axis, edge.t, gap.centerL);
      const lower = axisPoint(axis, edge.t + 2, gap.centerL);
      const feet = terrain.sampleHeight(lower[0], lower[1]);
      const hits = collision.resolveCircle(point[0], point[1], 0.36, feet);
      expect(hits.some((hit) => hit.id.startsWith(`${edge.id}#`))).toBe(false);
    }
    collision.dispose();
  });


  it("connects the stair run continuously onto the portico landing", () => {
    const landing = collisionGroundAt(13.5, 0, 5);
    expect(landing).toBeCloseTo(section.rotunda.platformElevation, 3);
  });

  it("keeps the portico platform above the upper Lawn instead of burying the stair bottoms", () => {
    const bottom = collisionGroundAt(section.rotunda.stairBottomT + 0.8, 0, 5);
    const firstTread = collisionGroundAt(section.rotunda.stairStartT + 0.3, 0, 5);
    expect(firstTread - bottom).toBeGreaterThan(1.7);
    expect(firstTread).toBeCloseTo(section.rotunda.platformElevation, 3);
  });
});
