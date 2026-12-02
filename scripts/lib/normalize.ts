import type { BuildingKind, RoofKind, WorldArea, WorldBuilding, WorldLine, WorldPoint } from "../../src/types/world";

export type Tags = Record<string, string>;

export const LEVEL_HEIGHT_M = 3.1;
export const PITCHED_ROOF_BONUS_M = 1.5;

const KIND_LEVEL_HEIGHT: Record<BuildingKind, number> = {
  academic: 3.4,
  residential: 3,
  athletics: 3.8,
  medical: 3.7,
  parking: 3.2,
  religious: 3.4,
  commercial: 3.4,
  service: 2.8,
  landmark: 3.4,
  other: LEVEL_HEIGHT_M,
};

const KIND_DEFAULT_HEIGHT: Record<BuildingKind, number> = {
  academic: 11,
  residential: 9,
  athletics: 14,
  medical: 15,
  parking: 8,
  religious: 13,
  commercial: 9,
  service: 5,
  landmark: 12,
  other: 9,
};

interface FallbackHeightRule {
  base: number;
  referenceArea: number;
  areaScale: number;
  areaDown: number;
  areaUp: number;
  jitter: number;
  min: number;
  max: number;
}

const FALLBACK_HEIGHT_RULES: Record<BuildingKind, FallbackHeightRule> = {
  academic: { base: 10.8, referenceArea: 650, areaScale: 0.42, areaDown: -2.8, areaUp: 4.5, jitter: 0.8, min: 7, max: 20 },
  residential: { base: 6.9, referenceArea: 130, areaScale: 0.55, areaDown: -2.3, areaUp: 3.4, jitter: 0.7, min: 4.2, max: 11.5 },
  athletics: { base: 11.5, referenceArea: 300, areaScale: 0.8, areaDown: -4, areaUp: 8, jitter: 1.1, min: 4, max: 26 },
  medical: { base: 13.5, referenceArea: 2500, areaScale: 0.65, areaDown: -4, areaUp: 8, jitter: 1, min: 8, max: 30 },
  parking: { base: 7.2, referenceArea: 1600, areaScale: 0.45, areaDown: -2, areaUp: 2.8, jitter: 0.4, min: 3.5, max: 11.5 },
  religious: { base: 9.8, referenceArea: 600, areaScale: 0.55, areaDown: -2.5, areaUp: 4, jitter: 0.8, min: 6, max: 18 },
  commercial: { base: 7.3, referenceArea: 400, areaScale: 0.55, areaDown: -2, areaUp: 4, jitter: 0.8, min: 4, max: 15 },
  service: { base: 3.8, referenceArea: 45, areaScale: 0.48, areaDown: -1.2, areaUp: 2.5, jitter: 0.5, min: 2.4, max: 8 },
  landmark: { base: KIND_DEFAULT_HEIGHT.landmark, referenceArea: 700, areaScale: 0, areaDown: 0, areaUp: 0, jitter: 0, min: KIND_DEFAULT_HEIGHT.landmark, max: KIND_DEFAULT_HEIGHT.landmark },
  other: { base: 6.8, referenceArea: 145, areaScale: 0.6, areaDown: -2.6, areaUp: 4, jitter: 0.8, min: 3.2, max: 15 },
};

