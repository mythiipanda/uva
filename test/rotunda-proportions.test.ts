import { createHash } from "node:crypto";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import {
  buildRotundaLandmark,
  ROTUNDA_ARCHITECTURAL_HEIGHT_EVIDENCE,
  ROTUNDA_MEASURED_HEIGHT_EVIDENCE,
  ROTUNDA_PORTICO_ORDER_MODEL,
  ROTUNDA_VERTICAL_PROPORTIONS,
} from "../src/game/world/landmarks/rotunda";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;

interface ScannedTriangle {
  points: Array<[number, number, number]>;
  centroid: [number, number, number];
}

function buildRotundaMesh(): { mesh: THREE.Mesh; dispose: () => void } {
  const materials = createWorldMaterials();
  const group = new THREE.Group();
  buildRotundaLandmark(group, [0, 0], world, materials);
  const mesh = group.getObjectByName("landmark-rotunda-body") as THREE.Mesh;
  return { mesh, dispose: () => materials.dispose() };
}

function scanTriangles(mesh: THREE.Mesh): ScannedTriangle[] {
  const position = mesh.geometry.getAttribute("position");
  const cornerCount = mesh.geometry.index?.count ?? position.count;
  const triangles: ScannedTriangle[] = [];
  for (let corner = 0; corner + 2 < cornerCount; corner += 3) {
    const points: Array<[number, number, number]> = [];
    for (let offset = 0; offset < 3; offset += 1) {
      const vertexIndex = mesh.geometry.index ? mesh.geometry.index.getX(corner + offset) : corner + offset;
      points.push([position.getX(vertexIndex), position.getY(vertexIndex), position.getZ(vertexIndex)]);
    }
    triangles.push({
      points,
      centroid: [
        (points[0]![0] + points[1]![0] + points[2]![0]) / 3,
        (points[0]![1] + points[1]![1] + points[2]![1]) / 3,
        (points[0]![2] + points[1]![2] + points[2]![2]) / 3,
      ],
    });
  }
  return triangles;
}

function everyPointClose(triangle: ScannedTriangle, axis: 0 | 1 | 2, expected: number, tolerance: number): boolean {
  return triangle.points.every((point) => Math.abs(point[axis]! - expected) <= tolerance);
}

interface PairedRectangle {
  points: Array<[number, number, number]>;
}

function scannedPointKey(point: [number, number, number]): string {
  return point.map((value) => value.toFixed(6)).join(",");
}

function pairTrianglesIntoRectangles(triangles: ScannedTriangle[]): { rectangles: PairedRectangle[]; unpairedTriangles: number } {
  const used = new Set<number>();
  const rectangles: PairedRectangle[] = [];
  for (let first = 0; first < triangles.length; first += 1) {
    if (used.has(first)) continue;
    const firstKeys = new Set(triangles[first]!.points.map(scannedPointKey));
    let partner = -1;
    for (let candidate = first + 1; candidate < triangles.length; candidate += 1) {
      if (used.has(candidate)) continue;
      const shared = triangles[candidate]!.points.filter((point) => firstKeys.has(scannedPointKey(point)));
      if (shared.length === 2) {
        partner = candidate;
        break;
      }
    }
    if (partner < 0) continue;
    used.add(first);
    used.add(partner);
    const unique = new Map<string, [number, number, number]>();
    for (const point of [...triangles[first]!.points, ...triangles[partner]!.points]) {
      unique.set(scannedPointKey(point), point);
    }
    rectangles.push({ points: [...unique.values()] });
  }
  return { rectangles, unpairedTriangles: triangles.length - used.size };
}

interface RotundaGeometryStats {
  triangles: number;
  vertices: number;
  meshCount: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  frontMaxY: number;
  northPorticoMaxY: number;
  rearWingMaxY: number;
  vertexColored: boolean;
}

