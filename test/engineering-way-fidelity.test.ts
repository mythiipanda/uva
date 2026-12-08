import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import { ChunkBuilder } from "../src/game/world/chunks";
import { pushBuilding, SUPPRESSED_SAME_FOOTPRINT_DUPLICATE_BUILDING_IDS } from "../src/game/world/buildings";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { Vec2, WorldBuilding, WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const EXACT_PARENT_ENGINEERING_TRIANGLES = 1566 + 787 + 522;

function building(id: string): WorldBuilding {
  const result = world.buildings.find((candidate) => candidate.id === id);
  expect(result, id).toBeTruthy();
  return result!;
}

function ringArea(ring: readonly Vec2[]): number {
  let area = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index]!;
    const b = ring[(index + 1) % ring.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(area) / 2;
}

function pointInRing(x: number, z: number, ring: readonly Vec2[]): boolean {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const xi = ring[index]![0];
    const zi = ring[index]![1];
    const xj = ring[previous]![0];
    const zj = ring[previous]![1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function sampledOverlapCoefficient(a: WorldBuilding, b: WorldBuilding, step = 0.25): { coefficient: number; coverageA: number; coverageB: number } {
  const points = [...a.footprint, ...b.footprint];
  const minX = Math.min(...points.map((point) => point[0]));
  const maxX = Math.max(...points.map((point) => point[0]));
  const minZ = Math.min(...points.map((point) => point[1]));
  const maxZ = Math.max(...points.map((point) => point[1]));
  let countA = 0;
  let countB = 0;
  let both = 0;
  for (let x = minX + step / 2; x < maxX; x += step) {
    for (let z = minZ + step / 2; z < maxZ; z += step) {
      const inA = pointInRing(x, z, a.footprint);
      const inB = pointInRing(x, z, b.footprint);
      if (inA) countA += 1;
      if (inB) countB += 1;
      if (inA && inB) both += 1;
    }
  }
  return {
    coefficient: both / Math.max(1, countA + countB - both),
    coverageA: both / Math.max(1, countA),
    coverageB: both / Math.max(1, countB),
  };
}

function objectTriangles(object: THREE.Object3D): number {
  let triangles = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      triangles += (child.geometry.index ? child.geometry.index.count : child.geometry.getAttribute("position").count) / 3;
    }
  });
  return Math.round(triangles);
}

function meshCount(object: THREE.Object3D): number {
  let count = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) count += 1;
  });
  return count;
}

describe("Engineering Way walking-scale fidelity correction", () => {
  it("keeps the three corrected landmarks inside their construction budgets with two merged material meshes each", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials, createTerrainSampler(world.terrain));
    const expectations = new Map([
      ["landmark-thornton-hall", 3500],
      ["landmark-olsson-hall", 2500],
      ["landmark-wilsdorf-hall", 3000],
    ]);
    let combined = 0;
    for (const [name, maximum] of expectations) {
      const landmark = result.group.getObjectByName(name);
      expect(landmark, name).toBeTruthy();
      expect(meshCount(landmark!), name).toBe(2);
      const triangles = objectTriangles(landmark!);
      expect(triangles, name).toBeLessThanOrEqual(maximum);
      expect(landmark!.userData.triangleBudget.total).toBe(triangles);
      combined += triangles;
    }
    expect(combined - EXACT_PARENT_ENGINEERING_TRIANGLES).toBeLessThanOrEqual(6000);
    materials.dispose();
  });

  it("records the reference-backed architectural identity systems corrected in this lane", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(world, materials, createTerrainSampler(world.terrain));
    expect(result.group.getObjectByName("landmark-thornton-hall")!.userData.features).toMatchObject({
      tripleArchedCourtEntrance: true,
      centralEntryHierarchy: "three-dark-recessed-round-arched-doorways-wider-center",
      axialBrickCourtThreshold: true,
      warmBrickAxialCourtApproach: true,
      mutedOliveCourtTurf: true,
      lowPlantedEntryBeds: 2,
      layeredFoundationShrubs: 18,
      foundationPlantingEntryGaps: true,
      groundedCourtyardBenches: 2,
      recessedDarkSashGlass: true,
      fineSashMuntinAssemblies: true,
      masonryPlinthContact: true,
    });
    expect(result.group.getObjectByName("landmark-olsson-hall")!.userData.features).toMatchObject({
      coherentClosedGableRoofVolume: true,
      groundedLandingAndStairRun: true,
      metalStairHandrails: true,
      sashWindowBays: 6,
    });
    expect(result.group.getObjectByName("landmark-wilsdorf-hall")!.userData.features).toMatchObject({
      subdividedMetalCurtainWallGrid: "3-columns-by-4-rows",
      brickPiersFlankingCurtainWall: true,
      tallArchitecturalPrecastStairElement: true,
      horizontalRibbonWindowBandsOnPrecastTower: 5,
      standingSeamMetalRoofSlopeOverGlassBay: true,
      broadDarkMetalHippedRoofOverhang: true,
      lowBrickPlanterRetainingEdges: 2,
      groundedEntryStepsAndMetalRails: true,
    });
    materials.dispose();
  });

  it("confirms and narrowly suppresses only the two same-footprint duplicate shells", () => {
    expect([...SUPPRESSED_SAME_FOOTPRINT_DUPLICATE_BUILDING_IDS].sort()).toEqual(["w341569770", "w341688937"]);
    const pairs = [
      ["w44528325", "w341569770"],
      ["w44528393", "w341688937"],
    ] as const;
    for (const [canonicalId, duplicateId] of pairs) {
      const canonical = building(canonicalId);
      const duplicate = building(duplicateId);
      const overlap = sampledOverlapCoefficient(canonical, duplicate);
      expect(ringArea(canonical.footprint)).toBeGreaterThan(800);
      expect(overlap.coefficient, `${canonicalId}/${duplicateId} coefficient`).toBeGreaterThan(0.94);
      expect(overlap.coverageA, `${canonicalId}/${duplicateId} canonical coverage`).toBeGreaterThan(0.94);
      expect(overlap.coverageB, `${canonicalId}/${duplicateId} duplicate coverage`).toBeGreaterThan(0.94);

      const duplicateChunks = new ChunkBuilder();
      pushBuilding(duplicateChunks, duplicate);
      expect(duplicateChunks.chunkCount, `${duplicateId} should emit no ordinary renderer shell`).toBe(0);

      const canonicalChunks = new ChunkBuilder();
      pushBuilding(canonicalChunks, canonical);
      expect(canonicalChunks.chunkCount, `${canonicalId} remains the canonical measured shell`).toBeGreaterThan(0);
    }
  });
});
