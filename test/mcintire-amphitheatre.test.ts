import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import { createCollisionSystem } from "../src/game/world/collision";
import { buildLandmarks } from "../src/game/world/landmarks";
import {
  MCINTIRE_STAGE_DEPTH_METERS,
  MCINTIRE_STAGE_WIDTH_METERS,
  MCINTIRE_SEATING_TIER_COUNT,
  MCINTIRE_CHEEK_FRAGMENT_COUNT,
  MCINTIRE_STEP_RISER,
  MCINTIRE_STEP_TREAD,
} from "../src/game/world/landmarks/mcintire";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const sampler = createTerrainSampler(world.terrain);

function buildMcIntire() {
  const materials = createWorldMaterials();
  const result = buildLandmarks(world, materials, sampler);
  const landmark = result.group.getObjectByName("landmark-mcintire-amphitheatre");
  expect(landmark).toBeTruthy();
  return { materials, landmark: landmark as THREE.Group };
}

function triangleCount(object: THREE.Object3D): number {
  let triangles = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      triangles += (child.geometry.index ? child.geometry.index.count : child.geometry.getAttribute("position").count) / 3;
    }
  });
  return Math.round(triangles);
}

function colorClose(actual: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, index: number, hex: number, tolerance = 0.0001): boolean {
  const expected = new THREE.Color(hex);
  return Math.abs(actual.getX(index) - expected.r) < tolerance
    && Math.abs(actual.getY(index) - expected.g) < tolerance
    && Math.abs(actual.getZ(index) - expected.b) < tolerance;
}

