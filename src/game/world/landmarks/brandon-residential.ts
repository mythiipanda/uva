import type * as THREE from "three";
import type { Vec2, WorldBuilding, WorldSnapshot } from "@/types/world";
import { BRICK, BRICK_DARK, CONCRETE, GLASS, ROOF_DARK, STONE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { createSink, pushQuadHex, type GeometrySink } from "../../render/merge";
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
  pushPanel,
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

function pushFacadeDepthReturn(
  solid: Sink,
  edge: FacadeEdge,
  along: number,
  y0: number,
  y1: number,
  innerOutward: number,
  outerOutward: number,
  hex: number,
  normalSign: number,
  tint = 0.74,
): void {
  const [ix, iz] = facadePoint(edge, along, innerOutward);
  const [ox, oz] = facadePoint(edge, along, outerOutward);
  pushQuadHex(
    solid,
    [ix, y0, iz],
    [ox, y0, oz],
    [ox, y1, oz],
    [ix, y1, iz],
    [edge.tx * normalSign, 0, edge.tz * normalSign],
    hex,
    tint,
  );
}

function pushFacadeHorizontalPanel(
  solid: Sink,
  edge: FacadeEdge,
  along: number,
  width: number,
  y: number,
  innerOutward: number,
  outerOutward: number,
  hex: number,
  upward: boolean,
  tint = 0.72,
): void {
  const [ilx, ilz] = facadePoint(edge, along - width / 2, innerOutward);
  const [irx, irz] = facadePoint(edge, along + width / 2, innerOutward);
  const [orx, orz] = facadePoint(edge, along + width / 2, outerOutward);
  const [olx, olz] = facadePoint(edge, along - width / 2, outerOutward);
  pushQuadHex(solid, [ilx, y, ilz], [irx, y, irz], [orx, y, orz], [olx, y, olz], [0, upward ? 1 : -1, 0], hex, tint);
}

interface FacadeOpeningCut {
  edgeIndex: number;
  along: number;
  width: number;
  y0: number;
  y1: number;
}

function pushFacadeWallSegment(
  solid: Sink,
  edge: FacadeEdge,
  along0: number,
  along1: number,
  y0: number,
  y1: number,
  hex: number,
): void {
  if (along1 - along0 < 0.025 || y1 - y0 < 0.025) return;
  const [ax, az] = facadePoint(edge, along0, 0);
  const [bx, bz] = facadePoint(edge, along1, 0);
  pushQuadHex(
    solid,
    [ax, y0, az],
    [ax, y1, az],
    [bx, y1, bz],
    [bx, y0, bz],
    [edge.nx, 0, edge.nz],
    hex,
  );
}

function pushExtrudedWallsWithFacadeOpenings(
  solid: Sink,
  edges: readonly FacadeEdge[],
  y0: number,
  y1: number,
  hex: number,
  openings: readonly FacadeOpeningCut[],
): void {
  for (const edge of edges) {
    const edgeOpenings = openings
      .filter((opening) => opening.edgeIndex === edge.index && opening.width > 0.05 && opening.y1 > y0 && opening.y0 < y1)
      .map((opening) => ({
        ...opening,
        a0: Math.max(-edge.length / 2, opening.along - opening.width / 2),
        a1: Math.min(edge.length / 2, opening.along + opening.width / 2),
      }))
      .filter((opening) => opening.a1 - opening.a0 > 0.025)
      .sort((a, b) => a.a0 - b.a0);
    if (edgeOpenings.length === 0) {
      pushFacadeWallSegment(solid, edge, -edge.length / 2, edge.length / 2, y0, y1, hex);
      continue;
    }
    let cursor = -edge.length / 2;
    for (const opening of edgeOpenings) {
      pushFacadeWallSegment(solid, edge, cursor, opening.a0, y0, y1, hex);
      const openBottom = Math.max(y0, opening.y0);
      const openTop = Math.min(y1, opening.y1);
      if (openBottom > y0 + 0.025) pushFacadeWallSegment(solid, edge, opening.a0, opening.a1, y0, openBottom, hex);
      if (openTop < y1 - 0.025) pushFacadeWallSegment(solid, edge, opening.a0, opening.a1, openTop, y1, hex);
      cursor = Math.max(cursor, opening.a1);
    }
    pushFacadeWallSegment(solid, edge, cursor, edge.length / 2, y0, y1, hex);
  }
}

function pushEntranceDepthReveals(
  solid: Sink,
  edge: FacadeEdge,
  along: number,
  width: number,
  baseY: number,
  height: number,
  outerOutward: number,
): void {
  const innerOutward = 0.024;
  const y0 = baseY + 0.08;
  const y1 = baseY + height;
  pushFacadeDepthReturn(solid, edge, along - width / 2, y0, y1, innerOutward, outerOutward, CONCRETE, 1, 0.78);
  pushFacadeDepthReturn(solid, edge, along + width / 2, y0, y1, innerOutward, outerOutward, CONCRETE, -1, 0.78);
  pushFacadeHorizontalPanel(solid, edge, along, width, y1, innerOutward, outerOutward, CONCRETE, false, 0.68);
}

function bondPortalWidth(edge: FacadeEdge): number {
  return Math.min(11.4, Math.max(8.8, edge.length * 0.32));
}

export interface BondPortalModel {
  northEdge: FacadeEdge;
  southEdge: FacadeEdge;
  northAlong: number;
  southAlong: number;
  originX: number;
  originZ: number;
  dirX: number;
  dirZ: number;
  widthDirX: number;
  widthDirZ: number;
  depth: number;
  outerWidth: number;
  clearWidth: number;
  passageClearHeight: number;
  portalHeadHeight: number;
  upperGlazingRecess: number;
}

function cross2(ax: number, az: number, bx: number, bz: number): number {
  return ax * bz - az * bx;
}

/**
 * Evidence-labelled bounded inference for Bond's narrow-bar passage. The OSM
 * footprint, target frontage, and bar thickness are measured from world data;
 * the clear width/height are not surveyed dimensions, so they intentionally
 * remain tied to the already documented large-portal proportion rather than
 * claiming false precision.
 */
export function measureBondPortalModel(footprint: readonly Vec2[]): BondPortalModel | undefined {
  const edges = facadeEdges(footprint);
  const northEdge = nearestEdge(edges, -93.5, 687);
  if (!northEdge) return undefined;
  const northAlong = projectAlong(northEdge, -93.5, 687);
  const [originX, originZ] = facadePoint(northEdge, northAlong, 0);
  const dirX = -northEdge.nx;
  const dirZ = -northEdge.nz;
  let southEdge: FacadeEdge | undefined;
  let depth = Infinity;
  for (const edge of edges) {
    if (edge.index === northEdge.index) continue;
    const ex = edge.bx - edge.ax;
    const ez = edge.bz - edge.az;
    const denominator = cross2(dirX, dirZ, ex, ez);
    if (Math.abs(denominator) < 1e-7) continue;
    const aoX = edge.ax - originX;
    const aoZ = edge.az - originZ;
    const t = cross2(aoX, aoZ, ex, ez) / denominator;
    const u = cross2(originX - edge.ax, originZ - edge.az, dirX, dirZ) / cross2(ex, ez, dirX, dirZ);
    if (t > 0.2 && t < depth && u >= -0.002 && u <= 1.002) {
      depth = t;
      southEdge = edge;
    }
  }
  if (!southEdge || !Number.isFinite(depth) || depth < 4) return undefined;
  const outerWidth = bondPortalWidth(northEdge);
  const clearWidth = outerWidth - 1.18;
  const endX = originX + dirX * depth;
  const endZ = originZ + dirZ * depth;
  return {
    northEdge,
    southEdge,
    northAlong,
    southAlong: projectAlong(southEdge, endX, endZ),
    originX,
    originZ,
    dirX,
    dirZ,
    widthDirX: northEdge.tx,
    widthDirZ: northEdge.tz,
    depth,
    outerWidth,
    clearWidth,
    passageClearHeight: 3.12,
    portalHeadHeight: 7.65,
    upperGlazingRecess: 0.64,
  };
}

export function bondPortalPoint(model: BondPortalModel, depth: number, lateral: number): Vec2 {
  return [
    model.originX + model.dirX * depth + model.widthDirX * lateral,
    model.originZ + model.dirZ * depth + model.widthDirZ * lateral,
  ];
}

function activeFrontageWidth(edge: FacadeEdge, spec: BrandonSpec): number {
  const fraction = edge.length > 20 ? 0.72 : 0.86;
  return Math.max(spec.storefrontWidth, Math.min(edge.length * fraction, spec.storefrontWidth * 2.35));
}

function stripAlongsForEdge(
  edge: FacadeEdge,
  spec: BrandonSpec,
  entrance: { edge: FacadeEdge; along: number } | undefined,
): number[] {
  if (edge.length < 20) return [];
  const count = edge.length > 48 ? 2 : 1;
  const span = edge.length * 0.56;
  const out: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const along = count === 1 ? 0 : -span / 2 + (span * index) / (count - 1);
    if (entrance?.edge.index === edge.index && spec.key === "bond" && Math.abs(along - entrance.along) < 8.2) continue;
    if (Math.abs(along) > edge.length / 2 - 4.2) continue;
    out.push(along);
  }
  return out;
}

