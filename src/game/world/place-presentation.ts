export type PlacePresentationCategory =
  | "major-landmark"
  | "landmark"
  | "academic-building"
  | "civic-building"
  | "residence-building"
  | "ordinary-building"
  | "passageway"
  | "service-structure"
  | "point-of-interest"
  | "road"
  | "path"
  | "water"
  | "area"
  | "weak-name";

export type PlaceProminence = "major" | "ordinary" | "minor" | "suppressed";
export type PlaceConfidence = "curated" | "osm" | "low-confidence-osm";
export type PlaceMapLabelPolicy = "standard" | "contextual" | "suppressed";
export type PlaceFeatureKind = "building" | "area" | "landmark" | "road" | "path" | "water" | "point";

export interface PlacePresentation {
  category: PlacePresentationCategory;
  displayName: string;
  confidence: PlaceConfidence;
  prominence: PlaceProminence;
  importance: number;
  userFacing: boolean;
  mapLabel: PlaceMapLabelPolicy;
  banner: boolean;
  destination: boolean;
  inspectionNote?: string;
}

export interface PlacePresentationInput {
  feature: PlaceFeatureKind;
  name?: string | undefined;
  classification?: string | undefined;
  landmark?: boolean;
}

const PASSAGE_NAME_PATTERN = /\b(?:portal|passage|passageway|archway|breezeway)\b/i;
const PARKING_NAME_PATTERN = /\b(?:garage|parking)\b/i;
const HARD_UTILITY_NAME_PATTERN = new RegExp(
  [
    "\\bchiller\\b",
    "\\bheat plant\\b",
    "\\bheating plant\\b",
    "\\bpower plant\\b",
    "\\btelephone exchange\\b",
    "\\btransformer\\b",
    "\\bpump station\\b",
    "\\bwarehouse\\b",
    "\\bunloading facility\\b",
    "\\brecycling\\b",
    "\\bmaterials handling\\b",
    "\\bstorage\\b",
    "\\bboiler\\b",
    "\\butility\\b",
  ].join("|"),
  "i",
);

