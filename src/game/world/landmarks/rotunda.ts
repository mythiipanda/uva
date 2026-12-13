import * as THREE from "three";
import type { WorldSnapshot } from "@/types/world";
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
} from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { buildGeometry, colorRGB, createSink, pushQuad, pushQuadHex, pushTri } from "../../render/merge";
import { axisYaw, lawnAxis } from "../lawn";
import { buildLawnSection, ROTUNDA_STAIR, ROTUNDA_WINGS } from "../lawn-section";
import {
  OPENING_RECESS_EVIDENCE,
  pushArchedApertureRelief,
  pushOpeningPlanePanel,
  pushRectangularApertureRelief,
} from "../opening-relief";
import type { TerrainSampler } from "../terrain-sampler";
import {
  pushBeamBetween,
  pushBox,
  pushClassicalColumn,
  pushOrientedVerticalPanel,
  pushPediment,
  pushPrism,
  pushRecessedPediment,
  pushVerticalDisc,
} from "./classical";

export const ROTUNDA_MEASURED_HEIGHT_EVIDENCE = {
  source: ".artifacts/lidar-object-measurements.v1.json",
  packedHeightMeters: 15.1,
  roofMassingMeters: 20.1,
  peakMeters: 24.27,
  q98Meters: 24.265,
  plausibilityBandMeters: [22, 26],
  confidenceClass: "complex",
} as const;

export const ROTUNDA_ARCHITECTURAL_HEIGHT_EVIDENCE = {
  source: "UVA Rotunda Historic Structure Report Update, 2022",
  wallBeforeDomeMeters: 17.786,
  domeRiseMeters: 5.791,
  porticoColumnShaftMeters: 7.163,
} as const;

export const ROTUNDA_HABS_MEASURED_ELEVATION_EVIDENCE = {
  source: "Historic American Buildings Survey, University of Virginia Rotunda, HABS VA-193-A sheet 1 south facade elevation",
  columnHeightMeters: 28.5 * 0.3048,
  entablatureHeightMeters: (5 + 4 / 12) * 0.3048,
  // The sheet does not print a numeric pediment rise. This value is the
  // existing measured-elevation reading: the drawn triangular rise is about
  // 0.45 of the pediment half-span, and it is retained only as a proportioned
  // elevation correction rather than joinery-level evidence.
  derivedPedimentRiseMeters: 3.8,
  // The same sheet labels the columns as three feet in diameter. The visual
  // radius remains collision-preserving below because the shared collision
  // contract is outside this lane's ownership.
  columnDiameterMeters: 3 * 0.3048,
} as const;

export const ROTUNDA_MEASURED_TERRAIN_GROUNDING = {
  source: "USGS VA_Central_D24 terrain sampler plus shipped Lawn physical section; north/rear grade is lower than the south stair-bottom reference",
  podiumBottomY: -2.05,
  rearMassingBottomY: -4.25,
  annotation: "Extends existing basement/retaining masses down into measured lower north and side grades without changing footprint, collision polygons, terrace elevations, or above-grade massing. The deeper rear value follows the measured northeast/northwest slope at the rear-wing outer corners. Exact exposed north-face basement fenestration is not evidenced in the south-elevation sheet and is therefore not invented.",
} as const;

const SOFFIT_SHADOW = 0xb0a696;
const STAIR_RISER_SHADOW = 0x8f887d;
const STAIR_SIDE_STONE = 0xd0c8ba;
const podiumTerraceY = 2.1;
const porticoColumnHeight = ROTUNDA_HABS_MEASURED_ELEVATION_EVIDENCE.columnHeightMeters;

export const ROTUNDA_SOUTH_PORTICO_MODEL = {
  z: 12.55,
  columnXs: [-6.55, -3.93, -1.31, 1.31, 3.93, 6.55],
  frontColumnZOffset: 1,
  returnColumnZOffset: -1.55,
  frontColumnRadius: 0.43,
  returnColumnRadius: 0.4,
} as const;

export const ROTUNDA_PORTICO_ORDER_MODEL = {
  source: "HABS VA-193-A south elevation raster reading; restrained walking-scale cadence, not joinery-level reconstruction",
  horizontalBlockCount: 36,
  horizontalCourseWidthMeters: 15,
  horizontalBlockWidthMeters: 0.18,
  horizontalBlockHeightMeters: 0.28,
  horizontalBlockProjectionMeters: 0.082,
  rakingBlocksPerSlope: 18,
  rakingBlockLengthMeters: 0.28,
  rakingBlockHeightMeters: 0.17,
  rakingBlockInsetMeters: 0.19,
  doorLeaves: 2,
  doorPanelRowsPerLeaf: 4,
  doorPanelFieldCount: 8,
  doorPanelProjectionMeters: 0.032,
  inference: "Counts are bounded raster-reading cadence targets. Blocks and door panels are shallow open-face construction cues; no dentil carving, modillions, hardware, hinges, wood grain, or joinery-level profiles are claimed.",
} as const;

export const ROTUNDA_CLOSE_RANGE_DETAIL_MODEL = {
  source: "UVA Rotunda Historic Structure Report Update, 2022; walking-depth interpretation of the documented portico order and sash openings",
  drumWindowRevealMeters: OPENING_RECESS_EVIDENCE.revealDepthMeters,
  openingRevealEvidenceMeters: [
    OPENING_RECESS_EVIDENCE.minimumEvidenceBoundedRevealMeters,
    OPENING_RECESS_EVIDENCE.maximumEvidenceBoundedRevealMeters,
  ],
  openingConstructionClassification: OPENING_RECESS_EVIDENCE.classification,
  porticoSoffitReliefMeters: 0.18,
  soffitShadowHex: SOFFIT_SHADOW,
  capitalCueHeightMeters: 0.58,
  domeSphericalCapRadiusMeters: 14.7848,
  habsDomeRadiusMeters: 11.7348,
  porticoCapitalOrder: "Corinthian",
  capitalLeafCueCount: 5,
  capitalLeafTierCount: 2,
  porticoSoffitRecessMeters: 0.12,
  tympanumRecessDepthMeters: 0.22,
  stairRiserShadowHex: STAIR_RISER_SHADOW,
  lowerFanlightArchSegments: 5,
  lowerFanlightMuntinCount: 3,
  lowerWingFanlightBaysPerWing: 5,
  stairHandrailPostCountPerSide: 6,
  inference: "Soffit recession, two-tier interleaved Corinthian leaf-crown massing with stepped projecting abacus, recessed pediment tympana, spherical shallow-dome shell, shallow individual stair tread/riser masses, continuous metal side rails, semicircular lower fanlight trim, radiating muntin cues, five-bay lower-wing rhythm compression, and terrace baluster rhythm are restrained low-poly construction-depth cues, not claimed carving-level, joinery-level, or HABS-exact reconstruction.",
} as const;

const entablatureBaseY = podiumTerraceY + porticoColumnHeight;
const entablatureTopY = entablatureBaseY + ROTUNDA_HABS_MEASURED_ELEVATION_EVIDENCE.entablatureHeightMeters;
const pedimentApexY = entablatureTopY + ROTUNDA_HABS_MEASURED_ELEVATION_EVIDENCE.derivedPedimentRiseMeters;
const domeSpringingY = ROTUNDA_ARCHITECTURAL_HEIGHT_EVIDENCE.wallBeforeDomeMeters;
const domeCrownY = domeSpringingY + ROTUNDA_ARCHITECTURAL_HEIGHT_EVIDENCE.domeRiseMeters;

export const ROTUNDA_VERTICAL_PROPORTIONS = {
  podium: {
    terraceY: podiumTerraceY,
    stepCount: ROTUNDA_STAIR.count,
  },
  drum: {
    radius: 10.8,
    orderTopY: entablatureTopY,
  },
  portico: {
    columnHeight: porticoColumnHeight,
    entablatureBaseY,
    entablatureTopY,
    pedimentApexY,
    southDepth: 6.2,
    northDepth: 3.15,
  },
  dome: {
    radius: 11.7348,
    springingY: domeSpringingY,
    crownY: domeCrownY,
  },
  cap: {
    peakY: ROTUNDA_MEASURED_HEIGHT_EVIDENCE.peakMeters,
  },
  rearMassing: {
    wallY: 6.25,
    roofY: 6.7,
    wingCenterX: 13.6,
    wingWidth: 10,
    wingCenterZ: -15.2,
    wingDepth: 13.6,
  },
} as const;

/** Smooth-shaded shallow spherical-cap dome shell. The shared dome helper is
 * a hemisphere tangent to the springing plane; at the Rotunda's measured low
 * rise that vertical rim tangent reads as an inflated balloon. This cap keeps
 * the measured rise and HABS radius but uses the larger sphere radius implied
 * by those two constraints, giving a finite rim slope and a shallow saucer-like
 * silhouette without changing the height evidence. */
