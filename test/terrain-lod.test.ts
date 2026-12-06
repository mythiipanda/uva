import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { GRASS_DARK, WOOD_AREA } from "../src/game/materials/palette";
import { createWorldMaterials } from "../src/game/render/materials";
import { colorRGB } from "../src/game/render/merge";
import { ChunkBuilder } from "../src/game/world/chunks";
import { buildTerrain } from "../src/game/world/terrain";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import { markQuantizedHeightStorage } from "../src/game/world/terrain-height-storage";
import { createWorldRenderer } from "../src/game/world";
import type { WorldSnapshot } from "../src/types/world";

function flatWorld(cols: number, rows: number): WorldSnapshot {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: 0, minZ: 0, maxX: (cols - 1) * 10, maxZ: (rows - 1) * 10 };
  world.terrain = {
    cellSize: 10,
    originX: 0,
    originZ: 0,
    cols,
    rows,
    heights: new Array(cols * rows).fill(0),
  };
  return world;
}

function buildFlatTerrain(world: WorldSnapshot) {
  const materials = createWorldMaterials();
  const chunks = new ChunkBuilder(128);
  const terrain = buildTerrain(world, chunks, materials);
  return { materials, terrain };
}

function nestedWorld(): WorldSnapshot {
  const world = flatWorld(41, 41);
  world.terrain!.inner = {
    cellSize: 2,
    originX: 100,
    originZ: 100,
    cols: 51,
    rows: 51,
    heights: new Array(51 * 51).fill(5),
    blendMeters: 20,
  };
  return world;
}

function innerSeamWorld(): WorldSnapshot {
  const world = flatWorld(41, 41);
  world.terrain!.inner = {
    cellSize: 2,
    originX: 40,
    originZ: 100,
    cols: 129,
    rows: 65,
    heights: new Array(129 * 65).fill(0),
    blendMeters: 20,
  };
  const inner = world.terrain!.inner;
  for (let gz = 0; gz < inner.rows; gz += 1) {
    for (let gx = 0; gx < inner.cols; gx += 1) {
      inner.heights[gz * inner.cols + gx] = 4 + Math.sin(gx * 0.43) * 2.5 + Math.cos(gz * 0.31) * 1.5;
    }
  }
  return world;
}

function innerHeightfieldMeshes(terrain: { group: THREE.Group }): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  terrain.group.traverse((object) => {
    if (object instanceof THREE.Mesh && object.name.startsWith("terrain-inner-heightfield-")) meshes.push(object);
  });
  return meshes;
}

function visibleHeightfieldMeshes(terrain: { group: THREE.Group }): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  terrain.group.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || !object.visible) return;
    if (object.name.startsWith("terrain-heightfield-") || object.name.startsWith("terrain-inner-heightfield-")) meshes.push(object);
  });
  return meshes;
}

function heightfieldMeshes(terrain: { group: THREE.Group }, tileX: number, tileZ: number): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  terrain.group.traverse((object) => {
    if (object instanceof THREE.Mesh && object.name.startsWith(`terrain-heightfield-${tileX}-${tileZ}-lod`)) meshes.push(object);
  });
  return meshes.sort((a, b) => a.name.localeCompare(b.name));
}

function edgeHeights(mesh: THREE.Mesh, x: number): Map<number, number> {
  const positions = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
  const out = new Map<number, number>();
  for (let i = 0; i < positions.count; i += 1) {
    if (Math.abs(positions.getX(i) - x) > 1e-4) continue;
    out.set(Math.round(positions.getZ(i) * 1000) / 1000, positions.getY(i));
  }
  return out;
}

function indexedVerticalEdgeSegments(mesh: THREE.Mesh, x: number, spacing: number): Set<number> {
  const positions = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
  const index = mesh.geometry.getIndex();
  const vertexByZ = new Map<number, number>();
  if (!index) return new Set();
  for (let i = 0; i < positions.count; i += 1) {
    if (Math.abs(positions.getX(i) - x) > 1e-4) continue;
    vertexByZ.set(Math.round(positions.getZ(i) * 1000) / 1000, i);
  }
  const edges = new Set<string>();
  for (let triangle = 0; triangle + 2 < index.count; triangle += 3) {
    const ids = [index.getX(triangle), index.getX(triangle + 1), index.getX(triangle + 2)] as const;
    for (const [a, b] of [[0, 1], [1, 2], [2, 0]] as const) {
      const first = ids[a]!;
      const second = ids[b]!;
      edges.add(first < second ? `${first},${second}` : `${second},${first}`);
    }
  }
  const segments = new Set<number>();
  for (const [z, first] of vertexByZ) {
    const second = vertexByZ.get(z + spacing);
    if (second === undefined) continue;
    const key = first < second ? `${first},${second}` : `${second},${first}`;
    if (edges.has(key)) segments.add(z);
  }
  return segments;
}

function verticalEdgeVertices(mesh: THREE.Mesh, x: number): Array<{ z: number; y: number; index: number }> {
  const positions = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
  const byZ = new Map<number, { z: number; y: number; index: number }>();
  for (let i = 0; i < positions.count; i += 1) {
    if (Math.abs(positions.getX(i) - x) > 1e-4) continue;
    const z = Math.round(positions.getZ(i) * 1000) / 1000;
    byZ.set(z, { z, y: positions.getY(i), index: i });
  }
  return [...byZ.values()].sort((a, b) => a.z - b.z);
}

