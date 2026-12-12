import * as THREE from "three";
import type { WorldSnapshot } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  BRONZE,
  COLUMN_WHITE,
  GLASS,
  ROOF_SLATE,
  STONE,
  TRIM_WHITE,
} from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { buildGeometry, colorRGB, createSink, pushQuadHex, pushTri } from "../../render/merge";
import { pushHipRoof, pushPolygonCap } from "../extrude";
import { axisYaw, lawnAxis } from "../lawn";
import {
  pushBeamBetween,
  pushBox,
  pushClassicalColumn,
  pushDentilCourse,
  pushPediment,
  pushRecessedPediment,
  pushSteps,
} from "./classical";

export const CABELL_FRONT_ELEVATION_EVIDENCE = {
  source: "Front elevation of Cabell Hall (Academical Building), McKim, Mead & White, 1898, University Archives RG-31/1/2:2.872",
  porticoToCentralBlockWidthRatio: 0.43,
  pedimentRiseToSpanRatio: 0.145,
  highEntablatureRatioToColumnHeight: 0.3,
} as const;

const INSCRIPTION_STONE = 0xcfc6b8;

export const CABELL_TEMPLE_FRONT = {
  centralBlockWidth: 42,
  porticoWidth: 18.35,
  pedimentWidth: 18.0,
  columnSpacing: 3.05,
  columnRadius: 0.38,
  columnHeight: 8.18,
  columnBaseY: 1.18,
  entablatureBaseY: 9.16,
  entablatureTopY: 11.32,
  pedimentApexY: 13.96,
  tympanumRecessDepth: 0.3,
  tympanumReveal: 0.48,
  columnProjection: 2.45,
} as const;

export const CABELL_OPENING_HIERARCHY = {
  portalFloorY: CABELL_TEMPLE_FRONT.columnBaseY,
  plinthTopY: 1.15,
  centralDoorWidth: 1.5,
  sideDoorWidth: 1.82,
  sidePortalX: 13.75,
  porticoBayCenters: [-6.1, -3.05, 0, 3.05, 6.1],
  lowerWindowBayCenters: [-6.1, -3.05, 3.05, 6.1],
  stairWidth: 34.5,
} as const;

export const CABELL_FACADE_DEPTH_CONSTRUCTION = {
  evidenceClassification: "derived-walking-scale-construction-depth-not-surveyed",
  windowGlassPlaneMeters: 0.038,
  windowOuterRevealPlaneMeters: 0.22,
  windowRevealDepthMeters: 0.182,
  portalDoorPlaneMeters: 0.075,
  portalOuterRevealPlaneMeters: 0.24,
} as const;

const OPENING_DARK = 0x1f292e;
const PLINTH_SHADOW = 0x665f56;

type CabellSink = ReturnType<typeof createSink>;

function pushFrontRect(
  sink: CabellSink,
  cx: number,
  z: number,
  width: number,
  y0: number,
  y1: number,
  hex: number,
  tint = 1,
): void {
  const x0 = cx - width / 2;
  const x1 = cx + width / 2;
  pushQuadHex(sink, [x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], [0, 0, 1], hex, tint);
}

function pushFrontTrapezoid(
  sink: CabellSink,
  cx: number,
  z: number,
  bottomWidth: number,
  topWidth: number,
  y0: number,
  y1: number,
  hex: number,
): void {
  pushQuadHex(
    sink,
    [cx - bottomWidth / 2, y0, z],
    [cx + bottomWidth / 2, y0, z],
    [cx + topWidth / 2, y1, z],
    [cx - topWidth / 2, y1, z],
    [0, 0, 1],
    hex,
  );
}


function pushCabellRecessedWindow(
  sink: CabellSink,
  x: number,
  frontZ: number,
  centerY: number,
  width: number,
  height: number,
  upperSash: boolean,
): void {
  const depth = CABELL_FACADE_DEPTH_CONSTRUCTION;
  const y0 = centerY - height / 2;
  const y1 = centerY + height / 2;
  const x0 = x - width / 2;
  const x1 = x + width / 2;
  const zInner = frontZ + depth.windowGlassPlaneMeters;
  const zOuter = frontZ + depth.windowOuterRevealPlaneMeters;
  const trimWidth = upperSash ? 0.095 : 0.115;

  // The core wall remains solid masonry behind these surfaces. Three true
  // reveal planes, a stone sill, and a slightly proud brick-mold outer plane
  // make the sash read as a punched opening at walking scale rather than as a
  // blue rectangle pasted onto the front elevation. The sill itself supplies
  // the bottom depth plane, so no redundant fourth reveal or backing quad is
  // emitted.
  pushFrontRect(sink, x, zInner, width, y0, y1, GLASS, upperSash ? 0.84 : 0.9);

  for (const side of [-1, 1]) {
    const revealX = side < 0 ? x0 : x1;
    pushQuadHex(
      sink,
      [revealX, y0, zInner],
      [revealX, y0, zOuter],
      [revealX, y1, zOuter],
      [revealX, y1, zInner],
      [side < 0 ? 1 : -1, 0, 0],
      TRIM_WHITE,
      0.68,
    );
  }
  pushQuadHex(
    sink,
    [x0, y1, zInner],
    [x1, y1, zInner],
    [x1, y1, zOuter],
    [x0, y1, zOuter],
    [0, -1, 0],
    TRIM_WHITE,
    0.62,
  );
  for (const side of [-1, 1]) {
    pushFrontRect(sink, x + side * (width / 2 + trimWidth / 2), zOuter + 0.008, trimWidth, y0 - trimWidth * 0.55, y1 + trimWidth * 0.62, TRIM_WHITE, 0.96);
  }
  pushFrontRect(sink, x, zOuter + 0.01, width, y1 + trimWidth * 0.45, y1 + trimWidth * 1.45, COLUMN_WHITE, 0.98);

  // Shallow sash bars divide tall walking-scale lights without pretending to
  // document every historic muntin profile.
  const muntinZ = zInner + 0.007;
  pushFrontRect(sink, x, muntinZ, 0.042, y0 + 0.04, y1 - 0.04, TRIM_WHITE, 0.95);
  pushFrontRect(sink, x, muntinZ, width - 0.05, centerY - 0.025, centerY + 0.025, TRIM_WHITE, 0.95);

  // Sill: one top plane and one front plane, enough for a stone edge and its
  // shadow line without the cost of a complete six-sided box per window.
  const sillWidth = width + 0.36;
  const sillY0 = y0 - 0.16;
  const sillY1 = y0 - 0.055;
  // The stone sill top begins exactly at the sash plane so it forms the lower
  // reveal surface without a coplanar overlap or a visible construction gap.
  const sillZ0 = zInner;
  const sillZ1 = frontZ + 0.245;
  pushQuadHex(
    sink,
    [x - sillWidth / 2, sillY1, sillZ0],
    [x + sillWidth / 2, sillY1, sillZ0],
    [x + sillWidth / 2, sillY1, sillZ1],
    [x - sillWidth / 2, sillY1, sillZ1],
    [0, 1, 0],
    STONE,
    1.04,
  );
  pushFrontRect(sink, x, sillZ1, sillWidth, sillY0, sillY1, STONE, 0.92);
}

