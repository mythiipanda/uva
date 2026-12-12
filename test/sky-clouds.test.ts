import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { CLOUD_PANORAMA_GPU_BYTES_WITH_MIPS, CLOUD_PANORAMA_HEIGHT, CLOUD_PANORAMA_WIDTH, SkyRig, createCloudPanoramaTexture } from "@/game/world/sky";
import { QUALITY_PROFILES } from "@/game/render/quality";

describe("panoramic sky-integrated clouds", () => {
  it("retires the camera-facing cloud billboard mesh and keeps only the dome as sky geometry", () => {
    const rig = new SkyRig();
    expect(rig.group.getObjectByName("clouds")).toBeUndefined();
    let meshCount = 0;
    rig.group.traverse((object) => {
      if (object instanceof THREE.Mesh) meshCount += 1;
    });
    expect(meshCount).toBe(1);
    rig.dispose();
  });

  it("generates a deterministic compact seamless panorama inside the GPU and startup budgets", () => {
    const started = performance.now();
    const first = createCloudPanoramaTexture();
    const generationMs = performance.now() - started;
    expect(CLOUD_PANORAMA_WIDTH).toBe(64);
    expect(CLOUD_PANORAMA_HEIGHT).toBe(16);
    expect(first.image.width).toBe(64);
    expect(first.image.height).toBe(16);
    const firstData = first.image.data as Uint8Array;
    const secondDataProbe = createCloudPanoramaTexture();
    const secondData = secondDataProbe.image.data as Uint8Array;
    expect(firstData.byteLength).toBe(64 * 16 * 4);
    const mipBytes = Math.ceil((64 * 16 * 4 * 4) / 3);
    expect(mipBytes).toBeLessThanOrEqual(384 * 1024);
    expect(CLOUD_PANORAMA_GPU_BYTES_WITH_MIPS).toBe(5468);
    expect(generationMs).toBeLessThanOrEqual(4);

    expect(Array.from(firstData.slice(0, 256))).toEqual(Array.from(secondData.slice(0, 256)));
    expect(first.wrapS).toBe(THREE.RepeatWrapping);
    expect(first.minFilter).toBe(THREE.LinearMipmapLinearFilter);
    let seamError = 0;
    for (let y = 0; y < CLOUD_PANORAMA_HEIGHT; y += 1) {
      seamError += Math.abs(firstData[y * CLOUD_PANORAMA_WIDTH * 4]! - firstData[(y * CLOUD_PANORAMA_WIDTH + CLOUD_PANORAMA_WIDTH - 1) * 4]!) / 255;
    }
    expect(seamError / CLOUD_PANORAMA_HEIGHT).toBeLessThan(0.08);
    first.dispose();
    secondDataProbe.dispose();
  });

  it("uses one dome texture read and derives cloud color from sky/sun/night uniforms", () => {
    const rig = new SkyRig();
    const dome = rig.group.getObjectByName("sky-dome") as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    const shader = dome.material.fragmentShader;
    expect(shader).toContain("cloudPanorama");
    expect(shader.match(/texture\(cloudPanorama/g)).toHaveLength(1);
    expect(shader).toContain("topColor");
    expect(shader).toContain("midColor");
    expect(shader).toContain("horizonSunColor");
    expect(shader).toContain("cloudVisibility");
    expect(shader).not.toContain("puff(");
    expect(dome.material.uniforms.cloudPanorama?.value).toBeInstanceOf(THREE.DataTexture);
    rig.dispose();
  });

  it("fully removes cloud contribution on low quality while preserving medium/high", () => {
    const rig = new SkyRig();
    const dome = rig.group.getObjectByName("sky-dome") as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    const visibility = dome.material.uniforms.cloudVisibility!;
    expect(QUALITY_PROFILES.low.clouds).toBe(false);
    rig.setQuality("medium");
    rig.setTimeOfDay(12);
    expect(visibility.value).toBeGreaterThan(0.3);
    rig.setQuality("low");
    expect(visibility.value).toBe(0);
    rig.setQuality("high");
    rig.setTimeOfDay(0);
    expect(visibility.value).toBeGreaterThan(0);
    expect(visibility.value).toBeLessThan(0.1);
    rig.dispose();
  });
});
