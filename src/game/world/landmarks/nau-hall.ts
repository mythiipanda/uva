import type * as THREE from "three";
import type { Vec2, WorldBuilding } from "@/types/world";
import { BRICK, BRICK_DARK, COLUMN_WHITE, GLASS, ROOF_DARK, STONE, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { createSink } from "../../render/merge";
import { pushExtrudedWalls, pushHipRoof, pushPolygonCap } from "../extrude";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import {
  collectFacadeEdges,
  facadePoint,
  finishLandmark,
  localRing,
  pushBoxFrame,
  pushOrientedSteps,
  pushPanel,
  type FacadeFrame,
  type Sink,
} from "./central-academic";
import { pushSimpleColumn } from "./fabric";

const METAL_PANEL = 0x59636c;
const METAL_ROOF = 0x60717b;
const METAL_PANEL_DARK = 0x303941;
const LOUVER_GLASS = 0x243f42;
const DOOR_DARK = 0x1d2529;

interface NauFrame {
  ux: number;
  uz: number;
  vx: number;
  vz: number;
}

interface UvExtents {
  minU: number;
  maxU: number;
  minV: number;
  maxV: number;
}

function frameFromFootprint(ring: readonly Vec2[]): NauFrame {
  let bestLength = -1;
  let ax = 1;
  let az = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length > bestLength) {
      bestLength = length;
      ax = dx / length;
      az = dz / length;
    }
  }

  const bx = -az;
  const bz = ax;
  let scoreA = 0;
  let scoreB = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length < 1e-6) continue;
    const ex = dx / length;
    const ez = dz / length;
    scoreA += length * Math.abs(ex * ax + ez * az);
    scoreB += length * Math.abs(ex * bx + ez * bz);
  }

  let ux = scoreB > scoreA ? bx : ax;
  let uz = scoreB > scoreA ? bz : az;
  if (ux < 0) {
    ux = -ux;
    uz = -uz;
  }
  return { ux, uz, vx: -uz, vz: ux };
}

function xzOf(frame: NauFrame, u: number, v: number): Vec2 {
  return [u * frame.ux + v * frame.vx, u * frame.uz + v * frame.vz];
}

function uvOf(frame: NauFrame, point: readonly number[]): [number, number] {
  return [point[0]! * frame.ux + point[1]! * frame.uz, point[0]! * frame.vx + point[1]! * frame.vz];
}

function uvExtents(frame: NauFrame, ring: readonly Vec2[]): UvExtents {
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const point of ring) {
    const [u, v] = uvOf(frame, point);
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  return { minU, maxU, minV, maxV };
}

function uvRing(frame: NauFrame, u0: number, v0: number, u1: number, v1: number): Vec2[] {
  return [xzOf(frame, u0, v0), xzOf(frame, u1, v0), xzOf(frame, u1, v1), xzOf(frame, u0, v1)];
}

function facadeV(frame: NauFrame, u0: number, u1: number, v: number, outwardSign: 1 | -1): FacadeFrame {
  const [x, z] = xzOf(frame, (u0 + u1) / 2, v);
  return {
    index: 0,
    x,
    z,
    tx: frame.ux,
    tz: frame.uz,
    nx: frame.vx * outwardSign,
    nz: frame.vz * outwardSign,
    length: Math.abs(u1 - u0),
  };
}

function facadeU(frame: NauFrame, v0: number, v1: number, u: number, outwardSign: 1 | -1): FacadeFrame {
  const [x, z] = xzOf(frame, u, (v0 + v1) / 2);
  return {
    index: 0,
    x,
    z,
    tx: frame.vx,
    tz: frame.vz,
    nx: frame.ux * outwardSign,
    nz: frame.uz * outwardSign,
    length: Math.abs(v1 - v0),
  };
}

function pushNauWindow(
  solid: Sink,
  glazing: Sink,
  facade: FacadeFrame,
  along: number,
  centerY: number,
  width = 1.08,
  height = 1.82,
  detailed = false,
): void {
  pushPanel(solid, facade, along, centerY, width + 0.26, height + 0.26, 0.075, TRIM_WHITE, 0.97);
  pushPanel(glazing, facade, along, centerY, width, height, 0.095, GLASS, 0.95);
  pushPanel(solid, facade, along, centerY, 0.045, height, 0.115, TRIM_WHITE, 1);
  pushPanel(solid, facade, along, centerY, width, 0.045, 0.118, TRIM_WHITE, 1);
  pushPanel(solid, facade, along, centerY - height / 2 - 0.17, width + 0.34, 0.09, 0.125, COLUMN_WHITE, 0.98);
  if (detailed) {
    pushPanel(solid, facade, along, centerY - height / 4, width, 0.04, 0.12, TRIM_WHITE, 1);
    pushPanel(solid, facade, along, centerY + height / 4, width, 0.04, 0.12, TRIM_WHITE, 1);
  }
}

