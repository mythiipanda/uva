import type { Vec2, WorldSnapshot, WorldTerrain } from "../../src/types/world";
import {
  ARCHITECTURE_CONFIDENCE,
  AREA_KINDS,
  BUILDING_KINDS,
  BUILDING_MATERIALS,
  BUILDING_TYPOLOGIES,
  ENTRANCE_TREATMENTS,
  FACADE_OPENINGS,
  FACADE_TRIMS,
  GROUND_FLOOR_TREATMENTS,
  ROOFLINE_TREATMENTS,
  ID_PREFIXES,
  ID_STRING_TOKEN,
  LANDMARK_CATEGORIES,
  LINE_CIRCULATION_FEATURES,
  LINE_KINDS,
  LINE_STRUCTURES,
  LINE_SURFACES,
  POINT_KINDS,
  ROOF_KINDS,
  STAIR_INCLINES,
  STAIR_RAMPS,
  WORLD_PACK_MAGIC,
  WORLD_PACK_VERSION,
  enumIndex,
  quantizedDecimeters,
  PackWriter,
  writeWorldCirculationSection,
} from "../../src/game/world/pack-format";
import { FACADE_PROFILES } from "../../src/game/world/architecture/profiles";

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

function internCirculationStrings(table: StringTable, value: unknown): void {
  if (typeof value === "string") {
    intern(table, value);
    return;
  }
  if (Array.isArray(value)) {
    for (const child of value) internCirculationStrings(table, child);
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) internCirculationStrings(table, child);
  }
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
  if (world.terrain?.provenance) intern(table, JSON.stringify(world.terrain.provenance));
  if (world.circulation) internCirculationStrings(table, world.circulation);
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

const ARCHITECTURE_MASK_OPENING = 1 << 0;
const ARCHITECTURE_MASK_GROUND_FLOOR = 1 << 1;
const ARCHITECTURE_MASK_TRIM = 1 << 2;
const ARCHITECTURE_MASK_ROOFLINE = 1 << 3;
const ARCHITECTURE_MASK_ENTRANCE = 1 << 4;
const ARCHITECTURE_MASK_FLOOR_PITCH = 1 << 5;
const ARCHITECTURE_MASK_BAY_PITCH = 1 << 6;
const ARCHITECTURE_MASK_WINDOW_WIDTH = 1 << 7;
const ARCHITECTURE_MASK_WINDOW_HEIGHT = 1 << 8;

function writeArchitecture(writer: PackWriter, building: WorldSnapshot["buildings"][number]): void {
  const architecture = building.architecture;
  if (!architecture) {
    writer.writeU8(0);
    return;
  }
  writer.writeU8(1);
  writer.writeU8(enumIndex(BUILDING_TYPOLOGIES, architecture.typology, "building typology"));
  writer.writeU8(enumIndex(ARCHITECTURE_CONFIDENCE, architecture.confidence, "architecture confidence"));
  writer.writeVarint(architecture.sourceFlags);
  writer.writeVarint(architecture.featureFlags);

  const profile = FACADE_PROFILES[architecture.typology];
  let mask = 0;
  if (architecture.opening !== profile.opening) mask |= ARCHITECTURE_MASK_OPENING;
  if (architecture.groundFloor !== profile.groundFloor) mask |= ARCHITECTURE_MASK_GROUND_FLOOR;
  if (architecture.trim !== profile.trim) mask |= ARCHITECTURE_MASK_TRIM;
  if (architecture.roofline !== profile.roofline) mask |= ARCHITECTURE_MASK_ROOFLINE;
  if (architecture.entrance !== profile.entrance) mask |= ARCHITECTURE_MASK_ENTRANCE;
  if (architecture.floorPitch !== undefined && architecture.floorPitch !== profile.floorPitch) mask |= ARCHITECTURE_MASK_FLOOR_PITCH;
  if (architecture.bayPitch !== undefined && architecture.bayPitch !== profile.bayPitch) mask |= ARCHITECTURE_MASK_BAY_PITCH;
  if (architecture.windowWidth !== undefined && architecture.windowWidth !== profile.windowWidth) mask |= ARCHITECTURE_MASK_WINDOW_WIDTH;
  if (architecture.windowHeight !== undefined && architecture.windowHeight !== profile.windowHeight) mask |= ARCHITECTURE_MASK_WINDOW_HEIGHT;
  writer.writeVarint(mask);

  if ((mask & ARCHITECTURE_MASK_OPENING) !== 0) writer.writeU8(enumIndex(FACADE_OPENINGS, architecture.opening, "facade opening"));
  if ((mask & ARCHITECTURE_MASK_GROUND_FLOOR) !== 0) writer.writeU8(enumIndex(GROUND_FLOOR_TREATMENTS, architecture.groundFloor, "ground floor treatment"));
  if ((mask & ARCHITECTURE_MASK_TRIM) !== 0) writer.writeU8(enumIndex(FACADE_TRIMS, architecture.trim, "facade trim"));
  if ((mask & ARCHITECTURE_MASK_ROOFLINE) !== 0) writer.writeU8(enumIndex(ROOFLINE_TREATMENTS, architecture.roofline, "roofline treatment"));
  if ((mask & ARCHITECTURE_MASK_ENTRANCE) !== 0) writer.writeU8(enumIndex(ENTRANCE_TREATMENTS, architecture.entrance, "entrance treatment"));
  if ((mask & ARCHITECTURE_MASK_FLOOR_PITCH) !== 0) writeDecimeters(writer, architecture.floorPitch!, "architecture floor pitch");
  if ((mask & ARCHITECTURE_MASK_BAY_PITCH) !== 0) writeDecimeters(writer, architecture.bayPitch!, "architecture bay pitch");
  if ((mask & ARCHITECTURE_MASK_WINDOW_WIDTH) !== 0) writeDecimeters(writer, architecture.windowWidth!, "architecture window width");
  if ((mask & ARCHITECTURE_MASK_WINDOW_HEIGHT) !== 0) writeDecimeters(writer, architecture.windowHeight!, "architecture window height");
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
    writeArchitecture(writer, building);
    writeRing(writer, building.footprint);
    const holes = building.holes ?? [];
    writer.writeVarint(holes.length);
    for (const hole of holes) writeRing(writer, hole);
  }
}

