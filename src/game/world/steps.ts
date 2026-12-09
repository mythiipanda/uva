import type { Vec2, WorldInnerTerrain, WorldLine, WorldLineSurface, WorldSnapshot } from "@/types/world";
import {
  BRICK,
  CONCRETE,
  PATH,
  PLAZA,
  STONE,
  WOOD_AREA,
} from "../materials/palette";
import { colorRGB, pushQuad, pushTri, type SinkResolver } from "../render/merge";
import { polygonCentroid } from "./geo";
import { axisCoords, lawnAxis } from "./lawn";
import { buildLawnSection, ROTUNDA_STAIR } from "./lawn-section";
import {
  compileMeasuredStairPartition,
  measuredPartitionSupportHeightAtStation,
  measuredPartitionSupportHeightAtXY,
  type MeasuredStairFlight,
  type MeasuredStairLanding,
  type MeasuredStairPartition,
  type MeasuredStairRiser,
  type MeasuredStairSupportCell,
} from "./measured-stair-partition";
import { createTerrainSampler, newCabellMeasuredStairEndpointControlHeight, type TerrainSampler } from "./terrain-sampler";

export const MEASURED_STAIR_TARGET_RISER = 0.17;
export const MEASURED_STAIR_MAX_RISER = 0.48;
export const MEASURED_STAIR_MIN_TREAD_DEPTH = 0.22;
export const MEASURED_STAIR_MAX_COUNT = 96;

const MIN_RUN_LENGTH = 0.55;
const MAX_RUN_LENGTH = 65;
const MAX_GENTLE_TURN_RADIANS = 1.25;
const INTEGRATED_RAMP_WIDTH = 0.62;
const RAMP_PIECE_LENGTH = 1.6;
const SIDE_PROFILE_MAX_SPACING = 2;
const SIDE_SKIRT_THICKNESS = 0.14;
const SIDE_SKIRT_TIE_WIDTH = 0.14;
const SIDE_SKIRT_TIE_LIFT = 0.025;
const SIDE_SKIRT_TOP_LIFT = 0.018;
const SIDE_SKIRT_EMBED_DEPTH = 0.16;
const SIDE_SKIRT_MIN_DEPTH = 0.42;

interface CenterlineFrame {
  x: number;
  z: number;
  dx: number;
  dz: number;
  nx: number;
  nz: number;
}

interface Centerline {
  points: Vec2[];
  cumulative: number[];
  length: number;
  maxTurn: number;
}

export type StairInclineConfidence =
  | "explicit-agrees-with-terrain"
  | "explicit-conflicts-with-terrain"
  | "explicit-flat-terrain"
  | "terrain-strong"
  | "terrain-weak"
  | "terrain-flat";

export interface MeasuredStairTread {
  index: number;
  points: Vec2[];
  centerX: number;
  centerZ: number;
  stationStart: number;
  stationEnd: number;
  riserStation: number;
  lowerY: number;
  topY: number;
  downhillX: number;
  downhillZ: number;
}

export interface MeasuredStairRampPiece {
  points: Vec2[];
  centerX: number;
  centerZ: number;
  startCenterX: number;
  startCenterZ: number;
  axisX: number;
  axisZ: number;
  axisLength: number;
  startY: number;
  endY: number;
}

export interface MeasuredStairSideProfileSample {
  station: number;
  terrainY: number;
}

export interface MeasuredStairSideProfiles {
  negative: MeasuredStairSideProfileSample[];
  positive: MeasuredStairSideProfileSample[];
}

export interface MeasuredStairRun {
  lineId: string;
  centerline: Vec2[];
  width: number;
  treadWidth: number;
  rampWidth: number;
  length: number;
  startY: number;
  endY: number;
  signedRise: number;
  totalRise: number;
  forwardAscends: boolean;
  lowEnd: "start" | "end" | "level";
  stepCount: number;
  semanticStepCount?: number | undefined;
  stepCountAdjusted: boolean;
  stepCountSource: "osm-step-count" | "terrain-inferred";
  riserHeight: number;
  treadDepth: number;
  semanticIncline?: "up" | "down" | undefined;
  terrainIncline: "up" | "down" | "flat";
  inclineAgreement: "agrees" | "conflicts" | "indeterminate" | "not-provided";
  inclineConfidence: StairInclineConfidence;
  surface?: WorldLineSurface | undefined;
  covered?: boolean | undefined;
  layer?: number | undefined;
  explicitWidth?: boolean | undefined;
  handrail?: boolean | undefined;
  ramp?: "yes" | "no" | "separate" | undefined;
  rampSideConfidence?: "unencoded-side-assumed" | undefined;
  treads: MeasuredStairTread[];
  /** Canonical horizontal walking-support cells. For sharp switchbacks these
   * are the analytic landing/trimmed-flight partition; for ordinary stairs
   * they are exactly the legacy tread cells, not hidden duplicate plates. */
  supportCells: MeasuredStairSupportCell[];
  landings: MeasuredStairLanding[];
  flights: MeasuredStairFlight[];
  risers: MeasuredStairRiser[];
  partition?: MeasuredStairPartition | undefined;
  partitionProfileConfidence?: "measured-monotonic-terrain-inferred" | "derived-uncertain-terrain" | undefined;
  constructionClearanceMeters: number;
  rampPieces: MeasuredStairRampPiece[];
  sideProfiles: MeasuredStairSideProfiles;
}


export const NEW_CABELL_AUTHORED_STAIR_IDS = Object.freeze(["w879956820", "w879956822"]);

/**
 * Measured New Cabell stairs whose collision/support model must remain active
 * while their visible construction is replaced by the landmark-authored open
 * industrial flights. w879956820 is a measured switchback stair; treating its
 * switchbacks as a rejection would silently discard east circulation support.
 */
export function isNewCabellAuthoredStairId(lineId: string): boolean {
  return NEW_CABELL_AUTHORED_STAIR_IDS.includes(lineId);
}

export type MeasuredStairRejectionReason =
  | "not-a-path"
  | "non-layer-zero"
  | "structured-crossing"
  | "too-short"
  | "too-long"
  | "sharp-turn"
  | "invalid-width"
  | "invalid-geometry"
  | "authored-lawn-stair";

export interface MeasuredStairRejection {
  lineId: string;
  reason: MeasuredStairRejectionReason;
}

export interface MeasuredStairCollection {
  runs: MeasuredStairRun[];
  byLineId: Map<string, MeasuredStairRun>;
  rejections: MeasuredStairRejection[];
}

function cleanPolyline(points: readonly Vec2[]): Vec2[] {
  const clean: Vec2[] = [];
  for (const point of points) {
    const last = clean[clean.length - 1];
    if (!last || Math.hypot(point[0] - last[0], point[1] - last[1]) > 1e-7) clean.push([point[0], point[1]]);
  }
  return clean;
}

function createCenterline(points: readonly Vec2[]): Centerline | null {
  const clean = cleanPolyline(points);
  if (clean.length < 2) return null;
  const cumulative = [0];
  let length = 0;
  let maxTurn = 0;
  for (let i = 0; i < clean.length - 1; i += 1) {
    const a = clean[i]!;
    const b = clean[i + 1]!;
    length += Math.hypot(b[0] - a[0], b[1] - a[1]);
    cumulative.push(length);
  }
  if (length < 1e-7) return null;
  for (let i = 1; i < clean.length - 1; i += 1) {
    const previous = clean[i - 1]!;
    const point = clean[i]!;
    const next = clean[i + 1]!;
    const ax = point[0] - previous[0];
    const az = point[1] - previous[1];
    const bx = next[0] - point[0];
    const bz = next[1] - point[1];
    const la = Math.hypot(ax, az);
    const lb = Math.hypot(bx, bz);
    if (la < 1e-7 || lb < 1e-7) continue;
    const dot = Math.max(-1, Math.min(1, (ax * bx + az * bz) / (la * lb)));
    maxTurn = Math.max(maxTurn, Math.acos(dot));
  }
  return { points: clean, cumulative, length, maxTurn };
}

