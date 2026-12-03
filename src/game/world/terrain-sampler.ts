import type { Vec2, WorldHeightGrid, WorldInnerTerrain, WorldTerrain } from "@/types/world";
import { createTerrainHeightReader } from "./terrain-height-storage";

/**
 * Runtime terrain sampler shared by rendering, placement and collision.
 *
 * The heightfield is triangulated on the same diagonal as the rendered grid:
 * each cell is `(northwest, southwest, northeast)` plus
 * `(northeast, southwest, southeast)`. Sampling inside those two triangles is
 * deliberately not bilinear: a bilinear patch disagrees with the rendered mesh
 * inside every non-planar quad, which makes objects hover or sink.
 *
 * When a measured inner grid is present, the authoritative surface inside its
 * extent is the same anti-diagonal triangulation of deterministic blended
 * lattice nodes. Blend-node weights depend only on the node position inside
 * the inner rectangle: zero at the outer edge, one at `blendMeters` inward,
 * with a smoothstep transition. Pure interior cells therefore sample exactly
 * the measured inner grid, boundary nodes exactly the outer grid, and the
 * transition ring is continuous by construction.
 */
export interface TerrainSampler {
  readonly terrain: WorldTerrain | undefined;
  readonly hasTerrain: boolean;
  sampleHeight(x: number, z: number): number;
  /** Finest authoritative lattice spacing at a position, or zero without terrain. */
  cellSizeAt(x: number, z: number): number;
}

export interface TerrainPad {
  /** Deterministic level pad elevation: the median perimeter sample. */
  base: number;
  min: number;
  max: number;
  /** Depth below `base` needed for skirts to remain buried at the low edge. */
  skirtDepth: number;
}

function validGrid(terrain: WorldHeightGrid): boolean {
  return (
    Number.isFinite(terrain.cellSize) &&
    terrain.cellSize > 0 &&
    Number.isInteger(terrain.cols) &&
    terrain.cols > 0 &&
    Number.isInteger(terrain.rows) &&
    terrain.rows > 0 &&
    terrain.heights.length === terrain.cols * terrain.rows
  );
}

export interface GridDimensions {
  cellSize: number;
  originX: number;
  originZ: number;
  cols: number;
  rows: number;
}

interface CellCoordinates {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  tx: number;
  tz: number;
}

function cellCoordinates(grid: GridDimensions, x: number, z: number): CellCoordinates {
  const fx = (x - grid.originX) / grid.cellSize;
  const fz = (z - grid.originZ) / grid.cellSize;
  const gx = Math.min(Math.max(fx, 0), grid.cols - 1);
  const gz = Math.min(Math.max(fz, 0), grid.rows - 1);
  const x0 = grid.cols === 1 ? 0 : Math.min(Math.floor(gx), grid.cols - 2);
  const z0 = grid.rows === 1 ? 0 : Math.min(Math.floor(gz), grid.rows - 2);
  const x1 = Math.min(x0 + 1, grid.cols - 1);
  const z1 = Math.min(z0 + 1, grid.rows - 1);
  return {
    x0,
    z0,
    x1,
    z1,
    tx: grid.cols === 1 ? 0 : gx - x0,
    tz: grid.rows === 1 ? 0 : gz - z0,
  };
}

function triangulateCell(
  h00: number,
  h10: number,
  h01: number,
  h11: number,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  tx: number,
  tz: number,
): number {
  if (x1 === x0) return h00 + (h01 - h00) * tz;
  if (z1 === z0) return h00 + (h10 - h00) * tx;
  if (tx + tz <= 1) {
    return h00 + (h10 - h00) * tx + (h01 - h00) * tz;
  }
  const u = 1 - tx;
  const v = 1 - tz;
  return h11 + (h01 - h11) * u + (h10 - h11) * v;
}

