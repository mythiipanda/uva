import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CENTRAL_PAVER_ATLAS_GPU_BYTES_WITH_MIPS,
  CENTRAL_PAVER_ATLAS_HEIGHT,
  CENTRAL_PAVER_ATLAS_WIDTH,
  CENTRAL_PAVER_TEXTURE_PATH,
  centralPaverVariantIndex,
} from "../src/game/render/central-paver-texture";
import { createWorldMaterials } from "../src/game/render/materials";

const materialsSource = readFileSync("src/game/render/materials.ts", "utf8");
const loaderSource = readFileSync("src/game/render/central-paver-texture.ts", "utf8");
const runtimeSource = readFileSync("src/game/world/runtime.ts", "utf8");
const builderSource = readFileSync("scripts/build-central-unit-paver-texture.py", "utf8");
const manifest = JSON.parse(readFileSync("public/assets/textures/paving/central-unit-paver/manifest.json", "utf8")) as {
  license: string;
  sources: Record<string, { md5: string; bytes: number }>;
  cropRectangles: Array<{ size: [number, number]; origin: [number, number] }>;
  rejectedAuditCandidates: Array<{ origin: [number, number] }>;
  physicalCropSizeMeters: [number, number];
  runtimeTargetCellInteriorMeters: [number, number];
  uniformScaleCorrectionPercent: number;
  grading: { albedoCells: Array<{ luminanceResidualMin: number; luminanceResidualMax: number }> };
  atlasCellCorrelation: { ordinaryMedian: number; ordinaryMax: number; pairs: Array<{ correlation: number; intentionalMirrorPair: boolean }> };
  outputAtlas: { file: string; sha256: string; bytes: number };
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

describe("R1PATH1 central unit-paver photographic residual atlas", () => {
  it("verifies exact CC0 donor provenance and crop discipline in the deterministic builder", () => {
    expect(manifest.license).toContain("CC0");
    expect(manifest.sources.diffuse).toEqual(expect.objectContaining({ md5: "f4105e343506abd2fbeca014fe62c22a", bytes: 772390 }));
    expect(manifest.sources.normal_gl).toEqual(expect.objectContaining({ md5: "bcc54ee7f372d58789b28fbc56c0f417", bytes: 910668 }));
    expect(manifest.sources.roughness).toEqual(expect.objectContaining({ md5: "6f3da8f919c76cc62e8796dd39e2aba5", bytes: 425066 }));
    expect(manifest.sources.ao).toEqual(expect.objectContaining({ md5: "735690d7bb4ffe213b246793aa9bbdf6", bytes: 711871 }));
    for (const [md5, bytes] of [
      ["f4105e343506abd2fbeca014fe62c22a", 772390],
      ["bcc54ee7f372d58789b28fbc56c0f417", 910668],
      ["6f3da8f919c76cc62e8796dd39e2aba5", 425066],
      ["735690d7bb4ffe213b246793aa9bbdf6", 711871],
    ]) {
      expect(builderSource).toContain(md5);
      expect(builderSource).toContain(String(bytes));
    }
    expect(manifest.cropRectangles).toHaveLength(16);
    for (const crop of manifest.cropRectangles) expect(crop.size).toEqual([320, 160]);
    expect(manifest.rejectedAuditCandidates.map((crop) => crop.origin)).toEqual([[20, 830], [350, 830], [680, 830], [190, 850]]);
    expect(manifest.physicalCropSizeMeters[0]).toBeCloseTo(0.625, 5);
    expect(manifest.physicalCropSizeMeters[1]).toBeCloseTo(0.3125, 5);
    expect(manifest.runtimeTargetCellInteriorMeters).toEqual([0.6432, 0.3216]);
    expect(manifest.uniformScaleCorrectionPercent).toBeCloseTo(102.912, 3);
  });

  it("ships one bounded packed atlas matching manifest hash, file budget, and GPU byte contract", () => {
    const file = `public${CENTRAL_PAVER_TEXTURE_PATH}`;
    expect(existsSync(file)).toBe(true);
    const bytes = readFileSync(file);
    expect(statSync(file).size).toBe(manifest.outputAtlas.bytes);
    expect(statSync(file).size).toBeLessThanOrEqual(320 * 1024);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(manifest.outputAtlas.sha256);
    expect(CENTRAL_PAVER_ATLAS_WIDTH).toBe(1024);
    expect(CENTRAL_PAVER_ATLAS_HEIGHT).toBe(256);
    expect(CENTRAL_PAVER_ATLAS_GPU_BYTES_WITH_MIPS).toBe(1_398_101);
    expect(manifest.estimatedGpuMemoryBytesIncludingMipmaps.total).toBe(1_398_101);
    expect(manifest.outputAtlas.bytes).toBeLessThanOrEqual(320 * 1024);
  });

  it("keeps offline residual normalization bounded and atlas repetition decorrelated", () => {
    for (const cell of manifest.grading.albedoCells) {
      expect(cell.luminanceResidualMin).toBeGreaterThanOrEqual(0.82);
      expect(cell.luminanceResidualMax).toBeLessThanOrEqual(1.18);
    }
    expect(Math.abs(manifest.atlasCellCorrelation.ordinaryMedian)).toBeLessThan(0.65);
    for (const pair of manifest.atlasCellCorrelation.pairs) {
      if (!pair.intentionalMirrorPair) expect(Math.abs(pair.correlation)).toBeLessThan(0.9);
    }
  });

  it("uses one bounded atomic preload beside the facade preload with permanent fallback semantics", () => {
    expect(loaderSource).toContain("const TIMEOUT_MS = 2500");
    expect(loaderSource).toContain("createImageBitmap");
    expect(loaderSource).toContain("colorSpaceConversion: \"none\"");
    expect(loaderSource).toContain("premultiplyAlpha: \"none\"");
    expect(loaderSource).toContain("if (timedOut)");
    expect(loaderSource.indexOf("if (timedOut)")).toBeLessThan(loaderSource.indexOf("texture.image = bitmap as never;"));
    expect(loaderSource).toContain("texture.anisotropy = 4");
    expect(loaderSource).toContain("THREE.NoColorSpace");
    expect(runtimeSource).toContain("const centralPaverTextureReady = preloadCentralPaverTexture();");
    const preloadAwait = runtimeSource.match(/await Promise\.all\(\[([^\]]+)\]\);/);
    expect(preloadAwait?.[1]).toContain("facadeBrickTextureReady");
    expect(preloadAwait?.[1]).toContain("centralPaverTextureReady");
  });

  it("gates donor sampling by exact central metadata lane, active atlas, horizontal normal, quality, and pixel pitch", () => {
    const fragment = compiledSolidFragment();
    expect(fragment).toContain("uniform sampler2D uvaCentralPaverPackedAtlas");
    expect(fragment).toContain("uniform float uvaCentralPaverAtlasActive");
    expect(fragment).toContain("uvaCentralPaverLane");
    expect(fragment).toContain("uvaCentralPaverAtlasMask = uvaCentralPaverLane");
    expect(fragment).toContain("uvaCentralPaverAtlasActive");
    expect(fragment).toContain("smoothstep(0.72, 0.94, uvaDetailNormal.y)");
    expect(fragment).toContain("smoothstep(0.82, 0.96, uvaSurfaceDetail)");
    expect(fragment).toContain("1.0 - smoothstep(0.018, 0.06, uvaCentralPaverPathPitch)");
    expect(fragment).toContain("vec2(0.018, 0.028) + uvaCentralPaverUnitLocal * vec2(0.964, 0.944)");
    expect(fragment).toContain("mod(uvaCentralPaverUnitIndex * 5.0 + uvaCentralPaverRowIndex * 7.0, 16.0)");
    expect(fragment).toContain("uvaDecodeSrgb(uvaCentralPaverColorSample.rgb)");
    expect(fragment).toContain("mix(vec3(uvaCentralPaverLumRatio), uvaCentralPaverChromaRatio, 0.2)");
    expect(fragment).toContain("float uvaCentralPaverTone = 0.96 + uvaCentralPaverToneSeed * 0.08;");
    expect(fragment).toContain("float uvaCentralPaverWarmth = (uvaCentralPaverWarmthSeed - 0.5) * 0.04;");
    expect(fragment).toContain("clamp((uvaCentralPaverNormalAoSample.a - 0.94) * 0.28, -0.05, 0.05)");
    expect(materialsSource).not.toContain("MeshStandardMaterial");
  });

  it("uses a deterministic sixteen-variant permutation with no adjacent chainage repeats", () => {
    const counts = new Array<number>(16).fill(0);
    for (let row = 0; row < 5; row += 1) {
      for (let unit = 0; unit < 32; unit += 1) {
        const variant = centralPaverVariantIndex(unit, row);
        counts[variant] = (counts[variant] ?? 0) + 1;
        if (unit < 15) expect(centralPaverVariantIndex(unit, row)).not.toBe(centralPaverVariantIndex(unit + 1, row));
      }
    }
    expect(counts.every((count) => count > 0)).toBe(true);
    expect(Math.max(...counts)).toBeLessThanOrEqual(Math.ceil(160 * 0.2));
    const sixteen = Array.from({ length: 16 }, (_, unit) => centralPaverVariantIndex(unit, 0));
    expect(new Set(sixteen).size).toBe(16);
  });
});
