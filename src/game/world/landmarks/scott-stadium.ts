import * as THREE from "three";
import {
  BRICK,
  BRICK_DARK,
  COLUMN_WHITE,
  CONCRETE,
  GLASS,
  GRASS,
  GRASS_DARK,
  LAMP_DARK,
  PLAZA,
  ROOF_DARK,
  STONE,
  TRIM_WHITE,
  UVA_ORANGE,
} from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { buildGeometry, colorRGB, createSink, pushQuad, type GeometrySink } from "../../render/merge";
import type { Vec2, WorldBuilding } from "@/types/world";
import { pointInPolygon, polygonCentroid } from "../geo";
import { createTerrainSampler, measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import {
  ATHLETIC_FRONTAGE_HINTS,
  SCOTT_STADIUM_FRAME,
  ellipsePoint,
  ellipseRingInWorld,
  planDirection,
  planPoint,
  pushBeam,
  pushEllipseBand,
  pushEllipseWall,
  pushPlanBox,
  pushRadialBox,
  pushSlopedQuad,
  type PlanFrame,
} from "./athletic";
import { pushBeamBetween, pushOrientedBox, pushOrientedVerticalPanel } from "./classical";

const FRAME = SCOTT_STADIUM_FRAME;
const CENTER_V = -8;
const INNER_U = 32;
const INNER_V = 72;
const OUTER_U = 84;
const OUTER_V = 114;
const ARC_START = (142 * Math.PI) / 180;
const ARC_END = ((360 + 38) * Math.PI) / 180;
const ARC_SEGMENTS = 44;
const SEAT_ROWS = 32;
// Scott Stadium's documented 1974 aluminum seating reads as cool horizontal
// metal rows when empty. Aisle/concrete movement joints are deliberately subtle:
// coloring whole ellipse sectors navy made them read as monumental black fins.
const SEAT_LIGHT = 0xb4bac0;
// Very close tonal alternate for fine row rhythm; near-valued so rows never
// read as stripes. Inferred low-poly simplification of weathered aluminum.
const SEAT_ROW_ALT = 0xacb2b9;
const SEAT_DARK = 0x757e87;
// Slightly lower-value weathered aluminum for narrow riser faces. The treads
// remain the dominant light horizontal surface; this tonal separation is an
// inferred low-poly shading cue rather than a different seat material.
const SEAT_RISER_LIGHT = 0xaeb5bb;
const SEAT_RISER_DARK = 0xa2aab1;
// Perimeter architecture is a backing wall outside the seating annulus. At
// the same radius it intersected and occluded the upper treads from the field,
// producing the reviewed monolithic dark-wall artifact.
const EXTERIOR_RADIUS_OFFSET = 2.65;
const EXTERIOR_U = OUTER_U + EXTERIOR_RADIUS_OFFSET;
const EXTERIOR_V = OUTER_V + EXTERIOR_RADIUS_OFFSET;
const STEEL = 0x646b73;
const SCREEN_BLACK = 0x070a0f;
const FIELD_GREEN = 0x4f873d;
const VOMITORY_DARK = 0x101720;
const ARCH_SHADOW = 0x17242e;
const EXTERIOR_BRICK = 0xa8523c;
const EXTERIOR_BRICK_DARK = 0x844134;
const EXTERIOR_CONCRETE = 0xcac5b8;
const EXTERIOR_UPPER_CONCRETE = 0xd4d0c4;
const VIDEOBOARD_BACK = ROOF_DARK;
const VIDEOBOARD_STEEL = 0x9eabb5;
const CONCRETE_PANEL_SHADOW = 0xbbb5a7;
const AISLE_CONCRETE = 0x929aa0;
const BRICKYARD_PAVER = 0x9e5941;
const VIDEOBOARD_WIDTH = 38.1;
const VIDEOBOARD_HEIGHT = 16.5;
const VIDEOBOARD_REAR_FRAME = {
  faceV: 104.42,
  braceV: 104.72,
  edgeU: 19.25,
  verticals: [-16, -8, 0, 8, 16],
  horizontals: [13.15, 17.85, 22.55],
  braceRows: [
    [10.2, 13.15],
    [13.15, 17.85],
    [17.85, 22.55],
  ],
  braceInnerU: 8,
  braceOuterU: 16,
} as const;
const VIDEOBOARD_REAR_CLADDING = {
  faceV: 104.18,
  ribV: 104.56,
  panelEdges: [-18.82, -14.1, -9.4, -4.7, 0, 4.7, 9.4, 14.1, 18.82],
  secondaryRibs: [-9.4, 0, 9.4],
  rows: [
    [10.08, 14.35],
    [14.52, 20.25],
    [20.42, 26.48],
  ],
  panel: 0xd0d6d9,
  panelAlternate: 0xc3cbd0,
} as const;
const VIDEOBOARD_UNDERCROFT_RAIL = {
  centerU: 10.7,
  width: 11.5,
  v: 105.52,
  baseY: 5.98,
  capY: 6.8,
  topY: 8.88,
  midY: 7.72,
  postOffsets: [-5.5, -2.75, 0, 2.75, 5.5],
} as const;
const HILL_ACCESS = {
  railV: 96.85,
  startU: -40,
  endU: 40,
  gateWidth: 3.3,
  gateCenters: [-28, -14, 0, 14, 28],
  baseY: 6.18,
  railMidY: 6.73,
  railTopY: 7.22,
} as const;
const VOMITORY_DEGREES = [180, 208, 236, 264, 276, 304, 332, 360] as const;
const GATE_DEGREES = [150, 178, 206, 234, 270, 306, 334, 362, 390] as const;
// Exterior construction is planned as walking-scale structural bays rather
// than one continuous curved extrusion. Ten-degree bay centers produce
// roughly 13-18 m planed segments on the measured ellipse; bay spacing and
// exact opening widths are inferred low-poly simplifications, while the
// brick/concrete material hierarchy follows the documented expansion and the
// exposed concrete-frame/brick-pier construction visible in aerial reference.
const EXTERIOR_BAY_CENTERS = Array.from({ length: 27 }, (_, index) => 150 + index * 10);
const EXTERIOR_SERVICE_BAY_CENTERS = [160, 200, 250, 300, 350] as const;
const UPPER_BOWL_RAKER_DEGREES = [150, 170, 190, 210, 230, 250, 270, 290, 310, 330, 350, 370, 390] as const;

/**
 * Scott Stadium is an open terraced bowl around a void, not a roofed building.
 * Normal roof-form LiDAR building extraction is invalid here: its enclosing-footprint
 * horizontal-roof and ground-annulus assumptions conflate seating treads, Bryant Hall,
 * press boxes, light towers, the Hill, and the 2024 video-board support structure while
 * missing any continuous roof plane. The renderer therefore uses documented dimensions
 * and public architectural references for the board/pergola/gates rather than pretending
 * the stadium has one measured building height.
 */
export const SCOTT_STADIUM_HEIGHT_EVIDENCE_NOTE =
  "Open-bowl stadium: roof-form LiDAR extraction is invalid because seating, the Hill, Bryant Hall, press structures, light towers, and the video-board frame occupy one open footprint without a continuous roof plane; documented architectural references are used instead of a single measured building height.";

export const SCOTT_STADIUM_MATERIAL_EVIDENCE_NOTE =
  "Virginia Athletics Scott Stadium timeline (https://virginiasports.com/scott-stadium) and Wikipedia Scott Stadium expansion history: 1974 new aluminum seating and restored brickwork; 1980 upper decks; 1998 north-end video board with hillside seating moved 30 feet closer; 2000 Carl Smith Center expansion filled in the upper deck and south end and installed the pergola plus lighting towers documented as having V's built in. The press/upper massing is brick-dominant with punched window bays following that documented brick expansion language rather than continuous glass ribbons; exact bay spacing, row count, concourse width/elevation, static empty-seat tones, upper-bowl raker spacing/depth, exterior punched-press bay rhythm, south portal spacing, retaining pier/band spacing, entrance tread count, and rear cladding tones are inferred low-poly simplifications rather than surveyed dimensions. The two south-arrival retaining centerlines and elongated service-crescent footprint are measured source geometry; their concrete-frame/brick-infill articulation is inferred from aerially visible stadium construction.";

export const SCOTT_STADIUM_BUDGET = {
  maxTriangles: 22_000,
  maxMeshes: 3,
};

/**
 * Two-way geometric contract for consuming an ordinary OSM building footprint
 * when the detailed Scott landmark is the authoritative representation of the
 * same measured feature. The thresholds intentionally do not inspect building
 * kind, name, or source id: a large non-athletic duplicate of the stadium is
 * consumed by strict two-way overlap, while compact measured footprints in the
 * bowl annulus are consumed because the authored horseshoe is the authoritative
 * representation of those fragmented grandstand/bleacher source polygons.
 */
export const SCOTT_STADIUM_FOOTPRINT_CONSUMPTION = {
  sampleStepMeters: 4,
  minimumPlanWidthMeters: 150,
  minimumPlanDepthMeters: 190,
  minimumCandidateCoverage: 0.7,
  minimumEnvelopeCoverage: 0.42,
  minimumOverlapCoefficient: 0.38,
} as const;

export interface ScottStadiumFootprintConsumption {
  consume: boolean;
  planWidthMeters: number;
  planDepthMeters: number;
  centroidPlanU: number;
  centroidPlanV: number;
  candidateAreaSquareMeters: number;
  envelopeAreaSquareMeters: number;
  intersectionAreaSquareMeters: number;
  candidateCoverage: number;
  envelopeCoverage: number;
  overlapCoefficient: number;
}

/** Operational two-dimensional envelope of the authored stadium bowl/concourse mass. */
export function scottStadiumConsumptionEnvelope(position: readonly [number, number]): Vec2[] {
  return ellipseRingInWorld(position[0], position[1], FRAME, 0, CENTER_V, OUTER_U + 5, OUTER_V + 5, 64);
}

function scottPlanCoordinates(position: readonly [number, number], x: number, z: number): { u: number; v: number } {
  const dx = x - position[0];
  const dz = z - position[1];
  return {
    u: dx * FRAME.ux + dz * FRAME.uz,
    v: dx * FRAME.vx + dz * FRAME.vz,
  };
}

function ringWithHolesContains(ring: readonly Vec2[], holes: readonly Vec2[][] | undefined, x: number, z: number): boolean {
  if (!pointInPolygon(x, z, ring)) return false;
  return !(holes ?? []).some((hole) => pointInPolygon(x, z, hole));
}

function ringBounds(ring: readonly Vec2[]): { minX: number; maxX: number; minZ: number; maxZ: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const point of ring) {
    minX = Math.min(minX, point[0]);
    maxX = Math.max(maxX, point[0]);
    minZ = Math.min(minZ, point[1]);
    maxZ = Math.max(maxZ, point[1]);
  }
  return { minX, maxX, minZ, maxZ };
}

function sampledRingOverlap(
  candidate: readonly Vec2[],
  candidateHoles: readonly Vec2[][] | undefined,
  envelope: readonly Vec2[],
): { candidateArea: number; envelopeArea: number; intersectionArea: number } {
  const step = SCOTT_STADIUM_FOOTPRINT_CONSUMPTION.sampleStepMeters;
  const half = step / 2;
  const a = ringBounds(candidate);
  const b = ringBounds(envelope);
  const minX = Math.min(a.minX, b.minX);
  const maxX = Math.max(a.maxX, b.maxX);
  const minZ = Math.min(a.minZ, b.minZ);
  const maxZ = Math.max(a.maxZ, b.maxZ);
  let candidateSamples = 0;
  let envelopeSamples = 0;
  let intersectionSamples = 0;
  for (let z = minZ + half; z < maxZ; z += step) {
    for (let x = minX + half; x < maxX; x += step) {
      const inCandidate = ringWithHolesContains(candidate, candidateHoles, x, z);
      const inEnvelope = pointInPolygon(x, z, envelope);
      if (inCandidate) candidateSamples += 1;
      if (inEnvelope) envelopeSamples += 1;
      if (inCandidate && inEnvelope) intersectionSamples += 1;
    }
  }
  const sampleArea = step * step;
  return {
    candidateArea: candidateSamples * sampleArea,
    envelopeArea: envelopeSamples * sampleArea,
    intersectionArea: intersectionSamples * sampleArea,
  };
}

