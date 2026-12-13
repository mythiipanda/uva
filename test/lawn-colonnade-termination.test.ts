import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { BRICK, COLUMN_WHITE, ROOF_SLATE, TRIM_WHITE } from "../src/game/materials/palette";
import { createWorldMaterials } from "../src/game/render/materials";
import { colorRGB } from "../src/game/render/merge";
import { buildLandmarks } from "../src/game/world/landmarks";
import { colonnadeJoistPlacements, colonnadeUpperConstructionIntervals, scanLawnColonnadeOpeningRhythm } from "../src/game/world/landmarks/lawn";
import { axisCoords, axisPoint, lawnAxis, type LawnAxis } from "../src/game/world/lawn";
import { buildLawnSection, colonnadeColumnPositions, LAWN_COLONNADE_COLUMN_SPACING_METERS, sampleLongitudinalCenterline, type LawnSection } from "../src/game/world/lawn-section";
import { ChunkBuilder } from "../src/game/world/chunks";
import { buildTerrain } from "../src/game/world/terrain";
import { createTerrainSampler, type TerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const CEILING_PLASTER = 0xe4ddcf;

type Vec2 = readonly [number, number];

interface ScanTriangle {
  family: string;
  side: 1 | -1;
  tMin: number;
  tMax: number;
  tMean: number;
  relMin: number;
  relMax: number;
  localYMin: number;
  localYMax: number;
  ySpread: number;
  normalY: number;
  normalT: number;
}

function centerlineLateralAt(path: readonly Vec2[], axis: LawnAxis, t: number): number {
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

function colorMatches(colors: { getX(index: number): number; getY(index: number): number; getZ(index: number): number }, ids: readonly number[], hex: number): boolean {
  const [r, g, b] = colorRGB(hex);
  return ids.every((id) => Math.abs(colors.getX(id) - r) < 1e-4 && Math.abs(colors.getY(id) - g) < 1e-4 && Math.abs(colors.getZ(id) - b) < 1e-4);
}

function scanAuthoredTerminationTriangles(axis: LawnAxis, section: LawnSection, terrain: TerrainSampler): { triangles: ScanTriangle[]; lawnTriangles: number; herringboneTriangles: number } {
  const materials = createWorldMaterials();
  const landmarks = buildLandmarks(world, materials, terrain);
  const lawn = landmarks.group.getObjectByName("landmark-the-lawn");
  const herringbone = landmarks.group.getObjectByName("lawn-colonnade-herringbone-floors");
  if (!lawn || !herringbone) throw new Error("Lawn landmark meshes required");
  const paths = new Map<1 | -1, readonly Vec2[]>();
  for (const side of [-1, 1] as const) paths.set(side, sampleLongitudinalCenterline(section.colonnadePaths[side]!, axis, 12, 198, 12));
  const triangles: ScanTriangle[] = [];
  let lawnTriangles = 0;
  let herringboneTriangles = 0;
  const scanMesh = (mesh: THREE.Mesh, target: "lawn" | "herringbone"): void => {
    const positions = mesh.geometry.getAttribute("position");
    const colors = mesh.geometry.getAttribute("color");
    const normals = mesh.geometry.getAttribute("normal");
    if (!positions || !colors || !normals) return;
    const index = mesh.geometry.index;
    const cornerCount = index ? index.count : positions.count;
    if (target === "lawn") lawnTriangles += cornerCount / 3;
    else herringboneTriangles += cornerCount / 3;
    if (target !== "lawn") return;
    for (let corner = 0; corner + 2 < cornerCount; corner += 3) {
      const ids = [0, 1, 2].map((offset) => index ? index.getX(corner + offset) : corner + offset);
      const raw = ids.map((id) => ({ x: positions.getX(id), y: positions.getY(id), z: positions.getZ(id), nx: normals.getX(id), ny: normals.getY(id), nz: normals.getZ(id) }));
      const coords = raw.map((vertex) => axisCoords(axis, vertex.x, vertex.z));
      const side: 1 | -1 = coords.reduce((sum, coord) => sum + coord.l, 0) / 3 >= 0 ? 1 : -1;
      const path = paths.get(side)!;
      const rows = raw.map((vertex, vertexIndex) => {
        const coord = coords[vertexIndex]!;
        const centerL = centerlineLateralAt(path, axis, coord.t);
        const [centerX, centerZ] = axisPoint(axis, coord.t, centerL);
        return {
          t: coord.t,
          relL: (coord.l - centerL) * side,
          localY: vertex.y - terrain.sampleHeight(centerX, centerZ),
          ny: vertex.ny,
          nt: vertex.nx * axis.dx + vertex.nz * axis.dz,
        };
      });
      const relMin = Math.min(...rows.map((row) => row.relL));
      const relMax = Math.max(...rows.map((row) => row.relL));
      const localYMin = Math.min(...rows.map((row) => row.localY));
      const localYMax = Math.max(...rows.map((row) => row.localY));
      // Only the covered-walk cross-section belongs to this lane. This filter
      // deliberately includes already-clipped joists/beams as a regression
      // control, but excludes columns, capitals, doors, paving, and terraces.
      // The brick rear wall is the one family that legitimately extends below
      // the upper-construction y gate, so classify it before applying that gate.
      const isRearWall = colorMatches(colors, ids, BRICK) && localYMin < 0.2 && localYMax > 2.6;
      if (relMin < -1.9 || relMax > 1.8 || (!isRearWall && (localYMax < 2.95 || localYMin > 4.4))) continue;
      const isTrim = colorMatches(colors, ids, TRIM_WHITE);
      const isColumnWhite = colorMatches(colors, ids, COLUMN_WHITE);
      const families: string[] = [];
      if (colorMatches(colors, ids, CEILING_PLASTER)) families.push("ceiling");
      if (colorMatches(colors, ids, ROOF_SLATE)) families.push("roof");
      if (isRearWall) families.push("rear-wall");
      if ((isTrim || isColumnWhite) && localYMax > 3.75) families.push("lattice");
      if ((isTrim || isColumnWhite) && localYMax <= 3.75) families.push("fascia-plate-cap");
      if (families.length === 0) continue;
      const tValues = rows.map((row) => row.t);
      triangles.push({
        family: families.join("+"),
        side,
        tMin: Math.min(...tValues),
        tMax: Math.max(...tValues),
        tMean: tValues.reduce((sum, value) => sum + value, 0) / 3,
        relMin,
        relMax,
        localYMin,
        localYMax,
        ySpread: localYMax - localYMin,
        normalY: rows.reduce((sum, row) => sum + row.ny, 0) / 3,
        normalT: rows.reduce((sum, row) => sum + row.nt, 0) / 3,
      });
    }
  };
  lawn.traverse((child) => { if ((child as THREE.Mesh).isMesh) scanMesh(child as THREE.Mesh, "lawn"); });
  herringbone.traverse((child) => { if ((child as THREE.Mesh).isMesh) scanMesh(child as THREE.Mesh, "herringbone"); });
  materials.dispose();
  return { triangles, lawnTriangles: Math.round(lawnTriangles), herringboneTriangles: Math.round(herringboneTriangles) };
}

function triangleCount(object: THREE.Object3D): number {
  let triangles = 0;
  object.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const geometry = (child as THREE.Mesh).geometry;
      triangles += (geometry.index?.count ?? geometry.getAttribute("position").count) / 3;
    }
  });
  return Math.round(triangles);
}

