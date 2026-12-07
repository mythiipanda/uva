import type * as THREE from "three";
import type { Vec2, WorldBuilding, WorldSnapshot } from "@/types/world";
import { BRICK, BRICK_DARK, CONCRETE, GLASS, ROOF_DARK, STONE, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { createSink, type GeometrySink } from "../../render/merge";
import { ensureCCW, polygonCentroid } from "../geo";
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
  pushOrientedSteps,
  pushPanel,
  type FacadeEdge,
} from "./fabric";

export const GOOCH_DILLARD_MEASURED_BUILDING_IDS = ["w44528238", "w44528276"] as const;

const GOOCH_DILLARD_EVIDENCE = [
  "https://housing.virginia.edu/gooch-dillard — published UVA Housing evidence: nine four-floor renovated two-story-suite buildings for about 610 first-year students",
  "University of Virginia 2008 Grounds Plan — published planning evidence cited for southwest residential precincts as topographically graded building groups framing interior courtyards, pedestrian paths, and terracing",
  "https://www.openstreetmap.org/way/44528238 — measured OSM Dillard Houses footprint",
  "https://www.openstreetmap.org/way/44528276 — measured OSM Gooch Houses footprint",
  "USGS 3DEP terrain lattice already committed in world.json — measured terrain contact used for foundation and pad registration",
  "public aerial and UVA exterior imagery — derived/inferred exterior language: red brick, repetitive punched suite windows, light trim/coping, articulated entries, flat roofs behind parapets",
] as const;

type Sink = ReturnType<typeof createSink>;
type DistrictName = "gooch" | "dillard";

interface HouseSpec {
  key: string;
  district: DistrictName;
  a: Vec2;
  b: Vec2;
  width: number;
  entranceTarget: Vec2;
  coping: "light" | "brick";
  roofVolume: boolean;
  planeOffset?: number;
  connectorKeys?: readonly string[];
}

interface ConnectorSpec {
  key: string;
  a: Vec2;
  b: Vec2;
  width: number;
}

const GOOCH_CHAIN_START: Vec2 = [-1260.75, 609.25];
const GOOCH_CHAIN_END: Vec2 = [-1153.0, 652.8];

function chainPoint(t: number): Vec2 {
  return [
    GOOCH_CHAIN_START[0] + (GOOCH_CHAIN_END[0] - GOOCH_CHAIN_START[0]) * t,
    GOOCH_CHAIN_START[1] + (GOOCH_CHAIN_END[1] - GOOCH_CHAIN_START[1]) * t,
  ];
}

function goochHouse(index: number, startAt: number, endAt: number, entranceTarget: Vec2, coping: "light" | "brick", roofVolume: boolean, planeOffset: number): HouseSpec {
  return {
    key: `gooch-${index}`,
    district: "gooch",
    a: chainPoint(startAt),
    b: chainPoint(endAt),
    width: 12.4,
    entranceTarget,
    coping,
    roofVolume,
    planeOffset,
  };
}

const DILLARD_SPINE_START: Vec2 = [-1289.8, 626.0];
const DILLARD_SPINE_END: Vec2 = [-1302.5, 742.5];

function dillardSpinePoint(t: number): Vec2 {
  return [
    DILLARD_SPINE_START[0] + (DILLARD_SPINE_END[0] - DILLARD_SPINE_START[0]) * t,
    DILLARD_SPINE_START[1] + (DILLARD_SPINE_END[1] - DILLARD_SPINE_START[1]) * t,
  ];
}

function dillardSpineHouse(index: number, entranceTarget: Vec2, coping: "light" | "brick", roofVolume: boolean, planeOffset: number, connectorKeys?: readonly string[]): HouseSpec {
  return {
    key: `dillard-${index}`,
    district: "dillard",
    a: dillardSpinePoint((index - 1) / 3),
    b: dillardSpinePoint(index / 3),
    width: index === 1 ? 12.8 : 12.5,
    entranceTarget,
    coping,
    roofVolume,
    planeOffset,
    ...(connectorKeys ? { connectorKeys } : {}),
  };
}

/**
 * House centerlines are derived from the two measured OSM footprints. OSM
 * aggregates attached houses into one way per group, so the nine-house split is
 * bounded inference from the published nine-building count, footprint joints,
 * and the official UVA Housing map. That map reads as four Gooch volumes (three
 * along the north chain plus the south-east wing) and five Dillard volumes
 * (three along the west spine plus two in the south wing); it is not surveyed
 * unit subdivision data.
 */
