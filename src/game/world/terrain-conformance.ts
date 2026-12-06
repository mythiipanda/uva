import type { GeometrySink } from "../render/merge";
import type { TerrainSampler } from "./terrain-sampler";

export interface TerrainConformance {
  readonly sampler: TerrainSampler;
  readonly minimumClearance: number;
  readonly minimumTolerance: number;
  readonly maximumTolerance: number;
  readonly maximumLiftDeviation?: number | undefined;
  readonly maxDepth: number;
}

export interface TerrainConformanceOptions {
  /** Vertical clearance that should remain after worst-case triangle-interior error. */
  minimumClearance?: number;
  /** Refinement floor for surfaces with little or no nominal lift. */
  minimumTolerance?: number;
  /** Largest permitted terrain-conformance error, even for high-built surfaces. */
  maximumTolerance?: number;
  /** Optional bidirectional vertical-error budget for flush walking surfaces. */
  maximumLiftDeviation?: number;
  maxDepth?: number;
}

interface ConformanceVertex {
  x: number;
  z: number;
  h: number;
  r: number;
  g: number;
  b: number;
}

export interface TerrainConformanceInputVertex {
  x: number;
  z: number;
  r: number;
  g: number;
  b: number;
}

interface LatticeSpec {
  cellSize: number;
  originX: number;
  originZ: number;
}

interface SplitLine {
  a: number;
  b: number;
  c: number;
}

const DEFAULT_MINIMUM_CLEARANCE = 0.018;
const DEFAULT_MINIMUM_TOLERANCE = 0.012;
const DEFAULT_MAXIMUM_TOLERANCE = 0.072;
const DEFAULT_MAX_DEPTH = 256;
const POINT_EPSILON = 1e-7;

export function createTerrainConformance(
  sampler: TerrainSampler,
  options: TerrainConformanceOptions = {},
): TerrainConformance {
  return {
    sampler,
    minimumClearance: options.minimumClearance ?? DEFAULT_MINIMUM_CLEARANCE,
    minimumTolerance: options.minimumTolerance ?? DEFAULT_MINIMUM_TOLERANCE,
    maximumTolerance: options.maximumTolerance ?? DEFAULT_MAXIMUM_TOLERANCE,
    maximumLiftDeviation: options.maximumLiftDeviation,
    maxDepth: options.maxDepth ?? DEFAULT_MAX_DEPTH,
  };
}

function barycentric(
  a: ConformanceVertex,
  b: ConformanceVertex,
  c: ConformanceVertex,
  x: number,
  z: number,
): [number, number, number] | null {
  const denominator = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
  if (Math.abs(denominator) < 1e-10) return null;
  const wa = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / denominator;
  const wb = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / denominator;
  return [wa, wb, 1 - wa - wb];
}

function planeHeight(
  a: ConformanceVertex,
  b: ConformanceVertex,
  c: ConformanceVertex,
  x: number,
  z: number,
): number {
  const weights = barycentric(a, b, c, x, z);
  if (!weights) return Math.max(a.h, b.h, c.h);
  return weights[0] * a.h + weights[1] * b.h + weights[2] * c.h;
}

function pointInsideTriangle(
  x: number,
  z: number,
  a: ConformanceVertex,
  b: ConformanceVertex,
  c: ConformanceVertex,
): boolean {
  const weights = barycentric(a, b, c, x, z);
  return weights !== null && weights[0] >= -POINT_EPSILON && weights[1] >= -POINT_EPSILON && weights[2] >= -POINT_EPSILON;
}

function usableInnerLattice(sampler: TerrainSampler): LatticeSpec | null {
  const outer = sampler.terrain;
  const inner = outer?.inner;
  if (!outer || !inner || inner.cellSize <= 0) return null;
  const probeX = inner.originX + inner.cellSize / 2;
  const probeZ = inner.originZ + inner.cellSize / 2;
  if (sampler.cellSizeAt(probeX, probeZ) !== inner.cellSize) return null;
  return {
    cellSize: inner.cellSize,
    originX: inner.originX,
    originZ: inner.originZ,
  };
}

