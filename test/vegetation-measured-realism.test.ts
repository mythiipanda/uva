import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { WorldSnapshot } from "../src/types/world";
import { lawnAxis } from "../src/game/world/lawn";
import {
  buildCanopyGeometry,
  buildVegetation,
  CANOPY_ARCHETYPE_IDS,
  CANOPY_ARCHETYPES,
  canopyArchetypeForTree,
  planTreeRender,
  type CanopyArchetype,
} from "../src/game/world/vegetation";
import { isUpperLawnClearZone, treePlacement } from "../src/game/world/tree-evidence";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";

const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;

function instancedMeshes(group: THREE.Group, prefix: string): THREE.InstancedMesh[] {
  const meshes: THREE.InstancedMesh[] = [];
  group.traverse((object) => {
    if (object instanceof THREE.InstancedMesh && object.name.startsWith(prefix)) meshes.push(object);
  });
  return meshes;
}

function triangleCount(mesh: THREE.InstancedMesh): number {
  const geometry = mesh.geometry;
  return (geometry.index ? geometry.index.count : geometry.getAttribute("position").count) / 3;
}

function horizontalReferenceRadius(geometry: THREE.BufferGeometry): number {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  return Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z);
}

function verticalExtent(geometry: THREE.BufferGeometry): { min: number; max: number } {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  return { min: box.min.y, max: box.max.y };
}

function treeForArchetype(archetype: CanopyArchetype): WorldSnapshot["points"][number] {
  for (let i = 0; i < 2000; i += 1) {
    const tree: WorldSnapshot["points"][number] = {
      id: `far-lod-${archetype}-${i}`,
      position: [(i % 23) * 17 - 180, Math.floor(i / 23) * 19 - 180],
      kind: "tree",
    };
    if (canopyArchetypeForTree(tree) === archetype) return tree;
  }
  throw new Error(`No deterministic ${archetype} test tree found`);
}