export const GOOCH_DILLARD_HOUSE_SPECS: readonly HouseSpec[] = [
  goochHouse(1, 0, 0.36, [-1242, 625], "light", true, 0),
  goochHouse(2, 0.36, 0.69, [-1206, 641], "brick", false, 0.46),
  goochHouse(3, 0.69, 1, [-1164, 659], "light", true, -0.28),
  {
    key: "gooch-4",
    district: "gooch",
    a: [-1153.0, 652.8],
    b: [-1170.3, 692.7],
    width: 11.5,
    planeOffset: 0.22,
    entranceTarget: [-1184, 675],
    coping: "brick",
    roofVolume: true,
  },
  dillardSpineHouse(1, [-1284, 650], "light", true, 0.38, ["dillard-north-entry-link"]),
  dillardSpineHouse(2, [-1289, 688], "brick", false, -0.32),
  dillardSpineHouse(3, [-1294, 724], "light", true, 0.18),
  {
    key: "dillard-4",
    district: "dillard",
    a: [-1302.5, 742.5],
    b: [-1273.0, 745.0],
    width: 13.0,
    planeOffset: 0.14,
    entranceTarget: [-1288, 734],
    coping: "light",
    roofVolume: false,
  },
  {
    key: "dillard-5",
    district: "dillard",
    a: [-1273.0, 745.0],
    b: [-1256.5, 747.2],
    width: 12.8,
    planeOffset: -0.2,
    entranceTarget: [-1267, 736],
    coping: "brick",
    roofVolume: true,
  },
];

const CONNECTOR_SPECS = new Map<string, ConnectorSpec>([
  ["dillard-north-entry-link", { key: "dillard-north-entry-link", a: [-1292.2, 624.4], b: [-1278.0, 633.0], width: 8.0 }],
]);

const MEASURED_HEIGHT_FALLBACK = 13.5;
const HOUSE_LEVELS = 4;
const HOUSE_COUNT = 9;
// The measured OSM ways aggregate attached houses. A narrow recessed joint is
// still part of that aggregate footprint; it is not a circulation gap or an
// invented detached-building setback. The wider physical reveal makes the
// published nine-house subdivision legible at walking scale.
const JOINT_GAP_METERS = 0.82;
const WINDOW_GLASS = 0x5a7a85;
const ENTRY_SHADOW = 0x3a2d2a;

function appendSink(target: GeometrySink, source: GeometrySink, yOffset: number): void {
  for (let index = 0; index < source.positions.length; index += 3) {
    target.positions.push(source.positions[index]!, source.positions[index + 1]! + yOffset, source.positions[index + 2]!);
  }
  target.normals.push(...source.normals);
  target.colors.push(...source.colors);
  target.triangleCount += source.triangleCount;
}

function axisFor(spec: Pick<HouseSpec, "a" | "b">): { ux: number; uz: number; length: number } {
  const dx = spec.b[0] - spec.a[0];
  const dz = spec.b[1] - spec.a[1];
  const length = Math.hypot(dx, dz) || 1;
  return { ux: dx / length, uz: dz / length, length };
}

function orientedRing(a: Vec2, b: Vec2, width: number, endInset = 0, planeOffset = 0): Vec2[] {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const length = Math.hypot(dx, dz) || 1;
  const ux = dx / length;
  const uz = dz / length;
  const vx = -uz;
  const vz = ux;
  const ax = a[0] + ux * endInset + vx * planeOffset;
  const az = a[1] + uz * endInset + vz * planeOffset;
  const bx = b[0] - ux * endInset + vx * planeOffset;
  const bz = b[1] - uz * endInset + vz * planeOffset;
  const half = width / 2;
  return ensureCCW([
    [ax + vx * half, az + vz * half],
    [bx + vx * half, bz + vz * half],
    [bx - vx * half, bz - vz * half],
    [ax - vx * half, az - vz * half],
  ]);
}

function centerlinePoint(spec: HouseSpec, t: number, outward = 0): Vec2 {
  const axis = axisFor(spec);
  const x = spec.a[0] + (spec.b[0] - spec.a[0]) * t;
  const z = spec.a[1] + (spec.b[1] - spec.a[1]) * t;
  return [x - axis.uz * outward, z + axis.ux * outward];
}

