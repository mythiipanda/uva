import type {
  ArchitectureConfidence,
  CirculationAssembly,
  CirculationConfidence,
  CirculationCrossing,
  CirculationInsufficientReason,
  CirculationLevel,
  CirculationQuantity,
  CirculationRejectedCorridor,
  CirculationStation,
  CirculationUse,
  CirculationValueBasis,
  WorldCirculation,
  BuildingKind,
  BuildingTypology,
  EntranceTreatment,
  FacadeOpening,
  FacadeTrim,
  GroundFloorTreatment,
  LandmarkCategory,
  RoofKind,
  RooflineTreatment,
  WorldArea,
  WorldBuilding,
  WorldLine,
  WorldLineFeature,
  WorldLineStairs,
  WorldLineStructure,
  WorldLineSurface,
  WorldPoint,
} from "@/types/world";

export const WORLD_PACK_MAGIC = [0x55, 0x56, 0x41, 0x57] as const;
/**
 * Current binary world contract: facade architecture metadata, nested measured terrain,
 * typed line circulation metadata, and the sparse confidence-gated CIRC-SC circulation payload
 * encoded in east-up-south coordinates. Version 4 combined architecture and nested terrain;
 * version 5 changed the horizontal coordinate meaning; version 6 added compact circulation tags;
 * version 8 adds first-class central ground-object point kinds. Circulation schema v2 records carry
 * additional admission and exact rejection-interval metadata inside the circulation section while
 * schema v1 keeps the original v8 byte layout. Regenerate `public/data/world.bin`; older
 * packs are deliberately rejected rather than migration-decoded.
 */
export const WORLD_PACK_VERSION = 8;

export const BUILDING_KINDS = [
  "academic",
  "residential",
  "athletics",
  "medical",
  "parking",
  "religious",
  "commercial",
  "service",
  "landmark",
  "other",
] as const satisfies readonly BuildingKind[];

export const ROOF_KINDS = ["flat", "hipped", "gabled", "dome", "custom"] as const satisfies readonly RoofKind[];

export const BUILDING_MATERIALS = ["brick", "white", "concrete", "glass", "unknown"] as const satisfies readonly WorldBuilding["material"][];

export const BUILDING_TYPOLOGIES = [
  "jeffersonian",
  "classical-academic",
  "terrace-range",
  "georgian-revival",
  "postwar-modern",
  "contemporary",
  "residential-college",
  "small-house",
  "corner-storefront",
  "parking",
  "athletic",
  "medical-campus",
  "utilitarian",
  "generic",
] as const satisfies readonly BuildingTypology[];

export const FACADE_OPENINGS = ["blank", "punched", "ribbon", "curtain", "storefront", "garage", "sparse", "punched-large"] as const satisfies readonly FacadeOpening[];
export const GROUND_FLOOR_TREATMENTS = ["punched", "arcade", "storefront", "garage-open", "curtain", "service", "blank"] as const satisfies readonly GroundFloorTreatment[];
export const FACADE_TRIMS = ["painted-white", "stone", "concrete", "metal", "brick", "none"] as const satisfies readonly FacadeTrim[];
export const ROOFLINE_TREATMENTS = ["cornice", "parapet", "eave", "modern-band", "deck-edge", "none"] as const satisfies readonly RooflineTreatment[];
export const ENTRANCE_TREATMENTS = ["portico", "recessed", "storefront", "canopy", "service", "athletic-gate", "none"] as const satisfies readonly EntranceTreatment[];
export const ARCHITECTURE_CONFIDENCE = ["explicit", "manual", "inferred", "fallback"] as const satisfies readonly ArchitectureConfidence[];

export const LINE_KINDS = ["road", "path", "wall", "barrier", "water"] as const satisfies readonly WorldLine["kind"][];

export const LINE_CIRCULATION_FEATURES = [
  "road",
  "footway",
  "path",
  "cycleway",
  "pedestrian",
  "steps",
  "track",
  "bridleway",
  "corridor",
  "sidewalk",
  "crossing",
  "construction",
  "wall",
  "retaining-wall",
  "city-wall",
  "barrier",
  "rail",
  "water",
] as const satisfies readonly WorldLineFeature[];

export const LINE_SURFACES = [
  "asphalt",
  "concrete",
  "paving-stones",
  "brick",
  "gravel",
  "paved",
  "unpaved",
  "grass",
  "wood",
  "synthetic",
  "metal",
  "other",
] as const satisfies readonly WorldLineSurface[];

export const LINE_STRUCTURES = ["bridge", "boardwalk", "tunnel", "culvert", "building-passage"] as const satisfies readonly WorldLineStructure[];

export const STAIR_INCLINES = ["up", "down"] as const satisfies readonly NonNullable<WorldLineStairs["incline"]>[];
export const STAIR_RAMPS = ["yes", "no", "separate"] as const satisfies readonly NonNullable<WorldLineStairs["ramp"]>[];

export const AREA_KINDS = ["grass", "plaza", "water", "wood", "parking", "sports", "construction"] as const satisfies readonly WorldArea["kind"][];

export const POINT_KINDS = ["tree", "lamp", "bench", "poi", "transit", "artwork", "entrance", "bicycle-rack", "bollard", "waste-bin", "drinking-water"] as const satisfies readonly WorldPoint["kind"][];

export const LANDMARK_CATEGORIES = ["core", "academic", "athletics", "student-life", "memorial", "nature"] as const satisfies readonly LandmarkCategory[];

