import type * as THREE from "three";
import type { Vec2, WorldBuilding } from "@/types/world";
import { BRICK, BRICK_DARK, GLASS } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { createSink } from "../../render/merge";
import { pushExtrudedWalls, pushPolygonCap } from "../extrude";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import {
  finishLandmark,
  localRing,
  pushPanel,
  type FacadeFrame,
  type Sink,
} from "./central-academic";

const ROOF_DARK = 0x343a40;
const PALE_CONCRETE = 0xb9b3a6;
const CONCRETE_SHADOW = 0x7e7c74;
const SLATE_PANEL = 0x2f3840;
const LOUVER_GLASS = 0x6f8990;
const RECESSED_GLASS = 0x17252b;
const METAL_DARK = 0x24292c;
const COURT_BRICK = 0x704134;

interface CampbellFrame {
  ux: number;
  uz: number;
  vx: number;
  vz: number;
}

function frameFromFootprint(ring: readonly Vec2[]): CampbellFrame {
  let bestLength = -1;
  let ux = 1;
  let uz = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length > bestLength) {
      bestLength = length;
      ux = dx / length;
      uz = dz / length;
    }
  }
  if (ux < 0) {
    ux = -ux;
    uz = -uz;
  }
  return { ux, uz, vx: uz, vz: -ux };
}

function xzOf(frame: CampbellFrame, u: number, v: number): Vec2 {
  return [u * frame.ux + v * frame.vx, u * frame.uz + v * frame.vz];
}

function uvRing(frame: CampbellFrame, u0: number, v0: number, u1: number, v1: number): Vec2[] {
  return [xzOf(frame, u0, v0), xzOf(frame, u1, v0), xzOf(frame, u1, v1), xzOf(frame, u0, v1)];
}

function pushUvBox(
  sink: Sink,
  frame: CampbellFrame,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  y0: number,
  y1: number,
  hex: number,
  capHex = hex,
  cap = true,
): void {
  const ring = uvRing(frame, u0, v0, u1, v1);
  pushExtrudedWalls(sink, ring, y0, y1, hex);
  if (cap) pushPolygonCap(sink, ring, undefined, y1, capHex);
}

