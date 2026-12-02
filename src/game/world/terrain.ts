import * as THREE from "three";
import earcut from "earcut";
import type { Vec2, WorldSnapshot, WorldArea, WorldLine } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  CONCRETE,
  CONSTRUCTION,
  GRASS,
  GRASS_DARK,
  PARKING,
  PATH,
  PATH_EDGE,
  PLAZA,
  ROAD,
  ROOF_SLATE,
  SPORTS,
  STONE,
  TRIM_WHITE,
  WATER,
  WATER_SHORE,
  WOOD_AREA,
} from "../materials/palette";
import type { WorldMaterials } from "../render/materials";
import { colorRGB, pushQuadHex, type GeometrySink, type SinkResolver } from "../render/merge";
import type { ChunkBuilder } from "./chunks";
import { ensureCCW, hashString, pointInPolygon, simplifyPolyline, simplifyRing, valueNoise2 } from "./geo";
import { axisCoords, axisPoint, lawnAxis, pavilionSpecs, type LawnAxis } from "./lawn";
import { pushDashedRibbonTo, pushFlatRibbonTo, pushWallStripTo } from "./ribbons";
import { createTerrainSampler, type TerrainSampler } from "./terrain-sampler";

const AREA_COLORS: Record<WorldArea["kind"], number> = {
  grass: GRASS,
  plaza: PLAZA,
  water: WATER,
  wood: WOOD_AREA,
  parking: PARKING,
  sports: SPORTS,
  construction: CONSTRUCTION,
};

const AREA_HEIGHTS: Record<WorldArea["kind"], number> = {
  grass: 0.0,
  plaza: 0.042,
  water: 0.018,
  wood: 0.026,
  parking: 0.052,
  sports: 0.034,
  construction: 0.048,
};

const SURFACE_Y = {
  roadBed: 0.048,
  pathBed: 0.063,
  path: 0.078,
  road: 0.093,
  roadPaint: 0.108,
  shore: 0.038,
} as const;

const ROAD_MARKING = 0xc7b66a;

const LINE_COLORS: Record<WorldLine["kind"], number> = {
  road: ROAD,
  path: PATH,
  wall: BRICK_DARK,
  barrier: STONE,
  water: WATER,
};

export interface TerrainResult {
  group: THREE.Group;
}

type CapTint = readonly [red: number, green: number, blue: number];
type CapVertex = readonly [x: number, z: number];

const UNIT_TINT: CapTint = [1, 1, 1];

function pushCapTriangle(
  sink: GeometrySink,
  a: CapVertex,
  b: CapVertex,
  c: CapVertex,
  y: number,
  r: number,
  g: number,
  bl: number,
  tint: ((x: number, z: number) => CapTint) | undefined,
): void {
  const abx = b[0] - a[0];
  const abz = b[1] - a[1];
  const acx = c[0] - a[0];
  const acz = c[1] - a[1];
  const crossY = abz * acx - abx * acz;
  if (Math.abs(crossY) < 1e-8) return;
  const p1 = crossY >= 0 ? b : c;
  const p2 = crossY >= 0 ? c : b;
  const ta = tint ? tint(a[0], a[1]) : UNIT_TINT;
  const t1 = tint ? tint(p1[0], p1[1]) : UNIT_TINT;
  const t2 = tint ? tint(p2[0], p2[1]) : UNIT_TINT;
  sink.positions.push(a[0], y, a[1], p1[0], y, p1[1], p2[0], y, p2[1]);
  sink.normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
  sink.colors.push(
    r * ta[0], g * ta[1], bl * ta[2],
    r * t1[0], g * t1[1], bl * t1[2],
    r * t2[0], g * t2[1], bl * t2[2],
  );
  sink.triangleCount += 1;
}

function subdivideCapTriangle(
  sink: GeometrySink,
  a: CapVertex,
  b: CapVertex,
  c: CapVertex,
  y: number,
  r: number,
  g: number,
  bl: number,
  tint: ((x: number, z: number) => CapTint) | undefined,
  maxEdge: number,
  depth: number,
): void {
  const ab = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const bc = Math.hypot(c[0] - b[0], c[1] - b[1]);
  const ca = Math.hypot(a[0] - c[0], a[1] - c[1]);
  const longest = Math.max(ab, bc, ca);
  if (longest <= maxEdge || depth >= 7) {
    pushCapTriangle(sink, a, b, c, y, r, g, bl, tint);
    return;
  }
  if (ab >= bc && ab >= ca) {
    const mid: CapVertex = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    subdivideCapTriangle(sink, a, mid, c, y, r, g, bl, tint, maxEdge, depth + 1);
    subdivideCapTriangle(sink, mid, b, c, y, r, g, bl, tint, maxEdge, depth + 1);
  } else if (bc >= ca) {
    const mid: CapVertex = [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2];
    subdivideCapTriangle(sink, a, b, mid, y, r, g, bl, tint, maxEdge, depth + 1);
    subdivideCapTriangle(sink, a, mid, c, y, r, g, bl, tint, maxEdge, depth + 1);
  } else {
    const mid: CapVertex = [(c[0] + a[0]) / 2, (c[1] + a[1]) / 2];
    subdivideCapTriangle(sink, a, b, mid, y, r, g, bl, tint, maxEdge, depth + 1);
    subdivideCapTriangle(sink, mid, b, c, y, r, g, bl, tint, maxEdge, depth + 1);
  }
}