function sampleGridTriangulated(grid: WorldHeightGrid, x: number, z: number, heightAtIndex: (index: number) => number | undefined): number {
  if (grid.cols === 1 && grid.rows === 1) return heightAtIndex(0) ?? 0;
  const cell = cellCoordinates(grid, x, z);
  const row0 = cell.z0 * grid.cols;
  const row1 = cell.z1 * grid.cols;
  const h00 = heightAtIndex(row0 + cell.x0) ?? 0;
  const h10 = heightAtIndex(row0 + cell.x1) ?? h00;
  const h01 = heightAtIndex(row1 + cell.x0) ?? h00;
  const h11 = heightAtIndex(row1 + cell.x1) ?? h01;
  return triangulateCell(h00, h10, h01, h11, cell.x0, cell.z0, cell.x1, cell.z1, cell.tx, cell.tz);
}

function smoothstep01(value: number): number {
  const t = Math.min(Math.max(value, 0), 1);
  return t * t * (3 - 2 * t);
}

function usableInnerGrid(outer: WorldHeightGrid, inner: WorldInnerTerrain | undefined): inner is WorldInnerTerrain {
  if (!inner || !validGrid(inner) || inner.cols < 2 || inner.rows < 2) return false;
  if (!Number.isFinite(inner.blendMeters) || inner.blendMeters < 0) return false;
  if (inner.cellSize <= 0 || outer.cellSize / inner.cellSize !== Math.round(outer.cellSize / inner.cellSize)) return false;
  const tolerance = 1e-7;
  const aligned = (value: number, origin: number, cell: number): boolean => Math.abs((value - origin) / cell - Math.round((value - origin) / cell)) < tolerance;
  return aligned(inner.originX, outer.originX, outer.cellSize) && aligned(inner.originZ, outer.originZ, outer.cellSize);
}

export interface BlendedInnerGrid extends GridDimensions {
  heightAt(gx: number, gz: number): number;
}

const blendedInnerGridCache = new WeakMap<WorldHeightGrid, WeakMap<WorldInnerTerrain, BlendedInnerGrid>>();

export function createBlendedInnerGrid(outer: WorldHeightGrid, inner: WorldInnerTerrain | undefined): BlendedInnerGrid | undefined {
  if (!usableInnerGrid(outer, inner)) return undefined;
  let outerCache = blendedInnerGridCache.get(outer);
  const cached = outerCache?.get(inner);
  if (cached) return cached;
  const minX = inner.originX;
  const minZ = inner.originZ;
  const maxX = inner.originX + (inner.cols - 1) * inner.cellSize;
  const maxZ = inner.originZ + (inner.rows - 1) * inner.cellSize;
  const blend = Math.min(inner.blendMeters, Math.min(maxX - minX, maxZ - minZ) / 2);
  const xs = new Array<number>(inner.cols);
  const zs = new Array<number>(inner.rows);
  const xDistances = new Array<number>(inner.cols);
  const zDistances = new Array<number>(inner.rows);
  for (let gx = 0; gx < inner.cols; gx += 1) {
    const x = minX + gx * inner.cellSize;
    xs[gx] = x;
    xDistances[gx] = Math.min(x - minX, maxX - x);
  }
  for (let gz = 0; gz < inner.rows; gz += 1) {
    const z = minZ + gz * inner.cellSize;
    zs[gz] = z;
    zDistances[gz] = Math.min(z - minZ, maxZ - z);
  }
  const readInnerHeight = createTerrainHeightReader(inner.heights);
  const readOuterHeight = createTerrainHeightReader(outer.heights);
  const blended: BlendedInnerGrid = {
    cellSize: inner.cellSize,
    originX: inner.originX,
    originZ: inner.originZ,
    cols: inner.cols,
    rows: inner.rows,
    heightAt(gx: number, gz: number): number {
      const innerHeight = readInnerHeight(gz * inner.cols + gx) ?? 0;
      let weight = 1;
      if (blend > 0) {
        const distanceInside = Math.min(xDistances[gx]!, zDistances[gz]!);
        weight = smoothstep01(distanceInside / blend);
      }
      if (weight >= 1) return innerHeight;
      const outerHeight = sampleGridTriangulated(outer, xs[gx]!, zs[gz]!, readOuterHeight);
      return weight <= 0 ? outerHeight : outerHeight + (innerHeight - outerHeight) * weight;
    },
  };
  if (!outerCache) {
    outerCache = new WeakMap();
    blendedInnerGridCache.set(outer, outerCache);
  }
  outerCache.set(inner, blended);
  return blended;
}

