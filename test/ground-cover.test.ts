import * as THREE from "three";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildGroundCover,
  buildTurfClumpGeometry,
  STATIC_TURF_TARGET,
  TURF_CLUMP_TRIANGLE_COUNT,
} from "../src/game/world/groundCover";
import { createGroundDetailLookup } from "../src/game/world/ground-detail";
import type { TerrainSampler } from "../src/game/world/terrain-sampler";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import type { WorldSnapshot } from "../src/types/world";

function turfWorld(options: { path?: boolean; plaza?: boolean; sports?: boolean } = {}): WorldSnapshot {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: -80, minZ: -80, maxX: 110, maxZ: 80 };
  world.areas.push({
    id: "test-lawn",
    kind: "grass",
    outline: [[-60, -60], [60, -60], [60, 60], [-60, 60]],
  });
  if (options.sports) {
    world.areas.push({
      id: "practice-field",
      kind: "sports",
      outline: [[62, -60], [105, -60], [105, 60], [62, 60]],
    });
  }
  if (options.path) {
    world.lines.push({
      id: "cross-path",
      kind: "path",
      points: [[0, -70], [0, 70]],
      width: 4,
      circulation: { feature: "footway", surface: "concrete" },
    });
  }
  if (options.plaza) {
    world.areas.push({
      id: "plaza-inset",
      kind: "plaza",
      outline: [[10, -10], [24, -10], [24, 10], [10, 10]],
    });
  }
  return world;
}

function detailFor(world: WorldSnapshot) {
  return createGroundDetailLookup(world.areas, world.lines, world.points);
}

function productionCover() {
  const productionWorld = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
  const productionDetail = createGroundDetailLookup(productionWorld.areas, productionWorld.lines, productionWorld.points);
  return buildGroundCover(productionWorld, undefined, { groundDetail: productionDetail });
}

describe("procedural turf surface carrier geometry", () => {
  it("uses a flat unit surface carrier with terrain-conformance and fade attributes", () => {
    const geometry = buildTurfClumpGeometry(7);
    const positions = geometry.getAttribute("position");
    const colors = geometry.getAttribute("color");
    const normals = geometry.getAttribute("normal");
    const uvs = geometry.getAttribute("uv");
    const cornerHeights = geometry.getAttribute("uvaTurfCornerHeights");
    const cornerNormalX = geometry.getAttribute("uvaTurfCornerNormalX");
    const cornerNormalY = geometry.getAttribute("uvaTurfCornerNormalY");
    const cornerNormalZ = geometry.getAttribute("uvaTurfCornerNormalZ");
    const index = geometry.getIndex();
    expect(index).not.toBeNull();
    expect(index!.count / 3).toBe(TURF_CLUMP_TRIANGLE_COUNT);
    expect(TURF_CLUMP_TRIANGLE_COUNT).toBe(2);
    expect(positions.count).toBe(4);
    expect(uvs.count).toBe(4);
    expect(cornerHeights.count).toBe(7);
    expect(cornerHeights.itemSize).toBe(4);
    for (const attribute of [cornerNormalX, cornerNormalY, cornerNormalZ]) {
      expect(attribute.count).toBe(7);
      expect(attribute.itemSize).toBe(4);
    }
    for (let vertex = 0; vertex < positions.count; vertex += 1) {
      expect(positions.getY(vertex)).toBe(0);
      expect(normals.getX(vertex)).toBeCloseTo(0, 5);
      expect(normals.getY(vertex)).toBeCloseTo(1, 5);
      expect(normals.getZ(vertex)).toBeCloseTo(0, 5);
      expect(colors.getX(vertex)).toBe(1);
      expect(colors.getY(vertex)).toBe(1);
      expect(colors.getZ(vertex)).toBe(1);
    }
    expect(positions.getX(0)).toBe(-0.5);
    expect(positions.getZ(0)).toBe(-0.5);
    expect(positions.getX(2)).toBe(0.5);
    expect(positions.getZ(2)).toBe(0.5);
    for (let triangle = 0; triangle < index!.count; triangle += 3) {
      const ia = index!.getX(triangle);
      const ib = index!.getX(triangle + 1);
      const ic = index!.getX(triangle + 2);
      const ax = positions.getX(ib) - positions.getX(ia);
      const az = positions.getZ(ib) - positions.getZ(ia);
      const bx = positions.getX(ic) - positions.getX(ia);
      const bz = positions.getZ(ic) - positions.getZ(ia);
      expect(az * bx - ax * bz).toBeGreaterThan(0);
    }
    geometry.dispose();
  });
});