function capDetailSize(kind: WorldArea["kind"]): number {
  if (kind === "grass" || kind === "sports") return 13;
  if (kind === "plaza" || kind === "parking") return 12;
  if (kind === "water") return 18;
  return 14;
}

function pushShadedPolygonCapTo(
  outline: readonly Vec2[],
  holes: readonly Vec2[][] | undefined,
  y: number,
  hex: number,
  sinkFor: SinkResolver,
  tint?: (cx: number, cz: number) => CapTint,
  maxEdge = 24,
): void {
  const outer = ensureCCW(outline);
  const flat: number[] = [];
  const holeIndices: number[] = [];
  for (const p of outer) flat.push(p[0], p[1]);
  if (holes) {
    for (const hole of holes) {
      holeIndices.push(flat.length / 2);
      const inner = ensureCCW(hole).reverse();
      for (const p of inner) flat.push(p[0], p[1]);
    }
  }
  const indices = earcut(flat, holeIndices.length > 0 ? holeIndices : undefined, 2);
  const [r, g, bl] = colorRGB(hex);
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const ia = indices[i]! * 2;
    const ib = indices[i + 1]! * 2;
    const ic = indices[i + 2]! * 2;
    const a: CapVertex = [flat[ia]!, flat[ia + 1]!];
    const b: CapVertex = [flat[ib]!, flat[ib + 1]!];
    const c: CapVertex = [flat[ic]!, flat[ic + 1]!];
    const cx = (a[0] + b[0] + c[0]) / 3;
    const cz = (a[1] + b[1] + c[1]) / 3;
    subdivideCapTriangle(sinkFor(cx, cz), a, b, c, y, r, g, bl, tint, maxEdge, 0);
  }
}

