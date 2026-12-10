import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import { ChunkBuilder } from "../src/game/world/chunks";
import { createCollisionSystem } from "../src/game/world/collision";
import { PAVER_SURFACE } from "../src/game/world/hardscape";
import { axisPoint } from "../src/game/world/lawn";
import {
  buildLawnSection,
  colonnadeBrickSupportHeight,
  colonnadeStripEdgesAt,
  colonnadeTerraceStairRectangles,
  sampleLongitudinalCenterline,
} from "../src/game/world/lawn-section";
import { buildTerrain, LAWN_COLONNADE_HERRINGBONE_FOOTWAY_IDS } from "../src/game/world/terrain";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;

interface PlanTriangle {
  a: { x: number; y: number; z: number };
  b: { x: number; y: number; z: number };
  c: { x: number; y: number; z: number };
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function triangleIds(geometry: THREE.BufferGeometry, triangle: number): [number, number, number] {
  const index = geometry.index;
  if (index) return [index.getX(triangle), index.getX(triangle + 1), index.getX(triangle + 2)];
  return [triangle, triangle + 1, triangle + 2];
}

function collectPaverSurfaceTriangles(group: THREE.Group): PlanTriangle[] {
  const paverColor = new THREE.Color(PAVER_SURFACE);
  const triangles: PlanTriangle[] = [];
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const position = object.geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
    const normal = object.geometry.getAttribute("normal") as THREE.BufferAttribute | undefined;
    const color = object.geometry.getAttribute("color") as THREE.BufferAttribute | undefined;
    if (!position || !normal || !color) return;
    const triangleCount = object.geometry.index ? object.geometry.index.count : position.count;
    for (let triangle = 0; triangle < triangleCount; triangle += 3) {
      const ids = triangleIds(object.geometry, triangle);
      let r = 0;
      let g = 0;
      let b = 0;
      let ny = 0;
      for (const id of ids) {
        r += color.getX(id) / 3;
        g += color.getY(id) / 3;
        b += color.getZ(id) / 3;
        ny += normal.getY(id) / 3;
      }
      const colorDistance = Math.hypot(r - paverColor.r, g - paverColor.g, b - paverColor.b);
      if (ny < 0.5 || colorDistance > 0.018) continue;
      const vertices = ids.map((id) => ({ x: position.getX(id), y: position.getY(id), z: position.getZ(id) }));
      triangles.push({
        a: vertices[0]!,
        b: vertices[1]!,
        c: vertices[2]!,
        minX: Math.min(vertices[0]!.x, vertices[1]!.x, vertices[2]!.x),
        maxX: Math.max(vertices[0]!.x, vertices[1]!.x, vertices[2]!.x),
        minZ: Math.min(vertices[0]!.z, vertices[1]!.z, vertices[2]!.z),
        maxZ: Math.max(vertices[0]!.z, vertices[1]!.z, vertices[2]!.z),
      });
    }
  });
  return triangles;
}

function barycentricXZ(triangle: PlanTriangle, x: number, z: number): { u: number; v: number; w: number } | null {
  if (x < triangle.minX - 1e-7 || x > triangle.maxX + 1e-7 || z < triangle.minZ - 1e-7 || z > triangle.maxZ + 1e-7) return null;
  const { a, b, c } = triangle;
  const v0x = c.x - a.x;
  const v0z = c.z - a.z;
  const v1x = b.x - a.x;
  const v1z = b.z - a.z;
  const v2x = x - a.x;
  const v2z = z - a.z;
  const dot00 = v0x * v0x + v0z * v0z;
  const dot01 = v0x * v1x + v0z * v1z;
  const dot02 = v0x * v2x + v0z * v2z;
  const dot11 = v1x * v1x + v1z * v1z;
  const dot12 = v1x * v2x + v1z * v2z;
  const denominator = dot00 * dot11 - dot01 * dot01;
  if (Math.abs(denominator) < 1e-12) return null;
  const u = (dot11 * dot02 - dot01 * dot12) / denominator;
  const v = (dot00 * dot12 - dot01 * dot02) / denominator;
  const w = 1 - u - v;
  if (u < -1e-7 || v < -1e-7 || w < -1e-7) return null;
  return { u, v, w };
}

