import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createWorldRenderer } from "../src/game/world";
import type { WorldSnapshot } from "../src/types/world";

interface CostBucket {
  objects: number;
  triangles: number;
}

interface VisibleSceneCost extends CostBucket {
  vegetation: CostBucket;
  groundObjects: CostBucket;
  treeTrunks: CostBucket;
  detailedCanopies: CostBucket;
  farCanopies: CostBucket;
  woodland: CostBucket;
  other: CostBucket;
}

const VEGETATION_VISIBLE_TRIANGLE_BUDGET = 172000;
const VISIBLE_TRIANGLE_BUDGET = 1535000;
const LOADED_TRIANGLE_BUDGET = 1651000;
const VISIBLE_OBJECT_BUDGET = 1566;
const VEGETATION_OBJECT_BUDGET = 51;

function emptyBucket(): CostBucket {
  return { objects: 0, triangles: 0 };
}

function add(target: CostBucket, triangles: number): void {
  target.objects += 1;
  target.triangles += triangles;
}

function geometryTriangles(geometry: THREE.BufferGeometry): number {
  return Math.floor((geometry.index ? geometry.index.count : geometry.getAttribute("position").count) / 3);
}

function meshInstanceCount(object: THREE.Mesh): number {
  if (object instanceof THREE.InstancedMesh) return Math.max(0, object.count);
  if (object.geometry instanceof THREE.InstancedBufferGeometry) return Math.max(0, object.geometry.instanceCount);
  return 1;
}

function inNamedAncestor(object: THREE.Object3D, name: string): boolean {
  let current: THREE.Object3D | null = object;
  while (current) {
    if (current.name === name) return true;
    current = current.parent;
  }
  return false;
}

function collectVisibleCost(root: THREE.Object3D): VisibleSceneCost {
  const total = emptyBucket();
  const vegetation = emptyBucket();
  const groundObjects = emptyBucket();
  const treeTrunks = emptyBucket();
  const detailedCanopies = emptyBucket();
  const farCanopies = emptyBucket();
  const woodland = emptyBucket();
  const other = emptyBucket();

  function visit(object: THREE.Object3D, ancestorsVisible: boolean): void {
    const visible = ancestorsVisible && object.visible;
    if (visible && object instanceof THREE.Mesh) {
      const triangles = geometryTriangles(object.geometry) * meshInstanceCount(object);
      add(total, triangles);
      if (inNamedAncestor(object, "vegetation")) add(vegetation, triangles);
      else if (inNamedAncestor(object, "ground-objects")) add(groundObjects, triangles);
      else add(other, triangles);
      if (object.name.includes("ohill-woodland")) add(woodland, triangles);
      if (object.name.startsWith("tree-trunks-")) add(treeTrunks, triangles);
      else if (object.name.startsWith("tree-canopies-")) add(detailedCanopies, triangles);
      else if (object.name.startsWith("tree-far-canopies-") || object.name.startsWith("ohill-woodland-interior-canopies-")) add(farCanopies, triangles);
    }
    for (const child of object.children) visit(child, visible);
  }

  visit(root, true);
  return { ...total, vegetation, groundObjects, treeTrunks, detailedCanopies, farCanopies, woodland, other };
}

function collectLoadedCost(root: THREE.Object3D): CostBucket {
  const total = emptyBucket();
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    add(total, geometryTriangles(object.geometry) * meshInstanceCount(object));
  });
  return total;
}

describe("vegetation scene cost", () => {
  it("keeps the refined canopy within measured vegetation and measured-contact scene budgets", () => {
    const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
    const renderer = createWorldRenderer(world, { quality: "high", season: "summer", shadows: false });
    renderer.update(0, "high", "summer", { cameraX: 0, cameraZ: 0, resolutionScale: 1 });
    const report = {
      viewpoint: { x: 0, z: 0 },
      quality: "high",
      season: "summer",
      visible: collectVisibleCost(renderer.group),
      loaded: collectLoadedCost(renderer.group),
      rendererStatsTriangles: renderer.stats.triangles,
    };
    console.info(`vegetation-scene-cost ${JSON.stringify(report)}`);

    expect(report.visible.objects - report.visible.groundObjects.objects).toBeLessThanOrEqual(VISIBLE_OBJECT_BUDGET);
    expect(report.visible.groundObjects.objects).toBeLessThanOrEqual(5);
    expect(report.visible.groundObjects.triangles).toBeLessThanOrEqual(20_000);
    expect(report.visible.vegetation.objects).toBeLessThanOrEqual(VEGETATION_OBJECT_BUDGET);
    expect(report.visible.vegetation.triangles).toBeLessThanOrEqual(VEGETATION_VISIBLE_TRIANGLE_BUDGET);
    expect(report.visible.woodland.objects).toBeLessThanOrEqual(20);
    expect(report.visible.woodland.triangles).toBeLessThanOrEqual(30_000);
    expect(report.visible.triangles).toBeLessThanOrEqual(VISIBLE_TRIANGLE_BUDGET);
    expect(report.loaded.triangles).toBeLessThanOrEqual(LOADED_TRIANGLE_BUDGET);
    renderer.dispose();
  }, 30_000);
});
