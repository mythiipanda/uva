import * as THREE from "three";
import type { WorldPoint, WorldSnapshot } from "@/types/world";
import { BENCH_WOOD } from "../materials/palette";
import { mergeStaticGeometries } from "../render/merge";
import { applyStylizedLighting } from "../render/materials";
import { bicycleRackHoopOffsets, groundObjectYaw } from "./ground-object-layout";
import type { TerrainSampler } from "./terrain-sampler";

export interface GroundObjectsStats {
  counts: Record<string, number>;
  instances: number;
  triangles: number;
  drawCalls: number;
}

export interface GroundObjectSystem {
  group: THREE.Group;
  stats: GroundObjectsStats;
  dispose(): void;
}

const METAL_DARK = 0x1f2a27;
const METAL_GREEN = 0x233c32;
const WATER_METAL = 0x2f403b;

const scratchPos = new THREE.Vector3();
const scratchScale = new THREE.Vector3(1, 1, 1);
const scratchEuler = new THREE.Euler();
const scratchQuat = new THREE.Quaternion();
const scratchMatrix = new THREE.Matrix4();

function merged(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const geometry = mergeStaticGeometries(parts);
  for (const part of parts) part.dispose();
  return geometry;
}

function box(width: number, height: number, depth: number, x: number, y: number, z: number): THREE.BoxGeometry {
  const geometry = new THREE.BoxGeometry(width, height, depth);
  geometry.translate(x, y, z);
  return geometry;
}

function cylinder(radiusTop: number, radiusBottom: number, height: number, sides: number, x: number, y: number, z: number): THREE.CylinderGeometry {
  const geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, sides);
  geometry.translate(x, y, z);
  return geometry;
}

function benchGeometry(): THREE.BufferGeometry {
  return merged([
    box(1.8, 0.09, 0.5, 0, 0.45, 0),
    box(1.8, 0.5, 0.08, 0, 0.72, -0.24),
    box(0.08, 0.45, 0.45, -0.7, 0.22, 0),
    box(0.08, 0.45, 0.45, 0.7, 0.22, 0),
    box(0.08, 0.08, 0.58, -0.86, 0.62, 0),
    box(0.08, 0.08, 0.58, 0.86, 0.62, 0),
  ]);
}

function hoopGeometry(): THREE.BufferGeometry {
  const legA = cylinder(0.028, 0.028, 0.76, 8, 0, 0.38, -0.32);
  const legB = cylinder(0.028, 0.028, 0.76, 8, 0, 0.38, 0.32);
  const top = new THREE.CylinderGeometry(0.028, 0.028, 0.64, 8);
  top.rotateX(Math.PI / 2);
  top.translate(0, 0.76, 0);
  return merged([legA, legB, top]);
}

function bollardGeometry(): THREE.BufferGeometry {
  const shaft = cylinder(0.105, 0.125, 0.82, 8, 0, 0.41, 0);
  const cap = cylinder(0.12, 0.105, 0.08, 8, 0, 0.86, 0);
  return merged([shaft, cap]);
}

function wasteBinGeometry(): THREE.BufferGeometry {
  const body = cylinder(0.24, 0.27, 0.78, 12, 0, 0.39, 0);
  const rim = cylinder(0.29, 0.27, 0.09, 12, 0, 0.82, 0);
  const opening = cylinder(0.19, 0.19, 0.025, 12, 0, 0.875, 0);
  return merged([body, rim, opening]);
}

function drinkingWaterGeometry(): THREE.BufferGeometry {
  const pedestal = box(0.3, 0.72, 0.3, 0, 0.36, 0);
  const basin = cylinder(0.25, 0.21, 0.11, 12, 0, 0.77, 0.02);
  const bubbler = cylinder(0.025, 0.025, 0.09, 8, 0, 0.86, -0.05);
  return merged([pedestal, basin, bubbler]);
}

function makeMaterial(color: number): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({ color });
  applyStylizedLighting(material);
  return material;
}