function fixture() {
  const axis = lawnAxis(world);
  const terrain = createTerrainSampler(world.terrain);
  const section = buildLawnSection(world, terrain);
  if (!axis || !section) throw new Error("Lawn axis/section required");
  return { axis, terrain, section, scan: scanAuthoredTerminationTriangles(axis, section, terrain) };
}

let cached: ReturnType<typeof fixture> | undefined;
function terminationFixture(): ReturnType<typeof fixture> {
  if (!cached) cached = fixture();
  return cached;
}

function overlapLength(a0: number, a1: number, b0: number, b1: number): number {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

/** Union rather than sum chainage coverage so a lone clipping/miter triangle
 * cannot satisfy continuity while paired ribbon triangles do not double-count. */
function coveredChainageLength(triangles: readonly ScanTriangle[], side: 1 | -1, family: string, minT: number, maxT: number): number {
  const intervals = triangles
    .filter((triangle) => triangle.side === side && triangle.family.includes(family))
    .map((triangle) => [Math.max(minT, triangle.tMin), Math.min(maxT, triangle.tMax)] as const)
    .filter(([a, b]) => b > a)
    .sort((a, b) => a[0] - b[0]);
  let covered = 0;
  let cursor: number | null = null;
  let end: number | null = null;
  for (const [a, b] of intervals) {
    if (cursor === null || end === null || a > end + 0.025) {
      if (cursor !== null && end !== null) covered += end - cursor;
      cursor = a;
      end = b;
    } else {
      end = Math.max(end, b);
    }
  }
  if (cursor !== null && end !== null) covered += end - cursor;
  return covered;
}

describe("Lawn colonnade measured pavilion-front termination", () => {
  it("uses exactly the complement of the frozen same-side pavilion interruption chainages", () => {
    const { section } = terminationFixture();
    for (const side of [-1, 1] as const) {
      const intervals = colonnadeUpperConstructionIntervals(section, side);
      const interruptions = section.colonnadePavilionInterruptions
        .filter((entry) => entry.side === side)
        .sort((a, b) => a.minT - b.minT);
      expect(intervals.length).toBe(interruptions.length + 1);
      expect(intervals[0]![0]).toBeCloseTo(12, 5);
      expect(intervals[intervals.length - 1]![1]).toBeCloseTo(198, 5);
      for (let i = 0; i < interruptions.length; i += 1) {
        expect(intervals[i]![1]).toBeCloseTo(interruptions[i]!.minT, 5);
        expect(intervals[i + 1]![0]).toBeCloseTo(interruptions[i]!.maxT, 5);
      }
    }
  });

  it("emits no authored ceiling, fascia, roof, lattice, rear-wall, plate, joist, or beam triangle through an interruption interior", () => {
    const { section, scan } = terminationFixture();
    const tolerance = 0.03;
    const violations: string[] = [];
    for (const triangle of scan.triangles) {
      for (const interruption of section.colonnadePavilionInterruptions.filter((entry) => entry.side === triangle.side)) {
        const overlap = overlapLength(triangle.tMin, triangle.tMax, interruption.minT + tolerance, interruption.maxT - tolerance);
        if (overlap > 0.005) violations.push(`${triangle.family} ${triangle.side} t${triangle.tMin.toFixed(2)}..${triangle.tMax.toFixed(2)} inside ${interruption.pavilionId}`);
      }
    }
    expect(scan.triangles.length).toBeGreaterThan(1000);
    expect(violations).toEqual([]);
  });

  it("faces each minimal termination cap back into its terminated connector run", () => {
    const { section, scan } = terminationFixture();
    const caps = scan.triangles.filter((triangle) => (
      triangle.family.includes("fascia-plate-cap")
      && Math.abs(triangle.normalY) < 0.1
      && triangle.tMax - triangle.tMin < 0.02
      && triangle.relMax - triangle.relMin > 3.2
      && triangle.localYMin > 2.95
      && triangle.localYMax < 3.75
    ));
    expect(caps).toHaveLength(40);
    for (const cap of caps) {
      const matches = section.colonnadePavilionInterruptions.filter((entry) => entry.side === cap.side)
        .flatMap((entry) => {
          const rows = [];
          if (Math.abs(cap.tMean - entry.minT) < 0.03) rows.push({ boundary: "minT", inwardNormalT: -1 });
          if (Math.abs(cap.tMean - entry.maxT) < 0.03) rows.push({ boundary: "maxT", inwardNormalT: 1 });
          return rows;
        });
      expect(matches, `unattributed cap ${cap.side} t${cap.tMean.toFixed(3)}`).toHaveLength(1);
      const match = matches[0]!;
      expect(cap.normalT * match.inwardNormalT, `${match.boundary} cap ${cap.side} t${cap.tMean.toFixed(3)} normalT ${cap.normalT.toFixed(3)}`).toBeGreaterThan(0.9);
    }
  });

  it("keeps continuous upper construction coverage in every exact connector interval and preserves roof/ceiling widths and heights", () => {
    const { section, scan } = terminationFixture();
    for (const side of [-1, 1] as const) {
      for (const [minT, maxT] of colonnadeUpperConstructionIntervals(section, side)) {
        const inner0 = minT + (maxT - minT) * 0.2;
        const inner1 = maxT - (maxT - minT) * 0.2;
        for (const family of ["ceiling", "roof", "lattice", "rear-wall"]) {
          const coverage = coveredChainageLength(scan.triangles, side, family, inner0, inner1);
          expect(coverage, `${family} missing/fragmented ${side} ${minT.toFixed(2)}..${maxT.toFixed(2)} coverage ${coverage.toFixed(2)} of ${(inner1 - inner0).toFixed(2)}`).toBeGreaterThan((inner1 - inner0) * 0.65);
        }
      }
    }
    const eastRoof = scan.triangles.filter((triangle) => triangle.side === 1 && triangle.family === "roof" && triangle.tMin > 104 && triangle.tMax < 130);
    const eastCeiling = scan.triangles.filter((triangle) => triangle.side === 1 && triangle.family === "ceiling" && triangle.tMin > 104 && triangle.tMax < 130);
    expect(eastRoof.length).toBeGreaterThan(0);
    expect(eastCeiling.length).toBeGreaterThan(0);
    for (const triangle of eastRoof) expect(triangle.localYMax).toBeCloseTo(3.67, 2);
    for (const triangle of eastCeiling) expect(triangle.localYMax).toBeCloseTo(3.0, 2);
    expect(Math.min(...eastRoof.map((triangle) => triangle.relMin))).toBeLessThanOrEqual(-1.55);
    expect(Math.max(...eastRoof.map((triangle) => triangle.relMax))).toBeGreaterThanOrEqual(1.55);
    expect(Math.min(...eastCeiling.map((triangle) => triangle.relMin))).toBeLessThanOrEqual(-1.47);
    expect(Math.max(...eastCeiling.map((triangle) => triangle.relMax))).toBeGreaterThanOrEqual(1.47);
  });

  it("keeps the exact column, door, joist, and cost census while remaining below the post-PR151 ceiling", () => {
    const { axis, section, scan } = terminationFixture();
    const eastColumns = colonnadeColumnPositions(section, 1, 12, 198, LAWN_COLONNADE_COLUMN_SPACING_METERS);
    const westColumns = colonnadeColumnPositions(section, -1, 12, 198, LAWN_COLONNADE_COLUMN_SPACING_METERS);
    expect(eastColumns).toHaveLength(59);
    expect(westColumns).toHaveLength(56);
    expect(eastColumns.length + westColumns.length).toBe(115);
    const openings = scanLawnColonnadeOpeningRhythm(world, createTerrainSampler(world.terrain));
    expect(openings.doorCount).toBe(52);
    expect(openings.columnCount).toBe(115);
    expect(openings.correctedTargetDoorTriangles).toBe(1560);
    const joists = [-1, 1].flatMap((side) => colonnadeJoistPlacements(axis, {
      side: side as 1 | -1,
      columns: colonnadeColumnPositions(section, side as 1 | -1, 12, 198, LAWN_COLONNADE_COLUMN_SPACING_METERS),
    }));
    expect(joists).toHaveLength(424);
    expect(scan.lawnTriangles).toBe(22242);
    expect(scan.herringboneTriangles).toBe(1375);
    expect(scan.lawnTriangles + scan.herringboneTriangles).toBe(23617);
    expect(scan.lawnTriangles + scan.herringboneTriangles).toBeLessThanOrEqual(24115);
  });

  it("clips the legacy terrain beam and flat roof through the same interruption interiors with net-subtractive chunk cost", () => {
    const { axis, section, terrain } = terminationFixture();
    const materials = createWorldMaterials();
    const chunks = new ChunkBuilder(128);
    buildTerrain(world, chunks, materials, undefined, { hardscape: true, groundDetail: false, heightfield: false });
    const violations: string[] = [];
    let legacyCandidates = 0;
    const paths = new Map<1 | -1, readonly Vec2[]>();
    for (const side of [-1, 1] as const) paths.set(side, sampleLongitudinalCenterline(section.colonnadePaths[side]!, axis, 12, 198, 6));
    for (const snapshot of chunks.snapshotSinks()) {
      const positions = snapshot.sink.positions;
      const colors = snapshot.sink.colors;
      for (let corner = 0; corner + 8 < positions.length; corner += 9) {
        const ids = [corner / 3, corner / 3 + 1, corner / 3 + 2];
        const rows = ids.map((id) => {
          const x = positions[id * 3]!;
          const y = positions[id * 3 + 1]!;
          const z = positions[id * 3 + 2]!;
          const coord = axisCoords(axis, x, z);
          const side: 1 | -1 = coord.l >= 0 ? 1 : -1;
          const centerL = centerlineLateralAt(paths.get(side)!, axis, coord.t);
          return { t: coord.t, relL: (coord.l - centerL) * side, localY: y - terrain.sampleHeight(x, z), side, colorOffset: id * 3 };
        });
        if (!rows.every((row) => row.relL > -1.55 && row.relL < 1.55 && row.localY > 2.8 && row.localY < 3.45)) continue;
        const trim = colorRGB(TRIM_WHITE);
        const slate = colorRGB(ROOF_SLATE);
        const matches = (target: readonly [number, number, number]) => rows.every((row) => Math.abs(colors[row.colorOffset]! - target[0]) < 1e-4 && Math.abs(colors[row.colorOffset + 1]! - target[1]) < 1e-4 && Math.abs(colors[row.colorOffset + 2]! - target[2]) < 1e-4);
        if (!matches(trim) && !matches(slate)) continue;
        legacyCandidates += 1;
        for (const side of [-1, 1] as const) {
          const sideRows = rows.filter((row) => row.side === side);
          if (sideRows.length < 3) continue;
          const tMin = Math.min(...sideRows.map((row) => row.t));
          const tMax = Math.max(...sideRows.map((row) => row.t));
          for (const interruption of section.colonnadePavilionInterruptions.filter((entry) => entry.side === side)) {
            const overlap = overlapLength(tMin, tMax, interruption.minT + 0.03, interruption.maxT - 0.03);
            if (overlap > 0.005) violations.push(`legacy ${side} t${tMin.toFixed(2)}..${tMax.toFixed(2)} inside ${interruption.pavilionId}`);
          }
        }
      }
    }
    const chunkTriangles = chunks.snapshotSinks().reduce((sum, snapshot) => sum + snapshot.sink.triangleCount, 0);
    materials.dispose();
    expect(legacyCandidates).toBeGreaterThan(100);
    expect(violations).toEqual([]);
    expect(chunkTriangles).toBe(488044);
    expect(chunkTriangles).toBeLessThanOrEqual(488172);
  });
});