function densifyPolyline(points: readonly (readonly [number, number])[], maxStep = 8): [number, number][] {
  if (points.length < 2) return points.map((p) => [p[0], p[1]]);
  const dense: [number, number][] = [[points[0]![0], points[0]![1]]];
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const divisions = Math.max(1, Math.ceil(length / maxStep));
    for (let division = 1; division <= divisions; division += 1) {
      const t = division / divisions;
      dense.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return dense;
}

export function buildTerrain(world: WorldSnapshot, chunks: ChunkBuilder, materials: WorldMaterials, sampler?: TerrainSampler): TerrainResult {
  const group = new THREE.Group();
  group.name = "terrain";
  const terrain = sampler ?? createTerrainSampler(world.terrain);

  buildBaseGround(world, group, materials, terrain);
  buildHeightfieldTerrain(world, group, materials, terrain);

  const tracked = new Map<GeometrySink, number>();
  const trackSink = (x: number, z: number, slot: "solid" | "water"): GeometrySink => {
    const sink = chunks.sinkFor(x, z, slot);
    if (!tracked.has(sink)) tracked.set(sink, sink.positions.length);
    return sink;
  };
  const displaceTrackedSinks = (): void => {
    for (const [sink, start] of tracked) {
      for (let i = start; i < sink.positions.length; i += 3) {
        sink.positions[i + 1] = (sink.positions[i + 1] ?? 0) + terrain.sampleHeight(sink.positions[i] ?? 0, sink.positions[i + 2] ?? 0);
      }
      for (let tri = start; tri + 8 < sink.positions.length; tri += 9) {
        const ax = sink.positions[tri]!;
        const ay = sink.positions[tri + 1]!;
        const az = sink.positions[tri + 2]!;
        const bx = sink.positions[tri + 3]!;
        const by = sink.positions[tri + 4]!;
        const bz = sink.positions[tri + 5]!;
        const cx = sink.positions[tri + 6]!;
        const cy = sink.positions[tri + 7]!;
        const cz = sink.positions[tri + 8]!;
        const ux = bx - ax;
        const uy = by - ay;
        const uz = bz - az;
        const vx = cx - ax;
        const vy = cy - ay;
        const vz = cz - az;
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz);
        if (len < 1e-8) continue;
        nx /= len;
        ny /= len;
        nz /= len;
        for (let v = 0; v < 3; v += 1) {
          const n = tri + v * 3;
          sink.normals[n] = nx;
          sink.normals[n + 1] = ny;
          sink.normals[n + 2] = nz;
        }
      }
    }
  };

  const axis = lawnAxis(world);
  const lawnPanels = axis ? findLawnPanelLayout(world, axis) : null;
  const plazaMasks = collectSurfaceMasks(world.areas, "plaza");
  const colonnadeSpots: [number, number][] = [];
  const solidSink = (x: number, z: number) => trackSink(x, z, "solid");
  const waterSink = (x: number, z: number) => trackSink(x, z, "water");

  for (const area of world.areas) {
    if (area.outline.length < 3) continue;
    const color = AREA_COLORS[area.kind] ?? PLAZA;
    const y = AREA_HEIGHTS[area.kind] ?? 0.04;
    const slot = area.kind === "water" ? "water" : "solid";
    const outline = simplifyRing(area.outline, 0.4);
    const holes = area.holes?.map((hole) => simplifyRing(hole, 0.4));
    pushShadedPolygonCapTo(
      outline,
      holes,
      y,
      color,
      (x, z) => trackSink(x, z, slot),
      areaTint(area, lawnPanels?.areaId === area.id ? lawnPanels : null),
      capDetailSize(area.kind),
    );
    if (area.kind === "water") {
      const shoreline = densifyPolyline([...outline, outline[0]!]);
      pushFlatRibbonTo(shoreline, 0.34, SURFACE_Y.shore, WATER_SHORE, solidSink, (hashString(area.id) % 389) + 1);
    } else if (area.kind === "plaza") {
      const perimeter = densifyPolyline([...outline, outline[0]!]);
      pushFlatRibbonTo(perimeter, 0.24, y + 0.018, PATH_EDGE, solidSink, (hashString(area.id) % 457) + 1);
    }
  }

  if (lawnPanels) {
    emitLawnMowStripes(lawnPanels, solidSink);
  }

  let explicitColonnades = false;
  for (const line of world.lines) {
    if (line.points.length < 2) continue;
    if (line.id.startsWith("colonnade")) {
      explicitColonnades = true;
      const colonnadePoints = densifyPolyline(line.points);
      pushFlatRibbonTo(colonnadePoints, line.width, SURFACE_Y.path + 0.004, PATH, solidSink);
      pushFlatRibbonTo(colonnadePoints, line.width + 1.2, 3.05, TRIM_WHITE, solidSink);
      pushWallStripTo(colonnadePoints, line.width + 1.2, 0.3, TRIM_WHITE, 3.05, solidSink);
      collectColonnadeColumns(line, colonnadeSpots);
      continue;
    }
    if (line.kind === "wall" || line.kind === "barrier") {
      const height = line.kind === "wall" ? 1.05 : 0.85;
      pushWallStripTo(densifyPolyline(line.points), line.width, height, LINE_COLORS[line.kind], 0, solidSink);
      continue;
    }
    const epsilon = Math.min(0.75, Math.max(0.3, line.width * 0.12));
    const points = densifyPolyline(simplifyPolyline(line.points, epsilon));
    const tintSeed = (hashString(line.id) % 977) + 1;
    if (line.kind === "water") {
      pushFlatRibbonTo(points, line.width + 1.35, 0.012, GRASS_DARK, solidSink, (hashString(line.id) % 733) + 1);
      pushFlatRibbonTo(points, line.width, 0.03, LINE_COLORS.water, waterSink, tintSeed);
      continue;
    }
    if (line.kind === "road") {
      const named = line.nameIndex !== undefined;
      const curb = named && line.width >= 8;
      if (curb) {
        pushFlatRibbonTo(points, line.width + 0.46, SURFACE_Y.roadBed, CONCRETE, solidSink, tintSeed + 11);
      }
      pushFlatRibbonTo(points, line.width, SURFACE_Y.road, ROAD, solidSink, tintSeed);
      if (named && line.width >= 8) {
        pushDashedRibbonTo(points, 0.14, SURFACE_Y.roadPaint, ROAD_MARKING, solidSink, 3, 9, 0, 2.2);
      }
      continue;
    }
    const runs = clipPolylineOutsideMasks(points, plazaMasks);
    const centralLawn = axis && isCentralLawnPath(line, axis);
    const surfaceColor = line.width >= 4.5 ? PLAZA : PATH;
    const edgeColor = centralLawn ? BRICK_DARK : PATH_EDGE;
    for (const run of runs) {
      if (line.width >= 1.8) {
        pushFlatRibbonTo(run, line.width + (centralLawn ? 0.3 : 0.22), SURFACE_Y.pathBed, edgeColor, solidSink, tintSeed + 17);
      }
      pushFlatRibbonTo(run, line.width, SURFACE_Y.path, surfaceColor, solidSink, tintSeed);
    }
  }

  if (!explicitColonnades && axis) {
    emitLawnColonnades(world, axis, solidSink, colonnadeSpots);
  }

  if (colonnadeSpots.length > 0) {
    group.add(buildColonnadeColumns(colonnadeSpots, materials, terrain));
  }

  displaceTrackedSinks();
  return { group };
}

