import type {
  BuildingArchitecture,
  BuildingKind,
  BuildingTypology,
  RoofKind,
  Vec2,
  WorldBuilding,
} from "../../src/types/world";
import {
  ARCHITECTURE_FEATURE_AWNING,
  ARCHITECTURE_FEATURE_COURTYARD_FOCUS,
  ARCHITECTURE_FEATURE_PARAPET,
  ARCHITECTURE_FEATURE_ROOF_SCREEN,
  ARCHITECTURE_SOURCE_CONTEXT,
  ARCHITECTURE_SOURCE_ENTRANCE,
  ARCHITECTURE_SOURCE_HEIGHT,
  ARCHITECTURE_SOURCE_LEVELS,
  ARCHITECTURE_SOURCE_MANUAL,
  ARCHITECTURE_SOURCE_MATERIAL,
  ARCHITECTURE_SOURCE_ROOF,
  ARCHITECTURE_SOURCE_TYPOLOGY,
} from "../../src/types/world";
import { FACADE_PROFILES } from "../../src/game/world/architecture/profiles";
import { quantize, signedRingArea } from "./geo";
import { parseHeightTag, parseLevelsTag, type Tags } from "./normalize";

export interface ArchitectureInferenceInput {
  id: string;
  tags: Tags;
  kind: BuildingKind;
  roof: RoofKind;
  material: WorldBuilding["material"];
  footprint: readonly Vec2[];
  holes?: readonly (readonly Vec2[])[];
  height: number;
  levels?: number | undefined;
  measuredHeight?: boolean | undefined;
  retailEvidence?: boolean | undefined;
}

interface ArchitectureOverride {
  id: RegExp;
  values: Partial<BuildingArchitecture> & Pick<BuildingArchitecture, "typology">;
  note: string;
}

