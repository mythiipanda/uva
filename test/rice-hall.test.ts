import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials, type WorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import type { TerrainSampler } from "../src/game/world/terrain-sampler";
import type { Vec2, WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const riceBuilding = world.buildings.find((building) => building.landmarkId === "rice-hall")!;

function triangleCount(object: THREE.Object3D): number {
  let triangles = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      triangles += (child.geometry.index ? child.geometry.index.count : child.geometry.getAttribute("position").count) / 3;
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

function materialAreas(object: THREE.Object3D, materials: WorldMaterials): { brick: number; champagne: number; dark: number; glass: number } {
  const areas = { brick: 0, champagne: 0, dark: 0, glass: 0 };
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    const colors = child.geometry.getAttribute("color");
    for (let i = 0; i < positions.count; i += 3) {
      a.fromBufferAttribute(positions, i);
      b.fromBufferAttribute(positions, i + 1);
      c.fromBufferAttribute(positions, i + 2);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      const area = ab.cross(ac).length() / 2;
      const r = (colors.getX(i) + colors.getX(i + 1) + colors.getX(i + 2)) / 3;
      const g = (colors.getY(i) + colors.getY(i + 1) + colors.getY(i + 2)) / 3;
      const bl = (colors.getZ(i) + colors.getZ(i + 1) + colors.getZ(i + 2)) / 3;
      if (child.material === materials.window) areas.glass += area;
      else if (r > g * 1.45 && g > bl * 1.05) areas.brick += area;
      else if (r > 0.45 && g > 0.38 && r > bl * 1.1 && g > bl * 1.04) areas.champagne += area;
      else if (r + g + bl < 1.1) areas.dark += area;
    }
  });
  return areas;
}

function riceOnlyWorld(): WorldSnapshot {
  const snapshot = emptyWorldSnapshot();
  const landmark = world.landmarks.find((candidate) => candidate.id === "rice-hall")!;
  snapshot.buildings.push(structuredClone(riceBuilding));
  snapshot.landmarks.push(structuredClone(landmark));
  return snapshot;
}

function distanceToSegment(point: Vec2, a: Vec2, b: Vec2): number {
  const ex = b[0] - a[0];
  const ez = b[1] - a[1];
  const lengthSq = ex * ex + ez * ez;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((point[0] - a[0]) * ex + (point[1] - a[1]) * ez) / lengthSq));
  const x = a[0] + ex * t;
  const z = a[1] + ez * t;
  return Math.hypot(point[0] - x, point[1] - z);
}

function curvedFacadeGlassVertexCount(object: THREE.Object3D, materials: WorldMaterials): number {
  const centroid = riceBuilding.footprint.reduce((acc, point) => [acc[0] + point[0] / riceBuilding.footprint.length, acc[1] + point[1] / riceBuilding.footprint.length], [0, 0] as Vec2);
  const chain = riceBuilding.footprint.slice(1, 11).map((point): Vec2 => [point[0] - centroid[0], point[1] - centroid[1]]);
  let count = 0;
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || child.material !== materials.window) return;
    const positions = child.geometry.getAttribute("position");
    for (let i = 0; i < positions.count; i += 1) {
      const point: Vec2 = [positions.getX(i), positions.getZ(i)];
      const y = positions.getY(i);
      if (y < 1 || y > 16) continue;
      let closest = Infinity;
      for (let edge = 0; edge + 1 < chain.length; edge += 1) closest = Math.min(closest, distanceToSegment(point, chain[edge]!, chain[edge + 1]!));
      if (closest < 2.8) count += 1;
    }
  });
  return count;
}

describe("Rice Hall landmark reconstruction", () => {
  it("uses contemporary brick, tan metal, glass, roofscape, and a bounded merged triangle cost", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const rice = result.group.getObjectByName("landmark-rice-hall");
    expect(rice).toBeTruthy();
    expect(result.consumedBuildingIds.has(riceBuilding.id)).toBe(true);
    expect(meshCount(rice!)).toBeLessThanOrEqual(2);

    const triangles = triangleCount(rice!);
    expect(triangles).toBeGreaterThan(1800);
    expect(triangles).toBeLessThan(8000);

    const areas = materialAreas(rice!, materials);
    expect(areas.brick).toBeGreaterThan(areas.champagne);
    expect(areas.champagne).toBeGreaterThan(1400);
    expect(areas.glass).toBeGreaterThan(800);
    expect(areas.dark).toBeGreaterThan(900);

    expect(rice!.userData.features).toMatchObject({
      curvedGlassFacadeBays: 10,
      ellipticalFins: 50,
      briseSoleilLevels: 5,
      entranceOnEngineersWay: true,
      glassStairTower: true,
      sweptRoofCanopy: false,
      mechanicalPenthouse: false,
      measuredTiltedPanelCanopy: true,
      measuredLowerFlatRoof: true,
      measuredUpperDeckAndCaps: true,
      northeastOpenCourtUnroofed: true,
      riceHallSign: true,
      dome: false,
      pediment: false,
      classicalColumns: 0,
    });
    materials.dispose();
  });

  it("places the continuous glazed fin wall along the real curved Engineer’s Way edge", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const rice = result.group.getObjectByName("landmark-rice-hall")!;
    expect(curvedFacadeGlassVertexCount(rice, materials)).toBeGreaterThan(80);
    materials.dispose();
  });

  it("sits on the measured terrain pad while the basement plinth extends below it", () => {
    const sampler: TerrainSampler = {
      terrain: undefined,
      hasTerrain: true,
      sampleHeight: () => 7,
      cellSizeAt: () => 10,
    };
    const materials = createWorldMaterials();
    const result = buildLandmarks(riceOnlyWorld(), materials, sampler);
    const rice = result.group.getObjectByName("landmark-rice-hall")!;
    expect(rice.position.y).toBeCloseTo(7, 5);

    const bounds = new THREE.Box3();
    rice.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.geometry.computeBoundingBox();
      bounds.union(child.geometry.boundingBox!);
    });
    expect(bounds.min.y).toBeLessThanOrEqual(-1.55);
    expect(bounds.max.y).toBeGreaterThan(17.0);
    materials.dispose();
  });
});