interface SurfaceMask {
  outline: readonly Vec2[];
  holes: readonly Vec2[][];
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

function collectSurfaceMasks(areas: readonly WorldArea[], kind: WorldArea["kind"]): SurfaceMask[] {
  const masks: SurfaceMask[] = [];
  for (const area of areas) {
    if (area.kind !== kind || area.outline.length < 3) continue;
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (const p of area.outline) {
      minX = Math.min(minX, p[0]);
      minZ = Math.min(minZ, p[1]);
      maxX = Math.max(maxX, p[0]);
      maxZ = Math.max(maxZ, p[1]);
    }
    masks.push({ outline: area.outline, holes: area.holes ?? [], minX, minZ, maxX, maxZ });
  }
  return masks;
}

function maskContainsPoint(mask: SurfaceMask, x: number, z: number): boolean {
  if (x < mask.minX || x > mask.maxX || z < mask.minZ || z > mask.maxZ) return false;
  if (!pointInPolygon(x, z, mask.outline)) return false;
  for (const hole of mask.holes) {
    if (pointInPolygon(x, z, hole)) return false;
  }
  return true;
}

function masksContainPoint(masks: readonly SurfaceMask[], x: number, z: number): boolean {
  for (const mask of masks) {
    if (maskContainsPoint(mask, x, z)) return true;
  }
  return false;
}

function appendRingCrossings(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  ring: readonly Vec2[],
  out: number[],
): void {
  const sx = bx - ax;
  const sz = bz - az;
  for (let i = 0; i < ring.length; i += 1) {
    const c = ring[i]!;
    const d = ring[(i + 1) % ring.length]!;
    const ex = d[0] - c[0];
    const ez = d[1] - c[1];
    const denominator = sx * ez - sz * ex;
    if (Math.abs(denominator) < 1e-9) continue;
    const qx = c[0] - ax;
    const qz = c[1] - az;
    const t = (qx * ez - qz * ex) / denominator;
    const u = (qx * sz - qz * sx) / denominator;
    if (t > 1e-6 && t < 1 - 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) out.push(t);
  }
}

function clipPolylineOutsideMasks(points: readonly Vec2[], masks: readonly SurfaceMask[]): Vec2[][] {
  if (points.length < 2) return [];
  if (masks.length === 0) return [[...points]];
  const runs: Vec2[][] = [];
  let current: Vec2[] = [];
  const flush = () => {
    if (current.length >= 2) runs.push(current);
    current = [];
  };

  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length < 1e-7) continue;
    const minX = Math.min(a[0], b[0]);
    const maxX = Math.max(a[0], b[0]);
    const minZ = Math.min(a[1], b[1]);
    const maxZ = Math.max(a[1], b[1]);
    const crossings = [0, 1];
    for (const mask of masks) {
      if (maxX < mask.minX || minX > mask.maxX || maxZ < mask.minZ || minZ > mask.maxZ) continue;
      appendRingCrossings(a[0], a[1], b[0], b[1], mask.outline, crossings);
      for (const hole of mask.holes) appendRingCrossings(a[0], a[1], b[0], b[1], hole, crossings);
    }
    crossings.sort((m, n) => m - n);
    const unique: number[] = [];
    for (const t of crossings) {
      if (unique.length === 0 || t - unique[unique.length - 1]! > 1e-5) unique.push(t);
    }
    for (let j = 0; j < unique.length - 1; j += 1) {
      const t0 = unique[j]!;
      const t1 = unique[j + 1]!;
      if ((t1 - t0) * length < 0.04) continue;
      const tm = (t0 + t1) / 2;
      const mx = a[0] + (b[0] - a[0]) * tm;
      const mz = a[1] + (b[1] - a[1]) * tm;
      if (masksContainPoint(masks, mx, mz)) {
        flush();
        continue;
      }
      const p0: Vec2 = [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0];
      const p1: Vec2 = [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1];
      if (current.length === 0) current.push(p0);
      else {
        const last = current[current.length - 1]!;
        if (Math.hypot(p0[0] - last[0], p0[1] - last[1]) > 0.01) current.push(p0);
      }
      current.push(p1);
    }
  }
  flush();
  return runs;
}

interface AxisRingPoint {
  t: number;
  l: number;
}

interface LawnPanelLayout {
  axis: LawnAxis;
  areaId: string;
  ring: AxisRingPoint[];
  breaks: number[];
  minT: number;
  maxT: number;
  minL: number;
  maxL: number;
}