function paverLiftsAt(triangles: readonly PlanTriangle[], x: number, z: number, terrainY: number): number[] {
  const lifts: number[] = [];
  for (const triangle of triangles) {
    const weights = barycentricXZ(triangle, x, z);
    if (!weights) continue;
    const y = weights.w * triangle.a.y + weights.v * triangle.b.y + weights.u * triangle.c.y;
    lifts.push(y - terrainY);
  }
  return lifts.sort((a, b) => a - b);
}

describe("Lawn colonnade hardscape surface ownership", () => {
  it("removes only the redundant covered-strip generic paver field while preserving support and uncovered footway surface", () => {
    expect(LAWN_COLONNADE_HERRINGBONE_FOOTWAY_IDS).toEqual(["w267801594", "w267801599"]);
    const sampler = createTerrainSampler(world.terrain);
    const section = buildLawnSection(world, sampler);
    expect(section).not.toBeNull();
    if (!section) return;
    const materials = createWorldMaterials();
    const chunks = new ChunkBuilder(128);
    buildTerrain(world, chunks, materials, undefined, { hardscape: true, groundDetail: false });
    const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });
    const paverTriangles = collectPaverSurfaceTriangles(built.group);
    expect(paverTriangles.length).toBeGreaterThan(100);

    const stairRectangles = colonnadeTerraceStairRectangles(section);
    const contaminated: Array<{ side: number; t: number; l: number; lifts: number[] }> = [];
    const supportErrors: number[] = [];
    const collision = createCollisionSystem(world);
    for (const side of [-1, 1] as const) {
      const model = section.colonnadeStrips[side];
      expect(model).toBeDefined();
      if (!model) continue;
      for (const t of [59, 59.5, 65, 65.5, 112, 125, 141, 158, 158.5]) {
        const edges = colonnadeStripEdgesAt(model, t);
        if (!edges) continue;
        for (const fraction of [0.12, 0.34, 0.58, 0.84]) {
          const l = edges.frontL + (edges.rearL - edges.frontL) * fraction;
          if (stairRectangles.some((rectangle) => t >= rectangle.minT && t <= rectangle.maxT && l >= rectangle.minL && l <= rectangle.maxL)) continue;
          const [x, z] = axisPoint(section.axis, t, l);
          const terrainY = sampler.sampleHeight(x, z);
          const lifts = paverLiftsAt(paverTriangles, x, z, terrainY);
          if (lifts.length > 0) contaminated.push({ side, t, l, lifts });
          const expected = colonnadeBrickSupportHeight(section, sampler, x, z);
          expect(expected).not.toBeNull();
          if (expected !== null) {
            const actual = collision.raycastDown(x, z, expected + 1.5);
            expect(actual).not.toBeNull();
            if (actual !== null) supportErrors.push(Math.abs(actual - expected));
          }
        }
      }
    }
    expect(contaminated).toEqual([]);
    expect(supportErrors.length).toBeGreaterThan(40);
    expect(Math.max(...supportErrors)).toBeLessThanOrEqual(0.03);

    // The ownership cut is longitudinal, not a deletion of the two OSM ways:
    // uncovered portions outside the measured service-roof strip still emit
    // their ordinary paver walking surface.
    const uncoveredSamples: Array<{ id: string; t: number; lifts: number[] }> = [];
    for (const side of [-1, 1] as const) {
      const line = section.colonnadePaths[side];
      const model = section.colonnadeStrips[side];
      if (!line || !model) continue;
      for (const t of side === 1 ? [20, 180] : [20, 180, 205]) {
        if (t >= model.minT - 0.2 && t <= model.maxT + 0.2) continue;
        const point = sampleLongitudinalCenterline(line, section.axis, t, t, 1)[0];
        if (!point) continue;
        const lifts = paverLiftsAt(paverTriangles, point[0], point[1], sampler.sampleHeight(point[0], point[1]));
        uncoveredSamples.push({ id: line.id, t, lifts });
      }
    }
    expect(uncoveredSamples.length).toBeGreaterThanOrEqual(4);
    expect(uncoveredSamples.filter((sample) => sample.lifts.length > 0).length).toBeGreaterThanOrEqual(3);

    collision.dispose();
    built.group.traverse((object) => { if (object instanceof THREE.Mesh) object.geometry.dispose(); });
    materials.dispose();
  });
});
