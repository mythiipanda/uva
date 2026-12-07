import * as THREE from "three";
import {
  BRICK,
  BRICK_DARK,
  BRONZE,
  COLUMN_WHITE,
  GLASS,
  LAMP_DARK,
  ROOF_SLATE,
  STONE,
  TRIM_WHITE,
  WOOD_AREA,
} from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { buildGeometry, colorRGB, createSink, pushTri, type GeometrySink } from "../../render/merge";
import { pushGableRoof, pushHipRoof } from "../extrude";
import { pushLocalClassicalWindow } from "../architecture-details";
import { hashString } from "../geo";
import { axisPoint, type LawnAxis, type PavilionSpec } from "../lawn";
import {
  pushBox,
  pushClassicalColumn,
  pushLatticeSpan,
  pushOrientedVerticalPanel,
  pushPrism,
  pushRecessedPediment,
  pushSteps,
} from "./classical";

export type PavilionComposition = "temple" | "hexastyle" | "porch-pediment" | "arcade" | "in-antis" | "exedra";
type ColumnSpacing = "wide" | "even" | "tight" | "eustyle";
type RailingTreatment = "none" | "recessed-balcony" | "hanging-balcony" | "lower-sash" | "gallery";
type RoofTreatment = "hip" | "gable" | "attic-parapet";
type ChimneyTreatment = "center" | "paired-end";
type WindowTreatment = "nine-over-nine" | "six-over-six" | "triple-hung" | "compass" | "exedra";
type EntablatureTreatment = "marcellus-doric" | "fortuna-ionic" | "palladio-corinthian" | "albano-doric" | "modillion-ionic" | "porch-ionic" | "palladio-doric" | "diocletian-corinthian" | "exedra-ionic";

export interface PavilionFrontEvidence {
  sources: string[];
  documented: string[];
  inferred: string[];
}

export interface PavilionFrontConfig {
  composition: PavilionComposition;
  classicalOrder: string;
  columns: number;
  bays: 3 | 5;
  width: number;
  depth: number;
  porticoDepth: number;
  porticoWidthRatio: number;
  columnSpacing: ColumnSpacing;
  columnRadius: number;
  pediment: boolean;
  railing: RailingTreatment;
  roof: RoofTreatment;
  chimney: ChimneyTreatment;
  firstWindows: WindowTreatment;
  secondWindows: WindowTreatment;
  entablature: EntablatureTreatment;
  evidence: PavilionFrontEvidence;
}

type PavilionOrder = PavilionComposition;
type PavilionCharacter = PavilionFrontConfig;

const SHUTTER_GREEN = 0x26362f;
const SHUTTER_SHADOW = 0x1d2924;
const PORTICO_SOFFIT_SHADOW = 0x968e81;

const SCALE_INFERENCE = "Portico depth, spacing ratios, and radii are proportional low-poly readings of the elevation evidence, not measured reconstruction.";
const SASH_INFERENCE = "Sash type is represented by opening size and rhythm; individual muntin counts are not modeled.";

export const PAVILION_CLOSE_RANGE_DETAIL_MODEL = {
  source: "Jefferson/Neilson pavilion elevations cited per pavilion in PAVILION_FRONT_CONFIGS",
  modillionProjectionMeters: 0.24,
  ionicVoluteCueHeightMeters: 0.3,
  corniceLayering: "architrave-frieze-projecting-cornice",
  shutterWidthMeters: 0.31,
  sashBarWidthMeters: 0.035,
  doorPanelWidthMeters: 0.045,
  doorRevealDepthMeters: 0.085,
  porticoSoffitRecessMeters: 0.11,
  porticoSoffitShadowHex: PORTICO_SOFFIT_SHADOW,
  shutterHex: SHUTTER_GREEN,
  inference: "Order-specific capital, modillion, door-reveal, and portico-soffit cues preserve silhouette and shadow hierarchy without claiming carved-ornament fidelity.",
} as const;

function frontEvidence(sources: string[], documented: string[], inferred: string[] = []): PavilionFrontEvidence {
  return {
    sources,
    documented,
    inferred: [...inferred, SCALE_INFERENCE, SASH_INFERENCE],
  };
}

/**
 * Evidence-backed front configurations. The documented strings are the design
 * constraints used by the geometry; numeric proportions remain deliberately
 * coarse so the model does not pretend to be a measured HABS reconstruction.
 */
