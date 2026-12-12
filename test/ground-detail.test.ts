import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { GRASS } from "../src/game/materials/palette";
import { colorRGB } from "../src/game/render/merge";
import {
  buildLeafLitterGeometry,
  collectLeafLitterEntries,
  composeTurfDetailTint,
  createGroundDetailLookup,
  fillLeafLitterInstances,
  LEAF_LITTER_SURFACE_LIFT,
  LEAF_LITTER_TRIANGLE_COUNT,
  leafLitterColor,
  DESIGNED_CENTRAL_LAWN_AREA_ID,
  MAINTAINED_TURF_REFERENCE_HEX,
} from "../src/game/world/ground-detail";
import type { WorldArea, WorldLine, WorldPoint, WorldSnapshot } from "../src/types/world";

function syntheticTurfFixture(): { areas: WorldArea[]; lines: WorldLine[]; points: WorldPoint[] } {
  return {
    areas: [
      {
        id: "lawn",
        kind: "grass",
        outline: [
          [0, 0],
          [80, 0],
          [80, 24],
          [0, 24],
        ],
      },
    ],
    lines: [
      {
        id: "path",
        kind: "path",
        points: [
          [-5, -1],
          [85, -1],
        ],
        width: 2,
        circulation: { feature: "footway", surface: "concrete" },
      },
    ],
    points: [{ id: "door", position: [8, 0], kind: "entrance", tags: { entrance: "main" } }],
  };
}

