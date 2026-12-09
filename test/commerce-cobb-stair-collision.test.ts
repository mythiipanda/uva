import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import { createCollisionSystem } from "../src/game/world/collision";
import { buildLandmarks } from "../src/game/world/landmarks";
import { facadeEdges, facadePoint, nearestEdge, projectAlong, type FacadeEdge } from "../src/game/world/landmarks/fabric";
import { COMMERCE_PRECINCT_BUILDING_IDS } from "../src/game/world/landmarks/commerce";
import { COBB_STAIR_TERRAIN_OWNERSHIP_POLYGON } from "../src/game/world/terrain";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const STAIR_WIDTH = 5.4;
const STAIR_DEPTH = 1.75;

interface ScannedTriangle {
  a: readonly [number, number, number];
  b: readonly [number, number, number];
  c: readonly [number, number, number];
}

function collectTriangles(root: THREE.Object3D): ScannedTriangle[] {
  const triangles: ScannedTriangle[] = [];
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const position = object.geometry.getAttribute("position") as THREE.BufferAttribute | undefined;
    if (!position) return;
    const index = object.geometry.index;
    const vertexAt = (at: number): [number, number, number] => {
      const vertex = index ? index.getX(at) : at;
      return [position.getX(vertex), position.getY(vertex), position.getZ(vertex)];
    };
    const count = index ? index.count : position.count;
    for (let at = 0; at + 2 < count; at += 3) {
      triangles.push({ a: vertexAt(at), b: vertexAt(at + 1), c: vertexAt(at + 2) });
    }
  });
  return triangles;
}

function yAtXZ(triangle: ScannedTriangle, x: number, z: number): number | null {
  const [a, b, c] = [triangle.a, triangle.b, triangle.c];
  const denominator = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
  if (Math.abs(denominator) < 1e-9) return null;
  const wa = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / denominator;
  const wb = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / denominator;
  const wc = 1 - wa - wb;
  if (wa < -1e-7 || wb < -1e-7 || wc < -1e-7) return null;
  return wa * a[1] + wb * b[1] + wc * c[1];
}

function cobbEntrance(): { edge: FacadeEdge; along: number } {
  const building = world.buildings.find((candidate) => candidate.id === COMMERCE_PRECINCT_BUILDING_IDS.cobb);
  if (!building) throw new Error("missing Cobb building");
  const edge = nearestEdge(facadeEdges(building.footprint).filter((candidate) => candidate.length >= 4), 45.3, 328.8);
  if (!edge) throw new Error("missing Cobb front edge");
  return { edge, along: projectAlong(edge, 45.3, 328.8) };
}

function deterministicVisualProfile(terrain: ReturnType<typeof createTerrainSampler>, edge: FacadeEdge, along: number): {
  lowerY: number;
  upperY: number;
  treads: Array<{ start: number; end: number; topY: number }>;
  outerLandingTop: number;
} {
  const [gradeX, gradeZ] = facadePoint(edge, along, 0.65);
  const upperY = terrain.sampleHeight(gradeX, gradeZ) + 0.42;
  const [outerX, outerZ] = facadePoint(edge, along, STAIR_DEPTH + 0.05);
  const lowerY = terrain.sampleHeight(outerX, outerZ);
  const rise = Math.max(0.24, upperY - lowerY);
  const stepCount = Math.max(3, Math.ceil(rise / 0.18));
  const landingCount = stepCount > 8 ? Math.floor((stepCount - 1) / 6) : 0;
  const outerLandingDepth = Math.min(0.36, Math.max(0.18, STAIR_DEPTH * 0.12));
  const treadDepth = (STAIR_DEPTH - outerLandingDepth - landingCount * 0.5) / stepCount;
  const treads: Array<{ start: number; end: number; topY: number }> = [];
  let cursor = 0;
  for (let step = 0; step < stepCount; step += 1) {
    const landing = landingCount > 0 && (step + 1) % 6 === 0 && step < stepCount - 1;
    const runDepth = treadDepth + (landing ? 0.5 : 0);
    const progress = 1 - (step + 0.5) / stepCount;
    treads.push({ start: cursor, end: cursor + runDepth, topY: lowerY + rise * progress + 0.035 });
    cursor += runDepth;
  }
  return { lowerY, upperY, treads, outerLandingTop: lowerY + 0.018 };
}

