import type { Vec2, WorldLine, WorldSnapshot } from "@/types/world";
import { BRICK, BRICK_DARK } from "../../materials/palette";
import { colorRGB, pushQuad, type GeometrySink } from "../../render/merge";
import { axisCoords, type LawnAxis } from "../lawn";
import { polylineLength } from "./classical";

export const LAWN_SERPENTINE_WALL_MODEL = {
  evidence: "Measured OSM garden-wall centerlines retain the Academical Village serpentine plan. The UVa serpentine-wall reference photograph (Serpentine_wall_UVa_daffodils_2010, Wikimedia Commons) shows a waist-high brick wall with a shallow projecting brick coping rather than a parapet-height mass.",
  planToleranceMeters: 0.08,
  baseY: 0.015,
  bodyTopY: 0.94,
  copingBaseY: 0.93,
  copingTopY: 1.05,
  copingProjectionMeters: 0.03,
  inference: "Exact historic wall height and coping thickness are not surveyed here. The 1.05 m crown matches the existing collision crown and the photo-derived walking-scale reading; width remains the OSM/collision width with only a 30 mm coping projection per face.",
} as const;

interface RibbonVertex {
  leftX: number;
  leftZ: number;
  rightX: number;
  rightZ: number;
}

function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

function pointToSegmentDistance(point: Vec2, a: Vec2, b: Vec2): number {
  const vx = b[0] - a[0];
  const vz = b[1] - a[1];
  const wx = point[0] - a[0];
  const wz = point[1] - a[1];
  const lengthSquared = vx * vx + vz * vz;
  const t = lengthSquared < 1e-9 ? 0 : Math.max(0, Math.min(1, (wx * vx + wz * vz) / lengthSquared));
  return Math.hypot(wx - vx * t, wz - vz * t);
}

function cleanPolyline(points: readonly Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const point of points) {
    const last = out[out.length - 1];
    if (!last || distance(last, point) > 1e-7) out.push(point);
  }
  return out;
}

function isClosedPolyline(points: readonly Vec2[]): boolean {
  return points.length > 6 && distance(points[0]!, points[points.length - 1]!) < 0.05;
}

function simplifyOpenRun(points: readonly Vec2[], tolerance: number): Vec2[] {
  if (points.length <= 2) return [...points];
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    let farthestIndex = -1;
    let farthestDistance = -1;
    for (let index = first + 1; index < last; index += 1) {
      const error = pointToSegmentDistance(points[index]!, points[first]!, points[last]!);
      if (error > farthestDistance) {
        farthestDistance = error;
        farthestIndex = index;
      }
    }
    if (farthestIndex >= 0 && farthestDistance > tolerance) {
      keep[farthestIndex] = true;
      stack.push([first, farthestIndex], [farthestIndex, last]);
    }
  }
  return points.filter((_point, index) => keep[index]);
}

/** Curvature-preserving centerline simplification. The former every-other-node
 * thinning aliased the sinusoidal wave by several metres on tight garden rings;
 * this error-bounded reduction keeps the measured plan within 80 mm instead. */
export function simplifySerpentineCenterline(points: readonly Vec2[], tolerance = LAWN_SERPENTINE_WALL_MODEL.planToleranceMeters): Vec2[] {
  const line = cleanPolyline(points);
  if (line.length <= 4 || tolerance <= 0) return line;
  if (!isClosedPolyline(line)) return simplifyOpenRun(line, tolerance);

  const ring = line.slice(0, -1);
  if (ring.length < 6) return line;
  const middle = Math.floor(ring.length / 2);
  const firstHalf = simplifyOpenRun(ring.slice(0, middle + 1), tolerance);
  const secondHalf = simplifyOpenRun([...ring.slice(middle), ring[0]!], tolerance);
  const seen = new Set<Vec2>();
  const out: Vec2[] = [];
  for (const point of [...firstHalf, ...secondHalf]) {
    if (seen.has(point)) continue;
    seen.add(point);
    out.push(point);
  }
  if (out.length < 3) return line;
  out.push(out[0]!);
  return out;
}

export function serpentineCenterlineMetrics(source: readonly Vec2[], render: readonly Vec2[]): {
  sourceLengthMeters: number;
  renderLengthMeters: number;
  maxErrorMeters: number;
  meanErrorMeters: number;
} {
  const errors = source.map((point) => {
    let best = Number.POSITIVE_INFINITY;
    for (let index = 1; index < render.length; index += 1) {
      best = Math.min(best, pointToSegmentDistance(point, render[index - 1]!, render[index]!));
    }
    return best;
  });
  return {
    sourceLengthMeters: polylineLength(source),
    renderLengthMeters: polylineLength(render),
    maxErrorMeters: errors.length > 0 ? Math.max(...errors) : 0,
    meanErrorMeters: errors.length > 0 ? errors.reduce((sum, error) => sum + error, 0) / errors.length : 0,
  };
}

/** Validates the emitted coping topology in a pre-terrain sink. Each coping
 * segment emits four side triangles followed by two top triangles; continuous
 * neighbouring caps must share both edge vertices at their joint. */
