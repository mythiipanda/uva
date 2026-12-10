import type { Vec2 } from "@/types/world";
import type { MeasuredStairRun } from "./steps";

/** Measured Commerce stair ways owned by the evidence-bounded rail family. */
export const COMMERCE_MEASURED_STAIR_RAIL_IDS = Object.freeze([
  "w341343968",
  "w341343974",
  "w339366938",
] as const);

export interface CommerceStairCenterline {
  points: Vec2[];
  cumulative: number[];
  length: number;
}

export interface CommerceStairFrame {
  x: number;
  z: number;
  nx: number;
  nz: number;
}

export function createCommerceStairCenterline(points: readonly Vec2[]): CommerceStairCenterline | null {
  if (points.length < 2) return null;
  const cumulative = [0];
  let length = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    length += Math.hypot(points[index + 1]![0] - points[index]![0], points[index + 1]![1] - points[index]![1]);
    cumulative.push(length);
  }
  return length > 1e-6 ? { points: [...points], cumulative, length } : null;
}

export function commerceStairFrameAt(centerline: CommerceStairCenterline, station: number): CommerceStairFrame {
  const clamped = Math.max(0, Math.min(centerline.length, station));
  let index = 0;
  while (index < centerline.cumulative.length - 2 && centerline.cumulative[index + 1]! < clamped) index += 1;
  const a = centerline.points[index]!;
  const b = centerline.points[index + 1]!;
  const segmentStart = centerline.cumulative[index]!;
  const segmentLength = Math.max(1e-7, centerline.cumulative[index + 1]! - segmentStart);
  const t = (clamped - segmentStart) / segmentLength;
  let dx = (b[0] - a[0]) / segmentLength;
  let dz = (b[1] - a[1]) / segmentLength;
  if (index > 0 && index < centerline.points.length - 1 && (clamped - segmentStart < 1e-6 || segmentLength - (clamped - segmentStart) < 1e-6)) {
    const before = centerline.points[index - 1]!;
    const at = centerline.points[clamped - segmentStart < 1e-6 ? index : index + 1]!;
    const after = centerline.points[Math.min(centerline.points.length - 1, (clamped - segmentStart < 1e-6 ? index : index + 1) + 1)]!;
    const bx = at[0] - before[0];
    const bz = at[1] - before[1];
    const cx = after[0] - at[0];
    const cz = after[1] - at[1];
    const bl = Math.hypot(bx, bz);
    const cl = Math.hypot(cx, cz);
    if (bl > 1e-7 && cl > 1e-7) {
      dx = (bx / bl + cx / cl) * 0.5;
      dz = (bz / bl + cz / cl) * 0.5;
      const dl = Math.hypot(dx, dz) || 1;
      dx /= dl;
      dz /= dl;
    }
  }
  return {
    x: a[0] + (b[0] - a[0]) * t,
    z: a[1] + (b[1] - a[1]) * t,
    nx: dz,
    nz: -dx,
  };
}

/**
 * Stair-chord datum for the cheek/coping top at a station. The measured stair
 * geometry leads the masonry construction: the coping is a continuous line
 * keyed to the stair chord, never to per-sample terrain noise.
 */
export function commerceStairCopingChordY(run: MeasuredStairRun, centerline: CommerceStairCenterline, station: number): number {
  const chord = run.startY + run.signedRise * (station / centerline.length);
  return chord + run.riserHeight * 0.5 + 0.018;
}

/** Coping top of exposed masonry clears the smoothed retained grade by this
 * bounded positive amount [I]: enough to read as intentional continuous
 * construction rather than terrain noise, small enough to match the pale
 * coping-proud-of-grass evidence [M]. */
export const COMMERCE_COPING_GRADE_CLEARANCE_METERS = 0.045;

/**
 * One sample of the continuous masonry cheek/coping chain for one exposed run
 * side. `topY`/`bottomY` replace the former per-sample terrain-noise profile;
 * `gradeY` is the smoothed retained-grade envelope used for burial decisions.
 */
