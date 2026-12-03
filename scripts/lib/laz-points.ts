import { createLazPerf } from "laz-perf";

export interface LasVariableLengthRecord {
  userId: string;
  recordId: number;
  description: string;
  textPreview: string;
}

export interface LasHeader {
  versionMajor: number;
  versionMinor: number;
  headerSize: number;
  pointDataOffset: number;
  variableLengthRecordCount: number;
  pointDataRecordFormat: number;
  compressed: boolean;
  pointDataRecordLength: number;
  pointCount: number;
  scale: readonly [number, number, number];
  offset: readonly [number, number, number];
  min: readonly [number, number, number];
  max: readonly [number, number, number];
  crsWkt?: string;
  hasLazzipVlr: boolean;
  variableLengthRecords: LasVariableLengthRecord[];
}

export interface LazPoint {
  easting: number;
  northing: number;
  elevation: number;
  classification: number;
  returnNumber: number;
  numberOfReturns: number;
}

export interface LazScanSummary {
  header: LasHeader;
  decodedPointCount: number;
  classificationCounts: Record<string, number>;
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
  const end = start + length;
  let out = "";
  for (let index = start; index < end; index += 1) {
    const value = bytes[index];
    if (value === undefined || value === 0) break;
    out += String.fromCharCode(value);
  }
  return out;
}

function finiteOrThrow(value: number, label: string): number {
  if (!Number.isFinite(value)) throw new Error(`${label} is not finite`);
  return value;
}

export function parseLasHeader(bytes: Uint8Array): LasHeader {
  if (bytes.byteLength < 227) throw new Error("LAS/LAZ input is shorter than the minimum LAS header");
  if (ascii(bytes, 0, 4) !== "LASF") throw new Error("LAS/LAZ input does not start with the LASF signature");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const versionMajor = view.getUint8(24);
  const versionMinor = view.getUint8(25);
  const headerSize = view.getUint16(94, true);
  const pointDataOffset = view.getUint32(96, true);
  const variableLengthRecordCount = view.getUint32(100, true);
  const formatByte = view.getUint8(104);
  const pointDataRecordFormat = formatByte & 0x3f;
  const compressed = (formatByte & 0x80) !== 0;
  const pointDataRecordLength = view.getUint16(105, true);
  const legacyPointCount = view.getUint32(107, true);
  const scale: readonly [number, number, number] = [
    finiteOrThrow(view.getFloat64(131, true), "x scale"),
    finiteOrThrow(view.getFloat64(139, true), "y scale"),
    finiteOrThrow(view.getFloat64(147, true), "z scale"),
  ];
  const offset: readonly [number, number, number] = [
    finiteOrThrow(view.getFloat64(155, true), "x offset"),
    finiteOrThrow(view.getFloat64(163, true), "y offset"),
    finiteOrThrow(view.getFloat64(171, true), "z offset"),
  ];
  const max: readonly [number, number, number] = [
    finiteOrThrow(view.getFloat64(179, true), "max x"),
    finiteOrThrow(view.getFloat64(195, true), "max y"),
    finiteOrThrow(view.getFloat64(211, true), "max z"),
  ];
  const min: readonly [number, number, number] = [
    finiteOrThrow(view.getFloat64(187, true), "min x"),
    finiteOrThrow(view.getFloat64(203, true), "min y"),
    finiteOrThrow(view.getFloat64(219, true), "min z"),
  ];
  let pointCount = legacyPointCount;
  if (versionMajor === 1 && versionMinor >= 4 && headerSize >= 247 + 8) {
    const extendedPointCount = Number(view.getBigUint64(247, true));
    if (extendedPointCount > 0) pointCount = extendedPointCount;
  }
  if (!Number.isSafeInteger(pointCount) || pointCount <= 0) throw new Error(`LAS/LAZ point count ${pointCount} is invalid`);
  if (pointDataOffset > bytes.byteLength) throw new Error("LAS/LAZ point data offset is beyond the input length");
  if (pointDataRecordLength < 30 && pointDataRecordFormat >= 6 && pointDataRecordFormat <= 10) {
    throw new Error(`LAS point format ${pointDataRecordFormat} record length ${pointDataRecordLength} is below 30 bytes`);
  }

  const variableLengthRecords: LasVariableLengthRecord[] = [];
  let crsWkt: string | undefined;
  let hasLazzipVlr = false;
  let cursor = headerSize;
  for (let index = 0; index < variableLengthRecordCount; index += 1) {
    if (cursor + 54 > bytes.byteLength || cursor + 54 > pointDataOffset) break;
    const userId = ascii(bytes, cursor + 2, 16).trimEnd();
    const recordId = view.getUint16(cursor + 18, true);
    const recordLength = view.getUint16(cursor + 20, true);
    const description = ascii(bytes, cursor + 22, 32).trimEnd();
    const dataStart = cursor + 54;
    const dataEnd = Math.min(dataStart + recordLength, bytes.byteLength);
    const preview = ascii(bytes, dataStart, Math.max(0, dataEnd - dataStart));
    if (userId === "LASF_Projection" && recordId === 2112) crsWkt = preview;
    if (userId === "laszip encoded" && recordId === 22204) hasLazzipVlr = true;
    variableLengthRecords.push({
      userId,
      recordId,
      description,
      textPreview: preview.slice(0, 240),
    });
    cursor = dataStart + recordLength;
  }

  return {
    versionMajor,
    versionMinor,
    headerSize,
    pointDataOffset,
    variableLengthRecordCount,
    pointDataRecordFormat,
    compressed,
    pointDataRecordLength,
    pointCount,
    scale,
    offset,
    min,
    max,
    ...(crsWkt ? { crsWkt } : {}),
    hasLazzipVlr,
    variableLengthRecords,
  };
}

