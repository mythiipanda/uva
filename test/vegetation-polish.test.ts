import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { buildCanopyGeometry, canopyColor, CANOPY_ARCHETYPE_IDS } from "../src/game/world/vegetation";

describe("vegetation polish", () => {
  it("keeps the default rounded canopy bounded, asymmetric, and subtly mottled", () => {
    const geometry = buildCanopyGeometry();

    const positions = geometry.getAttribute("position") as THREE.BufferAttribute;
    const colors = geometry.getAttribute("color") as THREE.BufferAttribute;
    expect((geometry.index ? geometry.index.count : positions.count) / 3).toBe(120);

    geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    const widthX = box.max.x - box.min.x;
    const widthZ = box.max.z - box.min.z;
    const height = box.max.y - box.min.y;
    expect(widthX).toBeGreaterThan(height * 1.1);
    expect(Math.max(widthX, widthZ) / Math.min(widthX, widthZ)).toBeGreaterThan(1.2);

    let chromaticSpread = 0;
    let minLuminance = Infinity;
    let maxLuminance = -Infinity;
    for (let i = 0; i < colors.count; i += 1) {
      const r = colors.getX(i);
      const g = colors.getY(i);
      const b = colors.getZ(i);
      expect(r).toBeLessThanOrEqual(1);
      expect(g).toBeLessThanOrEqual(1);
      expect(b).toBeLessThanOrEqual(1);
      expect(Math.min(r, g, b)).toBeGreaterThan(0.45);
      chromaticSpread = Math.max(chromaticSpread, Math.max(r, g, b) - Math.min(r, g, b));
      const luminance = (r + g + b) / 3;
      minLuminance = Math.min(minLuminance, luminance);
      maxLuminance = Math.max(maxLuminance, luminance);
    }
    expect(chromaticSpread).toBeGreaterThan(0.03);
    expect(chromaticSpread).toBeLessThan(0.12);
    expect(maxLuminance - minLuminance).toBeGreaterThan(0.2);
  });

  it("gives species habits distinct growing-season hue behavior", () => {
    const tree = { id: "species-comparison-tree", position: [12, -34] as const, kind: "tree" as const };
    const colors = new Map<string, number>();
    const color = new THREE.Color();
    const hsl = { h: 0, s: 0, l: 0 };
    for (const archetype of CANOPY_ARCHETYPE_IDS) {
      canopyColor(tree, "summer", color, { archetype });
      color.getHSL(hsl);
      colors.set(archetype, hsl.h);
    }
    expect(colors.get("spreading")!).toBeGreaterThan(colors.get("rounded")!);
    expect(colors.get("rounded")!).toBeGreaterThan(colors.get("upright")!);
    expect(colors.get("spreading")! - colors.get("upright")!).toBeGreaterThan(0.01);
  });

  it("separates inferred autumn species habits by hue and value", () => {
    const tree = { id: "autumn-species-comparison-tree", position: [12, -34] as const, kind: "tree" as const };
    const color = new THREE.Color();
    const hsl = { h: 0, s: 0, l: 0 };
    const hues = new Map<string, number>();
    const lightness = new Map<string, number>();
    for (const archetype of CANOPY_ARCHETYPE_IDS) {
      canopyColor(tree, "autumn", color, { archetype });
      color.getHSL(hsl);
      hues.set(archetype, hsl.h);
      lightness.set(archetype, hsl.l);
    }
    const spreadingWarmHue = Math.min(hues.get("spreading")!, 1 - hues.get("spreading")!);
    expect(hues.get("rounded")! - spreadingWarmHue).toBeGreaterThan(0.025);
    expect(hues.get("upright")! - hues.get("rounded")!).toBeGreaterThan(0.018);
    expect(lightness.get("upright")!).toBeGreaterThan(lightness.get("spreading")! + 0.03);
  });

  it("favors coherent amber russet and scarlet autumn masses over scattered green", () => {
    const color = new THREE.Color();
    const hsl = { h: 0, s: 0, l: 0 };
    let total = 0;
    let warm = 0;
    let green = 0;
    const hueBuckets = new Set<number>();

    for (let ix = 0; ix < 24; ix += 1) {
      for (let iz = 0; iz < 18; iz += 1) {
        canopyColor(
          { id: `tree-${ix}-${iz}`, position: [ix * 37 - 430, iz * 41 - 350], kind: "tree" },
          "autumn",
          color,
        );
        color.getHSL(hsl);
        total += 1;
        if (hsl.h < 0.14 || hsl.h > 0.92) warm += 1;
        if (hsl.h >= 0.18 && hsl.h < 0.45) green += 1;
        hueBuckets.add(Math.round((hsl.h * 360) / 10) * 10);
      }
    }

    expect(warm / total).toBeGreaterThan(0.9);
    expect(green / total).toBeLessThan(0.08);
    expect([0, 10, 20, 30].filter((hue) => hueBuckets.has(hue)).length).toBeGreaterThanOrEqual(3);
  });
});
