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

interface LatticeInfo {
  readonly outer: LatticeSpec;
  readonly inner: LatticeSpec | null;
  readonly innerMinX: number;
  readonly innerMinZ: number;
  readonly innerMaxX: number;
  readonly innerMaxZ: number;
}

const latticeInfoCache = new WeakMap<TerrainSampler, LatticeInfo | null>();

function latticeInfoFor(sampler: TerrainSampler): LatticeInfo | null {
  const cached = latticeInfoCache.get(sampler);
  if (cached !== undefined) return cached;
  const outer = sampler.terrain;
  if (!outer) {
    latticeInfoCache.set(sampler, null);
    return null;
  }
  let inner: LatticeSpec | null = null;
  let innerMinX = 0;
  let innerMinZ = 0;
  let innerMaxX = 0;
  let innerMaxZ = 0;
  const innerGrid = outer.inner;
  if (innerGrid && innerGrid.cellSize > 0) {
    const probeX = innerGrid.originX + innerGrid.cellSize / 2;
    const probeZ = innerGrid.originZ + innerGrid.cellSize / 2;
    if (sampler.cellSizeAt(probeX, probeZ) === innerGrid.cellSize) {
      inner = {
        cellSize: innerGrid.cellSize,
        originX: innerGrid.originX,
        originZ: innerGrid.originZ,
      };
      innerMinX = innerGrid.originX;
      innerMinZ = innerGrid.originZ;
      innerMaxX = innerGrid.originX + (innerGrid.cols - 1) * innerGrid.cellSize;
      innerMaxZ = innerGrid.originZ + (innerGrid.rows - 1) * innerGrid.cellSize;
    }
  }
  const info: LatticeInfo = {
    outer: {
      cellSize: outer.cellSize,
      originX: outer.originX,
      originZ: outer.originZ,
    },
    inner,
    innerMinX,
    innerMinZ,
    innerMaxX,
    innerMaxZ,
  };
  latticeInfoCache.set(sampler, info);
  return info;
}

function latticeForTriangle(
  info: LatticeInfo | null,
  minX: number,
  minZ: number,
  maxX: number,
  maxZ: number,
): LatticeSpec | null {
  if (!info) return null;
  if (
    info.inner &&
    minX <= info.innerMaxX &&
    maxX >= info.innerMinX &&
    minZ <= info.innerMaxZ &&
    maxZ >= info.innerMinZ
  ) {
    return info.inner;
  }
  return info.outer;
}

function sameLattice(a: LatticeSpec | null, b: LatticeSpec | null): boolean {
  return a === b || (a !== null && b !== null && a.cellSize === b.cellSize && a.originX === b.originX && a.originZ === b.originZ);
}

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

function lineValue(line: SplitLine, x: number, z: number): number {
  return line.a * x + line.b * z - line.c;
}

function strictlyCrosses(line: SplitLine, a: ConformanceVertex, b: ConformanceVertex, c: ConformanceVertex): boolean {
  const va = lineValue(line, a.x, a.z);
  const vb = lineValue(line, b.x, b.z);
  const vc = lineValue(line, c.x, c.z);
  return Math.max(va, vb, vc) > POINT_EPSILON && Math.min(va, vb, vc) < -POINT_EPSILON;
}

interface LatticeLineCache {
  readonly vertical: Map<number, SplitLine>;
  readonly horizontal: Map<number, SplitLine>;
  readonly diagonal: Map<number, SplitLine>;
}

const latticeLineCaches = new WeakMap<LatticeSpec, LatticeLineCache>();

