import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials } from "../src/game/render/materials";
import { ChunkBuilder } from "../src/game/world/chunks";
import { buildTerrain } from "../src/game/world/terrain";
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

function heightfieldMeshes(terrain: ReturnType<typeof buildTerrain>, tileX: number, tileZ: number): THREE.Mesh[] {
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

describe("terrain heightfield LOD", () => {
  it("builds decreasing triangle budgets for each mip level", () => {
    const world = flatWorld(33, 33);
    const { materials, terrain } = buildFlatTerrain(world);
    expect(terrain.heightfield).toEqual({
      tileCells: 32,
      tileCount: 1,
      lodSteps: [1, 2, 4, 8],
      trianglesByStep: [2048, 576, 224, 144],
    });
    materials.dispose();
  });

  it("uses hysteresis when switching between near and coarser tile levels", () => {
    const world = flatWorld(33, 33);
    const { materials, terrain } = buildFlatTerrain(world);
    const meshes = heightfieldMeshes(terrain, 0, 0);
    expect(meshes).toHaveLength(4);
    const visibleLevel = () => meshes.findIndex((mesh) => mesh.visible);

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
    for (let z = 0; z <= 320; z += 10) {
      expect(leftEdge.has(z)).toBe(true);
      expect(rightEdge.has(z)).toBe(true);
      expect(leftEdge.get(z)).toBeCloseTo(rightEdge.get(z)!, 6);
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
      for (let i = 0; i < positions.count; i += 1) {
        if (Math.abs(positions.getY(i)) < 1e-5) capVertices += 1;
      }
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
      for (let i = 0; i < positions.count; i += 1) {
        const x = positions.getX(i);
        const y = positions.getY(i);
        const z = positions.getZ(i);
        if (Math.abs(y - 0.024) <= 1e-5) ribbonVertices += 1;
        if (Math.abs(y) > 1e-5 || x <= 291 || x >= 349 || z <= 321 || z >= 579) continue;
        capVertices += 1;
        greenValues.push(colors.getY(i));
      }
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
      for (let i = 0; i < positions.count; i += 1) {
        const key = `${positions.getX(i).toFixed(4)},${positions.getZ(i).toFixed(4)}`;
        const list = normalsByPosition.get(key) ?? [];
        list.push([normals.getX(i), normals.getY(i), normals.getZ(i)]);
        normalsByPosition.set(key, list);
      }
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