function int32At(heap: Uint8Array, index: number): number {
  return (heap[index] ?? 0) | ((heap[index + 1] ?? 0) << 8) | ((heap[index + 2] ?? 0) << 16) | ((heap[index + 3] ?? 0) << 24);
}

export async function scanLazFile(bytes: Uint8Array, visitPoint: (point: LazPoint) => void): Promise<LazScanSummary> {
  const header = parseLasHeader(bytes);
  if (header.pointDataRecordFormat !== 6) {
    throw new Error(`expected LAS point format 6, got ${header.pointDataRecordFormat}`);
  }
  if (header.compressed && !header.hasLazzipVlr) throw new Error("compressed LAZ input is missing the laszip variable-length record");

  const lazPerf = await createLazPerf();
  const laszip = new lazPerf.LASZip();
  const filePtr = lazPerf._malloc(bytes.byteLength);
  const pointPtr = lazPerf._malloc(header.pointDataRecordLength);
  const classificationCounts = new Map<number, number>();
  let decodedPointCount = 0;

  try {
    lazPerf.HEAPU8.set(bytes, filePtr);
    laszip.open(filePtr, bytes.byteLength);
    const availableCount = laszip.getCount();
    if (availableCount !== header.pointCount) {
      throw new Error(`LAZ decoder point count ${availableCount} does not match header count ${header.pointCount}`);
    }
    if (laszip.getPointLength() !== header.pointDataRecordLength) {
      throw new Error(`LAZ decoder point length ${laszip.getPointLength()} does not match header length ${header.pointDataRecordLength}`);
    }
    if (laszip.getPointFormat() !== header.pointDataRecordFormat) {
      throw new Error(`LAZ decoder point format ${laszip.getPointFormat()} does not match header format ${header.pointDataRecordFormat}`);
    }

    for (let index = 0; index < availableCount; index += 1) {
      laszip.getPoint(pointPtr);
      const heap = lazPerf.HEAPU8;
      const rawX = int32At(heap, pointPtr);
      const rawY = int32At(heap, pointPtr + 4);
      const rawZ = int32At(heap, pointPtr + 8);
      const returnBits = heap[pointPtr + 14] ?? 0;
      const classification = heap[pointPtr + 16] ?? 0;
      const point: LazPoint = {
        easting: rawX * header.scale[0] + header.offset[0],
        northing: rawY * header.scale[1] + header.offset[1],
        elevation: rawZ * header.scale[2] + header.offset[2],
        classification,
        returnNumber: returnBits & 0x0f,
        numberOfReturns: (returnBits >> 4) & 0x0f,
      };
      classificationCounts.set(classification, (classificationCounts.get(classification) ?? 0) + 1);
      visitPoint(point);
      decodedPointCount += 1;
    }
  } finally {
    lazPerf._free(filePtr);
    lazPerf._free(pointPtr);
    laszip.delete();
  }

  const sortedCounts = Object.fromEntries([...classificationCounts.entries()].sort(([a], [b]) => a - b).map(([key, count]) => [String(key), count]));
  return { header, decodedPointCount, classificationCounts: sortedCounts };
}
