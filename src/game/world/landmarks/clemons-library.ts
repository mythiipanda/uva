import type * as THREE from "three";
import type { Vec2, WorldBuilding } from "@/types/world";
import { BRICK, BRICK_DARK, GLASS, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { createSink } from "../../render/merge";
import { pushExtrudedWalls, pushPolygonCap } from "../extrude";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import {
  finishLandmark,
  localRing,
  pushBoxFrame,
  pushPanel,
  type FacadeFrame,
  type Sink,
} from "./central-academic";

const ROOF_PALE = 0x9d9a8e;
const TERRACE_PAVING = 0xaaa495;
const TERRACE_PAVING_DARK = 0x777265;
const RAIL_DARK = 0x252b2d;
const RECESS_DARK = 0x171d20;
const BRICK_SCREEN_SHADOW = 0x4f261f;

const CLEMONS_MEASURED_NAVD88 = {
  highRoof: 175.84,
  upperTerrace: 171.46,
  middleTerrace: 167.6,
  lowerTerrace: 163.93,
} as const;
const CLEMONS_FIRST_TERRACE_RISER_V_M = 62.5;
const CLEMONS_SECOND_TERRACE_RISER_V_M = 69.5;
// Current worldpack vertical registration fallback used only by deterministic
// no-terrain geometry tests; production derives the datum live below.
const CLEMONS_FALLBACK_OUTER_ORIGIN_NAVD88 = 174.90011597;
const CLEMONS_FALLBACK_PAD_BASE_Y = -9.52936667;

interface ClemonsFrame {
  ux: number;
  uz: number;
  vx: number;
  vz: number;
}

interface ClemonsLayout {
  frame: ClemonsFrame;
  minU: number;
  maxU: number;
  minV: number;
  maxV: number;
  terraceU: number;
  entryV: number;
  entranceU: number;
}

function frameFromFootprint(ring: readonly Vec2[]): ClemonsFrame {
  let bestLength = -1;
  let dx = 1;
  let dz = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const ex = b[0] - a[0];
    const ez = b[1] - a[1];
    const length = Math.hypot(ex, ez);
    if (length > bestLength) {
      bestLength = length;
      dx = ex / length;
      dz = ez / length;
    }
  }
  if (dx < 0) {
    dx = -dx;
    dz = -dz;
  }
  return { ux: dx, uz: dz, vx: dz, vz: -dx };
}

function uvOf(frame: ClemonsFrame, x: number, z: number): [number, number] {
  return [x * frame.ux + z * frame.uz, x * frame.vx + z * frame.vz];
}

function xzOf(frame: ClemonsFrame, u: number, v: number): Vec2 {
  return [u * frame.ux + v * frame.vx, u * frame.uz + v * frame.vz];
}

function uvRect(frame: ClemonsFrame, u0: number, v0: number, u1: number, v1: number): Vec2[] {
  return [xzOf(frame, u0, v0), xzOf(frame, u1, v0), xzOf(frame, u1, v1), xzOf(frame, u0, v1)];
}

function pushUvMass(
  sink: Sink,
  frame: ClemonsFrame,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  y0: number,
  y1: number,
  wallHex: number,
  capHex: number,
): void {
  const ring = uvRect(frame, u0, v0, u1, v1);
  pushExtrudedWalls(sink, ring, y0, y1, wallHex);
  pushPolygonCap(sink, ring, undefined, y1 + 0.015, capHex);
}

function facadeAtV(frame: ClemonsFrame, u0: number, u1: number, v: number, normalSign: 1 | -1): FacadeFrame {
  const [x, z] = xzOf(frame, (u0 + u1) / 2, v);
  return {
    index: 0,
    x,
    z,
    tx: frame.ux,
    tz: frame.uz,
    nx: frame.vx * normalSign,
    nz: frame.vz * normalSign,
    length: u1 - u0,
  };
}

