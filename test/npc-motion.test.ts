import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createNpcObject, syncNpcObject } from "../src/game/npc/factories";
import type { NpcState } from "../src/game/npc/types";

function movingNpc(overrides: Partial<NpcState> = {}): NpcState {
  return {
    id: "npc-motion-test",
    kind: "walker",
    x: 0,
    z: 0,
    heading: 0,
    speed: 1.5,
    activity: "walking",
    phase: 0,
    ...overrides,
  };
}

function detailMesh(object: THREE.Group): THREE.Mesh {
  const mesh = object.getObjectByName("npc-human-detail");
  if (!(mesh instanceof THREE.Mesh)) throw new Error("missing npc detail mesh");
  return mesh;
}

function meshAndMaterialCounts(object: THREE.Object3D): { meshes: number; materials: number } {
  const materials = new Set<string>();
  let meshes = 0;
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    meshes += 1;
    const childMaterials = Array.isArray(child.material) ? child.material : [child.material];
    for (const material of childMaterials) materials.add(material.uuid);
  });
  return { meshes, materials: materials.size };
}

describe("NPC stride motion polish", () => {
  it("swaps through four cached stride poses without adding meshes or materials", () => {
    const npc = movingNpc();
    const object = createNpcObject(npc);
    const mesh = detailMesh(object);
    const geometries = new Set<THREE.BufferGeometry>();

    for (let step = 0; step < 48; step += 1) {
      npc.phase = step * 0.17;
      syncNpcObject(object, npc, step / 60, 2, 20);
      geometries.add(mesh.geometry);
    }

    expect(geometries.size).toBe(4);
    for (const geometry of geometries) {
      const triangles = geometry.index ? geometry.index.count / 3 : geometry.getAttribute("position").count / 3;
      expect(triangles).toBeLessThanOrEqual(260);
    }
    expect(meshAndMaterialCounts(object)).toEqual({ meshes: 2, materials: 1 });
    expect(object.getObjectByName("npc-detail")?.children).toHaveLength(1);
  });

  it("keeps silhouette-range pedestrians on one static detail geometry", () => {
    const npc = movingNpc();
    const object = createNpcObject(npc);
    const mesh = detailMesh(object);
    syncNpcObject(object, npc, 0, 0, 20);
    const nearbyGeometry = mesh.geometry;

    for (let step = 1; step < 24; step += 1) {
      npc.phase = step * 0.23;
      syncNpcObject(object, npc, step / 60, 0, 60);
      expect(mesh.geometry).toBe(nearbyGeometry);
      expect(object.getObjectByName("npc-detail")?.visible).toBe(false);
      expect(object.getObjectByName("npc-silhouette")?.visible).toBe(true);
    }
  });

  it("smooths visual heading instead of snapping while converging quickly", () => {
    const npc = movingNpc();
    const object = createNpcObject(npc);
    syncNpcObject(object, npc, 0, 0, 20);
    expect(object.rotation.y).toBeCloseTo(0, 5);

    npc.heading = Math.PI / 2;
    syncNpcObject(object, npc, 1 / 60, 0, 20);
    const firstTurn = object.rotation.y;
    expect(firstTurn).toBeGreaterThan(0.05);
    expect(firstTurn).toBeLessThan(Math.PI / 2);

    for (let frame = 2; frame <= 48; frame += 1) {
      syncNpcObject(object, npc, frame / 60, 0, 20);
    }
    expect(object.rotation.y).toBeCloseTo(Math.PI / 2, 2);
  });

  it("adds grounded contact, passing lift, forward lean, and side-to-side weight shift", () => {
    const npc = movingNpc();
    const object = createNpcObject(npc);
    syncNpcObject(object, npc, 0, 2, 20);

    expect(object.position.y).toBeCloseTo(2, 5);
    expect(object.rotation.x).toBeGreaterThan(0.015);
    expect(object.rotation.x).toBeLessThan(0.045);
    expect(Math.abs(object.rotation.z)).toBeGreaterThan(0.005);

    let highest = 2;
    let minRoll = 0;
    let maxRoll = 0;
    for (let step = 1; step < 48; step += 1) {
      npc.phase = step * 0.11;
      syncNpcObject(object, npc, step / 60, 2, 20);
      highest = Math.max(highest, object.position.y);
      minRoll = Math.min(minRoll, object.rotation.z);
      maxRoll = Math.max(maxRoll, object.rotation.z);
    }
    expect(highest - 2).toBeGreaterThan(0.012);
    expect(highest - 2).toBeLessThan(0.028);
    expect(minRoll).toBeLessThan(0);
    expect(maxRoll).toBeGreaterThan(0);
  });

  it("does not apply stride cues to seated pedestrians", () => {
    const npc = movingNpc({ kind: "sitter", speed: 0, activity: "sitting" });
    const object = createNpcObject(npc);
    syncNpcObject(object, npc, 0, 3, 20);

    expect(object.position.y).toBe(3);
    expect(object.rotation.x).toBe(0);
    expect(object.rotation.z).toBe(0);
  });

  it("poses sitters on the ground with forward legs instead of an invisible-chair seat", () => {
    const npc = movingNpc({ kind: "sitter", speed: 0, activity: "sitting" });
    const object = createNpcObject(npc);
    const detail = detailMesh(object);
    detail.geometry.computeBoundingBox();
    const detailBounds = detail.geometry.boundingBox!;
    expect(detailBounds.min.y).toBeGreaterThanOrEqual(-0.001);
    expect(detailBounds.max.y).toBeGreaterThan(1.15);
    expect(detailBounds.max.y).toBeLessThan(1.45);
    expect(detailBounds.max.z).toBeGreaterThan(0.7);

    const silhouette = object.getObjectByName("npc-silhouette");
    expect(silhouette).toBeInstanceOf(THREE.Mesh);
    const silhouetteGeometry = (silhouette as THREE.Mesh).geometry;
    silhouetteGeometry.computeBoundingBox();
    const silhouetteBounds = silhouetteGeometry.boundingBox!;
    expect(silhouetteBounds.max.y).toBeGreaterThan(1.1);
    expect(silhouetteBounds.max.y).toBeLessThan(1.45);
    expect(silhouetteBounds.max.z).toBeGreaterThan(0.65);
    expect(meshAndMaterialCounts(object)).toEqual({ meshes: 2, materials: 1 });
  });
});