export const CABELL_CURVED_APSE = {
  planEvidence: "measured OSM footprint w339366928: curved rear arc endpoints within 0.25 m of ±18 m at local z=-4 and rearmost z=-22",
  photoEvidence: "Siteworks/Goody Clancy courtyard photography: curved irregular stone lower auditorium wall, pale upper drum, narrow vertical sash windows",
  radiusMeters: 18,
  centerZ: -4,
  stoneBaseY: -8.9,
  stoneTopY: 0.4,
  drumTopY: 7.35,
  angularSegments: 48,
  stoneRows: 29,
  // No calibrated stone-by-stone dimension sheet exists in the repository. The
  // bounds below are therefore explicit type-level inference from the cited
  // courtyard photographs: rough-coursed ashlar small enough to read as hand-set
  // walling at walking distance, but not rubble speckle or brick-scale coursing.
  stoneUnitSizeEvidence: "bounded inference from Siteworks/Goody Clancy courtyard photography; no calibrated masonry unit dimensions available in repo",
  stoneUnitWidthRangeMeters: [0.42, 0.88],
  stoneCourseHeightRangeMeters: [0.25, 0.4],
  mortarJointWidthMeters: 0.014,
  windowCentersDegrees: [-55, -27, 0, 27, 55],
  windowWidthMeters: 1.05,
  windowBottomY: -4.5,
  windowTopY: -1.4,
} as const;

const APSE_MORTAR_RECESS = 0x6f675c;
const APSE_STONE_TILES = [
  0xc2b9a4,
  0xb5ac97,
  0xcec4ae,
  0xa89f8d,
  0xbfb49e,
  0x9d9687,
  0xc8bda2,
  0xb0a58f,
] as const;

function apsePoint(radius: number, theta: number, y: number): [number, number, number] {
  return [radius * Math.sin(theta), y, CABELL_CURVED_APSE.centerZ - radius * Math.cos(theta)];
}

function pushSmoothQuadHex(
  sink: CabellSink,
  a: readonly number[],
  b: readonly number[],
  c: readonly number[],
  d: readonly number[],
  normalA: readonly number[],
  normalB: readonly number[],
  normalC: readonly number[],
  normalD: readonly number[],
  hex: number,
  tint = 1,
): void {
  const [r, g, bl] = colorRGB(hex);
  sink.positions.push(
    a[0]!, a[1]!, a[2]!,
    b[0]!, b[1]!, b[2]!,
    c[0]!, c[1]!, c[2]!,
    a[0]!, a[1]!, a[2]!,
    c[0]!, c[1]!, c[2]!,
    d[0]!, d[1]!, d[2]!,
  );
  sink.normals.push(
    normalA[0]!, normalA[1]!, normalA[2]!,
    normalB[0]!, normalB[1]!, normalB[2]!,
    normalC[0]!, normalC[1]!, normalC[2]!,
    normalA[0]!, normalA[1]!, normalA[2]!,
    normalC[0]!, normalC[1]!, normalC[2]!,
    normalD[0]!, normalD[1]!, normalD[2]!,
  );
  for (let index = 0; index < 6; index += 1) sink.colors.push(r * tint, g * tint, bl * tint);
  sink.triangleCount += 2;
}

function apseRadialNormal(theta: number): [number, number, number] {
  return [Math.sin(theta), 0, -Math.cos(theta)];
}

function apseHash01(row: number, tileIndex: number, salt: number): number {
  // Integer-mixing hash: deterministic across browsers and builds, with no
  // per-frame randomness or texture/noise-table ownership.
  let hash = Math.imul(row + 0x9e3779b9, 0x85ebca6b);
  hash ^= Math.imul(tileIndex + 0xc2b2ae35, 0x27d4eb2f);
  hash ^= Math.imul(salt + 0x165667b1, 0x9e3779b1);
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x7feb352d);
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x846ca68b);
  hash ^= hash >>> 16;
  return (hash >>> 0) / 4294967296;
}

function apseStoneFaceNormal(theta: number, row: number, tileIndex: number): [number, number, number] {
  const radialX = Math.sin(theta);
  const radialZ = -Math.cos(theta);
  const tangentX = Math.cos(theta);
  const tangentZ = Math.sin(theta);
  const tangentTilt = (apseHash01(row, tileIndex, 41) - 0.5) * 0.042;
  const verticalTilt = (apseHash01(row, tileIndex, 42) - 0.5) * 0.03;
  const x = radialX + tangentX * tangentTilt;
  const y = verticalTilt;
  const z = radialZ + tangentZ * tangentTilt;
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
}

function pushApseCurvedRect(
  sink: CabellSink,
  radius: number,
  centerTheta: number,
  widthMeters: number,
  y0: number,
  y1: number,
  hex: number,
  tint = 1,
  segments = 3,
): void {
  const halfAngle = widthMeters / CABELL_CURVED_APSE.radiusMeters / 2;
  for (let index = 0; index < segments; index += 1) {
    const theta0 = centerTheta - halfAngle + (index / segments) * halfAngle * 2;
    const theta1 = centerTheta - halfAngle + ((index + 1) / segments) * halfAngle * 2;
    const normalTheta = (theta0 + theta1) / 2;
    pushQuadHex(
      sink,
      apsePoint(radius, theta0, y0),
      apsePoint(radius, theta0, y1),
      apsePoint(radius, theta1, y1),
      apsePoint(radius, theta1, y0),
      [Math.sin(normalTheta), 0, -Math.cos(normalTheta)],
      hex,
      tint,
    );
  }
}