function facadeAtU(frame: ClemonsFrame, u: number, v0: number, v1: number, normalSign: 1 | -1): FacadeFrame {
  const [x, z] = xzOf(frame, u, (v0 + v1) / 2);
  return {
    index: 0,
    x,
    z,
    tx: frame.vx,
    tz: frame.vz,
    nx: frame.ux * normalSign,
    nz: frame.uz * normalSign,
    length: v1 - v0,
  };
}

function pushUvBox(
  sink: Sink,
  frame: ClemonsFrame,
  uc: number,
  vc: number,
  widthU: number,
  depthV: number,
  y0: number,
  y1: number,
  hex: number,
  cap = true,
): void {
  const ring = uvRect(frame, uc - widthU / 2, vc - depthV / 2, uc + widthU / 2, vc + depthV / 2);
  pushExtrudedWalls(sink, ring, y0, y1, hex);
  if (cap) pushPolygonCap(sink, ring, undefined, y1 + 0.01, hex);
}

function deriveLayout(ring: readonly Vec2[]): ClemonsLayout {
  const frame = frameFromFootprint(ring);
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [x, z] of ring) {
    const [u, v] = uvOf(frame, x, z);
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  const width = maxU - minU;
  const depth = maxV - minV;
  return {
    frame,
    minU,
    maxU,
    minV,
    maxV,
    terraceU: minU + width * 0.449,
    entryV: minV + depth * 0.366,
    entranceU: minU + width * 0.728,
  };
}

function addParapet(
  solid: Sink,
  frame: ClemonsFrame,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  y0: number,
  height: number,
  hex: number,
): void {
  const thickness = 0.24;
  pushUvBox(solid, frame, (u0 + u1) / 2, v0 + thickness / 2, u1 - u0, thickness, y0, y0 + height, hex);
  pushUvBox(solid, frame, (u0 + u1) / 2, v1 - thickness / 2, u1 - u0, thickness, y0, y0 + height, hex);
  pushUvBox(solid, frame, u0 + thickness / 2, (v0 + v1) / 2, thickness, v1 - v0, y0, y0 + height, hex);
  pushUvBox(solid, frame, u1 - thickness / 2, (v0 + v1) / 2, thickness, v1 - v0, y0, y0 + height, hex);
}

function addMainFacade(
  solid: Sink,
  glazing: Sink,
  layout: ClemonsLayout,
  entryY: number,
  highRoofY: number,
): void {
  const { frame, minU, maxU, entryV, entranceU } = layout;
  const u0 = minU + 0.38;
  const u1 = maxU - 0.38;
  const facade = facadeAtV(frame, u0, u1, entryV + 0.015, 1);
  const centerU = (u0 + u1) / 2;
  const entranceAlong = entranceU - centerU;

  pushPanel(solid, facade, 0, entryY + 0.98, facade.length - 4.6, 0.18, 0.055, TRIM_WHITE, 0.92);
  pushPanel(glazing, facade, -1.2, entryY + 1.66, facade.length - 8.2, 0.78, 0.075, GLASS, 0.76);
  pushPanel(solid, facade, -1.2, entryY + 2.12, facade.length - 8.0, 0.12, 0.065, BRICK_DARK, 0.9);

  const screenStart = -facade.length / 2 + 5.2;
  const screenEnd = facade.length / 2 - 5.2;
  const spacing = 2.05;
  for (let along = screenStart; along < screenEnd; along += spacing) {
    pushPanel(solid, facade, along, entryY + 2.78, 0.16, 0.72, 0.052, BRICK_SCREEN_SHADOW, 0.9);
  }

  pushPanel(glazing, facade, entranceAlong, entryY + 1.05, 5.8, 2.1, 0.035, RECESS_DARK, 0.82);
  pushPanel(solid, facade, entranceAlong, entryY + 2.27, 6.45, 0.24, 0.09, TRIM_WHITE, 0.9);
  for (const side of [-1, 1]) {
    pushBoxFrame(solid, facade, entranceAlong + side * 3.3, 0.03, 0.52, 0.34, entryY - 0.05, entryY + 2.42, BRICK_DARK);
  }
  pushBoxFrame(solid, facade, entranceAlong, 0.02, 7.1, 0.42, entryY + 2.36, entryY + 2.58, BRICK_DARK);

  for (const along of [screenStart - 2.2, screenEnd + 2.2]) {
    pushPanel(glazing, facade, along, entryY + 3.18, 0.72, 0.42, 0.06, GLASS, 0.72);
  }

  pushPanel(solid, facade, 0, highRoofY + 0.145, facade.length - 1.0, 0.18, 0.07, TRIM_WHITE, 0.9);
}

