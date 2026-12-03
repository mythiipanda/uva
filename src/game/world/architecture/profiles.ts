import type {
  ArchitectureConfidence,
  BuildingArchitecture,
  BuildingTypology,
  EntranceTreatment,
  FacadeOpening,
  FacadeTrim,
  GroundFloorTreatment,
  RooflineTreatment,
  WorldBuilding,
} from "@/types/world";
import { signedArea } from "../geo";

export interface FacadeProfile {
  typology: BuildingTypology;
  opening: FacadeOpening;
  groundFloor: GroundFloorTreatment;
  trim: FacadeTrim;
  roofline: RooflineTreatment;
  entrance: EntranceTreatment;
  floorPitch: number;
  bayPitch: number;
  windowWidth: number;
  windowHeight: number;
}

export const FACADE_PROFILES: Record<BuildingTypology, FacadeProfile> = {
  jeffersonian: {
    typology: "jeffersonian",
    opening: "punched",
    groundFloor: "punched",
    trim: "painted-white",
    roofline: "cornice",
    entrance: "recessed",
    floorPitch: 3.35,
    bayPitch: 2.75,
    windowWidth: 0.92,
    windowHeight: 1.68,
  },
  "classical-academic": {
    typology: "classical-academic",
    opening: "punched",
    groundFloor: "punched",
    trim: "painted-white",
    roofline: "cornice",
    entrance: "recessed",
    floorPitch: 3.45,
    bayPitch: 2.9,
    windowWidth: 0.98,
    windowHeight: 1.72,
  },
  "terrace-range": {
    typology: "terrace-range",
    opening: "punched",
    groundFloor: "punched",
    trim: "painted-white",
    roofline: "eave",
    entrance: "recessed",
    floorPitch: 2.9,
    bayPitch: 2.45,
    windowWidth: 0.78,
    windowHeight: 1.34,
  },
  "georgian-revival": {
    typology: "georgian-revival",
    opening: "punched",
    groundFloor: "punched",
    trim: "painted-white",
    roofline: "eave",
    entrance: "recessed",
    floorPitch: 3.1,
    bayPitch: 2.75,
    windowWidth: 0.84,
    windowHeight: 1.46,
  },
  "postwar-modern": {
    typology: "postwar-modern",
    opening: "ribbon",
    groundFloor: "punched",
    trim: "concrete",
    roofline: "modern-band",
    entrance: "canopy",
    floorPitch: 3.45,
    bayPitch: 3.8,
    windowWidth: 2.25,
    windowHeight: 1.42,
  },
  contemporary: {
    typology: "contemporary",
    opening: "curtain",
    groundFloor: "curtain",
    trim: "metal",
    roofline: "modern-band",
    entrance: "canopy",
    floorPitch: 3.7,
    bayPitch: 3.35,
    windowWidth: 2.45,
    windowHeight: 2.35,
  },
  "residential-college": {
    typology: "residential-college",
    opening: "punched",
    groundFloor: "punched",
    trim: "painted-white",
    roofline: "eave",
    entrance: "recessed",
    floorPitch: 3.0,
    bayPitch: 2.65,
    windowWidth: 0.82,
    windowHeight: 1.36,
  },
  "small-house": {
    typology: "small-house",
    opening: "punched",
    groundFloor: "punched",
    trim: "painted-white",
    roofline: "eave",
    entrance: "recessed",
    floorPitch: 2.9,
    bayPitch: 2.8,
    windowWidth: 0.78,
    windowHeight: 1.28,
  },
  "corner-storefront": {
    typology: "corner-storefront",
    opening: "storefront",
    groundFloor: "storefront",
    trim: "painted-white",
    roofline: "cornice",
    entrance: "storefront",
    floorPitch: 3.2,
    bayPitch: 3.35,
    windowWidth: 0.95,
    windowHeight: 1.55,
  },
  parking: {
    typology: "parking",
    opening: "garage",
    groundFloor: "garage-open",
    trim: "concrete",
    roofline: "deck-edge",
    entrance: "service",
    floorPitch: 3.15,
    bayPitch: 4.8,
    windowWidth: 3.3,
    windowHeight: 1.72,
  },
  athletic: {
    typology: "athletic",
    opening: "sparse",
    groundFloor: "service",
    trim: "concrete",
    roofline: "modern-band",
    entrance: "athletic-gate",
    floorPitch: 4.2,
    bayPitch: 5.2,
    windowWidth: 0.9,
    windowHeight: 1.1,
  },
  "medical-campus": {
    typology: "medical-campus",
    opening: "ribbon",
    groundFloor: "curtain",
    trim: "concrete",
    roofline: "modern-band",
    entrance: "canopy",
    floorPitch: 3.65,
    bayPitch: 3.5,
    windowWidth: 2.35,
    windowHeight: 1.45,
  },
  utilitarian: {
    typology: "utilitarian",
    opening: "sparse",
    groundFloor: "service",
    trim: "none",
    roofline: "parapet",
    entrance: "service",
    floorPitch: 3.1,
    bayPitch: 4.2,
    windowWidth: 0.72,
    windowHeight: 0.92,
  },
  generic: {
    typology: "generic",
    opening: "sparse",
    groundFloor: "punched",
    trim: "none",
    roofline: "none",
    entrance: "recessed",
    floorPitch: 3.1,
    bayPitch: 3.2,
    windowWidth: 0.82,
    windowHeight: 1.18,
  },
};