function sampleBlendedInnerTriangulated(grid: BlendedInnerGrid, x: number, z: number): number {
  if (grid.cols === 1 && grid.rows === 1) return grid.heightAt(0, 0);
  const cell = cellCoordinates(grid, x, z);
  const h00 = grid.heightAt(cell.x0, cell.z0);
  const h10 = grid.heightAt(cell.x1, cell.z0);
  const h01 = grid.heightAt(cell.x0, cell.z1);
  const h11 = grid.heightAt(cell.x1, cell.z1);
  return triangulateCell(h00, h10, h01, h11, cell.x0, cell.z0, cell.x1, cell.z1, cell.tx, cell.tz);
}

export function createTerrainSampler(terrain: WorldTerrain | undefined): TerrainSampler {
  if (!terrain || !validGrid(terrain)) {
    return {
      terrain: undefined,
      hasTerrain: false,
      sampleHeight: () => 0,
      cellSizeAt: () => 0,
    };
  }

  const readOuterHeight = createTerrainHeightReader(terrain.heights);
  const sampleOuter = (x: number, z: number): number => sampleGridTriangulated(terrain, x, z, readOuterHeight);
  const inner = usableInnerGrid(terrain, terrain.inner) ? terrain.inner : undefined;
  if (!inner) {
    return {
      terrain,
      hasTerrain: true,
      sampleHeight: sampleOuter,
      cellSizeAt: () => terrain.cellSize,
    };
  }

  const blendedInner = createBlendedInnerGrid(terrain, inner)!;
  const minX = inner.originX;
  const minZ = inner.originZ;
  const maxX = inner.originX + (inner.cols - 1) * inner.cellSize;
  const maxZ = inner.originZ + (inner.rows - 1) * inner.cellSize;
  const insideInner = (x: number, z: number): boolean => x >= minX && x <= maxX && z >= minZ && z <= maxZ;
  const sampleHeight = (x: number, z: number): number => (insideInner(x, z) ? sampleBlendedInnerTriangulated(blendedInner, x, z) : sampleOuter(x, z));

  return {
    terrain,
    hasTerrain: true,
    sampleHeight,
    cellSizeAt: (x, z) => (insideInner(x, z) ? inner.cellSize : terrain.cellSize),
  };
}

/** Samples ring vertices and edges at the local terrain resolution so long edges contribute meaningful relief. */
export function measureTerrainPad(sampler: TerrainSampler, ring: readonly Vec2[]): TerrainPad {
  if (ring.length === 0) {
    return { base: 0, min: 0, max: 0, skirtDepth: 1.6 };
  }
  const samples: number[] = [];
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    samples.push(sampler.sampleHeight(a[0], a[1]));
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const midpointSpacing = sampler.cellSizeAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    const spacing = Math.min(12, Math.max(1.5, midpointSpacing || 10));
    const divisions = Math.max(1, Math.ceil(length / spacing));
    for (let division = 1; division < divisions; division += 1) {
      const t = division / divisions;
      samples.push(sampler.sampleHeight(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t));
    }
  }
  samples.sort((a, b) => a - b);
  const middle = Math.floor((samples.length - 1) / 2);
  const base = samples[middle] ?? 0;
  const min = samples[0] ?? base;
  const max = samples[samples.length - 1] ?? base;
  return {
    base,
    min,
    max,
    skirtDepth: Math.max(1.6, base - min + 0.45),
  };
}

/** Test/debug helper documenting the rendered grid triangulation for one cell. */
export function terrainCellTriangleIndices(a: number, rowStride: number): readonly [number, number, number, number, number, number] {
  const b = a + 1;
  const c = a + rowStride;
  const d = c + 1;
  return [a, c, b, b, c, d];
}
