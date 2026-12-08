import type * as THREE from "three";
import type { WorldBuilding, WorldSnapshot } from "@/types/world";
import { BRICK_DARK, CONCRETE, GLASS, ROOF_SLATE, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { createSink } from "../../render/merge";
import { pushOrientedBox } from "./classical";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import {
  facadeEdges,
  facadePoint,
  finishFabricLandmark,
  longestEdge,
  nearestEdge,
  projectAlong,
  pushArchedWindow,
  pushFacadeBox,
  pushOrientedSteps,
  pushPanel,
  pushPortico,
  type FacadeEdge,
} from "./fabric";

export const ENGINEERING_WAY_BUILDING_IDS = {
  thornton: "r330904",
  olsson: "w44528325",
  wilsdorf: "w44528451",
} as const;

const ENGINEERING_EVIDENCE = {
  thornton: [
    "https://engineering.virginia.edu/sites/default/files/_common/offices/Communications/UVAEng_SelfGuidedTour_Summer2025_WEB.pdf",
    "https://engineering.virginia.edu/sites/default/files/_common/offices/Communications/UVAEngineering_Map-Handout_Summer2025_WEB.pdf",
    "https://commons.wikimedia.org/wiki/File:Thornton_Hall_University_of_Virginia_2007.jpg",
    "https://www.openstreetmap.org/relation/330904",
  ],
  olsson: [
    "https://engineering.virginia.edu/about-our-school/visit-us",
    "https://engineering.virginia.edu/sites/default/files/_common/offices/Communications/UVAEngineering_Map-Handout_Summer2025_WEB.pdf",
    "https://commons.wikimedia.org/wiki/File:Olsson_Hall_University_of_Virginia_2007.jpg",
    "https://www.openstreetmap.org/way/44528325",
  ],
  wilsdorf: [
    "https://www.rfd.com/projects/detail/wilsdorf_hall",
    "https://www.engr.psu.edu/AE/THESIS/portfolios/2005/lmm273/final%20report/general%20project%20data.pdf",
    "https://www.engr.psu.edu/ae/Thesis/portfolios/2005/lmm273/Martynuska%20FINAL%20PRESENTATION.pdf",
    "https://www.openstreetmap.org/way/44528451",
  ],
} as const;

function flipEdge(edge: FacadeEdge): FacadeEdge {
  return { ...edge, nx: -edge.nx, nz: -edge.nz };
}

function baseYFor(building: WorldBuilding, terrain?: TerrainSampler): number {
  return terrain ? measureTerrainPad(terrain, building.footprint).base : 0;
}

type Sink = ReturnType<typeof createSink>;

/** Projecting jambs, head, sill, and muntins make a walking-scale masonry
 * opening while leaving the collision-owning base footprint untouched. */
function pushSashWindow(
  solid: Sink,
  glazing: Sink,
  edge: FacadeEdge,
  along: number,
  centerY: number,
  width: number,
  height: number,
  trimHex: number,
  glassHex: number,
): void {
  const y0 = centerY - height / 2;
  const y1 = centerY + height / 2;
  pushPanel(solid, edge, along, centerY, width + 0.08, height + 0.08, 0.034, BRICK_DARK, 0.68);
  pushPanel(glazing, edge, along, centerY, width, height, 0.082, glassHex, 0.94);
  for (const side of [-1, 1]) {
    pushFacadeBox(solid, edge, along + side * (width / 2 + 0.055), 0.008, 0.14, 0.25, y0 - 0.04, y1 + 0.05, trimHex);
  }
  pushFacadeBox(solid, edge, along, 0.012, width + 0.28, 0.27, y1 + 0.015, y1 + 0.18, trimHex);
  pushFacadeBox(solid, edge, along, 0.005, width + 0.36, 0.36, y0 - 0.18, y0 - 0.045, trimHex);
  pushPanel(solid, edge, along, centerY, 0.048, height, 0.126, trimHex, 1.02);
  for (const fraction of [-0.22, 0.16]) {
    pushPanel(solid, edge, along, centerY + height * fraction, width, 0.045, 0.128, trimHex, 1.02);
  }
}

function pushArchReveal(
  solid: Sink,
  edge: FacadeEdge,
  along: number,
  baseY: number,
  width: number,
  rectangularHeight: number,
): void {
  const springY = baseY + rectangularHeight;
  const radius = width / 2;
  for (const side of [-1, 1]) {
    pushFacadeBox(solid, edge, along + side * (width / 2 + 0.07), 0.006, 0.17, 0.28, baseY - 0.03, springY + 0.04, TRIM_WHITE);
    pushFacadeBox(solid, edge, along + side * (width / 2 + 0.07), 0.018, 0.43, 0.34, springY - 0.1, springY + 0.12, TRIM_WHITE);
  }
  pushFacadeBox(solid, edge, along, 0.006, width + 0.38, 0.34, baseY - 0.17, baseY - 0.045, TRIM_WHITE);
  pushFacadeBox(solid, edge, along, 0.02, 0.28, 0.32, springY + radius * 0.54, springY + radius * 0.98, TRIM_WHITE);
}

function pushDetailedArchedWindow(
  solid: Sink,
  glazing: Sink,
  edge: FacadeEdge,
  along: number,
  baseY: number,
  width: number,
  rectangularHeight: number,
): void {
  pushArchedWindow(solid, glazing, edge, along, baseY, width, rectangularHeight, TRIM_WHITE, GLASS);
  pushArchReveal(solid, edge, along, baseY, width, rectangularHeight);
}

function pushColumnBaseAndCapital(
  solid: Sink,
  edge: FacadeEdge,
  along: number,
  outward: number,
  y0: number,
  y1: number,
): void {
  const [x, z] = facadePoint(edge, along, outward);
  pushOrientedBox(solid, x, z, edge.tx, edge.tz, 0.5, 0.5, y0 - 0.08, y0 + 0.16, TRIM_WHITE);
  pushOrientedBox(solid, x, z, edge.tx, edge.tz, 0.42, 0.42, y1 - 0.2, y1 + 0.04, TRIM_WHITE);
}

function decorateThornton(
  building: WorldBuilding,
  solid: ReturnType<typeof createSink>,
  glazing: ReturnType<typeof createSink>,
  baseY: number,
  _terrain?: TerrainSampler,
): void {
  const courtyard = building.holes?.find((hole) => hole.length >= 3);
  if (!courtyard) return;
  const edge = flipEdge(longestEdge(facadeEdges(courtyard))!);
  const baySpacing = edge.length / 10;
  for (let bay = 0; bay < 9; bay += 1) {
    const along = -edge.length / 2 + baySpacing * (bay + 1);
    pushDetailedArchedWindow(solid, glazing, edge, along, baseY + 3.72, 1.34, 2.15);
  }
  for (let bay = 0; bay < 9; bay += 1) {
    const along = -edge.length / 2 + baySpacing * (bay + 1);
    if (Math.abs(along) > baySpacing * 1.45) {
      pushSashWindow(solid, glazing, edge, along, baseY + 1.64, 1.18, 1.78, TRIM_WHITE, GLASS);
    }
  }
  for (const along of [-baySpacing, 0, baySpacing]) {
    pushDetailedArchedWindow(solid, glazing, edge, along, baseY + 0.18, 1.48, 2.46);
    pushOrientedSteps(solid, edge, along, 1.82, 0.72, 2, baseY, 0.18, CONCRETE);
  }
  pushPanel(solid, edge, 0, baseY + 3.42, edge.length * 0.92, 0.18, 0.07, TRIM_WHITE, 0.98);
  pushPanel(solid, edge, 0, baseY + 7.28, edge.length * 0.9, 0.2, 0.07, TRIM_WHITE, 0.98);
  pushFacadeBox(solid, edge, 0, 0.01, edge.length * 0.94, 0.14, baseY - 0.08, baseY + 0.42, CONCRETE);
  const endOffset = edge.length * 0.43;
  for (const along of [-endOffset, endOffset]) {
    pushFacadeBox(solid, edge, along, -0.35, 1.15, 1.15, baseY + 7.0, baseY + 10.4, BRICK_DARK);
    pushFacadeBox(solid, edge, along, -0.35, 1.36, 1.36, baseY + 10.32, baseY + 10.58, TRIM_WHITE);
  }
}

function decorateOlsson(
  building: WorldBuilding,
  solid: ReturnType<typeof createSink>,
  glazing: ReturnType<typeof createSink>,
  baseY: number,
  terrain?: TerrainSampler,
): void {
  const edges = facadeEdges(building.footprint);
  const edge = nearestEdge(edges, -611.8, 433.4) ?? longestEdge(edges)!;
  const entranceAlong = projectAlong(edge, -611.8, 433.4);
  const usable = Math.min(edge.length * 0.82, 38);
  const [stairX, stairZ] = facadePoint(edge, entranceAlong, 3.2);
  const stairGrade = terrain ? terrain.sampleHeight(stairX, stairZ) : baseY;
  const entryBase = stairGrade + 0.72;
  pushPortico(solid, glazing, edge, entranceAlong, entryBase, 7.2, 3.35, 4.75, 2, TRIM_WHITE, ROOF_SLATE, GLASS);
  pushOrientedSteps(solid, edge, entranceAlong, 8.2, 3.0, 5, stairGrade, 0.72, CONCRETE);
  const terraceGrades = [stairGrade];
  if (terrain) {
    for (const side of [-1, 1]) {
      for (const outward of [0.36, 2.62]) {
        const [x, z] = facadePoint(edge, entranceAlong + side * 3.85, outward);
        terraceGrades.push(terrain.sampleHeight(x, z));
      }
    }
  }
  // Use the terrace as structural fill beneath the compact stair instead of
  // a five-metre apron across Engineering Way. The bottom follows the lowest
  // sampled support corner, so slope buries masonry rather than leaving the
  // stair slab floating; the outer face remains inside the bottom tread.
  pushFacadeBox(solid, edge, entranceAlong, 0.28, 8.4, 2.42, Math.min(...terraceGrades) - 0.16, stairGrade + 0.07, CONCRETE);
  for (const side of [-1, 1]) {
    pushColumnBaseAndCapital(solid, edge, entranceAlong + side * 7.2 * 0.36, 3.35 * 0.78, entryBase + 0.18, entryBase + 4.75);
    const [cheekX, cheekZ] = facadePoint(edge, entranceAlong + side * 4.05, 1.46);
    pushOrientedBox(solid, cheekX, cheekZ, edge.tx, edge.tz, 0.34, 2.8, stairGrade - 0.16, stairGrade + 0.82, CONCRETE);
  }
  for (let i = 0; i < 8; i += 1) {
    const along = entranceAlong - usable / 2 + (usable / 7) * i;
    if (Math.abs(along - entranceAlong) > 5.8) {
      pushSashWindow(solid, glazing, edge, along, baseY + 2.45, 1.15, 1.9, TRIM_WHITE, GLASS);
    }
    pushSashWindow(solid, glazing, edge, along, baseY + 6.55, 1.1, 1.82, TRIM_WHITE, GLASS);
  }
  pushPanel(solid, edge, entranceAlong, baseY + 4.18, usable, 0.16, 0.06, TRIM_WHITE, 0.98);
  pushPanel(solid, edge, entranceAlong, baseY + 9.38, usable, 0.22, 0.06, TRIM_WHITE, 0.98);
  const dentilCount = 18;
  for (let i = 0; i < dentilCount; i += 1) {
    const dentilAlong = entranceAlong - usable / 2 + 0.7 + ((usable - 1.4) / (dentilCount - 1)) * i;
    pushFacadeBox(solid, edge, dentilAlong, 0.03, 0.22, 0.14, baseY + 9.02, baseY + 9.28, TRIM_WHITE);
  }
  pushFacadeBox(solid, edge, entranceAlong, 0.0, usable, 0.13, baseY - 0.08, baseY + 0.42, CONCRETE);
}

function pushCurtainWall(
  solid: ReturnType<typeof createSink>,
  glazing: ReturnType<typeof createSink>,
  edge: FacadeEdge,
  along: number,
  baseY: number,
  width: number,
  height: number,
  columns: number,
  rows: number,
): void {
  pushPanel(glazing, edge, along, baseY + height / 2, width, height, 0.06, GLASS, 0.9);
  pushFacadeBox(solid, edge, along, 0.02, width + 0.28, 0.24, baseY - 0.03, baseY + 0.13, CONCRETE);
  pushFacadeBox(solid, edge, along, 0.02, width + 0.28, 0.24, baseY + height - 0.13, baseY + height + 0.03, CONCRETE);
  for (let column = 0; column <= columns; column += 1) {
    const xAlong = along - width / 2 + (width / columns) * column;
    pushFacadeBox(solid, edge, xAlong, 0.02, 0.1, 0.25, baseY - 0.04, baseY + height + 0.04, CONCRETE);
  }
  for (let row = 0; row <= rows; row += 1) {
    const y = baseY + (height / rows) * row;
    pushFacadeBox(solid, edge, along, 0.018, width + 0.12, 0.23, y - 0.05, y + 0.05, CONCRETE);
  }
}

function decorateWilsdorf(
  building: WorldBuilding,
  solid: ReturnType<typeof createSink>,
  glazing: ReturnType<typeof createSink>,
  baseY: number,
  _terrain?: TerrainSampler,
): void {
  const edges = facadeEdges(building.footprint);
  const entranceEdge = nearestEdge(edges, -676.9, 252.0) ?? longestEdge(edges)!;
  const entranceAlong = projectAlong(entranceEdge, -676.9, 252.0);
  pushCurtainWall(solid, glazing, entranceEdge, entranceAlong, baseY + 0.45, 7.2, 6.7, 4, 2);
  pushFacadeBox(solid, entranceEdge, entranceAlong, 0.06, 9.0, 2.1, baseY + 7.15, baseY + 7.55, CONCRETE);
  pushFacadeBox(solid, entranceEdge, entranceAlong, 0.06, 10.2, 2.55, baseY + 7.5, baseY + 7.78, ROOF_SLATE);
  const front = longestEdge(edges)!;
  const ribbonLength = Math.min(front.length * 0.72, 42);
  for (const y of [baseY + 3.15, baseY + 6.0]) {
    pushPanel(glazing, front, 0, y, ribbonLength, 1.2, 0.07, GLASS, 0.9);
    pushFacadeBox(solid, front, 0, 0.015, ribbonLength + 0.42, 0.3, y - 0.72, y - 0.58, CONCRETE);
    pushFacadeBox(solid, front, 0, 0.015, ribbonLength + 0.42, 0.3, y + 0.58, y + 0.72, CONCRETE);
    for (let bay = 0; bay <= 10; bay += 1) {
      const along = -ribbonLength / 2 + (ribbonLength / 10) * bay;
      pushFacadeBox(solid, front, along, 0.01, 0.16, 0.36, y - 0.7, y + 0.7, CONCRETE);
    }
  }
  for (const y of [baseY + 1.85, baseY + 4.55, baseY + 7.9]) {
    pushPanel(solid, front, 0, y, ribbonLength + 2.2, 0.2, 0.06, CONCRETE, 0.96);
  }
  for (let fin = 0; fin <= 8; fin += 1) {
    const along = -ribbonLength / 2 + (ribbonLength / 8) * fin;
    pushFacadeBox(solid, front, along, -0.02, 0.26, 0.3, baseY + 1.15, baseY + 8.05, CONCRETE);
  }
  pushFacadeBox(solid, front, 0, 0.0, ribbonLength + 1.8, 0.22, baseY - 0.08, baseY + 0.42, CONCRETE);
  for (const side of [-1, 1]) {
    pushFacadeBox(solid, entranceEdge, entranceAlong + side * 3.65, 0.04, 0.28, 0.28, baseY + 0.1, baseY + 7.45, CONCRETE);
  }
  pushFacadeBox(solid, entranceEdge, entranceAlong, -0.05, 2.2, 1.15, baseY + 7.8, baseY + 10.2, BRICK_DARK);
}

export function buildEngineeringWayLandmarks(
  group: THREE.Group,
  world: WorldSnapshot,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const builders = [
    {
      id: ENGINEERING_WAY_BUILDING_IDS.thornton,
      name: "landmark-thornton-hall",
      decorate: decorateThornton,
      features: {
        dardenCourtArchedBays: 9,
        tripleArchedCourtEntrance: true,
        continuousWhiteStringcourses: 2,
        pairedRoofChimneys: true,
        courtLowerSashBays: 6,
        deepenedMasonryOpenings: true,
        consumesBuildingFootprint: false,
      },
      evidence: ENGINEERING_EVIDENCE.thornton,
    },
    {
      id: ENGINEERING_WAY_BUILDING_IDS.olsson,
      name: "landmark-olsson-hall",
      decorate: decorateOlsson,
      features: {
        engineersWayPedimentedPortico: true,
        twoColumnPedimentedEntrance: true,
        dentilCornice: true,
        raisedEntranceStair: true,
        sashWindowBays: 8,
        stairCheekWalls: true,
        detailedColumnBasesAndCapitals: true,
        consumesBuildingFootprint: false,
      },
      evidence: ENGINEERING_EVIDENCE.olsson,
    },
    {
      id: ENGINEERING_WAY_BUILDING_IDS.wilsdorf,
      name: "landmark-wilsdorf-hall",
      decorate: decorateWilsdorf,
      features: {
        twoFloorAtriumCurtainWall: true,
        brickAndArchitecturalPrecastBands: true,
        linkedLaboratoryMass: true,
        courtyardEntranceCanopy: true,
        projectingPrecastRibbonFrames: true,
        consumesBuildingFootprint: false,
      },
      evidence: ENGINEERING_EVIDENCE.wilsdorf,
    },
  ] as const;
  for (const spec of builders) {
    const building = world.buildings.find((candidate) => candidate.id === spec.id);
    if (!building) continue;
    const solid = createSink();
    const glazing = createSink();
    spec.decorate(building, solid, glazing, baseYFor(building, terrain), terrain);
    finishFabricLandmark(group, spec.name, [0, 0], solid, glazing, materials, spec.features, spec.evidence);
  }
}