function verticalEdgeProfile(mesh: THREE.Mesh, x: number): Array<[number, number]> {
  return verticalEdgeVertices(mesh, x).map(({ z, y }) => [z, y]);
}

function indexedVerticalEdgeSpans(mesh: THREE.Mesh, x: number): Set<string> {
  const vertices = verticalEdgeVertices(mesh, x);
  const index = mesh.geometry.getIndex();
  const edges = new Set<string>();
  if (!index) return edges;
  for (let triangle = 0; triangle + 2 < index.count; triangle += 3) {
    const ids = [index.getX(triangle), index.getX(triangle + 1), index.getX(triangle + 2)] as const;
    for (const [a, b] of [[0, 1], [1, 2], [2, 0]] as const) {
      const first = ids[a]!;
      const second = ids[b]!;
      edges.add(first < second ? `${first},${second}` : `${second},${first}`);
    }
  }
  const spans = new Set<string>();
  for (let i = 0; i + 1 < vertices.length; i += 1) {
    const first = vertices[i]!.index;
    const second = vertices[i + 1]!.index;
    const key = first < second ? `${first},${second}` : `${second},${first}`;
    if (edges.has(key)) spans.add(`${vertices[i]!.z}-${vertices[i + 1]!.z}`);
  }
  return spans;
}

function interpolatedVerticalEdgeHeight(mesh: THREE.Mesh, x: number, z: number): number {
  const vertices = verticalEdgeVertices(mesh, x);
  for (let i = 0; i + 1 < vertices.length; i += 1) {
    const a = vertices[i]!;
    const b = vertices[i + 1]!;
    if (z < a.z - 1e-7 || z > b.z + 1e-7) continue;
    const t = (z - a.z) / Math.max(1e-9, b.z - a.z);
    return a.y + (b.y - a.y) * t;
  }
  throw new Error(`missing edge interpolation at ${x},${z}`);
}

function forEachGeometryCorner(geometry: THREE.BufferGeometry, callback: (vertexIndex: number) => void): void {
  if (geometry.index) {
    for (let corner = 0; corner < geometry.index.count; corner += 1) callback(geometry.index.array[corner]!);
    return;
  }
  const positions = geometry.getAttribute("position");
  for (let vertexIndex = 0; vertexIndex < positions.count; vertexIndex += 1) callback(vertexIndex);
}

function triangleOrientationStats(mesh: THREE.Mesh): { downward: number; verticalFins: number } {
  const positions = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
  const index = mesh.geometry.getIndex();
  let downward = 0;
  let verticalFins = 0;
  if (!index) return { downward, verticalFins };
  for (let triangle = 0; triangle + 2 < index.count; triangle += 3) {
    const ia = index.getX(triangle);
    const ib = index.getX(triangle + 1);
    const ic = index.getX(triangle + 2);
    const abx = positions.getX(ib) - positions.getX(ia);
    const abz = positions.getZ(ib) - positions.getZ(ia);
    const acx = positions.getX(ic) - positions.getX(ia);
    const acz = positions.getZ(ic) - positions.getZ(ia);
    const crossY = abz * acx - abx * acz;
    if (crossY < -1e-8) downward += 1;
    if (Math.abs(crossY) <= 1e-8) {
      const minY = Math.min(positions.getY(ia), positions.getY(ib), positions.getY(ic));
      const maxY = Math.max(positions.getY(ia), positions.getY(ib), positions.getY(ic));
      if (maxY - minY > 0.05) verticalFins += 1;
    }
  }
  return { downward, verticalFins };
}

function coversPointXZ(mesh: THREE.Mesh, x: number, z: number): boolean {
  const positions = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
  const index = mesh.geometry.getIndex();
  if (!index) return false;
  for (let triangle = 0; triangle + 2 < index.count; triangle += 3) {
    const ids = [index.getX(triangle), index.getX(triangle + 1), index.getX(triangle + 2)] as const;
    const xs = ids.map((id) => positions.getX(id));
    const zs = ids.map((id) => positions.getZ(id));
    const crosses = [0, 1, 2].map((vertex) => {
      const next = (vertex + 1) % 3;
      return (xs[next]! - xs[vertex]!) * (z - zs[vertex]!) - (zs[next]! - zs[vertex]!) * (x - xs[vertex]!);
    });
    const tolerance = 1e-7;
    if ((crosses[0]! >= -tolerance && crosses[1]! >= -tolerance && crosses[2]! >= -tolerance) ||
      (crosses[0]! <= tolerance && crosses[1]! <= tolerance && crosses[2]! <= tolerance)) {
      return true;
    }
  }
  return false;
}

function heightfieldColorAt(mesh: THREE.Mesh, x: number, z: number): [number, number, number] {
  const positions = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
  const colors = mesh.geometry.getAttribute("color") as THREE.BufferAttribute;
  for (let i = 0; i < positions.count; i += 1) {
    if (Math.abs(positions.getX(i) - x) < 1e-4 && Math.abs(positions.getZ(i) - z) < 1e-4) {
      return [colors.getX(i), colors.getY(i), colors.getZ(i)];
    }
  }
  throw new Error(`missing heightfield vertex at ${x},${z}`);
}

function woodInfluenceAt(controlMesh: THREE.Mesh, coverMesh: THREE.Mesh, x: number, z: number): number {
  const control = heightfieldColorAt(controlMesh, x, z);
  const covered = heightfieldColorAt(coverMesh, x, z);
  const baseRGB = colorRGB(GRASS_DARK);
  const woodRGB = colorRGB(WOOD_AREA);
  const redRatio = covered[0] / control[0];
  return (redRatio - 1) / (woodRGB[0] / baseRGB[0] - 1);
}