function apseTriangleNormal(
  a: readonly number[],
  b: readonly number[],
  c: readonly number[],
  outward: readonly number[],
): [number, number, number] {
  const abx = b[0]! - a[0]!;
  const aby = b[1]! - a[1]!;
  const abz = b[2]! - a[2]!;
  const acx = c[0]! - a[0]!;
  const acy = c[1]! - a[1]!;
  const acz = c[2]! - a[2]!;
  let x = aby * acz - abz * acy;
  let y = abz * acx - abx * acz;
  let z = abx * acy - aby * acx;
  if (x * outward[0]! + y * outward[1]! + z * outward[2]! < 0) {
    x = -x;
    y = -y;
    z = -z;
  }
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
}

function pushApseStoneQuad(
  sink: CabellSink,
  a: readonly number[],
  b: readonly number[],
  c: readonly number[],
  d: readonly number[],
  outward: readonly number[],
  hex: number,
  tint: number,
): void {
  // The two triangles intentionally carry their own geometric normals. Small
  // noncoplanar arris offsets therefore read as a subtly folded rough stone
  // face rather than as a perfectly flat rectangular tile; no extra triangles,
  // textures, or noise passes are introduced.
  const [r, g, bl] = colorRGB(hex);
  const tintR = r * tint;
  const tintG = g * tint;
  const tintB = bl * tint;
  const firstNormal = apseTriangleNormal(a, b, c, outward);
  pushTri(sink, a[0]!, a[1]!, a[2]!, b[0]!, b[1]!, b[2]!, c[0]!, c[1]!, c[2]!, firstNormal[0], firstNormal[1], firstNormal[2], tintR, tintG, tintB);
  const secondNormal = apseTriangleNormal(a, c, d, outward);
  pushTri(sink, a[0]!, a[1]!, a[2]!, c[0]!, c[1]!, c[2]!, d[0]!, d[1]!, d[2]!, secondNormal[0], secondNormal[1], secondNormal[2], tintR, tintG, tintB);
}

