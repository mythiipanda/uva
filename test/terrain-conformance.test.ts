import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials } from "../src/game/render/materials";
import { createSink, type GeometrySink } from "../src/game/render/merge";
import { ChunkBuilder } from "../src/game/world/chunks";
import { pushPlazaPavingJointsTo, PLAZA_PAVING_JOINT_LIFT } from "../src/game/world/hardscape";
import { pushFlatRibbonTo } from "../src/game/world/ribbons";
import { buildTerrain } from "../src/game/world/terrain";
import { createTerrainConformance, pushTerrainConformingHorizontalTriangle } from "../src/game/world/terrain-conformance";
import { createTerrainSampler, type TerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot, WorldTerrain } from "../src/types/world";

const CLEARANCE = 0.018;

interface TestTriangle {
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
  cx: number; cy: number; cz: number;
}

function barycentric(triangle: TestTriangle, x: number, z: number): [number, number, number] | null {
  const denominator = (triangle.bz - triangle.cz) * (triangle.ax - triangle.cx) + (triangle.cx - triangle.bx) * (triangle.az - triangle.cz);
  if (Math.abs(denominator) < 1e-10) return null;
  const wa = ((triangle.bz - triangle.cz) * (x - triangle.cx) + (triangle.cx - triangle.bx) * (z - triangle.cz)) / denominator;
  const wb = ((triangle.cz - triangle.az) * (x - triangle.cx) + (triangle.ax - triangle.cx) * (z - triangle.cz)) / denominator;
  return [wa, wb, 1 - wa - wb];
}

function sinkTriangles(sink: GeometrySink, sampler: TerrainSampler, lift: number): TestTriangle[] {
  const triangles: TestTriangle[] = [];
  for (let i = 0; i + 8 < sink.positions.length; i += 9) {
    const ax = sink.positions[i]!;
    const az = sink.positions[i + 2]!;
    const bx = sink.positions[i + 3]!;
    const bz = sink.positions[i + 5]!;
    const cx = sink.positions[i + 6]!;
    const cz = sink.positions[i + 8]!;
    triangles.push({
      ax, ay: lift + sampler.sampleHeight(ax, az), az,
      bx, by: lift + sampler.sampleHeight(bx, bz), bz,
      cx, cy: lift + sampler.sampleHeight(cx, cz), cz,
    });
  }
  return triangles;
}

function geometryTriangles(group: THREE.Group): TestTriangle[] {
  const triangles: TestTriangle[] = [];
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || !object.name.endsWith("-solid")) return;
    const position = object.geometry.getAttribute("position");
    const readVertex = (index: number): [number, number, number] => [position.getX(index), position.getY(index), position.getZ(index)];
    const push = (ia: number, ib: number, ic: number): void => {
      const a = readVertex(ia);
      const b = readVertex(ib);
      const c = readVertex(ic);
      triangles.push({ ax: a[0], ay: a[1], az: a[2], bx: b[0], by: b[1], bz: b[2], cx: c[0], cy: c[1], cz: c[2] });
    };
    if (object.geometry.index) {
      const indices = object.geometry.index.array;
      for (let i = 0; i + 2 < indices.length; i += 3) push(indices[i]!, indices[i + 1]!, indices[i + 2]!);
    } else {
      for (let i = 0; i + 2 < position.count; i += 3) push(i, i + 1, i + 2);
    }
  });
  return triangles;
}

function planeY(triangle: TestTriangle, x: number, z: number): number | null {
  const weights = barycentric(triangle, x, z);
  if (!weights) return null;
  return weights[0] * triangle.ay + weights[1] * triangle.by + weights[2] * triangle.cy;
}

function covers(triangle: TestTriangle, x: number, z: number): boolean {
  const weights = barycentric(triangle, x, z);
  return weights !== null && weights.every((weight) => weight >= -1e-7);
}

function trianglesAtLift(triangles: readonly TestTriangle[], sampler: TerrainSampler, lift: number): TestTriangle[] {
  return triangles.filter((triangle) => {
    const vertices: Array<[number, number, number]> = [
      [triangle.ax, triangle.ay, triangle.az],
      [triangle.bx, triangle.by, triangle.bz],
      [triangle.cx, triangle.cy, triangle.cz],
    ];
    return vertices.every(([x, y, z]) => Math.abs(y - sampler.sampleHeight(x, z) - lift) < 0.0004);
  });
}

