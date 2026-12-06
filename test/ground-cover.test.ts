import * as THREE from "three";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildGroundCover,
  buildTurfClumpGeometry,
  generateNearTurfEntries,
  NEAR_TURF_CELL_SIZE,
  NEAR_TURF_QUALITY_CONFIG,
  STATIC_TURF_TARGET,
  TURF_CLUMP_TRIANGLE_COUNT,
} from "../src/game/world/groundCover";
import { createGroundDetailLookup } from "../src/game/world/ground-detail";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import type { WorldSnapshot } from "../src/types/world";

function turfWorld(options: { path?: boolean; plaza?: boolean; sports?: boolean } = {}): WorldSnapshot {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: -80, minZ: -80, maxX: 110, maxZ: 80 };
  world.areas.push({
    id: "test-lawn",
    kind: "grass",
    outline: [[-60, -60], [60, -60], [60, 60], [-60, 60]],
  });
  if (options.sports) {
    world.areas.push({
      id: "practice-field",
      kind: "sports",
      outline: [[62, -60], [105, -60], [105, 60], [62, 60]],
    });
  }
  if (options.path) {
    world.lines.push({
      id: "cross-path",
      kind: "path",
      points: [[0, -70], [0, 70]],
      width: 4,
      circulation: { feature: "footway", surface: "concrete" },
    });
  }
  if (options.plaza) {
    world.areas.push({
      id: "plaza-inset",
      kind: "plaza",
      outline: [[10, -10], [24, -10], [24, 10], [10, 10]],
    });
  }
  return world;
}

function detailFor(world: WorldSnapshot) {
  return createGroundDetailLookup(world.areas, world.lines, world.points);
}

function nearEntries(world: WorldSnapshot, quality: "low" | "medium" | "high" = "high", centerX = 21, centerZ = 21) {
  const axis = { ox: 0, oz: -70, dx: 0, dz: 1, length: 140 };
  return generateNearTurfEntries({
    centerX,
    centerZ,
    quality,
    detail: detailFor(world),
    lawnAreaId: "test-lawn",
    axis,
    lawnLayout: { axis, areaId: "test-lawn", breaks: [], minT: 0, maxT: 140, minL: -60, maxL: 60 },
  });
}

describe("procedural turf clump geometry", () => {
  it("uses a low irregular surface carrier with compressed carpet values", () => {
    const geometry = buildTurfClumpGeometry();
    const positions = geometry.getAttribute("position");
    const colors = geometry.getAttribute("color");
    const normals = geometry.getAttribute("normal");
    const index = geometry.getIndex();
    expect(index).not.toBeNull();
    expect(index!.count / 3).toBe(TURF_CLUMP_TRIANGLE_COUNT);
    expect(TURF_CLUMP_TRIANGLE_COUNT).toBe(4);
    expect(positions.count).toBe(5);
    expect(positions.getY(0)).toBeCloseTo(1, 5);
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let minGreen = Infinity;
    let maxGreen = 0;
    for (let vertex = 0; vertex < positions.count; vertex += 1) {
      minX = Math.min(minX, positions.getX(vertex));
      maxX = Math.max(maxX, positions.getX(vertex));
      minZ = Math.min(minZ, positions.getZ(vertex));
      maxZ = Math.max(maxZ, positions.getZ(vertex));
      minGreen = Math.min(minGreen, colors.getY(vertex));
      maxGreen = Math.max(maxGreen, colors.getY(vertex));
      expect(normals.getX(vertex)).toBeCloseTo(0, 5);
      expect(normals.getY(vertex)).toBeCloseTo(1, 5);
      expect(normals.getZ(vertex)).toBeCloseTo(0, 5);
    }
    for (let vertex = 1; vertex < positions.count; vertex += 1) {
      expect(positions.getY(vertex)).toBeLessThan(0.3);
    }
    expect(maxX - minX).toBeGreaterThan(0.24);
    expect(maxZ - minZ).toBeGreaterThan(0.22);
    expect(maxGreen).toBeLessThan(1.04);
    expect(maxGreen / minGreen).toBeLessThan(1.04);
    for (let triangle = 0; triangle < index!.count; triangle += 3) {
      const ia = index!.getX(triangle);
      const ib = index!.getX(triangle + 1);
      const ic = index!.getX(triangle + 2);
      const ax = positions.getX(ib) - positions.getX(ia);
      const az = positions.getZ(ib) - positions.getZ(ia);
      const bx = positions.getX(ic) - positions.getX(ia);
      const bz = positions.getZ(ic) - positions.getZ(ia);
      expect(az * bx - ax * bz).toBeGreaterThan(0);
    }
    geometry.dispose();
  });
});

