import type * as THREE from "three";
import type { WorldBuilding, WorldSnapshot } from "@/types/world";
import { BRICK, BRICK_DARK, CONCRETE, GLASS, ROOF_SLATE, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { createSink, pushQuadHex } from "../../render/merge";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import {
  facadeEdges,
  facadePoint,
  finishFabricLandmark,
  longestEdge,
  nearestEdge,
  projectAlong,
  pushFacadeBox,
  pushOrientedSteps,
  pushPanel,
  type FacadeEdge,
} from "./fabric";

export const ALDERMAN_ROAD_NEW_DORM_BUILDING_IDS = [
  "w44528364",
  "w44528664",
  "w121836436",
  "w210899372",
  "w210899373",
  "w339417458",
  "w339417460",
  "w339417462",
  "w497020255",
] as const;

const ALDERMAN_EVIDENCE = [
  "https://ayerssaintgross.com/work/project/university-of-virginia-alderman-road-student-housing/",
  "https://news.virginia.edu/content/old-first-year-houses-make-way-new-residence-halls",
  "https://sustainability.virginia.edu/resources/leed-buildings-uva",
  "https://c-ville.com/bedding-alderman-road-bigger-better-student-digs/",
] as const;

/**
 * The detailed halls still share their base mass with ordinary fabric because
 * the consumption registry is outside this landmark's ownership. Ordinary
 * vertical punched-window and bay-pilaster detail projects at most about
 * 0.100m after wall-outset jitter; the measured-footprint mask sits just beyond
 * that plane so legacy slit/pilaster detail cannot z-fight through the
 * evidence-backed residential facade. Separate horizontal plinth/eave ledges
 * remain massing-scale ordinary fabric until shared consumption registration
 * is available. All authored detail uses a farther depth tier.
 */
const FALLBACK_MASK_OUTWARD = 0.104;
const LANDMARK_FACE_OUTWARD = FALLBACK_MASK_OUTWARD + 0.014;
const LANDMARK_TRIM_OUTWARD = FALLBACK_MASK_OUTWARD + 0.034;
const LANDMARK_GLASS_OUTWARD = FALLBACK_MASK_OUTWARD + 0.024;

function pushFallbackMaskingPanel(
  solid: ReturnType<typeof createSink>,
  facade: FacadeEdge,
  baseY: number,
  height: number,
): boolean {
  if (facade.length < 3) return false;
  const bottom = baseY + 0.3;
  const top = baseY + height + 0.02;
  if (top - bottom < 2.2) return false;
  pushPanel(solid, facade, 0, (bottom + top) / 2, facade.length - 0.045, top - bottom, FALLBACK_MASK_OUTWARD, BRICK, 0.965);
  return true;
}

function pushFacadeDepthReturn(
  solid: ReturnType<typeof createSink>,
  edge: FacadeEdge,
  along: number,
  y0: number,
  y1: number,
  innerOutward: number,
  outerOutward: number,
  hex: number,
  normalSign: number,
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
    0.72,
  );
}

function pushFacadeSoffit(
  solid: ReturnType<typeof createSink>,
  edge: FacadeEdge,
  along: number,
  width: number,
  y: number,
  innerOutward: number,
  outerOutward: number,
  hex: number,
): void {
  const [ilx, ilz] = facadePoint(edge, along - width / 2, innerOutward);
  const [irx, irz] = facadePoint(edge, along + width / 2, innerOutward);
  const [orx, orz] = facadePoint(edge, along + width / 2, outerOutward);
  const [olx, olz] = facadePoint(edge, along - width / 2, outerOutward);
  pushQuadHex(solid, [ilx, y, ilz], [irx, y, irz], [orx, y, orz], [olx, y, olz], [0, -1, 0], hex, 0.68);
}

