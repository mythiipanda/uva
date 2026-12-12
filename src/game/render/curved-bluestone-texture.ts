import * as THREE from "three";

export const CURVED_BLUESTONE_TEXTURE_PATH = "/assets/textures/paving/curved-bluestone/curved-bluestone-packed-atlas.webp";
export const CURVED_BLUESTONE_TEXTURE_NAME = "polyhaven-large-grey-tiles-curved-bluestone-single-fetch-atlas-v2";
export const CURVED_BLUESTONE_ATLAS_WIDTH = 512;
export const CURVED_BLUESTONE_ATLAS_HEIGHT = 256;
export const CURVED_BLUESTONE_ATLAS_GPU_BYTES_WITH_MIPS = Math.round(CURVED_BLUESTONE_ATLAS_WIDTH * CURVED_BLUESTONE_ATLAS_HEIGHT * 4 * 4 / 3);
export const CURVED_BLUESTONE_VARIANT_COUNT = 16;

export type CurvedBluestoneTextureStatus = "unstarted" | "loading" | "active" | "fallback";

export interface CurvedBluestoneTextureDiagnostics {
  status: CurvedBluestoneTextureStatus;
  fetchStarts: number;
  decodeCompletions: number;
  timeoutMs: number;
  timedOut: boolean;
  error: string | null;
  gpuBytesIncludingMipmaps: number;
  loadDurationMs: number | null;
}

let sharedPackedAtlas: THREE.Texture | null = null;
let loadPromise: Promise<"active" | "fallback"> | null = null;
let status: CurvedBluestoneTextureStatus = "unstarted";
let fetchStarts = 0;
let decodeCompletions = 0;
let timedOut = false;
let loadError: string | null = null;
const activeUniform = { value: 0 };
const TIMEOUT_MS = 2500;
let loadDurationMs: number | null = null;

function updateActiveUniform(): void {
  activeUniform.value = status === "active" ? 1 : 0;
}

export function curvedBluestoneTextureStatus(): CurvedBluestoneTextureStatus {
  return status;
}

export function curvedBluestoneTextureActiveUniform(): { value: number } {
  return activeUniform;
}

export function curvedBluestoneTextureDiagnostics(): CurvedBluestoneTextureDiagnostics {
  return {
    status,
    fetchStarts,
    decodeCompletions,
    timeoutMs: TIMEOUT_MS,
    timedOut,
    error: loadError,
    gpuBytesIncludingMipmaps: CURVED_BLUESTONE_ATLAS_GPU_BYTES_WITH_MIPS,
    loadDurationMs,
  };
}

function configureAtlasTexture(texture: THREE.Texture): void {
  texture.name = CURVED_BLUESTONE_TEXTURE_NAME;
  // One texture carries neutral-encoded linear data residuals: RGB is final
  // multiplicative albedo modulation and alpha is signed scalar microrelief/
  // occlusion/roughness. It is not display color and must not be color-managed.
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  // Isotropic mipmapped filtering is deliberate in this strict repeated-frame
  // lane: the donor residual is low-frequency joint-free mineral structure, so
  // close walking pixels remain legible through magnification/mip selection
  // without paying multi-tap anisotropic filtering; this also suppresses crawl.
  texture.anisotropy = 1;
}

function nodeTexturePlaceholder(): THREE.Texture {
  const placeholder = new THREE.Texture();
  placeholder.name = `${CURVED_BLUESTONE_TEXTURE_NAME}-node-placeholder`;
  return placeholder;
}

/** Start one bounded atomic curved-bluestone atlas decode. World boot awaits the
 * promise before reveal. Timeout/error is a permanent procedural fallback for
 * the session: no late activation and no walking-scale texture pop-in. */
export function preloadCurvedBluestoneTexture(): Promise<"active" | "fallback"> {
  if (!("window" in globalThis)) return Promise.resolve("fallback");
  if (loadPromise) return loadPromise;
  status = "loading";
  timedOut = false;
  loadError = null;
  updateActiveUniform();
  fetchStarts += 1;
  const texture = new THREE.Texture();
  configureAtlasTexture(texture);
  sharedPackedAtlas = texture;
  const startedAt = globalThis.performance?.now?.() ?? 0;
  const decode = (async (): Promise<"active" | "fallback"> => {
    const createBitmap = (globalThis as { createImageBitmap?: (image: Blob, options?: { colorSpaceConversion?: string; premultiplyAlpha?: string }) => Promise<unknown> }).createImageBitmap;
    if (typeof globalThis.fetch !== "function" || typeof createBitmap !== "function") {
      throw new Error("ImageBitmap curved-bluestone atlas decode is unavailable");
    }
    const response = await globalThis.fetch(CURVED_BLUESTONE_TEXTURE_PATH, { cache: "force-cache" });
    if (!response.ok) throw new Error(`Unable to load ${CURVED_BLUESTONE_TEXTURE_PATH}: HTTP ${response.status}`);
    const bytes = await response.blob();
    const bitmap = await createBitmap(bytes, {
      colorSpaceConversion: "none",
      premultiplyAlpha: "none",
    });
    decodeCompletions += 1;
    loadDurationMs = Number(((globalThis.performance?.now?.() ?? startedAt) - startedAt).toFixed(2));
    if (timedOut) {
      (bitmap as { close?: () => void }).close?.();
      return "fallback";
    }
    texture.image = bitmap as never;
    texture.needsUpdate = true;
    return "active";
  })();
  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<"fallback">((resolve) => {
    timeoutHandle = globalThis.setTimeout(() => {
      timedOut = true;
      resolve("fallback");
    }, TIMEOUT_MS);
  });
  const clearDecodeTimeout = () => {
    if (timeoutHandle !== null) clearTimeout(timeoutHandle);
  };
  const bounded = Promise.race([
    decode.then(
      (result) => {
        clearDecodeTimeout();
        return result;
      },
      (error) => {
        clearDecodeTimeout();
        throw error;
      },
    ),
    timeoutPromise,
  ]);
  loadPromise = bounded.then((nextStatus) => {
    status = nextStatus;
    updateActiveUniform();
    return nextStatus;
  }).catch((error) => {
    status = "fallback";
    loadError = error instanceof Error ? error.message : String(error);
    updateActiveUniform();
    return "fallback" as const;
  });
  return loadPromise;
}

export function curvedBluestonePackedAtlasTexture(): THREE.Texture {
  if (!sharedPackedAtlas) {
    if ("window" in globalThis) void preloadCurvedBluestoneTexture();
    if (!sharedPackedAtlas) sharedPackedAtlas = nodeTexturePlaceholder();
  }
  return sharedPackedAtlas;
}

/** TypeScript twin of the shader's deterministic lattice-owned variant
 * permutation. Sixteen consecutive chainage units occupy all variants once;
 * adjacent identical chainage runs are impossible by construction. */
export function curvedBluestoneVariantIndex(unitIndex: number, rowIndex: number): number {
  return ((Math.floor(unitIndex) * 5 + Math.floor(rowIndex) * 7) % 16 + 16) % 16;
}