function cachedLatticeLine(lattice: LatticeSpec, orientation: keyof LatticeLineCache, index: number, c: number): SplitLine {
  let cache = latticeLineCaches.get(lattice);
  if (!cache) {
    cache = { vertical: new Map(), horizontal: new Map(), diagonal: new Map() };
    latticeLineCaches.set(lattice, cache);
  }
  const oriented = cache[orientation];
  const cached = oriented.get(index);
  if (cached) return cached;
  const line = orientation === "vertical"
    ? { a: 1, b: 0, c }
    : orientation === "horizontal"
      ? { a: 0, b: 1, c }
      : { a: 1, b: 1, c };
  oriented.set(index, line);
  return line;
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
    const line = cachedLatticeLine(lattice, "vertical", gx, lattice.originX + gx * lattice.cellSize);
    if (strictlyCrosses(line, a, b, c)) lines.push(line);
  }

  const minZ = Math.min(a.z, b.z, c.z);
  const maxZ = Math.max(a.z, b.z, c.z);
  const firstZ = Math.ceil((minZ - lattice.originZ) / lattice.cellSize);
  const lastZ = Math.floor((maxZ - lattice.originZ) / lattice.cellSize);
  for (let gz = firstZ; gz <= lastZ; gz += 1) {
    const line = cachedLatticeLine(lattice, "horizontal", gz, lattice.originZ + gz * lattice.cellSize);
    if (strictlyCrosses(line, a, b, c)) lines.push(line);
  }

  const diagonalOrigin = lattice.originX + lattice.originZ;
  const sumA = a.x + a.z;
  const sumB = b.x + b.z;
  const sumC = c.x + c.z;
  const firstS = Math.ceil((Math.min(sumA, sumB, sumC) - diagonalOrigin) / lattice.cellSize);
  const lastS = Math.floor((Math.max(sumA, sumB, sumC) - diagonalOrigin) / lattice.cellSize);
  for (let diagonal = firstS; diagonal <= lastS; diagonal += 1) {
    const line = cachedLatticeLine(lattice, "diagonal", diagonal, diagonalOrigin + diagonal * lattice.cellSize);
    if (strictlyCrosses(line, a, b, c)) lines.push(line);
  }
  return lines;
}

class QuantizedPairSeen {
  private keysX = new Float64Array(32);
  private keysZ = new Float64Array(32);
  private stamps = new Uint32Array(32);
  private capacity = 32;
  private epoch = 1;
  private size = 0;

  clear(): void {
    this.epoch += 1;
    this.size = 0;
    if (this.epoch !== 0) return;
    this.stamps.fill(0);
    this.epoch = 1;
  }

  private hash(qx: number, qz: number): number {
    const xLow = qx | 0;
    const zLow = qz | 0;
    const xHigh = Math.floor(qx / 4294967296) | 0;
    const zHigh = Math.floor(qz / 4294967296) | 0;
    let hash = Math.imul(xLow, 0x9e3779b1) ^ Math.imul(zLow, 0x85ebca6b) ^ Math.imul(xHigh, 0xc2b2ae35) ^ Math.imul(zHigh, 0x27d4eb2f);
    hash ^= hash >>> 16;
    return hash >>> 0;
  }

  private insertInto(keysX: Float64Array, keysZ: Float64Array, stamps: Uint32Array, capacity: number, epoch: number, qx: number, qz: number): void {
    const mask = capacity - 1;
    let slot = this.hash(qx, qz) & mask;
    while (stamps[slot] === epoch) slot = (slot + 1) & mask;
    stamps[slot] = epoch;
    keysX[slot] = qx;
    keysZ[slot] = qz;
  }

  private grow(): void {
    const oldKeysX = this.keysX;
    const oldKeysZ = this.keysZ;
    const oldStamps = this.stamps;
    const oldCapacity = this.capacity;
    const epoch = this.epoch;
    this.capacity *= 2;
    this.keysX = new Float64Array(this.capacity);
    this.keysZ = new Float64Array(this.capacity);
    this.stamps = new Uint32Array(this.capacity);
    for (let slot = 0; slot < oldCapacity; slot += 1) {
      if (oldStamps[slot] === epoch) this.insertInto(this.keysX, this.keysZ, this.stamps, this.capacity, epoch, oldKeysX[slot]!, oldKeysZ[slot]!);
    }
  }

  hasOrAdd(qx: number, qz: number): boolean {
    if ((this.size + 1) * 4 > this.capacity * 3) this.grow();
    const mask = this.capacity - 1;
    let slot = this.hash(qx, qz) & mask;
    while (this.stamps[slot] === this.epoch) {
      if (this.keysX[slot] === qx && this.keysZ[slot] === qz) return true;
      slot = (slot + 1) & mask;
    }
    this.stamps[slot] = this.epoch;
    this.keysX[slot] = qx;
    this.keysZ[slot] = qz;
    this.size += 1;
    return false;
  }
}