function latticeForTriangle(
  sampler: TerrainSampler,
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number,
): LatticeSpec | null {
  const outer = sampler.terrain;
  if (!outer) return null;
  const inner = usableInnerLattice(sampler);
  if (inner && outer.inner) {
    const innerMaxX = outer.inner.originX + (outer.inner.cols - 1) * outer.inner.cellSize;
    const innerMaxZ = outer.inner.originZ + (outer.inner.rows - 1) * outer.inner.cellSize;
    const intersectsInner = minX <= innerMaxX && maxX >= outer.inner.originX && minZ <= innerMaxZ && maxZ >= outer.inner.originZ;
    if (intersectsInner) return inner;
  }
  return {
    cellSize: outer.cellSize,
    originX: outer.originX,
    originZ: outer.originZ,
  };
}

function pushIntersectionCandidate(
  out: Array<[number, number]>,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  t: number,
): void {
  if (t <= POINT_EPSILON || t >= 1 - POINT_EPSILON) return;
  out.push([ax + (bx - ax) * t, az + (bz - az) * t]);
}

function appendEdgeLatticeIntersections(
  out: Array<[number, number]>,
  a: ConformanceVertex,
  b: ConformanceVertex,
  lattice: LatticeSpec,
): void {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const firstX = Math.ceil((minX - lattice.originX) / lattice.cellSize);
  const lastX = Math.floor((maxX - lattice.originX) / lattice.cellSize);
  for (let gx = firstX; gx <= lastX; gx += 1) {
    const x = lattice.originX + gx * lattice.cellSize;
    if (Math.abs(b.x - a.x) > 1e-10) pushIntersectionCandidate(out, a.x, a.z, b.x, b.z, (x - a.x) / (b.x - a.x));
  }

  const minZ = Math.min(a.z, b.z);
  const maxZ = Math.max(a.z, b.z);
  const firstZ = Math.ceil((minZ - lattice.originZ) / lattice.cellSize);
  const lastZ = Math.floor((maxZ - lattice.originZ) / lattice.cellSize);
  for (let gz = firstZ; gz <= lastZ; gz += 1) {
    const z = lattice.originZ + gz * lattice.cellSize;
    if (Math.abs(b.z - a.z) > 1e-10) pushIntersectionCandidate(out, a.x, a.z, b.x, b.z, (z - a.z) / (b.z - a.z));
  }

  const diagonalOrigin = lattice.originX + lattice.originZ;
  const sa = a.x + a.z;
  const sb = b.x + b.z;
  const minS = Math.min(sa, sb);
  const maxS = Math.max(sa, sb);
  const firstS = Math.ceil((minS - diagonalOrigin) / lattice.cellSize);
  const lastS = Math.floor((maxS - diagonalOrigin) / lattice.cellSize);
  for (let diagonal = firstS; diagonal <= lastS; diagonal += 1) {
    const sum = diagonalOrigin + diagonal * lattice.cellSize;
    if (Math.abs(sb - sa) > 1e-10) pushIntersectionCandidate(out, a.x, a.z, b.x, b.z, (sum - sa) / (sb - sa));
  }
}