function findLawnPanelLayout(world: WorldSnapshot, axis: LawnAxis): LawnPanelLayout | null {
  const areaId = findLawnArea(world, axis);
  if (!areaId) return null;
  const area = world.areas.find((candidate) => candidate.id === areaId);
  if (!area) return null;
  const ring: AxisRingPoint[] = [];
  let minT = Infinity;
  let maxT = -Infinity;
  let minL = Infinity;
  let maxL = -Infinity;
  for (const p of area.outline) {
    const c = axisCoords(axis, p[0], p[1]);
    ring.push(c);
    minT = Math.min(minT, c.t);
    maxT = Math.max(maxT, c.t);
    minL = Math.min(minL, c.l);
    maxL = Math.max(maxL, c.l);
  }

  const candidates: number[] = [];
  for (const line of world.lines) {
    if (line.kind !== "path" || line.width < 1.5 || line.width > 3.2) continue;
    let lineMinT = Infinity;
    let lineMaxT = -Infinity;
    let lineMinL = Infinity;
    let lineMaxL = -Infinity;
    for (const p of line.points) {
      const c = axisCoords(axis, p[0], p[1]);
      lineMinT = Math.min(lineMinT, c.t);
      lineMaxT = Math.max(lineMaxT, c.t);
      lineMinL = Math.min(lineMinL, c.l);
      lineMaxL = Math.max(lineMaxL, c.l);
    }
    const midT = (lineMinT + lineMaxT) / 2;
    const thickness = lineMaxT - lineMinT;
    if (midT < minT + 4 || midT > maxT - 4) continue;
    if (thickness > Math.max(4, line.width * 2.4)) continue;
    if (lineMinL > minL + 3.5 || lineMaxL < maxL - 3.5) continue;
    candidates.push(midT);
  }
  candidates.sort((a, b) => a - b);
  const breaks: number[] = [];
  for (const candidate of candidates) {
    const last = breaks[breaks.length - 1];
    if (last !== undefined && candidate - last < 7) {
      breaks[breaks.length - 1] = (last + candidate) / 2;
    } else {
      breaks.push(candidate);
    }
  }
  return { axis, areaId, ring, breaks, minT, maxT, minL, maxL };
}

function lawnPanelIndex(layout: LawnPanelLayout, t: number): number {
  let index = 0;
  while (index < layout.breaks.length && t > layout.breaks[index]!) index += 1;
  return index;
}

/** Per-vertex color variation for area caps; `layout` enables Lawn panel separation. */
function areaTint(area: WorldArea, layout: LawnPanelLayout | null): ((cx: number, cz: number) => CapTint) | undefined {
  if (layout) {
    return (cx, cz) => {
      const c = axisCoords(layout.axis, cx, cz);
      const panel = lawnPanelIndex(layout, c.t);
      const panelTone = panel % 2 === 0 ? 1.012 : 0.99;
      const broad = valueNoise2(cx * 0.024 + 4.7, cz * 0.024 - 2.1);
      const middle = valueNoise2(cx * 0.071 - 3.2, cz * 0.071 + 6.8);
      const fine = valueNoise2(cx * 0.14 - 1.3, cz * 0.14 + 8.4);
      return [
        (0.92 + broad * 0.075 + middle * 0.035 + fine * 0.018) * panelTone,
        (0.95 + broad * 0.06 + middle * 0.038 + fine * 0.022) * panelTone,
        (0.89 + broad * 0.052 + middle * 0.028 + fine * 0.016) * panelTone,
      ];
    };
  }
  if (area.kind === "grass" || area.kind === "sports") {
    return (cx, cz) => {
      const broad = valueNoise2(cx * 0.035 + 4.7, cz * 0.035 - 2.1);
      const fine = valueNoise2(cx * 0.16 - 1.3, cz * 0.16 + 8.4);
      const dry = Math.max(0, valueNoise2(cx * 0.022 + 19.1, cz * 0.022 - 7.3) - 0.56) * 2.2;
      return [
        0.9 + broad * 0.1 + fine * 0.04 + dry * 0.13,
        0.94 + broad * 0.075 + fine * 0.045 + dry * 0.04,
        0.86 + broad * 0.07 + fine * 0.03 - dry * 0.08,
      ];
    };
  }
  if (area.kind === "plaza" || area.kind === "parking") {
    return (cx, cz) => {
      const slab = valueNoise2(cx * 0.045 + 2.4, cz * 0.045 - 5.2);
      const pores = valueNoise2(cx * 0.31 - 8.8, cz * 0.31 + 3.3);
      return [
        0.94 + slab * 0.075 + pores * 0.025,
        0.945 + slab * 0.07 + pores * 0.026,
        0.94 + slab * 0.06 + pores * 0.03,
      ];
    };
  }
  if (area.kind === "wood") {
    return (cx, cz) => {
      const leaf = valueNoise2(cx * 0.12 + 6.1, cz * 0.12 - 3.9);
      return [0.9 + leaf * 0.16, 0.91 + leaf * 0.1, 0.88 + leaf * 0.06];
    };
  }
  if (area.kind === "water") {
    return (cx, cz) => {
      const depth = valueNoise2(cx * 0.06 - 4.2, cz * 0.06 + 9.6);
      return [0.88 + depth * 0.08, 0.94 + depth * 0.08, 0.98 + depth * 0.08];
    };
  }
  return undefined;
}

function lawnLateralBounds(layout: LawnPanelLayout, t: number): [number, number] {
  let minL = Infinity;
  let maxL = -Infinity;
  let found = false;
  for (let i = 0; i < layout.ring.length; i += 1) {
    const a = layout.ring[i]!;
    const b = layout.ring[(i + 1) % layout.ring.length]!;
    const span = b.t - a.t;
    if (Math.abs(span) < 1e-8) continue;
    const f = (t - a.t) / span;
    if (f < -1e-7 || f > 1 + 1e-7) continue;
    const l = a.l + (b.l - a.l) * f;
    minL = Math.min(minL, l);
    maxL = Math.max(maxL, l);
    found = true;
  }
  if (!found) return [layout.minL, layout.maxL];
  return [minL, maxL];
}

