import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials } from "../src/game/render/materials";
import { ChunkBuilder } from "../src/game/world/chunks";
import { buildTerrain } from "../src/game/world/terrain";
import { createTerrainSampler, type TerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

/**
 * Hardscape/terrain contact invariant: walking and driving surfaces must never
 * sink into the terrain heightfield. Before conformance was wired for
 * non-curated corridors, centerline-only densification left lateral triangle
 * interiors uncontrolled, so convex terrain pierced roads, paths, and plaza
 * caps (the "green shards" read). These tests build curved outer-grid terrain
 * (no high-resolution inner grid, matching the JPJ/peripheral condition) and
 * probe the emitted triangle interiors against the authoritative sampler.
 */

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

function planeY(triangle: TestTriangle, x: number, z: number): number | null {
  const weights = barycentric(triangle, x, z);
  if (!weights) return null;
  return weights[0] * triangle.ay + weights[1] * triangle.by + weights[2] * triangle.cy;
}

function covers(triangle: TestTriangle, x: number, z: number): boolean {
  const weights = barycentric(triangle, x, z);
  return weights !== null && weights.every((weight) => weight >= -1e-7);
}

function solidTriangles(group: THREE.Group): TestTriangle[] {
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

function upward(triangle: TestTriangle): boolean {
  const ux = triangle.bx - triangle.ax;
  const uy = triangle.by - triangle.ay;
  const uz = triangle.bz - triangle.az;
  const vx = triangle.cx - triangle.ax;
  const vy = triangle.cy - triangle.ay;
  const vz = triangle.cz - triangle.az;
  const ny = uz * vx - ux * vz;
  return ny > 0;
}

function centroid(triangle: TestTriangle): [number, number] {
  return [(triangle.ax + triangle.bx + triangle.cx) / 3, (triangle.az + triangle.bz + triangle.cz) / 3];
}

function worstClearance(triangle: TestTriangle, sampler: TerrainSampler): number {
  const minX = Math.min(triangle.ax, triangle.bx, triangle.cx);
  const maxX = Math.max(triangle.ax, triangle.bx, triangle.cx);
  const minZ = Math.min(triangle.az, triangle.bz, triangle.cz);
  const maxZ = Math.max(triangle.az, triangle.bz, triangle.cz);
  let worst = Infinity;
  const step = 0.5;
  for (let x = minX; x <= maxX + 1e-9; x += step) {
    for (let z = minZ; z <= maxZ + 1e-9; z += step) {
      if (!covers(triangle, x, z)) continue;
      const surface = planeY(triangle, x, z);
      if (surface === null) continue;
      worst = Math.min(worst, surface - sampler.sampleHeight(x, z));
    }
  }
  return worst;
}

function rollingOuterWorld(): WorldSnapshot {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: -70, minZ: -70, maxX: 70, maxZ: 70 };
  const cols = 15;
  const rows = 15;
  const heights: number[] = [];
  for (let gz = 0; gz < rows; gz += 1) {
    for (let gx = 0; gx < cols; gx += 1) {
      const x = -70 + gx * 10;
      const z = -70 + gz * 10;
      // Rolling relief with strong lateral curvature at the 10 m outer-cell scale:
      // exactly the condition centerline-only densification cannot control.
      heights.push(1.35 * Math.sin(x * 0.21) * Math.cos(z * 0.17) + 0.4 * Math.sin((x + z) * 0.11));
    }
  }
  world.terrain = {
    cellSize: 10,
    originX: -70,
    originZ: -70,
    cols,
    rows,
    heights,
  };
  return world;
}

function buildSolid(world: WorldSnapshot): { group: THREE.Group; sampler: TerrainSampler; dispose: () => void } {
  const materials = createWorldMaterials();
  const chunks = new ChunkBuilder(128);
  const sampler = createTerrainSampler(world.terrain);
  buildTerrain(world, chunks, materials, sampler, { groundDetail: false });
  const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });
  return {
    group: built.group,
    sampler,
    dispose: () => {
      built.group.traverse((object) => {
        if (object instanceof THREE.Mesh) object.geometry.dispose();
      });
      materials.dispose();
    },
  };
}