function pushShallowRotundaDome(
  sink: ReturnType<typeof createSink>,
  cx: number,
  cz: number,
  radius: number,
  yBase: number,
  rise: number,
  segments: number,
  rings: number,
  hex: number,
): void {
  const [r, g, b] = colorRGB(hex);
  const sphereRadius = (radius * radius + rise * rise) / (2 * rise);
  const centerDrop = sphereRadius - rise;
  const point = (angle: number, q: number): { position: [number, number, number]; normal: [number, number, number] } => {
    const radial = radius * q;
    const vertical = Math.sqrt(Math.max(0.0001, sphereRadius * sphereRadius - radial * radial));
    const radialSlope = q <= 0 ? 0 : radial / vertical;
    const normalLength = Math.hypot(radialSlope, 1) || 1;
    return {
      position: [
        cx + Math.sin(angle) * radial,
        yBase + vertical - centerDrop,
        cz + Math.cos(angle) * radial,
      ],
      normal: [
        (Math.sin(angle) * radialSlope) / normalLength,
        1 / normalLength,
        (Math.cos(angle) * radialSlope) / normalLength,
      ],
    };
  };
  const emit = (
    a: ReturnType<typeof point>,
    c: ReturnType<typeof point>,
    d: ReturnType<typeof point>,
    ta: number,
    tc: number,
    td: number,
  ): void => {
    sink.positions.push(
      a.position[0], a.position[1], a.position[2],
      c.position[0], c.position[1], c.position[2],
      d.position[0], d.position[1], d.position[2],
    );
    sink.normals.push(
      a.normal[0], a.normal[1], a.normal[2],
      c.normal[0], c.normal[1], c.normal[2],
      d.normal[0], d.normal[1], d.normal[2],
    );
    sink.colors.push(r * ta, g * ta, b * ta, r * tc, g * tc, b * tc, r * td, g * td, b * td);
    sink.triangleCount += 1;
  };
  // Use the same outer-to-inner ring triangulation as the proven shared dome
  // helper; only the radial height profile differs. This avoids duplicate or
  // reverse-wound center-fan triangles at the springing silhouette.
  for (let band = 0; band < rings; band += 1) {
    const q0 = 1 - band / rings;
    const q1 = 1 - (band + 1) / rings;
    for (let i = 0; i < segments; i += 1) {
      const a0 = (i / segments) * Math.PI * 2;
      const a1 = ((i + 1) / segments) * Math.PI * 2;
      const p00 = point(a0, q0);
      const p01 = point(a1, q0);
      const p11 = point(a1, q1);
      const p10 = point(a0, q1);
      // The HABS south elevation and photographic evidence show horizontal
      // metal course lines rather than a blank balloon. Each existing ring
      // boundary carries a restrained lower-edge shadow and upper-edge lift,
      // so the course reading costs zero added triangles and does not invent
      // radial seam spacing or panel dimensions.
      const lowerCourseEdgeTint = 0.93;
      const upperCourseEdgeTint = 1.0;
      emit(p00, p01, p11, lowerCourseEdgeTint, lowerCourseEdgeTint, upperCourseEdgeTint);
      if (band < rings - 1) emit(p00, p11, p10, lowerCourseEdgeTint, upperCourseEdgeTint, upperCourseEdgeTint);
    }
  }
}

/** One shallow step surface module. Unlike the former ground-extending
 * monochrome boxes, exposed treads and one-riser faces are color-separated;
 * the side cheeks remain solid masonry to grade so the modules never read as
 * floating slabs in glancing walking views. */
function pushSouthStairStep(
  sink: ReturnType<typeof createSink>,
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  y0: number,
  y1: number,
): void {
  const [tr, tg, tb] = colorRGB(TRIM_WHITE);
  const [rr, rg, rb] = colorRGB(STAIR_RISER_SHADOW);
  const [sr, sg, sb] = colorRGB(STAIR_SIDE_STONE);
  pushQuad(sink, x0, y1, z0, x1, y1, z0, x1, y1, z1, x0, y1, z1, 0, 1, 0, tr, tg, tb);
  pushQuad(sink, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, 0, 0, 1, rr, rg, rb);
  // Side cheeks continue to grade as solid masonry. This is the physical
  // construction that prevents the shallow treads reading as floating slabs
  // from a glancing walking view, while the front riser faces remain only one
  // step tall.
  pushQuad(sink, x0, 0, z0, x0, 0, z1, x0, y1, z1, x0, y1, z0, -1, 0, 0, sr, sg, sb);
  pushQuad(sink, x1, 0, z0, x1, 0, z1, x1, y1, z1, x1, y1, z0, 1, 0, 0, sr, sg, sb);
}

/** Broad south entry stair built as fifteen separate shallow stone treads.
 * The centers, widths, heights, and total run remain exactly the shared Lawn
 * physical-section values consumed by collision; only the redundant buried
 * massing and painted strip overlay are replaced. */
function pushSouthStairConstruction(sink: ReturnType<typeof createSink>, terraceY: number): void {
  const stepDepth = ROTUNDA_STAIR.depth / ROTUNDA_STAIR.count;
  const drop = terraceY / ROTUNDA_STAIR.count;
  const halfWidth = ROTUNDA_STAIR.width / 2;
  for (let i = 0; i < ROTUNDA_STAIR.count; i += 1) {
    const z0 = ROTUNDA_STAIR.startT + i * stepDepth;
    const z1 = z0 + stepDepth;
    const y1 = terraceY - i * drop;
    const y0 = Math.max(0, terraceY - (i + 1) * drop);
    pushSouthStairStep(sink, -halfWidth, halfWidth, z0, z1, y0, y1);
  }
}

/** Dark metal pipe handrails following the broad south stair. The rails sit
 * just inside the outermost tread edges rather than floating beyond them; end
 * posts are slightly heavier than intermediate posts, with no invented center
 * rail or ornamental ironwork. */
function pushSouthStairHandrails(sink: ReturnType<typeof createSink>, terraceY: number): void {
  const stepDepth = ROTUNDA_STAIR.depth / ROTUNDA_STAIR.count;
  const drop = terraceY / ROTUNDA_STAIR.count;
  const halfWidth = ROTUNDA_STAIR.width / 2 - 0.12;
  const railHeight = 0.84;
  const z0 = ROTUNDA_STAIR.startT + 0.16;
  const z1 = ROTUNDA_STAIR.startT + ROTUNDA_STAIR.depth - 0.12;
  const stairYAt = (z: number): number => {
    const treadIndex = Math.min(ROTUNDA_STAIR.count - 1, Math.max(0, Math.floor((z - ROTUNDA_STAIR.startT) / stepDepth)));
    return terraceY - treadIndex * drop;
  };
  for (const side of [-1, 1]) {
    const x = side * halfWidth;
    pushBeamBetween(sink, [x, stairYAt(z0) + railHeight, z0], [x, stairYAt(z1) + railHeight, z1], 0.105, LAMP_DARK);
    for (let i = 0; i < ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.stairHandrailPostCountPerSide; i += 1) {
      const f = i / (ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.stairHandrailPostCountPerSide - 1);
      const z = z0 + (z1 - z0) * f;
      const treadY = stairYAt(z);
      const endPost = i === 0 || i === ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.stairHandrailPostCountPerSide - 1;
      pushBeamBetween(sink, [x, treadY + 0.01, z], [x, treadY + railHeight - 0.02, z], endPost ? 0.082 : 0.064, LAMP_DARK);
    }
  }
}

interface VerticalPlaneFrame {
  cx: number;
  cz: number;
  /** Horizontal in-plane direction. */
  ux: number;
  uz: number;
  /** Outward facade normal in plan. */
  nx: number;
  nz: number;
}

type PlanePoint = [number, number, number];

function planePoint(frame: VerticalPlaneFrame, h: number, y: number, outwardOffset: number): PlanePoint {
  return [
    frame.cx + frame.ux * h + frame.nx * outwardOffset,
    y,
    frame.cz + frame.uz * h + frame.nz * outwardOffset,
  ];
}

/** Orientation-aware planar triangle in a vertical facade plane. Wall-backed
 * fanlight pieces pass `singleSidedOutward` to halve cost; freestanding
 * baluster cues retain the duplicate reverse winding needed for both sides. */
function pushPlaneTriangleDouble(
  sink: ReturnType<typeof createSink>,
  a: PlanePoint,
  b: PlanePoint,
  c: PlanePoint,
  frame: VerticalPlaneFrame,
  hex: number,
  singleSidedOutward = false,
): void {
  const [r, g, bl] = colorRGB(hex);
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acy = c[1] - a[1];
  const acz = c[2] - a[2];
  const crossX = aby * acz - abz * acy;
  const crossZ = abx * acy - aby * acx;
  const facesOutward = crossX * frame.nx + crossZ * frame.nz >= 0;
  if (facesOutward) {
    pushTri(sink, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], frame.nx, 0, frame.nz, r, g, bl);
    if (!singleSidedOutward) pushTri(sink, a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2], -frame.nx, 0, -frame.nz, r, g, bl);
  } else {
    pushTri(sink, a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2], frame.nx, 0, frame.nz, r, g, bl);
    if (!singleSidedOutward) pushTri(sink, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], -frame.nx, 0, -frame.nz, r, g, bl);
  }
}

