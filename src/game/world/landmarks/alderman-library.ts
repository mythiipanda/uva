import * as THREE from "three";
import type { Vec2, WorldBuilding } from "@/types/world";
import type { WorldMaterials } from "../../render/materials";
import { polygonCentroid, signedArea } from "../geo";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import { shannonFrameFromFootprint } from "../shannon-orientation";
import { buildShannonLandmark } from "./shannon";

export const ALDERMAN_LIBRARY_BUILDING_ID = "r4866579";
export const ALDERMAN_LIBRARY_LANDMARK_ID = "shannon-library";

/**
 * Committed nDSM/lidar roof-form evidence for relation 4866579. The values are
 * deliberately statistical ground-referenced measurements, not facade datum
 * dimensions: the extractor fits a class-2 ground plane around the large,
 * sloping, courtyard footprint and reports upper-surface heights relative to
 * that plane. They therefore constrain plausible massing bands but must not be
 * copied as a single building height.
 */
export const ALDERMAN_LIBRARY_ROOF_FORM_EVIDENCE = {
  sourceRegistryId: "UVA_ROOF_FORM_EVIDENCE_V1",
  artifactPath: "data/roof-form-evidence.v1.json",
  derivedFromSourceIds: ["USGS_VA_Central_D24_LAZ", "OPENSTREETMAP_OVERPASS_API"],
  status: "measured",
  confidence: 91,
  confidenceClass: "high",
  footprintAreaM2: 4345.48,
  packedOsmHeightMeters: 13.6,
  ground: {
    method: "class2-plane",
    referenceMetersNavd88: 165.941,
    sampleCount: 31241,
    rmseMeters: 2.263,
    slopeDegrees: 5.94,
  },
  heightsMetersAboveGroundReference: {
    q10: 14.02,
    q50: 17.563,
    q80: 19.905,
    q90: 20.938,
    q95: 21.751,
    q98: 22.98,
    max: 24.187,
    eave: 15.08,
    ridge: 21.75,
    peak: 22.98,
  },
  planeSummary: {
    extractedPlaneCount: 6,
    coverageFraction: 0.8878,
    unassignedFraction: 0.1122,
    weightedRmseMeters: 0.089,
    spatialRoughnessFraction: 0.054,
    formHint: "multi-plane",
  },
  pointEvidence: {
    insidePointCount: 91885,
    acceptedRoofPointCount: 88392,
    pointDensityPerM2: 21.145,
    surfaceCellSizeMeters: 0.75,
  },
  limitation: "geometric statistical evidence only; not a semantic roof classification, watertight roofplate, or facade-datum height",
} as const;

export const ALDERMAN_LIBRARY_MODEL_HEIGHT_BANDS = {
  historicMainRoofMeters: 11.7,
  northReadingRoomRoofMeters: 18.35,
  northParapetTopMeters: 19.12,
  roofMonitorTopMeters: 20.16,
} as const;

export interface AldermanLibraryProofView {
  id: string;
  note: string;
  x: number;
  z: number;
  targetX: number;
  targetZ: number;
}

interface AldermanFramePoint {
  x: number;
  z: number;
  u: number;
  v: number;
}

function footprintAreaMeters(footprint: readonly Vec2[]): number {
  return Math.abs(signedArea(footprint));
}

function xzToUv(frame: ReturnType<typeof shannonFrameFromFootprint>, x: number, z: number): [number, number] {
  return [x * frame.ux + z * frame.uz, x * frame.vx + z * frame.vz];
}

function aldermanFramePoint(building: WorldBuilding, u: number, v: number): AldermanFramePoint {
  const frame = shannonFrameFromFootprint(building.footprint);
  const [cx, cz] = polygonCentroid(building.footprint);
  return {
    x: cx + u * frame.ux + v * frame.vx,
    z: cz + u * frame.uz + v * frame.vz,
    u,
    v,
  };
}

function aldermanUvBounds(building: WorldBuilding): { minU: number; maxU: number; minV: number; maxV: number } {
  const frame = shannonFrameFromFootprint(building.footprint);
  const [cx, cz] = polygonCentroid(building.footprint);
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [x, z] of building.footprint) {
    const [u, v] = xzToUv(frame, x - cx, z - cz);
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  return { minU, maxU, minV, maxV };
}

/**
 * Fixed outdoor proof positions in the measured Alderman frame. The small
 * numeric standoffs are camera-composition derivations, not building evidence;
 * the script that consumes these views separately validates terrain stability
 * and collision freedom before accepting them.
 */
export function aldermanLibraryProofViews(building: WorldBuilding): AldermanLibraryProofView[] {
  const bounds = aldermanUvBounds(building);
  const centerU = (bounds.minU + bounds.maxU) / 2;
  const entryTarget = aldermanFramePoint(building, centerU + 1.5, bounds.maxV + 0.5);
  const southTarget = aldermanFramePoint(building, centerU, bounds.minV + 5.5);
  const mccormickTarget = aldermanFramePoint(building, bounds.maxU - 4.0, 12.0);
  const contextTarget = aldermanFramePoint(building, centerU - 4, 4);

  const lawnCamera = aldermanFramePoint(building, centerU + 1.0, bounds.minV - 19.0);
  const mccormickCamera = aldermanFramePoint(building, bounds.maxU + 18.0, bounds.maxV - 5.0);
  const clemonsCamera = aldermanFramePoint(building, bounds.minU - 6.0, bounds.minV - 9.0);
  const entryCamera = aldermanFramePoint(building, centerU + 21.675, bounds.maxV + 22.18);

  return [
    {
      id: "lawn-side-approach",
      note: "outdoor Lawn-side walking approach toward the south entrance, hillside plinth, pilaster/window rhythm, cornice, balustraded roofline, and roof monitor",
      x: lawnCamera.x,
      z: lawnCamera.z,
      targetX: southTarget.x,
      targetZ: southTarget.z,
    },
    {
      id: "mccormick-road-approach",
      note: "outdoor McCormick Road/University Avenue approach showing the measured east/north massing as a major academic landmark rather than background extrusion",
      x: mccormickCamera.x,
      z: mccormickCamera.z,
      targetX: mccormickTarget.x,
      targetZ: mccormickTarget.z,
    },
    {
      id: "clemons-central-academic-context",
      note: "outdoor Clemons/central-academic context view relating Alderman/Shannon to the neighboring library quadrangle and preserving walking-scale facade legibility",
      x: clemonsCamera.x,
      z: clemonsCamera.z,
      targetX: contextTarget.x,
      targetZ: contextTarget.z,
    },
    {
      id: "north-entry-walking-scale",
      note: "close outdoor walking-scale north entry composition with paired portals, stairs and rails, lower window rhythm, arched reading-room glass, and cornice",
      x: entryCamera.x,
      z: entryCamera.z,
      targetX: entryTarget.x,
      targetZ: entryTarget.z,
    },
  ];
}

