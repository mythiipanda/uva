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

  it("resolves only the red-maple-evidenced pilot tree center and measured radius through live render plans", () => {
    const expected = LEAFSET027_PHOTO_PILOT_TREE_IDS.map((id) => {
      const tree = world.points.find((point) => point.id === id && point.kind === "tree");
      expect(tree).toBeTruthy();
      return planTreeRender(tree!, 0, treePlacement(tree!));
    });
    const vegetation = buildVegetation(world);
    const targets = LEAF_CANOPY_UNIFORMS.photoPilotTargets.value;
    expect(targets).toHaveLength(3);
    expect(LEAFSET027_PHOTO_PILOT_TREE_IDS).toEqual(["n3465657217"]);
    for (let index = 0; index < expected.length; index += 1) {
      expect(targets[index]!.x).toBeCloseTo(expected[index]!.x, 6);
      expect(targets[index]!.y).toBeCloseTo(expected[index]!.z, 6);
      expect(targets[index]!.z).toBeCloseTo(expected[index]!.targetCrownRadiusMeters, 6);
      expect(targets[index]!.w).toBe(1);
    }
    // Species evidence does not support applying the maple-shaped donor to the
    // ash-aligned n3465657226/n3465657211 neighbors; their pilot slots remain off.
    expect(targets[1]!.w).toBe(0);
    expect(targets[2]!.w).toBe(0);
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

  it("keeps the photographic atlas as one additional shared texture rather than changing canopy geometry ownership", () => {
    const texture = leafset027ClusterAtlasTexture();
    expect(texture.name).toContain("leafset027-cluster-atlas");
    expect(texture.generateMipmaps).toBe(true);
    expect(texture.anisotropy).toBe(1);
    setLeafCanopyPhotoPilotTargets([]);
    expect(LEAF_CANOPY_UNIFORMS.photoPilotTargets.value.every((target) => target.w === 0)).toBe(true);
  });
});