export function measureSerpentineCopingContinuity(sink: GeometrySink, renderPoints: readonly Vec2[]): {
  continuousJointEdges: number;
  totalJointEdges: number;
} {
  const segments = Math.max(0, renderPoints.length - 1);
  if (segments === 0) return { continuousJointEdges: 0, totalJointEdges: 0 };
  const capSets: Array<Set<string>> = [];
  const bodyTriangles = segments * 4;
  for (let segment = 0; segment < segments; segment += 1) {
    const firstCapTriangle = bodyTriangles + segment * 6 + 4;
    const keys = new Set<string>();
    for (let triangle = firstCapTriangle; triangle < firstCapTriangle + 2; triangle += 1) {
      for (let corner = 0; corner < 3; corner += 1) {
        const offset = (triangle * 3 + corner) * 3;
        const x = sink.positions[offset]!;
        const y = sink.positions[offset + 1]!;
        const z = sink.positions[offset + 2]!;
        if (Math.abs(y - LAWN_SERPENTINE_WALL_MODEL.copingTopY) < 1e-6) keys.add(`${x.toFixed(9)},${z.toFixed(9)}`);
      }
    }
    capSets.push(keys);
  }

  const closed = isClosedPolyline(renderPoints);
  const totalJointEdges = segments - 1 + (closed ? 1 : 0);
  let continuousJointEdges = 0;
  for (let joint = 0; joint < totalJointEdges; joint += 1) {
    const next = (joint + 1) % segments;
    let shared = 0;
    for (const key of capSets[joint]!) {
      if (capSets[next]!.has(key)) shared += 1;
    }
    if (shared >= 2) continuousJointEdges += 1;
  }
  return { continuousJointEdges, totalJointEdges };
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

function joinedRibbonVertices(points: readonly Vec2[], width: number): RibbonVertex[] {
  const half = width / 2;
  const closed = isClosedPolyline(points);
  const core = closed ? points.slice(0, -1) : [...points];
  const vertices: RibbonVertex[] = [];
  for (let index = 0; index < core.length; index += 1) {
    const point = core[index]!;
    const before = closed
      ? core[(index - 1 + core.length) % core.length]!
      : core[Math.max(0, index - 1)]!;
    const after = closed
      ? core[(index + 1) % core.length]!
      : core[Math.min(core.length - 1, index + 1)]!;
    const dx = after[0] - before[0];
    const dz = after[1] - before[1];
    const length = Math.max(1e-7, Math.hypot(dx, dz));
    const nx = dz / length;
    const nz = -dx / length;
    vertices.push({
      leftX: point[0] + nx * half,
      leftZ: point[1] + nz * half,
      rightX: point[0] - nx * half,
      rightZ: point[1] - nz * half,
    });
  }
  if (closed && vertices.length > 0) vertices.push({ ...vertices[0]! });
  return vertices;
}

/** Emits a continuous vertical ribbon whose adjacent segments share the same
 * joined edge vertices. Independent per-segment strips left wedge gaps and
 * overlaps approaching half a metre at the tight serpentine curvature. */
function pushJoinedWallRibbon(
  sink: GeometrySink,
  points: readonly Vec2[],
  width: number,
  bottomY: number,
  topY: number,
  hex: number,
  capTop: boolean,
): void {
  const line = cleanPolyline(points);
  if (line.length < 2 || width <= 0 || topY <= bottomY) return;
  const vertices = joinedRibbonVertices(line, width);
  if (vertices.length !== line.length) return;
  const [r, g, b] = colorRGB(hex);
  for (let index = 0; index < line.length - 1; index += 1) {
    const a = line[index]!;
    const c = line[index + 1]!;
    const dx = c[0] - a[0];
    const dz = c[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length < 1e-6) continue;
    const nx = dz / length;
    const nz = -dx / length;
    const va = vertices[index]!;
    const vc = vertices[index + 1]!;
    pushQuad(sink, va.leftX, bottomY, va.leftZ, vc.leftX, bottomY, vc.leftZ, vc.leftX, topY, vc.leftZ, va.leftX, topY, va.leftZ, nx, 0, nz, r, g, b);
    pushQuad(sink, vc.rightX, bottomY, vc.rightZ, va.rightX, bottomY, va.rightZ, va.rightX, topY, va.rightZ, vc.rightX, topY, vc.rightZ, -nx, 0, -nz, r, g, b);
    if (capTop) {
      pushQuad(sink, va.leftX, topY, va.leftZ, vc.leftX, topY, vc.leftZ, vc.rightX, topY, vc.rightZ, va.rightX, topY, va.rightZ, 0, 1, 0, r, g, b);
    }
  }
}

/** Serpentine garden walls: measured curving plans, continuous masonry edges,
 * a shallow projecting coping, and a waist-high crown aligned with collision. */
export function emitSerpentineWalls(sink: GeometrySink, world: WorldSnapshot, axis: LawnAxis): number {
  let count = 0;
  const model = LAWN_SERPENTINE_WALL_MODEL;
  for (const line of world.lines) {
    if (!wallIsCentralSerpentine(line, axis)) continue;
    count += 1;
    const renderPoints = simplifySerpentineCenterline(line.points);
    const bodyWidth = Math.max(0.01, line.width);
    const copingWidth = bodyWidth + model.copingProjectionMeters * 2;
    pushJoinedWallRibbon(sink, renderPoints, bodyWidth, model.baseY, model.bodyTopY, BRICK, false);
    pushJoinedWallRibbon(sink, renderPoints, copingWidth, model.copingBaseY, model.copingTopY, BRICK_DARK, true);
  }
  return count;
}