function frameAt(centerline: Centerline, station: number): CenterlineFrame {
  const clamped = Math.max(0, Math.min(centerline.length, station));
  let index = 0;
  while (index < centerline.cumulative.length - 2 && centerline.cumulative[index + 1]! < clamped) index += 1;
  const a = centerline.points[index]!;
  const b = centerline.points[index + 1]!;
  const segmentStart = centerline.cumulative[index]!;
  const segmentEnd = centerline.cumulative[index + 1]!;
  const segmentLength = Math.max(1e-7, segmentEnd - segmentStart);
  const t = (clamped - segmentStart) / segmentLength;
  let dx = (b[0] - a[0]) / segmentLength;
  let dz = (b[1] - a[1]) / segmentLength;

  const vertexIndex = clamped - segmentStart < 1e-6 ? index : segmentEnd - clamped < 1e-6 ? index + 1 : -1;
  if (vertexIndex > 0 && vertexIndex < centerline.points.length - 1) {
    const beforeA = centerline.points[vertexIndex - 1]!;
    const beforeB = centerline.points[vertexIndex]!;
    const afterB = centerline.points[vertexIndex + 1]!;
    const bax = beforeB[0] - beforeA[0];
    const baz = beforeB[1] - beforeA[1];
    const bbX = afterB[0] - beforeB[0];
    const bbZ = afterB[1] - beforeB[1];
    const la = Math.hypot(bax, baz);
    const lb = Math.hypot(bbX, bbZ);
    if (la > 1e-7 && lb > 1e-7) {
      const sx = bax / la + bbX / lb;
      const sz = baz / la + bbZ / lb;
      const sl = Math.hypot(sx, sz);
      if (sl > 1e-7) {
        dx = sx / sl;
        dz = sz / sl;
      }
    }
  }

  return {
    x: a[0] + (b[0] - a[0]) * t,
    z: a[1] + (b[1] - a[1]) * t,
    dx,
    dz,
    nx: dz,
    nz: -dx,
  };
}

function stripCorners(
  centerline: Centerline,
  stationStart: number,
  stationEnd: number,
  offsetStart: number,
  offsetEnd: number,
): Vec2[] {
  const a = frameAt(centerline, stationStart);
  const b = frameAt(centerline, stationEnd);
  return [
    [a.x + a.nx * offsetStart, a.z + a.nz * offsetStart],
    [b.x + b.nx * offsetStart, b.z + b.nz * offsetStart],
    [b.x + b.nx * offsetEnd, b.z + b.nz * offsetEnd],
    [a.x + a.nx * offsetEnd, a.z + a.nz * offsetEnd],
  ];
}

function chooseStepCount(length: number, rise: number, semanticStepCount: number | undefined): {
  count: number;
  source: "osm-step-count" | "terrain-inferred";
  adjusted: boolean;
} {
  const requiredForWalkableRise = Math.max(1, Math.ceil(rise / MEASURED_STAIR_MAX_RISER));
  if (semanticStepCount !== undefined) {
    let count = Math.max(1, Math.min(MEASURED_STAIR_MAX_COUNT, Math.round(semanticStepCount)));
    let adjusted = count !== semanticStepCount;
    if (count < requiredForWalkableRise) {
      count = requiredForWalkableRise;
      adjusted = true;
    }
    if (length / count < MEASURED_STAIR_MIN_TREAD_DEPTH * 0.55) {
      count = Math.max(requiredForWalkableRise, Math.floor(length / (MEASURED_STAIR_MIN_TREAD_DEPTH * 0.55)));
      count = Math.max(1, Math.min(MEASURED_STAIR_MAX_COUNT, count));
      adjusted = true;
    }
    return { count, source: "osm-step-count", adjusted };
  }

  const byRiser = Math.max(1, Math.round(rise / MEASURED_STAIR_TARGET_RISER), requiredForWalkableRise);
  const byTreadDepth = Math.max(1, Math.floor(length / MEASURED_STAIR_MIN_TREAD_DEPTH));
  const count = Math.max(
    requiredForWalkableRise,
    Math.min(MEASURED_STAIR_MAX_COUNT, Math.min(byRiser, byTreadDepth)),
  );
  return { count, source: "terrain-inferred", adjusted: false };
}

function inclineDiagnostics(
  semanticIncline: "up" | "down" | undefined,
  signedRise: number,
  length: number,
): Pick<MeasuredStairRun, "terrainIncline" | "inclineAgreement" | "inclineConfidence"> {
  const flat = Math.abs(signedRise) < 0.04;
  const terrainIncline: "up" | "down" | "flat" = flat ? "flat" : signedRise > 0 ? "up" : "down";
  if (semanticIncline) {
    if (terrainIncline === "flat") {
      return { terrainIncline, inclineAgreement: "indeterminate", inclineConfidence: "explicit-flat-terrain" };
    }
    const agrees = semanticIncline === terrainIncline;
    return {
      terrainIncline,
      inclineAgreement: agrees ? "agrees" : "conflicts",
      inclineConfidence: agrees ? "explicit-agrees-with-terrain" : "explicit-conflicts-with-terrain",
    };
  }
  const grade = Math.abs(signedRise) / Math.max(1e-7, length);
  const confidence = Math.abs(signedRise) >= 0.35 || grade >= 0.025
    ? "terrain-strong"
    : Math.abs(signedRise) >= 0.08
      ? "terrain-weak"
      : "terrain-flat";
  return { terrainIncline, inclineAgreement: "not-provided", inclineConfidence: confidence };
}

const preStairRuntimeInnerHeights = new WeakMap<WorldInnerTerrain, WorldInnerTerrain["heights"]>();
const preStairRuntimeControlSamplers = new WeakMap<WorldInnerTerrain, TerrainSampler>();

/**
 * The lattice-cut runtime snapshot deliberately lowers terrain below stair
 * construction. Riser allocation must still use the pre-construction terrain
 * controls, otherwise re-collecting the model after grading would feed its own
 * clearance cut back into the vertical design and become order-dependent.
 */
function preStairRuntimeControlSampler(terrain: TerrainSampler): TerrainSampler {
  const inner = terrain.terrain?.inner;
  if (!terrain.terrain || !inner) return terrain;
  const originalHeights = preStairRuntimeInnerHeights.get(inner);
  if (!originalHeights) return terrain;
  const cached = preStairRuntimeControlSamplers.get(inner);
  if (cached) return cached;
  const { measuredStairClearanceCells: _runtimeClearanceCells, ...unclampedTerrain } = terrain.terrain;
  const sampler = createTerrainSampler({
    ...unclampedTerrain,
    inner: { ...inner, heights: originalHeights },
  });
  preStairRuntimeControlSamplers.set(inner, sampler);
  return sampler;
}

function measureSideProfiles(centerline: Centerline, width: number, terrain: TerrainSampler): MeasuredStairSideProfiles {
  const divisions = Math.max(1, Math.ceil(centerline.length / SIDE_PROFILE_MAX_SPACING));
  const negative: MeasuredStairSideProfileSample[] = [];
  const positive: MeasuredStairSideProfileSample[] = [];
  for (let index = 0; index <= divisions; index += 1) {
    const station = (centerline.length * index) / divisions;
    const frame = frameAt(centerline, station);
    for (const side of [-1, 1] as const) {
      const faceOffset = side * (width / 2 + SIDE_SKIRT_THICKNESS);
      const tieOffset = side * (width / 2 + SIDE_SKIRT_THICKNESS + SIDE_SKIRT_TIE_WIDTH);
      const faceY = terrain.sampleHeight(frame.x + frame.nx * faceOffset, frame.z + frame.nz * faceOffset);
      const tieY = terrain.sampleHeight(frame.x + frame.nx * tieOffset, frame.z + frame.nz * tieOffset);
      const sample = { station, terrainY: Math.max(faceY, tieY) };
      if (side < 0) negative.push(sample);
      else positive.push(sample);
    }
  }
  return { negative, positive };
}

