import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials, type WorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { Vec2, WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const clemonsBuilding = world.buildings.find((building) => building.id === "w44528141")!;

function clemonsOnlyWorld(): WorldSnapshot {
  const snapshot = emptyWorldSnapshot();
  snapshot.buildings.push(structuredClone(clemonsBuilding));
  return snapshot;
}

function buildClemons(materials: WorldMaterials, terrain = false): { object: THREE.Object3D; consumed: Set<string> } {
  const result = buildLandmarks(
    clemonsOnlyWorld(),
    materials,
    terrain ? createTerrainSampler(world.terrain) : undefined,
  );
  const object = result.group.getObjectByName("landmark-clemons-library");
  expect(object).toBeTruthy();
  return { object: object!, consumed: result.consumedBuildingIds };
}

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

interface TriangleInfo {
  y: number;
  ny: number;
  area: number;
  glass: boolean;
}

function triangleInfos(object: THREE.Object3D, materials: WorldMaterials): TriangleInfo[] {
  const infos: TriangleInfo[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    const normals = child.geometry.getAttribute("normal");
    for (let i = 0; i < positions.count; i += 3) {
      a.fromBufferAttribute(positions, i);
      b.fromBufferAttribute(positions, i + 1);
      c.fromBufferAttribute(positions, i + 2);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      const cross = ab.cross(ac);
      infos.push({
        y: (a.y + b.y + c.y) / 3,
        ny: (normals.getY(i) + normals.getY(i + 1) + normals.getY(i + 2)) / 3,
        area: cross.length() / 2,
        glass: child.material === materials.window,
      });
    }
  });
  return infos;
}

function pointInPolygon(x: number, z: number, ring: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, zi] = ring[i]!;
    const [xj, zj] = ring[j]!;
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function distanceToRing(x: number, z: number, ring: readonly Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i += 1) {
    const [ax, az] = ring[i]!;
    const [bx, bz] = ring[(i + 1) % ring.length]!;
    const dx = bx - ax;
    const dz = bz - az;
    const length2 = dx * dx + dz * dz;
    const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / length2));
    best = Math.min(best, Math.hypot(x - (ax + dx * t), z - (az + dz * t)));
  }
  return best;
}

describe("Clemons Library landmark reconstruction", () => {
  it("replaces the generic building with a merged flat-roofed terraced landmark and bounded cost", () => {
    const materials = createWorldMaterials();
    const { object, consumed } = buildClemons(materials);
    expect(consumed.has(clemonsBuilding.id)).toBe(true);
    expect(meshCount(object)).toBeLessThanOrEqual(2);

    const triangles = triangleCount(object);
    expect(triangles).toBeGreaterThan(250);
    expect(triangles).toBeLessThan(1200);
    expect(object.userData.triangleBudget.total).toBe(triangles);
    expect(object.userData.features).toMatchObject({
      measuredOsmFootprint: true,
      concaveLFootprintPreserved: true,
      modernistFlatRoof: true,
      hippedRoof: false,
      fourthFloorEntranceLevel: true,
      steppedNorthTerraces: 3,
      freestandingShannonBridgeInvented: false,
    });
    expect(object.userData.evidenceSources.join("\n")).toContain("Clemons Library.JPG");
    expect(object.userData.provenance.uncertainty.join(" ")).toContain("no single measured building height");
  });

  it("has major horizontal roof and terrace planes rather than a hipped-roof silhouette", () => {
    const materials = createWorldMaterials();
    const { object } = buildClemons(materials);
    const infos = triangleInfos(object, materials);

    const horizontalAreas = new Map<number, number>();
    for (const info of infos) {
      if (info.ny < 0.92 || info.area < 4) continue;
      const key = Math.round(info.y * 4) / 4;
      horizontalAreas.set(key, (horizontalAreas.get(key) ?? 0) + info.area);
    }
    const majorLevels = [...horizontalAreas.values()].filter((area) => area > 90);
    expect(majorLevels.length).toBeGreaterThanOrEqual(4);

    const largeSlopedTriangles = infos.filter((info) => info.ny > 0.25 && info.ny < 0.85 && info.area > 2);
    expect(largeSlopedTriangles).toHaveLength(0);

    const glassArea = infos.filter((info) => info.glass).reduce((sum, info) => sum + info.area, 0);
    expect(glassArea).toBeGreaterThan(65);
  });

  it("keeps all visible massing inside or tightly against the measured collision footprint", () => {
    const materials = createWorldMaterials();
    const { object } = buildClemons(materials);
    let cx = 0;
    let cz = 0;
    for (const point of clemonsBuilding.footprint) {
      cx += point[0] / clemonsBuilding.footprint.length;
      cz += point[1] / clemonsBuilding.footprint.length;
    }
    const localRing = clemonsBuilding.footprint.map(([x, z]): Vec2 => [x - cx, z - cz]);
    object.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const positions = child.geometry.getAttribute("position");
      for (let i = 0; i < positions.count; i += 1) {
        const x = positions.getX(i);
        const z = positions.getZ(i);
        const inside = pointInPolygon(x, z, localRing);
        expect(inside || distanceToRing(x, z, localRing) <= 0.28).toBe(true);
      }
    });
  });

  it("anchors the entrance terrace to measured high-side terrain while exposing a downhill multi-level mass", () => {
    const materials = createWorldMaterials();
    const terrain = createTerrainSampler(world.terrain);
    const { object } = buildClemons(materials, true);
    const fit = object.userData.provenance.terrainFit;
    expect(object.position.y).toBeCloseTo(fit.padBase, 5);
    expect(fit.highSideGradeLocal).toBeCloseTo(terrain.sampleHeight(-231.4, -83.1) - fit.padBase, 5);
    expect(fit.entryY).toBeGreaterThan(5.5);
    expect(fit.highRoofY - fit.entryY).toBeCloseTo(4.32, 5);

    let minY = Infinity;
    let maxY = -Infinity;
    object.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const positions = child.geometry.getAttribute("position");
      for (let i = 0; i < positions.count; i += 1) {
        minY = Math.min(minY, positions.getY(i));
        maxY = Math.max(maxY, positions.getY(i));
      }
    });
    expect(minY).toBeLessThanOrEqual(-fit.skirtDepth + 0.01);
    expect(maxY).toBeLessThan(11.5);
    expect(fit.padMax - fit.padMin).toBeGreaterThan(10);
  });
});
