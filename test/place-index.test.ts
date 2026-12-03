import { describe, expect, it } from "vitest";
import { createPlaceIndex, createPlaceResolutionTarget, isMeaningfulPlaceName } from "../src/game/world/place-index";
import type { WorldSnapshot } from "../src/types/world";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";

function namedIndex(world: WorldSnapshot, name: string): number {
  world.names.push(name);
  return world.names.length - 1;
}

function placeWorld(): WorldSnapshot {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: -160, minZ: -160, maxX: 160, maxZ: 160 };
  world.areas.push({
    id: "area-university",
    outline: [[-1000, -180], [1000, -180], [1000, 180], [-1000, 180]],
    kind: "grass",
    nameIndex: namedIndex(world, "University of Virginia"),
  });
  world.areas.push({
    id: "area-green",
    outline: [[-30, -30], [30, -30], [30, 30], [-30, 30]],
    kind: "grass",
    nameIndex: namedIndex(world, "Campus Green"),
  });
  world.buildings.push({
    id: "building-hall",
    footprint: [[0, 0], [20, 0], [20, 20], [0, 20]],
    holes: [[[8, 8], [12, 8], [12, 12], [8, 12]]],
    height: 8,
    kind: "academic",
    roof: "flat",
    material: "brick",
    nameIndex: namedIndex(world, "Example Hall"),
  });
  world.buildings.push({
    id: "building-outlying",
    footprint: [[50, -20], [70, -20], [70, 0], [50, 0]],
    height: 6,
    kind: "academic",
    roof: "flat",
    material: "brick",
    nameIndex: namedIndex(world, "Outlying Hall"),
  });
  world.lines.push({
    id: "line-road",
    points: [[-80, 50], [80, 50]],
    kind: "road",
    width: 8,
    nameIndex: namedIndex(world, "Example Road"),
  });
  world.points.push({
    id: "point-hall-marker",
    position: [5, 5],
    kind: "poi",
    nameIndex: namedIndex(world, "Hall Marker"),
  });
  world.points.push({
    id: "point-statue",
    position: [50, -50],
    kind: "poi",
    nameIndex: namedIndex(world, "Example Statue"),
  });
  return world;
}

describe("spatial place index", () => {
  it("filters placeholder-like and numeric OSM names", () => {
    expect(isMeaningfulPlaceName("The Lawn")).toBe(true);
    expect(isMeaningfulPlaceName("1651")).toBe(false);
    expect(isMeaningfulPlaceName("unknown")).toBe(false);
    expect(isMeaningfulPlaceName(undefined)).toBe(false);
  });

  it("prefers the smallest containing named place", () => {
    const index = createPlaceIndex(placeWorld());
    const result = index.resolve(5, 5);
    expect(result).toMatchObject({ id: "building-hall", name: "Example Hall", contained: true, banner: true });
  });

  it("respects courtyard holes instead of overclaiming building containment", () => {
    const index = createPlaceIndex(placeWorld());
    const result = index.resolve(10, 10);
    expect(result).toMatchObject({ id: "area-green", name: "Campus Green", contained: true });
  });

  it("resolves named circulation geometry as a containing place", () => {
    const index = createPlaceIndex(placeWorld());
    const result = index.resolve(0, 50);
    expect(result).toMatchObject({ id: "line-road", name: "Example Road", contained: true });
  });

  it("falls back to nearby named places outside containing geometry", () => {
    const index = createPlaceIndex(placeWorld());
    const result = index.resolve(74, -10);
    expect(result).toMatchObject({ id: "building-outlying", contained: false });
    expect(result?.distance).toBeGreaterThan(0);
  });

  it("suppresses broad institutional containment when no specific nearby place exists", () => {
    const index = createPlaceIndex(placeWorld());
    expect(index.resolve(0, 140)).toBeNull();
  });

  it("returns null in unnamed empty geography", () => {
    const index = createPlaceIndex(placeWorld());
    expect(index.resolve(-140, 300)).toBeNull();
  });

  it("reuses the caller-provided resolution object for frequent polling", () => {
    const index = createPlaceIndex(placeWorld());
    const target = createPlaceResolutionTarget();
    const first = index.resolve(5, 5, target);
    const second = index.resolve(0, 50, target);
    expect(first).toBe(target);
    expect(second).toBe(target);
    expect(target.name).toBe("Example Road");
  });

  it("does not resolve passageways, hard utility buildings, or numeric buildings as current places", () => {
    const world = emptyWorldSnapshot();
    world.bounds = { minX: -80, minZ: -80, maxX: 80, maxZ: 80 };
    world.areas.push({
      id: "area-green",
      outline: [[-45, -45], [45, -45], [45, 45], [-45, 45]],
      kind: "grass",
      nameIndex: namedIndex(world, "Campus Green"),
    });
    const buildings = [
      { id: "building-portal", x0: -10, x1: 10, kind: "academic" as const, name: "Smith Portal" },
      { id: "building-chiller", x0: 20, x1: 30, kind: "service" as const, name: "South Chiller Plant" },
      { id: "building-numeric", x0: -30, x1: -20, kind: "academic" as const, name: "1515" },
    ];
    for (const building of buildings) {
      world.buildings.push({
        id: building.id,
        footprint: [[building.x0, -10], [building.x1, -10], [building.x1, 10], [building.x0, 10]],
        height: 8,
        kind: building.kind,
        roof: "flat",
        material: "brick",
        nameIndex: namedIndex(world, building.name),
      });
    }

    const index = createPlaceIndex(world);
    for (const x of [0, 25, -25]) {
      expect(index.resolve(x, 0)).toMatchObject({ id: "area-green", name: "Campus Green" });
    }
    expect(world.names).toEqual(expect.arrayContaining(["Smith Portal", "South Chiller Plant", "1515"]));
  });
});