function addOuterRibbons(
  glazing: Sink,
  layout: ClemonsLayout,
  entryY: number,
): void {
  const { frame, minU, maxU, minV, entryV, terraceU, maxV } = layout;
  const u0 = minU + 1.4;
  const u1 = maxU - 1.4;
  const south = facadeAtV(frame, u0, u1, minV + 0.015, -1);
  for (const y of [entryY - 5.65, entryY - 2.45, entryY + 0.85]) {
    pushPanel(glazing, south, 0, y, south.length - 7.5, 0.58, 0.06, GLASS, 0.7);
  }

  const west = facadeAtU(frame, minU + 0.015, minV + 1.2, entryV - 0.8, -1);
  for (const y of [entryY - 4.2, entryY - 1.0]) {
    pushPanel(glazing, west, 0, y, west.length - 4.4, 0.52, 0.06, GLASS, 0.7);
  }

  const north = facadeAtV(frame, terraceU + 1.0, maxU - 1.0, maxV - 0.015, 1);
  for (const y of [entryY - 7.15, entryY - 10.0]) {
    pushPanel(glazing, north, 0, y, north.length - 4.2, 0.56, 0.055, GLASS, 0.7);
  }

  const east = facadeAtU(frame, maxU - 0.32, entryV + 0.7, maxV - 1.2, 1);
  const connectorAlong = 1.8 - (entryV + 0.7 + maxV - 1.2) / 2;
  pushPanel(glazing, east, connectorAlong, entryY + 1.08, 4.8, 2.0, 0.015, RECESS_DARK, 0.8);
  pushPanel(glazing, east, -east.length * 0.28, entryY - 1.1, 5.8, 0.52, 0.015, GLASS, 0.7);
  pushPanel(glazing, east, east.length * 0.28, entryY - 1.1, 5.8, 0.52, 0.015, GLASS, 0.7);
}

function addTerraceEdgeDetails(
  solid: Sink,
  glazing: Sink,
  layout: ClemonsLayout,
  levels: readonly { v0: number; v1: number; y: number }[],
): void {
  const { frame, terraceU, maxU } = layout;
  for (const level of levels) {
    const widthU = maxU - terraceU;
    const centerU = (terraceU + maxU) / 2;
    pushUvBox(solid, frame, centerU, level.v1 - 0.13, widthU - 0.5, 0.18, level.y, level.y + 0.42, BRICK_DARK);
    pushUvBox(solid, frame, centerU, level.v1 - 0.03, widthU - 0.7, 0.07, level.y + 0.42, level.y + 1.02, RAIL_DARK, false);
    const riserFacade = facadeAtV(frame, terraceU + 1.2, maxU - 1.2, level.v0 + 0.02, 1);
    pushPanel(glazing, riserFacade, 0, level.y - 0.78, riserFacade.length - 3.8, 0.52, 0.06, GLASS, 0.68);
  }
}