function expectedWalkingPlane(outward: number, profile: ReturnType<typeof deterministicVisualProfile>): number {
  for (const tread of profile.treads) {
    if (outward <= tread.end) return tread.topY;
  }
  return profile.outerLandingTop;
}

describe("Cobb authored entrance stair collision support", () => {
  it("consumes the exact 5.4 m by 1.75 m terrain ownership footprint", () => {
    const ring = COBB_STAIR_TERRAIN_OWNERSHIP_POLYGON;
    expect(ring).toHaveLength(4);
    const widths = [0, 2].map((index) => Math.hypot(
      ring[(index + 1) % 4]![0] - ring[index]![0],
      ring[(index + 1) % 4]![1] - ring[index]![1],
    ));
    const depths = [1, 3].map((index) => Math.hypot(
      ring[(index + 1) % 4]![0] - ring[index]![0],
      ring[(index + 1) % 4]![1] - ring[index]![1],
    ));
    for (const width of widths) expect(width).toBeCloseTo(STAIR_WIDTH, 6);
    for (const depth of depths) expect(depth).toBeCloseTo(STAIR_DEPTH, 6);
  });

  it("supports the deterministic centerline treads and outer landing within 5 mm", () => {
    const terrain = createTerrainSampler(world.terrain);
    const collision = createCollisionSystem(world);
    const { edge, along } = cobbEntrance();
    const profile = deterministicVisualProfile(terrain, edge, along);
    expect(profile.treads).toHaveLength(5);

    const rows: Array<{ outward: number; collisionY: number; expectedY: number; error: number }> = [];
    for (const outward of [0.154, 0.462, 0.77, 1.078, 1.386, 1.645]) {
      const [x, z] = facadePoint(edge, along, outward);
      const collisionY = collision.raycastDown(x, z, 0);
      const expectedY = expectedWalkingPlane(outward, profile);
      expect(collisionY).not.toBeNull();
      rows.push({ outward, collisionY: collisionY!, expectedY, error: collisionY! - expectedY });
    }
    console.info(`cobb-stair-collision-centerline ${JSON.stringify(rows.map((row) => ({
      outward: row.outward,
      collisionY: Number(row.collisionY.toFixed(4)),
      expectedY: Number(row.expectedY.toFixed(4)),
      error: Number(row.error.toFixed(4)),
    })))}`);
    for (const row of rows) expect(Math.abs(row.error), `outward ${row.outward}`).toBeLessThanOrEqual(0.005);
    collision.dispose();
  });

  it("matches the emitted mineral walking planes at dense tread-interior samples", () => {
    const terrain = createTerrainSampler(world.terrain);
    const collision = createCollisionSystem(world);
    const materials = createWorldMaterials();
    const landmarks = buildLandmarks(world, materials, terrain);
    const landmark = landmarks.group.getObjectByName("landmark-commerce-precinct");
    if (!landmark) throw new Error("missing commerce landmark");
    const mineralTriangles = collectTriangles(landmark);
    const { edge, along } = cobbEntrance();
    const profile = deterministicVisualProfile(terrain, edge, along);

    const samples: Array<{ outward: number; lateral: number }> = [];
    const addSurfaceSamples = (start: number, end: number): void => {
      const inward = start + 0.02;
      const outwardEnd = end - 0.02;
      for (let row = 0; row < 7; row += 1) {
        const outward = inward + ((row + 0.5) / 7) * (outwardEnd - inward);
        for (let column = 0; column < 13; column += 1) {
          const lateral = -STAIR_WIDTH / 2 + 0.02 + ((column + 0.5) / 13) * (STAIR_WIDTH - 0.04);
          samples.push({ outward, lateral });
        }
      }
    };
    for (const tread of profile.treads) addSurfaceSamples(tread.start, tread.end);
    addSurfaceSamples(profile.treads[profile.treads.length - 1]!.end, STAIR_DEPTH);

    let missingVisual = 0;
    let obstructedByPorticoColumn = 0;
    let scanned = 0;
    let maximumAbsoluteError = 0;
    const failures: string[] = [];
    for (const sample of samples) {
      // The two inner portico columns stand inside the stair rectangle at
      // facade-local outward 1.08 m. Their hexagonal plinths are vertical
      // obstruction construction, not walking planes; do not mistake their
      // horizontal plinth caps for the emitted tread surface being checked.
      if (Math.abs(sample.outward - 1.08) < 0.28 && Math.min(Math.abs(sample.lateral + 1.008), Math.abs(sample.lateral - 1.008)) < 0.28) {
        obstructedByPorticoColumn += 1;
        continue;
      }
      scanned += 1;
      const [x, z] = facadePoint(edge, along + sample.lateral, sample.outward);
      const ground = terrain.sampleHeight(x, z);
      const visualTop = mineralTriangles
        .map((triangle) => yAtXZ(triangle, x, z))
        .filter((y): y is number => y !== null && y > ground - 2.5 && y < ground + 3.5 && y <= profile.upperY + 0.026)
        .sort((a, b) => b - a)[0];
      const collisionY = collision.raycastDown(x, z, 0);
      if (visualTop === undefined || collisionY === null) {
        missingVisual += 1;
        failures.push(`${sample.outward.toFixed(3)}/${sample.lateral.toFixed(3)}:missing`);
        continue;
      }
      const error = collisionY - visualTop;
      maximumAbsoluteError = Math.max(maximumAbsoluteError, Math.abs(error));
      if (Math.abs(error) > 0.005) {
        failures.push(`${sample.outward.toFixed(3)}/${sample.lateral.toFixed(3)}:${error.toFixed(4)}`);
      }
    }

    console.info(`cobb-stair-collision-visual-scan ${JSON.stringify({
      generatedSamples: samples.length,
      scanned,
      obstructedByPorticoColumn,
      missingVisual,
      maximumAbsoluteError: Number(maximumAbsoluteError.toFixed(6)),
      failures: failures.slice(0, 8),
    })}`);
    expect(samples.length).toBe(546);
    expect(scanned).toBe(494);
    expect(missingVisual).toBe(0);
    expect(failures).toEqual([]);
    expect(maximumAbsoluteError).toBeLessThanOrEqual(0.005);

    landmarks.group.traverse((object) => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    materials.dispose();
    collision.dispose();
  }, 120_000);

  it("leaves boundary-control support outside the exact ownership polygon on continuous terrain", () => {
    const terrain = createTerrainSampler(world.terrain);
    const collision = createCollisionSystem(world);
    const { edge, along } = cobbEntrance();
    const samples: Array<{ outward: number; lateral: number; delta: number }> = [];
    for (const outward of [1.77, 1.85, 2.0]) {
      for (const lateral of [-2.7, -1.35, 0, 1.35, 2.7]) samples.push({ outward, lateral, delta: 0 });
    }
    for (const lateral of [-2.8, -2.72, 2.72, 2.8]) {
      for (const outward of [0.02, 0.44, 0.88, 1.32, 1.75]) samples.push({ outward, lateral, delta: 0 });
    }

    let maximumAbsoluteDelta = 0;
    for (const sample of samples) {
      const [x, z] = facadePoint(edge, along + sample.lateral, sample.outward);
      const collisionY = collision.raycastDown(x, z, 0);
      const terrainY = terrain.sampleHeight(x, z);
      expect(collisionY).not.toBeNull();
      sample.delta = collisionY! - terrainY;
      maximumAbsoluteDelta = Math.max(maximumAbsoluteDelta, Math.abs(sample.delta));
    }
    console.info(`cobb-stair-collision-boundary-control ${JSON.stringify({
      samples: samples.length,
      maximumAbsoluteDelta: Number(maximumAbsoluteDelta.toFixed(6)),
    })}`);
    expect(samples.length).toBe(35);
    expect(maximumAbsoluteDelta).toBeLessThanOrEqual(0.001);
    collision.dispose();
  });
});