export interface CommerceStairMasonryChainSample {
  station: number;
  terrainY: number;
  gradeY: number;
  topY: number;
  bottomY: number;
  /** True where the smoothed retained grade reaches above the stair-led
   * coping datum, so the cheek is buried/retaining-grade-led at this sample.
   * Because both inputs are smooth continuous lines, burial intervals are
   * continuous rather than alternating sample-to-sample noise. */
  gradeLed: boolean;
}

function smoothTriangular(values: readonly number[]): number[] {
  return values.map((_, index) => {
    let sum = 0;
    let weightSum = 0;
    for (let j = Math.max(0, index - 1); j <= Math.min(values.length - 1, index + 1); j += 1) {
      const weight = 2 - Math.abs(j - index);
      sum += values[j]! * weight;
      weightSum += weight;
    }
    return sum / weightSum;
  });
}

/**
 * Continuous masonry cheek/coping profile for one measured run side.
 *
 * Construction logic (evidence-bounded): the cheek and pale coping are one
 * continuous brick/stone assembly [M] led by the measured stair chord. The
 * only terrain influence is a smoothed retained-grade envelope: adjacent
 * sample terrain is first enveloped by a ±1-sample maximum (the wall must
 * retain the locally highest grade, not the noise floor) and then twice
 * triangular-smoothed so the envelope is a continuous line free of
 * sample-to-sample noise. The coping top is the maximum of the stair-led
 * datum and the envelope plus a bounded positive clearance; exposed coping
 * therefore always clears the adjacent grade by a consistent margin, and
 * burial behind higher grade happens in continuous intervals because neither
 * input line can oscillate at sample frequency. Per-sample raw terrain noise
 * never reaches the emitted profile.
 */
export function createCommerceStairMasonryChain(
  run: MeasuredStairRun,
  centerline: CommerceStairCenterline,
  side: -1 | 1,
): CommerceStairMasonryChainSample[] {
  const profile = side < 0 ? run.sideProfiles.negative : run.sideProfiles.positive;
  const count = profile.length;
  const structuralDepth = Math.max(0.42, run.riserHeight * 1.5);
  const terrainRaw = profile.map((sample) => sample.terrainY);
  // Retained-grade maximum envelope over ±1 sample: the cheek physically
  // retains the locally highest adjacent grade, so the envelope is conservative
  // before smoothing rather than optimistic.
  const envelope = terrainRaw.map((_, index) => {
    let maximum = -Infinity;
    for (let j = Math.max(0, index - 1); j <= Math.min(count - 1, index + 1); j += 1) {
      maximum = Math.max(maximum, terrainRaw[j]!);
    }
    return maximum;
  });
  const smoothed = smoothTriangular(smoothTriangular(envelope)).map((grade, index) =>
    // Retained-grade floor: a retaining cheek may never drop below the actual
    // grade at its face (soil cannot spill over the wall), so the smoothed
    // envelope is clamped to within 0.04 m of each raw sample. Because the
    // clamp is a lower bound against an already smooth line, it lifts only
    // isolated genuine grade spikes — such as the upper-terrace edge at the
    // w341343968 top end — without reintroducing sample-to-sample noise. This
    // also keeps the coping proud of the underlying measured structural
    // stringer skirt, which keys to raw terrain at +0.025 m.
    Math.max(grade, terrainRaw[index]! - 0.04),
  );
  return profile.map((sample, index) => {
    const chord = run.startY + run.signedRise * (sample.station / centerline.length);
    const baseline = chord + run.riserHeight * 0.5 + 0.018;
    const followY = smoothed[index]! + COMMERCE_COPING_GRADE_CLEARANCE_METERS;
    return {
      station: sample.station,
      terrainY: sample.terrainY,
      gradeY: smoothed[index]!,
      topY: Math.max(baseline, followY),
      bottomY: Math.min(chord - structuralDepth, sample.terrainY - 0.16),
      gradeLed: followY > baseline,
    };
  });
}