function pushResidentialWindowRows(
  solid: Sink,
  glazing: Sink,
  edges: readonly FacadeEdge[],
  spec: BrandonSpec,
  wallHeight: number,
  pad: TerrainPad,
  entrance: { edge: FacadeEdge; along: number } | undefined,
  stripAlongs: ReadonlyMap<number, readonly number[]>,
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
      const frontageWidth = publicGroundFloor ? activeFrontageWidth(edge, spec) : 0;
      const verticalStrips = stripAlongs.get(edge.index) ?? [];
      for (let bay = 0; bay < bays; bay += 1) {
        const along = -span / 2 + bay * spec.bayPitch;
        const grade = gradeRelativeToPad(edge, along, pad, terrain);
        if (centerY - spec.windowHeight / 2 < grade + 0.5) continue;
        if (publicGroundFloor && Math.abs(along - entrance.along) < frontageWidth / 2 + 0.9) continue;
        if (spec.key === "bond" && entrance?.edge.index === edge.index && floor === 1 && Math.abs(along - entrance.along) < 6.3) continue;
        if (floor > 0 && verticalStrips.some((stripAlong) => Math.abs(along - stripAlong) < 1.05)) continue;
        pushPunchedWindow(solid, glazing, edge, along, centerY, spec.windowWidth, spec.windowHeight, BRICK_DARK, GLASS);
        count += 1;
      }
    }
  }
  return count;
}