export function measureStairLine(line: WorldLine, terrain: TerrainSampler): MeasuredStairRun | MeasuredStairRejection | null {
  const circulation = line.circulation;
  if (circulation?.feature !== "steps") return null;
  if (line.kind !== "path") return { lineId: line.id, reason: "not-a-path" };
  if ((circulation.layer ?? 0) !== 0) return { lineId: line.id, reason: "non-layer-zero" };
  if (circulation.structure !== undefined) return { lineId: line.id, reason: "structured-crossing" };
  const centerline = createCenterline(line.points);
  if (!centerline) return { lineId: line.id, reason: "invalid-geometry" };
  if (centerline.length < MIN_RUN_LENGTH) return { lineId: line.id, reason: "too-short" };
  if (centerline.length > MAX_RUN_LENGTH) return { lineId: line.id, reason: "too-long" };
  const requiresSwitchbackPartition = centerline.maxTurn > MAX_GENTLE_TURN_RADIANS;
  if (!Number.isFinite(line.width) || line.width < 0.55 || line.width > 8) return { lineId: line.id, reason: "invalid-width" };

  const first = centerline.points[0]!;
  const last = centerline.points[centerline.points.length - 1]!;
  const controlSampler = preStairRuntimeControlSampler(terrain);
  const startY = newCabellMeasuredStairEndpointControlHeight(first[0], first[1]) ?? controlSampler.sampleHeight(first[0], first[1]);
  const endY = newCabellMeasuredStairEndpointControlHeight(last[0], last[1]) ?? controlSampler.sampleHeight(last[0], last[1]);
  const signedRise = endY - startY;
  const totalRise = Math.abs(signedRise);
  let countChoice = chooseStepCount(centerline.length, totalRise, circulation.stairs?.stepCount);
  // OSM's eighteen-step tag on the measured east switchback is inconsistent
  // with the measured six-metre terrain rise if applied to the whole centerline
  // (a 343 mm riser). Treat it as partial flight evidence rather than silently
  // manufacturing non-walkable giant steps: keep the semantic count in metadata,
  // but use the same terrain-inferred human-scale riser count the generic model
  // would have chosen without that partial tag.
  if (line.id === "w879956820" && countChoice.source === "osm-step-count" && totalRise / countChoice.count > MEASURED_STAIR_TARGET_RISER * 1.35) {
    countChoice = { ...chooseStepCount(centerline.length, totalRise, undefined), adjusted: true };
  }
  let partition: MeasuredStairPartition | undefined;
  if (requiresSwitchbackPartition) {
    const compiled = compileMeasuredStairPartition({
      points: centerline.points,
      width: line.width,
      startY,
      endY,
      vertexElevations: centerline.points.map((point) => controlSampler.sampleHeight(point[0], point[1])),
      preferredTotalRisers: circulation.stairs?.stepCount !== undefined ? countChoice.count : undefined,
      maxRisers: MEASURED_STAIR_MAX_COUNT,
    });
    if (typeof compiled === "string") return { lineId: line.id, reason: "sharp-turn" };
    partition = compiled;
    countChoice = {
      count: compiled.totalRisers,
      source: "terrain-inferred",
      adjusted: circulation.stairs?.stepCount !== undefined && circulation.stairs.stepCount !== compiled.totalRisers,
    };
  }
  const stepCount = countChoice.count;
  const treadDepth = centerline.length / stepCount;
  const forwardAscends = signedRise >= 0;
  const lowEnd = Math.abs(signedRise) < 1e-8 ? "level" : signedRise > 0 ? "start" : "end";
  const halfWidth = line.width / 2;
  const integratedRamp = circulation.stairs?.ramp === "yes" && line.width >= 1.35;
  const rampWidth = integratedRamp ? Math.min(INTEGRATED_RAMP_WIDTH, line.width * 0.32) : 0;
  const treadWidth = line.width - rampWidth;
  const treadOffsetStart = -halfWidth;
  const treadOffsetEnd = halfWidth - rampWidth;
  const treads: MeasuredStairTread[] = [];

  if (!partition) for (let index = 0; index < stepCount; index += 1) {
    let stationStart: number;
    let stationEnd: number;
    let lowerY: number;
    let topY: number;
    const cellStart = forwardAscends ? index * treadDepth : centerline.length - (index + 1) * treadDepth;
    const cellEnd = forwardAscends ? (index + 1) * treadDepth : centerline.length - index * treadDepth;
    // New Cabell's outdoor flights have roughly one-metre horizontal tread
    // pitches. Leave a narrow 70 mm daylight joint between those deep metal
    // treads so the side elevation reads as open industrial construction rather
    // than a continuous solid ramp. The joint is small enough that the player
    // remains supported by the visible tread or the close terrain visible
    // through the joint; no hidden collision plate is introduced.
    const openTreadJoint = isNewCabellAuthoredStairId(line.id) ? 0.07 : 0;
    stationStart = cellStart + (index > 0 ? openTreadJoint / 2 : 0);
    stationEnd = cellEnd - (index < stepCount - 1 ? openTreadJoint / 2 : 0);
    if (forwardAscends) {
      lowerY = startY + (signedRise * index) / stepCount;
      topY = startY + (signedRise * (index + 1)) / stepCount;
    } else {
      lowerY = endY + (totalRise * index) / stepCount;
      topY = endY + (totalRise * (index + 1)) / stepCount;
    }
    const riserStation = forwardAscends ? stationStart : stationEnd;
    const riserFrame = frameAt(centerline, riserStation);
    const points = stripCorners(centerline, stationStart, stationEnd, treadOffsetStart, treadOffsetEnd);
    const [centerX, centerZ] = polygonCentroid(points);
    const downhillSign = forwardAscends ? -1 : 1;
    treads.push({
      index,
      points,
      centerX,
      centerZ,
      stationStart,
      stationEnd,
      riserStation,
      lowerY,
      topY,
      downhillX: riserFrame.dx * downhillSign,
      downhillZ: riserFrame.dz * downhillSign,
    });
  }

  if (partition) {
    treads.length = 0;
    for (const [index, cell] of partition.supportCells.entries()) {
      const riserStation = forwardAscends ? cell.stationStart : cell.stationEnd;
      const riserFrame = frameAt(centerline, riserStation);
      const downhillSign = forwardAscends ? -1 : 1;
      treads.push({
        index,
        points: cell.points,
        centerX: cell.centerX,
        centerZ: cell.centerZ,
        stationStart: cell.stationStart,
        stationEnd: cell.stationEnd,
        riserStation,
        lowerY: cell.topY - partition.riserHeightMeters,
        topY: cell.topY,
        downhillX: riserFrame.dx * downhillSign,
        downhillZ: riserFrame.dz * downhillSign,
      });
    }
  }

  const supportCells: MeasuredStairSupportCell[] = partition
    ? partition.supportCells
    : treads.map((tread) => ({
      id: `tread-${tread.index}`,
      index: tread.index,
      kind: "flight-tread" as const,
      points: tread.points,
      centerX: tread.centerX,
      centerZ: tread.centerZ,
      stationStart: tread.stationStart,
      stationEnd: tread.stationEnd,
      topY: tread.topY,
      evidence: "measured-xy-derived-flight-partition" as const,
      designedVerticalOverlap: false as const,
    }));

  const rampPieces: MeasuredStairRampPiece[] = [];
  if (integratedRamp) {
    const rampOffsetStart = treadOffsetEnd;
    const rampOffsetEnd = halfWidth;
    for (let segment = 0; segment < centerline.points.length - 1; segment += 1) {
      const segmentStart = centerline.cumulative[segment]!;
      const segmentEnd = centerline.cumulative[segment + 1]!;
      const divisions = Math.max(1, Math.ceil((segmentEnd - segmentStart) / RAMP_PIECE_LENGTH));
      for (let division = 0; division < divisions; division += 1) {
        const s0 = segmentStart + ((segmentEnd - segmentStart) * division) / divisions;
        const s1 = segmentStart + ((segmentEnd - segmentStart) * (division + 1)) / divisions;
        const points = stripCorners(centerline, s0, s1, rampOffsetStart, rampOffsetEnd);
        const a = frameAt(centerline, s0);
        const b = frameAt(centerline, s1);
        const axisX = b.x - a.x;
        const axisZ = b.z - a.z;
        const axisLength = Math.hypot(axisX, axisZ);
        if (axisLength < 1e-6) continue;
        const [centerX, centerZ] = polygonCentroid(points);
        rampPieces.push({
          points,
          centerX,
          centerZ,
          startCenterX: a.x,
          startCenterZ: a.z,
          axisX,
          axisZ,
          axisLength,
          startY: startY + signedRise * (s0 / centerline.length),
          endY: startY + signedRise * (s1 / centerline.length),
        });
      }
    }
  }

  return {
    lineId: line.id,
    centerline: centerline.points,
    width: line.width,
    treadWidth,
    rampWidth,
    length: centerline.length,
    startY,
    endY,
    signedRise,
    totalRise,
    forwardAscends,
    lowEnd,
    stepCount,
    semanticStepCount: circulation.stairs?.stepCount,
    stepCountAdjusted: countChoice.adjusted,
    stepCountSource: countChoice.source,
    riserHeight: partition?.riserHeightMeters ?? totalRise / stepCount,
    treadDepth,
    semanticIncline: circulation.stairs?.incline,
    ...inclineDiagnostics(circulation.stairs?.incline, signedRise, centerline.length),
    surface: circulation.surface,
    covered: circulation.covered,
    layer: circulation.layer,
    explicitWidth: circulation.explicitWidth,
    handrail: circulation.stairs?.handrail,
    ramp: circulation.stairs?.ramp,
    rampSideConfidence: integratedRamp ? "unencoded-side-assumed" : undefined,
    treads,
    supportCells,
    landings: partition?.landings ?? [],
    flights: partition?.flights ?? [],
    risers: partition?.risers ?? [],
    partition,
    partitionProfileConfidence: partition?.profileConfidence,
    constructionClearanceMeters: partition ? (line.circulation?.surface === "paving-stones" ? 0.18 : 0.22) : 0.32,
    rampPieces,
    sideProfiles: measureSideProfiles(centerline, line.width, terrain),
  };
}

