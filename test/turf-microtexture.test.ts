import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  TURF_MICROTEXTURE_ATLAS_GPU_BYTES_WITH_MIPS,
  TURF_MICROTEXTURE_ATLAS_HEIGHT,
  TURF_MICROTEXTURE_ATLAS_WIDTH,
  TURF_MICROTEXTURE_MAX_SHADER_READS_PER_FRAGMENT,
  TURF_MICROTEXTURE_PATH,
  TURF_MICROTEXTURE_PHYSICAL_TILE_METERS,
} from "../src/game/render/turf-microtexture";

const loaderSource = readFileSync("src/game/render/turf-microtexture.ts", "utf8");
const materialsSource = readFileSync("src/game/render/materials.ts", "utf8");
const groundCoverSource = readFileSync("src/game/world/groundCover.ts", "utf8");
const builderSource = readFileSync("scripts/build-turf-microtexture.py", "utf8");
const manifest = JSON.parse(readFileSync("public/assets/textures/turf/manifest.json", "utf8")) as {
  license: string;
  donorSelection: { selected: string; inspectedCandidates: string[] };
  physicalTileDimensionsMeters: [number, number];
  input: { zipSha256: string; zipBytes: number; colorMemberMd5: string };
  runtimeUse: { maximumTextureReadsPerFragment: number; ownership: string };
  colorGrading: {
    donorMeanRemoved: boolean;
    micro: { inputMean: number; clipShare: number };
    meso: { inputMean: number; clipShare: number };
    chroma: { inputMean: number; clipShare: number };
    broadMeso: { inputMean: number; clipShare: number };
  };
  atlas: { bytes: number; sha256: string; width: number; height: number; estimatedGpuMemoryBytesIncludingMipmaps: number };
};