const candidateSeen = new QuantizedPairSeen();

interface ErrorResult {
  error: number;
  x: number;
  z: number;
}

interface RefinementContext {
  readonly sink: GeometrySink;
  readonly conformance: TerrainConformance;
  readonly latticeInfo: LatticeInfo | null;
  readonly sample: (x: number, z: number) => number;
  readonly y: number;
  readonly tolerance: number;
  readonly errorResult: ErrorResult;
}

function evaluateCandidate(
  context: RefinementContext,
  a: ConformanceVertex,
  b: ConformanceVertex,
  c: ConformanceVertex,
  denominator: number,
  fallbackPlane: number,
  planeScaleX: number,
  planeScaleZ: number,
  x: number,
  z: number,
  requireInside: boolean,
): void {
  // Preserve the original rounded duplicate-candidate semantics without
  // allocating coordinate strings. Numeric quantized pairs are exactly
  // equivalent to the old `${qx},${qz}` keys for these in-range integers.
  const quantizedX = Math.round(x * 1000000);
  const quantizedZ = Math.round(z * 1000000);
  if (candidateSeen.hasOrAdd(quantizedX, quantizedZ)) return;
  let plane: number;
  if (Math.abs(denominator) < 1e-10) {
    if (requireInside) return;
    plane = fallbackPlane;
  } else if (!requireInside) {
    // Seam/edge probes do not need a point-in-triangle test. Evaluating the
    // same interpolating plane in center-relative coefficient form avoids
    // three barycentric divisions for every one of those probes (the dominant
    // candidate class in production refinement).
    plane = a.h + planeScaleX * (x - a.x) + planeScaleZ * (z - a.z);
  } else {
    const wa = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / denominator;
    const wb = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / denominator;
    const wc = 1 - wa - wb;
    if (wa < -POINT_EPSILON || wb < -POINT_EPSILON || wc < -POINT_EPSILON) return;
    plane = wa * a.h + wb * b.h + wc * c.h;
  }
  const signedError = context.sample(x, z) - plane;
  const error = context.conformance.maximumLiftDeviation === undefined ? signedError : Math.abs(signedError);
  const result = context.errorResult;
  if (error > result.error) {
    result.error = error;
    result.x = x;
    result.z = z;
  }
}

function evaluateEdgeLatticeIntersections(
  context: RefinementContext,
  a: ConformanceVertex,
  b: ConformanceVertex,
  c: ConformanceVertex,
  p: ConformanceVertex,
  q: ConformanceVertex,
  lattice: LatticeSpec,
  denominator: number,
  fallbackPlane: number,
  planeScaleX: number,
  planeScaleZ: number,
): void {
  const minX = Math.min(p.x, q.x);
  const maxX = Math.max(p.x, q.x);
  const firstX = Math.ceil((minX - lattice.originX) / lattice.cellSize);
  const lastX = Math.floor((maxX - lattice.originX) / lattice.cellSize);
  for (let gx = firstX; gx <= lastX; gx += 1) {
    const x = lattice.originX + gx * lattice.cellSize;
    if (Math.abs(q.x - p.x) <= 1e-10) continue;
    const t = (x - p.x) / (q.x - p.x);
    if (t <= POINT_EPSILON || t >= 1 - POINT_EPSILON) continue;
    evaluateCandidate(context, a, b, c, denominator, fallbackPlane, planeScaleX, planeScaleZ, x, p.z + (q.z - p.z) * t, false);
  }

  const minZ = Math.min(p.z, q.z);
  const maxZ = Math.max(p.z, q.z);
  const firstZ = Math.ceil((minZ - lattice.originZ) / lattice.cellSize);
  const lastZ = Math.floor((maxZ - lattice.originZ) / lattice.cellSize);
  for (let gz = firstZ; gz <= lastZ; gz += 1) {
    const z = lattice.originZ + gz * lattice.cellSize;
    if (Math.abs(q.z - p.z) <= 1e-10) continue;
    const t = (z - p.z) / (q.z - p.z);
    if (t <= POINT_EPSILON || t >= 1 - POINT_EPSILON) continue;
    evaluateCandidate(context, a, b, c, denominator, fallbackPlane, planeScaleX, planeScaleZ, p.x + (q.x - p.x) * t, z, false);
  }

  const diagonalOrigin = lattice.originX + lattice.originZ;
  const sp = p.x + p.z;
  const sq = q.x + q.z;
  const minS = Math.min(sp, sq);
  const maxS = Math.max(sp, sq);
  const firstS = Math.ceil((minS - diagonalOrigin) / lattice.cellSize);
  const lastS = Math.floor((maxS - diagonalOrigin) / lattice.cellSize);
  for (let diagonal = firstS; diagonal <= lastS; diagonal += 1) {
    const sum = diagonalOrigin + diagonal * lattice.cellSize;
    if (Math.abs(sq - sp) <= 1e-10) continue;
    const t = (sum - sp) / (sq - sp);
    if (t <= POINT_EPSILON || t >= 1 - POINT_EPSILON) continue;
    evaluateCandidate(context, a, b, c, denominator, fallbackPlane, planeScaleX, planeScaleZ, p.x + (q.x - p.x) * t, p.z + (q.z - p.z) * t, false);
  }
}

