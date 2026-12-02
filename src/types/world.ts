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
}

export interface WorldLine {
  id: string;
  points: Vec2[];
  kind: "road" | "path" | "wall" | "barrier" | "water";
  width: number;
  nameIndex?: number;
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

export interface WorldTerrain {
  cellSize: number;
  originX: number;
  originZ: number;
  cols: number;
  rows: number;
  heights: number[];
}

export interface WorldSnapshot {
  schemaVersion: 1;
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