function pushPlaneQuadDouble(
  sink: ReturnType<typeof createSink>,
  a: PlanePoint,
  b: PlanePoint,
  c: PlanePoint,
  d: PlanePoint,
  frame: VerticalPlaneFrame,
  hex: number,
  singleSidedOutward = false,
): void {
  pushPlaneTriangleDouble(sink, a, b, c, frame, hex, singleSidedOutward);
  pushPlaneTriangleDouble(sink, a, c, d, frame, hex, singleSidedOutward);
}

function pushPlanePanel(
  sink: ReturnType<typeof createSink>,
  frame: VerticalPlaneFrame,
  h0: number,
  h1: number,
  y0: number,
  y1: number,
  outwardOffset: number,
  hex: number,
  singleSidedOutward = false,
): void {
  pushPlaneQuadDouble(
    sink,
    planePoint(frame, h0, y0, outwardOffset),
    planePoint(frame, h1, y0, outwardOffset),
    planePoint(frame, h1, y1, outwardOffset),
    planePoint(frame, h0, y1, outwardOffset),
    frame,
    hex,
    singleSidedOutward,
  );
}

/** Narrow rectangular strip lying in the facade plane, used for fanlight
 * muntins without paying the cost of six-sided beam prisms for every ray. */
function pushPlaneStrip(
  sink: ReturnType<typeof createSink>,
  frame: VerticalPlaneFrame,
  h0: number,
  y0: number,
  h1: number,
  y1: number,
  width: number,
  outwardOffset: number,
  hex: number,
  singleSidedOutward = false,
): void {
  const dh = h1 - h0;
  const dy = y1 - y0;
  const length = Math.hypot(dh, dy) || 1;
  const ph = (-dy / length) * width * 0.5;
  const py = (dh / length) * width * 0.5;
  pushPlaneQuadDouble(
    sink,
    planePoint(frame, h0 - ph, y0 - py, outwardOffset),
    planePoint(frame, h0 + ph, y0 + py, outwardOffset),
    planePoint(frame, h1 + ph, y1 + py, outwardOffset),
    planePoint(frame, h1 - ph, y1 - py, outwardOffset),
    frame,
    hex,
    singleSidedOutward,
  );
}

/** Semicircular arched lower-level fanlight assembly. The shared aperture
 * helper gives the opening real jamb thickness and setback glazing; only the
 * restrained radiating sash cues remain local planar construction. Muntin
 * spacing is inferred walking-scale construction rather than measured joinery. */
function pushArchedFanlightAssembly(
  sink: ReturnType<typeof createSink>,
  frame: VerticalPlaneFrame,
  y0: number,
  width: number,
  height: number,
  glassHex: number = GLASS,
): void {
  const radius = width * 0.5;
  const rectangularHeight = Math.max(0.18, height - radius);
  const springY = y0 + rectangularHeight;
  const planes = pushArchedApertureRelief(sink, sink, frame, y0, width, rectangularHeight, {
    masonryHex: STONE,
    revealHex: TRIM_WHITE,
    trimHex: TRIM_WHITE,
    glassHex,
    trimWidthMeters: Math.min(0.12, width * 0.085),
    archSegments: ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.lowerFanlightArchSegments,
    revealDepthMeters: OPENING_RECESS_EVIDENCE.revealDepthMeters,
  });
  const verticalMuntinOffset = planes.sashFaceOffsetMeters;
  const radialMuntinOffset = planes.sashFaceOffsetMeters + 0.008;

  // Inferred fanlight rays: one vertical sash bar continues into the crown,
  // with two diagonal rays. The radial bars sit 8 mm proud of the vertical
  // center bar so intersecting sash cues are physically separated rather than
  // coplanar z-fighting cards; all remain far behind the masonry annulus.
  pushPlaneStrip(sink, frame, 0, y0 + 0.05, 0, springY + radius * 0.86, 0.052, verticalMuntinOffset, TRIM_WHITE, true);
  for (const angle of [Math.PI * 0.25, Math.PI * 0.75]) {
    pushPlaneStrip(
      sink,
      frame,
      0,
      springY,
      Math.cos(angle) * radius * 0.86,
      springY + Math.sin(angle) * radius * 0.86,
      0.048,
      radialMuntinOffset,
      TRIM_WHITE,
      true,
    );
  }
}

/** Additional Rotunda-specific sash divisions over the shared single-meeting-
 * rail aperture. The HABS elevation and photographic reference read as a
 * four-lite-wide, five-row sash rhythm at walking distance. This adds only
 * the restrained interior bars; exact historic putty profiles and sash joinery
 * are not claimed. */
function pushRotundaSashGrid(
  sink: ReturnType<typeof createSink>,
  frame: VerticalPlaneFrame,
  centerY: number,
  width: number,
  height: number,
  outwardOffset: number,
): void {
  const y0 = centerY - height / 2 + 0.045;
  const y1 = centerY + height / 2 - 0.045;
  const half = width / 2 - 0.04;
  for (const h of [-width / 6, 0, width / 6]) {
    pushPlaneStrip(sink, frame, h, y0, h, y1, 0.038, outwardOffset, TRIM_WHITE, true);
  }
  for (const fraction of [1 / 5, 2 / 5, 3 / 5, 4 / 5]) {
    const y = centerY - height / 2 + height * fraction;
    pushPlaneStrip(sink, frame, -half, y, half, y, 0.036, outwardOffset, TRIM_WHITE, true);
  }
}

/** Dense south horizontal cornice-block course. The blocks are deliberately
 * open-face construction, and the warm shadow backing is occlusion-aware:
 * only the exposed gaps and half-width end gaps emit plates. No backing area
 * continues underneath an opaque block, while side, underside, and back cap
 * faces remain omitted because they would multiply cost without changing the
 * measured silhouette. */
function pushSouthCorniceBlockCourse(
  sink: ReturnType<typeof createSink>,
  entablatureFaceZ: number,
  y0: number,
  y1: number,
): void {
  const model = ROTUNDA_PORTICO_ORDER_MODEL;
  const halfWidth = model.horizontalCourseWidthMeters / 2;
  const spacing = model.horizontalCourseWidthMeters / model.horizontalBlockCount;
  const backingZ = entablatureFaceZ + 0.015;
  const frontZ = backingZ + model.horizontalBlockProjectionMeters;
  const blockHalfWidth = model.horizontalBlockWidthMeters / 2;
  const blockCenter = (index: number) => -halfWidth + spacing * (index + 0.5);
  const gapRanges: Array<[number, number]> = [
    [-halfWidth, blockCenter(0) - blockHalfWidth],
  ];
  for (let i = 0; i < model.horizontalBlockCount - 1; i += 1) {
    gapRanges.push([
      blockCenter(i) + blockHalfWidth,
      blockCenter(i + 1) - blockHalfWidth,
    ]);
  }
  gapRanges.push([
    blockCenter(model.horizontalBlockCount - 1) + blockHalfWidth,
    halfWidth,
  ]);
  for (const [x0, x1] of gapRanges) {
    pushQuadHex(
      sink,
      [x0, y0, backingZ],
      [x1, y0, backingZ],
      [x1, y1, backingZ],
      [x0, y1, backingZ],
      [0, 0, 1],
      SOFFIT_SHADOW,
      0.9,
    );
  }
  for (let i = 0; i < model.horizontalBlockCount; i += 1) {
    const cx = -halfWidth + spacing * (i + 0.5);
    const x0 = cx - model.horizontalBlockWidthMeters / 2;
    const x1 = cx + model.horizontalBlockWidthMeters / 2;
    pushQuadHex(
      sink,
      [x0, y0, frontZ],
      [x1, y0, frontZ],
      [x1, y1, frontZ],
      [x0, y1, frontZ],
      [0, 0, 1],
      COLUMN_WHITE,
      0.99,
    );
  }
}

function pushSlopeAlignedVerticalRect(
  sink: ReturnType<typeof createSink>,
  cx: number,
  cy: number,
  z: number,
  tangentX: number,
  tangentY: number,
  inwardX: number,
  inwardY: number,
  length: number,
  width: number,
  hex: number,
  tint: number,
): void {
  const ht = length / 2;
  const hw = width / 2;
  const corner = (tm: number, wm: number): [number, number, number] => [
    cx + tangentX * ht * tm + inwardX * hw * wm,
    cy + tangentY * ht * tm + inwardY * hw * wm,
    z,
  ];
  pushQuadHex(
    sink,
    corner(-1, -1),
    corner(1, -1),
    corner(1, 1),
    corner(-1, 1),
    [0, 0, 1],
    hex,
    tint,
  );
}