export const CIRCULATION_CONFIDENCES = ["measured", "derived", "authored"] as const satisfies readonly CirculationConfidence[];
export const CIRCULATION_LEVELS = ["high", "medium", "low"] as const satisfies readonly CirculationLevel[];
export const CIRCULATION_VALUE_BASES = ["measured-evidence", "derived-evidence", "authored-template", "solver-constraint"] as const satisfies readonly CirculationValueBasis[];
export const CIRCULATION_USES = ["geometry", "styling", "validation-only", "diagnostic-only"] as const satisfies readonly CirculationUse[];
export const CIRCULATION_INSUFFICIENT_REASONS = [
  "carriageway-checkpoint-fail",
  "sidewalk-checkpoint-insufficient-evidence",
  "curb-checkpoint-fail",
  "fallback-width-only",
  "intersection-context",
  "noncontinuous-evidence",
  "conflicting-or-overlapping-evidence",
  "vertical-profile-unmeasured",
  "corner-radius-unmeasured",
  "sidewalk-position-unvalidated",
  "insufficient-carriageway-width",
  "insufficient-left-sidewalk-width",
  "insufficient-right-sidewalk-width",
  "insufficient-corner-radius",
  "insufficient-vertical-profile",
  "unsupported-structure",
  "layer-without-structure",
] as const satisfies readonly CirculationInsufficientReason[];
export const CIRCULATION_ASSEMBLY_DIRECTIONS = ["osm-way"] as const satisfies readonly CirculationAssembly["direction"][];
export const CIRCULATION_ASSEMBLY_STATUSES = ["constructible", "insufficient-evidence"] as const satisfies readonly CirculationAssembly["status"][];
export const CIRCULATION_STATION_KINDS = ["evidence", "assembly-endpoint", "crossing-feature", "interpolated"] as const satisfies readonly CirculationStation["stationKind"][];
export const CIRCULATION_WIDTH_STATUSES = ["authoritative-polygon", "osm-width-tag", "crossing-observation", "derived-fallback", "unsupported"] as const satisfies readonly CirculationStation["carriageway"]["widthStatus"][];
export const CIRCULATION_PROFILE_KINDS = ["flat", "crown", "crossfall"] as const satisfies readonly CirculationStation["carriageway"]["profile"]["kind"][];
export const CIRCULATION_SIDES = ["left", "right"] as const;
export const CIRCULATION_SIDE_PRESENCE = ["present", "separate", "none", "unknown"] as const satisfies readonly NonNullable<NonNullable<CirculationStation["sides"]["left"]>["sidewalk"]>["presence"][];
export const CIRCULATION_SIDE_REGULARIZATION = ["none", "curb-aligned-solver-constraint", "omitted-insufficient-evidence"] as const satisfies readonly NonNullable<NonNullable<CirculationStation["sides"]["left"]>["sidewalk"]>["regularization"][];
export const CIRCULATION_VERGE_SURFACES = ["grass", "paved", "unknown"] as const satisfies readonly NonNullable<NonNullable<CirculationStation["sides"]["left"]>["verge"]>["surface"][];
export const CIRCULATION_CURB_CONSTRUCTION = ["authored-template", "omitted-insufficient-evidence"] as const satisfies readonly NonNullable<CirculationStation["sides"]["left"]>["curb"]["construction"][];
export const CIRCULATION_CROSSING_OBSERVATIONS = ["supported", "not-indicated", "unknown", "not-assessed"] as const satisfies readonly CirculationCrossing["endpoints"][number]["curbRampObservation"][];
export const CIRCULATION_CROSSING_TREATMENTS = ["geometric-lowered-or-flush-ramp", "paint-only-unknown", "no-ramp-raised-or-not-indicated"] as const satisfies readonly CirculationCrossing["endpoints"][number]["treatment"][];
export const CIRCULATION_ARC_ORIENTATIONS = ["cw", "ccw"] as const;
export const CIRCULATION_CROSSING_REPLACEMENT_MODES = ["full-line"] as const;
export const CIRCULATION_SIDEWALK_REPLACEMENT_MODES = ["clip-to-assembly-footprint"] as const;
export const CIRCULATION_REJECTED_SCOPES = ["corridor", "intersection", "network"] as const satisfies readonly CirculationRejectedCorridor["scope"][];

export const ID_PREFIXES = ["n", "w", "r"] as const;
export const ID_STRING_TOKEN = ID_PREFIXES.length;

export function encodeZigzag(value: number): number {
  if (!Number.isSafeInteger(value)) throw new Error(`cannot zigzag-encode non-integer ${value}`);
  return value >= 0 ? value * 2 : -value * 2 - 1;
}

export function decodeZigzag(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`cannot zigzag-decode ${value}`);
  return value % 2 === 0 ? value / 2 : -(value + 1) / 2;
}

export function quantizedDecimeters(value: number, label: string): number {
  if (!Number.isFinite(value)) throw new Error(`${label} must be finite`);
  const quantized = Math.round(value * 10);
  if (!Number.isSafeInteger(quantized)) throw new Error(`${label} is outside the decimeter integer range`);
  return quantized;
}

export class PackWriter {
  private bytes: number[] = [];
  private readonly floatScratch = new ArrayBuffer(8);
  private readonly floatView = new DataView(this.floatScratch);
  private readonly floatBytes = new Uint8Array(this.floatScratch);

  get offset(): number {
    return this.bytes.length;
  }

  writeU8(value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > 255) throw new Error(`invalid u8 ${value}`);
    this.bytes.push(value);
  }

  writeBytes(value: Uint8Array): void {
    for (const byte of value) this.bytes.push(byte);
  }

  writeVarint(value: number): void {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error(`invalid varint ${value}`);
    let remaining = value;
    while (remaining >= 0x80) {
      this.bytes.push((remaining % 0x80) | 0x80);
      remaining = Math.floor(remaining / 0x80);
    }
    this.bytes.push(remaining);
  }

  writeSignedVarint(value: number): void {
    this.writeVarint(encodeZigzag(value));
  }

  writeF64(value: number): void {
    if (!Number.isFinite(value)) throw new Error(`invalid f64 ${value}`);
    this.floatView.setFloat64(0, value, true);
    this.writeBytes(this.floatBytes);
  }

  finish(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

export class PackReader {
  readonly bytes: Uint8Array;
  private readonly view: DataView;
  private position: number;

  constructor(input: ArrayBuffer | Uint8Array, offset = 0) {
    this.bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    this.view = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength);
    if (!Number.isInteger(offset) || offset < 0 || offset > this.bytes.byteLength) throw new Error("pack offset out of range");
    this.position = offset;
  }

  get offset(): number {
    return this.position;
  }

  get remaining(): number {
    return this.bytes.byteLength - this.position;
  }

  readU8(): number {
    if (this.position >= this.bytes.byteLength) throw new Error("unexpected end of world pack");
    const value = this.bytes[this.position]!;
    this.position += 1;
    return value;
  }

  readBytes(length: number): Uint8Array {
    if (!Number.isInteger(length) || length < 0 || this.remaining < length) throw new Error("unexpected end of world pack");
    const value = this.bytes.subarray(this.position, this.position + length);
    this.position += length;
    return value;
  }

  skip(length: number): void {
    if (!Number.isInteger(length) || length < 0 || this.remaining < length) throw new Error("unexpected end of world pack");
    this.position += length;
  }

  readVarint(): number {
    let result = 0;
    let multiplier = 1;
    for (let index = 0; index < 10; index += 1) {
      const byte = this.readU8();
      result += (byte & 0x7f) * multiplier;
      if ((byte & 0x80) === 0) {
        if (!Number.isSafeInteger(result)) throw new Error("world pack varint exceeds the safe integer range");
        return result;
      }
      multiplier *= 0x80;
    }
    throw new Error("world pack varint is too long");
  }

  readSignedVarint(): number {
    return decodeZigzag(this.readVarint());
  }

  readF64(): number {
    if (this.remaining < 8) throw new Error("unexpected end of world pack");
    const value = this.view.getFloat64(this.position, true);
    this.position += 8;
    return value;
  }

  expectEnd(): void {
    if (this.remaining !== 0) throw new Error(`world pack has ${this.remaining} trailing byte(s)`);
  }
}

