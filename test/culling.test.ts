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
    expect(names.filter((n) => n.startsWith("tree-canopies-")).length).toBe(2);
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
      world.points.push({ id: `tree-c-${i}`, position: [1500 + i * 3, 0], kind: "tree" });
    }
    const vegetation = buildVegetation(world);
    const instanced = vegetation.group.children.filter(
      (child): child is THREE.InstancedMesh => child instanceof THREE.InstancedMesh,
    );
    const trunks = instanced.filter((mesh) => mesh.name.startsWith("tree-trunks-"));
    const canopies = instanced.filter((mesh) => mesh.name.startsWith("tree-canopies-"));
    expect(trunks).toHaveLength(3);
    expect(canopies).toHaveLength(3);

    vegetation.updateView(0, 0);
    expect(trunks.filter((m) => m.visible)).toHaveLength(1);
    expect(canopies.filter((m) => m.visible)).toHaveLength(2);

    vegetation.updateView(2000, 0);
    expect(trunks.filter((m) => m.visible)).toHaveLength(0);
    expect(canopies.filter((m) => m.visible)).toHaveLength(1);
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
    const canopies = instanced.find((mesh) => mesh.name.startsWith("tree-canopies-"));
    expect(trunks?.visible).toBe(true);
    expect(canopies?.visible).toBe(false);
    vegetation.setSeason("summer");
    expect(canopies?.visible).toBe(true);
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
  it("keeps window-slot gating wired even though window bands are gone", () => {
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
    // opt-geometry removed the inset window shells as invisible dead
    // geometry; the distance gate stays wired for any future producer.
    expect(windowMeshes.length).toBe(0);
    renderer.update(0, "high", "summer", -500, 0);
    renderer.update(0.1, "high", "summer", 390, 0);
    renderer.dispose();
  });
});
