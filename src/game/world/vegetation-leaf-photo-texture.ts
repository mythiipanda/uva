import * as THREE from "three";

export const LEAFSET027_TEXTURE_PATH = "/assets/textures/vegetation/leafset027-cluster/leafset027-cluster-atlas.webp";
export const LEAFSET027_TEXTURE_NAME = "ambientcg-leafset027-cluster-atlas-v1";
export const LEAFSET027_ATLAS_SIZE = 512;
export const LEAFSET027_GPU_BYTES_WITH_MIPS = 1_398_101;
export const LEAFSET027_VARIANT_COUNT = 4;

export type Leafset027TextureStatus = "unstarted" | "loading" | "active" | "fallback";

export interface Leafset027TextureDiagnostics {
  status: Leafset027TextureStatus;
  fetchStarts: number;
  decodeCompletions: number;
  timeoutMs: number;
  timedOut: boolean;
  error: string | null;
  gpuBytesIncludingMipmaps: number;
  networkPayloadBytes: number | null;
  loadDurationMs: number | null;
}

let sharedAtlas: THREE.Texture | null = null;
let loadPromise: Promise<"active" | "fallback"> | null = null;
let status: Leafset027TextureStatus = "unstarted";
let fetchStarts = 0;
let decodeCompletions = 0;
let timedOut = false;
let loadError: string | null = null;
let loadDurationMs: number | null = null;
const activeUniform = { value: 0 };
const TIMEOUT_MS = 2500;
let networkPayloadBytes: number | null = null;

function updateActiveUniform(): void {
  activeUniform.value = status === "active" ? 1 : 0;
}

export function leafset027TextureActiveUniform(): { value: number } {
  return activeUniform;
}

export function leafset027TextureDiagnostics(): Leafset027TextureDiagnostics {
  return {
    status,
    fetchStarts,
    decodeCompletions,
    timeoutMs: TIMEOUT_MS,
    timedOut,
    error: loadError,
    gpuBytesIncludingMipmaps: LEAFSET027_GPU_BYTES_WITH_MIPS,
    networkPayloadBytes,
    loadDurationMs,
  };
}

function configureAtlasTexture(texture: THREE.Texture): void {
  texture.name = LEAFSET027_TEXTURE_NAME;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
}

function nodeTexturePlaceholder(): THREE.Texture {
  const placeholder = new THREE.Texture();
  placeholder.name = `${LEAFSET027_TEXTURE_NAME}-node-placeholder`;
  configureAtlasTexture(placeholder);
  return placeholder;
}

/** Starts the single bounded atomic LeafSet027 atlas fetch/decode. The world
 * runtime awaits this before reveal. If the bounded window or decode fails,
 * the photographic pilot uniform remains permanently inactive for the session
 * and the procedural canopy already present is the fallback; a late bitmap is
 * closed rather than causing visible pop-in. */
export function preloadLeafset027Texture(): Promise<"active" | "fallback"> {
  if (!("window" in globalThis)) return Promise.resolve("fallback");
  // Proof harnesses use this explicit query escape to render the inherited
  // procedural base in the same build/process discipline. Normal user loads
  // have no toggle and always attempt the bounded atomic preload.
  if (new URLSearchParams(globalThis.location?.search ?? "").get("uvaLeafsetPhoto") === "0") {
    status = "fallback";
    updateActiveUniform();
    loadPromise = Promise.resolve("fallback" as const);
    return loadPromise;
  }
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
      throw new Error("ImageBitmap LeafSet027 atlas decode is unavailable");
    }
    const response = await globalThis.fetch(LEAFSET027_TEXTURE_PATH, { cache: "force-cache" });
    if (!response.ok) throw new Error(`Unable to load ${LEAFSET027_TEXTURE_PATH}: HTTP ${response.status}`);
    const bytes = await response.blob();
    networkPayloadBytes = bytes.size;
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

export function leafset027ClusterAtlasTexture(): THREE.Texture {
  if (!sharedAtlas) {
    if ("window" in globalThis) void preloadLeafset027Texture();
    if (!sharedAtlas) sharedAtlas = nodeTexturePlaceholder();
  }
  return sharedAtlas;
}