function pushEntryDepthReveals(
  solid: ReturnType<typeof createSink>,
  edge: FacadeEdge,
  along: number,
  width: number,
  baseY: number,
  height: number,
): void {
  const y0 = baseY + 0.1;
  const y1 = baseY + height;
  const inner = LANDMARK_FACE_OUTWARD + 0.006;
  const outer = LANDMARK_TRIM_OUTWARD + 0.04;
  pushFacadeDepthReturn(solid, edge, along - width / 2, y0, y1, inner, outer, BRICK_DARK, 1);
  pushFacadeDepthReturn(solid, edge, along + width / 2, y0, y1, inner, outer, BRICK_DARK, -1);
  pushFacadeSoffit(solid, edge, along, width, y1, inner, outer, BRICK_DARK);
}

function distanceToEdge(edge: FacadeEdge, x: number, z: number): number {
  const px = x - edge.ax;
  const pz = z - edge.az;
  const t = Math.max(0, Math.min(edge.length, px * edge.tx + pz * edge.tz));
  const cx = edge.ax + edge.tx * t;
  const cz = edge.az + edge.tz * t;
  return Math.hypot(x - cx, z - cz);
}

function chooseEntrance(building: WorldBuilding, world: WorldSnapshot): { x: number; z: number; main: boolean } | undefined {
  const edges = facadeEdges(building.footprint);
  let best: { x: number; z: number; main: boolean; distance: number; priority: number } | undefined;
  for (const point of world.points) {
    if (point.kind !== "entrance") continue;
    const [x, z] = point.position;
    let distance = Infinity;
    for (const edge of edges) distance = Math.min(distance, distanceToEdge(edge, x, z));
    if (distance > 8) continue;
    const entranceTag = point.tags?.entrance;
    const priority = entranceTag === "main" ? 0 : entranceTag === "yes" ? 1 : 2;
    if (!best || priority < best.priority || (priority === best.priority && distance < best.distance)) {
      best = { x, z, main: priority === 0, distance, priority };
    }
  }
  return best;
}

function adjacentCornerEdge(
  edges: readonly FacadeEdge[],
  edge: FacadeEdge,
  along: number,
): { edge: FacadeEdge; along: number; width: number } | undefined {
  const endAlong = along >= 0 ? edge.length / 2 : -edge.length / 2;
  const [cornerX, cornerZ] = facadePoint(edge, endAlong, 0);
  let best: { edge: FacadeEdge; distance: number } | undefined;
  for (const candidate of edges) {
    if (candidate.index === edge.index) continue;
    const distance = Math.min(
      Math.hypot(candidate.ax - cornerX, candidate.az - cornerZ),
      Math.hypot(candidate.bx - cornerX, candidate.bz - cornerZ),
    );
    if (distance < 0.2 && (!best || distance < best.distance)) best = { edge: candidate, distance };
  }
  if (!best || best.edge.length < 3.0) return undefined;
  const cornerAlong = projectAlong(best.edge, cornerX, cornerZ);
  const panelWidth = Math.min(2.15, best.edge.length - 0.7);
  if (panelWidth < 1.1) return undefined;
  const inward = cornerAlong < 0 ? panelWidth / 2 + 0.12 : -panelWidth / 2 - 0.12;
  return { edge: best.edge, along: cornerAlong + inward, width: panelWidth };
}