describe("near-field turf generation", () => {
  it("meets the high-quality density, spacing, radius, and instance budget contract", () => {
    const entries = nearEntries(turfWorld());
    const config = NEAR_TURF_QUALITY_CONFIG.high;
    expect(config.radius).toBeGreaterThanOrEqual(10);
    expect(config.radius).toBeLessThanOrEqual(12);
    expect(config.spacing).toBeGreaterThanOrEqual(0.2);
    expect(config.spacing).toBeLessThanOrEqual(0.26);
    expect(entries.length).toBeGreaterThan(3400);
    expect(entries.length).toBeLessThanOrEqual(config.budget);
    const area = Math.PI * config.radius * config.radius;
    expect(entries.length / area).toBeGreaterThan(8);
    expect(entries.length / area).toBeLessThan(16);
    expect(Math.max(...entries.map((entry) => Math.hypot(entry.x - 21, entry.z - 21)))).toBeLessThanOrEqual(config.radius + 0.01);
    const outer = entries.filter((entry) => Math.hypot(entry.x - 21, entry.z - 21) > config.radius * 0.9);
    expect(outer.length).toBeGreaterThan(0);
    expect(Math.max(...outer.map((entry) => entry.ringScale))).toBeLessThan(0.9);
    expect(Math.min(...outer.map((entry) => entry.ringScale))).toBeGreaterThan(0.78);
  });

  it("classifies Lawn separately from ordinary grass and keeps height ranges scale-correct", () => {
    const world = turfWorld({ sports: true });
    const detail = detailFor(world);
    const axis = { ox: 0, oz: -70, dx: 0, dz: 1, length: 140 };
    const lawnLayout = { axis, areaId: "test-lawn", breaks: [], minT: 0, maxT: 140, minL: -60, maxL: 60 };
    const lawn = generateNearTurfEntries({ centerX: 21, centerZ: 21, quality: "high", detail, lawnAreaId: "test-lawn", axis, lawnLayout });
    const ordinary = generateNearTurfEntries({ centerX: 90, centerZ: 21, quality: "high", detail, lawnAreaId: "test-lawn", axis, lawnLayout });
    expect(lawn.length).toBeGreaterThan(500);
    expect(ordinary.length).toBeGreaterThan(300);
    expect(lawn.every((entry) => entry.kind === "lawn")).toBe(true);
    expect(ordinary.every((entry) => entry.kind === "sports")).toBe(true);
    expect(Math.min(...lawn.map((entry) => entry.scaleY))).toBeGreaterThanOrEqual(0.017);
    expect(Math.max(...lawn.map((entry) => entry.scaleY))).toBeLessThanOrEqual(0.036);
    expect(Math.min(...ordinary.map((entry) => entry.scaleY))).toBeGreaterThanOrEqual(0.027);
    expect(Math.max(...ordinary.map((entry) => entry.scaleY))).toBeLessThanOrEqual(0.056);
    const lawnYawSpread = Math.max(...lawn.map((entry) => entry.yaw)) - Math.min(...lawn.map((entry) => entry.yaw));
    const ordinaryYawSpread = Math.max(...ordinary.map((entry) => entry.yaw)) - Math.min(...ordinary.map((entry) => entry.yaw));
    expect(lawnYawSpread).toBeGreaterThan(2.5);
    expect(ordinaryYawSpread).toBeGreaterThan(2.5);
    expect(lawn.some((entry) => entry.mowing > 0.45)).toBe(true);
    expect(lawn.some((entry) => entry.mowing < -0.35)).toBe(true);
    expect(lawn.every((entry) => Math.abs(entry.mowing) <= 1)).toBe(true);
    expect(ordinary.every((entry) => entry.mowing === 0)).toBe(true);
  });

  it("exacts excludes path corridors and overlapping hardscape while retaining edge density", () => {
    const world = turfWorld({ path: true, plaza: true });
    const entries = nearEntries(world, "high", 7, 21);
    expect(entries.length).toBeGreaterThan(500);
    expect(entries.some((entry) => Math.abs(entry.x) <= 2.01)).toBe(false);
    expect(entries.some((entry) => entry.x >= 10 && entry.x <= 24 && entry.z >= -10 && entry.z <= 10)).toBe(false);
    const nearPathEdge = entries.filter((entry) => Math.abs(entry.x) > 2.01 && Math.abs(entry.x) < 5.2);
    expect(nearPathEdge.length).toBeGreaterThan(20);
  });

  it("is deterministic for a quantized cell and scales radius and count by quality", () => {
    const world = turfWorld();
    const first = nearEntries(world);
    const second = nearEntries(world);
    expect(second).toEqual(first);
    const shiftedInsideCell = nearEntries(world, "high", 20.7, 20.7);
    expect(shiftedInsideCell).toEqual(first);
    const medium = nearEntries(world, "medium");
    const low = nearEntries(world, "low");
    expect(first.length).toBeGreaterThan(medium.length);
    expect(medium.length).toBeGreaterThan(low.length);
    expect(medium.length).toBeLessThanOrEqual(NEAR_TURF_QUALITY_CONFIG.medium.budget);
    expect(low.length).toBeLessThanOrEqual(NEAR_TURF_QUALITY_CONFIG.low.budget);
  });
});