export function parseHeightTag(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().toLowerCase();
  const meters = /^(\d+(?:\.\d+)?)\s*(?:m|meters?|metres?)?$/.exec(trimmed);
  if (meters?.[1]) {
    const value = Number(meters[1]);
    return value > 0 && value < 300 ? value : undefined;
  }
  const feet = /^(\d+(?:\.\d+)?)\s*(?:ft|feet|')$/.exec(trimmed);
  if (feet?.[1]) {
    const value = Number(feet[1]) * 0.3048;
    return value > 0 && value < 300 ? value : undefined;
  }
  return undefined;
}

export function parseLevelsTag(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const value = Number(raw.trim());
  return Number.isFinite(value) && value > 0 && value < 200 ? Math.round(value) : undefined;
}

export function classifyBuildingKind(tags: Tags): BuildingKind {
  const building = tags["building"] ?? "";
  const amenity = tags["amenity"] ?? "";
  const leisure = tags["leisure"] ?? "";
  const name = (tags["name"] ?? "").toLowerCase();

  if (["hospital", "clinic", "medical", "healthcare"].includes(building) || ["hospital", "clinic", "doctors"].includes(amenity)) {
    return "medical";
  }
  if (building === "stadium" || ["stadium", "sports_centre", "grandstand"].includes(leisure)) return "athletics";
  if (["church", "cathedral", "chapel", "religious", "seminary"].includes(building) || amenity === "place_of_worship") {
    return "religious";
  }
  if (building === "parking" || amenity === "parking" || /parking|garage/.test(name)) return "parking";
  if (
    ["university", "college", "school", "kindergarten", "library", "research"].includes(building) ||
    ["library", "university"].includes(amenity)
  ) {
    return "academic";
  }
  if (["dormitory", "residential", "apartments", "house", "detached", "semidetached_house", "terrace", "dorm"].includes(building)) {
    return "residential";
  }
  if (["retail", "commercial", "office", "hotel", "restaurant", "supermarket", "shop"].includes(building)) return "commercial";
  if (["service", "shed", "garage", "garages", "utility", "guardhouse", "transformer_tower", "roof", "canopy", "hut"].includes(building)) {
    return "service";
  }
  if (/stadium|arena|field|athletic|tennis|pool|aquatic|gymnasium/.test(name)) return "athletics";
  if (/hospital|medical|clinic|health/.test(name)) return "medical";
  if (/hall|library|center|centre|school|institute|laboratory|lab\b/.test(name)) return "academic";
  if (/house|apartments?|residence|lodge|cottage/.test(name)) return "residential";
  return "other";
}

export function classifyRoof(tags: Tags, kind: BuildingKind): RoofKind {
  const shape = (tags["roof:shape"] ?? "").toLowerCase();
  if (shape === "flat") return "flat";
  if (["gabled", "mansard", "gambrel", "skillion", "sawtooth", "saltbox"].includes(shape)) return "gabled";
  if (["hipped", "half-hipped", "pyramidal"].includes(shape)) return "hipped";
  if (["dome", "onion", "round"].includes(shape)) return "dome";
  if (shape) return "custom";
  if (kind === "religious" || kind === "residential") return "gabled";
  if (kind === "academic") return "hipped";
  if (kind === "athletics") return "custom";
  return "flat";
}

export type BuildingMaterial = WorldBuilding["material"];

export function classifyMaterial(tags: Tags, kind: BuildingKind): BuildingMaterial {
  const material = (tags["building:material"] ?? tags["facade:material"] ?? "").toLowerCase();
  if (/brick/.test(material)) return "brick";
  if (/concrete|cement|stone/.test(material)) return "concrete";
  if (/glass|metal|steel/.test(material)) return "glass";
  if (/marble|plaster|limestone|white/.test(material)) return "white";
  if (kind === "academic" || kind === "residential" || kind === "religious") return "brick";
  if (kind === "athletics" || kind === "parking" || kind === "medical") return "concrete";
  return "unknown";
}

export interface HeightInferenceContext {
  id?: string;
  area?: number;
}

export type HeightInferenceSource = "explicit" | "levels" | "inferred";

export interface InferredHeight {
  height: number;
  levels?: number;
  source: HeightInferenceSource;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function hashUnitInterval(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 2246822507);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 3266489909);
  hash ^= hash >>> 16;
  return (hash >>> 0) / 4294967296;
}

function fallbackHeight(tags: Tags, kind: BuildingKind, context: HeightInferenceContext): number {
  const rule = FALLBACK_HEIGHT_RULES[kind];
  const building = tags["building"] ?? "";
  let base = rule.base;
  let max = rule.max;
  if (kind === "residential" && ["apartments", "dormitory", "dorm"].includes(building)) {
    base += 2.2;
    max += 3;
  }
  if (kind === "service" && ["shed", "hut", "canopy", "roof", "garage", "garages"].includes(building)) {
    base -= 0.6;
    max = Math.min(max, 5);
  }

  const area = Math.max(1, context.area ?? rule.referenceArea);
  const sizeAdjustment = clamp(
    (Math.sqrt(area) - Math.sqrt(rule.referenceArea)) * rule.areaScale,
    rule.areaDown,
    rule.areaUp,
  );
  const unit = context.id === undefined ? 0.5 : hashUnitInterval(`${context.id}:massing-height`);
  const jitter = (unit * 2 - 1) * rule.jitter;
  return clamp(base + sizeAdjustment + jitter, rule.min, max);
}

export function inferHeight(tags: Tags, kind: BuildingKind, roof: RoofKind, context: HeightInferenceContext = {}): InferredHeight {
  const explicit = parseHeightTag(tags["height"]);
  const levels = parseLevelsTag(tags["building:levels"]);
  if (explicit !== undefined) {
    return levels !== undefined ? { height: explicit, levels, source: "explicit" } : { height: explicit, source: "explicit" };
  }
  if (levels !== undefined) {
    const bonus = roof === "flat" ? 0 : PITCHED_ROOF_BONUS_M;
    return { height: levels * KIND_LEVEL_HEIGHT[kind] + bonus, levels, source: "levels" };
  }
  return { height: fallbackHeight(tags, kind, context), source: "inferred" };
}

const ROAD_WIDTH: Record<string, number> = {
  motorway: 16,
  trunk: 14,
  primary: 11,
  secondary: 10,
  tertiary: 8,
  unclassified: 7,
  residential: 7,
  living_street: 6,
  road: 7,
  service: 4.5,
  busway: 6,
};

