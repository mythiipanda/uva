import * as THREE from "three";

export interface BlobShadows {
  readonly object: THREE.InstancedMesh;
  begin(): void;
  add(x: number, z: number, radius: number, groundY?: number): void;
  commit(): void;
  dispose(): void;
}

const BLOB_Y = 0.12;
const TEXTURE_SIZE = 64;

let sharedTexture: THREE.DataTexture | null = null;

function blobTexture(): THREE.DataTexture {
  if (sharedTexture) return sharedTexture;
  const size = TEXTURE_SIZE;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = (x + 0.5) / size - 0.5;
      const dy = (y + 0.5) / size - 0.5;
      const fall = Math.max(0, 1 - Math.hypot(dx, dy) * 2);
      const alpha = Math.round(255 * fall * fall * (3 - 2 * fall));
      data[(y * size + x) * 4 + 3] = alpha;
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.needsUpdate = true;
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
  const material = new THREE.MeshBasicMaterial({
    map: blobTexture(),
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.name = "blob-shadows";
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;

  const matrix = new THREE.Matrix4();
  let cursor = 0;

  return {
    object: mesh,
    begin() {
      cursor = 0;
    },
    add(x: number, z: number, radius: number, groundY = 0) {
      if (cursor >= capacity) return;
      matrix.makeScale(radius, 1, radius);
      matrix.setPosition(x, groundY + BLOB_Y, z);
      mesh.setMatrixAt(cursor, matrix);
      cursor += 1;
    },
    commit() {
      mesh.count = cursor;
      if (cursor > 0) mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}