export const PAVILION_FRONT_CONFIGS: Record<string, PavilionFrontConfig> = {
  "pavilion-i": {
    composition: "temple",
    classicalOrder: "Doric of the Theater of Marcellus",
    columns: 4,
    bays: 3,
    width: 15.8,
    depth: 12.6,
    porticoDepth: 3.35,
    porticoWidthRatio: 0.86,
    columnSpacing: "wide",
    columnRadius: 0.31,
    pediment: true,
    railing: "recessed-balcony",
    roof: "gable",
    chimney: "center",
    firstWindows: "nine-over-nine",
    secondWindows: "six-over-six",
    entablature: "marcellus-doric",
    evidence: frontEvidence(
      [
        "Pavilion I Historic Structure Report, exterior description (IATH/UVA)",
        "Thomas Jefferson drawing N-355, east facade",
      ],
      [
        "three-bay two-story front with a pedimented Doric portico",
        "widely spaced columns, unfluted shafts, attic bases, triglyph-and-metope frieze, and denticulated cornice",
        "semicircular nineteen-light window centered in the pediment",
        "second-story recessed porch with Chinese-inspired railing",
        "central chimney and gable roof on the original pavilion block",
      ],
      ["Four visible portico columns are read from the elevation type; no exact intercolumniation is claimed."],
    ),
  },
  "pavilion-ii": {
    composition: "temple",
    classicalOrder: "Ionic of the Temple of Fortuna Virilis",
    columns: 4,
    bays: 3,
    width: 14.6,
    depth: 12.2,
    porticoDepth: 3.1,
    porticoWidthRatio: 0.79,
    columnSpacing: "even",
    columnRadius: 0.29,
    pediment: true,
    railing: "recessed-balcony",
    roof: "hip",
    chimney: "center",
    firstWindows: "nine-over-nine",
    secondWindows: "six-over-six",
    entablature: "fortuna-ionic",
    evidence: frontEvidence(
      [
        "Pavilion II description and Jefferson drawing N-321 (IATH/UVA)",
        "John Neilson drawing N-345, west elevation",
      ],
      [
        "three-bay temple front with four two-story Ionic columns",
        "angular Ionic capitals on the end columns, after the Temple of Fortuna Virilis",
        "frieze derived from ox skulls, putti, ribbons, and fruit garlands",
        "pediment lunette, second-story balcony, and Chinese railing shown by Neilson",
        "double-hung nine-over-nine first-floor and six-over-six second-floor fenestration",
      ],
      ["The carved garland cycle is abstracted as a shallow alternating relief rather than botanically exact ornament."],
    ),
  },
  "pavilion-iii": {
    composition: "temple",
    classicalOrder: "Palladian Corinthian",
    columns: 4,
    bays: 5,
    width: 15.4,
    depth: 12.4,
    porticoDepth: 3.25,
    porticoWidthRatio: 0.76,
    columnSpacing: "tight",
    columnRadius: 0.32,
    pediment: true,
    railing: "lower-sash",
    roof: "hip",
    chimney: "center",
    firstWindows: "triple-hung",
    secondWindows: "six-over-six",
    entablature: "palladio-corinthian",
    evidence: frontEvidence(
      [
        "Pavilion III Historic Structure Report (Mesick Cohen Wilson Baker, 2006)",
        "Thomas Jefferson drawing N-316, front facade and plans",
      ],
      [
        "five-bay brick front with a three-bay giant-order Corinthian portico",
        "four closely spaced columns with Carrara marble Corinthian capitals",
        "full entablature and pediment with modillions and dentils",
        "floor-length triple-hung first-floor windows with Chinese lattice security panels",
        "double-hung nine-over-nine first-floor and six-over-six second-floor sash in Jefferson's drawing",
      ],
      ["The small lower-sash lattice panels are simplified into planar diagonal rails."],
    ),
  },
  "pavilion-iv": {
    composition: "temple",
    classicalOrder: "Doric of Albano",
    columns: 4,
    bays: 3,
    width: 15.2,
    depth: 12.4,
    porticoDepth: 3.2,
    porticoWidthRatio: 0.83,
    columnSpacing: "even",
    columnRadius: 0.33,
    pediment: true,
    railing: "recessed-balcony",
    roof: "hip",
    chimney: "center",
    firstWindows: "triple-hung",
    secondWindows: "six-over-six",
    entablature: "albano-doric",
    evidence: frontEvidence(
      [
        "Thomas Jefferson drawing N-322, Pavilion No. IV front facade",
        "John Neilson drawing N-346, east front facade",
        "Pavilion IV and the Doric Order of the Temple at Albano (JUEL/IATH)",
      ],
      [
        "strong Doric temple portico identified by Jefferson as Doric of Albano",
        "large triglyphs in the frieze with corresponding mutule blocks",
        "pediment lunette, center chimney, paneled door, and transom",
        "Chinese railing and balcony in Neilson's as-built-oriented rendering",
        "first-floor tall sash and second-floor six-over-six sash in the recorded elevation",
      ],
      ["Column-base detailing follows the built Gibbsian interpretation rather than the baseless antique source."],
    ),
  },
  "pavilion-v": {
    composition: "hexastyle",
    classicalOrder: "Palladian Ionic with modillions",
    columns: 6,
    bays: 5,
    width: 16.4,
    depth: 12.8,
    porticoDepth: 3.5,
    porticoWidthRatio: 0.95,
    columnSpacing: "eustyle",
    columnRadius: 0.29,
    pediment: false,
    railing: "recessed-balcony",
    roof: "hip",
    chimney: "center",
    firstWindows: "triple-hung",
    secondWindows: "six-over-six",
    entablature: "modillion-ionic",
    evidence: frontEvidence(
      [
        "Thomas Jefferson drawing N-356, Pavilion No. V east elevation",
        "John Neilson drawing N-348, west front facade",
        "Pavilion V and Palladio's Ionic Order (JUEL/IATH)",
      ],
      [
        "hexastyle portico with six massive Ionic columns spanning the facade",
        "straight Ionic entablature with modillions rather than a pediment",
        "eustyle-like spacing with a wider central intercolumniation",
        "first-floor triple-hung sash, central paneled door with transom, and second-floor six-over-six sash",
        "Chinese-railing balcony added in Neilson's rendering; original flat roof failed and was later hipped",
      ],
    ),
  },
  "pavilion-vi": {
    composition: "porch-pediment",
    classicalOrder: "Ionic entablature of the Theater of Marcellus over a Tuscan porch",
    columns: 6,
    bays: 5,
    width: 15.1,
    depth: 12.5,
    porticoDepth: 2.45,
    porticoWidthRatio: 0.9,
    columnSpacing: "even",
    columnRadius: 0.24,
    pediment: true,
    railing: "recessed-balcony",
    roof: "gable",
    chimney: "center",
    firstWindows: "six-over-six",
    secondWindows: "six-over-six",
    entablature: "porch-ionic",
    evidence: frontEvidence(
      [
        "Pavilion VI Historic Structure Report, design and exterior description (IATH/UVA)",
        "John Neilson drawing N-349, west front facade",
      ],
      [
        "five-bay two-story pedimented front without colossal order columns",
        "one-story porch carried by six Tuscan columns",
        "Ionic inspiration concentrated in the entablature and pediment",
        "Chinese-railing balcony, pediment lunette, paneled doors, and center chimney",
        "double-hung six-over-six fenestration in both stories",
      ],
    ),
  },
  "pavilion-vii": {
    composition: "arcade",
    classicalOrder: "Palladian Doric over a Doric arcade",
    columns: 6,
    bays: 5,
    width: 18.4,
    depth: 13.8,
    porticoDepth: 3.25,
    porticoWidthRatio: 0.88,
    columnSpacing: "even",
    columnRadius: 0.25,
    pediment: true,
    railing: "gallery",
    roof: "gable",
    chimney: "paired-end",
    firstWindows: "triple-hung",
    secondWindows: "six-over-six",
    entablature: "palladio-doric",
    evidence: frontEvidence(
      [
        "Pavilion VII Historic Structure Report introduction and history (IATH/UVA)",
        "Thomas Jefferson studies N-307 and N-311 for the lower portico and front elevation",
      ],
      [
        "second-story Doric portico resting on the only arcaded ground floor among the pavilions",
        "six one-story Doric columns above six square plastered piers forming a five-arch arcade",
        "pediment containing a lunette",
        "deep gallery, upper center door with flanking windows, lower center door, and triple-sash classroom windows",
      ],
      ["Elliptical arch curvature is compressed into a shallow semicircular low-poly arch at walking scale."],
    ),
  },
  "pavilion-viii": {
    composition: "in-antis",
    classicalOrder: "Corinthian of the Baths of Diocletian",
    columns: 4,
    bays: 3,
    width: 15.5,
    depth: 12.8,
    porticoDepth: 1.9,
    porticoWidthRatio: 0.68,
    columnSpacing: "tight",
    columnRadius: 0.32,
    pediment: false,
    railing: "recessed-balcony",
    roof: "hip",
    chimney: "paired-end",
    firstWindows: "compass",
    secondWindows: "compass",
    entablature: "diocletian-corinthian",
    evidence: frontEvidence(
      [
        "Pavilion VIII Historic Structure Report (John G. Waite Associates, 2017)",
        "Thomas Jefferson drawing N-325 and John Neilson drawing N-337",
      ],
      [
        "recessed entrance filled by four massive Corinthian columns, including engaged columns",
        "distyle-in-antis composition with projecting side wings",
        "straight entablature rather than a pediment",
        "compass-head fenestration in both stories",
        "original flat-roof parapet documented but removed when the roof was hipped in 1835",
      ],
      ["Two freestanding columns and two engaged rectangular pilasters abstract the four-column recessed composition."],
    ),
  },
  "pavilion-ix": {
    composition: "exedra",
    classicalOrder: "Ionic of the Temple of Fortuna Virilis with Scamozzi-influenced capitals",
    columns: 2,
    bays: 3,
    width: 15.2,
    depth: 12.3,
    porticoDepth: 1.2,
    porticoWidthRatio: 0.48,
    columnSpacing: "tight",
    columnRadius: 0.23,
    pediment: false,
    railing: "none",
    roof: "hip",
    chimney: "center",
    firstWindows: "exedra",
    secondWindows: "triple-hung",
    entablature: "exedra-ionic",
    evidence: frontEvidence(
      [
        "Pavilion IX Historic Structure Report (John G. Waite Associates, 2010)",
        "Thomas Jefferson drawing N-357 and HABS VA-193-G",
      ],
      [
        "stark three-bay facade dominated by a recessed semicircular entrance bay or exedra",
        "two Ionic columns in antis within the curved recess",
        "half-dome crown over the entrance niche",
        "hipped roof rising to a central chimney",
        "tall flanking windows and a deep Ionic dentiled entablature",
      ],
      ["The curved niche and half-dome are represented as layered flat arch surfaces rather than a true hollowed solid."],
    ),
  },
  "pavilion-x": {
    composition: "temple",
    classicalOrder: "Baseless Doric of the Theater of Marcellus",
    columns: 4,
    bays: 5,
    width: 17.0,
    depth: 13.0,
    porticoDepth: 4.05,
    porticoWidthRatio: 0.93,
    columnSpacing: "even",
    columnRadius: 0.35,
    pediment: true,
    railing: "hanging-balcony",
    roof: "attic-parapet",
    chimney: "paired-end",
    firstWindows: "six-over-six",
    secondWindows: "six-over-six",
    entablature: "marcellus-doric",
    evidence: frontEvidence(
      [
        "Pavilion X Exterior Restoration Plan / Historic Structure Report (2007)",
        "Carpenter's copy N-326a and Neilson drawing N-353",
        "Library of Congress HABS VA-193-E significance statement",
      ],
      [
        "large projecting two-story Doric temple portico",
        "baseless Doric columns specified from the Theater of Marcellus",
        "detailed triglyph-and-metope cornice and pediment lunette",
        "hanging balcony and five-bay built facade",
        "Attic parapet inspired by the Temple of Nerva Trajan and rebuilt in the modern restoration",
      ],
      ["Rear pilasters are used to suggest the documented paired-portico depth without doubling the column cost."],
    ),
  },
};