export type LineKind = WorldLine["kind"];

export function classifyLineKind(tags: Tags): LineKind | null {
  const highway = tags["highway"];
  const barrier = tags["barrier"];
  const waterway = tags["waterway"];
  if (waterway) return "water";
  if (barrier) {
    return ["wall", "retaining_wall", "city_wall"].includes(barrier) ? "wall" : "barrier";
  }
  if (tags["railway"] === "rail") return "barrier";
  if (!highway) return null;
  const base = highway.replace(/_link$/, "");
  if (base in ROAD_WIDTH) return "road";
  if (["footway", "path", "cycleway", "pedestrian", "steps", "track", "bridleway", "corridor", "sidewalk", "crossing", "construction"].includes(highway)) {
    return "path";
  }
  return "path";
}

export function lineWidth(tags: Tags, kind: LineKind): number {
  if (kind === "wall" || kind === "barrier") return tags["railway"] === "rail" ? 3 : 0.4;
  if (kind === "water") {
    const waterway = tags["waterway"] ?? "";
    return waterway === "river" || waterway === "canal" ? 6 : waterway === "ditch" || waterway === "drain" ? 1.5 : 3;
  }
  const lanes = Number(tags["lanes"]);
  if (kind === "road") {
    if (Number.isFinite(lanes) && lanes > 0) return lanes * 3;
    const base = (tags["highway"] ?? "").replace(/_link$/, "");
    return ROAD_WIDTH[base] ?? 6;
  }
  const highway = tags["highway"] ?? "";
  if (highway === "pedestrian") return 5;
  if (highway === "cycleway") return 3;
  if (highway === "steps") return 2.5;
  const width = Number(tags["width"]);
  if (Number.isFinite(width) && width > 0 && width < 30) return width;
  return 2;
}

export type AreaKind = WorldArea["kind"];

export function classifyAreaKind(tags: Tags, isRelation = false): AreaKind | null {
  const natural = tags["natural"] ?? "";
  const landuse = tags["landuse"] ?? "";
  const leisure = tags["leisure"] ?? "";
  const amenity = tags["amenity"] ?? "";
  const highway = tags["highway"] ?? "";
  const water = tags["water"];

  if (natural === "water" || water || ["reservoir", "basin"].includes(landuse)) return "water";
  if (["wood", "scrub", "tree"].includes(natural) || ["forest", "orchard"].includes(landuse)) return "wood";
  if (amenity === "parking" || amenity === "parking_space" || landuse === "garages") return "parking";
  if (["pitch", "playground", "sports_centre", "stadium", "track", "swimming_pool", "golf_course", "fitness_station", "dog_park", "bleachers"].includes(leisure)) {
    return "sports";
  }
  if (landuse === "construction" || landuse === "brownfield") return "construction";
  if (leisure === "plaza" || tags["place"] === "square" || leisure === "outdoor_seating") return "plaza";
  if (highway === "pedestrian" || tags["historic"] === "memorial") {
    if (isRelation || tags["area"] === "yes") return "plaza";
    return null;
  }
  if (
    ["park", "garden", "common", "recreation_ground", "village_green", "nature_reserve"].includes(leisure) ||
    ["grass", "meadow", "recreation_ground", "greenfield", "religious", "cemetery"].includes(landuse) ||
    natural === "grassland"
  ) {
    return "grass";
  }
  return null;
}

export type PointKind = WorldPoint["kind"];

const POI_AMENITIES = new Set([
  "restaurant",
  "cafe",
  "fast_food",
  "library",
  "place_of_worship",
  "clinic",
  "university",
  "social_centre",
  "theatre",
  "arts_centre",
  "fuel",
  "bank",
  "ice_cream",
  "parking",
  "bicycle_parking",
  "toilets",
  "drinking_water",
  "fountain",
  "charging_station",
]);

export function classifyPointKind(tags: Tags): PointKind | null {
  if (tags["natural"] === "tree") return "tree";
  if (tags["highway"] === "street_lamp") return "lamp";
  if (tags["amenity"] === "bench") return "bench";
  if (tags["entrance"] !== undefined) return "entrance";
  if (tags["tourism"] === "artwork" || tags["artwork_type"] !== undefined || tags["man_made"] === "statue" || tags["man_made"] === "sculpture") {
    return "artwork";
  }
  if (tags["highway"] === "bus_stop" || tags["public_transport"] !== undefined || ["station", "halt", "tram_stop"].includes(tags["railway"] ?? "")) {
    return "transit";
  }
  if (tags["historic"] !== undefined || tags["tourism"] !== undefined || tags["shop"] !== undefined) return "poi";
  const amenity = tags["amenity"];
  if (amenity !== undefined && POI_AMENITIES.has(amenity)) return "poi";
  return null;
}
