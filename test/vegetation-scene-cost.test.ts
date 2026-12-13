import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createWorldRenderer } from "../src/game/world";
import type { WorldSnapshot } from "../src/types/world";

interface StructuralCostBucket {
  logicalMeshNodes: number;
  meshNodes: number;
  instancedMeshNodes: number;
  instances: number;
  logicalInstanceTriangles: number;
}

interface VisibleStructuralCost extends StructuralCostBucket {
  vegetation: StructuralCostBucket;
  groundObjects: StructuralCostBucket;
  treeTrunks: StructuralCostBucket;
  detailedCanopies: StructuralCostBucket;
  farCanopies: StructuralCostBucket;
  woodland: StructuralCostBucket;
  other: StructuralCostBucket;
}

const VEGETATION_LOGICAL_MESH_NODE_STRUCTURAL_BUDGET = 57;
// R1VEGSHELL1 deliberately raises the detailed canopy from 90 to 120
// triangles (+30 per visible detailed tree) inside its lane ceiling. The prior
// 172,000 structural ceiling is therefore reconciled by the exact census-scale
// increment rather than weakened: 1,126 visible detailed instances × 30.
const VEGETATION_LOGICAL_INSTANCE_TRIANGLE_STRUCTURAL_BUDGET = 205780;
const WOODLAND_LOGICAL_MESH_NODE_STRUCTURAL_BUDGET = 20;
const WOODLAND_LOGICAL_INSTANCE_TRIANGLE_STRUCTURAL_BUDGET = 30000;

function emptyBucket(): StructuralCostBucket {
  return {
    logicalMeshNodes: 0,
    meshNodes: 0,
    instancedMeshNodes: 0,
    instances: 0,
    logicalInstanceTriangles: 0,
  };
}

function add(target: StructuralCostBucket, object: THREE.Mesh): void {
  const instanced = object instanceof THREE.InstancedMesh || object.geometry instanceof THREE.InstancedBufferGeometry;
  const instances = meshInstanceCount(object);
  target.logicalMeshNodes += 1;
  if (instanced) target.instancedMeshNodes += 1;
  else target.meshNodes += 1;
  target.instances += instances;
  target.logicalInstanceTriangles += geometryTriangles(object.geometry) * instances;
}

function geometryTriangles(geometry: THREE.BufferGeometry): number {
  return Math.floor((geometry.index ? geometry.index.count : geometry.getAttribute("position").count) / 3);
}