const CIRCULATION_MASK_FEATURE = 1 << 0;
const CIRCULATION_MASK_SURFACE = 1 << 1;
const CIRCULATION_MASK_STRUCTURE = 1 << 2;
const CIRCULATION_MASK_LAYER = 1 << 3;
const CIRCULATION_MASK_COVERED = 1 << 4;
const CIRCULATION_MASK_EXPLICIT_WIDTH = 1 << 5;
const CIRCULATION_MASK_STAIRS = 1 << 6;

const STAIRS_MASK_INCLINE = 1 << 0;
const STAIRS_MASK_STEP_COUNT = 1 << 1;
const STAIRS_MASK_HANDRAIL = 1 << 2;
const STAIRS_MASK_RAMP = 1 << 3;

function writeLineCirculation(writer: PackWriter, line: WorldSnapshot["lines"][number]): void {
  const circulation = line.circulation;
  if (!circulation) {
    writer.writeVarint(0);
    return;
  }
  let mask = CIRCULATION_MASK_FEATURE;
  if (circulation.surface !== undefined) mask |= CIRCULATION_MASK_SURFACE;
  if (circulation.structure !== undefined) mask |= CIRCULATION_MASK_STRUCTURE;
  if (circulation.layer !== undefined) mask |= CIRCULATION_MASK_LAYER;
  if (circulation.covered === true) mask |= CIRCULATION_MASK_COVERED;
  if (circulation.explicitWidth === true) mask |= CIRCULATION_MASK_EXPLICIT_WIDTH;
  if (circulation.stairs !== undefined) mask |= CIRCULATION_MASK_STAIRS;
  writer.writeVarint(mask);

  writer.writeU8(enumIndex(LINE_CIRCULATION_FEATURES, circulation.feature, "line circulation feature"));
  if (circulation.surface !== undefined) writer.writeU8(enumIndex(LINE_SURFACES, circulation.surface, "line surface"));
  if (circulation.structure !== undefined) writer.writeU8(enumIndex(LINE_STRUCTURES, circulation.structure, "line structure"));
  if (circulation.layer !== undefined) {
    if (!Number.isInteger(circulation.layer) || Math.abs(circulation.layer) > 20) throw new Error(`invalid line layer ${circulation.layer}`);
    writer.writeSignedVarint(circulation.layer);
  }
  if (circulation.stairs !== undefined) {
    const stairs = circulation.stairs;
    let stairMask = 0;
    if (stairs.incline !== undefined) stairMask |= STAIRS_MASK_INCLINE;
    if (stairs.stepCount !== undefined) stairMask |= STAIRS_MASK_STEP_COUNT;
    if (stairs.handrail !== undefined) stairMask |= STAIRS_MASK_HANDRAIL;
    if (stairs.ramp !== undefined) stairMask |= STAIRS_MASK_RAMP;
    writer.writeVarint(stairMask);
    if (stairs.incline !== undefined) writer.writeU8(enumIndex(STAIR_INCLINES, stairs.incline, "stair incline"));
    if (stairs.stepCount !== undefined) {
      if (!Number.isInteger(stairs.stepCount) || stairs.stepCount <= 0 || stairs.stepCount >= 1000) throw new Error(`invalid stair count ${stairs.stepCount}`);
      writer.writeVarint(stairs.stepCount);
    }
    if (stairs.handrail !== undefined) writer.writeU8(stairs.handrail ? 1 : 0);
    if (stairs.ramp !== undefined) writer.writeU8(enumIndex(STAIR_RAMPS, stairs.ramp, "stair ramp"));
  }
}