function gradeRelativeToPad(edge: FacadeEdge, along: number, pad: TerrainPad, terrain?: TerrainSampler): number {
  if (!terrain) return 0;
  const [x, z] = facadePoint(edge, along, 0.72);
  return terrain.sampleHeight(x, z) - pad.base;
}

/**
 * Suite-window assembly derived from the official exterior photograph: paired
 * dark rectangular lights in a repetitive brick field, with restrained pale
 * concrete edging and a projecting sill. The backing panel is intentionally
 * narrow; it reads as a simple masonry surround rather than classical ornament.
 */
function pushSuiteWindow(
  solid: Sink,
  glazing: Sink,
  edge: FacadeEdge,
  along: number,
  centerY: number,
  width: number,
  height: number,
): void {
  pushPanel(solid, edge, along, centerY, width + 0.28, height + 0.24, 0.032, CONCRETE, 0.94);
  pushPanel(glazing, edge, along, centerY, width, height, 0.074, WINDOW_GLASS, 1.08);
  pushPanel(solid, edge, along, centerY, 0.082, height + 0.02, 0.094, BRICK_DARK, 0.66);
  pushPanel(solid, edge, along, centerY - height / 2 - 0.105, width + 0.42, 0.13, 0.112, TRIM_WHITE, 0.94);
}

function addWindowRhythm(
  solid: Sink,
  glazing: Sink,
  edges: readonly FacadeEdge[],
  height: number,
  entrance: { edge: FacadeEdge; along: number } | undefined,
  pad: TerrainPad,
  terrain?: TerrainSampler,
): { windows: number; lightSills: number; basementWindows: number } {
  let windows = 0;
  let lightSills = 0;
  let basementWindows = 0;
  const floorPitch = 3.1;
  for (const edge of edges) {
    const longFacade = edge.length > 15;
    const bayPitch = longFacade ? 4.25 : 3.55;
    const margin = longFacade ? 1.65 : 0.82;
    const bays = Math.floor((edge.length - margin * 2) / bayPitch);
    if (bays < 1) continue;
    const span = (bays - 1) * bayPitch;
    if (longFacade && terrain) {
      for (let bay = 0; bay < bays; bay += 1) {
        const along = -span / 2 + bay * bayPitch;
        const grade = gradeRelativeToPad(edge, along, pad, terrain);
        const centerY = grade + 0.98;
        if (grade < -0.7 && centerY - 0.5 > -pad.skirtDepth + 0.25 && centerY + 0.5 < 1.38) {
          pushSuiteWindow(solid, glazing, edge, along, centerY, 0.98, 0.9);
          basementWindows += 1;
        }
      }
    }
    for (let floor = 0; floor < HOUSE_LEVELS; floor += 1) {
      const centerY = 1.86 + floor * floorPitch;
      if (centerY + 0.76 > height - 0.82) continue;
      for (let bay = 0; bay < bays; bay += 1) {
        const along = -span / 2 + bay * bayPitch;
        if (floor === 0 && entrance?.edge.index === edge.index && Math.abs(along - entrance.along) < 2.55) continue;
        const width = longFacade ? 1.48 : 1.16;
        const windowHeight = floor === 0 ? 1.3 : 1.46;
        pushSuiteWindow(solid, glazing, edge, along, centerY, width, windowHeight);
        lightSills += 1;
        windows += 1;
      }
    }
  }
  return { windows, lightSills, basementWindows };
}

function entranceFor(edges: readonly FacadeEdge[], spec: HouseSpec): { edge: FacadeEdge; along: number } | undefined {
  const edge = nearestEdge(edges, spec.entranceTarget[0], spec.entranceTarget[1]);
  if (!edge || edge.length < 5) return undefined;
  return { edge, along: projectAlong(edge, spec.entranceTarget[0], spec.entranceTarget[1]) };
}

