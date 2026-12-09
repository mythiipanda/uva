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
  kind: "tree" | "lamp" | "bench" | "poi" | "transit" | "artwork" | "entrance" | "bicycle-rack" | "bollard" | "waste-bin" | "drinking-water";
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

export interface WorldMeasuredStairClearanceCell {
  /** Canonical convex horizontal support-cell XY ownership polygon. */
  points: readonly Vec2[];
  /** Highest terrain elevation allowed below the closed stair construction. */
  maxY: number;
}

export interface WorldMeasuredStairEndpointContact {
  /** Exact measured endpoint centerline coordinate. */
  x: number;
  z: number;
  /** Exterior walking elevation at the measured endpoint. */
  y: number;
  /** Unit horizontal direction pointing outside the measured stair run. */
  outwardX: number;
  outwardZ: number;
  /** Narrow one-sided exterior contact/blend radius in meters. */
  radius: number;
}

export interface WorldTerrain extends WorldHeightGrid {
  inner?: WorldInnerTerrain;
  provenance?: WorldTerrainProvenance;
  /** Runtime-only construction clearance ownership inserted by
   * gradeTerrainForMeasuredStairs; never authored into generated world data. */
  measuredStairClearanceCells?: readonly WorldMeasuredStairClearanceCell[];
  /** Runtime-only one-sided endpoint exterior contact ground. These narrow
   * pads preserve the measured endpoint elevation without extending the
   * canonical stair support-cell footprint. */
  measuredStairEndpointContacts?: readonly WorldMeasuredStairEndpointContact[];
}

export const CIRCULATION_SCHEMA_VERSION = 1;
export const CIRCULATION_SCHEMA_VERSION_V2 = 2;

export type CirculationConfidence = "measured" | "derived" | "authored";
export type CirculationLevel = "high" | "medium" | "low";

export type CirculationValueBasis =
  | "measured-evidence"
  | "derived-evidence"
  | "authored-template"
  | "solver-constraint";

export type CirculationUse =
  | "geometry"
  | "styling"
  | "validation-only"
  | "diagnostic-only";

export interface CirculationProvenanceEntry {
  confidence: CirculationConfidence;
  level: CirculationLevel;
  method: string;
  sourceRefs: string[];
  assumptions?: string[];
}

export interface CirculationQuantity {
  valueMeters: number;
  basis: CirculationValueBasis;
  use: CirculationUse;
  provenanceRef?: number;
}

export type CirculationInsufficientReason =
  | "carriageway-checkpoint-fail"
  | "sidewalk-checkpoint-insufficient-evidence"
  | "curb-checkpoint-fail"
  | "fallback-width-only"
  | "insufficient-carriageway-width"
  | "insufficient-left-sidewalk-width"
  | "insufficient-right-sidewalk-width"
  | "intersection-context"
  | "noncontinuous-evidence"
  | "conflicting-or-overlapping-evidence"
  | "vertical-profile-unmeasured"
  | "corner-radius-unmeasured"
  | "insufficient-corner-radius"
  | "insufficient-vertical-profile"
  | "sidewalk-position-unvalidated"
  | "unsupported-structure"
  | "layer-without-structure";

export interface CirculationConstructionTemplate {
  id: "curb-gutter-authored-v1";
  provenanceRef: number;
  carriagewayEdgeReference: "curb-face";
  gutterWidthMeters: number;
  gutterDepressionMeters: number;
  curbRevealMeters: number;
  curbTopWidthMeters: number;
  rampWidthMeters: number;
  rampRunMeters: number;
  tactileStripDepthMeters: number;
  legacyBlendLengthMeters: number;
}

export type CirculationCarriagewayProfile =
  | { kind: "flat"; basis: "solver-constraint"; evidenceStatus: "insufficient-evidence" }
  | { kind: "crown"; centerlineRiseMeters: CirculationQuantity }
  | { kind: "crossfall"; ratio: CirculationQuantity; positiveFallsToward: "left" | "right" };

export interface CirculationSideStation {
  sidewalk?: {
    presence: "present" | "separate" | "none" | "unknown";
    widthMeters?: CirculationQuantity;
    observedNearEdgeOffsetMeters?: CirculationQuantity;
    solvedNearEdgeOffsetMeters?: CirculationQuantity;
    regularization:
      | "none"
      | "curb-aligned-solver-constraint"
      | "omitted-insufficient-evidence";
    crossfallRatio?: CirculationQuantity;
  };
  verge?: {
    widthMeters: CirculationQuantity;
    surface: "grass" | "paved" | "unknown";
  };
  curb: {
    construction: "authored-template" | "omitted-insufficient-evidence";
    templateRef?: number;
  };
}

