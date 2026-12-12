import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createBlobShadows } from "../src/game/render/blobShadow";

const SIZE = 64;

function textureData(mesh: THREE.InstancedMesh): Uint8Array {
  const material = mesh.material as THREE.MeshBasicMaterial;
  const texture = material.map as THREE.DataTexture;
  return texture.image.data as Uint8Array;
}

function maskAt(data: Uint8Array, x: number, z: number, channel: 0 | 1 | 3): number {
  const ix = Math.max(0, Math.min(SIZE - 1, Math.round((x / 2 + 0.5) * SIZE - 0.5)));
  const iy = Math.max(0, Math.min(SIZE - 1, Math.round((z / 2 + 0.5) * SIZE - 0.5)));
  return (data[(iy * SIZE + ix) * 4 + channel] ?? 0) / 255;
}

describe("blob shadow contact footprint", () => {
  it("keeps the shared table at 64x64 with anisotropic humanoid alpha and radial disc fallback", () => {
    const blobs = createBlobShadows(2);
    const material = blobs.object.material as THREE.MeshBasicMaterial;
    const texture = material.map as THREE.DataTexture;
    expect(texture.image.width).toBe(SIZE);
    expect(texture.image.height).toBe(SIZE);
    expect(blobs.object.count).toBe(0);
    expect((blobs.object.geometry as THREE.BufferGeometry).getAttribute("blobShape").itemSize).toBe(1);

    const data = textureData(blobs.object);
    const alphaAt = (x: number, z: number) => maskAt(data, x, z, 3);
    const discAt = (x: number, z: number) => maskAt(data, x, z, 1);

    // Humanoid contact is deliberately elongated along local body forward/back.
    expect(alphaAt(0, 0.4)).toBeGreaterThan(alphaAt(0.4, 0) + 0.22);
    expect(alphaAt(0, 0.45)).toBeGreaterThan(alphaAt(0.45, 0) + 0.18);

    // The tight core is dense at the center, with a soft nonzero bounded skirt.
    expect(alphaAt(0, 0)).toBeGreaterThan(0.98);
    expect(alphaAt(0.2, 0)).toBeLessThan(alphaAt(0, 0));
    expect(alphaAt(0, 0.7)).toBeGreaterThan(0.02);
    expect(alphaAt(0, 0.7)).toBeLessThan(0.25);

    // No alpha reaches the outer texel boundary, so clamped sampling cannot
    // produce a hard quad edge or rectangle shimmer at distance.
    for (let i = 0; i < SIZE; i += 1) {
      const boundaryPixels: Array<readonly [number, number]> = [[i, 0], [i, SIZE - 1], [0, i], [SIZE - 1, i]];
      for (const [x, y] of boundaryPixels) {
        expect(data[(y * SIZE + x) * 4 + 3] ?? 0).toBe(0);
        expect(data[(y * SIZE + x) * 4 + 1] ?? 0).toBe(0);
      }
    }

    // The green fallback remains the old radially symmetric mover/disc mask.
    const discSamples: Array<readonly [number, number]> = [[0.18, 0.31], [0.47, -0.2], [-0.34, 0.43]];
    for (const [x, z] of discSamples) {
      expect(discAt(x, z)).toBeCloseTo(discAt(z, x), 5);
      expect(discAt(x, z)).toBeCloseTo(discAt(-x, -z), 5);
    }
    expect(discAt(0, 0)).toBeGreaterThan(0.98);
    blobs.dispose();
  });

  it("selects disc or humanoid masks through a bounded explicit instance attribute", () => {
    const blobs = createBlobShadows(3);
    const shape = (blobs.object.geometry as THREE.BufferGeometry).getAttribute("blobShape") as THREE.InstancedBufferAttribute;
    blobs.begin();
    blobs.add(0, 0, 0.4, 0, Math.PI / 3, "humanoid");
    blobs.add(2, 0, 0.4, 0, 0, "disc");
    blobs.add(4, 0, 0.4);
    blobs.commit();
    expect(shape.getX(0)).toBe(1);
    expect(shape.getX(1)).toBe(0);
    expect(shape.getX(2)).toBe(0);
    expect(shape.array.byteLength).toBe(3 * Float32Array.BYTES_PER_ELEMENT);
    expect(shape.usage).toBe(THREE.DynamicDrawUsage);
    expect(blobs.object.material).toBeInstanceOf(THREE.MeshBasicMaterial);
    expect(Array.isArray(blobs.object.material)).toBe(false);
    blobs.dispose();
  });

  it("rotates humanoid heading in the ground plane while preserving exact centers and scale", () => {
    const blobs = createBlobShadows(3);
    blobs.begin();
    blobs.add(10, -4, 0.6, 1.25, 0, "humanoid");
    blobs.add(10, -4, 0.6, 1.25, Math.PI / 2, "humanoid");
    blobs.add(-2, 7, 0.35, -0.5, Math.PI / 2, "disc");
    blobs.commit();

    const zero = new THREE.Matrix4();
    const quarter = new THREE.Matrix4();
    const disc = new THREE.Matrix4();
    blobs.object.getMatrixAt(0, zero);
    blobs.object.getMatrixAt(1, quarter);
    blobs.object.getMatrixAt(2, disc);
    for (const matrix of [zero, quarter, disc]) {
      const position = new THREE.Vector3().setFromMatrixPosition(matrix);
      expect(position.y).toBeCloseTo((matrix === disc ? -0.5 : 1.25) + 0.12, 6);
    }
    expect(new THREE.Vector3().setFromMatrixPosition(zero).x).toBeCloseTo(10, 6);
    expect(new THREE.Vector3().setFromMatrixPosition(quarter).x).toBeCloseTo(10, 6);
    expect(new THREE.Vector3().setFromMatrixPosition(zero).z).toBeCloseTo(-4, 6);
    expect(new THREE.Vector3().setFromMatrixPosition(quarter).z).toBeCloseTo(-4, 6);

    const xAxisZero = new THREE.Vector3().setFromMatrixColumn(zero, 0).setY(0).normalize();
    const xAxisQuarter = new THREE.Vector3().setFromMatrixColumn(quarter, 0).setY(0).normalize();
    expect(xAxisZero.x).toBeCloseTo(1, 5);
    expect(xAxisZero.z).toBeCloseTo(0, 5);
    expect(xAxisQuarter.x).toBeCloseTo(0, 5);
    expect(Math.abs(xAxisQuarter.z)).toBeCloseTo(1, 5);
    expect(new THREE.Vector3().setFromMatrixColumn(zero, 0).length()).toBeCloseTo(0.6, 5);
    expect(new THREE.Vector3().setFromMatrixColumn(quarter, 2).length()).toBeCloseTo(0.6, 5);

    // Re-adding the same centered state must be bit-stable; there is no
    // translation drift or orientation pop-in when headings repeat.
    blobs.begin();
    blobs.add(10, -4, 0.6, 1.25, Math.PI / 2, "humanoid");
    blobs.commit();
    const repeated = new THREE.Matrix4();
    blobs.object.getMatrixAt(0, repeated);
    expect(repeated.elements).toEqual(quarter.elements);
    blobs.dispose();
  });
});