type PackStringRefWriter = (value: string) => number;

function writePackString(writer: PackWriter, stringRef: PackStringRefWriter, value: string): void {
  writer.writeVarint(stringRef(value));
}

function readPackString(reader: PackReader, strings: readonly string[]): string {
  const index = reader.readVarint();
  const value = strings[index];
  if (value === undefined) throw new Error(`world pack circulation string index ${index} out of range`);
  return value;
}

function writeOptionalPackString(writer: PackWriter, stringRef: PackStringRefWriter, value: string | undefined): void {
  writer.writeVarint(value === undefined ? 0 : stringRef(value) + 1);
}

function readOptionalPackString(reader: PackReader, strings: readonly string[]): string | undefined {
  const value = reader.readVarint();
  if (value === 0) return undefined;
  const result = strings[value - 1];
  if (result === undefined) throw new Error(`world pack circulation optional string index ${value - 1} out of range`);
  return result;
}

function writePresence(writer: PackWriter, present: boolean): void {
  writer.writeU8(present ? 1 : 0);
}

function readPresence(reader: PackReader, label: string): boolean {
  const value = reader.readU8();
  if (value > 1) throw new Error(`invalid ${label} presence flag ${value}`);
  return value === 1;
}

function quantizedUnitsForPack(value: number, unitsPerMeter: number, label: string): number {
  if (!Number.isFinite(value)) throw new Error(`${label} must be finite`);
  const quantized = Math.round(value * unitsPerMeter);
  if (!Number.isSafeInteger(quantized)) throw new Error(`${label} is outside the integer transport range`);
  return quantized;
}

function writeUnits(writer: PackWriter, value: number, unitsPerMeter: number, label: string): void {
  writer.writeSignedVarint(quantizedUnitsForPack(value, unitsPerMeter, label));
}

function writeOptionalIndex(writer: PackWriter, value: number | undefined): void {
  if (value === undefined) writer.writeVarint(0);
  else {
    if (!Number.isInteger(value) || value < 0) throw new Error(`invalid circulation optional index ${value}`);
    writer.writeVarint(value + 1);
  }
}

function readOptionalIndex(reader: PackReader): number | undefined {
  const value = reader.readVarint();
  return value === 0 ? undefined : value - 1;
}

function writeCirculationQuantity(writer: PackWriter, quantity: CirculationQuantity, unitsPerMeter = 100): void {
  writeUnits(writer, quantity.valueMeters, unitsPerMeter, "circulation quantity");
  writer.writeU8(enumIndex(CIRCULATION_VALUE_BASES, quantity.basis, "circulation quantity basis"));
  writer.writeU8(enumIndex(CIRCULATION_USES, quantity.use, "circulation quantity use"));
  writeOptionalIndex(writer, quantity.provenanceRef);
}

function readCirculationQuantity(reader: PackReader, unitsPerMeter = 100): CirculationQuantity {
  const valueMeters = reader.readSignedVarint() / unitsPerMeter;
  const basis = enumValue(CIRCULATION_VALUE_BASES, reader.readU8(), "circulation quantity basis");
  const use = enumValue(CIRCULATION_USES, reader.readU8(), "circulation quantity use");
  const provenanceRef = readOptionalIndex(reader);
  const quantity: CirculationQuantity = { valueMeters, basis, use };
  if (provenanceRef !== undefined) quantity.provenanceRef = provenanceRef;
  return quantity;
}

type CirculationSideStation = NonNullable<CirculationStation["sides"]["left"]>;
type CirculationSidewalkStation = NonNullable<CirculationSideStation["sidewalk"]>;

function writeCirculationSide(writer: PackWriter, side: CirculationSideStation): void {
  let mask = 0;
  if (side.sidewalk !== undefined) mask |= 1;
  if (side.verge !== undefined) mask |= 2;
  writer.writeVarint(mask);

  if (side.sidewalk !== undefined) {
    const sidewalk = side.sidewalk;
    writer.writeU8(enumIndex(CIRCULATION_SIDE_PRESENCE, sidewalk.presence, "circulation sidewalk presence"));
    writer.writeU8(enumIndex(CIRCULATION_SIDE_REGULARIZATION, sidewalk.regularization, "circulation sidewalk regularization"));
    let sidewalkMask = 0;
    if (sidewalk.widthMeters !== undefined) sidewalkMask |= 1;
    if (sidewalk.observedNearEdgeOffsetMeters !== undefined) sidewalkMask |= 2;
    if (sidewalk.solvedNearEdgeOffsetMeters !== undefined) sidewalkMask |= 4;
    if (sidewalk.crossfallRatio !== undefined) sidewalkMask |= 8;
    writer.writeVarint(sidewalkMask);
    if (sidewalk.widthMeters !== undefined) writeCirculationQuantity(writer, sidewalk.widthMeters);
    if (sidewalk.observedNearEdgeOffsetMeters !== undefined) writeCirculationQuantity(writer, sidewalk.observedNearEdgeOffsetMeters);
    if (sidewalk.solvedNearEdgeOffsetMeters !== undefined) writeCirculationQuantity(writer, sidewalk.solvedNearEdgeOffsetMeters);
    if (sidewalk.crossfallRatio !== undefined) writeCirculationQuantity(writer, sidewalk.crossfallRatio, 100000);
  }

  if (side.verge !== undefined) {
    writeCirculationQuantity(writer, side.verge.widthMeters);
    writer.writeU8(enumIndex(CIRCULATION_VERGE_SURFACES, side.verge.surface, "circulation verge surface"));
  }

  writer.writeU8(enumIndex(CIRCULATION_CURB_CONSTRUCTION, side.curb.construction, "circulation curb construction"));
  writeOptionalIndex(writer, side.curb.templateRef);
}

function readCirculationSide(reader: PackReader): CirculationSideStation {
  const mask = reader.readVarint();
  if (mask >= 4) throw new Error(`unsupported circulation side mask ${mask}`);
  let sidewalk: CirculationSidewalkStation | undefined;
  let verge: CirculationSideStation["verge"];

  if ((mask & 1) !== 0) {
    const presence = enumValue(CIRCULATION_SIDE_PRESENCE, reader.readU8(), "circulation sidewalk presence");
    const regularization = enumValue(CIRCULATION_SIDE_REGULARIZATION, reader.readU8(), "circulation sidewalk regularization");
    const sidewalkMask = reader.readVarint();
    if (sidewalkMask >= 16) throw new Error(`unsupported circulation sidewalk mask ${sidewalkMask}`);
    sidewalk = { presence, regularization };
    if ((sidewalkMask & 1) !== 0) sidewalk.widthMeters = readCirculationQuantity(reader);
    if ((sidewalkMask & 2) !== 0) sidewalk.observedNearEdgeOffsetMeters = readCirculationQuantity(reader);
    if ((sidewalkMask & 4) !== 0) sidewalk.solvedNearEdgeOffsetMeters = readCirculationQuantity(reader);
    if ((sidewalkMask & 8) !== 0) sidewalk.crossfallRatio = readCirculationQuantity(reader, 100000);
  }

  if ((mask & 2) !== 0) {
    verge = {
      widthMeters: readCirculationQuantity(reader),
      surface: enumValue(CIRCULATION_VERGE_SURFACES, reader.readU8(), "circulation verge surface"),
    };
  }

  const construction = enumValue(CIRCULATION_CURB_CONSTRUCTION, reader.readU8(), "circulation curb construction");
  const templateRef = readOptionalIndex(reader);
  return {
    ...(sidewalk === undefined ? {} : { sidewalk }),
    ...(verge === undefined ? {} : { verge }),
    curb: {
      construction,
      ...(templateRef === undefined ? {} : { templateRef }),
    },
  };
}

