import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import { pathSurfaceJointSpec } from "../src/game/world/hardscape";
import {
  colonnadeStripSimplifiedPanelTimes,
  herringbonePaverPixel,
  LAWN_COLONNADE_HERRINGBONE_MODEL,
} from "../src/game/world/landmarks/lawn";
import { axisCoords } from "../src/game/world/lawn";
import {
  buildLawnSection,
  colonnadeStripEdgesAt,
} from "../src/game/world/lawn-section";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const terrain = createTerrainSampler(world.terrain);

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
  });

  it("reuses the coarse replacement floor ribbon rather than adding coplanar joint geometry", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials, terrain);
    const lawn = result.group.getObjectByName("landmark-the-lawn");
    expect(lawn).toBeTruthy();
    let mesh: THREE.Mesh | undefined;
    result.group.traverse((object) => {
      if (object instanceof THREE.Mesh && object.name === "lawn-colonnade-herringbone-floors") mesh = object;
    });
    expect(mesh).toBeTruthy();
    if (!mesh) throw new Error("missing herringbone paving mesh");
    expect(mesh.material).toBeInstanceOf(THREE.MeshStandardMaterial);
    const material = mesh.material as THREE.MeshStandardMaterial;
    expect(material.metalness).toBe(0);
    expect(material.userData.uvaPaverPackedAtlas).toBeTruthy();
    expect(Object.prototype.hasOwnProperty.call(material, "onBeforeCompile")).toBe(true);
    expect(mesh.castShadow).toBe(false);
    expect(mesh.receiveShadow).toBe(true);

    const positions = mesh.geometry.getAttribute("position");
    const uvs = mesh.geometry.getAttribute("uv");
    expect(positions.count).toBeGreaterThan(0);
    expect(uvs.count).toBe(positions.count);
    expect(triangleCount(mesh)).toBe(1375);
    // The dense mesh replaces the former sparse flat floor ribbon and is
    // clipped to the same heightfield triangulation used by collision. The
    // herringbone pattern is still carried by one shared texture/material
    // instead of raised joint strips or a duplicate surface. R3DOORCRAFT1 adds
    // the audited exact +832 painted-door joinery cost, and the measured
    // pavilion-front termination lane then subtracts a net exact 1,330 triangles
    // of interrupted upper construction after minimal end closures.
    expect(triangleCount(lawn!) + triangleCount(mesh)).toBe(23617);
    expect(triangleCount(lawn!) + triangleCount(mesh)).toBeLessThanOrEqual(24115);
    expect(triangleCount(lawn!) + triangleCount(mesh)).toBeGreaterThanOrEqual(18000);
    materials.dispose();
  });


  it("conforms every rendered brick top triangle to the same terrain+105 mm support datum", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials, terrain);
    const mesh = result.group.getObjectByName("lawn-colonnade-herringbone-floors") as THREE.Mesh;
    expect(mesh).toBeTruthy();
    const position = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    const index = mesh.geometry.index!;
    let maximumError = 0;
    let samples = 0;
    for (let triangle = 0; triangle < index.count; triangle += 3) {
      const ids = [index.getX(triangle), index.getX(triangle + 1), index.getX(triangle + 2)];
      // Centroid and two off-center barycentric probes catch interpolation
      // error across the clipped heightfield triangle, not only vertex error.
      for (const [u, v] of [[1 / 3, 1 / 3], [0.58, 0.21], [0.19, 0.57]] as const) {
        const w = 1 - u - v;
        const x = w * position.getX(ids[0]!) + u * position.getX(ids[1]!) + v * position.getX(ids[2]!);
        const z = w * position.getZ(ids[0]!) + u * position.getZ(ids[1]!) + v * position.getZ(ids[2]!);
        const y = w * position.getY(ids[0]!) + u * position.getY(ids[1]!) + v * position.getY(ids[2]!);
        maximumError = Math.max(maximumError, Math.abs(y - (terrain.sampleHeight(x, z) + 0.105)));
        samples += 1;
      }
    }
    expect(samples).toBeGreaterThan(3000);
    expect(maximumError).toBeLessThanOrEqual(0.02);
    materials.dispose();
  });

  it("keeps simplified strip panels within 50 mm of every measured edge station", () => {
    const section = buildLawnSection(world, terrain)!;
    for (const side of [-1, 1] as const) {
      const model = section.colonnadeStrips[side]!;
      const times = colonnadeStripSimplifiedPanelTimes(model);
      let maximumFrontError = 0;
      let maximumRearError = 0;
      for (const station of model.stations) {
        const segment = times.findIndex((time, index) => index < times.length - 1 && station.t >= time && station.t <= times[index + 1]!);
        expect(segment).toBeGreaterThanOrEqual(0);
        const t0 = times[segment]!;
        const t1 = times[segment + 1]!;
        const a = colonnadeStripEdgesAt(model, t0)!;
        const b = colonnadeStripEdgesAt(model, t1)!;
        const exact = colonnadeStripEdgesAt(model, station.t)!;
        const fraction = (station.t - t0) / Math.max(1e-9, t1 - t0);
        maximumFrontError = Math.max(maximumFrontError, Math.abs((a.frontL + (b.frontL - a.frontL) * fraction) - exact.frontL));
        maximumRearError = Math.max(maximumRearError, Math.abs((a.rearL + (b.rearL - a.rearL) * fraction) - exact.rearL));
      }
      expect(maximumFrontError).toBeLessThanOrEqual(0.05);
      expect(maximumRearError).toBeLessThanOrEqual(0.05);
    }
  });

  it("subtracts brick only inside measured terrace stair rectangles", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials, terrain);
    const mesh = result.group.getObjectByName("lawn-colonnade-herringbone-floors") as THREE.Mesh;
    const section = buildLawnSection(world, terrain)!;
    const position = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    const rectangles = section.terraceEdges.flatMap((edge) => edge.gaps.map((gap) => ({
      minT: edge.t - 1.86,
      maxT: edge.t + 1.64,
      minL: gap.centerL - Math.max(0.1, gap.halfWidth - 0.1),
      maxL: gap.centerL + Math.max(0.1, gap.halfWidth - 0.1),
    })));
    let interiorVertices = 0;
    for (let vertex = 0; vertex < position.count; vertex += 1) {
      const coord = axisCoords(section.axis, position.getX(vertex), position.getZ(vertex));
      if (rectangles.some((rectangle) => coord.t > rectangle.minT + 0.01 && coord.t < rectangle.maxT - 0.01 && coord.l > rectangle.minL + 0.01 && coord.l < rectangle.maxL - 0.01)) interiorVertices += 1;
    }
    expect(interiorVertices).toBe(0);
    materials.dispose();
  });
});
