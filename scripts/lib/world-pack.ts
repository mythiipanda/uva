import type { Vec2, WorldSnapshot, WorldTerrain } from "../../src/types/world";
import {
  AREA_KINDS,
  BUILDING_KINDS,
  BUILDING_MATERIALS,
  ID_PREFIXES,
  ID_STRING_TOKEN,
  LANDMARK_CATEGORIES,
  LINE_KINDS,
  POINT_KINDS,
  ROOF_KINDS,
  WORLD_PACK_MAGIC,
  WORLD_PACK_VERSION,
  enumIndex,
  quantizedDecimeters,
  PackWriter,
} from "../../src/game/world/pack-format";

const NUMERIC_ID = /^([nwr])(\d+)$/;
const textEncoder = new TextEncoder();

interface StringTable {
  values: string[];
  indices: Map<string, number>;
}

function createStringTable(): StringTable {
  return { values: [], indices: new Map() };
}

function intern(table: StringTable, value: string): number {
  const existing = table.indices.get(value);
  if (existing !== undefined) return existing;
  const index = table.values.length;
  table.values.push(value);
  table.indices.set(value, index);
  return index;
}

function numericId(id: string): { prefix: number; value: number } | null {
  const match = NUMERIC_ID.exec(id);
  if (!match) return null;
  const prefix = ID_PREFIXES.indexOf(match[1] as (typeof ID_PREFIXES)[number]);
  const value = Number(match[2]);
  if (prefix < 0 || !Number.isSafeInteger(value)) return null;
  return { prefix, value };
}

function internEntityStrings(table: StringTable, world: WorldSnapshot): void {
  intern(table, world.generatedAt);
  intern(table, world.attribution);
  intern(table, world.origin.label);
  for (const name of world.names) intern(table, name);
  for (const entity of [...world.buildings, ...world.lines, ...world.areas, ...world.points]) {
    if (!numericId(entity.id)) intern(table, entity.id);
  }
  for (const building of world.buildings) {
    if (building.landmarkId !== undefined) intern(table, building.landmarkId);
  }
  for (const point of world.points) {
    for (const [key, value] of Object.entries(point.tags ?? {})) {
      intern(table, key);
      intern(table, value);
    }
  }
  for (const landmark of world.landmarks) {
    intern(table, landmark.id);
    intern(table, landmark.name);
    intern(table, landmark.description);
  }
}

function writeStringTable(writer: PackWriter, table: StringTable): void {
  writer.writeVarint(table.values.length);
  for (const value of table.values) {
    const encoded = textEncoder.encode(value);
    writer.writeVarint(encoded.byteLength);
    writer.writeBytes(encoded);
  }
}

function stringRef(table: StringTable, value: string): number {
  const index = table.indices.get(value);
  if (index === undefined) throw new Error(`string table missing ${JSON.stringify(value)}`);
  return index;
}

function writeIds(writer: PackWriter, table: StringTable, ids: readonly string[]): void {
  const lastByPrefix = [0, 0, 0];
  for (const id of ids) {
    const numeric = numericId(id);
    if (numeric) {
      writer.writeVarint(numeric.prefix);
      writer.writeSignedVarint(numeric.value - (lastByPrefix[numeric.prefix] ?? 0));
      lastByPrefix[numeric.prefix] = numeric.value;
    } else {
      writer.writeVarint(ID_STRING_TOKEN);
      writer.writeVarint(stringRef(table, id));
    }
  }
}

function encodeRingPayload(ring: readonly Vec2[]): Uint8Array {
  const payload = new PackWriter();
  let previousX = 0;
  let previousZ = 0;
  for (const [x, z] of ring) {
    const qx = quantizedDecimeters(x, "ring x coordinate");
    const qz = quantizedDecimeters(z, "ring z coordinate");
    payload.writeSignedVarint(qx - previousX);
    payload.writeSignedVarint(qz - previousZ);
    previousX = qx;
    previousZ = qz;
  }
  return payload.finish();
}

