import * as THREE from "three";
import type { Vec2, WorldLine, WorldSnapshot } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  COLUMN_WHITE,
  GLASS,
  ROOF_SLATE,
  STONE,
  TRIM_WHITE,
  WOOD_AREA,
} from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { buildGeometry, colorRGB, createSink, pushQuad, type GeometrySink } from "../../render/merge";
import type { TerrainSampler } from "../terrain-sampler";
import { pushFlatRibbon, pushWallStrip } from "../ribbons";
import { axisCoords, axisPoint, lawnAxis, pavilionSpecs, type LawnAxis } from "../lawn";
import {
  polylineLength,
  pushLatticeSpan,
  pushOrientedBox,
  pushPrism,
} from "./classical";

const BRICK_PAVER = 0x87503f;

interface ColonnadeRun {
  side: 1 | -1;
  path: Vec2[];
}

/** Deterministic centerline derivation matching the base colonnade strip in terrain. */
function colonnadeRuns(world: WorldSnapshot, axis: LawnAxis): ColonnadeRun[] {
  const specs = pavilionSpecs(world, axis);
  const runs: ColonnadeRun[] = [];
  for (const side of [-1, 1] as const) {
    const sideSpecs = specs.filter((s) => s.side === side);
    if (sideSpecs.length < 2) continue;
    const fronts = sideSpecs.map((s) => s.frontL).sort((a, b) => a - b);
    const medianFront = fronts[Math.floor(fronts.length / 2)]!;
    const nodes = sideSpecs.map((s) => ({
      t: s.t,
      l: Math.min(Math.max(s.frontL - side * 3.4, medianFront - 2.8), medianFront + 2.8),
    }));
    const tStart = Math.max(12, nodes[0]!.t - 12);
    const tEnd = Math.min(axis.length - 115, nodes[nodes.length - 1]!.t + 26);
    const path: Vec2[] = [axisPoint(axis, tStart, nodes[0]!.l)];
    for (const node of nodes) path.push(axisPoint(axis, node.t, node.l));
    path.push(axisPoint(axis, tEnd, nodes[nodes.length - 1]!.l));
    runs.push({ side, path });
  }
  return runs;
}

export function wallIsCentralSerpentine(line: WorldLine, axis: LawnAxis): boolean {
  if (line.kind !== "wall" || line.points.length < 4) return false;
  const coords = line.points.map((p) => axisCoords(axis, p[0], p[1]));
  const ts = coords.map((c) => c.t);
  const ls = coords.map((c) => c.l);
  if (Math.max(...ts) < 2 || Math.min(...ts) > axis.length - 45) return false;
  if (Math.max(...ls) < 34 && Math.min(...ls) > -34) return false;
  const length = polylineLength(line.points);
  if (length < 28) return false;
  const first = line.points[0]!;
  const last = line.points[line.points.length - 1]!;
  const chord = Math.hypot(last[0] - first[0], last[1] - first[1]);
  const closed = chord < 0.8;
  const meander = length / Math.max(chord, 0.8);
  return line.points.length >= 8 || closed || meander > 1.38;
}

/** Keeps every other tightly sampled OSM vertex; the wave survives, the triangle count halves. */
function wallRenderPoints(points: readonly Vec2[]): readonly Vec2[] {
  if (points.length <= 20) return points;
  const thinned = points.filter((_point, index) => index % 2 === 0);
  const last = points[points.length - 1]!;
  if (thinned[thinned.length - 1] !== last) thinned.push(last);
  return thinned;
}

function pushRibbonUnderside(sink: GeometrySink, points: readonly Vec2[], width: number, y: number, hex: number): void {
  if (points.length < 2 || width <= 0) return;
  const half = width / 2;
  const [r, g, b] = colorRGB(hex);
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]!;
    const c = points[i + 1]!;
    const dx = c[0] - a[0];
    const dz = c[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    const nx = dz / len;
    const nz = -dx / len;
    pushQuad(
      sink,
      a[0] + nx * half, y, a[1] + nz * half,
      c[0] + nx * half, y, c[1] + nz * half,
      c[0] - nx * half, y, c[1] - nz * half,
      a[0] - nx * half, y, a[1] - nz * half,
      0, -1, 0,
      r, g, b,
    );
  }
}