function decorateEntrance(
  solid: Sink,
  glazing: Sink,
  pad: TerrainPad,
  entrance: { edge: FacadeEdge; along: number } | undefined,
  terrain?: TerrainSampler,
): boolean {
  if (!entrance) return false;
  const { edge, along } = entrance;
  const grade = gradeRelativeToPad(edge, along, pad, terrain);
  const baseY = Math.max(-pad.skirtDepth + 0.35, grade + 0.08);
  const width = Math.min(4.25, Math.max(3.35, edge.length * 0.2));
  const height = 2.68;

  // Recessed shadowed opening, paired glazed doors, pale flat surround and a
  // projecting horizontal canopy. This follows the visible modernist entry
  // language in the official exterior photograph without adding classical trim.
  pushPanel(solid, edge, along, baseY + height / 2, width, height, 0.034, ENTRY_SHADOW, 0.82);
  pushGlassGrid(solid, glazing, edge, along, baseY + 0.08, width * 0.62, height - 0.24, 2, 1, BRICK_DARK, WINDOW_GLASS, 0.072);
  for (const side of [-1, 1]) {
    pushPanel(solid, edge, along + side * (width / 2 + 0.12), baseY + height / 2, 0.28, height + 0.18, 0.105, CONCRETE, 0.98);
  }
  pushPanel(solid, edge, along, baseY + height + 0.12, width + 0.54, 0.28, 0.108, CONCRETE, 0.98);
  pushFacadeBox(solid, edge, along, 0.08, width + 0.92, 1.22, baseY + height + 0.24, baseY + height + 0.52, TRIM_WHITE);
  pushFacadeBox(solid, edge, along, 0.02, width + 0.62, 0.34, baseY - 0.2, baseY + 0.04, STONE);
  pushOrientedSteps(solid, edge, along, width + 0.72, 1.42, 3, baseY - 0.03, 0.18, CONCRETE);
  return true;
}

function clampAlong(edge: FacadeEdge, along: number, width: number, margin: number): number {
  const limit = Math.max(0, edge.length / 2 - width / 2 - margin);
  return Math.max(-limit, Math.min(limit, along));
}

/**
 * Courtyard access balcony/terrace piece visible in the official Gooch/Dillard
 * exterior photograph: a pale horizontal slab and open rail spanning a limited
 * entry bay, held between plain brick fins. Only one restrained bay is added
 * per house; it is architectural access structure, not decorative ornament.
 */
function addCourtyardAccessTerrace(
  solid: Sink,
  pad: TerrainPad,
  entrance: { edge: FacadeEdge; along: number } | undefined,
  height: number,
): { terraces: number; brickFins: number; railingPosts: number } {
  if (!entrance) return { terraces: 0, brickFins: 0, railingPosts: 0 };
  const { edge } = entrance;
  const width = Math.min(9.2, Math.max(6.4, edge.length * 0.3));
  const along = clampAlong(edge, entrance.along, width, 0.75);
  const deckY0 = Math.max(3.18, -pad.skirtDepth + 3.0);
  const deckY1 = deckY0 + 0.28;
  const railBase = deckY1 + 0.18;
  const railTop = railBase + 0.88;
  const outward = 1.02;

  pushFacadeBox(solid, edge, along, 0.02, width, 1.08, deckY0, deckY1, TRIM_WHITE);
  pushFacadeBox(solid, edge, along, 0.04, width + 0.56, 1.18, deckY0 + 3.02, deckY0 + 3.31, TRIM_WHITE);
  pushPanel(solid, edge, along, railBase + 0.08, width, 0.09, outward + 0.09, TRIM_WHITE, 0.96);
  pushPanel(solid, edge, along, railTop, width + 0.08, 0.11, outward + 0.1, TRIM_WHITE, 0.98);
  const posts = Math.max(4, Math.floor(width / 1.15));
  for (let post = 0; post <= posts; post += 1) {
    const postAlong = along - width / 2 + (width / posts) * post;
    pushPanel(solid, edge, postAlong, (railBase + railTop) / 2, 0.052, railTop - railBase, outward + 0.11, TRIM_WHITE, 0.94);
  }

  let brickFins = 0;
  for (const side of [-1, 1]) {
    // The official exterior shows full-height brick cheeks at the edges of the
    // access balconies. Keep those cheeks aligned with the slab edges and deep
    // enough to reach the rail line; shallow decorative strips read as floating
    // fragments at oblique walking-scale views.
    const finAlong = clampAlong(edge, along + side * (width / 2 - 0.21), 0.42, 0.18);
    pushFacadeBox(solid, edge, finAlong, 0.01, 0.42, 1.26, 0.28, height - 0.48, BRICK_DARK);
    brickFins += 1;
  }
  return { terraces: 1, brickFins, railingPosts: posts + 1 };
}