/** Raking-cornice block cadence inset just inside the pediment slope. Each
 * block is a slope-aligned vertical relief plate rather than a closed box. The
 * shadow backing is occlusion-aware rather than continuous underneath them:
 * seventeen central plates occupy only the gaps between the eighteen blocks,
 * while two narrow crosswise margin strips run beside the narrower blocks.
 * The backing remains recessed 12 mm behind the block fronts without coplanar
 * duplicate cards or hidden fill. */
function pushRakingCorniceBlocks(
  sink: ReturnType<typeof createSink>,
  width: number,
  baseY: number,
  apexY: number,
  z: number,
): void {
  const model = ROTUNDA_PORTICO_ORDER_MODEL;
  const halfWidth = width / 2;
  const rise = apexY - baseY;
  const slopeLength = Math.hypot(halfWidth, rise);
  const backingZ = z - 0.012;
  for (const sign of [-1, 1]) {
    const tangentX = (-sign * halfWidth) / slopeLength;
    const tangentY = rise / slopeLength;
    const inwardX = (-sign * rise) / slopeLength;
    const inwardY = -halfWidth / slopeLength;
    const centerAtS = (s: number, crosswiseOffset = 0): [number, number] => {
      const t = s / slopeLength;
      const edgeX = sign * halfWidth * (1 - t);
      const edgeY = baseY + rise * t;
      return [
        edgeX + inwardX * (model.rakingBlockInsetMeters + crosswiseOffset),
        edgeY + inwardY * (model.rakingBlockInsetMeters + crosswiseOffset) + 0.1,
      ];
    };
    const spacingS = slopeLength / model.rakingBlocksPerSlope;
    const interiorGapLength = spacingS - model.rakingBlockLengthMeters;
    const emitBackingPlate = (centerS: number, length: number, plateWidth: number, crosswiseOffset = 0): void => {
      const [cx, cy] = centerAtS(centerS, crosswiseOffset);
      pushSlopeAlignedVerticalRect(
        sink,
        cx,
        cy,
        backingZ,
        tangentX,
        tangentY,
        inwardX,
        inwardY,
        length,
        plateWidth,
        SOFFIT_SHADOW,
        0.82,
      );
    };
    for (let i = 0; i < model.rakingBlocksPerSlope - 1; i += 1) {
      emitBackingPlate((i + 1) * spacingS, interiorGapLength, model.rakingBlockHeightMeters);
    }
    // The prior continuous bed extended 40 mm beyond each side of the narrower
    // block plates. Preserve those visible margins as continuous side strips
    // while removing exactly the hidden central bed underneath the blocks.
    const marginWidth = 0.04;
    const marginOffset = model.rakingBlockHeightMeters / 2 + marginWidth / 2;
    for (const crosswiseSign of [-1, 1]) {
      emitBackingPlate(slopeLength / 2, slopeLength * 0.94, marginWidth, crosswiseSign * marginOffset);
    }
    for (let i = 0; i < model.rakingBlocksPerSlope; i += 1) {
      const t = (i + 0.5) / model.rakingBlocksPerSlope;
      const edgeX = sign * halfWidth * (1 - t);
      const edgeY = baseY + rise * t;
      pushSlopeAlignedVerticalRect(
        sink,
        edgeX + inwardX * model.rakingBlockInsetMeters,
        edgeY + inwardY * model.rakingBlockInsetMeters + 0.1,
        z,
        tangentX,
        tangentY,
        inwardX,
        inwardY,
        model.rakingBlockLengthMeters,
        model.rakingBlockHeightMeters,
        COLUMN_WHITE,
        0.98,
      );
    }
  }
}

/** One shallow raised door-panel field. The front plane is physically proud
 * of the leaf and is connected by four narrow edge faces, so the panel is real
 * relief rather than a coplanar color card; the back face is omitted because it
 * can never be visible inside the closed leaf construction. */
function pushDoorPanelField(
  sink: ReturnType<typeof createSink>,
  frame: VerticalPlaneFrame,
  h0: number,
  h1: number,
  y0: number,
  y1: number,
  leafOffset: number,
  projection: number,
): void {
  const frontOffset = leafOffset + projection;
  pushOpeningPlanePanel(sink, frame, h0, h1, y0, y1, frontOffset, BRONZE, 1.22);
  const edgeTint = 0.52;
  pushQuadHex(
    sink,
    planePoint(frame, h0, y0, leafOffset),
    planePoint(frame, h0, y0, frontOffset),
    planePoint(frame, h0, y1, frontOffset),
    planePoint(frame, h0, y1, leafOffset),
    [-frame.ux, 0, -frame.uz],
    BRONZE,
    edgeTint,
  );
  pushQuadHex(
    sink,
    planePoint(frame, h1, y0, leafOffset),
    planePoint(frame, h1, y0, frontOffset),
    planePoint(frame, h1, y1, frontOffset),
    planePoint(frame, h1, y1, leafOffset),
    [frame.ux, 0, frame.uz],
    BRONZE,
    edgeTint,
  );
  pushQuadHex(
    sink,
    planePoint(frame, h0, y0, leafOffset),
    planePoint(frame, h1, y0, leafOffset),
    planePoint(frame, h1, y0, frontOffset),
    planePoint(frame, h0, y0, frontOffset),
    [0, -1, 0],
    BRONZE,
    edgeTint,
  );
  pushQuadHex(
    sink,
    planePoint(frame, h0, y1, leafOffset),
    planePoint(frame, h1, y1, leafOffset),
    planePoint(frame, h1, y1, frontOffset),
    planePoint(frame, h0, y1, frontOffset),
    [0, 1, 0],
    BRONZE,
    edgeTint,
  );
}

/** Four vertically stacked raised panel fields in one door leaf, separated by
 * restrained stiles and rails. The grid uses adjacent non-overlapping planar
 * strips rather than a continuous flat leaf decal underneath the panels. */
function pushPaneledDoorLeaf(
  sink: ReturnType<typeof createSink>,
  frame: VerticalPlaneFrame,
  h0: number,
  h1: number,
  y0: number,
  y1: number,
  leafOffset: number,
): void {
  const rows = ROTUNDA_PORTICO_ORDER_MODEL.doorPanelRowsPerLeaf;
  const stileWidth = 0.22;
  const bottomRail = 0.18;
  const topRail = 0.18;
  const middleRail = 0.11;
  const height = y1 - y0;
  const panelHeight = (height - bottomRail - topRail - middleRail * (rows - 1)) / rows;
  const innerH0 = h0 + stileWidth;
  const innerH1 = h1 - stileWidth;
  pushOpeningPlanePanel(sink, frame, h0, innerH0, y0, y1, leafOffset, BRONZE, 0.84);
  pushOpeningPlanePanel(sink, frame, innerH1, h1, y0, y1, leafOffset, BRONZE, 0.84);
  pushOpeningPlanePanel(sink, frame, innerH0, innerH1, y0, y0 + bottomRail, leafOffset, BRONZE, 0.82);
  pushOpeningPlanePanel(sink, frame, innerH0, innerH1, y1 - topRail, y1, leafOffset, BRONZE, 0.82);
  let panelY0 = y0 + bottomRail;
  for (let row = 0; row < rows; row += 1) {
    const panelY1 = panelY0 + panelHeight;
    pushDoorPanelField(
      sink,
      frame,
      innerH0,
      innerH1,
      panelY0,
      panelY1,
      leafOffset,
      ROTUNDA_PORTICO_ORDER_MODEL.doorPanelProjectionMeters,
    );
    if (row < rows - 1) {
      pushOpeningPlanePanel(sink, frame, innerH0, innerH1, panelY1, panelY1 + middleRail, leafOffset, BRONZE, 0.82);
      panelY0 = panelY1 + middleRail;
    }
  }
}

/** Restrained planar pedimented head used only where the measured HABS south
 * elevation shows triangular caps over the first-floor door and flanking sash
 * windows. The pieces are thin walking-scale construction cues layered proud
 * of the already physical lintels, not carved ornament. */
function pushPlanarPedimentedHead(
  sink: ReturnType<typeof createSink>,
  frame: VerticalPlaneFrame,
  baseY: number,
  width: number,
  rise: number,
  outwardOffset: number,
): void {
  const half = width / 2;
  const trim = Math.min(0.105, width * 0.04);
  const innerHalf = half - trim * 0.75;
  const panelBaseY = baseY + trim * 0.42;
  const apexY = baseY + rise;
  const panelApexY = apexY - trim * 0.85;
  pushPlaneTriangleDouble(
    sink,
    planePoint(frame, -innerHalf, panelBaseY, outwardOffset - 0.008),
    planePoint(frame, innerHalf, panelBaseY, outwardOffset - 0.008),
    planePoint(frame, 0, panelApexY, outwardOffset - 0.008),
    frame,
    TRIM_WHITE,
    true,
  );
  pushPlaneStrip(sink, frame, -half, baseY, half, baseY, trim, outwardOffset, TRIM_WHITE, true);
  pushPlaneStrip(sink, frame, -half, baseY, 0, apexY, trim, outwardOffset, TRIM_WHITE, true);
  pushPlaneStrip(sink, frame, 0, apexY, half, baseY, trim, outwardOffset, TRIM_WHITE, true);
}

