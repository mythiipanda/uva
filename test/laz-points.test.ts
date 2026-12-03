import { describe, expect, it } from "vitest";
import { parseLasHeader, scanLazFile, type LazPoint } from "../scripts/lib/laz-points";

function writePoint(bytes: Buffer, index: number, x: number, y: number, z: number, classification: number): void {
  const offset = 375 + index * 30;
  bytes.writeInt32LE(Math.round(x * 100), offset);
  bytes.writeInt32LE(Math.round(y * 100), offset + 4);
  bytes.writeInt32LE(Math.round(z * 100), offset + 8);
  bytes.writeUInt16LE(120, offset + 12);
  bytes.writeUInt8(1 | (1 << 4), offset + 14);
  bytes.writeUInt8(classification, offset + 16);
  bytes.writeInt16LE(0, offset + 18);
  bytes.writeUInt16LE(1, offset + 20);
  bytes.writeDoubleLE(0, offset + 22);
}

function syntheticLas(): Buffer {
  const bytes = Buffer.alloc(375 + 2 * 30);
  bytes.write("LASF", 0, "ascii");
  bytes.writeUInt8(1, 24);
  bytes.writeUInt8(4, 25);
  bytes.writeUInt16LE(375, 94);
  bytes.writeUInt32LE(375, 96);
  bytes.writeUInt32LE(0, 100);
  bytes.writeUInt8(6, 104);
  bytes.writeUInt16LE(30, 105);
  bytes.writeUInt32LE(0, 107);
  for (const [offset, value] of [
    [131, 0.01],
    [139, 0.01],
    [147, 0.01],
    [155, 0],
    [163, 0],
    [171, 0],
    [179, 719001],
    [187, 719000],
    [195, 4212001],
    [203, 4212000],
    [211, 110],
    [219, 100],
  ] as const) {
    bytes.writeDoubleLE(value, offset);
  }
  bytes.writeBigUInt64LE(2n, 247);
  writePoint(bytes, 0, 719000.25, 4212000.5, 100.25, 2);
  writePoint(bytes, 1, 719000.75, 4212001, 109.75, 1);
  return bytes;
}

describe("LAS/LAZ point decoding", () => {
  it("parses LAS 1.4 extended point counts, scale, offset, and bounds", () => {
    const header = parseLasHeader(syntheticLas());
    expect(header.versionMajor).toBe(1);
    expect(header.versionMinor).toBe(4);
    expect(header.pointDataRecordFormat).toBe(6);
    expect(header.compressed).toBe(false);
    expect(header.pointDataRecordLength).toBe(30);
    expect(header.pointCount).toBe(2);
    expect(header.scale).toEqual([0.01, 0.01, 0.01]);
    expect(header.min).toEqual([719000, 4212000, 100]);
    expect(header.max).toEqual([719001, 4212001, 110]);
  });

  it("decodes point format 6 coordinates and classifications through laz-perf", async () => {
    const points: LazPoint[] = [];
    const scan = await scanLazFile(syntheticLas(), (point) => points.push(point));
    expect(scan.decodedPointCount).toBe(2);
    expect(scan.classificationCounts).toEqual({ "1": 1, "2": 1 });
    expect(points).toHaveLength(2);
    expect(points[0]).toMatchObject({
      easting: 719000.25,
      northing: 4212000.5,
      classification: 2,
      returnNumber: 1,
      numberOfReturns: 1,
    });
    expect(points[0]?.elevation).toBeCloseTo(100.25, 5);
    expect(points[1]?.classification).toBe(1);
  });

  it("rejects inputs without the LASF signature", () => {
    expect(() => parseLasHeader(Buffer.alloc(400))).toThrow(/LASF/);
  });
});