function overlapSamples(
  lower: readonly TestTriangle[],
  upper: readonly TestTriangle[],
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  stepX: number,
  stepZ: number,
  skip: (x: number, z: number) => boolean = () => false,
): { samples: number; lower: number; upper: number; overlap: number } {
  const result = { samples: 0, lower: 0, upper: 0, overlap: 0 };
  for (let x = minX; x <= maxX + 1e-9; x += stepX) {
    for (let z = minZ; z <= maxZ + 1e-9; z += stepZ) {
      if (skip(x, z)) continue;
      result.samples += 1;
      const inLower = lower.some((triangle) => covers(triangle, x, z));
      const inUpper = upper.some((triangle) => covers(triangle, x, z));
      if (inLower) result.lower += 1;
      if (inUpper) result.upper += 1;
      if (inLower && inUpper) result.overlap += 1;
    }
  }
  return result;
}

function probePoints(triangle: TestTriangle, sampler: TerrainSampler): Array<[number, number]> {
  const points: Array<[number, number]> = [
    [(triangle.ax + triangle.bx + triangle.cx) / 3, (triangle.az + triangle.bz + triangle.cz) / 3],
    [(triangle.ax + triangle.bx) / 2, (triangle.az + triangle.bz) / 2],
    [(triangle.bx + triangle.cx) / 2, (triangle.bz + triangle.cz) / 2],
    [(triangle.cx + triangle.ax) / 2, (triangle.cz + triangle.az) / 2],
  ];
  const cell = Math.max(0.5, sampler.cellSizeAt((triangle.ax + triangle.bx + triangle.cx) / 3, (triangle.az + triangle.bz + triangle.cz) / 3) || 2);
  const step = cell / 8;
  const minX = Math.min(triangle.ax, triangle.bx, triangle.cx);
  const maxX = Math.max(triangle.ax, triangle.bx, triangle.cx);
  const minZ = Math.min(triangle.az, triangle.bz, triangle.cz);
  const maxZ = Math.max(triangle.az, triangle.bz, triangle.cz);
  for (let x = minX; x <= maxX + 1e-9; x += step) {
    for (let z = minZ; z <= maxZ + 1e-9; z += step) {
      const weights = barycentric(triangle, x, z);
      if (weights && weights.every((weight) => weight >= -1e-7)) points.push([x, z]);
    }
  }
  return points;
}

function expectTerrainClearance(triangles: readonly TestTriangle[], sampler: TerrainSampler, minimum = CLEARANCE): void {
  expect(triangles.length).toBeGreaterThan(0);
  for (const triangle of triangles) {
    for (const [x, z] of probePoints(triangle, sampler)) {
      const surface = planeY(triangle, x, z);
      if (surface === null) continue;
      expect(surface - sampler.sampleHeight(x, z)).toBeGreaterThanOrEqual(minimum - 0.0005);
    }
  }
}

function measuredTerrain(reliefScale = 1): WorldTerrain {
  const outerHeights = new Array<number>(25).fill(0);
  const innerHeights: number[] = [];
  for (let gz = 0; gz < 11; gz += 1) {
    for (let gx = 0; gx < 11; gx += 1) {
      const x = -10 + gx * 2;
      const z = -10 + gz * 2;
      const distance = Math.hypot(x, z);
      innerHeights.push(0.045 * x + 0.028 * z + reliefScale * Math.max(0, 0.32 * (1 - distance / 7)));
    }
  }
  return {
    cellSize: 10,
    originX: -10,
    originZ: -10,
    cols: 5,
    rows: 5,
    heights: outerHeights,
    inner: {
      cellSize: 2,
      originX: -10,
      originZ: -10,
      cols: 11,
      rows: 11,
      heights: innerHeights,
      blendMeters: 0,
    },
  };
}

function planarTriangleClearance(
  sampler: TerrainSampler,
  a: readonly [number, number],
  b: readonly [number, number],
  c: readonly [number, number],
  lift: number,
  x: number,
  z: number,
): number {
  const triangle: TestTriangle = {
    ax: a[0], ay: lift + sampler.sampleHeight(a[0], a[1]), az: a[1],
    bx: b[0], by: lift + sampler.sampleHeight(b[0], b[1]), bz: b[1],
    cx: c[0], cy: lift + sampler.sampleHeight(c[0], c[1]), cz: c[1],
  };
  const weights = barycentric(triangle, x, z);
  if (!weights || weights.some((weight) => weight < -1e-7)) return Number.NaN;
  return (planeY(triangle, x, z) ?? 0) - sampler.sampleHeight(x, z);
}