function lawnStripePoint(layout: LawnPanelLayout, t: number, fraction: number): Vec2 {
  const [minL, maxL] = lawnLateralBounds(layout, t);
  const inset = 1.15;
  const l0 = minL + inset;
  const l1 = maxL - inset;
  return axisPoint(layout.axis, t, l0 + (l1 - l0) * fraction);
}

function emitLawnMowStripes(layout: LawnPanelLayout, sinkFor: (x: number, z: number) => GeometrySink): void {
  const panelBounds = [layout.minT + 1.2, ...layout.breaks, layout.maxT - 1.2];
  for (let panel = 0; panel < panelBounds.length - 1; panel += 1) {
    let t0 = panelBounds[panel]!;
    let t1 = panelBounds[panel + 1]!;
    if (panel > 0) t0 += 1.35;
    if (panel < panelBounds.length - 2) t1 -= 1.35;
    if (t1 - t0 < 7) continue;
    const [midMinL, midMaxL] = lawnLateralBounds(layout, (t0 + t1) / 2);
    const width = Math.max(20, midMaxL - midMinL - 2.3);
    const stripeCount = Math.max(8, Math.min(16, Math.round(width / 4.6)));
    const parity = panel % 2;
    for (let stripe = 0; stripe < stripeCount; stripe += 1) {
      const f0 = stripe / stripeCount + 0.006;
      const f1 = Math.min((stripe + 0.96) / stripeCount, 0.994);
      const lightPass = stripe % 2 === parity;
      const stripeTint = lightPass ? 1.042 : 0.958;
      for (let segmentT0 = t0; segmentT0 < t1 - 0.01; segmentT0 += 24) {
        const segmentT1 = Math.min(segmentT0 + 24, t1);
        const p00 = lawnStripePoint(layout, segmentT0, f0);
        const p01 = lawnStripePoint(layout, segmentT0, f1);
        const p11 = lawnStripePoint(layout, segmentT1, f1);
        const p10 = lawnStripePoint(layout, segmentT1, f0);
        const cx = (p00[0] + p10[0] + p11[0] + p01[0]) / 4;
        const cz = (p00[1] + p10[1] + p11[1] + p01[1]) / 4;
        const midT = (segmentT0 + segmentT1) / 2;
        const tint = stripeTint * (0.988 + valueNoise2(midT * 0.045 + panel * 7.1, stripe * 0.19 - 2.4) * 0.024);
        pushQuadHex(sinkFor(cx, cz), [p00[0], 0.024, p00[1]], [p01[0], 0.024, p01[1]], [p11[0], 0.024, p11[1]], [p10[0], 0.024, p10[1]], [0, 1, 0], GRASS_DARK, tint);
      }
    }
  }
}

function isCentralLawnPath(line: WorldLine, axis: LawnAxis): boolean {
  for (let i = 0; i < line.points.length; i += 1) {
    const p = line.points[i]!;
    const c = axisCoords(axis, p[0], p[1]);
    if (c.t > -45 && c.t < axis.length + 65 && Math.abs(c.l) < 108) return true;
  }
  return false;
}


/** The big grass cap between the colonnades gets mowing stripes along the axis. */
function findLawnArea(world: WorldSnapshot, axis: LawnAxis): string | null {
  let best: string | null = null;
  let bestSpan = 0;
  for (const area of world.areas) {
    if (area.kind !== "grass" || area.outline.length < 3) continue;
    let minT = Infinity;
    let maxT = -Infinity;
    let maxAbsL = 0;
    for (const p of area.outline) {
      const c = axisCoords(axis, p[0], p[1]);
      minT = Math.min(minT, c.t);
      maxT = Math.max(maxT, c.t);
      maxAbsL = Math.max(maxAbsL, Math.abs(c.l));
    }
    const span = maxT - minT;
    if (span > bestSpan && span > 100 && maxAbsL < 55 && minT > -30) {
      best = area.id;
      bestSpan = span;
    }
  }
  return best;
}

/**
 * The Lawn colonnades are not in OSM as roofed ways, so they are synthesized:
 * a column row facing the grass, a brick back wall, and a white beam with a
 * slate cap running between the pavilion fronts on each side.
 */
