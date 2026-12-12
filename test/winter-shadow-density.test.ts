import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { QUALITY_PROFILES, seasonalShadowProfile, shadowNormalBias, WINTER_HIGH_SHADOW_DENSITY_PROFILE } from "../src/game/render/quality";
import { SkyRig } from "../src/game/world/sky";

function findSun(rig: SkyRig): THREE.DirectionalLight {
  let sun: THREE.DirectionalLight | undefined;
  rig.group.traverse((object) => {
    if (!sun && object instanceof THREE.DirectionalLight && object.shadow.camera.far === 900) sun = object;
  });
  if (!sun) throw new Error("missing sun");
  return sun;
}

describe("winter high shadow density pilot profile", () => {
  it("selects the narrow ±60 m high/winter profile without mutating base quality profiles", () => {
    expect(WINTER_HIGH_SHADOW_DENSITY_PROFILE).toEqual({
      enabled: true,
      mapSize: 2048,
      extent: 60,
      radius: 1.7,
      focusStepTexels: 102,
      focusHysteresisTexels: 13,
    });
    expect(seasonalShadowProfile("high", "winter")).toBe(WINTER_HIGH_SHADOW_DENSITY_PROFILE);
    for (const season of ["spring", "summer", "autumn"] as const) {
      expect(seasonalShadowProfile("high", season)).toBe(QUALITY_PROFILES.high.shadows);
    }
    for (const level of ["low", "medium"] as const) {
      for (const season of ["spring", "summer", "autumn", "winter"] as const) {
        expect(seasonalShadowProfile(level, season)).toBe(QUALITY_PROFILES[level].shadows);
      }
    }
    expect(QUALITY_PROFILES.high.shadows.extent).toBe(190);
    expect(QUALITY_PROFILES.high.shadows.focusStepTexels).toBe(32);
  });

  it("preserves meter-scale focus refresh cadence while improving high/winter density", () => {
    const base = QUALITY_PROFILES.high.shadows;
    const pilot = seasonalShadowProfile("high", "winter");
    const baseTexel = (base.extent * 2) / base.mapSize;
    const pilotTexel = (pilot.extent * 2) / pilot.mapSize;
    const baseQuantum = baseTexel * base.focusStepTexels;
    const pilotQuantum = pilotTexel * pilot.focusStepTexels;
    const baseThreshold = baseTexel * (base.focusStepTexels * 0.5 + base.focusHysteresisTexels);
    const pilotThreshold = pilotTexel * (pilot.focusStepTexels * 0.5 + pilot.focusHysteresisTexels);

    expect(baseTexel).toBeCloseTo(0.185546875, 10);
    expect(pilotTexel).toBeCloseTo(0.05859375, 10);
    expect(baseTexel / pilotTexel).toBeCloseTo(190 / 60, 10);
    expect(baseQuantum).toBeCloseTo(5.9375, 10);
    expect(pilotQuantum).toBeCloseTo(5.9765625, 10);
    expect(Math.abs(pilotQuantum / baseQuantum - 1)).toBeLessThan(0.01);
    expect(baseThreshold).toBeCloseTo(3.7109375, 10);
    expect(pilotThreshold).toBeCloseTo(3.75, 10);
    expect(Math.abs(pilotThreshold / baseThreshold - 1)).toBeLessThan(0.02);
    expect(shadowNormalBias(pilot)).toBeCloseTo((120 / 2048) * 0.3, 10);
  });

  it("retargets only the sun shadow camera and restores nonwinter/medium extents", () => {
    const rig = new SkyRig({ center: { x: 0, z: 0 }, season: "winter" });
    const sun = findSun(rig);
    expect(sun.shadow.mapSize.x).toBe(2048);
    expect(sun.shadow.mapSize.y).toBe(2048);
    expect(sun.shadow.camera.right).toBe(60);
    expect(sun.shadow.camera.left).toBe(-60);
    expect(sun.shadow.camera.top).toBe(60);
    expect(sun.shadow.camera.bottom).toBe(-60);
    expect(sun.shadow.camera.near).toBe(10);
    expect(sun.shadow.camera.far).toBe(900);
    expect(sun.shadow.bias).toBeCloseTo(-0.00015, 10);
    expect(sun.shadow.radius).toBeGreaterThanOrEqual(1.53);
    expect(sun.shadow.radius).toBeLessThanOrEqual(1.87);

    rig.setSeason("autumn");
    expect(sun.shadow.camera.right).toBe(190);
    expect(sun.shadow.mapSize.x).toBe(2048);
    rig.setSeason("winter");
    expect(sun.shadow.camera.right).toBe(60);
    rig.setQuality("medium");
    expect(sun.shadow.camera.right).toBe(170);
    expect(sun.shadow.mapSize.x).toBe(1024);
    rig.setQuality("high");
    expect(sun.shadow.camera.right).toBe(60);
    expect(sun.shadow.mapSize.x).toBe(2048);
    rig.setSeason("summer");
    expect(sun.shadow.camera.right).toBe(190);
    expect(sun.shadow.mapSize.x).toBe(2048);
    rig.dispose();
  });
});
