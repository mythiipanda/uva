import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createWorldMaterials } from "../src/game/render/materials";
import { CONCRETE, CONSTRUCTION, GRASS_DARK, PATH_BLEND, PATH_EDGE, SPORTS } from "../src/game/materials/palette";
import { colorRGB, createSink } from "../src/game/render/merge";
import { ChunkBuilder } from "../src/game/world/chunks";
import {
  CONCRETE_EDGE_Y,
  CROSSING_SURFACE_Y,
  CROSSING_PLATE_Y,
  CROSSWALK_PAINT,
  PATH_SURFACE_JOINT_Y,
  ROAD_GUTTER_DROP,
  PAVER_LAWN_TRANSITION,
  PAVER_SURFACE,
  PLAZA_PAVING_JOINT,
  PLAZA_PAVING_JOINT_LIFT,
  pathEdgeColor,
  pathSurfaceColor,
  pathSurfaceJointSpec,
  pushPlazaPavingJointsTo,
  usesConstructedPathEdge,
} from "../src/game/world/hardscape";
import { pushDashedRibbonTo, pushFlatRibbonTo } from "../src/game/world/ribbons";
import { lawnAxis } from "../src/game/world/lawn";
import { buildTerrain, findLawnPanelLayout } from "../src/game/world/terrain";
import type { WorldLine, WorldSnapshot } from "../src/types/world";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";

function baseWorld(): WorldSnapshot {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: -160, minZ: -160, maxX: 160, maxZ: 160 };
  return world;
}

function buildGround(world: WorldSnapshot) {
  const materials = createWorldMaterials();
  const chunks = new ChunkBuilder(1024);
  const terrain = buildTerrain(world, chunks, materials);
  const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });
  return {
    terrain,
    built,
    dispose() {
      built.group.traverse((object) => {
        if (object instanceof THREE.Mesh) object.geometry.dispose();
      });
      terrain.group.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.InstancedMesh) object.geometry.dispose();
      });
      materials.dispose();
    },
  };
}

interface GroundVertex {
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
}

function solidVertices(group: THREE.Group): GroundVertex[] {
  const vertices: GroundVertex[] = [];
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || !object.name.endsWith("-solid")) return;
    const position = object.geometry.getAttribute("position");
    const color = object.geometry.getAttribute("color");
    for (let i = 0; i < position.count; i += 1) {
      vertices.push({
        x: position.getX(i),
        y: position.getY(i),
        z: position.getZ(i),
        r: color.getX(i),
        g: color.getY(i),
        b: color.getZ(i),
      });
    }
  });
  return vertices;
}

function forEachTriangle(positions: ArrayLike<number>, callback: (normalY: number, index: number) => void): void {
  for (let i = 0; i + 8 < positions.length; i += 9) {
    const ax = positions[i]!;
    const az = positions[i + 2]!;
    const bx = positions[i + 3]!;
    const bz = positions[i + 5]!;
    const cx = positions[i + 6]!;
    const cz = positions[i + 8]!;
    const abx = bx - ax;
    const abz = bz - az;
    const acx = cx - ax;
    const acz = cz - az;
    callback(abz * acx - abx * acz, i / 9);
  }
}

function forEachGeometryTriangle(geometry: THREE.BufferGeometry, callback: (normalY: number, index: number) => void): void {
  const positions = geometry.getAttribute("position");
  if (!geometry.index) {
    forEachTriangle(positions.array, callback);
    return;
  }
  const indices = geometry.index.array;
  for (let corner = 0; corner + 2 < indices.length; corner += 3) {
    const a = indices[corner]!;
    const b = indices[corner + 1]!;
    const c = indices[corner + 2]!;
    const abx = positions.getX(b) - positions.getX(a);
    const abz = positions.getZ(b) - positions.getZ(a);
    const acx = positions.getX(c) - positions.getX(a);
    const acz = positions.getZ(c) - positions.getZ(a);
    callback(abz * acx - abx * acz, corner / 3);
  }
}

function verticesAtY(vertices: GroundVertex[], y: number): GroundVertex[] {
  return vertices.filter((vertex) => Math.abs(vertex.y - y) < 0.0002);
}

