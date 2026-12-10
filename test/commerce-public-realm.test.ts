import * as THREE from "three";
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
  distanceToRingBoundary,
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

type ScanTriangle = [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number],
];

interface ScanEntry {
  triangle: ScanTriangle;
  red: number;
  green: number;
  blue: number;
}

function scanMeshTriangles(object: THREE.Object3D): ScanEntry[] {
  const triangles: ScanEntry[] = [];
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const position = child.geometry.getAttribute("position");
    const color = child.geometry.getAttribute("color");
    for (let index = 0; index + 2 < position.count; index += 3) {
      triangles.push({
        triangle: [
          [position.getX(index), position.getY(index), position.getZ(index)],
          [position.getX(index + 1), position.getY(index + 1), position.getZ(index + 1)],
          [position.getX(index + 2), position.getY(index + 2), position.getZ(index + 2)],
        ],
        red: (color.getX(index) + color.getX(index + 1) + color.getX(index + 2)) / 3,
        green: (color.getY(index) + color.getY(index + 1) + color.getY(index + 2)) / 3,
        blue: (color.getZ(index) + color.getZ(index + 1) + color.getZ(index + 2)) / 3,
      });
    }
  });
  return triangles;
}

function scanCentroid(entry: ScanEntry): [number, number, number] {
  const [a, b, c] = entry.triangle;
  return [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
}

function scanNormal(triangle: ScanTriangle): [number, number, number] {
  const [a, b, c] = triangle;
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const length = Math.hypot(nx, ny, nz) || 1;
  return [nx / length, ny / length, nz / length];
}

function isPlantingColor(entry: ScanEntry): boolean {
  const green = entry.green > entry.red * 1.18 && entry.green > entry.blue * 1.18 && entry.green < 0.18;
  // The restrained woody brown is intentionally much darker than mulch/soil
  // and much less red-dominant than brick. Position/connectedness scans below
  // prevent this from becoming a metadata-only classification.
  const woody = entry.red > entry.green * 1.25
    && entry.red < 0.12
    && entry.green > entry.blue * 1.35
    && entry.blue < 0.045;
  return green || woody;
}

function planarWeights(triangle: ScanTriangle, x: number, z: number): [number, number, number] | null {
  const [a, b, c] = triangle;
  const denominator = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
  if (Math.abs(denominator) < 1e-10) return null;
  const wa = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / denominator;
  const wb = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / denominator;
  const wc = 1 - wa - wb;
  return wa >= -1e-7 && wb >= -1e-7 && wc >= -1e-7 ? [wa, wb, wc] : null;
}

function buildCommerceScanLandmark() {
  const materials = createWorldMaterials();
  const terrain = createTerrainSampler(world.terrain);
  const result = buildLandmarks(world, materials, terrain);
  const landmark = result.group.getObjectByName("landmark-commerce-precinct");
  if (!landmark) throw new Error("missing landmark-commerce-precinct");
  return {
    landmark,
    dispose: () => {
      result.group.traverse((object) => {
        if (object instanceof THREE.Mesh) object.geometry.dispose();
      });
      materials.dispose();
    },
  };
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

  it("scan 14: generated planting census is cost-neutral, connected, and free of single-apex crown control", () => {
    const model = makeModel();
    const { landmark, dispose } = buildCommerceScanLandmark();
    try {
      const ownershipRings = [
        ...model.plantedBeds.map((bed) => bed.polygon),
        ...model.plantedMargins.flatMap((margin) => margin.pieces),
      ];
      const insideOwnership = (x: number, z: number): boolean => ownershipRings.some((ring) => pointInPolygon(x, z, ring) || distanceToRingBoundary(x, z, ring) < 0.02);
      const plantingTriangles = scanMeshTriangles(landmark).filter((entry) => {
        const [cx, , cz] = scanCentroid(entry);
        return insideOwnership(cx, cz) && isPlantingColor(entry);
      });

      const parent = plantingTriangles.map((_, index) => index);
      const find = (index: number): number => (parent[index] === index ? index : (parent[index] = find(parent[index]!)));
      const union = (a: number, b: number): void => {
        const ra = find(a);
        const rb = find(b);
        if (ra !== rb) parent[rb] = ra;
      };
      const vertexOwner = new Map<string, number>();
      plantingTriangles.forEach((entry, index) => {
        for (const vertex of entry.triangle) {
          const key = `${vertex[0].toFixed(4)},${vertex[1].toFixed(4)},${vertex[2].toFixed(4)}`;
          const prior = vertexOwner.get(key);
          if (prior === undefined) vertexOwner.set(key, index);
          else union(index, prior);
        }
      });
      const components = new Map<number, { entries: ScanEntry[]; indices: number[] }>();
      plantingTriangles.forEach((entry, index) => {
        const root = find(index);
        const component = components.get(root) ?? { entries: [], indices: [] };
        component.entries.push(entry);
        component.indices.push(index);
        components.set(root, component);
      });

      const componentSummaries: unknown[] = [];
      const incidenceFailures: string[] = [];
      const crownFailures: string[] = [];
      for (const component of components.values()) {
        const incidence = new Map<string, number>();
        const vertexKeys = new Map<string, readonly [number, number, number]>();
        for (const entry of component.entries) {
          const seenInTriangle = new Set<string>();
          for (const vertex of entry.triangle) {
            const key = `${vertex[0].toFixed(4)},${vertex[1].toFixed(4)},${vertex[2].toFixed(4)}`;
            vertexKeys.set(key, vertex);
            if (!seenInTriangle.has(key)) {
              incidence.set(key, (incidence.get(key) ?? 0) + 1);
              seenInTriangle.add(key);
            }
          }
        }
        const maxIncidence = Math.max(...incidence.values());
        const maxRatio = maxIncidence / component.entries.length;
        const [cx, , cz] = scanCentroid(component.entries[0]!);
        if (maxRatio > 0.35 + 1e-9) {
          incidenceFailures.push(`${cx.toFixed(2)},${cz.toFixed(2)} ratio=${maxRatio.toFixed(3)}`);
        }

        const minY = Math.min(...component.entries.flatMap((entry) => entry.triangle.map((vertex) => vertex[1])));
        const highPoints: [number, number, number][] = [];
        for (const entry of component.entries) {
          if (!(entry.green > entry.red * 1.18)) continue;
          if (scanNormal(entry.triangle)[1] < 0.35) continue;
          const centroid = scanCentroid(entry);
          if (centroid[1] > minY + 0.13) highPoints.push(centroid);
        }
        const clusters: [number, number, number][][] = [];
        for (const point of highPoints) {
          const cluster = clusters.find((candidate) => {
            const cc = candidate.reduce((sum, p) => [sum[0] + p[0] / candidate.length, sum[1] + p[1] / candidate.length, sum[2] + p[2] / candidate.length], [0, 0, 0] as [number, number, number]);
            return Math.hypot(cc[0] - point[0], cc[2] - point[2]) < 0.07;
          });
          if (cluster) cluster.push(point);
          else clusters.push([point]);
        }
        const centers = clusters.map((cluster) => cluster.reduce((sum, p) => [sum[0] + p[0] / cluster.length, sum[1] + p[1] / cluster.length, sum[2] + p[2] / cluster.length], [0, 0, 0] as [number, number, number]));
        let maximumSeparation = 0;
        let maximumVerticalSeparation = 0;
        for (let a = 0; a < centers.length; a += 1) {
          for (let b = a + 1; b < centers.length; b += 1) {
            maximumSeparation = Math.max(maximumSeparation, Math.hypot(centers[a]![0] - centers[b]![0], centers[a]![2] - centers[b]![2]));
            maximumVerticalSeparation = Math.max(maximumVerticalSeparation, Math.abs(centers[a]![1] - centers[b]![1]));
          }
        }
        if (centers.length < 2 || (maximumSeparation < 0.12 && maximumVerticalSeparation < 0.03)) {
          crownFailures.push(`${cx.toFixed(2)},${cz.toFixed(2)} centers=${centers.length} sep=${maximumSeparation.toFixed(3)} vsep=${maximumVerticalSeparation.toFixed(3)}`);
        }
        componentSummaries.push({
          center: [Number(cx.toFixed(2)), Number(cz.toFixed(2))],
          triangles: component.entries.length,
          maxVertexIncidentRatio: Number(maxRatio.toFixed(3)),
          crownFeatureClusters: centers.length,
          crownFeatureSeparation: Number(maximumSeparation.toFixed(3)),
          crownFeatureVerticalSeparation: Number(maximumVerticalSeparation.toFixed(3)),
        });
      }

      console.log("scan14-planting-census", JSON.stringify({
        triangles: plantingTriangles.length,
        components: components.size,
        componentSummaries,
      }));
      expect(plantingTriangles.length).toBe(147);
      expect(components.size).toBe(7);
      for (const component of components.values()) {
        expect(component.entries.length).toBe(21);
      }
      expect(incidenceFailures, incidenceFailures.join(";")).toHaveLength(0);
      expect(crownFailures, crownFailures.join(";")).toHaveLength(0);
    } finally {
      dispose();
    }
  }, 120000);

  it("scan 15: upward-facing bed/margin sampling preserves exposed mulch soil instead of a continuous green blanket", () => {
    const model = makeModel();
    const { landmark, dispose } = buildCommerceScanLandmark();
    try {
      const triangles = scanMeshTriangles(landmark);
      const upwardEntries = triangles.filter((entry) => scanNormal(entry.triangle)[1] > 0.42);
      const ownershipRings = [
        ...model.plantedBeds.map((bed) => bed.polygon),
        ...model.plantedMargins.flatMap((margin) => margin.pieces),
      ];
      let samples = 0;
      let vegetation = 0;
      let exposedSoil = 0;
      let otherSurface = 0;
      const ringSummaries: unknown[] = [];
      for (const ring of ownershipRings) {
        const minX = Math.min(...ring.map((point) => point[0]));
        const maxX = Math.max(...ring.map((point) => point[0]));
        const minZ = Math.min(...ring.map((point) => point[1]));
        const maxZ = Math.max(...ring.map((point) => point[1]));
        let ringSamples = 0;
        let ringVegetation = 0;
        let ringSoil = 0;
        for (let x = minX + 0.055; x <= maxX - 0.055 + 1e-9; x += 0.11) {
          for (let z = minZ + 0.055; z <= maxZ - 0.055 + 1e-9; z += 0.11) {
            if (!pointInPolygon(x, z, ring) || distanceToRingBoundary(x, z, ring) < 0.035) continue;
            let bestY = -Infinity;
            let best: ScanEntry | null = null;
            for (const entry of upwardEntries) {
              const weights = planarWeights(entry.triangle, x, z);
              if (!weights) continue;
              const y = weights[0] * entry.triangle[0][1] + weights[1] * entry.triangle[1][1] + weights[2] * entry.triangle[2][1];
              if (y > bestY) {
                bestY = y;
                best = entry;
              }
            }
            if (!best) continue;
            samples += 1;
            ringSamples += 1;
            if (isPlantingColor(best)) {
              vegetation += 1;
              ringVegetation += 1;
            } else if (best.red > 0.09 && best.red > best.green * 1.15 && best.green > best.blue * 1.2) {
              exposedSoil += 1;
              ringSoil += 1;
            } else {
              otherSurface += 1;
            }
          }
        }
        if (ringSamples > 0) {
          ringSummaries.push({
            samples: ringSamples,
            vegetationCover: Number((ringVegetation / ringSamples).toFixed(3)),
            exposedSoilCover: Number((ringSoil / ringSamples).toFixed(3)),
          });
        }
      }
      const vegetationCover = vegetation / samples;
      const exposedSoilCover = exposedSoil / samples;
      console.log("scan15-bed-surface-exposure", JSON.stringify({
        samples,
        vegetation,
        vegetationCover: Number(vegetationCover.toFixed(3)),
        exposedSoil,
        exposedSoilCover: Number(exposedSoilCover.toFixed(3)),
        otherSurface,
        ringSummaries,
      }));
      expect(samples).toBeGreaterThan(120);
      expect(vegetationCover).toBeGreaterThan(0.005);
      expect(vegetationCover).toBeLessThan(0.35);
      expect(exposedSoilCover).toBeGreaterThan(0.55);
    } finally {
      dispose();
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
