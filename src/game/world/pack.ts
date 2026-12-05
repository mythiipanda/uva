import type { Vec2, WorldArea, WorldBuilding, WorldHeightGrid, WorldLine, WorldLineCirculation, WorldSnapshot, WorldTerrain, WorldTerrainProvenance } from "@/types/world";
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
  enumValue,
  PackReader,
  readWorldCirculationSection,
} from "./pack-format";
import { FACADE_PROFILES } from "./architecture/profiles";
import { markQuantizedHeightStorage } from "./terrain-height-storage";

interface RingRef {
  count: number;
  byteLength: number;
  offset: number;
}

function readRingRef(reader: PackReader): RingRef {
  const count = reader.readVarint();
  const byteLength = reader.readVarint();
  const offset = reader.offset;
  reader.skip(byteLength);
  return { count, byteLength, offset };
}

function decodeRing(source: Uint8Array, count: number, byteLength: number, offset: number): Vec2[] {
  const reader = new PackReader(source, offset);
  const ring: Vec2[] = new Array(count);
  let x = 0;
  let z = 0;
  for (let index = 0; index < count; index += 1) {
    x += reader.readSignedVarint();
    z += reader.readSignedVarint();
    ring[index] = [x / 10, z / 10];
  }
  if (reader.offset !== offset + byteLength) throw new Error("world pack ring payload length mismatch");
  return ring;
}

function decodeRingRef(source: Uint8Array, ref: RingRef): Vec2[] {
  return decodeRing(source, ref.count, ref.byteLength, ref.offset);
}

abstract class PackedRingEntity {
  private ringCache: WeakRef<Vec2[]> | undefined;

  protected constructor(
    private readonly source: Uint8Array,
    private readonly ringCount: number,
    private readonly ringByteLength: number,
    private readonly ringOffset: number,
  ) {}

  protected packedRing(): Vec2[] {
    const existing = this.ringCache?.deref();
    if (existing) return existing;
    const decoded = decodeRing(this.source, this.ringCount, this.ringByteLength, this.ringOffset);
    this.ringCache = new WeakRef(decoded);
    return decoded;
  }
}

abstract class PackedHolesEntity {
  private holesCache: WeakRef<Vec2[][]> | undefined;

  protected constructor(
    private readonly source: Uint8Array,
    private readonly holeRefs: readonly RingRef[] | undefined,
  ) {}

  protected packedHoles(): Vec2[][] | undefined {
    if (!this.holeRefs) return undefined;
    const existing = this.holesCache?.deref();
    if (existing) return existing;
    const decoded = this.holeRefs.map((ref) => decodeRingRef(this.source, ref));
    this.holesCache = new WeakRef(decoded);
    return decoded;
  }
}

class PackedWorldBuilding extends PackedRingEntity implements WorldBuilding {
  levels?: number;
  nameIndex?: number;
  landmarkId?: string;
  architecture?: NonNullable<WorldBuilding["architecture"]>;

  constructor(
    readonly id: string,
    readonly height: number,
    readonly kind: WorldBuilding["kind"],
    readonly roof: WorldBuilding["roof"],
    readonly material: WorldBuilding["material"],
    source: Uint8Array,
    footprint: RingRef,
    holes: readonly RingRef[],
  ) {
    super(source, footprint.count, footprint.byteLength, footprint.offset);
    definePackedHoles(this, source, holes);
  }

  get footprint(): Vec2[] {
    return this.packedRing();
  }
}

class PackedHolesValue extends PackedHolesEntity {
  constructor(source: Uint8Array, refs: readonly RingRef[] | undefined) {
    super(source, refs);
  }

  get value(): Vec2[][] | undefined {
    return this.packedHoles();
  }
}

class PackedWorldLine extends PackedRingEntity implements WorldLine {
  nameIndex?: number;
  circulation?: WorldLineCirculation;

  constructor(
    readonly id: string,
    readonly kind: WorldLine["kind"],
    readonly width: number,
    source: Uint8Array,
    points: RingRef,
  ) {
    super(source, points.count, points.byteLength, points.offset);
  }

  get points(): Vec2[] {
    return this.packedRing();
  }
}