describe("systemic ground detail", () => {
  it("samples bounded mowing, edge, path-wear, and entrance-wear turf variation", () => {
    const { areas, lines, points } = syntheticTurfFixture();
    const detail = createGroundDetailLookup(areas, lines, points);

    const center = detail.sampleTurf(40, 12);
    expect(center.regionId).toBe("lawn");
    expect(center.regionKind).toBe("grass");
    expect(center.wear).toBe(0);
    expect(center.edge).toBe(0);
    for (const channel of center.fine) {
      expect(channel).toBeGreaterThan(0.9);
      expect(channel).toBeLessThan(1.1);
    }

    const mowing = Array.from({ length: 21 }, (_, index) => detail.sampleTurf(40, index + 2).mowing);
    expect(mowing.some((value) => value > 0.005)).toBe(true);
    expect(mowing.some((value) => value < -0.005)).toBe(true);

    const nearPath = detail.sampleTurf(40, 1);
    expect(nearPath.wear).toBeGreaterThan(0.2);
    expect(nearPath.edge).toBeGreaterThan(0.4);

    const nearEntrance = detail.sampleTurf(8, 1);
    expect(nearEntrance.wear).toBeGreaterThan(0.6);

    expect(detail.stats.turfRegions).toBe(1);
    expect(detail.stats.trafficSegments).toBe(1);
    expect(detail.stats.entrancePoints).toBe(1);
    expect(detail.stats.estimatedBytes).toBeLessThan(4096);
  });

  it("low-passes vertex-color turf noise so sparse vertices cannot create short-wavelength facets", () => {
    const { areas, lines, points } = syntheticTurfFixture();
    const detail = createGroundDetailLookup(areas, lines, points);
    let maximumChannelDelta = 0;
    for (let step = 0; step < 24; step += 1) {
      const a = detail.sampleTurf(40 + step * 0.25, 12);
      const b = detail.sampleTurf(40 + (step + 1) * 0.25, 12);
      for (let channel = 0; channel < 3; channel += 1) {
        maximumChannelDelta = Math.max(maximumChannelDelta, Math.abs(a.fine[channel]! - b.fine[channel]!));
      }
    }
    expect(maximumChannelDelta).toBeLessThan(0.004);
  });

  it("keeps mowing stripe amplitude inside the measured-visibility band", () => {
    const { areas, lines, points } = syntheticTurfFixture();
    const detail = createGroundDetailLookup(areas, lines, points);
    // Real mowing stripes are plainly visible in orthophotography and at walking
    // angles; the pre-fix amplitude (<=3.6% luminance) was imperceptible, which is
    // the flat-green read. The band must be strong enough to read yet bounded
    // below arcade contrast.
    const samples = Array.from({ length: 121 }, (_, index) => detail.sampleTurf(40, 2 + index * 0.25).mowing);
    const peak = Math.max(...samples);
    const trough = Math.min(...samples);
    expect(peak).toBeGreaterThan(0.035);
    expect(peak - trough).toBeGreaterThan(0.07);
    expect(peak - trough).toBeLessThan(0.16);
  });

  it("locks the NAIP-evidence maintained-turf target to a muted same-value green", () => {
    expect(MAINTAINED_TURF_REFERENCE_HEX).toBe(0x789462);
    const r = ((MAINTAINED_TURF_REFERENCE_HEX >> 16) & 255) / 255;
    const g = ((MAINTAINED_TURF_REFERENCE_HEX >> 8) & 255) / 255;
    const b = (MAINTAINED_TURF_REFERENCE_HEX & 255) / 255;
    const channelMax = Math.max(r, g, b);
    const channelMin = Math.min(r, g, b);
    const delta = channelMax - channelMin;
    const lightness = (channelMax + channelMin) / 2;
    const hsl = {
      h: (60 * (2 + (b - r) / delta)) / 360,
      s: delta / Math.max(1 - Math.abs(2 * lightness - 1), 0.000001),
      l: lightness,
    };
    // Public-domain NAIP Lawn panel sampling (2023-10-23, central open panel,
    // NDVI/luminance filtered) brackets a hue near 94 degrees and a much lower
    // chroma than the legacy #6f9a4a. The target intentionally preserves living
    // summer green rather than copying hazy/senescent airborne pixels exactly.
    expect(hsl.h * 360).toBeGreaterThan(90);
    expect(hsl.h * 360).toBeLessThan(97);
    expect(hsl.s).toBeGreaterThan(0.17);
    expect(hsl.s).toBeLessThan(0.24);
    expect(hsl.l).toBeGreaterThan(0.44);
    expect(hsl.l).toBeLessThan(0.52);
  });

  it("composes wear as restrained color ratios rather than geometry or material state", () => {
    const { areas, lines, points } = syntheticTurfFixture();
    const detail = createGroundDetailLookup(areas, lines, points);
    const base = colorRGB(GRASS);
    const centerTint = composeTurfDetailTint(detail.sampleTurf(40, 12), base, { maintainedLawn: true });
    const wornTint = composeTurfDetailTint(detail.sampleTurf(40, 0.45), base, { maintainedLawn: true });
    const wornWithoutWear = composeTurfDetailTint(detail.sampleTurf(40, 0.45), base, { wear: false, edge: false, maintainedLawn: true });

    for (const tint of [centerTint, wornTint, wornWithoutWear]) {
      for (const channel of tint) {
        expect(channel).toBeGreaterThan(0.72);
      }
      // Red/green ratios are meaningful wear controls. The blue denominator of
      // the Lawn palette is very small, so a still-dark blue channel can carry
      // a larger ratio without reading as a soil decal; keep it bounded rather
      // than forcing the red/green scale onto that noise-sensitive channel.
      // The intentional NAIP calibration is a constant mean shift: red/blue
      // rise relative to the legacy neon green while green falls. That uniform
      // ratio is not spatial noise, so the blue bound is wider than the old
      // uncalibrated wear-only bound; spatial wear/noise assertions below still
      // protect the continuous variation riding on top of it.
      expect(tint[0]).toBeLessThan(1.34);
      expect(tint[1]).toBeLessThan(1.12);
      expect(tint[2]).toBeLessThan(1.98);
    }
    expect(wornTint[0]).toBeLessThan(centerTint[0]);
    expect(wornTint[1]).toBeLessThan(centerTint[1]);
    expect(wornWithoutWear[1]).toBeGreaterThan(wornTint[1]);

    const ordinaryGrassTint = composeTurfDetailTint(detail.sampleTurf(40, 12), base);
    expect(ordinaryGrassTint[0]).toBeLessThan(centerTint[0]);
    expect(ordinaryGrassTint[1]).toBeGreaterThan(centerTint[1]);
    expect(ordinaryGrassTint[2]).toBeLessThan(centerTint[2]);
    expect(ordinaryGrassTint[2]).toBeLessThan(1.36);
  });

  it("keys the maintained-turf calibration only to the designed central Lawn area", () => {
    const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
    const detail = createGroundDetailLookup(world.areas, world.lines, world.points);
    expect(detail.sampleTurf(-66.71, 88.93).regionId).toBe(DESIGNED_CENTRAL_LAWN_AREA_ID);
    expect(detail.sampleTurf(-66.114, 156.073).regionId).toBe(DESIGNED_CENTRAL_LAWN_AREA_ID);
    expect(detail.sampleTurf(-84, 613).regionId).not.toBe(DESIGNED_CENTRAL_LAWN_AREA_ID);
  });

  it("keeps the production detail index spatially bounded and deterministic", () => {
    const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
    const inner = world.terrain?.inner;
    const bounds = inner
      ? {
          minX: inner.originX,
          minZ: inner.originZ,
          maxX: inner.originX + (inner.cols - 1) * inner.cellSize,
          maxZ: inner.originZ + (inner.rows - 1) * inner.cellSize,
        }
      : undefined;
    const detail = createGroundDetailLookup(world.areas, world.lines, world.points, bounds);

    expect(detail.stats.turfRegions).toBeGreaterThan(400);
    expect(detail.stats.trafficSegments).toBeGreaterThan(4000);
    expect(detail.stats.trafficSegments).toBeLessThan(9000);
    expect(detail.stats.entrancePoints).toBeGreaterThan(100);
    expect(detail.stats.estimatedBytes).toBeGreaterThan(100_000);
    expect(detail.stats.estimatedBytes).toBeLessThan(1_100_000);

    const first = detail.sampleTurf(-66, 150);
    const second = detail.sampleTurf(-66, 150);
    expect(second).toEqual(first);
    expect(first.regionId).toBe("w339379987");
    expect(first.fine.every((channel) => channel > 0.88 && channel < 1.12)).toBe(true);
  });
});

