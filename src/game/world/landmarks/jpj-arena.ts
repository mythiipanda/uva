import * as THREE from "three";
import type { WorldBuilding } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  COLUMN_WHITE,
  CONCRETE,
  GLASS,
  LAMP_DARK,
  PLAZA,
  ROOF_DARK,
  STONE,
  TRIM_WHITE,
} from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { buildGeometry, createSink, type GeometrySink } from "../../render/merge";
import { pushPolygonCap } from "../extrude";
import { createTerrainSampler, measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import {
  ATHLETIC_FRONTAGE_HINTS,
  JPJ_ARENA_FRAME,
  ellipsePoint,
  planDirection,
  pushEllipseBand,
  pushEllipseWall,
  pushPlanBox,
  pushRadialBox,
  pushTaperedColumn,
} from "./athletic";
import { pushBeamBetween, pushOrientedBox, pushOrientedVerticalPanel } from "./classical";

const FRAME = JPJ_ARENA_FRAME;
const BOWL_U = -5.3;
const BOWL_V = 1.4;
const RADIUS_U = 62;
const RADIUS_V = 59;
const WALL_TOP = 13.1;
const CLERESTORY_TOP = 15.35;
const ROOF_EDGE = 16.05;
const ROOF_CROWN = 23.75;
const SEGMENTS = 64;
const DRUM_BRICK = 0x9b4935;
const DRUM_BRICK_ALT = 0x8f412f;
const DRUM_BRICK_WARM = 0xa04e38;
const DRUM_EXPANSION_JOINT = 0x783429;
const PLINTH_BRICK = 0x73372b;
const CLERESTORY_GLASS = 0x263949;
const ROOF_BLACK = 0x252a30;
const ROOF_SHADOW = 0x1d252c;
const ROOF_FASCIA = 0x20272e;
const ROOF_CENTER = 0x9da4a7;
const SERVICE_GRAY = 0x777c7f;
const ROOF_RADIUS_SCALE = 1.011;

export const JPJ_ARENA_BUDGET = {
  maxTriangles: 18_000,
  maxMeshes: 3,
};

type LocalHeight = (x: number, z: number) => number;

function angularDistance(a: number, b: number): number {
  return Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
}

function addRoof(solid: GeometrySink): void {
  const rings = 7;
  for (let ring = 0; ring < rings; ring += 1) {
    const t0 = ring / rings;
    const t1 = (ring + 1) / rings;
    const innerU = Math.max(0.01, RADIUS_U * ROOF_RADIUS_SCALE * t0);
    const innerV = Math.max(0.01, RADIUS_V * ROOF_RADIUS_SCALE * t0);
    const outerU = RADIUS_U * ROOF_RADIUS_SCALE * t1;
    const outerV = RADIUS_V * ROOF_RADIUS_SCALE * t1;
    const yAt = (t: number) => ROOF_EDGE + (ROOF_CROWN - ROOF_EDGE) * (1 - t * t);
    pushEllipseBand(
      solid,
      FRAME,
      BOWL_U,
      BOWL_V,
      innerU,
      innerV,
      outerU,
      outerV,
      0,
      Math.PI * 2,
      SEGMENTS,
      () => yAt(t0),
      () => yAt(t1),
      ring % 2 === 0 ? ROOF_BLACK : 0x2b3037,
    );
  }

  pushPlanBox(solid, FRAME, BOWL_U + 5, BOWL_V, 39, 20.5, ROOF_CROWN - 0.18, ROOF_CROWN + 0.28, ROOF_CENTER);
  pushPlanBox(solid, FRAME, BOWL_U + 5, BOWL_V, 40.2, 21.7, ROOF_CROWN - 0.28, ROOF_CROWN - 0.08, ROOF_DARK);
  pushPlanBox(solid, FRAME, BOWL_U + 2, BOWL_V, 30, 13, ROOF_CROWN + 0.28, ROOF_CROWN + 0.48, 0xb7bcbd);
  for (const [u, v, width, depth, height] of [
    [BOWL_U - 24, BOWL_V - 18, 7, 5, 1.3],
    [BOWL_U + 28, BOWL_V + 17, 6, 4.5, 1.1],
    [BOWL_U + 20, BOWL_V - 22, 5, 4, 1.0],
  ] as const) {
    pushPlanBox(solid, FRAME, u, v, width, depth, ROOF_EDGE + 3.1, ROOF_EDGE + 3.1 + height, SERVICE_GRAY);
    pushPlanBox(solid, FRAME, u, v, width + 0.25, depth + 0.25, ROOF_EDGE + 3.1 + height, ROOF_EDGE + 3.25 + height, ROOF_DARK);
  }
}

interface DrumArticulationStats {
  pilasters: number;
  expansionJoints: number;
}

function nearPrimaryDrumOpening(theta: number): boolean {
  return angularDistance(theta, Math.PI) < 0.88 || angularDistance(theta, 0) < 0.34;
}

function drumPanelTone(theta: number): number {
  const bay = Math.floor((theta / (Math.PI * 2)) * 16);
  if (bay % 4 === 1) return DRUM_BRICK_ALT;
  if (bay % 4 === 3) return DRUM_BRICK_WARM;
  return DRUM_BRICK;
}

function addDrum(solid: GeometrySink, glazing: GeometrySink, skirtDepth: number): DrumArticulationStats {
  pushEllipseWall(
    solid,
    FRAME,
    BOWL_U,
    BOWL_V,
    RADIUS_U,
    RADIUS_V,
    0,
    Math.PI * 2,
    SEGMENTS,
    () => -Math.max(2.2, skirtDepth),
    () => 0.82,
    BRICK_DARK,
  );
  pushEllipseWall(
    solid,
    FRAME,
    BOWL_U,
    BOWL_V,
    RADIUS_U + 0.18,
    RADIUS_V + 0.18,
    0,
    Math.PI * 2,
    SEGMENTS,
    () => 0.64,
    () => 0.94,
    PLINTH_BRICK,
  );
  pushEllipseWall(
    solid,
    FRAME,
    BOWL_U,
    BOWL_V,
    RADIUS_U,
    RADIUS_V,
    0,
    Math.PI * 2,
    SEGMENTS,
    () => 0.82,
    () => WALL_TOP,
    DRUM_BRICK,
    true,
    drumPanelTone,
  );
  pushEllipseWall(
    solid,
    FRAME,
    BOWL_U,
    BOWL_V,
    RADIUS_U + 0.16,
    RADIUS_V + 0.16,
    0,
    Math.PI * 2,
    SEGMENTS,
    () => 11.62,
    () => 11.86,
    PLINTH_BRICK,
  );
  pushEllipseWall(
    glazing,
    FRAME,
    BOWL_U,
    BOWL_V,
    RADIUS_U + 0.08,
    RADIUS_V + 0.08,
    0,
    Math.PI * 2,
    SEGMENTS,
    () => WALL_TOP,
    () => CLERESTORY_TOP,
    CLERESTORY_GLASS,
  );
  pushEllipseWall(
    solid,
    FRAME,
    BOWL_U,
    BOWL_V,
    RADIUS_U + 0.18,
    RADIUS_V + 0.18,
    0,
    Math.PI * 2,
    SEGMENTS,
    () => CLERESTORY_TOP,
    () => CLERESTORY_TOP + 0.27,
    ROOF_SHADOW,
  );
  pushEllipseWall(
    solid,
    FRAME,
    BOWL_U,
    BOWL_V,
    RADIUS_U + 0.45,
    RADIUS_V + 0.45,
    0,
    Math.PI * 2,
    SEGMENTS,
    () => CLERESTORY_TOP + 0.18,
    () => ROOF_EDGE - 0.12,
    TRIM_WHITE,
  );
  pushEllipseWall(
    solid,
    FRAME,
    BOWL_U,
    BOWL_V,
    RADIUS_U + 0.66,
    RADIUS_V + 0.66,
    0,
    Math.PI * 2,
    SEGMENTS,
    () => ROOF_EDGE - 0.18,
    () => ROOF_EDGE + 0.18,
    ROOF_FASCIA,
  );

  let pilasters = 0;
  for (let degree = 0; degree < 360; degree += 15) {
    const theta = (degree * Math.PI) / 180;
    if (nearPrimaryDrumOpening(theta)) continue;
    pushRadialBox(solid, FRAME, BOWL_U, BOWL_V, RADIUS_U, RADIUS_V, theta, 0.5, 2.18, 0.95, -0.2, WALL_TOP, degree % 30 === 0 ? BRICK_DARK : DRUM_BRICK_ALT, false);
    pushRadialBox(solid, FRAME, BOWL_U, BOWL_V, RADIUS_U, RADIUS_V, theta, 0.58, 2.42, 1.08, WALL_TOP - 0.15, WALL_TOP + 0.12, TRIM_WHITE);
    pilasters += 1;
  }

  let expansionJoints = 0;
  for (let degree = 7.5; degree < 360; degree += 15) {
    const theta = (degree * Math.PI) / 180;
    if (nearPrimaryDrumOpening(theta)) continue;
    pushRadialVerticalPanel(solid, theta, 0.06, 0.16, 1.3, 11.62, DRUM_EXPANSION_JOINT);
    expansionJoints += 1;
  }

  for (const degree of [28, 58, 118, 148, 212, 242, 298, 328]) {
    const theta = (degree * Math.PI) / 180;
    pushRadialBox(solid, FRAME, BOWL_U, BOWL_V, RADIUS_U, RADIUS_V, theta, 0.5, 7.4, 0.42, 2.25, 10.7, TRIM_WHITE);
    pushRadialBox(glazing, FRAME, BOWL_U, BOWL_V, RADIUS_U, RADIUS_V, theta, 0.76, 6.55, 0.24, 2.65, 10.25, CLERESTORY_GLASS);
    for (const offset of [-2.1, 0, 2.1]) {
      pushRadialBox(solid, FRAME, BOWL_U, BOWL_V, RADIUS_U, RADIUS_V, theta + offset / 50, 0.94, 0.12, 0.14, 2.65, 10.25, TRIM_WHITE, false);
    }
  }

  for (const degree of [12, 42, 72, 108, 138, 222, 252, 282, 312, 342]) {
    const theta = (degree * Math.PI) / 180;
    pushRadialBox(glazing, FRAME, BOWL_U, BOWL_V, RADIUS_U, RADIUS_V, theta, 0.62, 0.52, 0.18, 5.7, 9.5, GLASS, false);
    pushRadialBox(solid, FRAME, BOWL_U, BOWL_V, RADIUS_U, RADIUS_V, theta, 0.52, 0.78, 0.24, 5.55, 9.65, TRIM_WHITE);
  }

  return { pilasters, expansionJoints };
}

const CURTAINWALL_SHADOW = 0x17242e;
const CURTAINWALL_TRANSOM = 0x39464c;
const CURTAINWALL_DOOR = 0x142733;

interface CurtainwallStats {
  primaryMullions: number;
  secondaryMullions: number;
  tertiaryMullions: number;
  transoms: number;
}

function pushRadialVerticalPanel(
  sink: GeometrySink,
  theta: number,
  radialOffset: number,
  width: number,
  y0: number,
  y1: number,
  hex: number,
): void {
  const base = ellipsePoint(FRAME, BOWL_U, BOWL_V, RADIUS_U, RADIUS_V, theta);
  const radial = planDirection(FRAME, Math.cos(theta), Math.sin(theta));
  const tangent = planDirection(FRAME, -Math.sin(theta) * RADIUS_U, Math.cos(theta) * RADIUS_V);
  pushOrientedVerticalPanel(
    sink,
    base[0] + radial[0] * radialOffset,
    base[1] + radial[1] * radialOffset,
    tangent[0],
    tangent[1],
    width,
    y0,
    y1,
    hex,
  );
}

function addWestCurtainwallBand(
  solid: GeometrySink,
  glazing: GeometrySink,
  startDegree: number,
  endDegree: number,
  segments: number,
  y0: number,
  y1: number,
  transomFractions: readonly number[],
): CurtainwallStats {
  const thetaStart = (startDegree * Math.PI) / 180;
  const thetaEnd = (endDegree * Math.PI) / 180;
  const bayDegrees = (endDegree - startDegree) / segments;
  pushEllipseWall(
    solid,
    FRAME,
    BOWL_U,
    BOWL_V,
    RADIUS_U + 0.16,
    RADIUS_V + 0.16,
    thetaStart,
    thetaEnd,
    segments,
    () => y0,
    () => y1,
    CURTAINWALL_SHADOW,
  );
  pushEllipseWall(
    glazing,
    FRAME,
    BOWL_U,
    BOWL_V,
    RADIUS_U + 0.28,
    RADIUS_V + 0.28,
    thetaStart,
    thetaEnd,
    segments,
    () => y0 + 0.16,
    () => y1 - 0.16,
    CLERESTORY_GLASS,
  );

  const horizontalLines = [y0 + 0.06, ...transomFractions.map((fraction) => y0 + (y1 - y0) * fraction), y1 - 0.06];
  for (const y of horizontalLines) {
    pushEllipseWall(
      solid,
      FRAME,
      BOWL_U,
      BOWL_V,
      RADIUS_U + 0.48,
      RADIUS_V + 0.48,
      thetaStart,
      thetaEnd,
      segments,
      () => y - 0.055,
      () => y + 0.055,
      CURTAINWALL_TRANSOM,
    );
  }
  pushEllipseWall(
    solid,
    FRAME,
    BOWL_U,
    BOWL_V,
    RADIUS_U + 0.52,
    RADIUS_V + 0.52,
    thetaStart,
    thetaEnd,
    segments,
    () => y1 + 0.02,
    () => y1 + 0.32,
    TRIM_WHITE,
  );

  let primaryMullions = 0;
  let secondaryMullions = 0;
  for (let degree = startDegree + bayDegrees; degree < endDegree; degree += bayDegrees * 2) {
    const theta = (degree * Math.PI) / 180;
    pushRadialBox(solid, FRAME, BOWL_U, BOWL_V, RADIUS_U, RADIUS_V, theta, 0.58, 0.2, 0.28, y0 + 0.02, y1 + 0.24, TRIM_WHITE, false);
    primaryMullions += 1;
  }
  for (let degree = startDegree + bayDegrees * 2; degree < endDegree; degree += bayDegrees * 2) {
    const theta = (degree * Math.PI) / 180;
    pushRadialBox(solid, FRAME, BOWL_U, BOWL_V, RADIUS_U, RADIUS_V, theta, 0.5, 0.09, 0.16, y0 + 0.12, y1 - 0.1, CURTAINWALL_TRANSOM, false);
    secondaryMullions += 1;
  }
  let tertiaryMullions = 0;
  for (let degree = startDegree + bayDegrees / 2; degree < endDegree; degree += bayDegrees) {
    const theta = (degree * Math.PI) / 180;
    pushRadialVerticalPanel(solid, theta, 0.53, 0.055, y0 + 0.18, y1 - 0.18, CURTAINWALL_TRANSOM);
    tertiaryMullions += 1;
  }
  for (const degree of [startDegree, endDegree]) {
    const theta = (degree * Math.PI) / 180;
    pushRadialBox(solid, FRAME, BOWL_U, BOWL_V, RADIUS_U, RADIUS_V, theta, 0.52, 0.52, 0.42, y0 - 0.02, y1 + 0.34, TRIM_WHITE);
  }
  return { primaryMullions, secondaryMullions, tertiaryMullions, transoms: horizontalLines.length };
}

function addWestPergola(solid: GeometrySink, glazing: GeometrySink, localHeight: LocalHeight): { curtainwall: CurtainwallStats & { segments: number } } {
  const centerAngle = Math.PI;
  const span = 1.64;
  const count = 16;
  const samples: Array<{ theta: number; x: number; z: number; base: number; top: number }> = [];
  let entryGrade = 0;
  for (let i = 0; i < count; i += 1) {
    const theta = centerAngle - span / 2 + (span * i) / (count - 1);
    const [x, z] = ellipsePoint(FRAME, BOWL_U, BOWL_V, RADIUS_U + 7.5, RADIUS_V + 7.5, theta);
    const base = localHeight(x, z) + 0.05;
    samples.push({ theta, x, z, base, top: 0 });
    if (i === Math.floor(count / 2)) entryGrade = base;
  }
  const pergolaTop = entryGrade + 6.35;
  for (const sample of samples) {
    sample.top = pergolaTop;
    pushTaperedColumn(solid, sample.x, sample.z, sample.base, Math.max(4.8, pergolaTop - sample.base), 0.43, COLUMN_WHITE, 9);
  }
  for (let i = 0; i + 1 < samples.length; i += 1) {
    pushBeamBetween(solid, [samples[i]!.x, pergolaTop, samples[i]!.z], [samples[i + 1]!.x, pergolaTop, samples[i + 1]!.z], 0.4, COLUMN_WHITE);
    pushBeamBetween(solid, [samples[i]!.x, pergolaTop + 0.34, samples[i]!.z], [samples[i + 1]!.x, pergolaTop + 0.34, samples[i + 1]!.z], 0.24, COLUMN_WHITE);
  }
  for (const sample of samples) {
    const inner = ellipsePoint(FRAME, BOWL_U, BOWL_V, RADIUS_U - 0.8, RADIUS_V - 0.8, sample.theta);
    // Rafter tails are shortened to a modest cantilever past the column ring:
    // the former +4.7m tails read as long floating sticks disconnected from
    // the pergola structure at walking scale.
    const outer = ellipsePoint(FRAME, BOWL_U, BOWL_V, RADIUS_U + 9.1, RADIUS_V + 9.1, sample.theta);
    pushBeamBetween(solid, [inner[0], pergolaTop + 0.24, inner[1]], [outer[0], pergolaTop + 0.24, outer[1]], 0.22, COLUMN_WHITE);
  }

  const entranceBase = Math.max(0.2, entryGrade - 0.1);
  const lowerCurtainwall = addWestCurtainwallBand(
    solid,
    glazing,
    146,
    214,
    17,
    entranceBase + 0.02,
    entranceBase + 5.48,
    [0.32, 0.6, 0.82],
  );
  const upperCurtainwall = addWestCurtainwallBand(
    solid,
    glazing,
    150,
    210,
    15,
    entryGrade + 6.72,
    entryGrade + 9.18,
    [0.48],
  );
  const doorTheta = Math.PI;
  pushRadialBox(glazing, FRAME, BOWL_U, BOWL_V, RADIUS_U, RADIUS_V, doorTheta, 0.44, 3.55, 0.18, entranceBase + 0.18, entranceBase + 2.72, CURTAINWALL_DOOR);
  for (const side of [-1, 1]) {
    pushRadialBox(solid, FRAME, BOWL_U, BOWL_V, RADIUS_U, RADIUS_V, doorTheta + (side * 1.78) / 60, 0.58, 0.18, 0.24, entranceBase + 0.1, entranceBase + 2.9, TRIM_WHITE);
  }
  pushRadialBox(solid, FRAME, BOWL_U, BOWL_V, RADIUS_U, RADIUS_V, doorTheta, 0.59, 0.14, 0.22, entranceBase + 0.15, entranceBase + 2.72, CURTAINWALL_TRANSOM);
  pushRadialBox(solid, FRAME, BOWL_U, BOWL_V, RADIUS_U, RADIUS_V, doorTheta, 0.58, 3.78, 0.24, entranceBase + 2.68, entranceBase + 2.92, TRIM_WHITE);

  const stepCount = 8;
  const width = 42;
  const depth = 1.55;
  const topY = entryGrade + 0.08;
  const bottomY = entryGrade - 2.65;
  const startU = BOWL_U - RADIUS_U - 6.0;
  for (let i = 0; i < stepCount; i += 1) {
    const t = i / (stepCount - 1);
    const y = topY + (bottomY - topY) * t;
    // Terrain contact: each tread mass is extended down to just below the
    // lowest local terrain surface sampled across its footprint instead of
    // ending at a flat datum, so no step floats above the sloping grade.
    const stepU = startU - (i + 0.5) * depth;
    const halfWidth = (width + i * 0.5) / 2;
    let lowestTerrain = Infinity;
    for (const sampleV of [BOWL_V - halfWidth, BOWL_V, BOWL_V + halfWidth]) {
      for (const sampleU of [stepU - depth / 2, stepU + depth / 2]) {
        lowestTerrain = Math.min(lowestTerrain, localHeight(sampleU, sampleV));
      }
    }
    const stepBottom = Math.min(bottomY - 0.34, lowestTerrain - 0.35);
    pushPlanBox(solid, FRAME, stepU, BOWL_V, depth + 0.06, width + i * 0.5, stepBottom, y, STONE);
  }
  for (const side of [-1, 1]) {
    pushPlanBox(solid, FRAME, startU - 6.1, BOWL_V + side * (width / 2 + 1.0), 13.5, 1.0, bottomY - 0.4, topY + 0.55, CONCRETE);
    pushBeamBetween(
      solid,
      [startU - 0.4, topY + 0.88, BOWL_V + side * (width / 2 - 1.1)],
      [startU - 12.0, bottomY + 0.62, BOWL_V + side * (width / 2 + 0.4)],
      0.08,
      LAMP_DARK,
    );
  }

  return {
    curtainwall: {
      primaryMullions: lowerCurtainwall.primaryMullions + upperCurtainwall.primaryMullions,
      secondaryMullions: lowerCurtainwall.secondaryMullions + upperCurtainwall.secondaryMullions,
      tertiaryMullions: lowerCurtainwall.tertiaryMullions + upperCurtainwall.tertiaryMullions,
      transoms: lowerCurtainwall.transoms + upperCurtainwall.transoms,
      segments: 17 + 15,
    },
  };
}

function addNorthApronAndAuxiliaryEntry(solid: GeometrySink, glazing: GeometrySink, localHeight: LocalHeight): void {
  const heightAtPoint = (x: number, z: number) => Math.max(-2.1, Math.min(0.4, localHeight(x, z) + 0.08));
  pushEllipseBand(
    solid,
    FRAME,
    BOWL_U,
    BOWL_V,
    RADIUS_U + 1.2,
    RADIUS_V + 1.2,
    RADIUS_U + 8.8,
    RADIUS_V + 8.8,
    (215 * Math.PI) / 180,
    (325 * Math.PI) / 180,
    28,
    (theta) => {
      const p = ellipsePoint(FRAME, BOWL_U, BOWL_V, RADIUS_U + 1.2, RADIUS_V + 1.2, theta);
      return heightAtPoint(p[0], p[1]);
    },
    (theta) => {
      const p = ellipsePoint(FRAME, BOWL_U, BOWL_V, RADIUS_U + 8.8, RADIUS_V + 8.8, theta);
      return heightAtPoint(p[0], p[1]);
    },
    PLAZA,
  );
  pushEllipseBand(
    solid,
    FRAME,
    BOWL_U,
    BOWL_V,
    RADIUS_U + 8.8,
    RADIUS_V + 8.8,
    RADIUS_U + 11.4,
    RADIUS_V + 11.4,
    (235 * Math.PI) / 180,
    (360 * Math.PI) / 180,
    32,
    (theta) => {
      const p = ellipsePoint(FRAME, BOWL_U, BOWL_V, RADIUS_U + 8.8, RADIUS_V + 8.8, theta);
      return heightAtPoint(p[0], p[1]);
    },
    (theta) => {
      const p = ellipsePoint(FRAME, BOWL_U, BOWL_V, RADIUS_U + 11.4, RADIUS_V + 11.4, theta);
      return heightAtPoint(p[0], p[1]);
    },
    0x8f3f31,
  );

  for (const degree of [258, 270, 282]) {
    const theta = (degree * Math.PI) / 180;
    pushRadialBox(solid, FRAME, BOWL_U, BOWL_V, RADIUS_U, RADIUS_V, theta, 0.5, 6.7, 0.44, -0.15, 4.65, TRIM_WHITE);
    pushRadialBox(glazing, FRAME, BOWL_U, BOWL_V, RADIUS_U, RADIUS_V, theta, 0.76, 5.75, 0.24, 0.18, 4.25, 0x223546);
    pushRadialBox(solid, FRAME, BOWL_U, BOWL_V, RADIUS_U, RADIUS_V, theta, 1.05, 7.1, 0.7, 4.55, 5.0, COLUMN_WHITE);
  }
}

function addEastEndAndService(solid: GeometrySink, glazing: GeometrySink, skirtDepth: number): void {
  const endX = BOWL_U + 53.5;
  pushOrientedBox(solid, endX, BOWL_V, 0, 1, 72, 6.2, -Math.max(2.2, skirtDepth), WALL_TOP, DRUM_BRICK);
  pushOrientedBox(solid, endX + 3.2, BOWL_V, 0, 1, 42, 0.34, 2.2, 10.4, TRIM_WHITE);
  pushOrientedBox(glazing, endX + 3.42, BOWL_V, 0, 1, 39.5, 0.22, 2.65, 9.95, CLERESTORY_GLASS);
  for (const z of [BOWL_V - 28, BOWL_V + 28]) {
    pushOrientedBox(solid, endX + 3.4, z, 0, 1, 5.0, 1.0, -0.2, WALL_TOP, BRICK_DARK);
  }

  const wingX = BOWL_U + 78;
  pushOrientedBox(solid, wingX, BOWL_V - 1, 0, 1, 51, 38, -Math.max(2.2, skirtDepth), 11.2, BRICK);
  pushPolygonCap(solid, [
    [wingX - 19, BOWL_V - 26.5],
    [wingX + 19, BOWL_V - 26.5],
    [wingX + 19, BOWL_V + 24.5],
    [wingX - 19, BOWL_V + 24.5],
  ], undefined, 11.25, ROOF_BLACK);
  pushOrientedBox(solid, wingX + 19.2, BOWL_V - 1, 0, 1, 45, 0.5, 0.2, 10.4, CONCRETE);
  for (const z of [BOWL_V - 15, BOWL_V, BOWL_V + 15]) {
    pushOrientedBox(glazing, wingX + 19.55, z, 0, 1, 8.5, 0.22, 2.0, 7.8, CLERESTORY_GLASS);
  }

  for (let i = 0; i < 8; i += 1) {
    const z = BOWL_V - 24.5 + i * 7;
    pushTaperedColumn(solid, endX + 4.4, z, WALL_TOP, 5.2, 0.32, COLUMN_WHITE, 8);
    if (i > 0) pushBeamBetween(solid, [endX + 4.4, WALL_TOP + 5.2, z - 7], [endX + 4.4, WALL_TOP + 5.2, z], 0.28, COLUMN_WHITE);
    pushBeamBetween(solid, [endX + 1.2, WALL_TOP + 5.35, z], [endX + 8.0, WALL_TOP + 5.35, z], 0.2, COLUMN_WHITE);
  }

  for (const degree of [72, 90, 108]) {
    const theta = (degree * Math.PI) / 180;
    pushRadialBox(solid, FRAME, BOWL_U, BOWL_V, RADIUS_U, RADIUS_V, theta, 0.48, 8.4, 0.5, -0.3, 5.4, CONCRETE);
    pushRadialBox(glazing, FRAME, BOWL_U, BOWL_V, RADIUS_U, RADIUS_V, theta, 0.78, 6.8, 0.25, 0.15, 4.75, 0x1f2c35);
  }
  pushPlanBox(solid, FRAME, BOWL_U + 5, BOWL_V + RADIUS_V + 7.2, 28, 9.5, -0.45, 1.0, SERVICE_GRAY);
  for (const u of [BOWL_U - 5, BOWL_U + 13]) {
    pushPlanBox(solid, FRAME, u, BOWL_V + RADIUS_V + 8.4, 7.2, 0.45, 0.4, 4.5, LAMP_DARK);
    pushPlanBox(solid, FRAME, u, BOWL_V + RADIUS_V + 8.05, 7.8, 0.35, 4.5, 4.9, CONCRETE);
  }
}

export function buildJPJArenaLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const [cx, cz] = position;
  const sampler = terrain ?? createTerrainSampler(undefined);
  const pad = terrain && building ? measureTerrainPad(sampler, building.footprint) : { base: 0, min: 0, max: 0, skirtDepth: 2.4 };
  const centerTerrain = sampler.sampleHeight(cx, cz);
  const alignmentY = terrain && !building ? pad.base - centerTerrain : 0;
  const skirtDepth = Math.max(2.4, pad.skirtDepth);
  const localHeight: LocalHeight = (x, z) => (terrain ? sampler.sampleHeight(cx + x, cz + z) - pad.base : 0);

  const solid = createSink();
  const glazing = createSink();
  const drum = addDrum(solid, glazing, skirtDepth);
  addRoof(solid);
  const westEntrance = addWestPergola(solid, glazing, localHeight);
  addNorthApronAndAuxiliaryEntry(solid, glazing, localHeight);
  addEastEndAndService(solid, glazing, skirtDepth);

  const body = new THREE.Mesh(buildGeometry(solid), materials.solid);
  body.name = "landmark-john-paul-jones-arena-body";
  body.castShadow = true;
  body.receiveShadow = true;
  body.position.y = alignmentY;
  const glass = new THREE.Mesh(buildGeometry(glazing), materials.window);
  glass.name = "landmark-john-paul-jones-arena-glass";
  glass.castShadow = false;
  glass.receiveShadow = true;
  glass.position.y = alignmentY;

  const arena = new THREE.Group();
  arena.name = "landmark-john-paul-jones-arena";
  arena.userData.features = {
    brickDrum: true,
    shallowDarkRoof: true,
    paleRoofRim: true,
    continuousClerestory: true,
    drumPilasters: drum.pilasters,
    drumExpansionJoints: drum.expansionJoints,
    drumPanelToneVariation: true,
    drumBeltCourses: 1,
    projectingBrickPlinth: true,
    roofEdgeLayers: 3,
    deepRoofFascia: true,
    overhangingRoofEdge: true,
    westPergolaColumns: 16,
    westCurtainwallSegments: westEntrance.curtainwall.segments,
    westCurtainwallPrimaryMullions: westEntrance.curtainwall.primaryMullions,
    westCurtainwallSecondaryMullions: westEntrance.curtainwall.secondaryMullions,
    westCurtainwallTertiaryMullions: westEntrance.curtainwall.tertiaryMullions,
    westCurtainwallTransoms: westEntrance.curtainwall.transoms,
    westPortalDoorLeaves: 2,
    recessedWestCurtainwall: true,
    eastTerraceColumns: 8,
    flattenedEastEnd: true,
    practiceServiceWing: true,
    northAuxiliaryEntry: true,
    southServiceDock: true,
    genericCylinder: false,
    whiteDrum: false,
    terrainFollowingWestSteps: true,
    trimmedPergolaRafterTails: true,
  };
  arena.userData.frontageHints = ATHLETIC_FRONTAGE_HINTS["john-paul-jones-arena"];
  arena.userData.terrainFit = {
    padBase: pad.base,
    centerTerrain,
    alignmentY,
    skirtDepth,
    padRelief: pad.max - pad.min,
  };
  arena.userData.triangleBudget = {
    solid: solid.triangleCount,
    glazing: glazing.triangleCount,
    total: solid.triangleCount + glazing.triangleCount,
    maxTriangles: JPJ_ARENA_BUDGET.maxTriangles,
  };
  arena.add(body, glass);
  arena.position.set(cx, 0, cz);
  group.add(arena);
}