function addWindowRow(
  solid: Sink,
  glazing: Sink,
  facade: FacadeFrame,
  u0: number,
  u1: number,
  count: number,
  centerY: number,
  detailed = false,
): void {
  const margin = Math.min(1.45, Math.max(0.55, (u1 - u0) / (count + 1) * 0.42));
  const usable = Math.max(0.5, u1 - u0 - margin * 2);
  for (let index = 0; index < count; index += 1) {
    const u = u0 + margin + usable * (count === 1 ? 0.5 : index / (count - 1));
    pushNauWindow(solid, glazing, facade, u - (u0 + u1) / 2, centerY, 1.02, 1.72, detailed);
  }
}

function addEndWindowRow(
  solid: Sink,
  glazing: Sink,
  facade: FacadeFrame,
  count: number,
  centerY: number,
): void {
  const margin = Math.min(1.45, facade.length * 0.16);
  const usable = Math.max(0.5, facade.length - margin * 2);
  for (let index = 0; index < count; index += 1) {
    const along = -facade.length / 2 + margin + usable * (count === 1 ? 0.5 : index / (count - 1));
    pushNauWindow(solid, glazing, facade, along, centerY, 0.98, 1.66);
  }
}

function addPerimeterBands(solid: Sink, localOuter: readonly Vec2[], wallY: number): void {
  for (const edge of collectFacadeEdges(localOuter)) {
    if (edge.length < 1.1) continue;
    pushPanel(solid, edge, 0, 0.88, edge.length - 0.12, 0.42, 0.052, BRICK_DARK, 0.95);
    pushPanel(solid, edge, 0, wallY - 0.38, edge.length - 0.1, 0.68, 0.055, COLUMN_WHITE, 0.98);
    pushPanel(solid, edge, 0, wallY - 0.86, edge.length - 0.2, 0.12, 0.048, TRIM_WHITE, 0.9);
  }
}

function addFacadeRhythm(
  solid: Sink,
  glazing: Sink,
  frame: NauFrame,
  U: (u: number) => number,
  V: (v: number) => number,
  wallY: number,
): void {
  const floorCenters = [1.72, 5.1, 8.48, 11.86].filter((y) => y < wallY - 0.95);
  const northSegments = [
    { u0: 0.7, u1: 11.9, v: 10.89, count: 3 },
    { u0: 13.0, u1: 22.1, v: 11.89, count: 2 },
    { u0: 23.1, u1: 32.8, v: 6.02, count: 2 },
    { u0: 33.8, u1: 40.7, v: 11.92, count: 2 },
  ];
  const southSegments = [
    { u0: 0.8, u1: 22.1, v: 24.55, count: 5 },
    { u0: 23.2, u1: 33.7, v: 29.05, count: 2 },
    { u0: 34.4, u1: 41.0, v: 24.9, count: 2 },
    { u0: 41.9, u1: 53.2, v: 29.86, count: 3 },
  ];

  for (const y of floorCenters) {
    for (const segment of northSegments) {
      const facade = facadeV(frame, U(segment.u0), U(segment.u1), V(segment.v) + 0.015, -1);
      addWindowRow(solid, glazing, facade, U(segment.u0), U(segment.u1), segment.count, y, y < 5.2);
    }
    for (const segment of southSegments) {
      const facade = facadeV(frame, U(segment.u0), U(segment.u1), V(segment.v) - 0.015, 1);
      addWindowRow(solid, glazing, facade, U(segment.u0), U(segment.u1), segment.count, y, y < 5.2);
    }

    const west = facadeU(frame, V(11.25), V(24.1), U(0.08), -1);
    const east = facadeU(frame, V(1.2), V(29.2), U(53.62), 1);
    addEndWindowRow(solid, glazing, west, 2, y);
    addEndWindowRow(solid, glazing, east, 4, y);
  }

  const courtyardDoor = facadeV(frame, U(26.2), U(31.4), V(29.08) - 0.018, 1);
  pushPanel(solid, courtyardDoor, 0, 1.52, 2.25, 2.65, 0.07, TRIM_WHITE, 0.98);
  pushPanel(glazing, courtyardDoor, 0, 1.46, 1.64, 2.28, 0.105, DOOR_DARK, 0.96);
  pushPanel(solid, courtyardDoor, 0, 1.46, 0.055, 2.28, 0.122, TRIM_WHITE, 1);
}