function addParapetAndRoof(
  solid: Sink,
  ring: readonly Vec2[],
  edges: readonly FacadeEdge[],
  spec: HouseSpec,
  height: number,
): { copingEdges: number; roofVolume: boolean } {
  // Walls already stop at the measured 13.5m top. The flat roof plane is set
  // back/down inside that height so the parapet reads as a real enclosing edge
  // rather than a surface decal or an unauthorized height increase.
  pushPolygonCap(solid, ring, undefined, height - 0.34, ROOF_DARK);
  pushExtrudedWalls(solid, ring, height - 0.66, height, BRICK_DARK, -0.035);
  let copingEdges = 0;
  for (const edge of edges) {
    const copingHex = spec.coping === "light" ? TRIM_WHITE : CONCRETE;
    pushFacadeBox(solid, edge, 0, 0.018, Math.max(1, edge.length - 0.1), 0.28, height - 0.31, height - 0.015, copingHex);
    copingEdges += 1;
  }

  if (!spec.roofVolume) return { copingEdges, roofVolume: false };
  const axis = axisFor(spec);
  const [cx, cz] = centerlinePoint(spec, spec.district === "gooch" ? 0.68 : 0.42);
  const length = Math.min(5.2, Math.max(3.2, axis.length * 0.18));
  const depth = Math.max(2.8, spec.width * 0.34);
  pushOrientedBox(solid, cx, cz, axis.ux, axis.uz, length, depth, height - 1.38, height - 0.12, BRICK_DARK);
  pushOrientedBox(solid, cx, cz, axis.ux, axis.uz, length + 0.16, depth + 0.16, height - 0.14, height - 0.045, ROOF_DARK);
  return { copingEdges, roofVolume: true };
}

function addHouseEndPilasters(solid: Sink, edges: readonly FacadeEdge[], height: number): number {
  let count = 0;
  for (const edge of edges) {
    if (edge.length < 15) continue;
    for (const side of [-1, 1]) {
      pushPanel(solid, edge, side * (edge.length / 2 - 0.08), height / 2, 0.18, height - 0.9, 0.034, BRICK_DARK, 0.58);
      pushFacadeBox(solid, edge, side * (edge.length / 2 - 0.42), 0.012, 0.52, 0.42, 0.3, height - 0.34, BRICK);
      count += 1;
    }
  }
  return count;
}

function addFoundationLedge(solid: Sink, edges: readonly FacadeEdge[]): void {
  for (const edge of edges) {
    if (edge.length < 5) continue;
    pushFacadeBox(solid, edge, 0, -0.002, Math.max(1, edge.length - 0.18), 0.22, 0.34, 0.56, CONCRETE);
  }
}

interface HouseBuildStats {
  windows: number;
  lightSills: number;
  entrances: number;
  foundationSegments: number;
  copingEdges: number;
  roofVolumes: number;
  connectorVolumes: number;
  basementWindows: number;
  houseEndPilasters: number;
  courtyardAccessTerraces: number;
  terraceBrickFins: number;
  terraceRailingPosts: number;
  maxLocalY: number;
  minLocalY: number;
}

function buildMass(
  localSolid: Sink,
  ring: readonly Vec2[],
  pad: TerrainPad,
  height: number,
  hex: number,
): void {
  pushExtrudedWalls(localSolid, ring, -pad.skirtDepth, height, hex);
}