/** Larger arched lower-terrace doorway bay. HABS/photographic evidence shows
 * dark arched doorways beside the broad stair within the same fanlight arcade
 * family. Dimensions are compressed to the existing five-bay terrace rhythm;
 * no interior plan or door joinery is invented. */
function pushArchedPassageAssembly(
  sink: ReturnType<typeof createSink>,
  frame: VerticalPlaneFrame,
  y0: number,
  width: number,
  height: number,
): void {
  const radius = width * 0.5;
  const rectangularHeight = Math.max(0.18, height - radius);
  const springY = y0 + rectangularHeight;
  const planes = pushArchedApertureRelief(sink, sink, frame, y0, width, rectangularHeight, {
    masonryHex: STONE,
    revealHex: TRIM_WHITE,
    trimHex: TRIM_WHITE,
    glassHex: LAMP_DARK,
    glassTint: 0.72,
    trimWidthMeters: 0.13,
    archSegments: ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.lowerFanlightArchSegments,
    revealDepthMeters: OPENING_RECESS_EVIDENCE.revealDepthMeters,
    physicalSill: false,
  });
  // A single transom bar separates the dark doorway portion from the arched
  // fanlight zone without inventing panel or hinge-level joinery.
  pushPlaneStrip(
    sink,
    frame,
    -width / 2 + 0.05,
    springY,
    width / 2 - 0.05,
    springY,
    0.07,
    planes.sashFaceOffsetMeters + 0.006,
    TRIM_WHITE,
    true,
  );
}

function archPanel(
  sink: ReturnType<typeof createSink>,
  angle: number,
  radius: number,
  y0: number,
  width: number,
  height: number,
): void {
  const radialX = Math.sin(angle);
  const radialZ = Math.cos(angle);
  pushArchedFanlightAssembly(
    sink,
    {
      cx: radialX * radius,
      cz: radialZ * radius,
      ux: Math.cos(angle),
      uz: -Math.sin(angle),
      nx: radialX,
      nz: radialZ,
    },
    y0,
    width,
    height,
  );
}

/** Restrained Corinthian bell-and-leaf massing layered over the shared
 * simplified capital. The Rotunda evidence supports the Corinthian portico
 * order; these clustered tapered masses correct the prior Ionic-looking paired
 * blocks without pretending to reconstruct individual carved acanthus leaves. */
function pushPorticoCapitalCue(sink: ReturnType<typeof createSink>, x: number, z: number, topY: number, radius: number): void {
  // Two interleaved tiers of angular acanthus leaf cues seated on the column's
  // own smooth capital bell. Each leaf is a diamond-section taper that curls
  // outward as it rises; the tiers are sized so their tips protrude past the
  // smooth 1.31r flare of the shared capital instead of being buried inside
  // it, which is what lets the leaf crown read as a crisp angular silhouette
  // rather than a smooth echinus at walking distance. The column top slab
  // already serves as the abacus, so no duplicate slab is layered here.
  const leafCount = ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.capitalLeafCueCount;
  for (let i = 0; i < leafCount; i += 1) {
    const angle = (i / leafCount) * Math.PI * 2;
    const lx = x + Math.sin(angle) * radius * 0.92;
    const lz = z + Math.cos(angle) * radius * 0.92;
    pushPrism(sink, lx, lz, radius * 0.16, radius * 0.42, topY - 0.52, topY - 0.24, 4, COLUMN_WHITE, false, false);
  }
  for (let i = 0; i < leafCount; i += 1) {
    const angle = ((i + 0.5) / leafCount) * Math.PI * 2;
    const lx = x + Math.sin(angle) * radius * 1.0;
    const lz = z + Math.cos(angle) * radius * 1.0;
    pushPrism(sink, lx, lz, radius * 0.15, radius * 0.5, topY - 0.36, topY - 0.06, 4, COLUMN_WHITE, false, false);
  }
}

/** Perimeter architrave beams plus an inset ceiling plane. Replacing the
 * former solid shallow slab leaves a real covered void between the columns;
 * the ceiling sits higher than the beam undersides by the documented
 * low-poly recess cue rather than reading as a painted graphic. */
function pushPorticoSoffitFrame(
  sink: ReturnType<typeof createSink>,
  cz: number,
  width: number,
  depth: number,
  y0: number,
  y1: number,
): void {
  const edge = Math.min(0.42, depth * 0.18);
  const zHalf = depth / 2;
  const xHalf = width / 2;
  const recess = ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.porticoSoffitRecessMeters;
  pushBox(sink, 0, cz + zHalf - edge / 2, width, edge, y0, y1, TRIM_WHITE, true);
  pushBox(sink, 0, cz - zHalf + edge / 2, width, edge, y0, y1, TRIM_WHITE, true);
  for (const side of [-1, 1]) {
    pushBox(sink, side * (xHalf - edge / 2), cz, edge, depth - edge * 2, y0, y1, TRIM_WHITE, true);
  }
  pushBox(sink, 0, cz, width - edge * 2, depth - edge * 2, y0 + recess, y0 + recess + 0.07, SOFFIT_SHADOW, true);
}

/** Low-cost baluster rhythm along one straight terrace edge. The vertical
 * cues are planar because they are small walking-scale repetitions in an
 * already merged mesh; the continuous top rail remains a solid beam. */
function pushStraightBalusterRhythm(
  sink: ReturnType<typeof createSink>,
  cx: number,
  cz: number,
  ux: number,
  uz: number,
  nx: number,
  nz: number,
  length: number,
  count: number,
  y0: number,
): void {
  for (let i = 0; i < count; i += 1) {
    const h = -length / 2 + (i + 0.5) * (length / count);
    pushPlanePanel(
      sink,
      { cx: cx + ux * h, cz: cz + uz * h, ux, uz, nx, nz },
      -0.11,
      0.11,
      y0 + 0.12,
      y0 + 0.6,
      0.012,
      TRIM_WHITE,
    );
  }
}

function balustradeRing(sink: ReturnType<typeof createSink>, radius: number, y0: number): void {
  const segments = 44;
  for (let i = 0; i < segments; i += 1) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const mid = (a0 + a1) / 2;
    // Leave the south stair throat open; the rail otherwise reads as the
    // continuous white terrace edge visible in ground-level views.
    const wrapped = Math.atan2(Math.sin(mid), Math.cos(mid));
    if (Math.abs(wrapped) < 0.72 || Math.abs(Math.abs(wrapped) - Math.PI / 2) < 0.28) continue;
    const p0: [number, number, number] = [Math.sin(a0) * radius, y0 + 0.66, Math.cos(a0) * radius];
    const p1: [number, number, number] = [Math.sin(a1) * radius, y0 + 0.66, Math.cos(a1) * radius];
    pushBeamBetween(sink, p0, p1, 0.13, TRIM_WHITE);
    const x = Math.sin(mid) * radius;
    const z = Math.cos(mid) * radius;
    pushBox(sink, x, z, 0.16, 0.16, y0 + 0.1, y0 + 0.58, TRIM_WHITE);
    // Repetitive square baluster cues between the thicker posts. They are
    // deliberately planar low-poly rhythm geometry rather than lathed or
    // carved baluster claims, but they prevent the terrace edge reading as a
    // blank floating rail at walking distance.
    const dx = p1[0] - p0[0];
    const dz = p1[2] - p0[2];
    const length = Math.hypot(dx, dz) || 1;
    for (const fraction of [1 / 3, 2 / 3]) {
      const bx = p0[0] + dx * fraction;
      const bz = p0[2] + dz * fraction;
      pushOrientedVerticalPanel(sink, bx, bz, dx / length, dz / length, 0.11, y0 + 0.14, y0 + 0.56, TRIM_WHITE);
    }
  }
}

/**
 * The Rotunda, modeled as a brick drum on an arcaded raised terrace rather
 * than a colonnaded cylinder. The portico is deliberately deep: its ceiling,
 * shadowed back wall, steps and clock-bearing pediment carry the recognition
 * at walking distance, while smaller carved detail stays as color restraint.
 */