describe("measured vegetation realism", () => {
  it("uses high-confidence measured size and close placement in deterministic render plans", () => {
    const source = world.points.find((point) => point.id === "n3465657210");
    expect(source).toBeTruthy();
    const placement = treePlacement(source!);
    const plan = planTreeRender(source!, 0, placement);
    expect(plan.measured?.confidence).toBe(100);
    expect(plan.positionCorrected).toBe(true);
    expect(plan.x).toBeCloseTo(-6.6, 2);
    expect(plan.z).toBeCloseTo(-63.24, 2);
    expect(plan.targetHeightMeters).toBeCloseTo(22.61, 2);
    expect(plan.targetCrownRadiusMeters).toBeCloseTo(7.07, 2);
    expect(plan.archetype).toBe("spreading");

    const repeat = planTreeRender(source!, 0, treePlacement(source!));
    expect(repeat.canopyXScale).toBeCloseTo(plan.canopyXScale, 8);
    expect(repeat.canopyYScale).toBeCloseTo(plan.canopyYScale, 8);
    expect(repeat.canopyZScale).toBeCloseTo(plan.canopyZScale, 8);
  });

  it("keeps unmatched OSM trees procedural and produces a broad scale distribution", () => {
    const trees = world.points.filter((point) => point.kind === "tree");
    const plans = trees.map((tree) => planTreeRender(tree, 0, treePlacement(tree)));
    expect(plans.filter((plan) => plan.measured)).toHaveLength(126);
    const unmatched = plans.find((plan) => !plan.measured);
    expect(unmatched).toBeTruthy();
    expect(unmatched!.targetHeightMeters).toBeLessThan(22);
    expect(unmatched!.targetCrownRadiusMeters).toBeLessThan(7);

    const heights = plans.map((plan) => plan.targetHeightMeters).sort((a, b) => a - b);
    const crowns = plans.map((plan) => plan.targetCrownRadiusMeters).sort((a, b) => a - b);
    const quantile = (values: number[], q: number) => values[Math.floor((values.length - 1) * q)]!;
    expect(quantile(heights, 0.75) - quantile(heights, 0.25)).toBeGreaterThan(3.2);
    expect(quantile(crowns, 0.9) / quantile(crowns, 0.1)).toBeGreaterThan(1.55);
    for (const archetype of CANOPY_ARCHETYPE_IDS) {
      expect(plans.some((plan) => plan.archetype === archetype)).toBe(true);
    }
  });

  it("keeps the evidence-supported upper Lawn and Rotunda front clear at runtime", () => {
    const axis = lawnAxis(world);
    expect(axis).toBeTruthy();
    const vegetation = buildVegetation(world);
    const matrix = new THREE.Matrix4();
    let checked = 0;
    for (const mesh of instancedMeshes(vegetation.group, "tree-trunks-")) {
      for (let i = 0; i < mesh.count; i += 1) {
        mesh.getMatrixAt(i, matrix);
        expect(isUpperLawnClearZone(axis, matrix.elements[12]!, matrix.elements[14]!)).toBe(false);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(1700);
    vegetation.dispose();
  });

  it("keeps the larger silhouette system inside the established mesh and triangle budget", () => {
    const vegetation = buildVegetation(world);
    const trunks = instancedMeshes(vegetation.group, "tree-trunks-");
    const detailed = instancedMeshes(vegetation.group, "tree-canopies-");
    const far = instancedMeshes(vegetation.group, "tree-far-canopies-");
    const allInstanced: THREE.InstancedMesh[] = [];
    vegetation.group.traverse((object) => {
      if (object instanceof THREE.InstancedMesh) allInstanced.push(object);
    });

    expect(allInstanced.length).toBeLessThanOrEqual(180);
    expect(trunks.length).toBe(far.length);
    expect(detailed.length).toBe(far.length * 3);
    expect(detailed.reduce((sum, mesh) => sum + mesh.count, 0)).toBe(trunks.reduce((sum, mesh) => sum + mesh.count, 0));
    expect(triangleCount(detailed[0]!)).toBe(80);
    expect(triangleCount(far[0]!)).toBe(8);
    expect(triangleCount(trunks[0]!)).toBe(34);

    const highCount = detailed.reduce((sum, mesh) => sum + mesh.count, 0);
    vegetation.setQuality("low");
    const lowCount = detailed.reduce((sum, mesh) => sum + mesh.count, 0);
    expect(lowCount).toBeLessThan(highCount);
    expect(lowCount / highCount).toBeLessThan(0.75);
    vegetation.dispose();
  });

  it("uses visibly distinct broad and upright crown silhouettes within the detailed-canopy budget", () => {
    const measurements = new Map<string, { ratio: number; triangles: number }>();
    for (const archetype of CANOPY_ARCHETYPE_IDS) {
      const geometry = buildCanopyGeometry(archetype);
      geometry.computeBoundingBox();
      const box = geometry.boundingBox!;
      const width = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
      const height = box.max.y - box.min.y;
      measurements.set(archetype, {
        ratio: width / height,
        triangles: (geometry.index ? geometry.index.count : geometry.getAttribute("position").count) / 3,
      });
      geometry.dispose();
    }
    expect(measurements.get("spreading")!.ratio).toBeGreaterThan(measurements.get("upright")!.ratio * 1.8);
    expect(measurements.get("rounded")!.ratio).toBeGreaterThan(measurements.get("upright")!.ratio * 1.25);
    for (const measurement of measurements.values()) expect(measurement.triangles).toBe(80);
  });

  it("preserves crown dimensions across the detailed-to-far LOD handoff", () => {
    const matrix = new THREE.Matrix4();
    const detailedPosition = new THREE.Vector3();
    const farPosition = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const detailedScale = new THREE.Vector3();
    const farScale = new THREE.Vector3();

    for (const archetype of CANOPY_ARCHETYPE_IDS) {
      const testWorld = emptyWorldSnapshot();
      testWorld.bounds = { minX: -250, minZ: -250, maxX: 250, maxZ: 250 };
      testWorld.points.push(treeForArchetype(archetype));
      const vegetation = buildVegetation(testWorld);
      const detailed = instancedMeshes(vegetation.group, "tree-canopies-").find((mesh) => mesh.count === 1);
      const far = instancedMeshes(vegetation.group, "tree-far-canopies-")[0];
      expect(detailed).toBeTruthy();
      expect(far).toBeTruthy();

      detailed!.getMatrixAt(0, matrix);
      matrix.decompose(detailedPosition, quaternion, detailedScale);
      far!.getMatrixAt(0, matrix);
      matrix.decompose(farPosition, quaternion, farScale);

      const detailedRadius = horizontalReferenceRadius(detailed!.geometry);
      const farRadius = horizontalReferenceRadius(far!.geometry);
      expect(farScale.x * farRadius).toBeCloseTo(detailedScale.x * detailedRadius, 5);
      expect(farScale.z * farRadius).toBeCloseTo(detailedScale.z * detailedRadius, 5);
      const detailedVertical = verticalExtent(detailed!.geometry);
      const farVertical = verticalExtent(far!.geometry);
      expect(farPosition.y + farScale.y * farVertical.min).toBeCloseTo(detailedPosition.y + detailedScale.y * detailedVertical.min, 5);
      expect(farPosition.y + farScale.y * farVertical.max).toBeCloseTo(detailedPosition.y + detailedScale.y * detailedVertical.max, 5);
      vegetation.dispose();
    }
  });

  it("keeps canonical crowns dimensioned against measured evidence references", () => {
    for (const archetype of CANOPY_ARCHETYPE_IDS) {
      const geometry = buildCanopyGeometry(archetype);
      geometry.computeBoundingBox();
      const box = geometry.boundingBox!;
      const spec = CANOPY_ARCHETYPES[archetype];
      const horizontalRadius = Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z);
      expect(horizontalRadius).toBeCloseTo(spec.referenceCrownRadiusMeters, 2);
      expect(box.max.y).toBeCloseTo(spec.referenceHeightMeters, 1);
      expect(box.min.y).toBeGreaterThan(spec.referenceHeightMeters * 0.48);
      geometry.dispose();
    }
  });

  it("varies crown rotation and horizontal proportions instead of repeating one silhouette", () => {
    const trees = world.points.filter((point) => point.kind === "tree").slice(0, 240);
    const plans = trees.map((tree) => planTreeRender(tree, 0, treePlacement(tree)));
    const ratios = plans.map((plan) => plan.canopyXScale / plan.canopyZScale);
    const yawOffsets = plans.map((plan) => plan.canopyYawOffset);
    expect(new Set(ratios.map((ratio) => ratio.toFixed(3))).size).toBeGreaterThan(100);
    expect(Math.max(...ratios) / Math.min(...ratios)).toBeGreaterThan(1.25);
    expect(new Set(yawOffsets.map((yaw) => yaw.toFixed(3))).size).toBeGreaterThan(100);
    expect(Math.max(...yawOffsets.map(Math.abs))).toBeLessThanOrEqual(0.231);
  });

  it("installs deterministic per-instance crown deformation on the shared canopy material", () => {
    const vegetation = buildVegetation(world);
    const mesh = instancedMeshes(vegetation.group, "tree-canopies-")[0]!;
    const material = mesh.material as THREE.MeshLambertMaterial;
    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: "#define LAMBERT\n#include <defaultnormal_vertex>\n#include <project_vertex>\n#include <begin_vertex>",
      fragmentShader: "#define LAMBERT\n#include <lights_lambert_pars_fragment>\n#include <color_fragment>\n#include <fog_fragment>",
    };
    (material.onBeforeCompile as unknown as (target: typeof shader, renderer: null) => void)(shader, null);
    expect(shader.vertexShader).toContain("uvaCanopyHash12");
    expect(shader.vertexShader).toContain("instanceMatrix[3].xz");
    expect(shader.vertexShader).toContain("uvaScallop");
    expect(material.customProgramCacheKey()).toContain("canopy-instanced");
    vegetation.dispose();
  });

  it("lifts summer grass out of black-shard values while retaining quality scaling", () => {
    const vegetation = buildVegetation(world);
    vegetation.setSeason("summer");
    const grass = instancedMeshes(vegetation.group, "grass-tufts")[0];
    expect(grass).toBeTruthy();
    const colors = grass!.instanceColor;
    expect(colors).toBeTruthy();
    let green = 0;
    for (let i = 0; i < grass!.count; i += 1) green += colors!.getY(i);
    green /= grass!.count;
    expect(green).toBeGreaterThan(0.2);
    expect((grass!.material as THREE.MeshLambertMaterial).emissiveIntensity).toBeGreaterThan(0.1);
    expect(grass!.geometry.getAttribute("position").count / 3).toBe(12);

    const high = grass!.count;
    vegetation.setQuality("low");
    expect(grass!.count).toBeLessThan(high);
    expect(grass!.count).toBeGreaterThan(0);
    vegetation.dispose();
  });
});
