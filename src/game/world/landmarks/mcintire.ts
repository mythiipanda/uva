import type * as THREE from "three";
import type { WorldBuilding } from "@/types/world";
import { TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { createSink } from "../../render/merge";
import { pushBuildingArchitecture } from "../architecture-details";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import {
  MCINTIRE_STUCCO,
  MCINTIRE_STUCCO_DARK,
  STAGE_RECESS,
  baseArchitecture,
  collectFacadeEdges,
  directionalEdge,
  finishLandmark,
  localRing,
  pushBaseShell,
  pushBoxFrame,
  pushPanel,
} from "./central-academic";

export function buildMcIntireAmphitheatreLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const [cx, cz] = position;
  const ring = localRing(building, cx, cz, 46, 10, 0.5);
  const edges = collectFacadeEdges(ring);
  const wallHeight = 6.5;
  const pavilionHeight = building?.height ?? 8.3;
  const pad = terrain && building ? measureTerrainPad(terrain, building.footprint) : { skirtDepth: 1.8 };
  const solid = createSink();
  const glazing = createSink();
  pushBaseShell(solid, ring, wallHeight, Math.max(1.8, pad.skirtDepth), MCINTIRE_STUCCO, MCINTIRE_STUCCO_DARK);

  const stageFront = directionalEdge(edges, 0, -1);
  const detailed: WorldBuilding = {
    ...(building ?? {
      id: "w44528583",
      footprint: ring,
      height: pavilionHeight,
      kind: "landmark",
      roof: "flat",
      material: "concrete",
    }),
    footprint: ring,
    height: wallHeight,
    material: "concrete",
    architecture: {
      ...baseArchitecture("classical-academic", "blank", "none"),
      floorPitch: 3.1,
      bayPitch: 4.8,
    },
  };
  pushBuildingArchitecture(solid, glazing, detailed, ring, wallHeight, {
    skipEntrance: true,
    ...(stageFront ? { frontEdgeIndex: stageFront.index } : {}),
  });

  let recessedPanels = 0;
  for (const edge of edges) {
    if (edge.nz > -0.65 || edge.length < 5) continue;
    const count = Math.max(1, Math.floor(edge.length / 5.4));
    for (let index = 0; index < count; index += 1) {
      const along = (index - (count - 1) / 2) * Math.min(4.4, edge.length / Math.max(1, count));
      pushPanel(solid, edge, along, 3.55, 1.58, 5.15, 0.045, MCINTIRE_STUCCO_DARK, 0.9);
      pushPanel(solid, edge, along, 3.47, 1.18, 4.72, 0.078, STAGE_RECESS, 0.82);
      pushPanel(solid, edge, along, 6.12, 1.7, 0.18, 0.096, TRIM_WHITE, 0.92);
      recessedPanels += 1;
    }
  }

  if (stageFront) {
    let minU = Infinity;
    let maxU = -Infinity;
    for (const [x, z] of ring) {
      const u = (x - stageFront.x) * stageFront.tx + (z - stageFront.z) * stageFront.tz;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
    }
    const depth = 8.2;
    for (const along of [minU + 3.55, maxU - 3.55]) {
      pushBoxFrame(solid, stageFront, along, -depth, 7.1, depth, wallHeight - 0.04, pavilionHeight, MCINTIRE_STUCCO);
      pushBoxFrame(solid, stageFront, along, -depth - 0.05, 7.45, depth + 0.16, pavilionHeight - 0.02, pavilionHeight + 0.18, TRIM_WHITE);
      for (const side of [-1, 1]) {
        pushBoxFrame(solid, stageFront, along + side * 3.18, 0.02, 0.36, 0.26, 0.45, pavilionHeight - 0.18, MCINTIRE_STUCCO_DARK, false);
      }
    }
  }

  finishLandmark(group, "landmark-mcintire-amphitheatre", cx, cz, solid, glazing, materials, {
    classicalSkeneWall: true,
    steppedSkeneEndPavilions: 2,
    stageFacingRecessedPanels: recessedPanels,
    blankOpenAirStageStructure: true,
    inventedFenestration: false,
    measuredFacade: false,
  }, [
    "https://explore.lib.virginia.edu/items/show/136",
    "https://explore.lib.virginia.edu/files/original/iv-11_000003490_0003_ae00977eb7.jpg",
    "https://uvamagazine.org/photos/mcintire_amphitheatre",
    "https://theatreconsultants.org/downloads/challenge-2021/UVA-ASTC-Final-Presentation-2021-sml.pdf",
  ]);
}