function addResidentialWindowRhythm(
  solid: ReturnType<typeof createSink>,
  glazing: ReturnType<typeof createSink>,
  facade: FacadeEdge,
  baseY: number,
  height: number,
  levels: number,
  floorPitch: number,
  bayPitch: number,
  windowWidth: number,
  windowHeight: number,
  entranceAlong: number,
  entranceGlassWidth: number,
): { windows: number; upperBandWindows: number } {
  const margin = Math.min(1.1, Math.max(0.68, facade.length * 0.08));
  const usable = facade.length - margin * 2;
  if (usable < windowWidth + 0.35) return { windows: 0, upperBandWindows: 0 };
  const count = Math.max(1, Math.floor((usable - windowWidth) / bayPitch) + 1);
  const span = (count - 1) * bayPitch;
  let windows = 0;
  let upperBandWindows = 0;
  for (let floor = 0; floor < levels; floor += 1) {
    const centerY = Math.min(baseY + 1.76 + floor * floorPitch, baseY + height - 0.76 - windowHeight / 2);
    if (centerY - windowHeight / 2 < baseY + 0.74) continue;
    for (let bay = 0; bay < count; bay += 1) {
      const along = -span / 2 + bay * bayPitch;
      if (Math.abs(along) > facade.length / 2 - 0.7) continue;
      if (floor === 0 && Math.abs(along - entranceAlong) < entranceGlassWidth / 2 + 1.05) continue;
      const commonsOffset = Math.min(7.2, facade.length * 0.22);
      if (
        floor === 0 &&
        entranceAlong !== 999 &&
        [-1, 1].some((side) => {
          const glassAlong = entranceAlong + side * commonsOffset;
          return Math.abs(glassAlong) < facade.length / 2 - 3 && Math.abs(along - glassAlong) < 2.45 + windowWidth / 2 + 0.3;
        })
      ) continue;
      const paleBandWindow = floor === levels - 1;
      if (!paleBandWindow && floor < 2) {
        pushPanel(solid, facade, along, centerY, windowWidth + 0.16, windowHeight + 0.16, LANDMARK_TRIM_OUTWARD, TRIM_WHITE, 0.98);
      }
      const paleBandGlassBoost = paleBandWindow ? 0.08 : 0;
      pushPanel(glazing, facade, along, centerY, windowWidth + paleBandGlassBoost, windowHeight, LANDMARK_GLASS_OUTWARD, GLASS, 0.9);
      windows += 1;
      if (floor === levels - 1) upperBandWindows += 1;
    }
  }
  return { windows, upperBandWindows };
}

function addGlazedCornerStairTower(
  solid: ReturnType<typeof createSink>,
  glazing: ReturnType<typeof createSink>,
  edges: readonly FacadeEdge[],
  edge: FacadeEdge,
  towerAlong: number,
  baseY: number,
  height: number,
): number {
  const towerHeight = Math.max(8.8, height - 1.18);
  const y0 = baseY + 0.48;
  const y1 = y0 + towerHeight;
  const centerY = (y0 + y1) / 2;
  pushPanel(solid, edge, towerAlong, centerY, 3.35, towerHeight + 0.18, LANDMARK_FACE_OUTWARD, TRIM_WHITE, 0.96);
  pushPanel(glazing, edge, towerAlong, centerY, 2.42, towerHeight - 0.42, LANDMARK_GLASS_OUTWARD, GLASS, 0.9);
  for (const offset of [-0.81, 0, 0.81]) {
    pushPanel(solid, edge, towerAlong + offset, centerY, 0.075, towerHeight - 0.18, LANDMARK_GLASS_OUTWARD + 0.012, TRIM_WHITE, 1);
  }
  const floorLines = Math.max(3, Math.floor(towerHeight / 3.05));
  for (let floor = 1; floor < floorLines; floor += 1) {
    const y = y0 + (towerHeight / floorLines) * floor;
    pushPanel(solid, edge, towerAlong, y, 2.58, 0.105, LANDMARK_GLASS_OUTWARD + 0.014, TRIM_WHITE, 1);
  }
  for (const side of [-1, 1]) {
    pushFacadeBox(solid, edge, towerAlong + side * 1.68, 0.02, 0.28, 0.46, y0 - 0.08, y1 + 0.08, TRIM_WHITE);
  }
  pushFacadeBox(solid, edge, towerAlong, 0.02, 3.62, 0.52, y1 - 0.05, y1 + 0.24, TRIM_WHITE);

  const side = adjacentCornerEdge(edges, edge, towerAlong);
  if (!side) return 1;
  const sideHeight = towerHeight - 0.62;
  const sideCenterY = y0 + sideHeight / 2;
  pushPanel(solid, side.edge, side.along, sideCenterY, side.width + 0.42, sideHeight, LANDMARK_FACE_OUTWARD, TRIM_WHITE, 0.95);
  pushPanel(glazing, side.edge, side.along, sideCenterY, Math.max(0.72, side.width - 0.72), sideHeight - 0.34, LANDMARK_GLASS_OUTWARD, GLASS, 0.9);
  for (let floor = 1; floor < floorLines; floor += 1) {
    const y = y0 + (sideHeight / floorLines) * floor;
    pushPanel(solid, side.edge, side.along, y, Math.max(0.86, side.width - 0.48), 0.095, LANDMARK_GLASS_OUTWARD + 0.012, TRIM_WHITE, 1);
  }
  return 2;
}

