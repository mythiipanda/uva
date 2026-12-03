export type Vec2 = readonly [x: number, z: number];

export interface WorldOrigin {
  lat: number;
  lon: number;
  label: "rotunda";
}

export interface WorldBounds {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export type BuildingKind =
  | "academic"
  | "residential"
  | "athletics"
  | "medical"
  | "parking"
  | "religious"
  | "commercial"
  | "service"
  | "landmark"
  | "other";

export type RoofKind = "flat" | "hipped" | "gabled" | "dome" | "custom";

export type BuildingTypology =
  | "jeffersonian"
  | "classical-academic"
  | "terrace-range"
  | "georgian-revival"
  | "postwar-modern"
  | "contemporary"
  | "residential-college"
  | "small-house"
  | "corner-storefront"
  | "parking"
  | "athletic"
  | "medical-campus"
  | "utilitarian"
  | "generic";

export type FacadeOpening = "blank" | "punched" | "ribbon" | "curtain" | "storefront" | "garage" | "sparse" | "punched-large";
export type GroundFloorTreatment = "punched" | "arcade" | "storefront" | "garage-open" | "curtain" | "service" | "blank";
export type FacadeTrim = "painted-white" | "stone" | "concrete" | "metal" | "brick" | "none";
export type RooflineTreatment = "cornice" | "parapet" | "eave" | "modern-band" | "deck-edge" | "none";
export type EntranceTreatment = "portico" | "recessed" | "storefront" | "canopy" | "service" | "athletic-gate" | "none";
export type ArchitectureConfidence = "explicit" | "manual" | "inferred" | "fallback";

export const ARCHITECTURE_SOURCE_HEIGHT = 1 << 0;
export const ARCHITECTURE_SOURCE_LEVELS = 1 << 1;
export const ARCHITECTURE_SOURCE_ROOF = 1 << 2;
export const ARCHITECTURE_SOURCE_MATERIAL = 1 << 3;
export const ARCHITECTURE_SOURCE_ENTRANCE = 1 << 4;
export const ARCHITECTURE_SOURCE_TYPOLOGY = 1 << 5;
export const ARCHITECTURE_SOURCE_MANUAL = 1 << 6;
export const ARCHITECTURE_SOURCE_CONTEXT = 1 << 7;

export const ARCHITECTURE_FEATURE_SHUTTERS = 1 << 0;
export const ARCHITECTURE_FEATURE_ARCADE = 1 << 1;
export const ARCHITECTURE_FEATURE_PORCH = 1 << 2;
export const ARCHITECTURE_FEATURE_AWNING = 1 << 3;
export const ARCHITECTURE_FEATURE_CHIMNEY = 1 << 4;
export const ARCHITECTURE_FEATURE_PARAPET = 1 << 5;
export const ARCHITECTURE_FEATURE_ROOF_SCREEN = 1 << 6;
export const ARCHITECTURE_FEATURE_COURTYARD_FOCUS = 1 << 7;

export interface BuildingArchitecture {
  typology: BuildingTypology;
  opening: FacadeOpening;
  groundFloor: GroundFloorTreatment;
  trim: FacadeTrim;
  roofline: RooflineTreatment;
  entrance: EntranceTreatment;
  floorPitch?: number;
  bayPitch?: number;
  windowWidth?: number;
  windowHeight?: number;
  confidence: ArchitectureConfidence;
  sourceFlags: number;
  featureFlags: number;
}

export interface WorldBuilding {
  id: string;
  footprint: Vec2[];
  holes?: Vec2[][];
  height: number;
  levels?: number;
  kind: BuildingKind;
  roof: RoofKind;
  material: "brick" | "white" | "concrete" | "glass" | "unknown";
  nameIndex?: number;
  landmarkId?: string;
  architecture?: BuildingArchitecture;
}

export const WORLD_LINE_FEATURES = [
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
] as const;
export type WorldLineFeature = (typeof WORLD_LINE_FEATURES)[number];

export const WORLD_LINE_SURFACES = [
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
] as const;
export type WorldLineSurface = (typeof WORLD_LINE_SURFACES)[number];

export const WORLD_LINE_STRUCTURES = ["bridge", "boardwalk", "tunnel", "culvert", "building-passage"] as const;
export type WorldLineStructure = (typeof WORLD_LINE_STRUCTURES)[number];

export const STAIR_INCLINES = ["up", "down"] as const;
export const STAIR_RAMPS = ["yes", "no", "separate"] as const;

export interface WorldLineStairs {
  incline?: (typeof STAIR_INCLINES)[number];
  stepCount?: number;
  handrail?: boolean;
  ramp?: (typeof STAIR_RAMPS)[number];
}

export interface WorldLineCirculation {
  feature: WorldLineFeature;
  surface?: WorldLineSurface;
  structure?: WorldLineStructure;
  covered?: boolean;
  layer?: number;
  explicitWidth?: boolean;
  stairs?: WorldLineStairs;
}

export interface WorldLine {
  id: string;
  points: Vec2[];
  kind: "road" | "path" | "wall" | "barrier" | "water";
  width: number;
  nameIndex?: number;
  circulation?: WorldLineCirculation;
}

export interface WorldArea {
  id: string;
  outline: Vec2[];
  holes?: Vec2[][];
  kind: "grass" | "plaza" | "water" | "wood" | "parking" | "sports" | "construction";
  nameIndex?: number;
}

export interface WorldPoint {
  id: string;
  position: Vec2;
  kind: "tree" | "lamp" | "bench" | "poi" | "transit" | "artwork" | "entrance";
  nameIndex?: number;
  tags?: Record<string, string>;
}

export type LandmarkCategory = "core" | "academic" | "athletics" | "student-life" | "memorial" | "nature";

export interface WorldLandmark {
  id: string;
  name: string;
  position: Vec2;
  radius: number;
  category: LandmarkCategory;
  description: string;
  hidden?: boolean;
}

export type WorldHeightStorage = number[] | Float32Array;

export interface WorldHeightGrid {
  cellSize: number;
  originX: number;
  originZ: number;
  cols: number;
  rows: number;
  heights: WorldHeightStorage;
}

export interface WorldInnerTerrain extends WorldHeightGrid {
  /** Width of the deterministic inner/outer crossfade ring measured inward from the inner extent. */
  blendMeters: number;
}

export interface TerrainTileProvenance {
  tile: string;
  downloadUrl: string;
  sizeBytes?: number;
  publicationDate?: string;
  bbox?: [west: number, south: number, east: number, north: number];
}

export interface TerrainSourceProvenance {
  sourceId: string;
  dataset: string;
  project?: string;
  workUnit?: string;
  qualityLevel?: string;
  acquisitionStart?: string;
  acquisitionEnd?: string;
  publicationDate?: string;
  horizontalCrs: string;
  verticalCrs: string;
  sourceCellSizeMeters: number;
  processing: string;
  license: string;
  attribution: string;
  tiles: TerrainTileProvenance[];
}

export interface WorldTerrainProvenance {
  generatedAt: string;
  generatorVersion: string;
  outer: TerrainSourceProvenance;
  inner?: TerrainSourceProvenance;
  innerGrid?: {
    cellSizeMeters: number;
    extent: [minX: number, minZ: number, maxX: number, maxZ: number];
    blendMeters: number;
    quantizationMeters: number;
    resampling: string;
  };
  verticalAlignment?: {
    method: string;
    sampleCount: number;
    medianSourceBiasMeters: number;
    outerShiftMeters: number;
    innerOriginElevationMeters: number;
    outerOriginElevationMeters: number;
  };
  validation?: {
    innerNodataSamples: number;
    innerNodataPercent: number;
    innerCoveragePercent: number;
    boundaryMaxSourceDifferenceMeters?: number;
    boundaryMaxBlendedDifferenceMeters?: number;
    innerHeightSha256?: string;
    outerHeightSha256?: string;
  };
}

export interface WorldTerrain extends WorldHeightGrid {
  inner?: WorldInnerTerrain;
  provenance?: WorldTerrainProvenance;
}

export interface WorldSnapshot {
  schemaVersion: 2;
  generatedAt: string;
  source: "openstreetmap" | "placeholder";
  attribution: string;
  origin: WorldOrigin;
  bounds: WorldBounds;
  names: string[];
  buildings: WorldBuilding[];
  lines: WorldLine[];
  areas: WorldArea[];
  points: WorldPoint[];
  landmarks: WorldLandmark[];
  terrain?: WorldTerrain;
  stats: {
    buildingCount: number;
    lineCount: number;
    areaCount: number;
    pointCount: number;
    treeCount: number;
  };
}