interface CirculationStationDeltaState {
  chainageMillimeters: number;
  centerXCentimeters: number;
  centerZCentimeters: number;
}

function writeCirculationStation(writer: PackWriter, station: CirculationStation, state: CirculationStationDeltaState): void {
  const chainageMillimeters = quantizedUnitsForPack(station.chainageMeters, 1000, "circulation station chainage");
  const centerXCentimeters = quantizedUnitsForPack(station.center[0], 100, "circulation station center x");
  const centerZCentimeters = quantizedUnitsForPack(station.center[1], 100, "circulation station center z");
  writer.writeSignedVarint(chainageMillimeters - state.chainageMillimeters);
  writer.writeSignedVarint(centerXCentimeters - state.centerXCentimeters);
  writer.writeSignedVarint(centerZCentimeters - state.centerZCentimeters);
  state.chainageMillimeters = chainageMillimeters;
  state.centerXCentimeters = centerXCentimeters;
  state.centerZCentimeters = centerZCentimeters;

  writeUnits(writer, station.tangent[0], 1000000, "circulation station tangent x");
  writeUnits(writer, station.tangent[1], 1000000, "circulation station tangent z");
  writer.writeU8(enumIndex(CIRCULATION_STATION_KINDS, station.stationKind, "circulation station kind"));
  writeCirculationQuantity(writer, station.carriageway.leftEdgeOffsetMeters);
  writeCirculationQuantity(writer, station.carriageway.rightEdgeOffsetMeters);
  writeCirculationQuantity(writer, station.carriageway.widthMeters);
  writer.writeU8(enumIndex(CIRCULATION_WIDTH_STATUSES, station.carriageway.widthStatus, "circulation carriageway width status"));
  writer.writeU8(station.carriageway.intersectionContext ? 1 : 0);

  const profile = station.carriageway.profile;
  writer.writeU8(enumIndex(CIRCULATION_PROFILE_KINDS, profile.kind, "circulation carriageway profile kind"));
  if (profile.kind === "crown") writeCirculationQuantity(writer, profile.centerlineRiseMeters);
  else if (profile.kind === "crossfall") {
    writeCirculationQuantity(writer, profile.ratio, 100000);
    writer.writeU8(enumIndex(CIRCULATION_SIDES, profile.positiveFallsToward, "circulation crossfall direction"));
  }

  let sideMask = 0;
  if (station.sides.left !== undefined) sideMask |= 1;
  if (station.sides.right !== undefined) sideMask |= 2;
  writer.writeVarint(sideMask);
  if (station.sides.left !== undefined) writeCirculationSide(writer, station.sides.left);
  if (station.sides.right !== undefined) writeCirculationSide(writer, station.sides.right);
}

function readCirculationStation(reader: PackReader, state: CirculationStationDeltaState): CirculationStation {
  state.chainageMillimeters += reader.readSignedVarint();
  state.centerXCentimeters += reader.readSignedVarint();
  state.centerZCentimeters += reader.readSignedVarint();
  const chainageMeters = state.chainageMillimeters / 1000;
  const center: [number, number] = [state.centerXCentimeters / 100, state.centerZCentimeters / 100];
  const tangent: [number, number] = [reader.readSignedVarint() / 1000000, reader.readSignedVarint() / 1000000];
  const stationKind = enumValue(CIRCULATION_STATION_KINDS, reader.readU8(), "circulation station kind");
  const leftEdgeOffsetMeters = readCirculationQuantity(reader);
  const rightEdgeOffsetMeters = readCirculationQuantity(reader);
  const widthMeters = readCirculationQuantity(reader);
  const widthStatus = enumValue(CIRCULATION_WIDTH_STATUSES, reader.readU8(), "circulation carriageway width status");
  const intersectionContext = readPresence(reader, "circulation intersection context");

  const profileKind = enumValue(CIRCULATION_PROFILE_KINDS, reader.readU8(), "circulation carriageway profile kind");
  let profile: CirculationStation["carriageway"]["profile"];
  if (profileKind === "flat") profile = { kind: "flat", basis: "solver-constraint", evidenceStatus: "insufficient-evidence" };
  else if (profileKind === "crown") profile = { kind: "crown", centerlineRiseMeters: readCirculationQuantity(reader) };
  else {
    profile = {
      kind: "crossfall",
      ratio: readCirculationQuantity(reader, 100000),
      positiveFallsToward: enumValue(CIRCULATION_SIDES, reader.readU8(), "circulation crossfall direction"),
    };
  }

  const sideMask = reader.readVarint();
  if (sideMask >= 4) throw new Error(`unsupported circulation station side mask ${sideMask}`);
  const left = (sideMask & 1) !== 0 ? readCirculationSide(reader) : undefined;
  const right = (sideMask & 2) !== 0 ? readCirculationSide(reader) : undefined;
  return {
    chainageMeters,
    center,
    tangent,
    stationKind,
    carriageway: {
      leftEdgeOffsetMeters,
      rightEdgeOffsetMeters,
      widthMeters,
      widthStatus,
      intersectionContext,
      profile,
    },
    sides: {
      ...(left === undefined ? {} : { left }),
      ...(right === undefined ? {} : { right }),
    },
  };
}

