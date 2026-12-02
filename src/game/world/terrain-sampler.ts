import type { Vec2, WorldTerrain } from "@/types/world";

/**
 * Runtime terrain sampler shared by rendering, placement and collision.
 *
 * The heightfield is triangulated on the same diagonal as the rendered grid:
 * each cell is `(southwest, northwest, southeast)` plus
 * `(southeast, northwest, northeast)`. Sampling inside those two triangles is
 * deliberately not bilinear: a bilinear patch disagrees with the rendered mesh
 * inside every non-planar quad, which makes objects hover or sink.
 */
export interface TerrainSampler {
  readonly terrain: WorldTerrain | undefined;
  readonly hasTerrain: boolean;
  sampleHeight(x: number, z: number): number;
}

export interface TerrainPad {
  /** Deterministic level pad elevation: the median perimeter sample. */
  base: number;
  min: number;
  max: number;
  /** Depth below `base` needed for skirts to remain buried at the low edge. */
  skirtDepth: number;
}

function validGrid(terrain: WorldTerrain): boolean {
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

export function createTerrainSampler(terrain: WorldTerrain | undefined): TerrainSampler {
  if (!terrain || !validGrid(terrain)) {
    return {
      terrain: undefined,
      hasTerrain: false,
      sampleHeight: () => 0,
    };
  }

  const { cellSize, originX, originZ, cols, rows, heights } = terrain;
  const sampleHeight = (x: number, z: number): number => {
    if (cols === 1 && rows === 1) return heights[0] ?? 0;

    const fx = (x - originX) / cellSize;
    const fz = (z - originZ) / cellSize;
    const gx = Math.min(Math.max(fx, 0), cols - 1);
    const gz = Math.min(Math.max(fz, 0), rows - 1);

    const x0 = cols === 1 ? 0 : Math.min(Math.floor(gx), cols - 2);
    const z0 = rows === 1 ? 0 : Math.min(Math.floor(gz), rows - 2);
    const x1 = Math.min(x0 + 1, cols - 1);
    const z1 = Math.min(z0 + 1, rows - 1);
    const tx = cols === 1 ? 0 : gx - x0;
    const tz = rows === 1 ? 0 : gz - z0;

    const row0 = z0 * cols;
    const row1 = z1 * cols;
    const h00 = heights[row0 + x0] ?? 0;
    const h10 = heights[row0 + x1] ?? h00;
    const h01 = heights[row1 + x0] ?? h00;
    const h11 = heights[row1 + x1] ?? h01;

    if (x1 === x0) return h00 + (h01 - h00) * tz;
    if (z1 === z0) return h00 + (h10 - h00) * tx;

    // Anti-diagonal split: triangle A covers tx + tz <= 1 and triangle B the rest.
    if (tx + tz <= 1) {
      return h00 + (h10 - h00) * tx + (h01 - h00) * tz;
    }
    const u = 1 - tx;
    const v = 1 - tz;
    return h11 + (h01 - h11) * u + (h10 - h11) * v;
  };

  return { terrain, hasTerrain: true, sampleHeight };
}

/** Samples ring vertices and edge midpoints so long edges contribute meaningful relief. */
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
    const divisions = Math.max(1, Math.ceil(length / 12));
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