describe("ground cover static ownership", () => {
  it("constructs only static grass and fallen leaves, with no dynamic near-carrier mesh or regeneration state", () => {
    const cover = productionCover();
    cover.updateView(-66, 150);
    const grass = cover.group.getObjectByName("grass-tufts") as THREE.InstancedMesh;
    const leaves = cover.group.getObjectByName("fallen-leaves") as THREE.InstancedMesh;
    expect(grass).toBeTruthy();
    expect(leaves).toBeTruthy();
    expect(cover.group.getObjectByName("near-turf-clumps")).toBeUndefined();
    expect(cover.group.children.map((child) => child.name)).toEqual(["grass-tufts", "fallen-leaves"]);
    expect(cover.stats).toEqual({ staticEntries: grass.instanceMatrix.count });
    expect(cover.stats).not.toHaveProperty("nearEntries");
    expect(cover.stats).not.toHaveProperty("nearRegenerations");
    expect(grass.instanceMatrix.usage).toBe(THREE.StaticDrawUsage);
    expect(leaves.instanceMatrix.usage).toBe(THREE.StaticDrawUsage);
    for (const attributeName of ["uvaTurfCornerHeights", "uvaTurfCornerNormalX", "uvaTurfCornerNormalY", "uvaTurfCornerNormalZ", "uvaTurfCornerWear", "uvaTurfMowingParams"]) {
      expect((grass.geometry.getAttribute(attributeName) as THREE.InstancedBufferAttribute).usage).toBe(THREE.StaticDrawUsage);
    }

    const matrixBefore = Array.from(grass.instanceMatrix.array);
    const colorsBefore = grass.instanceColor ? Array.from(grass.instanceColor.array) : null;
    cover.updateView(21, 21);
    cover.updateView(23.1, 23.1);
    cover.updateView(41, 41);
    cover.setQuality("medium");
    cover.setQuality("high");
    cover.setSeason("autumn");
    cover.setSeason("summer");
    expect(Array.from(grass.instanceMatrix.array)).toEqual(matrixBefore);
    expect(grass.instanceColor ? Array.from(grass.instanceColor.array) : null).toEqual(colorsBefore);
    cover.dispose();
  });

  it("writes terrain-conforming corner heights and smooth inverse-transpose normals for static carriers", () => {
    const world = turfWorld();
    const heightAt = (x: number, z: number) => x * 0.11 + z * z * 0.018 + Math.sin(x * 0.2) * 0.03;
    const terrain: TerrainSampler = {
      terrain: undefined,
      hasTerrain: true,
      sampleHeight: heightAt,
      cellSizeAt: () => 2,
    };
    const cover = buildGroundCover(world, terrain, { groundDetail: detailFor(world) });
    cover.updateView(21, 21);
    const grass = cover.group.getObjectByName("grass-tufts") as THREE.InstancedMesh;
    const cornerHeights = grass.geometry.getAttribute("uvaTurfCornerHeights") as THREE.InstancedBufferAttribute;
    const cornerNormalX = grass.geometry.getAttribute("uvaTurfCornerNormalX") as THREE.InstancedBufferAttribute;
    const cornerNormalY = grass.geometry.getAttribute("uvaTurfCornerNormalY") as THREE.InstancedBufferAttribute;
    const cornerNormalZ = grass.geometry.getAttribute("uvaTurfCornerNormalZ") as THREE.InstancedBufferAttribute;
    expect(grass.count).toBeGreaterThan(0);

    const matrix = new THREE.Matrix4();
    grass.getMatrixAt(0, matrix);
    const e = matrix.elements;
    const centerX = e[12]!;
    const centerZ = e[14]!;
    const width = e[0]!;
    const halfWidth = width / 2;
    const centerGround = heightAt(centerX, centerZ);
    const cornerX = [-1, 1, 1, -1];
    const cornerZ = [-1, -1, 1, 1];
    const worldNormalZ: number[] = [];
    expect(e[5]).toBeCloseTo(1, 6);
    expect(e[13]! - centerGround).toBeGreaterThanOrEqual(0.018);
    expect(e[13]! - centerGround).toBeLessThanOrEqual(0.0195);
    for (let corner = 0; corner < 4; corner += 1) {
      const x = centerX + cornerX[corner]! * halfWidth;
      const z = centerZ + cornerZ[corner]! * halfWidth;
      expect(cornerHeights.getComponent(0, corner)).toBeCloseTo(heightAt(x, z) - centerGround, 6);
      const span = 1;
      const dhdx = (heightAt(x + span, z) - heightAt(x - span, z)) / (span * 2);
      const dhdz = (heightAt(x, z + span) - heightAt(x, z - span)) / (span * 2);
      const invLength = 1 / Math.hypot(dhdx, 1, dhdz);
      expect(cornerNormalX.getComponent(0, corner) / width).toBeCloseTo(-dhdx * invLength, 5);
      expect(cornerNormalY.getComponent(0, corner)).toBeCloseTo(invLength, 5);
      expect(cornerNormalZ.getComponent(0, corner) / width).toBeCloseTo(-dhdz * invLength, 5);
      worldNormalZ.push(-dhdz * invLength);
    }
    expect(Math.max(...worldNormalZ) - Math.min(...worldNormalZ)).toBeGreaterThan(0.00001);
    cover.dispose();
  });

  it("keeps production static grass within its exact sparse-carrier budget and preserves leaf ownership", () => {
    const cover = productionCover();
    cover.updateView(-66, 150);
    const grass = cover.group.getObjectByName("grass-tufts") as THREE.InstancedMesh;
    const leaves = cover.group.getObjectByName("fallen-leaves") as THREE.InstancedMesh;
    expect(grass.count).toBeLessThanOrEqual(STATIC_TURF_TARGET);
    expect(grass.count * TURF_CLUMP_TRIANGLE_COUNT).toBeLessThanOrEqual(STATIC_TURF_TARGET * TURF_CLUMP_TRIANGLE_COUNT);
    expect((grass.material as THREE.MeshLambertMaterial).customProgramCacheKey()).toContain("turf-distance-fade");
    expect(grass.frustumCulled).toBe(false);
    expect(grass.instanceColor).not.toBeNull();
    expect(leaves.count).toBeGreaterThan(0);
    expect(leaves.visible).toBe(false);
    cover.setSeason("autumn");
    expect(leaves.visible).toBe(true);
    cover.setSeason("winter");
    expect(leaves.visible).toBe(true);
    cover.setSeason("spring");
    expect(leaves.visible).toBe(false);
    cover.dispose();
  });
});
