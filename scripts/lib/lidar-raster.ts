import { fromArrayBuffer } from "geotiff";

export interface RasterGrid {
  width: number;
  height: number;
  originX: number;
  originY: number;
  pixelWidth: number;
  pixelHeight: number;
  nodata: number | null;
  rowOrder: "north-to-south";
  data: Float32Array;
}

export interface RasterGeoMetadata {
  projectedCrs?: number;
  verticalCrs?: number;
  citation?: string;
}

export interface DecodedRaster {
  grid: RasterGrid;
  geo: RasterGeoMetadata;
}

export function createRasterGrid(input: Omit<RasterGrid, "rowOrder">): RasterGrid {
  if (!Number.isInteger(input.width) || input.width <= 0) throw new Error("raster width must be a positive integer");
  if (!Number.isInteger(input.height) || input.height <= 0) throw new Error("raster height must be a positive integer");
  if (!(input.pixelWidth > 0) || !(input.pixelHeight > 0)) throw new Error("raster pixel dimensions must be positive");
  if (input.data.length !== input.width * input.height) {
    throw new Error(`raster data length ${input.data.length} does not match ${input.width} × ${input.height}`);
  }
  return { ...input, rowOrder: "north-to-south" };
}

export function rasterXAt(grid: RasterGrid, col: number): number {
  return grid.originX + (col + 0.5) * grid.pixelWidth;
}

export function rasterYAt(grid: RasterGrid, row: number): number {
  return grid.originY - (row + 0.5) * grid.pixelHeight;
}

export function rasterColAt(grid: RasterGrid, x: number): number {
  return (x - grid.originX) / grid.pixelWidth;
}

export function rasterRowAt(grid: RasterGrid, y: number): number {
  return (grid.originY - y) / grid.pixelHeight;
}

function copyToFloat32(values: ArrayLike<number>): Float32Array {
  if (values instanceof Float32Array) return values;
  const copy = new Float32Array(values.length);
  for (let index = 0; index < values.length; index += 1) copy[index] = values[index] ?? Number.NaN;
  return copy;
}

function finiteGeoNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export async function decodeGeoTiffRaster(bytes: Uint8Array, label: string): Promise<DecodedRaster> {
  const ownedBytes = new Uint8Array(bytes.byteLength);
  ownedBytes.set(bytes);
  const tiff = await fromArrayBuffer(ownedBytes.buffer);
  const image = await tiff.getImage();
  if (image.getSamplesPerPixel() !== 1) throw new Error(`${label}: expected one raster band, got ${image.getSamplesPerPixel()}`);

  const width = image.getWidth();
  const height = image.getHeight();
  const [originX, originY] = image.getOrigin();
  const [resolutionX, resolutionY] = image.getResolution();
  if (originX === undefined || originY === undefined || resolutionX === undefined || resolutionY === undefined) {
    throw new Error(`${label}: missing georeferencing origin or resolution`);
  }

  const bands = await image.readRasters({ samples: [0], interleave: false });
  const band = bands[0];
  if (!band) throw new Error(`${label}: first raster band missing`);
  if (bands.width !== width || bands.height !== height) {
    throw new Error(`${label}: decoded raster dimensions ${bands.width} × ${bands.height} did not match metadata ${width} × ${height}`);
  }

  const geoKeys = image.getGeoKeys() ?? {};
  const grid = createRasterGrid({
    width,
    height,
    originX,
    originY,
    pixelWidth: Math.abs(resolutionX),
    pixelHeight: Math.abs(resolutionY),
    nodata: image.getGDALNoData(),
    data: copyToFloat32(band),
  });
  const projectedCrs = finiteGeoNumber(geoKeys["ProjectedCSTypeGeoKey"]);
  const verticalCrs = finiteGeoNumber(geoKeys["VerticalCSTypeGeoKey"]);
  const citation = geoKeys["GTCitationGeoKey"];
  return {
    grid,
    geo: {
      ...(projectedCrs !== undefined ? { projectedCrs } : {}),
      ...(verticalCrs !== undefined ? { verticalCrs } : {}),
      ...(typeof citation === "string" ? { citation } : {}),
    },
  };
}