function authoredLawnStairIds(world: WorldSnapshot, terrain: TerrainSampler): Set<string> {
  const ids = new Set<string>();
  const axis = lawnAxis(world);
  const section = buildLawnSection(world, terrain);
  if (!axis || !section) return ids;
  const lineById = new Map(world.lines.map((line) => [line.id, line]));
  for (const edge of section.terraceEdges) {
    for (const gap of edge.gaps) {
      if (lineById.get(gap.sourceId)?.circulation?.feature === "steps") ids.add(gap.sourceId);
    }
  }
  const stairMinT = ROTUNDA_STAIR.startT - 0.35;
  const stairMaxT = ROTUNDA_STAIR.startT + ROTUNDA_STAIR.depth + 0.35;
  const stairHalfWidth = ROTUNDA_STAIR.width / 2 + 0.45;
  for (const line of world.lines) {
    if (line.circulation?.feature !== "steps" || ids.has(line.id)) continue;
    let overlaps = false;
    for (const point of line.points) {
      const coords = axisCoords(axis, point[0], point[1]);
      if (coords.t >= stairMinT && coords.t <= stairMaxT && Math.abs(coords.l) <= stairHalfWidth) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) ids.add(line.id);
  }
  return ids;
}

export function collectMeasuredStairRuns(world: WorldSnapshot, terrain: TerrainSampler): MeasuredStairCollection {
  const authored = authoredLawnStairIds(world, terrain);
  const runs: MeasuredStairRun[] = [];
  const rejections: MeasuredStairRejection[] = [];
  for (const line of world.lines) {
    if (authored.has(line.id)) {
      rejections.push({ lineId: line.id, reason: "authored-lawn-stair" });
      continue;
    }
    const measured = measureStairLine(line, terrain);
    if (!measured) continue;
    if ("reason" in measured) rejections.push(measured);
    else runs.push(measured);
  }
  return {
    runs,
    byLineId: new Map(runs.map((run) => [run.lineId, run])),
    rejections,
  };
}

export function sampleMeasuredStairRampHeight(piece: MeasuredStairRampPiece, x: number, z: number): number {
  const lengthSquared = Math.max(1e-8, piece.axisLength * piece.axisLength);
  const t = Math.max(0, Math.min(1, ((x - piece.startCenterX) * piece.axisX + (z - piece.startCenterZ) * piece.axisZ) / lengthSquared));
  return piece.startY + (piece.endY - piece.startY) * t;
}

function surfaceColor(surface: WorldLineSurface | undefined): number {
  switch (surface) {
    case "concrete":
      return CONCRETE;
    case "paving-stones":
    case "paved":
      return PLAZA;
    case "brick":
      return BRICK;
    case "wood":
      return WOOD_AREA;
    case "metal":
      return STONE;
    default:
      return PATH;
  }
}

function pushColoredQuad(
  sinkFor: SinkResolver,
  cx: number,
  cz: number,
  a: readonly number[],
  b: readonly number[],
  c: readonly number[],
  d: readonly number[],
  normal: readonly [number, number, number],
  hex: number,
  tint: number,
): void {
  const [r, g, bl] = colorRGB(hex);
  pushQuad(
    sinkFor(cx, cz),
    a[0]!, a[1]!, a[2]!,
    b[0]!, b[1]!, b[2]!,
    c[0]!, c[1]!, c[2]!,
    d[0]!, d[1]!, d[2]!,
    normal[0], normal[1], normal[2],
    r * tint,
    g * tint,
    bl * tint,
  );
}

function pushColoredTri(
  sinkFor: SinkResolver,
  cx: number,
  cz: number,
  a: readonly number[],
  b: readonly number[],
  c: readonly number[],
  normal: readonly [number, number, number],
  hex: number,
  tint: number,
): void {
  const [r, g, bl] = colorRGB(hex);
  const abx = b[0]! - a[0]!;
  const aby = b[1]! - a[1]!;
  const abz = b[2]! - a[2]!;
  const acx = c[0]! - a[0]!;
  const acy = c[1]! - a[1]!;
  const acz = c[2]! - a[2]!;
  const geometricX = aby * acz - abz * acy;
  const geometricY = abz * acx - abx * acz;
  const geometricZ = abx * acy - aby * acx;
  const facesNormal = geometricX * normal[0] + geometricY * normal[1] + geometricZ * normal[2] >= 0;
  const middle = facesNormal ? b : c;
  const last = facesNormal ? c : b;
  pushTri(
    sinkFor(cx, cz),
    a[0]!, a[1]!, a[2]!,
    middle[0]!, middle[1]!, middle[2]!,
    last[0]!, last[1]!, last[2]!,
    normal[0], normal[1], normal[2],
    r * tint,
    g * tint,
    bl * tint,
  );
}

interface SkirtProfilePoint {
  station: number;
  x: number;
  z: number;
  topY: number;
  bottomY: number;
}

function buildSkirtProfilePoints(run: MeasuredStairRun, centerline: Centerline, profile: MeasuredStairSideProfileSample[]): SkirtProfilePoint[] {
  const structuralDepth = Math.max(SIDE_SKIRT_MIN_DEPTH, run.riserHeight * 1.5);
  return profile.map((sample) => {
    const frame = frameAt(centerline, sample.station);
    const chord = run.startY + run.signedRise * (sample.station / centerline.length);
    const closedTop = chord + run.riserHeight * 0.5 + SIDE_SKIRT_TOP_LIFT;
    return {
      station: sample.station,
      x: frame.x,
      z: frame.z,
      topY: Math.max(closedTop, sample.terrainY + SIDE_SKIRT_TIE_LIFT),
      bottomY: Math.min(chord - structuralDepth, sample.terrainY - SIDE_SKIRT_EMBED_DEPTH),
    };
  });
}

function canMergeSkirtRange(points: SkirtProfilePoint[], startIndex: number, endIndex: number): boolean {
  const start = points[startIndex]!;
  const end = points[endIndex]!;
  const span = end.station - start.station;
  if (span < 1e-7) return false;
  for (let index = startIndex + 1; index < endIndex; index += 1) {
    const point = points[index]!;
    const t = (point.station - start.station) / span;
    const x = start.x + (end.x - start.x) * t;
    const z = start.z + (end.z - start.z) * t;
    const topY = start.topY + (end.topY - start.topY) * t;
    const bottomY = start.bottomY + (end.bottomY - start.bottomY) * t;
    if (Math.hypot(point.x - x, point.z - z) > 0.025) return false;
    if (Math.abs(point.topY - topY) > 0.012) return false;
    if (Math.abs(point.bottomY - bottomY) > 0.05) return false;
  }
  return true;
}

function simplifySkirtProfile(points: SkirtProfilePoint[]): SkirtProfilePoint[] {
  if (points.length <= 2) return points;
  const simplified: SkirtProfilePoint[] = [points[0]!];
  let anchorIndex = 0;
  for (let candidateIndex = 2; candidateIndex < points.length; candidateIndex += 1) {
    if (canMergeSkirtRange(points, anchorIndex, candidateIndex)) continue;
    simplified.push(points[candidateIndex - 1]!);
    anchorIndex = candidateIndex - 1;
  }
  if (simplified[simplified.length - 1] !== points[points.length - 1]) simplified.push(points[points.length - 1]!);
  return simplified;
}