function meshInstanceCount(object: THREE.Mesh): number {
  if (object instanceof THREE.InstancedMesh) return Math.max(0, object.count);
  if (object.geometry instanceof THREE.InstancedBufferGeometry) {
    return Number.isFinite(object.geometry.instanceCount) ? Math.max(0, object.geometry.instanceCount) : 1;
  }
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

function categoryFor(object: THREE.Object3D): string {
  if (inNamedAncestor(object, "vegetation")) {
    if (object.name.startsWith("tree-canopies-")) return "vegetationDetailedCanopies";
    if (object.name.startsWith("tree-far-canopies-")) return "vegetationFarCanopies";
    if (object.name.startsWith("tree-trunks-")) return "vegetationTreeTrunks";
    if (object.name.startsWith("tree-branch-scaffolds-") || object.name.startsWith("tree-winter-")) return "vegetationScaffolds";
    if (object.name.includes("ground-cover")) return "vegetationGroundCover";
    if (object.name.includes("ohill-woodland")) return "vegetationWoodland";
    return "vegetationOther";
  }
  if (inNamedAncestor(object, "ground-objects")) return "groundObjects";
  if (inNamedAncestor(object, "landmarks") || object.name.startsWith("landmark-")) return "landmarks";
  if (object.name.includes("inner-heightfield")) return "terrainInnerHeightfield";
  if (object.name.includes("outer-heightfield")) return "terrainOuterHeightfield";
  if (object.name.includes("water")) return "worldChunksWater";
  if (object.name.includes("window")) return "worldChunksWindow";
  if (object.name.includes("world-edge")) return "worldEdge";
  if (object.name.includes("sky")) return "sky";
  if (object.name.includes("chunk") || inNamedAncestor(object, "world-chunks")) return "worldChunksSolid";
  return "unclassified";
}

function collectVisibleCost(root: THREE.Object3D): {
  visible: VisibleStructuralCost;
  categories: Record<string, StructuralCostBucket>;
  vegetationFamilies: Record<string, StructuralCostBucket>;
} {
  const total = emptyBucket();
  const vegetation = emptyBucket();
  const groundObjects = emptyBucket();
  const treeTrunks = emptyBucket();
  const detailedCanopies = emptyBucket();
  const farCanopies = emptyBucket();
  const woodland = emptyBucket();
  const other = emptyBucket();
  const categories: Record<string, StructuralCostBucket> = {};
  const vegetationFamilies: Record<string, StructuralCostBucket> = {
    detailedCanopies: emptyBucket(),
    farCanopies: emptyBucket(),
    treeTrunks: emptyBucket(),
    scaffolds: emptyBucket(),
    groundCover: emptyBucket(),
    woodland: emptyBucket(),
    other: emptyBucket(),
  };

  function addCategory(store: Record<string, StructuralCostBucket>, key: string, object: THREE.Mesh): void {
    const bucket = store[key] ?? emptyBucket();
    store[key] = bucket;
    add(bucket, object);
  }

  function visit(object: THREE.Object3D, ancestorsVisible: boolean): void {
    const visible = ancestorsVisible && object.visible;
    if (visible && object instanceof THREE.Mesh) {
      add(total, object);
      const inVegetation = inNamedAncestor(object, "vegetation");
      const inGroundObjects = inNamedAncestor(object, "ground-objects");
      if (inVegetation) add(vegetation, object);
      else if (inGroundObjects) add(groundObjects, object);
      else add(other, object);

      if (object.name.includes("ohill-woodland")) {
        add(woodland, object);
        add(vegetationFamilies.woodland!, object);
      }
      if (object.name.startsWith("tree-trunks-")) {
        add(treeTrunks, object);
        add(vegetationFamilies.treeTrunks!, object);
      } else if (object.name.startsWith("tree-canopies-")) {
        add(detailedCanopies, object);
        add(vegetationFamilies.detailedCanopies!, object);
      } else if (object.name.startsWith("tree-far-canopies-") || object.name.startsWith("ohill-woodland-interior-canopies-")) {
        add(farCanopies, object);
        add(vegetationFamilies.farCanopies!, object);
      } else if (object.name.startsWith("tree-branch-scaffolds-") || object.name.startsWith("tree-winter-")) {
        add(vegetationFamilies.scaffolds!, object);
      } else if (inVegetation && object.name.includes("ground-cover")) {
        add(vegetationFamilies.groundCover!, object);
      } else if (inVegetation && !object.name.includes("ohill-woodland")) {
        add(vegetationFamilies.other!, object);
      }
      addCategory(categories, categoryFor(object), object);
    }
    for (const child of object.children) visit(child, visible);
  }

  visit(root, true);
  return {
    visible: { ...total, vegetation, groundObjects, treeTrunks, detailedCanopies, farCanopies, woodland, other },
    categories,
    vegetationFamilies,
  };
}

function collectLoadedCost(root: THREE.Object3D): StructuralCostBucket {
  const total = emptyBucket();
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    add(total, object);
  });
  return total;
}