export const FACADE_OPENING_INDEX: Record<FacadeOpening, number> = {
  blank: 0,
  punched: 1,
  ribbon: 2,
  curtain: 3,
  storefront: 4,
  garage: 5,
  sparse: 6,
  "punched-large": 7,
};

export const GROUND_FLOOR_INDEX: Record<GroundFloorTreatment, number> = {
  punched: 0,
  arcade: 1,
  storefront: 2,
  "garage-open": 3,
  curtain: 4,
  service: 5,
  blank: 6,
};

export const FACADE_TRIM_INDEX: Record<FacadeTrim, number> = {
  "painted-white": 0,
  stone: 1,
  concrete: 2,
  metal: 3,
  brick: 4,
  none: 5,
};

export const ROOFLINE_INDEX: Record<RooflineTreatment, number> = {
  cornice: 0,
  parapet: 1,
  eave: 2,
  "modern-band": 3,
  "deck-edge": 4,
  none: 5,
};

export const CONFIDENCE_INDEX: Record<ArchitectureConfidence, number> = {
  explicit: 0,
  manual: 1,
  inferred: 2,
  fallback: 3,
};

export interface ResolvedFacade extends FacadeProfile {
  confidence: ArchitectureConfidence;
  sourceFlags: number;
  featureFlags: number;
}

function fallbackArchitecture(building: WorldBuilding): BuildingArchitecture {
  let typology: BuildingTypology = "generic";
  if (building.kind === "parking") typology = "parking";
  else if (building.kind === "service") typology = "utilitarian";
  else if (building.kind === "athletics") typology = "athletic";
  else if (building.kind === "medical") typology = "medical-campus";
  else if (building.material === "glass") typology = "contemporary";
  else if (building.kind === "residential") {
    typology = Math.abs(signedArea(building.footprint)) > 320 || (building.levels ?? 0) >= 4 ? "residential-college" : "small-house";
  } else if (building.kind === "academic" || building.kind === "religious" || building.kind === "landmark") {
    typology = building.roof === "flat" && building.material !== "brick" ? "postwar-modern" : "classical-academic";
  }
  const profile = FACADE_PROFILES[typology];
  return {
    ...profile,
    confidence: "fallback",
    sourceFlags: 0,
    featureFlags: 0,
  };
}

export function resolveFacade(building: WorldBuilding): ResolvedFacade {
  const architecture = building.architecture ?? fallbackArchitecture(building);
  const profile = FACADE_PROFILES[architecture.typology] ?? FACADE_PROFILES.generic;
  return {
    ...profile,
    opening: architecture.opening ?? profile.opening,
    groundFloor: architecture.groundFloor ?? profile.groundFloor,
    trim: architecture.trim ?? profile.trim,
    roofline: architecture.roofline ?? profile.roofline,
    entrance: architecture.entrance ?? profile.entrance,
    floorPitch: architecture.floorPitch ?? profile.floorPitch,
    bayPitch: architecture.bayPitch ?? profile.bayPitch,
    windowWidth: architecture.windowWidth ?? profile.windowWidth,
    windowHeight: architecture.windowHeight ?? profile.windowHeight,
    confidence: architecture.confidence,
    sourceFlags: architecture.sourceFlags,
    featureFlags: architecture.featureFlags,
  };
}

export function encodeFacadeMeta(facade: ResolvedFacade, seed: number): number {
  const boundedSeed = Math.max(0, Math.min(7, Math.floor(seed)));
  return (
    FACADE_OPENING_INDEX[facade.opening] +
    GROUND_FLOOR_INDEX[facade.groundFloor] * 8 +
    FACADE_TRIM_INDEX[facade.trim] * 64 +
    ROOFLINE_INDEX[facade.roofline] * 512 +
    CONFIDENCE_INDEX[facade.confidence] * 4096 +
    (facade.featureFlags & 63) * 16384 +
    boundedSeed * 1048576
  );
}

export const BUILDING_MATERIAL_INDEX: Record<WorldBuilding["material"], number> = {
  brick: 0,
  white: 1,
  concrete: 2,
  glass: 3,
  unknown: 4,
};

function boundedIndex(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function encodeFacadeShaderMeta(
  facade: ResolvedFacade,
  material: WorldBuilding["material"],
  height: number,
  seed: number,
): number {
  const heightQ = boundedIndex(height * 2, 1, 63);
  const floorQ = boundedIndex((facade.floorPitch - 2.85) / 0.35, 0, 3);
  const bayQ = boundedIndex((facade.bayPitch - 2.45) / 0.42, 0, 7);
  const seedQ = boundedIndex(seed, 0, 3);
  return (
    FACADE_OPENING_INDEX[facade.opening] +
    BUILDING_MATERIAL_INDEX[material] * 8 +
    CONFIDENCE_INDEX[facade.confidence] * 64 +
    ROOFLINE_INDEX[facade.roofline] * 256 +
    heightQ * 2048 +
    floorQ * 131072 +
    bayQ * 524288 +
    seedQ * 4194304
  );
}

export function encodeFacadeShaderColorR(meta: number): number {
  return -meta - 1;
}