function emitLawnColonnades(
  world: WorldSnapshot,
  axis: LawnAxis,
  sinkFor: (x: number, z: number) => GeometrySink,
  columnSpots: [number, number][],
): void {
  const specs = pavilionSpecs(world, axis);
  for (const side of [-1, 1] as const) {
    const sideSpecs = specs.filter((s) => s.side === side);
    if (sideSpecs.length < 2) continue;
    const fronts = sideSpecs.map((s) => s.frontL).sort((a, b) => a - b);
    const medianFront = fronts[Math.floor(fronts.length / 2)]!;
    const nodes: { t: number; l: number }[] = sideSpecs.map((s) => ({
      t: s.t,
      l: Math.min(Math.max(s.frontL - side * 3.4, medianFront - 2.8), medianFront + 2.8),
    }));
    const tStart = Math.max(12, nodes[0]!.t - 12);
    const tEnd = Math.min(axis.length - 115, nodes[nodes.length - 1]!.t + 26);
    const path: Vec2[] = [axisPoint(axis, tStart, nodes[0]!.l)];
    for (const node of nodes) path.push(axisPoint(axis, node.t, node.l));
    path.push(axisPoint(axis, tEnd, nodes[nodes.length - 1]!.l));

    pushFlatRibbonTo(path, 3.0, SURFACE_Y.path + 0.004, PATH, sinkFor);
    pushWallStripTo(path, 2.7, 0.5, TRIM_WHITE, 2.85, sinkFor);
    pushFlatRibbonTo(path, 3.0, 3.36, ROOF_SLATE, sinkFor);
    const back: Vec2[] = path.map((p) => {
      const c = axisCoords(axis, p[0], p[1]);
      return axisPoint(axis, c.t, c.l + side * 0.95);
    });
    pushWallStripTo(back, 0.55, 2.75, BRICK, 0, sinkFor);

    for (let i = 0; i < path.length - 1; i += 1) {
      const a = path[i]!;
      const b = path[i + 1]!;
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const len = Math.hypot(dx, dz);
      if (len < 1e-6) continue;
      const ca = axisCoords(axis, a[0], a[1]);
      const cb = axisCoords(axis, b[0], b[1]);
      const count = Math.max(1, Math.floor(len / 4.2));
      for (let s = 0; s <= count; s += 1) {
        const f = s / count;
        const t = ca.t + (cb.t - ca.t) * f;
        const l = ca.l + (cb.l - ca.l) * f - side * 1.05;
        const p = axisPoint(axis, t, l);
        columnSpots.push([p[0], p[1]]);
      }
    }
  }
}

/**
 * Base ground uses a coarse vertex-colored grid: smooth broad and middle-scale
 * variation without textures, while the finer read stays on land-cover caps.
 */