function writeCirculationCrossing(writer: PackWriter, stringRef: PackStringRefWriter, crossing: CirculationCrossing): void {
  writePackString(writer, stringRef, crossing.lineId);
  writer.writeVarint(crossing.centerline.length);
  let previousX = 0;
  let previousZ = 0;
  for (const point of crossing.centerline) {
    const x = quantizedUnitsForPack(point[0], 100, "circulation crossing centerline x");
    const z = quantizedUnitsForPack(point[1], 100, "circulation crossing centerline z");
    writer.writeSignedVarint(x - previousX);
    writer.writeSignedVarint(z - previousZ);
    previousX = x;
    previousZ = z;
  }
  writeUnits(writer, crossing.roadChainageMeters, 1000, "circulation crossing road chainage");
  writeOptionalPackString(writer, stringRef, crossing.crossingMarking);
  writeOptionalPackString(writer, stringRef, crossing.surface);
  writeCirculationQuantity(writer, crossing.visualWidthMeters);
  writer.writeVarint(crossing.endpoints.length);
  for (const endpoint of crossing.endpoints) {
    writePackString(writer, stringRef, endpoint.nodeKey);
    writeUnits(writer, endpoint.position[0], 100, "circulation crossing endpoint x");
    writeUnits(writer, endpoint.position[1], 100, "circulation crossing endpoint z");
    writer.writeU8(enumIndex(CIRCULATION_SIDES, endpoint.side, "circulation crossing endpoint side"));
    writeOptionalPackString(writer, stringRef, endpoint.kerbType);
    writeOptionalPackString(writer, stringRef, endpoint.tactilePaving);
    writer.writeU8(enumIndex(CIRCULATION_CROSSING_OBSERVATIONS, endpoint.curbRampObservation, "circulation crossing curb ramp observation"));
    writer.writeVarint(endpoint.provenanceRef);
    writer.writeU8(enumIndex(CIRCULATION_CROSSING_TREATMENTS, endpoint.treatment, "circulation crossing endpoint treatment"));
  }
}

function readCirculationCrossing(reader: PackReader, strings: readonly string[]): CirculationCrossing {
  const lineId = readPackString(reader, strings);
  const pointCount = reader.readVarint();
  if (pointCount < 2) throw new Error(`circulation crossing ${lineId} has fewer than two centerline points`);
  const centerline: [number, number][] = new Array(pointCount);
  let x = 0;
  let z = 0;
  for (let index = 0; index < pointCount; index += 1) {
    x += reader.readSignedVarint();
    z += reader.readSignedVarint();
    centerline[index] = [x / 100, z / 100];
  }
  const roadChainageMeters = reader.readSignedVarint() / 1000;
  const crossingMarking = readOptionalPackString(reader, strings);
  const surface = readOptionalPackString(reader, strings);
  const visualWidthMeters = readCirculationQuantity(reader);
  const endpointCount = reader.readVarint();
  const endpoints: CirculationCrossing["endpoints"] = new Array(endpointCount);
  for (let index = 0; index < endpointCount; index += 1) {
    const nodeKey = readPackString(reader, strings);
    const position: [number, number] = [reader.readSignedVarint() / 100, reader.readSignedVarint() / 100];
    const side = enumValue(CIRCULATION_SIDES, reader.readU8(), "circulation crossing endpoint side");
    const kerbType = readOptionalPackString(reader, strings);
    const tactilePaving = readOptionalPackString(reader, strings);
    const curbRampObservation = enumValue(CIRCULATION_CROSSING_OBSERVATIONS, reader.readU8(), "circulation crossing curb ramp observation");
    const provenanceRef = reader.readVarint();
    const treatment = enumValue(CIRCULATION_CROSSING_TREATMENTS, reader.readU8(), "circulation crossing endpoint treatment");
    endpoints[index] = {
      nodeKey,
      position,
      side,
      ...(kerbType === undefined ? {} : { kerbType }),
      ...(tactilePaving === undefined ? {} : { tactilePaving }),
      curbRampObservation,
      provenanceRef,
      treatment,
    };
  }
  return {
    lineId,
    centerline,
    roadChainageMeters,
    ...(crossingMarking === undefined ? {} : { crossingMarking }),
    ...(surface === undefined ? {} : { surface }),
    visualWidthMeters,
    endpoints,
  };
}

function writeCirculationAssembly(writer: PackWriter, stringRef: PackStringRefWriter, assembly: CirculationAssembly, schemaVersion: number): void {
  writePackString(writer, stringRef, assembly.id);
  writePackString(writer, stringRef, assembly.roadLineId);
  writeUnits(writer, assembly.chainageStartMeters, 1000, "circulation assembly start chainage");
  writeUnits(writer, assembly.chainageEndMeters, 1000, "circulation assembly end chainage");
  writer.writeU8(enumIndex(CIRCULATION_ASSEMBLY_DIRECTIONS, assembly.direction, "circulation assembly direction"));
  writer.writeU8(enumIndex(CIRCULATION_ASSEMBLY_STATUSES, assembly.status, "circulation assembly status"));
  writePresence(writer, assembly.insufficientReasons !== undefined);
  if (assembly.insufficientReasons !== undefined) {
    writer.writeVarint(assembly.insufficientReasons.length);
    for (const reason of assembly.insufficientReasons) writer.writeU8(enumIndex(CIRCULATION_INSUFFICIENT_REASONS, reason, "circulation insufficient reason"));
  }
  if (schemaVersion === 2) {
    writePresence(writer, assembly.admission !== undefined);
    if (assembly.admission !== undefined) {
      writePackString(writer, stringRef, assembly.admission.sourceLineId);
      writePackString(writer, stringRef, assembly.admission.evidenceStatus);
      writePackString(writer, stringRef, assembly.admission.selectionRule);
      writer.writeVarint(assembly.admission.sampleKeys.length);
      for (const sampleKey of assembly.admission.sampleKeys) writePackString(writer, stringRef, sampleKey);
      writeUnits(writer, assembly.admission.minimumRunLengthMeters, 1000, "circulation admission minimum run length");
      writeUnits(writer, assembly.admission.endpointPaddingMeters, 1000, "circulation admission endpoint padding");
    }
  }

  writer.writeVarint(assembly.provenance.length);
  for (const entry of assembly.provenance) {
    writer.writeU8(enumIndex(CIRCULATION_CONFIDENCES, entry.confidence, "circulation provenance confidence"));
    writer.writeU8(enumIndex(CIRCULATION_LEVELS, entry.level, "circulation provenance level"));
    writePackString(writer, stringRef, entry.method);
    writer.writeVarint(entry.sourceRefs.length);
    for (const sourceRef of entry.sourceRefs) writePackString(writer, stringRef, sourceRef);
    writePresence(writer, entry.assumptions !== undefined);
    if (entry.assumptions !== undefined) {
      writer.writeVarint(entry.assumptions.length);
      for (const assumption of entry.assumptions) writePackString(writer, stringRef, assumption);
    }
  }

  writer.writeVarint(assembly.stations.length);
  const stationState: CirculationStationDeltaState = { chainageMillimeters: 0, centerXCentimeters: 0, centerZCentimeters: 0 };
  for (const station of assembly.stations) writeCirculationStation(writer, station, stationState);

  writer.writeVarint(assembly.crossings.length);
  for (const crossing of assembly.crossings) writeCirculationCrossing(writer, stringRef, crossing);

  writer.writeVarint(assembly.intersectionReturns.length);
  for (const intersectionReturn of assembly.intersectionReturns) {
    writePackString(writer, stringRef, intersectionReturn.intersectionKey);
    writePackString(writer, stringRef, intersectionReturn.cornerKey);
    writePackString(writer, stringRef, intersectionReturn.roadLineIds[0]);
    writePackString(writer, stringRef, intersectionReturn.roadLineIds[1]);
    writeUnits(writer, intersectionReturn.arc.center[0], 100, "circulation intersection arc center x");
    writeUnits(writer, intersectionReturn.arc.center[1], 100, "circulation intersection arc center z");
    writeCirculationQuantity(writer, intersectionReturn.arc.radiusMeters);
    writeUnits(writer, intersectionReturn.arc.startPoint[0], 100, "circulation intersection arc start x");
    writeUnits(writer, intersectionReturn.arc.startPoint[1], 100, "circulation intersection arc start z");
    writeUnits(writer, intersectionReturn.arc.endPoint[0], 100, "circulation intersection arc end x");
    writeUnits(writer, intersectionReturn.arc.endPoint[1], 100, "circulation intersection arc end z");
    writer.writeU8(enumIndex(CIRCULATION_ARC_ORIENTATIONS, intersectionReturn.arc.orientation, "circulation intersection arc orientation"));
    writer.writeVarint(intersectionReturn.provenanceRef);
  }

  writePackString(writer, stringRef, assembly.replacement.road.lineId);
  writeUnits(writer, assembly.replacement.road.chainageStartMeters, 1000, "circulation replacement road start chainage");
  writeUnits(writer, assembly.replacement.road.chainageEndMeters, 1000, "circulation replacement road end chainage");
  writer.writeVarint(assembly.replacement.crossings.length);
  for (const crossing of assembly.replacement.crossings) {
    writePackString(writer, stringRef, crossing.lineId);
    writer.writeU8(enumIndex(CIRCULATION_CROSSING_REPLACEMENT_MODES, crossing.mode, "circulation crossing replacement mode"));
  }
  writer.writeVarint(assembly.replacement.sidewalks.length);
  for (const sidewalk of assembly.replacement.sidewalks) {
    writePackString(writer, stringRef, sidewalk.lineId);
    writer.writeU8(enumIndex(CIRCULATION_SIDEWALK_REPLACEMENT_MODES, sidewalk.mode, "circulation sidewalk replacement mode"));
  }

  writer.writeVarint(assembly.diagnostics.crossingWidthChecks.length);
  for (const check of assembly.diagnostics.crossingWidthChecks) {
    writePackString(writer, stringRef, check.crossingLineId);
    writeUnits(writer, check.roadChainageMeters, 1000, "circulation diagnostic crossing chainage");
    writeUnits(writer, check.polygonWidthMeters, 1000, "circulation diagnostic polygon width");
    writeUnits(writer, check.observedSpanMeters, 1000, "circulation diagnostic observed crossing span");
    writeUnits(writer, check.signedErrorMeters, 1000, "circulation diagnostic crossing signed error");
  }
  writer.writeVarint(assembly.diagnostics.sidewalkOverlapOrGapDiagnostics.length);
  for (const diagnostic of assembly.diagnostics.sidewalkOverlapOrGapDiagnostics) writePackString(writer, stringRef, diagnostic);
}