describe("vegetation scene cost", () => {
  it("keeps vegetation logical structural complexity within scoped budgets", () => {
    const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
    const renderer = createWorldRenderer(world, { quality: "high", season: "summer", shadows: false });
    renderer.update(0, "high", "summer", { cameraX: 0, cameraZ: 0, resolutionScale: 1 });
    const visibleCost = collectVisibleCost(renderer.group);
    const loaded = collectLoadedCost(renderer.group);
    const report = {
      schemaVersion: 2,
      metricUnits: {
        logicalMeshNodes: "count",
        meshNodes: "count",
        instancedMeshNodes: "count",
        instances: "count",
        logicalInstanceTriangles: "triangle-equivalents",
      },
      viewpoint: { x: 0, z: 0 },
      quality: "high",
      season: "summer",
      shadows: false,
      visible: visibleCost.visible,
      loaded,
      rendererStatsTriangles: renderer.stats.triangles,
      diagnostics: {
        visibleLogicalMeshNodesExcludingGroundObjects:
          visibleCost.visible.logicalMeshNodes - visibleCost.visible.groundObjects.logicalMeshNodes,
        visibleLogicalInstanceTriangles: visibleCost.visible.logicalInstanceTriangles,
        loadedLogicalInstanceTriangles: loaded.logicalInstanceTriangles,
        vegetationShareOfVisibleLogicalMeshNodes:
          visibleCost.visible.logicalMeshNodes === 0 ? 0 : visibleCost.visible.vegetation.logicalMeshNodes / visibleCost.visible.logicalMeshNodes,
        vegetationShareOfVisibleLogicalInstanceTriangles:
          visibleCost.visible.logicalInstanceTriangles === 0
            ? 0
            : visibleCost.visible.vegetation.logicalInstanceTriangles / visibleCost.visible.logicalInstanceTriangles,
        categories: visibleCost.categories,
        vegetationFamilies: visibleCost.vegetationFamilies,
      },
    };
    console.info(`vegetation-scene-cost ${JSON.stringify(report)}`);

    expect(report.visible.vegetation.logicalMeshNodes).toBeLessThanOrEqual(VEGETATION_LOGICAL_MESH_NODE_STRUCTURAL_BUDGET);
    expect(report.visible.vegetation.logicalInstanceTriangles).toBeLessThanOrEqual(VEGETATION_LOGICAL_INSTANCE_TRIANGLE_STRUCTURAL_BUDGET);
    expect(report.visible.woodland.logicalMeshNodes).toBeLessThanOrEqual(WOODLAND_LOGICAL_MESH_NODE_STRUCTURAL_BUDGET);
    expect(report.visible.woodland.logicalInstanceTriangles).toBeLessThanOrEqual(WOODLAND_LOGICAL_INSTANCE_TRIANGLE_STRUCTURAL_BUDGET);
    renderer.dispose();
  }, 30_000);

  it("keeps winter wood distance-tiered rather than paying full detail on the production tree census", () => {
    const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
    const renderer = createWorldRenderer(world, { quality: "high", season: "winter", shadows: false });
    renderer.update(0, "high", "winter", { cameraX: -66.71, cameraZ: 88.93, resolutionScale: 1 });
    const winterCost = collectVisibleCost(renderer.group);
    const scaffolds = winterCost.vegetationFamilies.scaffolds!;
    let nearInstances = 0;
    let midInstances = 0;
    let farInstances = 0;
    let winterMeshNodes = 0;
    renderer.group.traverse((object) => {
      if (!(object instanceof THREE.InstancedMesh) || !object.visible) return;
      if (object.name.startsWith("tree-winter-near-structural-")) {
        nearInstances += object.count;
        winterMeshNodes += 1;
      } else if (object.name.startsWith("tree-winter-near-twig-")) {
        winterMeshNodes += 1;
      } else if (object.name.startsWith("tree-winter-mid-structural-")) {
        midInstances += object.count;
        winterMeshNodes += 1;
      } else if (object.name.startsWith("tree-branch-scaffolds-")) {
        farInstances += object.count;
      }
    });
    const report = {
      nearInstances,
      midInstances,
      farInstances,
      winterMeshNodes,
      visibleLogicalMeshNodes: winterCost.visible.vegetation.logicalMeshNodes,
      scaffoldLogicalInstanceTriangles: scaffolds.logicalInstanceTriangles,
      scaffoldInstances: scaffolds.instances,
    };
    console.info(`vegetation-winter-lod-scene-cost ${JSON.stringify(report)}`);
    expect(nearInstances).toBeGreaterThan(0);
    expect(nearInstances).toBeLessThanOrEqual(24);
    expect(midInstances).toBeGreaterThan(0);
    expect(midInstances).toBeLessThanOrEqual(150);
    expect(farInstances).toBeGreaterThan(500);
    // The logical census includes frustum-visible parent cells, not only the
    // individually centered trees. Correct cold-boot ownership raised the exact
    // close-tree census to 62,840. R1WINTERSCAFFOLD1 then deliberately replaces
    // each mid crown's 192 triangles with exactly 288 under its audit ceiling;
    // at the deterministic 122-instance census below, that is exactly +11,712
    // logical triangle-equivalents, so pin the resulting census exactly rather
    // than weakening the budget.
    expect(scaffolds.logicalInstanceTriangles).toBe(74552);
    renderer.dispose();
  }, 30_000);

});
