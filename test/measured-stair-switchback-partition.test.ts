import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createSink } from "../src/game/render/merge";
import { createCollisionSystem } from "../src/game/world/collision";
import {
  convexPolygonIntersectionArea,
  polygonAreaXY,
} from "../src/game/world/measured-stair-partition";
import {
  collectMeasuredStairRuns,
  gradeTerrainForMeasuredStairs,
  pushMeasuredStairRun,
  type MeasuredStairRun,
} from "../src/game/world/steps";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import { pointInPolygon } from "../src/game/world/geo";
import type { Vec2, WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const terrain = createTerrainSampler(world.terrain);
const stairs = collectMeasuredStairRuns(world, terrain);
const graded = gradeTerrainForMeasuredStairs(world);
const gradedTerrain = createTerrainSampler(graded.terrain);

const CASES = [
  {
    id: "w879956820",
    landings: 5,
    allocation: [1, 2, 1, 0, 12, 20],
    confidence: "measured-monotonic-terrain-inferred",
  },
  {
    id: "w338430575",
    landings: 1,
    allocation: [0, 13],
    confidence: "measured-monotonic-terrain-inferred",
  },
  {
    id: "w338428762",
    landings: 2,
    allocation: [1, 1, 1],
    confidence: "derived-uncertain-terrain",
  },
] as const;

function run(id: string): MeasuredStairRun {
  const found = stairs.byLineId.get(id);
  expect(found, id).toBeTruthy();
  return found!;
}

function cross2(a: Vec2, b: Vec2, c: Vec2): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function expectSimpleConvexPolygon(points: readonly Vec2[], label: string): void {
  expect(points.length, label).toBeGreaterThanOrEqual(3);
  expect(points.flat().every(Number.isFinite), label).toBe(true);
  expect(Math.abs(polygonAreaXY(points)), `${label} area`).toBeGreaterThan(1e-5);
  let sign = 0;
  for (let index = 0; index < points.length; index += 1) {
    const cross = cross2(points[index]!, points[(index + 1) % points.length]!, points[(index + 2) % points.length]!);
    if (Math.abs(cross) <= 1e-10) continue;
    const nextSign = Math.sign(cross);
    if (sign === 0) sign = nextSign;
    expect(nextSign, `${label} convex turn ${index}`).toBe(sign);
  }
  expect(sign, `${label} nondegenerate`).not.toBe(0);
}

function interiorProbePoints(cell: MeasuredStairRun["supportCells"][number]): Vec2[] {
  const center: Vec2 = [cell.centerX, cell.centerZ];
  const probes: Vec2[] = [center];
  // Convex-cell vertex interpolation probes stay inside the polygon and cover
  // the quarter/half-width walking area without depending on chainage frames.
  for (const point of cell.points) {
    probes.push([
      center[0] + (point[0] - center[0]) * 0.5,
      center[1] + (point[1] - center[1]) * 0.5,
    ]);
  }
  return probes;
}

describe("measured sharp-switchback analytic partition", () => {
  it("compiles exactly the measured landings, bounded riser allocations, and uncertainty classification", () => {
    for (const item of CASES) {
      const measured = run(item.id);
      expect(measured.partition, item.id).toBeTruthy();
      expect(measured.partition!.landings, item.id).toHaveLength(item.landings);
      expect(measured.partition!.riserCounts, item.id).toEqual([...item.allocation]);
      expect(measured.partition!.profileConfidence, item.id).toBe(item.confidence);
      expect(measured.partitionProfileConfidence, item.id).toBe(item.confidence);
      expect(measured.riserHeight, item.id).toBeGreaterThanOrEqual(0.14 - 1e-9);
      expect(measured.riserHeight, item.id).toBeLessThanOrEqual(0.19 + 1e-9);
      expect(measured.riserHeight, item.id).toBeLessThanOrEqual(0.21);
      expect(measured.partition!.risers.reduce((sum, riser) => sum + (riser.upperY - riser.lowerY > 0.01 ? 1 : 0), 0)).toBe(measured.stepCount);
      for (const landing of measured.partition!.landings) {
        expect(landing.evidence).toBe("measured-xy-derived-landing-inferred-dimensions");
        expect(landing.vertexIndex).toBeGreaterThan(0);
        expect(landing.vertexIndex).toBeLessThan(measured.centerline.length - 1);
        expect(measured.supportCells.some((cell) => cell.kind === "switchback-landing" && cell.sourceVertexIndex === landing.vertexIndex && Math.abs(cell.topY - landing.topY) < 1e-9)).toBe(true);
        expect(landing.widthDerivedDepthMeters).toBeGreaterThanOrEqual(measured.width * 0.95);
        expect(landing.widthDerivedDepthMeters).toBeLessThanOrEqual(measured.width * 1.35);
      }
      for (const flight of measured.partition!.flights) {
        if (flight.riserCount >= 2) expect(flight.goingMeters!, `${item.id} segment ${flight.segmentIndex}`).toBeGreaterThanOrEqual(0.33 - 1e-9);
      }
    }
  });

  it("produces valid simple convex support and landing polygons with zero accidental overlap", () => {
    for (const item of CASES) {
      const measured = run(item.id);
      const cells = measured.supportCells;
      expect(cells.length).toBeGreaterThan(0);
      for (const cell of cells) {
        expectSimpleConvexPolygon(cell.points, `${item.id}:${cell.id}`);
        expect(cell.designedVerticalOverlap).toBe(false);
      }
      for (const landing of measured.partition!.landings) {
        expectSimpleConvexPolygon(landing.points, `${item.id}:landing-${landing.vertexIndex}`);
      }
      let overlap = 0;
      let closeVerticalOverlap = 0;
      let coplanarOverlap = 0;
      for (let a = 0; a < cells.length; a += 1) {
        for (let b = a + 1; b < cells.length; b += 1) {
          const area = convexPolygonIntersectionArea(cells[a]!.points, cells[b]!.points);
          overlap += area;
          if (area > 1e-9 && Math.abs(cells[a]!.topY - cells[b]!.topY) < 2) closeVerticalOverlap += area;
          if (area > 1e-9 && Math.abs(cells[a]!.topY - cells[b]!.topY) <= 0.003) coplanarOverlap += area;
        }
      }
      expect(overlap, `${item.id} XY overlap`).toBeLessThanOrEqual(1e-6);
      expect(overlap, `${item.id} target-zero XY overlap`).toBe(0);
      expect(closeVerticalOverlap, `${item.id} vertically close walking overlap`).toBe(0);
      expect(coplanarOverlap, `${item.id} coplanar overlap`).toBe(0);
    }
  });

  it("keeps collision coplanar with canonical visible support cells at center and interior width probes", () => {
    const collision = createCollisionSystem(world);
    for (const item of CASES) {
      const measured = run(item.id);
      for (const cell of measured.supportCells) {
        for (const [x, z] of interiorProbePoints(cell)) {
          const support = collision.raycastDown(x, z, cell.topY + 0.75);
          expect(support, `${item.id}:${cell.id} @${x.toFixed(2)},${z.toFixed(2)}`).not.toBeNull();
          expect(Math.abs(support! - cell.topY), `${item.id}:${cell.id} @${x.toFixed(2)},${z.toFixed(2)}`).toBeLessThanOrEqual(0.03);
        }
      }
    }
    collision.dispose();
  });

  it("has continuous supported walking coverage along centerline and half-meter offsets", () => {
    const collision = createCollisionSystem(world);
    for (const item of CASES) {
      const measured = run(item.id);
      const points = measured.centerline;
      const cumulative = [0];
      for (let index = 1; index < points.length; index += 1) {
        cumulative.push(cumulative[index - 1]! + Math.hypot(points[index]![0] - points[index - 1]![0], points[index]![1] - points[index - 1]![1]));
      }
      const length = cumulative.at(-1)!;
      for (const lateral of [0, -0.5, 0.5]) {
        let previousY: number | null = null;
        for (let station = 0.001; station <= length - 0.001 + 1e-7; station += 0.5) {
          const clamped = Math.min(length - 0.001, station);
          let segment = 0;
          while (segment < points.length - 2 && cumulative[segment + 1]! < clamped) segment += 1;
          const a = points[segment]!;
          const b = points[segment + 1]!;
          const segmentLength = Math.max(1e-7, cumulative[segment + 1]! - cumulative[segment]!);
          const t = (clamped - cumulative[segment]!) / segmentLength;
          const tx = (b[0] - a[0]) / segmentLength;
          const tz = (b[1] - a[1]) / segmentLength;
          const x = a[0] + (b[0] - a[0]) * t + tz * lateral;
          const z = a[1] + (b[1] - a[1]) * t - tx * lateral;
          const support = collision.raycastDown(x, z, 0);
          expect(support, `${item.id} lateral ${lateral} station ${clamped.toFixed(2)}`).not.toBeNull();
          if (previousY !== null) {
            const jump = support! - previousY;
            if (Math.abs(jump) > 0.025) {
              const riserMultiple = Math.round(Math.abs(jump) / measured.riserHeight);
              expect(riserMultiple, `${item.id} discontinuity multiple at ${clamped.toFixed(2)}`).toBeGreaterThanOrEqual(1);
              expect(Math.abs(Math.abs(jump) - riserMultiple * measured.riserHeight), `${item.id} undeclared discontinuity at ${clamped.toFixed(2)}`).toBeLessThanOrEqual(0.025);
            }
          }
          previousY = support;
        }
      }
    }
    collision.dispose();
  });

  it("cuts surrounding terrain and every possible terrain-conforming hardscape lift below canonical support inside stair footprints", () => {
    for (const item of CASES) {
      const measured = run(item.id);
      for (const cell of measured.supportCells) {
        for (const [x, z] of interiorProbePoints(cell)) {
          const ground = gradedTerrain.sampleHeight(x, z);
          expect(ground, `${item.id}:${cell.id} terrain above walking surface`).toBeLessThanOrEqual(cell.topY + 0.002);
          // PATH_SURFACE_JOINT_Y (0.09m) is the tallest terrain-conforming
          // hardscape detail lift. This conservative bound proves broad caps,
          // fallback ribbons, beds, and thin joints cannot protrude through the
          // support plate even where their centerline clipping leaves a remnant.
          expect(ground + 0.09, `${item.id}:${cell.id} conforming hardscape upper bound`).toBeLessThanOrEqual(cell.topY + 0.002);
        }
      }
    }
  });

  it("uses the measured irregular Old Cabell footprint rather than the former broad rotated collision proxy", () => {
    const oldCabell = world.buildings.find((building) => building.id === "w339366928");
    expect(oldCabell?.landmarkId).toBe("old-cabell-hall");
    expect(Math.max(...oldCabell!.footprint.map((point) => point[1]))).toBeCloseTo(328.2, 5);
    expect(pointInPolygon(-108.8, 336.5, oldCabell!.footprint)).toBe(false);
    const collision = createCollisionSystem(graded);
    const terrainY = gradedTerrain.sampleHeight(-108.8, 336.5);
    const groundY = collision.raycastDown(-108.8, 336.5, terrainY + 2.5) ?? terrainY;
    expect(collision.resolveCircle(-108.8, 336.5, 0.36, groundY)).toEqual([]);
    expect(collision.resolveCapsule(-108.8, 336.5, 0.36, groundY + 0.03, groundY + 1.95)).toEqual([]);
    collision.dispose();
  });

  it("keeps measured XY vertices, widths, and OSM stair metadata unchanged", () => {
    const expectations = new Map([
      ["w879956820", { width: 2.5, vertices: 7, semantic: 18 }],
      ["w338430575", { width: 2.5, vertices: 3, semantic: undefined }],
      ["w338428762", { width: 2.5, vertices: 4, semantic: undefined }],
    ]);
    for (const item of CASES) {
      const line = world.lines.find((candidate) => candidate.id === item.id)!;
      const measured = run(item.id);
      const expected = expectations.get(item.id)!;
      expect(measured.centerline).toEqual(line.points);
      expect(line.width).toBeCloseTo(expected.width, 8);
      expect(line.points).toHaveLength(expected.vertices);
      expect(line.circulation?.stairs?.stepCount).toBe(expected.semantic);
      if (item.id === "w879956820") expect(measured.semanticStepCount).toBe(18);
    }
  });

  it("keeps generic Engineering partition construction including the additional valid two-flight switchback inside the combined triangle budget", () => {
    let total = 0;
    for (const id of ["w338430575", "w338428762", "w338431164"]) {
      const sink = createSink();
      pushMeasuredStairRun(run(id), () => sink);
      total += sink.triangleCount;
    }
    expect(total).toBeLessThanOrEqual(260);
  });
});
