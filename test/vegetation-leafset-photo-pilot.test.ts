import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { WorldSnapshot } from "../src/types/world";
import { buildVegetation, LEAFSET027_PHOTO_PILOT_TREE_IDS, planTreeRender } from "../src/game/world/vegetation";
import { LEAF_CANOPY_UNIFORMS, setLeafCanopyPhotoPilotTargets } from "../src/game/world/vegetation-leaf-material";
import {
  LEAFSET027_ATLAS_SIZE,
  LEAFSET027_GPU_BYTES_WITH_MIPS,
  leafset027ClusterAtlasTexture,
  leafset027TextureActiveUniform,
} from "../src/game/world/vegetation-leaf-photo-texture";
import { treePlacement } from "../src/game/world/tree-evidence";

const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
const manifest = JSON.parse(readFileSync("public/assets/textures/vegetation/leafset027-cluster/leafset027-cluster-manifest.json", "utf8")) as {
  source: { zipBytes: number; zipSha256: string; license: string };
  output: { width: number; height: number; networkBytes: number; sha256: string; gpuBytesIncludingMipmaps: number };
  tiles: Array<{
    placedLeaves: number;
    medianPlacedLeafWidthTileWidths: number;
    maxPlacedLeafWidthTileWidths: number;
    alphaAtLeast87Coverage: number;
    alphaGreaterThan180Coverage: number;
    outerSixteenthTransparency: number;
    binaryishAlphaCoverage: number;
    transparentPaddingMeanRgb: number[];
    placements: unknown[];
  }>;
};

