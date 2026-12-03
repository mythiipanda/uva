import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { WorldSnapshot } from "../src/types/world";
import { createWorldRenderer } from "../src/game/world";
import { samplePolygonUniform } from "../src/game/world/scatter";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";

function detailedWorld(): WorldSnapshot {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: -260, minZ: -260, maxX: 260, maxZ: 260 };
  world.areas.push(
    {
      id: "central-lawn",
      outline: [[-75, -165], [75, -165], [75, 55], [-75, 55]],
      kind: "grass",
    },
    {
      id: "test-water",
      outline: [[115, -50], [170, -50], [170, 15], [115, 15]],
      kind: "water",
    },
    {
      id: "test-plaza",
      outline: [[-30, 70], [34, 70], [34, 112], [-30, 112]],
      kind: "plaza",
    },
  );
  for (let i = 0; i < 20; i += 1) {
    world.points.push({ id: `tree-${i}`, position: [-120 + (i % 5) * 55, -150 + Math.floor(i / 5) * 85], kind: "tree" });
  }
  world.landmarks.push(
    { id: "rotunda", name: "Rotunda", position: [0, 70], radius: 30, category: "core", description: "test" },
    { id: "the-lawn", name: "The Lawn", position: [0, -70], radius: 120, category: "core", description: "test" },
  );
  world.stats = {
    buildingCount: 0,
    lineCount: 0,
    areaCount: world.areas.length,
    pointCount: world.points.length,
    treeCount: world.points.length,
  };
  return world;
}

describe("environment detail systems", () => {
  it("samples polygons deterministically and within the source polygon", () => {
    const square: [number, number][] = [[-20, -10], [20, -10], [20, 10], [-20, 10]];
    const samples = samplePolygonUniform(square, 32, 12345);
    const repeated = samplePolygonUniform(square, 32, 12345);
    expect(samples).toHaveLength(32);
    expect(samples).toEqual(repeated);
    for (const [x, z] of samples) {
      expect(x).toBeGreaterThanOrEqual(-20);
      expect(x).toBeLessThanOrEqual(20);
      expect(z).toBeGreaterThanOrEqual(-10);
      expect(z).toBeLessThanOrEqual(10);
    }
  });

  it("adds continuous edge treatment, instanced ground cover, and shaded canopies", () => {
    const renderer = createWorldRenderer(detailedWorld(), { season: "autumn", timeOfDay: 13 });
    const edge = renderer.group.getObjectByName("world-edge");
    expect(edge).toBeTruthy();
    expect(edge!.getObjectByName("blue-ridge-edge")).toBeTruthy();
    const forestBelt = edge!.getObjectByName("edge-forest-belt");
    expect(forestBelt).toBeTruthy();
    expect(forestBelt!.children).toHaveLength(4);

    const grass = renderer.group.getObjectByName("grass-tufts") as THREE.InstancedMesh | undefined;
    const leaves = renderer.group.getObjectByName("fallen-leaves") as THREE.InstancedMesh | undefined;
    expect(grass).toBeTruthy();
    expect(grass!.count).toBeGreaterThan(100);
    expect(leaves).toBeTruthy();
    expect(leaves!.count).toBeGreaterThan(0);
    expect(leaves!.visible).toBe(true);

    let canopy: THREE.InstancedMesh | null = null;
    renderer.group.traverse((object) => {
      if (!canopy && object.name.startsWith("tree-canopies") && object instanceof THREE.InstancedMesh) canopy = object;
    });
    expect(canopy).toBeTruthy();
    const geometry = canopy!.geometry as THREE.BufferGeometry;
    expect(geometry.getAttribute("color").count).toBe(geometry.getAttribute("position").count);
    expect(canopy!.instanceColor).toBeTruthy();
    renderer.dispose();
  });

  it("layers constructed hardscape separately from soft transition bedding", () => {
    const heightsFor = (lines: WorldSnapshot["lines"]): Set<number> => {
      const world = emptyWorldSnapshot();
      world.bounds = { minX: -40, minZ: -40, maxX: 40, maxZ: 40 };
      world.areas.push({
        id: "central-lawn",
        outline: [[-24, -32], [24, -32], [24, 4], [-24, 4]],
        kind: "grass",
      });
      world.landmarks.push(
        { id: "rotunda", name: "Rotunda", position: [0, 28], radius: 10, category: "core", description: "test" },
        { id: "the-lawn", name: "The Lawn", position: [0, -14], radius: 32, category: "core", description: "test" },
      );
      world.lines.push(...lines);
      const renderer = createWorldRenderer(world, { timeOfDay: 13 });
      const heights = new Set<number>();
      renderer.group.traverse((object) => {
        if (!(object instanceof THREE.Mesh) || !object.name.endsWith("-solid")) return;
        const positions = object.geometry.getAttribute("position");
        for (let i = 0; i < positions.count; i += 1) heights.add(Math.round(positions.getY(i) * 1000) / 1000);
      });
      renderer.dispose();
      return heights;
    };

    const constructed = heightsFor([
      {
        id: "test-path",
        points: [[-20, -8], [20, -8]],
        kind: "path",
        width: 2.8,
        circulation: { feature: "sidewalk", surface: "concrete" },
      },
      {
        id: "test-road",
        points: [[-20, 12], [20, 12]],
        kind: "road",
        width: 9,
        nameIndex: 0,
        circulation: { feature: "road", surface: "asphalt" },
      },
    ]);
    for (const expected of [0.048, 0.063, 0.078, 0.082, 0.093]) {
      expect(constructed.has(expected)).toBe(true);
    }
    for (const unexpected of [0.031, 0.041]) {
      expect(constructed.has(unexpected)).toBe(false);
    }

    const soft = heightsFor([
      {
        id: "test-soft-path",
        points: [[-20, -8], [20, -8]],
        kind: "path",
        width: 2.8,
        circulation: { feature: "footway", surface: "gravel" },
      },
      {
        id: "test-soft-road",
        points: [[-20, 12], [20, 12]],
        kind: "road",
        width: 9,
        nameIndex: 0,
        circulation: { feature: "road", surface: "gravel" },
      },
    ]);
    for (const expected of [0.031, 0.041, 0.063, 0.078, 0.093]) {
      expect(soft.has(expected)).toBe(true);
    }
    expect(soft.has(0.048)).toBe(false);
  });

  it("advances the shared water shimmer clock and hides leaf litter in spring", () => {
    const renderer = createWorldRenderer(detailedWorld(), { season: "spring", timeOfDay: 13 });
    const leaves = renderer.group.getObjectByName("fallen-leaves") as THREE.InstancedMesh;
    expect(leaves.visible).toBe(false);
    renderer.update(2.5, "high", "spring", { cameraX: 0, cameraZ: 0 });
    expect(renderer.materials.waterTime.value).toBeCloseTo(2.5);
    renderer.setSeason("autumn");
    expect(leaves.visible).toBe(true);
    renderer.dispose();
  });
});