export interface CommerceRailNode {
  station: number;
  x: number;
  z: number;
  tx: number;
  tz: number;
  outwardX: number;
  outwardZ: number;
  capY: number;
  capSlope: number;
}

export const COMMERCE_RAIL_HEIGHT_METERS = 0.94;
export const COMMERCE_RAIL_TOP_THICKNESS_METERS = 0.064;
export const COMMERCE_RAIL_TOP_WIDTH_METERS = 0.07;
export const COMMERCE_RAIL_VERTICAL_CUE_SPACING_METERS = 0.48;
export const COMMERCE_RAIL_MOUNT_CLEARANCE_METERS = 0.008;
export const COMMERCE_RAIL_VERTICAL_THICKNESS_OFFSET_METERS = 0.003;
export const COMMERCE_RAIL_CENTER_FROM_HALF_WIDTH_METERS = 0.105;
export const COMMERCE_MASONRY_FACE_FROM_HALF_WIDTH_METERS = 0.176;

export function createCommerceRailNodes(
  run: MeasuredStairRun,
  centerline: CommerceStairCenterline,
  side: -1 | 1,
): CommerceRailNode[] {
  const profile = side < 0 ? run.sideProfiles.negative : run.sideProfiles.positive;
  const halfWidth = run.width / 2;
  const railOffset = side * (halfWidth + COMMERCE_RAIL_CENTER_FROM_HALF_WIDTH_METERS);
  const chain = createCommerceStairMasonryChain(run, centerline, side);
  const nodes = profile.map((sample, index) => {
    const frame = commerceStairFrameAt(centerline, sample.station);
    const masonry = chain[index]!;
    // Center the metal line on the pale cheek cap. The measured masonry cap
    // spans roughly halfWidth-0.015 through halfWidth+0.215, so +0.105 sits
    // inside that ownership rather than in the walkable tread width.
    return {
      station: sample.station,
      x: frame.x + frame.nx * railOffset,
      z: frame.z + frame.nz * railOffset,
      tx: -frame.nz,
      tz: frame.nx,
      outwardX: frame.nx * side,
      outwardZ: frame.nz * side,
      capY: masonry.topY + 0.03,
      capSlope: 0,
    };
  });
  for (let index = 0; index < nodes.length; index += 1) {
    const before = nodes[Math.max(0, index - 1)]!;
    const after = nodes[Math.min(nodes.length - 1, index + 1)]!;
    const horizontal = Math.hypot(after.x - before.x, after.z - before.z);
    nodes[index]!.capSlope = horizontal > 1e-7 ? (after.capY - before.capY) / horizontal : 0;
  }
  return nodes;
}

export function commerceRailNodeAt(nodes: readonly CommerceRailNode[], station: number): CommerceRailNode {
  const clamped = Math.max(0, Math.min(nodes[nodes.length - 1]!.station, station));
  let index = 0;
  while (index < nodes.length - 2 && nodes[index + 1]!.station < clamped) index += 1;
  const a = nodes[index]!;
  const b = nodes[index + 1]!;
  const span = Math.max(1e-7, b.station - a.station);
  const t = Math.max(0, Math.min(1, (clamped - a.station) / span));
  const lerp = (av: number, bv: number) => av + (bv - av) * t;
  let tx = lerp(a.tx, b.tx);
  let tz = lerp(a.tz, b.tz);
  const tl = Math.hypot(tx, tz) || 1;
  tx /= tl;
  tz /= tl;
  let outwardX = lerp(a.outwardX, b.outwardX);
  let outwardZ = lerp(a.outwardZ, b.outwardZ);
  const ol = Math.hypot(outwardX, outwardZ) || 1;
  outwardX /= ol;
  outwardZ /= ol;
  return {
    station: clamped,
    x: lerp(a.x, b.x),
    z: lerp(a.z, b.z),
    tx,
    tz,
    outwardX,
    outwardZ,
    capY: lerp(a.capY, b.capY),
    capSlope: lerp(a.capSlope, b.capSlope),
  };
}
