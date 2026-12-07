import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createWorldMaterials } from "../src/game/render/materials";
import { ChunkBuilder } from "../src/game/world/chunks";
import { axisCoords, lawnAxis } from "../src/game/world/lawn";
import { buildTerrain } from "../src/game/world/terrain";
import type { WorldSnapshot } from "../src/types/world";

function geometryCost(group: THREE.Group): { objects: number; bytes: number; triangles: number } {
  let objects = 0;
  let bytes = 0;
  let triangles = 0;
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    objects += 1;
    for (const name of ["position", "normal", "color"] as const) {
      const attribute = object.geometry.getAttribute(name);
      if (attribute) bytes += (attribute.array as ArrayBufferView).byteLength;
    }
    const index = object.geometry.index;
    if (index) bytes += (index.array as ArrayBufferView).byteLength;
    triangles += Math.floor((index ? index.count : object.geometry.getAttribute("position")?.count ?? 0) / 3);
  });
  return { objects, bytes, triangles };
}

function lawnGrassColorMetric(group: THREE.Group, world: WorldSnapshot): { count: number; unique: number; range: number } {
  const axis = lawnAxis(world);
  if (!axis) return { count: 0, unique: 0, range: 0 };
  const values: number[] = [];
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const positions = object.geometry.getAttribute("position");
    const colors = object.geometry.getAttribute("color");
    if (!positions || !colors) return;
    for (let i = 0; i < positions.count; i += 1) {
      const c = axisCoords(axis, positions.getX(i), positions.getZ(i));
      if (c.t <= 50 || c.t >= 280 || Math.abs(c.l) >= 25) continue;
      const red = colors.getX(i);
      const green = colors.getY(i);
      const blue = colors.getZ(i);
      if (green / Math.max(red, 1e-6) < 1.2 || green / Math.max(red, 1e-6) > 2.2 || green / Math.max(blue, 1e-6) < 1.8) continue;
      values.push(green);
    }
  });
  if (values.length === 0) return { count: 0, unique: 0, range: 0 };
  return {
    count: values.length,
    unique: new Set(values.map((value) => Math.round(value * 2000))).size,
    range: Math.max(...values) - Math.min(...values),
  };
}

interface SceneCost {
  objects: number;
  bytes: number;
  triangles: number;
  materials: number;
  lawnColors: { count: number; unique: number; range: number };
}

function measureChunkCost(plazaPaving: boolean, groundDetail = true, campusRouteContinuity = true): SceneCost {
  const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
  const materials = createWorldMaterials();
  const chunks = new ChunkBuilder(128);
  const terrain = buildTerrain(world, chunks, materials, undefined, { plazaPaving, groundDetail, campusRouteContinuity });
  const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });
  const chunkGeometry = geometryCost(built.group);
  const terrainGeometry = geometryCost(terrain.group);
  const cost = {
    objects: chunkGeometry.objects + terrainGeometry.objects,
    bytes: chunkGeometry.bytes + terrainGeometry.bytes,
    triangles: chunkGeometry.triangles + terrainGeometry.triangles,
    materials: materials.all.length,
    lawnColors: lawnGrassColorMetric(built.group, world),
  };
  built.group.traverse((object) => {
    if (object instanceof THREE.Mesh) object.geometry.dispose();
  });
  terrain.group.traverse((object) => {
    if (object instanceof THREE.Mesh || object instanceof THREE.InstancedMesh) object.geometry.dispose();
  });
  materials.dispose();
  return cost;
}

const costCache = new Map<string, SceneCost>();
function measureCached(plazaPaving: boolean, groundDetail: boolean, campusRouteContinuity = true): SceneCost {
  const key = `${plazaPaving}:${groundDetail}:${campusRouteContinuity}`;
  const cached = costCache.get(key);
  if (cached) return cached;
  const measured = measureChunkCost(plazaPaving, groundDetail, campusRouteContinuity);
  costCache.set(key, measured);
  return measured;
}

describe("hardscape scene cost", () => {
  it("keeps campus-route plaza paving joints inside a bounded merged-geometry cost", () => {
    const withoutPaving = measureCached(false, true);
    const withPaving = measureCached(true, true);
    const delta = {
      objects: withPaving.objects - withoutPaving.objects,
      bytes: withPaving.bytes - withoutPaving.bytes,
      triangles: withPaving.triangles - withoutPaving.triangles,
      materials: withPaving.materials - withoutPaving.materials,
    };
    console.info(`hardscape-scene-cost ${JSON.stringify({ baseline: withoutPaving, treatment: withPaving, delta })}`);

    expect(delta.triangles).toBeGreaterThan(0);
    expect(delta.triangles).toBeLessThanOrEqual(7200);
    expect(delta.bytes).toBeLessThanOrEqual(330000);
    expect(delta.objects).toBe(0);
    expect(delta.materials).toBe(0);
  }, 75_000);

  it("keeps campus-route material continuity merged and inside an explicit triangle budget", () => {
    const withoutRoute = measureCached(true, true, false);
    const withRoute = measureCached(true, true, true);
    const delta = {
      objects: withRoute.objects - withoutRoute.objects,
      bytes: withRoute.bytes - withoutRoute.bytes,
      triangles: withRoute.triangles - withoutRoute.triangles,
      materials: withRoute.materials - withoutRoute.materials,
    };
    console.info(`campus-route-continuity-scene-cost ${JSON.stringify({ baseline: withoutRoute, treatment: withRoute, delta })}`);

    expect(delta.triangles).toBeGreaterThan(0);
    // CD1 adds measured Madison/Preston walking continuity plus sparse expansion-joint arrises.
    // The measured integrated delta is 54,329 triangles / 4,010,142 bytes with no added objects or materials.
    expect(delta.triangles).toBeLessThanOrEqual(55_000);
    expect(delta.bytes).toBeLessThanOrEqual(4_100_000);
    expect(delta.objects).toBe(0);
    expect(delta.materials).toBe(0);
  }, 30_000);

  it("keeps systemic ground detail color-only while measurably enriching Lawn cap colors", () => {
    const withoutDetail = measureCached(true, false);
    const withDetail = measureCached(true, true);
    const delta = {
      objects: withDetail.objects - withoutDetail.objects,
      bytes: withDetail.bytes - withoutDetail.bytes,
      triangles: withDetail.triangles - withoutDetail.triangles,
      materials: withDetail.materials - withoutDetail.materials,
      lawnColorUnique: withDetail.lawnColors.unique - withoutDetail.lawnColors.unique,
      lawnColorRange: withDetail.lawnColors.range - withoutDetail.lawnColors.range,
    };
    console.info(`ground-detail-scene-cost ${JSON.stringify({ baseline: withoutDetail, treatment: withDetail, delta })}`);

    expect(withDetail.lawnColors.count).toBeGreaterThan(200);
    expect(withDetail.lawnColors.unique).toBeGreaterThan(withoutDetail.lawnColors.unique * 1.15);
    expect(withDetail.lawnColors.range).toBeGreaterThan(withoutDetail.lawnColors.range * 1.05);
    expect(delta.triangles).toBe(0);
    expect(delta.bytes).toBe(0);
    expect(delta.objects).toBe(0);
    expect(delta.materials).toBe(0);
  }, 30_000);
});
