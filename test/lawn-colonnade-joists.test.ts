import { describe, expect, it } from "vitest";
import * as THREE from "three";
import worldJson from "../public/data/world.json";
import type { WorldSnapshot } from "../src/types/world";
import { createWorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import { colorRGB } from "../src/game/render/merge";
import { TRIM_WHITE } from "../src/game/materials/palette";
import { axisCoords, axisPoint, lawnAxis, type LawnAxis } from "../src/game/world/lawn";
import { buildLawnSection, colonnadeColumnPositions, LAWN_COLONNADE_COLUMN_SPACING_METERS, sampleLongitudinalCenterline, type LawnSection } from "../src/game/world/lawn-section";
import { colonnadeJoistPlacements, LAWN_COLONNADE_JOIST_MODEL, scanLawnColonnadeOpeningRhythm } from "../src/game/world/landmarks/lawn";
import { createTerrainSampler, type TerrainSampler } from "../src/game/world/terrain-sampler";

const world = worldJson as unknown as WorldSnapshot;

type Vec2 = readonly [number, number];

interface TrimTriangle {
  tMean: number;
  lMean: number;
  yMean: number;
  tSpread: number;
  lSpread: number;
  ySpread: number;
  axialNormal: number;
  lateralNormal: number;
  normalY: number;
  localYMin: number;
  localYMax: number;
  columnRelativeLMean: number;
  columnRelativeLSpread: number;
  vertices: readonly { t: number; l: number; y: number }[];
}

const spread = (values: readonly number[]): number => Math.max(...values) - Math.min(...values);

function placementsBySide() {
  const axis = lawnAxis(world);
  const section = buildLawnSection(world);
  expect(axis).toBeTruthy();
  expect(section).toBeTruthy();
  const out = new Map<1 | -1, ReturnType<typeof colonnadeJoistPlacements>>();
  for (const side of [-1, 1] as const) {
    const columns = colonnadeColumnPositions(section!, side, 12, 198, LAWN_COLONNADE_COLUMN_SPACING_METERS);
    out.set(side, colonnadeJoistPlacements(axis!, { side, columns }));
  }
  return { axis: axis!, section: section!, out };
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

function scanTrimTriangles(axis: LawnAxis, section: LawnSection, terrain: TerrainSampler): { triangles: TrimTriangle[]; lawnTriangles: number } {
  const materials = createWorldMaterials();
  const landmarks = buildLandmarks(world, materials, terrain);
  const lawn = landmarks.group.getObjectByName("landmark-the-lawn");
  expect(lawn).toBeTruthy();
  const [tr, tg, tb] = colorRGB(TRIM_WHITE);
  const centerPaths = new Map<1 | -1, readonly Vec2[]>();
  for (const side of [-1, 1] as const) {
    centerPaths.set(side, sampleLongitudinalCenterline(section.colonnadePaths[side]!, axis, 12, 198, 12));
  }
  const triangles: TrimTriangle[] = [];
  let lawnTriangles = 0;
  lawn!.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    const normals = child.geometry.getAttribute("normal");
    const colors = child.geometry.getAttribute("color");
    const index = child.geometry.index;
    lawnTriangles += (index ? index.count : positions.count) / 3;
    const cornerCount = index ? index.count : positions.count;
    for (let corner = 0; corner + 2 < cornerCount; corner += 3) {
      const ids = [0, 1, 2].map((offset) => (index ? index.getX(corner + offset) : corner + offset));
      if (!ids.every((id) => Math.abs(colors.getX(id) - tr) < 1e-4 && Math.abs(colors.getY(id) - tg) < 1e-4 && Math.abs(colors.getZ(id) - tb) < 1e-4)) continue;
      const vertices = ids.map((id) => {
        const x = positions.getX(id);
        const y = positions.getY(id);
        const z = positions.getZ(id);
        const coord = axisCoords(axis, x, z);
        return { t: coord.t, l: coord.l, y };
      });
      const side: 1 | -1 = vertices[0]!.l >= 0 ? 1 : -1;
      const path = centerPaths.get(side)!;
      const localYs = vertices.map((vertex) => {
        const centerL = coveredWalkCenterlineLateralAt(path, axis, vertex.t);
        const [centerX, centerZ] = axisPoint(axis, vertex.t, centerL);
        return vertex.y - terrain.sampleHeight(centerX, centerZ);
      });
      const columnRelativeLs = vertices.map((vertex) => vertex.l - (coveredWalkCenterlineLateralAt(path, axis, vertex.t) - side * LAWN_COLONNADE_JOIST_MODEL.columnCenterlineOffsetMeters));
      const firstNormal = ids[0]!;
      const nx = normals.getX(firstNormal);
      const ny = normals.getY(firstNormal);
      const nz = normals.getZ(firstNormal);
      triangles.push({
        tMean: vertices.reduce((sum, vertex) => sum + vertex.t, 0) / 3,
        lMean: vertices.reduce((sum, vertex) => sum + vertex.l, 0) / 3,
        yMean: vertices.reduce((sum, vertex) => sum + vertex.y, 0) / 3,
        tSpread: spread(vertices.map((vertex) => vertex.t)),
        lSpread: spread(vertices.map((vertex) => vertex.l)),
        ySpread: spread(vertices.map((vertex) => vertex.y)),
        axialNormal: nx * axis.dx + nz * axis.dz,
        lateralNormal: nx * axis.dz + nz * -axis.dx,
        normalY: ny,
        localYMin: Math.min(...localYs),
        localYMax: Math.max(...localYs),
        columnRelativeLMean: columnRelativeLs.reduce((sum, value) => sum + value, 0) / 3,
        columnRelativeLSpread: spread(columnRelativeLs),
        vertices,
      });
    }
  });
  return { triangles, lawnTriangles };
}

