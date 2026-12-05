import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { AdaptiveQualityGovernor, initialAutoQuality, QUALITY_PROFILES, rendererLightingSettings } from "../src/game/render/quality";
import { ATMOSPHERE_UNIFORMS } from "../src/game/render/materials";
import { migratePersistedSlice } from "../src/lib/persistence";
import { SkyRig } from "../src/game/world/sky";
import { buildVegetation } from "../src/game/world/vegetation";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";

function runFrames(governor: AdaptiveQualityGovernor, count: number, frameMs: number): number {
  let actions = 0;
  for (let i = 0; i < count; i += 1) {
    if (governor.update(frameMs, frameMs)) actions += 1;
  }
  return actions;
}

function treeWorld() {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: -120, minZ: -120, maxX: 120, maxZ: 120 };
  for (let i = 0; i < 36; i += 1) {
    world.points.push({
      id: `tree-${i}`,
      position: [(i % 6) * 5 - 15, Math.floor(i / 6) * 5 - 10],
      kind: "tree",
    });
  }
  return world;
}

function coverWorld() {
  const world = treeWorld();
  world.areas.push({
    id: "quad",
    outline: [[-80, -80], [80, -80], [80, 80], [-80, 80]],
    kind: "grass",
  });
  return world;
}

function instancedByName(root: THREE.Group, name: string): THREE.InstancedMesh[] {
  const meshes: THREE.InstancedMesh[] = [];
  root.traverse((object) => {
    if (object.name === name && object instanceof THREE.InstancedMesh) meshes.push(object);
  });
  return meshes;
}

function instancedByPrefix(root: THREE.Group, prefix: string): THREE.InstancedMesh[] {
  const meshes: THREE.InstancedMesh[] = [];
  root.traverse((object) => {
    if (object.name.startsWith(prefix) && object instanceof THREE.InstancedMesh) meshes.push(object);
  });
  return meshes;
}

describe("quality profiles", () => {
  it("monotonically scale cost while preserving complete low-quality coverage", () => {
    expect(QUALITY_PROFILES.low.pixelRatioCap).toBeLessThan(QUALITY_PROFILES.medium.pixelRatioCap);
    expect(QUALITY_PROFILES.medium.pixelRatioCap).toBeLessThan(QUALITY_PROFILES.high.pixelRatioCap);
    for (const key of ["vegetationDensity", "groundCoverDensity", "vegetationNearDistance", "vegetationMidDistance", "vegetationFarDistance", "groundCoverDistance", "terrainDistanceScale"] as const) {
      expect(QUALITY_PROFILES.low[key]).toBeLessThan(QUALITY_PROFILES.medium[key]);
      expect(QUALITY_PROFILES.medium[key]).toBeLessThan(QUALITY_PROFILES.high[key]);
    }
    expect(QUALITY_PROFILES.low.shadows).toEqual({ enabled: false, mapSize: 512, extent: 150, radius: 1.2, focusStepTexels: 16, focusHysteresisTexels: 4 });
    expect(QUALITY_PROFILES.medium.shadows).toEqual({ enabled: true, mapSize: 1024, extent: 170, radius: 1.65, focusStepTexels: 24, focusHysteresisTexels: 3 });
    expect(QUALITY_PROFILES.high.shadows).toEqual({ enabled: true, mapSize: 2048, extent: 190, radius: 2.2, focusStepTexels: 32, focusHysteresisTexels: 4 });
    expect(QUALITY_PROFILES.high.shadows.radius).toBeGreaterThanOrEqual(2.0);
    expect(QUALITY_PROFILES.high.shadows.radius).toBeLessThanOrEqual(2.5);
    expect(QUALITY_PROFILES.medium.shadows.radius).toBeGreaterThanOrEqual(1.4);
    expect(QUALITY_PROFILES.medium.shadows.radius).toBeLessThanOrEqual(1.9);
    expect((QUALITY_PROFILES.high.shadows.extent * 2) / QUALITY_PROFILES.high.shadows.mapSize).toBeCloseTo(0.185546875, 8);
    expect((QUALITY_PROFILES.medium.shadows.extent * 2) / QUALITY_PROFILES.medium.shadows.mapSize).toBeCloseTo(0.33203125, 8);
    expect(rendererLightingSettings("low")).toEqual({
      shadowsEnabled: false,
      shadowMapSize: 512,
      shadowExtent: 150,
      toneMapping: "none",
      toneMappingExposure: 1,
    });
    expect(rendererLightingSettings("medium")).toEqual({
      shadowsEnabled: true,
      shadowMapSize: 1024,
      shadowExtent: 170,
      toneMapping: "neutral",
      toneMappingExposure: 1,
    });
    expect(rendererLightingSettings("high").shadowMapSize).toBe(2048);
    expect(rendererLightingSettings("high").toneMapping).toBe("neutral");
    expect(QUALITY_PROFILES.low.surfaceDetail).toBe(0);
    expect(QUALITY_PROFILES.low.surfaceDetail).toBeLessThan(QUALITY_PROFILES.medium.surfaceDetail);
    expect(QUALITY_PROFILES.medium.surfaceDetail).toBeLessThan(QUALITY_PROFILES.high.surfaceDetail);
    expect(QUALITY_PROFILES.low.clouds).toBe(false);
    expect(QUALITY_PROFILES.low.stars).toBe(false);
    expect(QUALITY_PROFILES.low.fireflies).toBe(false);
    expect(QUALITY_PROFILES.low.vegetationFarDistance).toBeGreaterThan(QUALITY_PROFILES.low.vegetationMidDistance);
  });
});

