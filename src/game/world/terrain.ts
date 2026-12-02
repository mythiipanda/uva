import * as THREE from "three";
import earcut from "earcut";
import type { Vec2, WorldSnapshot, WorldArea, WorldLine } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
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
import { colorRGB, pushQuadHex, pushTri, type GeometrySink, type SinkResolver } from "../render/merge";
import type { ChunkBuilder } from "./chunks";
import { ensureCCW, hashString, simplifyPolyline, simplifyRing, valueNoise2 } from "./geo";
import { axisCoords, axisPoint, lawnAxis, pavilionSpecs, type LawnAxis } from "./lawn";
import { pushFlatRibbonTo, pushWallStripTo } from "./ribbons";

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
  plaza: 0.05,
  water: 0.02,
  wood: 0.03,
  parking: 0.06,
  sports: 0.04,
  construction: 0.06,
};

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

function pushShadedPolygonCapTo(
  outline: readonly Vec2[],
  holes: readonly Vec2[][] | undefined,
  y: number,
  hex: number,
  sinkFor: SinkResolver,
  tint?: (cx: number, cz: number) => CapTint,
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
  const [r, g, b] = colorRGB(hex);
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const ia = indices[i]! * 2;
    const ib = indices[i + 1]! * 2;
    const ic = indices[i + 2]! * 2;
    const cx = (flat[ia]! + flat[ib]! + flat[ic]!) / 3;
    const cz = (flat[ia + 1]! + flat[ib + 1]! + flat[ic + 1]!) / 3;
    const k = tint ? tint(cx, cz) : [1, 1, 1];
    pushTri(
      sinkFor(cx, cz),
      flat[ia]!, y, flat[ia + 1]!,
      flat[ic]!, y, flat[ic + 1]!,
      flat[ib]!, y, flat[ib + 1]!,
      0, 1, 0,
      r * k[0], g * k[1], b * k[2],
    );
  }
}

export function buildTerrain(world: WorldSnapshot, chunks: ChunkBuilder, materials: WorldMaterials): TerrainResult {
  const group = new THREE.Group();
  group.name = "terrain";

  buildBaseGround(world, group, materials);

  const axis = lawnAxis(world);
  const stripedLawn = axis ? findLawnArea(world, axis) : null;
  const colonnadeSpots: [number, number][] = [];
  const solidSink = (x: number, z: number) => chunks.sinkFor(x, z, "solid");

  for (const area of world.areas) {
    if (area.outline.length < 3) continue;
    const color = AREA_COLORS[area.kind] ?? PLAZA;
    const y = AREA_HEIGHTS[area.kind] ?? 0.04;
    const slot = area.kind === "water" ? "water" : "solid";
    const outline = simplifyRing(area.outline, 0.4);
    const holes = area.holes?.map((hole) => simplifyRing(hole, 0.4));
    pushShadedPolygonCapTo(outline, holes, y, color, (x, z) => chunks.sinkFor(x, z, slot), areaTint(area, stripedLawn === area.id ? axis : null));
    if (area.kind === "water") {
      const shoreline = [...outline, outline[0]!];
      pushFlatRibbonTo(shoreline, 0.34, y + 0.026, WATER_SHORE, solidSink, (hashString(area.id) % 389) + 1);
    }
  }

  if (axis && stripedLawn) {
    const lawnArea = world.areas.find((area) => area.id === stripedLawn);
    if (lawnArea) emitLawnMowStripes(lawnArea, axis, solidSink);
  }

  let explicitColonnades = false;
  for (const line of world.lines) {
    if (line.points.length < 2) continue;
    if (line.id.startsWith("colonnade")) {
      explicitColonnades = true;
      pushFlatRibbonTo(line.points, line.width, 0.07, PATH, solidSink);
      pushFlatRibbonTo(line.points, line.width + 1.2, 3.05, TRIM_WHITE, solidSink);
      pushWallStripTo(line.points, line.width + 1.2, 0.3, TRIM_WHITE, 3.05, solidSink);
      collectColonnadeColumns(line, colonnadeSpots);
      continue;
    }
    if (line.kind === "wall" || line.kind === "barrier") {
      const height = line.kind === "wall" ? 1.05 : 0.85;
      pushWallStripTo(line.points, line.width, height, LINE_COLORS[line.kind], 0, solidSink);
      continue;
    }
    const slot = line.kind === "water" ? "water" : "solid";
    const y = line.kind === "road" ? 0.08 : line.kind === "water" ? 0.045 : 0.09;
    const epsilon = Math.min(0.75, Math.max(0.3, line.width * 0.12));
    const points = simplifyPolyline(line.points, epsilon);
    const tintSeed = line.kind === "path" ? (hashString(line.id) % 977) + 1 : 0;
    if (line.kind === "water") {
      pushFlatRibbonTo(points, line.width + 1.35, 0.018, GRASS_DARK, solidSink, (hashString(line.id) % 733) + 1);
    }
    pushFlatRibbonTo(points, line.width, y, LINE_COLORS[line.kind], (x, z) => chunks.sinkFor(x, z, slot), tintSeed);
    if (line.kind === "path" && line.width >= 1.5 && axis && isCentralLawnPath(line, axis)) {
      emitPathEdges(points, line.width, y, solidSink, tintSeed);
    }
  }

  if (!explicitColonnades && axis) {
    emitLawnColonnades(world, axis, solidSink, colonnadeSpots);
  }

  if (colonnadeSpots.length > 0) {
    group.add(buildColonnadeColumns(colonnadeSpots, materials));
  }

  return { group };
}