describe("Lawn colonnade ceiling joists", () => {
  it("places the exact column/intermediate census without bridging interruption gaps", () => {
    const { out } = placementsBySide();
    const east = out.get(1)!;
    const west = out.get(-1)!;
    expect(east.filter((placement) => placement.station === "column")).toHaveLength(59);
    expect(west.filter((placement) => placement.station === "column")).toHaveLength(56);
    expect(east.filter((placement) => placement.station === "intermediate")).toHaveLength(159);
    expect(west.filter((placement) => placement.station === "intermediate")).toHaveLength(150);
    expect(east.length + west.length).toBe(424);

    for (const placements of [east, west]) {
      for (let i = 0; i < placements.length - 1; i += 1) {
        expect(placements[i + 1]!.t).toBeGreaterThan(placements[i]!.t);
      }
      const intermediates = placements.filter((placement) => placement.station === "intermediate");
      for (const placement of intermediates) {
        expect(placement.bayIndex).toBeGreaterThanOrEqual(0);
        expect(placement.intermediateIndex).toBeGreaterThanOrEqual(0);
        expect(placement.intermediateIndex).toBeLessThan(LAWN_COLONNADE_JOIST_MODEL.intermediateJoistsPerContiguousBay);
      }
      const contiguousBayCount = intermediates.length / LAWN_COLONNADE_JOIST_MODEL.intermediateJoistsPerContiguousBay;
      expect(Number.isInteger(contiguousBayCount)).toBe(true);
    }
  });

  it("builds volumetric paired side faces and undersides while eliminating paper ties", () => {
    const { axis, section } = placementsBySide();
    const terrain = createTerrainSampler(world.terrain);
    const { triangles, lawnTriangles } = scanTrimTriangles(axis, section, terrain);
    const model = LAWN_COLONNADE_JOIST_MODEL;

    const sideFaces = triangles.filter((triangle) =>
      Math.abs(triangle.axialNormal) > 0.985
      && Math.abs(triangle.normalY) < 0.08
      && triangle.tSpread < 0.02
      && triangle.lSpread > model.widthMeters - 0.12
      && triangle.lSpread < model.widthMeters + 0.13
      && triangle.ySpread > 0.15
      && triangle.ySpread < 0.3,
    );
    const undersides = triangles.filter((triangle) =>
      triangle.normalY < -0.985
      && triangle.tSpread > model.axialThicknessMeters - 0.03
      && triangle.tSpread < model.axialThicknessMeters + 0.03
      && triangle.lSpread > model.widthMeters - 0.12
      && triangle.lSpread < model.widthMeters + 0.13,
    );
    const legacyPaperTies = triangles.filter((triangle) =>
      Math.abs(triangle.axialNormal) > 0.985
      && Math.abs(triangle.normalY) < 0.08
      && triangle.tSpread < 0.02
      && triangle.lSpread > 1.7
      && triangle.lSpread < 2.3
      && triangle.ySpread > 0.2
      && triangle.ySpread < 0.45,
    );

    expect(sideFaces).toHaveLength(424 * 4);
    expect(undersides).toHaveLength(424 * 2);
    expect(legacyPaperTies).toHaveLength(0);

    const { out } = placementsBySide();
    for (const placements of out.values()) {
      for (const placement of placements) {
        const bearingUndersides = undersides.filter((triangle) =>
          Math.abs(triangle.tMean - placement.t) < 0.02
          && Math.abs(triangle.lMean - placement.centerlineL) < model.widthMeters / 4,
        );
        expect(bearingUndersides).toHaveLength(2);
        for (const triangle of bearingUndersides) {
          const normalizedLaterals = triangle.vertices.map((vertex) => (vertex.l - placement.centerlineL) * placement.side);
          expect(Math.min(...normalizedLaterals)).toBeCloseTo(-model.outerBearingOffsetMeters, 2);
          expect(Math.max(...normalizedLaterals)).toBeCloseTo(model.rearBearingOffsetMeters, 2);
        }
        for (const sign of [-1, 1]) {
          const expectedT = placement.t + sign * model.axialThicknessMeters / 2;
          const matching = sideFaces.filter((triangle) =>
            Math.abs(triangle.tMean - expectedT) < 0.012
            && Math.abs(triangle.lMean - placement.centerlineL) < model.widthMeters / 4
            && Math.sign(triangle.axialNormal) === sign,
          );
          expect(matching).toHaveLength(2);
        }
      }
    }
    expect(lawnTriangles).toBe(22242);
  });

  it("builds a continuous column-line support beam for intermediate joists", () => {
    const { axis, section } = placementsBySide();
    const terrain = createTerrainSampler(world.terrain);
    const { triangles } = scanTrimTriangles(axis, section, terrain);
    const model = LAWN_COLONNADE_JOIST_MODEL;
    const beamUndersides = triangles.filter((triangle) =>
      triangle.normalY < -0.985
      && triangle.tSpread > 0.25
      && triangle.columnRelativeLSpread > model.longitudinalBeamWidthMeters - 0.06
      && triangle.columnRelativeLSpread < model.longitudinalBeamWidthMeters + 0.06
      && triangle.localYMin > model.longitudinalBeamBottomYMeters - 0.025
      && triangle.localYMax < model.longitudinalBeamBottomYMeters + 0.025,
    );
    const beamSides = triangles.filter((triangle) =>
      Math.abs(triangle.lateralNormal) > 0.9
      && Math.abs(triangle.normalY) < 0.08
      && triangle.tSpread > 0.25
      && triangle.columnRelativeLSpread < 0.025
      && Math.abs(Math.abs(triangle.columnRelativeLMean) - model.longitudinalBeamWidthMeters / 2) < 0.035
      && triangle.localYMin > model.longitudinalBeamBottomYMeters - 0.025
      && triangle.localYMax < model.longitudinalBeamTopYMeters + 0.025,
    );
    expect(beamUndersides).toHaveLength(52);
    expect(beamSides).toHaveLength(104);
  });

  it("extends the rear-wall plate continuously to the ceiling underside inside each uninterrupted connector run", () => {
    const { axis, section } = placementsBySide();
    const terrain = createTerrainSampler(world.terrain);
    const { triangles } = scanTrimTriangles(axis, section, terrain);
    const plateTriangles = triangles.filter((triangle) => {
      const side: 1 | -1 = triangle.lMean >= 0 ? 1 : -1;
      const path = sampleLongitudinalCenterline(section.colonnadePaths[side]!, axis, 12, 198, 12);
      const rearWallL = coveredWalkCenterlineLateralAt(path, axis, triangle.tMean) + side * 1.2;
      const plateL = rearWallL - side * 0.025;
      return triangle.lateralNormal * side < -0.9
        && Math.abs(triangle.lMean - plateL) < 0.15
        && triangle.tSpread > 3
        && triangle.lSpread < 0.2
        && triangle.localYMin > 2.69
        && triangle.localYMin < 2.75
        && triangle.localYMax > 2.97
        && triangle.localYMax < 3.03;
    });
    expect(plateTriangles).toHaveLength(42);
  });

  it("preserves the HABS connector door census exactly", () => {
    const scan = scanLawnColonnadeOpeningRhythm(world, createTerrainSampler(world.terrain));
    expect(scan.doorCount).toBe(52);
    expect(scan.shutteredWindowCount).toBe(0);
    expect(scan.correctedTargetDoorTriangles).toBe(1560);
  });
});
