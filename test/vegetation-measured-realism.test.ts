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
import { TURF_CLUMP_TRIANGLE_COUNT } from "../src/game/world/groundCover";
import { isUpperLawnClearZone, treePlacement, treeTrunkWidthScale } from "../src/game/world/tree-evidence";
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
    const referenceCrownScale = plan.targetCrownRadiusMeters / CANOPY_ARCHETYPES[plan.archetype].referenceCrownRadiusMeters;
    expect((plan.canopyXScale + plan.canopyZScale) / 2).toBeCloseTo(referenceCrownScale, 8);

    const repeat = planTreeRender(source!, 0, treePlacement(source!));
    expect(repeat.canopyXScale).toBeCloseTo(plan.canopyXScale, 8);
    expect(repeat.canopyYScale).toBeCloseTo(plan.canopyYScale, 8);
    expect(repeat.canopyZScale).toBeCloseTo(plan.canopyZScale, 8);
  });

  it("honors the full validated measured height range instead of clipping tall canopy maxima", () => {
    const source = world.points.find((point) => point.id === "n3465800273");
    expect(source).toBeTruthy();
    const plan = planTreeRender(source!, 0, treePlacement(source!));
    expect(plan.measured?.heightMeters).toBeCloseTo(30.24, 2);
    expect(plan.targetHeightMeters).toBeCloseTo(30.24, 2);
    expect(plan.archetype).toBe("upright");
    expect(plan.canopyYScale).toBeCloseTo(30.24 / CANOPY_ARCHETYPES.upright.referenceHeightMeters, 8);
    expect(plan.canopyYScale).toBeGreaterThan(3.9);
    expect(plan.trunkWidthScale).toBeCloseTo(treeTrunkWidthScale(plan.targetCrownRadiusMeters, plan.targetHeightMeters), 8);
    expect(plan.trunkWidthScale).toBeGreaterThan(treeTrunkWidthScale(plan.targetCrownRadiusMeters, 24));
    // The measured 30m crown height must not stretch a smooth unbranched bole
    // proportionally into a telephone pole. Broadleaf scaffold limbs take over
    // after a walking-scale trunk segment while crown scaling remains exact.
    expect(2.3 * plan.trunkHeightScale).toBeLessThan(5.1);
    expect(2.3 * plan.trunkHeightScale).toBeGreaterThan(3.8);

    const geometry = buildCanopyGeometry(plan.archetype);
    geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    expect(box.max.y * plan.canopyYScale).toBeCloseTo(plan.targetHeightMeters, 5);
    expect(box.min.y * plan.canopyYScale).toBeLessThan(plan.targetHeightMeters * 0.45);
    geometry.dispose();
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
    for (const prefix of ["tree-trunks-", "tree-canopies-", "tree-far-canopies-"]) {
      for (const mesh of instancedMeshes(vegetation.group, prefix)) {
        for (let i = 0; i < mesh.count; i += 1) {
          mesh.getMatrixAt(i, matrix);
          expect(isUpperLawnClearZone(axis, matrix.elements[12]!, matrix.elements[14]!)).toBe(false);
          checked += 1;
        }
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

    // R1WINTERLOD1 adds exactly 3 shared winter LOD instanced meshes to each of the 30 production tree cells; these are seasonal tier carriers, not simultaneous extra winter draw calls.
    expect(allInstanced.length).toBeLessThanOrEqual(276);
    expect(trunks.length).toBe(far.length);
    expect(detailed.length).toBe(far.length * 3);
    expect(detailed.reduce((sum, mesh) => sum + mesh.count, 0)).toBe(trunks.reduce((sum, mesh) => sum + mesh.count, 0));
    // The shell+edge canopy deliberately uses 120 high-detail triangles, inside the R1VEGSHELL1 +70/tree ceiling.
    expect(triangleCount(detailed[0]!)).toBe(120);
    expect(triangleCount(far[0]!)).toBe(12);
    expect(triangleCount(trunks[0]!)).toBe(16);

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
    for (const measurement of measurements.values()) expect(measurement.triangles).toBe(120);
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

  it("expands tree-cell frustum bounds for full-height measured crowns", () => {
    const testWorld = emptyWorldSnapshot();
    testWorld.bounds = { minX: -100, minZ: -100, maxX: 100, maxZ: 100 };
    testWorld.points.push({ id: "n3465800273", position: [0, 0], kind: "tree" });
    const vegetation = buildVegetation(testWorld);
    const trunks = instancedMeshes(vegetation.group, "tree-trunks-")[0];
    expect(trunks).toBeTruthy();
    expect(trunks!.boundingSphere).toBeTruthy();
    expect(trunks!.boundingSphere!.center.y + trunks!.boundingSphere!.radius).toBeGreaterThanOrEqual(30.24);
    vegetation.dispose();
  });

  it("keeps canonical crowns dimensioned against measured evidence references", () => {
    const expectedBaseRatios: Record<CanopyArchetype, number> = { spreading: 0.34, rounded: 0.42, upright: 0.44 };
    const baseRatios = new Map<CanopyArchetype, number>();
    for (const archetype of CANOPY_ARCHETYPE_IDS) {
      const geometry = buildCanopyGeometry(archetype);
      geometry.computeBoundingBox();
      const box = geometry.boundingBox!;
      const spec = CANOPY_ARCHETYPES[archetype];
      const horizontalRadius = Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z);
      const baseRatio = box.min.y / box.max.y;
      baseRatios.set(archetype, baseRatio);
      expect(horizontalRadius).toBeCloseTo(spec.referenceCrownRadiusMeters, 2);
      expect(box.max.y).toBeCloseTo(spec.referenceHeightMeters, 5);
      expect(baseRatio).toBeCloseTo(expectedBaseRatios[archetype], 5);
      expect(baseRatio).toBeLessThan(0.45);
      expect((box.max.y - box.min.y) / box.max.y).toBeGreaterThan(0.55);
      geometry.dispose();
    }
    expect(baseRatios.get("spreading")!).toBeLessThan(baseRatios.get("rounded")!);
    expect(baseRatios.get("rounded")!).toBeLessThan(baseRatios.get("upright")!);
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
    expect(triangleCount(grass!)).toBe(TURF_CLUMP_TRIANGLE_COUNT);

    const high = grass!.count;
    vegetation.setQuality("low");
    expect(grass!.count).toBeLessThan(high);
    expect(grass!.count).toBeGreaterThan(0);
    vegetation.dispose();
  });
});
