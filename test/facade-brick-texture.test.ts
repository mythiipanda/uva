import { existsSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  FACADE_BRICK_ATLAS_GPU_BYTES_WITH_MIPS,
  FACADE_BRICK_ATLAS_HEIGHT,
  FACADE_BRICK_ATLAS_WIDTH,
  FACADE_BRICK_TEXTURE_PATH,
  facadeBrickVariantIndex,
} from "../src/game/render/facade-brick-texture";
import { createWorldMaterials } from "../src/game/render/materials";

const materialsSource = readFileSync("src/game/render/materials.ts", "utf8");
const loaderSource = readFileSync("src/game/render/facade-brick-texture.ts", "utf8");
const manifest = JSON.parse(readFileSync("public/assets/textures/facade/red-brick/manifest.json", "utf8")) as {
  outputAtlas: { file: string; sha256: string; bytes: number; runtimeBrickMeters: { unitLength: number; courseHeight: number } };
  estimatedGpuMemoryBytesIncludingMipmaps: { total: number };
};

function compiledSolidFragment(): string {
  const materials = createWorldMaterials();
  const shader = {
    vertexShader: "#define LAMBERT\n#include <defaultnormal_vertex>\n#include <project_vertex>",
    fragmentShader: [
      "#define LAMBERT",
      "#include <lights_lambert_pars_fragment>",
      "#include <color_fragment>",
      "#include <normal_fragment_maps>",
      "vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;",
      "#include <fog_fragment>",
    ].join("\n"),
    uniforms: {},
  };
  materials.solid.onBeforeCompile(shader as never, null as never);
  materials.dispose();
  return shader.fragmentShader;
}

describe("R1FACADE2 encoded facade brick texture contract", () => {
  it("mutates one synchronously shared texture object only inside the bounded atomic decode", () => {
    expect(loaderSource).toContain("const texture = new THREE.Texture();");
    expect(loaderSource).toContain("sharedPackedAtlas = texture;");
    expect(loaderSource).toContain("createImageBitmap");
    expect(loaderSource).toContain("texture.image = bitmap as never;");
    expect(loaderSource.indexOf("sharedPackedAtlas = texture;")).toBeLessThan(loaderSource.indexOf("texture.image = bitmap as never;"));
    expect(loaderSource.indexOf("if (timedOut)")).toBeLessThan(loaderSource.indexOf("texture.image = bitmap as never;"));
  });

  it("keeps the shared Lambert material set at six entries with no facade-specific material split", () => {
    const materials = createWorldMaterials();
    const entries = [materials.solid, materials.water, materials.window, materials.curtainGlass, materials.glow, materials.accent];
    expect(entries).toHaveLength(6);
    expect(materials.solid.type).toBe("MeshLambertMaterial");
    expect(new Set(entries).size).toBe(6);
    materials.dispose();
  });

  it("ships one bounded packed atlas with the required layout, hash metadata, and GPU estimate", () => {
    const file = `public${FACADE_BRICK_TEXTURE_PATH}`;
    expect(existsSync(file)).toBe(true);
    expect(statSync(file).size).toBe(manifest.outputAtlas.bytes);
    expect(statSync(file).size).toBeLessThanOrEqual(300_000);
    expect(manifest.outputAtlas.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(FACADE_BRICK_ATLAS_WIDTH).toBe(1024);
    expect(FACADE_BRICK_ATLAS_HEIGHT).toBe(256);
    expect(FACADE_BRICK_ATLAS_GPU_BYTES_WITH_MIPS).toBe(1_398_101);
    expect(manifest.estimatedGpuMemoryBytesIncludingMipmaps.total).toBe(FACADE_BRICK_ATLAS_GPU_BYTES_WITH_MIPS);
    expect(manifest.outputAtlas.runtimeBrickMeters.unitLength).toBeCloseTo(0.24, 8);
    expect(manifest.outputAtlas.runtimeBrickMeters.courseHeight).toBeCloseTo(0.082, 8);
  });

  it("gates donor sampling by exact encoded brick lane/material/vertical normal rather than hue ownership", () => {
    const fragment = compiledSolidFragment();
    expect(fragment).toContain("uniform sampler2D uvaFacadeBrickPackedAtlas");
    expect(fragment).toContain("uvaFacadeLane");
    expect(fragment).toContain("(1.0 - step(0.5, uvaMaterialIndex))");
    expect(fragment).toContain("uvaEncodedBrickVertical");
    expect(fragment).toContain("uvaFacadeBrickAtlasActive");
    expect(fragment).toContain("uvaEncodedFacadeBrick = uvaFacadeLane");
    const gateStart = fragment.indexOf("float uvaEncodedFacadeBrick = uvaFacadeLane");
    const gateEnd = fragment.indexOf("if (uvaFacadeBrickTextureFade", gateStart);
    expect(gateStart).toBeGreaterThan(0);
    expect(fragment.slice(gateStart, gateEnd)).not.toContain("uvaBrickMask");
  });

  it("preserves the exact existing running-bond course/unit constants in the photographic path", () => {
    expect(materialsSource).toContain("float uvaBrickCourseHeight = 0.082;");
    expect(materialsSource).toContain("float uvaBrickUnitLength = 0.24;");
    expect(materialsSource).toContain("uvaBrickBondOffset = mod(uvaBrickCourseIndex + 1000.0, 2.0) * uvaBrickUnitLength * 0.5");
    expect(materialsSource).toContain("uvaBrickUnitCoordinate = (uvaDetailUv.x + uvaBrickBondOffset) / uvaBrickUnitLength");
    expect(materialsSource).toContain("uvaBrickCourseCoordinate = uvaDetailUv.y / uvaBrickCourseHeight");
  });

  it("uses a deterministic sixteen-variant permutation with bounded adjacent repeat runs", () => {
    for (const offset of [0, 3, 7, 15]) {
      const counts = new Array<number>(16).fill(0);
      const variants: number[] = [];
      for (let i = 0; i < 512; i += 1) {
        const unitIndex = i % 32;
        const courseIndex = Math.floor(i / 32);
        const variant = facadeBrickVariantIndex(unitIndex, courseIndex, offset);
        variants.push(variant);
        counts[variant] = (counts[variant] ?? 0) + 1;
      }
      for (const count of counts) {
        expect(count).toBeGreaterThanOrEqual(Math.ceil(512 * 0.03));
        expect(count).toBeLessThanOrEqual(Math.floor(512 * 0.13));
      }
      expect(new Set(variants).size).toBe(16);
      let longestRun = 1;
      let run = 1;
      for (let i = 1; i < variants.length; i += 1) {
        run = variants[i] === variants[i - 1] ? run + 1 : 1;
        longestRun = Math.max(longestRun, run);
      }
      expect(longestRun).toBeLessThanOrEqual(3);
      for (let unit = 0; unit < 15; unit += 1) {
        expect(facadeBrickVariantIndex(unit, 0, offset)).not.toBe(facadeBrickVariantIndex(unit + 1, 0, offset));
      }
    }
  });
});
