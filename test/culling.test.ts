import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { WorldSnapshot } from "../src/types/world";
import { createWorldRenderer } from "../src/game/world";
import { buildVegetation } from "../src/game/world/vegetation";
import { createSink, type GeometrySink } from "../src/game/render/merge";
import { pushFlatRibbonTo } from "../src/game/world/ribbons";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";

function smallWorld(): WorldSnapshot {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: -600, minZ: -600, maxX: 600, maxZ: 600 };
  return world;
}

describe("chunked vegetation LOD", () => {
  it("splits trees into spatial cells", () => {
    const world = smallWorld();
    for (let i = 0; i < 4; i += 1) {
      world.points.push({ id: `tree-near-${i}`, position: [10 + i * 4, 10], kind: "tree" });
      world.points.push({ id: `tree-far-${i}`, position: [900 + i * 4, 900], kind: "tree" });
    }
    const vegetation = buildVegetation(world);
    const names = vegetation.group.children.map((child) => child.name);
    expect(names.filter((n) => n.startsWith("tree-trunks-")).length).toBe(2);
    expect(names.filter((n) => n.startsWith("tree-canopies-")).length).toBe(6);
    vegetation.dispose();
  });

  it("drops trunks and canopies by distance band", () => {
    const world = smallWorld();
    for (let i = 0; i < 5; i += 1) {
      world.points.push({ id: `tree-a-${i}`, position: [i * 3, 0], kind: "tree" });
    }
    for (let i = 0; i < 5; i += 1) {
      world.points.push({ id: `tree-b-${i}`, position: [600 + i * 3, 0], kind: "tree" });
    }
    for (let i = 0; i < 5; i += 1) {
      world.points.push({ id: `tree-c-${i}`, position: [1100 + i * 3, 0], kind: "tree" });
    }
    const vegetation = buildVegetation(world);
    const instanced = vegetation.group.children.filter(
      (child): child is THREE.InstancedMesh => child instanceof THREE.InstancedMesh,
    );
    const trunks = instanced.filter((mesh) => mesh.name.startsWith("tree-trunks-"));
    const canopies = instanced.filter((mesh) => mesh.name.startsWith("tree-canopies-"));
    expect(trunks).toHaveLength(3);
    expect(canopies).toHaveLength(9);

    vegetation.updateView(0, 0);
    expect(trunks.filter((m) => m.visible)).toHaveLength(2);
    const canopyCellKey = (mesh: THREE.InstancedMesh) => {
      const match = /^tree-canopies-(-?\d+,-?\d+)-(?:spreading|rounded|upright)$/.exec(mesh.name);
      return match?.[1] ?? null;
    };
    const detailedCells = new Set(["0,0", "1,0"]);
    const visiblePositiveCanopies = canopies.filter((mesh) => mesh.count > 0 && detailedCells.has(canopyCellKey(mesh) ?? ""));
    expect(canopies.filter((mesh) => mesh.visible)).toEqual(visiblePositiveCanopies);
    expect(visiblePositiveCanopies.length).toBeGreaterThan(0);
    expect(canopies.some((mesh) => canopyCellKey(mesh) === "2,0" && mesh.visible)).toBe(false);

    vegetation.updateView(2000, 0);
    expect(trunks.filter((m) => m.visible)).toHaveLength(0);
    expect(canopies.filter((m) => m.visible)).toHaveLength(0);
    vegetation.dispose();
  });

  it("hides canopies in winter but keeps trunks in the near band", () => {
    const world = smallWorld();
    world.points.push({ id: "tree-x", position: [5, 5], kind: "tree" });
    const vegetation = buildVegetation(world);
    vegetation.updateView(0, 0);
    vegetation.setSeason("winter");
    const instanced = vegetation.group.children.filter(
      (child): child is THREE.InstancedMesh => child instanceof THREE.InstancedMesh,
    );
    const trunks = instanced.find((mesh) => mesh.name.startsWith("tree-trunks-"));
    const canopies = instanced.filter((mesh) => mesh.name.startsWith("tree-canopies-"));
    expect(trunks?.visible).toBe(true);
    expect(canopies.some((mesh) => mesh.count > 0 && mesh.visible)).toBe(false);
    vegetation.setSeason("summer");
    expect(canopies.some((mesh) => mesh.count > 0 && mesh.visible)).toBe(true);
    vegetation.dispose();
  });
});

describe("cell-aware geometry routing", () => {
  it("spreads a long ribbon across per-segment sinks", () => {
    const sinks = new Map<string, GeometrySink>();
    const resolve = (x: number, z: number): GeometrySink => {
      const key = `${Math.floor(x / 128)},${Math.floor(z / 128)}`;
      let sink = sinks.get(key);
      if (!sink) {
        sink = createSink();
        sinks.set(key, sink);
      }
      return sink;
    };
    const points: [number, number][] = [];
    for (let x = -600; x <= 600; x += 30) points.push([x, 0]);
    pushFlatRibbonTo(points, 4, 0.1, 0xff0000, resolve);
    expect(sinks.size).toBeGreaterThan(8);
    let triangles = 0;
    for (const sink of sinks.values()) triangles += sink.triangleCount;
    expect(triangles).toBe((points.length - 1) * 2);
  });
});

describe("world renderer distance gating", () => {
  it("hides merged window detail at distance and restores it nearby", () => {
    const world = smallWorld();
    world.buildings.push({
      id: "tower",
      footprint: [
        [390, -10],
        [410, -10],
        [410, 10],
        [390, 10],
      ],
      height: 16,
      kind: "academic",
      roof: "flat",
      material: "brick",
    });
    const renderer = createWorldRenderer(world, { chunkSize: 128 });
    const windowMeshes: THREE.Mesh[] = [];
    renderer.group.traverse((object) => {
      if (object instanceof THREE.Mesh && object.name.endsWith("-window")) windowMeshes.push(object);
    });
    expect(windowMeshes.length).toBe(1);
    renderer.update(0, "high", "summer", { cameraX: -500, cameraZ: 0 });
    expect(windowMeshes[0]!.visible).toBe(false);
    renderer.update(0.1, "high", "summer", { cameraX: 390, cameraZ: 0 });
    expect(windowMeshes[0]!.visible).toBe(true);
    renderer.dispose();
  });
});
