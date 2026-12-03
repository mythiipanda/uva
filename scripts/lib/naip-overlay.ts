import zlib from "node:zlib";
import type { Vec2, WorldSnapshot } from "../../src/types/world";
import { selectAlignmentBuildings } from "./naip-alignment";
import { sampleNaipGridLocal, type NaipSampleGrid } from "./naip-ortho";

export interface NaipOverlayRenderResult {
  png: Uint8Array;
  width: number;
  height: number;
  extentMeters: number;
  outlinedBuildingCount: number;
  encoding: "8-bit indexed PNG, 3-3-2 RGB palette, bilinearly resampled RGB bands with vector OSM footprint overlay";
}

interface Rgb {
  r: number;
  g: number;
  b: number;
}

function crc32(bytes: Uint8Array): number {
  let table = crc32Table;
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let bit = 0; bit < 8; bit += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    crc32Table = table;
  }
  let c = 0xffffffff;
  for (const byte of bytes) c = table[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

let crc32Table: Uint32Array | undefined;

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const output = new Uint8Array(12 + data.byteLength);
  const view = new DataView(output.buffer);
  view.setUint32(0, data.byteLength);
  for (let index = 0; index < 4; index += 1) output[4 + index] = type.charCodeAt(index);
  output.set(data, 8);
  view.setUint32(8 + data.byteLength, crc32(output.subarray(4, 8 + data.byteLength)));
  return output;
}

export function encodeIndexedPng(width: number, height: number, palette: readonly Rgb[], indices: Uint8Array): Uint8Array {
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) throw new Error("PNG dimensions must be positive integers");
  if (palette.length === 0 || palette.length > 256) throw new Error("indexed PNG palette must contain 1..256 colors");
  if (indices.byteLength !== width * height) throw new Error("indexed PNG pixel count does not match dimensions");
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width);
  ihdrView.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 3;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const plte = new Uint8Array(palette.length * 3);
  palette.forEach((color, index) => {
    plte[index * 3] = color.r;
    plte[index * 3 + 1] = color.g;
    plte[index * 3 + 2] = color.b;
  });
  const rows = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y += 1) {
    rows[y * (width + 1)] = 0;
    rows.set(indices.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  }
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const compressed = zlib.deflateSync(rows, { level: 9 });
  const parts = [signature, pngChunk("IHDR", ihdr), pngChunk("PLTE", plte), pngChunk("IDAT", compressed), pngChunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.byteLength;
  }
  return output;
}

function make332Palette(): Rgb[] {
  const palette: Rgb[] = [];
  for (let r = 0; r < 8; r += 1) {
    for (let g = 0; g < 8; g += 1) {
      for (let b = 0; b < 4; b += 1) {
        palette.push({ r: Math.round((r * 255) / 7), g: Math.round((g * 255) / 7), b: Math.round((b * 255) / 3) });
      }
    }
  }
  return palette;
}

function quantize332(color: Rgb): number {
  const r = Math.max(0, Math.min(7, Math.round((color.r / 255) * 7)));
  const g = Math.max(0, Math.min(7, Math.round((color.g / 255) * 7)));
  const b = Math.max(0, Math.min(3, Math.round((color.b / 255) * 3)));
  return (r << 5) | (g << 2) | b;
}

function drawPoint(rgb: Uint8Array, width: number, height: number, x: number, y: number, color: Rgb): void {
  const px = Math.round(x);
  const py = Math.round(y);
  if (px < 0 || py < 0 || px >= width || py >= height) return;
  const index = (py * width + px) * 3;
  rgb[index] = color.r;
  rgb[index + 1] = color.g;
  rgb[index + 2] = color.b;
}

function drawLine(
  rgb: Uint8Array,
  width: number,
  height: number,
  a: readonly number[],
  b: readonly number[],
  extentMeters: number,
  color: Rgb,
): void {
  const scaleX = width / (extentMeters * 2);
  const scaleY = height / (extentMeters * 2);
  const ax = ((a[0] ?? 0) + extentMeters) * scaleX;
  const ay = ((a[1] ?? 0) + extentMeters) * scaleY;
  const bx = ((b[0] ?? 0) + extentMeters) * scaleX;
  const by = ((b[1] ?? 0) + extentMeters) * scaleY;
  const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) * 2));
  for (let step = 0; step <= steps; step += 1) {
    const t = step / steps;
    drawPoint(rgb, width, height, ax + (bx - ax) * t, ay + (by - ay) * t, color);
  }
}

function drawRing(rgb: Uint8Array, width: number, height: number, ring: readonly Vec2[], extentMeters: number, color: Rgb): void {
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    if (a && b) drawLine(rgb, width, height, a, b, extentMeters, color);
  }
}

export function renderNaipAlignmentOverlay(
  grid: NaipSampleGrid,
  world: WorldSnapshot,
  width = 320,
  height = 320,
  extentMeters = 180,
): NaipOverlayRenderResult {
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) throw new Error("overlay dimensions must be positive integers");
  if (!(extentMeters > 0)) throw new Error("overlay extent must be positive");
  const rgb = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const localX = ((x + 0.5) / width) * extentMeters * 2 - extentMeters;
      const localZ = ((y + 0.5) / height) * extentMeters * 2 - extentMeters;
      const outputIndex = (y * width + x) * 3;
      const values: number[] = [];
      for (let band = 0; band < 3; band += 1) {
        const value = sampleNaipGridLocal(grid, localX, localZ, band, world.origin);
        if (value !== undefined) values.push(value);
      }
      for (let band = 0; band < 3; band += 1) {
        rgb[outputIndex + band] = values.length === 3 ? Math.max(0, Math.min(255, Math.round(values[band]!))) : 0;
      }
    }
  }

  const candidates = selectAlignmentBuildings(world, extentMeters - 3);
  const orange = { r: 255, g: 109, b: 0 };
  const magenta = { r: 255, g: 0, b: 255 };
  for (const record of candidates) {
    drawRing(rgb, width, height, record.building.footprint, extentMeters, record.building.landmarkId === "rotunda" ? magenta : orange);
  }

  const indices = new Uint8Array(width * height);
  for (let index = 0; index < width * height; index += 1) {
    indices[index] = quantize332({ r: rgb[index * 3]!, g: rgb[index * 3 + 1]!, b: rgb[index * 3 + 2]! });
  }
  return {
    png: encodeIndexedPng(width, height, make332Palette(), indices),
    width,
    height,
    extentMeters,
    outlinedBuildingCount: candidates.length,
    encoding: "8-bit indexed PNG, 3-3-2 RGB palette, bilinearly resampled RGB bands with vector OSM footprint overlay",
  };
}
