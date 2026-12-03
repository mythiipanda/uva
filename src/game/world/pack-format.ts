import type {
  ArchitectureConfidence,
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
 * Current binary world contract: facade architecture metadata, nested measured terrain, and
 * typed line circulation metadata encoded in east-up-south coordinates. Version 4 combined
 * architecture and nested terrain; version 5 changed the horizontal coordinate meaning;
 * version 6 adds compact circulation tags. Regenerate `public/data/world.bin`; older packs
 * are deliberately rejected rather than migration-decoded.
 */
export const WORLD_PACK_VERSION = 6;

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

export const POINT_KINDS = ["tree", "lamp", "bench", "poi", "transit", "artwork", "entrance"] as const satisfies readonly WorldPoint["kind"][];

export const LANDMARK_CATEGORIES = ["core", "academic", "athletics", "student-life", "memorial", "nature"] as const satisfies readonly LandmarkCategory[];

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