const MANUAL_OVERRIDES: readonly ArchitectureOverride[] = [
  {
    id: /^w44528176(?::\d+)?$/,
    values: { typology: "postwar-modern", opening: "ribbon", groundFloor: "curtain", trim: "concrete", roofline: "modern-band", entrance: "canopy" },
    note: "Campbell Hall arts-precinct brick/concrete/glass modernism",
  },
  {
    id: /^w44528295(?::\d+)?$/,
    values: { typology: "georgian-revival", opening: "punched", groundFloor: "punched", trim: "painted-white", roofline: "eave", entrance: "recessed" },
    note: "Newcomb Hall restrained revival student-life mass",
  },
  {
    id: /^w(?:338429403|44528132|44528094)(?::\d+)?$/,
    values: { typology: "georgian-revival", opening: "punched", groundFloor: "punched", trim: "painted-white", roofline: "eave", entrance: "recessed", floorPitch: 3.1, bayPitch: 2.75, windowWidth: 0.84, windowHeight: 1.46 },
    note: "Bounded McCormick Road Georgian dormitory cohort: Kent, Dabney, and Hancock measured/evidence-backed ordinary dormitories",
  },
  {
    id: /^w44528258(?::\d+)?$/,
    values: { typology: "corner-storefront", opening: "storefront", groundFloor: "storefront", trim: "painted-white", roofline: "cornice", entrance: "storefront", featureFlags: ARCHITECTURE_FEATURE_AWNING },
    note: "Corner Building three-part storefront row",
  },
  {
    id: /^w396640876(?::\d+)?$/,
    values: { typology: "corner-storefront", opening: "storefront", groundFloor: "storefront", trim: "painted-white", roofline: "cornice", entrance: "storefront", featureFlags: ARCHITECTURE_FEATURE_AWNING },
    note: "Dinsmore Row at the Corner",
  },
  {
    id: /^w396641010(?::\d+)?$/,
    values: { typology: "corner-storefront", opening: "storefront", groundFloor: "storefront", trim: "brick", roofline: "cornice", entrance: "storefront", featureFlags: ARCHITECTURE_FEATURE_AWNING },
    note: "Warehouse at the Corner mixed-use row",
  },
  {
    id: /^w44528735(?::\d+)?$/,
    values: { typology: "residential-college", opening: "punched", groundFloor: "punched", trim: "painted-white", roofline: "eave", entrance: "recessed" },
    note: "Monroe Hill residential portal fabric",
  },
  {
    id: /^w339366929(?::\d+)?$/,
    values: { typology: "classical-academic", opening: "punched", groundFloor: "punched", trim: "painted-white", roofline: "cornice", entrance: "recessed", floorPitch: 4.05, bayPitch: 3.2, windowWidth: 1.0, windowHeight: 1.55 },
    note: "New Cabell Hall six-story brick classroom mass; custom landmark geometry supplies the glass north stair and south porch",
  },
  {
    id: /^w44528133(?::\d+)?$/,
    values: { typology: "classical-academic", opening: "punched", groundFloor: "punched", trim: "painted-white", roofline: "cornice", entrance: "portico", floorPitch: 3.65, bayPitch: 3.4, windowWidth: 1.05, windowHeight: 1.75 },
    note: "Fralin/Bayly Museum simplified Neoclassical front with pedimented entrance bay, arch, and circular windows",
  },
  {
    id: /^w44528512(?::\d+)?$/,
    values: { typology: "classical-academic", opening: "punched-large", groundFloor: "punched", trim: "painted-white", roofline: "cornice", entrance: "recessed", floorPitch: 3.35, bayPitch: 5.6, windowWidth: 1.4, windowHeight: 2.2 },
    note: "Memorial Gymnasium giant classical bay composition on the east facade",
  },
  {
    id: /^w44528583(?::\d+)?$/,
    values: { typology: "classical-academic", opening: "blank", groundFloor: "blank", trim: "painted-white", roofline: "cornice", entrance: "none" },
    note: "McIntire Amphitheatre stage fabric is mostly blank open-air structure rather than ribbon-modern glazing",
  },
  {
    id: /^w44528(?:211|561|636|358|089|648)(?::\d+)?$/,
    values: { typology: "terrace-range", opening: "punched", groundFloor: "punched", trim: "painted-white", roofline: "eave", entrance: "recessed", floorPitch: 2.9, bayPitch: 2.45, windowWidth: 0.78, windowHeight: 1.34 },
    note: "Hotels A-F low-scale range fabric around the academical core",
  },
  {
    id: /^w153041025(?::\d+)?$/,
    values: { typology: "classical-academic", opening: "punched", groundFloor: "punched", trim: "painted-white", roofline: "cornice", entrance: "recessed" },
    note: "Nau Hall classical academic edge",
  },
  {
    id: /^w339366927(?::\d+)?$/,
    values: { typology: "classical-academic", opening: "punched", groundFloor: "punched", trim: "painted-white", roofline: "cornice", entrance: "recessed" },
    note: "Cocke Hall classical academic edge",
  },
  {
    id: /^w44528563(?::\d+)?$/,
    values: { typology: "classical-academic", opening: "punched", groundFloor: "punched", trim: "painted-white", roofline: "cornice", entrance: "portico", floorPitch: 3.45, bayPitch: 3.35, windowWidth: 1.05, windowHeight: 1.8 },
    note: "Rouss Hall Stanford White brick classical mass with a white temple-front Lawn edge; custom precinct geometry supplies the portico and entablature",
  },
  {
    id: /^w341343965(?::\d+)?$/,
    values: { typology: "classical-academic", opening: "punched", groundFloor: "arcade", trim: "painted-white", roofline: "cornice", entrance: "recessed", floorPitch: 3.55, bayPitch: 3.5, windowWidth: 1.15, windowHeight: 2.0 },
    note: "Robertson Hall stepped brick addition with arched lower bays, white upper loggia, and downhill Hospital Drive massing; custom precinct geometry supplies the arcade and cornice",
  },
  {
    id: /^w1290085119(?::\d+)?$/,
    values: { typology: "classical-academic", opening: "punched", groundFloor: "punched", trim: "painted-white", roofline: "cornice", entrance: "portico", floorPitch: 3.55, bayPitch: 3.25, windowWidth: 1.05, windowHeight: 1.8 },
    note: "Cobb Hall preserved historic front bar with restrained classical brick bays; custom precinct geometry supplies the portico and solarium roof evidence",
  },
  {
    id: /^w1290085120(?::\d+)?$/,
    values: { typology: "classical-academic", opening: "punched-large", groundFloor: "punched", trim: "painted-white", roofline: "cornice", entrance: "recessed", floorPitch: 4.1, bayPitch: 5.2, windowWidth: 1.55, windowHeight: 2.7 },
    note: "Shumway Hall tall contextual brick facade with generous rectangular Jefferson Park Avenue windows and a glazed atrium; custom precinct geometry supplies those large-scale systems",
  },
  {
    id: /^w44528589(?::\d+)?$/,
    values: { typology: "georgian-revival", opening: "punched", groundFloor: "punched", trim: "painted-white", roofline: "eave", entrance: "recessed" },
    note: "Clark Hall restrained revival academic edge",
  },
  {
    id: /^r330904(?::\d+)?$/,
    values: { typology: "georgian-revival", opening: "punched", groundFloor: "punched", trim: "painted-white", roofline: "eave", entrance: "recessed", floorPitch: 3.35, bayPitch: 3.05, windowWidth: 0.92, windowHeight: 1.48 },
    note: "Thornton Hall brick revival engineering mass; custom courtyard overlay supplies arched Darden Court bays and stringcourses",
  },
  {
    id: /^w44528325(?::\d+)?$/,
    values: { typology: "georgian-revival", opening: "punched", groundFloor: "punched", trim: "painted-white", roofline: "eave", entrance: "portico", floorPitch: 3.35, bayPitch: 3.1, windowWidth: 0.95, windowHeight: 1.55 },
    note: "Olsson Hall red-brick revival facade with a raised Engineer's Way entrance; custom overlay supplies the pedimented portico and stair",
  },
  {
    id: /^w44528451(?::\d+)?$/,
    values: { typology: "contemporary", opening: "punched", groundFloor: "curtain", trim: "concrete", roofline: "modern-band", entrance: "canopy", floorPitch: 3.55, bayPitch: 3.65, windowWidth: 1.25, windowHeight: 1.55 },
    note: "Wilsdorf Hall brick and architectural-precast laboratory mass with a two-floor atrium and courtyard entrance",
  },
  {
    id: /^w44528309(?::\d+)?$/,
    values: { typology: "athletic", opening: "blank", groundFloor: "blank", trim: "brick", roofline: "none", entrance: "athletic-gate" },
    note: "Davenport Field baseball stadium shell is replaced by curated grandstand, concourse, field, and entry geometry",
  },
  {
    id: /^w44528462(?::\d+)?$/,
    values: { typology: "athletic", opening: "storefront", groundFloor: "storefront", trim: "concrete", roofline: "modern-band", entrance: "canopy" },
    note: "Aquatic and Fitness Center brick, precast, aluminum storefront, and metal-roof recreation complex replaced by curated geometry",
  },
  {
    id: /^w44528406(?::\d+)?$/,
    values: { typology: "contemporary", opening: "curtain", groundFloor: "curtain", trim: "metal", roofline: "modern-band", entrance: "canopy", featureFlags: ARCHITECTURE_FEATURE_ROOF_SCREEN },
    note: "Rice Hall contemporary engineering mass",
  },
  {
    id: /^w44528179(?::\d+)?$/,
    values: { typology: "generic", opening: "blank", groundFloor: "blank", trim: "brick", roofline: "parapet", entrance: "none", floorPitch: 3.1, bayPitch: 5.8, windowWidth: 0.7, windowHeight: 0.8 },
    note: "Observatory Hill Dining flat-roofed dining pavilion shell; custom district geometry supplies window grids and roof monitor",
  },
  {
    id: /^w44528590(?::\d+)?$/,
    values: { typology: "generic", opening: "blank", groundFloor: "blank", trim: "metal", roofline: "parapet", entrance: "none", floorPitch: 3.1, bayPitch: 5.8, windowWidth: 0.7, windowHeight: 0.8 },
    note: "Runk Dining Hall glass-and-steel shell; custom district geometry supplies north curtain wall and canopy",
  },
  {
    id: /^w(?:44528364|44528664|121836436|210899372|210899373|339417458|339417460|339417462|497020255)(?::\d+)?$/,
    values: { typology: "residential-college", opening: "punched", groundFloor: "punched", trim: "painted-white", roofline: "eave", entrance: "none", floorPitch: 3.15, bayPitch: 3.1, windowWidth: 0.9, windowHeight: 1.38 },
    note: "Alderman Road replacement residence halls are five/six-level brick residential colleges; custom district geometry supplies brick-pier entry canopies, glazed corner bays, pale upper-floor bands, and ground-floor commons storefronts",
  },
  {
    id: /^w44528(?:238|276|260|550|594|599|647|700)(?::\d+)?$/,
    values: { typology: "residential-college", opening: "punched", groundFloor: "punched", trim: "brick", roofline: "parapet", entrance: "recessed", floorPitch: 3.1, bayPitch: 3.55, windowWidth: 0.86, windowHeight: 1.08 },
    note: "Gooch/Dillard and Hereford four-level residential-college fabric with flat roofs and repetitive suite openings",
  },
];