function addTerraceInnerFaceAndSteps(
  solid: Sink,
  glazing: Sink,
  layout: ClemonsLayout,
  levels: readonly { v0: number; v1: number; y: number }[],
): void {
  const { frame, terraceU } = layout;
  // The measured concave L exposes a long inner terrace cheek that is easy to
  // flatten into a blank retaining wall. Public renovation/plaza views instead
  // read as horizontal floor ribbons stepping downhill; keep them restrained
  // and align each ribbon with the already-derived terrace level datum.
  for (const level of levels) {
    const face = facadeAtU(frame, terraceU + 0.018, level.v0 + 0.7, level.v1 - 0.7, -1);
    if (face.length < 3.2) continue;
    pushPanel(glazing, face, 0, level.y - 1.18, face.length - 1.1, 0.56, 0.058, GLASS, 0.7);
    pushPanel(solid, face, 0, level.y - 0.55, face.length - 0.7, 0.12, 0.064, BRICK_DARK, 0.9);
  }

  // Terrace access is required by the documented multi-level plaza/terrace
  // section. Exact stair locations are not dimensioned in the public evidence,
  // so these are plain utilitarian concrete runs keyed to the measured terrace
  // boundaries rather than ornamental objects.
  for (let transition = 0; transition < levels.length - 1; transition += 1) {
    const upper = levels[transition]!;
    const lower = levels[transition + 1]!;
    const highY = upper.y;
    const lowY = lower.y;
    const boundary = upper.v1;
    const steps = 7;
    const stepDepth = 0.62;
    const width = 2.35;
    const centerU = terraceU + 3.15;
    for (let step = 0; step < steps; step += 1) {
      const drop = (highY - lowY) * ((step + 1) / steps);
      pushUvBox(
        solid,
        frame,
        centerU,
        boundary + stepDepth * (step + 0.5),
        width,
        stepDepth + 0.035,
        lowY - 0.08,
        highY - drop,
        TERRACE_PAVING_DARK,
      );
    }
    pushUvBox(solid, frame, centerU - width / 2 - 0.13, boundary + stepDepth * steps / 2, 0.22, stepDepth * steps, lowY - 0.04, highY + 0.28, BRICK_DARK);
  }
}