describe("R1TURFTEX1 Grass001 turf microtexture residual atlas", () => {
  it("records honest CC0 donor provenance, physical scale, selection, and exact input hashes", () => {
    expect(manifest.license).toContain("CC0");
    expect(manifest.donorSelection.selected).toBe("Grass001");
    expect(manifest.donorSelection.inspectedCandidates).toEqual(["Grass001", "Grass003", "Grass004", "Grass005", "Grass008"]);
    expect(manifest.physicalTileDimensionsMeters).toEqual([1.4, 1.4]);
    expect(TURF_MICROTEXTURE_PHYSICAL_TILE_METERS).toBe(1.4);
    expect(manifest.input).toEqual(expect.objectContaining({
      zipSha256: "902f447a64171c8099589642d5bf2d1d6e52c40e94d957eb78eae722084b0cfb",
      zipBytes: 10_710_313,
      colorMemberMd5: "0bd7d54e229b5dd6d79a290ee5688358",
    }));
    for (const exact of [manifest.input.zipSha256, String(manifest.input.zipBytes), manifest.input.colorMemberMd5]) {
      expect(builderSource).toContain(exact);
    }
  });

  it("ships one compact local WebP atlas under network and GPU byte budgets", () => {
    const file = `public${TURF_MICROTEXTURE_PATH}`;
    expect(existsSync(file)).toBe(true);
    const bytes = readFileSync(file);
    expect(statSync(file).size).toBe(manifest.atlas.bytes);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(manifest.atlas.sha256);
    expect(manifest.atlas.width).toBe(TURF_MICROTEXTURE_ATLAS_WIDTH);
    expect(manifest.atlas.height).toBe(TURF_MICROTEXTURE_ATLAS_HEIGHT);
    expect(statSync(file).size).toBeLessThanOrEqual(350 * 1024);
    expect(TURF_MICROTEXTURE_ATLAS_GPU_BYTES_WITH_MIPS).toBe(1_398_101);
    expect(manifest.atlas.estimatedGpuMemoryBytesIncludingMipmaps).toBe(TURF_MICROTEXTURE_ATLAS_GPU_BYTES_WITH_MIPS);
    expect(TURF_MICROTEXTURE_ATLAS_GPU_BYTES_WITH_MIPS).toBeLessThanOrEqual(4 * 1024 * 1024);
  });

  it("mean-removes donor residuals instead of shipping photographic albedo", () => {
    expect(manifest.colorGrading.donorMeanRemoved).toBe(true);
    for (const channel of [manifest.colorGrading.micro, manifest.colorGrading.meso, manifest.colorGrading.chroma, manifest.colorGrading.broadMeso]) {
      expect(Math.abs(channel.inputMean)).toBeLessThan(0.00001);
      expect(channel.clipShare).toBeLessThan(0.08);
    }
    expect(builderSource).toContain("subtract exact DC");
    expect(builderSource).toContain("pack R=micro luminance residual");
  });

  it("uses the bounded atomic local texture-owner fallback pattern before reveal", () => {
    expect(loaderSource).toContain("const TIMEOUT_MS = 2500");
    expect(loaderSource).toContain("createImageBitmap");
    expect(loaderSource).toContain("colorSpaceConversion: \"none\"");
    expect(loaderSource).toContain("premultiplyAlpha: \"none\"");
    expect(loaderSource).toContain("cache: \"force-cache\"");
    expect(loaderSource).toContain("if (timedOut)");
    expect(loaderSource.indexOf("if (timedOut)")).toBeLessThan(loaderSource.indexOf("texture.image = bitmap as never;"));
    expect(loaderSource).toContain("THREE.RepeatWrapping");
    expect(loaderSource).toContain("texture.anisotropy = 4");
    expect(loaderSource).not.toContain("void preloadTurfMicrotexture();");
    expect(loaderSource).toContain("Runtime boot owns the first fetch");
    const runtimeSource = readFileSync("src/game/world/runtime.ts", "utf8");
    expect(runtimeSource).toContain("const turfMicrotextureReady = preloadTurfMicrotexture();");
    const preloadAwait = runtimeSource.match(/await Promise\.all\(\[([^\]]+)\]\);/);
    expect(preloadAwait?.[1]).toContain("turfMicrotextureReady");
  });

  it("gates exactly two residual reads to the visible Lawn turf cascade with mip bias and anti-repetition", () => {
    expect(groundCoverSource).toContain("uvaTurfPhotoLawnMask");
    expect(groundCoverSource).toContain("uvaTurfMicrotextureAtlasActive");
    expect(groundCoverSource).toContain("shader.uniforms.uvaTurfMicrotextureAtlas = { value: turfMicrotextureAtlasTexture() }");
    expect(groundCoverSource).toContain("shader.uniforms.uvaTurfMicrotextureAtlasActive = turfMicrotextureActiveUniform()");
    expect(groundCoverSource).toContain("vec2 uvaTurfPhotoUvA");
    expect(groundCoverSource).toContain("vec2 uvaTurfPhotoUvB");
    expect(groundCoverSource).toContain("uvaValueNoise(uvaTurfP * 0.073");
    expect(groundCoverSource).toContain("uvaTurfPhotoLodBias");
    expect(groundCoverSource).toContain("texture2D(uvaTurfMicrotextureAtlas, uvaTurfPhotoUvA, uvaTurfPhotoLodBias)");
    expect(groundCoverSource).toContain("texture2D(uvaTurfMicrotextureAtlas, uvaTurfPhotoUvB, uvaTurfPhotoLodBias)");
    expect(groundCoverSource.match(/texture2D\(uvaTurfMicrotextureAtlas/g) ?? []).toHaveLength(TURF_MICROTEXTURE_MAX_SHADER_READS_PER_FRAGMENT);
    expect(groundCoverSource).toContain("never donor albedo");
    expect(groundCoverSource).toContain("uvaTurfPhotoDomainWarp");
    expect(groundCoverSource).toContain("uvaTurfPhotoSample.b * 2.0 - 1.0) * 0.08");
    expect(groundCoverSource).toContain("turf-distance-fade-v24-turfgrade1");
    expect(manifest.runtimeUse.maximumTextureReadsPerFragment).toBe(2);
    expect(manifest.runtimeUse.ownership).toContain("instanced turf color cascade");
  });

  it("does not retexture the whole solid material or alter turf instance geometry ownership", () => {
    expect(materialsSource).not.toContain("uvaTurfMicrotextureAtlas");
    expect(materialsSource).not.toContain("solid.map");
    expect(groundCoverSource).toContain("no grass instance geometry, density, orientation, or");
    expect(groundCoverSource).not.toContain("buildTurfClumpGeometry(nearCapacity +");
    expect(groundCoverSource).not.toContain("new THREE.InstancedMesh(staticTurfGeometry, turfMaterial, Math.max(1, grassEntries.length) *");
  });
});
