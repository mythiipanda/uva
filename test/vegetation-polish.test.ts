import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { buildCanopyGeometry, canopyColor, paintCanopyGeometry } from "../src/game/world/vegetation";

describe("vegetation polish", () => {
  it("keeps the canopy as one low-poly asymmetric mature crown with neutral grayscale shading", () => {
    const geometry = buildCanopyGeometry();
    paintCanopyGeometry(geometry);

    const positions = geometry.getAttribute("position") as THREE.BufferAttribute;
    const colors = geometry.getAttribute("color") as THREE.BufferAttribute;
    expect(positions.count / 3).toBeLessThanOrEqual(60);

    geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    const widthX = box.max.x - box.min.x;
    const widthZ = box.max.z - box.min.z;
    const height = box.max.y - box.min.y;
    expect(widthX).toBeGreaterThan(height * 1.55);
    expect(Math.max(widthX, widthZ) / Math.min(widthX, widthZ)).toBeGreaterThan(1.25);

    for (let i = 0; i < colors.count; i += 1) {
      expect(colors.getX(i)).toBeCloseTo(colors.getY(i), 5);
      expect(colors.getY(i)).toBeCloseTo(colors.getZ(i), 5);
      expect(colors.getX(i)).toBeLessThanOrEqual(1);
    }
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