describe("adaptive quality governor", () => {
  it("uses hardware only as a starting ceiling", () => {
    expect(initialAutoQuality({ mobile: false, hardwareConcurrency: 12, deviceMemoryGb: 16, devicePixelRatio: 2 })).toBe("high");
    expect(initialAutoQuality({ mobile: true, hardwareConcurrency: 8, deviceMemoryGb: 8, devicePixelRatio: 3 })).toBe("medium");
    expect(initialAutoQuality({ mobile: false, hardwareConcurrency: 2, deviceMemoryGb: 2, devicePixelRatio: 1 })).toBe("low");
  });

  it("manual preferences pin quality and opt out of automatic adaptation", () => {
    const governor = new AdaptiveQualityGovernor({
      preference: "high",
      device: { mobile: true, hardwareConcurrency: 2, deviceMemoryGb: 2, devicePixelRatio: 3 },
    });
    expect(governor.activeLevel).toBe("high");
    expect(governor.status.reason).toBe("manual");
    expect(runFrames(governor, 180, 42)).toBe(0);
    expect(governor.activeLevel).toBe("high");
    expect(governor.status.resolutionScale).toBe(1);
  });

  it("sacrifices resolution before detail under sustained pressure", () => {
    const governor = new AdaptiveQualityGovernor({
      preference: "auto",
      device: { mobile: false, hardwareConcurrency: 12, deviceMemoryGb: 16, devicePixelRatio: 2 },
    });
    expect(governor.activeLevel).toBe("high");
    expect(runFrames(governor, 95, 26)).toBe(1);
    expect(governor.activeLevel).toBe("high");
    expect(governor.status.resolutionScale).toBeLessThan(0.9);
    expect(governor.status.reason).toBe("performance-pressure");

    runFrames(governor, 650, 29);
    expect(governor.activeLevel).not.toBe("high");
    expect(["medium", "low"]).toContain(governor.activeLevel);
  });

  it("never adapts above the device ceiling", () => {
    const governor = new AdaptiveQualityGovernor({
      preference: "auto",
      device: { mobile: true, hardwareConcurrency: 8, deviceMemoryGb: 8, devicePixelRatio: 3 },
    });
    expect(governor.activeLevel).toBe("medium");
    expect(runFrames(governor, 1200, 8)).toBe(0);
    expect(governor.activeLevel).toBe("medium");
    expect(governor.status.resolutionScale).toBe(1);
  });
});

describe("quality preference persistence", () => {
  it("migrates version-one quality into the explicit preference field", () => {
    const migrated = migratePersistedSlice({
      settings: { quality: "medium", season: "winter", timeOfDay: "night", sound: false },
      customization: { displayName: "Cav" },
      discoveredLandmarks: ["rotunda"],
      foundMarks: [],
    }, 1);
    expect(migrated.settings.qualityPreference).toBe("medium");
    expect(migrated.settings.season).toBe("winter");
    expect(migrated.settings.sound).toBe(false);
    expect(migrated.discoveredLandmarks).toEqual(["rotunda"]);
  });

  it("defaults unknown persisted quality input to automatic adaptation", () => {
    const migrated = migratePersistedSlice({ settings: { quality: "ultra" } }, 1);
    expect(migrated.settings.qualityPreference).toBe("auto");
  });
});

