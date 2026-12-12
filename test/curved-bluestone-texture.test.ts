import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CURVED_BLUESTONE_ATLAS_GPU_BYTES_WITH_MIPS,
  CURVED_BLUESTONE_ATLAS_HEIGHT,
  CURVED_BLUESTONE_ATLAS_WIDTH,
  CURVED_BLUESTONE_TEXTURE_PATH,
  curvedBluestoneVariantIndex,
} from "../src/game/render/curved-bluestone-texture";
import { createWorldMaterials, CURVED_BLUESTONE_COURSE_WIDTH_METERS, CURVED_BLUESTONE_JOINT_WIDTH_METERS, CURVED_BLUESTONE_UNIT_LENGTH_METERS } from "../src/game/render/materials";

const materialsSource = readFileSync("src/game/render/materials.ts", "utf8");
const loaderSource = readFileSync("src/game/render/curved-bluestone-texture.ts", "utf8");
const runtimeSource = readFileSync("src/game/world/runtime.ts", "utf8");
const builderSource = readFileSync("scripts/build-curved-bluestone-texture.py", "utf8");
const proofSource = readFileSync("scripts/proof-new-cabell-courtyard.mjs", "utf8");
const frameMatrixSource = readFileSync("scripts/proof-r1walkmat2-frame-matrix.mjs", "utf8");
const manifest = JSON.parse(readFileSync("public/assets/textures/paving/curved-bluestone/manifest.json", "utf8")) as {
  license: string;
  sources: Record<string, { md5: string; bytes: number }>;
  cropRectangles: Array<{ size: [number, number]; origin: [number, number]; derivedFrom?: number }>;
  rejectedAuditCandidates: Array<{ origin: [number, number] }>;
  physicalCropSizeMeters: [number, number];
  runtimeTargetCellInteriorMeters: [number, number];
  uniformScaleCorrectionPercent: number;
  axisScaleCorrectionPercent: { chainageX: number; lateralY: number };
  physicalScaleInference: string;
  rejectedDonorPayloads: Record<string, { md5: string; bytes: number; reason: string }>;
  grading: { albedoCells: Array<{ luminanceResidualMin: number; luminanceResidualMax: number; encodedModulationMin: number; encodedModulationMax: number }> };
  atlasCellCorrelation: { ordinaryMedian: number; ordinaryMax: number; pairs: Array<{ correlation: number; intentionalMirrorPair: boolean }> };
  outputAtlas: { file: string; sha256: string; bytes: number; runtimeTextureFetchesPerCoveredFragment: number; layout: string };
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

describe("R1WALKMAT2 curved bluestone photographic residual atlas", () => {
  it("verifies exact CC0 donor provenance, interior crop discipline, and physical scale correction", () => {
    expect(manifest.license).toContain("CC0");
    expect(readFileSync("public/assets/textures/paving/curved-bluestone/LICENSE.polyhaven-large-grey-tiles.txt", "utf8")).toContain("CC0");
    expect(manifest.sources.diffuse).toEqual(expect.objectContaining({ md5: "f292051b23077e1a55f758076f2ad599", bytes: 1864784 }));
    expect(manifest.sources.normal_gl).toBeUndefined();
    expect(manifest.rejectedDonorPayloads.normal_gl).toEqual(expect.objectContaining({ md5: "0f92d894ef1890cb7c55aadb1d6064f6", bytes: 2056176 }));
    expect(manifest.rejectedDonorPayloads.normal_gl?.reason).toContain("tangent-normal");
    expect(manifest.sources.roughness).toEqual(expect.objectContaining({ md5: "560d74cc41153298a3cbcf9da242a13a", bytes: 1596490 }));
    expect(manifest.sources.ao).toEqual(expect.objectContaining({ md5: "baf8e02dc2a22af5803b58a488237994", bytes: 1515083 }));
    for (const [md5, bytes] of [
      ["f292051b23077e1a55f758076f2ad599", 1864784],
      ["0f92d894ef1890cb7c55aadb1d6064f6", 2056176],
      ["560d74cc41153298a3cbcf9da242a13a", 1596490],
      ["baf8e02dc2a22af5803b58a488237994", 1515083],
    ]) {
      expect(builderSource).toContain(md5);
      expect(builderSource).toContain(String(bytes));
    }
    expect(manifest.cropRectangles).toHaveLength(16);
    for (const crop of manifest.cropRectangles) {
      expect(crop.size).toEqual([200, 100]);
      expect(crop.derivedFrom).toBeUndefined();
    }
    expect(manifest.rejectedAuditCandidates.length).toBeGreaterThanOrEqual(4);
    expect(manifest.physicalCropSizeMeters[0]).toBeCloseTo(0.87890625, 6);
    expect(manifest.physicalCropSizeMeters[1]).toBeCloseTo(0.439453125, 6);
    expect(manifest.runtimeTargetCellInteriorMeters).toEqual([1.27, 0.61]);
    expect(manifest.uniformScaleCorrectionPercent).toBeGreaterThanOrEqual(130);
    expect(manifest.uniformScaleCorrectionPercent).toBeLessThanOrEqual(145);
    expect(manifest.axisScaleCorrectionPercent.chainageX).toBeGreaterThanOrEqual(130);
    expect(manifest.axisScaleCorrectionPercent.chainageX).toBeLessThanOrEqual(145);
    expect(manifest.axisScaleCorrectionPercent.lateralY).toBeGreaterThanOrEqual(130);
    expect(manifest.axisScaleCorrectionPercent.lateralY).toBeLessThanOrEqual(145);
    expect(manifest.physicalScaleInference).toContain("three 3 m large-format tiles");
  });

  it("ships one bounded packed atlas matching manifest hash, network budget, and GPU byte contract", () => {
    const file = `public${CURVED_BLUESTONE_TEXTURE_PATH}`;
    expect(existsSync(file)).toBe(true);
    const bytes = readFileSync(file);
    expect(statSync(file).size).toBe(manifest.outputAtlas.bytes);
    expect(statSync(file).size).toBeLessThanOrEqual(180_000);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(manifest.outputAtlas.sha256);
    expect(CURVED_BLUESTONE_ATLAS_WIDTH).toBe(512);
    expect(CURVED_BLUESTONE_ATLAS_HEIGHT).toBe(256);
    expect(CURVED_BLUESTONE_ATLAS_GPU_BYTES_WITH_MIPS).toBe(699_051);
    expect(manifest.estimatedGpuMemoryBytesIncludingMipmaps.total).toBe(699_051);
    expect(manifest.outputAtlas.bytes).toBeLessThanOrEqual(180_000);
    expect(manifest.outputAtlas.runtimeTextureFetchesPerCoveredFragment).toBe(1);
    expect(manifest.outputAtlas.layout).toContain("no normal half and no second fetch");
  });

  it("keeps offline residual normalization bounded and distinct non-mirrored variants decorrelated", () => {
    for (const cell of manifest.grading.albedoCells) {
      expect(cell.luminanceResidualMin).toBeGreaterThanOrEqual(0.88);
      expect(cell.luminanceResidualMax).toBeLessThanOrEqual(1.12);
      expect(cell.encodedModulationMin).toBeGreaterThanOrEqual(-0.075);
      expect(cell.encodedModulationMax).toBeLessThanOrEqual(0.075);
    }
    expect(Math.abs(manifest.atlasCellCorrelation.ordinaryMedian)).toBeLessThan(0.45);
    for (const pair of manifest.atlasCellCorrelation.pairs) {
      expect(pair.intentionalMirrorPair).toBe(false);
      expect(Math.abs(pair.correlation)).toBeLessThan(0.75);
    }
  });

  it("uses one bounded atomic preload beside the existing texture preloads with permanent fallback semantics", () => {
    expect(loaderSource).toContain("const TIMEOUT_MS = 2500");
    expect(loaderSource).toContain("createImageBitmap");
    expect(loaderSource).toContain("colorSpaceConversion: \"none\"");
    expect(loaderSource).toContain("premultiplyAlpha: \"none\"");
    expect(loaderSource).toContain("if (timedOut)");
    expect(loaderSource.indexOf("if (timedOut)")).toBeLessThan(loaderSource.indexOf("texture.image = bitmap as never;"));
    expect(loaderSource).toContain("texture.anisotropy = 1");
    expect(loaderSource).toContain("THREE.NoColorSpace");
    expect(runtimeSource).toContain("const curvedBluestoneTextureReady = preloadCurvedBluestoneTexture();");
    const preloadAwait = runtimeSource.match(/await Promise\.all\(\[([^\]]+)\]\);/);
    expect(preloadAwait?.[1]).toContain("facadeBrickTextureReady");
    expect(preloadAwait?.[1]).toContain("centralPaverTextureReady");
    expect(preloadAwait?.[1]).toContain("curvedBluestoneTextureReady");
  });

  it("gates donor sampling by exact curved metadata lane, active atlas, horizontal normal, quality, and pixel pitch", () => {
    const fragment = compiledSolidFragment();
    expect(fragment).toContain("uniform sampler2D uvaCurvedBluestonePackedAtlas");
    expect(fragment).toContain("uniform float uvaCurvedBluestoneAtlasActive");
    expect(fragment).toContain("uvaCurvedAtlasMask = uvaCurvedBluestoneLane");
    expect(fragment).toContain("uvaCurvedBluestoneAtlasActive");
    expect(fragment).toContain("smoothstep(0.72, 0.94, uvaDetailNormal.y)");
    expect(fragment).toContain("smoothstep(0.82, 0.96, uvaSurfaceDetail)");
    expect(fragment).toContain("1.0 - smoothstep(0.018, 0.06, uvaCurvedPathPitch)");
    expect(fragment).toContain("vec2(0.018, 0.028) + uvaCurvedUnitLocal * vec2(0.964, 0.944)");
    expect(fragment).toContain("mod(uvaCurvedUnitIndex * 5.0 + uvaCurvedCourseIndex * 7.0, 16.0)");
    expect(fragment).toContain("vec4 uvaCurvedPackedSample = texture2D(uvaCurvedBluestonePackedAtlas, uvaCurvedAtlasUv);");
    expect(fragment.match(/texture2D\(uvaCurvedBluestonePackedAtlas/g)).toHaveLength(1);
    expect(fragment).toContain("(uvaCurvedPackedSample.rgb - vec3(0.5)) * 0.3125");
    expect(fragment).toContain("(uvaCurvedPackedSample.a - 0.5) * 0.41666667");
    expect(fragment).toContain("uvaCurvedMicroAtlasMask");
    expect(fragment).toContain("uvaCurvedProceduralResidualWeight = 1.0 - smoothstep(0.08, 0.32, uvaCurvedAtlasMask)");
    expect(fragment).toContain("if (uvaCurvedProceduralResidualWeight * uvaCurvedFineFade > 0.001)");
    expect(fragment).toContain("uvaCurvedUnitColor *= 1.0 + uvaCurvedMineralMicro;");
    expect(fragment).not.toContain("uvaCurvedNormalAoSample");
    expect(fragment).not.toContain("uvaCurvedBluestoneTangentNormal");
    expect(fragment).not.toContain("uvaCurvedBluestoneNormalWeight");
    expect(fragment).not.toContain("uvaCurvedWorldDx");
    expect(fragment).not.toContain("uvaDecodeSrgbPaleMineral");
    expect(materialsSource).not.toContain("MeshStandardMaterial");
  });

  it("preserves the exact curved lattice constants and reworks joints as shallow warm physical seams", () => {
    expect(CURVED_BLUESTONE_COURSE_WIDTH_METERS).toBeCloseTo(0.62, 8);
    expect(CURVED_BLUESTONE_UNIT_LENGTH_METERS).toBeCloseTo(1.28, 8);
    expect(CURVED_BLUESTONE_JOINT_WIDTH_METERS).toBeCloseTo(0.010, 8);
    expect(materialsSource).toContain("float uvaCurvedJointHalfWidth = ${glslFloat(CURVED_BLUESTONE_JOINT_WIDTH_METERS)} * 0.5;");
    expect(materialsSource).toContain("float uvaCurvedArrisWidth = 0.010;");
    expect(materialsSource).toContain("vec3(0.70, 0.685, 0.66)");
    expect(materialsSource).toContain("- uvaCurvedJointCoverage * 0.028");
    expect(materialsSource).not.toContain("vec3(0.58, 0.60, 0.62)");
  });

  it("adds exact-owner bounded shaded daylight correction without touching global lighting uniforms", () => {
    expect(materialsSource).toContain("R1WALKMAT2 exact-owner shaded-daylight correction");
    expect(materialsSource).toContain("uvaCurvedBluestoneLane * uvaFullyShaded * uvaGroundFacingResponse * uvaShadeDaylight");
    expect(materialsSource).toContain("vec3(1.055, 1.008, 0.955)");
    expect(materialsSource).toContain("clamp(uvaCurvedShadeCorrection * 0.72, 0.0, 0.72)");
    expect(materialsSource).toContain("bench-light irradiance, connectors,");
  });

  it("uses a deterministic sixteen-variant permutation with no adjacent chainage repeats", () => {
    const counts = new Array<number>(16).fill(0);
    for (let row = 0; row < 5; row += 1) {
      for (let unit = 0; unit < 32; unit += 1) {
        const variant = curvedBluestoneVariantIndex(unit, row);
        counts[variant] = (counts[variant] ?? 0) + 1;
        if (unit < 15) expect(curvedBluestoneVariantIndex(unit, row)).not.toBe(curvedBluestoneVariantIndex(unit + 1, row));
      }
    }
    expect(counts.every((count) => count > 0)).toBe(true);
    const sixteen = Array.from({ length: 16 }, (_, unit) => curvedBluestoneVariantIndex(unit, 0));
    expect(new Set(sixteen).size).toBe(16);
  });

  it("requires browser proof instrumentation for exactly one active fetch/decode and fixed curved material gates", () => {
    expect(proofSource).toContain("curved-bluestone-packed-atlas.webp");
    expect(proofSource).toContain("curvedBluestoneAtlasProof");
    expect(proofSource).toContain("curvedBluestoneAtlasStatusPass");
    expect(proofSource).toContain("curvedBluestoneFetchCount");
    expect(proofSource).toContain("curvedBluestoneDecodeCount");
    expect(proofSource).toContain("r1walkmat2CurvedBluestone");
    expect(proofSource).toContain("cleanPatchMetrics");
    expect(proofSource).toContain("interiorMeanHorizontalLuminanceDeltaRatio");
    expect(proofSource).toContain("interiorMeanAbsLocalResidualRatio");
    expect(proofSource).toContain("shadedRbGuardrailPass");
    expect(proofSource).toContain("sunlitRbGuardrailPass");
    expect(proofSource).toContain("jointSeparationShallowerPass");
    expect(proofSource).toContain("repeatedFrameMatrixPass");
    expect(proofSource).toContain("UVA_R1WALKMAT2_FRAME_MATRIX_JSON");
    expect(proofSource).toContain("UVA_R1WALKMAT2_CURVED_VIEWS_ONLY");
    expect(frameMatrixSource).toContain("Math.max(3, Number.parseInt");
    expect(frameMatrixSource).toContain("row.webglP95DeltaMs > 0.25 || row.webglP95DeltaPercent > 5");
    expect(frameMatrixSource).toContain("medianMs: p50");
    expect(frameMatrixSource).toContain("p50Ms: p50");
    expect(frameMatrixSource).toContain("inferWebGLBackend(baseline.webgl.renderer) === \"vulkan\"");
    expect(frameMatrixSource).toContain("costTarget: true");
    expect(frameMatrixSource).toContain("costTargetRows");
  });
});