function pushSegmentedGroundFloorFrontage(
  solid: Sink,
  glazing: Sink,
  edge: FacadeEdge,
  along: number,
  width: number,
  spec: BrandonSpec,
  pad: TerrainPad,
  terrain?: TerrainSampler,
): void {
  const bayCount = Math.max(1, Math.round(width / 3.15));
  const bayWidth = width / bayCount;
  const glassHeight = spec.key === "bond" ? 3.18 : 2.82;
  const start = along - width / 2;
  for (let bay = 0; bay < bayCount; bay += 1) {
    const bayAlong = start + (bay + 0.5) * bayWidth;
    if (Math.abs(bayAlong) > edge.length / 2 - 0.55) continue;
    if (spec.key === "bond" && Math.abs(bayAlong - along) < bondPortalWidth(edge) / 2 + 0.18) continue;
    const grade = gradeRelativeToPad(edge, bayAlong, pad, terrain);
    const baseY = grade + 0.08;
    const topY = baseY + glassHeight;
    pushPanel(solid, edge, bayAlong, baseY + glassHeight / 2, bayWidth, glassHeight + 0.12, 0.042, STONE, 0.9);
    pushPanel(glazing, edge, bayAlong, baseY + glassHeight / 2, Math.max(0.72, bayWidth - 0.24), glassHeight, 0.086, GLASS, 0.9);
    pushPanel(solid, edge, bayAlong, baseY - 0.02, bayWidth, 0.3, 0.052, CONCRETE, 0.96);
    pushPanel(solid, edge, bayAlong, topY + 0.04, bayWidth, 0.2, 0.108, CONCRETE, 0.98);
    if (bay < bayCount - 1) {
      const jointAlong = start + (bay + 1) * bayWidth;
      pushPanel(solid, edge, jointAlong, baseY + glassHeight / 2, 0.13, glassHeight + 0.12, 0.116, CONCRETE, 0.98);
    }
  }
}