function triangleLatticeCandidates(
  a: ConformanceVertex,
  b: ConformanceVertex,
  c: ConformanceVertex,
  lattice: LatticeSpec,
): Array<[number, number]> {
  const minZ = Math.min(a.z, b.z, c.z);
  const maxZ = Math.max(a.z, b.z, c.z);
  const candidates: Array<[number, number]> = [];
  const firstZ = Math.floor((minZ - lattice.originZ) / lattice.cellSize) - 1;
  const lastZ = Math.ceil((maxZ - lattice.originZ) / lattice.cellSize) + 1;
  const edges: Array<[ConformanceVertex, ConformanceVertex]> = [[a, b], [b, c], [c, a]];
  for (let gz = firstZ; gz <= lastZ; gz += 1) {
    const z = lattice.originZ + gz * lattice.cellSize;
    if (z < minZ - POINT_EPSILON || z > maxZ + POINT_EPSILON) continue;
    const rowXs: number[] = [];
    for (const [p, q] of edges) {
      const dz = q.z - p.z;
      if (Math.abs(dz) < 1e-10) continue;
      const t = (z - p.z) / dz;
      if (t >= -POINT_EPSILON && t <= 1 + POINT_EPSILON) rowXs.push(p.x + (q.x - p.x) * t);
    }
    if (rowXs.length === 0) continue;
    const rowMinX = Math.min(...rowXs);
    const rowMaxX = Math.max(...rowXs);
    const firstX = Math.ceil((rowMinX - lattice.originX) / lattice.cellSize - POINT_EPSILON);
    const lastX = Math.floor((rowMaxX - lattice.originX) / lattice.cellSize + POINT_EPSILON);
    for (let gx = firstX; gx <= lastX; gx += 1) {
      const x = lattice.originX + gx * lattice.cellSize;
      if (pointInsideTriangle(x, z, a, b, c)) candidates.push([x, z]);
    }
  }
  appendEdgeLatticeIntersections(candidates, a, b, lattice);
  appendEdgeLatticeIntersections(candidates, b, c, lattice);
  appendEdgeLatticeIntersections(candidates, c, a, lattice);
  candidates.push(
    [(a.x + b.x) / 2, (a.z + b.z) / 2],
    [(b.x + c.x) / 2, (b.z + c.z) / 2],
    [(c.x + a.x) / 2, (c.z + a.z) / 2],
    [(a.x + b.x + c.x) / 3, (a.z + b.z + c.z) / 3],
  );
  return candidates;
}

function lineValue(line: SplitLine, x: number, z: number): number {
  return line.a * x + line.b * z - line.c;
}

function strictlyCrosses(line: SplitLine, a: ConformanceVertex, b: ConformanceVertex, c: ConformanceVertex): boolean {
  const values = [lineValue(line, a.x, a.z), lineValue(line, b.x, b.z), lineValue(line, c.x, c.z)];
  return Math.max(...values) > POINT_EPSILON && Math.min(...values) < -POINT_EPSILON;
}

function crossingLatticeLines(
  a: ConformanceVertex,
  b: ConformanceVertex,
  c: ConformanceVertex,
  lattice: LatticeSpec,
): SplitLine[] {
  const lines: SplitLine[] = [];
  const minX = Math.min(a.x, b.x, c.x);
  const maxX = Math.max(a.x, b.x, c.x);
  const firstX = Math.ceil((minX - lattice.originX) / lattice.cellSize);
  const lastX = Math.floor((maxX - lattice.originX) / lattice.cellSize);
  for (let gx = firstX; gx <= lastX; gx += 1) {
    const line = { a: 1, b: 0, c: lattice.originX + gx * lattice.cellSize };
    if (strictlyCrosses(line, a, b, c)) lines.push(line);
  }

  const minZ = Math.min(a.z, b.z, c.z);
  const maxZ = Math.max(a.z, b.z, c.z);
  const firstZ = Math.ceil((minZ - lattice.originZ) / lattice.cellSize);
  const lastZ = Math.floor((maxZ - lattice.originZ) / lattice.cellSize);
  for (let gz = firstZ; gz <= lastZ; gz += 1) {
    const line = { a: 0, b: 1, c: lattice.originZ + gz * lattice.cellSize };
    if (strictlyCrosses(line, a, b, c)) lines.push(line);
  }

  const diagonalOrigin = lattice.originX + lattice.originZ;
  const sums = [a.x + a.z, b.x + b.z, c.x + c.z];
  const firstS = Math.ceil((Math.min(...sums) - diagonalOrigin) / lattice.cellSize);
  const lastS = Math.floor((Math.max(...sums) - diagonalOrigin) / lattice.cellSize);
  for (let diagonal = firstS; diagonal <= lastS; diagonal += 1) {
    const line = { a: 1, b: 1, c: diagonalOrigin + diagonal * lattice.cellSize };
    if (strictlyCrosses(line, a, b, c)) lines.push(line);
  }
  return lines;
}

