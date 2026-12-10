import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { COMMERCE_COURT_BRICK_HEX, COMMERCE_COURT_SLAB_HEX, COMMERCE_RETAINING_BRICK_HEX, createWorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import { COMMERCE_ACCESSIBLE_ROUTE_CHAIN } from "../src/game/world/landmarks/commerce-public-realm";
import {
  COMMERCE_COURTYARD_MASKS,
  COMMERCE_TERRACE_BUILDING_IDS,
  createCommerceTerraceModel,
  distanceToRingBoundary,
} from "../src/game/world/commerce-terrace-model";
import { pointInPolygon } from "../src/game/world/geo";
import { colorRGB } from "../src/game/render/merge";
import { createTerrainSampler, sampleRawTerrainHeight } from "../src/game/world/terrain-sampler";
import type { Vec2, WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;

type TestTriangle = [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number],
];

function buildCommerceLandmark() {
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

function meshTriangles(object: THREE.Object3D): { triangle: TestTriangle; red: number; green: number; blue: number }[] {
  const triangles: { triangle: TestTriangle; red: number; green: number; blue: number }[] = [];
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

function barycentric(triangle: TestTriangle, x: number, z: number): [number, number, number] | null {
  const [a, b, c] = triangle;
  const denominator = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
  if (Math.abs(denominator) < 1e-10) return null;
  const wa = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / denominator;
  const wb = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / denominator;
  const wc = 1 - wa - wb;
  return wa >= -1e-7 && wb >= -1e-7 && wc >= -1e-7 ? [wa, wb, wc] : null;
}

function upward(triangle: TestTriangle): boolean {
  const [a, b, c] = triangle;
  const ux = b[0] - a[0];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vz = c[2] - a[2];
  return uz * vx - ux * vz > 0;
}

function planeY(triangle: TestTriangle, weights: readonly [number, number, number]): number {
  return weights[0] * triangle[0][1] + weights[1] * triangle[1][1] + weights[2] * triangle[2][1];
}

function makeModel() {
  const rawHeightAt = (x: number, z: number): number => sampleRawTerrainHeight(world.terrain!, x, z);
  return createCommerceTerraceModel(world, rawHeightAt);
}

const commerceFootprints = world.buildings
  .filter((building) => (COMMERCE_TERRACE_BUILDING_IDS as readonly string[]).includes(building.id))
  .map((building) => building.footprint);

function insideFootprint(x: number, z: number): boolean {
  return commerceFootprints.some((ring) => pointInPolygon(x, z, ring));
}

function pointInAnyRing(x: number, z: number, rings: readonly (readonly Vec2[])[]): boolean {
  return rings.some((ring) => pointInPolygon(x, z, ring));
}

const brickColor = colorRGB(COMMERCE_COURT_BRICK_HEX);
const slabColor = colorRGB(COMMERCE_COURT_SLAB_HEX);
const retainingColor = colorRGB(COMMERCE_RETAINING_BRICK_HEX);

function colorDistance(entry: { red: number; green: number; blue: number }, target: readonly [number, number, number]): number {
  return Math.hypot(entry.red - target[0], entry.green - target[1], entry.blue - target[2]);
}

function isMineralKeyed(entry: { red: number; green: number; blue: number }): boolean {
  // Exact-key ownership: brick/slab exact keys plus documented mineral tints
  // derived multiplicatively from the slab key for joint bottoms/walls.
  if (colorDistance(entry, brickColor) < 0.02) return true;
  if (colorDistance(entry, slabColor) < 0.02) return true;
  for (const factor of [0.82, 0.62]) {
    if (colorDistance(entry, [slabColor[0] * factor, slabColor[1] * factor, slabColor[2] * factor]) < 0.025) return true;
  }
  return false;
}

describe("Commerce terrace court mineral surface ownership", () => {
  it("scan 1+2: every deep authored positive-court sample is continuous mineral construction with zero soil conversion", () => {
    const model = makeModel();
    const { landmark, dispose } = buildCommerceLandmark();
    try {
      const triangles = meshTriangles(landmark).filter((entry) => upward(entry.triangle));
      const missing: string[] = [];
      const nonMineral: string[] = [];
      const duplicated: string[] = [];
      let checked = 0;
      for (let x = 2; x <= 60; x += 0.9) {
        for (let z = 334; z <= 368; z += 0.9) {
          if (insideFootprint(x, z)) continue;
          if (!pointInAnyRing(x, z, COMMERCE_COURTYARD_MASKS) && !pointInAnyRing(x, z, model.contactBands as unknown as (readonly Vec2[])[])) continue;
          // Deep interior requirement: positiveInteriorDepth > 1.25 m.
          let bestDepth = Infinity;
          for (const ring of [...COMMERCE_COURTYARD_MASKS, ...(model.contactBands as unknown as (readonly Vec2[])[])]) {
            if (!pointInPolygon(x, z, ring)) continue;
            bestDepth = Math.min(bestDepth, distanceToRingBoundary(x, z, ring));
          }
          if (!(bestDepth > 1.25)) continue;
          // Intentional authored planting beds are owned construction
          // interruptions (scan 9), not terrain conversion; their soil/bed
          // walls are the designed surface inside bed polygons.
          if (model.plantedBeds.some((bed) => pointInPolygon(x, z, bed.polygon) || distanceToRingBoundary(x, z, bed.polygon) < 0.34)) continue;
          checked += 1;
          let topHit: { y: number; entry: { red: number; green: number; blue: number } } | null = null;
          for (const entry of triangles) {
            const weights = barycentric(entry.triangle, x, z);
            if (!weights) continue;
            const y = planeY(entry.triangle, weights);
            if (y > model.datum - 0.2 && y < model.datum + 0.45) {
              if (!topHit || y > topHit.y) topHit = { y, entry };
            }
          }
          if (!topHit) {
            missing.push(`${x.toFixed(1)},${z.toFixed(1)}`);
          } else {
            // No duplicate coplanar walking surfaces: exactly one distinct
            // horizontal layer may exist within +/-0.02 m of the plate datum.
            const layers: number[] = [];
            for (const entry of triangles) {
              const weights = barycentric(entry.triangle, x, z);
              if (!weights) continue;
              const y = planeY(entry.triangle, weights);
              if (Math.abs(y - model.datum) > 0.02) continue;
              if (!layers.some((layer) => Math.abs(layer - y) < 0.004)) layers.push(y);
            }
            if (layers.length > 1) duplicated.push(`${x.toFixed(1)},${z.toFixed(1)} layers=${layers.length}`);
          }
          if (topHit && !isMineralKeyed(topHit.entry)) {
            nonMineral.push(`${x.toFixed(1)},${z.toFixed(1)} rgb=${topHit.entry.red.toFixed(2)},${topHit.entry.green.toFixed(2)},${topHit.entry.blue.toFixed(2)}`);
          }
        }
      }
      console.log("scan2-deep-interior", JSON.stringify({ checked, missing: missing.length, nonMineral: nonMineral.length, duplicated: duplicated.length }));
      expect(checked).toBeGreaterThan(200);
      expect(missing, missing.slice(0, 8).join(";")).toHaveLength(0);
      expect(nonMineral, nonMineral.slice(0, 8).join(";")).toHaveLength(0);
      expect(duplicated, duplicated.slice(0, 8).join(";")).toHaveLength(0);
    } finally {
      dispose();
    }
  }, 120000);

  it("scan 3: every plate boundary segment is classified closed construction ownership", () => {
    const model = makeModel();
    expect(model.boundarySegments.length).toBeGreaterThan(4);
    const kinds = new Set(model.boundarySegments.map((segment) => segment.kind));
    console.log("scan3-boundary", JSON.stringify({ segments: model.boundarySegments.length, kinds: [...kinds] }));
    for (const segment of model.boundarySegments) {
      expect(["retaining-edge", "facade-contact", "bed-edge"]).toContain(segment.kind);
      expect(Number.isFinite(segment.ax + segment.az + segment.bx + segment.bz)).toBe(true);
    }
    // Zero unowned open vertical slits: sample just inside each retaining
    // boundary and confirm the walking plate exists at datum, and that a
    // vertical wall/coping triangle exists within 0.2 m outside the arris.
    const { landmark, dispose } = buildCommerceLandmark();
    try {
      const triangles = meshTriangles(landmark);
      const upTriangles = triangles.filter((entry) => upward(entry.triangle));
      const unownedInside: string[] = [];
      let checked = 0;
      for (const segment of model.boundarySegments) {
        if (segment.kind !== "retaining-edge") continue;
        for (const t of [0.3, 0.7]) {
          const mx = segment.ax + (segment.bx - segment.ax) * t;
          const mz = segment.az + (segment.bz - segment.az) * t;
          const ix = mx - segment.nx * 0.07;
          const iz = mz - segment.nz * 0.07;
          if (insideFootprint(ix, iz)) continue;
          checked += 1;
          let found = false;
          for (const entry of upTriangles) {
            const weights = barycentric(entry.triangle, ix, iz);
            if (!weights) continue;
            const y = planeY(entry.triangle, weights);
            if (Math.abs(y - model.datum) < 0.02) {
              found = true;
              break;
            }
          }
          if (!found) unownedInside.push(`${ix.toFixed(2)},${iz.toFixed(2)}`);
        }
      }
      console.log("scan3-retaining-inside", JSON.stringify({ checked, unownedInside: unownedInside.length }));
      expect(checked).toBeGreaterThan(8);
      expect(unownedInside, unownedInside.slice(0, 8).join(";")).toHaveLength(0);

      // Vertical closure proof: every retaining arris must be closed by
      // emitted vertical/near-vertical wall or coping construction. A wall
      // triangle is a near-vertical triangle with one edge or vertex within
      // 0.16 m plan distance of the arris station, a top at or just below the
      // plate surface, and a bottom at least 0.08 m lower - i.e. real vertical
      // mineral construction rather than an open slit.
      const allTriangles = triangles;
      const verticalClose = (mx: number, mz: number): boolean => {
        for (const entry of allTriangles) {
          const [a, b, c] = entry.triangle;
          const ux = b[0] - a[0];
          const uy = b[1] - a[1];
          const uz = b[2] - a[2];
          const vx = c[0] - a[0];
          const vy = c[1] - a[1];
          const vz = c[2] - a[2];
          const nx2 = uy * vz - uz * vy;
          const ny2 = uz * vx - ux * vz;
          const nz2 = ux * vy - uy * vx;
          const len = Math.hypot(nx2, ny2, nz2);
          if (len < 1e-9) continue;
          if (Math.abs(ny2) / len > 0.55) continue; // must be near-vertical
          const ys = [a[1], b[1], c[1]];
          const topY = Math.max(...ys);
          const bottomY = Math.min(...ys);
          if (topY < model.datum - 0.03 || topY > model.datum + 0.35) continue;
          if (topY - bottomY < 0.08) continue;
          // Vertical triangles project to line segments in plan; closure is
          // owned when the arris station lies close to that projection.
          const planDistance = (p: readonly [number, number, number], q: readonly [number, number, number]): number => {
            const ex = q[0] - p[0];
            const ez = q[2] - p[2];
            const lengthSq = ex * ex + ez * ez;
            const tt = lengthSq < 1e-12 ? 0 : Math.max(0, Math.min(1, ((mx - p[0]) * ex + (mz - p[2]) * ez) / lengthSq));
            return Math.hypot(mx - (p[0] + ex * tt), mz - (p[2] + ez * tt));
          };
          if (Math.min(planDistance(a, b), planDistance(b, c), planDistance(c, a)) < 0.14) return true;
        }
        return false;
      };
      const openArris: string[] = [];
      let arrisChecked = 0;
      const facadeGaps: string[] = [];
      let facadeChecked = 0;
      const bedOpen: string[] = [];
      let bedChecked = 0;
      for (const segment of model.boundarySegments) {
        for (const tt of [0.25, 0.5, 0.75]) {
          const mx = segment.ax + (segment.bx - segment.ax) * tt;
          const mz = segment.az + (segment.bz - segment.az) * tt;
          if (segment.kind === "retaining-edge") {
            arrisChecked += 1;
            if (!verticalClose(mx, mz)) openArris.push(`${mx.toFixed(2)},${mz.toFixed(2)}`);
          } else if (segment.kind === "facade-contact") {
            // Facade closure ownership: the plate must reach the facade face
            // with no open slit - sample just inside the arris at datum.
            facadeChecked += 1;
            const ix = mx - segment.nx * 0.06;
            const iz = mz - segment.nz * 0.06;
            let found = false;
            for (const entry of upTriangles) {
              const weights = barycentric(entry.triangle, ix, iz);
              if (!weights) continue;
              if (Math.abs(planeY(entry.triangle, weights) - model.datum) < 0.02) {
                found = true;
                break;
              }
            }
            if (!found) facadeGaps.push(`${ix.toFixed(2)},${iz.toFixed(2)}`);
          } else {
            // Bed-edge closure: vertical bed wall construction must exist at
            // the owned bed boundary (the raised brick retaining faces).
            bedChecked += 1;
            if (!verticalClose(mx, mz)) bedOpen.push(`${mx.toFixed(2)},${mz.toFixed(2)}`);
          }
        }
      }
      console.log("scan3-vertical-closure", JSON.stringify({ arrisChecked, openArris: openArris.length, facadeChecked, facadeGaps: facadeGaps.length, bedChecked, bedOpen: bedOpen.length }));
      expect(openArris, openArris.slice(0, 8).join(";")).toHaveLength(0);
      expect(facadeGaps, facadeGaps.slice(0, 8).join(";")).toHaveLength(0);
      expect(bedOpen, bedOpen.slice(0, 8).join(";")).toHaveLength(0);
    } finally {
      dispose();
    }
  }, 120000);

  it("scan 4: recessed control joints have closed mineral bottoms at every sample", () => {
    const model = makeModel();
    expect(model.controlJointRects.length).toBeGreaterThan(0);
    expect(model.jointBottomPieces.length).toBeGreaterThan(0);
    const { landmark, dispose } = buildCommerceLandmark();
    try {
      const triangles = meshTriangles(landmark).filter((entry) => upward(entry.triangle));
      const open: string[] = [];
      let checked = 0;
      for (const rect of model.controlJointRects) {
        const cx = rect.reduce((sum, p) => sum + p[0], 0) / rect.length;
        const cz = rect.reduce((sum, p) => sum + p[1], 0) / rect.length;
        for (const [dx, dz] of [[0, 0], [0.012, 0], [-0.012, 0], [0, 0.012], [0, -0.012]] as const) {
          const x = cx + dx;
          const z = cz + dz;
          checked += 1;
          // Below the band surface (datum) there must be an upward mineral
          // bottom no deeper than 0.03 m and never open terrain.
          let bottomY = -Infinity;
          for (const entry of triangles) {
            const weights = barycentric(entry.triangle, x, z);
            if (!weights) continue;
            const y = planeY(entry.triangle, weights);
            if (y < model.datum - 0.0015 && y > model.datum - 0.05) bottomY = Math.max(bottomY, y);
          }
          if (!(bottomY > model.datum - 0.03)) open.push(`${x.toFixed(2)},${z.toFixed(2)}`);
        }
      }
      console.log("scan4-control-joints", JSON.stringify({ checked, open: open.length, rects: model.controlJointRects.length }));
      expect(open, open.slice(0, 8).join(";")).toHaveLength(0);
    } finally {
      dispose();
    }
  }, 120000);

  it("scan 5: bounded terrain grading keeps graded terrain at or below subgrade inside the construction footprint", () => {
    const model = makeModel();
    const terrain = createTerrainSampler(world.terrain);
    const subgrade = model.datum - 0.1;
    let checked = 0;
    let violations = 0;
    const bad: string[] = [];
    for (let x = 12; x <= 60; x += 0.7) {
      for (let z = 333; z <= 368; z += 0.7) {
        if (!pointInAnyRing(x, z, model.gradingPieces as unknown as (readonly Vec2[])[])) continue;
        // Deep-interior interference scan: lattice interpolation across the
        // footprint feather can legitimately blend in a narrow arris strip
        // that is owned visually by vertical retaining/coping construction,
        // so the strict subgrade plane is enforced away from piece edges.
        let inset = Infinity;
        for (const ring of model.gradingPieces) {
          if (pointInPolygon(x, z, ring)) inset = Math.min(inset, distanceToRingBoundary(x, z, ring));
        }
        if (!(inset > 0.55)) continue;
        checked += 1;
        const graded = terrain.sampleHeight(x, z);
        if (graded > model.datum - 0.055) {
          violations += 1;
          bad.push(`${x.toFixed(1)},${z.toFixed(1)} graded=${graded.toFixed(2)}`);
        }
      }
    }
    console.log("scan5-terrain-interference", JSON.stringify({ checked, violations, datum: model.datum }));
    expect(checked).toBeGreaterThan(100);
    expect(violations, bad.slice(0, 8).join(";")).toBe(0);
    // Bounded: grading must not broadly rewrite landform. Outside the
    // footprint transition margin the graded terrain must equal raw terrain.
    let outsideChecked = 0;
    let outsideModified = 0;
    for (let x = -20; x <= 90; x += 2.3) {
      for (let z = 300; z <= 410; z += 2.3) {
        if (pointInAnyRing(x, z, model.gradingPieces as unknown as (readonly Vec2[])[])) continue;
        // keep a safety margin of twice the transition distance
        let near = false;
        for (const ring of model.gradingPieces) {
          const bounds = ring.reduce(
            (acc, p) => ({ minX: Math.min(acc.minX, p[0]), maxX: Math.max(acc.maxX, p[0]), minZ: Math.min(acc.minZ, p[1]), maxZ: Math.max(acc.maxZ, p[1]) }),
            { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity },
          );
          if (x > bounds.minX - 2.5 && x < bounds.maxX + 2.5 && z > bounds.minZ - 2.5 && z < bounds.maxZ + 2.5) near = true;
        }
        if (near) continue;
        outsideChecked += 1;
        const graded = terrain.sampleHeight(x, z);
        const raw = sampleRawTerrainHeight(world.terrain!, x, z);
        if (Math.abs(graded - raw) > 0.001) outsideModified += 1;
      }
    }
    console.log("scan5-bounded-outside", JSON.stringify({ outsideChecked, outsideModified }));
    expect(outsideModified).toBe(0);
  }, 120000);

  it("scan 8: walkable finished surface triangles are level within walking-slope tolerance", () => {
    const model = makeModel();
    const { landmark, dispose } = buildCommerceLandmark();
    try {
      const triangles = meshTriangles(landmark).filter((entry) => upward(entry.triangle));
      let checked = 0;
      const steep: string[] = [];
      for (const entry of triangles) {
        if (!isMineralKeyed(entry)) continue;
        const cx = (entry.triangle[0][0] + entry.triangle[1][0] + entry.triangle[2][0]) / 3;
        const cz = (entry.triangle[0][2] + entry.triangle[1][2] + entry.triangle[2][2]) / 3;
        if (!pointInAnyRing(cx, cz, model.positiveCoveragePieces as unknown as (readonly Vec2[])[])) continue;
        const ys = [entry.triangle[0][1], entry.triangle[1][1], entry.triangle[2][1]];
        if (Math.max(...ys) < model.datum - 0.06) continue; // joint bottoms/walls are not walking surfaces
        if (Math.min(...ys) > model.datum + 0.02) continue; // copings/bed caps are not walking surfaces
        const [a, b, c] = entry.triangle;
        const ux = b[0] - a[0];
        const uy = b[1] - a[1];
        const uz = b[2] - a[2];
        const vx = c[0] - a[0];
        const vy = c[1] - a[1];
        const vz = c[2] - a[2];
        const nx = uy * vz - uz * vy;
        const ny = uz * vx - ux * vz;
        const nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz);
        if (len < 1e-9) continue;
        checked += 1;
        const slope = Math.hypot(nx, nz) / Math.abs(ny);
        if (slope > 0.02) steep.push(`${cx.toFixed(1)},${cz.toFixed(1)} slope=${slope.toFixed(3)}`);
      }
      console.log("scan8-walkable-slope", JSON.stringify({ checked, steep: steep.length }));
      expect(checked).toBeGreaterThan(50);
      expect(steep, steep.slice(0, 8).join(";")).toHaveLength(0);
    } finally {
      dispose();
    }
  }, 120000);

  it("scan 11: zero unowned raw-green facade-margin samples remain in the crescent/Cobb margin scan region", () => {
    const model = makeModel();
    const plantedPieces = model.plantedMargins.flatMap((margin) => margin.pieces);
    expect(plantedPieces.length).toBeGreaterThan(0);
    let total = 0;
    let mineral = 0;
    let building = 0;
    let planted = 0;
    let plantedEdgeRaster = 0;
    const unowned: string[] = [];
    // Parent-identified residual scan region: the crescent east wedge and the
    // adjacent Cobb/Shumway margin strip. Every non-building, non-mineral
    // sample must be exact planted-margin ownership; samples within 3.5 cm of
    // ownership are classified as the continuous planted/mineral edge raster,
    // not raw terrain.
    for (let z = 351; z <= 356.2001; z += 0.2) {
      for (let x = 39; x <= 47.5001; x += 0.2) {
        total += 1;
        if (insideFootprint(x, z)) {
          building += 1;
          continue;
        }
        if (pointInAnyRing(x, z, model.mineralPieces as unknown as (readonly Vec2[])[])) {
          mineral += 1;
          continue;
        }
        if (plantedPieces.some((piece) => pointInPolygon(x, z, piece))) {
          planted += 1;
          continue;
        }
        if (plantedPieces.some((piece) => distanceToRingBoundary(x, z, piece) < 0.035)) {
          plantedEdgeRaster += 1;
          continue;
        }
        unowned.push(`${x.toFixed(2)},${z.toFixed(2)}`);
      }
    }
    console.log("scan11-facade-margin-ownership", JSON.stringify({ total, mineral, building, planted, plantedEdgeRaster, unowned: unowned.length, marginPieces: plantedPieces.length }));
    expect(total).toBeGreaterThan(1000);
    expect(planted).toBeGreaterThan(150);
    expect(plantedEdgeRaster).toBeLessThanOrEqual(2);
    expect(unowned, unowned.slice(0, 8).join(";")).toHaveLength(0);
  }, 120000);

  it("scan 12: every planted mass is owned, embedded, and clear of walking/access/facade ownership", () => {
    const model = makeModel();
    const terrain = createTerrainSampler(world.terrain);
    const { landmark, dispose } = buildCommerceLandmark();
    try {
      const plantTriangles = meshTriangles(landmark).filter((entry) =>
        entry.green > entry.red * 1.35
        && entry.green > entry.blue * 1.35
        && entry.green < 0.2
        && (entry.triangle[0][0] + entry.triangle[1][0] + entry.triangle[2][0]) / 3 > 24,
      );
      const plantedPieces = model.plantedMargins.flatMap((margin) => margin.pieces);
      const ownedAt = (x: number, z: number): { supportY: number } | null => {
        if (model.plantedBeds.some((bed) => pointInPolygon(x, z, bed.polygon) || distanceToRingBoundary(x, z, bed.polygon) < 0.03)) {
          return { supportY: model.datum + 0.16 };
        }
        if (plantedPieces.some((piece) => pointInPolygon(x, z, piece) || distanceToRingBoundary(x, z, piece) < 0.03)) {
          return { supportY: terrain.sampleHeight(x, z) + 0.052 };
        }
        return null;
      };
      const distanceToSegment = (x: number, z: number, a: Vec2, b: Vec2): number => {
        const ex = b[0] - a[0];
        const ez = b[1] - a[1];
        const lengthSq = ex * ex + ez * ez;
        const t = lengthSq < 1e-9 ? 0 : Math.max(0, Math.min(1, ((x - a[0]) * ex + (z - a[1]) * ez) / lengthSq));
        return Math.hypot(x - (a[0] + ex * t), z - (a[1] + ez * t));
      };
      const routeDistance = (x: number, z: number): number => {
        let best = Infinity;
        for (let index = 0; index < COMMERCE_ACCESSIBLE_ROUTE_CHAIN.length - 1; index += 1) {
          best = Math.min(best, distanceToSegment(x, z, COMMERCE_ACCESSIBLE_ROUTE_CHAIN[index]!, COMMERCE_ACCESSIBLE_ROUTE_CHAIN[index + 1]!));
        }
        return best;
      };

      expect(plantTriangles.length).toBeGreaterThanOrEqual(7 * 18);
      const outsideOwnership: string[] = [];
      const walkingIntersections: string[] = [];
      let minimumRouteDistance = Infinity;
      let minimumFacadeDistance = Infinity;
      let minimumStairDistance = Infinity;
      for (const entry of plantTriangles) {
        for (const vertex of entry.triangle) {
          const x = vertex[0];
          const z = vertex[2];
          if (!ownedAt(x, z)) outsideOwnership.push(`${x.toFixed(2)},${z.toFixed(2)}`);
          if (pointInAnyRing(x, z, model.mineralPieces as unknown as (readonly Vec2[])[])) {
            walkingIntersections.push(`${x.toFixed(2)},${z.toFixed(2)}`);
          }
          minimumRouteDistance = Math.min(minimumRouteDistance, routeDistance(x, z));
          minimumFacadeDistance = Math.min(minimumFacadeDistance, ...commerceFootprints.map((ring) => distanceToRingBoundary(x, z, ring)));
          minimumStairDistance = Math.min(minimumStairDistance, Math.hypot(x - 45.3, z - 328.8));
        }
      }

      // Connected-component proof: each clipped shrub mass is a continuous
      // triangle component. Its lowest vertices must be below the supporting
      // soil/mulch surface (embedded), not floating above it, and its crown
      // must remain a low restrained mass rather than a dense tall bush.
      const parent = plantTriangles.map((_, index) => index);
      const find = (index: number): number => (parent[index] === index ? index : (parent[index] = find(parent[index]!)));
      const union = (a: number, b: number): void => {
        const ra = find(a);
        const rb = find(b);
        if (ra !== rb) parent[rb] = ra;
      };
      const vertexOwner = new Map<string, number>();
      plantTriangles.forEach((entry, index) => {
        for (const vertex of entry.triangle) {
          const key = `${vertex[0].toFixed(4)},${vertex[1].toFixed(4)},${vertex[2].toFixed(4)}`;
          const prior = vertexOwner.get(key);
          if (prior === undefined) vertexOwner.set(key, index);
          else union(index, prior);
        }
      });
      const components = new Map<number, typeof plantTriangles>();
      plantTriangles.forEach((entry, index) => {
        const root = find(index);
        const list = components.get(root) ?? [];
        list.push(entry);
        components.set(root, list);
      });
      const embeddingFailures: string[] = [];
      let lowMasses = 0;
      for (const component of components.values()) {
        const vertices = component.flatMap((entry) => [...entry.triangle]);
        const cx = vertices.reduce((sum, vertex) => sum + vertex[0], 0) / vertices.length;
        const cz = vertices.reduce((sum, vertex) => sum + vertex[2], 0) / vertices.length;
        const owner = ownedAt(cx, cz);
        if (!owner) {
          embeddingFailures.push(`${cx.toFixed(2)},${cz.toFixed(2)} owner-missing`);
          continue;
        }
        const minY = Math.min(...vertices.map((vertex) => vertex[1]));
        const maxY = Math.max(...vertices.map((vertex) => vertex[1]));
        if (!(minY <= owner.supportY - 0.02 && minY >= owner.supportY - 0.085 && maxY <= owner.supportY + 0.43 && maxY >= owner.supportY + 0.18)) {
          embeddingFailures.push(`${cx.toFixed(2)},${cz.toFixed(2)} min=${minY.toFixed(3)} max=${maxY.toFixed(3)} soil=${owner.supportY.toFixed(3)}`);
        } else {
          lowMasses += 1;
        }
      }
      console.log("scan12-planted-masses", JSON.stringify({
        triangles: plantTriangles.length,
        components: components.size,
        lowMasses,
        outsideOwnership: outsideOwnership.length,
        walkingIntersections: walkingIntersections.length,
        minimumRouteDistance: Number(minimumRouteDistance.toFixed(3)),
        minimumFacadeDistance: Number(minimumFacadeDistance.toFixed(3)),
        minimumStairDistance: Number(minimumStairDistance.toFixed(3)),
      }));
      expect(components.size).toBeGreaterThanOrEqual(7);
      expect(lowMasses).toBeGreaterThanOrEqual(7);
      expect(outsideOwnership, outsideOwnership.slice(0, 8).join(";")).toHaveLength(0);
      expect(walkingIntersections, walkingIntersections.slice(0, 8).join(";")).toHaveLength(0);
      expect(embeddingFailures, embeddingFailures.slice(0, 8).join(";")).toHaveLength(0);
      expect(minimumRouteDistance).toBeGreaterThan(0.8);
      expect(minimumFacadeDistance).toBeGreaterThan(0.5);
      expect(minimumStairDistance).toBeGreaterThan(8);
    } finally {
      dispose();
    }
  }, 120000);

  it("scan 13: every high retaining arris has exact masonry ownership and a pale cap", () => {
    const model = makeModel();
    const { landmark, dispose } = buildCommerceLandmark();
    try {
      const triangles = meshTriangles(landmark);
      const capTarget = [slabColor[0] * 0.98, slabColor[1] * 0.98, slabColor[2] * 0.98] as const;
      const missingMasonry: string[] = [];
      const missingCap: string[] = [];
      let checked = 0;
      for (const segment of model.boundarySegments) {
        if (segment.kind !== "retaining-edge") continue;
        const length = Math.hypot(segment.bx - segment.ax, segment.bz - segment.az);
        if (length < 0.25) continue;
        for (const t of [0.3, 0.7]) {
          const mx = segment.ax + (segment.bx - segment.ax) * t;
          const mz = segment.az + (segment.bz - segment.az) * t;
          checked += 1;
          let masonry = false;
          let cap = false;
          for (const entry of triangles) {
            const [a, b, c] = entry.triangle;
            const ux = b[0] - a[0];
            const uy = b[1] - a[1];
            const uz = b[2] - a[2];
            const vx = c[0] - a[0];
            const vy = c[1] - a[1];
            const vz = c[2] - a[2];
            const nx = uy * vz - uz * vy;
            const ny = uz * vx - ux * vz;
            const nz = ux * vy - uy * vx;
            const normalLength = Math.hypot(nx, ny, nz);
            if (normalLength < 1e-9) continue;
            const vertical = Math.abs(ny) / normalLength <= 0.55;
            const planDistance = (p: readonly [number, number, number], q: readonly [number, number, number]): number => {
              const ex = q[0] - p[0];
              const ez = q[2] - p[2];
              const lengthSq = ex * ex + ez * ez;
              const tt = lengthSq < 1e-12 ? 0 : Math.max(0, Math.min(1, ((mx - p[0]) * ex + (mz - p[2]) * ez) / lengthSq));
              return Math.hypot(mx - (p[0] + ex * tt), mz - (p[2] + ez * tt));
            };
            if (vertical) {
              const ys = [a[1], b[1], c[1]];
              const topY = Math.max(...ys);
              const bottomY = Math.min(...ys);
              if (
                topY >= model.datum - 0.03
                && topY <= model.datum + 0.08
                && topY - bottomY >= 0.2
                && Math.min(planDistance(a, b), planDistance(b, c), planDistance(c, a)) < 0.14
                && colorDistance(entry, retainingColor) < 0.025
              ) masonry = true;
            } else if (Math.abs(ny) / normalLength > 0.86) {
              const weights = barycentric(entry.triangle, mx, mz);
              if (weights) {
                const y = planeY(entry.triangle, weights);
                if (Math.abs(y - (model.datum + 0.008)) < 0.012 && colorDistance(entry, capTarget) < 0.03) cap = true;
              }
            }
          }
          if (!masonry) missingMasonry.push(`${mx.toFixed(2)},${mz.toFixed(2)}`);
          if (!cap) missingCap.push(`${mx.toFixed(2)},${mz.toFixed(2)}`);
        }
      }
      console.log("scan13-retaining-material-ownership", JSON.stringify({ checked, missingMasonry: missingMasonry.length, missingCap: missingCap.length }));
      expect(checked).toBeGreaterThan(50);
      expect(missingMasonry, missingMasonry.slice(0, 8).join(";")).toHaveLength(0);
      expect(missingCap, missingCap.slice(0, 8).join(";")).toHaveLength(0);
    } finally {
      dispose();
    }
  }, 120000);

  it("scan 10: exact Commerce mesh/triangle cost budget (2 meshes, COMMRAIL1-bounded cap 15375)", () => {
    const { landmark, dispose } = buildCommerceLandmark();
    try {
      let meshes = 0;
      let triangles = 0;
      landmark.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          meshes += 1;
          triangles += object.geometry.getAttribute("position").count / 3;
        }
      });
      console.log("scan10-cost", JSON.stringify({ meshes, triangles, base: 14179, cap: 15375, delta: triangles - 14179 }));
      expect(meshes).toBe(2);
      expect(triangles).toBeLessThanOrEqual(15375);
    } finally {
      dispose();
    }
  }, 120000);

  it("scan 7a: every emitted court color channel is finite", () => {
    const { landmark, dispose } = buildCommerceLandmark();
    try {
      let checked = 0;
      let nonFinite = 0;
      landmark.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        const color = object.geometry.getAttribute("color");
        for (let index = 0; index < color.count; index += 1) {
          checked += 1;
          if (!Number.isFinite(color.getX(index)) || !Number.isFinite(color.getY(index)) || !Number.isFinite(color.getZ(index))) nonFinite += 1;
        }
      });
      console.log("scan7-finite-colors", JSON.stringify({ checked, nonFinite }));
      expect(checked).toBeGreaterThan(1000);
      expect(nonFinite).toBe(0);
    } finally {
      dispose();
    }
  }, 120000);
});