describe("quality-scaled atmosphere and vegetation", () => {
  it("updates shared warm, cool, bounce, golden-hour, and night uniforms", () => {
    const rig = new SkyRig({ fogNear: 300, fogFar: 2000 });
    rig.setTimeOfDay(17.3);
    expect(ATMOSPHERE_UNIFORMS.goldenAmount.value).toBeGreaterThan(0.35);
    expect(ATMOSPHERE_UNIFORMS.sunTint.value.r).toBeGreaterThan(ATMOSPHERE_UNIFORMS.sunTint.value.b);
    expect(ATMOSPHERE_UNIFORMS.shadeTint.value.b).toBeGreaterThan(ATMOSPHERE_UNIFORMS.shadeTint.value.r);
    expect(ATMOSPHERE_UNIFORMS.bounceTint.value.r).toBeGreaterThan(ATMOSPHERE_UNIFORMS.bounceTint.value.b);
    const golden = ATMOSPHERE_UNIFORMS.goldenAmount.value;
    rig.setTimeOfDay(23);
    expect(ATMOSPHERE_UNIFORMS.nightAmount.value).toBeGreaterThan(0.85);
    expect(ATMOSPHERE_UNIFORMS.goldenAmount.value).toBeLessThan(golden);
    rig.dispose();
  });

  it("keeps deterministic tree density scaling and exposes a far canopy tier", () => {
    const vegetation = buildVegetation(treeWorld());
    const detailed = instancedByPrefix(vegetation.group, "tree-canopies");
    const far = instancedByPrefix(vegetation.group, "tree-far-canopies");
    expect(detailed.length).toBeGreaterThan(0);
    expect(detailed.length).toBe(far.length * 3);
    const highCount = detailed.reduce((sum, mesh) => sum + mesh.count, 0);
    vegetation.setQuality("low");
    const lowCount = detailed.reduce((sum, mesh) => sum + mesh.count, 0);
    expect(lowCount).toBeLessThan(highCount);
    expect(lowCount).toBeGreaterThanOrEqual(far.length);

    const repeat = buildVegetation(treeWorld());
    repeat.setQuality("low");
    const repeatCount = instancedByPrefix(repeat.group, "tree-canopies").reduce((sum, mesh) => sum + mesh.count, 0);
    expect(repeatCount).toBe(lowCount);
    vegetation.dispose();
    repeat.dispose();
  });

  it("quality-dependent LOD bounds keep or remove far coverage deterministically", () => {
    const vegetation = buildVegetation(treeWorld());
    vegetation.updateView(0, 0);
    const detailed = instancedByPrefix(vegetation.group, "tree-canopies");
    const trunks = instancedByPrefix(vegetation.group, "tree-trunks");
    const far = instancedByPrefix(vegetation.group, "tree-far-canopies");
    expect(detailed.some((mesh) => mesh.visible)).toBe(true);
    vegetation.updateView(500, 0);
    expect(detailed.some((mesh) => mesh.visible)).toBe(true);
    expect(trunks.some((mesh) => mesh.visible)).toBe(true);
    expect(far.every((mesh) => !mesh.visible)).toBe(true);
    vegetation.updateView(900, 0);
    expect(far.some((mesh) => mesh.visible)).toBe(true);
    vegetation.setQuality("low");
    expect(far.every((mesh) => !mesh.visible)).toBe(true);
    vegetation.dispose();
  });

  it("scales ground-cover counts without emptying populated cover", () => {
    const vegetation = buildVegetation(coverWorld());
    vegetation.setSeason("autumn");
    vegetation.updateView(0, 0);
    const grass = instancedByName(vegetation.group, "grass-tufts")[0]!;
    const near = instancedByName(vegetation.group, "near-turf-clumps")[0]!;
    const leaves = instancedByName(vegetation.group, "fallen-leaves")[0]!;
    expect(grass.count).toBeGreaterThan(0);
    expect(near.count).toBeGreaterThan(0);
    expect(leaves.count).toBeGreaterThan(0);
    const highGrass = grass.count;
    const highNear = near.count;
    const highLeaves = leaves.count;
    vegetation.setQuality("low");
    expect(grass.count).toBeLessThan(highGrass);
    expect(near.count).toBeLessThan(highNear);
    expect(leaves.count).toBeLessThan(highLeaves);
    expect(grass.count).toBeGreaterThan(0);
    expect(near.count).toBeGreaterThan(0);
    expect(leaves.count).toBeGreaterThan(0);
    vegetation.dispose();
  });
});