export function buildRotundaLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  world: WorldSnapshot,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const landmark = world.landmarks.find((candidate) => candidate.id === "rotunda");
  const [cx, cz] = landmark?.position ?? position;
  const axis = lawnAxis(world);
  const yaw = axis ? axisYaw(axis) : 0;
  const sink = createSink();

  const section = buildLawnSection(world, terrain);
  const proportions = ROTUNDA_VERTICAL_PROPORTIONS;
  const terraceY = proportions.podium.terraceY;
  const drumR = proportions.drum.radius;
  const drumOrderTopY = proportions.drum.orderTopY;

  // Raised circular terrace and brick basement story, with the arched white-
  // framed openings that read strongly from the Lawn and the southeast approach.
  pushPrism(sink, 0, 0, 14.1, 14.1, 0, 0.36, 32, STONE, true, true);
  pushPrism(sink, 0, 0, 13.55, 13.55, 0.34, 0.72, 32, STONE, true, true);
  pushPrism(sink, 0, 0, 12.95, 12.95, ROTUNDA_MEASURED_TERRAIN_GROUNDING.podiumBottomY, terraceY, 32, BRICK_DARK, false, true);
  for (let i = 0; i < 12; i += 1) {
    const angle = -Math.PI * 0.82 + (i / 11) * Math.PI * 1.64;
    if (Math.abs(angle) < 0.32) continue;
    archPanel(sink, angle, 12.99, 0.86, 1.34, 1.05);
  }
  balustradeRing(sink, 12.72, terraceY + 0.03);

  // Jefferson's broad one-story south terrace wings: approximately eighty feet
  // long and thirty feet deep, they connect the raised Rotunda section toward
  // the first pavilions instead of leaving the drum isolated on grass.
  for (const side of [-1, 1] as const) {
    const wingX = side * ROTUNDA_WINGS.centerX;
    const wingZ = ROTUNDA_WINGS.centerT;
    const wingWidth = ROTUNDA_WINGS.width;
    const wingDepth = ROTUNDA_WINGS.depth;
    pushBox(sink, wingX, wingZ, wingWidth, wingDepth, ROTUNDA_MEASURED_TERRAIN_GROUNDING.podiumBottomY, terraceY - 0.08, BRICK_DARK);
    pushBox(sink, wingX, wingZ, wingWidth + 0.3, wingDepth + 0.3, terraceY - 0.1, terraceY + 0.1, STONE);
    const bayWidth = wingWidth / ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.lowerWingFanlightBaysPerWing;
    const southFaceZ = wingZ + wingDepth / 2;
    for (let bay = 0; bay < ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.lowerWingFanlightBaysPerWing; bay += 1) {
      const x = wingX - wingWidth / 2 + (bay + 0.5) * bayWidth;
      // The basement bays are fanlight openings, not rectangular black voids.
      // Five wider bays are a bounded walking-scale compression of the wing
      // rhythm rather than a surveyed opening count; this avoids the prior
      // toylike nine-arch repeat while retaining the evidenced arched type.
      const frame = { cx: x, cz: southFaceZ, ux: 1, uz: 0, nx: 0, nz: 1 };
      const innermostTowardStair = side < 0
        ? bay === ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.lowerWingFanlightBaysPerWing - 1
        : bay === 0;
      if (innermostTowardStair) {
        pushArchedPassageAssembly(sink, frame, 0.2, Math.min(1.86, bayWidth * 0.42), 1.78);
      } else {
        pushArchedFanlightAssembly(
          sink,
          frame,
          0.34,
          bayWidth * 0.48,
          1.18,
          LAMP_DARK,
        );
      }
    }
    const outerFaceX = wingX + side * wingWidth / 2;
    const endBayDepth = wingDepth / 3;
    for (let bay = 0; bay < 3; bay += 1) {
      const z = wingZ - wingDepth / 2 + (bay + 0.5) * endBayDepth;
      // The exposed outer end is the face read most directly by the fixed
      // garden/terrace object view. Three restrained inferred fanlights keep
      // it in the same brick lower-level construction family rather than
      // leaving a blank rectangular retaining-wall-like mass.
      pushArchedFanlightAssembly(
        sink,
        { cx: outerFaceX, cz: z, ux: 0, uz: 1, nx: side, nz: 0 },
        0.34,
        endBayDepth * 0.44,
        1.16,
        LAMP_DARK,
      );
    }
    // Exposed wing terrace edges are balustrades rather than solid white
    // parapet strips. The front edge is the one continuous with the broad stair
    // composition; rear and outer-end edges use the same simplified rhythm so
    // the raised circulation/lower-level relationship remains legible obliquely.
    const frontRailZ = wingZ + wingDepth / 2 - 0.08;
    const rearRailZ = wingZ - wingDepth / 2 + 0.08;
    const outerRailX = wingX + side * (wingWidth / 2 - 0.08);
    pushBox(sink, wingX, frontRailZ, wingWidth, 0.16, terraceY + 0.62, terraceY + 0.78, TRIM_WHITE);
    pushBox(sink, wingX, rearRailZ, wingWidth, 0.16, terraceY + 0.62, terraceY + 0.78, TRIM_WHITE);
    pushBox(sink, outerRailX, wingZ, 0.16, wingDepth, terraceY + 0.62, terraceY + 0.78, TRIM_WHITE);
    pushStraightBalusterRhythm(sink, wingX, frontRailZ, 1, 0, 0, 1, wingWidth - 0.7, 28, terraceY + 0.03);
    pushStraightBalusterRhythm(sink, wingX, rearRailZ, 1, 0, 0, -1, wingWidth - 0.7, 18, terraceY + 0.03);
    pushStraightBalusterRhythm(sink, outerRailX, wingZ, 0, 1, side, 0, wingDepth - 0.7, 12, terraceY + 0.03);
  }

  // Two-story brick drum. Taller lower windows and smaller upper windows keep
  // the brick cylinder legible behind the portico instead of reading as a white wedding cake.
  pushPrism(sink, 0, 0, drumR + 0.12, drumR, terraceY, drumOrderTopY, 32, BRICK, false, true);
  for (let row = 0; row < 2; row += 1) {
    const centerY = row === 0 ? 5.0 : 9.65;
    const height = row === 0 ? 2.1 : 1.9;
    for (let i = 0; i < 16; i += 1) {
      const angle = (i / 16) * Math.PI * 2;
      const wrapped = Math.atan2(Math.sin(angle), Math.cos(angle));
      const frontPorticoSector = Math.abs(wrapped) < 0.58;
      // The measured HABS south elevation directly supports the central bays
      // behind the portico plus two curved side bays on either side. Rear/north
      // fenestration is not extrapolated from that south-only sheet.
      const southElevationSector = Math.abs(wrapped) < 1.25;
      // The measured HABS south elevation shows three upper sash windows in
      // the brick wall visible between/behind the portico columns. Only the
      // lower row stays suppressed here because that zone is owned by the door
      // and flanking first-floor window construction below.
      if (row === 0 && frontPorticoSector) continue;
      // Physical punched-sash construction: the annulus is proud of the drum,
      // reveal planes return through the evidence-bounded depth, and glazing
      // remains strictly behind that exterior masonry plane. The wall radius is
      // planar only across this narrow bay; no curved sash or exact joinery is
      // claimed.
      const radialX = Math.sin(angle);
      const radialZ = Math.cos(angle);
      const frame = {
        cx: radialX * (drumR + 0.12),
        cz: radialZ * (drumR + 0.12),
        ux: Math.cos(angle),
        uz: -Math.sin(angle),
        nx: radialX,
        nz: radialZ,
      };
      const planes = pushRectangularApertureRelief(
        sink,
        sink,
        frame,
        centerY,
        0.98,
        height,
        {
          masonryHex: STONE,
          revealHex: TRIM_WHITE,
          trimHex: TRIM_WHITE,
          glassHex: GLASS,
          sashBars: !southElevationSector,
          trimWidthMeters: 0.12,
          revealDepthMeters: ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.drumWindowRevealMeters,
        },
      );
      if (row === 0 && southElevationSector) {
        // The HABS south elevation carries triangular lower-window heads on
        // the two curved side bays visible outside each edge of the portico.
        // This is a silhouette cue only, not carved ornament.
        pushPlanarPedimentedHead(sink, frame, centerY + height / 2 + 0.13, 1.44, 0.42, 0.265);
      }
      if (southElevationSector) {
        pushRotundaSashGrid(sink, frame, centerY, 0.98, height, planes.sashFaceOffsetMeters + 0.004);
      }
    }
  }

  // The portico entablature continues around the drum, followed by the tall
  // brick attic documented in Jefferson's wall height. The shallow dome is a
  // cap over that wall, not a second building stacked above the portico.
  const domeSpringingY = proportions.dome.springingY;
  const domeCrownY = proportions.dome.crownY;
  pushPrism(sink, 0, 0, 11.22, 11.22, drumOrderTopY - 0.15, drumOrderTopY + 0.22, 32, TRIM_WHITE, false, true);
  pushPrism(sink, 0, 0, 11.48, 11.48, drumOrderTopY + 0.2, drumOrderTopY + 0.48, 32, COLUMN_WHITE, false, true);
  pushPrism(sink, 0, 0, 10.78, 10.72, drumOrderTopY + 0.48, domeSpringingY - 0.2, 32, BRICK, false, true);
  pushPrism(sink, 0, 0, 10.98, 10.98, domeSpringingY - 0.22, domeSpringingY, 32, TRIM_WHITE, false, true);
  pushPrism(sink, 0, 0, 11.18, 11.18, domeSpringingY - 0.02, domeSpringingY + 0.14, 32, COLUMN_WHITE, false, true);
  pushShallowRotundaDome(sink, 0, 0, proportions.dome.radius, domeSpringingY, domeCrownY - domeSpringingY, 34, 11, COLUMN_WHITE);

  const capBaseY = domeCrownY - 0.04;
  // HABS elevation and photographs show a low, dark, faceted crown skylight
  // seated on a white curb, not a white miniature dome with a thin finial.
  // The measured overall peak remains unchanged; only the cap construction
  // reading is corrected, and the simpler frustum costs fewer triangles than
  // the former stacked ornament.
  pushPrism(sink, 0, 0, 1.34, 1.46, capBaseY, capBaseY + 0.18, 16, COLUMN_WHITE, true, true);
  pushPrism(sink, 0, 0, 1.14, 0.44, capBaseY + 0.16, proportions.cap.peakY, 16, GLASS, true, true);

  const rear = proportions.rearMassing;
  for (const side of [-1, 1]) {
    const x = side * rear.wingCenterX;
    pushBox(sink, x, rear.wingCenterZ, rear.wingWidth, rear.wingDepth, ROTUNDA_MEASURED_TERRAIN_GROUNDING.rearMassingBottomY, rear.wallY, BRICK);
    pushBox(sink, x, rear.wingCenterZ, rear.wingWidth + 0.35, rear.wingDepth + 0.22, rear.wallY, rear.wallY + 0.18, TRIM_WHITE);
    pushBox(sink, x, rear.wingCenterZ, rear.wingWidth + 0.1, rear.wingDepth, rear.wallY + 0.18, rear.roofY, ROOF_SLATE);
  }

  // McKim, Mead and White's north portico uses the same order as the south
  // front but is only one bay deep, preserving the south portico's primacy.
  const northZ = -12.0;
  const northDepth = proportions.portico.northDepth;
  const northFrontZ = northZ - northDepth / 2;
  pushBox(sink, 0, northZ, 17.1, northDepth, terraceY - 0.18, terraceY + 0.02, STONE);
  const northColumnXs = [-6.55, -3.93, -1.31, 1.31, 3.93, 6.55];
  for (const x of northColumnXs) {
    pushClassicalColumn(sink, x, northZ - 0.72, terraceY, proportions.portico.columnHeight, 0.43, COLUMN_WHITE, { sides: 10, simple: true });
    pushPorticoCapitalCue(sink, x, northZ - 0.72, terraceY + proportions.portico.columnHeight, 0.43);
  }
  for (const x of [-6.55, 6.55]) {
    pushBox(sink, x, northZ + northDepth / 2 - 0.18, 0.78, 0.32, terraceY, proportions.portico.entablatureBaseY, COLUMN_WHITE);
  }
  pushPorticoSoffitFrame(sink, northZ, 16.4, northDepth - 0.45, proportions.portico.entablatureBaseY - 0.3, proportions.portico.entablatureBaseY);
  pushBox(sink, 0, northZ, 17.0, northDepth - 0.15, proportions.portico.entablatureBaseY, proportions.portico.entablatureBaseY + 0.52, COLUMN_WHITE);
  pushBox(sink, 0, northZ, 17.18, northDepth, proportions.portico.entablatureBaseY + 0.5, proportions.portico.entablatureBaseY + 1.46, TRIM_WHITE);
  pushBox(sink, 0, northZ, 17.35, northDepth + 0.15, proportions.portico.entablatureBaseY + 1.42, proportions.portico.entablatureTopY, COLUMN_WHITE);
  // Dentils read only when their gaps are shadowed. One restrained warm-gray
  // backing strip sits just proud of each fascia while the white teeth project
  // farther forward, avoiding hundreds of modeled tooth side faces.
  pushBox(sink, 0, northFrontZ - 0.082, 15.0, 0.018, proportions.portico.entablatureBaseY + 1.13, proportions.portico.entablatureBaseY + 1.43, SOFFIT_SHADOW);
  for (let i = 0; i < 27; i += 1) {
    pushBox(sink, -7.28 + i * 0.56, northFrontZ - 0.13, 0.24, 0.11, proportions.portico.entablatureBaseY + 1.14, proportions.portico.entablatureBaseY + 1.42, COLUMN_WHITE);
  }
  // The shared recessed-pediment helper is south-facing; keep the north
  // tympanum as a simple prism rather than putting its recession on the wrong face.
  pushPediment(sink, 0, northZ, 16.7, northDepth - 0.2, proportions.portico.entablatureTopY, proportions.portico.pedimentApexY, COLUMN_WHITE, 0.18);
  const northStepCount = 9;
  const northStepDepth = 4.9 / northStepCount;
  for (let i = 0; i < northStepCount; i += 1) {
    const stepY = Math.max(0.08, terraceY - (i / northStepCount) * terraceY);
    pushBox(sink, 0, northFrontZ - northStepDepth * (i + 0.5), 15.4 + i * 0.32, northStepDepth + 0.04, ROTUNDA_MEASURED_TERRAIN_GROUNDING.podiumBottomY, stepY, STONE);
  }

  // Deep hexastyle south portico. Side return columns and a continuous ceiling
  // make the portico read as a room-depth shadow rather than a flat colonnade decal.
  const porticoZ = ROTUNDA_SOUTH_PORTICO_MODEL.z;
  pushBox(sink, 0, porticoZ + 0.25, 17.1, 6.2, terraceY - 0.18, terraceY + 0.02, STONE);
  const columnXs = ROTUNDA_SOUTH_PORTICO_MODEL.columnXs;
  const columnHeight = proportions.portico.columnHeight;
  for (const x of columnXs) {
    const z = porticoZ + ROTUNDA_SOUTH_PORTICO_MODEL.frontColumnZOffset;
    pushClassicalColumn(sink, x, z, terraceY, columnHeight, ROTUNDA_SOUTH_PORTICO_MODEL.frontColumnRadius, COLUMN_WHITE, { sides: 16 });
    pushPorticoCapitalCue(sink, x, z, terraceY + columnHeight, ROTUNDA_SOUTH_PORTICO_MODEL.frontColumnRadius);
  }
  for (const x of [-6.55, 6.55]) {
    const z = porticoZ + ROTUNDA_SOUTH_PORTICO_MODEL.returnColumnZOffset;
    pushClassicalColumn(sink, x, z, terraceY, columnHeight, ROTUNDA_SOUTH_PORTICO_MODEL.returnColumnRadius, COLUMN_WHITE, { sides: 14 });
    pushPorticoCapitalCue(sink, x, z, terraceY + columnHeight, ROTUNDA_SOUTH_PORTICO_MODEL.returnColumnRadius);
  }
  const entablatureBaseY = proportions.portico.entablatureBaseY;
  const entablatureTopY = proportions.portico.entablatureTopY;
  // Recessed portico soffit. The evidence supports a deep covered ceiling,
  // but not an exposed regular beam grid or a shallow graphic plane. Perimeter
  // architrave beams carry an inset shadowed ceiling without claiming coffer
  // geometry.
  pushPorticoSoffitFrame(sink, porticoZ - 0.05, 16.4, 5.7, entablatureBaseY - 0.3, entablatureBaseY);
  pushBox(sink, 0, porticoZ - 0.02, 17.0, 6.05, entablatureBaseY, entablatureBaseY + 0.52, COLUMN_WHITE);
  pushBox(sink, 0, porticoZ + 0.01, 17.18, 6.2, entablatureBaseY + 0.5, entablatureBaseY + 1.46, TRIM_WHITE);
  pushBox(sink, 0, porticoZ + 0.04, 17.35, 6.35, entablatureBaseY + 1.42, entablatureTopY, COLUMN_WHITE);
  const southEntablatureFaceZ = porticoZ + 0.04 + 6.35 / 2;
  pushSouthCorniceBlockCourse(sink, southEntablatureFaceZ, entablatureBaseY + 1.14, entablatureBaseY + 1.42);
  pushRecessedPediment(sink, 0, porticoZ + 0.03, 16.7, 5.8, entablatureTopY, proportions.portico.pedimentApexY, COLUMN_WHITE, {
    rakingCornice: 0.18,
    recessDepth: ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.tympanumRecessDepthMeters,
    reveal: 0.36,
    tympanumHex: TRIM_WHITE,
  });
  const southPedimentFrontZ = porticoZ + 0.03 + 5.8 / 2;
  pushRakingCorniceBlocks(sink, 16.7, entablatureTopY, proportions.portico.pedimentApexY, southPedimentFrontZ + 0.035);

  // Clock and hands sit proud of the pediment face; this tiny high-contrast
  // circle is one of the Rotunda's strongest walking-scale cues.
  const clockZ = porticoZ + 2.96 - ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.tympanumRecessDepthMeters;
  const clockY = entablatureTopY + (proportions.portico.pedimentApexY - entablatureTopY) * 0.42;
  pushVerticalDisc(sink, 0, clockY, clockZ + 0.03, 0.72, 16, TRIM_WHITE);
  pushVerticalDisc(sink, 0, clockY, clockZ + 0.085, 0.54, 16, LAMP_DARK);
  pushBeamBetween(sink, [0, clockY, clockZ + 0.12], [0.22, clockY + 0.21, clockZ + 0.12], 0.045, TRIM_WHITE);
  pushBeamBetween(sink, [0, clockY, clockZ + 0.12], [-0.1, clockY - 0.19, clockZ + 0.12], 0.04, TRIM_WHITE);

  // Recessed door, transom, flanking windows, and the broad stair run. The
  // dark backing is only the deep interior shadow plane; bronze leaves and
  // glazing sit behind the proud masonry annulus rather than on the wall face.
  const frontFrame = (x: number) => ({ cx: x, cz: drumR + 0.12, ux: 1, uz: 0, nx: 0, nz: 1 });
  const doorWidth = 3.15;
  const doorY0 = terraceY + 0.12;
  const doorY1 = terraceY + 3.95;
  const doorPlanes = pushRectangularApertureRelief(
    sink,
    sink,
    frontFrame(0),
    (doorY0 + doorY1) / 2,
    doorWidth,
    doorY1 - doorY0,
    {
      masonryHex: STONE,
      revealHex: STONE,
      trimHex: TRIM_WHITE,
      includeGlazing: false,
      sashBars: false,
      physicalSill: false,
      trimWidthMeters: 0.18,
      revealDepthMeters: 0.17,
    },
  );
  const doorBacking = doorPlanes.glassOffsetMeters - 0.004;
  const doorLeaf = doorPlanes.sashFaceOffsetMeters;
  pushOpeningPlanePanel(sink, frontFrame(0), -doorWidth / 2, doorWidth / 2, doorY0, doorY1, doorBacking, LAMP_DARK, 0.82);
  pushPaneledDoorLeaf(sink, frontFrame(0), -doorWidth / 2 + 0.04, -0.035, doorY0 + 0.04, doorY1 - 0.04, doorLeaf);
  pushPaneledDoorLeaf(sink, frontFrame(0), 0.035, doorWidth / 2 - 0.04, doorY0 + 0.04, doorY1 - 0.04, doorLeaf);
  pushOpeningPlanePanel(sink, frontFrame(0), -0.035, 0.035, doorY0 + 0.04, doorY1 - 0.04, doorLeaf + 0.012, BRONZE, 1.08);
  pushRectangularApertureRelief(
    sink,
    sink,
    frontFrame(0),
    terraceY + 4.13,
    2.8,
    0.52,
    {
      masonryHex: STONE,
      revealHex: TRIM_WHITE,
      trimHex: TRIM_WHITE,
      glassHex: GLASS,
      trimWidthMeters: 0.1,
      physicalSill: false,
      physicalLintel: false,
    },
  );
  // Restrained broad architrave masses remain outside the aperture construction.
  // The door leaves carry only evidence-bounded shallow panel relief; no hardware,
  // hinges, wood grain, or joinery-level molding profiles are claimed.
  pushBox(sink, -2.28, drumR + 0.17, 0.32, 0.18, terraceY, terraceY + 4.75, TRIM_WHITE);
  pushBox(sink, 2.28, drumR + 0.17, 0.32, 0.18, terraceY, terraceY + 4.75, TRIM_WHITE);
  pushBox(sink, 0, drumR + 0.18, 4.9, 0.2, terraceY + 4.58, terraceY + 4.92, TRIM_WHITE);
  pushPlanarPedimentedHead(sink, frontFrame(0), terraceY + 4.98, 3.58, 0.54, 0.265);
  for (const x of [-4.35, 4.35]) {
    const frame = frontFrame(x);
    const windowCenterY = terraceY + 2.2;
    const windowWidth = 0.94;
    const windowHeight = 2.08;
    const planes = pushRectangularApertureRelief(
      sink,
      sink,
      frame,
      windowCenterY,
      windowWidth,
      windowHeight,
      {
        masonryHex: STONE,
        revealHex: TRIM_WHITE,
        trimHex: TRIM_WHITE,
        glassHex: GLASS,
        sashBars: false,
        trimWidthMeters: 0.13,
      },
    );
    pushRotundaSashGrid(sink, frame, windowCenterY, windowWidth, windowHeight, planes.sashFaceOffsetMeters + 0.004);
    pushPlanarPedimentedHead(sink, frame, windowCenterY + windowHeight / 2 + 0.13, 1.44, 0.42, 0.265);
  }
  pushSouthStairConstruction(sink, terraceY);
  pushSouthStairHandrails(sink, terraceY);

  // Jefferson statue preserved as part of the same vertex-colored draw. Its
  // silhouette is intentionally restrained: plinth, standing figure, head and outheld arm.
  const statueSpot = world.points.find((p) => p.id.includes("jefferson"));
  if (statueSpot) {
    const dx = statueSpot.position[0] - cx;
    const dz = statueSpot.position[1] - cz;
    const lx = dx * Math.cos(yaw) - dz * Math.sin(yaw);
    const lz = dx * Math.sin(yaw) + dz * Math.cos(yaw);
    pushBox(sink, lx, lz, 1.55, 1.55, 0, 1.28, STONE);
    pushPrism(sink, lx, lz, 0.42, 0.32, 1.28, 3.12, 8, BRONZE);
    pushPrism(sink, lx, lz, 0.27, 0.24, 3.08, 3.5, 8, BRONZE);
    pushBeamBetween(sink, [lx - 0.45, 2.55, lz + 0.08], [lx + 0.48, 2.7, lz + 0.34], 0.2, BRONZE);
  }

  const body = new THREE.Mesh(buildGeometry(sink), materials.solid);
  body.name = "landmark-rotunda-body";
  body.castShadow = true;
  body.receiveShadow = true;
  const rotunda = new THREE.Group();
  rotunda.name = "landmark-rotunda";
  rotunda.userData.features = {
    measuredHeightEvidence: true,
    habsPorticoEntablatureHeight: true,
    frontUpperSashOpenings: true,
    pedimentedLowerFrontOpenings: true,
    lowerPassageArches: true,
    horizontalDomeCourseTinting: true,
    darkCrownSkylight: true,
    dentilShadowBacking: true,
    terrainGroundedBasementMasses: true,
    recessedDrumWindowApertures: true,
    recessedLowerArchedOpenings: true,
    recessedPorticoDoorLeaves: true,
    paneledPorticoDoorLeaves: true,
    southRakingCorniceBlocks: true,
    drumWindowRevealMeters: ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.drumWindowRevealMeters,
    bronzeStatueMaterial: "existing-dark-bronze-palette",
  };
  rotunda.userData.provenance = {
    openingConstruction: {
      classification: ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.openingConstructionClassification,
      evidence: ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.source,
      revealDepthRangeMeters: ROTUNDA_CLOSE_RANGE_DETAIL_MODEL.openingRevealEvidenceMeters,
      annotation: OPENING_RECESS_EVIDENCE.annotation,
    },
    porticoElevation: {
      classification: "measured/derived",
      evidence: ROTUNDA_HABS_MEASURED_ELEVATION_EVIDENCE.source,
      columnHeightMeters: ROTUNDA_HABS_MEASURED_ELEVATION_EVIDENCE.columnHeightMeters,
      entablatureHeightMeters: ROTUNDA_HABS_MEASURED_ELEVATION_EVIDENCE.entablatureHeightMeters,
      pedimentRiseMeters: ROTUNDA_HABS_MEASURED_ELEVATION_EVIDENCE.derivedPedimentRiseMeters,
    },
    facadeReading: {
      classification: "photo-backed/inferred",
      evidence: "HABS south facade elevation and full-size Rotunda photograph reviewed in .artifacts/r3rotunda1/reference/",
      annotation: "Upper front sash rhythm, pedimented lower opening heads, passage arches, horizontal dome courses, dentil shadowing, and dark low crown skylight are restrained walking-scale readings. Exact joinery spacing and north basement fenestration are not evidenced and are not claimed.",
    },
    terrainGrounding: {
      classification: "measured/derived",
      evidence: ROTUNDA_MEASURED_TERRAIN_GROUNDING.source,
      annotation: ROTUNDA_MEASURED_TERRAIN_GROUNDING.annotation,
    },
  };
  rotunda.add(body);
  rotunda.rotation.y = yaw;
  rotunda.position.set(cx, section?.rotunda.bottomElevation ?? 0, cz);
  group.add(rotunda);
}
