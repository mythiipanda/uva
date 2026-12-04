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

export function outsetRing(points: readonly Vec2[], outset: number): Vec2[] {
  const ring = ensureCCW(points);
  if (outset === 0 || ring.length < 3) return [...ring];
  const out: Vec2[] = [];
  for (let i = 0; i < ring.length; i += 1) {
    const previous = ring[(i - 1 + ring.length) % ring.length]!;
    const point = ring[i]!;
    const next = ring[(i + 1) % ring.length]!;
    const inX = point[0] - previous[0];
    const inZ = point[1] - previous[1];
    const outX = next[0] - point[0];
    const outZ = next[1] - point[1];
    const inLength = Math.hypot(inX, inZ);
    const outLength = Math.hypot(outX, outZ);
    const inNormalX = inLength > 1e-8 ? inZ / inLength : 0;
    const inNormalZ = inLength > 1e-8 ? -inX / inLength : 0;
    const outNormalX = outLength > 1e-8 ? outZ / outLength : 0;
    const outNormalZ = outLength > 1e-8 ? -outX / outLength : 0;
    const sumX = inNormalX + outNormalX;
    const sumZ = inNormalZ + outNormalZ;
    if (Math.hypot(sumX, sumZ) < 1e-8) {
      out.push(point);
      continue;
    }
    const dot = inNormalX * outNormalX + inNormalZ * outNormalZ;
    const scale = outset / Math.max(0.34, 1 + dot);
    let offsetX = sumX * scale;
    let offsetZ = sumZ * scale;
    const offsetLength = Math.hypot(offsetX, offsetZ);
    const maxOffset = Math.abs(outset) * 1.65;
    if (offsetLength > maxOffset) {
      offsetX *= maxOffset / offsetLength;
      offsetZ *= maxOffset / offsetLength;
    }
    out.push([point[0] + offsetX, point[1] + offsetZ]);
  }
  return out;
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
  let xx = 0;
  let xz = 0;
  let zz = 0;
  for (const p of points) {
    const rx = p[0] - center[0];
    const rz = p[1] - center[1];
    xx += rx * rx;
    xz += rx * rz;
    zz += rz * rz;
  }
  const theta = Math.atan2(2 * xz, xx - zz) / 2;
  let dx = Math.cos(theta);
  let dz = Math.sin(theta);
  if (!Number.isFinite(dx) || !Number.isFinite(dz) || (Math.abs(dx) < 1e-8 && Math.abs(dz) < 1e-8)) {
    dx = 1;
    dz = 0;
  }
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

function rdpOpen(points: readonly Vec2[], eps2: number): Vec2[] {
  const n = points.length;
  if (n <= 2) return [...points];
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    const a = points[first]!;
    const b = points[last]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len2 = dx * dx + dz * dz;
    let maxD2 = -1;
    let maxI = -1;
    for (let i = first + 1; i < last; i += 1) {
      const p = points[i]!;
      let d2: number;
      if (len2 < 1e-12) {
        const ox = p[0] - a[0];
        const oz = p[1] - a[1];
        d2 = ox * ox + oz * oz;
      } else {
        const cross = (p[0] - a[0]) * dz - (p[1] - a[1]) * dx;
        d2 = (cross * cross) / len2;
      }
      if (d2 > maxD2) {
        maxD2 = d2;
        maxI = i;
      }
    }
    if (maxI > 0 && maxD2 > eps2) {
      keep[maxI] = 1;
      stack.push([first, maxI], [maxI, last]);
    }
  }
  const out: Vec2[] = [];
  for (let i = 0; i < n; i += 1) {
    if (keep[i]) out.push(points[i]!);
  }
  return out;
}

export function simplifyPolyline(points: readonly Vec2[], epsilon: number): Vec2[] {
  if (points.length <= 2 || epsilon <= 0) return [...points];
  return rdpOpen(points, epsilon * epsilon);
}

export function simplifyRing(points: readonly Vec2[], epsilon: number): Vec2[] {
  const open = stripClosing(points);
  if (open.length <= 4 || epsilon <= 0) return open;
  const [cx, cz] = polygonCentroid(open);
  let aIdx = 0;
  let dA = -1;
  for (let i = 0; i < open.length; i += 1) {
    const dx = open[i]![0] - cx;
    const dz = open[i]![1] - cz;
    const d = dx * dx + dz * dz;
    if (d > dA) {
      dA = d;
      aIdx = i;
    }
  }
  const a = open[aIdx]!;
  let bIdx = 0;
  let dB = -1;
  for (let i = 0; i < open.length; i += 1) {
    if (i === aIdx) continue;
    const dx = open[i]![0] - a[0];
    const dz = open[i]![1] - a[1];
    const d = dx * dx + dz * dz;
    if (d > dB) {
      dB = d;
      bIdx = i;
    }
  }
  const lo = Math.min(aIdx, bIdx);
  const hi = Math.max(aIdx, bIdx);
  const arc1 = open.slice(lo, hi + 1);
  const arc2 = [...open.slice(hi), ...open.slice(0, lo + 1)];
  const s1 = rdpOpen(arc1, epsilon * epsilon);
  const s2 = rdpOpen(arc2, epsilon * epsilon);
  const out = [...s1.slice(0, -1), ...s2.slice(0, -1)];
  return out.length >= 3 ? out : open;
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

export function appendRingCrossings(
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

export function ringDistance(x: number, z: number, ring: readonly Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    best = Math.min(best, closestPointOnSegment(x, z, a[0], a[1], b[0], b[1]).d2);
  }
  return Math.sqrt(best);
}

export function polygonDistance(x: number, z: number, points: readonly Vec2[], holes: readonly Vec2[][] = []): number {
  for (const hole of holes) {
    if (pointInPolygon(x, z, hole)) return ringDistance(x, z, hole);
  }
  if (pointInPolygon(x, z, points)) return 0;
  return ringDistance(x, z, points);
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

/** Deterministic 2D integer-lattice hash returning [0, 1). */
export function hashGrid(ix: number, iz: number): number {
  let h = Math.imul(ix | 0, 0x27d4eb2f) ^ Math.imul(iz | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth value noise on a unit grid; scale inputs for wavelength control. */
export function valueNoise2(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = hashGrid(ix, iz);
  const b = hashGrid(ix + 1, iz);
  const c = hashGrid(ix, iz + 1);
  const d = hashGrid(ix + 1, iz + 1);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}