function computeTerrainError(
  context: RefinementContext,
  a: ConformanceVertex,
  b: ConformanceVertex,
  c: ConformanceVertex,
  lattice: LatticeSpec | null,
): ErrorResult {
  const result = context.errorResult;
  const centroidX = (a.x + b.x + c.x) / 3;
  const centroidZ = (a.z + b.z + c.z) / 3;
  candidateSeen.clear();
  result.error = 0;
  result.x = centroidX;
  result.z = centroidZ;
  if (!lattice) return result;

  const denominator = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
  const fallbackPlane = Math.max(a.h, b.h, c.h);
  const abx = b.x - a.x;
  const abz = b.z - a.z;
  const acx = c.x - a.x;
  const acz = c.z - a.z;
  const planeDenominator = abx * acz - abz * acx;
  let planeScaleX = 0;
  let planeScaleZ = 0;
  if (Math.abs(planeDenominator) >= 1e-10) {
    const abHeight = b.h - a.h;
    const acHeight = c.h - a.h;
    planeScaleX = (abHeight * acz - abz * acHeight) / planeDenominator;
    planeScaleZ = (abx * acHeight - abHeight * acx) / planeDenominator;
  }

  // Scan lattice vertices row-by-row in the same order as the original
  // candidate generator, but evaluate them inline. This avoids allocating
  // thousands of [x,z] tuples, row arrays, edge arrays, barycentric tuples,
  // and duplicate-key strings for every recursive node.
  const minZ = Math.min(a.z, b.z, c.z);
  const maxZ = Math.max(a.z, b.z, c.z);
  const firstZ = Math.floor((minZ - lattice.originZ) / lattice.cellSize) - 1;
  const lastZ = Math.ceil((maxZ - lattice.originZ) / lattice.cellSize) + 1;
  for (let gz = firstZ; gz <= lastZ; gz += 1) {
    const z = lattice.originZ + gz * lattice.cellSize;
    if (z < minZ - POINT_EPSILON || z > maxZ + POINT_EPSILON) continue;
    let rowMinX = Infinity;
    let rowMaxX = -Infinity;

    const abDz = b.z - a.z;
    if (Math.abs(abDz) >= 1e-10) {
      const t = (z - a.z) / abDz;
      if (t >= -POINT_EPSILON && t <= 1 + POINT_EPSILON) {
        const x = a.x + (b.x - a.x) * t;
        if (x < rowMinX) rowMinX = x;
        if (x > rowMaxX) rowMaxX = x;
      }
    }
    const bcDz = c.z - b.z;
    if (Math.abs(bcDz) >= 1e-10) {
      const t = (z - b.z) / bcDz;
      if (t >= -POINT_EPSILON && t <= 1 + POINT_EPSILON) {
        const x = b.x + (c.x - b.x) * t;
        if (x < rowMinX) rowMinX = x;
        if (x > rowMaxX) rowMaxX = x;
      }
    }
    const caDz = a.z - c.z;
    if (Math.abs(caDz) >= 1e-10) {
      const t = (z - c.z) / caDz;
      if (t >= -POINT_EPSILON && t <= 1 + POINT_EPSILON) {
        const x = c.x + (a.x - c.x) * t;
        if (x < rowMinX) rowMinX = x;
        if (x > rowMaxX) rowMaxX = x;
      }
    }
    if (rowMinX === Infinity) continue;
    const firstX = Math.ceil((rowMinX - lattice.originX) / lattice.cellSize - POINT_EPSILON);
    const lastX = Math.floor((rowMaxX - lattice.originX) / lattice.cellSize + POINT_EPSILON);
    for (let gx = firstX; gx <= lastX; gx += 1) {
      evaluateCandidate(context, a, b, c, denominator, fallbackPlane, planeScaleX, planeScaleZ, lattice.originX + gx * lattice.cellSize, z, true);
    }
  }

  evaluateEdgeLatticeIntersections(context, a, b, c, a, b, lattice, denominator, fallbackPlane, planeScaleX, planeScaleZ);
  evaluateEdgeLatticeIntersections(context, a, b, c, b, c, lattice, denominator, fallbackPlane, planeScaleX, planeScaleZ);
  evaluateEdgeLatticeIntersections(context, a, b, c, c, a, lattice, denominator, fallbackPlane, planeScaleX, planeScaleZ);

  // Edge midpoints and the centroid are affine combinations of arrangement
  // vertices for this aligned x/z/anti-diagonal lattice. Because terrain-minus-
  // triangle-plane is linear inside every arrangement cell, they cannot carry a
  // stricter maximum than the lattice vertices and edge intersections above.
  // Omitting those four redundant probes removes a fixed part of every node scan
  // without weakening the conformance bound.
  return result;
}