describe("LeafSet027 coherent photographic vegetation pilot", () => {
  it("commits a deterministic bounded four-tile atlas manifest with required cluster metrics", () => {
    expect(manifest.source.license).toContain("CC0");
    expect(manifest.source.zipBytes).toBe(4_685_585);
    expect(manifest.source.zipSha256).toBe("d11ec35227d921e422b69279a12b94dfbe65d2f168511d472fc97e530d961f0e");
    expect(manifest.output.width).toBe(LEAFSET027_ATLAS_SIZE);
    expect(manifest.output.height).toBe(LEAFSET027_ATLAS_SIZE);
    expect(manifest.output.gpuBytesIncludingMipmaps).toBe(LEAFSET027_GPU_BYTES_WITH_MIPS);
    expect(manifest.output.gpuBytesIncludingMipmaps).toBe(1_398_101);
    expect(manifest.output.networkBytes).toBe(statSync("public/assets/textures/vegetation/leafset027-cluster/leafset027-cluster-atlas.webp").size);
    expect(manifest.output.networkBytes).toBeLessThanOrEqual(384 * 1024);
    expect(manifest.output.sha256).toBe("811c5953888b5306592f55cbf7d7022073d054d0e61c86f89edc75f86471ffa7");
    const atlasBytes = readFileSync("public/assets/textures/vegetation/leafset027-cluster/leafset027-cluster-atlas.webp");
    expect(createHash("sha256").update(atlasBytes).digest("hex")).toBe(manifest.output.sha256);
    expect(manifest.tiles).toHaveLength(4);
    for (const tile of manifest.tiles) {
      expect(tile.placements).toHaveLength(tile.placedLeaves);
      expect(tile.placedLeaves).toBeGreaterThanOrEqual(16);
      expect(tile.medianPlacedLeafWidthTileWidths).toBeGreaterThanOrEqual(0.1);
      expect(tile.medianPlacedLeafWidthTileWidths).toBeLessThanOrEqual(0.24);
      expect(tile.maxPlacedLeafWidthTileWidths).toBeLessThanOrEqual(0.3);
      expect(tile.alphaAtLeast87Coverage).toBeGreaterThanOrEqual(0.3);
      expect(tile.alphaAtLeast87Coverage).toBeLessThanOrEqual(0.62);
      expect(tile.alphaGreaterThan180Coverage).toBeGreaterThanOrEqual(0.24);
      expect(tile.alphaGreaterThan180Coverage).toBeLessThanOrEqual(0.56);
      expect(tile.outerSixteenthTransparency).toBeGreaterThanOrEqual(0.85);
      expect(tile.binaryishAlphaCoverage).toBeGreaterThanOrEqual(0.82);
      expect(Math.min(...tile.transparentPaddingMeanRgb)).toBeGreaterThanOrEqual(80);
    }
  });

  it("resolves exactly the three red-maple-evidenced pilot tree centers through live render plans", () => {
    expect(LEAFSET027_PHOTO_PILOT_TREE_IDS).toEqual(["n3465657217", "n3465657194", "n3465656975"]);
    // Exact live-plan vectors for the fixed world data. The two newer lawn
    // trees are in density-1 OSM neighborhoods, so density 1 is the live input
    // here rather than a convenient zero-density approximation. Crown radius
    // remains diagnostic traceability only; the shader ownership test below
    // still requires tight center equality rather than radius capture.
    const expected = [
      { id: "n3465657217", x: -34.9, z: 39.2, crownRadiusMeters: 7.27 },
      { id: "n3465657194", x: -65.2, z: 101.2, crownRadiusMeters: 4.2866955928388055 },
      { id: "n3465656975", x: -47.300000000000004, z: 157.5, crownRadiusMeters: 3.409407736139838 },
    ];
    for (const expectation of expected) {
      const tree = world.points.find((point) => point.id === expectation.id && point.kind === "tree");
      expect(tree).toBeTruthy();
      const plan = planTreeRender(tree!, 1, treePlacement(tree!));
      expect(plan.x).toBeCloseTo(expectation.x, 8);
      expect(plan.z).toBeCloseTo(expectation.z, 8);
      expect(plan.targetCrownRadiusMeters).toBeCloseTo(expectation.crownRadiusMeters, 8);
    }
    const vegetation = buildVegetation(world);
    const targets = LEAF_CANOPY_UNIFORMS.photoPilotTargets.value;
    expect(targets).toHaveLength(3);
    for (let index = 0; index < expected.length; index += 1) {
      expect(targets[index]!.x).toBeCloseTo(expected[index]!.x, 8);
      expect(targets[index]!.y).toBeCloseTo(expected[index]!.z, 8);
      expect(targets[index]!.z).toBeCloseTo(expected[index]!.crownRadiusMeters, 8);
      expect(targets[index]!.w).toBe(1);
    }
    // Species evidence keeps the immediate ash-aligned cohort procedural. In
    // particular, ownership is exact tree-center equality and must not capture
    // these neighbors merely because their crowns overlap a pilot crown volume.
    for (const ashId of ["n3465657225", "n3465657226", "n3465657211"]) {
      const ash = world.points.find((point) => point.id === ashId && point.kind === "tree");
      expect(ash).toBeTruthy();
      const ashPlan = planTreeRender(ash!, 0, treePlacement(ash!));
      for (const target of targets) {
        expect(Math.hypot(target.x - ashPlan.x, target.y - ashPlan.z)).toBeGreaterThan(0.031);
      }
    }
    vegetation.dispose();
  });

  it("uses donor silhouette alpha coherently without an independent detail cutout", () => {
    const vegetation = buildVegetation(world);
    let material: THREE.MeshLambertMaterial | null = null;
    vegetation.group.traverse((object) => {
      if (!material && object instanceof THREE.InstancedMesh && object.name.startsWith("tree-canopies-")) material = object.material as THREE.MeshLambertMaterial;
    });
    expect(material).toBeTruthy();
    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: "#define LAMBERT\n#include <uv_vertex>\n#include <color_vertex>\n#include <beginnormal_vertex>\n#include <begin_vertex>",
      fragmentShader: "#define LAMBERT\n#include <map_fragment>\n#include <color_fragment>\n#include <alphatest_fragment>\nvec3 outgoingLight = uvaStylized + totalEmissiveRadiance;",
    };
    (material!.onBeforeCompile as unknown as (target: typeof shader, renderer: null) => void)(shader, null);
    expect(shader.uniforms.uvaLeafPhotoAtlas).toBe(LEAF_CANOPY_UNIFORMS.photoAtlas);
    expect(shader.uniforms.uvaLeafPhotoActive).toBe(leafset027TextureActiveUniform());
    expect(shader.uniforms.uvaLeafPhotoPilots).toBe(LEAF_CANOPY_UNIFORMS.photoPilotTargets);
    expect(shader.fragmentShader).toContain("uvaLeafAlpha = uvaPhotoLeaf.a");
    expect(shader.fragmentShader.indexOf("if (uvaLeafPhotoActive > 0.5 && vUvaPhotoPilot > 0.5)")).toBeLessThan(shader.fragmentShader.indexOf("vec4 uvaMacroLeaf"));
    expect(shader.fragmentShader).not.toContain("uvaLeafAlpha = uvaPhotoLeaf.a *");
    expect(shader.fragmentShader).not.toContain("uvaPhotoDetail");
    expect(shader.fragmentShader).toContain("vUvaPhotoPilot");
    expect(shader.vertexShader).toContain("step(0.031, distance(uvaTreeBaseCenter, uvaPilot.xy))");
    expect(shader.vertexShader).not.toContain("step(uvaPilot.z, distance(uvaTreeBaseCenter, uvaPilot.xy))");
    expect(material!.customProgramCacheKey()).toContain("leaf-canopy-instanced-v9");
    vegetation.dispose();
  });

  it("preserves exact winter wood ownership, counts, colors, positions, and visibility when pilot targets change", () => {
    const vegetation = buildVegetation(world);
    const activeTargets = LEAF_CANOPY_UNIFORMS.photoPilotTargets.value.map((target) => ({
      x: target.x,
      z: target.y,
      crownRadiusMeters: target.z,
    }));
    const fingerprintWood = () => {
      const rows: string[] = [];
      vegetation.group.traverse((object) => {
        if (!(object instanceof THREE.InstancedMesh)) return;
        if (!object.name.startsWith("tree-winter-") && !object.name.startsWith("tree-branch-scaffolds-")) return;
        const matrixArray = object.instanceMatrix.array as Float32Array;
        const colorArray = object.instanceColor?.array as Float32Array | undefined;
        const digest = (array: Float32Array) => createHash("sha256")
          .update(Buffer.from(array.buffer, array.byteOffset, array.byteLength))
          .digest("hex");
        rows.push([
          object.name,
          object.visible,
          object.count,
          digest(matrixArray),
          colorArray ? digest(colorArray) : "no-instance-color",
        ].join(":"));
      });
      return rows.sort();
    };

    vegetation.setSeason("winter");
    vegetation.updateView(-35, 40);
    const activeFingerprint = fingerprintWood();
    expect(activeFingerprint.length).toBeGreaterThan(0);
    let activeNearStructuralCells = 0;
    const detailedCanopies: THREE.InstancedMesh[] = [];
    vegetation.group.traverse((object) => {
      if (object instanceof THREE.InstancedMesh && object.name.startsWith("tree-winter-near-structural-scaffolds-") && object.visible && object.count > 0) activeNearStructuralCells += 1;
      if (object instanceof THREE.InstancedMesh && object.name.startsWith("tree-canopies-")) detailedCanopies.push(object);
    });
    expect(activeNearStructuralCells).toBeGreaterThan(0);
    expect(detailedCanopies.length).toBeGreaterThan(0);
    expect(detailedCanopies.every((mesh) => !mesh.visible)).toBe(true);

    setLeafCanopyPhotoPilotTargets([]);
    expect(LEAF_CANOPY_UNIFORMS.photoPilotTargets.value.every((target) => target.w === 0)).toBe(true);
    expect(fingerprintWood()).toEqual(activeFingerprint);
    setLeafCanopyPhotoPilotTargets(activeTargets);
    expect(LEAF_CANOPY_UNIFORMS.photoPilotTargets.value.map((target) => target.w)).toEqual([1, 1, 1]);
    expect(fingerprintWood()).toEqual(activeFingerprint);
    vegetation.dispose();
  });

  it("keeps the photographic atlas as one additional shared texture rather than changing canopy geometry ownership", () => {
    const texture = leafset027ClusterAtlasTexture();
    expect(texture.name).toContain("leafset027-cluster-atlas");
    expect(texture.generateMipmaps).toBe(true);
    expect(texture.anisotropy).toBe(1);
    setLeafCanopyPhotoPilotTargets([]);
    expect(LEAF_CANOPY_UNIFORMS.photoPilotTargets.value.every((target) => target.w === 0)).toBe(true);
  });
});