/** Per-triangle color variation for area caps; `axis` enables Lawn mow stripes. */
function areaTint(area: WorldArea, axis: LawnAxis | null): ((cx: number, cz: number) => CapTint) | undefined {
  if (axis) {
    return (cx, cz) => {
      const c = axisCoords(axis, cx, cz);
      const broad = valueNoise2(cx * 0.035 + 4.7, cz * 0.035 - 2.1);
      const fine = valueNoise2(cx * 0.18 - 1.3, cz * 0.18 + 8.4);
      const band = Math.floor((c.t + c.l * 0.12) / 4.6) % 2 === 0 ? 1.035 : 0.965;
      return [
        (0.91 + broad * 0.1 + fine * 0.035) * band,
        (0.95 + broad * 0.075 + fine * 0.045) * band,
        (0.88 + broad * 0.07 + fine * 0.03) * band,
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

function emitLawnMowStripes(area: WorldArea, axis: LawnAxis, sinkFor: (x: number, z: number) => GeometrySink): void {
  let minT = Infinity;
  let maxT = -Infinity;
  let minL = Infinity;
  let maxL = -Infinity;
  for (const p of area.outline) {
    const c = axisCoords(axis, p[0], p[1]);
    minT = Math.min(minT, c.t);
    maxT = Math.max(maxT, c.t);
    minL = Math.min(minL, c.l);
    maxL = Math.max(maxL, c.l);
  }
  const t0 = minT + 3;
  const t1 = maxT - 3;
  const l0 = Math.max(minL + 1.5, -43);
  const l1 = Math.min(maxL - 1.5, 43);
  if (!(t1 > t0 && l1 > l0)) return;
  const stripeWidth = 4.6;
  const stepT = 24;
  let stripeIndex = 0;
  for (let l = l0; l < l1; l += stripeWidth, stripeIndex += 1) {
    if (stripeIndex % 2 === 1) continue;
    const bandL1 = Math.min(l + stripeWidth * 0.92, l1);
    for (let t = t0; t < t1; t += stepT) {
      const bandT1 = Math.min(t + stepT, t1);
      const midT = (t + bandT1) / 2;
      const midL = (l + bandL1) / 2;
      const p00 = axisPoint(axis, t, l);
      const p10 = axisPoint(axis, bandT1, l);
      const p11 = axisPoint(axis, bandT1, bandL1);
      const p01 = axisPoint(axis, t, bandL1);
      const cx = (p00[0] + p10[0] + p11[0] + p01[0]) / 4;
      const cz = (p00[1] + p10[1] + p11[1] + p01[1]) / 4;
      const tint = 0.97 + valueNoise2(midT * 0.07 + 1.8, midL * 0.21 - 3.1) * 0.07;
      pushQuadHex(sinkFor(cx, cz), [p00[0], 0.018, p00[1]], [p01[0], 0.018, p01[1]], [p11[0], 0.018, p11[1]], [p10[0], 0.018, p10[1]], [0, 1, 0], GRASS_DARK, tint);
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

function offsetPolyline(points: readonly Vec2[], distance: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const prev = points[Math.max(0, i - 1)]!;
    const next = points[Math.min(points.length - 1, i + 1)]!;
    const dx = next[0] - prev[0];
    const dz = next[1] - prev[1];
    const len = Math.hypot(dx, dz) || 1;
    out.push([points[i]![0] + (dz / len) * distance, points[i]![1] + (-dx / len) * distance]);
  }
  return out;
}

function emitPathEdges(
  points: readonly Vec2[],
  width: number,
  y: number,
  sinkFor: (x: number, z: number) => GeometrySink,
  tintSeed: number,
): void {
  const inset = Math.max(0.12, width / 2 - 0.12);
  pushFlatRibbonTo(offsetPolyline(points, inset), 0.15, y + 0.012, PATH_EDGE, sinkFor, tintSeed + 17);
  pushFlatRibbonTo(offsetPolyline(points, -inset), 0.15, y + 0.012, PATH_EDGE, sinkFor, tintSeed + 31);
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

    pushFlatRibbonTo(path, 3.0, 0.075, PATH, sinkFor);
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
 * Base ground stays a flat vertex-colored quad: the mottled tinting lives on
 * the area caps that cover it, and a subdivided or textured plane measurably
 * costs frame time under software rasterization.
 */
function buildBaseGround(world: WorldSnapshot, group: THREE.Group, materials: WorldMaterials): void {
  const margin = 620;
  const { minX, minZ, maxX, maxZ } = world.bounds;
  const geometry = new THREE.PlaneGeometry(maxX - minX + margin * 2, maxZ - minZ + margin * 2, 1, 1);
  geometry.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, materials.solid);
  const color = new Float32Array(geometry.getAttribute("position").count * 3);
  const base = new THREE.Color(GRASS_DARK);
  for (let i = 0; i < color.length; i += 3) {
    color[i] = base.r;
    color[i + 1] = base.g;
    color[i + 2] = base.b;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(color, 3));
  mesh.position.set((minX + maxX) / 2, -0.09, (minZ + maxZ) / 2);
  mesh.receiveShadow = true;
  mesh.name = "ground-base";
  group.add(mesh);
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

function buildColonnadeColumns(spots: [number, number][], materials: WorldMaterials): THREE.InstancedMesh {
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
    matrix.makeTranslation(spots[i]![0], 0, spots[i]![1]);
    mesh.setMatrixAt(i, matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = true;
  return mesh;
}