export function buildAldermanRoadDistrictLandmark(
  group: THREE.Group,
  world: WorldSnapshot,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const solid = createSink();
  const glazing = createSink();
  let detailed = 0;
  let entryCanopies = 0;
  let commonsStorefronts = 0;
  let stairTowerGlassFaces = 0;
  let punchedWindows = 0;
  let upperBandWindows = 0;
  let fallbackMaskPanels = 0;
  let fullPerimeterWindowEdges = 0;
  const detailedBuildingIds: string[] = [];

  for (const id of ALDERMAN_ROAD_NEW_DORM_BUILDING_IDS) {
    const building = world.buildings.find((candidate) => candidate.id === id);
    if (!building) continue;
    const edges = facadeEdges(building.footprint);
    if (edges.length === 0) continue;
    const baseY = terrain ? measureTerrainPad(terrain, building.footprint).base : 0;
    const entrance = chooseEntrance(building, world);
    const edge = entrance ? nearestEdge(edges, entrance.x, entrance.z) : longestEdge(edges);
    if (!edge) continue;
    const along = entrance ? projectAlong(edge, entrance.x, entrance.z) : 0;
    const height = building.height ?? 16.5;
    const entryGlassWidth = Math.min(5.4, Math.max(3.1, edge.length * 0.58));

    for (const facade of edges) {
      if (pushFallbackMaskingPanel(solid, facade, baseY, height)) fallbackMaskPanels += 1;
      if (facade.length < 8) continue;
      const bandWidth = facade.length * 0.92;
      pushPanel(solid, facade, 0, baseY + height - 2.08, bandWidth, 2.15, LANDMARK_FACE_OUTWARD, TRIM_WHITE, 0.94);
      pushPanel(solid, facade, 0, baseY + height - 0.42, bandWidth + 1.2, 0.34, LANDMARK_TRIM_OUTWARD, TRIM_WHITE, 0.99);
      pushPanel(solid, facade, 0, baseY + 3.18, bandWidth, 0.14, LANDMARK_FACE_OUTWARD + 0.008, TRIM_WHITE, 0.98);
      pushFacadeBox(solid, facade, 0, FALLBACK_MASK_OUTWARD - 0.012, bandWidth, 0.14, baseY - 0.08, baseY + 0.38, CONCRETE);
      if (facade.length >= 19.5) {
        fullPerimeterWindowEdges += 1;
        const rhythm = addResidentialWindowRhythm(
          solid,
          glazing,
          facade,
          baseY,
          height,
          building.levels ?? Math.max(4, Math.round((height - 0.8) / (building.architecture?.floorPitch ?? 3.15))),
          building.architecture?.floorPitch ?? 3.15,
          building.architecture?.bayPitch ?? 3.1,
          building.architecture?.windowWidth ?? 0.9,
          building.architecture?.windowHeight ?? 1.38,
          facade.index === edge.index ? along : 999,
          facade.index === edge.index ? entryGlassWidth : 0,
        );
        punchedWindows += rhythm.windows;
        upperBandWindows += rhythm.upperBandWindows;
      }
    }

    const canopyWidth = entryGlassWidth + 1.7;
    pushPanel(glazing, edge, along, baseY + 1.58, entryGlassWidth, 2.45, LANDMARK_GLASS_OUTWARD, GLASS, 0.9);
    pushPanel(solid, edge, along, baseY + 1.58, 0.08, 2.45, LANDMARK_GLASS_OUTWARD + 0.014, TRIM_WHITE, 1.0);
    pushEntryDepthReveals(solid, edge, along, entryGlassWidth, baseY + 0.18, 2.72);
    for (const side of [-1, 1]) {
      pushFacadeBox(solid, edge, along + side * (entryGlassWidth / 2 + 0.35), 0.02, 0.52, 0.52, baseY - 0.04, baseY + 3.35, BRICK_DARK);
      pushPanel(solid, edge, along + side * entryGlassWidth * 0.33, baseY + 1.58, 0.075, 2.45, LANDMARK_GLASS_OUTWARD + 0.014, TRIM_WHITE, 1.0);
    }
    pushFacadeBox(solid, edge, along, 0.06, canopyWidth, 1.7, baseY + 3.2, baseY + 3.5, ROOF_SLATE);
    pushFacadeBox(solid, edge, along, 0.0, canopyWidth + 0.5, 0.28, baseY - 0.08, baseY + 0.24, CONCRETE);
    pushOrientedSteps(solid, edge, along, canopyWidth + 0.7, 2.2, 4, baseY, 0.2, CONCRETE);
    entryCanopies += 1;

    for (const side of [-1, 1]) {
      const glassAlong = along + side * Math.min(7.2, edge.length * 0.22);
      if (Math.abs(glassAlong) < edge.length / 2 - 3) {
        pushPanel(glazing, edge, glassAlong, baseY + 1.85, 4.9, 2.25, LANDMARK_GLASS_OUTWARD, GLASS, 0.91);
        pushPanel(solid, edge, glassAlong, baseY + 1.85, 0.09, 2.4, LANDMARK_GLASS_OUTWARD + 0.014, TRIM_WHITE, 1.0);
        for (const offset of [-1.6, 1.6]) pushPanel(solid, edge, glassAlong + offset, baseY + 1.85, 0.07, 2.35, LANDMARK_GLASS_OUTWARD + 0.014, TRIM_WHITE, 1.0);
        commonsStorefronts += 1;
      }
    }

    const towerAlong = (along < 0 ? 1 : -1) * (edge.length / 2 - 1.35);
    stairTowerGlassFaces += addGlazedCornerStairTower(solid, glazing, edges, edge, towerAlong, baseY, height);
    detailed += 1;
    detailedBuildingIds.push(id);
  }

  if (detailed === 0) return;
  finishFabricLandmark(
    group,
    "landmark-alderman-road-new-dorms",
    [0, 0],
    solid,
    glazing,
    materials,
    {
      detailedResidenceHalls: detailed,
      entryCanopies,
      groundFloorCommonsStorefronts: commonsStorefronts,
      brickPierEntryCanopies: true,
      glazedCornerStairTowers: detailed,
      stairTowerGlassFaces,
      fullHeightCornerStairTowers: true,
      entranceCanopiesScaledToRecessedEdges: true,
      paleUpperFloorBands: true,
      repetitivePunchedWindows: punchedWindows,
      paleUpperBandWindows: upperBandWindows,
      deepEaveFascias: true,
      consumesBuildingFootprint: false,
      fallbackConsumptionRequiresSharedRegistration: true,
      ordinaryFallbackVisibilityMaskPanels: fallbackMaskPanels,
      fullPerimeterPunchedWindowEdges: fullPerimeterWindowEdges,
      recessedEntryDepthReveals: entryCanopies,
      facadeDepthEvidence: "derived: ordinary fabric projection envelope is code-measured; Alderman brick masking plane, entry reveal depth, and exact perimeter thinning are bounded inference from the architect exterior photograph and measured OSM footprints",
      detailedBuildingIds: detailedBuildingIds.join(","),
    },
    ALDERMAN_EVIDENCE,
  );
}
