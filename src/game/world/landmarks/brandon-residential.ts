import type * as THREE from "three";
import type { Vec2, WorldBuilding, WorldSnapshot } from "@/types/world";
import { BRICK, BRICK_DARK, CONCRETE, GLASS, ROOF_DARK, STONE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { createSink, type GeometrySink } from "../../render/merge";
import { ensureCCW, majorAxis, pointInPolygon, polygonCentroid } from "../geo";
import { pushExtrudedWalls, pushPolygonCap } from "../extrude";
import { pushTerrainConformingFoundation } from "../foundation";
import { resolveBuildingHeight } from "../massing";
import { measureTerrainPad, type TerrainPad, type TerrainSampler } from "../terrain-sampler";
import { pushOrientedBox } from "./classical";
import {
  facadeEdges,
  facadePoint,
  finishFabricLandmark,
  nearestEdge,
  projectAlong,
  pushFacadeBox,
  pushGlassGrid,
  pushPunchedWindow,
  type FacadeEdge,
} from "./fabric";

export const BRANDON_RESIDENTIAL_BUILDING_IDS = {
  gaston: "w1316238491",
  ramazani: "w1316238492",
  bond: "w856078339",
  bice: "w44528357",
} as const;

export const BRANDON_RESIDENTIAL_HEIGHT_PROVENANCE = {
  gaston: "bounded inference: USGS 3DEP two-tile nDSM q10/q50 18.504m/20.120m; complex large-or-merged footprint, so the 19.3m parapet height is not integrated as a measured scalar",
  ramazani: "bounded inference: USGS 3DEP two-tile nDSM q10/q50/q80 21.430m/23.180m/26.128m; terrace and duplex roofplate dispersion makes the upper q80 non-representative, so the 23.2m parapet height is not integrated as a measured scalar",
  bond: "bounded inference: USGS 3DEP two-tile nDSM q10/q50/q80 21.018m/22.697m/24.690m; complex merged footprint and tile-boundary flags, so the 22.7m parapet height is not integrated as a measured scalar",
  bice: "measured: USGS 3DEP confidence-100 nDSM roofplate 24.34m, integrated as 24.3m; nine-story public renovation evidence rejects the packed small-house height and gabled roof form",
} as const;

const BRANDON_EVIDENCE_SOURCES = [
  "https://www.clarknexsen.com/project/gaston-and-ramazani-houses/",
  "https://housing.virginia.edu/gaston-ramazani",
  "https://news.virginia.edu/content/grounds-they-are-changin",
  "https://www.goodyclancy.com/project/bond-house/",
  "https://housing.virginia.edu/bond",
  "https://www.thorntontomasetti.com/project/university-virginia-bond-house-student-housing",
  "https://www.vansantgusler.com/higher-ed-renovate-bice-house/",
  "https://uvamagazine.org/articles/from_the_grounds_up",
  "https://www.usgs.gov/3d-elevation-program",
  "https://www.openstreetmap.org/way/1316238491",
  "https://www.openstreetmap.org/way/1316238492",
  "https://www.openstreetmap.org/way/856078339",
  "https://www.openstreetmap.org/way/44528357",
] as const;

type BrandonKey = keyof typeof BRANDON_RESIDENTIAL_BUILDING_IDS;
type Sink = ReturnType<typeof createSink>;

interface BrandonSpec {
  key: BrandonKey;
  stories: number;
  bayPitch: number;
  windowWidth: number;
  windowHeight: number;
  entranceTarget: Vec2;
  entranceWidth: number;
  entranceHeight: number;
  storefrontWidth: number;
  plinthHeight: number;
  roofPoint: Vec2;
  roofVolumeWidth: number;
  roofVolumeDepth: number;
  roofVolumeHeight: number;
}

const BRANDON_SPECS: readonly BrandonSpec[] = [
  {
    key: "gaston",
    stories: 5,
    bayPitch: 4.0,
    windowWidth: 1.42,
    windowHeight: 1.58,
    entranceTarget: [-95.0, 582.0],
    entranceWidth: 6.8,
    entranceHeight: 3.25,
    storefrontWidth: 13.8,
    plinthHeight: 1.12,
    roofPoint: [-111.5, 590.0],
    roofVolumeWidth: 7.4,
    roofVolumeDepth: 4.0,
    roofVolumeHeight: 1.45,
  },
  {
    key: "ramazani",
    stories: 6,
    bayPitch: 3.75,
    windowWidth: 1.34,
    windowHeight: 1.56,
    entranceTarget: [-74.0, 515.0],
    entranceWidth: 5.6,
    entranceHeight: 3.05,
    storefrontWidth: 8.4,
    plinthHeight: 0.82,
    roofPoint: [-91.5, 511.0],
    roofVolumeWidth: 5.8,
    roofVolumeDepth: 3.4,
    roofVolumeHeight: 1.35,
  },
  {
    key: "bond",
    stories: 6,
    bayPitch: 3.65,
    windowWidth: 1.24,
    windowHeight: 1.72,
    entranceTarget: [-93.5, 687.0],
    entranceWidth: 9.2,
    entranceHeight: 4.75,
    storefrontWidth: 9.2,
    plinthHeight: 1.28,
    roofPoint: [-91.0, 733.0],
    roofVolumeWidth: 7.0,
    roofVolumeDepth: 4.2,
    roofVolumeHeight: 1.55,
  },
  {
    key: "bice",
    stories: 9,
    bayPitch: 3.15,
    windowWidth: 1.08,
    windowHeight: 1.32,
    entranceTarget: [-126.0, 676.0],
    entranceWidth: 4.9,
    entranceHeight: 2.85,
    storefrontWidth: 6.4,
    plinthHeight: 0.62,
    roofPoint: [-140.0, 682.0],
    roofVolumeWidth: 5.8,
    roofVolumeDepth: 3.6,
    roofVolumeHeight: 1.65,
  },
];

function appendSink(target: GeometrySink, source: GeometrySink, yOffset: number): void {
  for (let index = 0; index < source.positions.length; index += 3) {
    target.positions.push(source.positions[index]!, source.positions[index + 1]! + yOffset, source.positions[index + 2]!);
  }
  target.normals.push(...source.normals);
  target.colors.push(...source.colors);
  target.triangleCount += source.triangleCount;
}

function gradeRelativeToPad(edge: FacadeEdge, along: number, pad: TerrainPad, terrain?: TerrainSampler): number {
  if (!terrain) return 0;
  const [x, z] = facadePoint(edge, along, 0.72);
  return terrain.sampleHeight(x, z) - pad.base;
}

function entranceFor(edges: readonly FacadeEdge[], spec: BrandonSpec): { edge: FacadeEdge; along: number } | undefined {
  const edge = nearestEdge(edges, spec.entranceTarget[0], spec.entranceTarget[1]);
  if (!edge) return undefined;
  return { edge, along: projectAlong(edge, spec.entranceTarget[0], spec.entranceTarget[1]) };
}

function pushResidentialWindowRows(
  solid: Sink,
  glazing: Sink,
  edges: readonly FacadeEdge[],
  spec: BrandonSpec,
  wallHeight: number,
  pad: TerrainPad,
  entrance: { edge: FacadeEdge; along: number } | undefined,
  terrain?: TerrainSampler,
): number {
  let count = 0;
  const firstCenter = spec.stories >= 8 ? 1.82 : 2.04;
  const pitch = (wallHeight - 1.24 - firstCenter) / Math.max(1, spec.stories - 1);
  for (const edge of edges) {
    if (edge.length < 5.4) continue;
    const bays = Math.floor((edge.length - 1.7) / spec.bayPitch);
    if (bays < 1) continue;
    const span = (bays - 1) * spec.bayPitch;
    for (let floor = 0; floor < spec.stories; floor += 1) {
      const centerY = firstCenter + pitch * floor;
      const publicGroundFloor = floor === 0 && entrance?.edge.index === edge.index;
      for (let bay = 0; bay < bays; bay += 1) {
        const along = -span / 2 + bay * spec.bayPitch;
        const grade = gradeRelativeToPad(edge, along, pad, terrain);
        if (centerY - spec.windowHeight / 2 < grade + 0.5) continue;
        if (publicGroundFloor && Math.abs(along - entrance.along) < spec.storefrontWidth / 2 + 0.9) continue;
        pushPunchedWindow(solid, glazing, edge, along, centerY, spec.windowWidth, spec.windowHeight, BRICK_DARK, GLASS);
        count += 1;
      }
    }
  }
  return count;
}

function decorateEntrance(
  solid: Sink,
  glazing: Sink,
  edges: readonly FacadeEdge[],
  spec: BrandonSpec,
  pad: TerrainPad,
  entrance: { edge: FacadeEdge; along: number } | undefined,
  terrain?: TerrainSampler,
): boolean {
  if (!entrance) return false;
  const { edge, along } = entrance;
  const grade = gradeRelativeToPad(edge, along, pad, terrain);
  const baseY = grade + 0.08;
  const width = Math.min(spec.storefrontWidth, Math.max(3.8, edge.length * 0.78));
  const columns = Math.max(2, Math.round(width / 1.75));
  const rows = spec.entranceHeight > 4 ? 2 : 1;
  pushGlassGrid(solid, glazing, edge, along, baseY, width, spec.entranceHeight, columns, rows, CONCRETE, GLASS, 0.082);

  const frameWidth = spec.key === "bond" ? 0.46 : 0.3;
  for (const side of [-1, 1]) {
    pushFacadeBox(solid, edge, along + side * (width / 2 + frameWidth * 0.35), 0.03, frameWidth, 0.34, baseY - 0.02, baseY + spec.entranceHeight + 0.22, CONCRETE);
  }
  pushFacadeBox(solid, edge, along, 0.04, width + frameWidth * 1.4, 0.42, baseY + spec.entranceHeight + 0.08, baseY + spec.entranceHeight + 0.42, CONCRETE);
  pushFacadeBox(solid, edge, along, 0.08, spec.entranceWidth + 0.65, 0.92, baseY + spec.entranceHeight + 0.4, baseY + spec.entranceHeight + 0.68, ROOF_DARK);
  pushFacadeBox(solid, edge, along, 0.01, spec.entranceWidth + 0.9, 0.52, baseY - 0.18, baseY + 0.02, STONE);
  return true;
}

function pushRoofscape(
  solid: Sink,
  ring: readonly Vec2[],
  spec: BrandonSpec,
  wallHeight: number,
): boolean {
  const axis = majorAxis(ring);
  const preferred = pointInPolygon(spec.roofPoint[0], spec.roofPoint[1], ring) ? spec.roofPoint : undefined;
  const centroid = polygonCentroid(ring);
  const center = preferred ?? (pointInPolygon(centroid[0], centroid[1], ring) ? centroid : undefined);
  if (!center) return false;
  pushOrientedBox(
    solid,
    center[0],
    center[1],
    axis.dirX,
    axis.dirZ,
    spec.roofVolumeWidth,
    spec.roofVolumeDepth,
    wallHeight + 0.04,
    wallHeight + spec.roofVolumeHeight,
    ROOF_DARK,
  );
  return true;
}

function buildResidence(
  building: WorldBuilding,
  spec: BrandonSpec,
  solid: Sink,
  glazing: Sink,
  terrain?: TerrainSampler,
): { windows: number; entrance: boolean; roofVolume: boolean; height: number; foundationSegments: number } {
  const ring = ensureCCW(building.footprint);
  const pad = terrain ? measureTerrainPad(terrain, ring) : { base: 0, min: 0, max: 0, skirtDepth: 1.6 };
  const localSolid = createSink();
  const localGlazing = createSink();
  const wallHeight = resolveBuildingHeight(building);
  const edges = facadeEdges(ring);
  const entrance = entranceFor(edges, spec);

  pushExtrudedWalls(localSolid, ring, -pad.skirtDepth, wallHeight, BRICK);
  pushPolygonCap(localSolid, ring, undefined, wallHeight, ROOF_DARK);
  pushExtrudedWalls(localSolid, ring, wallHeight - 0.24, wallHeight + 0.42, BRICK_DARK, -0.055);
  pushExtrudedWalls(localSolid, ring, wallHeight + 0.34, wallHeight + 0.52, CONCRETE, -0.075);

  let foundationSegments = 0;
  if (terrain) {
    foundationSegments = pushTerrainConformingFoundation(localSolid, ring, terrain, pad, CONCRETE, {
      plinthHeight: spec.plinthHeight,
      outset: 0.024,
      embedDepth: 0.38,
      minimumSegmentLength: 1.6,
    }).segments;
  }

  const windows = pushResidentialWindowRows(localSolid, localGlazing, edges, spec, wallHeight, pad, entrance, terrain);
  const entranceBuilt = decorateEntrance(localSolid, localGlazing, edges, spec, pad, entrance, terrain);
  const roofVolume = pushRoofscape(localSolid, ring, spec, wallHeight);

  appendSink(solid, localSolid, pad.base);
  appendSink(glazing, localGlazing, pad.base);
  return { windows, entrance: entranceBuilt, roofVolume, height: wallHeight, foundationSegments };
}

export function buildBrandonResidentialLandmark(
  group: THREE.Group,
  world: WorldSnapshot,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): readonly string[] {
  const solid = createSink();
  const glazing = createSink();
  const consumed: string[] = [];
  const heights: Partial<Record<BrandonKey, number>> = {};
  let windows = 0;
  let entrances = 0;
  let roofVolumes = 0;
  let foundationSegments = 0;

  const byId = new Map(world.buildings.map((building) => [building.id, building]));
  for (const spec of BRANDON_SPECS) {
    const id = BRANDON_RESIDENTIAL_BUILDING_IDS[spec.key];
    const building = byId.get(id);
    if (!building) continue;
    const result = buildResidence(building, spec, solid, glazing, terrain);
    consumed.push(id);
    heights[spec.key] = result.height;
    windows += result.windows;
    if (result.entrance) entrances += 1;
    if (result.roofVolume) roofVolumes += 1;
    foundationSegments += result.foundationSegments;
  }

  if (consumed.length === 0 || (solid.triangleCount === 0 && glazing.triangleCount === 0)) return [];
  finishFabricLandmark(
    group,
    "landmark-brandon-residential",
    [0, 0],
    solid,
    glazing,
    materials,
    {
      detailedResidenceHalls: consumed.length,
      consumesBuildingFootprint: true,
      consumedBuildingIds: consumed.join(","),
      repetitivePunchedWindowOpenings: windows,
      gradeRegisteredEntrances: entrances,
      terrainConformingFoundationSegments: foundationSegments,
      contemporaryFlatParapets: consumed.length,
      roofMechanicalVolumes: roofVolumes,
      gastonHeightMeters: heights.gaston ?? 0,
      ramazaniHeightMeters: heights.ramazani ?? 0,
      bondHeightMeters: heights.bond ?? 0,
      biceHeightMeters: heights.bice ?? 0,
      gastonHeightProvenance: BRANDON_RESIDENTIAL_HEIGHT_PROVENANCE.gaston,
      ramazaniHeightProvenance: BRANDON_RESIDENTIAL_HEIGHT_PROVENANCE.ramazani,
      bondHeightProvenance: BRANDON_RESIDENTIAL_HEIGHT_PROVENANCE.bond,
      biceHeightProvenance: BRANDON_RESIDENTIAL_HEIGHT_PROVENANCE.bice,
      entranceProvenance: "inferred from Brandon Avenue Green Street, courtyard, and ADA-connection frontages; no OSM entrance nodes are present",
      roofscapeProvenance: "flat parapets with small restrained mechanical/stair volumes; Gaston, Ramazani, and Bond roofplate dispersion is documented as bounded inference rather than false measured precision",
    },
    BRANDON_EVIDENCE_SOURCES,
    "mixed-usgs-measured-and-bounded-inference",
  );
  return consumed;
}