function writeRing(writer: PackWriter, ring: readonly Vec2[]): void {
  const payload = encodeRingPayload(ring);
  writer.writeVarint(ring.length);
  writer.writeVarint(payload.byteLength);
  writer.writeBytes(payload);
}

function writeDecimeters(writer: PackWriter, value: number, label: string): void {
  writer.writeSignedVarint(quantizedDecimeters(value, label));
}

function writeOptionalIndex(writer: PackWriter, value: number | undefined): void {
  if (value === undefined) writer.writeVarint(0);
  else {
    if (!Number.isInteger(value) || value < 0) throw new Error(`invalid optional index ${value}`);
    writer.writeVarint(value + 1);
  }
}

function writeBuildings(writer: PackWriter, table: StringTable, world: WorldSnapshot): void {
  writer.writeVarint(world.buildings.length);
  writeIds(writer, table, world.buildings.map((building) => building.id));
  for (const building of world.buildings) {
    writer.writeU8(enumIndex(BUILDING_KINDS, building.kind, "building kind"));
    writer.writeU8(enumIndex(ROOF_KINDS, building.roof, "roof kind"));
    writer.writeU8(enumIndex(BUILDING_MATERIALS, building.material, "building material"));
    writeDecimeters(writer, building.height, "building height");
    if (building.levels === undefined) writer.writeVarint(0);
    else {
      if (!Number.isInteger(building.levels) || building.levels <= 0) throw new Error(`invalid building levels ${building.levels}`);
      writer.writeVarint(building.levels);
    }
    writeOptionalIndex(writer, building.nameIndex);
    writer.writeVarint(building.landmarkId === undefined ? 0 : stringRef(table, building.landmarkId) + 1);
    writeRing(writer, building.footprint);
    const holes = building.holes ?? [];
    writer.writeVarint(holes.length);
    for (const hole of holes) writeRing(writer, hole);
  }
}

function writeLines(writer: PackWriter, table: StringTable, world: WorldSnapshot): void {
  writer.writeVarint(world.lines.length);
  writeIds(writer, table, world.lines.map((line) => line.id));
  for (const line of world.lines) {
    writer.writeU8(enumIndex(LINE_KINDS, line.kind, "line kind"));
    writeDecimeters(writer, line.width, "line width");
    writeOptionalIndex(writer, line.nameIndex);
    writeRing(writer, line.points);
  }
}

function writeAreas(writer: PackWriter, table: StringTable, world: WorldSnapshot): void {
  writer.writeVarint(world.areas.length);
  writeIds(writer, table, world.areas.map((area) => area.id));
  for (const area of world.areas) {
    writer.writeU8(enumIndex(AREA_KINDS, area.kind, "area kind"));
    writeOptionalIndex(writer, area.nameIndex);
    writeRing(writer, area.outline);
    const holes = area.holes ?? [];
    writer.writeVarint(holes.length);
    for (const hole of holes) writeRing(writer, hole);
  }
}

function writePoints(writer: PackWriter, table: StringTable, world: WorldSnapshot): void {
  writer.writeVarint(world.points.length);
  writeIds(writer, table, world.points.map((point) => point.id));
  for (const point of world.points) {
    writer.writeU8(enumIndex(POINT_KINDS, point.kind, "point kind"));
    writeOptionalIndex(writer, point.nameIndex);
    writeDecimeters(writer, point.position[0], "point x coordinate");
    writeDecimeters(writer, point.position[1], "point z coordinate");
    const tags = Object.entries(point.tags ?? {});
    writer.writeVarint(tags.length);
    for (const [key, value] of tags) {
      writer.writeVarint(stringRef(table, key));
      writer.writeVarint(stringRef(table, value));
    }
  }
}

function writeLandmarks(writer: PackWriter, table: StringTable, world: WorldSnapshot): void {
  writer.writeVarint(world.landmarks.length);
  for (const landmark of world.landmarks) {
    writer.writeVarint(stringRef(table, landmark.id));
    writer.writeVarint(stringRef(table, landmark.name));
    writer.writeF64(landmark.position[0]);
    writer.writeF64(landmark.position[1]);
    writer.writeF64(landmark.radius);
    writer.writeU8(enumIndex(LANDMARK_CATEGORIES, landmark.category, "landmark category"));
    writer.writeVarint(stringRef(table, landmark.description));
    writer.writeU8(landmark.hidden === true ? 1 : 0);
  }
}

