import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import {
  herringbonePaverSample,
  LAWN_COLONNADE_HERRINGBONE_MODEL,
} from "../src/game/world/landmarks/lawn";
import { axisCoords } from "../src/game/world/lawn";
import { buildLawnSection, colonnadeStripEdgesAt } from "../src/game/world/lawn-section";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const terrain = createTerrainSampler(world.terrain);
const model = LAWN_COLONNADE_HERRINGBONE_MODEL;
const auditedWidths = [1.800204, 3.063639, 4.477133] as const;

function luminance(color: readonly [number, number, number]): number {
  return color[0] * 0.2126 + color[1] * 0.7152 + color[2] * 0.0722;
}

describe("colonnade paver physical scale", () => {
  it("keeps lateral brick/border dimensions invariant across audited strip widths", () => {
    for (const width of auditedWidths) {
      expect(model.borderWidthMeters).toBeCloseTo(0.22, 6);
      expect(model.brickWidthMeters).toBeCloseTo(0.095, 6);
      expect(herringbonePaverSample(0.001, 12.4, width).zone).toBe("border");
      expect(herringbonePaverSample(width - 0.001, 12.4, width).zone).toBe("border");
      expect(herringbonePaverSample(width - model.borderWidthMeters - 0.002, 12.4, width).zone).toBe("interior");
    }

    // Within the shared interior field, varying strip width must not rescale
    // the lateral coordinate system. This dense comparison is the direct
    // regression for the former normalized-uv 0.063..0.156 m pitch defect.
    for (const y of [31.11, 59.37, 103.19]) {
      for (let x = model.borderWidthMeters + 0.012; x < 1.48; x += 0.037) {
        const reference = herringbonePaverSample(x, y, auditedWidths[1]);
        for (const width of auditedWidths) {
          const sample = herringbonePaverSample(x, y, width);
          expect(sample.zone).toBe(reference.zone);
          expect(sample.material).toBe(reference.material);
          expect(sample.orientation).toBe(reference.orientation);
          expect(sample.brickU).toBe(reference.brickU);
          expect(sample.brickV).toBe(reference.brickV);
        }
      }
    }
  });

  it("emits exact physical lateral, chainage, and width inputs at generated vertices", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials, terrain);
    const mesh = result.group.getObjectByName("lawn-colonnade-herringbone-floors") as THREE.Mesh;
    expect(mesh).toBeTruthy();
    const section = buildLawnSection(world, terrain)!;
    const position = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    const paverData = mesh.geometry.getAttribute("paverData") as THREE.BufferAttribute;
    expect(paverData).toBeTruthy();
    expect(paverData.itemSize).toBe(3);
    expect(paverData.count).toBe(position.count);

    let maxLateralError = 0;
    let maxWidthError = 0;
    let maxChainageError = 0;
    for (let vertex = 0; vertex < position.count; vertex += 1) {
      const coord = axisCoords(section.axis, position.getX(vertex), position.getZ(vertex));
      const side = coord.l >= 0 ? 1 : -1;
      const strip = section.colonnadeStrips[side as -1 | 1];
      expect(strip).toBeTruthy();
      // Inverse world/axis transforms can move a clipped endpoint by a few
      // micrometers past the measured station interval. Clamp only that
      // floating-point round-trip noise; the lateral/width contract itself is
      // still tested to one millimetre.
      const clampedT = Math.min(strip!.maxT, Math.max(strip!.minT, coord.t));
      const edges = colonnadeStripEdgesAt(strip!, clampedT);
      expect(edges).toBeTruthy();
      const inward = side === 1 ? 1 : -1;
      const expectedLateral = (coord.l - edges!.frontL) * inward;
      const expectedWidth = Math.abs(edges!.rearL - edges!.frontL);
      maxLateralError = Math.max(maxLateralError, Math.abs(paverData.getX(vertex) - expectedLateral));
      maxChainageError = Math.max(maxChainageError, Math.abs(paverData.getY(vertex) - coord.t));
      maxWidthError = Math.max(maxWidthError, Math.abs(paverData.getZ(vertex) - expectedWidth));
    }
    expect(maxLateralError).toBeLessThanOrEqual(0.001);
    expect(maxChainageError).toBeLessThanOrEqual(0.001);
    expect(maxWidthError).toBeLessThanOrEqual(0.001);

    const material = mesh.material as THREE.MeshStandardMaterial;
    expect(material.metalness).toBe(0);
    expect(Object.prototype.hasOwnProperty.call(material, "onBeforeCompile")).toBe(true);
    expect(material.userData.uvaColonnadePaverScale).toBe("physical-meters-photographic-atlas-v1");
    expect(material.customProgramCacheKey()).toContain("uva-r1brick1-standard-photographic-paver");
    expect(material.bumpMap).toBeNull();
    materials.dispose();
  });

  it("preserves finite balanced herringbone arithmetic with thin mineral joints", () => {
    const counts = { border: 0, interior: 0, mortar: 0, brick: 0, rising: 0, falling: 0, borderOrientation: 0 };
    let finite = 0;
    let samples = 0;
    for (const width of auditedWidths) {
      for (let x = 0.004; x < width - 0.002; x += 0.031) {
        for (let y = 59.02; y < 62.8; y += 0.043) {
          const sample = herringbonePaverSample(x, y, width);
          samples += 1;
          if (sample.color.every((channel) => Number.isFinite(channel) && channel >= 0 && channel <= 255)) finite += 1;
          counts[sample.zone] += 1;
          counts[sample.material] += 1;
          if (sample.orientation === "rising") counts.rising += 1;
          if (sample.orientation === "falling") counts.falling += 1;
          if (sample.orientation === "border") counts.borderOrientation += 1;
        }
      }
    }
    expect(finite).toBe(samples);
    expect(counts.interior).toBeGreaterThan(counts.border);
    expect(counts.mortar).toBeGreaterThan(0);
    expect(counts.mortar).toBeLessThan(counts.brick * 0.45);
    expect(counts.rising).toBeGreaterThan(0);
    expect(counts.falling).toBeGreaterThan(0);
    const orientationTotal = counts.rising + counts.falling;
    expect(counts.rising / orientationTotal).toBeGreaterThan(0.3);
    expect(counts.rising / orientationTotal).toBeLessThan(0.7);
    expect(model.mortarWidthMeters).toBeLessThan(model.brickWidthMeters);
  });

  it("keeps mortar dark-but-mineral and brick variation warm and restrained", () => {
    const brickLuminances: number[] = [];
    const mortarLuminances: number[] = [];
    const brickColors = new Set<string>();
    for (let x = 0.24; x < 2.45; x += 0.017) {
      for (let y = 60.01; y < 62.3; y += 0.019) {
        const sample = herringbonePaverSample(x, y, 2.72);
        if (sample.material === "brick") {
          brickLuminances.push(luminance(sample.color));
          brickColors.add(sample.color.map((channel) => channel.toFixed(1)).join(","));
        } else {
          mortarLuminances.push(luminance(sample.color));
        }
      }
    }
    const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
    const brickMean = mean(brickLuminances);
    const mortarMean = mean(mortarLuminances);
    expect(mortarMean).toBeLessThan(brickMean);
    // The prior 0x4a3931 joint collapsed into contour-black under shade. The
    // revised mineral joint is materially above that range but not white/pale.
    expect(mortarMean).toBeGreaterThan(78);
    expect(mortarMean).toBeLessThan(115);
    expect(brickMean).toBeGreaterThan(105);
    expect(brickMean).toBeLessThan(175);
    expect(brickColors.size).toBeGreaterThan(12);
    expect(Math.max(...brickLuminances) - Math.min(...brickLuminances)).toBeLessThan(70);
  });
});
