import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { TRIM_WHITE } from "../src/game/materials/palette";
import { createWorldMaterials } from "../src/game/render/materials";
import { colorRGB } from "../src/game/render/merge";
import { buildLandmarks } from "../src/game/world/landmarks";
import { wallIsCentralSerpentine } from "../src/game/world/landmarks/lawn";
import { axisCoords, lawnAxis, type LawnAxis } from "../src/game/world/lawn";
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

function colonnadeTiePanelTriangles(object: THREE.Object3D, axis: LawnAxis): number {
  const [trimR, trimG, trimB] = colorRGB(TRIM_WHITE);
  let count = 0;
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    const normals = child.geometry.getAttribute("normal");
    const colors = child.geometry.getAttribute("color");
    const order = child.geometry.index
      ? Array.from(child.geometry.index.array)
      : Array.from({ length: positions.count }, (_value, index) => index);
    for (let corner = 0; corner + 2 < order.length; corner += 3) {
      const triangle = [order[corner]!, order[corner + 1]!, order[corner + 2]!];
      const trimColored = triangle.every((index) => (
        Math.abs(colors.getX(index) - trimR) < 1e-4
        && Math.abs(colors.getY(index) - trimG) < 1e-4
        && Math.abs(colors.getZ(index) - trimB) < 1e-4
      ));
      if (!trimColored) continue;
      const first = triangle[0]!;
      const axial = normals.getX(first) * axis.dx + normals.getZ(first) * axis.dz;
      if (Math.abs(axial) < 0.985 || Math.abs(normals.getY(first)) > 0.08) continue;
      const coords = triangle.map((index) => {
        const x = positions.getX(index);
        const z = positions.getZ(index);
        return { ...axisCoords(axis, x, z), y: positions.getY(index) };
      });
      const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
      const tSpread = spread(coords.map((coord) => coord.t));
      const lSpread = spread(coords.map((coord) => coord.l));
      const ySpread = spread(coords.map((coord) => coord.y));
      if (tSpread < 0.02 && lSpread > 1.7 && lSpread < 2.3 && ySpread > 0.2 && ySpread < 0.45) count += 1;
    }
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

  it("builds a repeated transverse tie rhythm along both covered walks without increasing the Lawn cost", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const lawn = result.group.getObjectByName("landmark-the-lawn");
    const axis = lawnAxis(world);
    expect(lawn).toBeTruthy();
    expect(axis).toBeTruthy();

    expect(colonnadeTiePanelTriangles(lawn!, axis!)).toBe(92 * 4);
    expect(triangleCount(lawn!)).toBeLessThanOrEqual(14978);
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