describe("McIntire Amphitheatre seating bowl reconstruction", () => {
  it("builds the evidence-proportioned stage and tiered bowl within the landmark triangle budget", () => {
    const { materials, landmark } = buildMcIntire();
    const triangles = triangleCount(landmark);

    expect(triangles).toBeGreaterThan(650);
    expect(triangles).toBeLessThanOrEqual(900);
    expect(landmark.userData.triangleBudget.total).toBe(triangles);
    expect(landmark.userData.features).toMatchObject({
      classicalSkeneWall: true,
      steppedSkeneEndPavilions: 2,
      blankOpenAirStageStructure: true,
      continuousCurvedStoneStepBowl: true,
      alternatingGrassSeatingStripes: false,
      stoneStepRisers: MCINTIRE_SEATING_TIER_COUNT,
      engineeredStepRiserRunMeters: 0.13,
      arrivalStepNosingLiftMeters: 0.009,
      arrivalStepNosingSegments: 3,
      outerBowlBatteredRetainingArc: true,
      stoneCheekBalustradeFragments: MCINTIRE_CHEEK_FRAGMENT_COUNT,
      radialAccessAisles: 3,
      seatingTiers: MCINTIRE_SEATING_TIER_COUNT,
      stageWings: 2,
      backstageSkene: true,
      innerArcGravelWalkwayWidthMeters: 3.048,
      centerAccessAisle: true,
      sideAccessAisles: 2,
      capacityPeople: 2500,
      naturalDepressionTerrainRegistered: true,
      inventedFenestration: false,
      measuredFacade: false,
    });
    expect(MCINTIRE_SEATING_TIER_COUNT).toBeGreaterThanOrEqual(5);
    expect(landmark.userData.features.stageFloorWidthMeters).toBeCloseTo(24.9936, 4);
    expect(landmark.userData.features.stageFloorDepthMeters).toBeCloseTo(7.0104, 4);
    expect(MCINTIRE_STAGE_WIDTH_METERS).toBeCloseTo(82 * 0.3048, 6);
    expect(MCINTIRE_STAGE_DEPTH_METERS).toBeCloseTo(23 * 0.3048, 6);
    expect(landmark.userData.provenance.stageDimensions).toMatchObject({
      widthFeet: 82,
      depthFeet: 23,
      widthMeters: 82 * 0.3048,
      depthMeters: 23 * 0.3048,
    });
    expect(landmark.userData.provenance.seatingBowl).toMatchObject({
      tierCount: MCINTIRE_SEATING_TIER_COUNT,
      outerRadiusMeters: 33.4,
      spanDegrees: 162,
    });
    expect(landmark.userData.provenance.seatingBowl.innerRadiusMeters).toBeCloseTo(20.548, 3);
    expect(landmark.userData.evidenceSources).toContain("https://studentaffairs.virginia.edu/subsite/event-management/student-activity-spaces/outdoor/amphitheatre");
    materials.dispose();
  });

  it("registers continuous stone treads as terrain-retained cut-and-fill step terraces", () => {
    const { materials, landmark } = buildMcIntire();
    const tierVertices: Array<{ x: number; y: number; z: number; radius: number; clearance: number }> = [];
    const batteredFootVertices: Array<{ clearance: number; radius: number }> = [];
    const frame = landmark.userData.provenance.seatingBowl.localFrame as {
      tangentX: number;
      tangentZ: number;
      audienceNormalX: number;
      audienceNormalZ: number;
      centerU: number;
      centerV: number;
    };

    landmark.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const position = child.geometry.getAttribute("position");
      const normal = child.geometry.getAttribute("normal");
      const color = child.geometry.getAttribute("color");
      for (let index = 0; index < position.count; index += 1) {
        const localX = position.getX(index);
        const localZ = position.getZ(index);
        const u = localX * frame.tangentX + localZ * frame.tangentZ;
        const v = localX * frame.audienceNormalX + localZ * frame.audienceNormalZ;
        const x = localX + landmark.position.x;
        const y = position.getY(index) + landmark.position.y;
        const z = localZ + landmark.position.z;
        const radius = Math.hypot(u - frame.centerU, v - frame.centerV);
        const clearance = y - sampler.sampleHeight(x, z);
        if (radius > 34.35 && radius < 34.55) {
          batteredFootVertices.push({ radius, clearance });
        }
        if (!colorClose(color, index, MCINTIRE_STEP_TREAD, 0.055) || normal.getY(index) < 0.7) continue;
        if (radius < 20.4 || radius > 33.6) continue;
        const tierDepth = (33.4 - 20.548) / MCINTIRE_SEATING_TIER_COUNT;
        const radialPhase = (((radius - 20.548) % tierDepth) + tierDepth) % tierDepth;
        const distanceToTreadBoundary = Math.min(radialPhase, tierDepth - radialPhase);
        if (distanceToTreadBoundary > 0.025) continue;
        tierVertices.push({ x, y, z, radius, clearance });
      }
    });

    expect(tierVertices.length).toBeGreaterThan(250);
    /* The reconstructed bowl is engineered cut-and-fill rather than draped
       terrain: treads may sit above the shallow natural depression, but only
       within a human-scale retained edge that is explicitly modeled. */
    expect(landmark.userData.features.outerBowlRetainingArc).toBe(true);
    expect(landmark.userData.features.outerBowlBatteredRetainingArc).toBe(true);
    expect(batteredFootVertices.length).toBeGreaterThan(20);
    for (const vertex of batteredFootVertices) {
      expect(vertex.clearance).toBeGreaterThanOrEqual(-0.65);
      expect(vertex.clearance).toBeLessThanOrEqual(-0.035);
    }
    for (const vertex of tierVertices) {
      expect(vertex.clearance).toBeGreaterThan(0.025);
      expect(vertex.clearance).toBeLessThan(1.6);
    }
    expect(Math.min(...tierVertices.map((vertex) => vertex.radius))).toBeLessThan(23);
    expect(Math.max(...tierVertices.map((vertex) => vertex.radius))).toBeGreaterThan(31);
    const inner = tierVertices.filter((vertex) => vertex.radius < 24);
    const outer = tierVertices.filter((vertex) => vertex.radius > 30);
    const averageY = (vertices: typeof tierVertices) => vertices.reduce((sum, vertex) => sum + vertex.y, 0) / vertices.length;
    expect(inner.length).toBeGreaterThan(20);
    expect(outer.length).toBeGreaterThan(20);
    expect(averageY(outer)).toBeGreaterThan(averageY(inner) + 0.45);
    materials.dispose();
  });

  it("keeps the stone bowl terrain-walkable with no new hidden collision mass", () => {
    const collision = createCollisionSystem(world);
    const cx = -214.518;
    const cz = 241;
    const tx = 0.921;
    const tz = 0.389;
    const nx = 0.389;
    const nz = -0.921;
    for (const u of [-15, 0, 15]) {
      for (const v of [22, 28, 34]) {
        const x = cx + tx * u + nx * v;
        const z = cz + tz * u + nz * v;
        const terrainY = sampler.sampleHeight(x, z);
        const groundY = collision.raycastDown(x, z, terrainY + 3);
        expect(groundY).not.toBeNull();
        expect(groundY!).toBeCloseTo(terrainY, 3);
        expect(collision.resolveCircle(x, z, 0.36, groundY!)).toEqual([]);
      }
    }
    collision.dispose();
  });
});
