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
import { mulberry32 } from "../src/game/world/geo";
import type { TerrainSampler } from "../src/game/world/terrain-sampler";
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

function legacyNearTurfCount(world: WorldSnapshot, centerX: number, centerZ: number): number {
  const detail = detailFor(world);
  const config = NEAR_TURF_QUALITY_CONFIG.high;
  const cellX = Math.floor(centerX / NEAR_TURF_CELL_SIZE) * NEAR_TURF_CELL_SIZE + NEAR_TURF_CELL_SIZE / 2;
  const cellZ = Math.floor(centerZ / NEAR_TURF_CELL_SIZE) * NEAR_TURF_CELL_SIZE + NEAR_TURF_CELL_SIZE / 2;
  let count = 0;
  for (let ix = Math.floor((cellX - config.radius) / config.spacing); ix <= Math.ceil((cellX + config.radius) / config.spacing); ix += 1) {
    for (let iz = Math.floor((cellZ - config.radius) / config.spacing); iz <= Math.ceil((cellZ + config.radius) / config.spacing); iz += 1) {
      const x = (ix + 0.5) * config.spacing;
      const z = (iz + 0.5) * config.spacing;
      if (Math.hypot(x - cellX, z - cellZ) > config.radius) continue;
      const placement = detail.samplePlacement(x, z);
      if (placement.regionKind === null || placement.hardscape || placement.corridor > 0) continue;
      const gridSeed = (Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(91, 1442695041)) >>> 0;
      const seed = Math.floor(mulberry32(gridSeed)() * 0xffffffff) >>> 0;
      const selectNoise = mulberry32(seed)();
      const wearPenalty = placement.wear * 0.3;
      if (selectNoise <= Math.max(0, Math.min(1, 1 - wearPenalty))) count += 1;
    }
  }
  return count;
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

describe("procedural turf surface carrier geometry", () => {
  it("uses a flat unit surface carrier with terrain-conformance and fade attributes", () => {
    const geometry = buildTurfClumpGeometry(7);
    const positions = geometry.getAttribute("position");
    const colors = geometry.getAttribute("color");
    const normals = geometry.getAttribute("normal");
    const uvs = geometry.getAttribute("uv");
    const cornerHeights = geometry.getAttribute("uvaTurfCornerHeights");
    const cornerNormalX = geometry.getAttribute("uvaTurfCornerNormalX");
    const cornerNormalY = geometry.getAttribute("uvaTurfCornerNormalY");
    const cornerNormalZ = geometry.getAttribute("uvaTurfCornerNormalZ");
    const index = geometry.getIndex();
    expect(index).not.toBeNull();
    expect(index!.count / 3).toBe(TURF_CLUMP_TRIANGLE_COUNT);
    expect(TURF_CLUMP_TRIANGLE_COUNT).toBe(2);
    expect(positions.count).toBe(4);
    expect(uvs.count).toBe(4);
    expect(cornerHeights.count).toBe(7);
    expect(cornerHeights.itemSize).toBe(4);
    for (const attribute of [cornerNormalX, cornerNormalY, cornerNormalZ]) {
      expect(attribute.count).toBe(7);
      expect(attribute.itemSize).toBe(4);
    }
    for (let vertex = 0; vertex < positions.count; vertex += 1) {
      expect(positions.getY(vertex)).toBe(0);
      expect(normals.getX(vertex)).toBeCloseTo(0, 5);
      expect(normals.getY(vertex)).toBeCloseTo(1, 5);
      expect(normals.getZ(vertex)).toBeCloseTo(0, 5);
      expect(colors.getX(vertex)).toBe(1);
      expect(colors.getY(vertex)).toBe(1);
      expect(colors.getZ(vertex)).toBe(1);
    }
    expect(positions.getX(0)).toBe(-0.5);
    expect(positions.getZ(0)).toBe(-0.5);
    expect(positions.getX(2)).toBe(0.5);
    expect(positions.getZ(2)).toBe(0.5);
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
    expect(config.spacing).toBeLessThanOrEqual(0.3);
    expect(entries.length).toBeGreaterThan(3400);
    expect(entries.length).toBeLessThanOrEqual(config.budget);
    const area = Math.PI * config.radius * config.radius;
    expect(entries.length / area).toBeGreaterThan(8);
    expect(entries.length / area).toBeLessThan(16);
    expect(Math.max(...entries.map((entry) => Math.hypot(entry.x - 21, entry.z - 21)))).toBeLessThanOrEqual(config.radius + 0.01);
    const inner = entries.filter((entry) => Math.hypot(entry.x - 21, entry.z - 21) < config.radius * 0.8);
    const outer = entries.filter((entry) => Math.hypot(entry.x - 21, entry.z - 21) > config.radius * 0.96);
    expect(inner.length).toBeGreaterThan(0);
    expect(inner.every((entry) => entry.ringScale === 1)).toBe(true);
    expect(outer.length).toBeGreaterThan(0);
    expect(Math.max(...outer.map((entry) => entry.ringScale))).toBeLessThan(0.95);
    expect(Math.min(...outer.map((entry) => entry.ringScale))).toBeGreaterThan(0.86);
  });

  it("keeps pristine Lawn coverage continuous through the inner near-field carpet", () => {
    const entries = nearEntries(turfWorld());
    const config = NEAR_TURF_QUALITY_CONFIG.high;
    const cellX = 21;
    const cellZ = 21;
    const occupied = new Set(entries.map((entry) => `${Math.round(entry.x / config.spacing - 0.5)},${Math.round(entry.z / config.spacing - 0.5)}`));
    let expected = 0;
    let missing = 0;
    const innerRadius = config.radius * 0.75;
    for (let ix = Math.floor((cellX - innerRadius) / config.spacing); ix <= Math.ceil((cellX + innerRadius) / config.spacing); ix += 1) {
      for (let iz = Math.floor((cellZ - innerRadius) / config.spacing); iz <= Math.ceil((cellZ + innerRadius) / config.spacing); iz += 1) {
        const x = (ix + 0.5) * config.spacing;
        const z = (iz + 0.5) * config.spacing;
        if (Math.hypot(x - cellX, z - cellZ) > innerRadius) continue;
        expected += 1;
        if (!occupied.has(`${ix},${iz}`)) missing += 1;
      }
    }
    expect(expected).toBeGreaterThan(500);
    expect(missing).toBe(0);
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
    expect(lawn.every((entry) => entry.yaw === 0)).toBe(true);
    expect(ordinary.every((entry) => entry.yaw === 0)).toBe(true);
    expect(lawn.every((entry) => entry.scaleXZ === NEAR_TURF_QUALITY_CONFIG.high.spacing)).toBe(true);
    expect(ordinary.every((entry) => entry.scaleXZ === NEAR_TURF_QUALITY_CONFIG.high.spacing)).toBe(true);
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

  it("thins worn edge turf in spatially coherent runs instead of isolated carrier-cell dropout", () => {
    const world = turfWorld({ path: true });
    const detail = detailFor(world);
    const entries = nearEntries(world, "high", 7, 21);
    const config = NEAR_TURF_QUALITY_CONFIG.high;
    const occupied = new Set(entries.map((entry) => `${Math.round(entry.x / config.spacing - 0.5)},${Math.round(entry.z / config.spacing - 0.5)}`));
    const neighborOffsets = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
    let wornCells = 0;
    let missingWornCells = 0;
    let isolatedMissingWornCells = 0;
    for (let ix = Math.floor((7 - config.radius) / config.spacing); ix <= Math.ceil((7 + config.radius) / config.spacing); ix += 1) {
      for (let iz = Math.floor((21 - config.radius) / config.spacing); iz <= Math.ceil((21 + config.radius) / config.spacing); iz += 1) {
        const x = (ix + 0.5) * config.spacing;
        const z = (iz + 0.5) * config.spacing;
        if (Math.hypot(x - 7, z - 21) > config.radius) continue;
        const placement = detail.samplePlacement(x, z);
        if (placement.regionKind === null || placement.hardscape || placement.corridor > 0 || placement.wear <= 0) continue;
        wornCells += 1;
        if (occupied.has(`${ix},${iz}`)) continue;
        missingWornCells += 1;
        const presentNeighbors = neighborOffsets
          .filter(([dx, dz]) => occupied.has(`${ix + dx},${iz + dz}`)).length;
        if (presentNeighbors >= 3) isolatedMissingWornCells += 1;
      }
    }
    expect(wornCells).toBeGreaterThan(200);
    expect(missingWornCells).toBeGreaterThan(0);
    expect(isolatedMissingWornCells).toBeLessThanOrEqual(1);
  });

  it("keeps production worn-edge dropout dominated by coherent runs rather than isolated carrier cells", () => {
    const productionWorld = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
    const detail = detailFor(productionWorld);
    const entries = generateNearTurfEntries({ centerX: -96, centerZ: 28, quality: "high", detail });
    const config = NEAR_TURF_QUALITY_CONFIG.high;
    const key = (x: number, z: number) => `${x.toFixed(2)},${z.toFixed(2)}`;
    const occupied = new Set(entries.map((entry) => key(entry.x, entry.z)));
    const neighborOffsets = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
    const cellX = -95;
    const cellZ = 29;
    let wornCells = 0;
    let missingWornCells = 0;
    let isolatedMissingWornCells = 0;
    for (let ix = Math.floor((cellX - config.radius) / config.spacing); ix <= Math.ceil((cellX + config.radius) / config.spacing); ix += 1) {
      for (let iz = Math.floor((cellZ - config.radius) / config.spacing); iz <= Math.ceil((cellZ + config.radius) / config.spacing); iz += 1) {
        const x = (ix + 0.5) * config.spacing;
        const z = (iz + 0.5) * config.spacing;
        if (Math.hypot(x - cellX, z - cellZ) > config.radius) continue;
        const placement = detail.samplePlacement(x, z);
        if (placement.regionKind === null || placement.hardscape || placement.corridor > 0 || placement.wear <= 0) continue;
        wornCells += 1;
        if (occupied.has(key(x, z))) continue;
        missingWornCells += 1;
        const presentNeighbors = neighborOffsets
          .filter(([dx, dz]) => occupied.has(key(x + dx * config.spacing, z + dz * config.spacing))).length;
        if (presentNeighbors >= 3) isolatedMissingWornCells += 1;
      }
    }
    expect(wornCells).toBeGreaterThan(1000);
    expect(missingWornCells).toBeGreaterThan(100);
    // Independent per-cell dropout puts most missing worn-edge cells in
    // isolated checkerboard holes (about 60% in the exact-base canonical
    // reproduction). Coherent traffic thinning must make contiguous runs
    // dominate instead; the threshold is deliberately far above numerical
    // noise but far below white-dropout behavior.
    expect(isolatedMissingWornCells / missingWornCells).toBeLessThan(0.15);
  });

  it("preserves exact legacy aggregate near-entry density at canonical, open Lawn, and ordinary grass positions", () => {
    const productionWorld = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
    const detail = detailFor(productionWorld);
    for (const [centerX, centerZ] of [[-96, 28], [-66, 150], [-78, 570]] as const) {
      const entries = generateNearTurfEntries({ centerX, centerZ, quality: "high", detail });
      expect(entries.length).toBe(legacyNearTurfCount(productionWorld, centerX, centerZ));
    }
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

  it("writes terrain-conforming corner heights for continuous near surface carriers", () => {
    const world = turfWorld();
    const terrain: TerrainSampler = {
      terrain: undefined,
      hasTerrain: true,
      sampleHeight: (x, z) => x * 0.2 + z * 0.1,
      cellSizeAt: () => 2,
    };
    const cover = buildGroundCover(world, terrain, { groundDetail: detailFor(world) });
    cover.updateView(21, 21);
    const near = cover.group.getObjectByName("near-turf-clumps") as THREE.InstancedMesh;
    const cornerHeights = near.geometry.getAttribute("uvaTurfCornerHeights") as THREE.InstancedBufferAttribute;
    const cornerNormalX = near.geometry.getAttribute("uvaTurfCornerNormalX") as THREE.InstancedBufferAttribute;
    const cornerNormalY = near.geometry.getAttribute("uvaTurfCornerNormalY") as THREE.InstancedBufferAttribute;
    const cornerNormalZ = near.geometry.getAttribute("uvaTurfCornerNormalZ") as THREE.InstancedBufferAttribute;
    expect(near.count).toBeGreaterThan(0);
    const matrix = new THREE.Matrix4();
    near.getMatrixAt(0, matrix);
    const e = matrix.elements;
    const centerX = e[12]!;
    const centerZ = e[14]!;
    const width = e[0]!;
    const halfWidth = width / 2;
    const centerGround = terrain.sampleHeight(centerX, centerZ);
    expect(e[5]).toBeCloseTo(1, 6);
    expect(e[13]! - centerGround).toBeCloseTo(0.026, 5);
    expect(cornerHeights.getX(0)).toBeCloseTo(terrain.sampleHeight(centerX - halfWidth, centerZ - halfWidth) - centerGround, 5);
    expect(cornerHeights.getY(0)).toBeCloseTo(terrain.sampleHeight(centerX + halfWidth, centerZ - halfWidth) - centerGround, 5);
    expect(cornerHeights.getZ(0)).toBeCloseTo(terrain.sampleHeight(centerX + halfWidth, centerZ + halfWidth) - centerGround, 5);
    expect(cornerHeights.getW(0)).toBeCloseTo(terrain.sampleHeight(centerX - halfWidth, centerZ + halfWidth) - centerGround, 5);
    const normalLength = Math.hypot(0.2, 1, 0.1);
    expect(cornerNormalX.getX(0) / width).toBeCloseTo(-0.2 / normalLength, 5);
    expect(cornerNormalY.getX(0)).toBeCloseTo(1 / normalLength, 5);
    expect(cornerNormalZ.getX(0) / width).toBeCloseTo(-0.1 / normalLength, 5);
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
    expect(triangles).toBeLessThanOrEqual(12_000);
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
    expect(green / productionNear.count).toBeLessThan(0.34);
    // The maintained-turf calibration intentionally raises red/blue relative
    // to the legacy neon green while keeping both channels below green. These
    // linear-space bounds reject a brown/grey shift without freezing the old
    // oversaturated channel separation.
    expect(red / productionNear.count).toBeLessThan(0.205);
    expect(blue / productionNear.count).toBeLessThan(0.14);
    expect(red).toBeLessThan(green);
    expect(blue).toBeLessThan(green);
    expect(maxLuminance - minLuminance).toBeLessThan(0.065);
    cover.dispose();
    productionCover.dispose();
  }, 20_000);
});