function clipPolygon(
  polygon: readonly ConformanceVertex[],
  line: SplitLine,
  positive: boolean,
  sample: (x: number, z: number) => number,
): ConformanceVertex[] {
  const clipped: ConformanceVertex[] = [];
  for (let i = 0; i < polygon.length; i += 1) {
    const current = polygon[i]!;
    const next = polygon[(i + 1) % polygon.length]!;
    const currentValue = lineValue(line, current.x, current.z);
    const nextValue = lineValue(line, next.x, next.z);
    const currentInside = positive ? currentValue >= -POINT_EPSILON : currentValue <= POINT_EPSILON;
    if (currentInside) clipped.push(current);
    const crosses = (currentValue > POINT_EPSILON && nextValue < -POINT_EPSILON) || (currentValue < -POINT_EPSILON && nextValue > POINT_EPSILON);
    if (!crosses) continue;
    const t = currentValue / (currentValue - nextValue);
    const x = current.x + (next.x - current.x) * t;
    const z = current.z + (next.z - current.z) * t;
    clipped.push({
      x,
      z,
      h: sample(x, z),
      r: current.r + (next.r - current.r) * t,
      g: current.g + (next.g - current.g) * t,
      b: current.b + (next.b - current.b) * t,
    });
  }
  return clipped;
}

function fanTriangulate(polygon: readonly ConformanceVertex[]): Array<[ConformanceVertex, ConformanceVertex, ConformanceVertex]> {
  const triangles: Array<[ConformanceVertex, ConformanceVertex, ConformanceVertex]> = [];
  for (let i = 1; i + 1 < polygon.length; i += 1) {
    triangles.push([polygon[0]!, polygon[i]!, polygon[i + 1]!]);
  }
  return triangles;
}

function splitTriangle(
  a: ConformanceVertex,
  b: ConformanceVertex,
  c: ConformanceVertex,
  line: SplitLine,
  sample: (x: number, z: number) => number,
): Array<[ConformanceVertex, ConformanceVertex, ConformanceVertex]> {
  const triangle = [a, b, c];
  return [
    ...fanTriangulate(clipPolygon(triangle, line, true, sample)),
    ...fanTriangulate(clipPolygon(triangle, line, false, sample)),
  ];
}

/**
 * Emits an upward-facing horizontal triangle, refining it along the same grid,
 * horizontal, and anti-diagonal seams used by the authoritative triangulated
 * terrain sampler. Splitting exactly on those seams avoids the slow/nonterminating
 * approximation caused by midpoint-only refinement across piecewise-linear terrain.
 *
 * The emitted positions intentionally keep the original constant `y`; callers
 * in the terrain builder displace every vertex with `sampleHeight` afterwards.
 */