function pushStringers(run: MeasuredStairRun, centerline: Centerline, hex: number, sinkFor: SinkResolver): void {
  const halfWidth = run.width / 2;
  for (const [side, profile] of [[-1, run.sideProfiles.negative], [1, run.sideProfiles.positive]] as const) {
    const skirtPoints = simplifySkirtProfile(buildSkirtProfilePoints(run, centerline, profile));
    for (let index = 0; index < skirtPoints.length - 1; index += 1) {
      const sample0 = skirtPoints[index]!;
      const sample1 = skirtPoints[index + 1]!;
      const f0 = frameAt(centerline, sample0.station);
      const f1 = frameAt(centerline, sample1.station);
      const top0 = sample0.topY;
      const top1 = sample1.topY;
      const bottom0 = sample0.bottomY;
      const bottom1 = sample1.bottomY;
      const innerOffset = side * (halfWidth + 0.004);
      const outerOffset = side * (halfWidth + SIDE_SKIRT_THICKNESS);
      const inner0x = f0.x + f0.nx * innerOffset;
      const inner0z = f0.z + f0.nz * innerOffset;
      const inner1x = f1.x + f1.nx * innerOffset;
      const inner1z = f1.z + f1.nz * innerOffset;
      const outer0x = f0.x + f0.nx * outerOffset;
      const outer0z = f0.z + f0.nz * outerOffset;
      const outer1x = f1.x + f1.nx * outerOffset;
      const outer1z = f1.z + f1.nz * outerOffset;
      let outwardX = ((f0.nx + f1.nx) * 0.5) * side;
      let outwardZ = ((f0.nz + f1.nz) * 0.5) * side;
      const outwardLength = Math.hypot(outwardX, outwardZ);
      if (outwardLength > 1e-7) {
        outwardX /= outwardLength;
        outwardZ /= outwardLength;
      } else {
        outwardX = f0.nx * side;
        outwardZ = f0.nz * side;
      }
      const centerX = (inner0x + inner1x + outer0x + outer1x) / 4;
      const centerZ = (inner0z + inner1z + outer0z + outer1z) / 4;
      pushColoredQuad(
        sinkFor,
        centerX,
        centerZ,
        [inner0x, top0, inner0z],
        [inner1x, top1, inner1z],
        [outer1x, top1, outer1z],
        [outer0x, top0, outer0z],
        [0, 1, 0],
        hex,
        0.96,
      );
      pushColoredQuad(
        sinkFor,
        centerX,
        centerZ,
        [outer0x, bottom0, outer0z],
        [outer1x, bottom1, outer1z],
        [outer1x, top1, outer1z],
        [outer0x, top0, outer0z],
        [outwardX, 0, outwardZ],
        hex,
        0.82,
      );
    }
  }
}


function smoothstepUnit(value: number): number {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function measuredStairConstructionSupportY(run: MeasuredStairRun, centerline: Centerline, x: number, z: number, station: number): number {
  if (run.partition) {
    // Inside a canonical cell the exact flat walking plate controls clearance.
    // In the narrow feather outside it, use the piecewise stepped profile along
    // chainage; neither fallback is the old straight endpoint chord.
    return measuredPartitionSupportHeightAtXY(run.partition, x, z)
      ?? measuredPartitionSupportHeightAtStation(run.partition, station)
      ?? run.startY + run.signedRise * (station / Math.max(1e-7, centerline.length));
  }
  return run.startY + run.signedRise * (station / Math.max(1e-7, centerline.length));
}

function measuredStairClearanceTargetY(run: MeasuredStairRun, centerline: Centerline, x: number, z: number, station: number): number {
  const supportY = measuredStairConstructionSupportY(run, centerline, x, z, station);
  const structuralTarget = supportY - run.constructionClearanceMeters;
  // At the measured endpoints the outside ground is the landing contact at
  // startY/endY, not structural underside clearance. Blend that contact only
  // over the narrow end feather; interior cells still use the lower envelope.
  const endFeatherMeters = 0.55;
  const endDistance = Math.min(station, centerline.length - station);
  const contactWeight = 1 - smoothstepUnit(endDistance / endFeatherMeters);
  if (contactWeight <= 0) return structuralTarget;
  const boundaryY = station <= centerline.length - station ? run.startY : run.endY;
  return structuralTarget + (boundaryY - structuralTarget) * contactWeight;
}

function projectPointToCenterline(centerline: Centerline, x: number, z: number): { station: number; lateral: number } | null {
  let best: { station: number; lateral: number } | null = null;
  for (let i = 0; i < centerline.points.length - 1; i += 1) {
    const a = centerline.points[i]!;
    const b = centerline.points[i + 1]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const lengthSq = dx * dx + dz * dz;
    if (lengthSq < 1e-8) continue;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / lengthSq));
    const px = a[0] + dx * t;
    const pz = a[1] + dz * t;
    const lateral = Math.hypot(x - px, z - pz);
    if (!best || lateral < best.lateral) {
      best = { station: centerline.cumulative[i]! + Math.sqrt(lengthSq) * t, lateral };
    }
  }
  return best;
}

interface MutableGridInfluence {
  index: number;
  weight: number;
}

function mutableGridCellInfluences(grid: WorldInnerTerrain, x: number, z: number): MutableGridInfluence[] {
  const fx = (x - grid.originX) / grid.cellSize;
  const fz = (z - grid.originZ) / grid.cellSize;
  const gx = Math.min(Math.max(fx, 0), grid.cols - 1);
  const gz = Math.min(Math.max(fz, 0), grid.rows - 1);
  const x0 = grid.cols === 1 ? 0 : Math.min(Math.floor(gx), grid.cols - 2);
  const z0 = grid.rows === 1 ? 0 : Math.min(Math.floor(gz), grid.rows - 2);
  const x1 = Math.min(x0 + 1, grid.cols - 1);
  const z1 = Math.min(z0 + 1, grid.rows - 1);
  const tx = grid.cols === 1 ? 0 : gx - x0;
  const tz = grid.rows === 1 ? 0 : gz - z0;
  const row0 = z0 * grid.cols;
  const row1 = z1 * grid.cols;
  if (tx + tz <= 1) {
    return [
      { index: row0 + x0, weight: 1 - tx - tz },
      { index: row0 + x1, weight: tx },
      { index: row1 + x0, weight: tz },
    ];
  }
  return [
    { index: row1 + x1, weight: tx + tz - 1 },
    { index: row1 + x0, weight: 1 - tx },
    { index: row0 + x1, weight: 1 - tz },
  ];
}

function sampleMutableGridHeight(grid: WorldInnerTerrain, heights: ArrayLike<number>, x: number, z: number): number {
  let height = 0;
  for (const influence of mutableGridCellInfluences(grid, x, z)) {
    height += (heights[influence.index] ?? 0) * influence.weight;
  }
  return height;
}

/**
 * Returns a copy of the terrain with the fine inner lattice locally cut down
 * where measured stair structures replace bare earth. The lidar grid records
 * the pre-construction ground surface; rendering it unchanged lets triangular
 * soil wedges pass through the straight structural stair chord. Only excess
 * terrain is lowered, endpoints and the surrounding lattice feather back to
 * the measured surface, and collision consumes the same adjusted snapshot so
 * the visible grading and walkable ground remain one authoritative surface.
 */