function colorClose(vertex: GroundVertex, hex: number, tolerance = 0.002): boolean {
  const [r, g, b] = colorRGB(hex);
  return Math.abs(vertex.r - r) < tolerance && Math.abs(vertex.g - g) < tolerance && Math.abs(vertex.b - b) < tolerance;
}

describe("circulation ribbons", () => {
  it("builds joined, upward-facing ribbons without exploding miters or NaNs", () => {
    const sink = createSink();
    pushFlatRibbonTo([[0, 0], [12, 0], [12, 0], [12, 12]], 2, 0.1, 0xffffff, () => sink);

    expect(sink.triangleCount).toBe(4);
    expect(sink.positions.every(Number.isFinite)).toBe(true);
    for (let i = 1; i < sink.normals.length; i += 3) expect(sink.normals[i]).toBe(1);
    forEachTriangle(sink.positions, (normalY) => expect(normalY).toBeGreaterThan(0));
    const xs = sink.positions.filter((_, index) => index % 3 === 0);
    const zs = sink.positions.filter((_, index) => index % 3 === 2);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(-1.001);
    expect(Math.max(...xs)).toBeLessThanOrEqual(13.001);
    expect(Math.min(...zs)).toBeGreaterThanOrEqual(-1.001);
    expect(Math.max(...zs)).toBeLessThanOrEqual(13.001);
  });

  it("keeps every horizontal triangle upward through tight switchback miters", () => {
    const sink = createSink();
    pushFlatRibbonTo(
      [[-480, -76.6], [-476.4, -67.8], [-478.1, -67.1], [-481.5, -75.7]],
      2.5,
      0.078,
      0xffffff,
      () => sink,
    );

    expect(sink.triangleCount).toBe(6);
    expect(sink.positions.every(Number.isFinite)).toBe(true);
    forEachTriangle(sink.positions, (normalY) => expect(normalY).toBeGreaterThan(0));
  });

  it("paces dashed road paint along the measured line and keeps it off way ends", () => {
    const sink = createSink();
    pushDashedRibbonTo([[0, 0], [30, 0]], 0.14, 0.108, 0xffffff, () => sink, 3, 9, 0, 2);

    expect(sink.triangleCount).toBe(6);
    const xs = sink.positions.filter((_, index) => index % 3 === 0);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(2 - 1e-5);
    expect(Math.max(...xs)).toBeLessThanOrEqual(28 + 1e-5);
    forEachTriangle(sink.positions, (normalY) => expect(normalY).toBeGreaterThan(0));
  });
});