function emitTriangle(context: RefinementContext, a: ConformanceVertex, b: ConformanceVertex, c: ConformanceVertex): void {
  const abx = b.x - a.x;
  const abz = b.z - a.z;
  const acx = c.x - a.x;
  const acz = c.z - a.z;
  if (Math.abs(abz * acx - abx * acz) < 1e-9) return;
  const sink = context.sink;
  sink.positions.push(a.x, context.y, a.z, b.x, context.y, b.z, c.x, context.y, c.z);
  sink.normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
  sink.colors.push(a.r, a.g, a.b, b.r, b.g, b.b, c.r, c.g, c.b);
  sink.triangleCount += 1;
}

function clipPolygonBoth(
  polygon: readonly ConformanceVertex[],
  line: SplitLine,
  sample: (x: number, z: number) => number,
): [positive: ConformanceVertex[], negative: ConformanceVertex[]] {
  const positive: ConformanceVertex[] = [];
  const negative: ConformanceVertex[] = [];
  for (let i = 0; i < polygon.length; i += 1) {
    const current = polygon[i]!;
    const next = polygon[(i + 1) % polygon.length]!;
    const currentValue = lineValue(line, current.x, current.z);
    const nextValue = lineValue(line, next.x, next.z);
    if (currentValue >= -POINT_EPSILON) positive.push(current);
    if (currentValue <= POINT_EPSILON) negative.push(current);
    const crosses = (currentValue > POINT_EPSILON && nextValue < -POINT_EPSILON) || (currentValue < -POINT_EPSILON && nextValue > POINT_EPSILON);
    if (!crosses) continue;
    const t = currentValue / (currentValue - nextValue);
    const x = current.x + (next.x - current.x) * t;
    const z = current.z + (next.z - current.z) * t;
    const intersection: ConformanceVertex = {
      x,
      z,
      h: sample(x, z),
      r: current.r + (next.r - current.r) * t,
      g: current.g + (next.g - current.g) * t,
      b: current.b + (next.b - current.b) * t,
    };
    positive.push(intersection);
    negative.push(intersection);
  }
  return [positive, negative];
}