function pushBondPassageConstruction(
  solid: Sink,
  edge: FacadeEdge,
  along: number,
  model: BondPortalModel,
  baseY: number,
  pad: TerrainPad,
  terrain?: TerrainSampler,
): void {
  const halfWidth = model.clearWidth / 2;
  const soffitY = baseY + model.passageClearHeight;
  const portalHeadY = baseY + model.portalHeadHeight;
  const segments = 8;
  const localGroundAt = (depth: number, lateral: number): number => {
    if (!terrain) return baseY - 0.06;
    const [x, z] = bondPortalPoint(model, depth, lateral);
    return terrain.sampleHeight(x, z) - pad.base;
  };

  // The passage floor is a thin terrain-registered stone wearing plane rather
  // than a raised interior slab. It is segmented so the surface remains
  // continuous with the public realm at both open ends.
  const floorDepthSegments = 16;
  const floorLateralSegments = 4;
  const floorLift = 0.035;
  for (let depthIndex = 0; depthIndex < floorDepthSegments; depthIndex += 1) {
    const d0 = (model.depth * depthIndex) / floorDepthSegments;
    const d1 = (model.depth * (depthIndex + 1)) / floorDepthSegments;
    for (let lateralIndex = 0; lateralIndex < floorLateralSegments; lateralIndex += 1) {
      const l0 = -halfWidth + (model.clearWidth * lateralIndex) / floorLateralSegments;
      const l1 = -halfWidth + (model.clearWidth * (lateralIndex + 1)) / floorLateralSegments;
      const a = bondPortalPoint(model, d0, l0);
      const b = bondPortalPoint(model, d0, l1);
      const c = bondPortalPoint(model, d1, l1);
      const d = bondPortalPoint(model, d1, l0);
      pushQuadHex(
        solid,
        [a[0], localGroundAt(d0, l0) + floorLift, a[1]],
        [b[0], localGroundAt(d0, l1) + floorLift, b[1]],
        [c[0], localGroundAt(d1, l1) + floorLift, c[1]],
        [d[0], localGroundAt(d1, l0) + floorLift, d[1]],
        [0, 1, 0],
        STONE,
        0.9,
      );
    }
  }

  // Full-thickness masonry cheek walls: these are the passage sides for the
  // whole narrow-bar depth, not short cosmetic returns. Their bases follow the
  // sloping grade in short planar segments while the structurally continuous
  // soffit stays level.
  for (const side of [-1, 1]) {
    const lateral = side * halfWidth;
    const inwardNormal: [number, number, number] = [-side * model.widthDirX, 0, -side * model.widthDirZ];
    for (let index = 0; index < segments; index += 1) {
      const d0 = Math.max(0, (model.depth * index) / segments - (index === 0 ? 0.04 : 0));
      const d1 = Math.min(model.depth, (model.depth * (index + 1)) / segments + (index === segments - 1 ? 0.04 : 0));
      const p0 = bondPortalPoint(model, d0, lateral);
      const p1 = bondPortalPoint(model, d1, lateral);
      const y00 = localGroundAt(d0, lateral) - 0.045;
      const y01 = localGroundAt(d1, lateral) - 0.045;
      pushQuadHex(
        solid,
        [p0[0], y00, p0[1]],
        [p1[0], y01, p1[1]],
        [p1[0], soffitY, p1[1]],
        [p0[0], soffitY, p0[1]],
        inwardNormal,
        BRICK,
        0.72,
      );
    }
  }

  const soffitA = bondPortalPoint(model, 0, -halfWidth);
  const soffitB = bondPortalPoint(model, 0, halfWidth);
  const soffitC = bondPortalPoint(model, model.depth, halfWidth);
  const soffitD = bondPortalPoint(model, model.depth, -halfWidth);
  pushQuadHex(
    solid,
    [soffitA[0], soffitY, soffitA[1]],
    [soffitB[0], soffitY, soffitB[1]],
    [soffitC[0], soffitY, soffitC[1]],
    [soffitD[0], soffitY, soffitD[1]],
    [0, -1, 0],
    CONCRETE,
    0.66,
  );

  // Shallow upper reveals make the recessed upper glazing physically readable
  // behind the masonry frame while leaving the occupied passage below open.
  const recess = model.upperGlazingRecess;
  for (const side of [-1, 1]) {
    pushFacadeDepthReturn(
      solid,
      edge,
      along + side * halfWidth,
      soffitY,
      portalHeadY,
      -recess,
      -0.018,
      BRICK_DARK,
      -side,
      0.7,
    );
  }
  pushFacadeHorizontalPanel(solid, edge, along, model.clearWidth, portalHeadY, -recess, -0.018, CONCRETE, false, 0.64);
}