function addConnectorPanels(
  solid: Sink,
  glazing: Sink,
  frame: NauFrame,
  U: (u: number) => number,
  V: (v: number) => number,
  wallY: number,
): void {
  const connectors = [
    { u0: 33.35, u1: 40.95, v: 11.92, outward: -1 as const },
    { u0: 34.15, u1: 41.25, v: 24.9, outward: 1 as const },
  ];
  for (const connector of connectors) {
    const facade = facadeV(frame, U(connector.u0), U(connector.u1), V(connector.v) + connector.outward * -0.01, connector.outward);
    pushPanel(solid, facade, 0, wallY / 2, Math.min(2.1, facade.length - 0.18), wallY - 1.15, 0.066, METAL_PANEL, 0.93);
    for (const y of [3.38, 6.76, 10.14, wallY - 0.78]) {
      pushPanel(solid, facade, 0, y, Math.min(2.16, facade.length - 0.08), 0.07, 0.085, METAL_PANEL_DARK, 0.9);
    }
    for (const along of [-0.54, 0.54]) {
      pushPanel(glazing, facade, along, wallY / 2, 0.28, wallY - 1.75, 0.095, LOUVER_GLASS, 0.9);
    }
  }
}

function addNorthPortico(
  solid: Sink,
  glazing: Sink,
  frame: NauFrame,
  U: (u: number) => number,
  V: (v: number) => number,
  wallY: number,
): void {
  const facade = facadeV(frame, U(42.15), U(52.75), V(0.02) + 0.018, -1);
  const beamY0 = wallY - 2.9;
  const beamY1 = wallY - 1.74;
  const capY1 = wallY - 1.5;

  pushPanel(glazing, facade, 0, 5.55, 6.9, 8.7, 0.074, LOUVER_GLASS, 0.9);
  for (const along of [-2.7, -1.35, 0, 1.35, 2.7]) {
    pushPanel(solid, facade, along, 5.55, 0.07, 8.75, 0.1, METAL_PANEL_DARK, 0.95);
  }
  for (const y of [2.25, 3.55, 4.85, 6.15, 7.45, 8.75]) {
    pushPanel(solid, facade, 0, y, 6.95, 0.06, 0.105, METAL_PANEL_DARK, 0.95);
  }

  pushPanel(solid, facade, 0, 1.55, 2.28, 2.7, 0.11, TRIM_WHITE, 0.98);
  pushPanel(glazing, facade, 0, 1.48, 1.66, 2.3, 0.145, DOOR_DARK, 0.96);
  pushPanel(solid, facade, 0, 1.48, 0.055, 2.3, 0.16, TRIM_WHITE, 1);

  for (const along of [-2.55, 2.55]) {
    const [x, z] = facadePoint(facade, along, 0.88);
    pushSimpleColumn(solid, x, z, 0.3, beamY0, 0.29, COLUMN_WHITE);
    pushBoxFrame(solid, facade, along, 0.88 - 0.39, 0.78, 0.78, 0.02, 0.34, STONE);
    pushBoxFrame(solid, facade, along, 0.88 - 0.35, 0.7, 0.7, beamY0 - 0.22, beamY0 + 0.04, COLUMN_WHITE);
  }

  pushBoxFrame(solid, facade, 0, 0, 9.45, 1.58, beamY0, beamY1, COLUMN_WHITE);
  pushBoxFrame(solid, facade, 0, -0.08, 9.72, 1.76, beamY1, capY1, TRIM_WHITE);
  for (const along of [-3.45, -2.3, -1.15, 0, 1.15, 2.3, 3.45]) {
    pushPanel(solid, facade, along, (beamY0 + beamY1) / 2, 0.43, 0.43, 1.61, METAL_PANEL_DARK, 0.88);
  }
  pushOrientedSteps(solid, facade, 0, 5.7, 1.3, 3, 0.32, STONE);
}

