import * as THREE from "three";

export const TURF_MICROTEXTURE_PATH = "/assets/textures/turf/grass001-microresidual-atlas.webp";
export const TURF_MICROTEXTURE_NAME = "ambientcg-grass001-turf-microresidual-atlas-v1";
export const TURF_MICROTEXTURE_ATLAS_WIDTH = 512;
export const TURF_MICROTEXTURE_ATLAS_HEIGHT = 512;
export const TURF_MICROTEXTURE_ATLAS_GPU_BYTES_WITH_MIPS = Math.round(TURF_MICROTEXTURE_ATLAS_WIDTH * TURF_MICROTEXTURE_ATLAS_HEIGHT * 4 * 4 / 3);
export const TURF_MICROTEXTURE_PHYSICAL_TILE_METERS = 1.4;
export const TURF_MICROTEXTURE_MAX_SHADER_READS_PER_FRAGMENT = 2;

export type TurfMicrotextureStatus = "unstarted" | "loading" | "active" | "fallback";

export interface TurfMicrotextureDiagnostics {
  status: TurfMicrotextureStatus;
  fetchStarts: number;
  decodeCompletions: number;
  timeoutMs: number;
  timedOut: boolean;
  error: string | null;
  gpuBytesIncludingMipmaps: number;
  loadDurationMs: number | null;
  localPath: string;
  maximumShaderReadsPerFragment: number;
  activeUniformValue: number;
}

let sharedAtlas: THREE.Texture | null = null;
let loadPromise: Promise<"active" | "fallback"> | null = null;
let status: TurfMicrotextureStatus = "unstarted";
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

export function turfMicrotextureStatus(): TurfMicrotextureStatus {
  return status;
}

export function turfMicrotextureActiveUniform(): { value: number } {
  return activeUniform;
}

export function turfMicrotextureDiagnostics(): TurfMicrotextureDiagnostics {
  return {
    status,
    fetchStarts,
    decodeCompletions,
    timeoutMs: TIMEOUT_MS,
    timedOut,
    error: loadError,
    gpuBytesIncludingMipmaps: TURF_MICROTEXTURE_ATLAS_GPU_BYTES_WITH_MIPS,
    loadDurationMs,
    localPath: TURF_MICROTEXTURE_PATH,
    maximumShaderReadsPerFragment: TURF_MICROTEXTURE_MAX_SHADER_READS_PER_FRAGMENT,
    activeUniformValue: activeUniform.value,
  };
}

function configureAtlasTexture(texture: THREE.Texture): void {
  texture.name = TURF_MICROTEXTURE_NAME;
  // RGB are signed zero-mean physical luminance residual ratios and alpha is
  // signed green chroma residual, not color. Keep every byte linear/unconverted.
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
}

function nodeTexturePlaceholder(): THREE.Texture {
  const placeholder = new THREE.Texture();
  placeholder.name = `${TURF_MICROTEXTURE_NAME}-node-placeholder`;
  return placeholder;
}

/** Start one bounded atomic turf-atlas decode. The owner is permanent once the
 * bounded interval resolves: timeout/error keeps the active uniform zero and a
 * late decode is closed rather than activating after reveal. */
export function preloadTurfMicrotexture(): Promise<"active" | "fallback"> {
  if (!("window" in globalThis)) return Promise.resolve("fallback");
  if (loadPromise) return loadPromise;
  status = "loading";
  timedOut = false;
  loadError = null;
  updateActiveUniform();
  fetchStarts += 1;
  const texture = new THREE.Texture();
  configureAtlasTexture(texture);
  sharedAtlas = texture;
  const startedAt = globalThis.performance?.now?.() ?? 0;
  const decode = (async (): Promise<"active" | "fallback"> => {
    const createBitmap = (globalThis as { createImageBitmap?: (image: Blob, options?: { colorSpaceConversion?: string; premultiplyAlpha?: string }) => Promise<unknown> }).createImageBitmap;
    if (typeof globalThis.fetch !== "function" || typeof createBitmap !== "function") {
      throw new Error("ImageBitmap turf microtexture decode is unavailable");
    }
    const response = await globalThis.fetch(TURF_MICROTEXTURE_PATH, { cache: "force-cache" });
    if (!response.ok) throw new Error(`Unable to load ${TURF_MICROTEXTURE_PATH}: HTTP ${response.status}`);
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

export function turfMicrotextureAtlasTexture(): THREE.Texture {
  // Runtime boot owns the first fetch through preloadTurfMicrotexture(). This
  // accessor deliberately never lazy-starts a network decode: if a non-browser
  // unit test or an incorrect boot path constructs materials first, the shader
  // receives an inert placeholder and the active uniform remains zero rather
  // than popping texture detail in after reveal.
  if (!sharedAtlas) sharedAtlas = nodeTexturePlaceholder();
  return sharedAtlas;
}

// Explicit opt-in proof diagnostics. This does not start loading or alter
// runtime behavior; it only exposes the same owner diagnostics the material
// proof harness needs to distinguish inactive-atlas evidence from weak-response
// evidence without editing unrelated engine/boot files.
if ("window" in globalThis && new URLSearchParams((globalThis as { location?: { search?: string } }).location?.search ?? "").has("uvaTurfMicrotextureDiagnostics")) {
  (globalThis as { __UVA_TURF_MICROTEXTURE_DIAGNOSTICS__?: () => TurfMicrotextureDiagnostics }).__UVA_TURF_MICROTEXTURE_DIAGNOSTICS__ = turfMicrotextureDiagnostics;
}
