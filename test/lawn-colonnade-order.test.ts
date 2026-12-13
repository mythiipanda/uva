import { describe, expect, it } from "vitest";
import * as THREE from "three";
import worldJson from "../public/data/world.json";
import type { WorldSnapshot } from "../src/types/world";
import { createWorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import { colorRGB } from "../src/game/render/merge";
import { COLUMN_WHITE } from "../src/game/materials/palette";
import { axisCoords, axisPoint, lawnAxis, type LawnAxis } from "../src/game/world/lawn";
import { buildLawnSection, colonnadeColumnPositions, LAWN_COLONNADE_COLUMN_SPACING_METERS, sampleLongitudinalCenterline, type LawnSection } from "../src/game/world/lawn-section";
import { LAWN_COLONNADE_ORDER_MODEL } from "../src/game/world/landmarks/lawn";
import { createTerrainSampler, type TerrainSampler } from "../src/game/world/terrain-sampler";

const world = worldJson as unknown as WorldSnapshot;

type Vec2 = readonly [number, number];

interface ColumnVertex {
  x: number;
  z: number;
  radial: number;
  localY: number;
}

interface ColumnTriangle {
  key: string;
  side: 1 | -1;
  columnIndex: number;
  localYMin: number;
  localYMax: number;
  radialMin: number;
  radialMax: number;
  vertices: readonly ColumnVertex[];
  meshName: string;
  usesSolidMaterial: boolean;
}

interface OrderScan {
  triangles: ColumnTriangle[];
  lawnTriangles: number;
  columnCount: number;
  eastCount: number;
  westCount: number;
}

function coveredWalkCenterlineLateralAt(path: readonly Vec2[], axis: LawnAxis, t: number): number {
  const stations = path.map((point) => axisCoords(axis, point[0], point[1]));
  if (t <= stations[0]!.t) return stations[0]!.l;
  for (let i = 0; i < stations.length - 1; i += 1) {
    const a = stations[i]!;
    const b = stations[i + 1]!;
    if (t <= b.t) {
      const f = (t - a.t) / Math.max(1e-6, b.t - a.t);
      return a.l + (b.l - a.l) * f;
    }
  }
  return stations[stations.length - 1]!.l;
}

function scanOrderTriangles(axis: LawnAxis, section: LawnSection, terrain: TerrainSampler): OrderScan {
  const materials = createWorldMaterials();
  const landmarks = buildLandmarks(world, materials, terrain);
  const lawn = landmarks.group.getObjectByName("landmark-the-lawn");
  expect(lawn).toBeTruthy();

  const columnsBySide = new Map<1 | -1, ReturnType<typeof colonnadeColumnPositions>>();
  const centerPaths = new Map<1 | -1, readonly Vec2[]>();
  for (const side of [-1, 1] as const) {
    columnsBySide.set(side, colonnadeColumnPositions(section, side, 12, 198, LAWN_COLONNADE_COLUMN_SPACING_METERS));
    centerPaths.set(side, sampleLongitudinalCenterline(section.colonnadePaths[side]!, axis, 12, 198, 12));
  }
  const columns = [-1, 1].flatMap((side) => columnsBySide.get(side as 1 | -1)!.map((column, columnIndex) => ({ ...column, side: side as 1 | -1, columnIndex })));
  const [cr, cg, cb] = colorRGB(COLUMN_WHITE);
  const triangles: ColumnTriangle[] = [];
  let lawnTriangles = 0;

  lawn!.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    const colors = child.geometry.getAttribute("color");
    const index = child.geometry.index;
    lawnTriangles += (index ? index.count : positions.count) / 3;
    const cornerCount = index ? index.count : positions.count;
    for (let corner = 0; corner + 2 < cornerCount; corner += 3) {
      const ids = [0, 1, 2].map((offset) => (index ? index.getX(corner + offset) : corner + offset));
      if (!ids.every((id) => Math.abs(colors.getX(id) - cr) < 1e-4 && Math.abs(colors.getY(id) - cg) < 1e-4 && Math.abs(colors.getZ(id) - cb) < 1e-4)) continue;
      const raw = ids.map((id) => ({ x: positions.getX(id), y: positions.getY(id), z: positions.getZ(id) }));
      const centroidX = raw.reduce((sum, vertex) => sum + vertex.x, 0) / 3;
      const centroidZ = raw.reduce((sum, vertex) => sum + vertex.z, 0) / 3;
      let nearest: (typeof columns)[number] | undefined;
      let nearestDistance = Infinity;
      for (const column of columns) {
        const distance = Math.hypot(centroidX - column.x, centroidZ - column.z);
        if (distance < nearestDistance) {
          nearest = column;
          nearestDistance = distance;
        }
      }
      if (!nearest || nearestDistance > 0.55) continue;
      const path = centerPaths.get(nearest.side)!;
      const vertices = raw.map((vertex) => {
        const coord = axisCoords(axis, vertex.x, vertex.z);
        const centerL = coveredWalkCenterlineLateralAt(path, axis, coord.t);
        const [centerX, centerZ] = axisPoint(axis, coord.t, centerL);
        return {
          x: vertex.x,
          z: vertex.z,
          radial: Math.hypot(vertex.x - nearest!.x, vertex.z - nearest!.z),
          localY: vertex.y - terrain.sampleHeight(centerX, centerZ),
        };
      });
      triangles.push({
        key: `${nearest.side}:${nearest.columnIndex}`,
        side: nearest.side,
        columnIndex: nearest.columnIndex,
        localYMin: Math.min(...vertices.map((vertex) => vertex.localY)),
        localYMax: Math.max(...vertices.map((vertex) => vertex.localY)),
        radialMin: Math.min(...vertices.map((vertex) => vertex.radial)),
        radialMax: Math.max(...vertices.map((vertex) => vertex.radial)),
        vertices,
        meshName: child.name,
        usesSolidMaterial: child.material === materials.solid,
      });
    }
  });

  return {
    triangles,
    lawnTriangles,
    columnCount: columns.length,
    eastCount: columnsBySide.get(1)!.length,
    westCount: columnsBySide.get(-1)!.length,
  };
}