export function gradeTerrainForMeasuredStairs(world: WorldSnapshot): WorldSnapshot {
  const terrainData = world.terrain;
  const inner = terrainData?.inner;
  if (!terrainData || !inner) return world;
  const baseTerrain: WorldSnapshot = { ...world, terrain: { ...terrainData, inner: { ...inner } } };
  const baseSampler = createTerrainSampler(terrainData);
  const runs = collectMeasuredStairRuns(baseTerrain, baseSampler).runs;
  if (runs.length === 0) return world;

  const featherMeters = 0.9;
  const endFeatherMeters = 0.55;
  const maxCutMeters = 1.25;
  const runInfos = runs.flatMap((run) => {
    const centerline = createCenterline(run.centerline);
    if (!centerline) return [];
    const xs = run.centerline.map((point) => point[0]);
    const zs = run.centerline.map((point) => point[1]);
    const pad = run.width / 2 + featherMeters + endFeatherMeters + 0.3;
    return [{ run, centerline, minX: Math.min(...xs) - pad, maxX: Math.max(...xs) + pad, minZ: Math.min(...zs) - pad, maxZ: Math.max(...zs) + pad }];
  });
  // Legacy straight-stair chains historically preserved exact endpoint lattice
  // contact. Analytic switchback partitions are exempt because their canonical
  // closed cells/risers own the endpoint transition and retaining those coarse
  // nodes lets terrain bleed through the first/last walking plate.
  const protectedEndpointIndices = new Set<number>();
  for (const { run, centerline } of runInfos) {
    if (run.partition) continue;
    for (const endpointStation of [0, centerline.length]) {
      const endpointFrame = frameAt(centerline, endpointStation);
      for (const influence of mutableGridCellInfluences(inner, endpointFrame.x, endpointFrame.z)) {
        protectedEndpointIndices.add(influence.index);
      }
    }
  }
  const heights = inner.heights.slice();
  let changed = false;
  for (const { run, centerline, minX, maxX, minZ, maxZ } of runInfos) {
    const gx0 = Math.max(0, Math.floor((minX - inner.originX) / inner.cellSize));
    const gx1 = Math.min(inner.cols - 1, Math.ceil((maxX - inner.originX) / inner.cellSize));
    const gz0 = Math.max(0, Math.floor((minZ - inner.originZ) / inner.cellSize));
    const gz1 = Math.min(inner.rows - 1, Math.ceil((maxZ - inner.originZ) / inner.cellSize));
    for (let gz = gz0; gz <= gz1; gz += 1) {
      for (let gx = gx0; gx <= gx1; gx += 1) {
        const x = inner.originX + gx * inner.cellSize;
        const z = inner.originZ + gz * inner.cellSize;
        const projection = projectPointToCenterline(centerline, x, z);
        if (!projection || projection.station < -endFeatherMeters || projection.station > centerline.length + endFeatherMeters) continue;
        const halfWidth = run.width / 2 + 0.45;
        const lateralWeight = 1 - smoothstepUnit((projection.lateral - halfWidth) / featherMeters);
        if (lateralWeight <= 0) continue;
        // End feathering belongs outside the measured stair footprint. Inside
        // the first/last support cell the closed riser construction is already
        // the vertical transition, so retaining the old zero-weight endpoint
        // chord let lidar ground bleed millimetres through the walking plate.
        const endDistance = projection.station < 0
          ? -projection.station
          : projection.station > centerline.length
            ? projection.station - centerline.length
            : 0;
        const endWeight = smoothstepUnit((endDistance + 0.05) / endFeatherMeters);
        if (endWeight <= 0) continue;
        const station = Math.max(0, Math.min(centerline.length, projection.station));
        const targetY = measuredStairClearanceTargetY(run, centerline, x, z, station);
        const index = gz * inner.cols + gx;
        if (protectedEndpointIndices.has(index)) continue;
        const unconstrainedDrop = ((heights[index] ?? 0) - targetY) * lateralWeight * endWeight;
        const existingCut = (inner.heights[index] ?? 0) - (heights[index] ?? 0);
        const drop = Math.min(unconstrainedDrop, Math.max(0, maxCutMeters - existingCut));
        if (drop > 0.002) {
          heights[index] = (heights[index] ?? 0) - drop;
          changed = true;
        }
      }
    }
  }

  for (const { run, centerline } of runInfos) {
    const sampleSpacing = Math.max(0.35, inner.cellSize * 0.3);
    const divisions = Math.max(2, Math.ceil(centerline.length / sampleSpacing));
    const lateralOffsets = [0, run.width / 2 + SIDE_SKIRT_THICKNESS, -(run.width / 2 + SIDE_SKIRT_THICKNESS)];
    for (let division = 0; division <= divisions; division += 1) {
      const station = (centerline.length * division) / divisions;
      const endWeight = 1;
      if (endWeight <= 0) continue;
      const frame = frameAt(centerline, station);
      for (const lateral of lateralOffsets) {
        const x = frame.x + frame.nx * lateral;
        const z = frame.z + frame.nz * lateral;
        const targetY = measuredStairClearanceTargetY(run, centerline, x, z, station);
        if (
          x < inner.originX + 1e-7 ||
          x > inner.originX + (inner.cols - 1) * inner.cellSize - 1e-7 ||
          z < inner.originZ + 1e-7 ||
          z > inner.originZ + (inner.rows - 1) * inner.cellSize - 1e-7
        ) {
          continue;
        }
        const excess = (sampleMutableGridHeight(inner, heights, x, z) - targetY) * endWeight;
        if (excess <= 0.002) continue;
        const allInfluences = mutableGridCellInfluences(inner, x, z);
        const influences = allInfluences.filter((influence) => !protectedEndpointIndices.has(influence.index));
        const adjustableWeight = influences.reduce((sum, influence) => sum + influence.weight, 0);
        if (adjustableWeight < 0.45) continue;
        const weightSquared = influences.reduce((sum, influence) => sum + influence.weight * influence.weight, 0);
        if (weightSquared < 1e-7) continue;
        for (const influence of influences) {
          if (influence.weight <= 0) continue;
          const unconstrainedDrop = (excess * influence.weight) / weightSquared;
          const existingCut = (inner.heights[influence.index] ?? 0) - (heights[influence.index] ?? 0);
          const drop = Math.min(unconstrainedDrop, Math.max(0, maxCutMeters - existingCut));
          if (drop > 0.002) {
            heights[influence.index] = (heights[influence.index] ?? 0) - drop;
            changed = true;
          }
        }
      }
    }
  }
  const clearanceCells = runs.flatMap((run) => run.partition
    ? run.supportCells.map((cell) => ({
        points: cell.points,
        maxY: cell.topY - run.constructionClearanceMeters,
      }))
    : []);
  const endpointContacts = runs.flatMap((run) => {
    if (!run.partition) return [];
    const centerline = createCenterline(run.centerline);
    if (!centerline) return [];
    const startFrame = frameAt(centerline, 0);
    const endFrame = frameAt(centerline, centerline.length);
    return [
      {
        x: run.centerline[0]![0],
        z: run.centerline[0]![1],
        y: run.startY,
        outwardX: -startFrame.dx,
        outwardZ: -startFrame.dz,
        radius: 0.46,
      },
      {
        x: run.centerline[run.centerline.length - 1]![0],
        z: run.centerline[run.centerline.length - 1]![1],
        y: run.endY,
        outwardX: endFrame.dx,
        outwardZ: endFrame.dz,
        radius: 0.46,
      },
    ];
  });
  if (!changed && clearanceCells.length === 0) return world;
  const gradedInner: WorldInnerTerrain = {
    ...inner,
    heights,
  };
  preStairRuntimeInnerHeights.set(gradedInner, inner.heights);
  return {
    ...world,
    terrain: {
      ...terrainData,
      inner: gradedInner,
      measuredStairClearanceCells: clearanceCells,
      measuredStairEndpointContacts: endpointContacts,
    },
  };
}


function measuredStairSideTerrainY(run: MeasuredStairRun, side: -1 | 1, station: number): number | null {
  const profile = side < 0 ? run.sideProfiles.negative : run.sideProfiles.positive;
  if (profile.length === 0) return null;
  if (station <= profile[0]!.station) return profile[0]!.terrainY;
  const last = profile[profile.length - 1]!;
  if (station >= last.station) return last.terrainY;
  for (let index = 0; index < profile.length - 1; index += 1) {
    const a = profile[index]!;
    const b = profile[index + 1]!;
    if (station > b.station) continue;
    const span = Math.max(1e-7, b.station - a.station);
    const t = (station - a.station) / span;
    return a.terrainY + (b.terrainY - a.terrainY) * t;
  }
  return last.terrainY;
}

function measuredStairLowestSideTerrainY(run: MeasuredStairRun, station: number): number | null {
  const negative = measuredStairSideTerrainY(run, -1, station);
  const positive = measuredStairSideTerrainY(run, 1, station);
  if (negative === null) return positive;
  if (positive === null) return negative;
  return Math.min(negative, positive);
}

function measuredFlightWalkingEdgeHeight(flight: MeasuredStairFlight, atStart: boolean): number {
  if (flight.riserCount >= 2) {
    return atStart
      ? flight.startY + (flight.endY - flight.startY) / flight.riserCount
      : flight.endY;
  }
  if (flight.riserCount === 1) return Math.min(flight.startY, flight.endY);
  return flight.startY;
}

function measuredFlightTrimmedSideEndpoints(
  flight: MeasuredStairFlight,
  segmentStart: Vec2,
  side: -1 | 1,
): { start: Vec2; end: Vec2 } | null {
  const normalX = flight.tangentZ;
  const normalZ = -flight.tangentX;
  const sidePoints = flight.points.flatMap((point) => {
    const dx = point[0] - segmentStart[0];
    const dz = point[1] - segmentStart[1];
    const station = dx * flight.tangentX + dz * flight.tangentZ;
    const lateral = dx * normalX + dz * normalZ;
    return lateral * side > 0.05 ? [{ point, station }] : [];
  });
  if (sidePoints.length < 2) return null;
  const minStation = Math.min(...sidePoints.map((sample) => sample.station));
  const maxStation = Math.max(...sidePoints.map((sample) => sample.station));
  const averageAt = (station: number): Vec2 | null => {
    const matches = sidePoints.filter((sample) => Math.abs(sample.station - station) <= 0.002);
    if (matches.length === 0) return null;
    return [
      matches.reduce((sum, sample) => sum + sample.point[0], 0) / matches.length,
      matches.reduce((sum, sample) => sum + sample.point[1], 0) / matches.length,
    ];
  };
  const start = averageAt(minStation);
  const end = averageAt(maxStation);
  return start && end ? { start, end } : null;
}

