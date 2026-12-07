import type * as THREE from "three";
import type { Vec2, WorldBuilding, WorldSnapshot } from "@/types/world";
import { BRICK, BRICK_DARK, GLASS, STONE, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { createSink } from "../../render/merge";
import { pushExtrudedWalls, pushHipRoof, pushPolygonCap } from "../extrude";
import { polygonCentroid } from "../geo";
import { MEASURED_BUILDING_HEIGHT_BY_ID } from "../measured-building-evidence";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import {
  clamp,
  collectFacadeEdges,
  finishLandmark,
  localRing,
  pushBoxFrame,
  pushOrientedPediment,
  pushPanel,
  pushSashWindow,
  type FacadeFrame,
  type Sink,
} from "./central-academic";

export const MCINTIRE_ACADEMIC_COURT_BUILDING_IDS = Object.freeze({
  bryan: "w339366926",
  cocke: "w339366927",
  minor: "w44528476",
} as const);

export const MCINTIRE_ACADEMIC_COURT_ORDERED_IDS = Object.freeze([
  MCINTIRE_ACADEMIC_COURT_BUILDING_IDS.bryan,
  MCINTIRE_ACADEMIC_COURT_BUILDING_IDS.cocke,
  MCINTIRE_ACADEMIC_COURT_BUILDING_IDS.minor,
] as const);

const SLATE_ROOF = 0x3f4850;
const RECESSED_DARK = 0x172026;
const BASEMENT_STONE = 0x9b9688;
const BRICK_SHADOW = 0x5f3129;
const STUCCO_WHITE = 0xd8d3c5;
const MCINTIRE_TARGET_FALLBACK: readonly [number, number] = [-214.30052491724575, 241.07662922217685];

interface BuildingSpec {
  id: string;
  landmarkName: string;
  evidenceLabel: string;
  measuredHeight: number | undefined;
  fallbackHeight: number;
}

const SPECS: readonly BuildingSpec[] = [
  {
    id: MCINTIRE_ACADEMIC_COURT_BUILDING_IDS.bryan,
    landmarkName: "landmark-bryan-hall-court-edge",
    evidenceLabel: "Bryan Hall",
    measuredHeight: MEASURED_BUILDING_HEIGHT_BY_ID.get(MCINTIRE_ACADEMIC_COURT_BUILDING_IDS.bryan)?.heightMeters,
    fallbackHeight: 13.7,
  },
  {
    id: MCINTIRE_ACADEMIC_COURT_BUILDING_IDS.cocke,
    landmarkName: "landmark-cocke-hall-court-edge",
    evidenceLabel: "Cocke Hall",
    measuredHeight: MEASURED_BUILDING_HEIGHT_BY_ID.get(MCINTIRE_ACADEMIC_COURT_BUILDING_IDS.cocke)?.heightMeters,
    fallbackHeight: 10.3,
  },
  {
    id: MCINTIRE_ACADEMIC_COURT_BUILDING_IDS.minor,
    landmarkName: "landmark-minor-hall-court-edge",
    evidenceLabel: "Minor Hall",
    measuredHeight: undefined,
    fallbackHeight: 8.3,
  },
];

function normalizedDirection(fromX: number, fromZ: number, toX: number, toZ: number): [number, number] {
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  const length = Math.hypot(dx, dz) || 1;
  return [dx / length, dz / length];
}

function courtFacingEdges(ring: readonly Vec2[], direction: readonly [number, number], minimumLength = 4.2): FacadeFrame[] {
  return collectFacadeEdges(ring)
    .filter((edge) => edge.length >= minimumLength && edge.nx * direction[0] + edge.nz * direction[1] > 0.55)
    .sort((a, b) => b.length - a.length);
}

function bayCenters(length: number, count: number, margin: number): number[] {
  const usable = Math.max(0, length - margin * 2);
  const start = -usable / 2;
  if (count <= 1) return [0];
  return Array.from({ length: count }, (_, index) => start + (usable * (index + 0.5)) / count);
}

function baySpacingCenters(length: number, spacing: number, margin: number, maximum: number): number[] {
  const count = clamp(Math.floor((length - margin * 2) / spacing), 1, maximum);
  return bayCenters(length, count, margin);
}

function pushFacadeBand(
  sink: Sink,
  frame: FacadeFrame,
  y0: number,
  y1: number,
  depth: number,
  hex: number,
  widthScale = 0.98,
): void {
  pushBoxFrame(sink, frame, 0, 0.015, frame.length * widthScale, depth, y0, y1, hex, false);
}

function pushConnectorSeams(solid: Sink, edges: readonly FacadeFrame[], y0: number, y1: number): number {
  let seams = 0;
  for (const edge of edges.slice(0, 4)) {
    if (edge.length < 9) continue;
    for (const side of [-1, 1]) {
      const along = side * (edge.length / 2 - 0.42);
      pushPanel(solid, edge, along, (y0 + y1) / 2, 0.16, y1 - y0, 0.062, BRICK_SHADOW, 0.82);
      seams += 1;
    }
  }
  return seams;
}

function decorateCockeCourtFacade(
  solid: Sink,
  glazing: Sink,
  edges: readonly FacadeFrame[],
  measuredHeight: number,
): { sashWindows: number; pilasters: number; pedimentedEnds: number; connectorSeams: number } {
  let sashWindows = 0;
  let pilasters = 0;
  let pedimentedEnds = 0;

  for (const [edgeIndex, edge] of edges.slice(0, 4).entries()) {
    const centers = baySpacingCenters(edge.length, edgeIndex === 0 ? 4.1 : 4.8, 1.8, edgeIndex === 0 ? 6 : 4);
    for (const along of centers) {
      pushSashWindow(solid, glazing, edge, along, 5.55, 1.18, 4.45);
      sashWindows += 1;
    }

    // Raised stone basement lights remain small and regular below the piano nobile.
    for (const along of centers) {
      pushPanel(solid, edge, along, 1.18, 1.18, 0.82, 0.052, STONE, 0.95);
      pushPanel(glazing, edge, along, 1.18, 0.76, 0.48, 0.074, RECESSED_DARK, 0.92);
    }

    // White classical pilasters sit between the tall sash rhythm, not at a stock grid.
    const pilasterStops = bayCenters(edge.length, centers.length + 1, 1.2);
    for (const along of pilasterStops) {
      pushBoxFrame(solid, edge, along, 0.035, 0.38, 0.25, 2.18, 8.95, TRIM_WHITE, false);
      pilasters += 1;
    }

    pushFacadeBand(solid, edge, 2.12, 2.38, 0.26, STONE);
    pushFacadeBand(solid, edge, 8.82, 9.46, 0.42, TRIM_WHITE);

    // Cocke's photographed end composition is pedimented. Keep the pediments
    // restrained and terminate the main classical order at the measured peak.
    if (edgeIndex === 0 && edge.length > 10.5) {
      for (const side of [-1, 1]) {
        const width = Math.min(6.2, edge.length * 0.38);
        const along = side * (edge.length / 2 - width / 2 - 0.45);
        pushBoxFrame(solid, edge, along, 0.0, width, 0.42, -0.18, 9.42, BRICK, true);
        pushOrientedPediment(solid, edge, along, width + 0.55, 9.43, measuredHeight - 0.1, 0.27, TRIM_WHITE);
        pedimentedEnds += 1;
      }
    }
  }

  return {
    sashWindows,
    pilasters,
    pedimentedEnds,
    connectorSeams: pushConnectorSeams(solid, edges, 0.25, 8.7),
  };
}

function decorateBryanCourtFacade(
  solid: Sink,
  glazing: Sink,
  edges: readonly FacadeFrame[],
  measuredHeight: number,
): { arcadeBays: number; squareOpenings: number; rooftopMonitors: number; connectorSeams: number } {
  let arcadeBays = 0;
  let squareOpenings = 0;
  let rooftopMonitors = 0;

  for (const [edgeIndex, edge] of edges.slice(0, 5).entries()) {
    const bayCount = clamp(Math.floor((edge.length - 2.0) / 4.7), 1, edgeIndex === 0 ? 7 : 4);
    const centers = bayCenters(edge.length, bayCount, 1.35);
    const spacing = bayCount > 1 ? Math.abs(centers[1]! - centers[0]!) : 4.7;

    // White stoa/arcade: a continuous pale two-tier court screen first, then
    // dark recessed bays, lattice, white pylons, and continuous beams.
    pushPanel(solid, edge, 0, 4.05, edge.length * 0.98, 8.1, 0.032, STUCCO_WHITE, 0.97);
    for (const along of centers) {
      const openingWidth = Math.min(2.78, spacing - 1.08);
      pushPanel(solid, edge, along, 2.42, Math.min(3.45, spacing - 0.72), 4.45, 0.052, STUCCO_WHITE, 0.95);
      pushPanel(glazing, edge, along, 2.28, openingWidth, 3.78, 0.082, RECESSED_DARK, 0.92);
      // The Commons court view reads the lower stoa as a white-framed lattice
      // rather than as undivided black glass. Keep the lattice shallow and
      // regular so it merges into the same material budget as the facade trim.
      for (const railY of [1.42, 2.46, 3.34]) {
        pushPanel(solid, edge, along, railY, openingWidth, 0.065, 0.102, TRIM_WHITE, 0.98);
      }
      for (const fraction of [-0.24, 0.24]) {
        pushPanel(solid, edge, along + openingWidth * fraction, 2.28, 0.06, 3.55, 0.104, TRIM_WHITE, 0.98);
      }
      arcadeBays += 1;
    }
    const pierStops = bayCenters(edge.length, bayCount + 1, 1.05);
    for (const along of pierStops) {
      pushBoxFrame(solid, edge, along, 0.05, 0.42, 0.42, -0.12, 4.86, TRIM_WHITE, false);
    }
    pushFacadeBand(solid, edge, 4.72, 5.28, 0.54, TRIM_WHITE);

    // Upper stoa/colonnade tier behind the same white frame. This is the
    // mechanism that keeps Bryan's long brick mass postmodern rather than a
    // generic punched academic block.
    for (const along of centers) {
      const openingWidth = Math.min(2.92, spacing - 0.96);
      pushPanel(solid, edge, along, 6.58, openingWidth + 0.34, 2.26, 0.052, STUCCO_WHITE, 0.96);
      pushPanel(glazing, edge, along, 6.58, openingWidth, 1.94, 0.084, RECESSED_DARK, 0.9);
      pushPanel(solid, edge, along, 6.58, 0.058, 1.9, 0.104, TRIM_WHITE, 0.98);
      pushPanel(solid, edge, along, 5.88, openingWidth, 0.055, 0.104, TRIM_WHITE, 0.98);
    }
    for (const along of pierStops) {
      pushBoxFrame(solid, edge, along, 0.045, 0.3, 0.34, 5.24, 7.94, TRIM_WHITE, false);
    }
    pushFacadeBand(solid, edge, 7.86, 8.18, 0.42, TRIM_WHITE);

    // Oversized square white-framed openings sit on the brick upper mass above
    // the two-tier stoa, as in the court photograph's end/central brick bays.
    const upperCenters = bayCenters(edge.length, Math.max(1, bayCount - (edge.length > 18 ? 0 : 1)), 2.0);
    for (const along of upperCenters) {
      pushPanel(solid, edge, along, 9.42, 3.12, 3.12, 0.052, TRIM_WHITE, 0.98);
      pushPanel(glazing, edge, along, 9.42, 2.48, 2.48, 0.082, GLASS, 0.9);
      pushPanel(solid, edge, along, 9.42, 0.07, 2.48, 0.1, TRIM_WHITE, 1.0);
      pushPanel(solid, edge, along, 9.42, 2.48, 0.07, 0.102, TRIM_WHITE, 1.0);
      squareOpenings += 1;
    }

    pushFacadeBand(solid, edge, 11.45, 11.9, 0.38, BRICK_DARK);
  }

  const primary = edges[0];
  if (primary) {
    // Rooftop monitor/clerestory: set back from the court face so the white
    // stoa and brick parapet remain the primary walking-scale silhouette.
    const monitorWidth = Math.min(primary.length * 0.78, 25);
    const monitorDepth = 3.1;
    pushBoxFrame(solid, primary, 0, -monitorDepth - 0.12, monitorWidth, monitorDepth, 11.86, measuredHeight - 0.18, BRICK_DARK, true);
    pushPanel(glazing, primary, 0, 12.65, monitorWidth - 1.2, 0.78, -0.28, GLASS, 0.82);
    pushBoxFrame(solid, primary, 0, -monitorDepth - 0.12, monitorWidth + 0.4, monitorDepth + 0.24, measuredHeight - 0.18, measuredHeight, TRIM_WHITE, true);
    rooftopMonitors = 1;
  }

  return {
    arcadeBays,
    squareOpenings,
    rooftopMonitors,
    connectorSeams: pushConnectorSeams(solid, edges, 0.2, 11.3),
  };
}

function decorateMinorCourtFacade(
  solid: Sink,
  glazing: Sink,
  edges: readonly FacadeFrame[],
  nonMeasuredHeight: number,
): { sashWindows: number; porticoColumns: number; compactPortico: boolean; connectorSeams: number } {
  let sashWindows = 0;
  let porticoColumns = 0;
  const primary = edges[0];

  for (const [edgeIndex, edge] of edges.slice(0, 4).entries()) {
    const centers = baySpacingCenters(edge.length, edgeIndex === 0 ? 4.4 : 5.0, 1.8, edgeIndex === 0 ? 4 : 3);
    for (const along of centers) {
      pushSashWindow(solid, glazing, edge, along, 4.35, 1.02, 3.28);
      sashWindows += 1;
    }
    pushFacadeBand(solid, edge, 1.22, 1.45, 0.24, STONE);
    pushFacadeBand(solid, edge, 7.18, 7.82, 0.42, TRIM_WHITE);
  }

  if (primary) {
    const porticoWidth = Math.min(8.0, primary.length * 0.55);
    pushPanel(glazing, primary, 0, 2.65, 3.4, 4.35, 0.065, RECESSED_DARK, 0.9);
    pushFacadeBand(solid, primary, 5.42, 6.05, 0.74, TRIM_WHITE, Math.min(0.62, porticoWidth / primary.length));
    for (const along of bayCenters(porticoWidth, 4, 0.45)) {
      pushBoxFrame(solid, primary, along, 0.16, 0.34, 0.42, -0.08, 5.48, TRIM_WHITE, false);
      porticoColumns += 1;
    }
    pushOrientedPediment(solid, primary, 0, porticoWidth + 0.45, 6.02, nonMeasuredHeight - 0.1, 0.48, TRIM_WHITE);
  }

  return {
    sashWindows,
    porticoColumns,
    compactPortico: primary !== undefined,
    connectorSeams: pushConnectorSeams(solid, edges, 0.2, 7.1),
  };
}

function pushSplitMasonryShell(
  solid: Sink,
  ring: readonly Vec2[],
  skirtDepth: number,
  baseHeight: number,
  wallHeight: number,
  baseHex: number,
  wallHex: number,
): void {
  pushExtrudedWalls(solid, ring, -skirtDepth, baseHeight, baseHex);
  pushExtrudedWalls(solid, ring, baseHeight, wallHeight, wallHex);
}

function finishCourtBuilding(
  group: THREE.Group,
  building: WorldBuilding,
  materials: WorldMaterials,
  terrain: TerrainSampler | undefined,
  spec: BuildingSpec,
  courtTarget: readonly [number, number],
): void {
  const [cx, cz] = polygonCentroid(building.footprint);
  const ring = localRing(building, cx, cz, 40, 40, 0.025);
  const direction = normalizedDirection(cx, cz, courtTarget[0], courtTarget[1]);
  const courtEdges = courtFacingEdges(ring, direction);
  const pad = terrain ? measureTerrainPad(terrain, building.footprint) : { base: 0, min: 0, max: 0, skirtDepth: 1.6 };
  const skirtDepth = Math.max(1.35, pad.skirtDepth);
  const solid = createSink();
  const glazing = createSink();
  const height = spec.measuredHeight ?? spec.fallbackHeight;

  let features: Record<string, number | boolean | string> = {
    measuredOsmFootprint: true,
    exactScopedOsmWay: building.id,
    courtAmphitheatreEdgeDetailed: true,
    connectorMassingPreserved: true,
    inventedAmphitheatreGeometry: false,
    measuredFacade: false,
  };
  let triangleRoofY = height;

  if (spec.id === MCINTIRE_ACADEMIC_COURT_BUILDING_IDS.bryan) {
    const wallY = 11.72;
    pushSplitMasonryShell(solid, ring, skirtDepth, 0.48, wallY, BRICK_DARK, BRICK);
    pushExtrudedWalls(solid, ring, wallY - 0.34, wallY, BRICK_DARK, -0.025);
    pushPolygonCap(solid, ring, undefined, wallY + 0.015, SLATE_ROOF);
    const counts = decorateBryanCourtFacade(solid, glazing, courtEdges, height);
    features = {
      ...features,
      postmodernLongBrickMass: true,
      whiteStoaArcade: true,
      twoTierWhiteStoa: true,
      arcadeBays: counts.arcadeBays,
      oversizedSquareWhiteFramedOpenings: counts.squareOpenings,
      rooftopMonitorClerestory: counts.rooftopMonitors,
      connectorSeams: counts.connectorSeams,
      measuredHeightEvidence: true,
      measuredHeightMeters: 13.7,
      measuredHeightTarget: "peak",
    };
    triangleRoofY = height;
  } else if (spec.id === MCINTIRE_ACADEMIC_COURT_BUILDING_IDS.cocke) {
    const pianoBaseY = 2.18;
    const wallY = 8.86;
    pushSplitMasonryShell(solid, ring, skirtDepth, pianoBaseY, wallY, BASEMENT_STONE, BRICK);
    pushExtrudedWalls(solid, ring, wallY, 9.42, TRIM_WHITE, -0.02);
    pushHipRoof(solid, ring, 9.42, 0.52, SLATE_ROOF);
    const counts = decorateCockeCourtFacade(solid, glazing, courtEdges, height);
    features = {
      ...features,
      raisedStoneBasement: true,
      brickPianoNobile: true,
      tallSashRhythm: counts.sashWindows,
      classicalPilasters: counts.pilasters,
      whiteEntablature: true,
      pedimentedEndCompositions: counts.pedimentedEnds,
      connectorSeams: counts.connectorSeams,
      measuredHeightEvidence: true,
      measuredHeightMeters: 10.3,
      measuredHeightTarget: "peak",
    };
    triangleRoofY = 9.94;
  } else {
    const baseY = 1.28;
    const wallY = 7.26;
    pushSplitMasonryShell(solid, ring, skirtDepth, baseY, wallY, BASEMENT_STONE, BRICK);
    pushExtrudedWalls(solid, ring, wallY, 7.82, TRIM_WHITE, -0.02);
    pushHipRoof(solid, ring, 7.82, 0.34, SLATE_ROOF);
    const counts = decorateMinorCourtFacade(solid, glazing, courtEdges, height);
    features = {
      ...features,
      compactClassicalPortico: counts.compactPortico,
      porticoColumns: counts.porticoColumns,
      classicalEntablature: true,
      masonryBase: true,
      courtSashWindows: counts.sashWindows,
      connectorSeams: counts.connectorSeams,
      measuredHeightEvidence: false,
      measuredHeightMeters: "non-measured",
      nonMeasuredReferenceHeightMeters: height,
      uncertainty: "Minor Hall has no committed measured-height row in this integration; its vertical decomposition is non-measured photograph/OSM-tag-constrained inference",
    };
    triangleRoofY = 8.3;
  }

  finishLandmark(
    group,
    spec.landmarkName,
    cx,
    cz,
    solid,
    glazing,
    materials,
    features,
    [
      "OpenStreetMap way/339366926 — Bryan Hall measured irregular footprint; committed lane evidence row heightMeters 13.7 target peak",
      "OpenStreetMap way/339366927 — Cocke Hall measured irregular footprint; committed lane evidence row heightMeters 10.3 target peak",
      "OpenStreetMap way/44528476 — Minor Hall measured irregular footprint only; no committed measured-height row consumed",
      "Wikimedia Commons file:Bryan Hall McIntire Theatre & Minor Hall UVa 2009.jpg — court-edge relationship of Bryan, McIntire Theatre, and Minor; Bryan long postmodern brick mass and white stoa/arcade reading",
      "Wikimedia Commons file:Cocke Hall UVa northwest 2010.jpg — raised stone basement, brick piano nobile, tall sash rhythm, white classical pilasters/entablature, and pedimented end composition",
      "Wikimedia Commons file:Minor Hall UVa back 2010.jpg — compact classical portico/entablature and masonry base on the court-facing rear edge",
    ],
    {
      evidenceQuality: spec.measuredHeight === undefined
        ? "measured-osm-footprint-curated-public-visual-evidence-non-measured-height-inferred-detail"
        : "measured-osm-footprint-and-height-curated-public-visual-evidence-inferred-detail",
      provenance: {
        measured: spec.measuredHeight === undefined
          ? [
            `OSM ${building.id} footprint vertices and court adjacency`,
            "world terrain pad used only for placement",
          ]
          : [
            `OSM ${building.id} footprint vertices and court adjacency`,
            `committed measured height ${spec.measuredHeight} m (${MEASURED_BUILDING_HEIGHT_BY_ID.get(building.id)?.target ?? "peak"} target)`,
            "world terrain pad used only for placement",
          ],
        derived: [
          "court/amphitheatre-facing facade edges selected from the measured footprint by orientation toward the committed McIntire Amphitheatre landmark position",
          "long irregular wings and narrow links are preserved as continuous connector massing rather than replaced by rectangular idealizations",
        ],
        inferred: [
          "bay spacing, pilaster/column sizing, sash proportions, recessed-opening depth, and monitor setbacks from walking-visible photographic rhythm",
          "hidden rear elevations are deliberately restrained because this lane is scoped to court/amphitheatre edges and connectors",
        ],
        authoredDesign: [
          "low-poly full-thickness massing with shallow projected classical/postmodern trim, simplified sash mullions, and restrained connector seams",
          "no amphitheatre bowl, stage, seat, or skene geometry is authored here",
        ],
        uncertainty: spec.measuredHeight === undefined
          ? [
            "Minor Hall height is explicitly non-measured; do not treat its roof datum as lidar evidence",
            "photograph viewpoints do not dimension individual ornament, so classical detail is evidence-constrained inference",
          ]
          : [
            "photograph viewpoints do not dimension individual ornament, so facade detail is evidence-constrained inference even though footprint and height are measured",
          ],
        courtTarget: { x: courtTarget[0], z: courtTarget[1] },
        terrainFit: { padBase: pad.base, padMin: pad.min, padMax: pad.max, skirtDepth },
        heightControl: {
          authoredMaximumY: spec.measuredHeight ?? triangleRoofY,
          measured: spec.measuredHeight !== undefined,
          evidenceLabel: spec.evidenceLabel,
        },
      },
      includeTriangleBudget: true,
    },
  );

  const child = group.children[group.children.length - 1];
  if (terrain && child) child.position.y = pad.base;
}

/**
 * Builds only the walking-visible Bryan/Cocke/Minor academic-court edges and
 * their measured connector massing. Returns exactly the consumed source ways.
 * McIntire Amphitheatre itself is intentionally untouched.
 */
export function buildMcIntireAcademicCourtLandmark(
  group: THREE.Group,
  world: WorldSnapshot,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): string[] {
  const courtLandmark = world.landmarks.find((landmark) => landmark.id === "mcintire-amphitheatre");
  const courtTarget = courtLandmark?.position ?? MCINTIRE_TARGET_FALLBACK;
  const consumed: string[] = [];
  for (const spec of SPECS) {
    const building = world.buildings.find((candidate) => candidate.id === spec.id);
    if (!building) continue;
    finishCourtBuilding(group, building, materials, terrain, spec, courtTarget);
    consumed.push(building.id);
  }
  return consumed;
}
