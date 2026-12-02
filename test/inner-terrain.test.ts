import { describe, expect, it } from "vitest";
import {
  D24_CORE_TILES,
  INNER_TERRAIN_BLEND_METERS,
  createD24MosaicSampler,
  planInnerTerrainGrid,
  sampleD24TileHeight,
  type D24TileRaster,
} from "../scripts/lib/inner-terrain";

function syntheticTile(heights: number[]): D24TileRaster {
  return {
    tile: "synthetic.tif",
    width: 4,
    height: 4,
    originEasting: 1000,
    originNorthing: 2000,
    pixelSize: 0.5,
    heights,
    nodata: -999999,
  };
}

describe("D24 inner terrain pipeline helpers", () => {
  it("plans a 2m Rotunda-centered core aligned to the 10m outer lattice", () => {
    const grid = planInnerTerrainGrid();
    expect(grid.cellSize).toBe(2);
    expect(grid.cols).toBe(1001);
    expect(grid.rows).toBe(1001);
    expect(grid.originX).toBe(-1000);
    expect(grid.originZ).toBe(-1000);
    expect((grid.originX + 2190) % 10).toBe(0);
    expect((grid.originZ + 2340) % 10).toBe(0);
    expect((grid.cols - 1) * grid.cellSize).toBe(2000);
    expect(grid.blendMeters).toBe(INNER_TERRAIN_BLEND_METERS);
    expect(D24_CORE_TILES).toContain("USGS_OPR_VA_Central_D24_17SQC190120.tif");
    expect(D24_CORE_TILES).toHaveLength(9);
  });

  it("uses pixel-center bilinear interpolation deterministically", () => {
    const tile = syntheticTile([
      0, 1, 2, 3,
      10, 11, 12, 13,
      20, 21, 22, 23,
      30, 31, 32, 33,
    ]);
    expect(sampleD24TileHeight(tile, 1000.5, 1999.5)).toBeCloseTo(5.5);
    expect(sampleD24TileHeight(tile, 1000.5, 1999.5)).toBe(sampleD24TileHeight(tile, 1000.5, 1999.5));
    expect(sampleD24TileHeight(tile, 1000.25, 1999.75)).toBeCloseTo(0);
  });

  it("fills isolated nodata samples from the nearest valid source pixel", () => {
    const heights = [
      -999999, 1, 2, 3,
      10, 11, 12, 13,
      20, 21, 22, 23,
      30, 31, 32, 33,
    ];
    const tile = syntheticTile(heights);
    expect(sampleD24TileHeight(tile, 1000.25, 1999.75)).toBe(1);
  });

  it("interpolates seamlessly across adjacent source-tile boundaries", () => {
    const mosaicTile = (tile: string, originEasting: number, height: number): D24TileRaster => ({
      tile,
      width: 4,
      height: 4,
      originEasting,
      originNorthing: 2000,
      pixelSize: 250,
      heights: Array.from({ length: 16 }, () => height),
      nodata: -999999,
    });
    const west = mosaicTile("west.tif", 1000, 110);
    const east = mosaicTile("east.tif", 2000, 120);
    const sampler = createD24MosaicSampler([west, east]);

    expect(sampler.sampleInterpolated(2000, 1500)).toBeCloseTo(115);
    expect(sampler.sample(2000, 1500)).toBe(sampler.sample(2000, 1500));
    expect(sampler.sample(1999.999, 1500)).toBeCloseTo(sampler.sample(2000.001, 1500), 3);
  });
});