function measuredFlightTrimmedEndEdge(
  flight: MeasuredStairFlight,
  segmentStart: Vec2,
  atStart: boolean,
): { start: Vec2; end: Vec2 } | null {
  const normalX = flight.tangentZ;
  const normalZ = -flight.tangentX;
  const samples = flight.points.map((point) => {
    const dx = point[0] - segmentStart[0];
    const dz = point[1] - segmentStart[1];
    return {
      point,
      station: dx * flight.tangentX + dz * flight.tangentZ,
      lateral: dx * normalX + dz * normalZ,
    };
  });
  const station = atStart ? Math.min(...samples.map((sample) => sample.station)) : Math.max(...samples.map((sample) => sample.station));
  const matches = samples.filter((sample) => Math.abs(sample.station - station) <= 0.002);
  const averageSide = (side: -1 | 1): Vec2 | null => {
    const sideMatches = matches.filter((sample) => sample.lateral * side > 0);
    if (sideMatches.length === 0) return null;
    return [
      sideMatches.reduce((sum, sample) => sum + sample.point[0], 0) / sideMatches.length,
      sideMatches.reduce((sum, sample) => sum + sample.point[1], 0) / sideMatches.length,
    ];
  };
  const negative = averageSide(-1);
  const positive = averageSide(1);
  return negative && positive ? { start: negative, end: positive } : null;
}

function edgeEndpointsAlmostEqual(a0: Vec2, a1: Vec2, b0: Vec2, b1: Vec2): boolean {
  const distance = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  return Math.max(distance(a0, b0), distance(a1, b1)) < 0.0002 || Math.max(distance(a0, b1), distance(a1, b0)) < 0.0002;
}

function cellEdgeIsShared(cell: MeasuredStairSupportCell, edgeStart: Vec2, edgeEnd: Vec2, cells: readonly MeasuredStairSupportCell[]): boolean {
  for (const other of cells) {
    if (other === cell) continue;
    for (let index = 0; index < other.points.length; index += 1) {
      if (edgeEndpointsAlmostEqual(edgeStart, edgeEnd, other.points[index]!, other.points[(index + 1) % other.points.length]!)) return true;
    }
  }
  return false;
}