describe("ground circulation hierarchy", () => {
  it("layers wide named roads above footpath crossings with restrained data-backed paint", () => {
    const world = baseWorld();
    world.names.push("McCormick Road");
    world.lines.push(
      { id: "wide-road", points: [[-40, 0], [40, 0]], kind: "road", width: 8, nameIndex: 0 },
      { id: "crossing-path", points: [[0, -40], [0, 40]], kind: "path", width: 2 },
    );
    const ground = buildGround(world);
    const vertices = solidVertices(ground.built.group);

    expect(verticesAtY(vertices, 0.048).length).toBeGreaterThan(0);
    expect(verticesAtY(vertices, 0.063).length).toBeGreaterThan(0);
    expect(verticesAtY(vertices, 0.078).length).toBeGreaterThan(0);
    expect(verticesAtY(vertices, 0.093).length).toBeGreaterThan(0);
    expect(verticesAtY(vertices, 0.108).length).toBeGreaterThan(0);
    expect(vertices.some((vertex) => colorClose(vertex, 0xc7b66a))).toBe(true);
    ground.dispose();
  });

  it("withholds curb and center paint from default-width residential and service roads", () => {
    const world = baseWorld();
    world.names.push("Residential Street");
    world.lines.push({ id: "residential-road", points: [[-40, 0], [40, 0]], kind: "road", width: 7, nameIndex: 0 });
    const ground = buildGround(world);
    const vertices = solidVertices(ground.built.group);

    expect(verticesAtY(vertices, 0.093).length).toBeGreaterThan(0);
    expect(verticesAtY(vertices, 0.048)).toHaveLength(0);
    expect(verticesAtY(vertices, 0.108)).toHaveLength(0);
    expect(vertices.some((vertex) => colorClose(vertex, 0xc7b66a))).toBe(false);
    ground.dispose();
  });

  it("does not draw narrow path ribbons through plaza pavement that already carries the surface", () => {
    const world = baseWorld();
    world.areas.push({
      id: "plaza",
      outline: [[-10, -10], [10, -10], [10, 10], [-10, 10]],
      kind: "plaza",
    });
    world.lines.push({ id: "plaza-cut", points: [[-20, 0], [20, 0]], kind: "path", width: 2 });
    const ground = buildGround(world);
    const pathVertices = verticesAtY(solidVertices(ground.built.group), 0.078);

    expect(pathVertices.length).toBeGreaterThan(0);
    expect(pathVertices.some((vertex) => Math.abs(vertex.x) > 12)).toBe(true);
    expect(Math.min(...pathVertices.map((vertex) => Math.abs(vertex.x)))).toBeGreaterThan(9.7);
    ground.dispose();
  });

  it("uses circulation surface evidence for pedestrian material and edge hierarchy", () => {
    const sidewalk: WorldLine = {
      id: "sidewalk",
      points: [[0, 0], [10, 0]],
      kind: "path",
      width: 2,
      circulation: { feature: "sidewalk" },
    };
    const brickFootway: WorldLine = {
      ...sidewalk,
      id: "brick-footway",
      circulation: { feature: "footway", surface: "brick" },
    };
    const gravelFootway: WorldLine = {
      ...sidewalk,
      id: "gravel-footway",
      circulation: { feature: "footway", surface: "gravel" },
    };

    expect(pathSurfaceColor(sidewalk)).toBe(CONCRETE);
    expect(pathEdgeColor(sidewalk, false)).toBe(PATH_EDGE);
    expect(usesConstructedPathEdge(sidewalk)).toBe(true);
    expect(pathSurfaceJointSpec(sidewalk)?.spacing).toBe(4.2);
    expect(pathSurfaceColor(brickFootway)).toBe(PAVER_SURFACE);
    expect(pathEdgeColor(brickFootway, true)).toBe(PAVER_LAWN_TRANSITION);
    expect(usesConstructedPathEdge(brickFootway)).toBe(true);
    expect(pathSurfaceJointSpec(brickFootway)?.spacing).toBe(0.64);
    expect(usesConstructedPathEdge(gravelFootway)).toBe(false);
    expect(pathSurfaceJointSpec(gravelFootway)).toBeNull();
  });

  it("clips crosswalk paint and asphalt plate to the measured carriageway and continues as concrete beyond the road edge", () => {
    const world = baseWorld();
    world.lines.push(
      { id: "clip-road", points: [[-100, -30], [-100, 30]], kind: "road", width: 8, circulation: { feature: "road", surface: "asphalt" } },
      { id: "clip-crossing", points: [[-110, 0], [-90, 0]], kind: "path", width: 2, circulation: { feature: "crossing", surface: "asphalt" } },
    );
    const ground = buildGround(world);
    const vertices = solidVertices(ground.built.group);

    const crossingVertices = verticesAtY(vertices, CROSSING_SURFACE_Y);
    expect(crossingVertices.length).toBeGreaterThan(0);
    const paintVertices = crossingVertices.filter((vertex) => colorClose(vertex, CROSSWALK_PAINT));
    expect(paintVertices.length).toBeGreaterThan(0);
    expect(paintVertices.filter((vertex) => Math.abs(vertex.x + 100) > 4.3)).toHaveLength(0);
    expect(crossingVertices.some((vertex) => colorClose(vertex, CONCRETE) && Math.abs(vertex.x + 100) > 4.3)).toBe(true);
    ground.dispose();
  });

  it("keeps full-length crossing construction when no carriageway is present in the world", () => {
    const world = baseWorld();
    world.lines.push({
      id: "roadless-crossing",
      points: [[-110, 0], [-90, 0]],
      kind: "path",
      width: 2,
      circulation: { feature: "crossing", surface: "asphalt" },
    });
    const ground = buildGround(world);
    const vertices = solidVertices(ground.built.group);

    const crossingVertices = verticesAtY(vertices, CROSSING_SURFACE_Y);
    expect(crossingVertices.length).toBeGreaterThan(0);
    expect(crossingVertices.some((vertex) => colorClose(vertex, CROSSWALK_PAINT) && Math.abs(vertex.x + 100) > 6)).toBe(true);
    ground.dispose();
  });

  it("renders central crossings as continuous asphalt plates with edge-aligned markings", () => {
    const world = baseWorld();
    world.landmarks.push(
      { id: "rotunda", name: "Rotunda", position: [0, 0], radius: 30, category: "core", description: "test" },
      { id: "old-cabell-hall", name: "Old Cabell Hall", position: [0, -300], radius: 30, category: "core", description: "test" },
    );
    world.lines.push({
      id: "central-crossing",
      points: [[-8, 0], [8, 0]],
      kind: "path",
      width: 2,
      circulation: { feature: "crossing", surface: "asphalt" },
    });
    const ground = buildGround(world);
    const vertices = solidVertices(ground.built.group);

    const crossingVertices = verticesAtY(vertices, CROSSING_SURFACE_Y);
    expect(crossingVertices.length).toBeGreaterThan(0);
    expect(crossingVertices.some((vertex) => colorClose(vertex, CROSSWALK_PAINT))).toBe(true);
    expect(crossingVertices.some((vertex) => !colorClose(vertex, CROSSWALK_PAINT))).toBe(true);
    expect(verticesAtY(vertices, CROSSING_PLATE_Y)).toHaveLength(0);
    expect(verticesAtY(vertices, 0.112)).toHaveLength(0);
    ground.dispose();
  });

  it("scores central concrete sidewalks with control joints instead of a green game-terrain halo", () => {
    const world = baseWorld();
    world.landmarks.push(
      { id: "rotunda", name: "Rotunda", position: [0, 0], radius: 30, category: "core", description: "test" },
      { id: "old-cabell-hall", name: "Old Cabell Hall", position: [0, -300], radius: 30, category: "core", description: "test" },
    );
    world.lines.push({
      id: "central-sidewalk",
      points: [[-21, 0], [21, 0]],
      kind: "path",
      width: 2,
      circulation: { feature: "sidewalk", surface: "concrete" },
    });
    const ground = buildGround(world);
    const vertices = solidVertices(ground.built.group);

    expect(verticesAtY(vertices, 0.063).length).toBeGreaterThan(0);
    expect(verticesAtY(vertices, 0.078).length).toBeGreaterThan(0);
    expect(verticesAtY(vertices, PATH_SURFACE_JOINT_Y).length).toBeGreaterThan(0);
    expect(verticesAtY(vertices, 0.041)).toHaveLength(0);
    ground.dispose();
  });

  it("clips plaza paving joints around holes and holds them inside the perimeter band", () => {
    const sink = createSink();
    const triangles = pushPlazaPavingJointsTo(
      [[-8, -8], [8, -8], [8, 8], [-8, 8]],
      [[[-2, -2], [2, -2], [2, 2], [-2, 2]]],
      0.064,
      () => sink,
    );

    expect(triangles).toBeGreaterThan(40);
    expect(triangles).toBe(sink.triangleCount);
    expect(sink.positions.every(Number.isFinite)).toBe(true);
    forEachTriangle(sink.positions, (normalY) => expect(normalY).toBeGreaterThan(0));
    const xs = sink.positions.filter((_, index) => index % 3 === 0);
    const zs = sink.positions.filter((_, index) => index % 3 === 2);
    expect(Math.max(...xs)).toBeLessThanOrEqual(7.701);
    expect(Math.max(...zs)).toBeLessThanOrEqual(7.701);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(-7.701);
    expect(Math.min(...zs)).toBeGreaterThanOrEqual(-7.701);
    for (let i = 0; i + 8 < sink.positions.length; i += 9) {
      const cx = (sink.positions[i]! + sink.positions[i + 3]! + sink.positions[i + 6]!) / 3;
      const cz = (sink.positions[i + 2]! + sink.positions[i + 5]! + sink.positions[i + 8]!) / 3;
      expect(Math.abs(cx) < 1.9 && Math.abs(cz) < 1.9).toBe(false);
    }
  });

  it("scores Central Grounds plaza areas with systemic paving rhythms", () => {
    const world = baseWorld();
    world.landmarks.push(
      { id: "rotunda", name: "Rotunda", position: [0, 0], radius: 30, category: "core", description: "test" },
      { id: "old-cabell-hall", name: "Old Cabell Hall", position: [0, -300], radius: 30, category: "core", description: "test" },
    );
    world.areas.push({
      id: "central-plaza",
      outline: [[-8, -90], [8, -90], [8, -74], [-8, -74]],
      kind: "plaza",
    });
    const ground = buildGround(world);
    const vertices = solidVertices(ground.built.group);
    const jointY = 0.042 + PLAZA_PAVING_JOINT_LIFT;
    const joints = verticesAtY(vertices, jointY);

    expect(joints.length).toBeGreaterThan(0);
    expect(joints.some((vertex) => colorClose(vertex, PLAZA_PAVING_JOINT))).toBe(true);
    expect(joints.every((vertex) => Math.abs(vertex.x) < 7.71 && vertex.z < -74.2 && vertex.z > -89.8)).toBe(true);
    ground.dispose();
  });

  it("keeps the plaza paving pilot out of non-Central plazas", () => {
    const world = baseWorld();
    world.landmarks.push(
      { id: "rotunda", name: "Rotunda", position: [0, 0], radius: 30, category: "core", description: "test" },
      { id: "old-cabell-hall", name: "Old Cabell Hall", position: [0, -300], radius: 30, category: "core", description: "test" },
    );
    world.areas.push({
      id: "outer-plaza",
      outline: [[142, -90], [154, -90], [154, -78], [142, -78]],
      kind: "plaza",
    });
    const ground = buildGround(world);
    const jointY = 0.042 + PLAZA_PAVING_JOINT_LIFT;

    expect(verticesAtY(solidVertices(ground.built.group), jointY)).toHaveLength(0);
    ground.dispose();
  });
});