describe("ground cover system regeneration and budget", () => {
  it("regenerates near turf only when crossing quantized world cells", () => {
    const world = turfWorld();
    const cover = buildGroundCover(world, undefined, { groundDetail: detailFor(world) });
    cover.updateView(21, 21);
    expect(cover.stats.nearRegenerations).toBe(1);
    cover.updateView(21.4, 21.4);
    cover.updateView(21.9, 21.9);
    expect(cover.stats.nearRegenerations).toBe(1);
    cover.updateView(21 + NEAR_TURF_CELL_SIZE + 0.1, 21);
    expect(cover.stats.nearRegenerations).toBe(2);
    cover.setQuality("medium");
    expect(cover.stats.nearRegenerations).toBe(3);
    cover.dispose();
  });

  it("keeps high-quality converted grass within the instanced triangle budget and uses dynamic near instances", () => {
    const world = turfWorld();
    const cover = buildGroundCover(world, undefined, { groundDetail: detailFor(world) });
    cover.updateView(21, 21);
    const near = cover.group.getObjectByName("near-turf-clumps") as THREE.InstancedMesh;
    const staticGrass = cover.group.getObjectByName("grass-tufts") as THREE.InstancedMesh;
    expect(near.instanceMatrix.usage).toBe(THREE.DynamicDrawUsage);
    expect(near.frustumCulled).toBe(false);
    const productionWorld = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
    const productionDetail = createGroundDetailLookup(productionWorld.areas, productionWorld.lines, productionWorld.points);
    const productionCover = buildGroundCover(productionWorld, undefined, { groundDetail: productionDetail });
    productionCover.updateView(-66, 150);
    const productionNear = productionCover.group.getObjectByName("near-turf-clumps") as THREE.InstancedMesh;
    const productionStatic = productionCover.group.getObjectByName("grass-tufts") as THREE.InstancedMesh;
    productionCover.setSeason("autumn");
    const triangles = (productionNear.count + productionStatic.count) * TURF_CLUMP_TRIANGLE_COUNT;
    expect(productionStatic.count).toBeLessThanOrEqual(STATIC_TURF_TARGET);
    expect(productionNear.count).toBeLessThanOrEqual(NEAR_TURF_QUALITY_CONFIG.high.budget);
    expect(triangles).toBeLessThanOrEqual(30_000);
    expect((productionNear.material as THREE.MeshLambertMaterial).customProgramCacheKey()).toContain("turf-distance-fade");
    const colors = productionNear.instanceColor;
    expect(colors).not.toBeNull();
    let red = 0;
    let green = 0;
    let blue = 0;
    let minLuminance = Infinity;
    let maxLuminance = 0;
    for (let i = 0; i < productionNear.count; i += 1) {
      const r = colors!.getX(i);
      const g = colors!.getY(i);
      const b = colors!.getZ(i);
      const luminance = r * 0.2126 + g * 0.7152 + b * 0.0722;
      red += r;
      green += g;
      blue += b;
      minLuminance = Math.min(minLuminance, luminance);
      maxLuminance = Math.max(maxLuminance, luminance);
    }
    expect(green / productionNear.count).toBeGreaterThan(0.16);
    expect(green / productionNear.count).toBeLessThan(0.25);
    expect(red / productionNear.count).toBeLessThan(0.18);
    expect(blue / productionNear.count).toBeLessThan(0.1);
    expect(maxLuminance - minLuminance).toBeLessThan(0.065);
    cover.dispose();
    productionCover.dispose();
  }, 20_000);
});
