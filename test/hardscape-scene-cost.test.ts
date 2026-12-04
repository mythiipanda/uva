import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createWorldMaterials } from "../src/game/render/materials";
import { ChunkBuilder } from "../src/game/world/chunks";
import { buildTerrain } from "../src/game/world/terrain";
import type { WorldSnapshot } from "../src/types/world";

function geometryCost(group: THREE.Group): { objects: number; bytes: number } {
  let objects = 0;
  let bytes = 0;
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    objects += 1;
    for (const name of ["position", "normal", "color"] as const) {
      const attribute = object.geometry.getAttribute(name);
      if (attribute) bytes += (attribute.array as ArrayBufferView).byteLength;
    }
    const index = object.geometry.index;
    if (index) bytes += (index.array as ArrayBufferView).byteLength;
  });
  return { objects, bytes };
}

function measureChunkCost(plazaPaving: boolean): { objects: number; bytes: number; triangles: number; materials: number } {
  const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
  const materials = createWorldMaterials();
  const chunks = new ChunkBuilder(128);
  const terrain = buildTerrain(world, chunks, materials, undefined, { plazaPaving });
  const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });
  const geometry = geometryCost(built.group);
  const cost = {
    objects: geometry.objects,
    bytes: geometry.bytes,
    triangles: built.triangles,
    materials: materials.all.length,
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

describe("hardscape scene cost", () => {
  it("keeps Central plaza paving joints inside a bounded merged-geometry cost", () => {
    const withoutPaving = measureChunkCost(false);
    const withPaving = measureChunkCost(true);
    const delta = {
      objects: withPaving.objects - withoutPaving.objects,
      bytes: withPaving.bytes - withoutPaving.bytes,
      triangles: withPaving.triangles - withoutPaving.triangles,
      materials: withPaving.materials - withoutPaving.materials,
    };
    console.info(`hardscape-scene-cost ${JSON.stringify({ baseline: withoutPaving, treatment: withPaving, delta })}`);

    expect(delta.triangles).toBeGreaterThan(0);
    expect(delta.triangles).toBeLessThanOrEqual(1600);
    expect(delta.bytes).toBeLessThanOrEqual(70000);
    expect(delta.objects).toBe(0);
    expect(delta.materials).toBe(0);
  }, 20_000);
});