function pushCurvedAuditoriumApse(sink: CabellSink): {
  stoneTiles: number;
  windowOpenings: number;
  drumSegments: number;
  stoneUnitDiagnostics: {
    widthMinMeters: number;
    widthMeanMeters: number;
    widthMaxMeters: number;
    heightMinMeters: number;
    heightMeanMeters: number;
    heightMaxMeters: number;
  };
} {
  const spec = CABELL_CURVED_APSE;
  const minTheta = -Math.PI / 2;
  const maxTheta = Math.PI / 2;
  const dTheta = (maxTheta - minTheta) / spec.angularSegments;
  let stoneTiles = 0;

  // Pale buff-gray rough-coursed ashlar: smaller hand-set units, thin recessed
  // beds, and shared slanted vertical arrises replace the former coarse block
  // grid. No calibrated masonry-unit sheet exists in the repository evidence,
  // so the bounded width/course ranges declared on CABELL_CURVED_APSE are
  // conservative type-level inference from the courtyard photographs rather
  // than a claimed stone-by-stone survey. All variation is integer-hashed at
  // build time; there are no textures, noise passes, or frame-time randomness.
  const arcLength = Math.PI * spec.radiusMeters;
  const halfMortarJoint = spec.mortarJointWidthMeters / 2;
  const courseWeights = Array.from({ length: spec.stoneRows }, (_, row) => 0.3 + (apseHash01(row, 0, 3) - 0.5) * 0.07);
  const courseWeightTotal = courseWeights.reduce((sum, weight) => sum + weight, 0);
  let courseBaseY: number = spec.stoneBaseY;
  let widthSum = 0;
  let heightSum = 0;
  let widthMin = Infinity;
  let widthMax = 0;
  let heightMin = Infinity;
  let heightMax = 0;
  for (let row = 0; row < spec.stoneRows; row += 1) {
    const rowHeight = (spec.stoneTopY - spec.stoneBaseY) * courseWeights[row]! / courseWeightTotal;
    const courseTopY = row === spec.stoneRows - 1 ? spec.stoneTopY : courseBaseY + rowHeight;
    const y0 = courseBaseY + halfMortarJoint;
    const y1 = courseTopY - halfMortarJoint;
    // Each course starts at a different deterministic negative offset. Because
    // unit widths also vary, vertical arrises are staggered rather than merely
    // alternating between two repeatable brick-like grids.
    let cursor = -(0.06 + apseHash01(row, 0, 4) * 0.46);
    let tileIndex = 0;
    let leftBoundaryBottom = (apseHash01(row, tileIndex, 5) - 0.5) * 0.03;
    let leftBoundaryTop = (apseHash01(row, tileIndex, 6) - 0.5) * 0.03;
    while (cursor < arcLength) {
      const widthNoise = apseHash01(row, tileIndex, 7);
      const sizeClass = apseHash01(row, tileIndex, 8);
      let nominalWidth = 0.48 + widthNoise * 0.31;
      if (sizeClass < 0.16) nominalWidth -= 0.04 + apseHash01(row, tileIndex, 9) * 0.04;
      if (sizeClass > 0.86) nominalWidth += 0.04 + apseHash01(row, tileIndex, 10) * 0.05;
      nominalWidth = Math.min(spec.stoneUnitWidthRangeMeters[1], Math.max(spec.stoneUnitWidthRangeMeters[0], nominalWidth));
      const s0 = Math.max(0, cursor);
      const s1 = Math.min(arcLength, cursor + nominalWidth);
      cursor += nominalWidth;
      tileIndex += 1;
      if (s1 - s0 < 0.12) continue;
      // Adjacent stones in a course share each slanted arris boundary. The
      // 14 mm open joints expose the recessed backing as physical mortar
      // shadow; edge color remains owned by stone vertices, not a bitmap.
      const rightBoundaryBottom = (apseHash01(row, tileIndex, 5) - 0.5) * 0.03;
      const rightBoundaryTop = (apseHash01(row, tileIndex, 6) - 0.5) * 0.03;
      const theta0Bottom = minTheta + (s0 + halfMortarJoint + leftBoundaryBottom) / spec.radiusMeters;
      const theta0Top = minTheta + (s0 + halfMortarJoint + leftBoundaryTop) / spec.radiusMeters;
      const theta1Top = minTheta + (s1 - halfMortarJoint + rightBoundaryTop) / spec.radiusMeters;
      const theta1Bottom = minTheta + (s1 - halfMortarJoint + rightBoundaryBottom) / spec.radiusMeters;
      leftBoundaryBottom = rightBoundaryBottom;
      leftBoundaryTop = rightBoundaryTop;
      if (theta1Bottom <= theta0Bottom || theta1Top <= theta0Top) continue;
      const normalTheta = (theta0Bottom + theta1Bottom + theta0Top + theta1Top) / 4;
      const radialOffset = 0.012 + apseHash01(row, tileIndex, 11) * 0.014;
      const cornerRelief = 0.004 + apseHash01(row, tileIndex, 12) * 0.026;
      const tileWidthMeters = s1 - s0;
      const verticalWindowOverlap = y1 > spec.windowBottomY - 0.12 && y0 < spec.windowTopY + 0.12;
      const overlapsWindow = verticalWindowOverlap && spec.windowCentersDegrees.some((degrees) => {
        const windowTheta = degrees * Math.PI / 180;
        return Math.abs(normalTheta - windowTheta) * spec.radiusMeters < tileWidthMeters / 2 + spec.windowWidthMeters / 2 + 0.16;
      });
      // Rough stones project only a few centimetres. The lower arris envelope
      // behind windows keeps sash planes readable; pale casings remain the
      // outermost construction at every opening.
      const maxRelief = overlapsWindow ? 0.052 : 0.064;
      const r00 = Math.min(maxRelief, radialOffset + cornerRelief * (0.1 + apseHash01(row, tileIndex, 13) * 0.72));
      const r01 = Math.min(maxRelief, radialOffset + cornerRelief * (0.1 + apseHash01(row, tileIndex, 14) * 0.72));
      const r11 = Math.min(maxRelief, radialOffset + cornerRelief * (0.1 + apseHash01(row, tileIndex, 15) * 0.72));
      const r10 = Math.min(maxRelief, radialOffset + cornerRelief * (0.1 + apseHash01(row, tileIndex, 16) * 0.72));
      // Beds are uneven at centimetre scale, but restrained enough that the
      // wall remains rough-coursed ashlar rather than rubble or pillow-faced
      // blocks. Small backing gaps are intentional recessed mortar shadow.
      const stoneBottom = Math.max(spec.stoneBaseY + halfMortarJoint, y0 + (apseHash01(row, tileIndex, 17) - 0.5) * 0.014);
      const stoneTop = Math.min(spec.stoneTopY - halfMortarJoint, y1 + (apseHash01(row, tileIndex, 18) - 0.5) * 0.014);
      const bottomLift0 = (apseHash01(row, tileIndex, 19) - 0.5) * 0.018;
      const bottomLift1 = (apseHash01(row, tileIndex, 20) - 0.5) * 0.018;
      const topDrop1 = (apseHash01(row, tileIndex, 21) - 0.5) * 0.018;
      const topDrop0 = (apseHash01(row, tileIndex, 22) - 0.5) * 0.018;
      const faceHeight = (stoneTop + (topDrop0 + topDrop1) / 2) - (stoneBottom + (bottomLift0 + bottomLift1) / 2);
      const hexIndex = Math.floor(apseHash01(row, tileIndex, 23) * APSE_STONE_TILES.length) % APSE_STONE_TILES.length;
      const hex = APSE_STONE_TILES[hexIndex]!;
      pushApseStoneQuad(
        sink,
        apsePoint(spec.radiusMeters + r00, theta0Bottom, stoneBottom + bottomLift0),
        apsePoint(spec.radiusMeters + r01, theta0Top, stoneTop + topDrop0),
        apsePoint(spec.radiusMeters + r11, theta1Top, stoneTop + topDrop1),
        apsePoint(spec.radiusMeters + r10, theta1Bottom, stoneBottom + bottomLift1),
        apseStoneFaceNormal(normalTheta, row, tileIndex),
        hex,
        0.94 + apseHash01(row, tileIndex, 24) * 0.075,
      );
      stoneTiles += 1;
      widthSum += tileWidthMeters;
      heightSum += faceHeight;
      widthMin = Math.min(widthMin, tileWidthMeters);
      widthMax = Math.max(widthMax, tileWidthMeters);
      heightMin = Math.min(heightMin, faceHeight);
      heightMax = Math.max(heightMax, faceHeight);
    }
    courseBaseY = courseTopY;
  }

  const stoneUnitDiagnostics = {
    widthMinMeters: Number(widthMin.toFixed(4)),
    widthMeanMeters: Number((widthSum / Math.max(1, stoneTiles)).toFixed(4)),
    widthMaxMeters: Number(widthMax.toFixed(4)),
    heightMinMeters: Number(heightMin.toFixed(4)),
    heightMeanMeters: Number((heightSum / Math.max(1, stoneTiles)).toFixed(4)),
    heightMaxMeters: Number(heightMax.toFixed(4)),
  };


  // Dark continuous backing is both the shadowed mortar/interior plane and the
  // visual depth behind recessed sash planes. It is emitted after the stones so
  // early depth rejection can discard the hidden majority instead of shading
  // the full wall twice. Individual irregular ashlar
  // tiles sit proud of it by centimetre-scale deterministic offsets; this is
  // type-level rough-coursed stone construction, not a stone-by-stone survey.
  for (let segment = 0; segment < spec.angularSegments; segment += 1) {
    const theta0 = minTheta + segment * dTheta;
    const theta1 = theta0 + dTheta;
    const normalTheta = (theta0 + theta1) / 2;
    pushQuadHex(
      sink,
      apsePoint(spec.radiusMeters - 0.035, theta0, spec.stoneBaseY),
      apsePoint(spec.radiusMeters - 0.035, theta0, spec.stoneTopY),
      apsePoint(spec.radiusMeters - 0.035, theta1, spec.stoneTopY),
      apsePoint(spec.radiusMeters - 0.035, theta1, spec.stoneBaseY),
      [Math.sin(normalTheta), 0, -Math.cos(normalTheta)],
      APSE_MORTAR_RECESS,
      0.78,
    );
  }

  // Narrow vertical sash windows follow the host arc rather than straight
  // chords. Glass remains close behind the irregular arris envelope while
  // staying visible; pale swept casings and sills carry the walking-scale edge
  // without claiming surveyed joinery.
  let windowOpenings = 0;
  for (const degrees of spec.windowCentersDegrees) {
    const theta = degrees * Math.PI / 180;
    pushApseCurvedRect(sink, spec.radiusMeters + 0.058, theta, spec.windowWidthMeters, spec.windowBottomY, spec.windowTopY, GLASS, 0.72, 4);
    for (const side of [-1, 1]) {
      pushApseCurvedRect(
        sink,
        spec.radiusMeters + 0.078,
        theta + side * (spec.windowWidthMeters / 2 + 0.04) / spec.radiusMeters,
        0.08,
        spec.windowBottomY - 0.04,
        spec.windowTopY + 0.04,
        TRIM_WHITE,
        0.86,
        1,
      );
    }
    pushApseCurvedRect(sink, spec.radiusMeters + 0.08, theta, spec.windowWidthMeters + 0.22, spec.windowTopY, spec.windowTopY + 0.11, TRIM_WHITE, 0.92, 3);
    pushApseCurvedRect(sink, spec.radiusMeters + 0.092, theta, spec.windowWidthMeters + 0.28, spec.windowBottomY - 0.12, spec.windowBottomY - 0.02, STONE, 0.96, 3);
    // A restrained center muntin is visible in the courtyard evidence; it is
    // a sash division marker only, not a claimed full muntin survey.
    pushApseCurvedRect(sink, spec.radiusMeters + 0.07, theta, 0.04, spec.windowBottomY + 0.06, spec.windowTopY - 0.06, TRIM_WHITE, 0.82, 1);
    for (const fraction of [0.34, 0.67]) {
      const railY = spec.windowBottomY + (spec.windowTopY - spec.windowBottomY) * fraction;
      pushApseCurvedRect(sink, spec.radiusMeters + 0.071, theta, spec.windowWidthMeters - 0.08, railY - 0.025, railY + 0.025, TRIM_WHITE, 0.84, 3);
    }
    windowOpenings += 1;
  }

  // Low narrow ventilation slits are visible in the courtyard photographs and
  // overview model. They stay small and unadorned: dark recessed openings in
  // the stone rather than invented full sash units at grade.
  for (const degrees of spec.windowCentersDegrees) {
    const theta = degrees * Math.PI / 180;
    pushApseCurvedRect(sink, spec.radiusMeters + 0.058, theta, 0.32, -7.55, -6.42, OPENING_DARK, 0.72, 1);
  }

  // Smooth pale upper drum and swept horizontal cornice lines. These bands
  // use the same angular segmentation as the host wall, avoiding triangular
  // chord wedges at the curved transition.
  let drumSegments = 0;
  for (let segment = 0; segment < spec.angularSegments; segment += 1) {
    const theta0 = minTheta + segment * dTheta;
    const theta1 = theta0 + dTheta;
    const normalTheta = (theta0 + theta1) / 2;
    pushSmoothQuadHex(
      sink,
      apsePoint(spec.radiusMeters + 0.005, theta0, spec.stoneTopY),
      apsePoint(spec.radiusMeters + 0.005, theta0, spec.drumTopY),
      apsePoint(spec.radiusMeters + 0.005, theta1, spec.drumTopY),
      apsePoint(spec.radiusMeters + 0.005, theta1, spec.stoneTopY),
      apseRadialNormal(theta0),
      apseRadialNormal(theta0),
      apseRadialNormal(theta1),
      apseRadialNormal(theta1),
      COLUMN_WHITE,
      0.9,
    );
    drumSegments += 1;
    for (const [y0, y1, radius, tint] of [
      [spec.stoneTopY - 0.1, spec.stoneTopY + 0.16, spec.radiusMeters + 0.14, 0.95],
      [spec.drumTopY - 0.34, spec.drumTopY, spec.radiusMeters + 0.13, 0.98],
    ] as const) {
      pushSmoothQuadHex(
        sink,
        apsePoint(radius, theta0, y0),
        apsePoint(radius, theta0, y1),
        apsePoint(radius, theta1, y1),
        apsePoint(radius, theta1, y0),
        apseRadialNormal(theta0),
        apseRadialNormal(theta0),
        apseRadialNormal(theta1),
        apseRadialNormal(theta1),
        TRIM_WHITE,
        tint,
      );
      // Projecting cornice courses are collars, not floating vertical stripes:
      // connect their underside and top surface back to the drum so grazing
      // views show a shadowed horizontal construction edge.
      const hostRadius = spec.radiusMeters + 0.005;
      for (const [capY, capNormal] of [[y0, [0, -1, 0]], [y1, [0, 1, 0]]] as const) {
        pushQuadHex(
          sink,
          apsePoint(hostRadius, theta0, capY),
          apsePoint(radius, theta0, capY),
          apsePoint(radius, theta1, capY),
          apsePoint(hostRadius, theta1, capY),
          capNormal,
          TRIM_WHITE,
          tint * 0.9,
        );
      }
    }
  }

  // Shallow semi-conical slate roof: swept sloped strips rise from the drum
  // eave toward a small cap, replacing the former rectangular hip-block
  // silhouette while staying within the measured half-drum footprint.
  const roofInnerRadius = 4;
  const roofApexY = spec.drumTopY + 1.85;
  for (let segment = 0; segment < spec.angularSegments; segment += 1) {
    const theta0 = minTheta + segment * dTheta;
    const theta1 = theta0 + dTheta;
    const normalTheta = (theta0 + theta1) / 2;
    const slopeNormal: [number, number, number] = [
      Math.sin(normalTheta) * 0.32,
      0.95,
      -Math.cos(normalTheta) * 0.32,
    ];
    pushQuadHex(
      sink,
      apsePoint(spec.radiusMeters + 0.12, theta0, spec.drumTopY - 0.02),
      apsePoint(roofInnerRadius, theta0, roofApexY),
      apsePoint(roofInnerRadius, theta1, roofApexY),
      apsePoint(spec.radiusMeters + 0.12, theta1, spec.drumTopY - 0.02),
      slopeNormal,
      ROOF_SLATE,
      0.9,
    );
  }
  const roofCapOutline: [number, number][] = [[-roofInnerRadius, spec.centerZ]];
  for (let segment = 0; segment <= spec.angularSegments; segment += 1) {
    const theta = minTheta + segment * dTheta;
    const [, , z] = apsePoint(roofInnerRadius, theta, roofApexY);
    roofCapOutline.push([roofInnerRadius * Math.sin(theta), z]);
  }
  roofCapOutline.push([roofInnerRadius, spec.centerZ]);
  pushPolygonCap(sink, roofCapOutline, undefined, roofApexY, ROOF_SLATE);

  return { stoneTiles, windowOpenings, drumSegments, stoneUnitDiagnostics };
}