describe("autumn leaf litter detail", () => {
  it("uses small curled multi-facet geometry instead of large flat paper cards", () => {
    const geometry = buildLeafLitterGeometry();
    const positions = geometry.getAttribute("position");
    const colors = geometry.getAttribute("color");
    const normals = geometry.getAttribute("normal");
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < positions.count; i += 1) {
      minX = Math.min(minX, positions.getX(i));
      maxX = Math.max(maxX, positions.getX(i));
      minZ = Math.min(minZ, positions.getZ(i));
      maxZ = Math.max(maxZ, positions.getZ(i));
      minY = Math.min(minY, positions.getY(i));
      maxY = Math.max(maxY, positions.getY(i));
      expect(normals.getY(i)).toBeGreaterThan(0.45);
    }
    expect(geometry.getIndex()!.count / 3).toBe(LEAF_LITTER_TRIANGLE_COUNT);
    expect(maxX - minX).toBeLessThan(0.09);
    expect(maxZ - minZ).toBeLessThan(0.15);
    expect(maxY - minY).toBeGreaterThan(0.006);
    expect(maxY).toBeLessThan(0.02);
    expect(colors.count).toBe(positions.count);
    geometry.dispose();
  });

  it("keeps litter colors close to turf value while preserving muted autumn warmth", () => {
    const color = new THREE.Color();
    const hsl = { h: 0, s: 0, l: 0 };
    const luminance: number[] = [];
    for (const a of [0.05, 0.2, 0.45, 0.75, 0.95]) {
      leafLitterColor("autumn", a, 0.5, color);
      color.getHSL(hsl);
      expect(hsl.h).toBeGreaterThan(0.015);
      expect(hsl.h).toBeLessThan(0.1);
      luminance.push(color.r * 0.2126 + color.g * 0.7152 + color.b * 0.0722);
    }
    expect(Math.max(...luminance)).toBeLessThan(0.24);
    expect(Math.min(...luminance)).toBeGreaterThan(0.07);
  });

  it("excludes paths and hardscape deterministically in the production distribution", () => {
    const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
    const detail = createGroundDetailLookup(world.areas, world.lines, world.points);
    const entries = collectLeafLitterEntries(world, detail);
    const repeat = collectLeafLitterEntries(world, detail);
    expect(entries.length).toBeGreaterThan(250);
    expect(repeat).toEqual(entries);
    expect(entries.every((entry) => {
      const placement = detail.samplePlacement(entry.x, entry.z);
      return placement.corridor === 0 && !placement.hardscape;
    })).toBe(true);
    expect(Math.max(...entries.map((entry) => entry.scaleXZ))).toBeLessThanOrEqual(0.91);
    expect(Math.min(...entries.map((entry) => entry.scaleXZ))).toBeGreaterThanOrEqual(0.54);
  });

  it("aligns instances parallel to sloped terrain rather than hovering as horizontal sheets", () => {
    const gradient = { x: 0.22, z: -0.14 };
    const sampler = {
      terrain: undefined,
      hasTerrain: true,
      sampleHeight: (x: number, z: number) => gradient.x * x + gradient.z * z,
      cellSizeAt: () => 1,
    };
    const geometry = buildLeafLitterGeometry();
    const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial(), 1);
    const entry = { x: 4, z: -2, seed: 1234, scaleXZ: 0.8, scaleY: 1, yaw: 0.7 };
    fillLeafLitterInstances(mesh, [entry], sampler);
    const matrix = new THREE.Matrix4();
    mesh.getMatrixAt(0, matrix);
    const normal = new THREE.Vector3(-gradient.x, 1, -gradient.z).normalize();
    const vertex = new THREE.Vector3();
    const positions = geometry.getAttribute("position");
    for (let i = 0; i < positions.count; i += 1) {
      vertex.fromBufferAttribute(positions, i).applyMatrix4(matrix);
      const centerPlane = vertex.clone().sub(new THREE.Vector3(entry.x, sampler.sampleHeight(entry.x, entry.z), entry.z)).dot(normal);
      expect(Math.abs(centerPlane - LEAF_LITTER_SURFACE_LIFT)).toBeLessThan(0.018);
    }
    geometry.dispose();
    mesh.dispose();
  });
  it("exports continuous region-aware mowing metadata matching the terrain lane coordinate", () => {
    const { areas, lines, points } = syntheticTurfFixture();
    const detail = createGroundDetailLookup(areas, lines, points);
    const a = detail.sampleTurf(40, 12);
    const b = detail.sampleTurf(40, 13.25);

    expect(Math.hypot(a.mowingAxisX, a.mowingAxisZ)).toBeCloseTo(1, 6);
    expect(a.mowingStrength).toBeGreaterThan(0.035);
    expect(a.mowingBandWidth).toBeGreaterThan(4);
    expect(Number.isFinite(a.mowingCoordinateOffset)).toBe(true);

    const laneCoordinate = (x: number, z: number, sample: typeof a) =>
      (x * -sample.mowingAxisZ + z * sample.mowingAxisX) / sample.mowingBandWidth + sample.mowingCoordinateOffset;
    const measuredDelta = laneCoordinate(40, 13.25, b) - laneCoordinate(40, 12, a);
    const worldDelta = (1.25 * a.mowingAxisX) / a.mowingBandWidth;
    expect(measuredDelta).toBeCloseTo(worldDelta, 8);
    expect(a.mowingStrength).toBeCloseTo(b.mowingStrength, 8);
    expect(a.mowingBandWidth).toBeCloseTo(b.mowingBandWidth, 8);
  });

});