const DEFAULT_CHARACTER: PavilionCharacter = {
  composition: "temple",
  classicalOrder: "Doric",
  columns: 4,
  bays: 3,
  width: 15.2,
  depth: 12.4,
  porticoDepth: 3.2,
  porticoWidthRatio: 0.82,
  columnSpacing: "even",
  columnRadius: 0.3,
  pediment: true,
  railing: "recessed-balcony",
  roof: "hip",
  chimney: "center",
  firstWindows: "six-over-six",
  secondWindows: "six-over-six",
  entablature: "marcellus-doric",
  evidence: frontEvidence(["fallback massing"], ["generic temple-front fallback"], []),
};

function characterFor(spec: PavilionSpec): PavilionCharacter {
  return PAVILION_FRONT_CONFIGS[spec.id] ?? DEFAULT_CHARACTER;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function pavilionVisualDimensions(spec: PavilionSpec): { width: number; depth: number; height: number; order: PavilionOrder; columns: number } {
  const character = characterFor(spec);
  const measuredW = spec.maxT - spec.minT;
  const measuredD = (spec.backL - spec.frontL) * spec.side;
  return {
    width: clamp(Number.isFinite(measuredW) ? measuredW : character.width, character.width - 1.2, character.width + 1.2),
    depth: clamp(Number.isFinite(measuredD) ? measuredD : character.depth, character.depth - 1.0, character.depth + 1.0),
    height: clamp(spec.height, 8.8, character.composition === "arcade" ? 10.9 : 11.4),
    order: character.composition,
    columns: character.columns,
  };
}

export function pavilionVisualAnchor(spec: PavilionSpec, axis: LawnAxis): { cx: number; cz: number } {
  const dimensions = pavilionVisualDimensions(spec);
  // OSM outlines include the colonnade/portico projection. The residence core
  // begins behind that projection; anchoring the simplified core to the whole
  // outline otherwise pushes it into the covered walk.
  const porticoProjection = characterFor(spec).porticoDepth;
  const t = (spec.minT + spec.maxT) / 2;
  const frontWallL = spec.frontL + spec.side * porticoProjection;
  const centerL = frontWallL + spec.side * dimensions.depth / 2;
  const [cx, cz] = axisPoint(axis, t, centerL);
  return { cx, cz };
}

function frontWindow(sink: GeometrySink, x: number, z: number, centerY: number, width: number, height: number, seed: number): void {
  pushLocalClassicalWindow(sink, x, z, 1, 0, 0, 1, centerY, width, height, seed);
}

function windowSize(kind: WindowTreatment, firstFloor: boolean): { width: number; height: number; centerY: number } {
  if (kind === "triple-hung" || kind === "exedra") return { width: 0.9, height: firstFloor ? 2.18 : 1.92, centerY: firstFloor ? 1.78 : 5.72 };
  if (kind === "nine-over-nine") return { width: 0.86, height: firstFloor ? 1.78 : 1.44, centerY: firstFloor ? 1.95 : 5.78 };
  if (kind === "compass") return { width: 0.9, height: 1.48, centerY: firstFloor ? 1.92 : 5.7 };
  return { width: 0.84, height: firstFloor ? 1.52 : 1.38, centerY: firstFloor ? 2.0 : 5.82 };
}

/** Evidence-scoped dark louvered shutters and simplified sash divisions. The muntin lattice
 * intentionally stops at a three-by-two reading: enough to correct blank-glass
 * scale at walking distance without pretending every historic lite count is
 * measured or modeled. */
function pushSashAndShutters(
  sink: GeometrySink,
  x: number,
  z: number,
  centerY: number,
  width: number,
  height: number,
  kind: WindowTreatment,
  includeShutters: boolean,
): void {
  const bar = PAVILION_CLOSE_RANGE_DETAIL_MODEL.sashBarWidthMeters;
  const y0 = centerY - height / 2;
  const y1 = centerY + height / 2;
  const sashZ = z + 0.052;
  const verticals = kind === "compass" || kind === "exedra" ? [0] : [-width / 6, width / 6];
  for (const offset of verticals) {
    pushOrientedVerticalPanel(sink, x + offset, sashZ, 1, 0, bar, y0 + 0.04, y1 - 0.04, TRIM_WHITE);
  }
  for (const fraction of kind === "triple-hung" ? [0.34, 0.67] : [0.5]) {
    const y = y0 + height * fraction;
    pushOrientedVerticalPanel(sink, x, sashZ, 1, 0, width * 0.94, y - bar / 2, y + bar / 2, TRIM_WHITE);
  }

  if (includeShutters) {
    const shutterW = PAVILION_CLOSE_RANGE_DETAIL_MODEL.shutterWidthMeters;
    for (const side of [-1, 1]) {
      const sx = x + side * (width / 2 + shutterW / 2 + 0.055);
      pushOrientedVerticalPanel(sink, sx, z + 0.042, 1, 0, shutterW, y0 - 0.02, y1 + 0.02, SHUTTER_GREEN);
      for (const fraction of [0.25, 0.5, 0.75]) {
        const y = y0 + height * fraction;
        pushOrientedVerticalPanel(sink, sx, z + 0.047, 1, 0, shutterW * 0.88, y - 0.018, y + 0.018, SHUTTER_SHADOW);
      }
    }
  }
}

function pushDoor(sink: GeometrySink, x: number, z: number, y0: number, width = 1.34, height = 2.46, transom = true): void {
  const reveal = PAVILION_CLOSE_RANGE_DETAIL_MODEL.doorRevealDepthMeters;
  // The architrave is proud of the brick front while the leaf, panels, and
  // transom sit back within the wall thickness. Positive local z faces the Lawn.
  for (const side of [-1, 1]) {
    pushBox(sink, x + side * (width / 2 + 0.11), z, 0.22, 0.18, y0 - 0.08, y0 + height + 0.22, TRIM_WHITE);
  }
  pushBox(sink, x, z, width + 0.42, 0.18, y0 + height, y0 + height + 0.22, TRIM_WHITE);
  pushBox(sink, x, z, width + 0.3, 0.2, y0 - 0.08, y0, STONE);
  pushBox(sink, x, z - reveal, width, 0.12, y0, y0 + height, WOOD_AREA);
  // Panel rails/stiles sit just proud of the recessed leaf. This is a depth
  // cue for the documented paneled doors, not carved joinery reconstruction.
  const panelZ = z - reveal + 0.068;
  const rail = PAVILION_CLOSE_RANGE_DETAIL_MODEL.doorPanelWidthMeters;
  for (const offset of [-width * 0.24, width * 0.24]) {
    pushOrientedVerticalPanel(sink, x + offset, panelZ, 1, 0, rail, y0 + 0.16, y0 + height - 0.14, BRONZE);
  }
  for (const fraction of [0.28, 0.52, 0.76]) {
    const y = y0 + height * fraction;
    pushOrientedVerticalPanel(sink, x, panelZ, 1, 0, width * 0.82, y - rail / 2, y + rail / 2, BRONZE);
  }
  if (transom) {
    pushBox(sink, x, z - reveal + 0.02, width * 0.9, 0.1, y0 + height + 0.02, y0 + height + 0.34, GLASS);
    pushOrientedVerticalPanel(sink, x, z - reveal + 0.078, 1, 0, 0.04, y0 + height + 0.04, y0 + height + 0.32, TRIM_WHITE);
  }
}

function pushSemiDisc(
  sink: GeometrySink,
  cx: number,
  baseY: number,
  z: number,
  width: number,
  height: number,
  hex: number,
  segments = 8,
): void {
  const [r, g, b] = colorRGB(hex);
  for (let i = 0; i < segments; i += 1) {
    const a0 = (i / segments) * Math.PI;
    const a1 = ((i + 1) / segments) * Math.PI;
    pushTri(
      sink,
      cx, baseY, z,
      cx + Math.cos(a0) * width / 2, baseY + Math.sin(a0) * height, z,
      cx + Math.cos(a1) * width / 2, baseY + Math.sin(a1) * height, z,
      0, 0, 1,
      r, g, b,
    );
  }
}

function pushLunette(sink: GeometrySink, cx: number, baseY: number, z: number, width: number, height: number): void {
  pushSemiDisc(sink, cx, baseY - 0.04, z, width + 0.34, height + 0.16, TRIM_WHITE, 8);
  pushSemiDisc(sink, cx, baseY, z + 0.018, width, height, GLASS, 8);
  pushOrientedVerticalPanel(sink, cx, z + 0.035, 1, 0, 0.08, baseY, baseY + height * 0.92, TRIM_WHITE);
  pushOrientedVerticalPanel(sink, cx, z + 0.035, 1, 0, width + 0.28, baseY - 0.08, baseY + 0.02, TRIM_WHITE);
}

function pushCompassHeadedWindow(sink: GeometrySink, x: number, z: number, centerY: number, width: number, height: number, seed: number): void {
  const rectCenter = centerY - height * 0.1;
  frontWindow(sink, x, z, rectCenter, width, height * 0.78, seed);
  const springY = rectCenter + height * 0.39;
  pushSemiDisc(sink, x, springY - 0.02, z + 0.015, width + 0.22, width * 0.31, TRIM_WHITE, 7);
  pushSemiDisc(sink, x, springY, z + 0.034, width, width * 0.27, GLASS, 7);
}

function pushFacadeWindow(sink: GeometrySink, x: number, z: number, kind: WindowTreatment, firstFloor: boolean, seed: number): void {
  const size = windowSize(kind, firstFloor);
  if (kind === "compass") {
    pushCompassHeadedWindow(sink, x, z, size.centerY, size.width, size.height, seed);
  } else {
    frontWindow(sink, x, z, size.centerY, size.width, size.height, seed);
  }
  // Louvered shutters are limited to the compass-headed Pavilion VIII
  // window evidence; sash divisions remain generalized because the recorded
  // pavilion elevations document multi-pane sash across the family.
  pushSashAndShutters(sink, x, z, size.centerY, size.width, size.height, kind, kind === "compass");
}

function pushFacadeOpenings(sink: GeometrySink, character: PavilionCharacter, w: number, h: number, frontZ: number, seed: number): void {
  const upperY = Math.min(h - 2.0, 5.85);
  const sideThree = w * 0.285;
  const lowerThree = [-sideThree, sideThree];
  const lowerFive = [-w * 0.36, -w * 0.18, w * 0.18, w * 0.36];
  const xs = character.bays === 3 ? lowerThree : lowerFive;

  for (const x of xs) pushFacadeWindow(sink, x, frontZ + 0.025, character.firstWindows, true, seed + Math.round(x * 31));
  for (const x of xs) {
    const kind = character.secondWindows;
    const size = windowSize(kind, false);
    const y = kind === "six-over-six" || kind === "nine-over-nine" ? upperY : size.centerY;
    if (kind === "compass") pushCompassHeadedWindow(sink, x, frontZ + 0.025, y, size.width, size.height, seed + 300 + Math.round(x * 31));
    else frontWindow(sink, x, frontZ + 0.025, y, size.width, size.height, seed + 300 + Math.round(x * 31));
    pushSashAndShutters(sink, x, frontZ + 0.025, y, size.width, size.height, kind, kind === "compass");
  }

  pushDoor(sink, 0, frontZ + 0.04, 0.58, 1.34, 2.48, true);
  if (character.railing !== "none" && character.composition !== "exedra") {
    pushDoor(sink, 0, frontZ + 0.045, 3.78, 1.08, 2.05, false);
  }

  for (const x of [-w * 0.28, 0, w * 0.28]) {
    pushLocalClassicalWindow(sink, x, -frontZ - 0.025, 1, 0, 0, -1, 2.15, 0.82, 1.35, seed + 600 + Math.round(x * 31));
    pushLocalClassicalWindow(sink, x, -frontZ - 0.025, 1, 0, 0, -1, Math.min(h - 1.9, 5.8), 0.82, 1.35, seed + 900 + Math.round(x * 31));
  }
}

function columnPositions(width: number, count: number, spacing: ColumnSpacing): number[] {
  if (count <= 1) return [0];
  if (spacing === "eustyle" && count === 6) {
    return [-0.46, -0.3, -0.1, 0.1, 0.3, 0.46].map((v) => v * width);
  }
  const ratio = spacing === "wide" ? 0.84 : spacing === "tight" ? 0.64 : 0.76;
  const half = width * ratio / 2;
  return Array.from({ length: count }, (_value, index) => -half + (2 * half * index) / (count - 1));
}

function pushBalconyRailing(sink: GeometrySink, width: number, z: number, baseY: number, treatment: RailingTreatment): void {
  if (treatment === "none" || treatment === "lower-sash") return;
  const railWidth = treatment === "hanging-balcony" ? width * 0.66 : width * 0.88;
  const panelLength = treatment === "gallery" ? 1.45 : 1.65;
  pushLatticeSpan(sink, -railWidth / 2, z, railWidth / 2, z, baseY, 0.72, TRIM_WHITE, panelLength, true, false);
}

function pushLowerSashLattice(sink: GeometrySink, w: number, z: number): void {
  for (const x of [-w * 0.36, -w * 0.18, w * 0.18, w * 0.36]) {
    pushLatticeSpan(sink, x - 0.38, z, x + 0.38, z, 0.92, 0.58, TRIM_WHITE, 0.72, true, false);
  }
}

function pushEntablatureRelief(sink: GeometrySink, treatment: EntablatureTreatment, width: number, z: number, centerY: number): void {
  const reliefZ = z + 0.04;
  const mark = (x: number, markWidth: number, height: number, hex = TRIM_WHITE) => {
    pushOrientedVerticalPanel(sink, x, reliefZ, 1, 0, markWidth, centerY - height / 2, centerY + height / 2, hex);
  };
  if (treatment === "marcellus-doric" || treatment === "albano-doric" || treatment === "palladio-doric") {
    const spacing = treatment === "albano-doric" ? 1.18 : 1.36;
    const count = Math.max(5, Math.floor(width / spacing));
    for (let i = 0; i <= count; i += 1) {
      const x = -width * 0.44 + (width * 0.88 * i) / count;
      mark(x, treatment === "albano-doric" ? 0.25 : 0.2, 0.42);
      if (treatment === "albano-doric") mark(x, 0.38, 0.12);
    }
    return;
  }
  if (treatment === "fortuna-ionic") {
    const count = Math.max(5, Math.floor(width / 1.15));
    for (let i = 0; i <= count; i += 1) {
      const x = -width * 0.43 + (width * 0.86 * i) / count;
      mark(x, i % 2 === 0 ? 0.2 : 0.34, i % 2 === 0 ? 0.34 : 0.18);
    }
    return;
  }
  if (treatment === "palladio-corinthian" || treatment === "modillion-ionic" || treatment === "diocletian-corinthian" || treatment === "exedra-ionic") {
    const count = Math.max(6, Math.floor(width / 1.05));
    for (let i = 0; i <= count; i += 1) {
      const x = -width * 0.44 + (width * 0.88 * i) / count;
      if (treatment === "modillion-ionic") {
        // Pavilion V's documented modillion course is a depth cue, not paint:
        // small blocks project under the cornice and cast walking-scale shadows.
        pushBox(sink, x, reliefZ + 0.08, 0.18, PAVILION_CLOSE_RANGE_DETAIL_MODEL.modillionProjectionMeters, centerY - 0.17, centerY + 0.17, COLUMN_WHITE);
      } else {
        mark(x, 0.18, treatment === "diocletian-corinthian" ? 0.34 : 0.26);
      }
    }
  }
}

/** Paired volute silhouettes for the built Ionic capitals. They are small
 * orthogonal low-poly cues, intentionally subordinate to shaft proportion. */
function pushIonicCapitalCue(sink: GeometrySink, x: number, z: number, topY: number, radius: number): void {
  for (const side of [-1, 1]) {
    pushBox(sink, x + side * radius * 0.88, z + radius * 0.58, radius * 0.44, radius * 0.42, topY - PAVILION_CLOSE_RANGE_DETAIL_MODEL.ionicVoluteCueHeightMeters - 0.08, topY - 0.08, COLUMN_WHITE);
  }
}

function pushBaselessDoricColumn(sink: GeometrySink, x: number, z: number, y0: number, height: number, radius: number): void {
  const capH = Math.min(0.58, height * 0.085);
  const shaftY1 = y0 + height - capH;
  pushPrism(sink, x, z, radius * 1.04, radius * 0.88, y0, shaftY1, 12, COLUMN_WHITE, false, true);
  pushPrism(sink, x, z, radius * 0.9, radius * 1.16, shaftY1, y0 + height - 0.1, 12, COLUMN_WHITE, false, true);
  pushBox(sink, x, z, radius * 2.55, radius * 2.55, y0 + height - 0.1, y0 + height, COLUMN_WHITE);
}

/** Perimeter architrave construction under a pavilion portico. The inset
 * ceiling plane is higher than the beam undersides, creating a real covered
 * void instead of a shallow solid slab or painted ceiling graphic. */
function pushPorticoSoffitFrame(
  sink: GeometrySink,
  porticoW: number,
  frontZ: number,
  depth: number,
  y0: number,
  y1: number,
): void {
  const edge = Math.min(0.34, depth * 0.18);
  const centerZ = frontZ + depth / 2;
  const recess = PAVILION_CLOSE_RANGE_DETAIL_MODEL.porticoSoffitRecessMeters;
  pushBox(sink, 0, frontZ + edge / 2, porticoW + 0.24, edge, y0, y1, TRIM_WHITE, true);
  pushBox(sink, 0, frontZ + depth - edge / 2, porticoW + 0.24, edge, y0, y1, TRIM_WHITE, true);
  for (const side of [-1, 1]) {
    pushBox(sink, side * (porticoW / 2 + 0.12 - edge / 2), centerZ, edge, depth - edge * 2, y0, y1, TRIM_WHITE, true);
  }
  pushBox(sink, 0, centerZ, porticoW - 0.42, depth - edge * 2, y0 + recess, y0 + recess + 0.06, PORTICO_SOFFIT_SHADOW, true);
}

function pushColossalPortico(
  sink: GeometrySink,
  character: PavilionCharacter,
  w: number,
  h: number,
  frontZ: number,
): void {
  const porticoW = w * character.porticoWidthRatio;
  const depth = character.porticoDepth;
  const depthCenter = frontZ + depth / 2;
  const frontEdge = frontZ + depth;
  const columnZ = frontZ + depth * 0.7;
  const floorY = 0.62;
  const colH = h - 2.1;
  const entablatureY0 = floorY + colH - 0.15;
  const entablatureY1 = floorY + colH + 0.78;

  pushBox(sink, 0, depthCenter - 0.08, porticoW, depth + 0.25, 0.38, 0.64, STONE);
  const positions = columnPositions(porticoW, character.columns, character.columnSpacing);
  for (const x of positions) {
    if (character.entablature === "marcellus-doric" && character.roof === "attic-parapet") {
      pushBaselessDoricColumn(sink, x, columnZ, floorY, colH, character.columnRadius);
    } else {
      pushClassicalColumn(sink, x, columnZ, floorY, colH, character.columnRadius, COLUMN_WHITE, { sides: 12 });
    }
    if (character.entablature === "fortuna-ionic" || character.entablature === "modillion-ionic") {
      pushIonicCapitalCue(sink, x, columnZ, floorY + colH, character.columnRadius);
    }
  }
  if (character.roof === "attic-parapet") {
    for (const x of [-porticoW * 0.38, porticoW * 0.38]) {
      pushBox(sink, x, frontZ + 0.32, 0.44, 0.38, floorY + 1.1, floorY + colH - 0.25, COLUMN_WHITE);
    }
  }

  // Architrave, frieze and projecting cornice are separate depth tiers. The
  // cornice overhangs the frieze rather than collapsing into one flat white band.
  pushPorticoSoffitFrame(sink, porticoW, frontZ - 0.04, depth + 0.08, entablatureY0, entablatureY0 + 0.22);
  pushBox(sink, 0, depthCenter + 0.02, porticoW + 0.46, depth + 0.24, entablatureY0 + 0.22, entablatureY0 + 0.52, COLUMN_WHITE);
  pushBox(sink, 0, depthCenter + 0.04, porticoW + 0.72, depth + 0.5, entablatureY0 + 0.52, entablatureY1, TRIM_WHITE);
  pushEntablatureRelief(sink, character.entablature, porticoW, frontEdge + 0.16, entablatureY0 + 0.48);

  const pedimentBase = entablatureY1;
  if (character.pediment) {
    const pedimentDepth = Math.max(1.5, depth * 0.78);
    const apexY = pedimentBase + porticoW * (character.roof === "attic-parapet" ? 0.21 : 0.185);
    pushRecessedPediment(sink, 0, depthCenter + 0.03, porticoW + 0.55, pedimentDepth, pedimentBase, apexY, COLUMN_WHITE, {
      recessDepth: 0.24,
      reveal: 0.36,
      tympanumHex: BRICK_DARK,
    });
    pushLunette(sink, 0, pedimentBase + 0.42, depthCenter + pedimentDepth / 2 + 0.05, Math.min(1.5, porticoW * 0.12), 0.74);
  }

  if (character.railing === "lower-sash") {
    pushLowerSashLattice(sink, w, frontZ + 0.17);
  } else {
    const railZ = character.railing === "hanging-balcony" ? frontZ + depth * 0.52 : frontZ + 0.32;
    pushBalconyRailing(sink, porticoW, railZ, 3.58, character.railing);
  }
}

function pushPorchPedimentFront(sink: GeometrySink, character: PavilionCharacter, w: number, h: number, frontZ: number): void {
  const porticoW = w * character.porticoWidthRatio;
  const depth = character.porticoDepth;
  const frontEdge = frontZ + depth;
  const porchH = 3.18;
  pushBox(sink, 0, frontZ + depth / 2, porticoW, depth + 0.1, 0.36, 0.6, STONE);
  for (const x of columnPositions(porticoW, character.columns, "even")) {
    pushClassicalColumn(sink, x, frontEdge - 0.42, 0.6, porchH - 0.42, character.columnRadius, COLUMN_WHITE, { sides: 10, simple: true });
  }
  pushBox(sink, 0, frontZ + depth / 2, porticoW + 0.35, depth + 0.18, porchH, porchH + 0.42, COLUMN_WHITE, true);
  pushEntablatureRelief(sink, character.entablature, porticoW, frontEdge + 0.04, porchH + 0.22);
  pushBalconyRailing(sink, porticoW, frontZ + 0.28, porchH + 0.5, character.railing);

  const pedimentBase = h - 1.95;
  const apexY = h + 0.42;
  pushRecessedPediment(sink, 0, frontZ + 0.14, w * 0.94, 0.5, pedimentBase, apexY, COLUMN_WHITE, {
    recessDepth: 0.16,
    reveal: 0.32,
    tympanumHex: BRICK_DARK,
  });
  pushLunette(sink, 0, pedimentBase + 0.42, frontZ + 0.43, 1.36, 0.68);
}

function pushArchOpening(sink: GeometrySink, x: number, z: number, width: number, baseY: number, rectHeight: number): void {
  pushOrientedVerticalPanel(sink, x, z, 1, 0, width, baseY, baseY + rectHeight, LAMP_DARK);
  pushSemiDisc(sink, x, baseY + rectHeight - 0.02, z + 0.006, width + 0.3, width * 0.34, TRIM_WHITE, 7);
  pushSemiDisc(sink, x, baseY + rectHeight, z + 0.022, width, width * 0.28, LAMP_DARK, 7);
}

function pushArcadeFront(sink: GeometrySink, character: PavilionCharacter, w: number, h: number, frontZ: number): void {
  const porticoW = w * character.porticoWidthRatio;
  const depth = character.porticoDepth;
  const frontEdge = frontZ + depth;
  const lowerH = 3.32;
  pushBox(sink, 0, frontZ + depth / 2, porticoW, depth + 0.1, 0.36, 0.6, STONE);

  const pierPositions = columnPositions(porticoW, 6, "even");
  for (const x of pierPositions) {
    pushBox(sink, x, frontEdge - 0.42, 0.55, 0.58, 0.6, lowerH, COLUMN_WHITE);
  }
  for (let i = 0; i < pierPositions.length - 1; i += 1) {
    const x = (pierPositions[i]! + pierPositions[i + 1]!) / 2;
    const archW = Math.abs(pierPositions[i + 1]! - pierPositions[i]!) * 0.58;
    pushArchOpening(sink, x, frontEdge - 0.74, archW, 0.82, 1.55);
  }

  pushBox(sink, 0, frontZ + depth / 2, porticoW + 0.42, depth + 0.2, lowerH, lowerH + 0.42, COLUMN_WHITE, true);
  const upperH = h - lowerH - 1.28;
  for (const x of columnPositions(porticoW, character.columns, "even")) {
    pushClassicalColumn(sink, x, frontEdge - 0.45, lowerH + 0.42, upperH, character.columnRadius, COLUMN_WHITE, { sides: 10, simple: true });
  }
  pushBalconyRailing(sink, porticoW * 0.9, frontZ + 0.32, lowerH + 0.5, character.railing);

  const entablatureY0 = lowerH + 0.42 + upperH - 0.08;
  pushBox(sink, 0, frontZ + depth / 2, porticoW + 0.55, depth + 0.25, entablatureY0, entablatureY0 + 0.52, COLUMN_WHITE);
  pushEntablatureRelief(sink, character.entablature, porticoW, frontEdge + 0.04, entablatureY0 + 0.25);
  const pedimentBase = entablatureY0 + 0.52;
  const apexY = pedimentBase + porticoW * 0.17;
  pushRecessedPediment(sink, 0, frontZ + depth * 0.46, porticoW + 0.4, depth * 0.72, pedimentBase, apexY, COLUMN_WHITE, {
    recessDepth: 0.2,
    reveal: 0.34,
    tympanumHex: BRICK_DARK,
  });
  pushLunette(sink, 0, pedimentBase + 0.36, frontZ + depth * 0.46 + depth * 0.36 + 0.05, 1.3, 0.64);
}

function pushInAntisFront(sink: GeometrySink, character: PavilionCharacter, w: number, h: number, frontZ: number): void {
  const porticoW = w * character.porticoWidthRatio;
  const depth = character.porticoDepth;
  const frontEdge = frontZ + depth;
  const floorY = 0.62;
  const colH = h - 2.15;

  pushOrientedVerticalPanel(sink, 0, frontZ + 0.018, 1, 0, porticoW * 0.58, 0.55, h - 1.1, LAMP_DARK);
  pushBox(sink, 0, frontZ + depth / 2, porticoW + 1.1, depth + 0.2, 0.36, 0.6, STONE);
  for (const side of [-1, 1]) {
    pushBox(sink, side * porticoW * 0.43, frontZ + depth * 0.42, 0.82, depth * 0.84, 0.5, h - 1.18, BRICK);
    pushBox(sink, side * porticoW * 0.32, frontZ + depth * 0.44, 0.42, 0.5, floorY, floorY + colH - 0.15, COLUMN_WHITE);
  }
  for (const x of [-porticoW * 0.15, porticoW * 0.15]) {
    pushClassicalColumn(sink, x, frontEdge - 0.42, floorY, colH, character.columnRadius, COLUMN_WHITE, { sides: 12 });
  }

  const entablatureY0 = floorY + colH - 0.08;
  pushBox(sink, 0, frontZ + depth * 0.46, porticoW + 1.35, depth + 0.35, entablatureY0, entablatureY0 + 0.56, COLUMN_WHITE, true);
  pushEntablatureRelief(sink, character.entablature, porticoW + 0.8, frontEdge + 0.04, entablatureY0 + 0.28);
  pushBalconyRailing(sink, porticoW * 0.72, frontZ + 0.25, 3.6, character.railing);
}

function pushExedraFront(sink: GeometrySink, character: PavilionCharacter, w: number, h: number, frontZ: number): void {
  const nicheW = Math.min(5.0, w * 0.34);
  const columnH = Math.min(5.85, h - 4.35);
  const z = frontZ + 0.08;

  pushOrientedVerticalPanel(sink, 0, z, 1, 0, nicheW - 0.42, 0.58, 4.18, LAMP_DARK);
  for (const side of [-1, 1]) {
    pushOrientedVerticalPanel(sink, side * (nicheW / 2 - 0.13), z + 0.01, 1, 0, 0.26, 0.58, 4.14, TRIM_WHITE);
  }
  pushSemiDisc(sink, 0, 4.08, z + 0.008, nicheW + 0.44, nicheW * 0.32, TRIM_WHITE, 10);
  pushSemiDisc(sink, 0, 4.12, z + 0.026, nicheW, nicheW * 0.28, BRICK_DARK, 10);
  pushSemiDisc(sink, 0, 4.24, z + 0.04, nicheW * 0.72, nicheW * 0.2, LAMP_DARK, 8);

  for (const x of [-nicheW * 0.37, nicheW * 0.37]) {
    pushClassicalColumn(sink, x, frontZ + 0.52, 0.62, columnH, character.columnRadius, COLUMN_WHITE, { sides: 10 });
  }
  pushBox(sink, 0, frontZ + 0.45, nicheW + 0.65, 0.64, 0.62 + columnH - 0.02, 0.62 + columnH + 0.38, COLUMN_WHITE, true);
  pushEntablatureRelief(sink, character.entablature, nicheW + 0.5, frontZ + 0.8, 0.62 + columnH + 0.18);
  pushSteps(sink, 0, frontZ + 0.72, nicheW + 0.7, 1.35, 2, 0.52, STONE, 0.2);
}

function pushRoofscape(sink: GeometrySink, character: PavilionCharacter, ring: [number, number][], w: number, d: number, h: number): void {
  const frontZ = d / 2;
  if (character.roof === "attic-parapet") {
    pushHipRoof(sink, ring, h, 0.82, ROOF_SLATE, ROOF_SLATE);
    pushBox(sink, 0, frontZ + 0.02, w + 0.3, 0.28, h + 0.12, h + 1.08, BRICK);
    pushBox(sink, 0, -frontZ - 0.02, w + 0.3, 0.28, h + 0.12, h + 1.08, BRICK);
    for (const side of [-1, 1]) {
      pushBox(sink, side * (w / 2 + 0.02), 0, 0.28, d + 0.2, h + 0.12, h + 1.08, BRICK);
      pushBox(sink, side * w * 0.4, frontZ + 0.02, 1.28, 0.48, h + 0.92, h + 1.86, BRICK);
      pushBox(sink, side * w * 0.4, frontZ + 0.02, 1.48, 0.56, h + 1.84, h + 2.0, TRIM_WHITE);
    }
    pushBox(sink, 0, frontZ + 0.04, w + 0.42, 0.34, h + 1.04, h + 1.22, TRIM_WHITE);
    return;
  }
  if (character.roof === "gable") {
    pushGableRoof(sink, ring, h, Math.min(2.8, w * 0.18), ROOF_SLATE, BRICK, ROOF_SLATE);
    return;
  }
  pushHipRoof(sink, ring, h, Math.min(3.0, w * 0.19), ROOF_SLATE, ROOF_SLATE);
}

function pushChimneys(sink: GeometrySink, character: PavilionCharacter, w: number, d: number, h: number): void {
  if (character.chimney === "center") {
    pushBox(sink, 0, -d * 0.08, 0.86, 1.0, h + 0.88, h + 3.36, BRICK_DARK);
    pushBox(sink, 0, -d * 0.08, 1.04, 1.14, h + 3.32, h + 3.52, TRIM_WHITE);
    return;
  }
  for (const side of [-1, 1]) {
    const chimneyX = side * w * 0.33;
    pushBox(sink, chimneyX, -d * 0.12, 0.78, 0.94, h + 0.85, h + 3.34, BRICK_DARK);
    pushBox(sink, chimneyX, -d * 0.12, 0.94, 1.08, h + 3.32, h + 3.5, TRIM_WHITE);
  }
}

/**
 * One Lawn pavilion. The OSM outline is retained for position/orientation, but
 * the rendered core is a clean measured rectangular residence: this prevents
 * attached ranges and garden dependencies from swallowing the pavilion's own
 * massing. Fronts are evidence-backed low-poly interpretations, with documented
 * and inferred characteristics recorded in PAVILION_FRONT_CONFIGS.
 */
export function buildPavilionLandmark(
  group: THREE.Group,
  spec: PavilionSpec,
  materials: WorldMaterials,
  axis: LawnAxis,
): void {
  const character = characterFor(spec);
  const dimensions = pavilionVisualDimensions(spec);
  const w = dimensions.width;
  const d = dimensions.depth;
  const h = dimensions.height;
  const frontZ = d / 2;
  const sink = createSink();

  const ring: [number, number][] = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
  pushBox(sink, 0, 0, w + 0.55, d + 0.55, 0, 0.56, STONE);
  pushBox(sink, 0, 0, w, d, 0.48, h, BRICK);
  pushBox(sink, 0, frontZ + 0.035, w + 0.18, 0.18, h - 0.62, h - 0.28, TRIM_WHITE);
  pushBox(sink, 0, -frontZ - 0.035, w + 0.18, 0.18, h - 0.62, h - 0.28, TRIM_WHITE);
  for (const side of [-1, 1]) {
    pushBox(sink, side * (w / 2 + 0.035), 0, 0.18, d + 0.18, h - 0.62, h - 0.28, TRIM_WHITE);
  }
  pushRoofscape(sink, character, ring, w, d, h);
  pushChimneys(sink, character, w, d, h);

  const seed = hashString(`${spec.id}:windows`);
  pushFacadeOpenings(sink, character, w, h, frontZ, seed);

  if (character.composition === "temple" || character.composition === "hexastyle") {
    pushColossalPortico(sink, character, w, h, frontZ);
  } else if (character.composition === "porch-pediment") {
    pushPorchPedimentFront(sink, character, w, h, frontZ);
  } else if (character.composition === "arcade") {
    pushArcadeFront(sink, character, w, h, frontZ);
  } else if (character.composition === "in-antis") {
    pushInAntisFront(sink, character, w, h, frontZ);
  } else {
    pushExedraFront(sink, character, w, h, frontZ);
  }

  if (character.composition !== "exedra") {
    pushSteps(sink, 0, frontZ + character.porticoDepth - 0.28, w * character.porticoWidthRatio * 0.78, 2.0, 3, 0.58, STONE);
  }

  const body = new THREE.Mesh(buildGeometry(sink), materials.solid);
  body.castShadow = true;
  body.receiveShadow = true;
  const pavilion = new THREE.Group();
  pavilion.name = `landmark-${spec.id}`;
  pavilion.add(body);
  const faceX = -spec.side * axis.dz;
  const faceZ = spec.side * axis.dx;
  pavilion.rotation.y = Math.atan2(faceX, faceZ);
  const anchor = pavilionVisualAnchor(spec, axis);
  pavilion.position.set(anchor.cx, 0, anchor.cz);
  group.add(pavilion);
}