export function buildClemonsLibraryLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const [cx, cz] = position;
  const localOuter = localRing(building, cx, cz, 59, 77, 0.035);
  const layout = deriveLayout(localOuter);
  const { frame, minU, maxU, minV, maxV, terraceU, entryV } = layout;
  const pad = terrain && building ? measureTerrainPad(terrain, building.footprint) : { base: 0, min: 0, max: 0, skirtDepth: 5.8 };
  const skirtDepth = Math.max(4.8, pad.skirtDepth);

  const massingPadBase = terrain ? pad.base : CLEMONS_FALLBACK_PAD_BASE_Y;
  const outerOriginElevationMetersNavd88 = terrain?.terrain?.provenance?.verticalAlignment?.outerOriginElevationMeters ?? CLEMONS_FALLBACK_OUTER_ORIGIN_NAVD88;
  const padDatumAbsoluteMetersNavd88 = outerOriginElevationMetersNavd88 + massingPadBase;
  const measuredPrePadY = (absoluteZNavd88: number): number => absoluteZNavd88 - padDatumAbsoluteMetersNavd88;

  const highSideGradeLocal = terrain ? terrain.sampleHeight(-231.4, -83.1) - pad.base : 6.00487;
  const highRoofY = measuredPrePadY(CLEMONS_MEASURED_NAVD88.highRoof);
  const upperTerraceY = measuredPrePadY(CLEMONS_MEASURED_NAVD88.upperTerrace);
  const middleTerraceY = measuredPrePadY(CLEMONS_MEASURED_NAVD88.middleTerrace);
  const lowerTerraceY = measuredPrePadY(CLEMONS_MEASURED_NAVD88.lowerTerrace);
  const entryY = upperTerraceY;
  const firstTerraceRiserV = minV + CLEMONS_FIRST_TERRACE_RISER_V_M;
  const secondTerraceRiserV = minV + CLEMONS_SECOND_TERRACE_RISER_V_M;
  const levels = [
    { v0: entryV, v1: firstTerraceRiserV, y: upperTerraceY },
    { v0: firstTerraceRiserV, v1: secondTerraceRiserV, y: middleTerraceY },
    { v0: secondTerraceRiserV, v1: maxV - 0.12, y: lowerTerraceY },
  ];

  const solid = createSink();
  const glazing = createSink();

  pushExtrudedWalls(solid, localOuter, -skirtDepth, Math.min(0.58, entryY - 0.3), BRICK_DARK, -0.045);

  pushUvMass(
    solid,
    frame,
    minU + 0.16,
    minV + 0.16,
    maxU - 0.16,
    entryV,
    -skirtDepth,
    highRoofY - 0.015,
    BRICK,
    ROOF_PALE,
  );
  addParapet(solid, frame, minU + 0.12, minV + 0.12, maxU - 0.12, entryV + 0.02, highRoofY - 0.05, 0.18, BRICK_DARK);
  addParapet(solid, frame, minU + 0.04, minV + 0.04, maxU - 0.04, entryV + 0.06, highRoofY + 0.1, 0.08, TRIM_WHITE);

  for (const level of levels) {
    pushUvMass(
      solid,
      frame,
      terraceU,
      level.v0,
      maxU - 0.14,
      level.v1,
      -skirtDepth,
      level.y - 0.015,
      BRICK,
      TERRACE_PAVING,
    );
    pushUvBox(solid, frame, maxU - 0.36, (level.v0 + level.v1) / 2, 0.28, level.v1 - level.v0, level.y - 0.02, level.y + 0.52, BRICK_DARK);
  }
  addTerraceEdgeDetails(solid, glazing, layout, levels);
  addTerraceInnerFaceAndSteps(solid, glazing, layout, levels);

  for (const level of levels) {
    pushUvBox(solid, frame, (terraceU + maxU) / 2, level.v1 - 0.04, maxU - terraceU - 0.6, 0.08, level.y + 0.02, level.y + 0.12, TERRACE_PAVING_DARK);
  }

  addMainFacade(solid, glazing, layout, entryY, highRoofY);
  addOuterRibbons(glazing, layout, entryY);

  finishLandmark(
    group,
    "landmark-clemons-library",
    cx,
    cz,
    solid,
    glazing,
    materials,
    {
      measuredOsmFootprint: true,
      concaveLFootprintPreserved: true,
      modernistFlatRoof: true,
      hippedRoof: false,
      hillsideHiddenInSlope: true,
      fourthFloorEntranceLevel: true,
      steppedNorthTerraces: 3,
      terraceRiserRibbonWindows: 3,
      innerTerraceCheekRibbonWindows: 3,
      terraceAccessStairRuns: 2,
      entranceClerestoryRibbon: true,
      recessedMainEntrance: true,
      brickScreenRelief: true,
      shannonConnectorPortalZone: true,
      freestandingShannonBridgeInvented: false,
      roofMechanicalCurbs: 0,
      measuredCompactRoofCurbSupportsOmitted: 2,
      measuredFacade: false,
      measuredMassingDecomposition: true,
      lidarComplexRowInterpretedAsTerracedHillside: true,
      uncertainty: "measured-lidar-massing-with-unresolved-stair-planter-railing-skylight-microgeometry",
    },
    [
      "https://commons.wikimedia.org/wiki/Category:Libraries_(University_of_Virginia) — Clemons Library.JPG: entrance terrace, brick mass, long clerestory ribbon, patterned brick band, pale coping, Aviator plaza context",
      "https://sah-archipedia.org/buildings/VA-01-CH28 — Clemons Library (1979–1982, TAC/Norman Fletcher), red-brick modernist building hidden in the hillside",
      "https://library.virginia.edu/locations/clemons — entrance/fourth floor and first-through-fourth-floor program evidence",
      "https://static.lib.virginia.edu/files/renovation-documents/180912-Alderman-B_G-Slides.pdf — west-side enlargement and access-to-Clemons views showing Aviator Plaza, mews, second/third-floor terraces, horizontal ribbons, and Shannon adjacency",
      "https://library.virginia.edu/tours/shannon/second — second-floor interior connector from Shannon toward Clemons",
      "USGS 3DEP VA_Central_D24 LAZ tile 17SQC180120 sha256:3716a8892596000786318e64718cc520a0853f40f6f968a674fb92f0abfe4752 — measured flat high roof z175.84m NAVD88 and open terrace plateaus z171.46/167.60/163.93m",
      "r5clemonsev0 measured layout evidence — high roof confined to the southwest bar; terrace riser centers at v62.5m and v69.5m in the production UV frame",
    ],
    {
      evidenceQuality: "measured-osm-footprint-lidar-measured-roof-terrace-massing-curated-public-visual-evidence-inferred-detail",
      provenance: {
        measured: [
          "OSM way/44528141 concave footprint and entrance node location",
          "world terrain high-side grade near entrance and downhill relief",
          "LAZ-measured horizontal surfaces z175.84/171.46/167.60/163.93m NAVD88",
          "LAZ-measured terrace riser centers v62.5m and v69.5m in the production frame",
        ],
        derived: [
          "rotated L-shaped massing frame from longest footprint edge",
          "constant flat upper roof plane producing larger exposed height downhill",
          "NAVD88 absolute surface heights converted into pre-pad local heights using the live terrain pad registration",
        ],
        inferred: [
          "ribbon-window placement and floor-to-floor pitch",
          "connector portal zone on the Shannon/mews face",
          "small rooftop curb exact footprints omitted because the measured supports are sparse and do not resolve their full architectural extents",
          "two utilitarian terrace-access stair run locations",
        ],
        authoredDesign: [
          "simplified brick-screen slits as shallow shadow panels",
          "parapet/railing thicknesses and terrace paving color hierarchy",
        ],
        uncertainty: [
          "exact stair, planter, railing, skylight-strip, and facade microgeometry remain below this massing revision's evidence resolution",
          "the exact interior connector is not visible enough to justify a freestanding bridge; only the Clemons-side portal zone is represented",
        ],
        lidar: {
          sourceTile: "USGS_LPC_VA_Central_D24_17SQC180120.laz",
          sha256: "3716a8892596000786318e64718cc520a0853f40f6f968a674fb92f0abfe4752",
          measuredNavd88: CLEMONS_MEASURED_NAVD88,
          terraceRiserCentersFromFrameMinV: [CLEMONS_FIRST_TERRACE_RISER_V_M, CLEMONS_SECOND_TERRACE_RISER_V_M],
          measuredDrops: {
            highRoofMinusUpperTerrace: CLEMONS_MEASURED_NAVD88.highRoof - CLEMONS_MEASURED_NAVD88.upperTerrace,
            upperMinusMiddleTerrace: CLEMONS_MEASURED_NAVD88.upperTerrace - CLEMONS_MEASURED_NAVD88.middleTerrace,
            middleMinusLowerTerrace: CLEMONS_MEASURED_NAVD88.middleTerrace - CLEMONS_MEASURED_NAVD88.lowerTerrace,
          },
        },
        terrainFit: {
          padBase: pad.base,
          padMin: pad.min,
          padMax: pad.max,
          skirtDepth,
          highSideGradeLocal,
          entryY,
          highRoofY,
          upperTerraceY,
          middleTerraceY,
          lowerTerraceY,
          firstTerraceRiserV,
          secondTerraceRiserV,
          entryV,
          minV,
          maxV,
          massingPadBase,
          outerOriginElevationMetersNavd88,
          padDatumAbsoluteMetersNavd88,
          measuredAbsoluteNavd88: {
            highRoof: padDatumAbsoluteMetersNavd88 + highRoofY,
            upperTerrace: padDatumAbsoluteMetersNavd88 + upperTerraceY,
            middleTerrace: padDatumAbsoluteMetersNavd88 + middleTerraceY,
            lowerTerrace: padDatumAbsoluteMetersNavd88 + lowerTerraceY,
          },
        },
      },
      includeTriangleBudget: true,
    },
  );
}