class PackedWorldArea extends PackedRingEntity implements WorldArea {
  nameIndex?: number;

  constructor(
    readonly id: string,
    readonly kind: WorldArea["kind"],
    source: Uint8Array,
    outline: RingRef,
    holes: readonly RingRef[],
  ) {
    super(source, outline.count, outline.byteLength, outline.offset);
    definePackedHoles(this, source, holes);
  }

  get outline(): Vec2[] {
    return this.packedRing();
  }
}

function definePackedHoles(target: object, source: Uint8Array, holes: readonly RingRef[]): void {
  if (holes.length === 0) return;
  const holesValue = new PackedHolesValue(source, holes);
  Object.defineProperty(target, "holes", {
    enumerable: true,
    configurable: true,
    get: () => holesValue.value,
  });
}

function readString(reader: PackReader, strings: readonly string[]): string {
  const index = reader.readVarint();
  const value = strings[index];
  if (value === undefined) throw new Error(`world pack string index ${index} out of range`);
  return value;
}

function readOptionalIndex(reader: PackReader): number | undefined {
  const value = reader.readVarint();
  return value === 0 ? undefined : value - 1;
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

function readArchitecture(reader: PackReader): NonNullable<WorldBuilding["architecture"]> | undefined {
  const present = reader.readU8();
  if (present === 0) return undefined;
  if (present !== 1) throw new Error(`invalid architecture presence flag ${present}`);
  const typology = enumValue(BUILDING_TYPOLOGIES, reader.readU8(), "building typology");
  const confidence = enumValue(ARCHITECTURE_CONFIDENCE, reader.readU8(), "architecture confidence");
  const sourceFlags = reader.readVarint();
  const featureFlags = reader.readVarint();
  const mask = reader.readVarint();
  if (mask >= 1 << 9) throw new Error(`unsupported architecture override mask ${mask}`);
  const profile = FACADE_PROFILES[typology];
  const architecture: NonNullable<WorldBuilding["architecture"]> = {
    typology,
    opening: profile.opening,
    groundFloor: profile.groundFloor,
    trim: profile.trim,
    roofline: profile.roofline,
    entrance: profile.entrance,
    floorPitch: profile.floorPitch,
    bayPitch: profile.bayPitch,
    windowWidth: profile.windowWidth,
    windowHeight: profile.windowHeight,
    confidence,
    sourceFlags,
    featureFlags,
  };
  if ((mask & ARCHITECTURE_MASK_OPENING) !== 0) architecture.opening = enumValue(FACADE_OPENINGS, reader.readU8(), "facade opening");
  if ((mask & ARCHITECTURE_MASK_GROUND_FLOOR) !== 0) architecture.groundFloor = enumValue(GROUND_FLOOR_TREATMENTS, reader.readU8(), "ground floor treatment");
  if ((mask & ARCHITECTURE_MASK_TRIM) !== 0) architecture.trim = enumValue(FACADE_TRIMS, reader.readU8(), "facade trim");
  if ((mask & ARCHITECTURE_MASK_ROOFLINE) !== 0) architecture.roofline = enumValue(ROOFLINE_TREATMENTS, reader.readU8(), "roofline treatment");
  if ((mask & ARCHITECTURE_MASK_ENTRANCE) !== 0) architecture.entrance = enumValue(ENTRANCE_TREATMENTS, reader.readU8(), "entrance treatment");
  if ((mask & ARCHITECTURE_MASK_FLOOR_PITCH) !== 0) architecture.floorPitch = reader.readSignedVarint() / 10;
  if ((mask & ARCHITECTURE_MASK_BAY_PITCH) !== 0) architecture.bayPitch = reader.readSignedVarint() / 10;
  if ((mask & ARCHITECTURE_MASK_WINDOW_WIDTH) !== 0) architecture.windowWidth = reader.readSignedVarint() / 10;
  if ((mask & ARCHITECTURE_MASK_WINDOW_HEIGHT) !== 0) architecture.windowHeight = reader.readSignedVarint() / 10;
  return architecture;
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

function readLineCirculation(reader: PackReader): WorldLineCirculation | undefined {
  const mask = reader.readVarint();
  if (mask === 0) return undefined;
  if (mask >= 1 << 7) throw new Error(`unsupported line circulation mask ${mask}`);
  if ((mask & CIRCULATION_MASK_FEATURE) === 0) throw new Error(`line circulation mask ${mask} is missing its feature`);
  const feature = enumValue(LINE_CIRCULATION_FEATURES, reader.readU8(), "line circulation feature");
  const circulation: WorldLineCirculation = { feature };
  if ((mask & CIRCULATION_MASK_SURFACE) !== 0) circulation.surface = enumValue(LINE_SURFACES, reader.readU8(), "line surface");
  if ((mask & CIRCULATION_MASK_STRUCTURE) !== 0) circulation.structure = enumValue(LINE_STRUCTURES, reader.readU8(), "line structure");
  if ((mask & CIRCULATION_MASK_LAYER) !== 0) {
    circulation.layer = reader.readSignedVarint();
    if (Math.abs(circulation.layer) > 20) throw new Error(`invalid line layer ${circulation.layer}`);
  }
  if ((mask & CIRCULATION_MASK_COVERED) !== 0) circulation.covered = true;
  if ((mask & CIRCULATION_MASK_EXPLICIT_WIDTH) !== 0) circulation.explicitWidth = true;
  if ((mask & CIRCULATION_MASK_STAIRS) !== 0) {
    const stairMask = reader.readVarint();
    if (stairMask >= 1 << 4) throw new Error(`unsupported stair metadata mask ${stairMask}`);
    const stairs: NonNullable<WorldLineCirculation["stairs"]> = {};
    if ((stairMask & STAIRS_MASK_INCLINE) !== 0) stairs.incline = enumValue(STAIR_INCLINES, reader.readU8(), "stair incline");
    if ((stairMask & STAIRS_MASK_STEP_COUNT) !== 0) {
      stairs.stepCount = reader.readVarint();
      if (stairs.stepCount <= 0 || stairs.stepCount >= 1000) throw new Error(`invalid stair count ${stairs.stepCount}`);
    }
    if ((stairMask & STAIRS_MASK_HANDRAIL) !== 0) {
      const handrail = reader.readU8();
      if (handrail > 1) throw new Error(`invalid stair handrail flag ${handrail}`);
      stairs.handrail = handrail === 1;
    }
    if ((stairMask & STAIRS_MASK_RAMP) !== 0) stairs.ramp = enumValue(STAIR_RAMPS, reader.readU8(), "stair ramp");
    circulation.stairs = stairs;
  }
  return circulation;
}

function readIds(reader: PackReader, strings: readonly string[], count: number): string[] {
  const ids: string[] = new Array(count);
  const lastByPrefix = [0, 0, 0];
  for (let index = 0; index < count; index += 1) {
    const token = reader.readVarint();
    if (token < ID_PREFIXES.length) {
      const delta = reader.readSignedVarint();
      const value = (lastByPrefix[token] ?? 0) + delta;
      if (!Number.isSafeInteger(value) || value < 0) throw new Error("world pack numeric id out of range");
      lastByPrefix[token] = value;
      ids[index] = `${ID_PREFIXES[token]}${value}`;
    } else if (token === ID_STRING_TOKEN) {
      ids[index] = readString(reader, strings);
    } else {
      throw new Error(`world pack id token ${token} out of range`);
    }
  }
  return ids;
}

function readHoleRefs(reader: PackReader): RingRef[] {
  const count = reader.readVarint();
  if (count === 0) return [];
  const refs: RingRef[] = new Array(count);
  for (let index = 0; index < count; index += 1) refs[index] = readRingRef(reader);
  return refs;
}

function metersFromDecimeters(value: number, label: string): number {
  if (!Number.isSafeInteger(value)) throw new Error(`${label} is outside the decimeter integer range`);
  const meters = value / 10;
  if (!Number.isFinite(meters)) throw new Error(`${label} must decode to a finite value`);
  return meters;
}

function readHeightGridPayload(reader: PackReader, unitsPerMeter: number, label: string): WorldHeightGrid {
  const cellSizeDm = reader.readVarint();
  if (cellSizeDm <= 0) throw new Error(`invalid ${label} cell size ${metersFromDecimeters(cellSizeDm, `${label} cell size`)}`);
  const originXDm = reader.readSignedVarint();
  const originZDm = reader.readSignedVarint();
  const cols = reader.readVarint();
  const rows = reader.readVarint();
  if (!Number.isInteger(cols) || cols <= 0) throw new Error(`invalid ${label} column count ${cols}`);
  if (!Number.isInteger(rows) || rows <= 0) throw new Error(`invalid ${label} row count ${rows}`);
  if (cols > Math.floor(Number.MAX_SAFE_INTEGER / rows)) throw new Error(`${label} dimensions exceed the safe integer range`);
  const nodeCount = cols * rows;
  const byteLength = reader.readVarint();
  if (byteLength < nodeCount) throw new Error(`${label} height payload is too short for its dimensions`);

  const payload = new PackReader(reader.readBytes(byteLength));
  const heights = new Float32Array(nodeCount);
  markQuantizedHeightStorage(heights, unitsPerMeter);
  for (let row = 0; row < rows; row += 1) {
    const rowOffset = row * cols;
    let heightUnits = payload.readSignedVarint();
    heights[rowOffset] = heightUnits / unitsPerMeter;
    for (let col = 1; col < cols; col += 1) {
      heightUnits += payload.readSignedVarint();
      if (!Number.isSafeInteger(heightUnits)) throw new Error(`${label} height at row ${row}, column ${col} is outside the integer terrain range`);
      heights[rowOffset + col] = heightUnits / unitsPerMeter;
    }
  }
  payload.expectEnd();

  return {
    cellSize: metersFromDecimeters(cellSizeDm, `${label} cell size`),
    originX: metersFromDecimeters(originXDm, `${label} origin x`),
    originZ: metersFromDecimeters(originZDm, `${label} origin z`),
    cols,
    rows,
    heights,
  };
}

function parseTerrainProvenance(encoded: string): WorldTerrainProvenance {
  const parsed: unknown = JSON.parse(encoded);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("terrain provenance is not an object");
  const provenance = parsed as Partial<WorldTerrainProvenance>;
  if (typeof provenance.generatedAt !== "string" || typeof provenance.generatorVersion !== "string" || !provenance.outer) {
    throw new Error("terrain provenance is missing required fields");
  }
  return provenance as WorldTerrainProvenance;
}

function readTerrain(reader: PackReader, strings: readonly string[]): WorldTerrain | undefined {
  const present = reader.readU8();
  if (present === 0) return undefined;
  if (present !== 1) throw new Error(`invalid terrain presence flag ${present}`);

  const outer = readHeightGridPayload(reader, 10, "terrain");
  const terrain: WorldTerrain = outer;
  const innerPresent = reader.readU8();
  if (innerPresent > 1) throw new Error(`invalid inner terrain presence flag ${innerPresent}`);
  if (innerPresent === 1) {
    const innerGrid = readHeightGridPayload(reader, 100, "inner terrain");
    const blendDm = reader.readVarint();
    const inner: NonNullable<WorldTerrain["inner"]> = {
      ...innerGrid,
      blendMeters: metersFromDecimeters(blendDm, "inner terrain blend width"),
    };
    const ratio = terrain.cellSize / inner.cellSize;
    const aligned = (value: number, origin: number, cell: number): boolean => Math.abs((value - origin) / cell - Math.round((value - origin) / cell)) < 1e-7;
    const innerMaxX = inner.originX + (inner.cols - 1) * inner.cellSize;
    const innerMaxZ = inner.originZ + (inner.rows - 1) * inner.cellSize;
    const outerMaxX = terrain.originX + (terrain.cols - 1) * terrain.cellSize;
    const outerMaxZ = terrain.originZ + (terrain.rows - 1) * terrain.cellSize;
    if (!Number.isInteger(ratio) || ratio < 1) throw new Error("inner terrain cell size does not divide the outer terrain cell size");
    if (!aligned(inner.originX, terrain.originX, terrain.cellSize) || !aligned(inner.originZ, terrain.originZ, terrain.cellSize)) {
      throw new Error("inner terrain origin is not aligned to the outer terrain lattice");
    }
    if (!aligned(innerMaxX, terrain.originX, terrain.cellSize) || !aligned(innerMaxZ, terrain.originZ, terrain.cellSize)) {
      throw new Error("inner terrain extent is not aligned to the outer terrain lattice");
    }
    if (inner.originX < terrain.originX || innerMaxX > outerMaxX || inner.originZ < terrain.originZ || innerMaxZ > outerMaxZ) {
      throw new Error("inner terrain extent is not covered by the outer terrain grid");
    }
    if (!Number.isFinite(inner.blendMeters) || inner.blendMeters <= 0 || inner.blendMeters * 2 >= Math.min(innerMaxX - inner.originX, innerMaxZ - inner.originZ)) {
      throw new Error("invalid inner terrain blend width");
    }
    terrain.inner = inner;
  }

  const provenancePresent = reader.readU8();
  if (provenancePresent > 1) throw new Error(`invalid terrain provenance presence flag ${provenancePresent}`);
  if (provenancePresent === 1) terrain.provenance = parseTerrainProvenance(readString(reader, strings));
  return terrain;
}

export function decodeWorldPack(input: ArrayBuffer | Uint8Array): WorldSnapshot {
  const reader = new PackReader(input);
  for (const expected of WORLD_PACK_MAGIC) {
    if (reader.readU8() !== expected) throw new Error("invalid world pack magic");
  }
  const packVersion = reader.readU8();
  if (packVersion !== WORLD_PACK_VERSION) {
    throw new Error(`unsupported world pack version ${packVersion}; regenerate world.bin with the current world pipeline`);
  }

  const stringCount = reader.readVarint();
  const strings: string[] = new Array(stringCount);
  const textDecoder = new TextDecoder();
  for (let index = 0; index < stringCount; index += 1) {
    strings[index] = textDecoder.decode(reader.readBytes(reader.readVarint()));
  }

  const sourceToken = reader.readU8();
  if (sourceToken > 1) throw new Error(`unsupported world source token ${sourceToken}`);
  const generatedAt = readString(reader, strings);
  const attribution = readString(reader, strings);
  const originLat = reader.readF64();
  const originLon = reader.readF64();
  const originLabel = readString(reader, strings);
  if (originLabel !== "rotunda") throw new Error(`unsupported world origin label ${originLabel}`);
  const bounds = {
    minX: reader.readSignedVarint() / 10,
    minZ: reader.readSignedVarint() / 10,
    maxX: reader.readSignedVarint() / 10,
    maxZ: reader.readSignedVarint() / 10,
  };
  const stats = {
    buildingCount: reader.readVarint(),
    lineCount: reader.readVarint(),
    areaCount: reader.readVarint(),
    pointCount: reader.readVarint(),
    treeCount: reader.readVarint(),
  };

  const nameCount = reader.readVarint();
  const names: string[] = new Array(nameCount);
  for (let index = 0; index < nameCount; index += 1) names[index] = readString(reader, strings);

  const sourceBytes = reader.bytes;

  const buildingCount = reader.readVarint();
  const buildingIds = readIds(reader, strings, buildingCount);
  const buildings: WorldSnapshot["buildings"] = new Array(buildingCount);
  for (let index = 0; index < buildingCount; index += 1) {
    const kind = enumValue(BUILDING_KINDS, reader.readU8(), "building kind");
    const roof = enumValue(ROOF_KINDS, reader.readU8(), "roof kind");
    const material = enumValue(BUILDING_MATERIALS, reader.readU8(), "building material");
    const height = reader.readSignedVarint() / 10;
    const levelsValue = reader.readVarint();
    const nameIndex = readOptionalIndex(reader);
    const landmarkValue = reader.readVarint();
    const architecture = readArchitecture(reader);
    const footprint = readRingRef(reader);
    const holes = readHoleRefs(reader);
    const building = new PackedWorldBuilding(buildingIds[index]!, height, kind, roof, material, sourceBytes, footprint, holes);
    if (architecture !== undefined) building.architecture = architecture;
    if (levelsValue !== 0) building.levels = levelsValue;
    if (nameIndex !== undefined) building.nameIndex = nameIndex;
    if (landmarkValue !== 0) {
      const landmarkId = strings[landmarkValue - 1];
      if (landmarkId === undefined) throw new Error("world pack landmark reference out of range");
      building.landmarkId = landmarkId;
    }
    buildings[index] = building;
  }

  const lineCount = reader.readVarint();
  const lineIds = readIds(reader, strings, lineCount);
  const lines: WorldSnapshot["lines"] = new Array(lineCount);
  for (let index = 0; index < lineCount; index += 1) {
    const kind = enumValue(LINE_KINDS, reader.readU8(), "line kind");
    const width = reader.readSignedVarint() / 10;
    const nameIndex = readOptionalIndex(reader);
    const circulation = readLineCirculation(reader);
    const pointsRef = readRingRef(reader);
    const line = new PackedWorldLine(lineIds[index]!, kind, width, sourceBytes, pointsRef);
    if (nameIndex !== undefined) line.nameIndex = nameIndex;
    if (circulation !== undefined) line.circulation = circulation;
    lines[index] = line;
  }

  const areaCount = reader.readVarint();
  const areaIds = readIds(reader, strings, areaCount);
  const areas: WorldSnapshot["areas"] = new Array(areaCount);
  for (let index = 0; index < areaCount; index += 1) {
    const kind = enumValue(AREA_KINDS, reader.readU8(), "area kind");
    const nameIndex = readOptionalIndex(reader);
    const outline = readRingRef(reader);
    const holes = readHoleRefs(reader);
    const area = new PackedWorldArea(areaIds[index]!, kind, sourceBytes, outline, holes);
    if (nameIndex !== undefined) area.nameIndex = nameIndex;
    areas[index] = area;
  }

  const pointCount = reader.readVarint();
  const pointIds = readIds(reader, strings, pointCount);
  const points: WorldSnapshot["points"] = new Array(pointCount);
  for (let index = 0; index < pointCount; index += 1) {
    const kind = enumValue(POINT_KINDS, reader.readU8(), "point kind");
    const nameIndex = readOptionalIndex(reader);
    const x = reader.readSignedVarint() / 10;
    const z = reader.readSignedVarint() / 10;
    const tagCount = reader.readVarint();
    const point: WorldSnapshot["points"][number] = {
      id: pointIds[index]!,
      position: [x, z],
      kind,
    };
    if (nameIndex !== undefined) point.nameIndex = nameIndex;
    if (tagCount > 0) {
      const tags: Record<string, string> = {};
      for (let tagIndex = 0; tagIndex < tagCount; tagIndex += 1) {
        tags[readString(reader, strings)] = readString(reader, strings);
      }
      point.tags = tags;
    }
    points[index] = point;
  }

  const landmarkCount = reader.readVarint();
  const landmarks: WorldSnapshot["landmarks"] = new Array(landmarkCount);
  for (let index = 0; index < landmarkCount; index += 1) {
    const id = readString(reader, strings);
    const name = readString(reader, strings);
    const x = reader.readF64();
    const z = reader.readF64();
    const radius = reader.readF64();
    const category = enumValue(LANDMARK_CATEGORIES, reader.readU8(), "landmark category");
    const description = readString(reader, strings);
    const hidden = reader.readU8();
    if (hidden > 1) throw new Error(`invalid hidden flag ${hidden}`);
    landmarks[index] = {
      id,
      name,
      position: [x, z],
      radius,
      category,
      description,
      ...(hidden === 1 ? { hidden: true } : {}),
    };
  }

  const terrain = readTerrain(reader, strings);
  const circulation = readWorldCirculationSection(reader, strings);
  reader.expectEnd();
  return {
    schemaVersion: 3,
    generatedAt,
    source: sourceToken === 1 ? "openstreetmap" : "placeholder",
    attribution,
    origin: { lat: originLat, lon: originLon, label: "rotunda" },
    bounds,
    names,
    buildings,
    lines,
    areas,
    points,
    landmarks,
    ...(terrain === undefined ? {} : { terrain }),
    ...(circulation === undefined ? {} : { circulation }),
    stats,
  };
}
