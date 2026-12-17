import type * as THREE from "three";
import type { WorldBuilding, WorldSnapshot } from "@/types/world";
import { BRICK, BRICK_DARK, CONCRETE, GLASS, ROOF_SLATE, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { createSink, pushQuadHex } from "../../render/merge";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import { MEASURED_BUILDING_HEIGHT_BY_ID } from "../measured-building-evidence";
import { buildStraightSkeletonRoof, pushStraightSkeletonRoof } from "../roof-skeleton";
import {
  facadeEdges,
  facadePoint,
  finishFabricLandmark,
  longestEdge,
  nearestEdge,
  projectAlong,
  pushFacadeBox,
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

/** Facade construction depths are deliberately small and stable. Positive
 * outward is toward the public side of a measured wall; glazing is negative
 * because it is set back into the perforated masonry plane. */
const GLASS_SETBACK = 0.14;
const ENTRY_REVEAL_DEPTH = 0.2;
const INFERRED_BAY_PITCH = 3.45;
const MINIMUM_RHYTHM_EDGE = 30;

interface FacadeOpening {
  along: number;
  width: number;
  y0: number;
  y1: number;
  kind: "window" | "entry" | "commons";
}

interface FacadeRow {
  floor: number;
  y0: number;
  y1: number;
  openings: FacadeOpening[];
}

function pushFacadeRect(
  sink: ReturnType<typeof createSink>,
  edge: FacadeEdge,
  along0: number,
  along1: number,
  y0: number,
  y1: number,
  outward: number,
  hex: number,
  tint = 1,
): void {
  const width = along1 - along0;
  const height = y1 - y0;
  if (width < 0.015 || height < 0.015) return;
  pushPanel(sink, edge, (along0 + along1) / 2, (y0 + y1) / 2, width, height, outward, hex, tint);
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

function pushFacadeHorizontalReturn(
  solid: ReturnType<typeof createSink>,
  edge: FacadeEdge,
  along: number,
  width: number,
  y: number,
  innerOutward: number,
  outerOutward: number,
  upward: boolean,
  hex: number,
): void {
  const [ilx, ilz] = facadePoint(edge, along - width / 2, innerOutward);
  const [irx, irz] = facadePoint(edge, along + width / 2, innerOutward);
  const [orx, orz] = facadePoint(edge, along + width / 2, outerOutward);
  const [olx, olz] = facadePoint(edge, along - width / 2, outerOutward);
  pushQuadHex(solid, [ilx, y, ilz], [irx, y, irz], [orx, y, orz], [olx, y, olz], [0, upward ? 1 : -1, 0], hex, 0.72);
}

function pushOpeningReveals(
  solid: ReturnType<typeof createSink>,
  edge: FacadeEdge,
  opening: FacadeOpening,
  depth: number,
  hex: number,
): void {
  const inner = -depth;
  const outer = 0.006;
  const left = opening.along - opening.width / 2;
  const right = opening.along + opening.width / 2;
  pushFacadeDepthReturn(solid, edge, left, opening.y0, opening.y1, inner, outer, hex, 1);
  pushFacadeDepthReturn(solid, edge, right, opening.y0, opening.y1, inner, outer, hex, -1);
  pushFacadeHorizontalReturn(solid, edge, opening.along, opening.width, opening.y1, inner, outer, false, hex);
  pushFacadeHorizontalReturn(solid, edge, opening.along, opening.width, opening.y0, inner, outer, true, hex);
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

function mergeOpenings(openings: readonly FacadeOpening[]): FacadeOpening[] {
  const sorted = [...openings].sort((a, b) => a.along - b.along);
  const merged: FacadeOpening[] = [];
  for (const opening of sorted) {
    const previous = merged[merged.length - 1];
    if (!previous) {
      merged.push({ ...opening });
      continue;
    }
    const previousEnd = previous.along + previous.width / 2;
    const start = opening.along - opening.width / 2;
    if (start <= previousEnd + 0.025) {
      const end = Math.max(previousEnd, opening.along + opening.width / 2);
      const left = Math.min(previous.along - previous.width / 2, start);
      previous.along = (left + end) / 2;
      previous.width = end - left;
      previous.y0 = Math.min(previous.y0, opening.y0);
      previous.y1 = Math.max(previous.y1, opening.y1);
      previous.kind = previous.kind === "entry" || opening.kind === "entry" ? "entry" : previous.kind;
    } else {
      merged.push({ ...opening });
    }
  }
  return merged;
}

function rowDefinitions(baseY: number, height: number, levels: number, floorPitch: number, windowHeight: number): Array<{ floor: number; y0: number; y1: number }> {
  const rows: Array<{ floor: number; y0: number; y1: number }> = [];
  const groundY0 = baseY + 0.58;
  const groundY1 = Math.min(baseY + 2.62, baseY + height - 0.72);
  if (groundY1 - groundY0 > 0.75) rows.push({ floor: 0, y0: groundY0, y1: groundY1 });
  for (let floor = 1; floor < levels; floor += 1) {
    const centerY = Math.min(baseY + 1.76 + floor * floorPitch, baseY + height - 0.74 - windowHeight / 2);
    const y0 = centerY - windowHeight / 2;
    const y1 = centerY + windowHeight / 2;
    const previous = rows[rows.length - 1];
    if (y0 > (previous?.y1 ?? baseY) + 0.2 && y1 < baseY + height - 0.22) rows.push({ floor, y0, y1 });
  }
  return rows;
}

function addOpeningReplacingOverlaps(
  openings: FacadeOpening[],
  replacement: FacadeOpening,
  clearance: number,
): void {
  const start = replacement.along - replacement.width / 2 - clearance;
  const end = replacement.along + replacement.width / 2 + clearance;
  for (let index = openings.length - 1; index >= 0; index -= 1) {
    const opening = openings[index]!;
    const openingStart = opening.along - opening.width / 2;
    const openingEnd = opening.along + opening.width / 2;
    if (openingStart < end && openingEnd > start) openings.splice(index, 1);
  }
  openings.push(replacement);
}

function pushPerforatedMeasuredFacade(
  solid: ReturnType<typeof createSink>,
  glazing: ReturnType<typeof createSink>,
  edge: FacadeEdge,
  baseY: number,
  wallBottom: number,
  height: number,
  levels: number,
  floorPitch: number,
  windowWidth: number,
  windowHeight: number,
  principal: boolean,
  entranceAlong: number,
  entryGlassWidth: number,
  walkingReveal: boolean,
): { windows: number; upperBandWindows: number; commonsStorefronts: number; revealOpenings: number } {
  const topY = baseY + height;
  const detailed = edge.length >= MINIMUM_RHYTHM_EDGE || principal;
  const margin = Math.min(1.12, Math.max(0.7, edge.length * 0.065));
  const usable = edge.length - margin * 2;
  const bayPitch = INFERRED_BAY_PITCH;
  const count = detailed ? Math.max(1, Math.floor((usable - windowWidth) / bayPitch) + 1) : 0;
  const span = (count - 1) * bayPitch;
  const sourceRows = rowDefinitions(baseY, height, levels, floorPitch, windowHeight);
  const topYEarly = baseY + height;
  const earlyTopBandStart = topYEarly - Math.max(2.55, floorPitch * 0.92);
  if (!detailed) {
    pushFacadeRect(solid, edge, -edge.length / 2, edge.length / 2, wallBottom, earlyTopBandStart, 0, BRICK, 0.94);
    pushFacadeRect(solid, edge, -edge.length / 2, edge.length / 2, earlyTopBandStart, topYEarly, 0, TRIM_WHITE, 0.97);
    return { windows: 0, upperBandWindows: 0, commonsStorefronts: 0, revealOpenings: 0 };
  }

  const rows: FacadeRow[] = [];
  let windows = 0;
  let upperBandWindows = 0;
  let commonsStorefronts = 0;
  let revealOpenings = 0;

  for (const row of sourceRows) {
    const openings: FacadeOpening[] = [];
    if (count > 0) {
      for (let bay = 0; bay < count; bay += 1) {
        const along = -span / 2 + bay * bayPitch;
        if (Math.abs(along) > edge.length / 2 - margin * 0.72) continue;
        openings.push({ along, width: windowWidth, y0: row.y0, y1: row.y1, kind: "window" });
        windows += 1;
        if (row.floor === levels - 1) upperBandWindows += 1;
      }
    }
    if (principal && row.floor === 0) {
      addOpeningReplacingOverlaps(openings, {
        along: entranceAlong,
        width: entryGlassWidth,
        y0: row.y0 - 0.18,
        y1: Math.min(row.y1 + 0.18, baseY + 3.0),
        kind: "entry",
      }, 0.46);
      for (const side of [-1, 1]) {
        const commonsAlong = entranceAlong + side * Math.min(7.2, edge.length * 0.22);
        if (Math.abs(commonsAlong) < edge.length / 2 - 3.2) {
          addOpeningReplacingOverlaps(openings, {
            along: commonsAlong,
            width: 4.35,
            y0: row.y0,
            y1: row.y1 + 0.08,
            kind: "commons",
          }, 0.34);
          commonsStorefronts += 1;
        }
      }
    }
    rows.push({ ...row, openings: mergeOpenings(openings) });
  }

  const half = edge.length / 2;
  const topBandStart = topY - Math.max(2.55, floorPitch * 0.92);
  const wallHexForY = (y0: number) => (y0 >= topBandStart - 0.05 ? TRIM_WHITE : BRICK);
  pushFacadeRect(solid, edge, -half, half, wallBottom, baseY + 0.22, 0, BRICK_DARK, 0.88);

  let previousY = baseY + 0.22;
  for (const row of rows) {
    if (row.y0 - previousY > 0.025) {
      pushFacadeRect(solid, edge, -half, half, previousY, row.y0, 0, wallHexForY(previousY), 0.95);
    }
    let cursor = -half;
    for (const opening of row.openings) {
      const start = Math.max(-half, opening.along - opening.width / 2);
      const end = Math.min(half, opening.along + opening.width / 2);
      pushFacadeRect(solid, edge, cursor, start, row.y0, row.y1, 0, wallHexForY(row.y0), row.floor === levels - 1 ? 0.98 : 0.93);
      const glassWidth = Math.max(0.05, end - start - 0.045);
      const glassAlong = (start + end) / 2;
      pushPanel(glazing, edge, glassAlong, (opening.y0 + opening.y1) / 2, glassWidth, opening.y1 - opening.y0, -GLASS_SETBACK, GLASS, 0.9);
      if ((row.floor === 0 && opening.kind !== "window") || (walkingReveal && row.floor === 0)) {
        pushOpeningReveals(solid, edge, { ...opening, along: glassAlong, width: glassWidth }, opening.kind === "entry" ? ENTRY_REVEAL_DEPTH : GLASS_SETBACK, opening.kind === "window" ? BRICK_DARK : TRIM_WHITE);
        revealOpenings += 1;
      }
      if (opening.kind === "window" && row.floor === 0) {
        // Projecting sills are concentrated in the walking-scale floors; upper
        // openings still have true wall perforation and recessed glazing but do
        // not pay for separate trim geometry.
        pushFacadeRect(solid, edge, start - 0.04, end + 0.04, opening.y0 - 0.085, opening.y0 - 0.018, 0.026, CONCRETE, 0.96);
      }
      cursor = end;
    }
    pushFacadeRect(solid, edge, cursor, half, row.y0, row.y1, 0, wallHexForY(row.y0), row.floor === levels - 1 ? 0.98 : 0.93);
    previousY = row.y1;
  }
  if (topY - previousY > 0.025) {
    pushFacadeRect(solid, edge, -half, half, previousY, topY, 0, wallHexForY(previousY), 0.98);
  }
  return { windows, upperBandWindows, commonsStorefronts, revealOpenings };
}

function sampleTerrainOrPad(terrain: TerrainSampler | undefined, x: number, z: number, fallback: number): number {
  return terrain ? terrain.sampleHeight(x, z) : fallback;
}

function addGroundedEntryConstruction(
  solid: ReturnType<typeof createSink>,
  edge: FacadeEdge,
  along: number,
  width: number,
  baseY: number,
  terrain: TerrainSampler | undefined,
): void {
  const [thresholdX, thresholdZ] = facadePoint(edge, along, 0.5);
  const [outerX, outerZ] = facadePoint(edge, along, 2.45);
  const grade = sampleTerrainOrPad(terrain, outerX, outerZ, baseY);
  const thresholdGrade = sampleTerrainOrPad(terrain, thresholdX, thresholdZ, baseY);
  const supportBottom = Math.min(grade, thresholdGrade, baseY) - 0.24;
  const thresholdY = Math.max(baseY + 0.16, thresholdGrade + 0.08);
  const canopyY = baseY + 3.24;

  for (const side of [-1, 1]) {
    pushFacadeBox(solid, edge, along + side * (width / 2 + 0.34), 0.01, 0.52, 0.54, supportBottom, canopyY + 0.08, BRICK_DARK);
  }
  pushFacadeBox(solid, edge, along, 0.03, width + 1.48, 1.42, canopyY, canopyY + 0.3, ROOF_SLATE);
  pushFacadeBox(solid, edge, along, -0.02, width + 0.72, 0.44, supportBottom, thresholdY, CONCRETE);

  const rise = thresholdY - grade;
  const steps = Math.max(1, Math.min(5, Math.ceil(rise / 0.18)));
  const depth = Math.min(2.25, Math.max(1.1, steps * 0.42));
  const stepDepth = depth / steps;
  for (let step = 0; step < steps; step += 1) {
    const fraction = steps === 1 ? 0 : step / (steps - 1);
    const top = thresholdY - rise * fraction;
    const outward = 0.2 + stepDepth * (step + 0.5);
    pushFacadeBox(solid, edge, along, outward, width + 0.92 + step * 0.12, stepDepth + 0.04, supportBottom, top, CONCRETE);
  }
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
  const panelWidth = Math.min(2.05, best.edge.length - 0.7);
  if (panelWidth < 1.1) return undefined;
  const inward = cornerAlong < 0 ? panelWidth / 2 + 0.12 : -panelWidth / 2 - 0.12;
  return { edge: best.edge, along: cornerAlong + inward, width: panelWidth };
}

function pushProjectingGlassFace(
  solid: ReturnType<typeof createSink>,
  glazing: ReturnType<typeof createSink>,
  edge: FacadeEdge,
  along: number,
  width: number,
  y0: number,
  y1: number,
  projection: number,
): void {
  const centerY = (y0 + y1) / 2;
  const height = y1 - y0;
  pushPanel(glazing, edge, along, centerY, width, height, projection, GLASS, 0.9);
  pushFacadeDepthReturn(solid, edge, along - width / 2, y0, y1, 0, projection, TRIM_WHITE, 1);
  pushFacadeDepthReturn(solid, edge, along + width / 2, y0, y1, 0, projection, TRIM_WHITE, -1);
  pushFacadeHorizontalReturn(solid, edge, along, width, y1, 0, projection, false, TRIM_WHITE);
  for (const offset of [-0.5, 0, 0.5]) {
    pushPanel(solid, edge, along + offset * width, centerY, 0.07, height, projection + 0.018, TRIM_WHITE, 1);
  }
  const floorLines = Math.max(2, Math.floor(height / 3.1));
  for (let floor = 1; floor < floorLines; floor += 1) {
    const y = y0 + (height / floorLines) * floor;
    pushPanel(solid, edge, along, y, width + 0.12, 0.09, projection + 0.02, TRIM_WHITE, 1);
  }
}

function addGlazedCornerStairTower(
  solid: ReturnType<typeof createSink>,
  glazing: ReturnType<typeof createSink>,
  edges: readonly FacadeEdge[],
  edge: FacadeEdge,
  towerAlong: number,
  baseY: number,
  height: number,
  terrain: TerrainSampler | undefined,
): number {
  const towerHeight = Math.max(7.8, height - 1.35);
  const [towerX, towerZ] = facadePoint(edge, towerAlong, 0.9);
  const grade = sampleTerrainOrPad(terrain, towerX, towerZ, baseY);
  const y0 = Math.min(baseY + 0.28, grade + 0.12);
  const supportBottom = Math.min(grade, baseY) - 0.26;
  const y1 = y0 + towerHeight;
  pushFacadeBox(solid, edge, towerAlong, 0.0, 3.36, 0.42, supportBottom, y0 + 0.2, CONCRETE);
  pushProjectingGlassFace(solid, glazing, edge, towerAlong, 2.55, y0 + 0.18, y1, 0.22);
  pushFacadeBox(solid, edge, towerAlong, 0.02, 3.1, 0.44, y1 - 0.05, y1 + 0.24, TRIM_WHITE);

  const side = adjacentCornerEdge(edges, edge, towerAlong);
  if (!side) return 1;
  const sideHeight = towerHeight - 0.72;
  pushProjectingGlassFace(solid, glazing, side.edge, side.along, Math.max(0.82, side.width - 0.45), y0 + 0.2, y0 + sideHeight, 0.18);
  return 2;
}

/**
 * Reconstructs the Alderman Road replacement halls directly on their measured
 * OSM footprints. Unlike the prior camouflage overlay, the exterior wall plane
 * emitted here is the only rendered shell for these nine buildings; landmarks.ts
 * consumes their ordinary fabric IDs. Facade rhythm, entry proportions, and
 * roof geometry remain explicitly bounded inference where no measured drawing
 * is committed.
 */
export function buildAldermanRoadDistrictLandmark(
  group: THREE.Group,
  world: WorldSnapshot,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): readonly string[] {
  const solid = createSink();
  const glazing = createSink();
  let detailed = 0;
  let entryCanopies = 0;
  let commonsStorefronts = 0;
  let stairTowerGlassFaces = 0;
  let punchedWindows = 0;
  let upperBandWindows = 0;
  let revealOpenings = 0;
  let roofTriangles = 0;
  let facadeTriangles = 0;
  let eaveTriangles = 0;
  let entryTriangles = 0;
  let towerTriangles = 0;
  const detailedBuildingIds: string[] = [];
  const consumedIds: string[] = [];

  for (const id of ALDERMAN_ROAD_NEW_DORM_BUILDING_IDS) {
    const building = world.buildings.find((candidate) => candidate.id === id);
    if (!building) continue;
    const edges = facadeEdges(building.footprint);
    if (edges.length === 0) continue;
    consumedIds.push(id);
    const pad = terrain ? measureTerrainPad(terrain, building.footprint) : { base: 0, min: 0, max: 0, skirtDepth: 1.6 };
    const baseY = pad.base;
    const wallBottom = baseY - pad.skirtDepth;
    const entrance = chooseEntrance(building, world);
    const entranceEligibleEdges = edges.filter((edge) => edge.length >= 8);
    const entryEdge = entrance
      ? nearestEdge(entranceEligibleEdges.length > 0 ? entranceEligibleEdges : edges, entrance.x, entrance.z)
      : longestEdge(edges);
    if (!entryEdge) continue;
    const entranceAlong = entrance ? projectAlong(entryEdge, entrance.x, entrance.z) : 0;
    // R5SCALARCOHORT1: Woody's measured row is a scalar wallplate correction
    // in the same evidence pipeline as ordinary fabric. The custom replacement
    // hall consumes that datum directly; unmeasured Alderman halls keep their
    // packed runtime heights exactly unchanged.
    const height = MEASURED_BUILDING_HEIGHT_BY_ID.get(id)?.heightMeters ?? building.height ?? 16.5;
    const levels = building.levels ?? Math.max(4, Math.round((height - 0.8) / (building.architecture?.floorPitch ?? 3.15)));
    const floorPitch = building.architecture?.floorPitch ?? 3.15;
    const windowWidth = Math.max(1.18, building.architecture?.windowWidth ?? 0.9);
    const windowHeight = building.architecture?.windowHeight ?? 1.38;
    const entryGlassWidth = Math.min(4.9, Math.max(3.2, entryEdge.length * 0.18));

    for (const facade of edges) {
      const facadeStart = solid.triangleCount + glazing.triangleCount;
      const principal = facade.index === entryEdge.index;
      // Public walking-scale reveal depth is concentrated on substantial
      // facades. Every long facade nevertheless has a true perforated masonry
      // plane and recessed glazing; the extra jamb/head/sill return tier is
      // the cost-bounded part.
      const walkingReveal = principal || facade.length >= 28;
      const rhythm = pushPerforatedMeasuredFacade(
        solid,
        glazing,
        facade,
        baseY,
        wallBottom,
        height,
        levels,
        floorPitch,
        windowWidth,
        windowHeight,
        principal,
        principal ? entranceAlong : 9999,
        entryGlassWidth,
        walkingReveal,
      );
      punchedWindows += rhythm.windows;
      upperBandWindows += rhythm.upperBandWindows;
      commonsStorefronts += rhythm.commonsStorefronts;
      revealOpenings += rhythm.revealOpenings;
      const afterRhythm = solid.triangleCount + glazing.triangleCount;
      facadeTriangles += afterRhythm - facadeStart;

      const eaveWidth = facade.length + 0.18;
      pushPanel(solid, facade, 0, baseY + height - 0.18, eaveWidth + 0.34, 0.34, 0.28, ROOF_SLATE, 0.86);
      pushPanel(solid, facade, 0, baseY + 0.24, facade.length + 0.04, 0.24, 0.032, CONCRETE, 0.94);
      eaveTriangles += solid.triangleCount + glazing.triangleCount - afterRhythm;
    }

    const entryStart = solid.triangleCount;
    addGroundedEntryConstruction(solid, entryEdge, entranceAlong, entryGlassWidth, baseY, terrain);
    entryTriangles += solid.triangleCount - entryStart;
    entryCanopies += 1;

    const towerStart = solid.triangleCount + glazing.triangleCount;
    const towerAlong = (entranceAlong < 0 ? 1 : -1) * (entryEdge.length / 2 - 1.55);
    stairTowerGlassFaces += addGlazedCornerStairTower(solid, glazing, edges, entryEdge, towerAlong, baseY, height, terrain);
    towerTriangles += solid.triangleCount + glazing.triangleCount - towerStart;

    const roof = buildStraightSkeletonRoof({
      buildingId: id,
      outline: building.footprint,
      wallHeight: height,
      overhang: 0.3,
    });
    if (roof.model) {
      const before = solid.triangleCount;
      pushStraightSkeletonRoof(solid, roof.model, baseY + height, ROOF_SLATE);
      roofTriangles += solid.triangleCount - before;
    }

    detailed += 1;
    detailedBuildingIds.push(id);
  }

  if (detailed === 0) return [];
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
      physicalRevealOpenings: revealOpenings,
      deepEaveFascias: true,
      measuredFootprintPrimaryMassing: true,
      measuredFootprintEdgeCount: ALDERMAN_ROAD_NEW_DORM_BUILDING_IDS.reduce((sum, id) => {
        const building = world.buildings.find((candidate) => candidate.id === id);
        return sum + (building?.footprint.length ?? 0);
      }, 0),
      measuredRuntimeHeightsPreserved: true,
      gibbonsHeightMeters: world.buildings.find((candidate) => candidate.id === "w497020255")?.height ?? 0,
      straightSkeletonRoofTriangles: roofTriangles,
      facadeConstructionTriangles: facadeTriangles,
      eaveAndWaterTableTriangles: eaveTriangles,
      entryConstructionTriangles: entryTriangles,
      stairTowerConstructionTriangles: towerTriangles,
      consumesBuildingFootprint: true,
      ordinaryFallbackVisibilityMaskPanels: 0,
      recessedEntryDepthReveals: entryCanopies,
      facadeDepthEvidence: "measured: OSM outer footprints/entrance nodes and committed runtime heights; derived: facade edges, terrain pads, repetitive aperture grid, straight-skeleton roof; bounded inference: bay pitch, aperture proportions, entry/canopy/stair-tower depth and pale upper-band extent",
      detailedBuildingIds: detailedBuildingIds.join(","),
    },
    ALDERMAN_EVIDENCE,
  );
  return consumedIds;
}