/** Emits absolute-elevation stair geometry. Callers must not terrain-displace these vertices again. */
export function pushMeasuredStairRun(run: MeasuredStairRun, sinkFor: SinkResolver): void {
  const color = surfaceColor(run.surface);
  const centerline = createCenterline(run.centerline);
  if (!centerline) return;
  if (run.partition) {
    // Analytic switchbacks emit exactly the canonical horizontal support cells
    // used by collision. Vertical riser/cheek planes are construction closure,
    // never additional walking surfaces or hidden support plates.
    for (const cell of run.supportCells) {
      if (cell.points.length !== 4) continue;
      const tint = cell.kind === "switchback-landing" ? 1.015 : cell.index % 2 === 0 ? 0.985 : 1;
      pushColoredQuad(
        sinkFor,
        cell.centerX,
        cell.centerZ,
        [cell.points[0]![0], cell.topY, cell.points[0]![1]],
        [cell.points[1]![0], cell.topY, cell.points[1]![1]],
        [cell.points[2]![0], cell.topY, cell.points[2]![1]],
        [cell.points[3]![0], cell.topY, cell.points[3]![1]],
        [0, 1, 0],
        color,
        tint,
      );
    }
    for (const riser of run.risers) {
      pushColoredQuad(
        sinkFor,
        (riser.edgeStart[0] + riser.edgeEnd[0]) / 2,
        (riser.edgeStart[1] + riser.edgeEnd[1]) / 2,
        [riser.edgeStart[0], riser.lowerY, riser.edgeStart[1]],
        [riser.edgeEnd[0], riser.lowerY, riser.edgeEnd[1]],
        [riser.edgeEnd[0], riser.upperY, riser.edgeEnd[1]],
        [riser.edgeStart[0], riser.upperY, riser.edgeStart[1]],
        [riser.downhillX, 0, riser.downhillZ],
        color,
        0.9,
      );
    }

    // Closed mineral construction needs a readable edge thickness at eye level.
    // The depth is deliberately much greater than the terrain-clearance skin so
    // the outer silhouette reads as retained stone/concrete mass rather than a
    // paper-thin floating plate. It remains a vertical cheek only: no added
    // walking surface, no Boolean clipping, and no hidden support ownership.
    const fasciaDepth = Math.min(0.78, Math.max(0.58, run.constructionClearanceMeters + 0.42));

    // Flat landings are the corners of the switchback mass. Close only their
    // exposed perimeter edges; edges already shared with an adjoining canonical
    // walking cell are owned by that adjacency/riser and would otherwise z-fight.
    for (const cell of run.supportCells) {
      if (cell.kind !== "switchback-landing") continue;
      for (let edgeIndex = 0; edgeIndex < cell.points.length; edgeIndex += 1) {
        const edgeStart = cell.points[edgeIndex]!;
        const edgeEnd = cell.points[(edgeIndex + 1) % cell.points.length]!;
        if (cellEdgeIsShared(cell, edgeStart, edgeEnd, run.supportCells)) continue;
        const ex = edgeEnd[0] - edgeStart[0];
        const ez = edgeEnd[1] - edgeStart[1];
        const mx = (edgeStart[0] + edgeEnd[0]) / 2;
        const mz = (edgeStart[1] + edgeEnd[1]) / 2;
        let outwardX = ez;
        let outwardZ = -ex;
        const outwardLength = Math.hypot(outwardX, outwardZ);
        if (outwardLength < 1e-7) continue;
        outwardX /= outwardLength;
        outwardZ /= outwardLength;
        if ((mx - cell.centerX) * outwardX + (mz - cell.centerZ) * outwardZ < 0) {
          outwardX = -outwardX;
          outwardZ = -outwardZ;
        }
        const landingStation = (cell.stationStart + cell.stationEnd) / 2;
        const landingTerrain = measuredStairLowestSideTerrainY(run, landingStation);
        const landingBottom = Math.min(cell.topY - fasciaDepth, (landingTerrain ?? cell.topY - fasciaDepth) - 0.08);
        pushColoredQuad(
          sinkFor,
          mx,
          mz,
          [edgeStart[0], landingBottom, edgeStart[1]],
          [edgeEnd[0], landingBottom, edgeEnd[1]],
          [edgeEnd[0], cell.topY, edgeEnd[1]],
          [edgeStart[0], cell.topY, edgeStart[1]],
          [outwardX, 0, outwardZ],
          color,
          0.98,
        );
      }
    }

    // Endpoint faces close the first/last measured cross-section. They are
    // offset a centimetre outside the walking cell so any endpoint riser remains
    // the crisp interior height transition while this face is the outer mineral
    // thickness of the same construction rather than a z-fighting duplicate.
    const endpointSpecs = [
      { flight: run.flights[0], cell: run.supportCells[0], atStart: true as const, outwardSign: -1 },
      { flight: run.flights[run.flights.length - 1], cell: run.supportCells[run.supportCells.length - 1], atStart: false as const, outwardSign: 1 },
    ];
    for (const spec of endpointSpecs) {
      if (!spec.flight || !spec.cell) continue;
      const segmentStart = run.centerline[spec.flight.segmentIndex];
      if (!segmentStart) continue;
      const edge = measuredFlightTrimmedEndEdge(spec.flight, segmentStart, spec.atStart);
      if (!edge) continue;
      const outwardX = spec.flight.tangentX * spec.outwardSign;
      const outwardZ = spec.flight.tangentZ * spec.outwardSign;
      const outset = 0.012;
      const ax = edge.start[0] + outwardX * outset;
      const az = edge.start[1] + outwardZ * outset;
      const bx = edge.end[0] + outwardX * outset;
      const bz = edge.end[1] + outwardZ * outset;
      const endpointStation = spec.atStart ? spec.cell.stationStart : spec.cell.stationEnd;
      const endpointTerrain = measuredStairLowestSideTerrainY(run, endpointStation);
      const endpointBottom = Math.min(spec.cell.topY - fasciaDepth, (endpointTerrain ?? spec.cell.topY - fasciaDepth) - 0.08);
      pushColoredQuad(
        sinkFor,
        (ax + bx) / 2,
        (az + bz) / 2,
        [ax, endpointBottom, az],
        [bx, endpointBottom, bz],
        [bx, spec.cell.topY, bz],
        [ax, spec.cell.topY, az],
        [outwardX, 0, outwardZ],
        color,
        0.98,
      );
    }

    // Restrained closed side stringers follow each measured straight segment.
    // One deep continuous cheek per side explains the retained construction at
    // a fraction of the cost of wrapping every individual tread; it is not a
    // walking surface and not the old monolithic endpoint-chord slab.
    for (const flight of run.flights) {
      const segmentIndex = flight.segmentIndex;
      const a = run.centerline[segmentIndex];
      if (!a) continue;
      const normalX = flight.tangentZ;
      const normalZ = -flight.tangentX;
      const topStart = measuredFlightWalkingEdgeHeight(flight, true);
      const topEnd = measuredFlightWalkingEdgeHeight(flight, false);
      for (const side of [-1, 1] as const) {
        const endpoints = measuredFlightTrimmedSideEndpoints(flight, a, side);
        if (!endpoints) continue;
        // Use the analytically trimmed flight extent rather than the measured
        // vertex endpoints. The landing cells own the corner plan area; extending
        // stringers through them recreated the same zigzag overlap/fragmentation
        // that the partition removed from the walking plates.
        const outwardX = normalX * side;
        const outwardZ = normalZ * side;
        const expand = 0.008;
        const ax = endpoints.start[0] + outwardX * expand;
        const az = endpoints.start[1] + outwardZ * expand;
        const bx = endpoints.end[0] + outwardX * expand;
        const bz = endpoints.end[1] + outwardZ * expand;
        const segmentChainage = centerline.cumulative[segmentIndex] ?? 0;
        const startStation = segmentChainage + (endpoints.start[0] - a[0]) * flight.tangentX + (endpoints.start[1] - a[1]) * flight.tangentZ;
        const endStation = segmentChainage + (endpoints.end[0] - a[0]) * flight.tangentX + (endpoints.end[1] - a[1]) * flight.tangentZ;
        const terrainStart = measuredStairSideTerrainY(run, side, startStation);
        const terrainEnd = measuredStairSideTerrainY(run, side, endStation);
        // Fixed depth is only the minimum structural cheek. Where exterior
        // grade falls away, extend the same plane into that grade so the edge
        // cannot read as a hovering plate at eye level.
        const bottomStart = Math.min(topStart - fasciaDepth, (terrainStart ?? topStart - fasciaDepth) - 0.08);
        const bottomEnd = Math.min(topEnd - fasciaDepth, (terrainEnd ?? topEnd - fasciaDepth) - 0.08);
        pushColoredQuad(
          sinkFor,
          (ax + bx) / 2,
          (az + bz) / 2,
          [ax, bottomStart, az],
          [bx, bottomEnd, bz],
          [bx, topEnd, bz],
          [ax, topStart, az],
          [outwardX, 0, outwardZ],
          color,
          1.0,
        );
      }
    }
    return;
  }
  const halfWidth = run.width / 2;
  const treadOffsetStart = -halfWidth;
  const treadOffsetEnd = halfWidth - run.rampWidth;

  for (const tread of run.treads) {
    const top = stripCorners(centerline, tread.stationStart, tread.stationEnd, treadOffsetStart, treadOffsetEnd);
    const tint = tread.index % 2 === 0 ? 0.985 : 1.0;
    pushColoredQuad(
      sinkFor,
      tread.centerX,
      tread.centerZ,
      [top[0]![0], tread.topY, top[0]![1]],
      [top[1]![0], tread.topY, top[1]![1]],
      [top[2]![0], tread.topY, top[2]![1]],
      [top[3]![0], tread.topY, top[3]![1]],
      [0, 1, 0],
      color,
      tint,
    );

    if (tread.topY - tread.lowerY > 1e-5) {
      const frame = frameAt(centerline, tread.riserStation);
      const ax = frame.x + frame.nx * treadOffsetStart;
      const az = frame.z + frame.nz * treadOffsetStart;
      const bx = frame.x + frame.nx * treadOffsetEnd;
      const bz = frame.z + frame.nz * treadOffsetEnd;
      pushColoredQuad(
        sinkFor,
        frame.x,
        frame.z,
        [ax, tread.lowerY, az],
        [bx, tread.lowerY, bz],
        [bx, tread.topY, bz],
        [ax, tread.topY, az],
        [tread.downhillX, 0, tread.downhillZ],
        color,
        0.9,
      );
    }
  }

  for (const piece of run.rampPieces) {
    const ux = piece.axisX / piece.axisLength;
    const uz = piece.axisZ / piece.axisLength;
    const slope = (piece.endY - piece.startY) / piece.axisLength;
    const inv = 1 / Math.hypot(1, slope);
    pushColoredQuad(
      sinkFor,
      piece.centerX,
      piece.centerZ,
      [piece.points[0]![0], piece.startY, piece.points[0]![1]],
      [piece.points[1]![0], piece.endY, piece.points[1]![1]],
      [piece.points[2]![0], piece.endY, piece.points[2]![1]],
      [piece.points[3]![0], piece.startY, piece.points[3]![1]],
      [-ux * slope * inv, inv, -uz * slope * inv],
      color,
      1.025,
    );
  }

  // Integrated ramps share the stair chord while the adjacent treads step.
  // Close that exposed structural seam instead of leaving a sawtooth gap (or
  // z-overlapping the two surfaces) along the unencoded-ramp-side boundary.
  // The side assignment itself remains explicitly labelled as an assumption in
  // MeasuredStairRun.rampSideConfidence; no extra ramp width or ornament is added.
  if (run.rampWidth > 0) {
    for (const tread of run.treads) {
      const startFrame = frameAt(centerline, tread.stationStart);
      const endFrame = frameAt(centerline, tread.stationEnd);
      const x0 = startFrame.x + startFrame.nx * treadOffsetEnd;
      const z0 = startFrame.z + startFrame.nz * treadOffsetEnd;
      const x1 = endFrame.x + endFrame.nx * treadOffsetEnd;
      const z1 = endFrame.z + endFrame.nz * treadOffsetEnd;
      const rampY0 = run.startY + run.signedRise * (tread.stationStart / centerline.length);
      const rampY1 = run.startY + run.signedRise * (tread.stationEnd / centerline.length);
      if (Math.abs(tread.topY - rampY0) < 1e-5 && Math.abs(tread.topY - rampY1) < 1e-5) continue;
      let outwardX = (startFrame.nx + endFrame.nx) * 0.5;
      let outwardZ = (startFrame.nz + endFrame.nz) * 0.5;
      const outwardLength = Math.hypot(outwardX, outwardZ);
      if (outwardLength > 1e-7) {
        outwardX /= outwardLength;
        outwardZ /= outwardLength;
      } else {
        outwardX = startFrame.nx;
        outwardZ = startFrame.nz;
      }
      const startGap = Math.abs(tread.topY - rampY0);
      const endGap = Math.abs(tread.topY - rampY1);
      if (startGap > 1e-5 && endGap > 1e-5) {
        pushColoredQuad(
          sinkFor,
          (x0 + x1) / 2,
          (z0 + z1) / 2,
          [x0, rampY0, z0],
          [x1, rampY1, z1],
          [x1, tread.topY, z1],
          [x0, tread.topY, z0],
          [outwardX, 0, outwardZ],
          color,
          0.84,
        );
      } else {
        // The ideal stair chord intersects each tread exactly at one end, so
        // the exposed cheek is triangular. Emitting the triangle directly
        // avoids spending a degenerate second triangle on every step.
        const apexAtStart = startGap > endGap;
        pushColoredTri(
          sinkFor,
          (x0 + x1) / 2,
          (z0 + z1) / 2,
          [x0, rampY0, z0],
          [x1, rampY1, z1],
          apexAtStart ? [x0, tread.topY, z0] : [x1, tread.topY, z1],
          [outwardX, 0, outwardZ],
          color,
          0.84,
        );
      }
    }
  }

  pushStringers(run, centerline, color, sinkFor);
}