function decorateEntrance(
  solid: Sink,
  glazing: Sink,
  edges: readonly FacadeEdge[],
  spec: BrandonSpec,
  pad: TerrainPad,
  entrance: { edge: FacadeEdge; along: number } | undefined,
  terrain?: TerrainSampler,
  portalModel?: BondPortalModel,
): boolean {
  if (!entrance) return false;
  const { edge, along } = entrance;
  const grade = gradeRelativeToPad(edge, along, pad, terrain);
  const baseY = grade + 0.08;
  const frontageWidth = activeFrontageWidth(edge, spec);
  pushSegmentedGroundFloorFrontage(solid, glazing, edge, along, frontageWidth, spec, pad, terrain);

  if (spec.key === "bond") {
    if (!portalModel) return false;
    const portalWidth = portalModel.outerWidth;
    const portalHeight = portalModel.portalHeadHeight;
    const glassWidth = portalModel.clearWidth;
    const upperGlassY0 = baseY + portalModel.passageClearHeight;
    const upperGlassY1 = baseY + portalHeight - 0.34;
    const upperGlassHeight = upperGlassY1 - upperGlassY0;
    const recess = portalModel.upperGlazingRecess;

    // The former nearly coplanar dark cavity plane is deliberately absent.
    // The shell wall is omitted through the large portal rectangle, while the
    // ground-level opening is carried through the full narrow-bar thickness as
    // masonry cheek walls, a continuous level soffit, and a terrain-continuous
    // stone walking plane. Only the upper storey is glazed, recessed behind
    // the exterior frame; no wall or glazing filler closes the passage below.
    pushBondPassageConstruction(solid, edge, along, portalModel, baseY, pad, terrain);
    pushPanel(glazing, edge, along, upperGlassY0 + upperGlassHeight / 2, glassWidth, upperGlassHeight, -recess, GLASS, 0.88);
    // Close the shallow masonry head above the recessed upper glazing. Without
    // this backing the facade cut would read as a see-through slit rather than
    // as upper mass bearing over the open ground-level passage.
    pushFacadeBox(solid, edge, along, -recess, glassWidth, recess - 0.018, upperGlassY1 - 0.02, baseY + portalHeight + 0.02, BRICK_DARK);
    for (const fraction of [-0.32, 0, 0.32]) {
      pushPanel(solid, edge, along + glassWidth * fraction, upperGlassY0 + upperGlassHeight / 2, 0.11, upperGlassHeight + 0.08, -recess + 0.024, CONCRETE, 0.98);
    }
    for (const y of [upperGlassY0 + 0.02, upperGlassY0 + upperGlassHeight * 0.52, upperGlassY1 - 0.02]) {
      pushPanel(solid, edge, along, y, glassWidth + 0.12, 0.13, -recess + 0.026, CONCRETE, 0.98);
    }
    for (const side of [-1, 1]) {
      pushFacadeBox(solid, edge, along + side * (portalWidth / 2 - 0.26), 0.08, 0.68, 0.96, baseY - 0.04, baseY + portalHeight + 0.12, CONCRETE);
    }
    pushFacadeBox(solid, edge, along, 0.08, portalWidth + 0.46, 0.96, baseY + portalHeight - 0.18, baseY + portalHeight + 0.42, CONCRETE);
    pushFacadeBox(solid, edge, along, 0.01, portalWidth + 0.8, 0.72, baseY - 0.18, baseY + 0.02, STONE);
    return true;
  }

  const width = Math.min(spec.entranceWidth, Math.max(3.4, frontageWidth * 0.52));
  const height = Math.min(spec.entranceHeight, 3.2);
  pushPanel(glazing, edge, along, baseY + height / 2, width * 0.66, height - 0.18, 0.034, GLASS, 0.9);
  pushPanel(solid, edge, along, baseY + height / 2, 0.075, height, 0.154, CONCRETE, 1);
  pushEntranceDepthReveals(solid, edge, along, width * 0.66, baseY, height, 0.36);
  for (const side of [-1, 1]) {
    pushFacadeBox(solid, edge, along + side * (width / 2 + 0.12), 0.03, 0.3, 0.34, baseY - 0.02, baseY + height + 0.2, CONCRETE);
  }
  pushFacadeBox(solid, edge, along, 0.04, width + 0.42, 0.42, baseY + height + 0.04, baseY + height + 0.34, CONCRETE);
  pushFacadeBox(solid, edge, along, 0.08, width + 0.62, 0.72, baseY + height + 0.3, baseY + height + 0.48, ROOF_DARK);
  pushFacadeBox(solid, edge, along, 0.01, width + 0.8, 0.52, baseY - 0.18, baseY + 0.02, STONE);
  return true;
}

