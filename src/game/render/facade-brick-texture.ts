import * as THREE from "three";

export const FACADE_BRICK_TEXTURE_PATH = "/assets/textures/facade/red-brick/red-brick-packed-atlas.webp";
export const FACADE_BRICK_TEXTURE_NAME = "polyhaven-red-brick-facade-packed-atlas-v1";
export const FACADE_BRICK_ATLAS_WIDTH = 1024;
export const FACADE_BRICK_ATLAS_HEIGHT = 256;
export const FACADE_BRICK_ATLAS_GPU_BYTES_WITH_MIPS = Math.round(FACADE_BRICK_ATLAS_WIDTH * FACADE_BRICK_ATLAS_HEIGHT * 4 * 4 / 3);
export const FACADE_BRICK_VARIANT_COUNT = 16;

export type FacadeBrickTextureStatus = "unstarted" | "loading" | "active" | "fallback";

export interface FacadeBrickTextureDiagnostics {
  status: FacadeBrickTextureStatus;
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
let status: FacadeBrickTextureStatus = "unstarted";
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

export function facadeBrickTextureStatus(): FacadeBrickTextureStatus {
  return status;
}

export function facadeBrickTextureActiveUniform(): { value: number } {
  return activeUniform;
}

export function facadeBrickTextureDiagnostics(): FacadeBrickTextureDiagnostics {
  return {
    status,
    fetchStarts,
    decodeCompletions,
    timeoutMs: TIMEOUT_MS,
    timedOut,
    error: loadError,
    gpuBytesIncludingMipmaps: FACADE_BRICK_ATLAS_GPU_BYTES_WITH_MIPS,
    loadDurationMs,
  };
}

function configureAtlasTexture(texture: THREE.Texture): void {
  texture.name = FACADE_BRICK_TEXTURE_NAME;
  // One texture carries sRGB albedo bytes beside linear normal/AO/roughness
  // bytes.  It therefore remains NoColorSpace; the solid shader manually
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
  placeholder.name = `${FACADE_BRICK_TEXTURE_NAME}-node-placeholder`;
  return placeholder;
}

/** Start one bounded atomic facade-atlas decode.  The texture object itself is
 * created only after the bounded bitmap decode, while the world boot path awaits
 * this promise before reveal; if loading fails or exceeds the bounded
 * boot window the active uniform remains zero and the procedural material is
 * already complete, with no later texture pop-in. */
export function preloadFacadeBrickTexture(): Promise<"active" | "fallback"> {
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
  // Decode through fetch/createImageBitmap rather than HTMLImage.decode.  The
  // latter can sit behind the heavily parallel worker-construction main thread
  // for longer than the bounded boot window even when the small local WebP
  // network fetch itself takes only milliseconds. ImageBitmap decoding is the
  // narrow atomic primitive this owner needs: exactly one fetch, one decode,
  // and no document-dependent image element.
  const decode = (async (): Promise<"active" | "fallback"> => {
    const createBitmap = (globalThis as { createImageBitmap?: (image: Blob, options?: { colorSpaceConversion?: string; premultiplyAlpha?: string }) => Promise<unknown> }).createImageBitmap;
    if (typeof globalThis.fetch !== "function" || typeof createBitmap !== "function") {
      throw new Error("ImageBitmap facade atlas decode is unavailable");
    }
    const response = await globalThis.fetch(FACADE_BRICK_TEXTURE_PATH, { cache: "force-cache" });
    if (!response.ok) throw new Error(`Unable to load ${FACADE_BRICK_TEXTURE_PATH}: HTTP ${response.status}`);
    const bytes = await response.blob();
    const bitmap = await createBitmap(bytes, {
      colorSpaceConversion: "none",
      premultiplyAlpha: "none",
    });
    decodeCompletions += 1;
    loadDurationMs = Number(((globalThis.performance?.now?.() ?? startedAt) - startedAt).toFixed(2));
    // If the bounded boot path already fell back, keep the procedural owner
    // permanent for this session. Activating a late texture here would be the
    // hidden asynchronous pop-in this loader exists to prevent.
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

export function facadeBrickPackedAtlasTexture(): THREE.Texture {
  if (!sharedPackedAtlas) {
    if ("window" in globalThis) void preloadFacadeBrickTexture();
    if (!sharedPackedAtlas) sharedPackedAtlas = nodeTexturePlaceholder();
  }
  return sharedPackedAtlas;
}

/** TypeScript twin of the shader's bounded anti-repetition permutation.  For
 * any fixed facade offset, sixteen consecutive units in a course occupy all
 * sixteen donor interiors exactly once; adjacent horizontal repeats are
 * impossible and vertical repeats cannot form runs because row stride 7 is
 * coprime with 16. */
export function facadeBrickVariantIndex(unitIndex: number, courseIndex: number, facadeVariantOffset = 0): number {
  return ((Math.floor(unitIndex) * 5 + Math.floor(courseIndex) * 7 + Math.floor(facadeVariantOffset)) % 16 + 16) % 16;
}