function emitColonnadeRun(sink: GeometrySink, axis: LawnAxis, run: ColonnadeRun): void {
  const { side, path } = run;
  const tx = axis.dx;
  const tz = axis.dz;
  const lx = -axis.dz;
  const lz = axis.dx;

  pushFlatRibbon(sink, path, 2.72, 0.105, BRICK_PAVER);
  pushRibbonUnderside(sink, path, 3.02, 3.0, TRIM_WHITE);
  pushWallStrip(sink, path, 3.02, 0.16, TRIM_WHITE, 3.0);
  pushWallStrip(sink, path, 3.2, 0.22, COLUMN_WHITE, 3.16);
  pushWallStrip(sink, path, 3.38, 0.12, TRIM_WHITE, 3.38);
  pushWallStrip(sink, path, 3.5, 0.16, COLUMN_WHITE, 3.5);
  pushFlatRibbon(sink, path, 3.18, 3.67, ROOF_SLATE);

  const columnSpots: { x: number; z: number }[] = [];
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
      if (s > 0 && s === count && i < path.length - 2) continue;
      columnSpots.push({ x: p[0], z: p[1] });
    }
  }
  for (const spot of columnSpots) {
    // A round casing over the square terrain post, plus a restrained cap block.
    pushPrism(sink, spot.x, spot.z, 0.255, 0.215, 0.1, 2.88, 12, COLUMN_WHITE, false, true);
    pushOrientedBox(sink, spot.x, spot.z, tx, tz, 0.46, 0.46, 2.86, 3.02, COLUMN_WHITE);
  }

  // X lattice at the Lawn-facing roof edge, the strongest repeated silhouette
  // in the reference photos.
  const outer: Vec2[] = path.map((p) => {
    const c = axisCoords(axis, p[0], p[1]);
    return axisPoint(axis, c.t, c.l - side * 1.5);
  });
  for (let i = 0; i < outer.length - 1; i += 1) {
    pushLatticeSpan(sink, outer[i]![0], outer[i]![1], outer[i + 1]![0], outer[i + 1]![1], 3.72, 0.78, TRIM_WHITE, 1.15);
  }

  // Repeating doors and windows on the brick back wall.
  const normalX = -side * lx;
  const normalZ = -side * lz;
  let bay = 0;
  for (let i = 0; i < path.length - 1; i += 1) {
    const a = path[i]!;
    const b = path[i + 1]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const count = Math.max(1, Math.floor(len / 4.15));
    for (let s = 0; s < count; s += 1) {
      const f = (s + 0.5) / count;
      const x0 = a[0] + (b[0] - a[0]) * f;
      const z0 = a[1] + (b[1] - a[1]) * f;
      const c = axisCoords(axis, x0, z0);
      const p = axisPoint(axis, c.t, c.l + side * 0.64);
      bay += 1;
      if (bay % 3 === 0) {
        pushOrientedBox(sink, p[0], p[1], tx, tz, 1.28, 0.13, 0.42, 2.55, TRIM_WHITE);
        pushOrientedBox(sink, p[0] + normalX * 0.035, p[1] + normalZ * 0.035, tx, tz, 0.98, 0.12, 0.5, 2.38, WOOD_AREA);
        pushOrientedBox(sink, p[0] + normalX * 0.055, p[1] + normalZ * 0.055, tx, tz, 0.78, 0.1, 2.2, 2.52, GLASS);
      } else {
        pushOrientedBox(sink, p[0], p[1], tx, tz, 1.12, 0.13, 1.0, 2.34, TRIM_WHITE);
        pushOrientedBox(sink, p[0] + normalX * 0.035, p[1] + normalZ * 0.035, tx, tz, 0.86, 0.12, 1.13, 2.2, GLASS);
        pushOrientedBox(sink, p[0] + normalX * 0.05, p[1] + normalZ * 0.05, tx, tz, 0.08, 0.1, 1.13, 2.2, TRIM_WHITE);
      }
    }
  }
}