describe("hardscape/terrain contact outside the measured inner grid", () => {
  it("keeps a hard-surface road riding above convex rolling terrain through triangle interiors", () => {
    const world = rollingOuterWorld();
    world.lines.push({
      id: "w-test-road",
      points: [[-48, 3], [48, 3.5]],
      kind: "road",
      width: 6,
      circulation: { feature: "road", surface: "asphalt" },
    });
    const { group, sampler, dispose } = buildSolid(world);
    const triangles = solidTriangles(group).filter((triangle) => {
      if (!upward(triangle)) return false;
      const [cx, cz] = centroid(triangle);
      return cx > -47 && cx < 47 && Math.abs(cz - 3.25) < 2.4;
    });
    expect(triangles.length).toBeGreaterThan(8);

    // Sanity: the terrain genuinely curves across the corridor, so a naive flat
    // ribbon at road lift would be pierced. Worst-case conforming clearance must
    // still respect the minimum-clearance invariant everywhere we probe.
    const clearances = triangles.map((triangle) => worstClearance(triangle, sampler)).filter((value) => Number.isFinite(value));
    expect(clearances.length).toBeGreaterThan(0);
    expect(Math.min(...clearances)).toBeGreaterThanOrEqual(0.012 - 0.0005);
    // The surface must not float absurdly above terrain either: contact means close contact.
    expect(Math.min(...clearances)).toBeLessThan(0.11);
    dispose();
  });

  it("keeps a constructed concrete footway above terrain across lattice seams", () => {
    const world = rollingOuterWorld();
    world.lines.push({
      id: "w-test-footway",
      points: [[-44, -14], [44, -10]],
      kind: "path",
      width: 2,
      circulation: { feature: "sidewalk", surface: "concrete" },
    });
    const { group, sampler, dispose } = buildSolid(world);
    const triangles = solidTriangles(group).filter((triangle) => {
      if (!upward(triangle)) return false;
      const [cx, cz] = centroid(triangle);
      const zline = -14 + ((cx + 44) / 88) * 4;
      return cx > -43 && cx < 43 && Math.abs(cz - zline) < 0.9;
    });
    expect(triangles.length).toBeGreaterThan(4);
    const clearances = triangles.map((triangle) => worstClearance(triangle, sampler)).filter((value) => Number.isFinite(value));
    expect(clearances.length).toBeGreaterThan(0);
    expect(Math.min(...clearances)).toBeGreaterThanOrEqual(0.012 - 0.0005);
    dispose();
  });

  it("keeps a plaza cap above convex terrain instead of leaking green shards", () => {
    const world = rollingOuterWorld();
    world.areas.push({
      id: "a-test-plaza",
      outline: [[8, 18], [34, 18], [34, 38], [8, 38]],
      kind: "plaza",
    });
    const { group, sampler, dispose } = buildSolid(world);
    const triangles = solidTriangles(group).filter((triangle) => {
      if (!upward(triangle)) return false;
      const [cx, cz] = centroid(triangle);
      return cx > 9 && cx < 33 && cz > 19 && cz < 37;
    });
    expect(triangles.length).toBeGreaterThan(2);
    const clearances = triangles.map((triangle) => worstClearance(triangle, sampler)).filter((value) => Number.isFinite(value));
    expect(clearances.length).toBeGreaterThan(0);
    expect(Math.min(...clearances)).toBeGreaterThanOrEqual(0.012 - 0.0005);
    dispose();
  });

  it("keeps conforming refinement bounded instead of exploding triangle cost", () => {
    const world = rollingOuterWorld();
    world.lines.push(
      {
        id: "w-test-road",
        points: [[-48, 3], [48, 3.5]],
        kind: "road",
        width: 6,
        circulation: { feature: "road", surface: "asphalt" },
      },
      {
        id: "w-test-footway",
        points: [[-44, -14], [44, -10]],
        kind: "path",
        width: 2,
        circulation: { feature: "sidewalk", surface: "concrete" },
      },
    );
    world.areas.push({
      id: "a-test-plaza",
      outline: [[8, 18], [34, 18], [34, 38], [8, 38]],
      kind: "plaza",
    });
    const { group, dispose } = buildSolid(world);
    const triangles = solidTriangles(group);
    // Refinement is error-driven, but even on strongly curved 10 m lattice terrain
    // the corridor hardscape must stay inside a bounded triangle budget.
    expect(triangles.length).toBeLessThan(6000);
    dispose();
  });
});