describe("ground cover realism", () => {
  it("subdivides large land-cover caps into upward triangles with smooth color variation", () => {
    const world = baseWorld();
    world.areas.push({
      id: "large-quad",
      outline: [[-50, -50], [50, -50], [50, 50], [-50, 50]],
      kind: "grass",
    });
    const ground = buildGround(world);
    const vertices = solidVertices(ground.built.group).filter((vertex) => Math.abs(vertex.y) < 0.0002);

    expect(vertices.length).toBeGreaterThan(30);
    const green = vertices.map((vertex) => vertex.g);
    expect(Math.max(...green) - Math.min(...green)).toBeGreaterThan(0.002);
    ground.built.group.traverse((object) => {
      if (!(object instanceof THREE.Mesh) || !object.name.endsWith("-solid")) return;
      forEachGeometryTriangle(object.geometry, (normalY) => expect(normalY).toBeGreaterThan(0));
    });
    ground.dispose();
  });

  it("feathers large athletic and disturbed-ground cap edges toward a transitional ground color", () => {
    const world = baseWorld();
    world.areas.push(
      {
        id: "athletic-patch",
        outline: [[-50, -50], [10, -50], [10, 50], [-50, 50]],
        kind: "sports",
      },
      {
        id: "disturbed-patch",
        outline: [[20, -50], [80, -50], [80, 50], [20, 50]],
        kind: "construction",
      },
    );
    const ground = buildGround(world);
    const vertices = solidVertices(ground.built.group);
    const colorDistance = (vertex: GroundVertex, hex: number): number => {
      const [r, g, b] = colorRGB(hex);
      return Math.hypot(vertex.r - r, vertex.g - g, vertex.b - b);
    };
    const averageDistance = (samples: GroundVertex[], hex: number): number =>
      samples.reduce((sum, vertex) => sum + colorDistance(vertex, hex), 0) / samples.length;
    const onSportsBoundary = (vertex: GroundVertex): boolean =>
      Math.abs(vertex.x + 50) < 0.001 || Math.abs(vertex.x - 10) < 0.001 || Math.abs(vertex.z) > 49.999;
    const onConstructionBoundary = (vertex: GroundVertex): boolean =>
      Math.abs(vertex.x - 20) < 0.001 || Math.abs(vertex.x - 80) < 0.001 || Math.abs(vertex.z) > 49.999;

    const sportsVertices = vertices.filter((vertex) => Math.abs(vertex.y - 0.034) < 0.0002);
    const sportsBoundary = sportsVertices.filter(onSportsBoundary);
    expect(sportsBoundary.length).toBeGreaterThan(0);
    for (const vertex of sportsBoundary) expect(colorClose(vertex, GRASS_DARK, 0.006)).toBe(true);
    const sportsInterior = sportsVertices.filter((vertex) => vertex.x > -40 && vertex.x < 0 && Math.abs(vertex.z) < 40);
    expect(sportsInterior.length).toBeGreaterThan(30);
    expect(averageDistance(sportsInterior, SPORTS)).toBeLessThan(averageDistance(sportsInterior, GRASS_DARK));

    const constructionVertices = vertices.filter((vertex) => Math.abs(vertex.y - 0.048) < 0.0002);
    const constructionBoundary = constructionVertices.filter(onConstructionBoundary);
    expect(constructionBoundary.length).toBeGreaterThan(0);
    for (const vertex of constructionBoundary) expect(colorClose(vertex, PATH_BLEND, 0.006)).toBe(true);
    const constructionInterior = constructionVertices.filter((vertex) => vertex.x > 28 && vertex.x < 72 && Math.abs(vertex.z) < 40);
    expect(constructionInterior.length).toBeGreaterThan(30);
    for (const vertex of constructionInterior) expect(colorClose(vertex, CONSTRUCTION, 0.006)).toBe(true);
    ground.dispose();
  });

  it("does not wash out narrow athletic strips that lack interior cap tessellation", () => {
    const world = baseWorld();
    world.areas.push({
      id: "narrow-athletic-strip",
      outline: [[-50, -3], [50, -3], [50, 3], [-50, 3]],
      kind: "sports",
    });
    const ground = buildGround(world);
    const vertices = solidVertices(ground.built.group).filter((vertex) => Math.abs(vertex.y - 0.034) < 0.0002);
    const colorDistance = (vertex: GroundVertex, hex: number): number => {
      const [r, g, b] = colorRGB(hex);
      return Math.hypot(vertex.r - r, vertex.g - g, vertex.b - b);
    };
    const averageDistance = (hex: number): number =>
      vertices.reduce((sum, vertex) => sum + colorDistance(vertex, hex), 0) / vertices.length;

    expect(vertices.length).toBeGreaterThan(10);
    expect(averageDistance(SPORTS)).toBeLessThan(averageDistance(GRASS_DARK));
    ground.dispose();
  });

  it("breaks Lawn mowing stripes at data-supported cross paths instead of one continuous carpet", () => {
    const world = baseWorld();
    world.landmarks.push(
      { id: "rotunda", name: "Rotunda", position: [0, 0], radius: 30, category: "core", description: "test" },
      { id: "old-cabell-hall", name: "Old Cabell Hall", position: [0, -300], radius: 30, category: "core", description: "test" },
    );
    world.areas.push({
      id: "the-lawn",
      outline: [[-30, -20], [30, -20], [30, -280], [-30, -280]],
      kind: "grass",
    });
    world.lines.push(
      { id: "crossing-a", points: [[-35, -80], [35, -80]], kind: "path", width: 2 },
      { id: "crossing-b", points: [[-35, -160], [35, -160]], kind: "path", width: 2 },
    );
    const ground = buildGround(world);
    const axis = lawnAxis(world);
    expect(axis).not.toBeNull();
    const layout = findLawnPanelLayout(world, axis!);
    expect(layout?.areaId).toBe("the-lawn");
    expect(layout?.breaks.length).toBe(2);
    expect(Math.abs(layout!.breaks[0]! - 80)).toBeLessThan(1.5);
    expect(Math.abs(layout!.breaks[1]! - 160)).toBeLessThan(1.5);

    const vertices = solidVertices(ground.built.group);
    expect(verticesAtY(vertices, 0.024)).toHaveLength(0);
    expect(vertices.filter((vertex) => Math.abs(vertex.y) < 0.0002 && Math.abs(vertex.x) < 29 && vertex.z < -21 && vertex.z > -279).length).toBeGreaterThan(300);
    ground.dispose();
  });

  it("extends conservative concrete, asphalt, crossing, and plaza continuity inside the measured campus-route envelope", () => {
    const world = baseWorld();
    world.lines.push(
      { id: "route-sidewalk", points: [[-210, 400], [-170, 400]], kind: "path", width: 2.2, circulation: { feature: "sidewalk", surface: "concrete" } },
      { id: "route-road", points: [[-140, 402], [-100, 402]], kind: "road", width: 9, circulation: { feature: "road", surface: "asphalt" } },
      { id: "route-crossing", points: [[-218, 120], [-207, 130]], kind: "path", width: 3, circulation: { feature: "crossing", surface: "asphalt" } },
    );
    world.areas.push({ id: "route-plaza", outline: [[-90, 380], [-70, 380], [-70, 400], [-90, 400]], kind: "plaza" });
    const ground = buildGround(world);
    const vertices = solidVertices(ground.built.group);

    expect(verticesAtY(vertices, CONCRETE_EDGE_Y).length).toBeGreaterThan(0);
    expect(verticesAtY(vertices, PATH_SURFACE_JOINT_Y).length).toBeGreaterThan(0);
    expect(verticesAtY(vertices, 0.093 - ROAD_GUTTER_DROP).length).toBeGreaterThan(0);
    const crossingVertices = verticesAtY(vertices, CROSSING_SURFACE_Y);
    expect(crossingVertices.length).toBeGreaterThan(0);
    expect(crossingVertices.some((vertex) => colorClose(vertex, CROSSWALK_PAINT))).toBe(true);
    expect(crossingVertices.some((vertex) => !colorClose(vertex, CROSSWALK_PAINT))).toBe(true);
    expect(vertices.some((vertex) => colorClose(vertex, PLAZA_PAVING_JOINT))).toBe(true);
    ground.dispose();
  });

  it("keeps route continuity detail bounded outside the measured campus-route envelope", () => {
    const world = baseWorld();
    world.lines.push(
      { id: "outer-sidewalk", points: [[60, 400], [100, 400]], kind: "path", width: 2.2, circulation: { feature: "sidewalk", surface: "concrete" } },
      { id: "outer-road", points: [[60, 402], [100, 402]], kind: "road", width: 9, circulation: { feature: "road", surface: "asphalt" } },
      { id: "outer-crossing", points: [[60, 120], [70, 130]], kind: "path", width: 3, circulation: { feature: "crossing", surface: "asphalt" } },
    );
    world.areas.push({ id: "outer-plaza", outline: [[60, 380], [80, 380], [80, 400], [60, 400]], kind: "plaza" });
    const ground = buildGround(world);
    const vertices = solidVertices(ground.built.group);

    expect(verticesAtY(vertices, CONCRETE_EDGE_Y)).toHaveLength(0);
    expect(verticesAtY(vertices, PATH_SURFACE_JOINT_Y)).toHaveLength(0);
    expect(verticesAtY(vertices, 0.093 - ROAD_GUTTER_DROP)).toHaveLength(0);
    expect(verticesAtY(vertices, CROSSING_SURFACE_Y)).toHaveLength(0);
    expect(vertices.some((vertex) => colorClose(vertex, PLAZA_PAVING_JOINT))).toBe(false);
    ground.dispose();
  });

  it("uses a subdivided, varied base ground instead of one uniform quad", () => {
    const ground = buildGround(baseWorld());
    const mesh = ground.terrain.group.getObjectByName("ground-base");
    expect(mesh instanceof THREE.Mesh).toBe(true);
    const geometry = (mesh as THREE.Mesh).geometry;
    expect((geometry.index?.count ?? 0) / 3).toBeGreaterThan(100);
    const color = geometry.getAttribute("color");
    let minG = Infinity;
    let maxG = -Infinity;
    for (let i = 0; i < color.count; i += 1) {
      minG = Math.min(minG, color.getY(i));
      maxG = Math.max(maxG, color.getY(i));
    }
    expect(maxG - minG).toBeGreaterThan(0.01);
    ground.dispose();
  });
});
