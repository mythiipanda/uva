import * as THREE from "three";

export type BlobShadowShape = "disc" | "humanoid";

export interface BlobShadows {
  readonly object: THREE.InstancedMesh;
  begin(): void;
  add(x: number, z: number, radius: number, groundY?: number, heading?: number, shape?: BlobShadowShape): void;
  commit(): void;
  dispose(): void;
}

const BLOB_Y = 0.12;
const TEXTURE_SIZE = 64;

let sharedTexture: THREE.DataTexture | null = null;

function smooth01(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function discMask(x: number, z: number): number {
  const fall = Math.max(0, 1 - Math.hypot(x, z));
  return smooth01(fall);
}

function humanoidMask(x: number, z: number): number {
  // Ambient contact is compact and centered rather than a sun-cast silhouette.
  // A tight elliptical core follows shoe/body facing, while a broader elliptical
  // skirt keeps every isoline soft and rounded rather than a rectangle or decal.
  const outerDistance = Math.hypot(x / 0.5, z / 0.95);
  const outer = smooth01(1 - outerDistance);
  const coreDistance = Math.hypot(x / 0.3, z / 0.55);
  const core = smooth01(1 - coreDistance);
  return Math.min(1, outer * 0.3 + core * 0.72);
}

/**
 * The shared 64x64 footprint table keeps both mover classes in one texture:
 * alpha is the orientation-aware humanoid occlusion mask and green is the
 * radially symmetric disc/vehicle fallback. The single instanced material
 * selects a channel per instance, so human orientation adds no draw call,
 * texture, geometry, material, or render target.
 */
function blobTexture(): THREE.DataTexture {
  if (sharedTexture) return sharedTexture;
  const size = TEXTURE_SIZE;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const lx = ((x + 0.5) / size - 0.5) * 2;
      const lz = ((y + 0.5) / size - 0.5) * 2;
      const humanoid = Math.round(255 * humanoidMask(lx, lz));
      const disc = Math.round(255 * discMask(lx, lz));
      const offset = (y * size + x) * 4;
      data[offset] = 0;
      data[offset + 1] = disc;
      data[offset + 2] = 0;
      data[offset + 3] = humanoid;
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.needsUpdate = true;
  texture.name = "blob-shadow-contact-masks";
  sharedTexture = texture;
  return texture;
}

/**
 * Soft ground blobs for dynamic movers (avatar, NPCs, discs). The sun's
 * shadow map is baked once, so anything that moves must not cast into it;
 * a single instanced quad batch keeps movers grounded for one draw call.
 */
export function createBlobShadows(capacity = 128): BlobShadows {
  const geometry = new THREE.PlaneGeometry(2, 2);
  geometry.rotateX(-Math.PI / 2);
  // Explicit per-instance mask selection. This is the one bounded memory cost:
  // capacity floats (768 bytes at the production capacity of 192), updated
  // alongside the existing dynamic instance-matrix batch with no per-frame
  // allocation and no additional geometry/mesh/material/texture/draw call.
  const shapeAttribute = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
  shapeAttribute.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("blobShape", shapeAttribute);
  const material = new THREE.MeshBasicMaterial({
    color: 0x000000,
    map: blobTexture(),
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float blobShape;\nvarying float vBlobShape;")
      .replace("#include <begin_vertex>", "vBlobShape = blobShape;\n#include <begin_vertex>");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vBlobShape;")
      .replace(
        "#include <map_fragment>",
        `#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D( map, vMapUv );
  float blobContactMask = mix( sampledDiffuseColor.g, sampledDiffuseColor.a, step( 0.5, vBlobShape ) );
  diffuseColor.a *= blobContactMask;
#endif`,
      );
  };
  material.customProgramCacheKey = () => "uva-contact-blob-shadow-v1";
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.name = "blob-shadows";
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;

  const matrix = new THREE.Matrix4();
  const scale = new THREE.Vector3();
  let cursor = 0;

  return {
    object: mesh,
    begin() {
      cursor = 0;
    },
    add(x: number, z: number, radius: number, groundY = 0, heading = 0, shape: BlobShadowShape = "disc") {
      if (cursor >= capacity) return;
      matrix.makeRotationY(heading);
      scale.set(radius, 1, radius);
      matrix.scale(scale);
      matrix.setPosition(x, groundY + BLOB_Y, z);
      mesh.setMatrixAt(cursor, matrix);
      shapeAttribute.setX(cursor, shape === "humanoid" ? 1 : 0);
      cursor += 1;
    },
    commit() {
      mesh.count = cursor;
      if (cursor > 0) {
        mesh.instanceMatrix.needsUpdate = true;
        shapeAttribute.needsUpdate = true;
      }
    },
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}
