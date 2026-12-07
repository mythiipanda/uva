import type * as THREE from "three";
import type { Vec2, WorldBuilding } from "@/types/world";
import { BRICK, BRONZE, COLUMN_WHITE, ROOF_DARK, ROOF_SLATE, STONE, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { createSink } from "../../render/merge";
import { pushBuildingArchitecture } from "../architecture-details";
import { pushHipRoof } from "../extrude";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import {
  MEMGYM_GLASS,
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
  type Sink,
} from "./central-academic";


function pushLowerGymWindow(
  solid: Sink,
  glazing: Sink,
  frame: FacadeFrame,
  along: number,
): void {
  // The lower half of each non-entrance arch is a tall, subdivided gymnasium
  // sash set into the masonry panel, not a single black plate. The drawing
  // labels this zone as lattice/sash work; proportions here are derived from
  // the five equal arch bays rather than surveyed individual windows.
  pushPanel(solid, frame, along, 2.92, 1.16, 3.52, 0.142, TRIM_WHITE, 0.94);
  pushPanel(glazing, frame, along, 2.92, 0.88, 3.22, 0.166, MEMGYM_GLASS, 0.92);
  pushPanel(solid, frame, along, 2.92, 0.052, 3.12, 0.19, TRIM_WHITE, 0.98);
  for (const fraction of [-0.24, 0.08, 0.38]) {
    pushPanel(solid, frame, along, 2.92 + fraction * 3.22, 0.88, 0.048, 0.192, TRIM_WHITE, 0.98);
  }
  pushPanel(solid, frame, along, 1.04, 1.34, 0.16, 0.19, STONE, 0.96);
}

function pushCentralGymDoors(
  solid: Sink,
  glazing: Sink,
  frame: FacadeFrame,
  along: number,
): void {
  // Blair's east elevation puts the only principal grade entrance in the
  // center arch: paired dark doors below a glazed transom, flanked by the
  // same narrow sash rhythm as the other bays.
  pushPanel(solid, frame, along, 2.02, 1.82, 2.72, 0.148, COLUMN_WHITE, 0.95);
  pushPanel(solid, frame, along, 1.96, 1.48, 2.38, 0.172, BRONZE, 0.94);
  for (const side of [-1, 1]) {
    pushPanel(glazing, frame, along + side * 0.35, 2.18, 0.54, 1.42, 0.196, MEMGYM_GLASS, 0.9);
    pushPanel(solid, frame, along + side * 0.35, 1.22, 0.54, 0.54, 0.2, BRONZE, 1.0);
  }
  pushPanel(solid, frame, along, 1.98, 0.07, 2.38, 0.215, COLUMN_WHITE, 1.0);
  pushPanel(glazing, frame, along, 3.74, 1.5, 0.82, 0.188, MEMGYM_GLASS, 0.9);
  for (const offset of [-0.5, 0, 0.5]) {
    pushPanel(solid, frame, along + offset, 3.74, 0.052, 0.82, 0.212, COLUMN_WHITE, 1.0);
  }
  pushPanel(solid, frame, along, 3.32, 1.52, 0.075, 0.214, COLUMN_WHITE, 1.0);
  pushPanel(solid, frame, along, 0.56, 2.16, 0.2, 0.18, STONE, 0.96);
}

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
      if (along === 0) {
        pushCentralGymDoors(solid, glazing, east, along);
        for (const offset of [-2.18, 2.18]) {
          pushLowerGymWindow(solid, glazing, east, along + offset);
        }
      } else {
        for (const offset of [-2.18, 0, 2.18]) {
          pushLowerGymWindow(solid, glazing, east, along + offset);
        }
      }
      pushPanel(solid, east, along, 5.91, 7.72, 0.15, 0.142, STONE, 0.96);
      pushOrientedPediment(solid, east, along, 9.3, 12.35, 14.2, 0.18, TRIM_WHITE);
      archedWindows += 1;
    }
    pushOrientedSteps(solid, east, 0, 6.55, 2.25, 5, 0.42, STONE);
    pushBoxFrame(solid, east, 0, 0.04, 7.1, 0.28, 0.38, 0.62, STONE);

    for (const side of [-1, 1]) {
      for (const along of [32.5, 37.5, 42.5]) {
        for (const centerY of [1.75, 4.35, 6.95]) {
          pushSashWindow(solid, glazing, east, side * along, centerY, 0.82, 1.24);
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
    subdividedLowerGymSashBays: 4,
    centralArchedEntrance: true,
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