function pushCabellPortalReveals(
  sink: CabellSink,
  x: number,
  frontZ: number,
  width: number,
  y0: number,
  y1: number,
): void {
  const depth = CABELL_FACADE_DEPTH_CONSTRUCTION;
  const x0 = x - width / 2;
  const x1 = x + width / 2;
  const zInner = frontZ + depth.portalDoorPlaneMeters;
  const zOuter = frontZ + depth.portalOuterRevealPlaneMeters;
  for (const side of [-1, 1]) {
    const revealX = side < 0 ? x0 : x1;
    pushQuadHex(
      sink,
      [revealX, y0, zInner],
      [revealX, y0, zOuter],
      [revealX, y1, zOuter],
      [revealX, y1, zInner],
      [side < 0 ? 1 : -1, 0, 0],
      STONE,
      0.58,
    );
  }
  pushQuadHex(
    sink,
    [x0, y1, zInner],
    [x1, y1, zInner],
    [x1, y1, zOuter],
    [x0, y1, zOuter],
    [0, -1, 0],
    STONE,
    0.52,
  );
}

function pushCabellPortal(
  sink: CabellSink,
  x: number,
  frontZ: number,
  width: number,
  doorHeight: number,
  transomHeight: number,
  trimWidth: number,
  apexY: number,
): void {
  const baseY = CABELL_OPENING_HIERARCHY.portalFloorY;
  const doorTop = baseY + doorHeight;
  const transomTop = doorTop + transomHeight;
  const zRecess = frontZ + 0.052;
  const zDoor = frontZ + 0.075;
  const zFace = frontZ + 0.092;

  pushFrontRect(sink, x, zRecess, width + 0.18, baseY + 0.01, transomTop + 0.1, OPENING_DARK);
  for (const side of [-1, 1]) {
    pushFrontRect(sink, x + side * width * 0.25, zDoor, width * 0.5 - 0.035, baseY + 0.06, doorTop, BRONZE, side < 0 ? 0.92 : 1.0);
  }
  pushFrontRect(sink, x, zFace, 0.055, baseY + 0.06, doorTop, STONE);
  for (const y of [baseY + 0.72, doorTop - 0.18]) {
    pushFrontRect(sink, x, zFace, width - 0.08, y - 0.028, y + 0.028, STONE);
  }

  const glassY0 = doorTop + 0.05;
  const glassY1 = transomTop - 0.03;
  pushFrontRect(sink, x, zDoor, width - 0.08, glassY0, glassY1, GLASS, 0.86);
  for (const fraction of [-0.25, 0, 0.25]) {
    pushFrontRect(sink, x + width * fraction, zFace, 0.045, glassY0, glassY1, TRIM_WHITE);
  }
  const transomMid = (glassY0 + glassY1) / 2;
  pushFrontRect(sink, x, zFace, width - 0.08, transomMid - 0.025, transomMid + 0.025, TRIM_WHITE);
  pushCabellPortalReveals(sink, x, frontZ, width + 0.04, baseY + 0.02, transomTop + 0.04);

  const trimX = width / 2 + trimWidth / 2 + 0.04;
  for (const side of [-1, 1]) {
    pushBox(sink, x + side * trimX, frontZ + 0.14, trimWidth, 0.2, baseY - 0.02, transomTop + 0.12, TRIM_WHITE);
  }
  const headWidth = width + trimWidth * 2 + 0.34;
  pushBox(sink, x, frontZ + 0.16, headWidth, 0.24, transomTop + 0.02, transomTop + 0.26, COLUMN_WHITE);
  pushBox(sink, x, frontZ + 0.25, headWidth + 0.18, 0.48, baseY - 0.14, baseY + 0.02, STONE);
  pushPediment(sink, x, frontZ + 0.19, headWidth + 0.38, 0.36, transomTop + 0.26, apexY, TRIM_WHITE);
  pushFrontTrapezoid(sink, x, frontZ + 0.385, 0.14, 0.28, transomTop - 0.02, transomTop + 0.28, COLUMN_WHITE);
}