function buildConnector(
  connector: ConnectorSpec,
  height: number,
  solid: Sink,
  glazing: Sink,
  terrain?: TerrainSampler,
): void {
  const ring = orientedRing(connector.a, connector.b, connector.width, 0.04);
  const pad = terrain ? measureTerrainPad(terrain, ring) : { base: 0, min: 0, max: 0, skirtDepth: 1.4 };
  const local = createSink();
  const localGlazing = createSink();
  // The small north link is circulation/fabric rather than a tenth house. It is
  // deliberately lower than the four-floor residences, matching the published
  // map's secondary gray links while remaining well below the measured cap.
  const linkHeight = Math.min(6.35, height * 0.48);
  pushExtrudedWalls(local, ring, -pad.skirtDepth, linkHeight, BRICK);
  pushPolygonCap(local, ring, undefined, linkHeight - 0.3, ROOF_DARK);
  pushExtrudedWalls(local, ring, linkHeight - 0.56, linkHeight, BRICK_DARK, -0.032);
  const edges = facadeEdges(ring);
  for (const edge of edges) {
    pushFacadeBox(local, edge, 0, 0.015, Math.max(1, edge.length - 0.1), 0.24, linkHeight - 0.28, linkHeight - 0.02, CONCRETE);
    if (edge.length < 7) continue;
    for (let floor = 0; floor < 2; floor += 1) {
      const centerY = 1.75 + floor * 2.85;
      if (centerY + 0.7 > linkHeight - 0.55) continue;
      for (const side of [-0.5, 0.5]) pushSuiteWindow(local, localGlazing, edge, side * Math.min(2.1, edge.length * 0.22), centerY, 1.22, 1.22);
    }
  }
  appendSink(solid, local, pad.base);
  appendSink(glazing, localGlazing, pad.base);
}

export function goochDillardHouseRing(spec: HouseSpec): Vec2[] {
  return orientedRing(spec.a, spec.b, spec.width, JOINT_GAP_METERS / 2, spec.planeOffset ?? 0);
}

function buildHouse(
  buildingHeight: number,
  spec: HouseSpec,
  solid: Sink,
  glazing: Sink,
  terrain?: TerrainSampler,
): HouseBuildStats {
  const ring = goochDillardHouseRing(spec);
  const pad = terrain ? measureTerrainPad(terrain, ring) : { base: 0, min: 0, max: 0, skirtDepth: 1.6 };
  const localSolid = createSink();
  const localGlazing = createSink();
  const height = buildingHeight;
  const edges = facadeEdges(ring);
  const entrance = entranceFor(edges, spec);

  buildMass(localSolid, ring, pad, height, BRICK);
  const roof = addParapetAndRoof(localSolid, ring, edges, spec, height);
  let foundationSegments = 0;
  if (terrain) {
    foundationSegments = pushTerrainConformingFoundation(localSolid, ring, terrain, pad, CONCRETE, {
      plinthHeight: 0.52,
      outset: 0.026,
      embedDepth: 0.42,
      minimumSegmentLength: 1.35,
    }).segments;
  }
  addFoundationLedge(localSolid, edges);
  const rhythm = addWindowRhythm(localSolid, localGlazing, edges, height, entrance, pad, terrain);
  const houseEndPilasters = addHouseEndPilasters(localSolid, edges, height);
  const entranceBuilt = decorateEntrance(localSolid, localGlazing, pad, entrance, terrain);
  const terrace = addCourtyardAccessTerrace(localSolid, pad, entrance, height);

  appendSink(solid, localSolid, pad.base);
  appendSink(glazing, localGlazing, pad.base);

  let connectorVolumes = 0;
  for (const key of spec.connectorKeys ?? []) {
    const connector = CONNECTOR_SPECS.get(key);
    if (!connector) continue;
    buildConnector(connector, height, solid, glazing, terrain);
    connectorVolumes += 1;
  }

  return {
    windows: rhythm.windows,
    lightSills: rhythm.lightSills,
    entrances: entranceBuilt ? 1 : 0,
    foundationSegments,
    copingEdges: roof.copingEdges,
    roofVolumes: roof.roofVolume ? 1 : 0,
    connectorVolumes,
    basementWindows: rhythm.basementWindows,
    houseEndPilasters,
    courtyardAccessTerraces: terrace.terraces,
    terraceBrickFins: terrace.brickFins,
    terraceRailingPosts: terrace.railingPosts,
    maxLocalY: pad.base + height,
    minLocalY: pad.base - pad.skirtDepth,
  };
}

export interface GoochDillardDistrictBuildInfo {
  consumedBuildingIds: readonly string[];
  houseCount: number;
}