function writeTerrain(writer: PackWriter, terrain: WorldTerrain | undefined): void {
  if (terrain === undefined) {
    writer.writeU8(0);
    return;
  }
  const { cellSize, originX, originZ, cols, rows, heights } = terrain;
  if (!Number.isInteger(cols) || cols <= 0) throw new Error(`invalid terrain column count ${cols}`);
  if (!Number.isInteger(rows) || rows <= 0) throw new Error(`invalid terrain row count ${rows}`);
  if (cols > Math.floor(Number.MAX_SAFE_INTEGER / rows)) throw new Error("terrain dimensions exceed the safe integer range");
  const nodeCount = cols * rows;
  if (heights.length !== nodeCount) {
    throw new Error(`terrain height count ${heights.length} does not match ${cols} × ${rows} nodes`);
  }

  const cellSizeDm = quantizedDecimeters(cellSize, "terrain cell size");
  if (cellSizeDm <= 0) throw new Error(`terrain cell size ${cellSize} must quantize to a positive decimeter value`);
  const originXDm = quantizedDecimeters(originX, "terrain origin x");
  const originZDm = quantizedDecimeters(originZ, "terrain origin z");

  const payload = new PackWriter();
  for (let row = 0; row < rows; row += 1) {
    const rowOffset = row * cols;
    let previous = quantizedDecimeters(heights[rowOffset]!, `terrain height at row ${row}, column 0`);
    payload.writeSignedVarint(previous);
    for (let col = 1; col < cols; col += 1) {
      const value = quantizedDecimeters(heights[rowOffset + col]!, `terrain height at row ${row}, column ${col}`);
      payload.writeSignedVarint(value - previous);
      previous = value;
    }
  }
  const payloadBytes = payload.finish();

  writer.writeU8(1);
  writer.writeVarint(cellSizeDm);
  writer.writeSignedVarint(originXDm);
  writer.writeSignedVarint(originZDm);
  writer.writeVarint(cols);
  writer.writeVarint(rows);
  writer.writeVarint(payloadBytes.byteLength);
  writer.writeBytes(payloadBytes);
}

export function encodeWorldPack(world: WorldSnapshot): Uint8Array {
  const table = createStringTable();
  internEntityStrings(table, world);

  const writer = new PackWriter();
  for (const byte of WORLD_PACK_MAGIC) writer.writeU8(byte);
  writer.writeU8(WORLD_PACK_VERSION);
  writeStringTable(writer, table);

  writer.writeU8(world.source === "openstreetmap" ? 1 : 0);
  writer.writeVarint(stringRef(table, world.generatedAt));
  writer.writeVarint(stringRef(table, world.attribution));
  writer.writeF64(world.origin.lat);
  writer.writeF64(world.origin.lon);
  writer.writeVarint(stringRef(table, world.origin.label));
  writeDecimeters(writer, world.bounds.minX, "bounds minX");
  writeDecimeters(writer, world.bounds.minZ, "bounds minZ");
  writeDecimeters(writer, world.bounds.maxX, "bounds maxX");
  writeDecimeters(writer, world.bounds.maxZ, "bounds maxZ");

  writer.writeVarint(world.stats.buildingCount);
  writer.writeVarint(world.stats.lineCount);
  writer.writeVarint(world.stats.areaCount);
  writer.writeVarint(world.stats.pointCount);
  writer.writeVarint(world.stats.treeCount);

  writer.writeVarint(world.names.length);
  for (const name of world.names) writer.writeVarint(stringRef(table, name));

  writeBuildings(writer, table, world);
  writeLines(writer, table, world);
  writeAreas(writer, table, world);
  writePoints(writer, table, world);
  writeLandmarks(writer, table, world);
  writeTerrain(writer, world.terrain);
  return writer.finish();
}
