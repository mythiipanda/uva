import type * as THREE from "three";
import type { WorldBuilding } from "@/types/world";
import { BRICK_DARK, COLUMN_WHITE, ROOF_DARK, ROOF_SLATE, STONE, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { createSink } from "../../render/merge";
import { pushBuildingArchitecture } from "../architecture-details";
import { pushHipRoof } from "../extrude";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import { pushFralinEntranceComposition, type FralinEntranceComposition } from "./fralin-entrance";
import {
  baseArchitecture,
  collectFacadeEdges,
  directionalEdge,
  finishLandmark,
  localRing,
  projectedRoofRing,
  pushBaseShell,
  pushBoxFrame,
  pushOrientedPediment,
  pushPanel,
  pushOrientedSteps,
  pushSashWindow,
} from "./central-academic";

export function buildFralinMuseumLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const [cx, cz] = position;
  const ring = localRing(building, cx, cz, 30, 32, 0.5);
  const edges = collectFacadeEdges(ring);
  const wallHeight = 9.05;
  const pad = terrain && building ? measureTerrainPad(terrain, building.footprint) : { skirtDepth: 1.8 };
  const solid = createSink();
  const glazing = createSink();
  pushBaseShell(solid, ring, wallHeight, Math.max(1.8, pad.skirtDepth));

  const front = directionalEdge(edges, 1, 0.2) ?? directionalEdge(edges, 1, 0);
  const detailed: WorldBuilding = {
    ...(building ?? {
      id: "w44528133",
      footprint: ring,
      height: wallHeight,
      kind: "landmark",
      roof: "hipped",
      material: "brick",
    }),
    footprint: ring,
    height: wallHeight,
    roof: "hipped",
    material: "brick",
    architecture: {
      ...baseArchitecture("classical-academic", "punched", "none"),
      floorPitch: 3.65,
      bayPitch: 3.4,
      windowWidth: 1.05,
      windowHeight: 1.75,
    },
  };
  pushBuildingArchitecture(solid, glazing, detailed, ring, wallHeight, {
    skipEntrance: true,
    ...(front ? { frontEdgeIndex: front.index } : {}),
  });

  let entranceComposition: FralinEntranceComposition | undefined;
  if (front) {
    const roof = projectedRoofRing(ring, front, 1.15);
    pushHipRoof(solid, roof.ring, wallHeight + 0.02, 2.35, ROOF_SLATE, ROOF_DARK);

    entranceComposition = pushFralinEntranceComposition(solid, glazing, front);
    // Campbell/Taylor's east elevation is held together by a shallow but
    // continuous classical order: corner pilasters, a belt course at the upper
    // sash line, and a strong entablature under the pediment. The baseline
    // already had the correct portal arch; these restrained horizontal and
    // vertical depth breaks keep the flanking brick wall from reading as one
    // oversized blank box in the close arrival view.
    const orderWidth = Math.min(front.length - 1.2, 25.8);
    for (const side of [-1, 1]) {
      const along = side * (orderWidth / 2 - 0.45);
      pushBoxFrame(solid, front, along, 0.02, 0.52, 0.24, 0.55, 7.52, BRICK_DARK, false);
      pushBoxFrame(solid, front, along, 0.04, 0.7, 0.3, 0.42, 0.72, STONE);
      pushBoxFrame(solid, front, along, 0.04, 0.72, 0.3, 7.28, 7.58, COLUMN_WHITE);
    }
    pushPanel(solid, front, 0, 2.86, orderWidth, 0.13, 0.075, STONE, 0.94);
    pushPanel(solid, front, 0, 7.48, orderWidth, 0.26, 0.08, COLUMN_WHITE, 0.97);
    pushPanel(solid, front, 0, 7.78, orderWidth + 0.28, 0.18, 0.1, TRIM_WHITE, 0.98);
    pushOrientedPediment(solid, front, 0, 7.9, 7.72, 9.58, 1.15, COLUMN_WHITE);
    for (const along of [-5.2, 5.2]) {
      pushSashWindow(solid, glazing, front, along, 2.88, 1.72, 3.05);
    }
    pushOrientedSteps(solid, front, 0, 6.9, 2.45, 5, 0.62, STONE);
  }

  finishLandmark(group, "landmark-fralin-museum", cx, cz, solid, glazing, materials, {
    neoclassicalEastFront: true,
    hippedSlateRoof: true,
    pedimentedEntranceBay: true,
    archedEntranceSurround: true,
    circularWindows: 3,
    entrancePilasters: entranceComposition?.entrancePilasters ?? 0,
    facadeCornerPilasters: 2,
    continuousBeltCourse: true,
    continuousEntablature: true,
    projectedCircularWindows: entranceComposition?.projectedCircularWindows ?? 0,
    portalRecessDepthMeters: entranceComposition?.portalRecessDepth ?? 0,
    measuredFacade: false,
  }, [
    "https://explore.lib.virginia.edu/exhibits/show/architecture-after-jefferson/item/341",
    "https://explore.lib.virginia.edu/files/original/000002985_0001_2037f0c37d.jpg",
  ]);
}

