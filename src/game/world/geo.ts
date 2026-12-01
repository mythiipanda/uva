import type { Vec2 } from "@/types/world";

export function stripClosing(points: readonly Vec2[]): Vec2[] {
  if (points.length > 2) {
    const first = points[0];
    const last = points[points.length - 1];
    if (first && last && first[0] === last[0] && first[1] === last[1]) {
      return points.slice(0, -1) as Vec2[];
    }
  }
  return [...points];
}

export function signedArea(points: readonly Vec2[]): number {
  let area = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area / 2;
}

export function ensureCCW(points: readonly Vec2[]): Vec2[] {
  const open = stripClosing(points);
  return signedArea(open) < 0 ? open.reverse() : open;
}

export function polygonCentroid(points: readonly Vec2[]): Vec2 {
  let x = 0;
  let z = 0;
  for (const p of points) {
    x += p[0];
    z += p[1];
  }
  const n = Math.max(1, points.length);
  return [x / n, z / n];
}

export interface MajorAxis {
  dirX: number;
  dirZ: number;
  halfLength: number;
  halfWidth: number;
  center: Vec2;
}

export function majorAxis(points: readonly Vec2[]): MajorAxis {
  const center = polygonCentroid(points);
  let bestI = 0;
  let bestJ = 1;
  let bestD = -1;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]!;
    for (let j = i + 1; j < points.length; j += 1) {
      const b = points[j]!;
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const d = dx * dx + dz * dz;
      if (d > bestD) {
        bestD = d;
        bestI = i;
        bestJ = j;
      }
    }
  }
  const a = points[bestI]!;
  const b = points[bestJ]!;
  let dx = b[0] - a[0];
  let dz = b[1] - a[1];
  const len = Math.hypot(dx, dz) || 1;
  dx /= len;
  dz /= len;
  let minP = Infinity;
  let maxP = -Infinity;
  let maxW = 0;
  for (const p of points) {
    const rx = p[0] - center[0];
    const rz = p[1] - center[1];
    const proj = rx * dx + rz * dz;
    const side = rx * -dz + rz * dx;
    minP = Math.min(minP, proj);
    maxP = Math.max(maxP, proj);
    maxW = Math.max(maxW, Math.abs(side));
  }
  return { dirX: dx, dirZ: dz, halfLength: (maxP - minP) / 2, halfWidth: maxW, center };
}

export function pointInPolygon(x: number, z: number, points: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const a = points[i]!;
    const b = points[j]!;
    const crosses = a[1] > z !== b[1] > z;
    if (crosses && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) {
      inside = !inside;
    }
  }
  return inside;
}

export function closestPointOnSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): { x: number; z: number; d2: number } {
  const abx = bx - ax;
  const abz = bz - az;
  const len2 = abx * abx + abz * abz;
  let t = 0;
  if (len2 > 0) {
    t = ((px - ax) * abx + (pz - az) * abz) / len2;
    t = Math.max(0, Math.min(1, t));
  }
  const x = ax + abx * t;
  const z = az + abz * t;
  const dx = px - x;
  const dz = pz - z;
  return { x, z, d2: dx * dx + dz * dz };
}

export function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