interface FootprintMetrics {
  centroidX: number;
  centroidZ: number;
  area: number;
  width: number;
  depth: number;
  aspect: number;
}

function metricsFor(footprint: readonly Vec2[]): FootprintMetrics {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let cx = 0;
  let cz = 0;
  for (const [x, z] of footprint) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
    cx += x;
    cz += z;
  }
  const width = maxX - minX;
  const depth = maxZ - minZ;
  return {
    centroidX: cx / Math.max(1, footprint.length),
    centroidZ: cz / Math.max(1, footprint.length),
    area: Math.abs(signedRingArea([...footprint])),
    width,
    depth,
    aspect: Math.max(width, depth) / Math.max(0.1, Math.min(width, depth)),
  };
}

function inRect(metrics: FootprintMetrics, minX: number, maxX: number, minZ: number, maxZ: number): boolean {
  return metrics.centroidX >= minX && metrics.centroidX <= maxX && metrics.centroidZ >= minZ && metrics.centroidZ <= maxZ;
}

function isCornerStorefrontCandidate(input: ArchitectureInferenceInput, metrics: FootprintMetrics): boolean {
  const building = input.tags["building"] ?? "";
  const amenity = input.tags["amenity"] ?? "";
  const foodOrRetailAmenity = ["restaurant", "cafe", "fast_food", "bar", "pub", "ice_cream", "food_court"].includes(amenity);
  const retailTagged = input.retailEvidence === true || input.tags["shop"] !== undefined || foodOrRetailAmenity || ["retail", "commercial"].includes(building);
  const cornerRowCore = inRect(metrics, 250, 430, -215, -70);
  const widerCorner = inRect(metrics, 210, 470, -225, 135);
  if (!widerCorner) return false;
  const rowScale = metrics.area >= 45 && metrics.area <= 3400 && input.height <= 17 && metrics.aspect < 5.5;
  if (retailTagged && rowScale && ["yes", "university", "apartments", "residential", "retail", "commercial"].includes(building)) return true;
  const smallAttachedScale = metrics.area >= 45 && metrics.area <= 720 && input.height <= 14 && metrics.aspect < 5.5;
  return cornerRowCore && smallAttachedScale && ["yes", "university", "apartments", "residential"].includes(building);
}