function acroterion(sink: ReturnType<typeof createSink>, x: number, y: number, z: number, scale: number): void {
  pushBox(sink, x, z, 0.52 * scale, 0.32 * scale, y, y + 0.28 * scale, TRIM_WHITE);
  pushBeamBetween(sink, [x, y + 0.22 * scale, z], [x, y + 1.0 * scale, z], 0.15 * scale, TRIM_WHITE);
  for (const side of [-1, 1]) {
    pushBeamBetween(sink, [x, y + 0.52 * scale, z], [x + side * 0.42 * scale, y + 0.88 * scale, z], 0.12 * scale, TRIM_WHITE);
  }
}

/**
 * Old Cabell Hall as Stanford White's broad temple front closing the Lawn:
 * six colossal Ionic columns, a sculptured pediment, two clear window floors,
 * shallow full-width steps, and lower flanking masses instead of one deep box.
 */
export function buildCabellLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  world: WorldSnapshot,
  materials: WorldMaterials,
): void {
  const landmark = world.landmarks.find((candidate) => candidate.id === "old-cabell-hall");
  const [cx, cz] = landmark?.position ?? position;
  const axis = lawnAxis(world);
  const yaw = axis ? axisYaw(axis) + Math.PI : 0;
  const sink = createSink();

  const coreW = CABELL_TEMPLE_FRONT.centralBlockWidth;
  const coreD = 18;
  const coreH = 11.45;
  const frontZ = coreD / 2;
  const wingW = 12;
  const wingD = 15;
  const wingCenterZ = -1.3;
  const wingFrontZ = wingCenterZ + wingD / 2;

  // Plinth, central auditorium/front block, lower side wings, and a rear mass
  // that acknowledges the deep OSM footprint without letting it dominate the facade.
  pushBox(sink, 0, 2.5, 68, 13.5, 0, 0.62, STONE);
  // The rectangular front range stops at the curved auditorium chord; the
  // measured rear drum owns everything behind z=-4 rather than a deep brick box.
  pushBox(sink, 0, 2.5, coreW, 13, 0.55, coreH, BRICK);
  for (const side of [-1, 1]) {
    const x = side * (coreW / 2 + wingW / 2 - 0.35);
    pushBox(sink, x, wingCenterZ, wingW, wingD, 0.55, 7.15, BRICK);
    pushBox(sink, x, wingCenterZ, wingW + 0.28, wingD + 0.28, 6.85, 7.35, TRIM_WHITE);
    pushHipRoof(sink, [
      [x - wingW / 2, -1.3 - wingD / 2],
      [x + wingW / 2, -1.3 - wingD / 2],
      [x + wingW / 2, -1.3 + wingD / 2],
      [x - wingW / 2, -1.3 + wingD / 2],
    ], 7.35, 1.25, ROOF_SLATE);
    pushBox(sink, side * (coreW / 2 - 0.42), frontZ + 0.03, 0.55, 0.22, 0.6, coreH - 0.7, TRIM_WHITE);
    pushBox(sink, side * (coreW / 2 + wingW - 1.0), wingFrontZ + 0.02, 0.42, 0.2, 0.62, 6.75, TRIM_WHITE);
  }
  const curvedApse = pushCurvedAuditoriumApse(sink);

  // Horizontal white ordering: water table, piano nobile band, fascia and the
  // strong continuous architrave beneath the pediment.
  pushBox(sink, 0, frontZ + 0.05, coreW + 0.4, 0.22, 1.15, 1.42, TRIM_WHITE);
  pushBox(sink, 0, frontZ + 0.06, coreW + 0.2, 0.2, 5.72, 5.92, TRIM_WHITE);
  pushBox(sink, 0, frontZ + 0.1, coreW + 0.3, 0.24, 9.08, 9.42, TRIM_WHITE);
  pushBox(sink, 0, frontZ + 0.08, coreW + 0.1, 0.18, 9.4, 10.22, COLUMN_WHITE);
  pushBox(sink, 0, frontZ + 0.14, coreW + 0.35, 0.3, 10.18, 10.42, TRIM_WHITE);
  pushDentilCourse(sink, 0, frontZ + 0.22, coreW, 10.28, 10.54, 0.32, COLUMN_WHITE, 0.82);
  pushBox(sink, 0, frontZ + 0.2, coreW + 0.5, 0.38, 10.52, 10.86, COLUMN_WHITE);
  pushBox(sink, 0, frontZ + 0.3, coreW + 0.65, 0.52, 10.82, 11.27, TRIM_WHITE);

  // Deep hexastyle portico: six columns, side returns, a shadowed ceiling and
  // a projecting pediment spanning the central temple front.
  const temple = CABELL_TEMPLE_FRONT;
  const colZ = frontZ + temple.columnProjection;
  const columnSpan = temple.columnSpacing * 5;
  for (let i = 0; i < 6; i += 1) {
    const x = -columnSpan / 2 + i * temple.columnSpacing;
    pushClassicalColumn(sink, x, colZ, temple.columnBaseY, temple.columnHeight, temple.columnRadius, COLUMN_WHITE, { sides: 13 });
    // Volute ears give the Ionic capital its sideways silhouette at 20-60 m.
    pushBox(sink, x, colZ, temple.columnRadius * 2.85, 0.34, 8.96, 9.22, COLUMN_WHITE);
  }
  pushBox(sink, 0, frontZ + 1.28, temple.porticoWidth - 1.05, 4.45, 8.86, temple.entablatureBaseY, TRIM_WHITE, true);
  for (const z of [frontZ + 0.28, frontZ + 1.38, frontZ + 2.48, frontZ + 3.35]) {
    pushBox(sink, 0, z, temple.porticoWidth - 1.2, 0.14, 8.72, 8.91, COLUMN_WHITE);
  }
  for (const x of [-temple.columnSpacing * 1.5, 0, temple.columnSpacing * 1.5]) {
    pushBox(sink, x, frontZ + 1.2, 0.14, 4.2, 8.74, 8.93, TRIM_WHITE);
  }
  pushBox(sink, 0, frontZ + 1.36, temple.porticoWidth - 0.75, 4.65, 9.14, 9.44, TRIM_WHITE);
  pushBox(sink, 0, frontZ + 1.38, temple.porticoWidth - 0.55, 4.82, 9.42, 9.72, COLUMN_WHITE);
  pushBox(sink, 0, frontZ + 1.4, temple.porticoWidth - 0.35, 4.98, 9.7, 10.28, TRIM_WHITE);
  // The inscription is deliberately a quiet value shift rather than fake tiny letters.
  pushBox(sink, 0, frontZ + 3.93, 12.8, 0.08, 9.83, 10.15, INSCRIPTION_STONE);
  pushBox(sink, 0, frontZ + 1.44, temple.porticoWidth - 0.2, 5.18, 10.26, 10.52, COLUMN_WHITE);
  pushDentilCourse(sink, 0, frontZ + 4.12, temple.porticoWidth - 0.45, 10.35, 10.62, 0.32, COLUMN_WHITE, 0.68);
  pushBox(sink, 0, frontZ + 1.48, temple.porticoWidth, 5.42, 10.52, 10.82, TRIM_WHITE);
  pushBox(sink, 0, frontZ + 1.53, temple.porticoWidth + 0.2, 5.68, 10.8, 11.12, COLUMN_WHITE);
  pushBox(sink, 0, frontZ + 1.58, temple.porticoWidth + 0.35, 5.86, 11.12, temple.entablatureTopY, TRIM_WHITE);
  pushRecessedPediment(sink, 0, frontZ + 1.58, temple.pedimentWidth, 5.55, temple.entablatureTopY, temple.pedimentApexY, COLUMN_WHITE, {
    rakingCornice: 0.22,
    recessDepth: temple.tympanumRecessDepth,
    reveal: temple.tympanumReveal,
    tympanumHex: STONE,
  });

  // Restrained pediment relief: a few shallow light masses break the tympanum
  // without pretending to reproduce Zolnay's figures at gameplay distance.
  const reliefZ = frontZ + 4.09;
  for (const [x, y, w] of [[0, 12.03, 1.15], [-2.2, 11.96, 1.35], [2.2, 11.96, 1.35], [-3.8, 11.86, 1.0], [3.8, 11.86, 1.0]] as const) {
    pushBox(sink, x, reliefZ, w, 0.09, y, y + 0.52, TRIM_WHITE);
    pushBeamBetween(sink, [x - w * 0.35, y + 0.44, reliefZ + 0.06], [x + w * 0.36, y + 0.15, reliefZ + 0.06], 0.09, TRIM_WHITE);
  }
  acroterion(sink, 0, temple.pedimentApexY - 0.02, frontZ + 1.58, 0.72);
  acroterion(sink, -temple.pedimentWidth / 2 + 0.35, temple.entablatureTopY - 0.02, frontZ + 1.58, 0.48);
  acroterion(sink, temple.pedimentWidth / 2 - 0.35, temple.entablatureTopY - 0.02, frontZ + 1.58, 0.48);

  // Door, transom and the characteristic two-floor rhythm: tall lower sash
  // windows, smaller square upper windows, all recessed behind the column screen.
  // The back wall inside the hexastyle portico is shaded one brick step darker
  // than the outer facade so the deep column porch reads as construction depth
  // rather than a flat red decal at the canonical Lawn arrival distance.
  pushFrontRect(sink, 0, frontZ + 0.025, temple.porticoWidth - 1.05, 1.35, 9.02, BRICK_DARK, 0.78);
  pushFrontRect(sink, 0, frontZ + 0.035, coreW - 0.7, 0.58, CABELL_OPENING_HIERARCHY.plinthTopY, STONE, 0.92);
  for (const y of [0.78, 0.97]) {
    pushFrontRect(sink, 0, frontZ + 0.045, coreW - 0.86, y - 0.018, y + 0.018, PLINTH_SHADOW);
  }
  pushCabellPortal(sink, 0, frontZ, CABELL_OPENING_HIERARCHY.centralDoorWidth, 2.32, 0.82, 0.22, 5.12);
  for (const side of [-1, 1]) {
    pushCabellPortal(sink, side * CABELL_OPENING_HIERARCHY.sidePortalX, frontZ, CABELL_OPENING_HIERARCHY.sideDoorWidth, 2.26, 0.78, 0.24, 5.08);
  }
  for (const x of CABELL_OPENING_HIERARCHY.lowerWindowBayCenters) {
    pushCabellRecessedWindow(sink, x, frontZ, 3.42, 1.02, 2.72, false);
    pushFrontTrapezoid(sink, x, frontZ + 0.27, 0.13, 0.27, 4.84, 5.18, COLUMN_WHITE);
  }
  for (const x of CABELL_OPENING_HIERARCHY.porticoBayCenters) {
    pushCabellRecessedWindow(sink, x, frontZ, 7.34, 0.96, 1.24, true);
    pushFrontTrapezoid(sink, x, frontZ + 0.27, 0.12, 0.25, 8.0, 8.32, COLUMN_WHITE);
  }
  for (const side of [-1, 1]) {
    const x = side * CABELL_OPENING_HIERARCHY.sidePortalX;
    pushCabellRecessedWindow(sink, x, frontZ, 7.34, 1.26, 1.3, true);
    pushFrontTrapezoid(sink, x, frontZ + 0.27, 0.13, 0.27, 8.02, 8.35, COLUMN_WHITE);
  }
  for (const side of [-1, 1]) {
    for (const xLocal of [-0.24, 0.24]) {
      const x = side * (coreW / 2 + wingW / 2 - 0.35) + xLocal * wingW;
      pushCabellRecessedWindow(sink, x, wingFrontZ, 3.55, 0.95, 1.72, false);
    }
  }

  // Sloped stone cheek caps and a broad shallow stair run keep the
  // Homer/statue foreground relationship legible from the Lawn.
  for (const side of [-1, 1]) {
    pushBeamBetween(
      sink,
      [side * 17.25, 1.22, frontZ + 4.28],
      [side * 18.08, 0.2, frontZ + 9.45],
      0.32,
      STONE,
    );
  }
  pushSteps(sink, 0, frontZ + 4.2, CABELL_OPENING_HIERARCHY.stairWidth, 5.4, 6, CABELL_OPENING_HIERARCHY.portalFloorY, STONE);

  const body = new THREE.Mesh(buildGeometry(sink), materials.solid);
  body.name = "landmark-old-cabell-hall-body";
  body.castShadow = true;
  body.receiveShadow = true;
  const cabell = new THREE.Group();
  cabell.name = "landmark-old-cabell-hall";
  cabell.userData.features = {
    measuredFrontElevationProportions: true,
    recessedWindowApertures: true,
    recessedPortalLeaves: true,
    windowRevealDepthMeters: CABELL_FACADE_DEPTH_CONSTRUCTION.windowRevealDepthMeters,
    bronzeDoorMaterial: "existing-dark-bronze-palette",
    curvedRearAuditoriumApse: true,
    curvedApseRadiusMeters: CABELL_CURVED_APSE.radiusMeters,
    curvedApseStoneTiles: curvedApse.stoneTiles,
    curvedApseStoneUnitDiagnostics: curvedApse.stoneUnitDiagnostics,
    curvedApseStoneUnitWidthRangeMeters: [...CABELL_CURVED_APSE.stoneUnitWidthRangeMeters],
    curvedApseStoneCourseHeightRangeMeters: [...CABELL_CURVED_APSE.stoneCourseHeightRangeMeters],
    curvedApseMortarJointWidthMeters: CABELL_CURVED_APSE.mortarJointWidthMeters,
    curvedApseWindowOpenings: curvedApse.windowOpenings,
    curvedApseDrumSegments: curvedApse.drumSegments,
    rectangularRearAuditoriumBox: false,
  };
  cabell.userData.provenance = {
    openingConstruction: {
      classification: CABELL_FACADE_DEPTH_CONSTRUCTION.evidenceClassification,
      evidence: CABELL_FRONT_ELEVATION_EVIDENCE.source,
      jambDepth: "derived 100-200 mm walking-scale masonry construction range; not surveyed joinery",
      ornament: "no invented voussoirs, carving, or decorative trim precision",
      curvedRearApse: `${CABELL_CURVED_APSE.planEvidence}; ${CABELL_CURVED_APSE.photoEvidence}; stone tile sizes/projection depths and exact sash joinery are bounded regularized inference rather than surveyed masonry; unit width/height bounds are explicitly inferred because no calibrated masonry dimension sheet is present`,
    },
  };
  cabell.add(body);
  cabell.rotation.y = yaw;
  cabell.position.set(cx, 0, cz);
  group.add(cabell);
}
