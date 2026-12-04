import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { WorldSnapshot } from "../src/types/world";
import { createWorldRenderer } from "../src/game/world";
import { lawnAxis } from "../src/game/world/lawn";
import {
  buildCanopyGeometry,
  buildVegetation,
  canopyGeometryDetailForQuality,
} from "../src/game/world/vegetation";
import { CANOPY_CARD_COUNTS } from "../src/game/world/vegetation-leaf-geometry";
import { LEAF_CANOPY_UNIFORMS, leafCanopyQualitySettings } from "../src/game/world/vegetation-leaf-material";
import { createLeafClusterTexture, LEAF_CLUSTER_TEXTURE_SIZE } from "../src/game/world/vegetation-leaf-texture";
import { isUpperLawnClearZone } from "../src/game/world/tree-evidence";
import { MEASURED_CANOPY_PILOT_EVIDENCE } from "../src/game/world/measured-canopy-pilot";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";

const productionWorld = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;

function geometryTriangles(geometry: THREE.BufferGeometry): number {
  return Math.floor((geometry.index ? geometry.index.count : geometry.getAttribute("position").count) / 3);
}

function instancedMeshes(group: THREE.Group, prefix: string): THREE.InstancedMesh[] {
  const meshes: THREE.InstancedMesh[] = [];
  group.traverse((object) => {
    if (object instanceof THREE.InstancedMesh && object.name.startsWith(prefix)) meshes.push(object);
  });
  return meshes;
}

function treeTestWorld(count = 12): WorldSnapshot {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: -80, minZ: -80, maxX: 80, maxZ: 80 };
  for (let i = 0; i < count; i += 1) {
    world.points.push({
      id: `leaf-cost-tree-${i}`,
      position: [(i % 4) * 5 + 10, Math.floor(i / 4) * 5 + 10],
      kind: "tree",
    });
  }
  return world;
}

function visibleTreeCost(group: THREE.Group): { objects: number; triangles: number } {
  const cost = { objects: 0, triangles: 0 };
  group.traverse((object) => {
    if (!object.visible || !(object instanceof THREE.InstancedMesh) || !object.name.startsWith("tree-")) return;
    cost.objects += 1;
    cost.triangles += geometryTriangles(object.geometry) * Math.max(0, object.count);
  });
  return cost;
}

function trunkCapacityPositions(group: THREE.Group): Array<[number, number, number]> {
  const matrix = new THREE.Matrix4();
  const positions: Array<[number, number, number]> = [];
  for (const mesh of instancedMeshes(group, "tree-trunks-")) {
    for (let i = 0; i < mesh.instanceMatrix.count; i += 1) {
      mesh.getMatrixAt(i, matrix);
      positions.push([matrix.elements[12]!, matrix.elements[13]!, matrix.elements[14]!]);
    }
  }
  return positions;
}