function inferTypology(input: ArchitectureInferenceInput, metrics: FootprintMetrics): { typology: BuildingTypology; evidence: "explicit" | "inferred" | "fallback"; context: boolean } {
  const name = (input.tags["name"] ?? "").toLowerCase();
  const buildingTag = input.tags["building"] ?? "";
  const amenity = input.tags["amenity"] ?? "";

  if (input.kind === "parking" || amenity === "parking" || /parking garage|garage\b/.test(name) && metrics.area > 350) {
    return { typology: "parking", evidence: input.kind === "parking" || amenity === "parking" ? "explicit" : "inferred", context: false };
  }
  if (input.kind === "athletics") return { typology: "athletic", evidence: "explicit", context: false };
  if (input.kind === "medical") return { typology: "medical-campus", evidence: "explicit", context: false };
  if (input.kind === "service") return { typology: "utilitarian", evidence: "explicit", context: false };
  if (isCornerStorefrontCandidate(input, metrics)) return { typology: "corner-storefront", evidence: "inferred", context: true };

  if (/campbell hall/.test(name)) return { typology: "postwar-modern", evidence: "inferred", context: true };
  if (/monroe hill|brown college|hereford|munford|mccormick/.test(name)) return { typology: "residential-college", evidence: "inferred", context: true };

  const central = inRect(metrics, -260, 120, -380, 150);
  const centralAcademic = inRect(metrics, -280, 140, -400, 470);
  const lawnEdge = inRect(metrics, -115, 90, -365, 90);
  const campbellArts = inRect(metrics, -85, 15, -395, -315);
  const monroeNewcomb = inRect(metrics, -465, -185, -165, 190);
  const engineering = inRect(metrics, -780, -330, -570, -230);

  if (input.kind === "academic" || input.kind === "religious" || buildingTag === "university") {
    if (campbellArts) return { typology: "postwar-modern", evidence: "inferred", context: true };
    if (engineering) return { typology: input.material === "brick" && input.roof !== "flat" ? "georgian-revival" : "postwar-modern", evidence: "inferred", context: true };
    if (monroeNewcomb) return { typology: "georgian-revival", evidence: "inferred", context: true };
    if (lawnEdge && input.height <= 9.5 && metrics.aspect > 1.9) return { typology: "terrace-range", evidence: "inferred", context: true };
    if (lawnEdge && input.material === "brick" && input.roof !== "flat") return { typology: "jeffersonian", evidence: "inferred", context: true };
    if (centralAcademic) {
      return {
        typology: input.roof === "flat" && input.material !== "brick" ? "postwar-modern" : "classical-academic",
        evidence: "inferred",
        context: true,
      };
    }
    if (input.material === "glass") return { typology: "contemporary", evidence: "inferred", context: false };
    if (input.roof === "flat" && input.material !== "brick") return { typology: "postwar-modern", evidence: "inferred", context: false };
    const facadeEvidence = input.tags["building:material"] !== undefined || input.tags["facade:material"] !== undefined || input.tags["roof:shape"] !== undefined;
    return { typology: "classical-academic", evidence: facadeEvidence ? "inferred" : "fallback", context: false };
  }

  if (input.kind === "residential") {
    const campusResidential = central || monroeNewcomb || inRect(metrics, -520, -180, -450, 240);
    if (campusResidential && (metrics.area > 180 || (input.levels ?? 0) >= 3 || ["dormitory", "apartments", "terrace"].includes(buildingTag))) {
      return { typology: "residential-college", evidence: "inferred", context: true };
    }
    if (["house", "detached", "semidetached_house", "terrace"].includes(buildingTag)) {
      return { typology: "small-house", evidence: "explicit", context: false };
    }
    if (["dormitory", "apartments", "residential"].includes(buildingTag) && input.roof === "flat" && input.material !== "brick") {
      return { typology: "postwar-modern", evidence: "inferred", context: false };
    }
    return { typology: "small-house", evidence: "inferred", context: false };
  }

  if (input.kind === "commercial") {
    if (input.material === "glass") return { typology: "contemporary", evidence: "inferred", context: false };
    return { typology: input.roof === "flat" ? "postwar-modern" : "generic", evidence: "inferred", context: false };
  }

  if (input.material === "glass") return { typology: "contemporary", evidence: "inferred", context: false };
  if (input.roof === "flat" && input.material === "concrete" && metrics.area > 500) return { typology: "utilitarian", evidence: "inferred", context: false };
  return { typology: "generic", evidence: "fallback", context: false };
}