function measureRotunda(): RotundaGeometryStats {
  const materials = createWorldMaterials();
  const group = new THREE.Group();
  buildRotundaLandmark(group, [0, 0], world, materials);
  const rotunda = group.getObjectByName("landmark-rotunda");
  expect(rotunda).toBeTruthy();

  let triangles = 0;
  let vertices = 0;
  let meshCount = 0;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let frontMaxY = 0;
  let northPorticoMaxY = 0;
  let rearWingMaxY = 0;
  let vertexColored = false;

  rotunda!.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    meshCount += 1;
    const position = child.geometry.getAttribute("position");
    vertexColored ||= child.geometry.hasAttribute("color");
    triangles += (child.geometry.index ? child.geometry.index.count : position.count) / 3;
    vertices += position.count;
    for (let index = 0; index < position.count; index += 1) {
      const x = position.getX(index);
      const y = position.getY(index);
      const z = position.getZ(index);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
      if (z > 9) frontMaxY = Math.max(frontMaxY, y);
      if (z < -12.5 && Math.abs(x) < 8) northPorticoMaxY = Math.max(northPorticoMaxY, y);
      if (z < -12.5 && Math.abs(x) >= 9) rearWingMaxY = Math.max(rearWingMaxY, y);
    }
  });

  materials.dispose();
  return {
    triangles: Math.round(triangles),
    vertices,
    meshCount,
    minY,
    maxY,
    minZ,
    maxZ,
    frontMaxY,
    northPorticoMaxY,
    rearWingMaxY,
    vertexColored,
  };
}

