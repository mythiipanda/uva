import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { GLASS } from "../src/game/materials/palette";
import { createWorldMaterials } from "../src/game/render/materials";
import { colorRGB } from "../src/game/render/merge";
import { buildLandmarks } from "../src/game/world/landmarks";
import { LAWN_COLONNADE_RHYTHM_MODEL } from "../src/game/world/landmarks/lawn";
import { PAVILION_CLOSE_RANGE_DETAIL_MODEL, PAVILION_FRONT_CONFIGS } from "../src/game/world/landmarks/pavilion";
import { ROTUNDA_CLOSE_RANGE_DETAIL_MODEL } from "../src/game/world/landmarks/rotunda";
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

function coloredTriangleCount(
  object: THREE.Object3D,
  hex: number,
  accept: (vertices: Array<[number, number, number]>) => boolean,
): number {
  const [red, green, blue] = colorRGB(hex);
  let count = 0;
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    const colors = child.geometry.getAttribute("color");
    if (!positions || !colors) return;
    for (let corner = 0; corner + 2 < positions.count; corner += 3) {
      const vertices: Array<[number, number, number]> = [];
      let colored = true;
      for (let index = corner; index < corner + 3; index += 1) {
        vertices.push([positions.getX(index), positions.getY(index), positions.getZ(index)]);
        if (
          Math.abs(colors.getX(index) - red) > 1e-4
          || Math.abs(colors.getY(index) - green) > 1e-4
          || Math.abs(colors.getZ(index) - blue) > 1e-4
        ) colored = false;
      }
      if (colored && accept(vertices)) count += 1;
    }
  });
  return count;
}

describe("Academical Village close-range fidelity model", () => {
  it("documents measured, derived, and inferred rhythm/depth constraints without claiming carved reconstruction", () => {
    expect(LAWN_COLONNADE_RHYTHM_MODEL.structuralColumnSpacingMeters).toBeCloseTo(4.2, 5);
    expect(LAWN_COLONNADE_RHYTHM_MODEL.frontageBaySpacingMeters).toBeCloseTo(4.15, 5);
    expect(LAWN_COLONNADE_RHYTHM_MODEL.inference).toContain("not a claim");

    expect(ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.drumWindowRevealMeters).toBeGreaterThan(0.1);
    expect(ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.drumWindowRevealMeters).toBeLessThan(0.16);
    expect(ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.inference).toContain("not claimed");

    expect(PAVILION_CLOSE_RANGE_DETAIL_MODEL.modillionProjectionMeters).toBeGreaterThanOrEqual(0.2);
    expect(PAVILION_CLOSE_RANGE_DETAIL_MODEL.corniceLayering).toBe("architrave-frieze-projecting-cornice");
    expect(PAVILION_FRONT_CONFIGS["pavilion-v"]!.evidence.documented.join(" ")).toContain("modillions");
  });

  it("keeps the reworked landmarks merged inside exact documented triangle budgets", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const rotunda = result.group.getObjectByName("landmark-rotunda")!;
    const lawn = result.group.getObjectByName("landmark-the-lawn")!;
    const pavilions = result.group.getObjectByName("landmark-pavilions")!;

    expect(meshCount(rotunda)).toBe(1);
    expect(meshCount(lawn)).toBe(1);
    expect(meshCount(pavilions)).toBe(1);
    expect(triangleCount(rotunda)).toBe(8164);
    expect(triangleCount(lawn)).toBe(15526);
    expect(triangleCount(pavilions)).toBe(11102);
    materials.dispose();
  });

  it("emits recessed glazing, portico soffit shadow, and increased colonnade bay rhythm as geometry", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const rotunda = result.group.getObjectByName("landmark-rotunda")!;
    const lawn = result.group.getObjectByName("landmark-the-lawn")!;

    const recessedRotundaGlass = coloredTriangleCount(rotunda, GLASS, (vertices) => vertices.every(([x, y, z]) => {
      const radius = Math.hypot(x, z);
      return radius > 10.7 && radius < 11.0 && y > 3.0 && y < 11.0;
    }));
    const soffitShadow = coloredTriangleCount(rotunda, ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.soffitShadowHex, (vertices) => vertices.every(([, y, z]) => (
      y > 10.3 && y < 10.5 && z > 9 && z < 16
    )));
    const colonnadeGlazing = coloredTriangleCount(lawn, GLASS, (vertices) => vertices.every(([, y]) => y > 0.8 && y < 2.7));

    expect(recessedRotundaGlass).toBeGreaterThanOrEqual(80);
    expect(soffitShadow).toBeGreaterThanOrEqual(2);
    expect(colonnadeGlazing).toBeGreaterThanOrEqual(340);
    materials.dispose();
  });
});