function mergeOverride(base: BuildingArchitecture, override: ArchitectureOverride): BuildingArchitecture {
  return {
    ...base,
    ...override.values,
    confidence: "manual",
    sourceFlags: base.sourceFlags | ARCHITECTURE_SOURCE_MANUAL | ARCHITECTURE_SOURCE_TYPOLOGY,
    featureFlags: (base.featureFlags | (override.values.featureFlags ?? 0)) & 255,
  };
}

export function inferBuildingArchitecture(input: ArchitectureInferenceInput): BuildingArchitecture {
  const metrics = metricsFor(input.footprint);
  const typologyResult = inferTypology(input, metrics);
  const profile = FACADE_PROFILES[typologyResult.typology];
  let sourceFlags = 0;
  if (parseHeightTag(input.tags["height"]) !== undefined || input.measuredHeight === true) sourceFlags |= ARCHITECTURE_SOURCE_HEIGHT;
  if (parseLevelsTag(input.tags["building:levels"]) !== undefined) sourceFlags |= ARCHITECTURE_SOURCE_LEVELS;
  if (input.tags["roof:shape"] !== undefined) sourceFlags |= ARCHITECTURE_SOURCE_ROOF;
  if (input.tags["building:material"] !== undefined || input.tags["facade:material"] !== undefined) sourceFlags |= ARCHITECTURE_SOURCE_MATERIAL;
  if (typologyResult.evidence === "explicit") sourceFlags |= ARCHITECTURE_SOURCE_TYPOLOGY;
  if (typologyResult.context) sourceFlags |= ARCHITECTURE_SOURCE_CONTEXT;

  let featureFlags = 0;
  if ((input.holes?.length ?? 0) > 0) featureFlags |= ARCHITECTURE_FEATURE_COURTYARD_FOCUS;
  if (profile.roofline === "parapet" || profile.roofline === "deck-edge" || input.roof === "flat") featureFlags |= ARCHITECTURE_FEATURE_PARAPET;
  if (typologyResult.typology === "contemporary" && metrics.area > 550) featureFlags |= ARCHITECTURE_FEATURE_ROOF_SCREEN;

  let confidence: BuildingArchitecture["confidence"] = typologyResult.evidence;
  if (typologyResult.evidence === "explicit" && input.kind === "other") confidence = "fallback";

  const architecture: BuildingArchitecture = {
    typology: profile.typology,
    opening: profile.opening,
    groundFloor: profile.groundFloor,
    trim: profile.trim,
    roofline: profile.roofline,
    entrance: profile.entrance,
    confidence,
    sourceFlags,
    featureFlags,
  };

  if (input.levels !== undefined && input.levels > 0) {
    const roofBonus = parseHeightTag(input.tags["height"]) === undefined && input.measuredHeight !== true && input.roof !== "flat" ? 1.5 : 0;
    const pitch = (input.height - roofBonus) / input.levels;
    if (pitch >= 2.45 && pitch <= 4.4) architecture.floorPitch = quantize(pitch, 0.1);
  }

  if (typologyResult.typology === "parking") {
    architecture.entrance = "service";
    architecture.trim = input.material === "brick" ? "brick" : "concrete";
  } else if (typologyResult.typology === "utilitarian") {
    architecture.entrance = "service";
  }

  const override = MANUAL_OVERRIDES.find((candidate) => candidate.id.test(input.id));
  const resolved = override ? mergeOverride(architecture, override) : architecture;
  if ((resolved.sourceFlags & ARCHITECTURE_SOURCE_ENTRANCE) === 0 && input.tags["entrance"] !== undefined) {
    resolved.sourceFlags |= ARCHITECTURE_SOURCE_ENTRANCE;
  }
  return resolved;
}

export function summarizeArchitecture(buildings: readonly WorldBuilding[]): Record<string, number> {
  const summary: Record<string, number> = {};
  for (const building of buildings) {
    const architecture = building.architecture;
    const key = architecture ? `${architecture.typology}/${architecture.confidence}` : "missing";
    summary[key] = (summary[key] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(summary).sort(([a], [b]) => a.localeCompare(b)));
}
