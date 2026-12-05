import type * as THREE from "three";
import type { Vec2, WorldBuilding, WorldSnapshot } from "@/types/world";
import { BRICK, COLUMN_WHITE, CONCRETE, GLASS, ROOF_SLATE, STONE, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { createSink } from "../../render/merge";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import { MEASURED_BUILDING_HEIGHT_BY_ID } from "../measured-building-evidence";
import { pushOrientedBox, pushPrism } from "./classical";
import {
  facadeEdges,
  facadePoint,
  finishFabricLandmark,
  nearestEdge,
  projectAlong,
  pushArchedWindow,
  pushBalustrade,
  pushCorniceBand,
  pushFacadeBox,
  pushGlassGrid,
  pushOrientedPedimentFace,
  pushOrientedSteps,
  pushPortico,
  pushSashWindow,
  pushSimpleColumn,
  type FacadeEdge,
} from "./fabric";

export const COMMERCE_PRECINCT_BUILDING_IDS = {
  rouss: "w44528563",
  robertson: "w341343965",
  cobb: "w1290085119",
  shumway: "w1290085120",
} as const;

const COMMERCE_EVIDENCE_SOURCES = [
  "https://www.ramsa.com/expertise/project/mcintire-school-commerce",
  "https://www.glaveandholmes.com/projects/mcintire-school-of-commerce",
  "https://www.hartmancox.com/mcintire-school-of-commerce",
  "https://news.virginia.edu/content/mcintire-school-commerce-expansion-involves-blending-old-and-new",
  "https://experience.mcintire.virginia.edu/news/peek-into-mcintires-exciting-expansion/",
] as const;

type Sink = ReturnType<typeof createSink>;

function nearestLongEdge(edges: readonly FacadeEdge[], x: number, z: number, minimumLength = 5): FacadeEdge | undefined {
  return nearestEdge(edges.filter((edge) => edge.length >= minimumLength), x, z);
}

function baseYFor(building: WorldBuilding, terrain?: TerrainSampler): number {
  return terrain ? measureTerrainPad(terrain, building.footprint).base : 0;
}

function wallHeightFor(building: WorldBuilding): number {
  return MEASURED_BUILDING_HEIGHT_BY_ID.get(building.id)?.heightMeters ?? building.height;
}

function edgeGradeY(edge: FacadeEdge, fallbackY: number, terrain?: TerrainSampler, along = 0, outward = 0.65): number {
  if (!terrain) return fallbackY;
  const [x, z] = facadePoint(edge, along, outward);
  return terrain.sampleHeight(x, z);
}

function proudEdge(edge: FacadeEdge, outward: number): FacadeEdge {
  return { ...edge, x: edge.x + edge.nx * outward, z: edge.z + edge.nz * outward };
}

function decorateRouss(building: WorldBuilding, solid: Sink, glazing: Sink, baseY: number): void {
  const edges = facadeEdges(building.footprint);
  const front = nearestLongEdge(edges, -76.9, 300.8, 8);
  if (!front) return;
  const wallHeight = wallHeightFor(building);
  const usable = Math.min(front.length * 0.86, 15.5);

  pushFacadeBox(solid, front, 0, 0.0, usable, 0.16, baseY - 0.06, baseY + 0.48, STONE);
  pushCorniceBand(solid, front, 0, usable + 0.4, baseY + wallHeight - 0.48, COLUMN_WHITE);
  pushPortico(solid, glazing, front, 0, baseY + 0.48, 10.4, 2.85, wallHeight * 0.66, 4, COLUMN_WHITE, ROOF_SLATE, GLASS);
  pushOrientedSteps(solid, front, 0, 8.6, 2.4, 5, baseY, 0.48, STONE);

  for (const floorY of [baseY + 2.15, baseY + 5.45]) {
    for (const along of [-6.15, 6.15]) {
      pushSashWindow(solid, glazing, front, along, floorY, 1.08, 1.72, COLUMN_WHITE, GLASS);
    }
  }
  for (const along of [-usable / 2 + 0.35, usable / 2 - 0.35]) {
    pushFacadeBox(solid, front, along, 0.03, 0.34, 0.18, baseY + 0.48, baseY + wallHeight - 0.5, COLUMN_WHITE);
  }

  const northRange = nearestLongEdge(edges, -62.2, 265.6, 8);
  if (northRange) {
    const rangeWidth = Math.min(northRange.length * 0.78, 13.5);
    pushFacadeBox(solid, northRange, 0, 0, rangeWidth, 0.14, baseY - 0.05, baseY + 0.42, STONE);
    pushCorniceBand(solid, northRange, 0, rangeWidth, baseY + wallHeight - 0.48, COLUMN_WHITE);
    for (const floorY of [baseY + 2.05, baseY + 5.35]) {
      for (const along of [-4.1, 0, 4.1]) {
        pushSashWindow(solid, glazing, northRange, along, floorY, 1.02, 1.66, COLUMN_WHITE, GLASS);
      }
    }
  }
}

function decorateRobertsonEdge(
  solid: Sink,
  glazing: Sink,
  edge: FacadeEdge,
  baseY: number,
  wallHeight: number,
  terrain?: TerrainSampler,
): void {
  const usable = Math.min(edge.length * 0.78, 10.8);
  const bays = Math.max(2, Math.floor(usable / 3.8));
  const [outsideX, outsideZ] = facadePoint(edge, 0, 0.65);
  const gradeY = terrain ? terrain.sampleHeight(outsideX, outsideZ) : baseY;
  const lowerY = Math.min(gradeY, baseY);
  const downhillFacade = proudEdge(edge, 0.18);
  for (let bay = 0; bay < bays; bay += 1) {
    const along = -usable / 2 + ((bay + 0.5) / bays) * usable;
    pushArchedWindow(solid, glazing, downhillFacade, along, gradeY + 0.52, 1.52, 2.08, TRIM_WHITE, GLASS);
    pushSashWindow(solid, glazing, edge, along, baseY + 8.15, 1.08, 1.7, COLUMN_WHITE, GLASS);
  }

  const loggiaWidth = usable * 0.88;
  pushGlassGrid(solid, glazing, edge, 0, baseY + 4.05, loggiaWidth, 2.55, bays * 2, 1, COLUMN_WHITE, GLASS, 0.055);
  for (let column = 0; column <= bays; column += 1) {
    const along = -loggiaWidth / 2 + (loggiaWidth / bays) * column;
    const [x, z] = facadePoint(edge, along, 0.18);
    pushSimpleColumn(solid, x, z, baseY + 4.0, baseY + 6.85, 0.13, COLUMN_WHITE);
  }
  pushBalustrade(solid, edge, 0, loggiaWidth + 0.3, baseY + 6.95, 0.72, COLUMN_WHITE);
  pushCorniceBand(solid, edge, 0, usable + 0.25, baseY + wallHeight - 0.5, COLUMN_WHITE);
  pushFacadeBox(solid, edge, 0, 0.0, usable, 0.18, lowerY - 0.08, baseY + 0.42, BRICK);
  pushFacadeBox(solid, edge, 0, 0.0, usable + 0.16, 0.24, baseY + 0.38, baseY + 0.56, STONE);
}

function decorateRobertson(building: WorldBuilding, solid: Sink, glazing: Sink, baseY: number, terrain?: TerrainSampler): number {
  const edges = facadeEdges(building.footprint);
  const targets: readonly Vec2[] = [
    [-31.9, 267.6],
    [-12.8, 276.1],
    [-3.5, 282.1],
    [7.2, 284.4],
    [10.1, 292.9],
    [4.3, 303.2],
    [-4.0, 323.1],
    [-7.0, 334.7],
  ];
  const selected: FacadeEdge[] = [];
  for (const [x, z] of targets) {
    const edge = nearestLongEdge(edges, x, z, 8);
    if (edge && !selected.some((candidate) => candidate.index === edge.index)) selected.push(edge);
  }
  for (const edge of selected) decorateRobertsonEdge(solid, glazing, edge, baseY, wallHeightFor(building), terrain);

  const entrance = nearestLongEdge(edges, 1.4, 313.6, 4);
  if (entrance) {
    const entranceBase = terrain ? terrain.sampleHeight(1.4, 313.6) : baseY;
    const along = projectAlong(entrance, 1.4, 313.6);
    pushGlassGrid(solid, glazing, entrance, along, entranceBase + 0.35, 4.4, 2.65, 2, 1, STONE, GLASS, 0.07);
    pushFacadeBox(solid, entrance, along, 0.02, 5.1, 0.32, entranceBase + 3.0, entranceBase + 3.32, STONE);
    pushOrientedSteps(solid, entrance, along, 5.6, 1.8, 4, entranceBase, 0.34, CONCRETE);
  }
  return selected.length;
}

function decorateCobb(building: WorldBuilding, solid: Sink, glazing: Sink, baseY: number, terrain?: TerrainSampler): void {
  const edges = facadeEdges(building.footprint);
  const wallHeight = wallHeightFor(building);
  const wallTop = baseY + wallHeight;
  const front = nearestLongEdge(edges, 45.3, 328.8, 8);
  if (front) {
    const usable = Math.min(front.length * 0.86, 15.2);
    const gradeY = edgeGradeY(front, baseY, terrain);
    pushFacadeBox(solid, front, 0, 0, usable, 0.17, Math.min(gradeY, baseY) - 0.06, gradeY + 0.46, STONE);
    pushCorniceBand(solid, front, 0, usable + 0.3, wallTop - 0.5, COLUMN_WHITE);

    const colonnadeWidth = 8.4;
    const columnTop = gradeY + 9.25;
    pushGlassGrid(solid, glazing, front, 0, gradeY + 0.55, 3.6, 2.65, 2, 1, COLUMN_WHITE, GLASS, 0.065);
    pushFacadeBox(solid, front, 0, 0.02, colonnadeWidth + 0.55, 1.55, columnTop, columnTop + 0.42, COLUMN_WHITE);
    for (let column = 0; column < 4; column += 1) {
      const along = -colonnadeWidth * 0.36 + (colonnadeWidth * 0.72 / 3) * column;
      const [x, z] = facadePoint(front, along, 1.08);
      pushSimpleColumn(solid, x, z, gradeY + 0.34, columnTop, 0.19, COLUMN_WHITE);
    }
    pushOrientedSteps(solid, front, 0, 6.6, 1.9, 4, gradeY, 0.42, STONE);

    for (const along of [-5.35, -2.35, 2.35, 5.35]) {
      pushSashWindow(solid, glazing, front, along, gradeY + 0.28, 0.95, 0.78, COLUMN_WHITE, GLASS);
      pushSashWindow(solid, glazing, front, along, gradeY + 1.55, 1.12, 2.25, COLUMN_WHITE, GLASS);
      pushSashWindow(solid, glazing, front, along, gradeY + 5.1, 1.12, 2.18, COLUMN_WHITE, GLASS);
    }

    const [laylightX, laylightZ] = facadePoint(front, 0, -5.35);
    pushOrientedBox(solid, laylightX, laylightZ, front.tx, front.tz, 8.2, 4.3, wallTop + 1.58, wallTop + 1.78, COLUMN_WHITE);
    pushOrientedBox(glazing, laylightX, laylightZ, front.tx, front.tz, 7.5, 3.55, wallTop + 1.78, wallTop + 2.12, GLASS);
  }

  const gableEnd = nearestLongEdge(edges, 63.7, 347.6, 8);
  if (gableEnd) {
    const width = Math.min(gableEnd.length * 0.72, 10.4);
    pushCorniceBand(solid, gableEnd, 0, width, wallTop - 0.5, COLUMN_WHITE);
    pushOrientedPedimentFace(solid, gableEnd, 0, width, wallTop - 0.06, wallTop + 2.12, 0.1, COLUMN_WHITE);
    pushArchedWindow(solid, glazing, proudEdge(gableEnd, 0.13), 0, wallTop + 0.2, 1.12, 0.3, COLUMN_WHITE, GLASS);
  }

  for (const target of [[29.0, 325.8], [59.4, 338.0]] as const) {
    const edge = nearestLongEdge(edges, target[0], target[1], 8);
    if (!edge) continue;
    const usable = Math.min(edge.length * 0.76, 11.5);
    const gradeY = edgeGradeY(edge, baseY, terrain);
    pushCorniceBand(solid, edge, 0, usable, wallTop - 0.5, COLUMN_WHITE);
    for (const floorY of [gradeY + 1.5, gradeY + 5.05, baseY + 9.2]) {
      for (const along of [-3.2, 3.2]) {
        pushSashWindow(solid, glazing, edge, along, floorY, 1.0, floorY === baseY + 9.2 ? 1.55 : 1.95, COLUMN_WHITE, GLASS);
      }
    }
  }

  const courtyard = nearestLongEdge(edges, 38.8, 345.0, 20);
  if (courtyard) {
    const usable = Math.min(courtyard.length * 0.82, 38);
    const gradeY = edgeGradeY(courtyard, baseY, terrain);
    pushFacadeBox(solid, courtyard, 0, 0, usable, 0.15, Math.min(gradeY, baseY) - 0.06, gradeY + 0.44, STONE);
    pushCorniceBand(solid, courtyard, 0, usable, wallTop - 0.5, COLUMN_WHITE);
    for (let bay = 0; bay < 8; bay += 1) {
      const along = -usable / 2 + ((bay + 0.5) / 8) * usable;
      pushSashWindow(solid, glazing, courtyard, along, gradeY + 1.45, 1.1, 2.05, COLUMN_WHITE, GLASS);
      pushSashWindow(solid, glazing, courtyard, along, gradeY + 4.95, 1.1, 2.0, COLUMN_WHITE, GLASS);
    }
  }
}

function decorateShumway(building: WorldBuilding, solid: Sink, glazing: Sink, baseY: number, terrain?: TerrainSampler): { jpaBays: number; crescentSegments: number } {
  const edges = facadeEdges(building.footprint);
  const wallHeight = wallHeightFor(building);
  let jpaBays = 0;
  const front = nearestLongEdge(edges, 28.4, 386.9, 12);
  if (front) {
    const usable = Math.min(front.length * 0.78, 19.5);
    const gradeY = edgeGradeY(front, baseY, terrain);
    jpaBays = 5;
    pushFacadeBox(solid, front, 0, 0, usable + 0.6, 0.18, Math.min(gradeY, baseY) - 0.06, gradeY + 0.58, STONE);
    pushCorniceBand(solid, front, 0, usable + 0.7, baseY + wallHeight - 0.55, COLUMN_WHITE);
    for (let bay = 0; bay < jpaBays; bay += 1) {
      const along = -usable / 2 + ((bay + 0.5) / jpaBays) * usable;
      for (let floor = 0; floor < 4; floor += 1) {
        if (bay === 2 && floor < 3) continue;
        const centerY = gradeY + 1.78 + floor * 4.1;
        const height = floor === 3 ? 1.78 : 2.28;
        pushSashWindow(solid, glazing, front, along, centerY, 1.32, height, COLUMN_WHITE, GLASS);
      }
    }
    pushGlassGrid(solid, glazing, front, 0, gradeY + 3.18, 4.35, 7.35, 3, 2, COLUMN_WHITE, GLASS, 0.075);
    pushGlassGrid(solid, glazing, front, 0, gradeY + 0.28, 4.35, 2.85, 3, 1, STONE, GLASS, 0.075);
    pushFacadeBox(solid, front, 0, 0.03, 5.25, 0.46, gradeY + 3.12, gradeY + 3.48, STONE);
  }

  const crescentEdges = edges
    .filter((edge) => edge.length >= 2.5 && edge.length <= 8.5 && edge.x > 24 && edge.x < 45 && edge.z > 355 && edge.z < 367)
    .sort((a, b) => a.index - b.index);
  for (const edge of crescentEdges) {
    const width = edge.length * 0.94;
    const gradeY = edgeGradeY(edge, baseY, terrain);
    const baseOfGlass = gradeY + 0.28;
    const atriumHeight = Math.min(12.2, Math.max(6.8, baseY + wallHeight - gradeY - 0.7));
    pushGlassGrid(solid, glazing, edge, 0, baseOfGlass, width, atriumHeight, Math.max(1, Math.round(width / 2.1)), 3, TRIM_WHITE, GLASS, 0.065);
    pushFacadeBox(solid, edge, 0, 0.0, width + 0.12, 0.13, baseOfGlass + atriumHeight - 0.04, baseOfGlass + atriumHeight + 0.22, TRIM_WHITE);
  }

  const westEdge = nearestLongEdge(edges, 4.5, 361.1, 20);
  if (westEdge) {
    const usable = Math.min(westEdge.length * 0.72, 27);
    pushCorniceBand(solid, westEdge, 0, usable, baseY + wallHeight - 0.55, COLUMN_WHITE);
    for (let bay = 0; bay < 6; bay += 1) {
      const along = -usable / 2 + ((bay + 0.5) / 6) * usable;
      pushSashWindow(solid, glazing, westEdge, along, baseY + 11.0, 1.2, 2.15, COLUMN_WHITE, GLASS);
    }
  }
  return { jpaBays, crescentSegments: crescentEdges.length };
}

function decorateGradeTerraces(world: WorldSnapshot, solid: Sink, terrain?: TerrainSampler): number {
  let count = 0;
  for (const lineId of ["w341343968", "w341343974", "w339366938"]) {
    const line = world.lines.find((candidate) => candidate.id === lineId);
    if (!line || line.points.length < 2) continue;
    for (let index = 0; index < line.points.length - 1; index += 1) {
      const a = line.points[index]!;
      const b = line.points[index + 1]!;
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const length = Math.hypot(dx, dz);
      if (length < 2) continue;
      const tx = dx / length;
      const tz = dz / length;
      const nx = tz;
      const nz = -tx;
      const mx = (a[0] + b[0]) / 2 + nx * 1.35;
      const mz = (a[1] + b[1]) / 2 + nz * 1.35;
      const ground = terrain ? terrain.sampleHeight(mx, mz) : 0;
      pushOrientedBox(solid, mx, mz, tx, tz, length * 0.92, 0.46, ground - 0.34, ground + 0.7, BRICK);
      pushOrientedBox(solid, mx, mz, tx, tz, length * 0.98, 0.56, ground + 0.7, ground + 0.84, STONE);
      for (const end of [-1, 1]) {
        const px = mx + tx * end * length * 0.42;
        const pz = mz + tz * end * length * 0.42;
        pushOrientedBox(solid, px, pz, tx, tz, 0.66, 0.68, ground - 0.22, ground + 1.04, BRICK);
        pushPrism(solid, px, pz, 0.29, 0.16, ground + 1.04, ground + 1.38, 8, STONE, true, true);
      }
      count += 1;
    }
  }
  return count;
}

export function buildCommercePrecinctLandmark(
  group: THREE.Group,
  world: WorldSnapshot,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const solid = createSink();
  const glazing = createSink();
  const byId = new Map(world.buildings.map((building) => [building.id, building]));
  const rouss = byId.get(COMMERCE_PRECINCT_BUILDING_IDS.rouss);
  const robertson = byId.get(COMMERCE_PRECINCT_BUILDING_IDS.robertson);
  const cobb = byId.get(COMMERCE_PRECINCT_BUILDING_IDS.cobb);
  const shumway = byId.get(COMMERCE_PRECINCT_BUILDING_IDS.shumway);

  if (rouss) decorateRouss(rouss, solid, glazing, baseYFor(rouss, terrain));
  const robertsonEdges = robertson ? decorateRobertson(robertson, solid, glazing, baseYFor(robertson, terrain), terrain) : 0;
  if (cobb) decorateCobb(cobb, solid, glazing, baseYFor(cobb, terrain), terrain);
  const shumwayCounts = shumway
    ? decorateShumway(shumway, solid, glazing, baseYFor(shumway, terrain), terrain)
    : { jpaBays: 0, crescentSegments: 0 };
  const terraceWalls = decorateGradeTerraces(world, solid, terrain);
  if (solid.triangleCount === 0 && glazing.triangleCount === 0) return;

  finishFabricLandmark(group, "landmark-commerce-precinct", [0, 0], solid, glazing, materials, {
    roussTempleFrontPortico: true,
    roussMeasuredWallHeightMeters: MEASURED_BUILDING_HEIGHT_BY_ID.get(COMMERCE_PRECINCT_BUILDING_IDS.rouss)?.heightMeters ?? 0,
    robertsonArcadedLoggiaEdges: robertsonEdges,
    robertsonSingleScalarMeasuredHeightExempt: true,
    cobbPreservedHospitalDriveBar: true,
    cobbSolariumLaylight: true,
    cobbMeasuredWallHeightMeters: MEASURED_BUILDING_HEIGHT_BY_ID.get(COMMERCE_PRECINCT_BUILDING_IDS.cobb)?.heightMeters ?? 0,
    shumwayRectangularJpaBays: shumwayCounts.jpaBays,
    shumwayCrescentAtriumGlassSegments: shumwayCounts.crescentSegments,
    shumwayMeasuredWallHeightMeters: MEASURED_BUILDING_HEIGHT_BY_ID.get(COMMERCE_PRECINCT_BUILDING_IDS.shumway)?.heightMeters ?? 0,
    accessibleGradeTerraceWalls: terraceWalls,
    consumesBuildingFootprint: false,
  }, COMMERCE_EVIDENCE_SOURCES);
}
