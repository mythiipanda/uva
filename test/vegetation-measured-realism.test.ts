import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { WorldSnapshot } from "../src/types/world";
import { lawnAxis } from "../src/game/world/lawn";
import {
  buildCanopyGeometry,
  buildVegetation,
  CANOPY_ARCHETYPE_IDS,
  planTreeRender,
} from "../src/game/world/vegetation";
import { isUpperLawnClearZone, treePlacement } from "../src/game/world/tree-evidence";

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
    expect(triangleCount(detailed[0]!)).toBeLessThanOrEqual(60);
    expect(triangleCount(far[0]!)).toBeLessThanOrEqual(20);
    expect(triangleCount(trunks[0]!)).toBeLessThanOrEqual(34);

    const highCount = detailed.reduce((sum, mesh) => sum + mesh.count, 0);
    vegetation.setQuality("low");
    const lowCount = detailed.reduce((sum, mesh) => sum + mesh.count, 0);
    expect(lowCount).toBeLessThan(highCount);
    expect(lowCount / highCount).toBeLessThan(0.75);
    vegetation.dispose();
  });

  it("uses visibly distinct broad and upright crown silhouettes without extra triangles", () => {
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
    for (const measurement of measurements.values()) expect(measurement.triangles).toBeLessThanOrEqual(60);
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