describe("terrain-conforming hardscape geometry", () => {
  it("refines cap triangle interiors on sloped measured terrain instead of passing only at vertices", () => {
    const sampler = createTerrainSampler(measuredTerrain());
    const conformance = createTerrainConformance(sampler);
    const a: [number, number] = [-7.3, -5.1];
    const b: [number, number] = [7.1, -4.3];
    const c: [number, number] = [-5.7, 7.4];
    const lift = 0.042;

    expect(planarTriangleClearance(sampler, a, b, c, lift, 0, 0)).toBeLessThan(CLEARANCE);

    const sink = createSink();
    const white = { r: 1, g: 1, b: 1 };
    pushTerrainConformingHorizontalTriangle(
      sink,
      { x: a[0], z: a[1], ...white },
      { x: b[0], z: b[1], ...white },
      { x: c[0], z: c[1], ...white },
      lift,
      conformance,
    );

    expect(sink.triangleCount).toBeGreaterThan(1);
    for (let i = 0; i + 8 < sink.positions.length; i += 9) {
      const abx = sink.positions[i + 3]! - sink.positions[i]!;
      const abz = sink.positions[i + 5]! - sink.positions[i + 2]!;
      const acx = sink.positions[i + 6]! - sink.positions[i]!;
      const acz = sink.positions[i + 8]! - sink.positions[i + 2]!;
      expect(abz * acx - abx * acz).toBeGreaterThan(0);
    }
    expectTerrainClearance(sinkTriangles(sink, sampler, lift), sampler);
  });

  it("keeps flush hardscape within a bidirectional lift band over depressed measured terrain", () => {
    const sampler = createTerrainSampler(measuredTerrain(-1));
    const conformance = createTerrainConformance(sampler, { maximumLiftDeviation: 0.012 });
    const a: [number, number] = [-7.3, -5.1];
    const b: [number, number] = [7.1, -4.3];
    const c: [number, number] = [-5.7, 7.4];
    const lift = 0.078;

    expect(planarTriangleClearance(sampler, a, b, c, lift, 0, 0)).toBeGreaterThan(lift + 0.12);

    const sink = createSink();
    const white = { r: 1, g: 1, b: 1 };
    pushTerrainConformingHorizontalTriangle(
      sink,
      { x: a[0], z: a[1], ...white },
      { x: b[0], z: b[1], ...white },
      { x: c[0], z: c[1], ...white },
      lift,
      conformance,
    );

    expect(sink.triangleCount).toBeGreaterThan(1);
    for (const triangle of sinkTriangles(sink, sampler, lift)) {
      for (const [x, z] of probePoints(triangle, sampler)) {
        const surface = planeY(triangle, x, z);
        if (surface === null) continue;
        expect(Math.abs(surface - sampler.sampleHeight(x, z) - lift)).toBeLessThanOrEqual(0.0125);
      }
    }
  });

  it("shades measured hardscape with inner-grid terrain normals instead of coarse outer relief", () => {
    const world = emptyWorldSnapshot();
    world.bounds = { minX: -30, minZ: -30, maxX: 30, maxZ: 30 };
    const outerHeights = new Array<number>(25).fill(0);
    const innerHeights: number[] = [];
    for (let gz = 0; gz < 11; gz += 1) {
      for (let gx = 0; gx < 11; gx += 1) {
        innerHeights.push(0.24 * (-10 + gx * 2));
      }
    }
    world.terrain = {
      cellSize: 10,
      originX: -10,
      originZ: -10,
      cols: 5,
      rows: 5,
      heights: outerHeights,
      inner: {
        cellSize: 2,
        originX: -10,
        originZ: -10,
        cols: 11,
        rows: 11,
        heights: innerHeights,
        blendMeters: 0,
      },
    };
    world.lines.push({ id: "slope-path", points: [[0, -5], [0, 5]], kind: "path", width: 2.4 });

    const materials = createWorldMaterials();
    const chunks = new ChunkBuilder(128);
    const terrain = buildTerrain(world, chunks, materials);
    const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });
    const sampler = createTerrainSampler(world.terrain);
    const slopeNormals: number[] = [];
    built.group.traverse((object) => {
      if (!(object instanceof THREE.Mesh) || !object.name.endsWith("-solid")) return;
      const position = object.geometry.getAttribute("position");
      const normal = object.geometry.getAttribute("normal");
      for (let i = 0; i < position.count; i += 1) {
        const x = position.getX(i);
        const z = position.getZ(i);
        if (Math.abs(position.getY(i) - sampler.sampleHeight(x, z) - 0.078) < 0.0002) {
          slopeNormals.push(normal.getX(i));
        }
      }
    });

    expect(slopeNormals.length).toBeGreaterThan(0);
    expect(Math.min(...slopeNormals)).toBeLessThan(-0.18);
    expect(Math.max(...slopeNormals)).toBeLessThan(0);

    built.group.traverse((object) => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    terrain.group.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.InstancedMesh) object.geometry.dispose();
    });
    materials.dispose();
  });

  it("keeps terrain-conforming ribbon interiors above the measured surface", () => {
    const sampler = createTerrainSampler(measuredTerrain());
    const conformance = createTerrainConformance(sampler);
    const sink = createSink();
    pushFlatRibbonTo([[-7, -5], [1, 1], [7, 5]], 2.4, 0.078, 0xffffff, () => sink, 0, 1, conformance);

    expect(sink.triangleCount).toBeGreaterThan(4);
    expectTerrainClearance(sinkTriangles(sink, sampler, 0.078), sampler);
  });

  it("conforms Central path ribbon interiors when built into terrain chunks", () => {
    const world = emptyWorldSnapshot();
    world.bounds = { minX: -30, minZ: -30, maxX: 30, maxZ: 30 };
    world.terrain = measuredTerrain();
    world.landmarks.push(
      { id: "rotunda", name: "Rotunda", position: [0, -100], radius: 20, category: "core", description: "" },
      { id: "old-cabell-hall", name: "Old Cabell Hall", position: [0, 100], radius: 20, category: "core", description: "" },
    );
    world.lines.push({ id: "central-path", points: [[-7, -5], [1, 1], [7, 5]], kind: "path", width: 2.4 });

    const materials = createWorldMaterials();
    const chunks = new ChunkBuilder(128);
    const terrain = buildTerrain(world, chunks, materials);
    const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });
    const sampler = createTerrainSampler(world.terrain);
    const pathTriangles = geometryTriangles(built.group).filter((triangle) => {
      const vertices: Array<[number, number, number]> = [
        [triangle.ax, triangle.ay, triangle.az],
        [triangle.bx, triangle.by, triangle.bz],
        [triangle.cx, triangle.cy, triangle.cz],
      ];
      return vertices.every(([x, y, z]) => Math.abs(y - sampler.sampleHeight(x, z) - 0.078) < 0.0004);
    });

    expect(pathTriangles.length).toBeGreaterThan(4);
    expectTerrainClearance(pathTriangles, sampler);

    built.group.traverse((object) => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    terrain.group.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.InstancedMesh) object.geometry.dispose();
    });
    materials.dispose();
  });

  it("uses the measured heightfield instead of coplanar small grass caps", () => {
    const world = emptyWorldSnapshot();
    world.bounds = { minX: -30, minZ: -30, maxX: 30, maxZ: 30 };
    world.terrain = measuredTerrain();
    world.areas.push({
      id: "small-grass-panel",
      kind: "grass",
      outline: [[-6, -4], [6, -4], [6, 4], [-6, 4]],
    });

    const materials = createWorldMaterials();
    const chunks = new ChunkBuilder(128);
    const terrain = buildTerrain(world, chunks, materials);
    const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });
    const sampler = createTerrainSampler(world.terrain);
    const zeroLiftTriangles = trianglesAtLift(geometryTriangles(built.group), sampler, 0);

    expect(zeroLiftTriangles).toHaveLength(0);
    expect(terrain.group.children.length).toBeGreaterThan(0);

    built.group.traverse((object) => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    terrain.group.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.InstancedMesh) object.geometry.dispose();
    });
    materials.dispose();
  });

  it("keeps Central path edge bands clear of terrain and outside top-surface interiors", () => {
    const world = emptyWorldSnapshot();
    world.bounds = { minX: -30, minZ: -30, maxX: 30, maxZ: 30 };
    world.terrain = measuredTerrain();
    world.landmarks.push(
      { id: "rotunda", name: "Rotunda", position: [0, -100], radius: 20, category: "core", description: "" },
      { id: "old-cabell-hall", name: "Old Cabell Hall", position: [0, 100], radius: 20, category: "core", description: "" },
    );
    world.lines.push({ id: "central-path", points: [[-7, 0], [7, 0]], kind: "path", width: 2.4 });

    const materials = createWorldMaterials();
    const chunks = new ChunkBuilder(128);
    const terrain = buildTerrain(world, chunks, materials);
    const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });
    const sampler = createTerrainSampler(world.terrain);
    const triangles = geometryTriangles(built.group);
    const bedTriangles = trianglesAtLift(triangles, sampler, 0.063);
    const topTriangles = trianglesAtLift(triangles, sampler, 0.078);
    const overlap = overlapSamples(
      bedTriangles,
      topTriangles,
      -6.5,
      6.5,
      -1.34,
      1.34,
      0.1,
      0.025,
      (_x, z) => Math.abs(Math.abs(z) - 1.2) < 0.03,
    );

    expect(bedTriangles.length).toBeGreaterThan(0);
    expect(topTriangles.length).toBeGreaterThan(0);
    expect(overlap.samples).toBeGreaterThan(1000);
    expect(overlap.lower).toBeGreaterThan(100);
    expect(overlap.upper).toBeGreaterThan(500);
    expect(overlap.overlap).toBe(0);
    expectTerrainClearance(bedTriangles, sampler);

    built.group.traverse((object) => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    terrain.group.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.InstancedMesh) object.geometry.dispose();
    });
    materials.dispose();
  });

  it("keeps measured path edge bands disjoint outside the Lawn axis", () => {
    const world = emptyWorldSnapshot();
    world.bounds = { minX: -30, minZ: -30, maxX: 30, maxZ: 30 };
    world.terrain = measuredTerrain();
    world.lines.push({ id: "newcomb-style-path", points: [[-7, 0], [7, 0]], kind: "path", width: 2.4 });

    const materials = createWorldMaterials();
    const chunks = new ChunkBuilder(128);
    const terrain = buildTerrain(world, chunks, materials);
    const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });
    const sampler = createTerrainSampler(world.terrain);
    const triangles = geometryTriangles(built.group);
    const bedTriangles = trianglesAtLift(triangles, sampler, 0.063);
    const topTriangles = trianglesAtLift(triangles, sampler, 0.078);
    const overlap = overlapSamples(
      bedTriangles,
      topTriangles,
      -6.5,
      6.5,
      -1.34,
      1.34,
      0.1,
      0.025,
      (_x, z) => Math.abs(Math.abs(z) - 1.2) < 0.03,
    );

    expect(bedTriangles.length).toBeGreaterThan(0);
    expect(topTriangles.length).toBeGreaterThan(0);
    expect(overlap.overlap).toBe(0);
    expectTerrainClearance(bedTriangles, sampler);
    expectTerrainClearance(topTriangles, sampler);

    built.group.traverse((object) => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    terrain.group.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.InstancedMesh) object.geometry.dispose();
    });
    materials.dispose();
  });

  it("keeps plaza caps and perimeter bands horizontally disjoint at sampled edges", () => {
    const world = emptyWorldSnapshot();
    world.bounds = { minX: -30, minZ: -30, maxX: 30, maxZ: 30 };
    world.terrain = measuredTerrain();
    world.landmarks.push(
      { id: "rotunda", name: "Rotunda", position: [0, -100], radius: 20, category: "core", description: "" },
      { id: "old-cabell-hall", name: "Old Cabell Hall", position: [0, 100], radius: 20, category: "core", description: "" },
    );
    world.areas.push({
      id: "edged-plaza",
      kind: "plaza",
      outline: [[-8, -8], [8, -8], [8, 8], [-8, 8]],
    });

    const materials = createWorldMaterials();
    const chunks = new ChunkBuilder(128);
    const terrain = buildTerrain(world, chunks, materials, undefined, { plazaPaving: false });
    const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });
    const sampler = createTerrainSampler(world.terrain);
    const triangles = geometryTriangles(built.group);
    const capTriangles = trianglesAtLift(triangles, sampler, 0.042);
    const bandTriangles = trianglesAtLift(triangles, sampler, 0.06);
    const overlap = overlapSamples(
      capTriangles,
      bandTriangles,
      -8.24,
      8.24,
      -8.24,
      8.24,
      0.08,
      0.08,
      (x, z) => {
        const inside = Math.abs(x) <= 8 && Math.abs(z) <= 8;
        const distance = inside
          ? Math.min(8 - Math.abs(x), 8 - Math.abs(z))
          : Math.hypot(Math.max(Math.abs(x) - 8, 0), Math.max(Math.abs(z) - 8, 0));
        return distance < 0.025 || distance > 0.18;
      },
    );

    expect(capTriangles.length).toBeGreaterThan(0);
    expect(bandTriangles.length).toBeGreaterThan(0);
    expect(overlap.samples).toBeGreaterThan(1000);
    expect(overlap.lower).toBeGreaterThan(100);
    expect(overlap.upper).toBeGreaterThan(100);
    expect(overlap.overlap).toBe(0);
    expectTerrainClearance(bandTriangles, sampler);

    built.group.traverse((object) => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    terrain.group.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.InstancedMesh) object.geometry.dispose();
    });
    materials.dispose();
  });

  it("conforms plaza cap triangles around courtyard holes", () => {
    const world = emptyWorldSnapshot();
    world.bounds = { minX: -30, minZ: -30, maxX: 30, maxZ: 30 };
    world.terrain = measuredTerrain();
    world.landmarks.push(
      { id: "rotunda", name: "Rotunda", position: [0, -100], radius: 20, category: "core", description: "" },
      { id: "old-cabell-hall", name: "Old Cabell Hall", position: [0, 100], radius: 20, category: "core", description: "" },
    );
    world.areas.push({
      id: "courtyard-plaza",
      kind: "plaza",
      outline: [[-8, -8], [8, -8], [8, 8], [-8, 8]],
      holes: [[[-2, -2], [2, -2], [2, 2], [-2, 2]]],
    });

    const materials = createWorldMaterials();
    const chunks = new ChunkBuilder(128);
    const terrain = buildTerrain(world, chunks, materials, undefined, { plazaPaving: false });
    const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });
    const sampler = createTerrainSampler(world.terrain);
    const capTriangles = geometryTriangles(built.group).filter((triangle) => {
      const vertices: Array<[number, number, number]> = [
        [triangle.ax, triangle.ay, triangle.az],
        [triangle.bx, triangle.by, triangle.bz],
        [triangle.cx, triangle.cy, triangle.cz],
      ];
      return vertices.every(([x, y, z]) => Math.abs(y - sampler.sampleHeight(x, z) - 0.042) < 0.0004);
    });

    expect(capTriangles.length).toBeGreaterThan(8);
    expectTerrainClearance(capTriangles, sampler);
    for (const triangle of capTriangles) {
      const x = (triangle.ax + triangle.bx + triangle.cx) / 3;
      const z = (triangle.az + triangle.bz + triangle.cz) / 3;
      expect(Math.abs(x) < 2 && Math.abs(z) < 2).toBe(false);
    }

    built.group.traverse((object) => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    terrain.group.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.InstancedMesh) object.geometry.dispose();
    });
    materials.dispose();
  });

  it("keeps Central plaza scored joints clear in triangle interiors", () => {
    const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
    const area = world.areas.find((candidate) => candidate.id === "w341345603");
    expect(area).toBeDefined();
    if (!area) return;
    const sampler = createTerrainSampler(world.terrain);
    const conformance = createTerrainConformance(sampler);
    const lift = 0.042 + PLAZA_PAVING_JOINT_LIFT;
    const planar = createSink();
    const conforming = createSink();
    pushPlazaPavingJointsTo(area.outline, area.holes ?? [], lift, () => planar);
    pushPlazaPavingJointsTo(area.outline, area.holes ?? [], lift, () => conforming, conformance);

    expect(planar.triangleCount).toBeGreaterThan(0);
    expect(conforming.triangleCount).toBeGreaterThan(planar.triangleCount);
    expectTerrainClearance(sinkTriangles(conforming, sampler, lift), sampler);
  }, 15_000);
});
