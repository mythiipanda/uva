import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import { createCollisionSystem } from "../src/game/world/collision";
import { pointInPolygon } from "../src/game/world/geo";
import { buildLandmarks } from "../src/game/world/landmarks";
import { buildCommercePublicRealm } from "../src/game/world/landmarks/commerce-public-realm";
import {
  COMMERCE_COURTYARD_MASKS,
  COMMERCE_TERRACE_BUILDING_IDS,
  createCommerceTerraceModel,
} from "../src/game/world/commerce-terrace-model";
import { createSink } from "../src/game/render/merge";
import { createTerrainSampler, sampleRawTerrainHeight } from "../src/game/world/terrain-sampler";
import type { Vec2, WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;

function makeModel() {
  const rawHeightAt = (x: number, z: number): number => sampleRawTerrainHeight(world.terrain!, x, z);
  return createCommerceTerraceModel(world, rawHeightAt);
}

function pointInAnyRing(x: number, z: number, rings: readonly (readonly Vec2[])[]): boolean {
  return rings.some((ring) => pointInPolygon(x, z, ring));
}

describe("Commerce terrace public realm integration", () => {
  it("builds public-realm stats from the shared terrace model with one level terrace", () => {
    const materials = createWorldMaterials();
    const terrain = createTerrainSampler(world.terrain);
    const result = buildLandmarks(world, materials, terrain);
    expect(result.group.getObjectByName("landmark-commerce-precinct")).toBeTruthy();
    const solid = createSink();
    const glazing = createSink();
    const cobb = world.buildings.find((building) => building.id === "w1290085119");
    const shumway = world.buildings.find((building) => building.id === "w1290085120");
    const stats = buildCommercePublicRealm(world, solid, glazing, terrain, cobb, shumway);
    console.log("realm-stats", JSON.stringify({
      terraceLevelCount: stats.terraceLevelCount,
      datum: stats.courtyardTerraceDatum,
      arrisEdges: stats.courtyardArrisEdges,
      copingSegments: stats.courtyardCopingSegments,
      retainingWallHeightMax: stats.courtyardRetainingWallHeightMax,
      maxGradient: stats.courtyardMaxWalkableSurfaceGradient,
      gardenRooms: stats.gardenRoomCount,
    }));
    expect(stats.terraceLevelCount).toBe(1);
    expect(stats.courtyardTerraceDatum).toBeGreaterThan(-15);
    expect(stats.courtyardTerraceDatum).toBeLessThan(-12);
    expect(stats.courtyardArrisEdges).toBeGreaterThan(4);
    expect(stats.courtyardCopingSegments).toBeGreaterThan(4);
    expect(stats.courtyardMaxWalkableSurfaceGradient).toBeLessThanOrEqual(0.02);
    materials.dispose();
  }, 120000);

  it("scan 6: collision surfaces agree with the visual terrace plate datum within strict tolerance", () => {
    const model = makeModel();
    const terrain = createTerrainSampler(world.terrain);
    const collision = createCollisionSystem(world);
    let checked = 0;
    const mismatches: string[] = [];
    const misses: string[] = [];
    for (const plate of model.plates) {
      for (const piece of plate.pieces) {
        const cx = piece.reduce((sum, p) => sum + p[0], 0) / piece.length;
        const cz = piece.reduce((sum, p) => sum + p[1], 0) / piece.length;
        // shrink sample inward: centroid of convex piece is inside; also probe quarter points
        const probes: [number, number][] = [[cx, cz]];
        for (const vertex of piece.slice(0, 3)) {
          probes.push([cx + (vertex[0] - cx) * 0.4, cz + (vertex[1] - cz) * 0.4]);
        }
        for (const [x, z] of probes) {
          if (!pointInPolygon(x, z, piece)) continue;
          checked += 1;
          const hit = collision.raycastDown(x, z, plate.datum + 0.5);
          if (hit === null) {
            misses.push(`${x.toFixed(2)},${z.toFixed(2)}`);
          } else if (Math.abs(hit - plate.datum) > 0.02) {
            mismatches.push(`${x.toFixed(2)},${z.toFixed(2)} hit=${hit.toFixed(3)} datum=${plate.datum.toFixed(3)}`);
          }
        }
      }
    }
    console.log("scan6-collision-agreement", JSON.stringify({ checked, misses: misses.length, mismatches: mismatches.length }));
    expect(checked).toBeGreaterThan(40);
    expect(misses, misses.slice(0, 8).join(";")).toHaveLength(0);
    expect(mismatches, mismatches.slice(0, 8).join(";")).toHaveLength(0);
  }, 120000);

  it("scan 6b: the post-PR76 Cobb authored entrance stair support remains effective inside its pocket", () => {
    const terrain = createTerrainSampler(world.terrain);
    const collision = createCollisionSystem(world);
    // Pocket center (45.3, 328.8): the authored stair support is the exposed
    // surface there; it must resolve to a finite height above the court datum.
    const model = makeModel();
    const probes: [number, number][] = [];
    for (let dx = -2; dx <= 2; dx += 1) {
      for (let dz = -0.6; dz <= 0.6; dz += 0.6) {
        probes.push([45.3 + dx * 0.9237 - dz * 0.383, 328.8 + dx * 0.383 + dz * 0.9237]);
      }
    }
    const hits: (number | null)[] = probes.map(([x, z]) => collision.raycastDown(x, z, model.datum + 3));
    const hit = collision.raycastDown(45.3, 328.8, model.datum + 3);
    console.log("scan6b-cobb-stair-pocket", JSON.stringify({ hit, datum: model.datum, probes: hits.length, finite: hits.filter((h) => h !== null && Number.isFinite(h)).length }));
    expect(hit).not.toBeNull();
    expect(Number.isFinite(hit!)).toBe(true);
    expect(hits.every((h) => h !== null && Number.isFinite(h))).toBe(true);
    // Court coverage does not reach the pocket: no terrace plate contains it.
    for (const plate of model.plates) {
      for (const piece of plate.pieces) {
        expect(pointInPolygon(45.3, 328.8, piece)).toBe(false);
      }
    }
  }, 120000);

  it("scan 6c: raised-bed and planted-margin collision is owned without degrading adjacent walking support", () => {
    const model = makeModel();
    const collision = createCollisionSystem(world);
    const feet = model.datum + 0.02;
    const head = model.datum + 1.75;
    const bedHits = collision.resolveCapsule(34.6, 355.15, 0.32, feet, head).map((hit) => hit.id);
    const marginHits = collision.resolveCapsule(42.3, 353.2, 0.32, feet, head).map((hit) => hit.id);
    const adjacentA = collision.resolveCapsule(34.026, 356.534, 0.32, feet, head).map((hit) => hit.id);
    const adjacentB = collision.resolveCapsule(35.174, 353.766, 0.32, feet, head).map((hit) => hit.id);
    const walkingA = collision.raycastDown(34.026, 356.534, model.datum + 0.5);
    const walkingB = collision.raycastDown(35.174, 353.766, model.datum + 0.5);
    const routeProbes: [number, number][] = [[32, 359.5], [28, 345.5], [41, 360]];
    const routeCollisions = routeProbes.map(([x, z]) => collision.resolveCapsule(x, z, 0.32, feet, head).map((hit) => hit.id));
    console.log("scan6c-bed-margin-collision", JSON.stringify({ bedHits, marginHits, adjacentA, adjacentB, walkingA, walkingB, routeCollisions }));
    expect(bedHits.some((id) => id.startsWith("commerce-terrace-raised-planter:"))).toBe(true);
    expect(marginHits.some((id) => id.startsWith("commerce-terrace-planted-margin:"))).toBe(true);
    expect(adjacentA).toHaveLength(0);
    expect(adjacentB).toHaveLength(0);
    expect(walkingA).not.toBeNull();
    expect(walkingB).not.toBeNull();
    expect(Math.abs(walkingA! - model.datum)).toBeLessThanOrEqual(0.02);
    expect(Math.abs(walkingB! - model.datum)).toBeLessThanOrEqual(0.02);
    expect(routeCollisions.every((hits) => hits.length === 0)).toBe(true);
    collision.dispose();
  }, 120000);

  it("scan 9: planted-bed boundaries are coherent owned construction inside the court", () => {
    const model = makeModel();
    expect(model.plantedBeds.length).toBeGreaterThan(0);
    // Bed edges must be owned: every bed-edge boundary segment exists for beds
    // intersecting court coverage, beds must not overlap walking pieces, and
    // bed interiors must be inside positive coverage or contact bands.
    const bedEdgeSegments = model.boundarySegments.filter((segment) => segment.kind === "bed-edge");
    console.log("scan9-bed-edges", JSON.stringify({ beds: model.plantedBeds.length, bedEdgeSegments: bedEdgeSegments.length }));
    expect(bedEdgeSegments.length).toBeGreaterThan(0);
    for (const bed of model.plantedBeds) {
      const cx = bed.polygon.reduce((sum, p) => sum + p[0], 0) / bed.polygon.length;
      const cz = bed.polygon.reduce((sum, p) => sum + p[1], 0) / bed.polygon.length;
      // no walking plate piece may contain the bed center: beds are subtracted
      for (const plate of model.plates) {
        for (const piece of plate.pieces) {
          expect(pointInPolygon(cx, cz, piece)).toBe(false);
        }
      }
      // but the union mineral+bed coverage must still cover it (coherent closure)
      expect(pointInAnyRing(cx, cz, COMMERCE_COURTYARD_MASKS) || pointInAnyRing(cx, cz, model.contactBands as unknown as (readonly Vec2[])[])).toBe(true);
    }
  }, 120000);

  it("scan 1: no raw-steepness deletion/conversion machinery remains in the commerce sources", async () => {
    const fs = await import("node:fs");
    const realm = fs.readFileSync("src/game/world/landmarks/commerce-public-realm.ts", "utf8");
    const model = fs.readFileSync("src/game/world/commerce-terrace-model.ts", "utf8");
    for (const [name, source] of [["commerce-public-realm", realm], ["commerce-terrace-model", model]] as const) {
      expect(source, `${name} must not reference steepMargin`).not.toMatch(/steepMargin/i);
      expect(source, `${name} must not exclude triangles by raw steepness`).not.toMatch(/steepnessExclu/i);
      expect(source).not.toMatch(/tooSteep/i);
    }
  });
});