function buildBaseGround(world: WorldSnapshot, group: THREE.Group, materials: WorldMaterials, terrain: TerrainSampler): void {
  const margin = 620;
  const cell = 48;
  const { minX, minZ, maxX, maxZ } = world.bounds;
  const x0 = minX - margin;
  const z0 = minZ - margin;
  const width = maxX - minX + margin * 2;
  const depth = maxZ - minZ + margin * 2;
  const xSegments = Math.max(1, Math.ceil(width / cell));
  const zSegments = Math.max(1, Math.ceil(depth / cell));
  const xStep = width / xSegments;
  const zStep = depth / zSegments;
  const vertexCount = (xSegments + 1) * (zSegments + 1);
  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 3);
  const indices: number[] = [];
  const [baseR, baseG, baseB] = colorRGB(GRASS_DARK);

  let vertex = 0;
  for (let iz = 0; iz <= zSegments; iz += 1) {
    const z = z0 + iz * zStep;
    for (let ix = 0; ix <= xSegments; ix += 1, vertex += 1) {
      const x = x0 + ix * xStep;
      const offset = vertex * 3;
      positions[offset] = x;
      positions[offset + 1] = terrain.sampleHeight(x, z) - 0.55;
      positions[offset + 2] = z;
      normals[offset + 1] = 1;
      const macro = valueNoise2(x * 0.006 + 3.1, z * 0.006 - 8.2);
      const middle = valueNoise2(x * 0.017 - 5.4, z * 0.017 + 2.6);
      const dry = Math.max(0, valueNoise2(x * 0.009 + 14.8, z * 0.009 - 4.4) - 0.58) * 1.5;
      colors[offset] = baseR * (0.92 + macro * 0.1 + middle * 0.04 + dry * 0.08);
      colors[offset + 1] = baseG * (0.94 + macro * 0.075 + middle * 0.045 + dry * 0.025);
      colors[offset + 2] = baseB * (0.91 + macro * 0.065 + middle * 0.032 - dry * 0.05);
    }
  }

  for (let iz = 0; iz < zSegments; iz += 1) {
    for (let ix = 0; ix < xSegments; ix += 1) {
      const a = iz * (xSegments + 1) + ix;
      const b = a + 1;
      const c = a + xSegments + 1;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  const mesh = new THREE.Mesh(geometry, materials.solid);
  mesh.receiveShadow = true;
  mesh.name = "ground-base";
  group.add(mesh);
}

/** Exact triangulated terrain tiles. Tile boundaries share grid nodes, and each
 * quad uses the same anti-diagonal triangles as TerrainSampler. */
function buildHeightfieldTerrain(world: WorldSnapshot, group: THREE.Group, materials: WorldMaterials, terrain: TerrainSampler): void {
  const grid = terrain.terrain;
  if (!grid || grid.cols < 2 || grid.rows < 2) return;
  const [baseR, baseG, baseB] = colorRGB(GRASS_DARK);
  const tileCells = 64;
  const stride = grid.cols;
  for (let tz = 0; tz < grid.rows - 1; tz += tileCells) {
    const rows = Math.min(tileCells + 1, grid.rows - tz);
    for (let tx = 0; tx < grid.cols - 1; tx += tileCells) {
      const cols = Math.min(tileCells + 1, grid.cols - tx);
      const positions = new Float32Array(rows * cols * 3);
      const normals = new Float32Array(rows * cols * 3);
      const colors = new Float32Array(rows * cols * 3);
      const indices: number[] = [];
      let vertex = 0;
      for (let rz = 0; rz < rows; rz += 1) {
        const gz = tz + rz;
        const z = grid.originZ + gz * grid.cellSize;
        for (let rx = 0; rx < cols; rx += 1, vertex += 1) {
          const gx = tx + rx;
          const x = grid.originX + gx * grid.cellSize;
          const height = grid.heights[gz * stride + gx] ?? 0;
          const offset = vertex * 3;
          positions[offset] = x;
          positions[offset + 1] = height;
          positions[offset + 2] = z;
          const west = grid.heights[gz * stride + Math.max(0, gx - 1)] ?? height;
          const east = grid.heights[gz * stride + Math.min(grid.cols - 1, gx + 1)] ?? height;
          const south = grid.heights[Math.max(0, gz - 1) * stride + gx] ?? height;
          const north = grid.heights[Math.min(grid.rows - 1, gz + 1) * stride + gx] ?? height;
          const dhdx = (east - west) / (grid.cellSize * (gx === 0 || gx === grid.cols - 1 ? 1 : 2));
          const dhdz = (north - south) / (grid.cellSize * (gz === 0 || gz === grid.rows - 1 ? 1 : 2));
          const invNormalLength = 1 / Math.hypot(dhdx, 1, dhdz);
          normals[offset] = -dhdx * invNormalLength;
          normals[offset + 1] = invNormalLength;
          normals[offset + 2] = -dhdz * invNormalLength;
          const macro = valueNoise2(x * 0.006 + 3.1, z * 0.006 - 8.2);
          const middle = valueNoise2(x * 0.017 - 5.4, z * 0.017 + 2.6);
          const dry = Math.max(0, valueNoise2(x * 0.009 + 14.8, z * 0.009 - 4.4) - 0.58) * 1.5;
          colors[offset] = baseR * (0.92 + macro * 0.1 + middle * 0.04 + dry * 0.08);
          colors[offset + 1] = baseG * (0.94 + macro * 0.075 + middle * 0.045 + dry * 0.025);
          colors[offset + 2] = baseB * (0.91 + macro * 0.065 + middle * 0.032 - dry * 0.05);
        }
      }
      for (let rz = 0; rz < rows - 1; rz += 1) {
        for (let rx = 0; rx < cols - 1; rx += 1) {
          const a = rz * cols + rx;
          const b = a + 1;
          const c = a + cols;
          const d = c + 1;
          indices.push(a, c, b, b, c, d);
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
      geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      geometry.setIndex(indices);
      geometry.computeBoundingSphere();
      const mesh = new THREE.Mesh(geometry, materials.solid);
      mesh.name = `terrain-heightfield-${tx}-${tz}`;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }
}

function collectColonnadeColumns(line: WorldLine, out: [number, number][]): void {
  const spacing = 4.5;
  for (let i = 0; i < line.points.length - 1; i += 1) {
    const a = line.points[i]!;
    const b = line.points[i + 1]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    const nx = dz / len;
    const nz = -dx / len;
    const offset = line.width / 2 - 0.35;
    const count = Math.max(1, Math.floor(len / spacing));
    for (let s = 0; s <= count; s += 1) {
      const t = s / count;
      const x = a[0] + dx * t;
      const z = a[1] + dz * t;
      out.push([x + nx * offset, z + nz * offset]);
      out.push([x - nx * offset, z - nz * offset]);
    }
  }
}

let columnGeometry: THREE.CylinderGeometry | null = null;

function buildColonnadeColumns(spots: [number, number][], materials: WorldMaterials, terrain: TerrainSampler): THREE.InstancedMesh {
  if (!columnGeometry) {
    // Square posts match the real colonnade and cost half a cylinder's tris.
    columnGeometry = new THREE.CylinderGeometry(0.17, 0.21, 3.05, 4, 1, true);
    columnGeometry.translate(0, 3.05 / 2, 0);
  }
  const white = materials.accent.clone();
  white.vertexColors = false;
  white.color.setHex(TRIM_WHITE);
  const mesh = new THREE.InstancedMesh(columnGeometry, white, spots.length);
  mesh.name = "colonnade-columns";
  const matrix = new THREE.Matrix4();
  for (let i = 0; i < spots.length; i += 1) {
    matrix.makeTranslation(spots[i]![0], terrain.sampleHeight(spots[i]![0], spots[i]![1]), spots[i]![1]);
    mesh.setMatrixAt(i, matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = true;
  return mesh;
}