export function buildNauHallLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const [cx, cz] = position;
  const localOuter = localRing(building, cx, cz, 54, 30, 0.025);
  const frame = frameFromFootprint(localOuter);
  const extents = uvExtents(frame, localOuter);
  const U = (u: number): number => extents.minU + u;
  const V = (v: number): number => extents.minV + v;
  const pad = terrain && building ? measureTerrainPad(terrain, building.footprint) : { base: 0, min: 0, max: 0, skirtDepth: 2.1 };
  const skirtDepth = Math.max(2.1, pad.skirtDepth);
  const artifactHeight = building?.height ?? 15.1;
  const roofRise = Math.min(1.55, Math.max(1.25, artifactHeight * 0.1));
  const wallY = artifactHeight - roofRise;
  const roofPeakY = wallY + roofRise;

  const solid = createSink();
  const glazing = createSink();

  pushExtrudedWalls(solid, localOuter, -skirtDepth, wallY, BRICK, -0.018);
  pushExtrudedWalls(solid, localOuter, -skirtDepth, 0.92, BRICK_DARK, -0.045);
  pushPolygonCap(solid, localOuter, undefined, wallY - 0.025, ROOF_DARK);

  const roofBays = [
    [0.02, 10.82, 12.55, 24.55, 1.28],
    [12.5, 11.8, 22.65, 24.68, 1.3],
    [22.55, 5.94, 33.25, 29.12, roofRise],
    [33.15, 11.84, 41.45, 24.96, 1.3],
    [41.05, -0.04, 53.68, 29.95, roofRise],
  ] as const;
  for (const [u0, v0, u1, v1, rise] of roofBays) {
    pushHipRoof(solid, uvRing(frame, U(u0), V(v0), U(u1), V(v1)), wallY + 0.03, rise - 0.03, METAL_ROOF, ROOF_DARK);
  }

  addPerimeterBands(solid, localOuter, wallY);
  addFacadeRhythm(solid, glazing, frame, U, V, wallY);
  addConnectorPanels(solid, glazing, frame, U, V, wallY);
  addNorthPortico(solid, glazing, frame, U, V, wallY);

  finishLandmark(
    group,
    "landmark-nau-hall",
    cx,
    cz,
    solid,
    glazing,
    materials,
    {
      measuredOsmFootprint: true,
      osmWayId: "w153041025",
      southLawnProjectMassing: true,
      steppedTransversePavilionBays: 5,
      recessedCharcoalMetalConnectors: true,
      whiteConcreteEntablatureBand: true,
      semiDoricNorthEntranceScreen: true,
      perforatedPorticoEntablature: true,
      punchedSashRhythm: true,
      lowHippedMetalRoofscape: true,
      levelsDerivedHeightEvidence: true,
      measuredHeightEvidence: false,
      uncertainty: "height is levels-derived rather than measured; exact bay junctions, sash muntins, louvers, column profiles, and roof pitch are simplified from photographs and the published site plan",
    },
    [
      "OpenStreetMap way/153041025 — measured university-building footprint, name=Nau Hall, address 1540 Jefferson Park Avenue, and building:levels=4 tag",
      "https://www.moorerubleyudell.com/project/south-lawn-college-of-arts-and-sciences/ — Moore Ruble Yudell South Lawn project photographs and site plan: red-brick pavilion sequence, pale hipped metal roofs, charcoal metal connectors, white concrete trim, and columned north entrance screen",
      "https://sah-archipedia.org/buildings/VA-03-003-0004 — SAH Archipedia South Lawn entry: South Lawn Project authorship, 2008-2010 date, postmodern Jeffersonian composition, white concrete semi-Doric columns/pilasters, and perforated entablature description",
      "https://jewishstudies.as.virginia.edu/directions — Nau Hall directions identifying the Jefferson Park Avenue-facing South Lawn building by its column awning and labyrinth",
      "in-repo world artifact for w153041025 — levels-derived 15.1 m height and hipped-roof classification used only as bounded inferred evidence, not as a measured height",
    ],
    {
      evidenceQuality: "measured-osm-footprint-plus-published-project-photographs; height-and-roof-detail-inferred",
      provenance: {
        measured: "OSM way footprint, terrain pad, building identity, address, and four-level tag",
        derived: "dominant South Lawn grid facade frame, five transverse pavilion bays implied by the measured stepped outline, north/courtyard facade orientation, terrain skirt depth",
        inferred: "levels-derived wall/roof height split, repetitive office sash rhythm, charcoal recessed connector cladding, low hipped metal roofscape, and monumental north column screen",
        authoredDesign: "low-poly simplification of perforated entablature blocks, semi-Doric cylindrical columns, sunshade louvers, sash muntins, metal panel seams, eave edges, steps, and roof hips",
        uncertainty: [
          "w153041025 is not present in the in-repo measured-height evidence, so the 15.1 m artifact height is levels-derived and the roof/eave split is inferred",
          "the measured footprint is preserved, but the five-bay roof decomposition is an architectural interpretation of the stepped outline and published site plan rather than a CAD roof plan",
          "the exact column spacing, entablature perforation count, louver angles, sash lite pattern, and hidden connector geometry are simplified",
          "the conservatory connection and Gibson Hall are neighboring structures outside this landmark slice and are not reconstructed here",
        ],
        terrainFit: {
          padBase: pad.base,
          padMin: pad.min,
          padMax: pad.max,
          skirtDepth,
          wallTopY: wallY,
          artifactHeightMeters: artifactHeight,
          modeledRoofPeakY: roofPeakY,
          modeledRidgeCapPeakY: roofPeakY + 0.185,
          uvWidthMeters: extents.maxU - extents.minU,
          uvDepthMeters: extents.maxV - extents.minV,
        },
      },
      includeTriangleBudget: true,
    },
  );
}
