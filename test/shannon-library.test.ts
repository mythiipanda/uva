import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials, type WorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import type { TerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const shannonBuilding = world.buildings.find((building) => building.landmarkId === "shannon-library")!;

function triangleCount(object: THREE.Object3D): number {
  let triangles = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) triangles += child.geometry.getAttribute("position").count / 3;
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

function materialAreas(object: THREE.Object3D, materials: WorldMaterials): { brick: number; white: number; dark: number; glass: number } {
  const areas = { brick: 0, white: 0, dark: 0, glass: 0 };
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
      else if (r > g * 2.2 && g > bl * 1.2) areas.brick += area;
      else if (Math.min(r, g, bl) > 0.6 && Math.max(r, g, bl) - Math.min(r, g, bl) < 0.22) areas.white += area;
      else if (r + g + bl < 0.45) areas.dark += area;
    }
  });
  return areas;
}

function shannonFrame(): { ux: number; uz: number; vx: number; vz: number } {
  const ring = shannonBuilding.footprint;
  let bestLength = -1;
  let ux = 1;
  let uz = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length <= bestLength) continue;
    bestLength = length;
    ux = dx / length;
    uz = dz / length;
  }
  if (ux < 0) {
    ux = -ux;
    uz = -uz;
  }
  return { ux, uz, vx: uz, vz: -ux };
}

function shannonOnlyWorld(): WorldSnapshot {
  const snapshot = emptyWorldSnapshot();
  const building = structuredClone(shannonBuilding);
  const landmark = world.landmarks.find((candidate) => candidate.id === "shannon-library")!;
  snapshot.buildings.push(building);
  snapshot.landmarks.push(structuredClone(landmark));
  return snapshot;
}

describe("Shannon Library landmark reconstruction", () => {
  it("uses brick courtyard massing with cream detail, pale glass, dark roofs, and a bounded triangle cost", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const shannon = result.group.getObjectByName("landmark-shannon-library");
    expect(shannon).toBeTruthy();
    expect(result.consumedBuildingIds.has(shannonBuilding.id)).toBe(true);
    expect(meshCount(shannon!)).toBeLessThanOrEqual(2);

    const triangles = triangleCount(shannon!);
    expect(triangles).toBeGreaterThan(4500);
    expect(triangles).toBeLessThan(10000);

    const areas = materialAreas(shannon!, materials);
    expect(areas.brick).toBeGreaterThan(areas.white * 2);
    expect(areas.white).toBeGreaterThan(500);
    expect(areas.dark).toBeGreaterThan(1000);
    expect(areas.glass).toBeGreaterThan(350);

    expect(shannon!.userData.features).toMatchObject({
      courtyardHoles: 2,
      northArchedBays: 5,
      northEngagedColumns: 6,
      southDoorPairs: 3,
      roofMonitor: true,
      dome: false,
      pediment: false,
    });
    materials.dispose();
  });

  it("keeps the University Avenue mass taller than the lower Grounds facade", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials);
    const shannon = result.group.getObjectByName("landmark-shannon-library")!;
    const frame = shannonFrame();
    let northMax = -Infinity;
    let southMax = -Infinity;
    let northUpperGlassVertices = 0;
    let southEntranceGlassVertices = 0;
    shannon.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const positions = child.geometry.getAttribute("position");
      for (let i = 0; i < positions.count; i += 1) {
        const x = positions.getX(i);
        const y = positions.getY(i);
        const z = positions.getZ(i);
        const v = x * frame.vx + z * frame.vz;
        if (v > 30) northMax = Math.max(northMax, y);
        if (v < -20) southMax = Math.max(southMax, y);
        if (child.material === materials.window && v > 30 && y > 8) northUpperGlassVertices += 1;
        if (child.material === materials.window && v < -24 && y < 3.2) southEntranceGlassVertices += 1;
      }
    });
    expect(northMax).toBeGreaterThan(19);
    expect(southMax).toBeLessThan(14.2);
    expect(northMax - southMax).toBeGreaterThan(4);
    expect(northUpperGlassVertices).toBeGreaterThan(50);
    expect(southEntranceGlassVertices).toBeGreaterThan(18);
    materials.dispose();
  });

  it("sits on the measured terrain pad while foundations extend below it", () => {
    const sampler: TerrainSampler = {
      terrain: undefined,
      hasTerrain: true,
      sampleHeight: () => 7,
      cellSizeAt: () => 10,
    };
    const materials = createWorldMaterials();
    const result = buildLandmarks(shannonOnlyWorld(), materials, sampler);
    const shannon = result.group.getObjectByName("landmark-shannon-library")!;
    expect(shannon.position.y).toBeCloseTo(7, 5);

    const bounds = new THREE.Box3();
    shannon.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.geometry.computeBoundingBox();
      bounds.union(child.geometry.boundingBox!);
    });
    expect(bounds.min.y).toBeLessThanOrEqual(-1.55);
    expect(bounds.max.y).toBeGreaterThan(20);
    materials.dispose();
  });
});
