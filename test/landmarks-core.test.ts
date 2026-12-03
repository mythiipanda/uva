import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import { wallIsCentralSerpentine } from "../src/game/world/landmarks/lawn";
import { lawnAxis } from "../src/game/world/lawn";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;

function triangleCount(object: THREE.Object3D): number {
  let triangles = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      const position = child.geometry.getAttribute("position");
      triangles += position ? (child.geometry.index ? child.geometry.index.count : position.count) / 3 : 0;
    }
  });
  return Math.round(triangles);
}

function meshCount(object: THREE.Object3D): number {
  let count = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) count += 1;
  });
  return count;
}

describe("photo-informed core landmarks", () => {
  it("builds the Rotunda, Lawn, pavilions and Old Cabell as merged vertex-colored landmarks", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const rotunda = result.group.getObjectByName("landmark-rotunda");
    const lawn = result.group.getObjectByName("landmark-the-lawn");
    const cabell = result.group.getObjectByName("landmark-old-cabell-hall");
    const pavilions = result.group.getObjectByName("landmark-pavilions");
    expect(rotunda).toBeTruthy();
    expect(lawn).toBeTruthy();
    expect(cabell).toBeTruthy();
    expect(pavilions).toBeTruthy();

    const rotundaMark = world.landmarks.find((candidate) => candidate.id === "rotunda")!;
    expect(rotunda!.position.x).toBeCloseTo(rotundaMark.position[0], 5);
    expect(rotunda!.position.z).toBeCloseTo(rotundaMark.position[1], 5);

    expect(meshCount(rotunda!)).toBeLessThanOrEqual(2);
    expect(meshCount(lawn!)).toBeLessThanOrEqual(2);
    expect(meshCount(cabell!)).toBeLessThanOrEqual(2);
    expect(meshCount(pavilions!)).toBeLessThanOrEqual(2);

    const counts = {
      rotunda: triangleCount(rotunda!),
      lawn: triangleCount(lawn!),
      cabell: triangleCount(cabell!),
      pavilions: triangleCount(pavilions!),
    };
    expect(counts.rotunda).toBeGreaterThan(1200);
    expect(counts.rotunda).toBeLessThan(9000);
    expect(counts.cabell).toBeGreaterThan(900);
    expect(counts.cabell).toBeLessThan(8000);
    expect(counts.lawn).toBeGreaterThan(14000);
    expect(counts.lawn).toBeLessThan(15000);
    expect(counts.pavilions).toBeGreaterThan(5000);
    expect(counts.pavilions).toBeLessThan(18000);
    materials.dispose();
  });

  it("uses the real curving garden-wall traces rather than synthesized straight walls", () => {
    const axis = lawnAxis(world);
    expect(axis).toBeTruthy();
    const curved = world.lines.filter((line) => wallIsCentralSerpentine(line, axis!));
    expect(curved.length).toBeGreaterThanOrEqual(8);
    expect(curved.some((line) => line.points.length > 40)).toBe(true);
  });
});