function readCirculationAssembly(reader: PackReader, strings: readonly string[], schemaVersion: number): CirculationAssembly {
  const id = readPackString(reader, strings);
  const roadLineId = readPackString(reader, strings);
  const chainageStartMeters = reader.readSignedVarint() / 1000;
  const chainageEndMeters = reader.readSignedVarint() / 1000;
  const direction = enumValue(CIRCULATION_ASSEMBLY_DIRECTIONS, reader.readU8(), "circulation assembly direction");
  const status = enumValue(CIRCULATION_ASSEMBLY_STATUSES, reader.readU8(), "circulation assembly status");
  let insufficientReasons: CirculationAssembly["insufficientReasons"];
  if (readPresence(reader, "circulation insufficient reasons")) {
    const count = reader.readVarint();
    const reasons: CirculationInsufficientReason[] = new Array(count);
    for (let index = 0; index < count; index += 1) reasons[index] = enumValue(CIRCULATION_INSUFFICIENT_REASONS, reader.readU8(), "circulation insufficient reason");
    insufficientReasons = reasons;
  }
  let admission: CirculationAssembly["admission"];
  if (schemaVersion === 2 && readPresence(reader, "circulation admission metadata")) {
    const sourceLineId = readPackString(reader, strings);
    const evidenceStatus = readPackString(reader, strings) as "measured-high-authoritative-polygon";
    const selectionRule = readPackString(reader, strings) as "contiguous-non-intersection-midblock-run-v1";
    const sampleCount = reader.readVarint();
    const sampleKeys: string[] = new Array(sampleCount);
    for (let index = 0; index < sampleCount; index += 1) sampleKeys[index] = readPackString(reader, strings);
    admission = {
      sourceLineId,
      evidenceStatus,
      selectionRule,
      sampleKeys,
      minimumRunLengthMeters: reader.readSignedVarint() / 1000,
      endpointPaddingMeters: reader.readSignedVarint() / 1000,
    };
  }

  const provenanceCount = reader.readVarint();
  const provenance: CirculationAssembly["provenance"] = new Array(provenanceCount);
  for (let index = 0; index < provenanceCount; index += 1) {
    const confidence = enumValue(CIRCULATION_CONFIDENCES, reader.readU8(), "circulation provenance confidence");
    const level = enumValue(CIRCULATION_LEVELS, reader.readU8(), "circulation provenance level");
    const method = readPackString(reader, strings);
    const sourceRefCount = reader.readVarint();
    const sourceRefs: string[] = new Array(sourceRefCount);
    for (let sourceIndex = 0; sourceIndex < sourceRefCount; sourceIndex += 1) sourceRefs[sourceIndex] = readPackString(reader, strings);
    let assumptions: string[] | undefined;
    if (readPresence(reader, "circulation provenance assumptions")) {
      const assumptionCount = reader.readVarint();
      assumptions = new Array(assumptionCount);
      for (let assumptionIndex = 0; assumptionIndex < assumptionCount; assumptionIndex += 1) assumptions[assumptionIndex] = readPackString(reader, strings);
    }
    provenance[index] = {
      confidence,
      level,
      method,
      sourceRefs,
      ...(assumptions === undefined ? {} : { assumptions }),
    };
  }

  const stationCount = reader.readVarint();
  const stations: CirculationStation[] = new Array(stationCount);
  const stationState: CirculationStationDeltaState = { chainageMillimeters: 0, centerXCentimeters: 0, centerZCentimeters: 0 };
  for (let index = 0; index < stationCount; index += 1) stations[index] = readCirculationStation(reader, stationState);

  const crossingCount = reader.readVarint();
  const crossings: CirculationCrossing[] = new Array(crossingCount);
  for (let index = 0; index < crossingCount; index += 1) crossings[index] = readCirculationCrossing(reader, strings);

  const intersectionReturnCount = reader.readVarint();
  const intersectionReturns: CirculationAssembly["intersectionReturns"] = new Array(intersectionReturnCount);
  for (let index = 0; index < intersectionReturnCount; index += 1) {
    const intersectionKey = readPackString(reader, strings);
    const cornerKey = readPackString(reader, strings);
    const roadLineIds: [string, string] = [readPackString(reader, strings), readPackString(reader, strings)];
    const center: [number, number] = [reader.readSignedVarint() / 100, reader.readSignedVarint() / 100];
    const radiusMeters = readCirculationQuantity(reader);
    const startPoint: [number, number] = [reader.readSignedVarint() / 100, reader.readSignedVarint() / 100];
    const endPoint: [number, number] = [reader.readSignedVarint() / 100, reader.readSignedVarint() / 100];
    const orientation = enumValue(CIRCULATION_ARC_ORIENTATIONS, reader.readU8(), "circulation intersection arc orientation");
    const provenanceRef = reader.readVarint();
    intersectionReturns[index] = {
      intersectionKey,
      cornerKey,
      roadLineIds,
      arc: { center, radiusMeters, startPoint, endPoint, orientation },
      provenanceRef,
    };
  }

  const replacementRoadLineId = readPackString(reader, strings);
  const replacementRoadStart = reader.readSignedVarint() / 1000;
  const replacementRoadEnd = reader.readSignedVarint() / 1000;
  const replacementCrossingCount = reader.readVarint();
  const replacementCrossings: CirculationAssembly["replacement"]["crossings"] = new Array(replacementCrossingCount);
  for (let index = 0; index < replacementCrossingCount; index += 1) {
    replacementCrossings[index] = {
      lineId: readPackString(reader, strings),
      mode: enumValue(CIRCULATION_CROSSING_REPLACEMENT_MODES, reader.readU8(), "circulation crossing replacement mode"),
    };
  }
  const replacementSidewalkCount = reader.readVarint();
  const replacementSidewalks: CirculationAssembly["replacement"]["sidewalks"] = new Array(replacementSidewalkCount);
  for (let index = 0; index < replacementSidewalkCount; index += 1) {
    replacementSidewalks[index] = {
      lineId: readPackString(reader, strings),
      mode: enumValue(CIRCULATION_SIDEWALK_REPLACEMENT_MODES, reader.readU8(), "circulation sidewalk replacement mode"),
    };
  }

  const diagnosticCount = reader.readVarint();
  const crossingWidthChecks: CirculationAssembly["diagnostics"]["crossingWidthChecks"] = new Array(diagnosticCount);
  for (let index = 0; index < diagnosticCount; index += 1) {
    crossingWidthChecks[index] = {
      crossingLineId: readPackString(reader, strings),
      roadChainageMeters: reader.readSignedVarint() / 1000,
      polygonWidthMeters: reader.readSignedVarint() / 1000,
      observedSpanMeters: reader.readSignedVarint() / 1000,
      signedErrorMeters: reader.readSignedVarint() / 1000,
    };
  }
  const overlapDiagnosticCount = reader.readVarint();
  const sidewalkOverlapOrGapDiagnostics: string[] = new Array(overlapDiagnosticCount);
  for (let index = 0; index < overlapDiagnosticCount; index += 1) sidewalkOverlapOrGapDiagnostics[index] = readPackString(reader, strings);

  return {
    id,
    roadLineId,
    chainageStartMeters,
    chainageEndMeters,
    direction,
    status,
    ...(insufficientReasons === undefined ? {} : { insufficientReasons }),
    ...(admission === undefined ? {} : { admission }),
    provenance,
    stations,
    crossings,
    intersectionReturns,
    replacement: {
      road: { lineId: replacementRoadLineId, chainageStartMeters: replacementRoadStart, chainageEndMeters: replacementRoadEnd },
      crossings: replacementCrossings,
      sidewalks: replacementSidewalks,
    },
    diagnostics: { crossingWidthChecks, sidewalkOverlapOrGapDiagnostics },
  };
}