/** Lawn terraces, serpentine garden walls and the architectural colonnade layer in world coordinates. */
export function buildLawnLandmark(
  group: THREE.Group,
  world: WorldSnapshot,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const g = new THREE.Group();
  g.name = "landmark-the-lawn";
  const axis = lawnAxis(world);
  if (!axis) {
    group.add(g);
    return;
  }
  const sink = createSink();
  const specs = pavilionSpecs(world, axis);
  let westEdge = -24;
  let eastEdge = 34;
  for (const spec of specs) {
    if (spec.side < 0) westEdge = Math.max(westEdge, spec.frontL);
    else eastEdge = Math.min(eastEdge, spec.frontL);
  }
  const midL = (westEdge + eastEdge) / 2;
  const span = Math.max(28, eastEdge - westEdge - 2);
  const lx = -axis.dz;
  const lz = axis.dx;
  for (const t of [95, 160, 225]) {
    const p = axisPoint(axis, t, midL);
    pushOrientedBox(sink, p[0], p[1], lx, lz, span, 1.65, 0, 0.48, STONE);
    const nose = axisPoint(axis, t - 0.62, midL);
    pushOrientedBox(sink, nose[0], nose[1], lx, lz, span + 0.25, 0.22, 0.45, 0.58, TRIM_WHITE);
  }

  let serpentineCount = 0;
  for (const line of world.lines) {
    if (!wallIsCentralSerpentine(line, axis)) continue;
    serpentineCount += 1;
    const renderPoints = wallRenderPoints(line.points);
    // Slightly wider and taller than the base terrain wall, with dark soldier-course coping.
    pushWallStrip(sink, renderPoints, Math.max(0.46, line.width + 0.06), 1.31, BRICK, 0.015);
    pushWallStrip(sink, renderPoints, Math.max(0.56, line.width + 0.16), 0.13, BRICK_DARK, 1.32);
  }

  for (const run of colonnadeRuns(world, axis)) emitColonnadeRun(sink, axis, run);

  if (terrain) {
    for (let i = 0; i < sink.positions.length; i += 3) {
      sink.positions[i + 1] = (sink.positions[i + 1] ?? 0) + terrain.sampleHeight(sink.positions[i] ?? 0, sink.positions[i + 2] ?? 0);
    }
    for (let tri = 0; tri + 8 < sink.positions.length; tri += 9) {
      let flatShaded = true;
      for (let vertex = 1; vertex < 3; vertex += 1) {
        for (let component = 0; component < 3; component += 1) {
          if (Math.abs((sink.normals[tri + component] ?? 0) - (sink.normals[tri + vertex * 3 + component] ?? 0)) > 1e-6) flatShaded = false;
        }
      }
      if (!flatShaded) continue;
      const ax = sink.positions[tri]!;
      const ay = sink.positions[tri + 1]!;
      const az = sink.positions[tri + 2]!;
      const ux = sink.positions[tri + 3]! - ax;
      const uy = sink.positions[tri + 4]! - ay;
      const uz = sink.positions[tri + 5]! - az;
      const vx = sink.positions[tri + 6]! - ax;
      const vy = sink.positions[tri + 7]! - ay;
      const vz = sink.positions[tri + 8]! - az;
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const length = Math.hypot(nx, ny, nz);
      if (length < 1e-8) continue;
      nx /= length;
      ny /= length;
      nz /= length;
      for (let vertex = 0; vertex < 3; vertex += 1) {
        const n = tri + vertex * 3;
        sink.normals[n] = nx;
        sink.normals[n + 1] = ny;
        sink.normals[n + 2] = nz;
      }
    }
  }
  const body = new THREE.Mesh(buildGeometry(sink), materials.solid);
  body.name = serpentineCount > 0 ? "landmark-the-lawn-body-serpentine" : "landmark-the-lawn-body";
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);
  group.add(g);
}