export function buildGoochDillardDistrictLandmark(
  group: THREE.Group,
  world: WorldSnapshot,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): readonly string[] {
  const measuredBuildings = GOOCH_DILLARD_MEASURED_BUILDING_IDS
    .map((id) => world.buildings.find((building) => building.id === id))
    .filter((building): building is WorldBuilding => building !== undefined);
  if (measuredBuildings.length === 0) return [];

  const solid = createSink();
  const glazing = createSink();
  const height = Math.max(...measuredBuildings.map((building) => resolveBuildingHeight(building)), MEASURED_HEIGHT_FALLBACK);
  const stats: HouseBuildStats[] = [];
  for (const spec of GOOCH_DILLARD_HOUSE_SPECS) {
    stats.push(buildHouse(height, spec, solid, glazing, terrain));
  }

  const consumed = measuredBuildings.map((building) => building.id);
  const goochCount = GOOCH_DILLARD_HOUSE_SPECS.filter((spec) => spec.district === "gooch").length;
  const dillardCount = GOOCH_DILLARD_HOUSE_SPECS.filter((spec) => spec.district === "dillard").length;
  const measuredCentroids = measuredBuildings.map((building) => polygonCentroid(building.footprint));
  finishFabricLandmark(
    group,
    "landmark-gooch-dillard-district",
    [0, 0],
    solid,
    glazing,
    materials,
    {
      detailedResidenceHalls: GOOCH_DILLARD_HOUSE_SPECS.length,
      publishedNineBuildingCount: HOUSE_COUNT,
      goochHouseVolumes: goochCount,
      dillardHouseVolumes: dillardCount,
      courtyardStructure: "four-gooch-volumes-in-chain-and-south-east-wing-plus-five-dillard-volumes-in-west-spine-and-south-wing",
      consumesBuildingFootprint: true,
      consumedBuildingIds: consumed.join(","),
      measuredFootprintCentroids: measuredCentroids.map((point) => point.map((value) => Number(value.toFixed(2))).join("/")).join(","),
      measuredHeightMeters: height,
      measuredHeightPolicy: "wall and parapet tops remain at the committed 13.5m height; roof planes and roof volumes sit below that cap",
      repetitivePunchedWindowOpenings: stats.reduce((sum, item) => sum + item.windows, 0),
      lightWindowSills: stats.reduce((sum, item) => sum + item.lightSills, 0),
      exposedBasementWindows: stats.reduce((sum, item) => sum + item.basementWindows, 0),
      houseEndPilasters: stats.reduce((sum, item) => sum + item.houseEndPilasters, 0),
      courtyardAccessTerraces: stats.reduce((sum, item) => sum + item.courtyardAccessTerraces, 0),
      terraceBrickFins: stats.reduce((sum, item) => sum + item.terraceBrickFins, 0),
      terraceRailingPosts: stats.reduce((sum, item) => sum + item.terraceRailingPosts, 0),
      articulatedEntries: stats.reduce((sum, item) => sum + item.entrances, 0),
      recessedEntryDepthAndCanopies: true,
      lightTrimCopingEdges: stats.reduce((sum, item) => sum + item.copingEdges, 0),
      roofscapeVolumesBelowMeasuredCap: stats.reduce((sum, item) => sum + item.roofVolumes, 0),
      connectorVolumesNotCountedAsHouses: stats.reduce((sum, item) => sum + item.connectorVolumes, 0),
      loweredConnectorLinksBelowMeasuredCap: stats.reduce((sum, item) => sum + item.connectorVolumes, 0),
      terrainConformingFoundationSegments: stats.reduce((sum, item) => sum + item.foundationSegments, 0),
      highestRenderedLocalY: Math.max(...stats.map((item) => item.maxLocalY)),
      lowestRenderedLocalY: Math.min(...stats.map((item) => item.minLocalY)),
      houseSubdivisionEvidence: "derived/bounded inference: the two measured OSM ways aggregate attached houses; the nine-house split uses the published nine-building count, visible footprint joints, the official UVA Housing map read as four Gooch plus five Dillard volumes, and public aerial/exterior imagery",
      facadeEvidence: "derived/inferred: repetitive paired punched openings, red brick, pale flat coping/sills, projecting entry canopies, courtyard access balconies/rails, and brick fins come from the official UVA Housing exterior photograph; exact individual sash proportions are not measured",
      terrainEvidence: "measured: committed USGS 3DEP terrain lattice controls pads, foundations, stairs, and terrain contact; no terrain lattice is regraded by this landmark",
      courtyardEvidence: "published Grounds Plan structure plus measured footprint spacing: building groups frame the interior courtyard and pedestrian-path network rather than forming one monolithic slab",
    },
    GOOCH_DILLARD_EVIDENCE,
    "measured-osm-footprints-and-published-count-with-bounded-inferred-house-subdivision",
  );
  return consumed;
}