function writeRejectedCorridor(writer: PackWriter, stringRef: PackStringRefWriter, corridor: CirculationRejectedCorridor, schemaVersion: number): void {
  writePackString(writer, stringRef, corridor.id);
  writer.writeU8(enumIndex(CIRCULATION_REJECTED_SCOPES, corridor.scope, "circulation rejected corridor scope"));
  writer.writeVarint(corridor.reasons.length);
  for (const reason of corridor.reasons) writer.writeU8(enumIndex(CIRCULATION_INSUFFICIENT_REASONS, reason, "circulation insufficient reason"));
  writePackString(writer, stringRef, corridor.detail);
  writer.writeVarint(corridor.sourceRefs.length);
  for (const sourceRef of corridor.sourceRefs) writePackString(writer, stringRef, sourceRef);
  if (schemaVersion === 2) {
    writeOptionalPackString(writer, stringRef, corridor.roadLineId);
    const hasInterval = corridor.chainageStartMeters !== undefined && corridor.chainageEndMeters !== undefined;
    writePresence(writer, hasInterval);
    if (hasInterval) {
      writeUnits(writer, corridor.chainageStartMeters!, 1000, "circulation rejected corridor start chainage");
      writeUnits(writer, corridor.chainageEndMeters!, 1000, "circulation rejected corridor end chainage");
    }
    writePresence(writer, corridor.sampleKeys !== undefined);
    if (corridor.sampleKeys !== undefined) {
      writer.writeVarint(corridor.sampleKeys.length);
      for (const sampleKey of corridor.sampleKeys) writePackString(writer, stringRef, sampleKey);
    }
  }
}

function readRejectedCorridor(reader: PackReader, strings: readonly string[], schemaVersion: number): CirculationRejectedCorridor {
  const id = readPackString(reader, strings);
  const scope = enumValue(CIRCULATION_REJECTED_SCOPES, reader.readU8(), "circulation rejected corridor scope");
  const reasonCount = reader.readVarint();
  const reasons: CirculationInsufficientReason[] = new Array(reasonCount);
  for (let index = 0; index < reasonCount; index += 1) reasons[index] = enumValue(CIRCULATION_INSUFFICIENT_REASONS, reader.readU8(), "circulation insufficient reason");
  const detail = readPackString(reader, strings);
  const sourceRefCount = reader.readVarint();
  const sourceRefs: string[] = new Array(sourceRefCount);
  for (let index = 0; index < sourceRefCount; index += 1) sourceRefs[index] = readPackString(reader, strings);
  let roadLineId: string | undefined;
  let chainageStartMeters: number | undefined;
  let chainageEndMeters: number | undefined;
  let sampleKeys: string[] | undefined;
  if (schemaVersion === 2) {
    roadLineId = readOptionalPackString(reader, strings);
    if (readPresence(reader, "circulation rejected corridor interval")) {
      chainageStartMeters = reader.readSignedVarint() / 1000;
      chainageEndMeters = reader.readSignedVarint() / 1000;
    }
    if (readPresence(reader, "circulation rejected corridor sample keys")) {
      const sampleCount = reader.readVarint();
      sampleKeys = new Array(sampleCount);
      for (let index = 0; index < sampleCount; index += 1) sampleKeys[index] = readPackString(reader, strings);
    }
  }
  return {
    id,
    scope,
    reasons,
    detail,
    sourceRefs,
    ...(roadLineId === undefined ? {} : { roadLineId }),
    ...(chainageStartMeters === undefined ? {} : { chainageStartMeters }),
    ...(chainageEndMeters === undefined ? {} : { chainageEndMeters }),
    ...(sampleKeys === undefined ? {} : { sampleKeys }),
  };
}