describe("terrain heightfield LOD", () => {
  it("materializes one decreasing-cost mesh for the active mip level", () => {
    const cases = [
      { cameraX: 0, lod: 1, triangles: 2048, stepIndex: 0 },
      { cameraX: 500, lod: 2, triangles: 512, stepIndex: 1 },
      { cameraX: 800, lod: 4, triangles: 128, stepIndex: 2 },
      { cameraX: 1000, lod: 8, triangles: 32, stepIndex: 3 },
    ] as const;
    for (const testCase of cases) {
      const world = flatWorld(33, 33);
      const { materials, terrain } = buildFlatTerrain(world);
      terrain.updateView(testCase.cameraX, 160);
      const meshes = heightfieldMeshes(terrain, 0, 0);
      expect(meshes).toHaveLength(1);
      expect(meshes[0]!.name.endsWith(`lod${testCase.lod}`)).toBe(true);
      expect(meshes[0]!.geometry.getIndex()!.count / 3).toBe(testCase.triangles);
      const expectedTrianglesByStep = [0, 0, 0, 0];
      expectedTrianglesByStep[testCase.stepIndex] = testCase.triangles;
      expect(terrain.heightfield).toEqual({
        tileCells: 32,
        tileCount: 1,
        lodSteps: [1, 2, 4, 8],
        trianglesByStep: expectedTrianglesByStep,
      });
      materials.dispose();
    }
  });

  it("renders quantized float32 height storage identically to plain arrays", () => {
    const plainWorld = flatWorld(9, 9);
    plainWorld.terrain!.heights = Array.from({ length: 9 * 9 }, (_, index) => ((index * 7) % 13 - 6) / 10);
    const typedWorld = flatWorld(9, 9);
    const typedHeights = Float32Array.from(plainWorld.terrain!.heights);
    markQuantizedHeightStorage(typedHeights, 10);
    typedWorld.terrain!.heights = typedHeights;

    const snapshot = (terrain: { group: THREE.Group }) => {
      const rows: Array<Record<string, unknown>> = [];
      terrain.group.traverse((object) => {
        if (!(object instanceof THREE.Mesh) || !object.name.startsWith("terrain-heightfield-")) return;
        const geometry = object.geometry;
        rows.push({
          name: object.name,
          position: Array.from(geometry.getAttribute("position").array),
          normal: Array.from(geometry.getAttribute("normal").array),
          color: Array.from(geometry.getAttribute("color").array),
          index: Array.from(geometry.getIndex()?.array ?? []),
        });
      });
      return rows.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    };

    const plain = buildFlatTerrain(plainWorld);
    const typed = buildFlatTerrain(typedWorld);
    expect(typed.terrain.heightfield).toEqual(plain.terrain.heightfield);
    expect(snapshot(typed.terrain)).toEqual(snapshot(plain.terrain));
    plain.materials.dispose();
    typed.materials.dispose();
  });

  it("materializes partial world-edge tiles exactly once", () => {
    const world = flatWorld(40, 35);
    const { materials, terrain } = buildFlatTerrain(world);
    expect(terrain.heightfield?.tileCount).toBe(4);
    const meshes: THREE.Mesh[] = [];
    terrain.group.traverse((object) => {
      if (object instanceof THREE.Mesh && object.name.startsWith("terrain-heightfield-")) meshes.push(object);
    });
    expect(meshes).toHaveLength(4);
    expect(new Set(meshes.map((mesh) => mesh.name)).size).toBe(4);
    expect(meshes.every((mesh) => mesh.visible)).toBe(true);
    materials.dispose();
  });

  it("uses hysteresis when switching between near and coarser tile levels", () => {
    const world = flatWorld(33, 33);
    const { materials, terrain } = buildFlatTerrain(world);
    const visibleLevel = () => {
      const meshes = heightfieldMeshes(terrain, 0, 0);
      expect(meshes).toHaveLength(1);
      const step = Number(meshes[0]!.name.match(/lod(\d+)$/)?.[1]);
      return [1, 2, 4, 8].indexOf(step);
    };

    terrain.updateView(0, 160);
    expect(visibleLevel()).toBe(0);
    terrain.updateView(490, 160);
    expect(visibleLevel()).toBe(0);
    terrain.updateView(499, 160);
    expect(visibleLevel()).toBe(1);
    terrain.updateView(450, 160);
    expect(visibleLevel()).toBe(1);
    terrain.updateView(410, 160);
    expect(visibleLevel()).toBe(0);
    materials.dispose();
  });

  it("uses resolution-scaled terrain distances without mutating authoritative heights", () => {
    const world = flatWorld(33, 33);
    const sourceHeights = [...world.terrain!.heights];
    const sampler = createTerrainSampler(world.terrain);
    const sampleBefore = sampler.sampleHeight(115, 115);
    const materials = createWorldMaterials();
    const chunks = new ChunkBuilder(128);
    const terrain = buildTerrain(world, chunks, materials, sampler);

    terrain.updateView(450, 160);
    expect(heightfieldMeshes(terrain, 0, 0)[0]!.name.endsWith("lod1")).toBe(true);
    terrain.updateView(450, 160, { distanceScale: 0.6 });
    expect(heightfieldMeshes(terrain, 0, 0)[0]!.name.endsWith("lod2")).toBe(true);
    expect(world.terrain!.heights).toEqual(sourceHeights);
    expect(sampler.sampleHeight(115, 115)).toBeCloseTo(sampleBefore, 8);
    materials.dispose();
  });

  it("applies renderer quality and dynamic resolution to terrain LODs", () => {
    const lowWorld = flatWorld(33, 33);
    const lowRenderer = createWorldRenderer(lowWorld, { quality: "low", shadows: false });
    lowRenderer.update(0, "low", "summer", { cameraX: 470, cameraZ: 160, resolutionScale: 1 });
    expect(heightfieldMeshes(lowRenderer, 0, 0)[0]!.name.endsWith("lod2")).toBe(true);
    lowRenderer.dispose();

    const highWorld = flatWorld(33, 33);
    const highRenderer = createWorldRenderer(highWorld, { quality: "high", shadows: false });
    highRenderer.update(0, "high", "summer", { cameraX: 470, cameraZ: 160, resolutionScale: 1 });
    expect(heightfieldMeshes(highRenderer, 0, 0)[0]!.name.endsWith("lod1")).toBe(true);
    highRenderer.update(0.1, "high", "summer", { cameraX: 470, cameraZ: 160, resolutionScale: 0.6 });
    expect(heightfieldMeshes(highRenderer, 0, 0)[0]!.name.endsWith("lod2")).toBe(true);
    highRenderer.dispose();
  });

  it("keeps the exact shared edge polyline when adjacent tiles use different LODs", () => {
    const world = flatWorld(65, 33);
    for (let gz = 0; gz < 33; gz += 1) {
      for (let gx = 0; gx < 65; gx += 1) {
        world.terrain!.heights[gz * 65 + gx] = Math.sin(gx * 0.37) * 4 + Math.cos(gz * 0.29) * 3;
      }
    }
    const { materials, terrain } = buildFlatTerrain(world);
    terrain.updateView(160, 160);

    const left = heightfieldMeshes(terrain, 0, 0).find((mesh) => mesh.visible);
    const right = heightfieldMeshes(terrain, 32, 0).find((mesh) => mesh.visible);
    expect(left?.name.endsWith("lod1")).toBe(true);
    expect(right?.name.endsWith("lod2")).toBe(true);

    const leftEdge = edgeHeights(left!, 320);
    const rightEdge = edgeHeights(right!, 320);
    const leftSegments = indexedVerticalEdgeSegments(left!, 320, 10);
    const rightSegments = indexedVerticalEdgeSegments(right!, 320, 10);
    for (let z = 0; z <= 320; z += 10) {
      expect(leftEdge.has(z)).toBe(true);
      expect(rightEdge.has(z)).toBe(true);
      expect(leftEdge.get(z)).toBeCloseTo(rightEdge.get(z)!, 6);
      expect(coversPointXZ(left!, 320, z)).toBe(true);
      expect(coversPointXZ(right!, 320, z)).toBe(true);
      if (z < 320) {
        expect(leftSegments.has(z)).toBe(true);
        expect(rightSegments.has(z)).toBe(true);
      }
    }
    materials.dispose();
  });

  it("keeps indexed inner edge segments exact when adjacent inner tiles use different LODs", () => {
    const { materials, terrain } = buildFlatTerrain(innerSeamWorld());
    terrain.updateView(80, 164);

    const left = innerHeightfieldMeshes(terrain).find((mesh) => mesh.name === "terrain-inner-heightfield-0-0-lod1");
    const right = innerHeightfieldMeshes(terrain).find((mesh) => mesh.name === "terrain-inner-heightfield-64-0-lod2");
    expect(left).toBeDefined();
    expect(right).toBeDefined();

    const leftEdge = edgeHeights(left!, 168);
    const rightEdge = edgeHeights(right!, 168);
    const leftSegments = indexedVerticalEdgeSegments(left!, 168, 2);
    const rightSegments = indexedVerticalEdgeSegments(right!, 168, 2);
    for (let z = 100; z <= 228; z += 2) {
      expect(leftEdge.has(z)).toBe(true);
      expect(rightEdge.has(z)).toBe(true);
      expect(leftEdge.get(z)).toBeCloseTo(rightEdge.get(z)!, 6);
      if (z < 228) {
        expect(leftSegments.has(z)).toBe(true);
        expect(rightSegments.has(z)).toBe(true);
      }
    }
    materials.dispose();
  });

  it("refines curved inner coarse seams at walking-scale tolerance", () => {
    const world = innerSeamWorld();
    const inner = world.terrain!.inner!;
    inner.heights.fill(0);
    const seamHeight = (gz: number): number => {
      if (gz < 16 || gz > 32) return 0;
      return Math.sin(((gz - 16) / 16) * Math.PI) * 0.24;
    };
    for (let gz = 0; gz < inner.rows; gz += 1) inner.heights[gz * inner.cols + 64] = seamHeight(gz);
    const { materials, terrain } = buildFlatTerrain(world);
    terrain.updateView(1000, 164);

    const left = innerHeightfieldMeshes(terrain).find((mesh) => mesh.name === "terrain-inner-heightfield-0-0-lod8");
    const right = innerHeightfieldMeshes(terrain).find((mesh) => mesh.name === "terrain-inner-heightfield-64-0-lod8");
    expect(left).toBeDefined();
    expect(right).toBeDefined();
    expect(verticalEdgeProfile(left!, 168)).toEqual(verticalEdgeProfile(right!, 168));
    expect(indexedVerticalEdgeSpans(left!, 168)).toEqual(indexedVerticalEdgeSpans(right!, 168));
    for (let gz = 0; gz <= 64; gz += 1) {
      const z = 100 + gz * 2;
      expect(Math.abs(interpolatedVerticalEdgeHeight(left!, 168, z) - seamHeight(gz)), `inner edge error at ${z}`).toBeLessThanOrEqual(0.080001);
    }
    materials.dispose();
  });

  it("uses coarse shared edges when adjacent tiles hold the same coarse LOD", () => {
    const world = flatWorld(65, 33);
    const { materials, terrain } = buildFlatTerrain(world);
    terrain.updateView(2000, 160);

    for (const tileX of [0, 32] as const) {
      const meshes = heightfieldMeshes(terrain, tileX, 0);
      expect(meshes).toHaveLength(1);
      expect(meshes[0]!.name.endsWith("lod8")).toBe(true);
      expect(meshes[0]!.geometry.getIndex()!.count / 3).toBe(32);
    }
    materials.dispose();
  });

  it("adaptively refines curved coarse seams without splitting indexed continuity", () => {
    const world = flatWorld(65, 33);
    const seamHeight = (gz: number): number => {
      if (gz < 8 || gz > 16) return 0;
      return Math.sin(((gz - 8) / 8) * Math.PI) * 4;
    };
    for (let gz = 0; gz < 33; gz += 1) world.terrain!.heights[gz * 65 + 32] = seamHeight(gz);
    const { materials, terrain } = buildFlatTerrain(world);
    terrain.updateView(2000, 160);

    const left = heightfieldMeshes(terrain, 0, 0)[0]!;
    const right = heightfieldMeshes(terrain, 32, 0)[0]!;
    expect(left.name.endsWith("lod8")).toBe(true);
    expect(right.name.endsWith("lod8")).toBe(true);
    expect(verticalEdgeProfile(left, 320)).toEqual(verticalEdgeProfile(right, 320));
    expect(indexedVerticalEdgeSpans(left, 320)).toEqual(indexedVerticalEdgeSpans(right, 320));
    expect(interpolatedVerticalEdgeHeight(left, 320, 120)).toBeCloseTo(4, 5);
    for (let gz = 0; gz <= 32; gz += 1) {
      const z = gz * 10;
      expect(Math.abs(interpolatedVerticalEdgeHeight(left, 320, z) - seamHeight(gz)), `edge error at ${z}`).toBeLessThanOrEqual(0.400001);
    }
    materials.dispose();
  });

  it("moves broad woodland color onto the heightfield instead of a redundant cap", () => {
    const world = flatWorld(33, 33);
    world.areas.push({
      id: "broad-wood",
      outline: [[40, 40], [280, 40], [280, 280], [40, 280]],
      kind: "wood",
    });
    const materials = createWorldMaterials();
    const chunks = new ChunkBuilder(128);
    const terrain = buildTerrain(world, chunks, materials);
    const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });
    expect(built.group.children).toHaveLength(0);

    const mesh = heightfieldMeshes(terrain, 0, 0).find((candidate) => candidate.name.endsWith("lod1"))!;
    const positions = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    const colors = mesh.geometry.getAttribute("color") as THREE.BufferAttribute;
    let inside: [number, number] | undefined;
    let outside: [number, number] | undefined;
    for (let i = 0; i < positions.count; i += 1) {
      const x = positions.getX(i);
      const z = positions.getZ(i);
      if (x === 160 && z === 160) inside = [colors.getX(i), colors.getY(i)];
      if (x === 0 && z === 0) outside = [colors.getX(i), colors.getY(i)];
    }
    expect(inside).toBeDefined();
    expect(outside).toBeDefined();
    expect(inside![0]).toBeGreaterThan(inside![1]);
    expect(outside![0]).toBeLessThan(outside![1]);
    materials.dispose();
  });

  it("feathers natural cover boundaries without changing heightfield geometry", () => {
    const controlWorld = flatWorld(33, 33);
    const coverWorld = flatWorld(33, 33);
    coverWorld.areas.push({
      id: "feathered-wood",
      outline: [[100, 100], [200, 100], [200, 200], [100, 200]],
      kind: "wood",
    });
    const control = buildFlatTerrain(controlWorld);
    const covered = buildFlatTerrain(coverWorld);
    const controlMesh = heightfieldMeshes(control.terrain, 0, 0).find((mesh) => mesh.name.endsWith("lod1"))!;
    const coverMesh = heightfieldMeshes(covered.terrain, 0, 0).find((mesh) => mesh.name.endsWith("lod1"))!;

    expect(Array.from(coverMesh.geometry.getAttribute("position").array)).toEqual(Array.from(controlMesh.geometry.getAttribute("position").array));
    expect(Array.from(coverMesh.geometry.getAttribute("normal").array)).toEqual(Array.from(controlMesh.geometry.getAttribute("normal").array));
    expect(Array.from(coverMesh.geometry.getIndex()?.array ?? [])).toEqual(Array.from(controlMesh.geometry.getIndex()?.array ?? []));

    const woodness = (x: number): number => woodInfluenceAt(controlMesh, coverMesh, x, 150);
    expect(woodness(70)).toBe(0);
    expect(woodness(80)).toBe(0);
    expect(Number(woodness(90).toFixed(4))).toBe(0.1955);
    expect(Number(woodness(100).toFixed(4))).toBe(0.8035);
    expect(Number(woodness(110).toFixed(4))).toBe(1);
    expect(Number(woodness(150).toFixed(4))).toBe(1);
    control.materials.dispose();
    covered.materials.dispose();
  });

  it("preserves narrow wooded strips while feathering their edges", () => {
    const controlWorld = flatWorld(33, 33);
    const stripWorld = flatWorld(33, 33);
    stripWorld.areas.push({
      id: "narrow-wood-strip",
      outline: [[96, 50], [104, 50], [104, 250], [96, 250]],
      kind: "wood",
    });
    const control = buildFlatTerrain(controlWorld);
    const stripped = buildFlatTerrain(stripWorld);
    const controlMesh = heightfieldMeshes(control.terrain, 0, 0).find((mesh) => mesh.name.endsWith("lod1"))!;
    const stripMesh = heightfieldMeshes(stripped.terrain, 0, 0).find((mesh) => mesh.name.endsWith("lod1"))!;

    const edgeInfluence = woodInfluenceAt(controlMesh, stripMesh, 90, 150);
    const centerInfluence = woodInfluenceAt(controlMesh, stripMesh, 100, 150);
    expect(edgeInfluence).toBeGreaterThan(0.12);
    expect(edgeInfluence).toBeLessThan(0.3);
    expect(centerInfluence).toBeGreaterThan(0.7);
    expect(centerInfluence).toBeLessThan(0.9);
    expect(centerInfluence).toBeGreaterThan(edgeInfluence * 3);
    control.materials.dispose();
    stripped.materials.dispose();
  });

  it("ramps inner-grid cover feathering at dense lattice spacing instead of plateaus", () => {
    const controlWorld = nestedWorld();
    const coverWorld = nestedWorld();
    coverWorld.areas.push({
      id: "inner-feathered-wood",
      outline: [[150, 130], [190, 130], [190, 190], [150, 190]],
      kind: "wood",
    });
    const control = buildFlatTerrain(controlWorld);
    const covered = buildFlatTerrain(coverWorld);
    control.terrain.updateView(150, 150);
    covered.terrain.updateView(150, 150);
    const controlMesh = innerHeightfieldMeshes(control.terrain).find((mesh) => mesh.name === "terrain-inner-heightfield-0-0-lod1")!;
    const coverMesh = innerHeightfieldMeshes(covered.terrain).find((mesh) => mesh.name === "terrain-inner-heightfield-0-0-lod1")!;

    const woodness = (x: number): number => woodInfluenceAt(controlMesh, coverMesh, x, 160);
    expect(woodness(144)).toBe(0);
    expect(woodness(146)).toBeGreaterThan(0.05);
    expect(woodness(148)).toBeGreaterThan(woodness(146) + 0.03);
    expect(woodness(150)).toBeGreaterThan(woodness(148) + 0.2);
    expect(woodness(152)).toBeGreaterThan(woodness(150) + 0.03);
    expect(woodness(152)).toBeLessThan(0.95);
    expect(Number(woodness(150).toFixed(4))).toBe(0.7967);
    control.materials.dispose();
    covered.materials.dispose();
  });

  it("keeps coarse LOD normals finite and upward on flat terrain", () => {
    const world = flatWorld(33, 33);
    const { materials, terrain } = buildFlatTerrain(world);
    for (const mesh of heightfieldMeshes(terrain, 0, 0)) {
      const normals = mesh.geometry.getAttribute("normal") as THREE.BufferAttribute;
      expect(normals.count).toBeGreaterThan(0);
      for (let i = 0; i < normals.count; i += 1) {
        expect(Number.isFinite(normals.getX(i))).toBe(true);
        expect(Number.isFinite(normals.getY(i))).toBe(true);
        expect(Number.isFinite(normals.getZ(i))).toBe(true);
        expect(normals.getY(i)).toBeCloseTo(1, 5);
      }
    }
    materials.dispose();
  });

  it("points coarse LOD normals uphill-opposite for southward-rising terrain", () => {
    const world = flatWorld(33, 33);
    for (let gz = 0; gz < 33; gz += 1) {
      for (let gx = 0; gx < 33; gx += 1) world.terrain!.heights[gz * 33 + gx] = gz * 2;
    }
    const { materials, terrain } = buildFlatTerrain(world);
    const mesh = heightfieldMeshes(terrain, 0, 0).find((candidate) => candidate.name.endsWith("lod1"))!;
    const normals = mesh.geometry.getAttribute("normal") as THREE.BufferAttribute;
    expect(normals.count).toBeGreaterThan(0);
    for (let i = 0; i < normals.count; i += 1) {
      expect(normals.getZ(i)).toBeLessThan(0);
      expect(normals.getY(i)).toBeGreaterThan(0);
    }
    materials.dispose();
  });

  it("keeps coarse seam triangles upward and omits vertical zero-area fins", () => {
    const world = flatWorld(33, 33);
    for (let gz = 0; gz < 33; gz += 1) {
      for (let gx = 0; gx < 33; gx += 1) {
        world.terrain!.heights[gz * 33 + gx] = Math.sin(gx * 0.37) * 4 + Math.cos(gz * 0.29) * 3;
      }
    }
    const { materials, terrain } = buildFlatTerrain(world);
    terrain.updateView(2000, 160);
    for (const mesh of heightfieldMeshes(terrain, 0, 0)) {
      expect(mesh.name.endsWith("lod8")).toBe(true);
      expect(triangleOrientationStats(mesh), mesh.name).toEqual({ downward: 0, verticalFins: 0 });
    }
    materials.dispose();
  });

  it("keeps continuous horizontal coverage after removing degenerate seam triangles", () => {
    const world = flatWorld(33, 33);
    for (let gz = 0; gz < 33; gz += 1) {
      for (let gx = 0; gx < 33; gx += 1) {
        world.terrain!.heights[gz * 33 + gx] = Math.sin(gx * 0.37) * 4 + Math.cos(gz * 0.29) * 3;
      }
    }
    const { materials, terrain } = buildFlatTerrain(world);
    terrain.updateView(2000, 160);
    for (const mesh of heightfieldMeshes(terrain, 0, 0)) {
      expect(mesh.name.endsWith("lod8")).toBe(true);
      for (let z = 5; z < 320; z += 10) {
        for (let x = 5; x < 320; x += 10) {
          expect(coversPointXZ(mesh, x, z), `${mesh.name} at ${x},${z}`).toBe(true);
        }
      }
    }
    materials.dispose();
  });

  it("keeps coarse inner seam triangles upward and free of vertical fins", () => {
    const world = nestedWorld();
    const inner = world.terrain!.inner!;
    for (let gz = 0; gz < inner.rows; gz += 1) {
      for (let gx = 0; gx < inner.cols; gx += 1) {
        inner.heights[gz * inner.cols + gx] = 5 + Math.sin(gx * 0.41) * 2 + Math.cos(gz * 0.31) * 1.7;
      }
    }
    const { materials, terrain } = buildFlatTerrain(world);
    terrain.updateView(1000, 1000);

    const meshes = innerHeightfieldMeshes(terrain);
    expect(meshes.length).toBeGreaterThan(0);
    expect(meshes.every((mesh) => mesh.name.endsWith("lod8"))).toBe(true);
    for (const mesh of meshes) {
      expect(triangleOrientationStats(mesh), mesh.name).toEqual({ downward: 0, verticalFins: 0 });
    }
    materials.dispose();
  });

  it("keeps combined outer and inner horizontal coverage continuous across the blend boundary", () => {
    const { materials, terrain } = buildFlatTerrain(nestedWorld());
    terrain.updateView(150, 150);
    const meshes = visibleHeightfieldMeshes(terrain);
    expect(meshes.length).toBeGreaterThan(0);
    for (let z = 5; z < 400; z += 10) {
      for (let x = 5; x < 400; x += 10) {
        expect(meshes.some((mesh) => coversPointXZ(mesh, x, z)), `coverage at ${x},${z}`).toBe(true);
      }
    }
    materials.dispose();
  });

  it("keeps the designed central Lawn cap instead of reducing it to heightfield cover color", () => {
    const world = lawnWorld();
    const materials = createWorldMaterials();
    const chunks = new ChunkBuilder(128);
    buildTerrain(world, chunks, materials);
    const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });

    let capVertices = 0;
    built.group.traverse((object) => {
      if (!(object instanceof THREE.Mesh) || !object.name.endsWith("-solid")) return;
      const positions = object.geometry.getAttribute("position") as THREE.BufferAttribute;
      forEachGeometryCorner(object.geometry, (i) => {
        if (Math.abs(positions.getY(i)) < 1e-5) capVertices += 1;
      });
    });
    expect(capVertices).toBeGreaterThan(100);
    materials.dispose();
  });

  it("uses dense restrained color bands on the Lawn instead of raised wedge ribbons", () => {
    const world = lawnWorld();
    const materials = createWorldMaterials();
    const chunks = new ChunkBuilder(1024);
    buildTerrain(world, chunks, materials);
    const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });

    let ribbonVertices = 0;
    let capVertices = 0;
    const greenValues: number[] = [];
    built.group.traverse((object) => {
      if (!(object instanceof THREE.Mesh) || !object.name.endsWith("-solid")) return;
      const positions = object.geometry.getAttribute("position") as THREE.BufferAttribute;
      const colors = object.geometry.getAttribute("color") as THREE.BufferAttribute;
      forEachGeometryCorner(object.geometry, (i) => {
        const x = positions.getX(i);
        const y = positions.getY(i);
        const z = positions.getZ(i);
        if (Math.abs(y - 0.024) <= 1e-5) ribbonVertices += 1;
        if (Math.abs(y) > 1e-5 || x <= 291 || x >= 349 || z <= 321 || z >= 579) return;
        capVertices += 1;
        greenValues.push(colors.getY(i));
      });
    });

    expect(ribbonVertices).toBe(0);
    expect(capVertices).toBeGreaterThan(1800);
    const minGreen = Math.min(...greenValues);
    const maxGreen = Math.max(...greenValues);
    expect(maxGreen - minGreen).toBeGreaterThan(0.015);
    expect(maxGreen / minGreen).toBeLessThan(1.17);
    materials.dispose();
  });

  it("uses smooth terrain-following normals on displaced horizontal caps", () => {
    const world = flatWorld(3, 3);
    world.terrain!.heights = [
      0, 2, 0,
      4, 1, 3,
      0, 2, 0,
    ];
    world.areas.push({
      id: "small-sloped-lawn",
      outline: [[2, 2], [18, 2], [18, 18], [2, 18]],
      kind: "grass",
    });
    const materials = createWorldMaterials();
    const chunks = new ChunkBuilder(1024);
    buildTerrain(world, chunks, materials);
    const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });

    const normalsByPosition = new Map<string, [number, number, number][]>();
    built.group.traverse((object) => {
      if (!(object instanceof THREE.Mesh) || !object.name.endsWith("-solid")) return;
      const positions = object.geometry.getAttribute("position") as THREE.BufferAttribute;
      const normals = object.geometry.getAttribute("normal") as THREE.BufferAttribute;
      forEachGeometryCorner(object.geometry, (i) => {
        const key = `${positions.getX(i).toFixed(4)},${positions.getZ(i).toFixed(4)}`;
        const list = normalsByPosition.get(key) ?? [];
        list.push([normals.getX(i), normals.getY(i), normals.getZ(i)]);
        normalsByPosition.set(key, list);
      });
    });

    let sharedPositions = 0;
    for (const normals of normalsByPosition.values()) {
      if (normals.length < 2) continue;
      sharedPositions += 1;
      const [x, y, z] = normals[0]!;
      for (const normal of normals.slice(1)) {
        expect(normal[0]).toBeCloseTo(x, 5);
        expect(normal[1]).toBeCloseTo(y, 5);
        expect(normal[2]).toBeCloseTo(z, 5);
      }
    }
    expect(sharedPositions).toBeGreaterThan(0);
    materials.dispose();
  });

  it("renders the blended inner lattice densely while clipping outer triangles out of the core", () => {
    const { materials, terrain } = buildFlatTerrain(nestedWorld());
    terrain.updateView(150, 150);

    const dense = innerHeightfieldMeshes(terrain).find((mesh) => mesh.name === "terrain-inner-heightfield-0-0-lod1");
    expect(dense).toBeDefined();
    const positions = dense!.geometry.getAttribute("position") as THREE.BufferAttribute;
    let centerHeight: number | undefined;
    let boundaryHeight: number | undefined;
    let blendHeight: number | undefined;
    for (let i = 0; i < positions.count; i += 1) {
      if (Math.abs(positions.getX(i) - 150) < 1e-5 && Math.abs(positions.getZ(i) - 150) < 1e-5) centerHeight = positions.getY(i);
      if (Math.abs(positions.getX(i) - 100) < 1e-5 && Math.abs(positions.getZ(i) - 150) < 1e-5) boundaryHeight = positions.getY(i);
      if (Math.abs(positions.getX(i) - 110) < 1e-5 && Math.abs(positions.getZ(i) - 150) < 1e-5) blendHeight = positions.getY(i);
    }
    expect(centerHeight).toBeCloseTo(5, 5);
    expect(boundaryHeight).toBeCloseTo(0, 5);
    expect(blendHeight).toBeCloseTo(2.5, 5);

    terrain.group.traverse((object) => {
      if (!(object instanceof THREE.Mesh) || !object.name.startsWith("terrain-heightfield-") || !object.visible) return;
      const outerPositions = object.geometry.getAttribute("position") as THREE.BufferAttribute;
      const index = object.geometry.getIndex();
      expect(index).not.toBeNull();
      for (let triangle = 0; triangle + 2 < index!.count; triangle += 3) {
        let cx = 0;
        let cz = 0;
        for (let vertex = 0; vertex < 3; vertex += 1) {
          const vertexIndex = index!.getX(triangle + vertex);
          cx += outerPositions.getX(vertexIndex) / 3;
          cz += outerPositions.getZ(vertexIndex) / 3;
        }
        expect(cx > 100.0001 && cx < 199.9999 && cz > 100.0001 && cz < 199.9999).toBe(false);
      }
    });
    materials.dispose();
  });

  it("keeps only one lazily rebuilt inner mesh per tile across LOD transitions", () => {
    const { materials, terrain } = buildFlatTerrain(nestedWorld());
    terrain.updateView(150, 150);
    expect(innerHeightfieldMeshes(terrain).some((mesh) => mesh.name.endsWith("lod1"))).toBe(true);

    terrain.updateView(320, 150);
    expect(innerHeightfieldMeshes(terrain).every((mesh) => mesh.name.endsWith("lod2"))).toBe(true);
    terrain.updateView(430, 150);
    expect(innerHeightfieldMeshes(terrain).every((mesh) => mesh.name.endsWith("lod4"))).toBe(true);

    terrain.updateView(1000, 1000);
    const meshes = innerHeightfieldMeshes(terrain);
    expect(meshes.length).toBeGreaterThan(0);
    expect(meshes.every((mesh) => mesh.name.endsWith("lod8"))).toBe(true);
    expect(new Set(meshes.map((mesh) => mesh.name)).size).toBe(meshes.length);

    terrain.updateView(150, 150);
    const firstNearBudget = [...terrain.heightfield!.trianglesByStep];
    terrain.updateView(1000, 1000);
    terrain.updateView(150, 150);
    expect([...terrain.heightfield!.trianglesByStep]).toEqual(firstNearBudget);
    materials.dispose();
  });
});

function lawnWorld(): WorldSnapshot {
  const world = flatWorld(65, 65);
  world.landmarks.push(
    { id: "rotunda", name: "Rotunda", position: [320, 600], radius: 30, category: "core", description: "test" },
    { id: "old-cabell-hall", name: "Old Cabell Hall", position: [320, 300], radius: 30, category: "core", description: "test" },
  );
  world.areas.push({
    id: "central-lawn",
    outline: [[290, 580], [350, 580], [350, 320], [290, 320]],
    kind: "grass",
  });
  return world;
}