export function isMeaningfulPlaceName(name: string | undefined): name is string {
  if (!name) return false;
  const trimmed = name.trim();
  if (trimmed.length < 3) return false;
  if (/^[\d\s#.,-]+$/.test(trimmed)) return false;
  if (/^(unnamed|no name|unknown|yes)$/i.test(trimmed)) return false;
  if (/^(?:[a-z]\d+|commuter)\s+permit$/i.test(trimmed)) return false;
  return true;
}

export function isPassagewayPlaceName(name: string): boolean {
  return PASSAGE_NAME_PATTERN.test(name);
}

function suppressedPresentation(
  category: PlacePresentationCategory,
  displayName: string,
  confidence: PlaceConfidence,
  inspectionNote?: string,
): PlacePresentation {
  return {
    category,
    displayName,
    confidence,
    prominence: "suppressed",
    importance: 0,
    userFacing: false,
    mapLabel: "suppressed",
    banner: false,
    destination: false,
    ...(inspectionNote ? { inspectionNote } : {}),
  };
}

function presentation(input: Omit<PlacePresentation, "displayName" | "inspectionNote"> & { displayName: string; inspectionNote?: string }): PlacePresentation {
  return input;
}

export function classifyPlacePresentation(input: PlacePresentationInput): PlacePresentation {
  const displayName = input.name?.trim() ?? "";
  if (!isMeaningfulPlaceName(displayName)) {
    return suppressedPresentation("weak-name", displayName, "osm");
  }

  const architecturalFeature = input.feature === "building" || input.feature === "area" || input.feature === "landmark" || input.feature === "point";
  if (architecturalFeature && isPassagewayPlaceName(displayName)) {
    return suppressedPresentation(
      "passageway",
      displayName,
      "low-confidence-osm",
      `${displayName} is an obscure OSM passageway/architectural-feature name, not a verified student-facing destination.`,
    );
  }

  if (input.feature === "landmark") {
    const major = input.classification === "core";
    return presentation({
      category: major ? "major-landmark" : "landmark",
      displayName,
      confidence: "curated",
      prominence: "major",
      importance: 3,
      userFacing: true,
      mapLabel: "standard",
      banner: true,
      destination: true,
    });
  }

  if (input.feature === "area") {
    const kind = input.classification ?? "";
    const important = kind === "grass" || kind === "plaza" || kind === "water" || kind === "wood" || kind === "sports";
    const contextual = kind === "parking" || kind === "construction";
    return presentation({
      category: "area",
      displayName,
      confidence: "osm",
      prominence: important ? "ordinary" : "minor",
      importance: important ? 2 : 1,
      userFacing: true,
      mapLabel: contextual ? "contextual" : "standard",
      banner: important,
      destination: false,
    });
  }

  if (input.feature === "road" || input.feature === "path" || input.feature === "water") {
    return presentation({
      category: input.feature,
      displayName,
      confidence: "osm",
      prominence: "minor",
      importance: 1,
      userFacing: true,
      mapLabel: "standard",
      banner: false,
      destination: false,
    });
  }

  if (input.feature === "point") {
    const artwork = input.classification === "artwork";
    return presentation({
      category: "point-of-interest",
      displayName,
      confidence: "osm",
      prominence: artwork ? "ordinary" : "minor",
      importance: artwork ? 2 : 1,
      userFacing: true,
      mapLabel: "standard",
      banner: artwork,
      destination: false,
    });
  }

  const kind = input.classification ?? "other";
  const hardUtility = HARD_UTILITY_NAME_PATTERN.test(displayName) && kind !== "residential" && kind !== "commercial";
  if (kind === "service" || hardUtility) {
    return suppressedPresentation(
      "service-structure",
      displayName,
      "osm",
      `${displayName} is utility/service infrastructure rather than a student-facing place.`,
    );
  }

  if (kind === "parking" || PARKING_NAME_PATTERN.test(displayName)) {
    return presentation({
      category: "service-structure",
      displayName,
      confidence: "osm",
      prominence: "minor",
      importance: 1,
      userFacing: true,
      mapLabel: "contextual",
      banner: false,
      destination: false,
    });
  }

  if (input.landmark || kind === "landmark") {
    return presentation({
      category: "major-landmark",
      displayName,
      confidence: "curated",
      prominence: "major",
      importance: 3,
      userFacing: true,
      mapLabel: "standard",
      banner: true,
      destination: false,
    });
  }

  if (kind === "academic" || kind === "medical") {
    return presentation({
      category: "academic-building",
      displayName,
      confidence: "osm",
      prominence: "ordinary",
      importance: 2,
      userFacing: true,
      mapLabel: "standard",
      banner: true,
      destination: false,
    });
  }

  if (kind === "athletics" || kind === "religious") {
    return presentation({
      category: "civic-building",
      displayName,
      confidence: "osm",
      prominence: "ordinary",
      importance: 2,
      userFacing: true,
      mapLabel: "standard",
      banner: true,
      destination: false,
    });
  }

  if (kind === "residential") {
    return presentation({
      category: "residence-building",
      displayName,
      confidence: "osm",
      prominence: "ordinary",
      importance: 1,
      userFacing: true,
      mapLabel: "standard",
      banner: false,
      destination: false,
    });
  }

  return presentation({
    category: "ordinary-building",
    displayName,
    confidence: "osm",
    prominence: "ordinary",
    importance: 1,
    userFacing: true,
    mapLabel: "standard",
    banner: false,
    destination: false,
  });
}

export function isUserFacingLandmark(landmark: { name: string; category: string }): boolean {
  return classifyPlacePresentation({ feature: "landmark", name: landmark.name, classification: landmark.category }).destination;
}