function triangleCount(geometry: THREE.BufferGeometry): number {
  return Math.floor(geometry.getAttribute("position").count / 3);
}

function setInstance(mesh: THREE.InstancedMesh, index: number, x: number, y: number, z: number, yaw: number): void {
  scratchEuler.set(0, yaw, 0);
  scratchQuat.setFromEuler(scratchEuler);
  scratchPos.set(x, y, z);
  scratchScale.set(1, 1, 1);
  scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
  mesh.setMatrixAt(index, scratchMatrix);
}

function createInstanced(
  name: string,
  geometry: THREE.BufferGeometry,
  material: THREE.MeshLambertMaterial,
  placements: Array<{ x: number; z: number; yaw: number; groundY: number }>,
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, placements.length));
  mesh.name = name;
  mesh.count = placements.length;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  placements.forEach((placement, index) => setInstance(mesh, index, placement.x, placement.groundY, placement.z, placement.yaw));
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  return mesh;
}

export function buildGroundObjects(world: WorldSnapshot, terrain?: TerrainSampler): GroundObjectSystem {
  const group = new THREE.Group();
  group.name = "ground-objects";
  const disposables: Array<{ dispose(): void }> = [];
  const counts: Record<string, number> = {};
  let instances = 0;
  let triangles = 0;
  let drawCalls = 0;

  const points = world.points.filter((point) => ["bench", "bicycle-rack", "bollard", "waste-bin", "drinking-water"].includes(point.kind));
  for (const point of points) counts[point.kind] = (counts[point.kind] ?? 0) + 1;

  const addFamily = (
    name: string,
    geometry: THREE.BufferGeometry,
    color: number,
    placements: Array<{ x: number; z: number; yaw: number; groundY: number }>,
  ): void => {
    if (placements.length === 0) {
      geometry.dispose();
      return;
    }
    const material = makeMaterial(color);
    disposables.push(geometry, material);
    const mesh = createInstanced(name, geometry, material, placements);
    group.add(mesh);
    instances += placements.length;
    triangles += triangleCount(geometry) * placements.length;
    drawCalls += 1;
  };

  const groundY = (x: number, z: number): number => terrain?.sampleHeight(x, z) ?? 0;
  const simplePlacements = (kind: WorldPoint["kind"]) => world.points
    .filter((point) => point.kind === kind)
    .map((point) => ({
      x: point.position[0],
      z: point.position[1],
      yaw: groundObjectYaw(point, world.lines),
      groundY: groundY(point.position[0], point.position[1]),
    }));

  addFamily("benches", benchGeometry(), BENCH_WOOD, simplePlacements("bench"));

  const rackPlacements: Array<{ x: number; z: number; yaw: number; groundY: number }> = [];
  for (const rack of world.points.filter((point) => point.kind === "bicycle-rack")) {
    const yaw = groundObjectYaw(rack, world.lines);
    const baseY = groundY(rack.position[0], rack.position[1]);
    for (const offset of bicycleRackHoopOffsets(rack)) {
      rackPlacements.push({
        x: rack.position[0] + Math.cos(yaw) * offset,
        z: rack.position[1] - Math.sin(yaw) * offset,
        yaw,
        groundY: baseY,
      });
    }
  }
  counts["bicycle-rack-hoops"] = rackPlacements.length;
  addFamily("bicycle-rack-hoops", hoopGeometry(), METAL_DARK, rackPlacements);

  addFamily("bollards", bollardGeometry(), METAL_GREEN, simplePlacements("bollard").map((placement) => ({ ...placement, yaw: 0 })));
  addFamily("waste-bins", wasteBinGeometry(), METAL_GREEN, simplePlacements("waste-bin"));
  addFamily("drinking-water-fixtures", drinkingWaterGeometry(), WATER_METAL, simplePlacements("drinking-water"));

  return {
    group,
    stats: { counts, instances, triangles, drawCalls },
    dispose(): void {
      for (const disposable of disposables) disposable.dispose();
      group.clear();
    },
  };
}