function writeLines(writer: PackWriter, table: StringTable, world: WorldSnapshot): void {
  writer.writeVarint(world.lines.length);
  writeIds(writer, table, world.lines.map((line) => line.id));
  for (const line of world.lines) {
    writer.writeU8(enumIndex(LINE_KINDS, line.kind, "line kind"));
    writeDecimeters(writer, line.width, "line width");
    writeOptionalIndex(writer, line.nameIndex);
    writeLineCirculation(writer, line);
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

function quantizedUnits(value: number, unitsPerMeter: number, label: string): number {
  if (!Number.isFinite(value)) throw new Error(`${label} must be finite`);
  const quantized = Math.round(value * unitsPerMeter);
  if (!Number.isSafeInteger(quantized)) throw new Error(`${label} is outside the integer terrain range`);
  return quantized;
}

function writeHeightGridPayload(writer: PackWriter, grid: {
  cellSize: number;
  originX: number;
  originZ: number;
  cols: number;
  rows: number;
  heights: ArrayLike<number>;
}, unitsPerMeter: number, label: string): void {
  const { cellSize, originX, originZ, cols, rows, heights } = grid;
  if (!Number.isInteger(cols) || cols <= 0) throw new Error(`invalid ${label} column count ${cols}`);
  if (!Number.isInteger(rows) || rows <= 0) throw new Error(`invalid ${label} row count ${rows}`);
  if (cols > Math.floor(Number.MAX_SAFE_INTEGER / rows)) throw new Error(`${label} dimensions exceed the safe integer range`);
  const nodeCount = cols * rows;
  if (heights.length !== nodeCount) {
    throw new Error(`${label} height count ${heights.length} does not match ${cols} × ${rows} nodes`);
  }

  const cellSizeDm = quantizedDecimeters(cellSize, `${label} cell size`);
  if (cellSizeDm <= 0) throw new Error(`${label} cell size ${cellSize} must quantize to a positive decimeter value`);
  const originXDm = quantizedDecimeters(originX, `${label} origin x`);
  const originZDm = quantizedDecimeters(originZ, `${label} origin z`);

  const payload = new PackWriter();
  for (let row = 0; row < rows; row += 1) {
    const rowOffset = row * cols;
    let previous = quantizedUnits(heights[rowOffset]!, unitsPerMeter, `${label} height at row ${row}, column 0`);
    payload.writeSignedVarint(previous);
    for (let col = 1; col < cols; col += 1) {
      const value = quantizedUnits(heights[rowOffset + col]!, unitsPerMeter, `${label} height at row ${row}, column ${col}`);
      payload.writeSignedVarint(value - previous);
      previous = value;
    }
  }
  const payloadBytes = payload.finish();

  writer.writeVarint(cellSizeDm);
  writer.writeSignedVarint(originXDm);
  writer.writeSignedVarint(originZDm);
  writer.writeVarint(cols);
  writer.writeVarint(rows);
  writer.writeVarint(payloadBytes.byteLength);
  writer.writeBytes(payloadBytes);
}

function writeTerrain(writer: PackWriter, table: StringTable, terrain: WorldTerrain | undefined): void {
  if (terrain === undefined) {
    writer.writeU8(0);
    return;
  }
  writer.writeU8(1);
  writeHeightGridPayload(writer, terrain, 10, "terrain");

  const inner = terrain.inner;
  writer.writeU8(inner ? 1 : 0);
  if (inner) {
    writeHeightGridPayload(writer, inner, 100, "inner terrain");
    writer.writeVarint(quantizedDecimeters(inner.blendMeters, "inner terrain blend width"));
  }

  writer.writeU8(terrain.provenance ? 1 : 0);
  if (terrain.provenance) writer.writeVarint(stringRef(table, JSON.stringify(terrain.provenance)));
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
  writeTerrain(writer, table, world.terrain);
  writeWorldCirculationSection(writer, world.circulation, (value) => stringRef(table, value));
  return writer.finish();
}
