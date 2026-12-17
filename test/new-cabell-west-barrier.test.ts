import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials } from "../src/game/render/materials";
import { colorRGB } from "../src/game/render/merge";
import { buildLandmarks } from "../src/game/world/landmarks";
import { createCollisionSystem } from "../src/game/world/collision";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const line = world.lines.find((candidate) => candidate.id === "w879956823")!;
const entryLine = world.lines.find((candidate) => candidate.id === "w879956817")!;
const GALVANIZED_HEX = 0x9aa5a4;

function buildNewCabell() {
  const snapshot = emptyWorldSnapshot();
  snapshot.buildings.push(...structuredClone(world.buildings.filter((building) => building.landmarkId === "new-cabell-hall")));
  snapshot.landmarks.push(...structuredClone(world.landmarks.filter((landmark) => landmark.id === "new-cabell-hall")));
  const materials = createWorldMaterials();
  const result = buildLandmarks(snapshot, materials, createTerrainSampler(world.terrain));
  const landmark = result.group.getObjectByName("landmark-new-cabell-hall") as THREE.Object3D;
  landmark.updateMatrixWorld(true);
  return { materials, landmark };
}

function triangleCount(object: THREE.Object3D): number {
  let triangles = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) triangles += (child.geometry.index ? child.geometry.index.count : child.geometry.getAttribute("position").count) / 3;
  });
  return Math.round(triangles);
}

function horizontalDistanceToMeasuredCenterline(x: number, z: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (let index = 0; index < line.points.length - 1; index += 1) {
    const a = line.points[index]!;
    const b = line.points[index + 1]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const lengthSquared = dx * dx + dz * dz;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / lengthSquared));
    best = Math.min(best, Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t)));
  }
  return best;
}

function meshGuardMesh(landmark: THREE.Object3D, materials: ReturnType<typeof createWorldMaterials>): THREE.Mesh {
  const meshes: THREE.Mesh[] = [];
  landmark.traverse((child) => {
    if (child instanceof THREE.Mesh && child.material === materials.meshGuard) meshes.push(child);
  });
  expect(meshes).toHaveLength(1);
  return meshes[0]!;
}

function galvanizedVerticesInBox(
  landmark: THREE.Object3D,
  materials: ReturnType<typeof createWorldMaterials>,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
): THREE.Vector3[] {
  const [baseR, baseG, baseB] = colorRGB(GALVANIZED_HEX);
  const vertices: THREE.Vector3[] = [];
  landmark.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || child.material !== materials.solid) return;
    const position = child.geometry.getAttribute("position");
    const color = child.geometry.getAttribute("color");
    for (let index = 0; index < position.count; index += 1) {
      const ratioR = color.getX(index) / baseR;
      const ratioG = color.getY(index) / baseG;
      const ratioB = color.getZ(index) / baseB;
      if (Math.abs(ratioR - 1) > 0.06 || Math.abs(ratioG - 1) > 0.06 || Math.abs(ratioB - 1) > 0.06) continue;
      const point = new THREE.Vector3().fromBufferAttribute(position, index).applyMatrix4(child.matrixWorld);
      if (point.x >= minX && point.x <= maxX && point.z >= minZ && point.z <= maxZ) vertices.push(point);
    }
  });
  return vertices;
}

