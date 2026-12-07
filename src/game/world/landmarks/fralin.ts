import type * as THREE from "three";
import type { WorldBuilding } from "@/types/world";
import { BRICK_DARK, COLUMN_WHITE, LAMP_DARK, ROOF_DARK, ROOF_SLATE, STONE, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { createSink } from "../../render/merge";
import { pushBuildingArchitecture } from "../architecture-details";
import { pushHipRoof } from "../extrude";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import { pushFralinCircularWindow, pushFralinEntranceComposition, type FralinEntranceComposition } from "./fralin-entrance";
import { pushBeamBetween } from "./classical";
import {
  baseArchitecture,
  collectFacadeEdges,
  directionalEdge,
  facadePoint3,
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
  let flankingCircularWindows = 0;
  let eastWingTallSashWindows = 0;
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
    // The 1933 front elevation puts one tall multi-light sash on either side
    // of the arched portal, inside the projecting center bay. Keep them clear
    // of the two round windows immediately flanking the arch and give each a
    // restrained stone apron/panel rather than the former oversized openings
    // that spilled beyond the narrow OSM front edge.
    for (const along of [-3.55, 3.55]) {
      pushSashWindow(solid, glazing, front, along, 2.82, 1.34, 2.42);
      pushPanel(solid, front, along, 1.34, 1.62, 0.3, 0.105, STONE, 0.95);
      pushPanel(solid, front, along, 4.62, 1.58, 0.54, 0.082, COLUMN_WHITE, 0.94);
      pushPanel(solid, front, along, 4.62, 1.28, 0.28, 0.102, BRICK_DARK, 0.93);
    }

    // The flanking east wings in the same elevation each carry one round upper
    // window and a tall narrow lower sash/door rhythm. The OSM footprint breaks
    // those wings into separate east-facing wall segments, so apply the same
    // restrained bay evidence to the two longest parallel segments instead of
    // extrapolating a single flat facade across the chamfered plan.
    const flankingEastEdges = edges
      .filter((edge) => edge.index !== front.index && edge.length > 8 && edge.nx * front.nx + edge.nz * front.nz > 0.86)
      .sort((a, b) => b.length - a.length)
      .slice(0, 2);
    for (const edge of flankingEastEdges) {
      pushFralinCircularWindow(solid, glazing, edge, 0, 5.65, 0.58, 0.046);
      pushSashWindow(solid, glazing, edge, 0, 2.68, 1.02, 2.18);
      pushPanel(solid, edge, 0, 1.28, 1.34, 0.28, 0.105, STONE, 0.95);
      flankingCircularWindows += 1;
      eastWingTallSashWindows += 1;
    }

    // The blueprint labels wrought-iron rails at the entrance stair. Use only
    // simple dark rails and posts; no scrollwork is invented at this scale.
    pushOrientedSteps(solid, front, 0, 7.2, 3.05, 6, 0.62, STONE);
    for (const side of [-1, 1]) {
      pushBoxFrame(solid, front, side * 3.78, 0.45, 0.36, 2.5, 0, 0.43, STONE);
      const railInside = side * 3.08;
      const top = facadePoint3(front, railInside, 0.55, 1.02);
      const bottom = facadePoint3(front, railInside + side * 0.24, 2.92, 0.32);
      pushBeamBetween(solid, top, bottom, 0.055, LAMP_DARK);
      for (const fraction of [0.34, 0.68]) {
        const outward = 0.55 + (2.92 - 0.55) * fraction;
        const y = 1.02 + (0.32 - 1.02) * fraction;
        const postBase = facadePoint3(front, railInside + side * 0.24 * fraction, outward, Math.max(0.12, y - 0.68));
        const postTop = facadePoint3(front, railInside + side * 0.24 * fraction, outward, y);
        pushBeamBetween(solid, postBase, postTop, 0.045, LAMP_DARK);
      }
    }
  }

  finishLandmark(group, "landmark-fralin-museum", cx, cz, solid, glazing, materials, {
    neoclassicalEastFront: true,
    hippedSlateRoof: true,
    pedimentedEntranceBay: true,
    archedEntranceSurround: true,
    circularWindows: 2 + flankingCircularWindows,
    entrancePilasters: entranceComposition?.entrancePilasters ?? 0,
    facadeCornerPilasters: 2,
    flankingCircularWindows,
    eastWingTallSashWindows,
    entranceStairRails: 2,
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