function facadeV(frame: CampbellFrame, u0: number, u1: number, v: number, outwardSign: 1 | -1): FacadeFrame {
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

function facadeU(frame: CampbellFrame, v0: number, v1: number, u: number, outwardSign: 1 | -1): FacadeFrame {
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

function addPilotisRow(
  solid: Sink,
  frame: CampbellFrame,
  us: readonly number[],
  v: number,
  y0: number,
  y1: number,
): void {
  for (const u of us) {
    pushUvBox(solid, frame, u - 0.34, v - 0.38, u + 0.34, v + 0.38, y0, y1, PALE_CONCRETE, PALE_CONCRETE, false);
  }
}

function addNorthEntryCourt(
  solid: Sink,
  frame: CampbellFrame,
  gradeAt?: (x: number, z: number) => number,
): void {
  // The NRHP/nomination photographs describe and show a brick north entry
  // terrace/court below the pilotis. The measured footprint leaves a broad open
  // court between the main bar and library wing; without this structural
  // terrace the entrance reads as a wall rising directly out of lawn. The court
  // is split into plain terrain-keyed structural strips because the measured
  // slope crosses the court diagonally; their exposed edges are retaining
  // cheeks rather than invented hardscape ornament.
  const uBreaks = [-25.2, -12.8, -0.4, 12.0, 24.2] as const;
  const vBreaks = [5.48, 16.1, 26.72] as const;
  for (let ui = 0; ui < uBreaks.length - 1; ui += 1) {
    for (let vi = 0; vi < vBreaks.length - 1; vi += 1) {
      const u0 = uBreaks[ui]!;
      const u1 = uBreaks[ui + 1]!;
      const v0 = vBreaks[vi]!;
      const v1 = vBreaks[vi + 1]!;
      let grade = -0.72;
      if (gradeAt) {
        grade = -Infinity;
        for (const [u, v] of [
          [u0, v0], [u1, v0], [u1, v1], [u0, v1],
          [(u0 + u1) / 2, (v0 + v1) / 2],
          [(u0 + u1) / 2, v0], [(u0 + u1) / 2, v1],
        ] as const) {
          const [x, z] = xzOf(frame, u, v);
          grade = Math.max(grade, gradeAt(x, z));
        }
      }
      const top = grade + 0.065;
      pushUvBox(solid, frame, u0, v0, u1, v1, top - 0.58, top, BRICK_DARK, COURT_BRICK, true);
    }
  }
  pushUvBox(solid, frame, -25.35, 5.38, 24.35, 5.62, 0.0, 0.18, PALE_CONCRETE, PALE_CONCRETE, false);
  pushUvBox(solid, frame, -25.35, 26.52, 24.35, 26.82, -0.42, -0.02, BRICK_DARK, COURT_BRICK, true);
  pushUvBox(solid, frame, -25.35, 5.48, -25.02, 26.72, -0.42, -0.02, BRICK_DARK, COURT_BRICK, true);
  pushUvBox(solid, frame, 24.02, 5.48, 24.35, 26.72, -0.42, -0.02, BRICK_DARK, COURT_BRICK, true);
}

function addMainNortheastFacade(solid: Sink, glazing: Sink, frame: CampbellFrame): void {
  const front = facadeV(frame, -32.8, 27.5, 5.16, 1);
  const halfLength = front.length / 2;

  // Three floor-height concrete ribbons and the heavier cantilevered cornice.
  for (const [y0, y1, depth] of [
    [2.98, 3.42, 0.56],
    [6.14, 6.54, 0.54],
    [9.3, 9.7, 0.54],
    [12.04, 12.76, 0.72],
  ] as const) {
    pushUvBox(solid, frame, -33.0, 5.08, 27.72, 5.08 + depth, y0, y1, PALE_CONCRETE, PALE_CONCRETE, false);
  }

  // Alternating multi-story projecting glass bays documented on the primary elevation.
  for (const u of [-24.0, -12.0, 0.0, 12.0, 24.0]) {
    pushUvBox(glazing, frame, u - 3.2, 5.08, u + 3.2, 5.56, 3.34, 12.1, GLASS, GLASS, false);
    pushUvBox(solid, frame, u - 3.58, 5.02, u - 3.16, 5.58, 3.18, 12.22, BRICK, BRICK, false);
    pushUvBox(solid, frame, u + 3.16, 5.02, u + 3.58, 5.58, 3.18, 12.22, BRICK, BRICK, false);
    pushUvBox(solid, frame, u - 3.48, 5.0, u + 3.48, 5.62, 12.06, 12.34, PALE_CONCRETE, PALE_CONCRETE, false);
  }

  // Recessed north/terrace entrance and adjacent glazed ground-floor openings.
  pushPanel(glazing, front, -halfLength + 30.0, 1.42, 6.7, 2.72, 0.08, RECESSED_GLASS);
  pushPanel(glazing, front, -halfLength + 12.0, 1.45, 4.6, 2.55, 0.07, GLASS, 0.86);
  pushPanel(glazing, front, -halfLength + 47.5, 1.45, 4.4, 2.55, 0.07, GLASS, 0.86);

  // Ground-floor pilotis carrying the cantilevered studio/story above the brick terrace.
  addPilotisRow(solid, frame, [-31.0, -23.0, -15.0, -7.0, 1.0, 9.0, 17.0, 25.0], 4.88, -0.2, 3.1);

  // A shallow coffered-slab reading: one edge beam plus a restrained set of cross ribs.
  pushUvBox(solid, frame, -32.8, 5.05, 27.5, 5.95, 2.86, 3.08, CONCRETE_SHADOW, CONCRETE_SHADOW, false);
  for (const u of [-29, -21, -13, -5, 3, 11, 19, 26]) {
    pushUvBox(solid, frame, u - 0.16, 5.06, u + 0.16, 6.0, 2.78, 3.04, CONCRETE_SHADOW, CONCRETE_SHADOW, false);
  }
}

function addLibraryAndEastAddition(solid: Sink, glazing: Sink, frame: CampbellFrame): void {
  // The original Fiske Kimball wing is brick over a glazed ground floor, carried on pilotis.
  const outerEnd = facadeV(frame, 27.0, 47.9, 49.34, 1);
  pushPanel(glazing, outerEnd, -7.8, 1.35, 3.4, 2.5, 0.06, GLASS, 0.9);
  pushPanel(glazing, outerEnd, 7.8, 1.35, 3.4, 2.5, 0.06, GLASS, 0.9);
  for (const along of [-8.7, 8.7]) {
    pushPanel(glazing, outerEnd, along, 5.55, 0.72, 4.4, 0.07, RECESSED_GLASS);
  }
  addPilotisRow(solid, frame, [29.0, 34.0, 39.0, 44.0, 47.0], 49.05, -0.2, 2.85);

  // Slender floor-to-ceiling slits on the long library elevations.
  for (const side of [-1, 1] as const) {
    const u = side < 0 ? 25.16 : 48.48;
    const longSide = facadeU(frame, 30.0, 47.8, u, side);
    for (const along of [-7.2, -2.4, 2.4, 7.2]) {
      pushPanel(glazing, longSide, along, 5.35, 0.55, 3.8, 0.06, RECESSED_GLASS);
    }
  }

  // Documented upper-level bridge across the entry court to the library wing.
  pushUvBox(solid, frame, 25.35, 5.22, 31.6, 14.7, 2.92, 3.18, PALE_CONCRETE, PALE_CONCRETE, false);
  pushUvBox(glazing, frame, 25.58, 5.32, 31.38, 14.55, 3.18, 5.75, GLASS, GLASS, false);
  pushUvBox(solid, frame, 25.35, 5.22, 31.6, 14.7, 5.75, 6.03, PALE_CONCRETE, PALE_CONCRETE, false);

  // 2008 glass-and-concrete tower toward Rugby Road: concrete end blades and a full-height glazed face.
  const rugbyFace = facadeU(frame, 15.25, 27.45, 48.45, 1);
  pushPanel(glazing, rugbyFace, 0, 5.55, 7.6, 10.4, 0.08, RECESSED_GLASS);
  for (const along of [-4.65, 4.65]) {
    pushUvBox(solid, frame, 48.32, 21.1 + along - 0.22, 48.9, 21.1 + along + 0.22, -0.18, 12.72, PALE_CONCRETE, PALE_CONCRETE, false);
  }
  for (const y of [3.15, 6.3, 9.45]) {
    pushPanel(solid, rugbyFace, 0, y, 8.2, 0.24, 0.12, PALE_CONCRETE);
  }
}

function addSouthAddition(solid: Sink, glazing: Sink, frame: CampbellFrame): void {
  const southFace = facadeV(frame, -17.55, 17.25, -22.68, -1);
  // Alternating porch/anteroom bays, expressed as tall glass-louver fields and dark fins.
  for (let i = 0; i < 8; i += 1) {
    const along = -15.2 + i * 4.35;
    pushPanel(glazing, southFace, along, 4.35, 2.35, 6.1, 0.07, LOUVER_GLASS, i % 2 === 0 ? 0.82 : 1.0);
    pushPanel(solid, southFace, along, 7.55, 2.45, 0.16, 0.1, METAL_DARK);
  }
  for (let i = 0; i <= 8; i += 1) {
    const u = -17.45 + i * 4.35;
    pushUvBox(solid, frame, u - 0.12, -22.86, u + 0.12, -22.52, 1.1, 7.9, METAL_DARK, METAL_DARK, false);
  }
  // Low slate plinth and thin roof plane visible at glancing angles.
  pushUvBox(solid, frame, -17.85, -22.82, 17.55, -22.5, -0.18, 0.72, SLATE_PANEL, SLATE_PANEL, false);
  pushUvBox(solid, frame, -18.0, -22.82, 17.7, -17.95, 8.42, 8.68, SLATE_PANEL, ROOF_DARK, true);
}

function addWestTowerDetails(solid: Sink, glazing: Sink, frame: CampbellFrame): void {
  const westFace = facadeU(frame, 5.35, 16.1, -48.35, -1);
  for (const along of [-4.0, 0.0, 4.0]) {
    pushPanel(glazing, westFace, along, 7.55, 0.5, 8.7, 0.07, RECESSED_GLASS);
  }
  const northEnd = facadeV(frame, -48.1, -42.0, 16.28, 1);
  for (const along of [-2.1, 2.1]) {
    pushPanel(glazing, northEnd, along, 7.4, 0.48, 8.0, 0.07, RECESSED_GLASS);
  }
  pushUvBox(solid, frame, -48.45, 16.2, -41.95, 16.65, 12.2, 12.72, PALE_CONCRETE, PALE_CONCRETE, false);
}

function addRoofscape(solid: Sink, glazing: Sink, frame: CampbellFrame): void {
  // Long raised studio monitor/clerestory visible in aerial and rear views.
  pushUvBox(solid, frame, -24.5, -7.6, 15.5, -3.4, 12.42, 13.35, BRICK_DARK, ROOF_DARK, true);
  const monitorFace = facadeV(frame, -23.8, 14.8, -3.34, 1);
  pushPanel(glazing, monitorFace, 0, 12.92, 36.5, 0.68, 0.06, GLASS, 0.9);
  pushUvBox(solid, frame, -24.8, -7.8, 15.8, -3.2, 13.34, 13.58, PALE_CONCRETE, ROOF_DARK, true);

  // Quiet mechanical curbs rather than invented roof clutter.
  pushUvBox(solid, frame, -8.0, -18.8, -4.4, -16.2, 12.45, 13.1, CONCRETE_SHADOW, CONCRETE_SHADOW, true);
  pushUvBox(solid, frame, 16.2, -15.8, 19.0, -13.6, 12.45, 12.95, CONCRETE_SHADOW, CONCRETE_SHADOW, true);
}

export function buildCampbellHallLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const [cx, cz] = position;
  const localOuter = localRing(building, cx, cz, 115, 67, 0.035);
  const frame = frameFromFootprint(localOuter);
  const pad = terrain && building ? measureTerrainPad(terrain, building.footprint) : { base: 0, min: 0, max: 0, skirtDepth: 5.1 };
  const skirtDepth = Math.max(5.0, pad.skirtDepth);

  const solid = createSink();
  const glazing = createSink();

  // Preserve the measured irregular OSM perimeter as the low downhill plinth/skirt.
  pushExtrudedWalls(solid, localOuter, -skirtDepth, -0.18, BRICK_DARK, -0.035);

  // Interlocking flat-roofed modern masses inside that measured perimeter.
  pushUvBox(solid, frame, -33.0, -22.35, 17.55, 5.08, -0.18, 12.42, BRICK, ROOF_DARK);
  pushUvBox(solid, frame, 17.55, -15.15, 27.55, 5.08, -0.18, 12.42, BRICK, ROOF_DARK);
  pushUvBox(solid, frame, 27.55, -15.15, 38.75, 14.35, -0.18, 8.65, BRICK, ROOF_DARK);
  pushUvBox(solid, frame, -48.45, -13.75, -32.9, 16.45, -0.18, 8.05, BRICK, ROOF_DARK);
  pushUvBox(solid, frame, -48.35, 4.9, -42.0, 16.35, 8.02, 12.55, BRICK, ROOF_DARK);
  pushUvBox(solid, frame, 25.25, 27.8, 48.35, 49.45, -0.18, 9.05, BRICK, ROOF_DARK);
  pushUvBox(solid, frame, 38.7, 14.8, 48.42, 27.75, -0.18, 12.58, PALE_CONCRETE, ROOF_DARK);
  pushUvBox(solid, frame, -17.85, -22.66, 17.55, -18.0, -0.18, 8.42, SLATE_PANEL, ROOF_DARK);

  // Pale parapet/cornice edges characteristic of the original Sasaki/DeMay composition.
  pushUvBox(solid, frame, -33.15, -22.52, 17.55, -22.18, 12.28, 12.68, PALE_CONCRETE, PALE_CONCRETE, false);
  pushUvBox(solid, frame, -33.16, -22.4, -32.78, 5.18, 12.28, 12.66, PALE_CONCRETE, PALE_CONCRETE, false);
  pushUvBox(solid, frame, 27.38, -15.2, 27.78, 5.18, 12.28, 12.66, PALE_CONCRETE, PALE_CONCRETE, false);
  pushUvBox(solid, frame, 25.1, 49.28, 48.5, 49.62, 8.92, 9.28, PALE_CONCRETE, PALE_CONCRETE, false);
  pushUvBox(solid, frame, 48.32, 14.72, 48.72, 27.82, 12.48, 12.88, PALE_CONCRETE, PALE_CONCRETE, false);

  const gradeAt = terrain
    ? (x: number, z: number): number => terrain.sampleHeight(cx + x, cz + z) - pad.base
    : undefined;
  addNorthEntryCourt(solid, frame, gradeAt);
  addMainNortheastFacade(solid, glazing, frame);
  addLibraryAndEastAddition(solid, glazing, frame);
  addSouthAddition(solid, glazing, frame);
  addWestTowerDetails(solid, glazing, frame);
  addRoofscape(solid, glazing, frame);

  finishLandmark(
    group,
    "landmark-campbell-hall",
    cx,
    cz,
    solid,
    glazing,
    materials,
    {
      measuredOsmFootprint: true,
      irregularUFootprintPreserved: true,
      modernistFlatRoofs: true,
      hippedRoof: false,
      twoToFourStorySection: true,
      primaryNortheastFacade: true,
      projectingMultiStoryGlassBays: 5,
      concreteFloorRibbons: 3,
      cantileveredConcreteCornice: true,
      cofferedEntranceSoffitSuggested: true,
      groundFloorPilotis: true,
      northTerraceEntrance: true,
      brickNorthEntryCourt: true,
      entryCourtRetainingCheeks: 3,
      terrainKeyedEntryCourtSegments: 8,
      fiskeKimballLibraryWing: true,
      documentedLibraryBridge: true,
      eastAddition2008: true,
      southAddition2008: true,
      southGlassLouvers: true,
      raisedStudioClerestory: true,
      measuredHeightEvidence: false,
      uncertainty: "no-campbell-specific-lidar-height-row-found; vertical decomposition derived from stories, terrain, osm-height, and photographs",
    },
    [
      "https://www.dhr.virginia.gov/historic-registers/002-5324/ — DHR register listing and official reference photographs for Campbell Hall",
      "https://www.dhr.virginia.gov/wp-content/uploads/2023/03/002-5324_Campbell_Hall_UVA_2025_NRHP_Nomination_FINAL_posted.pdf — 2025 NRHP nomination: massing, primary northeast facade, pilotis, library wing, bridge, roof/terrace and site-slope evidence",
      "https://www.dhr.virginia.gov/wp-content/uploads/2023/03/002-5324_Campbell_Hall_UVa_2013_exterior_front_facade_scaled_VLR_online.jpg — primary facade photograph: alternating projecting glass bays, concrete ribbons, cantilevered cornice, pilotis, recessed entrance, coffered soffit",
      "https://officearchitect.virginia.edu/sites/officearchitect/files/2025-06/2025UVAHPFPLSInvForms.pdf — 2024 UVA landscape inventory photographs of Campbell Hall, Fiske Kimball Fine Arts Library, east addition, and Byrd walkway",
      "https://www.arch.virginia.edu/about/campbell-hall — School history and architect/addition descriptions, including Sherman south porch climate/louver logic",
      "https://www.smbw.com/education/uva-campbell-hall — SMBW project description and Scott F. Smith photographs of the glass-and-concrete east tower and louvered south addition",
      "OpenStreetMap way/44528176 — measured irregular building footprint and 14.7 m height tag; hipped roof tag rejected as inconsistent with photographic/NRHP evidence",
    ],
    {
      evidenceQuality: "measured-osm-footprint-terrain-constrained-massing-curated-public-visual-evidence-inferred-detail",
      provenance: {
        measured: [
          "OSM way/44528176 irregular 20-vertex footprint",
          "world terrain slope across the footprint and lower northeast entry terrace",
          "OSM 14.7 m height tag treated only as a coarse upper-bound cross-check",
        ],
        derived: [
          "rotated local U/V massing frame from the longest measured facade edge",
          "two-to-four-story section caused by a constant upper massing datum over steeply falling northeast terrain",
          "interlocking main bar, west/technology wing, library wing, and additions constrained within the measured perimeter",
        ],
        inferred: [
          "floor pitch, exact bay widths, pilotis spacing, clerestory dimensions, and addition boundary locations",
          "south louver spacing and simplified porch rhythm",
          "roof monitor and mechanical curb placement",
        ],
        authoredDesign: [
          "restrained coffered-soffit ribs rather than a full waffle-grid model",
          "plain terrain-keyed brick entry-court strips and retaining cheeks without invented joint ornament",
          "simplified window mullions, louver blades, concrete blades, and roofscape detail",
        ],
        uncertainty: [
          "no Campbell-specific lidar quantile row was found, so no measured lidar height is claimed",
          "NRHP text variously summarizes the massing as L-shaped and U-shaped; the model follows the measured footprint plus photographed masses rather than either verbal label alone",
          "the exact seam between the original library wing and 2008 east addition is visually evident but not dimensioned in public evidence",
        ],
        terrainFit: {
          padBase: pad.base,
          padMin: pad.min,
          padMax: pad.max,
          skirtDepth,
          northeastTerraceLocalY: -0.18,
          mainRoofY: 12.42,
          studioMonitorRoofY: 13.58,
        },
        northEntryCourt: {
          uRange: [-25.35, 24.35],
          vRange: [5.38, 26.82],
          frame: { ux: frame.ux, uz: frame.uz, vx: frame.vx, vz: frame.vz },
          evidenceClassification: "NRHP/photograph-documented brick north entry terrace court; exact strip breaks, retaining-cheek dimensions, and terrain-keyed datum are interpretive inference",
        },
      },
      includeTriangleBudget: true,
    },
  );
}