describe("Rotunda measured vertical proportions", () => {
  it("meets the measured peak plausibility band without treating the packed OSM height as authoritative", () => {
    const stats = measureRotunda();
    const [lowerBand, upperBand] = ROTUNDA_MEASURED_HEIGHT_EVIDENCE.plausibilityBandMeters;

    expect(ROTUNDA_MEASURED_HEIGHT_EVIDENCE.packedHeightMeters).toBeCloseTo(15.1, 2);
    expect(stats.maxY).toBeGreaterThanOrEqual(lowerBand);
    expect(stats.maxY).toBeLessThanOrEqual(upperBand);
    expect(stats.maxY).toBeCloseTo(ROTUNDA_MEASURED_HEIGHT_EVIDENCE.peakMeters, 1);
  });

  it("keeps podium, portico, drum, dome, cap, and rear massing in historically composed proportion", () => {
    const proportions = ROTUNDA_VERTICAL_PROPORTIONS;
    const entablatureHeight = proportions.portico.entablatureTopY - proportions.portico.entablatureBaseY;
    const pedimentRise = proportions.portico.pedimentApexY - proportions.portico.entablatureTopY;
    const roofMassingFraction =
      (ROTUNDA_MEASURED_HEIGHT_EVIDENCE.roofMassingMeters - proportions.dome.springingY) /
      (proportions.dome.crownY - proportions.dome.springingY);

    expect(proportions.podium.terraceY).toBeGreaterThanOrEqual(1.9);
    expect(proportions.podium.terraceY).toBeLessThanOrEqual(2.3);
    expect(proportions.portico.columnHeight).toBeGreaterThanOrEqual(8.5);
    expect(proportions.portico.columnHeight).toBeLessThanOrEqual(8.9);
    expect(proportions.portico.columnHeight).toBeGreaterThan(ROTUNDA_ARCHITECTURAL_HEIGHT_EVIDENCE.porticoColumnShaftMeters);
    expect(proportions.portico.columnHeight - ROTUNDA_ARCHITECTURAL_HEIGHT_EVIDENCE.porticoColumnShaftMeters).toBeLessThan(1.8);
    expect(proportions.portico.entablatureBaseY).toBeCloseTo(proportions.podium.terraceY + proportions.portico.columnHeight, 5);
    // HABS sheet 1 prints a 5'-4" portico entablature; retain the exact
    // measured conversion rather than the former oversized generic classical mass.
    expect(entablatureHeight).toBeCloseTo((5 + 4 / 12) * 0.3048, 5);
    expect(pedimentRise).toBeGreaterThan(3.4);
    expect(pedimentRise).toBeLessThan(4.2);
    expect(proportions.drum.orderTopY).toBeCloseTo(proportions.portico.entablatureTopY, 5);
    expect(proportions.portico.pedimentApexY).toBeLessThan(proportions.dome.springingY);
    expect(proportions.dome.springingY - proportions.portico.pedimentApexY).toBeGreaterThan(1.4);
    expect(proportions.dome.springingY - proportions.portico.pedimentApexY).toBeLessThan(1.8);
    expect(proportions.dome.springingY).toBeCloseTo(ROTUNDA_ARCHITECTURAL_HEIGHT_EVIDENCE.wallBeforeDomeMeters, 5);
    expect(proportions.dome.crownY - proportions.dome.springingY).toBeCloseTo(ROTUNDA_ARCHITECTURAL_HEIGHT_EVIDENCE.domeRiseMeters, 5);
    expect(roofMassingFraction).toBeGreaterThan(0.32);
    expect(roofMassingFraction).toBeLessThan(0.48);
    expect(proportions.cap.peakY - proportions.dome.crownY).toBeGreaterThan(0.45);
    expect(proportions.cap.peakY - proportions.dome.crownY).toBeLessThan(1.1);
    expect(proportions.rearMassing.roofY).toBeLessThan(proportions.dome.springingY * 0.45);
    expect(proportions.portico.southDepth / proportions.portico.northDepth).toBeGreaterThan(1.7);
    expect(proportions.portico.southDepth / proportions.portico.northDepth).toBeLessThan(2.2);
  });

  it("pairs the deep Lawn portico with a shallower north portico and low rear wings", () => {
    const stats = measureRotunda();

    expect(stats.maxZ).toBeGreaterThan(20);
    expect(stats.minZ).toBeLessThan(-18);
    expect(ROTUNDA_VERTICAL_PROPORTIONS.portico.southDepth).toBeGreaterThan(ROTUNDA_VERTICAL_PROPORTIONS.portico.northDepth);
    expect(stats.frontMaxY).toBeGreaterThan(16.1);
    expect(stats.northPorticoMaxY).toBeGreaterThan(16.1);
    expect(stats.rearWingMaxY).toBeGreaterThan(5.5);
    expect(stats.rearWingMaxY).toBeLessThan(8);
  });

  it("winds the shallow spherical-cap dome outward without degenerate shell triangles", () => {
    const materials = createWorldMaterials();
    const group = new THREE.Group();
    buildRotundaLandmark(group, [0, 0], world, materials);
    const mesh = group.getObjectByName("landmark-rotunda-body") as THREE.Mesh;
    const position = mesh.geometry.getAttribute("position");
    const index = mesh.geometry.index;
    expect(index).toBeTruthy();

    const springingY = ROTUNDA_VERTICAL_PROPORTIONS.dome.springingY;
    const crownY = ROTUNDA_VERTICAL_PROPORTIONS.dome.crownY;
    const radius = ROTUNDA_VERTICAL_PROPORTIONS.dome.radius;
    let shellTriangles = 0;
    let degenerateTriangles = 0;
    let inwardTriangles = 0;
    for (let triangle = 0; triangle < index!.count; triangle += 3) {
      const points = [0, 1, 2].map((offset) => {
        const vertex = index!.getX(triangle + offset);
        return new THREE.Vector3(position.getX(vertex), position.getY(vertex), position.getZ(vertex));
      });
      const ys = points.map((point) => point.y);
      const radii = points.map((point) => Math.hypot(point.x, point.z));
      if (Math.min(...ys) < springingY - 0.01 || Math.max(...ys) > crownY + 0.01) continue;
      if (Math.max(...radii) > radius + 0.05 || Math.max(...radii) < 1) continue;
      shellTriangles += 1;
      const [pa, pb, pc] = points as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
      const normal = pb.clone().sub(pa).cross(pc.clone().sub(pa));
      if (normal.lengthSq() < 1e-10) {
        degenerateTriangles += 1;
        continue;
      }
      normal.normalize();
      const midpoint = pa.clone().add(pb).add(pc).divideScalar(3);
      const radialLength = Math.hypot(midpoint.x, midpoint.z);
      const radialDot = radialLength > 0.001
        ? (normal.x * midpoint.x + normal.z * midpoint.z) / radialLength
        : 0;
      if (normal.y <= 0 || radialDot < -0.05) inwardTriangles += 1;
    }
    materials.dispose();

    expect(shellTriangles).toBe(714);
    expect(degenerateTriangles).toBe(0);
    expect(inwardTriangles).toBe(0);
  });

  it("stays merged, vertex-colored, and inside the exact bounded Rotunda triangle budget", () => {
    const stats = measureRotunda();

    expect(stats.meshCount).toBe(1);
    expect(stats.vertexColored).toBe(true);
    // R3PORTICOSHELL1 replaces the rejected continuous shadow beds with
    // disjoint exposed-gap plates and funds that topology solely through the
    // bounded 40-to-34 dome-segment redistribution: 10,043 + 72 + 72 - 126.
    expect(stats.triangles).toBe(10061);
    expect(stats.triangles).toBeLessThanOrEqual(10069);
    expect(stats.vertices).toBeLessThanOrEqual(16900);
  });

  it("emits 36 horizontal block quads and 37 disjoint exposed-gap backing plates without overlap", () => {
    const { mesh, dispose } = buildRotundaMesh();
    const triangles = scanTriangles(mesh);
    const model = ROTUNDA_PORTICO_ORDER_MODEL;
    const entablatureBaseY = ROTUNDA_VERTICAL_PROPORTIONS.portico.entablatureBaseY;
    const y0 = entablatureBaseY + 1.14;
    const y1 = entablatureBaseY + 1.42;
    const entablatureFaceZ = 12.55 + 0.04 + 6.35 / 2;
    const backingZ = entablatureFaceZ + 0.015;
    const frontZ = backingZ + model.horizontalBlockProjectionMeters;
    const halfWidth = model.horizontalCourseWidthMeters / 2;
    const inCourse = (triangle: ScannedTriangle, z: number) => (
      everyPointClose(triangle, 2, z, 0.002)
      && triangle.points.every(([x, y]) => Math.abs(x) <= halfWidth + 0.01 && y >= y0 - 0.01 && y <= y1 + 0.01)
    );
    const frontTriangles = triangles.filter((triangle) => inCourse(triangle, frontZ));
    const backingTriangles = triangles.filter((triangle) => inCourse(triangle, backingZ));
    dispose();

    expect(frontTriangles).toHaveLength(model.horizontalBlockCount * 2);
    expect(backingTriangles).toHaveLength(37 * 2);
    const spacing = model.horizontalCourseWidthMeters / model.horizontalBlockCount;
    expect(spacing).toBeCloseTo(0.4167, 3);
    expect(spacing).toBeLessThan(0.56);
    const occupiedBays = new Set(frontTriangles.map((triangle) => Math.floor((triangle.centroid[0] + halfWidth) / spacing)));
    expect(occupiedBays.size).toBe(model.horizontalBlockCount);

    interface CourseRect { key: string; x0: number; x1: number; y0: number; y1: number }
    const rectKey = (x0: number, x1: number, y0v: number, y1v: number) => [x0, x1, y0v, y1v].map((value) => value.toFixed(4)).join(":");
    const uniqueRects = (source: ScannedTriangle[]): CourseRect[] => {
      const rects = new Map<string, CourseRect>();
      for (const triangle of source) {
        const xs = triangle.points.map((point) => point[0]);
        const ys = triangle.points.map((point) => point[1]);
        const x0v = Math.min(...xs);
        const x1v = Math.max(...xs);
        const y0v = Math.min(...ys);
        const y1v = Math.max(...ys);
        const key = rectKey(x0v, x1v, y0v, y1v);
        rects.set(key, { key, x0: x0v, x1: x1v, y0: y0v, y1: y1v });
      }
      return [...rects.values()];
    };
    const blockRects = uniqueRects(frontTriangles);
    const gapRects = uniqueRects(backingTriangles);
    expect(blockRects).toHaveLength(model.horizontalBlockCount);
    expect(gapRects).toHaveLength(37);

    const interiorGapWidth = spacing - model.horizontalBlockWidthMeters;
    const gapWidths = gapRects.map((rect) => rect.x1 - rect.x0).sort((a, b) => a - b);
    expect(gapWidths.slice(0, 2).every((width) => Math.abs(width - interiorGapWidth / 2) < 0.002)).toBe(true);
    expect(gapWidths.slice(2).every((width) => Math.abs(width - interiorGapWidth) < 0.002)).toBe(true);

    let maxOverlapWidth = 0;
    for (const backing of gapRects) {
      for (const block of blockRects) {
        const overlapX = Math.max(0, Math.min(backing.x1, block.x1) - Math.max(backing.x0, block.x0));
        const overlapY = Math.max(0, Math.min(backing.y1, block.y1) - Math.max(backing.y0, block.y0));
        if (overlapY > 0.001) maxOverlapWidth = Math.max(maxOverlapWidth, overlapX);
      }
    }
    expect(maxOverlapWidth).toBeLessThanOrEqual(0.001);
  });

  it("emits exactly 18 slope-following raking cornice blocks inside each pediment half-span", () => {
    const { mesh, dispose } = buildRotundaMesh();
    const triangles = scanTriangles(mesh);
    const model = ROTUNDA_PORTICO_ORDER_MODEL;
    const baseY = ROTUNDA_VERTICAL_PROPORTIONS.portico.entablatureTopY;
    const apexY = ROTUNDA_VERTICAL_PROPORTIONS.portico.pedimentApexY;
    const halfWidth = 16.7 / 2;
    const frontZ = 12.55 + 0.03 + 5.8 / 2 + 0.035;
    const frontTriangles = triangles.filter((triangle) => (
      everyPointClose(triangle, 2, frontZ, 0.002)
      && triangle.points.every(([x, y]) => Math.abs(x) <= halfWidth + 0.05 && y >= baseY - 0.2 && y <= apexY + 0.1)
    ));
    dispose();

    expect(frontTriangles).toHaveLength(model.rakingBlocksPerSlope * 2 * 2);
    for (const sign of [-1, 1]) {
      const slopeTriangles = frontTriangles.filter((triangle) => Math.sign(triangle.centroid[0]) === sign);
      expect(slopeTriangles).toHaveLength(model.rakingBlocksPerSlope * 2);
      const residuals = slopeTriangles.map((triangle) => {
        const edgeY = baseY + (apexY - baseY) * (1 - Math.abs(triangle.centroid[0]) / halfWidth);
        return triangle.centroid[1] - edgeY;
      });
      const meanResidual = residuals.reduce((sum, value) => sum + value, 0) / residuals.length;
      expect(meanResidual).toBeGreaterThan(-0.13);
      expect(meanResidual).toBeLessThan(-0.07);
      expect(Math.max(...residuals.map(Math.abs))).toBeLessThan(0.18);
      expect(slopeTriangles.every((triangle) => Math.abs(triangle.centroid[0]) < halfWidth)).toBe(true);
    }
  });

  it("emits disjoint central raking gaps and crosswise margin strips without block overlap", () => {
    const { mesh, dispose } = buildRotundaMesh();
    const triangles = scanTriangles(mesh);
    const model = ROTUNDA_PORTICO_ORDER_MODEL;
    const width = 16.7;
    const baseY = ROTUNDA_VERTICAL_PROPORTIONS.portico.entablatureTopY;
    const apexY = ROTUNDA_VERTICAL_PROPORTIONS.portico.pedimentApexY;
    const halfWidth = width / 2;
    const rise = apexY - baseY;
    const slopeLength = Math.hypot(halfWidth, rise);
    const frontZ = 12.55 + 0.03 + 5.8 / 2 + 0.035;
    const backingZ = frontZ - 0.012;
    const spacingS = slopeLength / model.rakingBlocksPerSlope;
    const interiorGapLength = spacingS - model.rakingBlockLengthMeters;

    interface LocalRect {
      s0: number;
      s1: number;
      w0: number;
      w1: number;
      length: number;
      width: number;
    }

    for (const sign of [-1, 1]) {
      const tangentX = (-sign * halfWidth) / slopeLength;
      const tangentY = rise / slopeLength;
      const inwardX = (-sign * rise) / slopeLength;
      const inwardY = -halfWidth / slopeLength;
      const originX = sign * halfWidth + inwardX * model.rakingBlockInsetMeters;
      const originY = baseY + inwardY * model.rakingBlockInsetMeters + 0.1;
      const local = (point: [number, number, number]): [number, number] => {
        const dx = point[0] - originX;
        const dy = point[1] - originY;
        return [dx * tangentX + dy * tangentY, dx * inwardX + dy * inwardY];
      };
      const rectanglesAt = (z: number): { rects: LocalRect[]; unpairedTriangles: number } => {
        const planeTriangles = triangles.filter((triangle) => (
          everyPointClose(triangle, 2, z, 0.002)
          && triangle.points.some((point) => Math.sign(point[0]) === sign)
          && triangle.points.every((point) => Math.abs(point[0]) <= halfWidth + 0.25 && point[1] >= baseY - 0.25 && point[1] <= apexY + 0.25)
        ));
        const paired = pairTrianglesIntoRectangles(planeTriangles);
        return {
          unpairedTriangles: paired.unpairedTriangles,
          rects: paired.rectangles.map((rectangle) => {
            const localPoints = rectangle.points.map(local);
            const ss = localPoints.map((point) => point[0]);
            const ws = localPoints.map((point) => point[1]);
            const s0 = Math.min(...ss);
            const s1 = Math.max(...ss);
            const w0 = Math.min(...ws);
            const w1 = Math.max(...ws);
            return { s0, s1, w0, w1, length: s1 - s0, width: w1 - w0 };
          }),
        };
      };
      const front = rectanglesAt(frontZ);
      const backing = rectanglesAt(backingZ);
      expect(front.unpairedTriangles).toBe(0);
      expect(backing.unpairedTriangles).toBe(0);

      const blocks = front.rects.filter((rect) => Math.abs(rect.length - model.rakingBlockLengthMeters) < 0.006 && Math.abs(rect.width - model.rakingBlockHeightMeters) < 0.004);
      const centralGaps = backing.rects.filter((rect) => Math.abs(rect.length - interiorGapLength) < 0.006 && Math.abs(rect.width - model.rakingBlockHeightMeters) < 0.004);
      const marginStrips = backing.rects.filter((rect) => Math.abs(rect.length - slopeLength * 0.94) < 0.025 && Math.abs(rect.width - 0.04) < 0.004);
      expect(blocks).toHaveLength(model.rakingBlocksPerSlope);
      expect(centralGaps).toHaveLength(model.rakingBlocksPerSlope - 1);
      expect(marginStrips).toHaveLength(2);
      expect(centralGaps.length + marginStrips.length).toBe(19);
      expect(backing.rects).toHaveLength(19);

      const marginCenters = marginStrips.map((rect) => (rect.w0 + rect.w1) / 2).sort((a, b) => a - b);
      const expectedOffset = model.rakingBlockHeightMeters / 2 + 0.04 / 2;
      expect(marginCenters[0]!).toBeCloseTo(-expectedOffset, 3);
      expect(marginCenters[1]!).toBeCloseTo(expectedOffset, 3);

      for (const backingRect of [...centralGaps, ...marginStrips]) {
        for (const block of blocks) {
          const overlapS = Math.max(0, Math.min(backingRect.s1, block.s1) - Math.max(backingRect.s0, block.s0));
          const overlapW = Math.max(0, Math.min(backingRect.w1, block.w1) - Math.max(backingRect.w0, block.w0));
          expect(overlapS <= 0.001 || overlapW <= 0.001).toBe(true);
        }
      }
    }
    dispose();
  });

  it("emits exactly eight physically offset shallow door panel fields, four per leaf", () => {
    const { mesh, dispose } = buildRotundaMesh();
    const triangles = scanTriangles(mesh);
    const model = ROTUNDA_PORTICO_ORDER_MODEL;
    const frameZ = ROTUNDA_VERTICAL_PROPORTIONS.drum.radius + 0.12;
    const backingZ = frameZ + 0.016;
    const leafZ = frameZ + 0.032;
    const panelZ = leafZ + model.doorPanelProjectionMeters;
    const doorY0 = ROTUNDA_VERTICAL_PROPORTIONS.podium.terraceY + 0.12 + 0.04;
    const panelTriangles = triangles.filter((triangle) => (
      everyPointClose(triangle, 2, panelZ, 0.002)
      && Math.abs(triangle.centroid[0]) > 0.1
      && Math.abs(triangle.centroid[0]) < 1.35
      && triangle.centroid[1] > doorY0
      && triangle.centroid[1] < ROTUNDA_VERTICAL_PROPORTIONS.podium.terraceY + 3.95
    ));
    dispose();

    expect(panelTriangles).toHaveLength(model.doorPanelFieldCount * 2);
    expect(panelZ - leafZ).toBeGreaterThanOrEqual(0.004);
    expect(panelZ).not.toBeCloseTo(backingZ, 5);
    expect(panelZ - backingZ).toBeGreaterThan(0.02);
    const panelHeight = (3.75 - 0.18 - 0.18 - 0.11 * 3) / 4;
    const rowPitch = panelHeight + 0.11;
    const firstPanelY0 = doorY0 + 0.18;
    for (const sign of [-1, 1]) {
      const leafTriangles = panelTriangles.filter((triangle) => Math.sign(triangle.centroid[0]) === sign);
      expect(leafTriangles).toHaveLength(model.doorPanelRowsPerLeaf * 2);
      const rows = new Map<number, number>();
      for (const triangle of leafTriangles) {
        const row = Math.floor((triangle.centroid[1] - firstPanelY0 + 0.01) / rowPitch);
        rows.set(row, (rows.get(row) ?? 0) + 1);
      }
      expect([...rows.keys()].sort()).toEqual([0, 1, 2, 3]);
      for (const count of rows.values()) expect(count).toBe(2);
    }
  });

  it("is byte-for-byte deterministic across repeated generation", () => {
    const digestGeometry = () => {
      const { mesh, dispose } = buildRotundaMesh();
      const hash = createHash("sha256");
      for (const name of ["position", "normal", "color"]) {
        const array = mesh.geometry.getAttribute(name).array as ArrayLike<number> & { buffer: ArrayBuffer; byteOffset: number; byteLength: number };
        hash.update(Buffer.from(array.buffer, array.byteOffset, array.byteLength));
      }
      if (mesh.geometry.index) {
        const array = mesh.geometry.index.array as ArrayLike<number> & { buffer: ArrayBuffer; byteOffset: number; byteLength: number };
        hash.update(Buffer.from(array.buffer, array.byteOffset, array.byteLength));
      }
      const summary = `${mesh.geometry.getAttribute("position").count}:${mesh.geometry.index?.count ?? 0}`;
      dispose();
      return `${hash.digest("hex")}:${summary}`;
    };

    expect(digestGeometry()).toBe(digestGeometry());
  });

  it("annotates opening construction as derived rather than surveyed ornament", () => {
    const materials = createWorldMaterials();
    const group = new THREE.Group();
    buildRotundaLandmark(group, [0, 0], world, materials);
    const rotunda = group.getObjectByName("landmark-rotunda")!;

    expect(rotunda.userData.features).toMatchObject({
      recessedDrumWindowApertures: true,
      recessedLowerArchedOpenings: true,
      recessedPorticoDoorLeaves: true,
      drumWindowRevealMeters: 0.16,
    });
    expect(rotunda.userData.provenance.openingConstruction.classification).toContain("derived");
    expect(rotunda.userData.provenance.openingConstruction.annotation).toContain("No voussoir");
    materials.dispose();
  });
});