export function pushTerrainConformingHorizontalTriangle(
  sink: GeometrySink,
  av: TerrainConformanceInputVertex,
  bv: TerrainConformanceInputVertex,
  cv: TerrainConformanceInputVertex,
  y: number,
  conformance: TerrainConformance,
): void {
  const sample = conformance.sampler.sampleHeight;
  const abx = bv.x - av.x;
  const abz = bv.z - av.z;
  const acx = cv.x - av.x;
  const acz = cv.z - av.z;
  const upward = abz * acx - abx * acz >= 0;
  const bvUp = upward ? bv : cv;
  const cvUp = upward ? cv : bv;
  const a: ConformanceVertex = { ...av, h: sample(av.x, av.z) };
  const b: ConformanceVertex = { ...bvUp, h: sample(bvUp.x, bvUp.z) };
  const c: ConformanceVertex = { ...cvUp, h: sample(cvUp.x, cvUp.z) };
  const sampleCache = new Map<string, number>();
  const sampleCached = (x: number, z: number): number => {
    const key = `${Math.round(x * 1000000)},${Math.round(z * 1000000)}`;
    const cached = sampleCache.get(key);
    if (cached !== undefined) return cached;
    const height = conformance.sampler.sampleHeight(x, z);
    sampleCache.set(key, height);
    return height;
  };
  const clearanceTolerance = Math.min(
    conformance.maximumTolerance,
    Math.max(conformance.minimumTolerance, y - conformance.minimumClearance),
  );
  const tolerance = Math.min(clearanceTolerance, conformance.maximumLiftDeviation ?? clearanceTolerance);

  const terrainError = (ta: ConformanceVertex, tb: ConformanceVertex, tc: ConformanceVertex): { error: number; x: number; z: number } => {
    const lattice = latticeForTriangle(
      conformance.sampler,
      Math.min(ta.x, tb.x, tc.x),
      Math.min(ta.z, tb.z, tc.z),
      Math.max(ta.x, tb.x, tc.x),
      Math.max(ta.z, tb.z, tc.z),
    );
    const centroidX = (ta.x + tb.x + tc.x) / 3;
    const centroidZ = (ta.z + tb.z + tc.z) / 3;
    if (!lattice) return { error: 0, x: centroidX, z: centroidZ };
    let worst = 0;
    let worstX = centroidX;
    let worstZ = centroidZ;
    const seen = new Set<string>();
    for (const [x, z] of triangleLatticeCandidates(ta, tb, tc, lattice)) {
      const key = `${Math.round(x * 1000000)},${Math.round(z * 1000000)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const signedError = sampleCached(x, z) - planeHeight(ta, tb, tc, x, z);
      const error = conformance.maximumLiftDeviation === undefined ? signedError : Math.abs(signedError);
      if (error > worst) {
        worst = error;
        worstX = x;
        worstZ = z;
      }
    }
    return { error: worst, x: worstX, z: worstZ };
  };

  const emit = (ta: ConformanceVertex, tb: ConformanceVertex, tc: ConformanceVertex): void => {
    const abx = tb.x - ta.x;
    const abz = tb.z - ta.z;
    const acx = tc.x - ta.x;
    const acz = tc.z - ta.z;
    if (Math.abs(abz * acx - abx * acz) < 1e-9) return;
    sink.positions.push(ta.x, y, ta.z, tb.x, y, tb.z, tc.x, y, tc.z);
    sink.normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    sink.colors.push(ta.r, ta.g, ta.b, tb.r, tb.g, tb.b, tc.r, tc.g, tc.b);
    sink.triangleCount += 1;
  };

  const refine = (ta: ConformanceVertex, tb: ConformanceVertex, tc: ConformanceVertex, depth: number): void => {
    const longest = Math.max(
      Math.hypot(tb.x - ta.x, tb.z - ta.z),
      Math.hypot(tc.x - tb.x, tc.z - tb.z),
      Math.hypot(ta.x - tc.x, ta.z - tc.z),
    );
    if (longest < 1e-7) return;
    const worst = terrainError(ta, tb, tc);
    if (worst.error <= tolerance || depth >= conformance.maxDepth) {
      emit(ta, tb, tc);
      return;
    }

    const lattice = latticeForTriangle(
      conformance.sampler,
      Math.min(ta.x, tb.x, tc.x),
      Math.min(ta.z, tb.z, tc.z),
      Math.max(ta.x, tb.x, tc.x),
      Math.max(ta.z, tb.z, tc.z),
    );
    const lines = lattice ? crossingLatticeLines(ta, tb, tc, lattice) : [];
    if (lines.length === 0) {
      emit(ta, tb, tc);
      return;
    }
    let split = lines[0]!;
    let splitDistance = Infinity;
    for (const line of lines) {
      const distance = Math.abs(lineValue(line, worst.x, worst.z)) / Math.hypot(line.a, line.b);
      if (distance < splitDistance) {
        splitDistance = distance;
        split = line;
      }
    }
    const pieces = splitTriangle(ta, tb, tc, split, sampleCached);
    if (pieces.length < 2) {
      emit(ta, tb, tc);
      return;
    }
    for (const [pa, pb, pc] of pieces) refine(pa, pb, pc, depth + 1);
  };

  refine(a, b, c, 0);
}
