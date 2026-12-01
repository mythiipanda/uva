import type { BuildingKind, RoofKind, WorldArea, WorldBuilding, WorldLine, WorldPoint } from "../../src/types/world";

export type Tags = Record<string, string>;

export const LEVEL_HEIGHT_M = 3.1;
export const PITCHED_ROOF_BONUS_M = 1.5;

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

export interface InferredHeight {
  height: number;
  levels?: number;
}

export function inferHeight(tags: Tags, kind: BuildingKind, roof: RoofKind): InferredHeight {
  const explicit = parseHeightTag(tags["height"]);
  const levels = parseLevelsTag(tags["building:levels"]);
  if (explicit !== undefined) {
    return levels !== undefined ? { height: explicit, levels } : { height: explicit };
  }
  if (levels !== undefined) {
    const bonus = roof === "flat" ? 0 : PITCHED_ROOF_BONUS_M;
    return { height: levels * LEVEL_HEIGHT_M + bonus, levels };
  }
  return { height: KIND_DEFAULT_HEIGHT[kind] };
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