function pushVerticalStripWindows(
  solid: Sink,
  glazing: Sink,
  edges: readonly FacadeEdge[],
  spec: BrandonSpec,
  wallHeight: number,
  stripAlongs: ReadonlyMap<number, readonly number[]>,
): number {
  let count = 0;
  const firstCenter = spec.stories >= 8 ? 1.82 : 2.04;
  const pitch = (wallHeight - 1.24 - firstCenter) / Math.max(1, spec.stories - 1);
  const bottom = firstCenter + pitch - spec.windowHeight / 2 - 0.16;
  const top = wallHeight - 0.92;
  const height = top - bottom;
  if (height < 4.5) return 0;
  for (const edge of edges) {
    for (const along of stripAlongs.get(edge.index) ?? []) {
      pushPanel(solid, edge, along, bottom + height / 2, 1.38, height, 0.052, BRICK_DARK, 0.74);
      pushPanel(glazing, edge, along, bottom + height / 2, 0.74, height - 0.24, 0.098, GLASS, 0.9);
      for (let floor = 2; floor < spec.stories; floor += 1) {
        const y = firstCenter + pitch * floor - spec.windowHeight / 2 - 0.08;
        if (y > bottom + 0.3 && y < top - 0.2) pushPanel(solid, edge, along, y, 0.9, 0.12, 0.112, CONCRETE, 0.9);
      }
      count += 1;
    }
  }
  return count;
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
): { windows: number; entrance: boolean; roofVolume: boolean; height: number; foundationSegments: number; verticalStrips: number } {
  const ring = ensureCCW(building.footprint);
  const pad = terrain ? measureTerrainPad(terrain, ring) : { base: 0, min: 0, max: 0, skirtDepth: 1.6 };
  const localSolid = createSink();
  const localGlazing = createSink();
  const wallHeight = resolveBuildingHeight(building);
  const edges = facadeEdges(ring);
  const entrance = entranceFor(edges, spec);
  const portalModel = spec.key === "bond" ? measureBondPortalModel(ring) : undefined;
  const portalCuts: FacadeOpeningCut[] = [];
  let portalBaseY = 0;
  if (portalModel && entrance) {
    portalBaseY = gradeRelativeToPad(portalModel.northEdge, portalModel.northAlong, pad, terrain) + 0.08;
    portalCuts.push(
      {
        edgeIndex: portalModel.northEdge.index,
        along: portalModel.northAlong,
        width: portalModel.clearWidth,
        y0: -pad.skirtDepth,
        y1: portalBaseY + portalModel.portalHeadHeight,
      },
      {
        edgeIndex: portalModel.southEdge.index,
        along: portalModel.southAlong,
        width: portalModel.clearWidth,
        y0: -pad.skirtDepth,
        y1: portalBaseY + portalModel.passageClearHeight,
      },
    );
  }

  if (portalCuts.length > 0) {
    pushExtrudedWallsWithFacadeOpenings(localSolid, edges, -pad.skirtDepth, wallHeight, BRICK, portalCuts);
  } else {
    pushExtrudedWalls(localSolid, ring, -pad.skirtDepth, wallHeight, BRICK);
  }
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
      openingOwnership: portalModel ? [
        {
          edgeIndex: portalModel.northEdge.index,
          alongMeters: portalModel.northAlong,
          widthMeters: portalModel.clearWidth + 0.08,
          y0Meters: -0.38,
          y1Meters: portalBaseY + portalModel.portalHeadHeight,
        },
        {
          edgeIndex: portalModel.southEdge.index,
          alongMeters: portalModel.southAlong,
          widthMeters: portalModel.clearWidth + 0.08,
          y0Meters: -0.38,
          y1Meters: portalBaseY + portalModel.passageClearHeight,
        },
      ] : [],
    }).segments;
  }

  const stripAlongs = new Map<number, readonly number[]>();
  for (const edge of edges) {
    const alongs = stripAlongsForEdge(edge, spec, entrance);
    if (alongs.length > 0) stripAlongs.set(edge.index, alongs);
  }
  const windows = pushResidentialWindowRows(localSolid, localGlazing, edges, spec, wallHeight, pad, entrance, stripAlongs, terrain);
  const verticalStrips = pushVerticalStripWindows(localSolid, localGlazing, edges, spec, wallHeight, stripAlongs);
  const entranceBuilt = decorateEntrance(localSolid, localGlazing, edges, spec, pad, entrance, terrain, portalModel);
  const roofVolume = pushRoofscape(localSolid, ring, spec, wallHeight);

  appendSink(solid, localSolid, pad.base);
  appendSink(glazing, localGlazing, pad.base);
  return { windows, entrance: entranceBuilt, roofVolume, height: wallHeight, foundationSegments, verticalStrips };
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
  let verticalStrips = 0;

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
    verticalStrips += result.verticalStrips;
  }

  if (consumed.length === 0 || (solid.triangleCount === 0 && glazing.triangleCount === 0)) return [];
  const bondBuilding = byId.get(BRANDON_RESIDENTIAL_BUILDING_IDS.bond);
  const bondPortal = bondBuilding ? measureBondPortalModel(bondBuilding.footprint) : undefined;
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
      segmentedGroundFloorGlassFrontages: entrances,
      verticalRecessedStripWindows: verticalStrips,
      bondLargeEntryPortal: true,
      bondPortalRecessedUpperGlazing: true,
      bondPortalPassageDepthReturns: true,
      bondPortalOpenAirGroundPassage: true,
      bondPortalClearWidthMeters: bondPortal ? Number(bondPortal.clearWidth.toFixed(2)) : 0,
      bondPortalCollisionClearWidthMeters: bondPortal ? Number(bondPortal.clearWidth.toFixed(2)) : 0,
      bondPortalPassageDepthMeters: bondPortal ? Number(bondPortal.depth.toFixed(2)) : 0,
      bondPortalPassageClearHeightMeters: bondPortal?.passageClearHeight ?? 0,
      bondPortalUpperGlazingRecessMeters: bondPortal?.upperGlazingRecess ?? 0,
      bondPortalDimensionProvenance: "bounded inference: passage centerline and thickness derive from the measured OSM narrow-bar footprint; clear width, 3.12m passage headroom, 7.65m masonry head, and 0.64m upper-glazing recess are proportional construction inference because no surveyed portal dimension sheet is published",
      recessedEntryDepthReveals: entrances,
      castStoneGroundFloorBasePanels: true,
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