export interface CirculationStation {
  chainageMeters: number;
  center: [number, number];
  tangent: [number, number];
  stationKind: "evidence" | "assembly-endpoint" | "crossing-feature" | "interpolated";
  carriageway: {
    leftEdgeOffsetMeters: CirculationQuantity;
    rightEdgeOffsetMeters: CirculationQuantity;
    widthMeters: CirculationQuantity;
    widthStatus: "authoritative-polygon" | "osm-width-tag" | "crossing-observation" | "derived-fallback" | "unsupported";
    intersectionContext: boolean;
    profile: CirculationCarriagewayProfile;
  };
  sides: {
    left?: CirculationSideStation;
    right?: CirculationSideStation;
  };
}

export interface CirculationCrossing {
  lineId: string;
  centerline: [number, number][];
  roadChainageMeters: number;
  crossingMarking?: string;
  surface?: string;
  visualWidthMeters: CirculationQuantity;
  endpoints: Array<{
    nodeKey: string;
    position: [number, number];
    side: "left" | "right";
    kerbType?: string;
    tactilePaving?: string;
    curbRampObservation: "supported" | "not-indicated" | "unknown" | "not-assessed";
    provenanceRef: number;
    treatment:
      | "geometric-lowered-or-flush-ramp"
      | "paint-only-unknown"
      | "no-ramp-raised-or-not-indicated";
  }>;
}

export interface CirculationIntersectionReturn {
  intersectionKey: string;
  cornerKey: string;
  roadLineIds: [string, string];
  arc: {
    center: [number, number];
    radiusMeters: CirculationQuantity;
    startPoint: [number, number];
    endPoint: [number, number];
    orientation: "cw" | "ccw";
  };
  provenanceRef: number;
}

export interface CirculationAssemblyAdmission {
  sourceLineId: string;
  evidenceStatus: "measured-high-authoritative-polygon";
  selectionRule: "contiguous-non-intersection-midblock-run-v1";
  sampleKeys: string[];
  minimumRunLengthMeters: number;
  endpointPaddingMeters: number;
}

export interface CirculationAssembly {
  id: string;
  roadLineId: string;
  chainageStartMeters: number;
  chainageEndMeters: number;
  direction: "osm-way";
  status: "constructible" | "insufficient-evidence";
  insufficientReasons?: CirculationInsufficientReason[];
  admission?: CirculationAssemblyAdmission;
  provenance: CirculationProvenanceEntry[];
  stations: CirculationStation[];
  crossings: CirculationCrossing[];
  intersectionReturns: CirculationIntersectionReturn[];
  replacement: {
    road: { lineId: string; chainageStartMeters: number; chainageEndMeters: number };
    crossings: Array<{ lineId: string; mode: "full-line" }>;
    sidewalks: Array<{ lineId: string; mode: "clip-to-assembly-footprint" }>;
  };
  diagnostics: {
    crossingWidthChecks: Array<{
      crossingLineId: string;
      roadChainageMeters: number;
      polygonWidthMeters: number;
      observedSpanMeters: number;
      signedErrorMeters: number;
    }>;
    sidewalkOverlapOrGapDiagnostics: string[];
  };
}

export interface CirculationRejectedCorridor {
  id: string;
  scope: "corridor" | "intersection" | "network";
  reasons: CirculationInsufficientReason[];
  detail: string;
  sourceRefs: string[];
  roadLineId?: string;
  chainageStartMeters?: number;
  chainageEndMeters?: number;
  sampleKeys?: string[];
}

export interface WorldCirculation {
  schemaVersion: typeof CIRCULATION_SCHEMA_VERSION | typeof CIRCULATION_SCHEMA_VERSION_V2;
  generatorVersion: "circ-sc-compiler-v1" | "circ-sc-compiler-v2";
  evidencePackId: "central-grounds-circulation-evidence-v1";
  evidencePackSha256: string;
  validationReportSha256: string;
  evidenceGeneratedAt: string;
  coordinateSystem: "east-up-south-local-meters";
  templates: CirculationConstructionTemplate[];
  assemblies: CirculationAssembly[];
  rejectedCorridors: CirculationRejectedCorridor[];
}

export interface WorldSnapshot {
  schemaVersion: 2 | 3;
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
  circulation?: WorldCirculation;
  stats: {
    buildingCount: number;
    lineCount: number;
    areaCount: number;
    pointCount: number;
    treeCount: number;
  };
}
