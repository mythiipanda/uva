import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials, type WorldMaterials } from "../src/game/render/materials";
import { polygonCentroid } from "../src/game/world/geo";
import { buildLandmarks } from "../src/game/world/landmarks";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { Vec2, WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const monroeBuilding = world.buildings.find((building) => building.id === "r4167951")!;

function monroeOnlyWorld(): WorldSnapshot {
  const snapshot = emptyWorldSnapshot();
  snapshot.buildings.push(structuredClone(monroeBuilding));
  return snapshot;
}

function buildMonroe(materials: WorldMaterials, terrain = false): { object: THREE.Object3D; consumed: Set<string> } {
  const result = buildLandmarks(
    monroeOnlyWorld(),
    materials,
    terrain ? createTerrainSampler(world.terrain) : undefined,
  );
  const object = result.group.getObjectByName("landmark-james-monroe-hall");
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
  a: THREE.Vector3;
  b: THREE.Vector3;
  c: THREE.Vector3;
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
        a: a.clone(),
        b: b.clone(),
        c: c.clone(),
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

function pointInTriangleXZ(x: number, z: number, info: TriangleInfo): boolean {
  const x1 = info.a.x;
  const z1 = info.a.z;
  const x2 = info.b.x;
  const z2 = info.b.z;
  const x3 = info.c.x;
  const z3 = info.c.z;
  const d1 = (x - x2) * (z1 - z2) - (x1 - x2) * (z - z2);
  const d2 = (x - x3) * (z2 - z3) - (x2 - x3) * (z - z3);
  const d3 = (x - x1) * (z3 - z1) - (x3 - x1) * (z - z1);
  const hasNegative = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPositive = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNegative && hasPositive);
}

function localFootprint(): { outer: Vec2[]; hole: Vec2[] } {
  const [cx, cz] = polygonCentroid(monroeBuilding.footprint);
  return {
    outer: monroeBuilding.footprint.map(([x, z]): Vec2 => [x - cx, z - cz]),
    hole: monroeBuilding.holes![0]!.map(([x, z]): Vec2 => [x - cx, z - cz]),
  };
}

describe("James Monroe Hall landmark reconstruction", () => {
  it("replaces the generic academic multipolygon with a merged evidence-backed Georgian Revival landmark and bounded cost", () => {
    const materials = createWorldMaterials();
    const { object, consumed } = buildMonroe(materials);
    expect(consumed.has(monroeBuilding.id)).toBe(true);
    expect(meshCount(object)).toBeLessThanOrEqual(2);

    const triangles = triangleCount(object);
    expect(triangles).toBeGreaterThan(250);
    expect(triangles).toBe(1585);
    expect(object.userData.triangleBudget.total).toBe(triangles);
    expect(object.userData.features).toMatchObject({
      measuredOsmFootprint: true,
      relationFootprintPreservesCourtyardHole: true,
      georgianRevivalMassing: true,
      brickPunchedOpenings: true,
      paintedWhiteClassicalTrim: true,
      monumentalNorthColonnade: true,
      northColonnadeColumns: 4,
      recessedSecondFloorBalcony: true,
      southStoneEntranceSurround: true,
      continuousClassicalEntablature: true,
      straightSkeletonRoof: false,
      uniformSkeletonRoofSuppressedForShell: true,
      measuredLidarRoofscape: true,
      measuredRoofFaceTriangles: 343,
      measuredInternalRoofTransitionTriangles: 70,
      piecewiseMeasuredWalltopTermination: true,
      courtyardLowRoofsPreserved: true,
      measuredHeightEvidence: true,
    });
    expect(object.userData.evidenceSources.join("\n")).toContain("relation/4167951");
    expect(object.userData.evidenceSources.join("\n")).toContain("Monroe_Hall,_UVA_(2026)");
    expect(object.userData.provenance.authoredDesign).toContain("low-poly simplification");
  });

  it("uses a sloped hipped roofscape while keeping the measured courtyard open", () => {
    const materials = createWorldMaterials();
    const { object } = buildMonroe(materials);
    const infos = triangleInfos(object, materials);
    const slopedRoofArea = infos
      .filter((info) => info.y > 10.1 && info.ny > 0.45 && info.ny < 0.99)
      .reduce((sum, info) => sum + info.area, 0);
    expect(slopedRoofArea).toBeGreaterThan(500);

    const glassArea = infos.filter((info) => info.glass).reduce((sum, info) => sum + info.area, 0);
    expect(glassArea).toBeGreaterThan(70);

    const { hole } = localFootprint();
    let hx = 0;
    let hz = 0;
    for (const point of hole) {
      hx += point[0] / hole.length;
      hz += point[1] / hole.length;
    }
    expect(pointInPolygon(hx, hz, hole)).toBe(true);
    const coveringCourtyardCenter = infos.filter((info) => info.y > 10.0 && info.ny > 0.2 && pointInTriangleXZ(hx, hz, info));
    expect(coveringCourtyardCenter).toHaveLength(0);
  });

  it("keeps ground-floor massing anchored to the measured footprint except for the documented shallow portico projection", () => {
    const materials = createWorldMaterials();
    const { object } = buildMonroe(materials);
    const { outer } = localFootprint();
    object.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const positions = child.geometry.getAttribute("position");
      for (let i = 0; i < positions.count; i += 1) {
        const x = positions.getX(i);
        const y = positions.getY(i);
        const z = positions.getZ(i);
        const inside = pointInPolygon(x, z, outer);
        const distance = distanceToRing(x, z, outer);
        expect(inside || distance <= 2.15).toBe(true);
        if (y < 1.0) expect(inside || distance <= 2.0).toBe(true);
      }
    });
  });

  it("anchors the brick shell to measured terrain and keeps the modeled roof within the OSM height evidence", () => {
    const materials = createWorldMaterials();
    const { object } = buildMonroe(materials, true);
    const fit = object.userData.provenance.terrainFit;
    expect(object.position.y).toBeCloseTo(fit.padBase, 5);
    expect(fit.padMax - fit.padMin).toBeGreaterThan(0.8);
    expect(fit.nominalFacadeDetailDatumY).toBeCloseTo(10.8, 5);
    expect(fit.measuredOuterWalltopMinY).toBeCloseTo(6.9552, 4);
    expect(fit.measuredOuterWalltopMaxY).toBeCloseTo(11.0415, 4);
    expect(fit.measuredCourtyardWalltopMinY).toBeCloseTo(4.471, 4);
    expect(fit.measuredCourtyardWalltopMaxY).toBeCloseTo(10.7956, 4);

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
    expect(maxY).toBeLessThanOrEqual(15.7);
  });
});