let cachedScan: OrderScan | undefined;
function orderScan(): OrderScan {
  if (!cachedScan) {
    const axis = lawnAxis(world);
    const section = buildLawnSection(world);
    expect(axis).toBeTruthy();
    expect(section).toBeTruthy();
    cachedScan = scanOrderTriangles(axis!, section!, createTerrainSampler(world.terrain));
  }
  return cachedScan;
}

function byColumn<T extends { key: string }>(triangles: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const triangle of triangles) {
    const list = out.get(triangle.key) ?? [];
    list.push(triangle);
    out.set(triangle.key, list);
  }
  return out;
}

describe("Lawn colonnade order construction", () => {
  it("preserves the exact connector column census", () => {
    const scan = orderScan();
    expect(scan.eastCount).toBe(59);
    expect(scan.westCount).toBe(56);
    expect(scan.columnCount).toBe(115);
  });

  it("builds exactly one volumetric eight-sided capital casing per column", () => {
    const scan = orderScan();
    const order = LAWN_COLONNADE_ORDER_MODEL;
    const capitals = scan.triangles.filter((triangle) =>
      triangle.localYMin > order.shaftTopYMeters - 0.035
      && triangle.localYMin < order.shaftTopYMeters + 0.035
      && triangle.localYMax > order.capitalTopYMeters - 0.035
      && triangle.localYMax < order.capitalTopYMeters + 0.035
      && triangle.radialMin > order.shaftTopRadiusMeters - 0.012
      && triangle.radialMin < order.shaftTopRadiusMeters + 0.012
      && triangle.radialMax > order.capitalTopRadiusMeters - 0.012
      && triangle.radialMax < order.capitalTopRadiusMeters + 0.012,
    );
    expect(capitals).toHaveLength(scan.columnCount * order.capitalSides * 2);
    const grouped = byColumn(capitals);
    expect(grouped.size).toBe(scan.columnCount);
    for (const triangles of grouped.values()) {
      expect(triangles).toHaveLength(order.capitalSides * 2);
      for (const triangle of triangles) {
        expect(triangle.usesSolidMaterial).toBe(true);
        expect(triangle.meshName).toMatch(/^landmark-the-lawn-(body|merged)/);
        expect(triangle.radialMax).toBeGreaterThan(0.2);
        expect(Math.max(...triangle.vertices.map((vertex) => vertex.localY)) - Math.min(...triangle.vertices.map((vertex) => vertex.localY))).toBeGreaterThan(0.2);
      }
    }
  });

  it("removes the redundant square abacus inside the continuous beam", () => {
    const scan = orderScan();
    const legacyAbacus = scan.triangles.filter((triangle) =>
      triangle.localYMin > 2.78
      && triangle.localYMax < 3.04
      && triangle.radialMax < 0.36,
    );
    expect(legacyAbacus).toHaveLength(0);
  });

  it("reprofiles the existing base and shaft without gaps or inverted radii", () => {
    const scan = orderScan();
    const order = LAWN_COLONNADE_ORDER_MODEL;
    const base = scan.triangles.filter((triangle) =>
      triangle.localYMin > 0.075
      && triangle.localYMin < 0.125
      && triangle.localYMax > 0.235
      && triangle.localYMax < 0.285
      && triangle.radialMax > order.baseBottomRadiusMeters - 0.012
      && triangle.radialMax < order.baseBottomRadiusMeters + 0.012,
    );
    const shafts = scan.triangles.filter((triangle) =>
      triangle.localYMin > 0.235
      && triangle.localYMin < 0.285
      && triangle.localYMax > order.shaftTopYMeters - 0.035
      && triangle.localYMax < order.shaftTopYMeters + 0.035
      && triangle.radialMax > order.shaftBottomRadiusMeters - 0.012
      && triangle.radialMax < order.shaftBottomRadiusMeters + 0.012
      && triangle.radialMin > order.shaftTopRadiusMeters - 0.012
      && triangle.radialMin < order.shaftTopRadiusMeters + 0.012,
    );
    expect(base).toHaveLength(scan.columnCount * 16);
    expect(shafts).toHaveLength(scan.columnCount * 16);
    for (const triangles of byColumn(base).values()) expect(triangles).toHaveLength(16);
    for (const triangles of byColumn(shafts).values()) expect(triangles).toHaveLength(16);
    for (const triangle of [...base, ...shafts]) {
      expect(triangle.radialMax).toBeGreaterThan(triangle.radialMin);
      expect(triangle.localYMax).toBeGreaterThan(triangle.localYMin);
    }
  });

  it("keeps terrain-locked capital rings horizontally coherent in the merged Lawn body", () => {
    const scan = orderScan();
    const order = LAWN_COLONNADE_ORDER_MODEL;
    const capitals = scan.triangles.filter((triangle) =>
      triangle.localYMin > order.shaftTopYMeters - 0.035
      && triangle.localYMin < order.shaftTopYMeters + 0.035
      && triangle.localYMax > order.capitalTopYMeters - 0.035
      && triangle.localYMax < order.capitalTopYMeters + 0.035
      && triangle.radialMin > order.shaftTopRadiusMeters - 0.012
      && triangle.radialMin < order.shaftTopRadiusMeters + 0.012
      && triangle.radialMax > order.capitalTopRadiusMeters - 0.012
      && triangle.radialMax < order.capitalTopRadiusMeters + 0.012,
    );
    expect(capitals.length).toBe(scan.columnCount * order.capitalSides * 2);
    for (const triangle of capitals) {
      for (const vertex of triangle.vertices) {
        const expected = vertex.localY > (order.shaftTopYMeters + order.capitalTopYMeters) / 2
          ? order.capitalTopRadiusMeters
          : order.shaftTopRadiusMeters;
        expect(Math.abs(vertex.radial - expected)).toBeLessThan(0.012);
      }
      expect(triangle.usesSolidMaterial).toBe(true);
    }
  });

  it("hits the exact cost-neutralized Lawn triangle budget", () => {
    const scan = orderScan();
    expect(scan.lawnTriangles).toBe(22740);
    expect(scan.lawnTriangles).toBeLessThanOrEqual(22850);
    expect(scan.lawnTriangles + 1375).toBe(24115);
    expect(scan.lawnTriangles + 1375).toBeLessThanOrEqual(24200);
    expect(scan.columnCount * LAWN_COLONNADE_ORDER_MODEL.netAddedTrianglesPerColumn).toBe(920);
  });
});