describe("instanced leaf-card vegetation", () => {
  it("creates a procedural clustered alpha texture with real cutout coverage", () => {
    const texture = createLeafClusterTexture();
    expect(texture.image.width).toBe(LEAF_CLUSTER_TEXTURE_SIZE);
    expect(texture.image.height).toBe(LEAF_CLUSTER_TEXTURE_SIZE);
    const data = texture.image.data as Uint8Array;
    let opaque = 0;
    let transparent = 0;
    let red = 0;
    let green = 0;
    let blue = 0;
    let upperAlpha = 0;
    let lowerAlpha = 0;
    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3]!;
      const y = (Math.floor(i / 4 / LEAF_CLUSTER_TEXTURE_SIZE) + 0.5) / LEAF_CLUSTER_TEXTURE_SIZE;
      if (y > 0.62 && y < 0.92) upperAlpha += alpha;
      if (y > 0.08 && y < 0.38) lowerAlpha += alpha;
      if (alpha > 180) {
        opaque += 1;
        red += data[i]!;
        green += data[i + 1]!;
        blue += data[i + 2]!;
      } else if (alpha < 20) {
        transparent += 1;
      }
    }
    expect(upperAlpha).toBeGreaterThan(lowerAlpha * 1.4);
    expect(opaque).toBeGreaterThan(500);
    expect(opaque).toBeLessThan(1200);
    expect(transparent).toBeGreaterThan(opaque * 2);
    expect(green / opaque).toBeGreaterThan(red / opaque);
    expect(red / opaque).toBeGreaterThan(blue / opaque);
    texture.dispose();
  });

  it("uses ordered non-billboard leaf cards with volumetric crown normals and bounded detail tiers", () => {
    const high = buildCanopyGeometry("rounded", "high");
    const medium = buildCanopyGeometry("rounded", "medium");
    expect(geometryTriangles(high)).toBe(CANOPY_CARD_COUNTS.high * 2);
    expect(geometryTriangles(medium)).toBe(CANOPY_CARD_COUNTS.medium * 2);
    expect(geometryTriangles(medium)).toBeLessThan(geometryTriangles(high));
    for (const geometry of [high, medium]) {
      const positions = geometry.getAttribute("position") as THREE.BufferAttribute;
      expect((geometry.getAttribute("color") as THREE.BufferAttribute).count).toBe(positions.count);
      expect((geometry.getAttribute("uv") as THREE.BufferAttribute).count).toBe(positions.count);
      expect((geometry.getAttribute("aLeaf") as THREE.BufferAttribute).count).toBe(positions.count);
    }

    const positions = high.getAttribute("position") as THREE.BufferAttribute;
    const normals = high.getAttribute("normal") as THREE.BufferAttribute;
    const leafMeta = high.getAttribute("aLeaf") as THREE.BufferAttribute;
    const geometric = new THREE.Vector3();
    const crown = new THREE.Vector3();
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const dots: number[] = [];
    let previousRank = -1;
    for (let card = 0; card < CANOPY_CARD_COUNTS.high; card += 1) {
      const vertex = card * 6;
      a.set(positions.getX(vertex), positions.getY(vertex), positions.getZ(vertex));
      b.set(positions.getX(vertex + 1), positions.getY(vertex + 1), positions.getZ(vertex + 1));
      c.set(positions.getX(vertex + 2), positions.getY(vertex + 2), positions.getZ(vertex + 2));
      geometric.copy(b).sub(a).cross(c.clone().sub(a)).normalize();
      crown.set(normals.getX(vertex), normals.getY(vertex), normals.getZ(vertex));
      expect(crown.length()).toBeCloseTo(1, 4);
      dots.push(Math.abs(geometric.dot(crown)));
      const rank = leafMeta.getW(vertex);
      expect(rank).toBeGreaterThanOrEqual(previousRank);
      previousRank = rank;
      for (let corner = 1; corner < 6; corner += 1) expect(leafMeta.getW(vertex + corner)).toBe(rank);
    }
    expect(dots.reduce((sum, dot) => sum + dot, 0) / dots.length).toBeLessThan(0.94);
    expect(dots.filter((dot) => dot < 0.9).length).toBeGreaterThan(8);
    high.dispose();
    medium.dispose();
  });

  it("installs quality-gated wind, flutter, interleaved LOD, and close dissolve on the leaf material", () => {
    const world = treeTestWorld(1);
    const vegetation = buildVegetation(world);
    const mesh = instancedMeshes(vegetation.group, "tree-canopies-")[0]!;
    const material = mesh.material as THREE.MeshLambertMaterial;
    expect(material.map).toBeTruthy();
    expect(material.alphaTest).toBeCloseTo(0.34, 5);
    expect(material.side).toBe(THREE.DoubleSide);

    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: "#define LAMBERT\n#include <defaultnormal_vertex>\n#include <project_vertex>\n#include <begin_vertex>",
      fragmentShader: "#define LAMBERT\n#include <lights_lambert_pars_fragment>\n#include <color_fragment>\n#include <alphatest_fragment>\n#include <fog_fragment>",
    };
    (material.onBeforeCompile as unknown as (target: typeof shader, renderer: null) => void)(shader, null);
    expect(shader.uniforms.uvaVegetationTime).toBe(LEAF_CANOPY_UNIFORMS.time);
    expect(shader.uniforms.uvaWindStrength).toBe(LEAF_CANOPY_UNIFORMS.windStrength);
    expect(shader.vertexShader).toContain("uvaScallop");
    expect(shader.vertexShader).toContain("uvaGustWave");
    expect(shader.vertexShader).toContain("uvaFlutterWeight");
    expect(shader.fragmentShader).toContain("uvaLodDensity");
    expect(shader.fragmentShader).toContain("uvaCloseFade");
    expect(shader.fragmentShader).toContain("gl_FragCoord");
    expect(shader.fragmentShader).toContain("discard");

    vegetation.updateTime(12.5);
    expect(LEAF_CANOPY_UNIFORMS.time.value).toBe(12.5);
    const medium = leafCanopyQualitySettings("medium", 320);
    expect(medium.flutterStrength).toBeLessThan(1);
    expect(medium.thinEnd).toBeLessThan(320);
    expect(leafCanopyQualitySettings("low", 250).windStrength).toBe(0);
    vegetation.dispose();

    const renderer = createWorldRenderer(treeTestWorld(1), { shadows: false });
    renderer.update(4.25, "high", "summer");
    expect(LEAF_CANOPY_UNIFORMS.time.value).toBe(4.25);
    renderer.dispose();
  });

  it("keeps quality fallbacks cheap while bounding instanced object and triangle cost", () => {
    const vegetation = buildVegetation(treeTestWorld());
    vegetation.updateView(18, 18);
    const detailed = instancedMeshes(vegetation.group, "tree-canopies-");
    const far = instancedMeshes(vegetation.group, "tree-far-canopies-");
    expect(instancedMeshes(vegetation.group, "tree-")).toHaveLength(5);
    expect(detailed.some((mesh) => mesh.visible)).toBe(true);
    expect(far.every((mesh) => !mesh.visible)).toBe(true);
    expect(detailed.every((mesh) => geometryTriangles(mesh.geometry) === CANOPY_CARD_COUNTS.high * 2)).toBe(true);
    const high = visibleTreeCost(vegetation.group);

    vegetation.setQuality("medium");
    expect(canopyGeometryDetailForQuality("medium")).toBe("medium");
    expect(detailed.every((mesh) => geometryTriangles(mesh.geometry) === CANOPY_CARD_COUNTS.medium * 2)).toBe(true);
    expect(detailed.some((mesh) => mesh.visible)).toBe(true);
    expect(far.every((mesh) => !mesh.visible)).toBe(true);
    const medium = visibleTreeCost(vegetation.group);

    vegetation.setQuality("low");
    expect(detailed.every((mesh) => !mesh.visible)).toBe(true);
    expect(far.some((mesh) => mesh.visible)).toBe(true);
    const low = visibleTreeCost(vegetation.group);
    console.info(`vegetation-leaf-quality-cost ${JSON.stringify({ high, medium, low, treeMeshObjects: 5 })}`);

    expect(medium.triangles).toBeLessThan(high.triangles);
    expect(low.triangles).toBeLessThan(medium.triangles);
    expect(low.objects).toBeLessThan(high.objects);
    expect(instancedMeshes(vegetation.group, "tree-")).toHaveLength(5);
    vegetation.dispose();
  });

  it("does not mutate measured positions or clearance when leaf quality changes", () => {
    const axis = lawnAxis(productionWorld);
    expect(axis).toBeTruthy();
    const vegetation = buildVegetation(productionWorld);
    const before = trunkCapacityPositions(vegetation.group);
    expect(before.length).toBeGreaterThan(1000);
    expect(before.some(([x, , z]) => Math.abs(x - -6.6) < 0.02 && Math.abs(z - -63.24) < 0.02)).toBe(true);
    for (const [x, , z] of before) {
      expect(isUpperLawnClearZone(axis, x, z)).toBe(false);
    }

    vegetation.setQuality("medium");
    vegetation.setQuality("low");
    vegetation.setQuality("high");
    expect(trunkCapacityPositions(vegetation.group)).toEqual(before);
    vegetation.dispose();

    const pilot = buildVegetation(productionWorld, undefined, { measuredCanopyPilot: true });
    const pilotPositions = trunkCapacityPositions(pilot.group);
    for (const entry of MEASURED_CANOPY_PILOT_EVIDENCE) {
      expect(
        pilotPositions.some(([x, , z]) => Math.abs(x - entry.position[0]) < 0.0001 && Math.abs(z - entry.position[1]) < 0.0001),
      ).toBe(true);
      expect(isUpperLawnClearZone(axis, entry.position[0], entry.position[1])).toBe(false);
    }
    pilot.dispose();
  });
});