function measuredEvidenceFor(building: WorldBuilding | undefined, terrain?: TerrainSampler) {
  const footprint = building?.footprint ?? [];
  return {
    osmFootprint: {
      sourceRegistryId: "OPENSTREETMAP_OVERPASS_API",
      buildingId: building?.id ?? ALDERMAN_LIBRARY_BUILDING_ID,
      relationId: 4866579,
      vertexCount: footprint.length,
      holeCount: building?.holes?.length ?? 0,
      areaM2: footprint.length >= 3 ? Number(footprintAreaMeters(footprint).toFixed(2)) : undefined,
      consumption: "exactly-once-through-landmarkId-linked-building",
      ordinaryExtrusionReplaced: true,
    },
    osmPackedHeight: {
      sourceRegistryId: "OPENSTREETMAP_OVERPASS_API",
      heightMeters: building?.height ?? ALDERMAN_LIBRARY_ROOF_FORM_EVIDENCE.packedOsmHeightMeters,
      levels: building?.levels ?? 4,
      limitation: "simple OSM/packed scalar retained as source evidence but not treated as the detailed roofscape height",
    },
    ndsmRoofForm: ALDERMAN_LIBRARY_ROOF_FORM_EVIDENCE,
    terrainPad: terrain && footprint.length >= 3 ? measureTerrainPad(terrain, footprint) : undefined,
  };
}

function derivedEvidenceFor() {
  return {
    massingBands: {
      ...ALDERMAN_LIBRARY_MODEL_HEIGHT_BANDS,
      basis: "bounded derivation from the measured multi-plane nDSM distribution, OSM four-level/13.6m scalar, and cited historic/renovation elevations; the sloping ground-reference plane prevents direct one-to-one facade-datum copying",
    },
    footprintFrame: "longest measured footprint edge establishes the u axis; positive v is the University Avenue/north entry front",
    entryComposition: "paired north portals, central stair, reading-room arcade, south plinth doors, side engaged orders, cornice/dentils, and parapet balustrades are derived from the cited Alderman historic-fabric and Shannon renovation evidence",
  };
}

function inferredEvidenceFor() {
  return {
    exactPortalSurroundDimensions: true,
    exactIndividualMuntinSpacing: true,
    exactHiddenRearFacadeRegistration: true,
    roofEquipmentMasses: true,
    note: "small portal, casing, muntin, rail, stair-cheek, and roof-equipment dimensions are restrained bounded inference; no invented ornament, dome, pediment, or copied photographic asset is introduced",
  };
}

export function attachAldermanLibraryEvidence(
  landmarkObject: THREE.Object3D,
  building: WorldBuilding | undefined,
  terrain?: TerrainSampler,
): void {
  landmarkObject.userData.aldermanLibrary = {
    legacyName: "Alderman Library",
    currentName: "Shannon Library",
    identityNote: "OSM relation 4866579 is the current Shannon Library, formerly Alderman Library; this lane treats Alderman as the measured historic identity without creating a duplicate building or landmark id.",
    measuredFootprintBuildingId: building?.id ?? ALDERMAN_LIBRARY_BUILDING_ID,
    consumptionContract: "measured OSM relation footprint consumed exactly once; ordinary extrusion suppressed by buildLandmarks consumedBuildingIds",
    evidenceSeparation: {
      measured: measuredEvidenceFor(building, terrain),
      derived: derivedEvidenceFor(),
      inferred: inferredEvidenceFor(),
    },
  };
  landmarkObject.userData.evidence = {
    ...(landmarkObject.userData.evidence as Record<string, unknown> | undefined),
    measuredHeightEvidence: {
      osmPackedHeightMeters: building?.height ?? ALDERMAN_LIBRARY_ROOF_FORM_EVIDENCE.packedOsmHeightMeters,
      ndsm: ALDERMAN_LIBRARY_ROOF_FORM_EVIDENCE,
      modelBands: ALDERMAN_LIBRARY_MODEL_HEIGHT_BANDS,
    },
  };
}

/**
 * Registers the measured Alderman/Shannon assembly through this lane's owned
 * evidence boundary while reusing the existing detailed measured-footprint
 * builder. The wrapper intentionally adds no duplicate shell: it binds the
 * already measured massing assembly to explicit OSM/nDSM/derived/inferred
 * evidence separation and exact-once consumption metadata.
 */
export function buildAldermanLibraryLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const before = group.children.length;
  buildShannonLandmark(group, position, building, materials, terrain);
  const child = group.children[group.children.length - 1];
  if (group.children.length > before && child instanceof THREE.Group) {
    attachAldermanLibraryEvidence(child, building, terrain);
  }
}