function refineTriangle(
  context: RefinementContext,
  a: ConformanceVertex,
  b: ConformanceVertex,
  c: ConformanceVertex,
  depth: number,
  parentLattice: LatticeSpec | null,
  parentLines: readonly SplitLine[] | null,
): void {
  const longest = Math.max(
    Math.hypot(b.x - a.x, b.z - a.z),
    Math.hypot(c.x - b.x, c.z - b.z),
    Math.hypot(a.x - c.x, a.z - c.z),
  );
  if (longest < 1e-7) return;

  const lattice = latticeForTriangle(
    context.latticeInfo,
    Math.min(a.x, b.x, c.x),
    Math.min(a.z, b.z, c.z),
    Math.max(a.x, b.x, c.x),
    Math.max(a.z, b.z, c.z),
  );
  let lines: SplitLine[];
  if (!lattice) {
    lines = [];
  } else if (parentLines && sameLattice(parentLattice, lattice)) {
    // Refinement only shrinks the triangle, so a child cannot gain a lattice
    // seam that did not already cross its parent. Filtering inherited shared
    // line objects avoids enumerating every lattice row/column/diagonal at
    // every recursive node while preserving the same crossing set.
    lines = [];
    for (const line of parentLines) {
      if (strictlyCrosses(line, a, b, c)) lines.push(line);
    }
  } else {
    lines = crossingLatticeLines(a, b, c, lattice);
  }

  // Without a strictly crossing seam the triangle is inside one piecewise-
  // linear terrain facet (up to boundary contact). The previous implementation
  // emitted these nodes after scanning all candidates regardless of their
  // error, so this early output is exact and skips the hottest leaf scan.
  if (lines.length === 0) {
    emitTriangle(context, a, b, c);
    return;
  }

  const worstResult = computeTerrainError(context, a, b, c, lattice);
  const worstError = worstResult.error;
  const worstX = worstResult.x;
  const worstZ = worstResult.z;
  if (worstError <= context.tolerance || depth >= context.conformance.maxDepth) {
    emitTriangle(context, a, b, c);
    return;
  }

  let split = lines[0]!;
  let splitDistance = Infinity;
  for (const line of lines) {
    const distance = Math.abs(lineValue(line, worstX, worstZ)) / Math.hypot(line.a, line.b);
    if (distance < splitDistance) {
      splitDistance = distance;
      split = line;
    }
  }

  const [positive, negative] = clipPolygonBoth([a, b, c], split, context.sample);
  const positiveTriangles = Math.max(0, positive.length - 2);
  const negativeTriangles = Math.max(0, negative.length - 2);
  if (positiveTriangles + negativeTriangles < 2) {
    emitTriangle(context, a, b, c);
    return;
  }
  for (let i = 1; i + 1 < positive.length; i += 1) {
    refineTriangle(context, positive[0]!, positive[i]!, positive[i + 1]!, depth + 1, lattice, lines);
  }
  for (let i = 1; i + 1 < negative.length; i += 1) {
    refineTriangle(context, negative[0]!, negative[i]!, negative[i + 1]!, depth + 1, lattice, lines);
  }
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
  const a: ConformanceVertex = { x: av.x, z: av.z, r: av.r, g: av.g, b: av.b, h: sample(av.x, av.z) };
  const b: ConformanceVertex = { x: bvUp.x, z: bvUp.z, r: bvUp.r, g: bvUp.g, b: bvUp.b, h: sample(bvUp.x, bvUp.z) };
  const c: ConformanceVertex = { x: cvUp.x, z: cvUp.z, r: cvUp.r, g: cvUp.g, b: cvUp.b, h: sample(cvUp.x, cvUp.z) };
  const clearanceTolerance = Math.min(
    conformance.maximumTolerance,
    Math.max(conformance.minimumTolerance, y - conformance.minimumClearance),
  );
  const context: RefinementContext = {
    sink,
    conformance,
    latticeInfo: latticeInfoFor(conformance.sampler),
    sample,
    y,
    tolerance: Math.min(clearanceTolerance, conformance.maximumLiftDeviation ?? clearanceTolerance),
    errorResult: { error: 0, x: 0, z: 0 },
  };
  refineTriangle(context, a, b, c, 0, null, null);
}
