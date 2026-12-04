import type * as THREE from "three";
import type { WorldBuilding, WorldSnapshot } from "@/types/world";
import { BRICK_DARK, CONCRETE, GLASS, ROOF_SLATE, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { createSink } from "../../render/merge";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import {
  facadeEdges,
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

    for (const facade of edges) {
      if (facade.length < 8) continue;
      const bandWidth = facade.length * 0.92;
      pushPanel(solid, facade, 0, baseY + height - 2.08, bandWidth, 2.15, 0.018, TRIM_WHITE, 0.94);
      pushPanel(solid, facade, 0, baseY + height - 0.42, bandWidth + 1.2, 0.34, 0.08, TRIM_WHITE, 0.99);
      pushPanel(solid, facade, 0, baseY + 3.18, bandWidth, 0.14, 0.06, TRIM_WHITE, 0.98);
      pushFacadeBox(solid, facade, 0, 0.0, bandWidth, 0.14, baseY - 0.08, baseY + 0.38, CONCRETE);
    }

    pushPanel(glazing, edge, along, baseY + 1.58, 5.4, 2.45, 0.07, GLASS, 0.9);
    pushPanel(solid, edge, along, baseY + 1.58, 0.08, 2.45, 0.11, TRIM_WHITE, 1.0);
    for (const side of [-1, 1]) {
      pushFacadeBox(solid, edge, along + side * 3.05, 0.02, 0.52, 0.52, baseY - 0.04, baseY + 3.35, BRICK_DARK);
      pushPanel(solid, edge, along + side * 1.8, baseY + 1.58, 0.075, 2.45, 0.11, TRIM_WHITE, 1.0);
    }
    pushFacadeBox(solid, edge, along, 0.06, 7.1, 1.7, baseY + 3.2, baseY + 3.5, ROOF_SLATE);
    pushFacadeBox(solid, edge, along, 0.0, 7.6, 0.28, baseY - 0.08, baseY + 0.24, CONCRETE);
    pushOrientedSteps(solid, edge, along, 7.8, 2.2, 4, baseY, 0.2, CONCRETE);
    entryCanopies += 1;

    for (const side of [-1, 1]) {
      const glassAlong = along + side * Math.min(7.2, edge.length * 0.22);
      if (Math.abs(glassAlong) < edge.length / 2 - 3) {
        pushPanel(glazing, edge, glassAlong, baseY + 1.85, 4.9, 2.25, 0.07, GLASS, 0.91);
        pushPanel(solid, edge, glassAlong, baseY + 1.85, 0.09, 2.4, 0.11, TRIM_WHITE, 1.0);
        for (const offset of [-1.6, 1.6]) pushPanel(solid, edge, glassAlong + offset, baseY + 1.85, 0.07, 2.35, 0.11, TRIM_WHITE, 1.0);
        commonsStorefronts += 1;
      }
    }

    const towerAlong = (along < 0 ? 1 : -1) * (edge.length / 2 - 1.35);
    const towerHeight = Math.min(height * 0.72, 12.4);
    pushPanel(glazing, edge, towerAlong, baseY + 1.0 + towerHeight / 2, 2.25, towerHeight, 0.075, GLASS, 0.9);
    pushPanel(solid, edge, towerAlong - 1.18, baseY + 1.0 + towerHeight / 2, 0.14, towerHeight + 0.3, 0.1, TRIM_WHITE, 1.0);
    pushPanel(solid, edge, towerAlong + 1.18, baseY + 1.0 + towerHeight / 2, 0.14, towerHeight + 0.3, 0.1, TRIM_WHITE, 1.0);
    for (let floor = 1; floor <= 4; floor += 1) {
      pushPanel(solid, edge, towerAlong, baseY + 1.0 + (towerHeight / 4) * floor, 2.5, 0.11, 0.1, TRIM_WHITE, 1.0);
    }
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
      glazedCornerStairTowers: true,
      paleUpperFloorBands: true,
      deepEaveFascias: true,
      consumesBuildingFootprint: false,
      detailedBuildingIds: detailedBuildingIds.join(","),
    },
    ALDERMAN_EVIDENCE,
  );
}
