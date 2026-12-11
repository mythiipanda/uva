import * as THREE from "three";

export const CENTRAL_PAVER_TEXTURE_PATH = "/assets/textures/paving/central-unit-paver/central-unit-paver-packed-atlas.webp";
export const CENTRAL_PAVER_TEXTURE_NAME = "polyhaven-stone-pavers-central-unit-packed-atlas-v1";
export const CENTRAL_PAVER_ATLAS_WIDTH = 1024;
export const CENTRAL_PAVER_ATLAS_HEIGHT = 256;
export const CENTRAL_PAVER_ATLAS_GPU_BYTES_WITH_MIPS = Math.round(CENTRAL_PAVER_ATLAS_WIDTH * CENTRAL_PAVER_ATLAS_HEIGHT * 4 * 4 / 3);
export const CENTRAL_PAVER_VARIANT_COUNT = 16;

export type CentralPaverTextureStatus = "unstarted" | "loading" | "active" | "fallback";

export interface CentralPaverTextureDiagnostics {
  status: CentralPaverTextureStatus;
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
let status: CentralPaverTextureStatus = "unstarted";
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

export function centralPaverTextureStatus(): CentralPaverTextureStatus {
  return status;
}

export function centralPaverTextureActiveUniform(): { value: number } {
  return activeUniform;
}

export function centralPaverTextureDiagnostics(): CentralPaverTextureDiagnostics {
  return {
    status,
    fetchStarts,
    decodeCompletions,
    timeoutMs: TIMEOUT_MS,
    timedOut,
    error: loadError,
    gpuBytesIncludingMipmaps: CENTRAL_PAVER_ATLAS_GPU_BYTES_WITH_MIPS,
    loadDurationMs,
  };
}

function configureAtlasTexture(texture: THREE.Texture): void {
  texture.name = CENTRAL_PAVER_TEXTURE_NAME;
  // One texture carries sRGB albedo bytes beside linear normal/AO/roughness
  // bytes. It therefore remains NoColorSpace; the solid shader manually
  // decodes only the left-half albedo sample.
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
}

function nodeTexturePlaceholder(): THREE.Texture {
  const placeholder = new THREE.Texture();
  placeholder.name = `${CENTRAL_PAVER_TEXTURE_NAME}-node-placeholder`;
  return placeholder;
}

/** Start one bounded atomic central-paver atlas decode. World boot awaits the
 * promise before reveal. Timeout/error is a permanent procedural fallback for
 * the session: no late activation and no walking-scale texture pop-in. */
export function preloadCentralPaverTexture(): Promise<"active" | "fallback"> {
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
      throw new Error("ImageBitmap central-paver atlas decode is unavailable");
    }
    const response = await globalThis.fetch(CENTRAL_PAVER_TEXTURE_PATH, { cache: "force-cache" });
    if (!response.ok) throw new Error(`Unable to load ${CENTRAL_PAVER_TEXTURE_PATH}: HTTP ${response.status}`);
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

export function centralPaverPackedAtlasTexture(): THREE.Texture {
  if (!sharedPackedAtlas) {
    if ("window" in globalThis) void preloadCentralPaverTexture();
    if (!sharedPackedAtlas) sharedPackedAtlas = nodeTexturePlaceholder();
  }
  return sharedPackedAtlas;
}

/** TypeScript twin of the shader's deterministic lattice-owned variant
 * permutation. Sixteen consecutive chainage units occupy all variants once;
 * adjacent identical chainage runs are impossible by construction. */
export function centralPaverVariantIndex(unitIndex: number, rowIndex: number): number {
  return ((Math.floor(unitIndex) * 5 + Math.floor(rowIndex) * 7) % 16 + 16) % 16;
}
