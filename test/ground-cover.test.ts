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
  return generateNearTurfEntries({
    centerX,
    centerZ,
    quality,
    detail: detailFor(world),
    lawnAreaId: "test-lawn",
    axis: { ox: 0, oz: -70, dx: 0, dz: 1, length: 140 },
  });
}

describe("procedural turf clump geometry", () => {
  it("uses curved distributed blades with carpet-integrated normals and restrained cost", () => {
    const geometry = buildTurfClumpGeometry();
    const positions = geometry.getAttribute("position");
    const colors = geometry.getAttribute("color");
    const normals = geometry.getAttribute("normal");
    const index = geometry.getIndex();
    expect(index).not.toBeNull();
    expect(index!.count / 3).toBe(TURF_CLUMP_TRIANGLE_COUNT);
    expect(TURF_CLUMP_TRIANGLE_COUNT).toBe(12);
    expect(positions.count).toBe(20);
    let maxY = 0;
    let narrowestBase = Infinity;
    let minRootX = Infinity;
    let maxRootX = -Infinity;
    let minRootZ = Infinity;
    let maxRootZ = -Infinity;
    for (let blade = 0; blade < 4; blade += 1) {
      const offset = blade * 5;
      const baseWidth = Math.hypot(positions.getX(offset) - positions.getX(offset + 1), positions.getZ(offset) - positions.getZ(offset + 1));
      narrowestBase = Math.min(narrowestBase, baseWidth);
      const rootX = (positions.getX(offset) + positions.getX(offset + 1)) / 2;
      const rootZ = (positions.getZ(offset) + positions.getZ(offset + 1)) / 2;
      const midX = (positions.getX(offset + 2) + positions.getX(offset + 3)) / 2;
      const midZ = (positions.getZ(offset + 2) + positions.getZ(offset + 3)) / 2;
      const tipX = positions.getX(offset + 4);
      const tipZ = positions.getZ(offset + 4);
      minRootX = Math.min(minRootX, rootX);
      maxRootX = Math.max(maxRootX, rootX);
      minRootZ = Math.min(minRootZ, rootZ);
      maxRootZ = Math.max(maxRootZ, rootZ);
      const midOffset = Math.hypot(midX - rootX, midZ - rootZ);
      const tipOffset = Math.hypot(tipX - rootX, tipZ - rootZ);
      expect(tipOffset).toBeGreaterThan(midOffset);
      expect(colors.getY(offset)).toBeLessThan(colors.getY(offset + 4));
    }
    for (let vertex = 0; vertex < positions.count; vertex += 1) {
      maxY = Math.max(maxY, positions.getY(vertex));
      expect(normals.getX(vertex)).toBeCloseTo(0, 5);
      expect(normals.getY(vertex)).toBeCloseTo(1, 5);
      expect(normals.getZ(vertex)).toBeCloseTo(0, 5);
    }
    expect(narrowestBase).toBeLessThan(0.04);
    expect(maxRootX - minRootX).toBeGreaterThan(0.08);
    expect(maxRootZ - minRootZ).toBeGreaterThan(0.08);
    expect(maxY).toBeCloseTo(1, 5);
    geometry.dispose();
  });
});

describe("near-field turf generation", () => {
  it("meets the high-quality density, spacing, radius, and instance budget contract", () => {
    const entries = nearEntries(turfWorld());
    const config = NEAR_TURF_QUALITY_CONFIG.high;
    expect(config.radius).toBeGreaterThanOrEqual(10);
    expect(config.radius).toBeLessThanOrEqual(14);
    expect(config.spacing).toBeGreaterThanOrEqual(0.32);
    expect(config.spacing).toBeLessThanOrEqual(0.45);
    expect(entries.length).toBeGreaterThan(1800);
    expect(entries.length).toBeLessThanOrEqual(config.budget);
    const area = Math.PI * config.radius * config.radius;
    expect(entries.length / area).toBeGreaterThan(4.5);
    expect(entries.length / area).toBeLessThan(8);
    expect(Math.max(...entries.map((entry) => Math.hypot(entry.x - 21, entry.z - 21)))).toBeLessThanOrEqual(config.radius + 0.01);
    const outer = entries.filter((entry) => Math.hypot(entry.x - 21, entry.z - 21) > config.radius * 0.9);
    expect(outer.length).toBeGreaterThan(0);
    expect(Math.max(...outer.map((entry) => entry.ringScale))).toBeLessThan(0.7);
  });

  it("classifies Lawn separately from ordinary grass and keeps height ranges scale-correct", () => {
    const world = turfWorld({ sports: true });
    const detail = detailFor(world);
    const axis = { ox: 0, oz: -70, dx: 0, dz: 1, length: 140 };
    const lawn = generateNearTurfEntries({ centerX: 21, centerZ: 21, quality: "high", detail, lawnAreaId: "test-lawn", axis });
    const ordinary = generateNearTurfEntries({ centerX: 90, centerZ: 21, quality: "high", detail, lawnAreaId: "test-lawn", axis });
    expect(lawn.length).toBeGreaterThan(500);
    expect(ordinary.length).toBeGreaterThan(300);
    expect(lawn.every((entry) => entry.kind === "lawn")).toBe(true);
    expect(ordinary.every((entry) => entry.kind === "sports")).toBe(true);
    expect(Math.min(...lawn.map((entry) => entry.scaleY))).toBeGreaterThanOrEqual(0.069);
    expect(Math.max(...lawn.map((entry) => entry.scaleY))).toBeLessThanOrEqual(0.161);
    expect(Math.min(...ordinary.map((entry) => entry.scaleY))).toBeGreaterThanOrEqual(0.119);
    expect(Math.max(...ordinary.map((entry) => entry.scaleY))).toBeLessThanOrEqual(0.281);
    const lawnYawSpread = Math.max(...lawn.map((entry) => entry.yaw)) - Math.min(...lawn.map((entry) => entry.yaw));
    const ordinaryYawSpread = Math.max(...ordinary.map((entry) => entry.yaw)) - Math.min(...ordinary.map((entry) => entry.yaw));
    expect(lawnYawSpread).toBeLessThan(0.45);
    expect(ordinaryYawSpread).toBeGreaterThan(2.5);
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
    const triangles = (productionNear.count + productionStatic.count) * TURF_CLUMP_TRIANGLE_COUNT;
    expect(productionStatic.count).toBeLessThanOrEqual(STATIC_TURF_TARGET);
    expect(productionNear.count).toBeLessThanOrEqual(NEAR_TURF_QUALITY_CONFIG.high.budget);
    expect(triangles).toBeLessThanOrEqual(45_000);
    cover.dispose();
    productionCover.dispose();
  }, 20_000);
});
