import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials, hasStylizedLighting } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import { pathSurfaceJointSpec } from "../src/game/world/hardscape";
import {
  colonnadeHerringboneTexture,
  herringbonePaverPixel,
  LAWN_COLONNADE_HERRINGBONE_MODEL,
} from "../src/game/world/landmarks/lawn";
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

describe("circulation-core bounded colonnade herringbone", () => {
  it("keeps the evidence and inference boundary explicit at plausible brick-paver scale", () => {
    expect(LAWN_COLONNADE_HERRINGBONE_MODEL.evidence).toContain("herringbone brick pavers");
    expect(LAWN_COLONNADE_HERRINGBONE_MODEL.evidence).toContain("not measured");
    expect(LAWN_COLONNADE_HERRINGBONE_MODEL.brickLengthMeters).toBeGreaterThanOrEqual(0.2);
    expect(LAWN_COLONNADE_HERRINGBONE_MODEL.brickLengthMeters).toBeLessThanOrEqual(0.23);
    expect(LAWN_COLONNADE_HERRINGBONE_MODEL.brickWidthMeters).toBeGreaterThanOrEqual(0.09);
    expect(LAWN_COLONNADE_HERRINGBONE_MODEL.brickWidthMeters).toBeLessThanOrEqual(0.1);
    expect(LAWN_COLONNADE_HERRINGBONE_MODEL.construction).toContain("no overlay polygons");
    for (const id of ["w267801594", "w267801599"]) {
      const line = world.lines.find((candidate) => candidate.id === id);
      expect(line).toBeTruthy();
      expect(pathSurfaceJointSpec(line!)).toBeNull();
    }
  });

  it("rasterizes diagonal interior units plus distinct bounded edge bands deterministically", () => {
    const width = LAWN_COLONNADE_HERRINGBONE_MODEL.floorWidthMeters;
    const length = LAWN_COLONNADE_HERRINGBONE_MODEL.tileLengthMeters;
    const interior: string[] = [];
    for (let i = 0; i < 72; i += 1) {
      const y = (i / 72) * length;
      interior.push(herringbonePaverPixel(width * 0.5, y).map((channel) => channel.toFixed(1)).join(","));
    }
    expect(new Set(interior).size).toBeGreaterThan(5);
    expect(herringbonePaverPixel(0.008, 0.2)).not.toEqual(herringbonePaverPixel(width * 0.5, 0.2));
    expect(herringbonePaverPixel(width - 0.008, 0.2)).not.toEqual(herringbonePaverPixel(width * 0.5, 0.2));

    const texture = colonnadeHerringboneTexture();
    expect(texture.image.width).toBe(256);
    expect(texture.image.height).toBe(256);
    expect(texture.generateMipmaps).toBe(true);
    expect(texture.anisotropy).toBeGreaterThanOrEqual(4);
  });

  it("reuses the coarse replacement floor ribbon rather than adding coplanar joint geometry", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const lawn = result.group.getObjectByName("landmark-the-lawn");
    expect(lawn).toBeTruthy();
    let mesh: THREE.Mesh | undefined;
    result.group.traverse((object) => {
      if (object instanceof THREE.Mesh && !Array.isArray(object.material) && (object.material as THREE.MeshLambertMaterial).map === colonnadeHerringboneTexture()) mesh = object;
    });
    expect(mesh).toBeTruthy();
    if (!mesh) throw new Error("missing herringbone paving mesh");
    expect(mesh.material).toBeInstanceOf(THREE.MeshLambertMaterial);
    const material = mesh.material as THREE.MeshLambertMaterial;
    expect(material.map).toBe(colonnadeHerringboneTexture());
    expect(hasStylizedLighting(material)).toBe(true);
    expect(mesh.castShadow).toBe(false);
    expect(mesh.receiveShadow).toBe(true);

    const positions = mesh.geometry.getAttribute("position");
    const uvs = mesh.geometry.getAttribute("uv");
    expect(positions.count).toBeGreaterThan(0);
    expect(uvs.count).toBe(positions.count);
    expect(triangleCount(mesh)).toBeLessThanOrEqual(140);
    // The former flat floor ribbon already cost the same coarse triangles in
    // the merged Lawn mesh; the pattern is carried by one texture/material
    // instead of hundreds of raised joint strips.
    expect(triangleCount(lawn!) + triangleCount(mesh)).toBeLessThanOrEqual(22600);
    expect(triangleCount(lawn!) + triangleCount(mesh)).toBeGreaterThanOrEqual(18000);
    materials.dispose();
  });
});