/**
 * Measures whether an untagged ordinary footprint is the same stadium-scale
 * object as the authored Scott landmark. The test is deliberately two-way:
 * containment alone would consume small ancillary buildings merely because
 * they stand inside the stadium precinct, while coverage alone would consume a
 * much larger surrounding athletic-campus polygon. Requiring both, plus a
 * stadium-scale plan size, makes the detailed landmark the single renderer of
 * the overlapping measured footprint without suppressing a class of buildings.
 */
export function measureScottStadiumFootprintConsumption(
  building: Pick<WorldBuilding, "footprint" | "holes">,
  landmarkPosition: readonly [number, number],
): ScottStadiumFootprintConsumption {
  const footprint = building.footprint;
  const empty = {
    consume: false,
    planWidthMeters: 0,
    planDepthMeters: 0,
    centroidPlanU: 0,
    centroidPlanV: 0,
    candidateAreaSquareMeters: 0,
    envelopeAreaSquareMeters: 0,
    intersectionAreaSquareMeters: 0,
    candidateCoverage: 0,
    envelopeCoverage: 0,
    overlapCoefficient: 0,
  };
  if (footprint.length < 3) return empty;

  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [x, z] of footprint) {
    const { u, v } = scottPlanCoordinates(landmarkPosition, x, z);
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  const [centroidX, centroidZ] = polygonCentroid(footprint);
  const centroid = scottPlanCoordinates(landmarkPosition, centroidX, centroidZ);
  const planWidthMeters = maxU - minU;
  const planDepthMeters = maxV - minV;
  const envelopeRadiusU = OUTER_U + 5;
  const envelopeMinV = CENTER_V - (OUTER_V + 5);
  const envelopeMaxV = CENTER_V + (OUTER_V + 5);
  const planOverlapU = Math.min(maxU, envelopeRadiusU) - Math.max(minU, -envelopeRadiusU);
  const planOverlapV = Math.min(maxV, envelopeMaxV) - Math.max(minV, envelopeMinV);
  if (planOverlapU <= 0 || planOverlapV <= 0) {
    return {
      ...empty,
      planWidthMeters,
      planDepthMeters,
      centroidPlanU: centroid.u,
      centroidPlanV: centroid.v,
    };
  }

  const envelope = scottStadiumConsumptionEnvelope(landmarkPosition);
  const overlap = sampledRingOverlap(footprint, building.holes, envelope);
  const candidateCoverage = overlap.candidateArea > 0 ? overlap.intersectionArea / overlap.candidateArea : 0;
  const envelopeCoverage = overlap.envelopeArea > 0 ? overlap.intersectionArea / overlap.envelopeArea : 0;
  const unionArea = overlap.candidateArea + overlap.envelopeArea - overlap.intersectionArea;
  const overlapCoefficient = unionArea > 0 ? overlap.intersectionArea / unionArea : 0;
  const consumeLargeMeasuredStadiumFootprint =
    planWidthMeters >= SCOTT_STADIUM_FOOTPRINT_CONSUMPTION.minimumPlanWidthMeters &&
    planDepthMeters >= SCOTT_STADIUM_FOOTPRINT_CONSUMPTION.minimumPlanDepthMeters &&
    candidateCoverage >= SCOTT_STADIUM_FOOTPRINT_CONSUMPTION.minimumCandidateCoverage &&
    envelopeCoverage >= SCOTT_STADIUM_FOOTPRINT_CONSUMPTION.minimumEnvelopeCoverage &&
    overlapCoefficient >= SCOTT_STADIUM_FOOTPRINT_CONSUMPTION.minimumOverlapCoefficient;
  // OSM often stores individual horseshoe grandstand/bleacher runs as many
  // compact footprints inside the stadium envelope. Those measured fragments
  // are the same architectural feature explicitly rebuilt here, so suppress
  // only compact footprints whose centroid lies in the bowl annulus; larger
  // non-stadium polygons and open-field/hill objects still follow the strict
  // area-overlap contract above. This is geometric evidence only: no building
  // kind, name, or source tag is inspected.
  const centroidBowlRadius = Math.hypot(
    centroid.u / (OUTER_U + 2),
    (centroid.v - CENTER_V) / (OUTER_V + 2),
  );
  const consumeContainedBowlFragment =
    candidateCoverage >= 0.45 &&
    planWidthMeters < 52 &&
    planDepthMeters < 52 &&
    centroidBowlRadius >= 0.38 &&
    centroidBowlRadius <= 1.14;
  // The measured south/east arrival service mass is a long curved parking/
  // concourse strip wrapped around the outside of the stadium rather than a
  // compact object contained in the bowl. Strict two-way whole-area overlap
  // cannot represent that mechanism because much of the strip necessarily
  // falls outside the seating envelope. Consume only elongated south-crescent
  // footprints with substantial direct envelope contact; the authored
  // concrete-frame/brick-pier service and concourse geometry in this landmark
  // replaces them explicitly. The centroid/plan bounds are measured geometry,
  // while the exact replacement bay rhythm remains inferred.
  const consumeSouthernServiceCrescent =
    overlap.intersectionArea >= 550 &&
    candidateCoverage >= 0.1 &&
    candidateCoverage < 0.45 &&
    planWidthMeters >= 80 &&
    planDepthMeters >= 45 &&
    centroid.u >= 15 &&
    centroid.u <= 85 &&
    centroid.v <= -75 &&
    centroid.v >= -135;
  const consume = consumeLargeMeasuredStadiumFootprint || consumeContainedBowlFragment || consumeSouthernServiceCrescent;

  return {
    consume,
    planWidthMeters,
    planDepthMeters,
    centroidPlanU: centroid.u,
    centroidPlanV: centroid.v,
    candidateAreaSquareMeters: overlap.candidateArea,
    envelopeAreaSquareMeters: overlap.envelopeArea,
    intersectionAreaSquareMeters: overlap.intersectionArea,
    candidateCoverage,
    envelopeCoverage,
    overlapCoefficient,
  };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

// Aerial/ground photo evidence: the horseshoe seating tiers step down toward
// the open north end rather than ending at full height, so the rim height
// tapers near the two arc ends. The taper width/end height are inferred from
// photo massing, not a surveyed section.
const RIM_TAPER_RADIANS = (34 * Math.PI) / 180;
const RIM_END_HEIGHT = 7.4;

function rimHeight(theta: number): number {
  const southLift = Math.max(0, -Math.sin(theta));
  const full = 16.7 + southLift * 5.4;
  const endDistance = Math.min(angularDistance(theta, ARC_START), angularDistance(theta, ARC_END));
  const taper = Math.min(1, endDistance / RIM_TAPER_RADIANS);
  return lerp(RIM_END_HEIGHT, full, taper * taper * (3 - 2 * taper));
}

function seatY(theta: number, t: number): number {
  return 1.15 + (rimHeight(theta) - 1.15) * Math.pow(t, 1.12);
}

function normalizedTheta(theta: number): number {
  let value = theta % (Math.PI * 2);
  if (value < 0) value += Math.PI * 2;
  return value;
}

function angularDistance(a: number, b: number): number {
  const difference = Math.abs(normalizedTheta(a) - normalizedTheta(b));
  return Math.min(difference, Math.PI * 2 - difference);
}

function isVomitoryTheta(theta: number): boolean {
  const tolerance = (2.1 * Math.PI) / 180;
  return VOMITORY_DEGREES.some((degrees) => angularDistance(theta, (degrees * Math.PI) / 180) < tolerance);
}

function radialGroundY(
  localHeightAt: (x: number, z: number) => number,
  theta: number,
  radialOffset: number,
  radiusU = OUTER_U,
  radiusV = OUTER_V,
): number {
  const base = ellipsePoint(FRAME, 0, CENTER_V, radiusU, radiusV, theta);
  const [radialX, radialZ] = planDirection(FRAME, Math.cos(theta), Math.sin(theta));
  return localHeightAt(base[0] + radialX * radialOffset, base[1] + radialZ * radialOffset);
}

function planVec3(frame: PlanFrame, u: number, v: number, y: number): [number, number, number] {
  const [x, z] = planPoint(frame, u, v);
  return [x, y, z];
}

function pushPlanVerticalPanel(
  sink: GeometrySink,
  u: number,
  v: number,
  width: number,
  y0: number,
  y1: number,
  hex: number,
): void {
  const [x, z] = planPoint(FRAME, u, v);
  pushOrientedVerticalPanel(sink, x, z, FRAME.ux, FRAME.uz, width, y0, y1, hex);
}

function pushSeatingRiserBand(
  sink: GeometrySink,
  innerU: number,
  innerV: number,
  outerU: number,
  outerV: number,
  yInner: (theta: number) => number,
  yOuter: (theta: number) => number,
  hex: number,
  colorForTheta?: (theta: number) => number,
): void {
  // Field-facing riser surface with a geometrically plausible inward/upward
  // normal. The shared ellipse-band helper is intentionally horizontal-surface
  // oriented; using it for risers made every riser sky-lit and visually merged
  // the separate aluminum rows into one pale wall.
  for (let i = 0; i < ARC_SEGMENTS; i += 1) {
    const t0 = ARC_START + ((ARC_END - ARC_START) * i) / ARC_SEGMENTS;
    const t1 = ARC_START + ((ARC_END - ARC_START) * (i + 1)) / ARC_SEGMENTS;
    const tm = (t0 + t1) / 2;
    const p00 = ellipsePoint(FRAME, 0, CENTER_V, innerU, innerV, t0);
    const p01 = ellipsePoint(FRAME, 0, CENTER_V, innerU, innerV, t1);
    const p11 = ellipsePoint(FRAME, 0, CENTER_V, outerU, outerV, t1);
    const p10 = ellipsePoint(FRAME, 0, CENTER_V, outerU, outerV, t0);
    const [outX, outZ] = planDirection(FRAME, Math.cos(tm), Math.sin(tm));
    const [r, g, b] = colorRGB(colorForTheta?.(tm) ?? hex);
    pushQuad(
      sink,
      p00[0], yInner(t0), p00[1],
      p01[0], yInner(t1), p01[1],
      p11[0], yOuter(t1), p11[1],
      p10[0], yOuter(t0), p10[1],
      -outX * 0.32, 0.92, -outZ * 0.32,
      r, g, b,
    );
  }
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
  const base = ellipsePoint(FRAME, 0, CENTER_V, EXTERIOR_U, EXTERIOR_V, theta);
  const [radialX, radialZ] = planDirection(FRAME, Math.cos(theta), Math.sin(theta));
  const [tangentX, tangentZ] = planDirection(FRAME, -Math.sin(theta), Math.cos(theta));
  pushOrientedVerticalPanel(
    sink,
    base[0] + radialX * radialOffset,
    base[1] + radialZ * radialOffset,
    tangentX,
    tangentZ,
    width,
    y0,
    y1,
    hex,
  );
}

function addField(solid: GeometrySink): void {
  pushPlanBox(solid, FRAME, 0, CENTER_V, 51.5, 114, 0.02, 0.24, FIELD_GREEN);
  pushPlanBox(solid, FRAME, 0, CENTER_V - 52.2, 51.5, 9.8, 0.245, 0.28, GRASS_DARK);
  pushPlanBox(solid, FRAME, 0, CENTER_V + 52.2, 51.5, 9.8, 0.245, 0.28, GRASS_DARK);

  for (let i = 0; i <= 20; i += 1) {
    const v = CENTER_V - 45.7 + i * 4.57;
    pushPlanBox(solid, FRAME, 0, v, 50.4, 0.18, 0.285, 0.32, COLUMN_WHITE);
    if (i % 2 === 0 && i > 0 && i < 20) {
      for (const side of [-1, 1]) {
        pushPlanBox(solid, FRAME, side * 8.6, v + 1.2, 0.32, 1.7, 0.285, 0.32, COLUMN_WHITE);
        pushPlanBox(solid, FRAME, side * 20.8, v + 1.2, 0.32, 1.7, 0.285, 0.32, COLUMN_WHITE);
      }
    }
  }
  pushPlanBox(solid, FRAME, 0, CENTER_V - 47.5, 51.2, 0.34, 0.29, 0.34, COLUMN_WHITE);
  pushPlanBox(solid, FRAME, 0, CENTER_V + 47.5, 51.2, 0.34, 0.29, 0.34, COLUMN_WHITE);

  for (const end of [-1, 1]) {
    const v = CENTER_V + end * 52.4;
    pushBeam(FRAME, solid, -4.7, v, 3.25, 4.7, v, 3.25, 0.2, 0xf0d35f);
    pushBeam(FRAME, solid, 0, v, 0.25, 0, v, 3.3, 0.22, 0xf0d35f);
    pushBeam(FRAME, solid, -4.7, v, 3.25, -4.7, v, 11.2, 0.18, 0xf0d35f);
    pushBeam(FRAME, solid, 4.7, v, 3.25, 4.7, v, 11.2, 0.18, 0xf0d35f);
  }
}

function addHillAndBrickyard(solid: GeometrySink): void {
  const strips = 8;
  for (let i = 0; i < strips; i += 1) {
    const t0 = i / strips;
    const t1 = (i + 1) / strips;
    const v0 = lerp(49, 96, t0);
    const v1 = lerp(49, 96, t1);
    const w0 = lerp(46, 72, t0);
    const w1 = lerp(46, 72, t1);
    const y0 = lerp(0.28, 6.0, Math.pow(t0, 1.12));
    const y1 = lerp(0.28, 6.0, Math.pow(t1, 1.12));
    pushSlopedQuad(
      solid,
      planVec3(FRAME, -w0 / 2, v0, y0),
      planVec3(FRAME, w0 / 2, v0, y0),
      planVec3(FRAME, w1 / 2, v1, y1),
      planVec3(FRAME, -w1 / 2, v1, y1),
      i % 2 === 0 ? GRASS : GRASS_DARK,
    );
  }

  // The former sloped stone flank strips beside the hill projected past the
  // hill edges and floated in open air, reading as disconnected triangular
  // debris shards in the arrival view; they are removed rather than retrimmed.

  pushPlanBox(solid, FRAME, 0, 105, 82, 18, 5.92, 6.18, BRICKYARD_PAVER);
  pushPlanBox(solid, FRAME, 0, 105, 84, 19, 5.82, 5.94, PLAZA);
  for (const u of [-37.5, -30, -22.5, -15, -7.5, 0, 7.5, 15, 22.5, 30, 37.5]) {
    pushPlanBox(solid, FRAME, u, 105, 0.22, 17.4, 6.19, 6.24, BRICK_DARK);
  }
  for (const v of [99, 102, 105, 108, 111]) {
    pushPlanBox(solid, FRAME, 0, v, 81.5, 0.22, 6.19, 6.24, BRICK_DARK);
  }
}

function hillRailSpans(): Array<readonly [number, number]> {
  const spans: Array<readonly [number, number]> = [];
  let cursor = HILL_ACCESS.startU;
  for (const center of HILL_ACCESS.gateCenters) {
    const openStart = center - HILL_ACCESS.gateWidth / 2;
    if (openStart > cursor + 0.4) spans.push([cursor, openStart]);
    cursor = center + HILL_ACCESS.gateWidth / 2;
  }
  if (HILL_ACCESS.endU > cursor + 0.4) spans.push([cursor, HILL_ACCESS.endU]);
  return spans;
}

function addHillAccessRails(solid: GeometrySink): void {
  // Cost-by-redesign: continuous low brick wall segments with pale caps
  // between the gate openings replace scattered thin rail posts/beams, which
  // read as disconnected debris at walking scale. The wall/cap language keeps
  // the documented five north access openings with far fewer pieces.
  for (const [u0, u1] of hillRailSpans()) {
    const centerU = (u0 + u1) / 2;
    const length = u1 - u0;
    pushPlanBox(solid, FRAME, centerU, HILL_ACCESS.railV, length, 0.5, HILL_ACCESS.baseY, 6.92, BRICK);
    pushPlanBox(solid, FRAME, centerU, HILL_ACCESS.railV, length + 0.08, 0.62, 6.92, HILL_ACCESS.railTopY, TRIM_WHITE);
  }

  const pierUs = [
    HILL_ACCESS.startU,
    ...HILL_ACCESS.gateCenters.flatMap((center) => [
      center - HILL_ACCESS.gateWidth / 2,
      center + HILL_ACCESS.gateWidth / 2,
    ]),
    HILL_ACCESS.endU,
  ];
  for (const u of pierUs) {
    pushPlanBox(solid, FRAME, u, HILL_ACCESS.railV, 0.62, 0.62, 5.98, HILL_ACCESS.railTopY, BRICK);
    pushPlanBox(solid, FRAME, u, HILL_ACCESS.railV, 0.76, 0.76, HILL_ACCESS.railTopY, 7.43, TRIM_WHITE);
  }
}

// The bowl is built as a true stair-step terrace: every row is a horizontal
// aluminum tread plus a short vertical riser facing the field. This is the
// mechanism that makes real stadium seating read as horizontal row rhythm at
// walking scale; the previous continuous sloped strips compressed into
// monolithic striped walls from the field. Exact tread depth/riser height are
// inferred from the measured bowl envelope, not a surveyed section.
const CONCOURSE_ROW = 13;

function addSeatingBowl(solid: GeometrySink): void {
  for (let row = 0; row < SEAT_ROWS; row += 1) {
    const t0 = row / SEAT_ROWS;
    const t1 = (row + 1) / SEAT_ROWS;
    const innerU = lerp(INNER_U, OUTER_U, t0);
    const innerV = lerp(INNER_V, OUTER_V, t0);
    const outerU = lerp(INNER_U, OUTER_U, t1);
    const outerV = lerp(INNER_V, OUTER_V, t1);
    const isConcourse = row === CONCOURSE_ROW;
    // Subtle alternating row tones preserve fine horizontal rhythm while each
    // row reads as one continuous metal surface; the geometric step edges
    // carry most of the row articulation.
    const rowHex = row % 2 === 0 ? SEAT_LIGHT : SEAT_ROW_ALT;
    const treadHex = isConcourse ? CONCRETE : rowHex;
    const riserHex = isConcourse ? TRIM_WHITE : row % 2 === 0 ? SEAT_RISER_LIGHT : SEAT_RISER_DARK;
    const inLowerBowl = row / SEAT_ROWS < 0.375;
    const aisleColor = (hex: number) => (theta: number) =>
      inLowerBowl && isVomitoryTheta(theta) ? AISLE_CONCRETE : hex;

    // Horizontal tread at the row's walking height, spanning the row depth.
    pushEllipseBand(
      solid,
      FRAME,
      0,
      CENTER_V,
      innerU,
      innerV,
      outerU,
      outerV,
      ARC_START,
      ARC_END,
      ARC_SEGMENTS,
      (theta) => seatY(theta, t0),
      (theta) => seatY(theta, t0),
      treadHex,
      aisleColor(treadHex),
    );
    // Steep lean-back riser at the back of the tread rising to the next row,
    // built as a thin band so it is lit as a sky-facing metal surface. This
    // is the aluminum-bleacher mechanism: the 1974 documented seating is
    // contoured metal plank rows whose visible faces catch sky light, so the
    // bowl reads as continuous silver rows rather than alternating dark
    // vertical riser stripes. The concourse-row riser grows into the
    // documented 1980 upper-deck fascia wall.
    const riserLift = isConcourse ? 1.05 : 0;
    pushSeatingRiserBand(
      solid,
      outerU - 0.34,
      outerV - 0.34,
      outerU,
      outerV,
      (theta) => seatY(theta, t0),
      (theta) => seatY(theta, t1) + riserLift,
      riserHex,
      aisleColor(riserHex),
    );
  }

  // Sideline wall at the front of the first row.
  pushEllipseWall(
    solid,
    FRAME,
    0,
    CENTER_V,
    INNER_U,
    INNER_V,
    ARC_START,
    ARC_END,
    ARC_SEGMENTS,
    () => 0.24,
    (theta) => seatY(theta, 0) + 0.04,
    SEAT_DARK,
    false,
  );

  // Flat circulation ring behind the top row.
  pushEllipseBand(
    solid,
    FRAME,
    0,
    CENTER_V,
    OUTER_U - 1.2,
    OUTER_V - 1.2,
    OUTER_U + 0.4,
    OUTER_V + 0.4,
    ARC_START,
    ARC_END,
    ARC_SEGMENTS,
    (theta) => rimHeight(theta) + 0.02,
    (theta) => rimHeight(theta) + 0.02,
    CONCRETE,
  );
}

function nearestExteriorBayCenter(degrees: number): number {
  let nearest = EXTERIOR_BAY_CENTERS[0]!;
  let nearestDistance = Infinity;
  for (const center of EXTERIOR_BAY_CENTERS) {
    const distance = Math.abs(center - degrees);
    if (distance < nearestDistance) {
      nearest = center;
      nearestDistance = distance;
    }
  }
  return nearest;
}

/** One deliberately planed exterior wall chord, with independent endpoint heights. */
function pushPlanedExteriorWall(
  sink: GeometrySink,
  theta0: number,
  theta1: number,
  radialOffset: number,
  bottom0: number,
  bottom1: number,
  top0: number,
  top1: number,
  hex: number,
): void {
  if (Math.max(top0, top1) <= Math.min(bottom0, bottom1) + 0.05) return;
  const radiusU = EXTERIOR_U + radialOffset;
  const radiusV = EXTERIOR_V + radialOffset;
  const p0 = ellipsePoint(FRAME, 0, CENTER_V, radiusU, radiusV, theta0);
  const p1 = ellipsePoint(FRAME, 0, CENTER_V, radiusU, radiusV, theta1);
  const mid = (theta0 + theta1) / 2;
  const [nx, nz] = planDirection(FRAME, Math.cos(mid), Math.sin(mid));
  const [r, g, b] = colorRGB(hex);
  pushQuad(
    sink,
    p0[0], bottom0, p0[1],
    p0[0], top0, p0[1],
    p1[0], top1, p1[1],
    p1[0], bottom1, p1[1],
    nx, 0, nz,
    r, g, b,
  );
}

function openingHalfAngle(widthMeters: number): number {
  // Average elliptic radius approximation. Exact opening widths are inferred;
  // the small angular error does not alter the measured bowl envelope.
  return widthMeters / ((EXTERIOR_U + EXTERIOR_V) * 0.5) / 2;
}

function pushWallWithRectangularOpening(
  sink: GeometrySink,
  theta0: number,
  theta1: number,
  openingTheta: number,
  openingWidth: number,
  radialOffset: number,
  y0: number,
  y1: number,
  openingY0: number,
  openingY1: number,
  hex: number,
): void {
  const half = openingHalfAngle(openingWidth);
  const left = Math.max(theta0, openingTheta - half);
  const right = Math.min(theta1, openingTheta + half);
  if (left <= theta0 + 0.002 || right >= theta1 - 0.002 || openingY1 <= y0 + 0.05 || openingY0 >= y1 - 0.05) {
    pushPlanedExteriorWall(sink, theta0, theta1, radialOffset, y0, y0, y1, y1, hex);
    return;
  }
  const clippedBottom = Math.max(y0, openingY0);
  const clippedTop = Math.min(y1, openingY1);
  if (left > theta0 + 0.002) pushPlanedExteriorWall(sink, theta0, left, radialOffset, y0, y0, y1, y1, hex);
  if (right < theta1 - 0.002) pushPlanedExteriorWall(sink, right, theta1, radialOffset, y0, y0, y1, y1, hex);
  if (clippedBottom > y0 + 0.05) pushPlanedExteriorWall(sink, left, right, radialOffset, y0, y0, clippedBottom, clippedBottom, hex);
  if (clippedTop < y1 - 0.05) pushPlanedExteriorWall(sink, left, right, radialOffset, clippedTop, clippedTop, y1, y1, hex);
}

function addEntranceSteps(
  solid: GeometrySink,
  theta: number,
  groundY: number,
  localHeightAt: (x: number, z: number) => number,
  width: number,
): void {
  // Inferred walking-scale threshold construction: shallow terraced treads
  // mediate the sloping exterior grade without editing the circulation or
  // terrain systems. They deliberately project only a few meters beyond the
  // recessed portal so they read as stadium threshold steps, not plaza slop.
  for (let step = 0; step < 2; step += 1) {
    const radialOffset = 0.88 + step * 0.78;
    const outsideGround = radialGroundY(localHeightAt, theta, radialOffset + 0.36, EXTERIOR_U, EXTERIOR_V);
    const treadTop = Math.max(groundY + 0.18 - step * 0.11, outsideGround + 0.07);
    pushRadialBox(
      solid,
      FRAME,
      0,
      CENTER_V,
      EXTERIOR_U,
      EXTERIOR_V,
      theta,
      radialOffset,
      width + 0.9,
      0.72,
      treadTop - 0.18,
      treadTop,
      step === 1 ? CONCRETE_PANEL_SHADOW : EXTERIOR_CONCRETE,
    );
  }
}

function addPortalConstruction(
  solid: GeometrySink,
  theta: number,
  baseY: number,
  portalTop: number,
  groundY: number,
  localHeightAt: (x: number, z: number) => number,
): void {
  const width = 5.8;
  const halfDegrees = (openingHalfAngle(width) * 180) / Math.PI;
  const centerDegrees = (theta * 180) / Math.PI;
  // A true shadowed recess set back behind the brick face. The wall panels
  // around it are omitted by pushWallWithRectangularOpening; this dark panel
  // is the inside end of the passage rather than a glass applique.
  pushRadialVerticalPanel(solid, theta, -0.72, width - 0.55, baseY + 0.08, portalTop, VOMITORY_DARK);
  for (const side of [-1, 1]) {
    const jambTheta = ((centerDegrees + side * halfDegrees) * Math.PI) / 180;
    pushRadialBox(solid, FRAME, 0, CENTER_V, EXTERIOR_U, EXTERIOR_V, jambTheta, 0.34, 0.62, 0.5, baseY - 0.1, portalTop + 0.32, TRIM_WHITE);
  }
  pushRadialBox(solid, FRAME, 0, CENTER_V, EXTERIOR_U, EXTERIOR_V, theta, 0.2, width + 0.95, 0.72, portalTop, portalTop + 0.48, TRIM_WHITE);
  addEntranceSteps(solid, theta, groundY, localHeightAt, width);
}

function exteriorFacadeTop(theta: number): number {
  return Math.min(9.2, rimHeight(theta) - 0.4);
}

function addSegmentedExteriorFacade(
  solid: GeometrySink,
  localHeightAt: (x: number, z: number) => number,
): { portalBays: number; vomitoryRecesses: number } {
  const portalCenterSet = new Set(GATE_DEGREES.map((degrees) => nearestExteriorBayCenter(degrees)));
  const vomitoryCenterSet = new Set(
    VOMITORY_DEGREES
      .map((degrees) => nearestExteriorBayCenter(degrees))
      .filter((degrees) => !portalCenterSet.has(degrees)),
  );
  const halfBay = (5 * Math.PI) / 180;

  for (const [index, centerDegrees] of EXTERIOR_BAY_CENTERS.entries()) {
    const theta = (centerDegrees * Math.PI) / 180;
    const theta0 = theta - halfBay;
    const theta1 = theta + halfBay;
    const groundY = radialGroundY(localHeightAt, theta, 0.72, EXTERIOR_U, EXTERIOR_V);
    const baseY = groundY + 0.18;
    const facadeTop = exteriorFacadeTop(theta);
    const wallPlane = index % 3 === 1 ? 0.18 : -0.1;
    const lowerBrick = index % 4 === 2 ? EXTERIOR_BRICK_DARK : EXTERIOR_BRICK;
    const upperBrick = index % 4 === 1 ? EXTERIOR_BRICK_DARK : EXTERIOR_BRICK;
    const isPortal = portalCenterSet.has(centerDegrees);
    const isService = (EXTERIOR_SERVICE_BAY_CENTERS as readonly number[]).includes(centerDegrees);
    const isVomitory = vomitoryCenterSet.has(centerDegrees);

    // Stepped retaining plinths follow the sampled grade bay-by-bay instead
    // of the former constant-height curtain dropping through the slope.
    pushPlanedExteriorWall(
      solid,
      theta0,
      theta1,
      0.11,
      groundY - 0.72,
      groundY - 0.72,
      baseY + 0.08,
      baseY + 0.08,
      index % 2 === 0 ? CONCRETE_PANEL_SHADOW : EXTERIOR_CONCRETE,
    );

    const lowerTop = Math.min(4.3, facadeTop - 0.3);
    const portalTop = Math.min(facadeTop - 0.32, baseY + 6.4);
    if (isPortal && portalTop > baseY + 1.8) {
      pushWallWithRectangularOpening(
        solid,
        theta0,
        theta1,
        theta,
        5.8,
        wallPlane,
        baseY,
        facadeTop - 0.2,
        baseY,
        portalTop,
        lowerBrick,
      );
      addPortalConstruction(solid, theta, baseY, portalTop, groundY, localHeightAt);
    } else {
      if (baseY < lowerTop - 0.12) {
        if (isService) {
          const serviceTop = Math.min(baseY + 2.75, lowerTop - 0.22);
          pushWallWithRectangularOpening(
            solid,
            theta0,
            theta1,
            theta,
            2.55,
            wallPlane,
            baseY,
            lowerTop,
            baseY + 0.18,
            serviceTop,
            lowerBrick,
          );
          pushRadialVerticalPanel(solid, theta, -0.58, 2.15, baseY + 0.24, serviceTop - 0.08, ARCH_SHADOW);
          pushRadialBox(solid, FRAME, 0, CENTER_V, EXTERIOR_U, EXTERIOR_V, theta, 0.16, 2.85, 0.42, serviceTop, serviceTop + 0.28, TRIM_WHITE);
        } else {
          pushPlanedExteriorWall(solid, theta0, theta1, wallPlane, baseY, baseY, lowerTop, lowerTop, lowerBrick);
        }
      }
      const upperBottom = Math.max(4.68, baseY + 0.1);
      const upperTop = facadeTop - 0.26;
      if (upperTop > upperBottom + 0.35) {
        if (isVomitory && upperBottom < 6.0) {
          pushWallWithRectangularOpening(
            solid,
            theta0,
            theta1,
            theta,
            3.05,
            wallPlane - 0.03,
            upperBottom,
            upperTop,
            5.62,
            Math.min(7.34, upperTop - 0.25),
            upperBrick,
          );
          pushRadialVerticalPanel(solid, theta, -0.62, 2.55, 5.72, Math.min(7.22, upperTop - 0.34), VOMITORY_DARK);
        } else {
          pushPlanedExteriorWall(solid, theta0, theta1, wallPlane - 0.03, upperBottom, upperBottom, upperTop, upperTop, upperBrick);
        }
      }
    }

    // Exposed horizontal concourse slab edges are broken into the same planed
    // bay chords. They are structure, not decorative continuous stripes.
    for (const [bandBottom, bandTop, hex] of [
      [6.08, 6.52, EXTERIOR_CONCRETE],
      [8.58, 8.96, TRIM_WHITE],
    ] as const) {
      if (facadeTop > bandTop + 0.18) {
        pushPlanedExteriorWall(solid, theta0, theta1, 0.2, bandBottom, bandBottom, bandTop, bandTop, hex);
      }
    }
  }

  // Boundary pilasters make the load-bearing rhythm explicit. Pale concrete
  // columns are the regular frame; every fourth boundary is a darker brick
  // stair/service pier. On high exterior grades the piers continue upward to
  // the level at which the hillside actually meets the concourse instead of
  // disappearing below the terrain.
  const boundaryDegrees = [
    EXTERIOR_BAY_CENTERS[0]! - 5,
    ...EXTERIOR_BAY_CENTERS.map((center) => center + 5),
  ];
  for (const [index, degrees] of boundaryDegrees.entries()) {
    const theta = (degrees * Math.PI) / 180;
    const groundY = radialGroundY(localHeightAt, theta, 0.66, EXTERIOR_U, EXTERIOR_V);
    const rimLimitedTop = Math.min(rimHeight(theta) + 0.15, Math.max(exteriorFacadeTop(theta), groundY + 4.35));
    if (rimLimitedTop <= groundY + 0.7) continue;
    const brickPier = index % 4 === 0;
    pushRadialBox(
      solid,
      FRAME,
      0,
      CENTER_V,
      EXTERIOR_U,
      EXTERIOR_V,
      theta,
      0.52,
      brickPier ? 1.22 : 0.86,
      brickPier ? 1.02 : 0.78,
      groundY - 0.55,
      rimLimitedTop,
      brickPier ? EXTERIOR_BRICK_DARK : EXTERIOR_CONCRETE,
    );
    if (brickPier) {
      pushRadialBox(solid, FRAME, 0, CENTER_V, EXTERIOR_U, EXTERIOR_V, theta, 0.38, 1.24, 0.92, rimLimitedTop, rimLimitedTop + 0.34, TRIM_WHITE);
    }
  }

  return { portalBays: portalCenterSet.size, vomitoryRecesses: vomitoryCenterSet.size };
}


/**
 * Measured south-approach retaining-wall centerlines, expressed in Scott plan
 * coordinates. The runtime terrain renderer exposes the measured OSM walls as
 * a tall blank brick-colored scarp because those lines are outside the
 * landmark envelope. Rather than editing terrain/hardscape ownership, the
 * stadium authoritatively clothes that arrival edge with articulated
 * retaining construction: terraced wall planes, exposed piers, coping,
 * recessed service openings, and walking-scale stair cheek walls. The exact
 * pier spacing and opening sizes are inferred; the two centerlines are measured.
 */
const SOUTH_ARRIVAL_RETAINING_PATHS = [
  [
    [-78.8, -178.1],
    [-59.9, -176.0],
    [-39.8, -173.1],
    [-1.9, -160.6],
    [0.0, -159.9],
  ],
  [
    [-7.7, -142.5],
    [-24.8, -149.2],
    [-37.8, -152.8],
    [-52.4, -156.5],
    [-70.1, -158.5],
  ],
] as const;

function addSouthArrivalRetainingConstruction(
  solid: GeometrySink,
  localHeightAt: (x: number, z: number) => number,
  coverTopY: number,
): { wallSegments: number; retainingPiers: number; serviceRecesses: number } {
  let wallSegments = 0;
  let retainingPiers = 0;
  let serviceRecesses = 0;
  const cameraU = -82;
  const cameraV = -181;

  for (const path of SOUTH_ARRIVAL_RETAINING_PATHS) {
    for (let index = 0; index < path.length - 1; index += 1) {
      const [u0, v0] = path[index]!;
      const [u1, v1] = path[index + 1]!;
      const du = u1 - u0;
      const dv = v1 - v0;
      const length = Math.hypot(du, dv);
      if (length < 1) continue;
      const centerU = (u0 + u1) / 2;
      const centerV = (v0 + v1) / 2;
      let normalU = dv / length;
      let normalV = -du / length;
      if (normalU * (cameraU - centerU) + normalV * (cameraV - centerV) < 0) {
        normalU = -normalU;
        normalV = -normalV;
      }
      const faceU = centerU + normalU * 0.34;
      const faceV = centerV + normalV * 0.34;
      const [cx, cz] = planPoint(FRAME, faceU, faceV);
      const [dirX, dirZ] = planDirection(FRAME, du / length, dv / length);
      const [normalX, normalZ] = planDirection(FRAME, normalU, normalV);
      const [aX, aZ] = planPoint(FRAME, u0, v0);
      const [bX, bZ] = planPoint(FRAME, u1, v1);
      const ground0 = localHeightAt(aX, aZ);
      const ground1 = localHeightAt(bX, bZ);
      const bottom = Math.min(ground0, ground1) - 0.42;
      const top = coverTopY + 0.08;
      if (top <= bottom + 1.2) continue;

      // A low solid retaining base meets the terrain. Above it the measured
      // brick scarp remains only as recessed masonry infill behind a projecting
      // concrete/brick structural frame; this avoids replacing one monolithic
      // slab with another while making the retained height read as construction.
      const lowerTop = bottom + Math.min(3.1, (top - bottom) * 0.28);
      pushOrientedVerticalPanel(
        solid,
        cx + normalX * 0.03,
        cz + normalZ * 0.03,
        dirX,
        dirZ,
        length + 0.34,
        bottom,
        lowerTop,
        BRICK_DARK,
      );

      // Horizontal concourse/retaining bands are segmented chord-by-chord and
      // step slightly outward as they rise. Their fixed vertical rhythm is an
      // inferred low-poly simplification of the aerially visible frame.
      const bandYs = [
        lowerTop,
        bottom + (top - bottom) * 0.34,
        bottom + (top - bottom) * 0.5,
        bottom + (top - bottom) * 0.66,
        bottom + (top - bottom) * 0.82,
        top - 0.38,
      ];
      for (const [bandIndex, bandY] of bandYs.entries()) {
        const isCoping = bandIndex === bandYs.length - 1;
        if (isCoping) {
          pushOrientedBox(
            solid,
            cx + normalX * 0.54,
            cz + normalZ * 0.54,
            dirX,
            dirZ,
            length + 0.42,
            0.58,
            bandY,
            bandY + 0.42,
            TRIM_WHITE,
          );
        } else {
          pushOrientedVerticalPanel(
            solid,
            cx + normalX * (0.46 + bandIndex * 0.04),
            cz + normalZ * (0.46 + bandIndex * 0.04),
            dirX,
            dirZ,
            length + 0.42,
            bandY,
            bandY + 0.34,
            bandIndex % 2 === 0 ? EXTERIOR_CONCRETE : TRIM_WHITE,
          );
        }
      }

      // Exposed vertical structural rhythm at walking scale. Piers project
      // toward the approach and continue through the retained height, turning
      // the recessed red backing into a series of narrow masonry infill panels.
      const pierCount = Math.max(2, Math.floor(length / 3.8) + 1);
      for (let pierIndex = 0; pierIndex < pierCount; pierIndex += 1) {
        const fraction = pierCount === 1 ? 0.5 : pierIndex / (pierCount - 1);
        const pierX = cx + dirX * (fraction - 0.5) * length + normalX * 0.52;
        const pierZ = cz + dirZ * (fraction - 0.5) * length + normalZ * 0.52;
        const majorPier = pierIndex % 4 === 0;
        // Thin projecting fin planes keep the close walking view articulated
        // without introducing new monolithic full-height foreground prisms.
        pushOrientedVerticalPanel(
          solid,
          pierX + normalX * 0.08,
          pierZ + normalZ * 0.08,
          dirX,
          dirZ,
          majorPier ? 0.78 : 0.56,
          bottom - 0.08,
          top + 0.04,
          EXTERIOR_CONCRETE,
        );
        retainingPiers += 1;
      }

      // Dark recessed service/portal cavities are real depth layers set in
      // front of the masonry plane. Their width is walking-scale and their
      // pale lintels make the openings legible from the approach even where
      // terrain hides the bottom of the retained edge.
      if (length > 8) {
        const recessWidth = Math.min(3.4, length * 0.24);
        const recessBottom = bottom + 1.05;
        const recessTop = Math.min(recessBottom + 3.15, top - 0.9);
        pushOrientedVerticalPanel(
          solid,
          cx + normalX * 0.43,
          cz + normalZ * 0.43,
          dirX,
          dirZ,
          recessWidth,
          recessBottom,
          recessTop,
          ARCH_SHADOW,
        );
        pushOrientedBox(
          solid,
          cx + normalX * 0.54,
          cz + normalZ * 0.54,
          dirX,
          dirZ,
          recessWidth + 0.65,
          0.48,
          recessTop,
          recessTop + 0.34,
          TRIM_WHITE,
        );
        serviceRecesses += 1;
      }

      wallSegments += 1;
    }
  }
  return { wallSegments, retainingPiers, serviceRecesses };
}

function addOuterArchitecture(
  solid: GeometrySink,
  glazing: GeometrySink,
  localHeightAt: (x: number, z: number) => number,
  retainingCoverTopY: number,
): {
  portalBays: number;
  vomitoryRecesses: number;
  retainingWallSegments: number;
  retainingPiers: number;
  retainingServiceRecesses: number;
} {
  // Evidence-plausible mechanism replacement: the old continuous red brick
  // extrusion is gone. The shell is now a series of planed masonry infill
  // chords carried by exposed concrete/brick pilasters, with actual omitted
  // wall area at gates, service openings, and upper vomitory recesses. This
  // follows the aerially visible concrete-frame/brick-pier stadium perimeter
  // without pretending bay spacing or opening sizes are surveyed.
  const exteriorBays = addSegmentedExteriorFacade(solid, localHeightAt);
  const retaining = addSouthArrivalRetainingConstruction(solid, localHeightAt, retainingCoverTopY);
  // Mechanism redesign: the previous vertical wall from the facade top to the
  // rim made the bowl read as a huge monolithic striped wall. The real
  // structure is the sloped back of the seating tiers themselves, so the upper
  // exterior is now a terraced shell paralleling the seating slope just
  // outside it, with alternating pale bands giving horizontal tier rhythm.
  // Band count/tones are inferred simplifications, not a surveyed section.
  // The shell must sit below the seating surface inside the structure mass
  // while still forming the visible sloped back of the bowl from outside. The
  // seating slope is shallow (about 0.3 rise/run), so a +2.2m radial offset
  // alone raises the shell roughly 0.66m relative to the treads; the former
  // -0.35m vertical offset left the shell floating about 0.3m ABOVE the upper
  // seating surface, hiding the aluminum rows from the field behind flat
  // concrete panels. The -1.2m vertical offset below places the shell about
  // half a meter under the tread surface perpendicular to the slope, low
  // enough to clear the seating from inside while still reading as the
  // sloped back of the bowl from outside.
  // The upper bowl is not a continuous concrete shell. Documented open-bowl
  // stadium construction is a seating terrace carried by discrete radial
  // raker beams; broad shell panels are an authored simplification only where
  // they cannot invade the spectator surface. The continuous panel shell used
  // here previously intersected the stepped rows and read from the field as a
  // second set of monolithic walls, so it has been replaced by slender rakers
  // that remain visibly subordinate to the aluminum seating. Beam spacing and
  // depth are inferred structural simplifications, not surveyed steel sizes.
  for (const degrees of UPPER_BOWL_RAKER_DEGREES) {
    const theta = (degrees * Math.PI) / 180;
    const radial = planDirection(FRAME, Math.cos(theta), Math.sin(theta));
    for (let segment = 0; segment < 3; segment += 1) {
      const t0 = 0.38 + segment * 0.19;
      const t1 = t0 + 0.19;
      const r0 = lerp(INNER_U, OUTER_U, t0) + 1.45;
      const r1 = lerp(INNER_U, OUTER_U, t1) + 1.45;
      const rv0 = lerp(INNER_V, OUTER_V, t0) + 1.45;
      const rv1 = lerp(INNER_V, OUTER_V, t1) + 1.45;
      const base0 = ellipsePoint(FRAME, 0, CENTER_V, r0, rv0, theta);
      const base1 = ellipsePoint(FRAME, 0, CENTER_V, r1, rv1, theta);
      pushBeamBetween(
        solid,
        [base0[0] + radial[0] * 0.25, seatY(theta, t0) - 1.65, base0[1] + radial[1] * 0.25],
        [base1[0] + radial[0] * 0.25, seatY(theta, t1) - 1.65, base1[1] + radial[1] * 0.25],
        0.34,
        EXTERIOR_UPPER_CONCRETE,
      );
    }
  }

  pushEllipseWall(
    solid,
    FRAME,
    0,
    CENTER_V,
    EXTERIOR_U + 0.12,
    EXTERIOR_V + 0.12,
    ARC_START,
    ARC_END,
    ARC_SEGMENTS,
    (theta) => rimHeight(theta) - 0.2,
    (theta) => rimHeight(theta) + 0.9,
    TRIM_WHITE,
  );

  // End-cap masses close the horseshoe ends. Their height follows the tapered
  // rim instead of standing as full-height monolithic towers.
  for (const degrees of [142, 398]) {
    const theta = (degrees * Math.PI) / 180;
    const capTop = rimHeight(theta) + 0.62;
    pushRadialBox(solid, FRAME, 0, CENTER_V, OUTER_U - 1.5, OUTER_V - 1.5, theta, 0.9, 8.2, 7.2, -0.4, capTop, BRICK);
    pushRadialBox(solid, FRAME, 0, CENTER_V, OUTER_U - 1.5, OUTER_V - 1.5, theta, 0.9, 8.8, 7.8, capTop, capTop + 0.55, TRIM_WHITE);
    pushRadialBox(glazing, FRAME, 0, CENTER_V, OUTER_U - 1.5, OUTER_V - 1.5, theta, 4.55, 2.4, 0.2, 4.8, Math.max(5.4, capTop - 1.2), GLASS);
  }
  return {
    portalBays: exteriorBays.portalBays,
    vomitoryRecesses: exteriorBays.vomitoryRecesses,
    retainingWallSegments: retaining.wallSegments,
    retainingPiers: retaining.retainingPiers,
    retainingServiceRecesses: retaining.serviceRecesses,
  };
}

// Material hierarchy redesign: the press/upper massing previously rendered as
// flat concrete slabs with continuous horizontal dark-glass ribbons, which is
// the mechanism that made the stadium read as a generic modern glass/steel box
// at the arrival views. The documented 2000 expansion (Heery International,
// the Carl Smith Center filling in the upper deck and south end) continues
// UVA's brick-with-white-trim campus language, so the masses are now
// brick-dominant with punched window bays separated by brick piers. Pier
// spacing/widths are inferred low-poly simplifications, not surveyed joins.
function addPressBayRhythm(
  solid: GeometrySink,
  glazing: GeometrySink,
  centerU: number,
  centerV: number,
  glassU: number,
  fieldSideSign: number,
  width: number,
  bottom: number,
  top: number,
  bayCount: number,
  vx: number,
  vz: number,
): void {
  // Punched-window mechanism: separate recessed glass lights with masonry
  // thickness projecting around them. The former single continuous glass box
  // merely had thin piers pasted on top, so at arrival distance it still read
  // as a curtain-wall ribbon.
  const recessedGlassU = glassU - fieldSideSign * 0.25;
  const bayStep = width / bayCount;
  for (let bay = 0; bay < bayCount; bay += 1) {
    const bayCenterV = centerV - width / 2 + (bay + 0.5) * bayStep;
    const glassPoint = planPoint(FRAME, recessedGlassU, bayCenterV);
    pushOrientedBox(glazing, glassPoint[0], glassPoint[1], vx, vz, bayStep * 0.58, 0.24, bottom + 0.16, top - 0.16, 0x26394a);
  }
  for (let bay = 0; bay <= bayCount; bay += 1) {
    const v = centerV - width / 2 + bay * bayStep;
    const pier = planPoint(FRAME, glassU + fieldSideSign * 0.15, v);
    pushOrientedBox(solid, pier[0], pier[1], vx, vz, Math.min(1.18, bayStep * 0.34), 0.72, bottom - 0.35, top + 0.42, BRICK);
  }
  // White sills and lintels are broken at each punched bay rather than merged
  // into uninterrupted modernist ribbons.
  for (let bay = 0; bay < bayCount; bay += 1) {
    const bayCenterV = centerV - width / 2 + (bay + 0.5) * bayStep;
    for (const y of [bottom - 0.42, top + 0.06]) {
      const trim = planPoint(FRAME, glassU + fieldSideSign * 0.08, bayCenterV);
      pushOrientedBox(solid, trim[0], trim[1], vx, vz, bayStep * 0.72, 0.4, y, y + 0.36, TRIM_WHITE);
    }
  }
}

function addPressExteriorWindowRhythm(
  solid: GeometrySink,
  glazing: GeometrySink,
  outerU: number,
  centerV: number,
  width: number,
  rows: readonly [number, number][],
  bayCount: number,
  massBottom: number,
  massTop: number,
  vx: number,
  vz: number,
): void {
  // The outer campus-facing sides of the brick press/expansion masses use the
  // same punched-opening language as their field-facing elevations. Without
  // these recesses the long exterior elevations read as featureless red slabs
  // from the southeast/south walking corridors.
  const bayStep = width / bayCount;
  const outwardSign = Math.sign(outerU) || 1;
  // Full-height exterior fins are structural bay markers, not surface
  // striping. They project several decimeters beyond the window plane and
  // alternate concrete frame with darker brick stair/service piers as seen in
  // the aerial massing. Exact spacing is inferred from the low-poly bay plan.
  for (let bay = 0; bay <= bayCount; bay += 1) {
    const v = centerV - width / 2 + bay * bayStep;
    const pier = planPoint(FRAME, outerU + outwardSign * 0.22, v);
    pushOrientedBox(
      solid,
      pier[0],
      pier[1],
      vx,
      vz,
      bay % 4 === 0 ? 0.9 : 0.66,
      bay % 4 === 0 ? 0.9 : 0.72,
      massBottom,
      massTop,
      bay % 4 === 0 ? BRICK_DARK : EXTERIOR_CONCRETE,
    );
  }
  for (const [bottom, top] of rows) {
    for (let bay = 0; bay < bayCount; bay += 1) {
      const bayCenterV = centerV - width / 2 + (bay + 0.5) * bayStep;
      const glassPoint = planPoint(FRAME, outerU, bayCenterV);
      pushOrientedBox(glazing, glassPoint[0], glassPoint[1], vx, vz, bayStep * 0.48, 0.22, bottom, top, 0x26394a);
      for (const y of [bottom - 0.22, top]) {
        const trim = planPoint(FRAME, outerU, bayCenterV);
        pushOrientedBox(solid, trim[0], trim[1], vx, vz, bayStep * 0.62, 0.26, y, y + 0.22, TRIM_WHITE);
      }
    }
  }
}

function addSegmentedPressMass(
  solid: GeometrySink,
  centerU: number,
  centerV: number,
  width: number,
  depth: number,
  y0: number,
  y1: number,
  segments: number,
  vx: number,
  vz: number,
): void {
  // Built masonry sections rather than one extruded brick bar. Adjacent
  // sections overlap slightly in plan but step in/out by a few decimeters,
  // producing real vertical reveals at walking scale without increasing the
  // measured envelope.
  const step = width / segments;
  for (let index = 0; index < segments; index += 1) {
    const sectionCenterV = centerV - width / 2 + (index + 0.5) * step;
    const planeOffset = index % 2 === 0 ? 0.12 : -0.14;
    const section = planPoint(FRAME, centerU + Math.sign(centerU) * planeOffset, sectionCenterV);
    pushOrientedBox(
      solid,
      section[0],
      section[1],
      vx,
      vz,
      step - 0.16,
      depth + (index % 2 === 0 ? 0.22 : -0.18),
      y0,
      y1,
      index % 3 === 1 ? EXTERIOR_BRICK_DARK : BRICK,
    );
  }
}

function addPressAndSouthBuildings(solid: GeometrySink, glazing: GeometrySink): void {
  const west = planPoint(FRAME, -89.4, -14);
  const [vx, vz] = planDirection(FRAME, 0, 1);
  // The brick mass is extended down into the upper bowl shell instead of
  // starting above the rim, so the press mass reads as growing out of the
  // seating bowl structure rather than floating over it.
  addSegmentedPressMass(solid, -89.4, -14, 73, 5.4, 14.6, 25.9, 5, vx, vz);
  pushOrientedBox(solid, west[0], west[1], vx, vz, 73.6, 5.8, 14.6, 15.15, TRIM_WHITE);
  addPressBayRhythm(solid, glazing, -89.4, -14, -86.3, 1, 62, 20.9, 23.6, 12, vx, vz);
  pushOrientedBox(solid, west[0], west[1], vx, vz, 74.2, 6.0, 25.9, 26.45, TRIM_WHITE);
  for (const end of [-1, 1]) {
    const endPier = planPoint(FRAME, -86.55, -14 + end * 35.2);
    pushOrientedBox(solid, endPier[0], endPier[1], vx, vz, 1.6, 1.4, 14.6, 25.9, BRICK_DARK);
  }

  const east = planPoint(FRAME, 88.7, -10);
  addSegmentedPressMass(solid, 88.7, -10, 62, 5.0, 14.2, 23.2, 4, vx, vz);
  pushOrientedBox(solid, east[0], east[1], vx, vz, 62.6, 5.4, 14.2, 14.75, TRIM_WHITE);
  addPressBayRhythm(solid, glazing, 88.7, -10, 86.15, -1, 52, 19.7, 21.9, 10, vx, vz);
  pushOrientedBox(solid, east[0], east[1], vx, vz, 63, 5.6, 23.2, 23.75, TRIM_WHITE);
  addPressExteriorWindowRhythm(solid, glazing, -92.28, -14, 62, [[17.0, 18.45], [20.1, 21.55]], 10, 14.6, 25.9, vx, vz);
  addPressExteriorWindowRhythm(solid, glazing, 91.38, -10, 52, [[16.7, 18.05], [19.35, 20.7]], 9, 14.2, 23.2, vx, vz);

  // South-end upper mass: the documented 2000 south-end fill-in is brick, not
  // a concrete monolith. The mass now begins above a structured arrival
  // undercroft instead of continuing to grade as one featureless extrusion.
  // Five stepped vertical planes preserve the same overall width/depth/height
  // while making the long rear elevation read as built masonry sections.
  for (const [index, centerU] of [-36.4, -18.2, 0, 18.2, 36.4].entries()) {
    pushPlanBox(
      solid,
      FRAME,
      centerU,
      -119 + (index % 2 === 0 ? 0.1 : -0.16),
      17.9,
      index % 2 === 0 ? 17.1 : 16.75,
      4.95,
      16.5,
      index % 2 === 0 ? BRICK : EXTERIOR_BRICK_DARK,
    );
  }
  pushPlanBox(solid, FRAME, 0, -119, 91.6, 17.6, 16.5, 17.05, TRIM_WHITE);

  // Arrival undercroft mechanism: the former continuous dark brick plinth is
  // replaced by separated masonry infill segments and five real open bays.
  // Portal widths/spacing remain inferred, but the physical mechanism is no
  // longer applique: there is no wall geometry inside the openings, the dark
  // panels are recessed passage backs, and a concrete concourse beam bears
  // across the brick piers above them.
  const gateUs = [-36, -18, 0, 18, 36] as const;
  const infillSpans = [
    [-47, -39.6],
    [-32.4, -21.6],
    [-14.4, -3.6],
    [3.6, 14.4],
    [21.6, 32.4],
    [39.6, 47],
  ] as const;
  for (const [index, [u0, u1]] of infillSpans.entries()) {
    const centerU = (u0 + u1) / 2;
    const width = u1 - u0 - 0.18;
    const planeV = -128.62 + (index % 2 === 0 ? 0 : 0.28);
    pushPlanBox(solid, FRAME, centerU, planeV, width, 1.36, -0.62, 4.42, index % 3 === 1 ? EXTERIOR_BRICK_DARK : BRICK);
    // Small service doors in two infill bays make the ground level read as
    // working stadium construction rather than a landscape-retaining wall.
    if (index === 1 || index === 4) {
      const serviceU = centerU + (index === 1 ? 1.7 : -1.7);
      pushPlanBox(solid, FRAME, serviceU, planeV - 0.78, 1.85, 0.16, 0.18, 2.42, ARCH_SHADOW);
      pushPlanBox(solid, FRAME, serviceU, planeV - 0.83, 2.12, 0.18, 2.42, 2.68, TRIM_WHITE);
    }
  }
  for (const gateU of gateUs) {
    // Recessed open passage back. The surrounding wall is genuinely absent
    // for 7.2 m; the shadow plane sits 0.8 m behind the exterior pier line.
    pushPlanBox(solid, FRAME, gateU, -127.78, 7.05, 0.18, -0.48, 4.18, VOMITORY_DARK);
    pushPlanBox(solid, FRAME, gateU, -129.24, 7.75, 0.5, 4.18, 4.58, TRIM_WHITE);
    for (const side of [-1, 1]) {
      pushPlanBox(solid, FRAME, gateU + side * 3.82, -128.92, 0.58, 1.34, -0.62, 4.5, BRICK_DARK);
      pushPlanBox(solid, FRAME, gateU + side * 3.82, -129.48, 0.76, 0.28, 4.5, 4.82, TRIM_WHITE);
    }
  }
  // Concourses read as horizontal structural slabs, broken into adjacent but
  // not perfectly coplanar segments so they do not merge into a decorative
  // ribbon at glancing angles.
  for (const [index, centerU] of [-31.4, 0, 31.4].entries()) {
    pushPlanBox(solid, FRAME, centerU, -128.86 - index * 0.02, 30.8, 1.5, 4.55, 5.08, EXTERIOR_CONCRETE);
    pushPlanBox(solid, FRAME, centerU, -128.72, 30.8, 1.26, 8.18, 8.52, TRIM_WHITE);
    pushPlanBox(solid, FRAME, centerU, -128.7, 30.8, 1.22, 11.72, 12.08, TRIM_WHITE);
  }
  for (const pierU of [-45.5, -24, -8, 8, 24, 45.5]) {
    pushPlanBox(solid, FRAME, pierU, -129.02, 1.42, 1.48, -0.62, 15.5, BRICK_DARK);
    pushPlanBox(solid, FRAME, pierU, -129.68, 1.68, 0.32, 15.5, 15.94, TRIM_WHITE);
  }
  for (const y of [4.0, 8.3, 12.6]) {
    for (const u of [-31, 0, 31]) {
      // Individual punched lights in each brick expansion bay. Broad ribbons
      // with appliqué mullions read as curtain wall from the south approach;
      // the brick wall must remain the continuous primary surface.
      for (const lightOffset of [-7.3, 0, 7.3]) {
        pushPlanBox(glazing, FRAME, u + lightOffset, -129.75, 5.15, 0.24, y + 0.1, y + 1.45, 0x26394a);
        pushPlanBox(solid, FRAME, u + lightOffset, -129.58, 5.95, 0.22, y + 1.45, y + 1.74, TRIM_WHITE);
        pushPlanBox(solid, FRAME, u + lightOffset, -129.58, 5.95, 0.22, y - 0.2, y + 0.1, TRIM_WHITE);
      }
      for (const pierOffset of [-10.9, -3.65, 3.65, 10.9]) {
        pushPlanBox(solid, FRAME, u + pierOffset, -129.6, 1.05, 0.38, y - 0.2, y + 1.75, BRICK);
      }
    }
  }
  for (const side of [-1, 1]) {
    pushPlanBox(solid, FRAME, side * 54, -116, 11, 13, -0.7, 23.2, BRICK);
    pushPlanBox(solid, FRAME, side * 54, -116, 11.8, 13.8, 23.2, 23.9, TRIM_WHITE);
    // Punched stacked window slots in the flanking towers replace the former
    // full-height glass strip, keeping the towers masonry-dominant.
    for (const rowY of [5.4, 8.7, 12.0]) {
      pushPlanBox(glazing, FRAME, side * 54, -122.7, 1.6, 0.24, rowY, rowY + 2.3, GLASS);
      pushPlanBox(solid, FRAME, side * 54, -122.66, 1.9, 0.2, rowY + 2.3, rowY + 2.52, TRIM_WHITE);
    }
    pushPlanBox(solid, FRAME, side * 54, -122.68, 3.6, 0.3, 15.4, 15.85, TRIM_WHITE);
  }
}

function addPergola(solid: GeometrySink): void {
  const rows: Array<{ v: number; count: number }> = [
    { v: 109.5, count: 36 },
    { v: 115.2, count: 36 },
  ];
  const allColumns: Array<{ u: number; v: number; x: number; z: number }[]> = [];
  for (const row of rows) {
    const columns: { u: number; v: number; x: number; z: number }[] = [];
    for (let i = 0; i < row.count; i += 1) {
      const u = -66.5 + (133 * i) / (row.count - 1);
      const v = row.v + 0.0028 * u * u;
      const [x, z] = planPoint(FRAME, u, v);
      pushPlanBox(solid, FRAME, u, v, 1.12, 1.12, 6.04, 6.34, COLUMN_WHITE);
      pushPlanBox(solid, FRAME, u, v, 0.94, 0.94, 6.34, 11.48, COLUMN_WHITE);
      pushPlanBox(solid, FRAME, u, v, 1.16, 1.16, 11.48, 11.78, TRIM_WHITE);
      columns.push({ u, v, x, z });
    }
    allColumns.push(columns);
    for (let i = 0; i + 1 < columns.length; i += 1) {
      pushBeamBetween(solid, [columns[i]!.x, 11.72, columns[i]!.z], [columns[i + 1]!.x, 11.72, columns[i + 1]!.z], 0.36, COLUMN_WHITE);
    }
  }
  for (let i = 0; i < allColumns[0]!.length; i += 1) {
    const inner = allColumns[0]![i]!;
    const outer = allColumns[1]![i]!;
    pushBeamBetween(solid, [inner.x, 11.92, inner.z], [outer.x, 11.92, outer.z], 0.28, COLUMN_WHITE);
    if (i % 2 === 0) {
      const [tailX, tailZ] = planPoint(FRAME, inner.u, inner.v - 2.4);
      pushBeamBetween(solid, [inner.x, 11.88, inner.z], [tailX, 11.88, tailZ], 0.18, COLUMN_WHITE);
    }
  }
}

function addVideoBoardSupportFrame(solid: GeometrySink): void {
  // Evidence redesign: the official videoboard photo shows the screen carried
  // by two brick pylon towers, not inclined concrete/steel stick clutter. The
  // previous inclined columns and ties read as scattered floating debris at
  // walking scale. Tower width/positions are inferred from the photo massing.
  for (const side of [-1, 1]) {
    const towerU = side * 13.6;
    // Rear-projecting brick pylons are the primary support mechanism visible
    // from the Brickyard. They deliberately pass in front of the metal rear
    // cladding plane so the board reads as a supported sign structure rather
    // than a flat curtain-wall building facade. Height/cap detail are inferred
    // from the public photo massing, not surveyed steelshop dimensions.
    pushPlanBox(solid, FRAME, towerU, 104.35, 4.75, 3.6, 5.9, 6.42, CONCRETE);
    pushPlanBox(solid, FRAME, towerU, 105.0, 4.25, 3.25, 6.42, 17.85, BRICK);
    pushPlanBox(solid, FRAME, towerU, 105.0, 4.65, 3.55, 17.85, 18.42, TRIM_WHITE);
    pushPlanBox(solid, FRAME, towerU, 103.42, 2.65, 0.24, 7.4, 9.1, TRIM_WHITE);
    pushPlanBox(solid, FRAME, towerU, 106.72, 2.65, 0.24, 7.4, 9.1, TRIM_WHITE);
  }

  for (const side of [-1, 1]) {
    pushPlanBox(solid, FRAME, side * 2.95, 103.05, 2.9, 4.55, 5.95, 9.55, BRICK);
  }
  pushPlanBox(solid, FRAME, 0, 103.05, 8.6, 4.55, 8.55, 9.72, BRICK);
  pushPlanBox(solid, FRAME, 0, 100.68, 3.35, 0.24, 6.18, 8.55, VOMITORY_DARK);
  pushPlanBox(solid, FRAME, 0, 105.42, 3.35, 0.24, 6.18, 8.55, VOMITORY_DARK);
  for (const faceV of [100.44, 105.66]) {
    for (const side of [-1, 1]) {
      pushPlanVerticalPanel(solid, side * 1.78, faceV, 0.22, 6.18, 8.62, CONCRETE);
    }
    pushPlanVerticalPanel(solid, 0, faceV, 3.78, 8.45, 8.72, CONCRETE);
  }
  pushPlanBox(solid, FRAME, 0, 103.05, 9.1, 4.9, 9.55, 9.88, CONCRETE);
}

function addVideoBoardNorthConstruction(solid: GeometrySink): void {
  const cladding = VIDEOBOARD_REAR_CLADDING;
  for (let column = 0; column + 1 < cladding.panelEdges.length; column += 1) {
    const left = cladding.panelEdges[column]!;
    const right = cladding.panelEdges[column + 1]!;
    const centerU = (left + right) / 2;
    const width = right - left - 0.08;
    for (const [rowIndex, [y0, y1]] of cladding.rows.entries()) {
      pushPlanBox(
        solid,
        FRAME,
        centerU,
        cladding.faceV,
        width,
        0.16,
        y0,
        y1,
        (column + rowIndex) % 2 === 0 ? cladding.panel : cladding.panelAlternate,
      );
    }
  }
  for (const u of cladding.secondaryRibs) {
    pushPlanBox(solid, FRAME, u, cladding.ribV - 0.16, 0.18, 0.38, 10.0, 26.55, VIDEOBOARD_STEEL);
  }

  const rail = VIDEOBOARD_UNDERCROFT_RAIL;
  for (const side of [-1, 1]) {
    const centerU = side * rail.centerU;
    pushPlanBox(solid, FRAME, centerU, rail.v, rail.width, 0.72, rail.baseY, 6.58, BRICK_DARK);
    pushPlanBox(solid, FRAME, centerU, rail.v + 0.02, rail.width + 0.24, 0.86, 6.58, rail.capY, CONCRETE);
    for (const offset of rail.postOffsets) {
      pushPlanBox(solid, FRAME, centerU + offset, rail.v + 0.18, 0.14, 0.18, rail.capY, rail.topY, STEEL);
    }
    for (const y of [rail.midY, rail.topY]) {
      pushBeam(FRAME, solid, side * 5.15, rail.v + 0.18, y, side * 16.25, rail.v + 0.18, y, 0.11, STEEL);
    }
  }

  pushPlanBox(solid, FRAME, 0, 105.98, 6.7, 1.24, 5.96, 6.26, CONCRETE);
  pushPlanBox(solid, FRAME, 0, 106.64, 6.25, 0.28, 6.26, 6.34, STONE);
  for (const side of [-1, 1]) {
    pushPlanBox(solid, FRAME, side * 2.18, 105.76, 0.58, 0.86, 6.08, 8.9, BRICK);
  }
  pushPlanBox(solid, FRAME, 0, 105.76, 5.0, 0.88, 8.52, 9.16, CONCRETE);
  pushPlanBox(solid, FRAME, 0, 105.82, 5.18, 0.96, 9.16, 9.34, TRIM_WHITE);
  pushPlanVerticalPanel(solid, 0, 105.5, 0.12, 6.46, 8.34, VIDEOBOARD_STEEL);
  pushBeam(FRAME, solid, -1.25, 105.54, 7.35, 1.25, 105.54, 7.35, 0.08, VIDEOBOARD_STEEL);
}

function addVideoBoardCrownTruss(solid: GeometrySink): void {
  const u0 = -7.4;
  const u1 = 7.4;
  const v0 = 102.45;
  const v1 = 103.95;
  const y0 = 26.55;
  const y1 = 28.75;
  for (const u of [u0, u1]) {
    for (const v of [v0, v1]) {
      pushBeam(FRAME, solid, u, v, y0, u, v, y1, 0.22, LAMP_DARK);
    }
  }
  for (const y of [y0, y1]) {
    for (const v of [v0, v1]) pushBeam(FRAME, solid, u0, v, y, u1, v, y, 0.22, LAMP_DARK);
    for (const u of [u0, u1]) pushBeam(FRAME, solid, u, v0, y, u, v1, y, 0.22, LAMP_DARK);
  }
  // The open maintenance truss is reduced to its perimeter rails: the dense
  // thin-member lattice read as fragmented noise against the sky at walking
  // scale. Overall truss extents are unchanged.
  for (const v of [101.55, 104.05]) {
    pushBeam(FRAME, solid, -19.2, v, 26.66, 19.2, v, 26.66, 0.12, STEEL);
    pushBeam(FRAME, solid, -19.2, v, 27.18, 19.2, v, 27.18, 0.12, STEEL);
    for (const u of [-18, 0, 18]) {
      pushBeam(FRAME, solid, u, v, 26.45, u, v, 27.18, 0.1, STEEL);
    }
  }
}

function addVideoBoard(solid: GeometrySink, glazing: GeometrySink): void {
  const displayBottom = 10.05;
  const displayTop = displayBottom + VIDEOBOARD_HEIGHT;
  pushPlanBox(solid, FRAME, 0, 102.8, 39.4, 2.5, 9.55, 26.75, VIDEOBOARD_BACK);
  pushPlanBox(glazing, FRAME, 0, 101.35, VIDEOBOARD_WIDTH, 0.28, displayBottom, displayTop, SCREEN_BLACK);
  pushPlanBox(solid, FRAME, 0, 101.12, 39.1, 0.24, displayTop, displayTop + 0.34, UVA_ORANGE);
  pushPlanBox(solid, FRAME, 0, 101.12, 39.1, 0.24, 9.66, displayBottom, UVA_ORANGE);
  for (const side of [-1, 1]) {
    pushPlanBox(solid, FRAME, side * 19.25, 101.12, 0.24, 0.24, displayBottom, displayTop, UVA_ORANGE);
  }
  const frame = VIDEOBOARD_REAR_FRAME;
  pushPlanBox(solid, FRAME, 0, frame.faceV + 0.12, 39.15, 0.78, displayTop + 0.02, displayTop + 0.38, VIDEOBOARD_STEEL);
  pushPlanBox(solid, FRAME, 0, frame.faceV + 0.12, 39.15, 0.78, displayBottom - 0.38, displayBottom - 0.02, VIDEOBOARD_STEEL);
  for (const side of [-1, 1]) {
    pushPlanBox(solid, FRAME, side * frame.edgeU, frame.faceV + 0.12, 0.62, 0.82, displayBottom - 0.25, displayTop + 0.25, VIDEOBOARD_STEEL);
  }
  for (const u of frame.verticals) {
    pushPlanBox(solid, FRAME, u, VIDEOBOARD_REAR_CLADDING.ribV, 0.58, 0.86, 9.95, 26.6, VIDEOBOARD_STEEL);
  }
  for (const y of frame.horizontals) {
    pushPlanBox(solid, FRAME, 0, frame.faceV + 0.08, 38.6, 0.68, y, y + 0.3, VIDEOBOARD_STEEL);
  }
  for (const side of [-1, 1]) {
    const innerU = side * frame.braceInnerU;
    const outerU = side * frame.braceOuterU;
    for (const [index, [y0, y1]] of frame.braceRows.entries()) {
      const reverse = (index + (side === 1 ? 0 : 1)) % 2 === 0;
      const u0 = reverse ? innerU : outerU;
      const u1 = reverse ? outerU : innerU;
      pushBeam(FRAME, solid, u0, frame.braceV, y0 + 0.18, u1, frame.braceV, y1 - 0.18, 0.17, VIDEOBOARD_STEEL);
    }
  }
  const rearAccentV = 105.04;
  pushPlanBox(solid, FRAME, 0, rearAccentV, 38.8, 0.14, displayTop - 0.08, displayTop + 0.22, UVA_ORANGE);
  pushPlanBox(solid, FRAME, 0, rearAccentV, 38.8, 0.14, displayBottom - 0.22, displayBottom + 0.08, UVA_ORANGE);
  for (const side of [-1, 1]) {
    pushPlanBox(solid, FRAME, side * 19.15, rearAccentV, 0.2, 0.14, displayBottom, displayTop, UVA_ORANGE);
  }
  addVideoBoardNorthConstruction(solid);
  addVideoBoardSupportFrame(solid);
  addVideoBoardCrownTruss(solid);
}

function addLightTower(solid: GeometrySink, u: number, v: number): void {
  const levels = [0, 8, 16, 24, 32, 39];
  const widthAt = (y: number) => lerp(4.4, 1.35, y / 39);
  const corner = (y: number, su: number, sv: number): [number, number, number] => {
    const half = widthAt(y) / 2;
    return planVec3(FRAME, u + su * half, v + sv * half, y + 0.4);
  };
  for (let level = 0; level + 1 < levels.length; level += 1) {
    const y0 = levels[level]!;
    const y1 = levels[level + 1]!;
    for (const su of [-1, 1]) {
      for (const sv of [-1, 1]) {
        pushBeamBetween(solid, corner(y0, su, sv), corner(y1, su, sv), 0.18, STEEL);
      }
    }
    // Cost-by-redesign: one diagonal per face per level still reads as a
    // lattice truss tower at walking scale; the previous double-X lattice on
    // every face doubled the member count without changing the silhouette.
    for (const sv of [-1, 1]) {
      const flip = (level + (sv === 1 ? 0 : 1)) % 2 === 0;
      pushBeamBetween(solid, corner(y0, flip ? -1 : 1, sv), corner(y1, flip ? 1 : -1, sv), 0.13, STEEL);
    }
    for (const su of [-1, 1]) {
      const flip = (level + (su === 1 ? 1 : 0)) % 2 === 0;
      pushBeamBetween(solid, corner(y0, su, flip ? -1 : 1), corner(y1, su, flip ? 1 : -1), 0.13, STEEL);
    }
  }
  pushPlanBox(solid, FRAME, u, v, 9.2, 1.1, 39.5, 42.2, LAMP_DARK);
  // The lamp bank faces the field center rather than a fixed plan direction;
  // the south towers previously aimed their lamps away from the bowl.
  const fieldSide = Math.sign(CENTER_V - v) || 1;
  for (let i = 0; i < 6; i += 1) {
    pushPlanBox(solid, FRAME, u - 3.55 + i * 1.42, v + fieldSide * 0.68, 0.82, 0.34, 40.0, 41.35, 0xd8d5c8);
  }
  // Documented evidence (Virginia Athletics / Wikipedia 2000 expansion): the
  // replacement lighting system was "placed on towers with V's built in". The
  // V is rendered as two pale diagonal beams crossing the headframe face on
  // the field side; exact V geometry is inferred from that description.
  const faceV = v + fieldSide * 0.62;
  pushBeam(FRAME, solid, u - 4.1, faceV, 42.05, u, faceV, 39.72, 0.16, TRIM_WHITE);
  pushBeam(FRAME, solid, u + 4.1, faceV, 42.05, u, faceV, 39.72, 0.16, TRIM_WHITE);
}

function addLightTowers(solid: GeometrySink): void {
  for (const [u, v] of [
    [-76, 55],
    [76, 55],
    [-82, -76],
    [82, -76],
  ] as const) {
    addLightTower(solid, u, v);
  }
}

export function buildScottStadiumLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const [cx, cz] = position;
  const sampler = terrain ?? createTerrainSampler(undefined);
  const padRing = ellipseRingInWorld(cx, cz, FRAME, 0, CENTER_V, OUTER_U + 5, OUTER_V + 5, 40);
  const pad = terrain ? measureTerrainPad(sampler, padRing) : { base: 0, min: 0, max: 0, skirtDepth: 2.4 };
  const centerTerrain = sampler.sampleHeight(cx, cz);
  const alignmentY = 0;
  const skirtDepth = Math.max(2.4, pad.skirtDepth);
  const localHeightAt = (x: number, z: number) => (terrain ? sampler.sampleHeight(cx + x, cz + z) - centerTerrain : 0);

  const solid = createSink();
  const glazing = createSink();
  addField(solid);
  addHillAndBrickyard(solid);
  addHillAccessRails(solid);
  addSeatingBowl(solid);
  const exteriorBays = addOuterArchitecture(solid, glazing, localHeightAt, 1.05 - centerTerrain);
  addPressAndSouthBuildings(solid, glazing);
  addPergola(solid);
  addVideoBoard(solid, glazing);
  addLightTowers(solid);

  const body = new THREE.Mesh(buildGeometry(solid), materials.solid);
  body.name = "landmark-scott-stadium-body";
  body.castShadow = true;
  // The bowl is a thin terraced double shell (seating plus exterior shell);
  // receiving shadows on it produced dense striped self-shadowing/faceted-rim
  // shadow noise across the seating and walls at walking scale, while the
  // real aluminum bowl reads as uniformly sunlit silver in aerial evidence.
  // The stadium still casts shadows onto the field, hill, and ground.
  body.receiveShadow = false;
  body.position.y = alignmentY;
  const glass = new THREE.Mesh(buildGeometry(glazing), materials.window);
  glass.name = "landmark-scott-stadium-glass";
  glass.castShadow = false;
  glass.receiveShadow = true;
  glass.position.y = alignmentY;

  const stadium = new THREE.Group();
  stadium.name = "landmark-scott-stadium";
  stadium.userData.features = {
    horseshoeBowl: true,
    openNorthEnd: true,
    fieldOrientation: [FRAME.vx, FRAME.vz],
    seatRows: SEAT_ROWS,
    aluminumSeatRows: true,
    upperDeckConcourseBreak: true,
    subduedRadialAisles: true,
    steppedTreadRiserRows: true,
    taperedOpenEndRim: true,
    slopedExteriorSeatingShell: false,
    discreteUpperBowlRakers: UPPER_BOWL_RAKER_DEGREES.length,
    shallowExteriorPilasters: true,
    paleUpperBowlFascia: true,
    lightTowers: 4,
    pergolaColumns: 72,
    perimeterGates: GATE_DEGREES.length,
    vomitories: VOMITORY_DEGREES.length,
    terrainResponsiveEntries: true,
    northHillAccessEntrances: HILL_ACCESS.gateCenters.length,
    brickyardPaverGrid: true,
    palePergolaColumns: true,
    brickVideoBoardPylons: 2,
    centralBrickUndercroft: true,
    openVideoBoardRoofTruss: true,
    rearVideoBoardDiagonalBraces: VIDEOBOARD_REAR_FRAME.braceRows.length * 2,
    rearVideoBoardCladdingPanels: (VIDEOBOARD_REAR_CLADDING.panelEdges.length - 1) * VIDEOBOARD_REAR_CLADDING.rows.length,
    rearVideoBoardReliefRibs: VIDEOBOARD_REAR_FRAME.verticals.length + VIDEOBOARD_REAR_CLADDING.secondaryRibs.length + 2,
    northVideoBoardUndercroftRailBays: 2,
    recessedVideoBoardThreshold: true,
    brickLinedVideoBoardUndercroft: true,
    separatedBowlConcretePanels: false,
    videoBoardWidthMeters: VIDEOBOARD_WIDTH,
    videoBoardHeightMeters: VIDEOBOARD_HEIGHT,
    pressBoxWest: true,
    southServiceMass: true,
    southArrivalGatePortals: 5,
    naturalGrassField: true,
    runningTrack: false,
    closedCylinder: false,
    exteriorStructuralBays: EXTERIOR_BAY_CENTERS.length,
    exteriorPortalBays: exteriorBays.portalBays,
    exteriorServiceOpenings: EXTERIOR_SERVICE_BAY_CENTERS.length,
    exteriorVomitoryRecesses: exteriorBays.vomitoryRecesses,
    planedExteriorWallSegments: true,
    terrainFollowingRetainingPlinths: true,
    recessedExteriorPortalDepthMeters: 0.72,
    exteriorEntranceStairTreads: exteriorBays.portalBays * 2,
    exposedExteriorPilasterRhythm: true,
    exteriorConcourseSlabBands: 2,
    southArrivalRetainingWallSegments: exteriorBays.retainingWallSegments,
    southArrivalRetainingPiers: exteriorBays.retainingPiers,
    southArrivalServiceRecesses: exteriorBays.retainingServiceRecesses,
    measuredSouthArrivalRetainingCenterlines: SOUTH_ARRIVAL_RETAINING_PATHS.length,
    rearVideoBoardOrangeTrim: true,
    widenedGatePortals: true,
    brickPressMassing: true,
    punchedPressWindowBays: true,
    shellBelowSeatingSurface: true,
    lightTowerVAccents: 4,
    fieldOrientedLampBanks: true,
  };
  stadium.userData.heightEvidenceNote = SCOTT_STADIUM_HEIGHT_EVIDENCE_NOTE;
  stadium.userData.materialEvidenceNote = SCOTT_STADIUM_MATERIAL_EVIDENCE_NOTE;
  stadium.userData.frontageHints = ATHLETIC_FRONTAGE_HINTS["scott-stadium"];
  stadium.userData.terrainFit = {
    padBase: pad.base,
    centerTerrain,
    alignmentY,
    skirtDepth,
    padRelief: pad.max - pad.min,
  };
  stadium.userData.triangleBudget = {
    solid: solid.triangleCount,
    glazing: glazing.triangleCount,
    total: solid.triangleCount + glazing.triangleCount,
    maxTriangles: SCOTT_STADIUM_BUDGET.maxTriangles,
  };
  stadium.add(body, glass);
  stadium.position.set(cx, 0, cz);
  group.add(stadium);
}
