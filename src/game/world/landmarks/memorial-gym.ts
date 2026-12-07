import type * as THREE from "three";
import type { Vec2, WorldBuilding } from "@/types/world";
import { BRICK, COLUMN_WHITE, ROOF_DARK, ROOF_SLATE, STONE, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { createSink } from "../../render/merge";
import { pushBuildingArchitecture } from "../architecture-details";
import { pushHipRoof } from "../extrude";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import {
  WINDOW_DARK,
  baseArchitecture,
  collectFacadeEdges,
  directionalEdge,
  facadePoint,
  finishLandmark,
  localRing,
  pushArchedWindow,
  pushBaseShell,
  pushBoxFrame,
  pushOrientedPediment,
  pushOrientedSteps,
  pushPanel,
  pushSashWindow,
  type FacadeFrame,
} from "./central-academic";

export function buildMemorialGymnasiumLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const [cx, cz] = position;
  const ring = localRing(building, cx, cz, 34, 94, 0.5);
  const edges = collectFacadeEdges(ring);
  const wingHeight = 9.25;
  const centralHeight = 14.15;
  const pad = terrain && building ? measureTerrainPad(terrain, building.footprint) : { skirtDepth: 1.8 };
  const solid = createSink();
  const glazing = createSink();
  pushBaseShell(solid, ring, wingHeight, Math.max(1.8, pad.skirtDepth));

  const east = directionalEdge(edges, 1, 0) ?? edges.reduce((best, edge) => (edge.length > (best?.length ?? -1) ? edge : best), undefined as FacadeFrame | undefined);
  const detailed: WorldBuilding = {
    ...(building ?? {
      id: "w44528512",
      footprint: ring,
      height: centralHeight,
      kind: "landmark",
      roof: "custom",
      material: "brick",
    }),
    footprint: ring,
    height: wingHeight,
    architecture: {
      ...baseArchitecture("classical-academic", "blank", "none"),
      floorPitch: 3.35,
      bayPitch: 5.6,
    },
  };
  pushBuildingArchitecture(solid, glazing, detailed, ring, wingHeight, {
    skipEntrance: true,
    ...(east ? { frontEdgeIndex: east.index } : {}),
  });

  let archedWindows = 0;
  let sashWindows = 0;
  if (east) {
    const depth = 31;
    pushBoxFrame(solid, east, 0, -depth, 56, depth, wingHeight - 0.05, centralHeight, BRICK);
    const [roofCx, roofCz] = facadePoint(east, 0, -depth / 2);
    const roofRing: Vec2[] = [
      [roofCx - east.tx * 28 - east.nx * depth / 2, roofCz - east.tz * 28 - east.nz * depth / 2],
      [roofCx + east.tx * 28 - east.nx * depth / 2, roofCz + east.tz * 28 - east.nz * depth / 2],
      [roofCx + east.tx * 28 + east.nx * depth / 2, roofCz + east.tz * 28 + east.nz * depth / 2],
      [roofCx - east.tx * 28 + east.nx * depth / 2, roofCz - east.tz * 28 + east.nz * depth / 2],
    ];
    pushHipRoof(solid, roofRing, centralHeight, 1.75, ROOF_SLATE, ROOF_DARK);

    for (const along of [-27.5, -16.5, -5.5, 5.5, 16.5, 27.5]) {
      pushBoxFrame(solid, east, along, 0.02, 1.08, 0.52, 0.38, 12.15, COLUMN_WHITE);
      pushBoxFrame(solid, east, along, 0.0, 1.46, 0.62, 11.62, 12.22, TRIM_WHITE);
      pushBoxFrame(solid, east, along, 0.0, 1.32, 0.6, 0.34, 0.88, STONE);
    }

    for (const along of [-22, -11, 0, 11, 22]) {
      pushArchedWindow(solid, glazing, east, along, 3.25, 8.15, 5.9);
      // The 1922 east elevation is not five floor-to-ceiling glass walls: the
      // lower arch zone is masonry/paneled work with the glazed gymnasium sash
      // rising above a strong impost line. Cover only the lower glazing layer;
      // the upper multi-pane arch remains visible.
      pushPanel(solid, east, along, 4.58, 7.35, 2.54, 0.112, BRICK, 0.93);
      pushPanel(solid, east, along, 4.52, 2.08, 1.78, 0.128, WINDOW_DARK, 0.68);
      pushPanel(solid, east, along, 5.91, 7.72, 0.15, 0.142, STONE, 0.96);
      pushOrientedPediment(solid, east, along, 9.3, 12.35, 14.2, 0.18, TRIM_WHITE);
      pushPanel(solid, east, along, 1.75, 2.0, 2.3, 0.12, WINDOW_DARK, 0.7);
      archedWindows += 1;
    }
    pushPanel(solid, east, 0, 1.58, 2.15, 2.5, 0.14, WINDOW_DARK, 0.66);
    pushOrientedSteps(solid, east, 0, 5.4, 1.7, 4, 0.38, STONE);

    for (const side of [-1, 1]) {
      for (const along of [32.5, 37.5, 42.5]) {
        for (const centerY of [2.55, 6.25]) {
          pushSashWindow(solid, glazing, east, side * along, centerY, 0.92, 1.38);
          sashWindows += 1;
        }
      }
    }
  }

  finishLandmark(group, "landmark-memorial-gymnasium", cx, cz, solid, glazing, materials, {
    eastNamelessFieldFacade: true,
    giantEngagedColumnBays: 5,
    archedWindows,
    pedimentedBays: 5,
    archedWindowLowerMasonryPanels: archedWindows,
    archedWindowImpostLines: archedWindows,
    wingSashWindows: sashWindows,
    slateRoofscape: true,
    measuredFacade: false,
  }, [
    "https://explore.lib.virginia.edu/items/show/200",
    "https://explore.lib.virginia.edu/items/show/335",
    "https://explore.lib.virginia.edu/files/original/000002992_0001_f03bccce4d.jpg",
    "https://explore.lib.virginia.edu/files/original/000002993_0001_83855f541f.jpg",
  ]);
}