export function writeWorldCirculationSection(writer: PackWriter, circulation: WorldCirculation | undefined, stringRef: PackStringRefWriter): void {
  if (circulation === undefined) {
    writer.writeU8(0);
    return;
  }
  writer.writeU8(1);
  writer.writeVarint(circulation.schemaVersion);
  writePackString(writer, stringRef, circulation.evidencePackId);
  writePackString(writer, stringRef, circulation.evidencePackSha256);
  writePackString(writer, stringRef, circulation.validationReportSha256);
  writePackString(writer, stringRef, circulation.generatorVersion);
  writePackString(writer, stringRef, circulation.evidenceGeneratedAt);
  writePackString(writer, stringRef, circulation.coordinateSystem);

  writer.writeVarint(circulation.templates.length);
  for (const template of circulation.templates) {
    writePackString(writer, stringRef, template.id);
    writer.writeVarint(template.provenanceRef);
    writer.writeU8(template.carriagewayEdgeReference === "curb-face" ? 0 : 1);
    writeUnits(writer, template.gutterWidthMeters, 100, "circulation template gutter width");
    writeUnits(writer, template.gutterDepressionMeters, 100, "circulation template gutter depression");
    writeUnits(writer, template.curbRevealMeters, 100, "circulation template curb reveal");
    writeUnits(writer, template.curbTopWidthMeters, 100, "circulation template curb top width");
    writeUnits(writer, template.rampWidthMeters, 100, "circulation template ramp width");
    writeUnits(writer, template.rampRunMeters, 100, "circulation template ramp run");
    writeUnits(writer, template.tactileStripDepthMeters, 100, "circulation template tactile strip depth");
    writeUnits(writer, template.legacyBlendLengthMeters, 100, "circulation template legacy blend length");
  }

  writer.writeVarint(circulation.assemblies.length);
  for (const assembly of circulation.assemblies) writeCirculationAssembly(writer, stringRef, assembly, circulation.schemaVersion);
  writer.writeVarint(circulation.rejectedCorridors.length);
  for (const corridor of circulation.rejectedCorridors) writeRejectedCorridor(writer, stringRef, corridor, circulation.schemaVersion);
}

export function readWorldCirculationSection(reader: PackReader, strings: readonly string[]): WorldCirculation | undefined {
  if (!readPresence(reader, "world circulation")) return undefined;
  const schemaVersion = reader.readVarint();
  const evidencePackId = readPackString(reader, strings);
  const evidencePackSha256 = readPackString(reader, strings);
  const validationReportSha256 = readPackString(reader, strings);
  const generatorVersion = readPackString(reader, strings);
  const evidenceGeneratedAt = readPackString(reader, strings);
  const coordinateSystem = readPackString(reader, strings);

  const templateCount = reader.readVarint();
  const templates: WorldCirculation["templates"] = new Array(templateCount);
  for (let index = 0; index < templateCount; index += 1) {
    const id = readPackString(reader, strings);
    const provenanceRef = reader.readVarint();
    const edgeReferenceToken = reader.readU8();
    if (edgeReferenceToken !== 0) throw new Error(`unsupported circulation carriageway edge reference token ${edgeReferenceToken}`);
    if (id !== "curb-gutter-authored-v1") throw new Error(`unsupported circulation construction template ${id}`);
    templates[index] = {
      id,
      provenanceRef,
      carriagewayEdgeReference: "curb-face",
      gutterWidthMeters: reader.readSignedVarint() / 100,
      gutterDepressionMeters: reader.readSignedVarint() / 100,
      curbRevealMeters: reader.readSignedVarint() / 100,
      curbTopWidthMeters: reader.readSignedVarint() / 100,
      rampWidthMeters: reader.readSignedVarint() / 100,
      rampRunMeters: reader.readSignedVarint() / 100,
      tactileStripDepthMeters: reader.readSignedVarint() / 100,
      legacyBlendLengthMeters: reader.readSignedVarint() / 100,
    };
  }

  const assemblyCount = reader.readVarint();
  const assemblies: CirculationAssembly[] = new Array(assemblyCount);
  for (let index = 0; index < assemblyCount; index += 1) assemblies[index] = readCirculationAssembly(reader, strings, schemaVersion);
  const rejectedCorridorCount = reader.readVarint();
  const rejectedCorridors: CirculationRejectedCorridor[] = new Array(rejectedCorridorCount);
  for (let index = 0; index < rejectedCorridorCount; index += 1) rejectedCorridors[index] = readRejectedCorridor(reader, strings, schemaVersion);

  if (schemaVersion !== 1 && schemaVersion !== 2) throw new Error(`unsupported circulation schema version ${schemaVersion}`);
  if (generatorVersion !== "circ-sc-compiler-v1" && generatorVersion !== "circ-sc-compiler-v2") throw new Error(`unsupported circulation generator ${generatorVersion}`);
  if (evidencePackId !== "central-grounds-circulation-evidence-v1") throw new Error(`unsupported circulation evidence pack ${evidencePackId}`);
  if (coordinateSystem !== "east-up-south-local-meters") throw new Error(`unsupported circulation coordinate system ${coordinateSystem}`);
  return {
    schemaVersion: schemaVersion as 1 | 2,
    generatorVersion: generatorVersion as "circ-sc-compiler-v1" | "circ-sc-compiler-v2",
    evidencePackId,
    evidencePackSha256,
    validationReportSha256,
    evidenceGeneratedAt,
    coordinateSystem,
    templates,
    assemblies,
    rejectedCorridors,
  };
}

export function enumIndex<T extends string>(values: readonly T[], value: T, label: string): number {
  const index = values.indexOf(value);
  if (index < 0) throw new Error(`unsupported ${label} ${value}`);
  return index;
}

export function enumValue<T extends string>(values: readonly T[], index: number, label: string): T {
  const value = values[index];
  if (value === undefined) throw new Error(`unsupported ${label} index ${index}`);
  return value;
}