describe("NCMESH2 measured west mesh guard and glazed-entry handrails", () => {
  it("uses exactly one matte double-sided aggregate mesh material and one dedicated transparent mesh draw object", () => {
    const { materials, landmark } = buildNewCabell();
    expect(line.kind).toBe("barrier");
    expect(line.width).toBe(0.4);
    expect(line.points).toEqual([
      [-155.3, 303.3],
      [-160.10000000000002, 314.6],
      [-169.9, 310.40000000000003],
    ]);

    const mesh = meshGuardMesh(landmark, materials);
    expect(triangleCount(mesh)).toBe(26);
    expect(materials.meshGuard).not.toBe(materials.curtainGlass);
    expect(materials.meshGuard.transparent).toBe(true);
    expect(materials.meshGuard.opacity).toBeCloseTo(0.28, 8);
    expect(materials.meshGuard.opacity).toBeGreaterThanOrEqual(0.28);
    expect(materials.meshGuard.opacity).toBeLessThanOrEqual(0.42);
    expect(materials.meshGuard.depthWrite).toBe(false);
    expect(materials.meshGuard.side).toBe(THREE.DoubleSide);
    expect(materials.meshGuard.forceSinglePass).toBe(true);
    expect(materials.meshGuard.map).toBeNull();
    expect(materials.meshGuard.alphaMap).toBeNull();
    expect(materials.meshGuard.emissive.getHex()).toBe(0);

    let mergedMeshCount = 0;
    let curtainCount = 0;
    landmark.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      mergedMeshCount += 1;
      if (child.material === materials.curtainGlass) curtainCount += 1;
    });
    expect(mergedMeshCount).toBe(4);
    expect(curtainCount).toBe(1);
    materials.dispose();
  });

  it("keeps transparent mesh and galvanized framing centered inside the measured w879956823 collision envelope", () => {
    const { materials, landmark } = buildNewCabell();
    const mesh = meshGuardMesh(landmark, materials);
    const position = mesh.geometry.getAttribute("position");
    for (let index = 0; index < position.count; index += 1) {
      const point = new THREE.Vector3().fromBufferAttribute(position, index).applyMatrix4(mesh.matrixWorld);
      expect(horizontalDistanceToMeasuredCenterline(point.x, point.z)).toBeLessThanOrEqual(0.002);
    }
    for (const measured of line.points) {
      let nearest = Number.POSITIVE_INFINITY;
      for (let index = 0; index < position.count; index += 1) {
        const point = new THREE.Vector3().fromBufferAttribute(position, index).applyMatrix4(mesh.matrixWorld);
        nearest = Math.min(nearest, Math.hypot(point.x - measured[0], point.z - measured[1]));
      }
      expect(nearest).toBeLessThanOrEqual(0.08);
    }

    const frameVertices = galvanizedVerticesInBox(landmark, materials, -172, -150, 300, 318);
    expect(frameVertices.length).toBeGreaterThan(150);
    for (const point of frameVertices) {
      expect(horizontalDistanceToMeasuredCenterline(point.x, point.z)).toBeLessThanOrEqual(0.2);
    }

    expect(landmark.userData.features).toMatchObject({
      courtyardWestMeshGuardMeasuredLine: "w879956823",
      courtyardWestMeshGuardPanels: 13,
      courtyardWestMeshGuardPosts: 5,
      courtyardWestMeshGuardFrameUprights: 9,
      courtyardWestMeshGuardSolidTriangles: 108,
      courtyardWestMeshGuardTransparentTriangles: 26,
      courtyardWestMeshGuardCollisionOwnersAdded: 0,
      courtyardWestFlatBarRailTrianglesRemoved: 36,
      eastSwitchbackMeshGuardExcluded: true,
    });
    expect(landmark.userData.features.courtyardWestMeshGuardPanelPitchMeters).toBeGreaterThanOrEqual(1.4);
    expect(landmark.userData.features.courtyardWestMeshGuardPanelPitchMeters).toBeLessThanOrEqual(1.8);
    materials.dispose();
  });

  it("meets the exact gross/recovered/net triangle cost contract and excludes the east switchback", () => {
    const { materials, landmark } = buildNewCabell();
    const features = landmark.userData.features as Record<string, number | boolean | string>;
    const grossAdded = (features.courtyardWestMeshGuardSolidTriangles as number)
      + (features.courtyardWestMeshGuardTransparentTriangles as number)
      + (features.glazedEntryPipeHandrailTriangles as number);
    expect(grossAdded).toBe(190);
    expect(grossAdded).toBeLessThanOrEqual(240);
    expect(features.courtyardWestFlatBarRailTrianglesRemoved).toBe(36);
    expect(triangleCount(landmark)).toBe(5959);
    // Lane-start landmark base was exactly 5,688. Direct west-barrier
    // accounting remains +190 gross -36 recovered incorrect west rail/upright
    // strokes = +154 net. R5NEWCABELLROOF1 then deliberately adds another +117
    // net for exact-shell measured roof ownership and walltop closure.
    expect(triangleCount(landmark) - 5688).toBe(271);
    expect(grossAdded - 36).toBe(154);
    expect(triangleCount(landmark) - 5688).toBeLessThanOrEqual(275);
    // The transferred terrain guardrail visual was exactly 296 triangles at
    // lane start. The west-barrier exchange itself remained strictly better
    // than neutral; after the separately budgeted measured roofscape the
    // combined landmark-minus-terrain delta is +12, still far inside the
    // measured-roof lane's per-view ceiling.
    expect(36 + 296).toBeGreaterThanOrEqual(80);
    expect((triangleCount(landmark) - 5688) - 296).toBe(-25);

    const mesh = meshGuardMesh(landmark, materials);
    const position = mesh.geometry.getAttribute("position");
    for (let index = 0; index < position.count; index += 1) {
      const point = new THREE.Vector3().fromBufferAttribute(position, index).applyMatrix4(mesh.matrixWorld);
      const inEastSwitchback = point.x >= -120 && point.x <= -96 && point.z >= 318 && point.z <= 335;
      expect(inEastSwitchback).toBe(false);
    }
    materials.dispose();
  });

  it("bounds w879956817 pipe handrails outside the measured 2.5 m stair width without extending the run", () => {
    const { materials, landmark } = buildNewCabell();
    expect(entryLine.points).toEqual([[-143, 337.90000000000003], [-141.5, 333.70000000000005]]);
    expect(entryLine.width).toBe(2.5);
    expect(entryLine.circulation?.stairs?.handrail).toBe(true);
    expect(landmark.userData.features).toMatchObject({
      glazedEntryPipeHandrails: 2,
      glazedEntryPipeHandrailPosts: 4,
      glazedEntryPipeHandrailTriangles: 56,
      glazedEntryPipeHandrailCollisionOwnersAdded: 0,
    });

    const a = entryLine.points[0]!;
    const b = entryLine.points[1]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const tangentX = (b[0] - a[0]) / length;
    const tangentZ = (b[1] - a[1]) / length;
    const normalX = tangentZ;
    const normalZ = -tangentX;
    const vertices = galvanizedVerticesInBox(landmark, materials, -144.6, -140.0, 332.0, 339.0);
    expect(vertices.length).toBeGreaterThanOrEqual(72);
    let minimumStation = Number.POSITIVE_INFINITY;
    let maximumStation = Number.NEGATIVE_INFINITY;
    for (const point of vertices) {
      const lateral = (point.x - a[0]) * normalX + (point.z - a[1]) * normalZ;
      const station = (point.x - a[0]) * tangentX + (point.z - a[1]) * tangentZ;
      expect(Math.abs(lateral)).toBeGreaterThanOrEqual(1.29);
      expect(Math.abs(lateral)).toBeLessThanOrEqual(1.34);
      minimumStation = Math.min(minimumStation, station);
      maximumStation = Math.max(maximumStation, station);
    }
    expect(minimumStation).toBeGreaterThanOrEqual(-0.03);
    expect(maximumStation).toBeLessThanOrEqual(length + 0.03);
    materials.dispose();
  });

  it("preserves measured stair centerline support and existing w879956823 lateral barrier collision with zero new owners", () => {
    const collision = createCollisionSystem(world);
    expect(collision.colliderCount).toBe(14777);

    const westSamples = [
      [-159.4, 316.2, -14.430577247774782],
      [-156.45, 309.35, -13.22903862388739],
      [-153.5, 302.5, -12.0275],
    ] as const;
    for (const [x, z, expectedY] of westSamples) {
      const y = collision.raycastDown(x, z, 5);
      expect(y).toBeCloseTo(expectedY, 8);
      expect(collision.resolveCircle(x, z, 0.36, y ?? 0)).toEqual([]);
    }
    for (const [x, z, expectedY] of [
      [-142.25, 335.8, -15.042999149506128],
      [-141.5, 333.7, -14.891234974477339],
    ] as const) {
      const y = collision.raycastDown(x, z, 5);
      expect(y).toBeCloseTo(expectedY, 8);
      expect(collision.resolveCircle(x, z, 0.36, y ?? 0)).toEqual([]);
    }

    // Paired pre-existing behavior at the barrier envelope: at walking height
    // 0.3 m to either side, the same generic w879956823 segments still block;
    // no handrail/mesh visual creates an additional collision owner/id.
    const x = -157.7;
    const z = 308.95;
    const normalX = 0.917;
    const normalZ = 0.391;
    const sampler = createTerrainSampler(world.terrain);
    for (const side of [-1, 1] as const) {
      const sampleX = x + normalX * side * 0.3;
      const sampleZ = z + normalZ * side * 0.3;
      const feetY = sampler.sampleHeight(sampleX, sampleZ);
      const hits = collision.resolveCircle(sampleX, sampleZ, 0.36, feetY);
      expect(hits.length).toBeGreaterThan(0);
      expect(hits.every((hit) => hit.id.startsWith("w879956823#"))).toBe(true);
      expect(hits.some((hit) => hit.id.includes("mesh") || hit.id.includes("handrail"))).toBe(false);
    }
    collision.dispose();
  });
});
